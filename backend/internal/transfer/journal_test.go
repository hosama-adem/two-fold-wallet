package transfer

import (
	"testing"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/ledger"
)

func TestBuildP2PJournalFeeZero(t *testing.T) {
	from, to, feeAcct := uuid.New(), uuid.New(), uuid.New()
	j, err := buildP2PJournal(from, to, feeAcct, 100, 0, ledger.CurrencyETB)
	if err != nil {
		t.Fatal(err)
	}
	lines := j.Lines()
	if len(lines) != 2 {
		t.Fatalf("lines=%d", len(lines))
	}
	if lines[0].Direction() != ledger.Debit || lines[0].Amount().AmountMinor() != 100 {
		t.Fatalf("debit=%+v", lines[0])
	}
	if lines[1].Direction() != ledger.Credit || lines[1].Amount().AmountMinor() != 100 {
		t.Fatalf("credit=%+v", lines[1])
	}
}

func TestBuildMerchantJournalChargesTheShop(t *testing.T) {
	// PRD §7.3 shape: Dr payer 300 / Cr merchant 300, Dr merchant 3 / Cr fee_revenue 3
	payer, shop, feeAcct := uuid.New(), uuid.New(), uuid.New()
	j, err := buildMerchantJournal(payer, shop, feeAcct, 300, 3, ledger.CurrencyETB)
	if err != nil {
		t.Fatal(err)
	}
	if j.Kind() != ledger.KindMerchantPayment {
		t.Fatalf("kind=%s", j.Kind())
	}
	want := []struct {
		account uuid.UUID
		side    ledger.Side
		amount  int64
	}{
		{payer, ledger.Debit, 300},
		{shop, ledger.Credit, 300},
		{shop, ledger.Debit, 3},
		{feeAcct, ledger.Credit, 3},
	}
	lines := j.Lines()
	if len(lines) != len(want) {
		t.Fatalf("lines=%d", len(lines))
	}
	for i, w := range want {
		l := lines[i]
		if l.AccountID() != w.account || l.Direction() != w.side || l.Amount().AmountMinor() != w.amount {
			t.Fatalf("line %d = %s %s %d, want %s %s %d", i, l.AccountID(), l.Direction(), l.Amount().AmountMinor(), w.account, w.side, w.amount)
		}
	}
}

func TestBuildMerchantJournalNoFee(t *testing.T) {
	payer, shop, feeAcct := uuid.New(), uuid.New(), uuid.New()
	j, err := buildMerchantJournal(payer, shop, feeAcct, 50, 0, ledger.CurrencyETB)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(j.Lines()); n != 2 {
		t.Fatalf("lines=%d want 2", n)
	}
}

func TestBuildMerchantJournalRefusesFeeAtOrAboveAmount(t *testing.T) {
	payer, shop, feeAcct := uuid.New(), uuid.New(), uuid.New()
	if _, err := buildMerchantJournal(payer, shop, feeAcct, 100, 100, ledger.CurrencyETB); err == nil {
		t.Fatal("fee equal to the amount was accepted")
	}
}

func TestBuildP2PJournalWithFee(t *testing.T) {
	// PRD §7.3 shape: Dr 102 / Cr 100 + Cr fee_revenue 2
	from, to, feeAcct := uuid.New(), uuid.New(), uuid.New()
	j, err := buildP2PJournal(from, to, feeAcct, 100, 2, ledger.CurrencyETB)
	if err != nil {
		t.Fatal(err)
	}
	lines := j.Lines()
	if len(lines) != 3 {
		t.Fatalf("lines=%d", len(lines))
	}
	if lines[0].AccountID() != from || lines[0].Direction() != ledger.Debit || lines[0].Amount().AmountMinor() != 102 {
		t.Fatalf("debit=%+v", lines[0])
	}
	if lines[1].AccountID() != to || lines[1].Direction() != ledger.Credit || lines[1].Amount().AmountMinor() != 100 {
		t.Fatalf("credit recv=%+v", lines[1])
	}
	if lines[2].AccountID() != feeAcct || lines[2].Direction() != ledger.Credit || lines[2].Amount().AmountMinor() != 2 {
		t.Fatalf("credit fee=%+v", lines[2])
	}
}
