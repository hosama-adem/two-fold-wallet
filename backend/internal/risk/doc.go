// Package risk applies rule-engine decisions: allow, flag, hold, or block.
//
// Rules are code with thresholds in Config (PRD §12.2). Every Evaluate call
// writes a risk_decisions row with the rules that fired. Flag and hold also
// open a risk_flags row for Day 44 review. Hold reserves available balance
// via wallet_holds without posting a journal.
package risk
