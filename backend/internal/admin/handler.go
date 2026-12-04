package admin

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
	"github.com/hosama-adem/twofold/backend/internal/platform/ratelimit"
)

const ctxKeyPrincipal = "admin_principal"

// Handler serves /admin/v1. It shares nothing with the customer auth stack:
// no middleware, no token parser, no session table.
type Handler struct {
	svc     *Service
	limiter ratelimit.Limiter
}

// NewHandler builds the console HTTP adapter.
func NewHandler(svc *Service, limiter ratelimit.Limiter) *Handler {
	if limiter == nil {
		limiter = ratelimit.NewMemory(ratelimit.Config{})
	}
	return &Handler{svc: svc, limiter: limiter}
}

// PublicRoutes are the only /admin/v1 routes reachable without a staff
// session. Every other admin route must reject any other bearer token.
var PublicRoutes = map[string]struct{}{
	"POST /admin/v1/auth/login":       {},
	"POST /admin/v1/auth/totp/enrol":  {},
	"POST /admin/v1/auth/totp/verify": {},
}

// Mount registers the console routes.
func (h *Handler) Mount(e *gin.Engine) {
	g := e.Group("/admin/v1", noStore)

	g.POST("/auth/login", h.Login)
	g.POST("/auth/totp/enrol", h.EnrolTOTP)
	g.POST("/auth/totp/verify", h.VerifyTOTP)

	staff := g.Group("", h.RequireStaff())
	staff.GET("/auth/me", h.Me)
	staff.POST("/auth/logout", h.Logout)
	staff.GET("/staff", RequirePermission(PermStaffManage), h.ListStaff)

	staff.GET("/users", RequirePermission(PermUsersRead), h.SearchCustomers)
	staff.GET("/users/:id", RequirePermission(PermUsersRead), h.GetCustomer)
	staff.GET("/users/:id/staff-actions", RequirePermission(PermAuditRead), h.CustomerStaffActions)

	staff.GET("/kyc/submissions", RequirePermission(PermKYCReview), h.ListKYC)
	staff.POST("/kyc/submissions/:id/approve", RequirePermission(PermKYCReview), h.ApproveKYC)
	staff.POST("/kyc/submissions/:id/reject", RequirePermission(PermKYCReview), h.RejectKYC)

	staff.POST("/wallets/:id/freeze", RequirePermission(PermUsersFreeze), h.FreezeWallet)
	staff.POST("/wallets/:id/unfreeze", RequirePermission(PermUsersFreeze), h.UnfreezeWallet)

	staff.GET("/transactions", RequirePermission(PermLedgerRead), h.SearchTransactions)
	staff.GET("/transactions/:id", RequirePermission(PermLedgerRead), h.GetTransaction)

	staff.GET("/integrity", RequirePermission(PermReportsRead), h.IntegrityOverview)
	staff.POST("/integrity/checks", RequirePermission(PermReportsRead), h.RunCheck)

	draftOrApprove := RequireAnyPermission(PermAdjustmentsDraft, PermAdjustmentsApprove)
	staff.GET("/adjustments", draftOrApprove, h.ListAdjustments)
	staff.POST("/adjustments", RequirePermission(PermAdjustmentsDraft), h.CreateAdjustment)
	staff.GET("/adjustments/:id", draftOrApprove, h.GetAdjustment)
	staff.POST("/adjustments/:id/approve", RequirePermission(PermAdjustmentsApprove), h.ApproveAdjustment)
	staff.POST("/adjustments/:id/reject", RequirePermission(PermAdjustmentsApprove), h.RejectAdjustment)
	staff.GET("/accounts", RequirePermission(PermAdjustmentsDraft), h.SearchAccounts)

	staff.GET("/audit-logs", RequirePermission(PermAuditRead), h.ListAuditLogs)

	staff.GET("/risk/flags", RequirePermission(PermRiskReview), h.ListRiskFlags)
	staff.GET("/risk/flags/:id", RequirePermission(PermRiskReview), h.GetRiskFlag)
	staff.POST("/risk/flags/:id/release", RequirePermission(PermRiskReview), h.ReleaseRiskFlag)
	staff.POST("/risk/flags/:id/reject", RequirePermission(PermRiskReview), h.RejectRiskFlag)
}

