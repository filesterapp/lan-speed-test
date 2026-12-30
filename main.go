// lan-speed-test measures the speed between two devices, in their browsers.
//
// The server only hands out the page and introduces the two browsers to each
// other. The test data goes straight from one device to the other over WebRTC.
package main

import (
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"
)

//go:embed web
var webFiles embed.FS

var version = "dev"

type config struct {
	stun  []string // STUN servers the browsers may ask; none by default
	proxy bool     // trust X-Forwarded-For
	url   string   // address for other devices, when we cannot know it (Docker)
}

func main() {
	listen := flag.String("listen", ":8090", "address to listen on")
	stun := flag.String("stun", "", "comma-separated STUN servers, only needed for tests over the internet (e.g. stun:stun.example.org:3478)")
	url := flag.String("url", "", "address other devices open, for the QR code of a page opened as localhost (e.g. http://192.168.1.10:8090/)")
	proxy := flag.Bool("proxy", false, "behind a reverse proxy: take the visitor's address from X-Forwarded-For")
	health := flag.Bool("health", false, "ask the server running on -listen whether it is well, then exit; for container health checks")
	showVersion := flag.Bool("version", false, "print the version and exit")
	flag.Parse()
	if *showVersion {
		fmt.Println(version)
		return
	}
	if *health {
		if err := checkHealth(*listen); err != nil {
			log.Fatal(err)
		}
		return
	}

	cfg := config{proxy: *proxy}
	if *url != "" {
		cfg.url = strings.TrimRight(*url, "/") + "/"
	}
	for _, s := range strings.Split(*stun, ",") {
		if s = strings.TrimSpace(s); s != "" {
			cfg.stun = append(cfg.stun, s)
		}
	}
	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		log.Fatal(err)
	}
	_, port, _ := net.SplitHostPort(ln.Addr().String())

	fmt.Println("LAN speed test is running. Open one of these on the first device:")
	fmt.Printf("  http://localhost:%s\n", port)
	for _, ip := range lanAddresses() {
		fmt.Printf("  http://%s\n", net.JoinHostPort(ip, port))
	}
	srv := &http.Server{Handler: newHandler(cfg), ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.Serve(ln))
}

// checkHealth asks the server listening on that address. The container image
// has no shell and no curl, so the program checks itself.
func checkHealth(listen string) error {
	host, port, err := net.SplitHostPort(listen)
	if err != nil {
		return err
	}
	if ip := net.ParseIP(host); host == "" || (ip != nil && ip.IsUnspecified()) {
		host = "localhost"
	}
	client := http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://" + net.JoinHostPort(host, port) + "/healthz")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("health check: %s", res.Status)
	}
	return nil
}

func newHandler(cfg config) http.Handler {
	web, err := fs.Sub(webFiles, "web")
	if err != nil {
		panic(err) // part of the binary
	}
	files := http.FileServerFS(web)
	mux := http.NewServeMux()
	mux.Handle("GET /ws", newHub(cfg))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprintln(w, "ok") })
	// Where another device can reach this server: the page uses it for its QR
	// code when it was opened as "localhost".
	mux.HandleFunc("GET /config", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(map[string]any{"url": cfg.url, "addresses": lanAddresses()})
	})
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-cache")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'")
		files.ServeHTTP(w, r)
	})
	return mux
}

// lanAddresses lists this machine's private IPv4 addresses, the ones of real
// network cards before those of containers and virtual machines.
func lanAddresses() []string {
	var first, last []string
	interfaces, err := net.Interfaces()
	if err != nil {
		return []string{}
	}
	for _, i := range interfaces {
		if i.Flags&net.FlagUp == 0 || i.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 {
			continue
		}
		addrs, err := i.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			prefix, err := netip.ParsePrefix(a.String())
			if err != nil || !prefix.Addr().Is4() || !prefix.Addr().IsPrivate() {
				continue
			}
			if virtual(i.Name) {
				last = append(last, prefix.Addr().String())
			} else {
				first = append(first, prefix.Addr().String())
			}
		}
	}
	return append(append([]string{}, first...), last...)
}

func virtual(name string) bool {
	for _, p := range []string{"docker", "br-", "bridge", "veth", "virbr", "vmnet", "vboxnet", "cni", "flannel", "vEthernet"} {
		if strings.HasPrefix(name, p) {
			return true
		}
	}
	return false
}
