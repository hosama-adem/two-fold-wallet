// Package demo builds the public portfolio dataset: a handful of people,
// two shops, and a month of balanced movements. The books are posted through
// ledger.Post. This package refuses to run when APP_ENV=production.
package demo

import (
	"fmt"
	"time"

	"github.com/hosama-adem/twofold/backend/internal/fee"
)

const (
	// Password is the shared password for the seeded cast.
	Password = "demo-pass-1"
	// PIN is the shared transaction PIN for the seeded cast.
	PIN = "2580"
	// PublishedOTP is the code a visitor types. The API issues it only when
	// APP_ENV=demo. Production refuses to boot with DEMO_OTP set.
	PublishedOTP = "424242"
	// WelcomeMinor is 500.00 ETB, credited through a top-up journal the first
	// time a demo visitor verifies their phone.
	WelcomeMinor int64 = 50_000
	// Banner is the sentence on the customer app and the console.
	Banner = "Simulated money. Twofold is a portfolio project."

	PhoneHana  = "+251911100101"
	PhoneAbel  = "+251911100102"
	PhoneMeron = "+251911100103"
	PhoneSara  = "+251911100201"
	PhoneDawit = "+251911100202"

	KindTopUp    = "top_up"
	KindP2P      = "p2p"
	KindMerchant = "merchant_payment"
)

// Person is one seeded customer.
type Person struct {
	Phone        string
	Handle       string
	Name         string
	Tier         int16
	OpeningMinor int64
}

// Shop is a merchant profile owned by one person in the cast.
type Shop struct {
	OwnerPhone string
	Name       string
	Category   string
	Code       string
}

// Movement is one journal the seed will post, in order.
type Movement struct {
	Day         int
	Kind        string
	From        string
	To          string
	AmountMinor int64
	Note        string
	Key         int
}

// Cast is the five people a visitor can find by @handle.
func Cast() []Person {
	return []Person{
		{Phone: PhoneHana, Handle: "hana", Name: "Hana Bekele", Tier: 1, OpeningMinor: 650_000},
		{Phone: PhoneAbel, Handle: "abel", Name: "Abel Tadesse", Tier: 1, OpeningMinor: 240_000},
		{Phone: PhoneMeron, Handle: "meron", Name: "Meron Alemu", Tier: 1, OpeningMinor: 180_000},
		{Phone: PhoneSara, Handle: "tomoca", Name: "Sara Kebede", Tier: 2, OpeningMinor: 900_000},
		{Phone: PhoneDawit, Handle: "shola", Name: "Dawit Mekonnen", Tier: 2, OpeningMinor: 420_000},
	}
}

// Shops is Tomoca Coffee and Shola Market. Codes are Crockford, no I, L, O, U.
func Shops() []Shop {
	return []Shop{
		{OwnerPhone: PhoneSara, Name: "Tomoca Coffee", Category: "food_drink", Code: "T0M0CA11"},
		{OwnerPhone: PhoneDawit, Name: "Shola Market", Category: "grocery", Code: "SH0A2211"},
	}
}

// History is the opening top-ups plus thirty days of sends and shop payments.
// Keys are assigned here so a second run finds the same idempotency key.
func History() []Movement {
	out := make([]Movement, 0, 64)
	for i, p := range Cast() {
		out = append(out, Movement{
			Day:         0,
			Kind:        KindTopUp,
			To:          p.Phone,
			AmountMinor: p.OpeningMinor,
			Note:        "Opening balance",
			Key:         i + 1,
		})
	}
	script := month()
	for i := range script {
		script[i].Key = len(Cast()) + 1 + i
		out = append(out, script[i])
	}
	return out
}

