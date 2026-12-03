package admin

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/hosama-adem/twofold/backend/internal/admin/admindb"
	"github.com/hosama-adem/twofold/backend/internal/audit"
	"github.com/hosama-adem/twofold/backend/internal/auth"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

// Audit actions written by the console.
const (
	ActionStaffCreated      = "staff.created"
	ActionStaffLoginSuccess = "staff.login.success"
	ActionStaffLoginFailure = "staff.login.failure"
	ActionStaffTOTPEnrolled = "staff.totp.enrolled"
	ActionStaffLockout      = "staff.lockout"
	ActionStaffLogout       = "staff.logout"
)

const (
	statusActive = "active"

	defaultMaxAttempts = 5
	defaultLockFor     = 15 * time.Minute
	minStaffPassword   = 12

	// bootstrapLockKey serialises "create the first admin" across processes.
	bootstrapLockKey = 0x7477_6f66_0039
)

// dummyHash keeps the unknown-email path as slow as a real password check.
var dummyHash = func() string {
	h, err := auth.HashPassword("staff-timing-dummy-password")
	if err != nil {
		panic("admin: dummy hash: " + err.Error())
	}
	return h
}()

// Config wires a Service.
type Config struct {
	SigningKey string
	// TOTPKey seals TOTP secrets at rest. It is separate from SigningKey so
	// rotating the token key does not lock every staff member out.
	TOTPKey   string
	AccessTTL time.Duration
	Now       func() time.Time
	Log       *slog.Logger
	// Checks are the integrity jobs staff may run by hand, keyed "drift" and
	// "settlement". A missing key means that check only runs on schedule.
	Checks map[string]Check
}

// Service owns staff identity: passwords, TOTP, sessions, and roles.
type Service struct {
	pool        *pgxpool.Pool
	q           *admindb.Queries
	tokens      *Tokens
	box         *secretBox
	audit       *audit.Recorder
	now         func() time.Time
	log         *slog.Logger
	maxAttempts int32
	lockFor     time.Duration
	checks      map[string]Check
}

// NewService builds the staff identity service.
func NewService(pool *pgxpool.Pool, rec *audit.Recorder, cfg Config) (*Service, error) {
	now := cfg.Now
	if now == nil {
		now = func() time.Time { return time.Now().UTC() }
	}
	tokens, err := NewTokens(cfg.SigningKey, cfg.AccessTTL, now)
	if err != nil {
		return nil, err
	}
	box, err := newSecretBox(cfg.TOTPKey)
	if err != nil {
		return nil, err
	}
	log := cfg.Log
	if log == nil {
		log = slog.Default()
	}
	return &Service{
		pool:        pool,
		q:           admindb.New(pool),
		tokens:      tokens,
		box:         box,
		audit:       rec,
		now:         now,
		log:         log,
		maxAttempts: defaultMaxAttempts,
		lockFor:     defaultLockFor,
		checks:      cfg.Checks,
	}, nil
}

// Tokens exposes the signer (tests mint expired or foreign tokens with it).
func (s *Service) Tokens() *Tokens { return s.tokens }

// Meta is request metadata recorded on sessions and audit rows.
type Meta struct {
	IP        string
	UserAgent string
	RequestID string
}

// Profile is the staff member as the console sees them.
type Profile struct {
	ID          uuid.UUID    `json:"id"`
	Email       string       `json:"email"`
	DisplayName string       `json:"display_name"`
	Role        Role         `json:"role"`
	Permissions []Permission `json:"permissions"`
}

// StaffListItem is one row of the staff directory.
type StaffListItem struct {
	ID           uuid.UUID `json:"id"`
	Email        string    `json:"email"`
	DisplayName  string    `json:"display_name"`
	Role         Role      `json:"role"`
	Status       string    `json:"status"`
	TOTPEnrolled bool      `json:"totp_enrolled"`
	CreatedAt    time.Time `json:"created_at"`
}

// Principal is the authenticated staff member on a request.
type Principal struct {
	StaffID   uuid.UUID
	SessionID uuid.UUID
	Role      Role
	Profile   Profile
}

