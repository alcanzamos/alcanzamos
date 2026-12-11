package chat

import (
	"math/big"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// MaxCaracteresDelTexto es el largo máximo del texto de una respuesta (E14-PPN 4.1.2.3) y MaxLineasDelModelo, lo más que
// un modelo puede agregar a él («el modelo agrega como mucho dos líneas»).
const (
	MaxCaracteresDelTexto = 280
	MaxLineasDelModelo    = 2
)

// Tipos de bloque que arma la primera versión (E14-PPN 4.1.2.4). `meta` y `navegacion` quedan sin uso.
const (
	BloqueTexto         = "texto"
	BloqueCifra         = "cifra"
	BloqueDesglose      = "desglose"
	BloqueLista         = "lista"
	BloqueConfirmacion  = "confirmacion"
	BloqueNoSabemos     = "no-sabemos"
	BloqueNoEntendimos  = "no-entendimos"
	BloqueError         = "error"
	tonoNeutro          = "neutro"
	tonoAtencion        = "atencion"
	pantallaPresupuesto = "presupuesto"
	pantallaMovimientos = "movimientos"
	pantallaFaltante    = "aviso-de-faltante" // el aviso de 4.2
)

// Respuesta es la respuesta fija del chat (E14-PPN 4.1.2.3 a 4.1.2.5): texto, bloque, origen, acción y sugerencias. La arma
// el API con plantillas; un modelo nunca elige el formato ni cambia una cifra. `origen` va siempre (null sin cifras).
type Respuesta struct {
	Texto       string   `json:"texto"`
	Bloque      any      `json:"bloque"`
	Origen      *string  `json:"origen"`
	Accion      *Accion  `json:"accion,omitempty"`
	Sugerencias []string `json:"sugerencias,omitempty"`
}

// Accion es el botón primario de la respuesta. El destino es una pantalla y no una ruta: la web y Android la abren distinto.
type Accion struct {
	Texto   string  `json:"texto"`
	Destino Destino `json:"destino"`
}

// Destino es la pantalla a la que lleva una acción, con el periodo AAAA-MM si lo hay.
type Destino struct {
	Pantalla string `json:"pantalla"`
	Periodo  string `json:"periodo,omitempty"`
}

// BloqueSimple son los bloques que solo llevan su tipo: `texto`, `no-sabemos`, `no-entendimos` y `error`.
type BloqueSimple struct {
	Tipo string `json:"tipo"`
}

// BloqueDeCifra es la respuesta que es un número (monto en centavos, D-082, nunca negativo: RNF-017).
type BloqueDeCifra struct {
	Tipo          string   `json:"tipo"`
	Titulo        string   `json:"titulo"`
	MontoCentavos *big.Int `json:"monto_centavos"`
	Tono          string   `json:"tono"`
	Detalle       string   `json:"detalle,omitempty"`
	Barra         *Barra   `json:"barra,omitempty"`
}

// Barra es la barra de lo gastado contra lo presupuestado de una categoría, en centavos.
type Barra struct {
	GastadoCentavos       *big.Int `json:"gastado_centavos"`
	PresupuestadoCentavos *big.Int `json:"presupuestado_centavos"`
}

// BloqueDeDesglose es en qué se fue la plata: el total y hasta tres categorías más «Otras». Sin íconos, como Movimientos.
type BloqueDeDesglose struct {
	Tipo          string           `json:"tipo"`
	TotalCentavos *big.Int         `json:"total_centavos"`
	Filas         []FilaDeDesglose `json:"filas"`
}

// FilaDeDesglose es una categoría y lo que se gastó en ella; la barra de cada fila la dibuja la app con monto y total.
type FilaDeDesglose struct {
	Categoria     string   `json:"categoria"`
	MontoCentavos *big.Int `json:"monto_centavos"`
}

// BloqueDeLista son los movimientos más recientes del mes, hasta cinco y sin aportes.
type BloqueDeLista struct {
	Tipo  string        `json:"tipo"`
	Filas []FilaDeLista `json:"filas"`
}

// FilaDeLista es un movimiento: su categoría, el tipo, la fecha (AAAA-MM-DD y en palabras) y el monto en centavos.
type FilaDeLista struct {
	Categoria       string `json:"categoria"`
	Tipo            string `json:"tipo"`
	Fecha           string `json:"fecha"`
	FechaEnPalabras string `json:"fecha_en_palabras"`
	MontoCentavos   int64  `json:"monto_centavos"`
}

// BloqueDeConfirmacion es el borrador y su identificador. El borrador vive en el cliente; `id_borrador` no se guarda en el
// servidor y es la clave de idempotencia de «Guardar».
type BloqueDeConfirmacion struct {
	Tipo       string   `json:"tipo"`
	IDBorrador string   `json:"id_borrador"`
	Borrador   Borrador `json:"borrador"`
}

// Borrador es el movimiento propuesto. El medio es siempre «efectivo»: el intérprete no lee el medio de pago.
type Borrador struct {
	Tipo          string                `json:"tipo"`
	MontoCentavos int64                 `json:"monto_centavos"`
	Categoria     *CategoriaDelBorrador `json:"categoria"`
	Fecha         string                `json:"fecha"`
	Medio         string                `json:"medio"`
	Descripcion   *string               `json:"descripcion"`
}

// CategoriaDelBorrador es la categoría sugerida, que la persona puede cambiar en «Corregir».
type CategoriaDelBorrador struct {
	ID       int    `json:"id"`
	Nombre   string `json:"nombre"`
	Sugerida bool   `json:"sugerida"`
}

// ConLineasDelModelo devuelve la respuesta con las líneas que un modelo agrega al texto, con el tope de dos líneas: como mucho dos,
// sin las vacías, cada una en una sola línea y sin caracteres invisibles (limpiarLinea), sin pasar de 280 caracteres en total. Lo que no cabe se descarta. No cambia la
// respuesta original ni nada más que el texto.
func (r Respuesta) ConLineasDelModelo(lineas []string) Respuesta {
	texto, agregadas := r.Texto, 0
	for _, l := range lineas {
		if agregadas == MaxLineasDelModelo {
			break
		}
		l = limpiarLinea(l)
		if l == "" || utf8.RuneCountInString(texto)+1+utf8.RuneCountInString(l) > MaxCaracteresDelTexto {
			continue
		}
		texto += "\n" + l
		agregadas++
	}
	r.Texto = texto
	return r
}

// limpiarLinea deja una línea de un modelo en una sola línea de texto visible: los saltos y los espacios de cualquier tipo
// pasan a un espacio, y se quitan los bytes que no son UTF-8, los caracteres de control (C0 y C1), los de formato (dirección
// bidi, ancho cero, BOM) y los de uso privado.
func limpiarLinea(l string) string {
	visible := strings.Map(func(r rune) rune {
		switch {
		case unicode.IsSpace(r):
			return ' '
		case unicode.IsControl(r), unicode.Is(unicode.Cf, r), unicode.Is(unicode.Co, r):
			return -1
		}
		return r
	}, strings.ToValidUTF8(l, ""))
	return strings.Join(strings.Fields(visible), " ")
}

func simple(tipo, texto string, sugerencias ...string) Respuesta {
	return Respuesta{Texto: texto, Bloque: BloqueSimple{Tipo: tipo}, Sugerencias: sugerencias}
}

// pesos escribe un monto en centavos como «$350.000», con los centavos solo si los hay («$1.234,50»).
func pesos(centavos *big.Int) string {
	enteros, resto := new(big.Int).QuoRem(centavos, big.NewInt(100), new(big.Int))
	digitos := enteros.String()
	var b strings.Builder
	for i, d := range digitos {
		if i > 0 && (len(digitos)-i)%3 == 0 {
			b.WriteByte('.')
		}
		b.WriteRune(d)
	}
	s := "$" + b.String()
	if resto.Sign() != 0 {
		s += "," + strconv.FormatInt(100+resto.Int64(), 10)[1:]
	}
	return s
}
