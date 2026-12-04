package risk

import "time"

// Config holds every threshold. Rules are code; these numbers are the dials.
type Config struct {
	// VelocityFlagAfter is how many completed outgoing transfers in
	// VelocityWindow trip the velocity rule (PRD: more than 5 → flag).
	VelocityFlagAfter int
	VelocityWindow    time.Duration

	// NewRecipientFlagAfter is how many first-time recipients in
	// NewRecipientWindow trip the new-recipient rule.
	NewRecipientFlagAfter int
	NewRecipientWindow    time.Duration

	// AmountSpikeMultiple / AmountSpikeMinMinor: amount > multiple × median
	// and above the floor holds the payment.
	AmountSpikeMultiple int64
	AmountSpikeMinMinor int64
	AmountSpikeWindow   time.Duration

	// NewDeviceHoldMinMinor: first transfer from a device younger than
	// NewDeviceMaxAge, at or above this amount, holds.
	NewDeviceHoldMinMinor int64
	NewDeviceMaxAge       time.Duration

	// RapidInOutWindow / RapidInOutRatioBps: inbound in the window, then an
	// outbound of at least this many basis points of that inbound → hold.
	// 8000 = 80%.
	RapidInOutWindow  time.Duration
	RapidInOutRatioBps int64
}

// DefaultConfig is the PRD §12.2 starter set (amounts in ETB minor units).
func DefaultConfig() Config {
	return Config{
		VelocityFlagAfter:     5,
		VelocityWindow:        10 * time.Minute,
		NewRecipientFlagAfter: 5,
		NewRecipientWindow:    24 * time.Hour,
		AmountSpikeMultiple:   5,
		AmountSpikeMinMinor:   200_000, // ETB 2,000
		AmountSpikeWindow:     30 * 24 * time.Hour,
		NewDeviceHoldMinMinor: 100_000, // ETB 1,000
		NewDeviceMaxAge:       24 * time.Hour,
		RapidInOutWindow:      30 * time.Minute,
		RapidInOutRatioBps:    8_000,
	}
}
