package integrity

import (
	"context"
	"time"

	"github.com/hosama-adem/twofold/backend/internal/provider"
)

// ClientSettlementSource adapts provider.Client to ReportSource.
type ClientSettlementSource struct {
	Client *provider.Client
}

func (s ClientSettlementSource) FetchDailySettlement(ctx context.Context, day time.Time) (SettlementReport, error) {
	if s.Client == nil {
		return SettlementReport{}, ErrNoSettlementClient
	}
	raw, err := s.Client.FetchDailySettlement(ctx, day)
	if err != nil {
		return SettlementReport{}, err
	}
	lines := make([]SettlementLine, 0, len(raw.Lines))
	for _, l := range raw.Lines {
		lines = append(lines, SettlementLine{
			ProviderRef: l.ProviderRef,
			Direction:   l.Direction,
			Status:      l.Status,
			AmountMinor: l.AmountMinor,
			Currency:    l.Currency,
		})
	}
	return SettlementReport{
		Provider: raw.Provider,
		Date:     raw.Date,
		Lines:    lines,
	}, nil
}
