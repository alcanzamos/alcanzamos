// Package chat es el chat de Inicio (D-228, SC-E21-27): recibe un texto, deja que un Elector escoja una herramienta, la ejecuta
// con los permisos de la persona y arma la respuesta con formato fijo (E14-PPN 4.1.2). No guarda nada, no llama a nada fuera
// del servidor y no registra lo que la persona escribió (RNF-005).
package chat

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/alcanzamos/alcanzamos/api/src/fechas"
	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
	"github.com/alcanzamos/alcanzamos/api/src/reloj"
	"github.com/alcanzamos/alcanzamos/api/src/textos"
)

const medioDelBorrador = "efectivo"

// Registrador es la herramienta «registrar»: la interpretación de texto del registro (`registro.Servicio`).
type Registrador interface {
	InterpretarTexto(ctx context.Context, persona, texto string) (registro.Interpretada, error)
	Listar(ctx context.Context, persona, periodo, categoria string) (registro.Listado, error)
	Categorias(ctx context.Context, persona string) (registro.Catalogo, error)
}

// Pulsador es la herramienta «cuánto me queda»: el pulso del mes (`presupuesto.Servicio`).
type Pulsador interface {
	Pulso(ctx context.Context, persona string) (presupuesto.Pulso, error)
	DelMes(ctx context.Context, persona string) (presupuesto.DelMes, error)
}

// Dependencias son lo que el Servicio necesita. NuevoID es opcional: sin él, el id del borrador es un UUID v4 aleatorio.
type Dependencias struct {
	Elector  Elector
	Registro Registrador
	Pulso    Pulsador
	Reloj    reloj.Reloj
	NuevoID  func() string
}

// ErrDeHerramienta es el error de una herramienta (o del elector, con la herramienta vacía) y dice cuál: así la bitácora la
// nombra sin el texto de la persona. Su mensaje nunca lleva el texto.
type ErrDeHerramienta struct {
	Herramienta Herramienta
	Err         error
}

func (e *ErrDeHerramienta) Error() string {
	return "falló la herramienta «" + string(e.Herramienta) + "»: " + e.Err.Error()
}

func (e *ErrDeHerramienta) Unwrap() error { return e.Err }

// Servicio responde los mensajes del chat.
type Servicio struct{ d Dependencias }

// NuevoServicio arma el servicio con sus herramientas.
func NuevoServicio(d Dependencias) *Servicio {
	if d.NuevoID == nil {
		d.NuevoID = uuidV4
	}
	return &Servicio{d: d}
}

// Responder atiende un mensaje de la persona. ErrValidacion con `texto` (`texto_requerido`, `texto_largo`) si está vacío o pasa
// de 280 caracteres, sin elegir ni ejecutar nada; cualquier otro error es de una herramienta o del elector. Todo lo que la
// persona dijo que no se entiende es una respuesta (`no-entendimos`, `no-sabemos`, `error`) y no un error.
func (s *Servicio) Responder(ctx context.Context, persona, texto string) (Respuesta, error) {
	if strings.TrimSpace(texto) == "" {
		return Respuesta{}, errorDeTexto(registro.TextoRequerido)
	}
	if utf8.RuneCountInString(texto) > MaxCaracteresDelTexto {
		return Respuesta{}, errorDeTexto(registro.TextoLargo)
	}
	// Antes que todo: ni el elector (reglas o modelo) ni una herramienta reciben el mensaje de una persona en crisis.
	if interpretacion.EsCrisis(texto) {
		return simple(BloqueTexto, textos.Chat().Crisis), nil
	}
	// Después de la crisis, que gana: a quien le pesan las deudas no se le propone un gasto, aunque diga cuánto debe.
	if caso, ok := interpretacion.Preocupacion(texto); ok {
		respuesta := textos.Chat().Preocupacion.NoAlcanza
		if caso == interpretacion.PreocupacionPorDeudas {
			respuesta = textos.Chat().Preocupacion.Deudas
		}
		return simple(BloqueTexto, respuesta, pregunta(HerramientaCuantoQueda), pregunta(HerramientaDesglose)), nil
	}
	eleccion, err := s.d.Elector.Elegir(ctx, texto)
	if err != nil {
		return Respuesta{}, &ErrDeHerramienta{Herramienta: "elector", Err: err}
	}
	if r, ok := s.guia(eleccion.Herramienta); ok { // el texto aprobado va solo: no recibe líneas de un modelo
		return r, nil
	}
	var r Respuesta
	switch eleccion.Herramienta {
	case HerramientaCuantoQueda:
		r, err = s.cuantoQueda(ctx, persona)
	case HerramientaDesglose:
		r, err = s.desglose(ctx, persona)
	case HerramientaUltimosMovimientos:
		r, err = s.ultimosMovimientos(ctx, persona)
	case HerramientaPresupuestoCategoria:
		r, err = s.presupuestoDeCategoria(ctx, persona, texto)
	case HerramientaRegistrar:
		r, err = s.registrar(ctx, persona, texto)
	default: // HerramientaNinguna o una que el API no conoce: no se ejecuta y el texto fijo no recibe líneas de un modelo
		return noEntendimos(), nil
	}
	if err != nil {
		var ya *registro.ErrValidacion
		if !errors.As(err, &ya) {
			err = &ErrDeHerramienta{Herramienta: eleccion.Herramienta, Err: err}
		}
		return Respuesta{}, err
	}
	return r.ConLineasDelModelo(eleccion.Lineas), nil
}

