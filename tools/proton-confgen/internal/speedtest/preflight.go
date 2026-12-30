package speedtest

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"protonvpn-wg-confgen/internal/api"
	"protonvpn-wg-confgen/internal/vpn"
)

const (
	// A zero-byte request proves the expensive parts that an IP ping cannot:
	// the WireGuard peer key, UDP handshake, DNS and the HTTPS path used by the
	// real transfer. A cold userspace handshake can take a few seconds, so do
	// not use the 1.2s ping budget here. The optimized pool retries rejected
	// handshakes serially because Proton can briefly reject several tunnels
	// opened with the same freshly registered client key.
	candidateProbeTimeout = 6 * time.Second
	// A manual selection has no second candidate to fall back on: the user
	// picked this exact route and a rejection is final, so it gets the wider
	// budget the GUI, the plugin and the macOS service already allow. The
	// tunnel only starts on the first packet, so this window has to cover a
	// cold handshake, DNS and TLS to a distant free server.
	manualProbeTimeout     = 15 * time.Second
	discordGatewayEndpoint = "https://discord.com/api/v9/gateway"
)

// ProbeCandidate performs the lightweight tunnel check used before the
// bandwidth comparison. It never creates a host interface or a system route.
func ProbeCandidate(ctx context.Context, privateKey string, server api.LogicalServer) error {
	return probeCandidate(ctx, privateKey, server, candidateProbeTimeout, func(ctx context.Context, client *http.Client) error {
		return probeHTTP(ctx, client, false)
	})
}

// ProbeCandidateForDiscord also rejects routes that cannot reach Discord's
// gateway API through the same userspace tunnel.
func ProbeCandidateForDiscord(ctx context.Context, privateKey string, server api.LogicalServer) error {
	return probeCandidate(ctx, privateKey, server, candidateProbeTimeout, func(ctx context.Context, client *http.Client) error {
		return probeHTTP(ctx, client, true)
	})
}

// ProbeManualCandidate probes the exact route the user chose. It is separate
// from ProbeCandidate so the wider manual budget cannot leak into the
// automatic finalist triage, which keeps its bounded 6 s check.
func ProbeManualCandidate(ctx context.Context, privateKey string, server api.LogicalServer) error {
	return probeCandidate(ctx, privateKey, server, manualProbeTimeout, probeManualHTTP)
}

func probeCandidate(ctx context.Context, privateKey string, server api.LogicalServer, budget time.Duration, probe func(context.Context, *http.Client) error) error {
	peer := vpn.GetBestWireGuardPhysicalServer(&server)
	if peer == nil {
		return configFailure(errors.New("servidor sem um peer WireGuard utilizável"))
	}
	client, closeTunnel, handshook, err := tunnelClient(privateKey, *peer)
	if err != nil {
		return configFailure(err)
	}
	defer closeTunnel()
	probeCtx, cancel := context.WithTimeout(ctx, budget)
	defer cancel()
	return withHandshake(probe(probeCtx, client), handshook)
}

func isEndpointBlockError(err error) bool {
	class, _ := FailureOf(err)
	return class == "http_403" || class == "http_429"
}

func probeHTTP(ctx context.Context, client *http.Client, requireDiscord bool) error {
	discordVerified := false
	if _, err := request(ctx, client, http.MethodGet, speedEndpoint+"/__down?bytes=0", nil, 0); err != nil {
		if !isEndpointBlockError(err) {
			return failureAt(err, stepPreflight)
		}
		// O WAF/rate-limit da Cloudflare em speed.cloudflare.com (403/429) em IPs
		// gratuitos da Proton não indica túnel quebrado: confirma o túnel contra o
		// gateway HTTPS do próprio Discord.
		if _, discordErr := request(ctx, client, http.MethodGet, discordGatewayEndpoint, nil, -1); discordErr != nil {
			if requireDiscord {
				failure := failureAt(discordErr, stepDiscord)
				failure.err = errors.New("Discord HTTPS inacessível pelo túnel")
				return failure
			}
			return failureAt(err, stepPreflight)
		}
		discordVerified = true
	}
	if !requireDiscord || discordVerified {
		return nil
	}
	return probeDiscord(ctx, client)
}

