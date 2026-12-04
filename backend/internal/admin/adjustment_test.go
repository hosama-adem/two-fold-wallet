package admin

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

func TestPrepareDraftRequiresABalancedJournal(t *testing.T) {
	debit := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1")
	credit := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2")

	ok, err := prepareDraft(AdjustmentDraft{
		Reason:   "Move suspense into fee revenue",
		Currency: "ETB",
		Lines: []DraftLine{
			{AccountID: debit, Direction: "debit", AmountMinor: 25_000},
			{AccountID: credit, Direction: "credit", AmountMinor: 25_000},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if ok.AmountMinor != 25_000 || ok.Currency != "ETB" || len(ok.Lines) != 2 {
		t.Fatalf("draft=%+v", ok)
	}

	cases := []struct {
		name  string
		draft AdjustmentDraft
	}{
		{
			name: "one line",
			draft: AdjustmentDraft{
				Reason: "too short a journal", Currency: "ETB",
				Lines: []DraftLine{{AccountID: debit, Direction: "debit", AmountMinor: 100}},
			},
		},
		{
			name: "unbalanced",
			draft: AdjustmentDraft{
				Reason: "debits do not equal credits", Currency: "ETB",
				Lines: []DraftLine{
					{AccountID: debit, Direction: "debit", AmountMinor: 100},
					{AccountID: credit, Direction: "credit", AmountMinor: 90},
				},
			},
		},
		{
			name: "zero amount",
			draft: AdjustmentDraft{
				Reason: "a line of nothing", Currency: "ETB",
				Lines: []DraftLine{
					{AccountID: debit, Direction: "debit", AmountMinor: 0},
					{AccountID: credit, Direction: "credit", AmountMinor: 0},
				},
			},
		},
		{
			name: "bad direction",
			draft: AdjustmentDraft{
				Reason: "not a side of a T account", Currency: "ETB",
				Lines: []DraftLine{
					{AccountID: debit, Direction: "left", AmountMinor: 100},
					{AccountID: credit, Direction: "credit", AmountMinor: 100},
				},
			},
		},
		{
			name: "http evidence",
			draft: AdjustmentDraft{
				Reason: "evidence must be https", Currency: "ETB", EvidenceURL: "http://files.example/a.pdf",
				Lines: []DraftLine{
					{AccountID: debit, Direction: "debit", AmountMinor: 100},
					{AccountID: credit, Direction: "credit", AmountMinor: 100},
				},
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := prepareDraft(tc.draft)
			var he *httpx.Error
			if !errors.As(err, &he) || he.Status != 422 {
				t.Fatalf("err=%v", err)
			}
		})
	}
}

func TestPrepareDraftKeepsEvidenceWhenItIsHTTPS(t *testing.T) {
	debit := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1")
	credit := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2")
	got, err := prepareDraft(AdjustmentDraft{
		Reason:      "Settlement file for 3 Dec",
		EvidenceURL: "https://files.example/settlement.pdf",
		Currency:    "ETB",
		Lines: []DraftLine{
			{AccountID: debit, Direction: "debit", AmountMinor: 100},
			{AccountID: credit, Direction: "credit", AmountMinor: 100},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got.EvidenceURL == nil || !strings.HasPrefix(*got.EvidenceURL, "https://") {
		t.Fatalf("evidence=%v", got.EvidenceURL)
	}
}
