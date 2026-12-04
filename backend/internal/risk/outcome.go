package risk

// Outcome is what the engine decides for one money movement.
type Outcome string

const (
	Allow Outcome = "allow"
	Flag  Outcome = "flag"
	Hold  Outcome = "hold"
	Block Outcome = "block"
)

// severity ranks outcomes so the strongest rule wins.
func severity(o Outcome) int {
	switch o {
	case Block:
		return 3
	case Hold:
		return 2
	case Flag:
		return 1
	default:
		return 0
	}
}

// stronger returns the higher of a and b.
func stronger(a, b Outcome) Outcome {
	if severity(b) > severity(a) {
		return b
	}
	return a
}

// Rule codes stored on every decision.
const (
	RuleVelocity        = "velocity"
	RuleNewRecipients   = "new_recipients"
	RuleAmountSpike     = "amount_spike"
	RuleNewDevice       = "new_device"
	RuleRapidInOut      = "rapid_in_out"
	RuleFrozenCounterparty = "frozen_counterpart"
	RuleEvaluatorError  = "evaluator_error"
)

// RuleVersion is bumped when a rule's meaning changes.
const RuleVersion = "1"
