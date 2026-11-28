// Package metrics holds named gauges Twofold exposes to Prometheus later.
// Day 27 only needs the drift count; Day 33 wires scrape endpoints.
package metrics

import "sync/atomic"

// LedgerDriftAccounts is the Prometheus name (PRD §19). Must stay 0.
const LedgerDriftAccounts = "twofold_ledger_drift_accounts"

var ledgerDriftAccounts atomic.Int64

// SetLedgerDriftAccounts records how many accounts failed the cache check.
func SetLedgerDriftAccounts(n int64) {
	if n < 0 {
		n = 0
	}
	ledgerDriftAccounts.Store(n)
}

// LedgerDriftAccountsValue returns the last drift account count.
func LedgerDriftAccountsValue() int64 {
	return ledgerDriftAccounts.Load()
}
