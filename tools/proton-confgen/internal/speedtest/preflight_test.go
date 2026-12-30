package speedtest

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"protonvpn-wg-confgen/internal/api"
)

func TestFilterReachableCandidatesDropsProbeFailuresAndKeepsPingOrder(t *testing.T) {
	candidates := []api.LogicalServer{{Name: "low-ping-bad"}, {Name: "second-ping-good"}, {Name: "third-ping-good"}}
	var events []ProgressEvent
	probe := func(ctx context.Context, _ string, server api.LogicalServer) error {
		if _, ok := ctx.Deadline(); !ok {
			t.Fatal("candidate probe must have a deadline")
		}
		if server.Name == "low-ping-bad" {
			return errors.New("handshake timeout")
		}
		return nil
	}
	got, err := filterReachableCandidates(context.Background(), "private-key", candidates, 2, probe, func(event ProgressEvent) {
		events = append(events, event)
	})
	if err != nil || len(got) != 2 || got[0].Name != "second-ping-good" || got[1].Name != "third-ping-good" {
		t.Fatalf("got=%v err=%v", got, err)
	}
	if len(events) != 4 || events[0].Phase != "preparing" || events[0].Total != 3 {
		t.Fatalf("unexpected preflight progress: %+v", events)
	}
	seen := map[string]string{}
	for _, event := range events[1:] {
		seen[event.Server] = event.Status
	}
	if seen["low-ping-bad"] != "failed" || seen["second-ping-good"] != "success" || seen["third-ping-good"] != "success" {
		t.Fatalf("unexpected candidate statuses: %+v", seen)
	}
}

func TestFilterReachableCandidatesChecksAllTwelveBeforeSelectingSix(t *testing.T) {
	candidates := make([]api.LogicalServer, 12)
	for index := range candidates {
		candidates[index].Name = fmt.Sprintf("route-%02d", index+1)
	}
	var probed []string
	var events []ProgressEvent
	probe := func(_ context.Context, _ string, server api.LogicalServer) error {
		probed = append(probed, server.Name)
		return nil
	}
	got, err := filterReachableCandidates(context.Background(), "private-key", candidates, 6, probe, func(event ProgressEvent) {
		events = append(events, event)
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 6 || len(probed) != 12 || len(events) != 13 {
		t.Fatalf("selected=%d probed=%d events=%d; expected six selected after twelve probes", len(got), len(probed), len(events))
	}
	if last := events[len(events)-1]; last.Tested != 12 || last.Succeeded != 12 {
		t.Fatalf("final preflight progress=%+v; expected 12/12", last)
	}
	for index, server := range got {
		if server.Name != candidates[index].Name {
			t.Fatalf("selected route %d = %q, want %q", index, server.Name, candidates[index].Name)
		}
	}
}

func TestFilterReachableCandidatesStopsOnCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := filterReachableCandidates(ctx, "private-key", []api.LogicalServer{{Name: "one"}}, 1, func(ctx context.Context, _ string, _ api.LogicalServer) error {
		return ctx.Err()
	}, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestFilterReachableCandidatesSerializesTunnelProbes(t *testing.T) {
	var active, maxActive atomic.Int32
	probe := func(ctx context.Context, _ string, _ api.LogicalServer) error {
		current := active.Add(1)
		for {
			previous := maxActive.Load()
			if current <= previous || maxActive.CompareAndSwap(previous, current) {
				break
			}
		}
		defer active.Add(-1)
		select {
		case <-time.After(5 * time.Millisecond):
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	_, err := filterReachableCandidates(context.Background(), "private-key", []api.LogicalServer{
		{Name: "one"}, {Name: "two"}, {Name: "three"},
	}, 3, probe, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := maxActive.Load(); got != 1 {
		t.Fatalf("concurrent tunnel probes reached %d; expected one at a time", got)
	}
}

func TestFilterReachableCandidatesConcurrentRetriesFailuresSerially(t *testing.T) {
	var active, maxActive atomic.Int32
	var attemptsMu sync.Mutex
	attempts := make(map[string]int)
	var events []ProgressEvent
	probe := func(ctx context.Context, _ string, server api.LogicalServer) error {
		current := active.Add(1)
		for {
			previous := maxActive.Load()
			if current <= previous || maxActive.CompareAndSwap(previous, current) {
				break
			}
		}
		defer active.Add(-1)
		select {
		case <-time.After(time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
		attemptsMu.Lock()
		attempts[server.Name]++
		attempt := attempts[server.Name]
		attemptsMu.Unlock()
		if attempt == 1 {
			return errors.New("concorrência simulada")
		}
		return nil
	}
	candidates := []api.LogicalServer{{Name: "one"}, {Name: "two"}, {Name: "three"}, {Name: "four"}}
	got, err := filterReachableCandidatesWithConcurrency(context.Background(), "private-key", candidates, 2, 2, probe, func(event ProgressEvent) {
		events = append(events, event)
	})
	if err != nil || len(got) != 2 || got[0].Name != "one" || got[1].Name != "two" {
		t.Fatalf("got=%v err=%v", got, err)
	}
	if maxActive.Load() != 2 {
		t.Fatalf("expected two concurrent probes, got max=%d", maxActive.Load())
	}
	if len(events) < len(candidates)+1 || events[len(events)-1].Tested != len(candidates) || events[len(events)-1].Succeeded != len(candidates) {
		t.Fatalf("retry progress did not settle all routes: %+v", events)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return fn(request)
}

func TestProbeHTTPRequiresDiscordOnlyWhenRequested(t *testing.T) {
	var requested []string
	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		requested = append(requested, request.URL.String())
		status := http.StatusOK
		body := ""
		if request.URL.String() == discordGatewayEndpoint {
			status = http.StatusServiceUnavailable
			body = "{}"
		}
		return &http.Response{
			StatusCode: status,
			Body:       io.NopCloser(strings.NewReader(body)),
			Header:     make(http.Header),
			Request:    request,
		}, nil
	})}

	if err := probeHTTP(context.Background(), client, false); err != nil {
		t.Fatalf("generic preflight failed: %v", err)
	}
	if len(requested) != 1 || requested[0] != speedEndpoint+"/__down?bytes=0" {
		t.Fatalf("generic preflight requested unexpected endpoints: %v", requested)
	}

	requested = nil
	err := probeHTTP(context.Background(), client, true)
	if err == nil || err.Error() != "Discord HTTPS inacessível pelo túnel" {
		t.Fatalf("Discord-aware preflight error = %v", err)
	}
	if len(requested) != 2 || requested[1] != discordGatewayEndpoint {
		t.Fatalf("Discord-aware preflight requested unexpected endpoints: %v", requested)
	}
}

func TestProbeHTTPFallsBackToDiscordGatewayOnCloudflare403Or429(t *testing.T) {
	for _, blockStatus := range []int{http.StatusForbidden, http.StatusTooManyRequests} {
		t.Run(fmt.Sprintf("status_%d", blockStatus), func(t *testing.T) {
			var requested []string
			client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				requested = append(requested, req.URL.String())
				if req.URL.String() == speedEndpoint+"/__down?bytes=0" {
					return &http.Response{
						StatusCode: blockStatus,
						Body:       io.NopCloser(strings.NewReader("blocked")),
						Header:     make(http.Header),
						Request:    req,
					}, nil
				}
				return &http.Response{
					StatusCode: http.StatusOK,
					Body:       io.NopCloser(strings.NewReader(`{"url":"wss://gateway.discord.gg"}`)),
					Header:     make(http.Header),
					Request:    req,
				}, nil
			})}

			if err := probeHTTP(context.Background(), client, false); err != nil {
				t.Fatalf("preflight should pass via Discord gateway fallback on %d, got: %v", blockStatus, err)
			}
			if len(requested) != 2 || requested[1] != discordGatewayEndpoint {
				t.Fatalf("expected fallback to Discord gateway, got: %v", requested)
			}

			// Com requireDiscord=true, o fallback ja valida o Discord sem requisicao duplicada.
			requested = nil
			if err := probeHTTP(context.Background(), client, true); err != nil {
				t.Fatalf("Discord-required preflight failed after fallback: %v", err)
			}
			if len(requested) != 2 {
				t.Fatalf("expected 2 requests without duplicate Discord call, got %d: %v", len(requested), requested)
			}
		})
	}
}

func TestProbeHTTPRejectsWhenBothCloudflareAndDiscordFail(t *testing.T) {
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusForbidden,
			Body:       io.NopCloser(strings.NewReader("blocked")),
			Header:     make(http.Header),
			Request:    req,
		}, nil
	})}

	err := probeHTTP(context.Background(), client, false)
	if class, step := FailureOf(err); class != "http_403" || step != stepPreflight {
		t.Fatalf("generic preflight FailureOf() = %q/%q (err=%v), want http_403/preflight", class, step, err)
	}

	err = probeHTTP(context.Background(), client, true)
	if class, step := FailureOf(err); class != "http_403" || step != stepDiscord {
		t.Fatalf("Discord preflight FailureOf() = %q/%q (err=%v), want http_403/discord", class, step, err)
	}
}

