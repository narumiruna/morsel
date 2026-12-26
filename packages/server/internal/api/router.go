package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/narumiruna/morsel/packages/server/internal/share"
	"github.com/narumiruna/morsel/packages/server/internal/telemetry"
)

type BearerAuthenticator interface {
	Authenticate(context.Context, string) (uuid.UUID, error)
}

type RouterConfig struct {
	Authenticator          BearerAuthenticator
	Account                http.Handler
	AuthorizeShareCreation func(http.ResponseWriter, *http.Request) (uuid.UUID, share.ConfirmSession)
	Viewer                 http.Handler
	MCP                    http.Handler
	OAuth                  http.Handler
	MaxRequestBody         int64
	RequestTimeout         time.Duration
	Logger                 *slog.Logger
}

func NewRouter(handler StrictServerInterface, cfg RouterConfig) http.Handler {
	router := chi.NewRouter()
	router.Use(telemetry.RequestLogger(cfg.Logger))
	router.Use(telemetry.Recoverer(cfg.Logger))
	router.Use(telemetry.Timeout(cfg.RequestTimeout))
	router.Use(telemetry.SecurityHeaders)
	router.Use(telemetry.BodyLimit(cfg.MaxRequestBody))
	router.Use(requireBearer(cfg.Authenticator))
	router.Use(rejectUnknownCreateFields)

	writeRequestError := func(w http.ResponseWriter, _ *http.Request, err error) {
		var maxBytesError *http.MaxBytesError
		if errors.As(err, &maxBytesError) {
			writePublicError(w, http.StatusRequestEntityTooLarge, ErrorCodeContentTooLarge, "request body is too large")
			return
		}
		writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "invalid request")
	}
	strict := NewStrictHandlerWithOptions(handler, nil, StrictHTTPServerOptions{
		RequestErrorHandlerFunc: writeRequestError,
		ResponseErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			requestID := ""
			if info := telemetry.Info(r.Context()); info != nil {
				requestID = info.RequestID
			}
			cfg.Logger.Error("encode response", "request_id", requestID, "error", err)
			writePublicError(w, http.StatusInternalServerError, ErrorCodeInternalError, "internal server error")
		},
	})
	if cfg.MCP != nil {
		router.Handle("/mcp", cfg.MCP)
	}
	if cfg.OAuth != nil {
		for _, path := range []string{"/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/oauth/authorize", "/oauth/token", "/oauth/register", "/oauth/revoke"} {
			router.Handle(path, cfg.OAuth)
		}
	}
	if cfg.Account != nil {
		for _, path := range []string{
			"/v1/account", "/v1/account/invitations", "/v1/account/oauth/*",
			"/v1/account/storage", "/v1/account/storage/test",
			"/v1/account/shares", "/v1/account/shares/{id}", "/v1/account/shares/*",
			"/v1/auth/*", "/v1/passkeys", "/v1/passkeys/*", "/v1/api-keys", "/v1/api-keys/*",
		} {
			router.Handle(path, cfg.Account)
		}
	}
	if cfg.AuthorizeShareCreation != nil {
		create := validateCreateFields(http.HandlerFunc(strict.CreateShare))
		router.Post("/v1/account/shares", func(w http.ResponseWriter, r *http.Request) {
			id, confirm := cfg.AuthorizeShareCreation(w, r)
			if confirm == nil {
				return
			}
			ctx := context.WithValue(r.Context(), principalKey{}, trustedPrincipal{accountID: id, confirmSession: confirm})
			create.ServeHTTP(w, r.WithContext(ctx))
		})
	}
	HandlerWithOptions(strict, ChiServerOptions{BaseRouter: router, ErrorHandlerFunc: writeRequestError})
	router.NotFound(func(w http.ResponseWriter, r *http.Request) {
		apiPath := r.URL.Path == "/v1" || strings.HasPrefix(r.URL.Path, "/v1/") ||
			r.URL.Path == "/mcp" || strings.HasPrefix(r.URL.Path, "/mcp/") ||
			(r.URL.Path != "/oauth/consent" && (r.URL.Path == "/oauth" || strings.HasPrefix(r.URL.Path, "/oauth/"))) ||
			strings.HasPrefix(r.URL.Path, "/.well-known/")
		if cfg.Viewer != nil && (r.Method == http.MethodGet || r.Method == http.MethodHead) && !apiPath {
			cfg.Viewer.ServeHTTP(w, r)
			return
		}
		writePublicError(w, http.StatusNotFound, ErrorCodeNotFound, "route not found")
	})
	router.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) {
		writePublicError(w, http.StatusMethodNotAllowed, ErrorCodeInvalidRequest, "method not allowed")
	})
	return router
}

