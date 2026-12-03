package admin

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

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
