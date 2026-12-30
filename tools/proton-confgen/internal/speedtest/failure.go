package speedtest

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http/httptrace"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
)

// Failure classes published as errorClass in the progress of every failed
// candidate and counted in the error that ends a run without any success.
// They are short, stable tokens that bug reports are triaged by: add a new
// token instead of renaming one. The README of this tool documents them.
const (
	// No usable WireGuard peer, or the local userspace tunnel could not be
	// built (key, entry IP, netstack). Nothing was sent.
	classConfig = "configuracao"
	// The request failed before any connection was established and the
	// WireGuard handshake with the server never completed.
	classTunnel = "tunel"
	// With the handshake completed, the resolver inside the tunnel returned an
	// error before the budget ran out.
	classDNS = "dns"
	// With the handshake completed, the TCP connection through the tunnel was
	// refused, reset or did not open within the budget, or the connection
	// dropped before the response started.
	classConnection = "conexao"
	// TCP connected through the tunnel, but the TLS handshake failed or timed
	// out.
	classTLS = "tls"
	// Connection ready and request sent, but no response byte arrived within
	// the budget.
	classNoFirstByte = "sem_primeiro_byte"
	// The response started but ended before the expected size (EOF or reset
	// mid-body), or the upload was not sent in full.
	classShortRead = "leitura_curta"
	// The response body was larger than the request allows.
	classInvalidResponse = "resposta_invalida"
	// The candidate budget ran out while a body was in transit (the download
	// being received or the upload being sent), or before the request started.
	classBudget = "tempo_esgotado"
	// Anything else, cancellation included.
	classOther = "outro"
	// A response other than 200 is reported as http_<status>, e.g. http_429.
	classHTTPPrefix = "http_"
)

// Requests published as errorStep: the preflight sends one zero-byte request
// (plus the Discord gateway when required); the measurement sends a warm-up,
// three latency samples, the download and the upload. A configuracao failure
// happens before any request and has no step.
const (
	stepPreflight = "preflight"
	stepDiscord   = "discord"
	stepWarmup    = "aquecimento"
	stepLatency   = "latencia"
	stepDownload  = "download"
	stepUpload    = "upload"
)

// candidateError adds the failure class and the failed request to an error
// without changing its message, which callers and clients still display and
// match on.
type candidateError struct {
	class string
	step  string
	// connecting marks a request that failed before a connection existed;
	// only then can a missing WireGuard handshake explain the failure.
	connecting bool
	err        error
}

func (e *candidateError) Error() string { return e.err.Error() }
func (e *candidateError) Unwrap() error { return e.err }

// FailureOf returns the failure class and the failed request of a candidate
// error, or empty strings for nil. Errors that did not go through the
// classified path count as the candidate budget when it expired, otherwise as
// "outro".
func FailureOf(err error) (class, step string) {
	if err == nil {
		return "", ""
	}
	var failure *candidateError
	if errors.As(err, &failure) {
		return failure.class, failure.step
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return classBudget, ""
	}
	return classOther, ""
}

func configFailure(err error) error {
	return &candidateError{class: classConfig, err: err}
}

func httpFailure(status int, err error) error {
	return &candidateError{class: classHTTPPrefix + strconv.Itoa(status), err: err}
}

// refusedByHost reports a probe that ended in HTTP 4xx. The tunnel carried an
// answer back, so its handshake worked, and after a 403 or 429 probeHTTP has
// already asked Discord through it. A 5xx is left out: a server error may be
// gone seconds later.
func refusedByHost(err error) bool {
	class, _ := FailureOf(err)
	return strings.HasPrefix(class, classHTTPPrefix+"4")
}

// failureAt records the request that failed. err must be non-nil.
func failureAt(err error, step string) *candidateError {
	var failure *candidateError
	if !errors.As(err, &failure) {
		failure = &candidateError{class: classOther, err: err}
	}
	failure.step = step
	return failure
}

// withHandshake turns a failure that happened before any connection into a
// tunnel failure when the WireGuard handshake never completed. It only reads
// the device state after the request already failed.
func withHandshake(err error, handshook func() bool) error {
	var failure *candidateError
	if errors.As(err, &failure) && failure.connecting && handshook != nil && !handshook() {
		failure.class = classTunnel
	}
	return err
}

// requestTrace records how far one request got. The hooks run on transport
// goroutines, and a dial may go on after the request gave up, so the flags
// are atomic and read once, when the request fails.
type requestTrace struct {
	tlsStarted atomic.Bool
	connected  atomic.Bool
	firstByte  atomic.Bool
}

func (t *requestTrace) attach(ctx context.Context) context.Context {
	return httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{
		TLSHandshakeStart:    func() { t.tlsStarted.Store(true) },
		GotConn:              func(httptrace.GotConnInfo) { t.connected.Store(true) },
		GotFirstResponseByte: func() { t.firstByte.Store(true) },
	})
}

// classifyRequest classifies a request that returned no response. A timeout
// is attributed to the stage where the budget ran out; any other error keeps
// its nature. expiredBefore means the budget was already gone when the request
// started; uploadPending means the request body was not consumed in full.
func classifyRequest(ctx context.Context, err error, trace *requestTrace, expiredBefore, uploadPending bool) *candidateError {
	failure := &candidateError{err: err}
	timedOut := isTimeout(ctx, err)
	switch {
	case errors.Is(err, context.Canceled) || errors.Is(ctx.Err(), context.Canceled):
		failure.class = classOther
	case expiredBefore:
		failure.class = classBudget
	case trace.firstByte.Load():
		failure.class = classShortRead
		if timedOut {
			failure.class = classBudget
		}
	case trace.connected.Load():
		switch {
		case !timedOut:
			failure.class = classConnection
		case uploadPending:
			failure.class = classBudget
		default:
			failure.class = classNoFirstByte
		}
	case trace.tlsStarted.Load():
		failure.class = classTLS
	default:
		failure.connecting = true
		failure.class = classConnection
		var dnsErr *net.DNSError
		if errors.As(err, &dnsErr) {
			failure.class = classDNS
		}
	}
	return failure
}

// bodyFailure classifies an error while the response body was being read.
func bodyFailure(ctx context.Context, err error) error {
	class := classShortRead
	if isTimeout(ctx, err) {
		class = classBudget
	}
	return &candidateError{class: class, err: err}
}

func isTimeout(ctx context.Context, err error) bool {
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	return errors.As(err, &netErr) && netErr.Timeout()
}

// failureSummary formats how many candidates failed per class, most frequent
// first: "6 tempo_esgotado, 4 sem_primeiro_byte, 2 http_429".
func failureSummary(counts map[string]int) string {
	classes := make([]string, 0, len(counts))
	for class := range counts {
		classes = append(classes, class)
	}
	slices.SortFunc(classes, func(a, b string) int {
		if byCount := cmp.Compare(counts[b], counts[a]); byCount != 0 {
			return byCount
		}
		return strings.Compare(a, b)
	})
	parts := make([]string, len(classes))
	for index, class := range classes {
		parts[index] = fmt.Sprintf("%d %s", counts[class], class)
	}
	return strings.Join(parts, ", ")
}

// withFailureSummary appends the count by class to the error that ends a run
// without any success. The original message stays first, so clients that
// match on it keep working, and errors.Is still reaches the wrapped error.
func withFailureSummary(err error, counts map[string]int) error {
	if err == nil || len(counts) == 0 {
		return err
	}
	return fmt.Errorf("%w (%s)", err, failureSummary(counts))
}
