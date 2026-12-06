package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/loadseed"
	"github.com/hosama-adem/twofold/backend/internal/platform/config"
	"github.com/hosama-adem/twofold/backend/internal/wallet/devseed"
)

func main() {
	n := flag.Int("n", loadseed.MaxWallets, "wallets to seed (max 1000)")
	out := flag.String("out", filepath.Join("..", "loadtest", "fixtures", "wallets.json"), "fixture JSON path")
	driftOnly := flag.Bool("drift", false, "run the drift monitor and print the account count")
	tokenTTL := flag.Duration("token-ttl", 2*time.Hour, "access-token lifetime for the fixture")
	flag.Parse()

	// Shell-sourced .env keeps "\n" as two characters. config.Load turns that
	// back into a PEM the signer can parse, the same way the API does.
	// godotenv will not override a value the shell already exported, so drop
	// the raw key and let Load read the file.
	os.Unsetenv("JWT_SIGNING_KEY")
	cfg, err := config.Load()
	if err != nil {
		fail(err)
	}
	if err := devseed.RefuseProduction(cfg.AppEnv); err != nil {
		fail(err)
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		fail(err)
	}
	defer pool.Close()

	if *driftOnly {
		result, err := loadseed.CheckDrift(ctx, pool)
		if err != nil {
			fail(err)
		}
		fmt.Printf("status=%s\n", result.Status)
		fmt.Printf("drift_accounts=%d\n", result.DriftAccounts)
		fmt.Printf("accounts_checked=%d\n", result.AccountsChecked)
		fmt.Printf("report_id=%s\n", result.ReportID)
		if result.DriftAccounts != 0 {
			os.Exit(1)
		}
		return
	}

	signer, err := auth.NewTokenSigner([]byte(cfg.JWTSigningKey), cfg.JWTKid, *tokenTTL, nil)
	if err != nil {
		fail(err)
	}

	fixture, err := loadseed.Run(ctx, pool, signer, *n, os.Stdout)
	if err != nil {
		fail(err)
	}
	if err := writeFixture(*out, fixture); err != nil {
		fail(err)
	}
	fmt.Printf("fixture   %s\n", *out)
	fmt.Printf("wallets   %d\n", len(fixture.Wallets))
	fmt.Printf("pin       %s\n", fixture.PIN)
	fmt.Printf("amount    %d minor (fee %d)\n", fixture.AmountMinor, fixture.ExpectedFeeMinor)
}

func writeFixture(path string, fixture loadseed.Fixture) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	body, err := json.MarshalIndent(fixture, "", "  ")
	if err != nil {
		return err
	}
	body = append(body, '\n')
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, body, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
