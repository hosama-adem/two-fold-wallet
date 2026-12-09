package demo

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/merchant/merchantdb"
	"github.com/hosama-adem/twofold/backend/internal/transfer/transferdb"
	"github.com/hosama-adem/twofold/backend/internal/user"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
)

// Result is what one seed-demo run wrote.
type Result struct {
	Posted  int
	Skipped int
	Oldest  time.Time
	Newest  time.Time
}

// RefuseProduction stops the command from touching a production database.
// APP_ENV=demo is the public portfolio and is allowed.
func RefuseProduction(appEnv string) error {
	if strings.EqualFold(strings.TrimSpace(appEnv), "production") {
		return errors.New("demo: refusing to seed when APP_ENV=production")
	}
	return nil
}

type held struct {
	UserID    uuid.UUID
	WalletID  uuid.UUID
	AccountID uuid.UUID
}

// Run creates the cast, the two shops, and the month of history.
// A second run posts nothing: each movement has a stable idempotency key.
func Run(ctx context.Context, pool *pgxpool.Pool, now time.Time) (Result, error) {
	if pool == nil {
		return Result{}, errors.New("demo: pool is required")
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}

	passHash, err := auth.HashPassword(Password)
	if err != nil {
		return Result{}, err
	}
	pinHash, err := auth.HashPIN(PIN)
	if err != nil {
		return Result{}, err
	}

	who := make(map[string]held, len(Cast()))
	for _, p := range Cast() {
		h, err := ensurePerson(ctx, pool, p, passHash, pinHash)
		if err != nil {
			return Result{}, err
		}
		who[p.Phone] = h
	}
	for _, shop := range Shops() {
		owner, ok := who[shop.OwnerPhone]
		if !ok {
			return Result{}, fmt.Errorf("demo: shop %s has no owner", shop.Name)
		}
		if err := ensureShop(ctx, pool, shop, owner.UserID); err != nil {
			return Result{}, err
		}
	}

	accounts := ledgerdb.New(pool)
	clearing, err := accounts.GetAccountByCode(ctx, ledger.CodeProviderClearingTelebirr)
	if err != nil {
		return Result{}, fmt.Errorf("demo: clearing account: %w", err)
	}
	feeAcct, err := accounts.GetAccountByCode(ctx, ledger.CodeFeeRevenue)
	if err != nil {
		return Result{}, fmt.Errorf("demo: fee account: %w", err)
	}

	ms := History()
	var result Result
	result.Oldest = When(ms[0].Day, ms[0].Key, now)
	result.Newest = When(ms[len(ms)-1].Day, ms[len(ms)-1].Key, now)
	for _, m := range ms {
		posted, err := postMovement(ctx, pool, m, who, clearing.ID, feeAcct.ID, When(m.Day, m.Key, now))
		if err != nil {
			return Result{}, err
		}
		if posted {
			result.Posted++
		} else {
			result.Skipped++
		}
	}
	return result, nil
}

