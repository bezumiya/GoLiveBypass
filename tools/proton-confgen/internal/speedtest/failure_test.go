package speedtest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"protonvpn-wg-confgen/internal/api"
)

// The measurement client refuses redirects; the test client must too.
func refusingRedirects(client *http.Client) *http.Client {
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return errors.New("redirecionamento recusado") }
	return client
}

func classified(t *testing.T, err error) *candidateError {
	t.Helper()
	var failure *candidateError
	if !errors.As(err, &failure) {
		t.Fatalf("error %v (%T) is not classified", err, err)
	}
	return failure
}

func TestRequestClassifiesWhereTheRequestStopped(t *testing.T) {
	tests := []struct {
		name     string
		handler  http.HandlerFunc
		method   string
		body     []byte
		expected int64
		class    string
		message  string
	}{
		{
			name:    "rate limited",
			handler: func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTooManyRequests) },
			class:   "http_429",
			message: "medição HTTP 429",
		},
		{
			name:    "redirect refused",
			handler: func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/portal", http.StatusFound) },
			class:   "http_302",
		},
		{
			name: "stalls before the first byte",
			handler: func(_ http.ResponseWriter, r *http.Request) {
				<-r.Context().Done()
			},
			class: classNoFirstByte,
		},
		{
			name: "stalls in the middle of the body",
			handler: func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Length", "100")
				_, _ = w.Write(make([]byte, 10))
				w.(http.Flusher).Flush()
				<-r.Context().Done()
			},
			expected: 100,
			class:    classBudget,
		},
		{
			name: "closes in the middle of the body",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Length", "100")
				_, _ = w.Write(make([]byte, 10))
				w.(http.Flusher).Flush()
				panic(http.ErrAbortHandler)
			},
			expected: 100,
			class:    classShortRead,
		},
		{
			name:     "ends the body early",
			handler:  func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("short")) },
			expected: 100,
			class:    classShortRead,
			message:  "resposta de medição incompleta ou inválida",
		},
		{
			name:     "sends more than requested",
			handler:  func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write(make([]byte, 8)) },
			expected: 4,
			class:    classInvalidResponse,
		},
		{
			name: "answers the upload with an oversized body",
			handler: func(w http.ResponseWriter, r *http.Request) {
				_, _ = io.Copy(io.Discard, r.Body)
				_, _ = w.Write(make([]byte, 64*1024))
			},
			method:   http.MethodPost,
			body:     make([]byte, 1024),
			expected: -1,
			class:    classInvalidResponse,
		},
		{
			name: "drops the connection before the response",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				conn, _, err := w.(http.Hijacker).Hijack()
				if err == nil {
					_ = conn.Close()
				}
			},
			class: classConnection,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(tt.handler)
			defer srv.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
			defer cancel()
			method := tt.method
			if method == "" {
				method = http.MethodGet
			}
			_, err := request(ctx, refusingRedirects(srv.Client()), method, srv.URL+"/__down", tt.body, tt.expected)
			failure := classified(t, err)
			if failure.class != tt.class {
				t.Fatalf("class = %q, want %q (err=%v)", failure.class, tt.class, err)
			}
			if failure.connecting {
				t.Fatalf("a request that reached the server cannot blame the tunnel handshake: %v", err)
			}
			if tt.message != "" && err.Error() != tt.message {
				t.Fatalf("message = %q, want the unchanged %q", err.Error(), tt.message)
			}
		})
	}
}

// localClient never reuses another test's pool and never takes a proxy.
func localClient(t *testing.T) *http.Client {
	t.Helper()
	transport := &http.Transport{}
	t.Cleanup(transport.CloseIdleConnections)
	return &http.Client{Transport: transport}
}

