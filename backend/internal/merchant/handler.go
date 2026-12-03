package merchant

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/hosama-adem/twofold/backend/internal/pin"
	"github.com/hosama-adem/twofold/backend/internal/platform/httpx"
)

// CurrentUser reads the authenticated user id set by access-token middleware.
type CurrentUser func(c *gin.Context) (uuid.UUID, bool)

// Handler serves /v1/merchants and /v1/merchant-payments (FR-MER).
type Handler struct {
	svc         *Service
	pins        *pin.Service
	require     gin.HandlerFunc
	idempotent  gin.HandlerFunc
	currentUser CurrentUser
}

// NewHandler builds the merchant HTTP adapter. Pay mounts Idempotency-Key
// middleware after auth, same as transfers.
func NewHandler(
	svc *Service,
	pins *pin.Service,
	require gin.HandlerFunc,
	idempotent gin.HandlerFunc,
	currentUser CurrentUser,
) *Handler {
	return &Handler{
		svc:         svc,
		pins:        pins,
		require:     require,
		idempotent:  idempotent,
		currentUser: currentUser,
	}
}

type createBody struct {
	DisplayName string `json:"display_name"`
	Category    string `json:"category"`
}

type previewBody struct {
	Payload     string `json:"payload"`
	Code        string `json:"code"`
	AmountMinor int64  `json:"amount_minor"`
}

type payBody struct {
	Payload     string `json:"payload"`
	Code        string `json:"code"`
	AmountMinor int64  `json:"amount_minor"`
	Note        string `json:"note"`
	PIN         string `json:"pin"`
}

// Mount registers merchant routes behind auth.
func (h *Handler) Mount(e *gin.Engine) {
	e.POST("/v1/merchants", h.require, h.Create)
	e.GET("/v1/merchants/me/qr", h.require, h.QR)
	e.POST("/v1/merchant-payments/preview", h.require, h.Preview)
	e.POST("/v1/merchant-payments", h.require, h.idempotent, h.Pay)
}

// Create handles POST /v1/merchants.
func (h *Handler) Create(c *gin.Context) {
	userID, ok := h.caller(c)
	if !ok {
		return
	}
	var body createBody
	if err := httpx.BindJSON(c, &body); err != nil {
		httpx.WriteError(c, err)
		return
	}
	out, err := h.svc.Create(c.Request.Context(), CreateInput{
		UserID:      userID,
		DisplayName: body.DisplayName,
		Category:    body.Category,
	})
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusCreated, out)
}

// QR handles GET /v1/merchants/me/qr?amount_minor=.
func (h *Handler) QR(c *gin.Context) {
	userID, ok := h.caller(c)
	if !ok {
		return
	}
	var amount int64
	if raw := strings.TrimSpace(c.Query("amount_minor")); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n <= 0 {
			httpx.WriteError(c, httpx.ValidationFailed("amount_minor must be a positive integer."))
			return
		}
		amount = n
	}
	out, err := h.svc.QRFor(c.Request.Context(), userID, amount)
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// Preview handles POST /v1/merchant-payments/preview. No PIN, nothing moves.
func (h *Handler) Preview(c *gin.Context) {
	userID, ok := h.caller(c)
	if !ok {
		return
	}
	var body previewBody
	if err := httpx.BindJSON(c, &body); err != nil {
		httpx.WriteError(c, err)
		return
	}
	out, err := h.svc.Preview(c.Request.Context(), PreviewInput{
		PayerUserID: userID,
		Target:      Target{Payload: body.Payload, Code: body.Code},
		AmountMinor: body.AmountMinor,
	})
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

// Pay handles POST /v1/merchant-payments.
func (h *Handler) Pay(c *gin.Context) {
	userID, ok := h.caller(c)
	if !ok {
		return
	}
	var body payBody
	if err := httpx.BindJSON(c, &body); err != nil {
		httpx.WriteError(c, err)
		return
	}
	if body.PIN == "" {
		httpx.WriteError(c, httpx.ValidationFailed("Transaction PIN is required."))
		return
	}
	if h.pins == nil {
		httpx.WriteError(c, httpx.Internal("PIN verifier is not configured."))
		return
	}
	if err := h.pins.Verify(c.Request.Context(), userID, body.PIN, pin.Meta{
		UserAgent: c.Request.UserAgent(),
		IP:        c.ClientIP(),
		RequestID: httpx.RequestIDFromContext(c),
	}); err != nil {
		httpx.WriteError(c, err)
		return
	}

	idemKey := strings.TrimSpace(c.GetHeader("Idempotency-Key"))
	out, err := h.svc.Pay(c.Request.Context(), PayInput{
		PayerUserID:    userID,
		Target:         Target{Payload: body.Payload, Code: body.Code},
		AmountMinor:    body.AmountMinor,
		Note:           body.Note,
		IdempotencyKey: strings.ToLower(idemKey),
	})
	if err != nil {
		httpx.WriteError(c, err)
		return
	}
	c.JSON(http.StatusCreated, out)
}

func (h *Handler) caller(c *gin.Context) (uuid.UUID, bool) {
	if h.currentUser == nil {
		httpx.WriteError(c, unauthorized())
		return uuid.Nil, false
	}
	userID, ok := h.currentUser(c)
	if !ok || userID == uuid.Nil {
		httpx.WriteError(c, unauthorized())
		return uuid.Nil, false
	}
	return userID, true
}

func unauthorized() *httpx.Error {
	return httpx.New(http.StatusUnauthorized, "unauthorized", "Unauthorized", "Missing or invalid Authorization header.")
}
