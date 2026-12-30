package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

const room = "ABC234"

func serve(t *testing.T, cfg config) string {
	t.Helper()
	s := httptest.NewServer(newHandler(cfg))
	t.Cleanup(s.Close)
	return s.URL
}

func dial(t *testing.T, base, room string, header http.Header) (*websocket.Conn, map[string]any) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+"/ws?room="+room, &websocket.DialOptions{HTTPHeader: header})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	_, m, err := c.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var joined map[string]any
	if err := json.Unmarshal(m, &joined); err != nil || joined["type"] != "joined" {
		t.Fatalf("first message %q: %v", m, err)
	}
	return c, joined
}

func status(t *testing.T, base, path string, header http.Header) int {
	t.Helper()
	r, _ := http.NewRequest("GET", base+path, nil)
	for k, v := range header {
		r.Header[k] = v
	}
	res, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, res.Body)
	return res.StatusCode
}

func TestMessagesStayInTheirRoom(t *testing.T) {
	base := serve(t, config{})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	a, _ := dial(t, base, room, nil)
	b, _ := dial(t, base, room, nil)
	other, _ := dial(t, base, "FFF222", nil)
	if err := a.Write(ctx, websocket.MessageText, []byte("hello")); err != nil {
		t.Fatal(err)
	}
	if _, m, err := b.Read(ctx); err != nil || string(m) != "hello" {
		t.Fatalf("the second device got %q, %v", m, err)
	}
	for name, c := range map[string]*websocket.Conn{"another room": other, "the sender": a} {
		short, stop := context.WithTimeout(ctx, 200*time.Millisecond)
		if _, m, err := c.Read(short); err == nil {
			t.Errorf("%s got %q", name, m)
		}
		stop()
	}
}

func TestRefusals(t *testing.T) {
	base := serve(t, config{})
	for _, bad := range []string{"", "ABC", "ABC1O0", "abc234", "ABC2345"} {
		if got := status(t, base, "/ws?room="+bad, nil); got != 400 {
			t.Errorf("room %q answers %d", bad, got)
		}
	}
	for range roomSize {
		dial(t, base, room, nil)
	}
	if got := status(t, base, "/ws?room="+room, nil); got != 429 {
		t.Errorf("a full room answers %d", got)
	}
	upgrade := http.Header{"Connection": {"Upgrade"}, "Upgrade": {"websocket"}, "Sec-Websocket-Version": {"13"},
		"Sec-Websocket-Key": {"dGhlIHNhbXBsZSBub25jZQ=="}, "Origin": {"https://other.example"}}
	if got := status(t, base, "/ws?room="+"GGG222", upgrade); got != 403 {
		t.Errorf("a page of another site answers %d", got)
	}
}

func TestRoomsAreForgotten(t *testing.T) {
	h := newHub(config{})
	c := &client{out: make(chan []byte, 1)}
	if h.join(room, "10.0.0.2", c) != 0 {
		t.Fatal("not joined")
	}
	h.leave(room, "10.0.0.2", c)
	if len(h.rooms) != 0 || len(h.perIP) != 0 {
		t.Fatalf("left behind: %v %v", h.rooms, h.perIP)
	}
}

func TestOnlyPrivateAddressesAreTold(t *testing.T) {
	base := serve(t, config{proxy: true, stun: []string{"stun:stun.example.org"}})
	for header, want := range map[string]any{
		"192.168.1.20":              "192.168.1.20",
		"203.0.113.9":               nil,
		"192.168.1.20, 203.0.113.9": nil, // only the last one is our proxy's word
		"fe80::1%en0":               "fe80::1",
		"nonsense":                  nil,
	} {
		c, joined := dial(t, base, room, http.Header{"X-Forwarded-For": {header}})
		if joined["ip"] != want {
			t.Errorf("%q: told %v, want %v", header, joined["ip"], want)
		}
		if s, _ := joined["stun"].([]any); len(s) != 1 {
			t.Errorf("STUN servers: %v", joined["stun"])
		}
		c.CloseNow()
		time.Sleep(20 * time.Millisecond)
	}
	// Without -proxy the header is anybody's claim.
	if _, joined := dial(t, serve(t, config{}), room, http.Header{"X-Forwarded-For": {"192.168.1.20"}}); joined["ip"] != nil {
		t.Errorf("told %v without a proxy", joined["ip"])
	}
}

func TestAddressForOtherDevices(t *testing.T) {
	res, err := http.Get(serve(t, config{url: "http://10.0.0.5:8090/"}) + "/config")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var got struct {
		URL       string
		Addresses []string
	}
	if err := json.NewDecoder(res.Body).Decode(&got); err != nil || got.URL != "http://10.0.0.5:8090/" || got.Addresses == nil {
		t.Fatalf("%+v, %v", got, err)
	}
}

func TestPages(t *testing.T) {
	base := serve(t, config{})
	for path, want := range map[string]int{"/": 200, "/app.js": 200, "/test.js": 200, "/qr.js": 200, "/healthz": 200, "/config": 200, "/main.go": 404} {
		if got := status(t, base, path, nil); got != want {
			t.Errorf("%s answers %d, want %d", path, got, want)
		}
	}
}
