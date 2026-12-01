package main

import (
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// metrics is a tiny Prometheus-text exporter so the gateway has no dependencies.
type metrics struct {
	mu       sync.Mutex
	requests map[string]uint64  // route|method|status -> count
	durSum   map[string]float64 // route -> seconds
	durCount map[string]uint64
	started  time.Time
}

func newMetrics() *metrics {
	return &metrics{
		requests: map[string]uint64{},
		durSum:   map[string]float64{},
		durCount: map[string]uint64{},
		started:  time.Now(),
	}
}

func (m *metrics) observe(route, method string, status int, d time.Duration) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.requests[fmt.Sprintf("%s|%s|%d", route, method, status)]++
	m.durSum[route] += d.Seconds()
	m.durCount[route]++
}

func (m *metrics) handler(w http.ResponseWriter, _ *http.Request) {
	m.mu.Lock()
	defer m.mu.Unlock()
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	var b strings.Builder
	b.WriteString("# HELP gateway_requests_total Requests handled by the gateway.\n# TYPE gateway_requests_total counter\n")
	keys := make([]string, 0, len(m.requests))
	for k := range m.requests {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		p := strings.Split(k, "|")
		fmt.Fprintf(&b, "gateway_requests_total{route=%q,method=%q,status=%q} %d\n", p[0], p[1], p[2], m.requests[k])
	}
	b.WriteString("# HELP gateway_request_duration_seconds Request latency per route.\n# TYPE gateway_request_duration_seconds summary\n")
	routes := make([]string, 0, len(m.durCount))
	for r := range m.durCount {
		routes = append(routes, r)
	}
	sort.Strings(routes)
	for _, r := range routes {
		fmt.Fprintf(&b, "gateway_request_duration_seconds_sum{route=%q} %f\n", r, m.durSum[r])
		fmt.Fprintf(&b, "gateway_request_duration_seconds_count{route=%q} %d\n", r, m.durCount[r])
	}
	fmt.Fprintf(&b, "# TYPE gateway_uptime_seconds gauge\ngateway_uptime_seconds %f\n", time.Since(m.started).Seconds())
	_, _ = w.Write([]byte(b.String()))
}
