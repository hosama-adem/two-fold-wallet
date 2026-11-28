// Package integrity runs drift monitors and settlement reconciliation (PRD §11.5).
//
// Jobs report problems into integrity_reports and update
// twofold_ledger_drift_accounts. They never rewrite balances or park money in
// suspense — that stays an approved adjustment later.
package integrity