func TestRequestClassifiesFailuresBeforeTheResponse(t *testing.T) {
	t.Run("connection refused", func(t *testing.T) {
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		address := listener.Addr().String()
		_ = listener.Close()
		_, err = request(context.Background(), localClient(t), http.MethodGet, "http://"+address, nil, 0)
		failure := classified(t, err)
		if failure.class != classConnection || !failure.connecting {
			t.Fatalf("class=%q connecting=%v, want %q before any connection (err=%v)", failure.class, failure.connecting, classConnection, err)
		}
	})

	t.Run("resolver error", func(t *testing.T) {
		client := &http.Client{Transport: &http.Transport{DialContext: func(context.Context, string, string) (net.Conn, error) {
			return nil, &net.OpError{Op: "dial", Err: &net.DNSError{Err: "server misbehaving", Name: "speed.cloudflare.com", Server: "10.2.0.1:53"}}
		}}}
		_, err := request(context.Background(), client, http.MethodGet, "http://speed.cloudflare.com/__down?bytes=0", nil, 0)
		failure := classified(t, err)
		if failure.class != classDNS || !failure.connecting {
			t.Fatalf("class=%q connecting=%v, want %q (err=%v)", failure.class, failure.connecting, classDNS, err)
		}
	})

	t.Run("untrusted certificate", func(t *testing.T) {
		srv := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
		defer srv.Close()
		_, err := request(context.Background(), localClient(t), http.MethodGet, srv.URL, nil, 0)
		if failure := classified(t, err); failure.class != classTLS || failure.connecting {
			t.Fatalf("class=%q connecting=%v, want %q (err=%v)", failure.class, failure.connecting, classTLS, err)
		}
	})

	t.Run("TLS handshake never answered", func(t *testing.T) {
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer listener.Close()
		go func() {
			for {
				conn, err := listener.Accept()
				if err != nil {
					return
				}
				// Hold the connection without answering the ClientHello.
				defer conn.Close()
			}
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		defer cancel()
		_, err = request(ctx, localClient(t), http.MethodGet, "https://"+listener.Addr().String(), nil, 0)
		if failure := classified(t, err); failure.class != classTLS {
			t.Fatalf("class = %q, want %q (err=%v)", failure.class, classTLS, err)
		}
	})

	t.Run("budget already spent", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
		defer srv.Close()
		ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Millisecond))
		defer cancel()
		_, err := request(ctx, srv.Client(), http.MethodGet, srv.URL, nil, 0)
		if failure := classified(t, err); failure.class != classBudget || failure.connecting {
			t.Fatalf("class=%q connecting=%v, want %q (err=%v)", failure.class, failure.connecting, classBudget, err)
		}
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("the classified error must still unwrap to the deadline: %v", err)
		}
	})
}

// Production measures over HTTP/2; the stage hooks must hold there too.
func TestRequestClassifiesStallsOverHTTP2(t *testing.T) {
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Query().Get("mode") {
		case "headers":
			<-r.Context().Done()
		case "body":
			w.Header().Set("Content-Length", "100")
			_, _ = w.Write(make([]byte, 10))
			w.(http.Flusher).Flush()
			<-r.Context().Done()
		default:
			_, _ = w.Write(make([]byte, 4))
		}
	}))
	srv.EnableHTTP2 = true
	srv.StartTLS()
	defer srv.Close()
	client := srv.Client()

	res, err := client.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.ProtoMajor != 2 {
		t.Fatalf("test server negotiated HTTP/%d, want HTTP/2", res.ProtoMajor)
	}
	for mode, want := range map[string]string{"headers": classNoFirstByte, "body": classBudget} {
		ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
		_, err := request(ctx, client, http.MethodGet, srv.URL+"/?mode="+mode, nil, 100)
		cancel()
		if failure := classified(t, err); failure.class != want {
			t.Fatalf("mode %s: class = %q, want %q (err=%v)", mode, failure.class, want, err)
		}
	}
}

func TestClassifyRequestAttributesTimeoutsToTheirStage(t *testing.T) {
	expired, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Millisecond))
	defer cancel()
	canceled, cancelNow := context.WithCancel(context.Background())
	cancelNow()
	reset := errors.New("read: connection reset by peer")
	stage := func(tlsStarted, connected, firstByte bool) *requestTrace {
		trace := &requestTrace{}
		trace.tlsStarted.Store(tlsStarted)
		trace.connected.Store(connected)
		trace.firstByte.Store(firstByte)
		return trace
	}
	tests := []struct {
		name          string
		ctx           context.Context
		err           error
		trace         *requestTrace
		uploadPending bool
		class         string
		connecting    bool
	}{
		{"timeout while connecting", expired, context.DeadlineExceeded, stage(false, false, false), false, classConnection, true},
		{"timeout during TLS", expired, context.DeadlineExceeded, stage(true, false, false), false, classTLS, false},
		{"timeout waiting for the response", expired, context.DeadlineExceeded, stage(true, true, false), false, classNoFirstByte, false},
		{"timeout while the upload is still sent", expired, context.DeadlineExceeded, stage(true, true, false), true, classBudget, false},
		{"timeout after the first byte", expired, context.DeadlineExceeded, stage(true, true, true), false, classBudget, false},
		{"reset before the response", context.Background(), reset, stage(true, true, false), false, classConnection, false},
		{"reset after the first byte", context.Background(), reset, stage(true, true, true), false, classShortRead, false},
		{"canceled", canceled, context.Canceled, stage(false, false, false), false, classOther, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			failure := classifyRequest(tt.ctx, tt.err, tt.trace, false, tt.uploadPending)
			if failure.class != tt.class || failure.connecting != tt.connecting {
				t.Fatalf("got class=%q connecting=%v, want %q/%v", failure.class, failure.connecting, tt.class, tt.connecting)
			}
		})
	}
}

