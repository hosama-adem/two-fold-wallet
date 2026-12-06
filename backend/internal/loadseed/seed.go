// Package loadseed opens a block of funded wallets for the k6 scripts.
// It refuses APP_ENV=production. Tokens are written by the command, not
// committed.
package loadseed

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/integrity"
	"github.com/hosama-adem/twofold/backend/internal/ledger"
	"github.com/hosama-adem/twofold/backend/internal/ledger/ledgerdb"
	"github.com/hosama-adem/twofold/backend/internal/session"
	"github.com/hosama-adem/twofold/backend/internal/user"
	"github.com/hosama-adem/twofold/backend/internal/wallet"
	"github.com/hosama-adem/twofold/backend/internal/wallet/devseed"
)

// Wallet is one seeded customer the load scripts can call as.
type Wallet struct {
	UserID string `json:"user_id"`
	Phone  string `json:"phone"`
	Handle string `json:"handle"`
	Token  string `json:"token"`
}

// Fixture is the JSON document k6 opens.
type Fixture struct {
	PIN              string   `json:"pin"`
	AmountMinor      int64    `json:"amount_minor"`
	ExpectedFeeMinor int64    `json:"expected_fee_minor"`
	Wallets          []Wallet `json:"wallets"`
}

// Run creates or refreshes n wallets and signs an access token for each.
// A second run does not post another opening journal once the balance is
// already at OpeningMinor.
func Run(ctx context.Context, pool *pgxpool.Pool, signer *auth.TokenSigner, n int, log io.Writer) (Fixture, error) {
	if err := devseed.RefuseProduction(os.Getenv("APP_ENV")); err != nil {
		return Fixture{}, err
	}
	if pool == nil || signer == nil {
		return Fixture{}, errors.New("loadseed: pool and signer are required")
	}
	if n < 1 || n > MaxWallets {
		return Fixture{}, fmt.Errorf("loadseed: n must be 1..%d", MaxWallets)
	}
	if log == nil {
		log = io.Discard
	}

	passwordHash, err := auth.HashPassword(Password)
	if err != nil {
		return Fixture{}, err
	}
	pinHash, err := auth.HashPIN(PIN)
	if err != nil {
		return Fixture{}, err
	}

	clearingID, err := clearingAccount(ctx, pool)
	if err != nil {
		return Fixture{}, err
	}

	users := user.NewRepository(pool)
	wallets := wallet.NewService(pool)
	sessions := session.NewRepository(pool)

	out := Fixture{
		PIN:              PIN,
		AmountMinor:      TransferMinor,
		ExpectedFeeMinor: 0,
		Wallets:          make([]Wallet, 0, n),
	}
	started := time.Now()
	for i := 0; i < n; i++ {
		w, err := ensureOne(ctx, pool, users, wallets, sessions, signer, clearingID, passwordHash, pinHash, i)
		if err != nil {
			return Fixture{}, err
		}
		out.Wallets = append(out.Wallets, w)
		if (i+1)%100 == 0 || i+1 == n {
			fmt.Fprintf(log, "loadseed: %d/%d wallets ready (%s)\n", i+1, n, time.Since(started).Round(time.Second))
		}
	}
	return out, nil
}

// CheckDrift runs the same monitor the worker runs and returns how many
// accounts disagreed with the journal.
func CheckDrift(ctx context.Context, pool *pgxpool.Pool) (integrity.DriftResult, error) {
	if pool == nil {
		return integrity.DriftResult{}, errors.New("loadseed: pool is required")
	}
	return (&integrity.DriftRunner{Pool: pool, Now: time.Now}).Run(ctx)
}

func clearingAccount(ctx context.Context, pool *pgxpool.Pool) (uuid.UUID, error) {
	acct, err := ledgerdb.New(pool).GetAccountByCode(ctx, ledger.CodeProviderClearingTelebirr)
	if err != nil {
		return uuid.Nil, fmt.Errorf("loadseed: clearing account: %w", err)
	}
	return acct.ID, nil
}

