package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCheckHealth(t *testing.T) {
	srv := httptest.NewServer(newHandler(config{}))
	addr := strings.TrimPrefix(srv.URL, "http://")
	if err := checkHealth(addr); err != nil {
		t.Errorf("running server: %v", err)
	}
	port := addr[strings.LastIndex(addr, ":"):]
	for _, listen := range []string{port, "0.0.0.0" + port} {
		if err := checkHealth(listen); err != nil {
			t.Errorf("listen %q: %v", listen, err)
		}
	}
	srv.Close()
	if checkHealth(addr) == nil {
		t.Error("stopped server counted as well")
	}

	other := httptest.NewServer(http.NotFoundHandler())
	defer other.Close()
	if checkHealth(strings.TrimPrefix(other.URL, "http://")) == nil {
		t.Error("another program on the port counted as well")
	}
	if checkHealth("8090") == nil {
		t.Error("address without a colon accepted")
	}
}
