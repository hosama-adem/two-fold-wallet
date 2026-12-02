package history

import "testing"

func TestMerchantFeeSitsWithTheShop(t *testing.T) {
	v := txView{Kind: kindMerchantPayment, AmountMinor: 30_000, FeeMinor: 300}

	if got := visibleFee(dirOut, v); got != 0 {
		t.Fatalf("payer fee=%d want 0", got)
	}
	if got := signedAmount(dirOut, v); got != -30_000 {
		t.Fatalf("payer signed=%d want -30000", got)
	}
	if got := visibleFee(dirIn, v); got != 300 {
		t.Fatalf("shop fee=%d want 300", got)
	}
	if got := signedAmount(dirIn, v); got != 29_700 {
		t.Fatalf("shop signed=%d want 29700", got)
	}
}

func TestP2PFeeStaysWithTheSender(t *testing.T) {
	v := txView{Kind: "p2p", AmountMinor: 20_000, FeeMinor: 100}

	if got := signedAmount(dirOut, v); got != -20_100 {
		t.Fatalf("sender signed=%d want -20100", got)
	}
	if got := signedAmount(dirIn, v); got != 20_000 {
		t.Fatalf("recipient signed=%d want 20000", got)
	}
	if got := visibleFee(dirOut, v); got != 100 {
		t.Fatalf("sender fee=%d want 100", got)
	}
}
