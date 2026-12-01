package speedtest

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
	"protonvpn-wg-confgen/internal/api"
)

// loopbackPeer starts a userspace WireGuard server on loopback whose netstack
// owns 10.2.0.1, and returns it with the client key and peer it accepts.
func loopbackPeer(t *testing.T) (*netstack.Net, string, api.PhysicalServer, int) {
	t.Helper()
	serverKey, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	clientKey, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tun, tnet, err := netstack.CreateNetTUN([]netip.Addr{netip.MustParseAddr("10.2.0.1")}, nil, 1280)
	if err != nil {
		t.Fatal(err)
	}
	dev := device.NewDevice(tun, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	t.Cleanup(dev.Close)
	err = dev.IpcSet(fmt.Sprintf("private_key=%s\nlisten_port=0\npublic_key=%s\nallowed_ip=10.2.0.2/32\n", hex.EncodeToString(serverKey.Bytes()), hex.EncodeToString(clientKey.PublicKey().Bytes())))
	if err != nil {
		t.Fatal(err)
	}
	if err = dev.Up(); err != nil {
		t.Fatal(err)
	}
	state, err := dev.IpcGet()
	if err != nil {
		t.Fatal(err)
	}
	port := 0
	for _, line := range strings.Split(state, "\n") {
		if strings.HasPrefix(line, "listen_port=") {
			port, _ = strconv.Atoi(strings.TrimPrefix(line, "listen_port="))
		}
	}
	if port == 0 {
		t.Fatal("no UDP listener")
	}
	peer := api.PhysicalServer{EntryIP: "127.0.0.1", X25519PublicKey: base64.StdEncoding.EncodeToString(serverKey.PublicKey().Bytes())}
	return tnet, base64.StdEncoding.EncodeToString(clientKey.Bytes()), peer, port
}

func TestRealUserspaceTunnelTransfers(t *testing.T) {
	tnet, clientKey, peer, port := loopbackPeer(t)
	listener, err := tnet.ListenTCP(&net.TCPAddr{IP: net.ParseIP("10.2.0.1"), Port: 8080})
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: speedHandler(t)}
	defer srv.Close()
	go srv.Serve(listener)
	client, cleanup, handshook, err := tunnelClientPort(clientKey, peer, port)
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	m, err := measureHTTP(ctx, client, "http://10.2.0.1:8080", 65536, 32768)
	if err != nil || capacity(m) <= 0 {
		t.Fatalf("encrypted tunnel transfer failed: %+v %v", m, err)
	}
	if !handshook() {
		t.Fatal("a transfer through the tunnel must report a completed handshake")
	}
}

// With the handshake done, a refused connection inside the tunnel is a
// connection failure, not a dead tunnel.
func TestTunnelWithHandshakeKeepsConnectionFailure(t *testing.T) {
	_, clientKey, peer, port := loopbackPeer(t)
	client, cleanup, handshook, err := tunnelClientPort(clientKey, peer, port)
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, err = measureHTTP(ctx, client, "http://10.2.0.1:8081", 65536, 32768)
	err = withHandshake(err, handshook)
	if class, step := FailureOf(err); class != classConnection || step != stepWarmup {
		t.Fatalf("FailureOf() = %q/%q, want %q/%q (err=%v)", class, step, classConnection, stepWarmup, err)
	}
	if !handshook() {
		t.Fatal("the refused connection came back through a completed handshake")
	}
}

func TestTunnelNeverFallsBackToHostHTTP(t *testing.T) {
	private, _ := ecdh.X25519().GenerateKey(rand.Reader)
	peer, _ := ecdh.X25519().GenerateKey(rand.Reader)
	client, cleanup, handshook, err := tunnelClientPort(base64.StdEncoding.EncodeToString(private.Bytes()), api.PhysicalServer{EntryIP: "127.0.0.1", X25519PublicKey: base64.StdEncoding.EncodeToString(peer.PublicKey().Bytes())}, 1)
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	host, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer host.Close()
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("benchmark escaped to host HTTP")
		w.WriteHeader(200)
	})}
	go server.Serve(host)
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	_, err = request(ctx, client, http.MethodGet, "http://"+host.Addr().String(), nil, 0)
	if err == nil {
		t.Fatal("unconnected tunnel succeeded")
	}
	// Nobody answers the handshake, so the failure is the tunnel's, not the route's.
	if class, _ := FailureOf(withHandshake(err, handshook)); class != classTunnel {
		t.Fatalf("FailureOf() = %q, want %q (err=%v)", class, classTunnel, err)
	}
}
