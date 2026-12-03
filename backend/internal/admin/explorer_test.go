package admin

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
)

func TestCursorRoundTrip(t *testing.T) {
	at := time.Date(2026, 12, 3, 7, 30, 15, 123456789, time.UTC)
	id := uuid.Must(uuid.NewV7())
	gotAt, gotID, err := decodeCursor(encodeCursor(at, id))
	if err != nil || !gotAt.Equal(at) || gotID != id {
		t.Fatalf("round trip = %v %v %v", gotAt, gotID, err)
	}
	for _, bad := range []string{"!!", "bm90LWEtY3Vyc29y", encodeCursor(at, id)[:10]} {
		if _, _, err := decodeCursor(bad); err == nil {
			t.Errorf("decodeCursor(%q) accepted a broken cursor", bad)
		}
	}
}

func TestParseDayIsAnAddisCalendarDay(t *testing.T) {
	d, err := parseDay("2026-12-03", "from")
	if err != nil {
		t.Fatal(err)
	}
	// Midnight in Addis Ababa is 21:00 UTC the day before.
	if want := time.Date(2026, 12, 2, 21, 0, 0, 0, time.UTC); !d.Equal(want) {
		t.Fatalf("got %v want %v", d.UTC(), want)
	}
	if d, err := parseDay("  ", "from"); d != nil || err != nil {
		t.Fatalf("blank = %v %v", d, err)
	}
	if _, err := parseDay("03/12/2026", "from"); err == nil {
		t.Fatal("accepted a day in the wrong format")
	}
}

func TestJournalColumnsAddUp(t *testing.T) {
	owner := uuid.New()
	rows := []admindb.ListJournalLinesRow{
		{ID: uuid.New(), Direction: "debit", AmountMinor: 10_250, Currency: "ETB", AccountCode: "wallet:a", OwnerUserID: &owner, BalanceAfterMinor: 4_750},
		{ID: uuid.New(), Direction: "credit", AmountMinor: 10_000, Currency: "ETB", AccountCode: "wallet:b", BalanceAfterMinor: 10_000},
		{ID: uuid.New(), Direction: "credit", AmountMinor: 250, Currency: "ETB", AccountCode: "fee_revenue", BalanceAfterMinor: 99},
	}
	lines, totals := journalLines(rows)
	if len(totals) != 1 || totals[0] != (JournalTotal{Currency: "ETB", DebitMinor: 10_250, CreditMinor: 10_250, NetMinor: 0}) {
		t.Fatalf("totals = %+v", totals)
	}
	if !balanced(lines, totals) {
		t.Fatal("a balanced journal was not marked balanced")
	}
	if lines[0].DebitMinor == nil || lines[0].CreditMinor != nil || lines[1].CreditMinor == nil || lines[1].DebitMinor != nil {
		t.Fatalf("lines are not in one column each: %+v", lines)
	}
	if lines[0].BalanceAfterMinor == nil || *lines[0].BalanceAfterMinor != 4_750 || lines[2].BalanceAfterMinor != nil {
		t.Fatal("only customer accounts show a running balance")
	}

	short := rows[:2]
	lines, totals = journalLines(short)
	if totals[0].NetMinor != 250 || balanced(lines, totals) {
		t.Fatalf("an unbalanced journal passed: %+v", totals)
	}
	if balanced(nil, nil) {
		t.Fatal("an empty journal is not balanced")
	}
}
