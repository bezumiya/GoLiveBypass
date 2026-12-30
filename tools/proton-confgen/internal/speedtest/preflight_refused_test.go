package speedtest

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"

	"protonvpn-wg-confgen/internal/api"
)

// probeCounter answers every route with the error registered for it and counts
// how many times each one was probed.
type probeCounter struct {
	mu     sync.Mutex
	probes map[string]int
	errs   map[string]error
}

func (p *probeCounter) probe(_ context.Context, _ string, server api.LogicalServer) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.probes == nil {
		p.probes = map[string]int{}
	}
	p.probes[server.Name]++
	return p.errs[server.Name]
}

// In #542 the host refused again, seconds later, all 8 refused routes that were
// probed twice. Each repeated probe costs a new tunnel, so one answer is enough.
func TestConcurrentPreflightDoesNotProbeARefusedRouteTwice(t *testing.T) {
	counter := &probeCounter{errs: map[string]error{}}
	candidates := []api.LogicalServer{{Name: "ok"}}
	for index := range 11 {
		name := fmt.Sprintf("refused-%02d", index)
		candidates = append(candidates, api.LogicalServer{Name: name})
		counter.errs[name] = failureAt(httpFailure(403, errors.New("medição HTTP 403")), stepPreflight)
	}

	var failed []ProgressEvent
	got, err := filterReachableCandidatesWithConcurrency(context.Background(), "private-key", candidates, 12, 4, counter.probe, func(event ProgressEvent) {
		if event.Status == "failed" {
			failed = append(failed, event)
		}
	})
	if err != nil || len(got) != 1 || got[0].Name != "ok" {
		t.Fatalf("got=%v err=%v", got, err)
	}
	for _, candidate := range candidates {
		if counter.probes[candidate.Name] != 1 {
			t.Errorf("%s probed %d times, want 1", candidate.Name, counter.probes[candidate.Name])
		}
	}
	if len(failed) != 11 {
		t.Fatalf("%d failure events for 11 refused routes", len(failed))
	}
}

// When every route is refused the run still ends with the count by class, which
// is what the bug reports and the GUI read.
func TestConcurrentPreflightReportsWhenEveryRouteIsRefused(t *testing.T) {
	refused := failureAt(httpFailure(403, errors.New("medição HTTP 403")), stepPreflight)
	counter := &probeCounter{errs: map[string]error{"a": refused, "b": refused}}
	_, err := filterReachableCandidatesWithConcurrency(context.Background(), "private-key", []api.LogicalServer{{Name: "a"}, {Name: "b"}}, 2, 2, counter.probe, nil)
	if err == nil || err.Error() != "nenhum candidato respondeu pelo túnel na verificação rápida (2 http_403)" {
		t.Fatalf("err=%v", err)
	}
	if counter.probes["a"] != 1 || counter.probes["b"] != 1 {
		t.Fatalf("probes=%v, want one per route", counter.probes)
	}
}

// Everything that can succeed on a second try keeps the serial retry: a tunnel
// or connection failure (two handshakes with the same key may collide) and a
// server error, which is temporary by definition. A refused route listed before
// them does not end the retries.
func TestConcurrentPreflightStillRetriesOtherFailures(t *testing.T) {
	refused := failureAt(httpFailure(429, errors.New("medição HTTP 429")), stepPreflight)
	for name, failure := range map[string]error{
		"tunnel":     failureAt(&candidateError{class: classTunnel, err: errors.New("sem handshake")}, stepPreflight),
		"connection": failureAt(&candidateError{class: classConnection, err: errors.New("conexão recusada")}, stepPreflight),
		"budget":     failureAt(&candidateError{class: classBudget, err: context.DeadlineExceeded}, stepPreflight),
		"http 503":   failureAt(httpFailure(503, errors.New("medição HTTP 503")), stepPreflight),
	} {
		t.Run(name, func(t *testing.T) {
			counter := &probeCounter{errs: map[string]error{"refused": refused, "flaky": failure}}
			got, err := filterReachableCandidatesWithConcurrency(context.Background(), "private-key", []api.LogicalServer{{Name: "refused"}, {Name: "ok"}, {Name: "flaky"}}, 3, 2, counter.probe, nil)
			if err != nil || len(got) != 1 {
				t.Fatalf("got=%v err=%v", got, err)
			}
			if counter.probes["refused"] != 1 || counter.probes["ok"] != 1 || counter.probes["flaky"] != 2 {
				t.Fatalf("probes=%v, want refused and ok once and flaky twice", counter.probes)
			}
		})
	}
}
