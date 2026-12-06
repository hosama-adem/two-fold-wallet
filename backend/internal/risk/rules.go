package risk

import (
	"fmt"
	"time"
)

// FiredRule is one rule that matched, stored on the decision.
type FiredRule struct {
	Code    string  `json:"code"`
	Version string  `json:"version"`
	Outcome Outcome `json:"outcome"`
	Detail  string  `json:"detail"`
}

// Facts are the numbers the rules look at. Tests inject them directly.
type Facts struct {
	AmountMinor           int64
	OutgoingInWindow      int64
	NewRecipientsInWindow int64
	MedianOutgoingMinor   int64
	DeviceFirstSeen       *time.Time
	RecentInboundMinor    int64
	RecipientWalletFrozen bool
	HasDeviceFingerprint  bool
	Now                   time.Time
}

// evaluateRules runs every rule and returns the fired set plus the strongest outcome.
func evaluateRules(cfg Config, f Facts) (Outcome, []FiredRule) {
	// Non-nil so encoding.Marshal of a quiet allow is [] and not null.
	// risk_decisions.rules_fired rejects null (jsonb_typeof must be array).
	fired := make([]FiredRule, 0)
	out := Allow

	if f.RecipientWalletFrozen {
		r := FiredRule{
			Code: RuleFrozenCounterparty, Version: RuleVersion, Outcome: Block,
			Detail: "recipient wallet is frozen",
		}
		fired = append(fired, r)
		out = stronger(out, r.Outcome)
	}

	if cfg.VelocityFlagAfter > 0 && f.OutgoingInWindow > int64(cfg.VelocityFlagAfter) {
		r := FiredRule{
			Code: RuleVelocity, Version: RuleVersion, Outcome: Flag,
			Detail: fmt.Sprintf("%d outgoing in the last %s (limit %d)",
				f.OutgoingInWindow, cfg.VelocityWindow, cfg.VelocityFlagAfter),
		}
		fired = append(fired, r)
		out = stronger(out, r.Outcome)
	}

	if cfg.NewRecipientFlagAfter > 0 && f.NewRecipientsInWindow > int64(cfg.NewRecipientFlagAfter) {
		r := FiredRule{
			Code: RuleNewRecipients, Version: RuleVersion, Outcome: Flag,
			Detail: fmt.Sprintf("%d new recipients in the last %s (limit %d)",
				f.NewRecipientsInWindow, cfg.NewRecipientWindow, cfg.NewRecipientFlagAfter),
		}
		fired = append(fired, r)
		out = stronger(out, r.Outcome)
	}

	if cfg.AmountSpikeMultiple > 0 &&
		f.MedianOutgoingMinor > 0 &&
		f.AmountMinor > cfg.AmountSpikeMinMinor &&
		f.AmountMinor > f.MedianOutgoingMinor*cfg.AmountSpikeMultiple {
		r := FiredRule{
			Code: RuleAmountSpike, Version: RuleVersion, Outcome: Hold,
			Detail: fmt.Sprintf("amount %d is more than %d× the 30-day median %d",
				f.AmountMinor, cfg.AmountSpikeMultiple, f.MedianOutgoingMinor),
		}
		fired = append(fired, r)
		out = stronger(out, r.Outcome)
	}

	if f.HasDeviceFingerprint && f.AmountMinor >= cfg.NewDeviceHoldMinMinor {
		newDevice := f.DeviceFirstSeen == nil ||
			f.Now.Sub(*f.DeviceFirstSeen) < cfg.NewDeviceMaxAge
		if newDevice {
			age := "never seen"
			if f.DeviceFirstSeen != nil {
				age = f.Now.Sub(*f.DeviceFirstSeen).String()
			}
			r := FiredRule{
				Code: RuleNewDevice, Version: RuleVersion, Outcome: Hold,
				Detail: fmt.Sprintf("device age %s, amount %d", age, f.AmountMinor),
			}
			fired = append(fired, r)
			out = stronger(out, r.Outcome)
		}
	}

	if cfg.RapidInOutRatioBps > 0 && f.RecentInboundMinor > 0 {
		// outbound >= inbound * ratio / 10000
		threshold := f.RecentInboundMinor * cfg.RapidInOutRatioBps / 10_000
		if f.AmountMinor >= threshold && threshold > 0 {
			r := FiredRule{
				Code: RuleRapidInOut, Version: RuleVersion, Outcome: Hold,
				Detail: fmt.Sprintf("sending %d after inbound %d in %s",
					f.AmountMinor, f.RecentInboundMinor, cfg.RapidInOutWindow),
			}
			fired = append(fired, r)
			out = stronger(out, r.Outcome)
		}
	}

	return out, fired
}