func TestProbeCandidateRejectsMalformedPeerBeforeOpeningTunnel(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	err := ProbeCandidate(ctx, "bad-private-key", api.LogicalServer{Name: "broken"})
	if err == nil || err.Error() != "servidor sem um peer WireGuard utilizável" {
		t.Fatalf("expected malformed peer error, got %v", err)
	}
}

// Cloudflare refuses the measurement endpoint for some shared Proton exits
// (HTTP 403) while Discord works through the same tunnel. For a route the user
// picked, any HTTP answer proves the tunnel, so Discord has the final word.
func TestProbeManualHTTPFallsBackToDiscordWhenTheMeasurementIsRefused(t *testing.T) {
	for _, test := range []struct {
		name            string
		speed, discord  int
		wantClass, step string
		wantCalls       int
	}{
		{"measurement accepted", 200, 0, "", "", 1},
		{"measurement refused, Discord works", 403, 200, "", "", 2},
		{"both refused", 403, 403, "http_403", stepDiscord, 2},
	} {
		t.Run(test.name, func(t *testing.T) {
			calls := 0
			client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
				calls++
				status := test.speed
				if request.URL.String() == discordGatewayEndpoint {
					status = test.discord
				}
				return &http.Response{StatusCode: status, Body: http.NoBody, Header: http.Header{}, Request: request}, nil
			})}
			err := probeManualHTTP(context.Background(), client)
			if class, step := FailureOf(err); class != test.wantClass || step != test.step || calls != test.wantCalls {
				t.Fatalf("failure = %q/%q after %d calls, want %q/%q after %d", class, step, calls, test.wantClass, test.step, test.wantCalls)
			}
		})
	}
	// Without any HTTP answer the tunnel is not proven: no fallback.
	calls := 0
	client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		calls++
		return nil, errors.New("connection reset")
	})}
	if err := probeManualHTTP(context.Background(), client); err == nil || calls != 1 {
		t.Fatalf("err = %v after %d calls, want a failure after one", err, calls)
	}
}
