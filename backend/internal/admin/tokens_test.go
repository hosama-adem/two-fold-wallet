package admin

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/auth"
)

const testKey = "unit-test-staff-signing-key-32-bytes!!"

func newTestTokens(t *testing.T, now time.Time) *Tokens {
	t.Helper()
	tok, err := NewTokens(testKey, 30*time.Minute, func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	return tok
}

func TestAccessTokenRoundTrip(t *testing.T) {
	now := time.Now().UTC()
	tok := newTestTokens(t, now)
	staff, sess := uuid.New(), uuid.New()
	raw, err := tok.IssueAccess(staff, sess, RoleFinance, now.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	claims, id, err := tok.ParseAccess(raw)
	if err != nil || id != staff || claims.SessionID != sess || claims.Role != RoleFinance {
		t.Fatalf("claims=%+v id=%s err=%v", claims, id, err)
	}
}

func TestChallengeAndAccessAreNotInterchangeable(t *testing.T) {
	now := time.Now().UTC()
	tok := newTestTokens(t, now)
	staff := uuid.New()

	challenge, _, err := tok.IssueChallenge(staff, StageVerify)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := tok.ParseAccess(challenge); err == nil {
		t.Fatal("a password-only challenge opened the console")
	}
	if _, err := tok.ParseChallenge(challenge, StageEnrol); err == nil {
		t.Fatal("verify challenge accepted at the enrol step")
	}
	if got, err := tok.ParseChallenge(challenge, StageVerify); err != nil || got != staff {
		t.Fatalf("challenge: %s %v", got, err)
	}

	access, err := tok.IssueAccess(staff, uuid.New(), RoleAdmin, now.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tok.ParseChallenge(access, StageVerify); err == nil {
		t.Fatal("access token accepted as a challenge")
	}
}

func TestStaffTokensRejectExpiredForeignAndCustomerTokens(t *testing.T) {
	now := time.Now().UTC()
	tok := newTestTokens(t, now)
	staff, sess := uuid.New(), uuid.New()

	expired, _ := tok.IssueAccess(staff, sess, RoleAdmin, now.Add(-time.Second))
	if _, _, err := tok.ParseAccess(expired); err == nil {
		t.Error("expired token accepted")
	}

	other, _ := NewTokens("a-completely-different-staff-key-xx", time.Minute, func() time.Time { return now })
	foreign, _ := other.IssueAccess(staff, sess, RoleAdmin, now.Add(time.Minute))
	if _, _, err := tok.ParseAccess(foreign); err == nil {
		t.Error("token signed with another key accepted")
	}

	unsigned := jwt.NewWithClaims(jwt.SigningMethodNone, AccessClaims{
		SessionID: sess,
		Role:      RoleAdmin,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: staff.String(), Issuer: staffIssuer, Audience: []string{audienceAccess},
			IssuedAt: jwt.NewNumericDate(now), ExpiresAt: jwt.NewNumericDate(now.Add(time.Minute)),
		},
	})
	none, _ := unsigned.SignedString(jwt.UnsafeAllowNoneSignatureType)
	if _, _, err := tok.ParseAccess(none); err == nil {
		t.Error("alg=none accepted")
	}

	customer, err := auth.NewTokenSigner(customerPEM(t), "dev-1", time.Minute, nil)
	if err != nil {
		t.Fatal(err)
	}
	custToken, _, err := customer.IssueAccessToken(uuid.New(), uuid.New())
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := tok.ParseAccess(custToken); err == nil {
		t.Fatal("customer access token accepted by the console")
	}
}

func TestNewTokensRefusesShortKeys(t *testing.T) {
	if _, err := NewTokens("too-short", time.Minute, nil); err == nil {
		t.Fatal("short key accepted")
	}
}

func TestEachRoleHoldsOnlyItsOwnJob(t *testing.T) {
	want := map[Role][]Permission{
		RoleSupport:    {PermUsersRead},
		RoleCompliance: {PermUsersRead, PermKYCReview, PermUsersFreeze, PermAuditRead, PermRiskReview},
		RoleFinance:    {PermLedgerRead, PermReportsRead, PermAdjustmentsDraft, PermAdjustmentsApprove},
		RoleAdmin:      {PermUsersRead, PermStaffManage, PermAuditRead},
	}
	all := []Permission{
		PermUsersRead, PermKYCReview, PermUsersFreeze, PermLedgerRead, PermReportsRead,
		PermAdjustmentsDraft, PermAdjustmentsApprove, PermStaffManage, PermAuditRead, PermRiskReview,
	}
	for _, role := range Roles() {
		held := map[Permission]bool{}
		for _, p := range want[role] {
			held[p] = true
		}
		for _, p := range all {
			if role.Can(p) != held[p] {
				t.Errorf("%s can %s = %v, want %v", role, p, role.Can(p), held[p])
			}
		}
	}
	if Role("root").Can(PermStaffManage) {
		t.Error("unknown role holds a permission")
	}
	if _, ok := ParseRole("superuser"); ok {
		t.Error("unknown role parsed")
	}
}

func customerPEM(t *testing.T) []byte {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	b, err := os.ReadFile(filepath.Join(filepath.Dir(file), "..", "auth", "testdata", "jwt_ed25519.pem"))
	if err != nil {
		t.Fatal(err)
	}
	return b
}