func rejectUnknownCreateFields(next http.Handler) http.Handler {
	validate := validateCreateFields(next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/shares" || r.Body == nil {
			next.ServeHTTP(w, r)
			return
		}
		validate.ServeHTTP(w, r)
	})
}

func validateCreateFields(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			var maxBytesError *http.MaxBytesError
			if errors.As(err, &maxBytesError) {
				writePublicError(w, http.StatusRequestEntityTooLarge, ErrorCodeContentTooLarge, "request body is too large")
			} else {
				writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "invalid request")
			}
			return
		}
		decoder := json.NewDecoder(bytes.NewReader(body))
		decoder.DisallowUnknownFields()
		var parsed struct {
			Content             *string         `json:"content"`
			Format              json.RawMessage `json:"format"`
			ExpiresIn           *int64          `json:"expires_in"`
			MaxViews            *int64          `json:"max_views"`
			Preview             json.RawMessage `json:"preview"`
			TelegramInstantView json.RawMessage `json:"telegram_instant_view"`
		}
		if err := decoder.Decode(&parsed); err != nil {
			writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "invalid request")
			return
		}
		if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
			writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "invalid request")
			return
		}
		if parsed.Content == nil {
			writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "content is required")
			return
		}
		if bytes.Equal(bytes.TrimSpace(parsed.Format), []byte("null")) {
			writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "format must be markdown or html")
			return
		}
		if len(parsed.TelegramInstantView) > 0 {
			var enabled bool
			value := bytes.TrimSpace(parsed.TelegramInstantView)
			if bytes.Equal(value, []byte("null")) || json.Unmarshal(value, &enabled) != nil {
				writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "telegram_instant_view must be a boolean")
				return
			}
		}
		if len(parsed.Preview) > 0 {
			previewDecoder := json.NewDecoder(bytes.NewReader(parsed.Preview))
			previewDecoder.DisallowUnknownFields()
			var preview *struct {
				Title       *string         `json:"title"`
				Description *string         `json:"description"`
				Image       json.RawMessage `json:"image"`
				Locale      json.RawMessage `json:"locale"`
			}
			if err := previewDecoder.Decode(&preview); err != nil || preview == nil {
				writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "invalid preview")
				return
			}
			if preview.Title == nil || preview.Description == nil {
				writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "preview requires title and description")
				return
			}
			for _, field := range []struct {
				name string
				raw  json.RawMessage
			}{
				{name: "image", raw: preview.Image},
				{name: "locale", raw: preview.Locale},
			} {
				if len(field.raw) == 0 {
					continue
				}
				var value string
				if bytes.Equal(bytes.TrimSpace(field.raw), []byte("null")) || json.Unmarshal(field.raw, &value) != nil {
					writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "preview."+field.name+" must be a string")
					return
				}
			}
			if err := previewDecoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
				writePublicError(w, http.StatusBadRequest, ErrorCodeInvalidRequest, "invalid preview")
				return
			}
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		next.ServeHTTP(w, r)
	})
}

func requireBearer(authenticator BearerAuthenticator) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		authenticated := authenticateBearer(authenticator)(next)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if isProtected(r) {
				authenticated.ServeHTTP(w, r)
			} else {
				next.ServeHTTP(w, r)
			}
		})
	}
}

func authenticateBearer(authenticator BearerAuthenticator) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var accountID uuid.UUID
			var err error
			if authenticator != nil {
				accountID, err = authenticator.Authenticate(r.Context(), r.Header.Get("Authorization"))
			}
			if err != nil {
				writePublicError(w, http.StatusServiceUnavailable, ErrorCodeServiceUnavailable, "authentication is unavailable")
				return
			}
			if accountID == uuid.Nil {
				w.Header().Set("WWW-Authenticate", `Bearer realm="morsel"`)
				writePublicError(w, http.StatusUnauthorized, ErrorCodeUnauthorized, "valid API key required")
				return
			}
			r = r.WithContext(context.WithValue(r.Context(), principalKey{}, trustedPrincipal{accountID: accountID}))
			next.ServeHTTP(w, r)
		})
	}
}

type principalKey struct{}

type trustedPrincipal struct {
	accountID      uuid.UUID
	confirmSession share.ConfirmSession
}

func authorizedAccount(ctx context.Context) uuid.UUID {
	principal, _ := ctx.Value(principalKey{}).(trustedPrincipal)
	return principal.accountID
}

func isProtected(r *http.Request) bool {
	return (r.Method == http.MethodPost && r.URL.Path == "/v1/shares") ||
		(r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, "/v1/shares/"))
}

func writePublicError(w http.ResponseWriter, status int, code ErrorCode, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(errorResponse(code, message))
}
