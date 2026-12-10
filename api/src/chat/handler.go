package chat

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/src/servidor"
)

// Handler traduce HTTP al Servicio del chat. No manda textos de error: los códigos los traduce cada app.
type Handler struct {
	servicio *Servicio
	log      *slog.Logger
}

// NuevoHandler crea el manejador de las rutas del chat.
func NuevoHandler(s *Servicio, log *slog.Logger) *Handler { return &Handler{servicio: s, log: log} }

// Registrar añade las rutas. `requiere_autorizacion`: lee y arma borradores con datos financieros de la persona. Es un POST
// sin efectos (no guarda nada): la defensa contra CSRF de todo POST la pone el Enrutador.
func (h *Handler) Registrar(e *servidor.Enrutador) {
	e.Registrar(seguridad.RequiereAutorizacion, "POST /api/v1/chat/mensajes", http.HandlerFunc(h.Mensaje))
}

// SolicitudDeMensaje es el cuerpo de `POST /api/v1/chat/mensajes`.
type SolicitudDeMensaje struct {
	Texto string `json:"texto"`
}

// Mensaje atiende POST /api/v1/chat/mensajes con `{"texto":"…"}`: `200` con la `Respuesta` de formato fijo (también cuando no se
// entiende el texto); `422 datos_invalidos` con `texto` (`texto_requerido`, `texto_largo`); `400 solicitud_invalida` con un
// campo fuera del contrato; `401 sin_sesion` si el contexto no trae a la persona (nunca llama al servicio con una vacía). Usa solo los datos de la persona de la sesión. El texto no se registra (E12 §6.2, RNF-005).
func (h *Handler) Mensaje(w http.ResponseWriter, r *http.Request) {
	var sol SolicitudDeMensaje
	if !servidor.LeerJSON(w, r, &sol) {
		return
	}
	sujeto, ok := servidor.SujetoDe(r.Context())
	if !ok || sujeto.Persona == "" {
		servidor.EscribirError(w, http.StatusUnauthorized, servidor.CodigoSinSesion)
		return
	}
	res, err := h.servicio.Responder(r.Context(), sujeto.Persona, sol.Texto)
	var invalido *registro.ErrValidacion
	switch {
	case errors.As(err, &invalido):
		servidor.EscribirJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": "datos_invalidos", "campos": invalido.Campos})
	case err != nil:
		// Se registra la herramienta que falló y nunca el texto (RNF-005): ningún error del servicio lo lleva.
		var falla *ErrDeHerramienta
		herramienta := Herramienta("")
		if errors.As(err, &falla) {
			herramienta = falla.Herramienta
		}
		h.log.ErrorContext(r.Context(), "no se pudo responder el mensaje del chat", "peticion", seguridad.PeticionDe(r.Context()), "herramienta", herramienta, "error", err)
		servidor.EscribirError(w, http.StatusInternalServerError, "error_interno")
	default:
		h.log.InfoContext(r.Context(), "mensaje del chat respondido", "peticion", seguridad.PeticionDe(r.Context()))
		w.Header().Set("Cache-Control", "no-store")
		servidor.EscribirJSON(w, http.StatusOK, res)
	}
}