// guia es la respuesta de una guía: su texto fijo, sin leer nada de la persona. La del presupuesto lleva el botón a esa pantalla.
func (s *Servicio) guia(h Herramienta) (Respuesta, bool) {
	t := textos.Chat()
	switch h {
	case GuiaEmpezar:
		return simple(BloqueTexto, t.Guias.Empezar), true
	case GuiaQuePuedoHacer:
		return simple(BloqueTexto, t.Guias.QuePuedoHacer), true
	case GuiaIngreso:
		return simple(BloqueTexto, t.Guias.Ingreso), true
	case GuiaGasto:
		return simple(BloqueTexto, t.Guias.Gasto), true
	case GuiaPresupuesto:
		r := simple(BloqueTexto, t.Guias.Presupuesto)
		periodo := fechas.HoyEnColombia(s.d.Reloj.Ahora()).Format("2006-01")
		r.Accion = &Accion{Texto: t.VerPresupuesto, Destino: Destino{Pantalla: pantallaPresupuesto, Periodo: periodo}}
		return r, true
	}
	return Respuesta{}, false
}

func errorDeTexto(codigo string) error {
	return &registro.ErrValidacion{Campos: map[string]string{"texto": codigo}}
}

// cuantoQueda es `cifra` con el pulso del mes (E14-PPN 4.1.2.2 y 4.1.2.6): «Te faltan» en Atención con el enlace «Ver por
// qué», o «Te quedan» en Neutro con «Ver en Presupuesto».
func (s *Servicio) cuantoQueda(ctx context.Context, persona string) (Respuesta, error) {
	p, err := s.d.Pulso.Pulso(ctx, persona)
	if err != nil {
		return Respuesta{}, err
	}
	// Un Pulsador que devuelve el valor cero (sin montos) es un error de quien lo implementa, no un pánico aquí.
	if (p.Estado == presupuesto.PulsoFaltan && p.Faltan == nil) || (p.Estado != presupuesto.PulsoFaltan && p.Quedan == nil) {
		return Respuesta{}, errors.New("el pulso no trae el monto de su estado")
	}
	hoy := fechas.HoyEnColombia(s.d.Reloj.Ahora())
	// El detalle dice qué cuenta y qué no (4.1.2.2, aprobado): el mes va en minúscula; el menor usa el de sin presupuesto.
	mes := fechas.NombreDelMes(hoy.Month())
	t := textos.Chat().Queda
	detalle := textos.Con(t.DetalleSinPresupuesto, "mes", mes)
	if p.Adulta && p.ConPresupuesto {
		detalle = textos.Con(t.DetalleConPresupuesto, "mes", mes)
	}
	origen := *origenDe(hoy)
	r := Respuesta{Origen: &origen}
	cifra := BloqueDeCifra{Tipo: BloqueCifra, Titulo: t.Titulo, Detalle: detalle}
	if p.Estado == presupuesto.PulsoFaltan {
		cifra.MontoCentavos, cifra.Tono = p.Faltan, tonoAtencion
		r.Texto = textos.Con(t.Faltan, "monto", pesos(p.Faltan))
		r.Accion = &Accion{Texto: t.VerPorQue, Destino: Destino{Pantalla: pantallaFaltante}}
	} else {
		cifra.MontoCentavos, cifra.Tono = p.Quedan, tonoNeutro
		r.Texto = textos.Con(t.Quedan, "monto", pesos(p.Quedan))
		r.Accion = &Accion{Texto: textos.Chat().VerPresupuesto, Destino: Destino{Pantalla: pantallaPresupuesto, Periodo: p.Periodo}}
	}
	r.Bloque = cifra
	return r, nil
}

