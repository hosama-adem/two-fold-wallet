package loadseed

import "fmt"

const (
	// MaxWallets is the reserved phone block +251910000000 … +251910000999.
	// The dev wallet (+251911000042) sits outside it.
	MaxWallets = 1000

	// PIN is the transaction PIN on every seeded wallet.
	PIN = "1357"
	// Password is stored for the row. The load scripts authenticate with the
	// access token, not this password.
	Password = "load-wallet-1"
	// OpeningMinor is the top-up each wallet receives when it is below this
	// balance: ETB 50,000.00. Tier 2 can hold it, and a 1.00 ETB storm does
	// not drain it.
	OpeningMinor int64 = 5_000_000
	// TransferMinor is the P2P amount the storm posts. It sits under the
	// tier-0 waive-below line and under every hold threshold in the risk
	// engine, so a miss is a capacity miss rather than a business rule.
	TransferMinor int64 = 100

	// UserAgent is stored on the session and sent by k6, so the device-age
	// lookup finds a row instead of scanning for a string that is not there.
	UserAgent = "k6-twofold"
)

// Phone returns the E.164 number for wallet i in [0, MaxWallets).
func Phone(i int) (string, error) {
	if i < 0 || i >= MaxWallets {
		return "", fmt.Errorf("loadseed: wallet index %d is outside 0..%d", i, MaxWallets-1)
	}
	// +251, then 9, then 8 digits starting at 10000000.
	return fmt.Sprintf("+2519%08d", 10_000_000+i), nil
}

// Handle returns @-less handle load0000 … load0999.
func Handle(i int) (string, error) {
	if i < 0 || i >= MaxWallets {
		return "", fmt.Errorf("loadseed: wallet index %d is outside 0..%d", i, MaxWallets-1)
	}
	return fmt.Sprintf("load%04d", i), nil
}