func month() []Movement {
	var out []Movement
	drinks := []string{"Spris", "Cortado", "Macchiato", "Tea"}
	for day := 0; day < 30; day++ {
		if day%2 == 0 {
			out = append(out, Movement{
				Day: day, Kind: KindP2P, From: PhoneHana, To: PhoneAbel,
				AmountMinor: 3_500, Note: drinks[(day/2)%len(drinks)],
			})
		}
		if day%3 == 1 {
			out = append(out, Movement{
				Day: day, Kind: KindP2P, From: PhoneAbel, To: PhoneMeron,
				AmountMinor: 5_000, Note: "Lunch",
			})
		}
		if day%2 == 1 {
			out = append(out, Movement{
				Day: day, Kind: KindMerchant, From: PhoneMeron, To: PhoneSara,
				AmountMinor: 4_800, Note: "Macchiato",
			})
		}
		if day%7 == 6 {
			out = append(out, Movement{
				Day: day, Kind: KindMerchant, From: PhoneHana, To: PhoneDawit,
				AmountMinor: 22_000, Note: "Market",
			})
		}
		if day%5 == 4 {
			out = append(out, Movement{
				Day: day, Kind: KindP2P, From: PhoneAbel, To: PhoneHana,
				AmountMinor: 2_000, Note: "Airtime",
			})
		}
		if day == 15 {
			out = append(out, Movement{
				Day: day, Kind: KindP2P, From: PhoneHana, To: PhoneAbel,
				AmountMinor: 40_000, Note: "Rent share",
			})
		}
	}
	return out
}

// MerchantFee is the shop's 1% (100 bps, half-up), the same formula as fee.Calculate.
func MerchantFee(amountMinor int64) int64 {
	return fee.Calculate(fee.Rule{
		Kind:     fee.KindMerchantPayment,
		RateBps:  100,
		MaxMinor: 1_000_000_000_000_000,
	}, amountMinor)
}

// Balances walks History in order and returns the ending minor balance per phone.
// A negative step returns an error naming the movement. The seed posts in this
// order, so a failure here would also be a ledger rejection.
func Balances(ms []Movement) (map[string]int64, error) {
	bal := map[string]int64{}
	for _, m := range ms {
		switch m.Kind {
		case KindTopUp:
			bal[m.To] += m.AmountMinor
		case KindP2P:
			if bal[m.From] < m.AmountMinor {
				return nil, fmt.Errorf("%s cannot send %d on day %d (%s)", m.From, m.AmountMinor, m.Day, m.Note)
			}
			bal[m.From] -= m.AmountMinor
			bal[m.To] += m.AmountMinor
		case KindMerchant:
			feeMinor := MerchantFee(m.AmountMinor)
			if feeMinor <= 0 || feeMinor >= m.AmountMinor {
				return nil, fmt.Errorf("merchant fee %d out of range for %d", feeMinor, m.AmountMinor)
			}
			if bal[m.From] < m.AmountMinor {
				return nil, fmt.Errorf("%s cannot pay %d on day %d (%s)", m.From, m.AmountMinor, m.Day, m.Note)
			}
			next := bal[m.To] + m.AmountMinor - feeMinor
			if next < 0 {
				return nil, fmt.Errorf("%s fee would overdraw on day %d", m.To, m.Day)
			}
			bal[m.From] -= m.AmountMinor
			bal[m.To] = next
		default:
			return nil, fmt.Errorf("unknown kind %s", m.Kind)
		}
	}
	return bal, nil
}

// MovementKey is the idempotency key for script step n. Stable across runs.
func MovementKey(n int) (string, error) {
	if n <= 0 || n > 999_999 {
		return "", fmt.Errorf("demo: movement key %d out of range", n)
	}
	return fmt.Sprintf("00000000-0000-4000-8000-%012d", n), nil
}

// Receipt is the customer reference for script step n, shaped TF-D48H-XXXX.
func Receipt(n int) (string, error) {
	if n < 0 || n >= 32*32*32*32 {
		return "", fmt.Errorf("demo: receipt %d out of range", n)
	}
	const alph = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	var tail [4]byte
	v := n
	for i := 3; i >= 0; i-- {
		tail[i] = alph[v%32]
		v /= 32
	}
	return "TF-D48H-" + string(tail[:]), nil
}

// When is the activity timestamp for a script day. Day 0 is thirty days before
// now. A stamp that would land in the future is pulled back a minute.
func When(day, key int, now time.Time) time.Time {
	now = now.UTC()
	at := time.Date(now.Year(), now.Month(), now.Day(), 6, 0, 0, 0, time.UTC)
	at = at.AddDate(0, 0, day-30).Add(time.Duration(key%24) * time.Minute)
	if !at.Before(now) {
		return now.Add(-time.Minute)
	}
	return at
}
