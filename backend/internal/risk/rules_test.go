package risk

import (
	"encoding/json"
	"testing"
	"time"
)

func TestEvaluateRulesTable(t *testing.T) {
	cfg := DefaultConfig()
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	oldDevice := now.Add(-48 * time.Hour)
	newDevice := now.Add(-1 * time.Hour)

	tests := []struct {
		name   string
		facts  Facts
		want   Outcome
		rule   string // empty when allow; otherwise must be among fired codes
		absent string // must not fire
	}{
		{
			name:  "clean payment allows",
			facts: Facts{AmountMinor: 5_000, DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now},
			want:  Allow,
		},
		{
			name:  "velocity flags",
			facts: Facts{AmountMinor: 5_000, OutgoingInWindow: 6, DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now},
			want:  Flag,
			rule:  RuleVelocity,
		},
		{
			name:  "velocity at the limit allows",
			facts: Facts{AmountMinor: 5_000, OutgoingInWindow: 5, DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now},
			want:  Allow,
		},
		{
			name:  "new recipients flag",
			facts: Facts{AmountMinor: 5_000, NewRecipientsInWindow: 6, DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now},
			want:  Flag,
			rule:  RuleNewRecipients,
		},
		{
			name: "amount spike holds",
			facts: Facts{
				AmountMinor: 250_000, MedianOutgoingMinor: 40_000,
				DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now,
			},
			want: Hold,
			rule: RuleAmountSpike,
		},
		{
			name: "amount spike below floor allows",
			facts: Facts{
				AmountMinor: 150_000, MedianOutgoingMinor: 10_000,
				DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now,
			},
			want: Allow,
		},
		{
			name: "new device large amount holds",
			facts: Facts{
				AmountMinor: 150_000, DeviceFirstSeen: &newDevice, HasDeviceFingerprint: true, Now: now,
			},
			want: Hold,
			rule: RuleNewDevice,
		},
		{
			name: "new device small amount allows",
			facts: Facts{
				AmountMinor: 50_000, DeviceFirstSeen: &newDevice, HasDeviceFingerprint: true, Now: now,
			},
			want: Allow,
		},
		{
			name: "never-seen device holds",
			facts: Facts{
				AmountMinor: 150_000, HasDeviceFingerprint: true, Now: now,
			},
			want: Hold,
			rule: RuleNewDevice,
		},
		{
			name: "rapid in-out holds",
			facts: Facts{
				AmountMinor: 80_000, RecentInboundMinor: 100_000,
				DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now,
			},
			want: Hold,
			rule: RuleRapidInOut,
		},
		{
			name: "rapid in-out below ratio allows",
			facts: Facts{
				AmountMinor: 50_000, RecentInboundMinor: 100_000,
				DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now,
			},
			want: Allow,
		},
		{
			name:  "frozen counterpart blocks",
			facts: Facts{AmountMinor: 1_000, RecipientWalletFrozen: true, Now: now},
			want:  Block,
			rule:  RuleFrozenCounterparty,
		},
		{
			name: "block beats hold and flag",
			facts: Facts{
				AmountMinor: 250_000, MedianOutgoingMinor: 10_000, OutgoingInWindow: 9,
				RecipientWalletFrozen: true, DeviceFirstSeen: &newDevice, HasDeviceFingerprint: true, Now: now,
			},
			want:   Block,
			rule:   RuleFrozenCounterparty,
			absent: "", // many fire; outcome is what matters
		},
		{
			name: "hold beats flag",
			facts: Facts{
				AmountMinor: 250_000, MedianOutgoingMinor: 10_000, OutgoingInWindow: 9,
				DeviceFirstSeen: &oldDevice, HasDeviceFingerprint: true, Now: now,
			},
			want: Hold,
			rule: RuleAmountSpike,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, fired := evaluateRules(cfg, tc.facts)
			if got != tc.want {
				t.Fatalf("outcome=%s want %s (fired=%v)", got, tc.want, fired)
			}
			if tc.rule != "" && !hasRule(fired, tc.rule) {
				t.Fatalf("expected rule %s in %v", tc.rule, fired)
			}
			if got == Allow && len(fired) != 0 {
				t.Fatalf("allow must fire nothing, got %v", fired)
			}
		})
	}
}

func TestQuietAllowEncodesAsEmptyArray(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	out, fired := evaluateRules(DefaultConfig(), Facts{AmountMinor: 100, Now: now})
	if out != Allow {
		t.Fatalf("outcome=%s", out)
	}
	body, err := json.Marshal(fired)
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != "[]" {
		t.Fatalf("rules_fired JSON = %s, want [] (null violates risk_decisions_rules_array)", body)
	}
}

func TestStronger(t *testing.T) {
	if stronger(Allow, Flag) != Flag || stronger(Flag, Hold) != Hold || stronger(Hold, Block) != Block {
		t.Fatal("severity order broken")
	}
	if stronger(Block, Hold) != Block {
		t.Fatal("block must win")
	}
}

func hasRule(fired []FiredRule, code string) bool {
	for _, r := range fired {
		if r.Code == code {
			return true
		}
	}
	return false
}