func TestMeasureHTTPReportsTheFailedRequest(t *testing.T) {
	tests := []struct {
		name   string
		fail   func(w http.ResponseWriter, r *http.Request, call int) bool
		class  string
		step   string
		budget time.Duration
	}{
		{
			name: "warm-up",
			fail: func(w http.ResponseWriter, _ *http.Request, call int) bool {
				return call == 1 && reply(w, http.StatusTooManyRequests)
			},
			class: "http_429",
			step:  stepWarmup,
		},
		{
			name: "latency",
			fail: func(w http.ResponseWriter, _ *http.Request, call int) bool {
				return call == 3 && reply(w, http.StatusServiceUnavailable)
			},
			class: "http_503",
			step:  stepLatency,
		},
		{
			name: "download",
			fail: func(w http.ResponseWriter, r *http.Request, _ int) bool {
				if r.URL.Query().Get("bytes") == "0" || r.Method != http.MethodGet {
					return false
				}
				w.Header().Set("Content-Length", "65536")
				_, _ = w.Write(make([]byte, 1024))
				w.(http.Flusher).Flush()
				<-r.Context().Done()
				return true
			},
			class:  classBudget,
			step:   stepDownload,
			budget: 300 * time.Millisecond,
		},
		{
			name: "upload",
			fail: func(w http.ResponseWriter, r *http.Request, _ int) bool {
				return r.Method == http.MethodPost && reply(w, http.StatusForbidden)
			},
			class: "http_403",
			step:  stepUpload,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var calls atomic.Int32
			normal := speedHandler(t)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if !tt.fail(w, r, int(calls.Add(1))) {
					normal.ServeHTTP(w, r)
				}
			}))
			defer srv.Close()
			budget := tt.budget
			if budget == 0 {
				budget = 5 * time.Second
			}
			ctx, cancel := context.WithTimeout(context.Background(), budget)
			defer cancel()
			_, err := measureHTTP(ctx, srv.Client(), srv.URL, 65536, 32768)
			if class, step := FailureOf(err); class != tt.class || step != tt.step {
				t.Fatalf("FailureOf() = %q/%q, want %q/%q (err=%v)", class, step, tt.class, tt.step, err)
			}
		})
	}
}

func reply(w http.ResponseWriter, status int) bool {
	w.WriteHeader(status)
	return true
}

func TestProbeHTTPKeepsMessagesAndTagsTheStep(t *testing.T) {
	client := func(discordErr error, speedStatus int) *http.Client {
		return &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			if request.URL.String() == discordGatewayEndpoint {
				return nil, discordErr
			}
			return &http.Response{StatusCode: speedStatus, Body: io.NopCloser(strings.NewReader("")), Header: make(http.Header), Request: request}, nil
		})}
	}

	err := probeHTTP(context.Background(), client(nil, http.StatusTooManyRequests), false)
	if class, step := FailureOf(err); class != "http_429" || step != stepPreflight {
		t.Fatalf("preflight FailureOf() = %q/%q (err=%v)", class, step, err)
	}

	refused := &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("connect: connection refused")}
	err = probeHTTP(context.Background(), client(refused, http.StatusOK), true)
	if err == nil || err.Error() != "Discord HTTPS inacessível pelo túnel" {
		t.Fatalf("Discord error message changed: %v", err)
	}
	if class, step := FailureOf(err); class != classConnection || step != stepDiscord {
		t.Fatalf("Discord FailureOf() = %q/%q", class, step)
	}
}