// LoginInput is step one: email and password.
type LoginInput struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// Enrolment is shown once, while the authenticator is being set up.
type Enrolment struct {
	Secret     string `json:"secret"`
	OtpauthURI string `json:"otpauth_uri"`
}

// LoginStep tells the console which TOTP screen comes next.
type LoginStep struct {
	Next           string     `json:"next"`
	ChallengeToken string     `json:"challenge_token"`
	ExpiresIn      int64      `json:"expires_in"`
	Enrolment      *Enrolment `json:"enrolment,omitempty"`
}

// TOTPInput is step two: the challenge from step one and a 6-digit code.
type TOTPInput struct {
	ChallengeToken string `json:"challenge_token"`
	Code           string `json:"code"`
}

// Session is a signed-in console session.
type Session struct {
	AccessToken string  `json:"access_token"`
	TokenType   string  `json:"token_type"`
	ExpiresIn   int64   `json:"expires_in"`
	Staff       Profile `json:"staff"`
}

// CreateInput creates a staff account.
type CreateInput struct {
	Email       string
	DisplayName string
	Password    string
	Role        Role
}

// Login checks email and password and returns the TOTP step. A correct
// password alone never yields a session.
func (s *Service) Login(ctx context.Context, in LoginInput, meta Meta) (LoginStep, error) {
	email, err := normalizeEmail(in.Email)
	if err != nil || in.Password == "" {
		return LoginStep{}, invalidCredentials()
	}
	now := s.now()

	st, err := s.q.GetStaffByEmail(ctx, email)
	if err != nil {
		_, _ = auth.VerifyPassword(dummyHash, in.Password)
		if errors.Is(err, pgx.ErrNoRows) {
			s.record(ctx, audit.Entry{
				ActorKind:  audit.ActorAnonymous,
				Action:     ActionStaffLoginFailure,
				TargetType: "staff_auth",
				Summary:    map[string]any{"result": "unknown_email", "step": "password"},
			}, meta)
			return LoginStep{}, invalidCredentials()
		}
		return LoginStep{}, err
	}

	ok, verr := auth.VerifyPassword(st.PasswordHash, in.Password)
	passwordOK := verr == nil && ok
	if locked(st, now) {
		// A locked account says so only to someone who knows the password.
		if passwordOK {
			return LoginStep{}, staffLocked(*st.LockedUntil)
		}
		return LoginStep{}, invalidCredentials()
	}
	if !passwordOK || st.Status != statusActive {
		if err := s.fail(ctx, st, "password", meta); err != nil {
			return LoginStep{}, err
		}
		return LoginStep{}, invalidCredentials()
	}

	if st.TotpEnrolledAt != nil {
		token, exp, err := s.tokens.IssueChallenge(st.ID, StageVerify)
		if err != nil {
			return LoginStep{}, err
		}
		return LoginStep{Next: StageVerify, ChallengeToken: token, ExpiresIn: seconds(exp.Sub(now))}, nil
	}

	// Not enrolled yet: a fresh pending secret each time, so an abandoned
	// enrolment QR stops working at the next sign-in.
	secret, err := NewTOTPSecret()
	if err != nil {
		return LoginStep{}, err
	}
	sealed, nonce, err := s.box.seal(secret, totpAAD(st.ID[:]))
	if err != nil {
		return LoginStep{}, err
	}
	if err := s.q.SetPendingTOTP(ctx, admindb.SetPendingTOTPParams{
		ID: st.ID, TotpPendingSecret: sealed, TotpPendingNonce: nonce, UpdatedAt: now,
	}); err != nil {
		return LoginStep{}, err
	}
	token, exp, err := s.tokens.IssueChallenge(st.ID, StageEnrol)
	if err != nil {
		return LoginStep{}, err
	}
	return LoginStep{
		Next:           StageEnrol,
		ChallengeToken: token,
		ExpiresIn:      seconds(exp.Sub(now)),
		Enrolment: &Enrolment{
			Secret:     EncodeTOTPSecret(secret),
			OtpauthURI: TOTPURI(secret, st.Email),
		},
	}, nil
}

