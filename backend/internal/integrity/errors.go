package integrity

import "errors"

var (
	ErrNoSettlementClient = errors.New("integrity: settlement client is nil")
)