func TestWithHandshakeOnlyBlamesTheTunnelBeforeAConnection(t *testing.T) {
	never := func() bool { return false }
	done := func() bool { return true }
	connecting := func() error {
		return &candidateError{class: classConnection, step: stepWarmup, connecting: true, err: errors.New("x")}
	}

	if class, _ := FailureOf(withHandshake(connecting(), never)); class != classTunnel {
		t.Fatalf("no handshake before a connection: class = %q, want %q", class, classTunnel)
	}
	if class, _ := FailureOf(withHandshake(connecting(), done)); class != classConnection {
		t.Fatalf("completed handshake: class = %q, want %q", class, classConnection)
	}
	if class, _ := FailureOf(withHandshake(connecting(), nil)); class != classConnection {
		t.Fatalf("unknown handshake state: class = %q, want %q", class, classConnection)
	}
	tls := &candidateError{class: classTLS, err: errors.New("x")}
	if class, _ := FailureOf(withHandshake(tls, never)); class != classTLS {
		t.Fatalf("a TLS failure already proved the tunnel: class = %q", class)
	}
	if withHandshake(nil, never) != nil {
		t.Fatal("success must stay nil")
	}
}

func TestFailureOfFallsBackForUnclassifiedErrors(t *testing.T) {
	if class, step := FailureOf(nil); class != "" || step != "" {
		t.Fatalf("nil: %q/%q", class, step)
	}
	if class, _ := FailureOf(fmt.Errorf("medição: %w", context.DeadlineExceeded)); class != classBudget {
		t.Fatalf("deadline: %q", class)
	}
	if class, _ := FailureOf(errors.New("timeout")); class != classOther {
		t.Fatalf("plain error: %q", class)
	}
	wrapped := fmt.Errorf("manual route preflight failed: %w", &candidateError{class: classTunnel, step: stepPreflight, err: errors.New("x")})
	if class, step := FailureOf(wrapped); class != classTunnel || step != stepPreflight {
		t.Fatalf("wrapped: %q/%q", class, step)
	}
	if class, step := FailureOf(configFailure(errors.New("servidor sem um peer WireGuard utilizável"))); class != classConfig || step != "" {
		t.Fatalf("config: %q/%q", class, step)
	}
}

func TestFailureSummaryListsMostFrequentFirst(t *testing.T) {
	got := failureSummary(map[string]int{"http_429": 2, "tempo_esgotado": 6, "dns": 2, "sem_primeiro_byte": 4})
	if want := "6 tempo_esgotado, 4 sem_primeiro_byte, 2 dns, 2 http_429"; got != want {
		t.Fatalf("failureSummary() = %q, want %q", got, want)
	}
	base := errors.New("base")
	if withFailureSummary(base, nil) != base {
		t.Fatal("no failures must keep the error untouched")
	}
}

func TestSelectionPublishesFailureClassesAndCountsThem(t *testing.T) {
	failures := map[string]error{
		"primary-slow":  &candidateError{class: classBudget, step: stepDownload, err: context.DeadlineExceeded},
		"primary-dead":  &candidateError{class: classTunnel, step: stepWarmup, err: errors.New("dial")},
		"fallback-busy": &candidateError{class: "http_429", step: stepWarmup, err: errors.New("medição HTTP 429")},
		"fallback-slow": &candidateError{class: classBudget, step: stepUpload, err: context.DeadlineExceeded},
	}
	var events []ProgressEvent
	primary := []api.LogicalServer{{Name: "primary-slow"}, {Name: "primary-dead"}}
	fallbacks := []api.LogicalServer{{Name: "fallback-busy"}, {Name: "fallback-slow"}}
	_, err := selectMeasuredWithFallbacks(context.Background(), primary, fallbacks, 2, func(_ context.Context, server api.LogicalServer) (Measurement, error) {
		return Measurement{}, failures[server.Name]
	}, func(event ProgressEvent) { events = append(events, event) })

	const base = "nenhum servidor concluiu download e upload pelo túnel; a rota anterior foi preservada"
	if err == nil || err.Error() != base+" (2 tempo_esgotado, 1 http_429, 1 tunel)" {
		t.Fatalf("final error = %v", err)
	}
	seen := map[string]ProgressEvent{}
	for _, event := range events {
		if event.Status == "failed" {
			seen[event.Server] = event
		}
	}
	for server, failure := range failures {
		class, step := FailureOf(failure)
		if event := seen[server]; event.ErrorClass != class || event.ErrorStep != step {
			t.Fatalf("%s event = %+v, want class %q step %q", server, event, class, step)
		}
	}
	data, marshalErr := json.Marshal(seen["fallback-busy"])
	if marshalErr != nil || !strings.Contains(string(data), `"status":"failed","errorClass":"http_429","errorStep":"aquecimento"`) {
		t.Fatalf("failed event JSON = %s (%v)", data, marshalErr)
	}
	success, _ := json.Marshal(ProgressEvent{Phase: "testing", Total: 1, Tested: 1, Succeeded: 1, Server: "ok", Status: "success"})
	if strings.Contains(string(success), "error") {
		t.Fatalf("a success event must not carry failure fields: %s", success)
	}

	// The legacy selector reports the same classes.
	events = nil
	_, err = selectMeasuredWithProgress(context.Background(), primary, func(_ context.Context, server api.LogicalServer) (Measurement, error) {
		return Measurement{}, failures[server.Name]
	}, func(event ProgressEvent) { events = append(events, event) })
	if err == nil || err.Error() != base+" (1 tempo_esgotado, 1 tunel)" {
		t.Fatalf("legacy final error = %v", err)
	}
	if events[2].ErrorClass != classBudget || events[4].ErrorClass != classTunnel {
		t.Fatalf("legacy failure events = %+v", events)
	}
}

