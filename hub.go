package main

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const (
	roomSize     = 3 // two devices, and a third that is told "busy"
	maxRooms     = 1000
	maxPerIP     = 20
	maxMessage   = 64 << 10 // an SDP is a few KB
	maxFrames    = 400      // a test needs about 30
	roomLifetime = 15 * time.Minute
	writeTimeout = 10 * time.Second
)

var roomPattern = regexp.MustCompile(`^[2-9A-HJ-NP-Z]{6}$`)

// hub passes the greeting of two browsers on to each other. A room is the short
// code on the first device's screen; nothing is stored or logged.
type hub struct {
	cfg   config
	mu    sync.Mutex
	rooms map[string]map[*client]struct{}
	perIP map[string]int
}

type client struct {
	out chan []byte
}

func newHub(cfg config) *hub {
	return &hub{cfg: cfg, rooms: map[string]map[*client]struct{}{}, perIP: map[string]int{}}
}

func (h *hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	room := r.URL.Query().Get("room")
	if !roomPattern.MatchString(room) {
		http.Error(w, "bad room", http.StatusBadRequest)
		return
	}
	ip := h.visitor(r)
	c := &client{out: make(chan []byte, 64)}
	if status := h.join(room, ip.String(), c); status != 0 {
		http.Error(w, http.StatusText(status), status)
		return
	}
	defer h.leave(room, ip.String(), c)

	// Accept refuses pages of other sites (the Origin header must match).
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(maxMessage)
	ctx, cancel := context.WithTimeout(context.Background(), roomLifetime)
	defer cancel()

	joined := map[string]any{"type": "joined", "stun": h.cfg.stun}
	// Browsers hide their address in the local network behind a random
	// "….local" name, which many Wi-Fi networks do not pass on. The device is
	// told the address the server sees, so that the other one can reach it.
	if ip.IsPrivate() || ip.IsLinkLocalUnicast() {
		joined["ip"] = ip.WithZone("").String()
	}
	hello, _ := json.Marshal(joined)
	if write(ctx, conn, hello) != nil {
		return
	}
	go func() {
		defer cancel()
		for {
			select {
			case <-ctx.Done():
				return
			case m := <-c.out:
				if write(ctx, conn, m) != nil {
					return
				}
			}
		}
	}()
	for n := 0; n < maxFrames; n++ {
		kind, m, err := conn.Read(ctx)
		if err != nil || kind != websocket.MessageText {
			return
		}
		h.pass(room, c, m)
	}
}

func write(ctx context.Context, conn *websocket.Conn, m []byte) error {
	ctx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	return conn.Write(ctx, websocket.MessageText, m)
}

func (h *hub) join(room, ip string, c *client) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	members, known := h.rooms[room]
	if h.perIP[ip] >= maxPerIP || len(members) >= roomSize {
		return http.StatusTooManyRequests
	}
	if !known {
		if len(h.rooms) >= maxRooms {
			return http.StatusServiceUnavailable
		}
		members = map[*client]struct{}{}
		h.rooms[room] = members
	}
	members[c] = struct{}{}
	h.perIP[ip]++
	return 0
}

func (h *hub) leave(room, ip string, c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.rooms[room], c)
	if len(h.rooms[room]) == 0 {
		delete(h.rooms, room)
	}
	if h.perIP[ip]--; h.perIP[ip] <= 0 {
		delete(h.perIP, ip)
	}
}

func (h *hub) pass(room string, from *client, m []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.rooms[room] {
		if c == from {
			continue
		}
		select {
		case c.out <- m:
		default: // it does not read any more
		}
	}
}

func (h *hub) visitor(r *http.Request) netip.Addr {
	if h.cfg.proxy {
		// The last entry is the one our own proxy added.
		list := strings.Split(r.Header.Get("X-Forwarded-For"), ",")
		if ip, err := netip.ParseAddr(strings.TrimSpace(list[len(list)-1])); err == nil {
			return ip.Unmap()
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return netip.Addr{}
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return netip.Addr{}
	}
	return ip.Unmap()
}
