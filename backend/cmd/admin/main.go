// Command admin manages console staff from a trusted shell.
//
//	go run ./cmd/admin create-first-admin -email ops@twofold.et -name "Ops Lead"
//
// The password comes from STAFF_BOOTSTRAP_PASSWORD or the first line of
// stdin, never a flag, so it stays out of shell history and process lists.
// The new admin sets up TOTP at their first sign-in.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"

	"github.com/hosama-adem/twofold/backend/internal/admin"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/platform/config"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 || args[0] != "create-first-admin" {
		fmt.Fprintln(stderr, "usage: admin create-first-admin -email <email> -name <display name>")
		return 2
	}
	fs := flag.NewFlagSet("create-first-admin", flag.ContinueOnError)
	fs.SetOutput(stderr)
	email := fs.String("email", "", "work email for the admin")
	name := fs.String("name", "", "display name shown in the console")
	if err := fs.Parse(args[1:]); err != nil {
		return 2
	}
	if *email == "" || *name == "" {
		fmt.Fprintln(stderr, "both -email and -name are required")
		return 2
	}

	_ = godotenv.Load()
	_ = godotenv.Load("../.env")
	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintln(stderr, "config:", err)
		return 1
	}
	password, err := readPassword(stdin, stderr)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		fmt.Fprintln(stderr, "database:", err)
		return 1
	}
	defer pool.Close()

	svc, err := admin.NewService(pool, audit.NewRecorder(pool), admin.Config{
		SigningKey: cfg.StaffJWTSigningKey,
		TOTPKey:    cfg.StaffTOTPKey,
		AccessTTL:  cfg.StaffAccessTTL,
	})
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	p, err := svc.CreateFirstAdmin(ctx, admin.CreateInput{
		Email:       *email,
		DisplayName: *name,
		Password:    password,
	})
	if err != nil {
		if errors.Is(err, admin.ErrAdminExists) {
			fmt.Fprintln(stderr, "an active admin already exists; new staff are added from the console")
			return 1
		}
		if he, ok := httpx.AsError(err); ok {
			fmt.Fprintln(stderr, he.Detail)
			return 1
		}
		fmt.Fprintln(stderr, err)
		return 1
	}

	fmt.Fprintln(stdout, "twofold console admin created")
	fmt.Fprintf(stdout, "  email  %s\n", p.Email)
	fmt.Fprintf(stdout, "  name   %s\n", p.DisplayName)
	fmt.Fprintf(stdout, "  role   %s\n", p.Role)
	fmt.Fprintln(stdout, "  next   sign in to the console and scan the TOTP QR with an authenticator app")
	return 0
}

func readPassword(stdin io.Reader, stderr io.Writer) (string, error) {
	if pw := os.Getenv("STAFF_BOOTSTRAP_PASSWORD"); pw != "" {
		return pw, nil
	}
	fmt.Fprintln(stderr, "password (first line of stdin, 12+ characters):")
	line, err := bufio.NewReader(stdin).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return "", fmt.Errorf("read password: %w", err)
	}
	pw := strings.TrimRight(line, "\r\n")
	if pw == "" {
		return "", errors.New("no password: set STAFF_BOOTSTRAP_PASSWORD or pipe it on stdin")
	}
	return pw, nil
}
