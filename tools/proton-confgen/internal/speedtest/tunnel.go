// Package speedtest measures HTTPS transfers through isolated userspace
// WireGuard tunnels. It never installs a host interface or a system route.
package speedtest

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"protonvpn-wg-confgen/internal/api"
	"protonvpn-wg-confgen/internal/constants"

	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

func keyHex(value string) (string, error) {
	decoded, err := base64.StdEncoding.DecodeString(value)
	if err != nil || len(decoded) != 32 {
		return "", errors.New("chave WireGuard inválida")
	}
	return hex.EncodeToString(decoded), nil
}

// tunnelClient returns the HTTP client bound to a new userspace tunnel, the
// function that closes it, and one that reports whether the WireGuard
// handshake ever completed (used only to classify a failure).
func tunnelClient(privateKey string, peer api.PhysicalServer) (*http.Client, func(), func() bool, error) {
	return tunnelClientPort(privateKey, peer, constants.WireGuardPort)
}

func tunnelClientPort(privateKey string, peer api.PhysicalServer, port int) (*http.Client, func(), func() bool, error) {
	private, err := keyHex(privateKey)
	if err != nil {
		return nil, nil, nil, err
	}
	public, err := keyHex(strings.TrimSpace(peer.X25519PublicKey))
	if err != nil {
		return nil, nil, nil, err
	}
	ip, err := netip.ParseAddr(strings.TrimSpace(peer.EntryIP))
	if err != nil {
		return nil, nil, nil, errors.New("IP de entrada inválido")
	}
	tun, tnet, err := netstack.CreateNetTUN(
		[]netip.Addr{netip.MustParsePrefix(constants.WireGuardIPv4).Addr()},
		[]netip.Addr{netip.MustParseAddr(constants.DefaultDNSIPv4)}, 1280,
	)
	if err != nil {
		return nil, nil, nil, errors.New("não foi possível criar o túnel de medição")
	}
	dev := device.NewDevice(tun, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	uapi := fmt.Sprintf("private_key=%s\npublic_key=%s\nallowed_ip=0.0.0.0/0\nendpoint=%s\n", private, public, net.JoinHostPort(ip.String(), strconv.Itoa(port)))
	if err := dev.IpcSet(uapi); err != nil {
		dev.Close()
		return nil, nil, nil, errors.New("falha ao configurar túnel de medição")
	}
	if err := dev.Up(); err != nil {
		dev.Close()
		return nil, nil, nil, errors.New("falha ao iniciar túnel de medição")
	}
	transport := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, _, address string) (net.Conn, error) {
			return tnet.DialContext(ctx, "tcp4", address)
		},
		TLSHandshakeTimeout: 4 * time.Second,
		DisableCompression:  true,
		ForceAttemptHTTP2:   true,
	}
	client := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return errors.New("redirecionamento recusado") }}
	handshook := func() bool { return handshakeCompleted(dev) }
	return client, func() { transport.CloseIdleConnections(); dev.Close() }, handshook, nil
}

// handshakeCompleted reads the device state (UAPI get, no packet sent) and
// reports whether the handshake with the single peer ever completed. When the
// state cannot be read it answers true, so a failure is never blamed on the
// tunnel without evidence. The state includes the private key: only the
// handshake line is looked at, and nothing of it is returned or logged.
func handshakeCompleted(dev *device.Device) bool {
	state, err := dev.IpcGet()
	if err != nil {
		return true
	}
	for line := range strings.Lines(state) {
		if value, found := strings.CutPrefix(strings.TrimSpace(line), "last_handshake_time_sec="); found {
			return value != "0"
		}
	}
	return false
}
