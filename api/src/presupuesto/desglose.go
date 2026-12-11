package presupuesto

import (
	"context"
	"errors"
	"math/big"

	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

// El desglose del gasto del mes (E14-PPN 4.1.2.5 y 4.1.2.6) es una sola regla para dos lugares: «¿En qué se me fue la plata?» del chat
// y las categorías de `GET /api/v1/pulso`. Vive aquí para que no puedan discrepar.
const (
	// FilasDelDesglose son las categorías de mayor gasto que van solas; el resto se junta en «Otras».
	FilasDelDesglose = 3
	// NombreDeOtras es el nombre de la fila que junta las categorías que no entran en las primeras.
	NombreDeOtras = "Otras"
)

// ErrSinCatalogo es de un servicio armado sin `ConCatalogo`: no sabe qué categorías ve la persona (RN-011) y no responde en vez de
// mostrar de más. Es un error de configuración, nunca de la persona.
var ErrSinCatalogo = errors.New("el servicio del presupuesto no tiene el catálogo de las categorías visibles")

// Catalogo es lo que el registro le muestra a una persona: sus categorías visibles (`registro.Servicio.Categorias`).
type Catalogo interface {
	Categorias(ctx context.Context, persona string) (registro.Catalogo, error)
}

// FilaDelDesglose es una categoría con lo que se gastó en ella, o la fila «Otras» (`Otras`), que suma el resto.
type FilaDelDesglose struct {
	Nombre  string
	Gastado *big.Int
	Otras   bool
}

// Desglose es lo gastado del mes por categoría: `Total` y hasta cuatro filas, de mayor a menor gasto. Sin gasto, `Total` es cero y
// `Filas` está vacía (no es nula).
type Desglose struct {
	Total *big.Int
	Filas []FilaDelDesglose
}

// Desglose elige, de las categorías de gasto con gasto en el mes y en el orden de `m.Categorias` (de mayor a menor gasto y, con
// empate, por nombre y por id), las tres primeras y suma el resto en «Otras». Los ingresos y los aportes no cuentan. Los montos son
// copias: quien los cambie no cambia lo leído.
func (m DelMes) Desglose() Desglose {
	total, otras, filas := new(big.Int), new(big.Int), []FilaDelDesglose{}
	for _, c := range m.Categorias {
		if c.Tipo != registro.Gasto || c.Gastado == nil || c.Gastado.Sign() <= 0 {
			continue
		}
		total.Add(total, c.Gastado)
		if len(filas) < FilasDelDesglose {
			filas = append(filas, FilaDelDesglose{Nombre: c.Nombre, Gastado: new(big.Int).Set(c.Gastado)})
		} else {
			otras.Add(otras, c.Gastado)
		}
	}
	if otras.Sign() > 0 {
		filas = append(filas, FilaDelDesglose{Nombre: NombreDeOtras, Gastado: otras, Otras: true})
	}
	return Desglose{Total: total, Filas: filas}
}

// SoloVisibles es el mes sin las categorías que la persona no puede ver (RN-011). En la cuenta de un menor, las que no son aptas para
// su edad («Bebidas alcohólicas y tabaco») quedan ocultas siempre y no se nombran ni se suman: `DelMes` trae todo el catálogo y no
// sabe de edades, y lo que el registro le muestra al menor (`visibles`) son las aptas que no ocultó. Una categoría fuera de esa lista
// se descarta, salvo la que el propio menor ocultó y tiene gasto (no puede ser una no apta: no admite movimientos). La cuenta de una
// persona adulta ve todo el catálogo y vuelve intacta. No cambia la lista que recibió.
func (m DelMes) SoloVisibles(visibles registro.Catalogo) DelMes {
	if m.Adulta {
		return m
	}
	ve := map[int]bool{}
	for _, c := range append(append([]registro.Categoria{}, visibles.Gasto...), visibles.Ingreso...) {
		ve[c.ID] = true
	}
	aptas := make([]CategoriaDelMes, 0, len(m.Categorias))
	for _, c := range m.Categorias {
		if ve[c.ID] || (c.Oculta && c.Gastado != nil && c.Gastado.Sign() > 0) {
			aptas = append(aptas, c)
		}
	}
	m.Categorias = aptas
	return m
}

// ConCatalogo da al servicio el catálogo de categorías visibles: con él, el pulso aplica a la cuenta de un menor la misma regla del
// chat (`DelMes.SoloVisibles`). Sin él, `Pulso` responde ErrSinCatalogo. Devuelve el mismo servicio.
func (s *Servicio) ConCatalogo(c Catalogo) *Servicio {
	s.catalogo = c
	return s
}