// EnrolTOTP confirms the authenticator with its first code and signs in.
func (s *Service) EnrolTOTP(ctx context.Context, in TOTPInput, meta Meta) (Session, error) {
	st, err := s.challenged(ctx, in.ChallengeToken, StageEnrol)
	if err != nil {
		return Session{}, err
	}
	if st.TotpEnrolledAt != nil {
		return Session{}, totpAlreadyEnrolled()
	}
	if st.TotpPendingSecret == nil {
		return Session{}, challengeInvalid()
	}
	secret, err := s.box.open(st.TotpPendingSecret, st.TotpPendingNonce, totpAAD(st.ID[:]))
	if err != nil {
		return Session{}, err
	}
	now := s.now()
	step, ok := MatchTOTP(secret, in.Code, now)
	if !ok {
		if err := s.fail(ctx, st, "totp_enrol", meta); err != nil {
			return Session{}, err
		}
		return Session{}, invalidTOTP()
	}
	confirmed, err := s.q.ConfirmTOTP(ctx, admindb.ConfirmTOTPParams{ID: st.ID, Now: &now, Step: &step})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Session{}, totpAlreadyEnrolled()
		}
		return Session{}, err
	}
	s.record(ctx, audit.Entry{
		ActorStaffID: &confirmed.ID,
		Action:       ActionStaffTOTPEnrolled,
		TargetType:   "staff",
		TargetID:     &confirmed.ID,
		Summary:      map[string]any{"result": "ok"},
	}, meta)
	return s.openSession(ctx, confirmed, meta)
}

// VerifyTOTP checks a code from an enrolled authenticator and signs in.
func (s *Service) VerifyTOTP(ctx context.Context, in TOTPInput, meta Meta) (Session, error) {
	st, err := s.challenged(ctx, in.ChallengeToken, StageVerify)
	if err != nil {
		return Session{}, err
	}
	if st.TotpEnrolledAt == nil {
		return Session{}, challengeInvalid()
	}
	secret, err := s.box.open(st.TotpSecret, st.TotpNonce, totpAAD(st.ID[:]))
	if err != nil {
		return Session{}, err
	}
	now := s.now()
	step, ok := MatchTOTP(secret, in.Code, now)
	if !ok {
		if err := s.fail(ctx, st, "totp", meta); err != nil {
			return Session{}, err
		}
		return Session{}, invalidTOTP()
	}
	accepted, err := s.q.AcceptTOTPStep(ctx, admindb.AcceptTOTPStepParams{ID: st.ID, Step: &step, Now: now})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// The code was right but already spent (or older than the last one).
			if err := s.fail(ctx, st, "totp_replay", meta); err != nil {
				return Session{}, err
			}
			return Session{}, invalidTOTP()
		}
		return Session{}, err
	}
	return s.openSession(ctx, accepted, meta)
}

// Authenticate resolves a console access token to an active staff member.
// The staff row is reloaded every time: disabling someone or changing their
// role takes effect on their next request, not when the token expires.
func (s *Service) Authenticate(ctx context.Context, raw string) (Principal, error) {
	claims, staffID, err := s.tokens.ParseAccess(raw)
	if err != nil {
		return Principal{}, unauthorized()
	}
	sess, err := s.q.GetStaffSession(ctx, claims.SessionID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Principal{}, unauthorized()
		}
		return Principal{}, err
	}
	if sess.StaffID != staffID || sess.RevokedAt != nil || !s.now().Before(sess.ExpiresAt) {
		return Principal{}, unauthorized()
	}
	st, err := s.q.GetStaffByID(ctx, staffID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Principal{}, unauthorized()
		}
		return Principal{}, err
	}
	if st.Status != statusActive || st.TotpEnrolledAt == nil {
		return Principal{}, unauthorized()
	}
	profile := toProfile(st)
	return Principal{StaffID: st.ID, SessionID: sess.ID, Role: profile.Role, Profile: profile}, nil
}