// registrar interpreta el texto con el registro y responde según E14-PPN 4.1.2.6: una propuesta es un borrador `confirmacion`
// (con el id que genera el API, sin guardar nada), y lo demás, el texto de la tabla de resultados. Si el mensaje dice que es un ingreso,
// se le aclara al registro (CON-16).
func (s *Servicio) registrar(ctx context.Context, persona, texto string) (Respuesta, error) {
	i, err := s.d.Registro.InterpretarTexto(ctx, persona, preguntasIncluidas().AclararIngreso(texto))
	if err != nil {
		return Respuesta{}, err
	}
	t := textos.Chat()
	switch i.Resultado {
	case registro.ResultadoPropuesta:
		return s.borrador(i.Propuesta), nil
	case registro.ResultadoMontoAmbiguo:
		if i.Lecturas == nil {
			return noEntendimos(), nil
		}
		return simple(BloqueTexto, textos.Con(t.Confirmacion.MontoAmbiguo, "con_miles", "$"+i.Lecturas.ConPuntoDeMiles, "con_decimales", "$"+i.Lecturas.ConComaDecimal)), nil
	case registro.ResultadoRecomendacion:
		return simple(BloqueNoSabemos, t.NoSabemos.Consejo, pregunta(HerramientaCuantoQueda)), nil
	case registro.ResultadoPregunta:
		return simple(BloqueNoSabemos, t.NoSabemos.TodaviaNoExiste, pregunta(HerramientaCuantoQueda)), nil
	case registro.ResultadoTiempoAgotado:
		return simple(BloqueError, t.Error), nil
	}
	return noEntendimos(), nil
}

func noEntendimos() Respuesta {
	return simple(BloqueNoEntendimos, textos.Chat().NoEntendimos, pregunta(HerramientaCuantoQueda))
}

// borrador es `confirmacion`. Sin categoría el texto dice qué falta y el borrador solo ofrece «Corregir» (4.1.2.5).
func (s *Servicio) borrador(p *registro.Propuesta) Respuesta {
	if p == nil || p.MontoCentavos == nil {
		return noEntendimos()
	}
	b := Borrador{Tipo: p.Tipo, MontoCentavos: *p.MontoCentavos, Fecha: p.Fecha, Medio: medioDelBorrador}
	if p.Categoria != nil {
		b.Categoria = &CategoriaDelBorrador{ID: p.Categoria.ID, Nombre: p.Categoria.Nombre, Sugerida: true}
	}
	t := textos.Chat().Confirmacion
	texto := t.Gasto
	switch {
	case b.Categoria == nil:
		texto = t.SinCategoria
	case p.Tipo == registro.Ingreso:
		texto = t.Ingreso
	}
	return Respuesta{Texto: texto, Bloque: BloqueDeConfirmacion{Tipo: BloqueConfirmacion, IDBorrador: s.d.NuevoID(), Borrador: b}}
}

// uuidV4 es un UUID versión 4 (RFC 9562) con bytes del sistema.
func uuidV4() string {
	var b [16]byte
	rand.Read(b[:]) // go.mod pide Go 1.24 o más: rand.Read no devuelve error y, sin entropía, el programa se detiene
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}
