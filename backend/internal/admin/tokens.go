package admin

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

const (
	staffIssuer = "twofold-admin"
	// Access and challenge tokens carry different audiences, so a half-finished
	// login (password ok, no TOTP yet) can never be presented as a session.
	audienceAccess    = "twofold-admin-console"
	audienceChallenge = "twofold-admin-mfa"

	minSigningKeyLen = 32
)

// Challenge stages after a correct password.
const (
	StageEnrol  = "enrol"
	StageVerify = "verify"
)

var errStaffToken = errors.New("admin: invalid staff token")

// AccessClaims identify a staff session. Role is informational; middleware
// reloads the staff row on every request, so a role change applies at once.
type AccessClaims struct {
	SessionID uuid.UUID `json:"sid"`
	Role      Role      `json:"role"`
	jwt.RegisteredClaims
}

// ChallengeClaims prove the password step passed for one staff member.
type ChallengeClaims struct {
	Stage string `json:"stage"`
	jwt.RegisteredClaims
}

// Tokens signs staff tokens with HMAC-SHA256 under the staff key. Customer
// tokens are Ed25519 under a different key, issuer, and audience; this parser
// accepts none of those.
type Tokens struct {
	key          []byte
	accessTTL    time.Duration
	challengeTTL time.Duration
	now          func() time.Time
}

// NewTokens builds a staff token signer.
func NewTokens(key string, accessTTL time.Duration, now func() time.Time) (*Tokens, error) {
	if len(key) < minSigningKeyLen {
		return nil, fmt.Errorf("admin: STAFF_JWT_SIGNING_KEY must be at least %d bytes", minSigningKeyLen)
	}
	if accessTTL <= 0 {
		accessTTL = 30 * time.Minute
	}
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	return &Tokens{key: []byte(key), accessTTL: accessTTL, challengeTTL: 5 * time.Minute, now: now}, nil
}

// AccessTTL is the staff session lifetime. There is no refresh token: when it
// ends, staff sign in again with password and TOTP.
func (t *Tokens) AccessTTL() time.Duration { return t.accessTTL }

// ChallengeTTL is how long the TOTP step may take.
func (t *Tokens) ChallengeTTL() time.Duration { return t.challengeTTL }

// IssueAccess signs a console access token for a session.
func (t *Tokens) IssueAccess(staffID, sessionID uuid.UUID, role Role, expiresAt time.Time) (string, error) {
	now := t.now()
	claims := AccessClaims{
		SessionID: sessionID,
		Role:      role,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   staffID.String(),
			Issuer:    staffIssuer,
			Audience:  []string{audienceAccess},
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(expiresAt),
			ID:        sessionID.String(),
		},
	}
	return t.sign(claims)
}

// IssueChallenge signs the short-lived token between password and TOTP.
func (t *Tokens) IssueChallenge(staffID uuid.UUID, stage string) (string, time.Time, error) {
	now := t.now()
	exp := now.Add(t.challengeTTL)
	jti, err := uuid.NewV7()
	if err != nil {
		return "", time.Time{}, err
	}
	signed, err := t.sign(ChallengeClaims{
		Stage: stage,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   staffID.String(),
			Issuer:    staffIssuer,
			Audience:  []string{audienceChallenge},
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(exp),
			ID:        jti.String(),
		},
	})
	return signed, exp, err
}

// ParseAccess validates a console access token.
func (t *Tokens) ParseAccess(raw string) (AccessClaims, uuid.UUID, error) {
	var claims AccessClaims
	if err := t.parse(raw, &claims, audienceAccess); err != nil {
		return AccessClaims{}, uuid.Nil, err
	}
	staffID, err := uuid.Parse(claims.Subject)
	if err != nil || claims.SessionID == uuid.Nil {
		return AccessClaims{}, uuid.Nil, errStaffToken
	}
	return claims, staffID, nil
}

// ParseChallenge validates a challenge token for the expected stage.
func (t *Tokens) ParseChallenge(raw, stage string) (uuid.UUID, error) {
	var claims ChallengeClaims
	if err := t.parse(raw, &claims, audienceChallenge); err != nil {
		return uuid.Nil, err
	}
	if claims.Stage != stage {
		return uuid.Nil, errStaffToken
	}
	staffID, err := uuid.Parse(claims.Subject)
	if err != nil {
		return uuid.Nil, errStaffToken
	}
	return staffID, nil
}

func (t *Tokens) sign(claims jwt.Claims) (string, error) {
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.key)
}

func (t *Tokens) parse(raw string, claims jwt.Claims, audience string) error {
	token, err := jwt.ParseWithClaims(raw, claims, func(*jwt.Token) (any, error) {
		return t.key, nil
	},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithIssuer(staffIssuer),
		jwt.WithAudience(audience),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithTimeFunc(t.now),
	)
	if err != nil || !token.Valid {
		return errStaffToken
	}
	return nil
}
