package cuenta

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/src/servidor"
)

// Perfil es lo que la persona ve de sí misma: su nombre y su correo. `Correo` es nulo si la cuenta no tiene perfil de
// adulto (un menor) o si el perfil todavía no tiene correo.
type Perfil struct {
	Nombre string
	Correo *string
}

// RepositorioDePerfil lee el perfil de la persona (lo implementa src/pg).
type RepositorioDePerfil interface {
	// PerfilDe devuelve el nombre de `persona.nombre` y el correo de `perfil_adulto.correo`, o ErrNoExiste.
	PerfilDe(ctx context.Context, persona string) (Perfil, error)
}

// ServicioDePerfil lee la cuenta propia.
type ServicioDePerfil struct{ repo RepositorioDePerfil }

// NuevoServicioDePerfil crea el servicio.
func NuevoServicioDePerfil(repo RepositorioDePerfil) *ServicioDePerfil {
	return &ServicioDePerfil{repo: repo}
}

// De devuelve el nombre y el correo de la persona, o ErrNoExiste.
func (s *ServicioDePerfil) De(ctx context.Context, persona string) (Perfil, error) {
	return s.repo.PerfilDe(ctx, persona)
}

// HandlerDePerfil traduce HTTP a la lectura de la cuenta propia. No tiene reglas.
type HandlerDePerfil struct {
	servicio *ServicioDePerfil
	log      *slog.Logger
}

// NuevoHandlerDePerfil crea el manejador.
func NuevoHandlerDePerfil(s *ServicioDePerfil, log *slog.Logger) *HandlerDePerfil {
	return &HandlerDePerfil{servicio: s, log: log}
}

// Registrar añade la ruta. Es `requiere_autorizacion`, como las demás que leen lo propio de la cuenta (el ingreso
// anterior, los movimientos): solo la cuenta verificada y con sus autorizaciones al día lee su nombre y su correo.
func (h *HandlerDePerfil) Registrar(e *servidor.Enrutador) {
	e.Registrar(seguridad.RequiereAutorizacion, "GET /api/v1/cuenta", h)
}

// ServeHTTP atiende GET /api/v1/cuenta: `{"nombre": …, "correo": … | null}` de la persona de la sesión, y de nadie más: no
// lee ningún dato del pedido. `no-store`. `401 sin_sesion` si la cuenta ya no existe. Nunca registra el nombre ni el correo.
// Sin Sujeto en el contexto, o con la persona vacía, responde `401 sin_sesion` sin tocar el repositorio: nunca lee «la
// persona vacía».
func (h *HandlerDePerfil) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	sujeto, ok := servidor.SujetoDe(r.Context())
	if !ok || sujeto.Persona == "" {
		servidor.EscribirError(w, http.StatusUnauthorized, servidor.CodigoSinSesion)
		return
	}
	perfil, err := h.servicio.De(r.Context(), sujeto.Persona)
	switch {
	case errors.Is(err, ErrNoExiste):
		servidor.EscribirError(w, http.StatusUnauthorized, servidor.CodigoSinSesion)
	case err != nil:
		h.log.ErrorContext(r.Context(), "no se pudo leer la cuenta", "peticion", seguridad.PeticionDe(r.Context()), "error", err)
		servidor.EscribirError(w, http.StatusInternalServerError, "error_interno")
	default:
		w.Header().Set("Cache-Control", "no-store")
		servidor.EscribirJSON(w, http.StatusOK, struct {
			Nombre string  `json:"nombre"`
			Correo *string `json:"correo"`
		}{perfil.Nombre, perfil.Correo})
	}
}
