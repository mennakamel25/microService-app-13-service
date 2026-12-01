// report-job builds the daily sales report. It is a run-to-completion batch
// process (no HTTP server): it asks order-service for stats, prints a report and
// optionally POSTs it to a webhook (Slack/Teams/Discord-compatible "text" field).
//
// Exit codes: 0 = success, 1 = configuration error, 2 = order-service failed,
// 3 = webhook failed.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type product struct {
	ProductID int    `json:"productId"`
	Name      string `json:"name"`
	Quantity  int    `json:"quantity"`
}

type stats struct {
	Since       string    `json:"since"`
	Currency    string    `json:"currency"`
	Orders      int       `json:"orders"`
	Cancelled   int       `json:"cancelled"`
	Revenue     float64   `json:"revenue"`
	TopProducts []product `json:"topProducts"`
}

func logf(level, msg string, kv ...any) {
	fields := map[string]any{"time": time.Now().UTC().Format(time.RFC3339), "level": level, "msg": msg}
	for i := 0; i+1 < len(kv); i += 2 {
		fields[fmt.Sprint(kv[i])] = kv[i+1]
	}
	b, _ := json.Marshal(fields)
	fmt.Fprintln(os.Stderr, string(b))
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func render(s stats, window int) string {
	var b strings.Builder
	fmt.Fprintf(&b, "NileMart sales report (last %dh, since %s)\n", window, s.Since)
	fmt.Fprintf(&b, "Orders: %d | Cancelled: %d | Revenue: %.2f %s\n", s.Orders, s.Cancelled, s.Revenue, s.Currency)
	if len(s.TopProducts) > 0 {
		b.WriteString("Top products:\n")
		for i, p := range s.TopProducts {
			fmt.Fprintf(&b, "  %d. %s x%d\n", i+1, p.Name, p.Quantity)
		}
	}
	return b.String()
}

func main() {
	base := strings.TrimRight(env("ORDER_SERVICE_URL", "http://order-service:8084"), "/")
	window, err := strconv.Atoi(env("REPORT_WINDOW_HOURS", "24"))
	if err != nil || window <= 0 {
		logf("fatal", "REPORT_WINDOW_HOURS must be a positive integer")
		os.Exit(1)
	}
	timeout, _ := strconv.Atoi(env("HTTP_TIMEOUT_SECONDS", "10"))
	client := &http.Client{Timeout: time.Duration(max(timeout, 1)) * time.Second}

	since := time.Now().UTC().Add(-time.Duration(window) * time.Hour).Format(time.RFC3339)
	logf("info", "fetching stats", "order_service", base, "since", since)

	resp, err := client.Get(base + "/internal/stats?since=" + url.QueryEscape(since))
	if err != nil {
		logf("error", "order-service unreachable", "error", err.Error())
		os.Exit(2)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		logf("error", "order-service returned an error", "status", resp.StatusCode, "body", string(body))
		os.Exit(2)
	}
	var s stats
	if err := json.Unmarshal(body, &s); err != nil {
		logf("error", "invalid stats payload", "error", err.Error())
		os.Exit(2)
	}

	report := render(s, window)
	fmt.Print(report)

	if hook := os.Getenv("REPORT_WEBHOOK_URL"); hook != "" {
		payload, _ := json.Marshal(map[string]any{"text": report, "stats": s})
		r, err := client.Post(hook, "application/json", bytes.NewReader(payload))
		if err != nil {
			logf("error", "webhook failed", "error", err.Error())
			os.Exit(3)
		}
		r.Body.Close()
		if r.StatusCode >= 300 {
			logf("error", "webhook rejected the report", "status", r.StatusCode)
			os.Exit(3)
		}
		logf("info", "report delivered to webhook")
	}
	logf("info", "done")
}