func TestSelectionDeadlineErrorKeepsDeadlineAndCountsFailures(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, err := selectMeasuredWithFallbacks(ctx, []api.LogicalServer{{Name: "first"}, {Name: "second"}}, nil, 2, func(candidateCtx context.Context, _ api.LogicalServer) (Measurement, error) {
		<-candidateCtx.Done()
		return Measurement{}, &candidateError{class: classNoFirstByte, step: stepWarmup, err: candidateCtx.Err()}
	}, nil)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected the global deadline, got %v", err)
	}
	if !strings.HasSuffix(err.Error(), " (1 sem_primeiro_byte)") {
		t.Fatalf("deadline error lacks the failure count: %v", err)
	}
}

func TestPreflightCountsFinalFailuresAndPublishesThem(t *testing.T) {
	var events []ProgressEvent
	probe := func(_ context.Context, _ string, server api.LogicalServer) error {
		if server.Name == "busy" {
			return &candidateError{class: "http_403", step: stepPreflight, err: errors.New("medição HTTP 403")}
		}
		return &candidateError{class: classTunnel, step: stepPreflight, err: context.DeadlineExceeded}
	}
	_, err := filterReachableCandidates(context.Background(), "private-key", []api.LogicalServer{{Name: "dead-1"}, {Name: "busy"}, {Name: "dead-2"}}, 2, probe, func(event ProgressEvent) {
		events = append(events, event)
	})
	if err == nil || err.Error() != "nenhum candidato respondeu pelo túnel na verificação rápida (2 tunel, 1 http_403)" {
		t.Fatalf("final error = %v", err)
	}
	for _, event := range events[1:] {
		if event.Status != "failed" || event.ErrorStep != stepPreflight || event.ErrorClass == "" {
			t.Fatalf("failed preflight event without its class: %+v", event)
		}
	}
}

func TestConcurrentPreflightPublishesTheRetryFailure(t *testing.T) {
	var attempts atomic.Int32
	var events []ProgressEvent
	probe := func(_ context.Context, _ string, server api.LogicalServer) error {
		if server.Name != "flaky" {
			return nil
		}
		if attempts.Add(1) == 1 {
			return &candidateError{class: classTunnel, step: stepPreflight, err: errors.New("concurrent handshake")}
		}
		return &candidateError{class: classNoFirstByte, step: stepPreflight, err: context.DeadlineExceeded}
	}
	candidates := []api.LogicalServer{{Name: "flaky"}, {Name: "ok-1"}, {Name: "ok-2"}}
	got, err := filterReachableCandidatesWithConcurrency(context.Background(), "private-key", candidates, 2, 2, probe, func(event ProgressEvent) {
		events = append(events, event)
	})
	if err != nil || len(got) != 2 {
		t.Fatalf("got=%v err=%v", got, err)
	}
	var classes []string
	for _, event := range events {
		if event.Server == "flaky" {
			classes = append(classes, event.ErrorClass)
			if event.Tested > len(candidates) {
				t.Fatalf("the retry inflated the counter: %+v", event)
			}
		}
	}
	if want := []string{classTunnel, classNoFirstByte}; strings.Join(classes, ",") != strings.Join(want, ",") {
		t.Fatalf("flaky route classes = %v, want the concurrent then the serial failure %v", classes, want)
	}
	if last := events[len(events)-1]; last.Tested != len(candidates) || last.Succeeded != 2 {
		t.Fatalf("final counters = %+v", last)
	}
}
