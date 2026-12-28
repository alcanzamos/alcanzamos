package registro

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/alcanzamos/alcanzamos/api/src/seguridad"
	"github.com/alcanzamos/alcanzamos/api/src/servidor"
)

// Handler traduce HTTP a las operaciones del Servicio (E12 `RegistroHandler`). No manda textos: los códigos de error
// los traduce cada app.
type Handler struct {
	servicio *Servicio
	log      *slog.Logger
}

// NuevoHandler crea el manejador de las rutas del formulario de registro.
func NuevoHandler(s *Servicio, log *slog.Logger) *Handler { return &Handler{servicio: s, log: log} }

// Registrar añade las rutas. Todas son `requiere_autorizacion`: guardan, leen, corrigen y borran datos financieros de la
// persona (las próximas fechas no tocan datos, pero solo las usa el formulario de quien ya autorizó).
func (h *Handler) Registrar(e *servidor.Enrutador) {
	e.Registrar(seguridad.RequiereAutorizacion, "GET /api/v1/categorias", http.HandlerFunc(h.categorias))
	e.Registrar(seguridad.RequiereAutorizacion, "POST /api/v1/movimientos", http.HandlerFunc(h.crear))
	// La interpretación no guarda nada (RN-001): la defensa contra CSRF de todo POST la pone el Enrutador.
	e.Registrar(seguridad.RequiereAutorizacion, "POST /api/v1/movimientos/interpretacion", http.HandlerFunc(h.interpretar))
	e.Registrar(seguridad.RequiereAutorizacion, "GET /api/v1/movimientos", http.HandlerFunc(h.listar))
	e.Registrar(seguridad.RequiereAutorizacion, "GET /api/v1/movimientos/{id}", http.HandlerFunc(h.detalle))
	e.Registrar(seguridad.RequiereAutorizacion, "PUT /api/v1/movimientos/{id}", http.HandlerFunc(h.corregir))
	e.Registrar(seguridad.RequiereAutorizacion, "DELETE /api/v1/movimientos/{id}", http.HandlerFunc(h.borrar))
	e.Registrar(seguridad.RequiereAutorizacion, "GET /api/v1/repeticiones/proximas", http.HandlerFunc(h.proximas))
	// US-60: las fechas por confirmar.
	e.Registrar(seguridad.RequiereAutorizacion, "GET /api/v1/repeticiones/pendientes", http.HandlerFunc(h.pendientes))
	e.Registrar(seguridad.RequiereAutorizacion, "POST /api/v1/repeticiones/{id}/confirmacion", http.HandlerFunc(h.confirmar))
	e.Registrar(seguridad.RequiereAutorizacion, "POST /api/v1/repeticiones/{id}/omision", http.HandlerFunc(h.omitir))
	e.Registrar(seguridad.RequiereAutorizacion, "POST /api/v1/repeticiones/decisiones", http.HandlerFunc(h.decidir))
}

// tamanoMaximoDeLasDecisiones deja caber DecisionesMaximas decisiones de ~130 bytes cada una.
const tamanoMaximoDeLasDecisiones = 72 << 10

func (h *Handler) fallar(w http.ResponseWriter, r *http.Request, que string, err error) {
	h.log.ErrorContext(r.Context(), que, "peticion", seguridad.PeticionDe(r.Context()), "error", err)
	servidor.EscribirError(w, http.StatusInternalServerError, "error_interno")
}