// probeManualHTTP proves the exact route the user picked. Cloudflare refuses
// the measurement endpoint (HTTP 403) for some shared Proton exits that reach
// Discord normally. Nothing is measured here, so any HTTP answer already
// proves the tunnel and Discord itself decides.
func probeManualHTTP(ctx context.Context, client *http.Client) error {
	err := probeHTTP(ctx, client, false)
	if class, _ := FailureOf(err); !strings.HasPrefix(class, classHTTPPrefix) {
		return err
	}
	return probeDiscord(ctx, client)
}

func probeDiscord(ctx context.Context, client *http.Client) error {
	if _, err := request(ctx, client, http.MethodGet, discordGatewayEndpoint, nil, -1); err != nil {
		// The message stays generic; the class keeps what the request saw.
		failure := failureAt(err, stepDiscord)
		failure.err = errors.New("Discord HTTPS inacessível pelo túnel")
		return failure
	}
	return nil
}

// FilterReachableCandidates removes ping finalists whose WireGuard tunnel or
// measurement endpoint does not answer a zero-byte request. Every finalist is
// probed, even after the requested number of healthy routes is reached, so the
// progress stream reflects the complete tunnel triage. The input order is
// preserved, so the preceding ping ranking remains the tie-breaker for which
// healthy routes reach the full speed test.
func FilterReachableCandidates(ctx context.Context, privateKey string, candidates []api.LogicalServer, limit int, progress ProgressFunc) ([]api.LogicalServer, error) {
	return filterReachableCandidates(ctx, privateKey, candidates, limit, ProbeCandidate, progress)
}

// FilterReachableCandidatesConcurrent uses a small probe pool to overlap
// handshakes to different Proton endpoints. Any failed concurrent probe is
// retried serially before selection, because a server may reject two handshakes
// made with the same client key at once. A route the host refused with HTTP 4xx
// is not retried: its handshake worked. The serial public function remains the
// conservative default for callers that do not need the optimization.
func FilterReachableCandidatesConcurrent(ctx context.Context, privateKey string, candidates []api.LogicalServer, limit, concurrency int, progress ProgressFunc) ([]api.LogicalServer, error) {
	return filterReachableCandidatesWithConcurrency(ctx, privateKey, candidates, limit, max(1, concurrency), ProbeCandidate, progress)
}

// FilterDiscordReachableCandidatesConcurrent applies the same tunnel triage
// while requiring the Discord HTTPS path used by the Windows plugin.
func FilterDiscordReachableCandidatesConcurrent(ctx context.Context, privateKey string, candidates []api.LogicalServer, limit, concurrency int, progress ProgressFunc) ([]api.LogicalServer, error) {
	return filterReachableCandidatesWithConcurrency(ctx, privateKey, candidates, limit, max(1, concurrency), ProbeCandidateForDiscord, progress)
}

type candidateProbeFunc func(context.Context, string, api.LogicalServer) error

func filterReachableCandidates(ctx context.Context, privateKey string, candidates []api.LogicalServer, limit int, probe candidateProbeFunc, progress ProgressFunc) ([]api.LogicalServer, error) {
	return filterReachableCandidatesWithConcurrency(ctx, privateKey, candidates, limit, 1, probe, progress)
}