func ensurePerson(ctx context.Context, pool *pgxpool.Pool, p Person, passHash, pinHash string) (held, error) {
	users := user.NewRepository(pool)
	existing, err := users.GetByPhone(ctx, p.Phone)
	if errors.Is(err, user.ErrNotFound) {
		handle := p.Handle
		existing, err = users.Create(ctx, user.CreateParams{
			PhoneE164:    p.Phone,
			Handle:       &handle,
			DisplayName:  p.Name,
			PasswordHash: passHash,
			KYCTier:      p.Tier,
			Status:       "pending_verification",
		})
	}
	if err != nil {
		return held{}, err
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return held{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if existing.Status == "pending_verification" {
		existing, err = users.MarkPhoneVerifiedTx(ctx, tx, existing.ID)
		if err != nil {
			return held{}, err
		}
	}
	opened, err := wallet.NewService(pool).OpenETB(ctx, tx, existing.ID)
	if err != nil {
		return held{}, err
	}
	if existing.PinHash == nil || *existing.PinHash == "" {
		if _, err := users.UpdatePinHashTx(ctx, tx, existing.ID, pinHash); err != nil {
			return held{}, err
		}
	}
	if _, err := tx.Exec(ctx, `
		UPDATE users
		SET kyc_tier = $2, updated_at = now()
		WHERE id = $1 AND kyc_tier < $2
	`, existing.ID, p.Tier); err != nil {
		return held{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return held{}, err
	}
	return held{UserID: existing.ID, WalletID: opened.WalletID, AccountID: opened.AccountID}, nil
}

func ensureShop(ctx context.Context, pool *pgxpool.Pool, shop Shop, owner uuid.UUID) error {
	var existing uuid.UUID
	err := pool.QueryRow(ctx, `SELECT id FROM merchants WHERE user_id = $1`, owner).Scan(&existing)
	if err == nil {
		return nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}

	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return err
	}
	_, err = merchantdb.New(pool).InsertMerchant(ctx, merchantdb.InsertMerchantParams{
		ID:          id,
		UserID:      owner,
		DisplayName: shop.Name,
		Category:    shop.Category,
		Code:        shop.Code,
		QrSecret:    secret,
	})
	if err != nil {
		return fmt.Errorf("demo: merchant %s: %w", shop.Code, err)
	}
	return nil
}

func postMovement(ctx context.Context, pool *pgxpool.Pool, m Movement, who map[string]held, clearing, feeAcct uuid.UUID, when time.Time) (bool, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	to, ok := who[m.To]
	if !ok {
		return false, fmt.Errorf("demo: no wallet for %s", m.To)
	}
	initiator := to.UserID
	var fromWallet *uuid.UUID
	if m.Kind != KindTopUp {
		from, ok := who[m.From]
		if !ok {
			return false, fmt.Errorf("demo: no wallet for %s", m.From)
		}
		initiator = from.UserID
		fromWallet = &from.WalletID
	}

	key, err := MovementKey(m.Key)
	if err != nil {
		return false, err
	}
	var exists bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM transactions
			WHERE initiator_user_id = $1 AND idempotency_key = $2
		)
	`, initiator, key).Scan(&exists); err != nil {
		return false, err
	}
	if exists {
		return false, nil
	}

	ref, err := Receipt(m.Key)
	if err != nil {
		return false, err
	}
	txID, err := uuid.NewV7()
	if err != nil {
		return false, err
	}
	note := m.Note
	toWallet := to.WalletID
	q := transferdb.New(tx)
	if _, err := q.InsertTransaction(ctx, transferdb.InsertTransactionParams{
		ID:              txID,
		Reference:       ref,
		Kind:            m.Kind,
		Status:          "pending",
		InitiatorUserID: &initiator,
		FromWalletID:    fromWallet,
		ToWalletID:      &toWallet,
		AmountMinor:     m.AmountMinor,
		FeeMinor:        feeOf(m),
		Currency:        ledger.CurrencyETB,
		Note:            &note,
		IdempotencyKey:  &key,
	}); err != nil {
		if isUnique(err) {
			return false, nil
		}
		return false, fmt.Errorf("demo: insert %s: %w", ref, err)
	}

	journal, err := buildJournal(m, who, clearing, feeAcct)
	if err != nil {
		return false, err
	}
	journal = journal.WithTransactionID(txID).WithDescription(m.Note)
	if _, err := ledger.Post(ctx, tx, journal); err != nil {
		return false, fmt.Errorf("demo: post %s: %w", ref, err)
	}

	eventID, err := uuid.NewV7()
	if err != nil {
		return false, err
	}
	reason := "demo seed"
	if _, err := q.InsertTransactionEvent(ctx, transferdb.InsertTransactionEventParams{
		ID:            eventID,
		TransactionID: txID,
		FromStatus:    "pending",
		ToStatus:      "completed",
		Reason:        &reason,
		Actor:         "system",
	}); err != nil {
		return false, err
	}
	if _, err := q.CompleteTransaction(ctx, txID); err != nil {
		return false, fmt.Errorf("demo: complete %s: %w", ref, err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE transactions SET created_at = $2, completed_at = $2 WHERE id = $1
	`, txID, when); err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE transaction_events SET created_at = $2 WHERE transaction_id = $1
	`, txID, when); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

func feeOf(m Movement) int64 {
	if m.Kind == KindMerchant {
		return MerchantFee(m.AmountMinor)
	}
	return 0
}

func buildJournal(m Movement, who map[string]held, clearing, feeAcct uuid.UUID) (ledger.Journal, error) {
	switch m.Kind {
	case KindTopUp:
		return twoLine(ledger.KindTopUp, clearing, who[m.To].AccountID, m.AmountMinor)
	case KindP2P:
		return twoLine(ledger.KindP2P, who[m.From].AccountID, who[m.To].AccountID, m.AmountMinor)
	case KindMerchant:
		return merchantJournal(who[m.From].AccountID, who[m.To].AccountID, feeAcct, m.AmountMinor, MerchantFee(m.AmountMinor))
	default:
		return ledger.Journal{}, fmt.Errorf("demo: unknown kind %s", m.Kind)
	}
}

func twoLine(kind ledger.Kind, debitAccount, creditAccount uuid.UUID, amount int64) (ledger.Journal, error) {
	money, err := ledger.NewMoney(amount, ledger.CurrencyETB)
	if err != nil {
		return ledger.Journal{}, err
	}
	debit, err := ledger.NewLine(debitAccount, ledger.Debit, money)
	if err != nil {
		return ledger.Journal{}, err
	}
	credit, err := ledger.NewLine(creditAccount, ledger.Credit, money)
	if err != nil {
		return ledger.Journal{}, err
	}
	return ledger.NewJournal(kind, []ledger.Line{debit, credit})
}

// merchantJournal matches the shop payment in PRD §7.3: the payer is debited
// the amount, the shop is credited the amount, then the shop is debited the
// 1% fee into fee_revenue. The sale lands before the fee so the shop's last
// posting is the balance a receipt would show.
func merchantJournal(payer, shop, feeAcct uuid.UUID, amount, feeMinor int64) (ledger.Journal, error) {
	sale, err := ledger.NewMoney(amount, ledger.CurrencyETB)
	if err != nil {
		return ledger.Journal{}, err
	}
	feeMoney, err := ledger.NewMoney(feeMinor, ledger.CurrencyETB)
	if err != nil {
		return ledger.Journal{}, err
	}
	debitPayer, err := ledger.NewLine(payer, ledger.Debit, sale)
	if err != nil {
		return ledger.Journal{}, err
	}
	creditShop, err := ledger.NewLine(shop, ledger.Credit, sale)
	if err != nil {
		return ledger.Journal{}, err
	}
	debitShop, err := ledger.NewLine(shop, ledger.Debit, feeMoney)
	if err != nil {
		return ledger.Journal{}, err
	}
	creditFee, err := ledger.NewLine(feeAcct, ledger.Credit, feeMoney)
	if err != nil {
		return ledger.Journal{}, err
	}
	return ledger.NewJournal(ledger.KindMerchantPayment, []ledger.Line{debitPayer, creditShop, debitShop, creditFee})
}

func isUnique(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