// categorias atiende GET /api/v1/categorias: `200 {"gasto":[…],"ingreso":[…]}`, cada categoría con `id`, `nombre` (la
// clave del catálogo de E09) y `general`. Solo las que la persona puede usar y no ocultó.
func (h *Handler) categorias(w http.ResponseWriter, r *http.Request) {
	sujeto, _ := servidor.SujetoDe(r.Context())
	catalogo, err := h.servicio.Categorias(r.Context(), sujeto.Persona)
	if err != nil {
		h.fallar(w, r, "no se pudieron listar las categorías", err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	servidor.EscribirJSON(w, http.StatusOK, catalogo)
}

// crear atiende POST /api/v1/movimientos. `201` con los ids y, si se repite, `proximas` y `pendientes`. Con `clave_idempotencia`
// opcional (un UUID: el `id_borrador` de la respuesta del chat), la misma persona que guarda otra vez el mismo borrador recibe
// el mismo `201` y el mismo formato con los ids de lo que ya estaba, sin error y sin una segunda fila (el cuerpo no se compara);
// otra persona con la misma clave guarda lo suyo. `409 conflicto_concurrente` (reintentable) si el guardado simultáneo que
// ganó la carrera con la misma clave desapareció antes de leerlo. `422 {"error":"datos_invalidos","campos":{"<campo>":"<código>"}}`
// con todos los campos inválidos a la vez (una clave que no es un UUID es `clave_idempotencia_invalida`); un campo que no está en el contrato (`persona_id`, `hogar_id`…) da `400 solicitud_invalida`: la dueña de la fila es siempre
// la persona de la sesión.
func (h *Handler) crear(w http.ResponseWriter, r *http.Request) {
	var sol Solicitud
	if !servidor.LeerJSON(w, r, &sol) {
		return
	}
	sujeto, _ := servidor.SujetoDe(r.Context())
	res, err := h.servicio.Registrar(r.Context(), sujeto.Persona, sol)
	var invalido *ErrValidacion
	switch {
	case errors.As(err, &invalido):
		servidor.EscribirJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": "datos_invalidos", "campos": invalido.Campos})
	case errors.Is(err, ErrSinCuenta):
		servidor.EscribirError(w, http.StatusUnauthorized, servidor.CodigoSinSesion)
	case errors.Is(err, ErrClaveReutilizada): // la misma persona usó esa clave con otro contenido: no se guarda nada
		servidor.EscribirError(w, http.StatusConflict, "clave_idempotencia_reutilizada")
	case errors.Is(err, ErrConflictoConcurrente): // la clave ya estaba y desapareció en ese instante: se puede reintentar
		servidor.EscribirError(w, http.StatusConflict, "conflicto_concurrente")
	case err != nil:
		h.fallar(w, r, "no se pudo guardar el movimiento", err)
	default:
		h.log.InfoContext(r.Context(), "movimiento registrado", "peticion", seguridad.PeticionDe(r.Context()))
		w.Header().Set("Cache-Control", "no-store")
		servidor.EscribirJSON(w, http.StatusCreated, res)
	}
}

// interpretar atiende POST /api/v1/movimientos/interpretacion con `{"texto":"…"}` (CU-03): `200` con `Interpretada`, que
// no guarda nada (RN-001: guardar es el POST de /movimientos con lo que la persona confirmó). El resultado va en
// `resultado`, también cuando no hay propuesta. `422 datos_invalidos` con `texto` (`texto_requerido`, `texto_largo`);
// `400 solicitud_invalida` con un campo fuera del contrato. El texto no se registra (E12 §6.2, RNF-005).
func (h *Handler) interpretar(w http.ResponseWriter, r *http.Request) {
	var sol SolicitudDeInterpretacion
	if !servidor.LeerJSON(w, r, &sol) {
		return
	}
	sujeto, _ := servidor.SujetoDe(r.Context())
	res, err := h.servicio.InterpretarTexto(r.Context(), sujeto.Persona, sol.Texto)
	var invalido *ErrValidacion
	switch {
	case errors.As(err, &invalido):
		servidor.EscribirJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": "datos_invalidos", "campos": invalido.Campos})
	case err != nil:
		h.fallar(w, r, "no se pudo interpretar el texto", err)
	default:
		// Que alguien esté en crisis es un dato de su salud o su seguridad: la bitácora no lo distingue (RNF-005).
		resultado := res.Resultado
		if resultado == ResultadoCrisis {
			resultado = ResultadoNoEntendido
		}
		h.log.InfoContext(r.Context(), "texto interpretado", "peticion", seguridad.PeticionDe(r.Context()), "resultado", resultado)
		w.Header().Set("Cache-Control", "no-store")
		servidor.EscribirJSON(w, http.StatusOK, res)
	}
}

// proximas atiende GET /api/v1/repeticiones/proximas?periodicidad=…&inicio=AAAA-MM-DD: `200 {"proximas":[…]}` con hasta
// tres fechas AAAA-MM-DD después de hoy (D-165); `422 datos_invalidos` con `periodicidad` e `inicio`, como el POST.
func (h *Handler) proximas(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	lista, err := h.servicio.Proximas(q.Get("periodicidad"), q.Get("inicio"))
	var invalido *ErrValidacion
	switch {
	case errors.As(err, &invalido):
		servidor.EscribirJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": "datos_invalidos", "campos": invalido.Campos})
	case err != nil:
		h.fallar(w, r, "no se pudieron calcular las próximas fechas", err)
	default:
		w.Header().Set("Cache-Control", "no-store")
		servidor.EscribirJSON(w, http.StatusOK, map[string][]string{"proximas": lista})
	}
}

// responder escribe lo común de las rutas de movimientos y de fechas por confirmar: `422 datos_invalidos`, `404
// no_encontrado` (el movimiento o la repetición no existe o es de otra persona: el mismo código para los dos), `409
// movimiento_no_editable` (un aporte o un retiro de una meta no se corrige ni se borra, D-170), `409 fecha_no_pendiente`
// (la fecha no se puede confirmar ni omitir), `401 sin_sesion` (la cuenta se borró mientras tanto, como al registrar) o un
// fallo. Devuelve true si ya respondió.
func (h *Handler) responder(w http.ResponseWriter, r *http.Request, que string, err error) bool {
	var invalido *ErrValidacion
	switch {
	case err == nil:
		return false
	case errors.As(err, &invalido):
		servidor.EscribirJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": "datos_invalidos", "campos": invalido.Campos})
	case errors.Is(err, ErrNoEncontrado):
		servidor.EscribirError(w, http.StatusNotFound, "no_encontrado")
	case errors.Is(err, ErrSinCuenta):
		servidor.EscribirError(w, http.StatusUnauthorized, servidor.CodigoSinSesion)
	case errors.Is(err, ErrNoEditable):
		servidor.EscribirError(w, http.StatusConflict, "movimiento_no_editable")
	case errors.Is(err, ErrConflictoConcurrente):
		servidor.EscribirError(w, http.StatusConflict, "conflicto_concurrente")
	case errors.Is(err, ErrFechaNoPendiente):
		servidor.EscribirError(w, http.StatusConflict, "fecha_no_pendiente")
	default:
		h.fallar(w, r, que, err)
	}
	return true
}

// listar atiende GET /api/v1/movimientos?periodo=AAAA-MM&categoria=<id> (PN-01): `200` con `Listado`. Sin `periodo`, el mes
// de hoy en Colombia. `422 datos_invalidos` con `periodo` o `categoria`.
func (h *Handler) listar(w http.ResponseWriter, r *http.Request) {
	sujeto, _ := servidor.SujetoDe(r.Context())
	q := r.URL.Query()
	l, err := h.servicio.Listar(r.Context(), sujeto.Persona, q.Get("periodo"), q.Get("categoria"))
	if h.responder(w, r, "no se pudieron listar los movimientos", err) {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	servidor.EscribirJSON(w, http.StatusOK, l)
}

// detalle atiende GET /api/v1/movimientos/{id} (PN-02): `200` con el `Movimiento`; `404` si no es de la persona.
func (h *Handler) detalle(w http.ResponseWriter, r *http.Request) {
	sujeto, _ := servidor.SujetoDe(r.Context())
	m, err := h.servicio.Obtener(r.Context(), sujeto.Persona, r.PathValue("id"))
	if h.responder(w, r, "no se pudo leer el movimiento", err) {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	servidor.EscribirJSON(w, http.StatusOK, m)
}

// corregir atiende PUT /api/v1/movimientos/{id}: reemplaza los campos de «Corregir» y responde `200` con el movimiento
// guardado. Es PUT y no PATCH porque el formulario manda siempre todos los campos, ya llenos (E14-PRR PN-02), y así
// valen las mismas reglas del POST sin tener que distinguir «no cambia» de «se borra». `422 datos_invalidos` con todos
// los campos inválidos; `404` si no es de la persona; `409 movimiento_no_editable` con un aporte o un retiro (D-170); `400 solicitud_invalida` con un campo fuera del contrato.
func (h *Handler) corregir(w http.ResponseWriter, r *http.Request) {
	var sol SolicitudDeCorreccion
	if !servidor.LeerJSON(w, r, &sol) {
		return
	}
	sujeto, _ := servidor.SujetoDe(r.Context())
	m, err := h.servicio.Corregir(r.Context(), sujeto.Persona, r.PathValue("id"), sol)
	if h.responder(w, r, "no se pudo corregir el movimiento", err) {
		return
	}
	h.log.InfoContext(r.Context(), "movimiento corregido", "peticion", seguridad.PeticionDe(r.Context()))
	w.Header().Set("Cache-Control", "no-store")
	servidor.EscribirJSON(w, http.StatusOK, m)
}

// borrar atiende DELETE /api/v1/movimientos/{id}: `204`; `404` si no es de la persona; `409 movimiento_no_editable` con un aporte o un retiro (D-170).
func (h *Handler) borrar(w http.ResponseWriter, r *http.Request) {
	sujeto, _ := servidor.SujetoDe(r.Context())
	if h.responder(w, r, "no se pudo borrar el movimiento", h.servicio.Borrar(r.Context(), sujeto.Persona, r.PathValue("id"))) {
		return
	}
	h.log.InfoContext(r.Context(), "movimiento borrado", "peticion", seguridad.PeticionDe(r.Context()))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

// pendientes atiende GET /api/v1/repeticiones/pendientes (PN-01 «Por confirmar» y 4.8): `200` con `ListaPorConfirmar`, las
// fechas que ya llegaron de la más antigua a la más reciente y las cuentas del resumen. Solo las repeticiones de la persona.
func (h *Handler) pendientes(w http.ResponseWriter, r *http.Request) {
	sujeto, _ := servidor.SujetoDe(r.Context())
	l, err := h.servicio.PorConfirmar(r.Context(), sujeto.Persona)
	if h.responder(w, r, "no se pudieron listar las fechas por confirmar", err) {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	servidor.EscribirJSON(w, http.StatusOK, l)
}

// confirmar atiende POST /api/v1/repeticiones/{id}/confirmacion con `{"fecha":"AAAA-MM-DD","monto_centavos":<opcional>}`:
// `201` con el `Movimiento`, guardado con la fecha programada (D-094). `404` si la repetición no es de la persona; `409
// fecha_no_pendiente`; `422 datos_invalidos` con `fecha` y `monto_centavos`; `400 solicitud_invalida` con un campo fuera del contrato.
func (h *Handler) confirmar(w http.ResponseWriter, r *http.Request) {
	var sol SolicitudDeConfirmacion
	if !servidor.LeerJSON(w, r, &sol) {
		return
	}
	sujeto, _ := servidor.SujetoDe(r.Context())
	m, err := h.servicio.ConfirmarOcurrencia(r.Context(), sujeto.Persona, r.PathValue("id"), sol)
	if h.responder(w, r, "no se pudo confirmar la fecha", err) {
		return
	}
	h.log.InfoContext(r.Context(), "fecha confirmada", "peticion", seguridad.PeticionDe(r.Context()))
	w.Header().Set("Cache-Control", "no-store")
	servidor.EscribirJSON(w, http.StatusCreated, m)
}

// omitir atiende POST /api/v1/repeticiones/{id}/omision con `{"fecha":"AAAA-MM-DD"}` («No pasó», D-092): `204`, sin crear
// ningún movimiento. Los mismos errores que confirmar.
func (h *Handler) omitir(w http.ResponseWriter, r *http.Request) {
	var sol SolicitudDeOmision
	if !servidor.LeerJSON(w, r, &sol) {
		return
	}
	sujeto, _ := servidor.SujetoDe(r.Context())
	if h.responder(w, r, "no se pudo omitir la fecha", h.servicio.OmitirOcurrencia(r.Context(), sujeto.Persona, r.PathValue("id"), sol)) {
		return
	}
	h.log.InfoContext(r.Context(), "fecha omitida", "peticion", seguridad.PeticionDe(r.Context()))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

// decidir atiende POST /api/v1/repeticiones/decisiones (4.8 «Confirmar todos»): `200` con `ResultadoDeDecisiones`. Todo o
// nada: si una decisión falla no se guarda ninguna («No se guardó ninguno»). `422 datos_invalidos` con las claves
// `decisiones[i].<campo>`; `404` si alguna repetición no es de la persona; `409 fecha_no_pendiente`.
func (h *Handler) decidir(w http.ResponseWriter, r *http.Request) {
	var sol SolicitudDeDecisiones
	if !servidor.LeerJSONHasta(w, r, &sol, tamanoMaximoDeLasDecisiones) {
		return
	}
	sujeto, _ := servidor.SujetoDe(r.Context())
	res, err := h.servicio.ConfirmarVarias(r.Context(), sujeto.Persona, sol)
	if h.responder(w, r, "no se pudieron guardar las decisiones", err) {
		return
	}
	h.log.InfoContext(r.Context(), "fechas decididas", "peticion", seguridad.PeticionDe(r.Context()), "guardados", res.Resumen.Guardados, "omitidas", res.Resumen.Omitidas)
	w.Header().Set("Cache-Control", "no-store")
	servidor.EscribirJSON(w, http.StatusOK, res)
}