func filterReachableCandidatesWithConcurrency(ctx context.Context, privateKey string, candidates []api.LogicalServer, limit, concurrency int, probe candidateProbeFunc, progress ProgressFunc) ([]api.LogicalServer, error) {
	if len(candidates) == 0 {
		return nil, errors.New("nenhum candidato elegível para a verificação rápida")
	}
	target := min(max(0, limit), len(candidates))
	if target == 0 {
		return nil, errors.New("limite de candidatos inválido")
	}

	passed := make([]bool, len(candidates))
	errorsByIndex := make([]error, len(candidates))
	tested, succeeded := 0, 0
	if progress != nil {
		progress(ProgressEvent{Phase: "preparing", Total: len(candidates), Tested: 0, Succeeded: 0})
	}
	probeOne := func(index int) error {
		probeCtx, cancel := context.WithTimeout(ctx, candidateProbeTimeout)
		defer cancel()
		return probe(probeCtx, privateKey, candidates[index])
	}

	// The default path is intentionally simple and fully serial. The optimized
	// path records every result first, so failed parallel handshakes can be
	// retried one at a time without changing the ping order used for selection.
	if concurrency <= 1 {
		for index := range candidates {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			started := time.Now()
			err := probeOne(index)
			tested++
			elapsedMs := max(0, int(time.Since(started).Milliseconds()))
			errorsByIndex[index] = err
			if err == nil {
				passed[index] = true
				succeeded++
			}
			emitPreflightProgress(progress, candidates[index].Name, len(candidates), tested, succeeded, err, elapsedMs)
		}
	} else {
		workers := min(max(1, concurrency), len(candidates))
		type outcome struct {
			index     int
			err       error
			elapsedMs int
		}
		jobs := make(chan int)
		outcomes := make(chan outcome, len(candidates))
		var wg sync.WaitGroup
		for range workers {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for index := range jobs {
					if ctx.Err() != nil {
						continue
					}
					started := time.Now()
					err := probeOne(index)
					outcomes <- outcome{index: index, err: err, elapsedMs: max(0, int(time.Since(started).Milliseconds()))}
				}
			}()
		}
		go func() {
			defer close(outcomes)
			defer wg.Wait()
			defer close(jobs)
			for index := range candidates {
				select {
				case jobs <- index:
				case <-ctx.Done():
					return
				}
			}
		}()
		for result := range outcomes {
			tested++
			errorsByIndex[result.index] = result.err
			if result.err == nil {
				passed[result.index] = true
				succeeded++
			}
			emitPreflightProgress(progress, candidates[result.index].Name, len(candidates), tested, succeeded, result.err, result.elapsedMs)
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		for index, err := range errorsByIndex {
			if err == nil || refusedByHost(err) {
				continue
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			started := time.Now()
			retryErr := probeOne(index)
			elapsedMs := max(0, int(time.Since(started).Milliseconds()))
			errorsByIndex[index] = retryErr
			if retryErr == nil && !passed[index] {
				passed[index] = true
				succeeded++
				// tested already includes this route's first attempt. Emit the
				// corrected status without inflating the total counter.
				emitPreflightProgress(progress, candidates[index].Name, len(candidates), tested, succeeded, nil, elapsedMs)
			} else if retryErr != nil {
				// The serial retry may fail for another reason than the
				// overlapping attempt; publish it, again without counting twice.
				emitPreflightProgress(progress, candidates[index].Name, len(candidates), tested, succeeded, retryErr, elapsedMs)
			}
		}
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if succeeded == 0 {
		failures := map[string]int{}
		for _, err := range errorsByIndex {
			if err != nil {
				class, _ := FailureOf(err)
				failures[class]++
			}
		}
		return nil, withFailureSummary(errors.New("nenhum candidato respondeu pelo túnel na verificação rápida"), failures)
	}

	selected := make([]api.LogicalServer, 0, min(target, succeeded))
	for index, candidate := range candidates {
		if !passed[index] {
			continue
		}
		selected = append(selected, candidate)
		if len(selected) == target {
			break
		}
	}
	if len(selected) == 0 {
		return nil, errors.New("nenhum candidato selecionado para a medição")
	}
	return selected, nil
}

func emitPreflightProgress(progress ProgressFunc, server string, total, tested, succeeded int, err error, elapsedMs int) {
	if progress == nil {
		return
	}
	status := "failed"
	if err == nil {
		status = "success"
	}
	errorClass, errorStep := FailureOf(err)
	progress(ProgressEvent{
		Phase:      "preparing",
		Total:      total,
		Tested:     tested,
		Succeeded:  succeeded,
		Server:     server,
		ElapsedMs:  elapsedMs,
		Status:     status,
		ErrorClass: errorClass,
		ErrorStep:  errorStep,
	})
}