func ensureOne(
	ctx context.Context,
	pool *pgxpool.Pool,
	users *user.Repository,
	wallets *wallet.Service,
	sessions *session.Repository,
	signer *auth.TokenSigner,
	clearingID uuid.UUID,
	passwordHash, pinHash string,
	i int,
) (Wallet, error) {
	phone, err := Phone(i)
	if err != nil {
		return Wallet{}, err
	}
	handle, err := Handle(i)
	if err != nil {
		return Wallet{}, err
	}

	existing, err := users.GetByPhone(ctx, phone)
	if errors.Is(err, user.ErrNotFound) {
		h := handle
		existing, err = users.Create(ctx, user.CreateParams{
			PhoneE164:    phone,
			Handle:       &h,
			DisplayName:  "Load " + handle,
			PasswordHash: passwordHash,
			KYCTier:      2,
			Status:       "pending_verification",
		})
	}
	if err != nil {
		return Wallet{}, fmt.Errorf("loadseed: user %s: %w", phone, err)
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return Wallet{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if existing.Status == "pending_verification" {
		existing, err = users.MarkPhoneVerifiedTx(ctx, tx, existing.ID)
		if err != nil {
			return Wallet{}, fmt.Errorf("loadseed: verify %s: %w", phone, err)
		}
	}
	if _, err := tx.Exec(ctx, `
		UPDATE users
		SET kyc_tier = 2, updated_at = now()
		WHERE id = $1 AND kyc_tier < 2
	`, existing.ID); err != nil {
		return Wallet{}, fmt.Errorf("loadseed: tier %s: %w", phone, err)
	}
	if existing.PinHash == nil || *existing.PinHash == "" {
		if _, err := users.UpdatePinHashTx(ctx, tx, existing.ID, pinHash); err != nil {
			return Wallet{}, fmt.Errorf("loadseed: pin %s: %w", phone, err)
		}
	}

	opened, err := wallets.OpenETB(ctx, tx, existing.ID)
	if err != nil {
		return Wallet{}, fmt.Errorf("loadseed: wallet %s: %w", phone, err)
	}
	acct, err := ledgerdb.New(tx).GetAccountByID(ctx, opened.AccountID)
	if err != nil {
		return Wallet{}, fmt.Errorf("loadseed: account %s: %w", phone, err)
	}
	if acct.BalanceMinor < OpeningMinor {
		if err := fund(ctx, tx, clearingID, opened.AccountID, OpeningMinor-acct.BalanceMinor); err != nil {
			return Wallet{}, fmt.Errorf("loadseed: fund %s: %w", phone, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Wallet{}, err
	}

	ua := UserAgent
	ip := "127.0.0.1"
	sess, err := sessions.Create(ctx, session.CreateParams{
		UserID:      existing.ID,
		RefreshHash: randomHex(),
		UserAgent:   &ua,
		IP:          &ip,
		ExpiresAt:   time.Now().Add(3 * time.Hour).UTC(),
	})
	if err != nil {
		return Wallet{}, fmt.Errorf("loadseed: session %s: %w", phone, err)
	}
	token, _, err := signer.IssueAccessToken(existing.ID, sess.ID)
	if err != nil {
		return Wallet{}, fmt.Errorf("loadseed: token %s: %w", phone, err)
	}
	return Wallet{
		UserID: existing.ID.String(),
		Phone:  phone,
		Handle: handle,
		Token:  token,
	}, nil
}

func fund(ctx context.Context, tx pgx.Tx, clearingID, walletAccount uuid.UUID, amount int64) error {
	money, err := ledger.NewMoney(amount, ledger.CurrencyETB)
	if err != nil {
		return err
	}
	debit, err := ledger.NewLine(clearingID, ledger.Debit, money)
	if err != nil {
		return err
	}
	credit, err := ledger.NewLine(walletAccount, ledger.Credit, money)
	if err != nil {
		return err
	}
	journal, err := ledger.NewJournal(ledger.KindTopUp, []ledger.Line{debit, credit})
	if err != nil {
		return err
	}
	journal = journal.WithDescription("load seed: opening balance")
	if _, err := ledger.Post(ctx, tx, journal); err != nil {
		return err
	}
	return nil
}

func randomHex() string {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return uuid.NewString()
	}
	return hex.EncodeToString(buf)
}