// Logout revokes the current console session.
func (s *Service) Logout(ctx context.Context, p Principal, meta Meta) error {
	now := s.now()
	if _, err := s.q.RevokeStaffSession(ctx, admindb.RevokeStaffSessionParams{ID: p.SessionID, RevokedAt: &now}); err != nil {
		return err
	}
	s.record(ctx, audit.Entry{
		ActorStaffID: &p.StaffID,
		Action:       ActionStaffLogout,
		TargetType:   "staff_session",
		TargetID:     &p.SessionID,
		Summary:      map[string]any{"result": "ok"},
	}, meta)
	return nil
}

// ListStaff returns the staff directory.
func (s *Service) ListStaff(ctx context.Context) ([]StaffListItem, error) {
	rows, err := s.q.ListStaff(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]StaffListItem, 0, len(rows))
	for _, r := range rows {
		out = append(out, StaffListItem{
			ID:           r.ID,
			Email:        r.Email,
			DisplayName:  r.DisplayName,
			Role:         Role(r.Role),
			Status:       r.Status,
			TOTPEnrolled: r.TotpEnrolledAt != nil,
			CreatedAt:    r.CreatedAt,
		})
	}
	return out, nil
}

// CreateStaff adds a staff account. They enrol TOTP at their first sign-in.
func (s *Service) CreateStaff(ctx context.Context, in CreateInput) (Profile, error) {
	var out Profile
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		p, err := s.createOnTx(ctx, tx, in)
		out = p
		return err
	})
	return out, err
}

// CreateFirstAdmin creates the bootstrap admin, and refuses once any active
// admin exists. An advisory lock makes two racing commands create one admin.
func (s *Service) CreateFirstAdmin(ctx context.Context, in CreateInput) (Profile, error) {
	in.Role = RoleAdmin
	var out Profile
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", int64(bootstrapLockKey)); err != nil {
			return err
		}
		n, err := s.q.WithTx(tx).CountActiveAdmins(ctx)
		if err != nil {
			return err
		}
		if n > 0 {
			return ErrAdminExists
		}
		p, err := s.createOnTx(ctx, tx, in)
		out = p
		return err
	})
	return out, err
}

func (s *Service) createOnTx(ctx context.Context, tx pgx.Tx, in CreateInput) (Profile, error) {
	email, err := normalizeEmail(in.Email)
	if err != nil {
		return Profile{}, err
	}
	name := strings.TrimSpace(in.DisplayName)
	if n := len([]rune(name)); n < 2 || n > 60 {
		return Profile{}, httpx.ValidationFailed("Display name must be 2 to 60 characters.")
	}
	if _, ok := ParseRole(string(in.Role)); !ok {
		return Profile{}, httpx.ValidationFailed("Role must be support, compliance, finance, or admin.")
	}
	if err := validateStaffPassword(in.Password); err != nil {
		return Profile{}, err
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		return Profile{}, err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return Profile{}, err
	}
	st, err := s.q.WithTx(tx).InsertStaff(ctx, admindb.InsertStaffParams{
		ID:           id,
		Email:        email,
		DisplayName:  name,
		PasswordHash: hash,
		Role:         string(in.Role),
		CreatedAt:    s.now(),
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return Profile{}, staffExists()
		}
		return Profile{}, err
	}
	if s.audit != nil {
		if err := s.audit.RecordTx(ctx, tx, audit.Entry{
			ActorKind:  audit.ActorSystem,
			Action:     ActionStaffCreated,
			TargetType: "staff",
			TargetID:   &st.ID,
			Summary:    map[string]any{"role": st.Role},
		}); err != nil {
			return Profile{}, err
		}
	}
	return toProfile(st), nil
}

// challenged turns a challenge token into an active, unlocked staff row.
func (s *Service) challenged(ctx context.Context, token, stage string) (admindb.StaffUser, error) {
	staffID, err := s.tokens.ParseChallenge(token, stage)
	if err != nil {
		return admindb.StaffUser{}, challengeInvalid()
	}
	st, err := s.q.GetStaffByID(ctx, staffID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return admindb.StaffUser{}, challengeInvalid()
		}
		return admindb.StaffUser{}, err
	}
	if st.Status != statusActive {
		return admindb.StaffUser{}, challengeInvalid()
	}
	if locked(st, s.now()) {
		return admindb.StaffUser{}, staffLocked(*st.LockedUntil)
	}
	return st, nil
}

