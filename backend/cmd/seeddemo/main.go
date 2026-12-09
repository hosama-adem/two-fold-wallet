package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"

	"github.com/hosama-adem/twofold/backend/internal/demo"
)

func main() {
	_ = godotenv.Load()
	_ = godotenv.Load("../.env")

	if err := demo.RefuseProduction(os.Getenv("APP_ENV")); err != nil {
		fail(err)
	}
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		fail(fmt.Errorf("DATABASE_URL is required"))
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		fail(err)
	}
	defer pool.Close()

	result, err := demo.Run(ctx, pool, time.Now().UTC())
	if err != nil {
		fail(err)
	}

	fmt.Println("twofold demo")
	fmt.Printf("  otp        %s\n", demo.PublishedOTP)
	fmt.Printf("  password   %s\n", demo.Password)
	fmt.Printf("  pin        %s\n", demo.PIN)
	fmt.Printf("  welcome    %s on the next new sign-up\n", formatETB(demo.WelcomeMinor))
	fmt.Println("  people")
	for _, p := range demo.Cast() {
		fmt.Printf("    @%-8s %s  %s\n", p.Handle, p.Phone, p.Name)
	}
	fmt.Println("  shops")
	for _, s := range demo.Shops() {
		fmt.Printf("    %-14s %s\n", s.Code, s.Name)
	}
	fmt.Printf("  movements  %d posted, %d already there\n", result.Posted, result.Skipped)
	fmt.Printf("  from       %s\n", result.Oldest.Format("2006-01-02"))
	fmt.Printf("  to         %s\n", result.Newest.Format("2006-01-02"))
}

func formatETB(minor int64) string {
	sign := ""
	if minor < 0 {
		sign = "-"
		minor = -minor
	}
	return fmt.Sprintf("%s%d.%02d ETB", sign, minor/100, minor%100)
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
