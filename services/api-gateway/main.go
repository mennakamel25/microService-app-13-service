// api-gateway is the single public entry point for NileMart's backend APIs.
//
// It strips the /api prefix, matches the remaining path against a static route
// table, validates the customer's JWT (HS256, shared secret with auth-service)
// and forwards the request to the owning service with trusted identity headers.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Access modes for a route.
type mode int

const (
	public        mode = iota // anyone, any method
	readOnly                  // anyone, GET/HEAD only (other methods are blocked)
	required                  // valid JWT required
	writeRequired             // GET is public, everything else needs a JWT
)

type rule struct {
	prefix   string
	upstream string
	mode     mode
	proxy    *httputil.ReverseProxy
	target   *url.URL
}

// Identity headers the gateway sets for upstream services. Anything a client
// sends with these names is dropped first.
var identityHeaders = []string{"X-User-Id", "X-User-Email", "X-User-Role"}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func buildRules() []*rule {
	auth := env("AUTH_SERVICE_URL", "http://auth-service:8000")
	catalog := env("CATALOG_SERVICE_URL", "http://catalog-service:8081")
	inventory := env("INVENTORY_SERVICE_URL", "http://inventory-service:8082")
	cart := env("CART_SERVICE_URL", "http://cart-service:8083")
	order := env("ORDER_SERVICE_URL", "http://order-service:8084")
	shipping := env("SHIPPING_SERVICE_URL", "http://shipping-service:8086")
	notification := env("NOTIFICATION_SERVICE_URL", "http://notification-service:8087")
	review := env("REVIEW_SERVICE_URL", "http://review-service:8088")
	reco := env("RECOMMENDATION_SERVICE_URL", "http://recommendation-service:8089")

	// Order matters: the first matching prefix wins, so specific paths go first.
	return []*rule{
		{prefix: "/auth/me", upstream: auth, mode: required},
		{prefix: "/auth", upstream: auth, mode: public},
		{prefix: "/products", upstream: catalog, mode: readOnly},
		{prefix: "/categories", upstream: catalog, mode: readOnly},
		{prefix: "/inventory", upstream: inventory, mode: readOnly},
		{prefix: "/cart", upstream: cart, mode: required},
		{prefix: "/orders", upstream: order, mode: required},
		{prefix: "/shipping/quote", upstream: shipping, mode: readOnly},
		{prefix: "/shipping/shipments", upstream: shipping, mode: required},
		{prefix: "/reviews", upstream: review, mode: writeRequired},
		{prefix: "/recommendations", upstream: reco, mode: readOnly},
		{prefix: "/notifications", upstream: notification, mode: required},
	}
}

func matchRule(rules []*rule, path string) *rule {
	for _, r := range rules {
		if path == r.prefix || strings.HasPrefix(path, r.prefix+"/") {
			return r
		}
	}
	return nil
}

type ctxKey int

const claimsKey ctxKey = 0

