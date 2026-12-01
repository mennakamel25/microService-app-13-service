package main

import (
	"strings"
	"testing"
)

func TestRender(t *testing.T) {
	out := render(stats{
		Since: "2026-01-01T00:00:00Z", Currency: "EGP", Orders: 3, Cancelled: 1, Revenue: 1234.5,
		TopProducts: []product{{ProductID: 1, Name: "Lantern", Quantity: 4}},
	}, 24)
	for _, want := range []string{"Orders: 3", "Cancelled: 1", "1234.50 EGP", "1. Lantern x4"} {
		if !strings.Contains(out, want) {
			t.Errorf("report missing %q:\n%s", want, out)
		}
	}
}
