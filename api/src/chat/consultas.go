package chat

import (
	"context"
	"fmt"
	"math/big"
	"slices"
	"strings"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/fechas"
	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
	"github.com/alcanzamos/alcanzamos/api/src/presupuesto"
	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

const (
	filasDelDesglose = 3 // las categorías de mayor gasto; el resto va junto en «Otras»
	filasDeLaLista   = 5
	nombreDeOtras    = "Otras"
	sinGastos        = "Este mes todavía no registras gastos."
	vacioDelMes      = "Todavía no hay movimientos. Registra el primero y aquí verás cómo va el mes."
)

// origenDe es «Con tus movimientos al {día} de {mes}», el origen de toda cifra.
func origenDe(hoy time.Time) *string {
	o := fmt.Sprintf("Con tus movimientos al %d de %s", hoy.Day(), fechas.NombreDelMes(hoy.Month()))
	return &o
}

// preguntas son las sugerencias de una respuesta: la pregunta guionada de cada herramienta, siempre una que el chat responde.
func preguntas(hs ...Herramienta) []string {
	r := make([]string, len(hs))
	for i, h := range hs {
		r[i] = pregunta(h)
	}
	return r
}

// sinMovimientos es la respuesta de un mes sin nada que mostrar (el estado vacío aprobado de 4.1).
func sinMovimientos() Respuesta {
	return simple(BloqueTexto, vacioDelMes, pregunta(HerramientaCuantoQueda))
}

// delMes es el mes de la persona sin las categorías que no puede ver (RN-011): en la cuenta de un menor, las que no son aptas para
// su edad («Bebidas alcohólicas y tabaco») quedan ocultas siempre y no se nombran ni se suman. `DelMes` trae todo el catálogo y no
// sabe de edades; lo que el registro le muestra al menor son las aptas que no ocultó, así que una categoría fuera de esa lista
// se descarta salvo la que el propio menor ocultó y tiene gasto (no puede ser una no apta: no admite movimientos).
func (s *Servicio) delMes(ctx context.Context, persona string) (presupuesto.DelMes, error) {
	m, err := s.d.Pulso.DelMes(ctx, persona)
	if err != nil || m.Adulta {
		return m, err
	}
	catalogo, err := s.d.Registro.Categorias(ctx, persona)
	if err != nil {
		return presupuesto.DelMes{}, err
	}
	visibles := map[int]bool{}
	for _, c := range append(catalogo.Gasto, catalogo.Ingreso...) {
		visibles[c.ID] = true
	}
	aptas := make([]presupuesto.CategoriaDelMes, 0, len(m.Categorias))
	for _, c := range m.Categorias {
		if visibles[c.ID] || (c.Oculta && c.Gastado != nil && c.Gastado.Sign() > 0) {
			aptas = append(aptas, c)
		}
	}
	m.Categorias = aptas
	return m, nil
}

// desglose es `desglose`: lo gastado del mes por categoría, sin aportes, con las tres de mayor gasto y «Otras» (4.1.2.6). Con
// empate manda el orden del presupuesto (nombre y id), así que la respuesta es siempre la misma.
func (s *Servicio) desglose(ctx context.Context, persona string) (Respuesta, error) {
	m, err := s.delMes(ctx, persona)
	if err != nil {
		return Respuesta{}, err
	}
	total, otras, filas := new(big.Int), new(big.Int), []FilaDeDesglose{}
	for _, c := range m.Categorias {
		if c.Tipo != registro.Gasto || c.Gastado == nil || c.Gastado.Sign() <= 0 {
			continue
		}
		total.Add(total, c.Gastado)
		if len(filas) < filasDelDesglose {
			filas = append(filas, FilaDeDesglose{Categoria: c.Nombre, MontoCentavos: c.Gastado})
		} else {
			otras.Add(otras, c.Gastado)
		}
	}
	if total.Sign() == 0 { // con o sin ingresos: lo que falta son los gastos
		return simple(BloqueTexto, sinGastos, pregunta(HerramientaCuantoQueda)), nil
	}
	if otras.Sign() > 0 {
		filas = append(filas, FilaDeDesglose{Categoria: nombreDeOtras, MontoCentavos: otras})
	}
	hoy := fechas.HoyEnColombia(s.d.Reloj.Ahora())
	return Respuesta{
		Texto:       "Llevas " + pesos(total) + " gastados en " + fechas.NombreDelMes(hoy.Month()) + ". Lo que más pesa es " + filas[0].Categoria + ".",
		Bloque:      BloqueDeDesglose{Tipo: BloqueDesglose, TotalCentavos: total, Filas: filas},
		Origen:      origenDe(hoy),
		Accion:      &Accion{Texto: "Ver en Movimientos", Destino: Destino{Pantalla: pantallaMovimientos, Periodo: m.Periodo}},
		Sugerencias: preguntas(HerramientaCuantoQueda, HerramientaUltimosMovimientos),
	}, nil
}

// ultimosMovimientos es `lista`: los cinco movimientos más recientes del mes, del más reciente al más antiguo y sin aportes ni
// retiros de metas (4.1.2.4). Usa el mismo listado de `GET /api/v1/movimientos`, que ya trae el orden completo (fecha, instante de
// registro y, al final, el id), así que con los mismos datos salen siempre las mismas cinco filas. En la cuenta de un menor, un
// gasto de una categoría que no es apta para su edad (solo se guarda con SQL) se salta sin nombrarlo y la lista sigue con el
// siguiente; en la de una persona adulta, una categoría que el catálogo no tiene es un error de la herramienta.
func (s *Servicio) ultimosMovimientos(ctx context.Context, persona string) (Respuesta, error) {
	l, err := s.d.Registro.Listar(ctx, persona, "", "")
	if err != nil {
		return Respuesta{}, err
	}
	var candidatos []registro.Movimiento
	for _, mov := range l.Movimientos {
		if mov.Tipo != registro.Aporte && mov.Meta == nil {
			candidatos = append(candidatos, mov)
		}
	}
	if len(candidatos) == 0 {
		return sinMovimientos(), nil
	}
	m, err := s.delMes(ctx, persona)
	if err != nil {
		return Respuesta{}, err
	}
	nombres := make(map[int]string, len(m.Categorias))
	for _, c := range m.Categorias {
		nombres[c.ID] = c.Nombre
	}
	filas := make([]FilaDeLista, 0, filasDeLaLista)
	for _, mov := range candidatos {
		if len(filas) == filasDeLaLista {
			break
		}
		dia, errDia := time.Parse(time.DateOnly, mov.Fecha)
		nombre := ""
		if mov.CategoriaID != nil {
			nombre = nombres[*mov.CategoriaID]
		}
		switch {
		case errDia != nil || (nombre == "" && m.Adulta):
			return Respuesta{}, fmt.Errorf("el movimiento %s no tiene una fecha o una categoría del catálogo", mov.ID)
		case nombre == "": // RN-011: lo que un menor no puede ver no se muestra ni rompe la lista
			continue
		}
		filas = append(filas, FilaDeLista{Categoria: nombre, Tipo: mov.Tipo, Fecha: mov.Fecha,
			FechaEnPalabras: fmt.Sprintf("%d de %s", dia.Day(), fechas.NombreDelMes(dia.Month())), MontoCentavos: mov.MontoCentavos})
	}
	if len(filas) == 0 {
		return sinMovimientos(), nil
	}
	return Respuesta{
		Texto:       "Estos son tus últimos movimientos.",
		Bloque:      BloqueDeLista{Tipo: BloqueLista, Filas: filas},
		Origen:      origenDe(fechas.HoyEnColombia(s.d.Reloj.Ahora())),
		Accion:      &Accion{Texto: "Ver en Movimientos", Destino: Destino{Pantalla: pantallaMovimientos, Periodo: l.Periodo}},
		Sugerencias: preguntas(HerramientaCuantoQueda, HerramientaDesglose),
	}, nil
}

// categoriaNombrada es la categoría de gasto que la persona ve (no oculta) y que la pregunta nombra. Primero el nombre completo,
// sin importar tildes, mayúsculas ni artículos; si caben dos nombres, el más largo. Si ningún nombre completo está en la
// pregunta, un nombre parcial (lo que se dice después del último «en», como «el arriendo» por «Arriendo o cuota de vivienda»)
// solo cuenta si coincide con una única categoría de las que la persona ve: con dos o más no se adivina.
func categoriaNombrada(m presupuesto.DelMes, texto string) (presupuesto.CategoriaDelMes, bool) {
	dicho := " " + interpretacion.NormalizarPregunta(texto) + " "
	var mejor presupuesto.CategoriaDelMes
	largo := 0
	for _, c := range m.Categorias {
		nombre := interpretacion.NormalizarPregunta(c.Nombre)
		if c.Tipo == registro.Gasto && !c.Oculta && len(nombre) > largo && strings.Contains(dicho, " "+nombre+" ") {
			mejor, largo = c, len(nombre)
		}
	}
	if largo > 0 {
		return mejor, true
	}
	return categoriaParcial(m, texto)
}

var articulos = []string{"el", "la", "los", "las"}

// categoriaParcial es la única categoría de gasto visible cuyo nombre lleva, seguidas y en ese orden, las palabras que la
// pregunta dice después del último «en» (sin artículos al principio).
func categoriaParcial(m presupuesto.DelMes, texto string) (presupuesto.CategoriaDelMes, bool) {
	dicho := strings.Fields(interpretacion.NormalizarPregunta(texto))
	frase := dicho[len(dicho):]
	for i := len(dicho) - 1; i >= 0; i-- {
		if dicho[i] == "en" {
			frase = dicho[i+1:]
			break
		}
	}
	for len(frase) > 0 && slices.Contains(articulos, frase[0]) {
		frase = frase[1:]
	}
	if len(frase) == 0 {
		return presupuesto.CategoriaDelMes{}, false
	}
	var unica presupuesto.CategoriaDelMes
	coinciden := 0
	for _, c := range m.Categorias {
		if c.Tipo == registro.Gasto && !c.Oculta && llevaSeguidas(strings.Fields(interpretacion.NormalizarPregunta(c.Nombre)), frase) {
			unica = c
			coinciden++
		}
	}
	return unica, coinciden == 1
}

// llevaSeguidas dice si `palabras` contiene `frase` como una sucesión de palabras seguidas.
func llevaSeguidas(palabras, frase []string) bool {
	for i := 0; i+len(frase) <= len(palabras); i++ {
		if slices.Equal(palabras[i:i+len(frase)], frase) {
			return true
		}
	}
	return false
}

// presupuestoDeCategoria es `cifra` con lo que queda del presupuesto de una categoría, con la barra de gastado contra
// presupuestado (4.1.2.6), igual para una persona adulta y para un menor. Si la pregunta no nombra una categoría que la persona
// ve, o si solo la nombra con un nombre parcial que coincide con dos o más, no se adivina: sigue el camino de «registrar», como
// cualquier otro texto.
func (s *Servicio) presupuestoDeCategoria(ctx context.Context, persona, texto string) (Respuesta, error) {
	m, err := s.delMes(ctx, persona)
	if err != nil {
		return Respuesta{}, err
	}
	c, ok := categoriaNombrada(m, texto)
	if !ok {
		return s.registrar(ctx, persona, texto)
	}
	r := Respuesta{
		Origen:      origenDe(fechas.HoyEnColombia(s.d.Reloj.Ahora())),
		Accion:      &Accion{Texto: "Ver en Presupuesto", Destino: Destino{Pantalla: pantallaPresupuesto, Periodo: m.Periodo}},
		Sugerencias: preguntas(HerramientaCuantoQueda, HerramientaDesglose),
	}
	cifra := BloqueDeCifra{Tipo: BloqueCifra, Titulo: c.Nombre, Tono: tonoNeutro}
	switch {
	case c.Presupuesto == nil:
		r.Texto, r.Bloque = "No tienes presupuesto en "+c.Nombre+". Este mes llevas "+pesos(c.Gastado)+".", BloqueSimple{Tipo: BloqueTexto}
		return r, nil
	case c.Gastado.Cmp(c.Presupuesto) > 0:
		cifra.MontoCentavos = c.Gastado
		r.Texto = "En " + c.Nombre + " llevas " + pesos(c.Gastado) + ", más que los " + pesos(c.Presupuesto) + " que presupuestaste."
	default:
		cifra.MontoCentavos = new(big.Int).Sub(c.Presupuesto, c.Gastado)
		r.Texto = "En " + c.Nombre + " te quedan " + pesos(cifra.MontoCentavos) + " de " + pesos(c.Presupuesto) + "."
	}
	cifra.Barra = &Barra{GastadoCentavos: c.Gastado, PresupuestadoCentavos: c.Presupuesto}
	r.Bloque = cifra
	return r, nil
}
