package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/json"
	"testing"
	"time"
)

func sign(t *testing.T, claims map[string]any, secret string) string {
	t.Helper()
	h := b64.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	p, _ := json.Marshal(claims)
	body := h + "." + b64.EncodeToString(p)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(body))
	return body + "." + b64.EncodeToString(mac.Sum(nil))
}

func TestVerifyJWT(t *testing.T) {
	now := time.Now()
	good := sign(t, map[string]any{"sub": "u1", "email": "a@b.c", "exp": now.Add(time.Hour).Unix()}, "s3cret")
	if c, err := verifyJWT(good, []byte("s3cret"), now); err != nil || c.Sub != "u1" {
		t.Fatalf("expected valid token, got %v %v", c, err)
	}
	if _, err := verifyJWT(good, []byte("other"), now); err == nil {
		t.Fatal("expected bad signature")
	}
	expired := sign(t, map[string]any{"sub": "u1", "exp": now.Add(-time.Minute).Unix()}, "s3cret")
	if _, err := verifyJWT(expired, []byte("s3cret"), now); err == nil {
		t.Fatal("expected expired token")
	}
	if _, err := verifyJWT("not.a.jwt", []byte("s3cret"), now); err == nil {
		t.Fatal("expected malformed token")
	}
}

func TestMatchRule(t *testing.T) {
	rules := buildRules()
	cases := map[string]string{
		"/auth/me":             "/auth/me",
		"/auth/login":          "/auth",
		"/products/3":          "/products",
		"/shipping/quote":      "/shipping/quote",
		"/shipping/shipments":  "/shipping/shipments",
		"/orders/abc/cancel":   "/orders",
		"/productsX":           "",
		"/internal/stats":      "",
	}
	for path, want := range cases {
		got := matchRule(rules, path)
		if want == "" {
			if got != nil {
				t.Errorf("%s: expected no route, got %s", path, got.prefix)
			}
			continue
		}
		if got == nil || got.prefix != want {
			t.Errorf("%s: expected %s, got %v", path, want, got)
		}
	}
}