func newProxy(r *rule, timeout time.Duration) {
	target, err := url.Parse(r.upstream)
	if err != nil || target.Scheme == "" || target.Host == "" {
		log.Fatalf("invalid upstream URL %q for %s", r.upstream, r.prefix)
	}
	r.target = target
	transport := &http.Transport{
		Proxy:                 nil,
		DialContext:           (&net.Dialer{Timeout: 3 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		MaxIdleConnsPerHost:   50,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: timeout,
	}
	r.proxy = &httputil.ReverseProxy{
		Transport: transport,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.SetXForwarded()
			// pr.Out.URL.Path already has the /api prefix removed (see handler).
			for _, h := range identityHeaders {
				pr.Out.Header.Del(h)
			}
			if c, ok := pr.In.Context().Value(claimsKey).(*Claims); ok && c != nil {
				pr.Out.Header.Set("X-User-Id", c.Sub)
				pr.Out.Header.Set("X-User-Email", c.Email)
				pr.Out.Header.Set("X-User-Role", c.Role)
			}
		},
		ErrorHandler: func(w http.ResponseWriter, req *http.Request, err error) {
			log.Printf(`{"level":"error","msg":"upstream error","upstream":%q,"error":%q,"request_id":%q}`,
				r.upstream, err.Error(), req.Header.Get("X-Request-Id"))
			status := http.StatusBadGateway
			if errors.Is(err, context.DeadlineExceeded) || strings.Contains(err.Error(), "timeout") {
				status = http.StatusGatewayTimeout
			}
			writeJSON(w, status, map[string]string{"error": "upstream unavailable", "service": r.prefix})
		},
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func requestID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// statusRecorder captures the response status for logs and metrics.
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusRecorder) Flush() {
	if f, ok := s.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

type gateway struct {
	rules          []*rule
	secret         []byte
	allowedOrigins []string
	metrics        *metrics
}

func (g *gateway) cors(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return
	}
	for _, o := range g.allowedOrigins {
		if o == "*" || o == origin {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-Id")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			return
		}
	}
}

func (g *gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	start := time.Now()
	rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
	if r.Header.Get("X-Request-Id") == "" {
		r.Header.Set("X-Request-Id", requestID())
	}
	rec.Header().Set("X-Request-Id", r.Header.Get("X-Request-Id"))
	routeLabel := "none"

	defer func() {
		d := time.Since(start)
		g.metrics.observe(routeLabel, r.Method, rec.status, d)
		log.Printf(`{"level":"info","method":%q,"path":%q,"route":%q,"status":%d,"duration_ms":%d,"request_id":%q}`,
			r.Method, r.URL.Path, routeLabel, rec.status, d.Milliseconds(), r.Header.Get("X-Request-Id"))
	}()

	g.cors(rec, r)
	if r.Method == http.MethodOptions {
		rec.WriteHeader(http.StatusNoContent)
		return
	}

	if !strings.HasPrefix(r.URL.Path, "/api/") {
		writeJSON(rec, http.StatusNotFound, map[string]string{"error": "not found"})
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/api")
	rl := matchRule(g.rules, path)
	if rl == nil {
		writeJSON(rec, http.StatusNotFound, map[string]string{"error": "no route for " + path})
		return
	}
	routeLabel = rl.prefix

	isRead := r.Method == http.MethodGet || r.Method == http.MethodHead
	if rl.mode == readOnly && !isRead {
		writeJSON(rec, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}

	// Parse the token whenever one is sent, so public routes still get identity.
	var claims *Claims
	if authz := r.Header.Get("Authorization"); strings.HasPrefix(authz, "Bearer ") {
		c, err := verifyJWT(strings.TrimPrefix(authz, "Bearer "), g.secret, time.Now())
		if err != nil {
			writeJSON(rec, http.StatusUnauthorized, map[string]string{"error": "invalid token: " + err.Error()})
			return
		}
		claims = c
	}
	needsAuth := rl.mode == required || (rl.mode == writeRequired && !isRead)
	if needsAuth && claims == nil {
		writeJSON(rec, http.StatusUnauthorized, map[string]string{"error": "authentication required"})
		return
	}

	r2 := r.Clone(context.WithValue(r.Context(), claimsKey, claims))
	r2.URL.Path = path
	r2.URL.RawPath = ""
	rl.proxy.ServeHTTP(rec, r2)
}

func main() {
	log.SetFlags(0)
	secret := os.Getenv("JWT_SECRET")
	if secret == "" {
		log.Fatal(`{"level":"fatal","msg":"JWT_SECRET is required"}`)
	}
	timeoutMs, err := strconv.Atoi(env("UPSTREAM_TIMEOUT_MS", "10000"))
	if err != nil {
		log.Fatalf("invalid UPSTREAM_TIMEOUT_MS: %v", err)
	}

	rules := buildRules()
	for _, r := range rules {
		newProxy(r, time.Duration(timeoutMs)*time.Millisecond)
	}
	m := newMetrics()
	g := &gateway{
		rules:          rules,
		secret:         []byte(secret),
		allowedOrigins: strings.Split(env("CORS_ALLOWED_ORIGINS", "*"), ","),
		metrics:        m,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
	})
	mux.HandleFunc("GET /metrics", m.handler)
	mux.Handle("/", g)

	addr := ":" + env("PORT", "8080")
	srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go func() {
		log.Printf(`{"level":"info","msg":"api-gateway listening","addr":%q,"routes":%d}`, addr, len(rules))
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	log.Print(`{"level":"info","msg":"shutting down"}`)
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}