// RequireStaff admits a valid console access token for an active, enrolled
// staff member. Customer tokens fail here: different algorithm, key, issuer,
// and audience.
func (h *Handler) RequireStaff() gin.HandlerFunc {
	return func(c *gin.Context) {
		raw := bearerToken(c.GetHeader("Authorization"))
		if raw == "" {
			httpx.WriteError(c, unauthorized())
			return
		}
		p, err := h.svc.Authenticate(c.Request.Context(), raw)
		if err != nil {
			httpx.WriteError(c, err)
			return
		}
		c.Set(ctxKeyPrincipal, p)
		c.Next()
	}
}

// RequirePermission lets a request through only if the staff role holds p.
func RequirePermission(p Permission) gin.HandlerFunc {
	return func(c *gin.Context) {
		principal, ok := PrincipalFromContext(c)
		if !ok || !principal.Role.Can(p) {
			httpx.WriteError(c, forbidden())
			return
		}
		c.Next()
	}
}

// RequireAnyPermission lets a request through when the role holds one of ps.
func RequireAnyPermission(ps ...Permission) gin.HandlerFunc {
	return func(c *gin.Context) {
		principal, ok := PrincipalFromContext(c)
		if ok {
			for _, p := range ps {
				if principal.Role.Can(p) {
					c.Next()
					return
				}
			}
		}
		httpx.WriteError(c, forbidden())
	}
}

// PrincipalFromContext returns the staff member RequireStaff admitted.
func PrincipalFromContext(c *gin.Context) (Principal, bool) {
	v, ok := c.Get(ctxKeyPrincipal)
	if !ok {
		return Principal{}, false
	}
	p, ok := v.(Principal)
	return p, ok
}