func (s *Service) openSession(ctx context.Context, st admindb.StaffUser, meta Meta) (Session, error) {
	now := s.now()
	id, err := uuid.NewV7()
	if err != nil {
		return Session{}, err
	}
	exp := now.Add(s.tokens.AccessTTL())
	if _, err := s.q.CreateStaffSession(ctx, admindb.CreateStaffSessionParams{
		ID:        id,
		StaffID:   st.ID,
		UserAgent: optional(meta.UserAgent),
		Ip:        optional(meta.IP),
		ExpiresAt: exp,
		CreatedAt: now,
	}); err != nil {
		return Session{}, err
	}
	token, err := s.tokens.IssueAccess(st.ID, id, Role(st.Role), exp)
	if err != nil {
		return Session{}, err
	}
	s.record(ctx, audit.Entry{
		ActorStaffID: &st.ID,
		Action:       ActionStaffLoginSuccess,
		TargetType:   "staff_session",
		TargetID:     &id,
		Summary:      map[string]any{"result": "ok", "role": st.Role},
	}, meta)
	return Session{
		AccessToken: token,
		TokenType:   "Bearer",
		ExpiresIn:   seconds(exp.Sub(now)),
		Staff:       toProfile(st),
	}, nil
}

// fail counts a failed attempt and audits it. The counter is shared by the
// password and TOTP steps, so guessing codes locks the account too.
func (s *Service) fail(ctx context.Context, st admindb.StaffUser, step string, meta Meta) error {
	now := s.now()
	updated, err := s.q.RecordStaffFailure(ctx, admindb.RecordStaffFailureParams{
		ID:          st.ID,
		MaxAttempts: s.maxAttempts,
		LockUntil:   now.Add(s.lockFor),
		Now:         now,
	})
	if err != nil {
		return err
	}
	s.record(ctx, audit.Entry{
		ActorStaffID: &st.ID,
		Action:       ActionStaffLoginFailure,
		TargetType:   "staff_auth",
		Summary:      map[string]any{"result": "rejected", "step": step},
	}, meta)
	if locked(updated, now) && !locked(st, now) {
		s.record(ctx, audit.Entry{
			ActorStaffID: &st.ID,
			Action:       ActionStaffLockout,
			TargetType:   "staff",
			TargetID:     &st.ID,
			Summary:      map[string]any{"locked_until": updated.LockedUntil.UTC().Format(time.RFC3339)},
		}, meta)
	}
	return nil
}

func (s *Service) record(ctx context.Context, e audit.Entry, meta Meta) {
	if s.audit == nil {
		return
	}
	e.IP, e.UserAgent, e.RequestID = meta.IP, meta.UserAgent, meta.RequestID
	if err := s.audit.Record(ctx, e); err != nil {
		s.log.Error("audit record failed", "action", e.Action, "error", err)
	}
}

func toProfile(st admindb.StaffUser) Profile {
	role := Role(st.Role)
	return Profile{
		ID:          st.ID,
		Email:       st.Email,
		DisplayName: st.DisplayName,
		Role:        role,
		Permissions: role.Permissions(),
	}
}

func locked(st admindb.StaffUser, now time.Time) bool {
	return st.LockedUntil != nil && st.LockedUntil.After(now)
}

func normalizeEmail(raw string) (string, error) {
	email := strings.ToLower(strings.TrimSpace(raw))
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email || len(email) > 254 || !strings.Contains(email[strings.LastIndex(email, "@"):], ".") {
		return "", httpx.ValidationFailed("Enter a valid work email address.")
	}
	return email, nil
}

func validateStaffPassword(pw string) error {
	if len(pw) < minStaffPassword {
		return httpx.ValidationFailed(fmt.Sprintf("Staff passwords must be at least %d characters.", minStaffPassword))
	}
	return auth.ValidatePassword(pw)
}

func optional(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func seconds(d time.Duration) int64 {
	return int64(d.Round(time.Second) / time.Second)
}