// Login handles POST /admin/v1/auth/login.
func (h *Handler) Login(c *gin.Context) {
	var in LoginInput
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	if !h.allow(c, "login", "email:"+strings.ToLower(strings.TrimSpace(in.Email))) {
		return
	}
	out, err := h.svc.Login(c.Request.Context(), in, meta(c))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// EnrolTOTP handles POST /admin/v1/auth/totp/enrol.
func (h *Handler) EnrolTOTP(c *gin.Context) {
	h.totp(c, "totp_enrol", h.svc.EnrolTOTP)
}

// VerifyTOTP handles POST /admin/v1/auth/totp/verify.
func (h *Handler) VerifyTOTP(c *gin.Context) {
	h.totp(c, "totp_verify", h.svc.VerifyTOTP)
}

func (h *Handler) totp(c *gin.Context, route string, step func(ctx context.Context, in TOTPInput, m Meta) (Session, error)) {
	var in TOTPInput
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	if !h.allow(c, route, "") {
		return
	}
	out, err := step(c.Request.Context(), in, meta(c))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// Me handles GET /admin/v1/auth/me.
func (h *Handler) Me(c *gin.Context) {
	p, _ := PrincipalFromContext(c)
	c.JSON(http.StatusOK, p.Profile)
}

// Logout handles POST /admin/v1/auth/logout.
func (h *Handler) Logout(c *gin.Context) {
	p, _ := PrincipalFromContext(c)
	if err := h.svc.Logout(c.Request.Context(), p, meta(c)); err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// ListStaff handles GET /admin/v1/staff.
func (h *Handler) ListStaff(c *gin.Context) {
	items, err := h.svc.ListStaff(c.Request.Context())
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// SearchCustomers handles GET /admin/v1/users?q=.
func (h *Handler) SearchCustomers(c *gin.Context) {
	items, err := h.svc.SearchCustomers(c.Request.Context(), c.Query("q"))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// GetCustomer handles GET /admin/v1/users/:id.
func (h *Handler) GetCustomer(c *gin.Context) {
	id, ok := pathID(c, customerNotFound())
	if !ok {
		return
	}
	out, err := h.svc.GetCustomer(c.Request.Context(), id)
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// CustomerStaffActions handles GET /admin/v1/users/:id/staff-actions.
func (h *Handler) CustomerStaffActions(c *gin.Context) {
	id, ok := pathID(c, customerNotFound())
	if !ok {
		return
	}
	items, err := h.svc.CustomerStaffActions(c.Request.Context(), id)
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// ListKYC handles GET /admin/v1/kyc/submissions?queue=waiting|decided.
func (h *Handler) ListKYC(c *gin.Context) {
	items, err := h.svc.ListKYC(c.Request.Context(), KYCQueue(c.Query("queue")))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// ApproveKYC handles POST /admin/v1/kyc/submissions/:id/approve.
func (h *Handler) ApproveKYC(c *gin.Context) { h.decideKYC(c, true) }

// RejectKYC handles POST /admin/v1/kyc/submissions/:id/reject.
func (h *Handler) RejectKYC(c *gin.Context) { h.decideKYC(c, false) }

func (h *Handler) decideKYC(c *gin.Context, approve bool) {
	id, ok := pathID(c, httpx.NotFound("KYC application not found."))
	if !ok {
		return
	}
	var in ReasonInput
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	p, _ := PrincipalFromContext(c)
	out, err := h.svc.DecideKYC(c.Request.Context(), p, id, approve, in, meta(c))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// FreezeWallet handles POST /admin/v1/wallets/:id/freeze.
func (h *Handler) FreezeWallet(c *gin.Context) {
	id, ok := pathID(c, httpx.NotFound("Wallet not found."))
	if !ok {
		return
	}
	var in FreezeInput
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	p, _ := PrincipalFromContext(c)
	out, err := h.svc.FreezeWallet(c.Request.Context(), p, id, in, meta(c))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// UnfreezeWallet handles POST /admin/v1/wallets/:id/unfreeze.
func (h *Handler) UnfreezeWallet(c *gin.Context) {
	id, ok := pathID(c, httpx.NotFound("Wallet not found."))
	if !ok {
		return
	}
	var in ReasonInput
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	p, _ := PrincipalFromContext(c)
	out, err := h.svc.UnfreezeWallet(c.Request.Context(), p, id, in, meta(c))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// SearchTransactions handles GET /admin/v1/transactions.
func (h *Handler) SearchTransactions(c *gin.Context) {
	page, err := h.svc.SearchTransactions(c.Request.Context(), TransactionFilter{
		Q:      c.Query("q"),
		UserID: c.Query("user_id"),
		Status: c.Query("status"),
		Kind:   c.Query("kind"),
		From:   c.Query("from"),
		To:     c.Query("to"),
		Cursor: c.Query("cursor"),
	})
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

// GetTransaction handles GET /admin/v1/transactions/:id.
func (h *Handler) GetTransaction(c *gin.Context) {
	id, ok := pathID(c, transactionNotFound())
	if !ok {
		return
	}
	out, err := h.svc.GetTransaction(c.Request.Context(), id)
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// IntegrityOverview handles GET /admin/v1/integrity.
func (h *Handler) IntegrityOverview(c *gin.Context) {
	out, err := h.svc.IntegrityOverview(c.Request.Context())
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// RunCheck handles POST /admin/v1/integrity/checks. A drift run reads every
// account, so each staff member gets the same small bucket as sign-in.
func (h *Handler) RunCheck(c *gin.Context) {
	var in CheckInput
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	p, _ := PrincipalFromContext(c)
	if !h.allow(c, "integrity_check", "staff:"+p.StaffID.String()) {
		return
	}
	out, err := h.svc.RunCheck(c.Request.Context(), p, in, meta(c))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// ListAdjustments handles GET /admin/v1/adjustments?status=.
func (h *Handler) ListAdjustments(c *gin.Context) {
	items, err := h.svc.ListAdjustments(c.Request.Context(), c.Query("status"))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// CreateAdjustment handles POST /admin/v1/adjustments.
func (h *Handler) CreateAdjustment(c *gin.Context) {
	var in AdjustmentDraft
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	p, _ := PrincipalFromContext(c)
	out, err := h.svc.CreateAdjustment(c.Request.Context(), p, in, meta(c))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusCreated, out)
}

// GetAdjustment handles GET /admin/v1/adjustments/:id.
func (h *Handler) GetAdjustment(c *gin.Context) {
	id, ok := pathID(c, adjustmentNotFound())
	if !ok {
		return
	}
	out, err := h.svc.GetAdjustment(c.Request.Context(), id)
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// ApproveAdjustment handles POST /admin/v1/adjustments/:id/approve.
func (h *Handler) ApproveAdjustment(c *gin.Context) { h.decideAdjustment(c, true) }

// RejectAdjustment handles POST /admin/v1/adjustments/:id/reject.
func (h *Handler) RejectAdjustment(c *gin.Context) { h.decideAdjustment(c, false) }

func (h *Handler) decideAdjustment(c *gin.Context, approve bool) {
	id, ok := pathID(c, adjustmentNotFound())
	if !ok {
		return
	}
	var in ReasonInput
	if err := httpx.BindJSON(c, &in); err != nil {
		httpx.WriteError(c, err)
		return
	}
	p, _ := PrincipalFromContext(c)
	var (
		out AdjustmentResult
		err error
	)
	if approve {
		out, err = h.svc.ApproveAdjustment(c.Request.Context(), p, id, in, meta(c))
	} else {
		out, err = h.svc.RejectAdjustment(c.Request.Context(), p, id, in, meta(c))
	}
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// SearchAccounts handles GET /admin/v1/accounts?q=.
func (h *Handler) SearchAccounts(c *gin.Context) {
	items, err := h.svc.SearchAccounts(c.Request.Context(), c.Query("q"))
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": items})
}

// ListAuditLogs handles GET /admin/v1/audit-logs.
func (h *Handler) ListAuditLogs(c *gin.Context) {
	page, err := h.svc.ListAuditLogs(c.Request.Context(), AuditFilter{
		Q: c.Query("q"), Action: c.Query("action"), ActorKind: c.Query("actor_kind"),
		TargetType: c.Query("target_type"), From: c.Query("from"), To: c.Query("to"),
		Cursor: c.Query("cursor"),
	})
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, page)
}

// pathID reads the :id segment. A malformed id names nothing, so it is a 404.
func pathID(c *gin.Context, notFound *httpx.Error) (uuid.UUID, bool) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		httpx.WriteError(c, notFound)
		return uuid.Nil, false
	}
	return id, true
}

func (h *Handler) allow(c *gin.Context, route, key string) bool {
	keys := []string{"admin:ip:" + c.ClientIP() + ":" + route}
	if key != "" {
		keys = append(keys, "admin:"+key+":"+route)
	}
	res, err := ratelimit.AllowAll(c.Request.Context(), h.limiter, keys...)
	if err != nil {
		httpx.WriteError(c, httpx.Internal("Rate limiter unavailable."))
		return false
	}
	if !res.Allowed {
		httpx.WriteError(c, httpx.RateLimited(res.RetryAfter))
		return false
	}
	return true
}

func noStore(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Next()
}

func meta(c *gin.Context) Meta {
	return Meta{
		IP:        c.ClientIP(),
		UserAgent: c.Request.UserAgent(),
		RequestID: httpx.RequestIDFromContext(c),
	}
}

func bearerToken(header string) string {
	const prefix = "Bearer "
	if !strings.HasPrefix(header, prefix) {
		return ""
	}
	return strings.TrimSpace(strings.TrimPrefix(header, prefix))
}
