// Package textos son los textos que el API le escribe a la persona. Hoy, los de las respuestas del chat, todos en chat.json
// (E14-PPN 4.1.2.10, nota del 2026-12-28, que precisa D-160). Los aprueba el dueño: ninguno se escribe suelto en el código.
package textos

import (
	"bytes"
	_ "embed" // chat.json va dentro del binario
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"regexp"
	"slices"
	"strings"
)

//go:embed chat.json
var chatIncluido []byte

// DelChat son los textos de chat.json. La etiqueta `variables` dice qué huecos `{…}` lleva cada uno: ni más ni menos.
type DelChat struct {
	Origen         string `json:"origen" variables:"fecha"`
	SinMovimientos string `json:"sin_movimientos"`
	VerMovimientos string `json:"ver_movimientos"`
	VerPresupuesto string `json:"ver_presupuesto"`
	Queda          struct {
		Titulo                string `json:"titulo"`
		Quedan                string `json:"quedan" variables:"monto"`
		Faltan                string `json:"faltan" variables:"monto"`
		VerPorQue             string `json:"ver_por_que"`
		DetalleConPresupuesto string `json:"detalle_con_presupuesto" variables:"mes"`
		DetalleSinPresupuesto string `json:"detalle_sin_presupuesto" variables:"mes"`
	} `json:"queda"`
	Desglose struct {
		Texto     string `json:"texto" variables:"categoria,mes,total"`
		Otras     string `json:"otras"` // también la fila de `GET /api/v1/pulso`
		SinGastos string `json:"sin_gastos"`
	} `json:"desglose"`
	Ultimos struct {
		Texto string `json:"texto"`
	} `json:"ultimos"`
	Categoria struct {
		Queda          string `json:"queda" variables:"categoria,monto,presupuesto"`
		Superado       string `json:"superado" variables:"categoria,monto,presupuesto"`
		SinPresupuesto string `json:"sin_presupuesto" variables:"categoria,monto"`
	} `json:"categoria"`
	Confirmacion struct {
		Gasto        string `json:"gasto"`
		Ingreso      string `json:"ingreso"`
		SinCategoria string `json:"sin_categoria"`
		MontoAmbiguo string `json:"monto_ambiguo" variables:"con_decimales,con_miles"`
	} `json:"confirmacion"`
	Guias struct {
		Empezar       string `json:"empezar"`
		QuePuedoHacer string `json:"que_puedo_hacer"`
		Ingreso       string `json:"ingreso"`
		Gasto         string `json:"gasto"`
		Presupuesto   string `json:"presupuesto"`
	} `json:"guias"`
	NoSabemos struct {
		Consejo         string `json:"consejo"`
		TodaviaNoExiste string `json:"todavia_no_existe"`
		FueraDeTema     string `json:"fuera_de_tema"` // sin uso hasta CON-2: las reglas no distinguen lo que está fuera de tema
	} `json:"nosabemos"`
	NoEntendimos string `json:"noentendimos"`
	Error        string `json:"error"`
	Preocupacion struct {
		Deudas    string `json:"deudas"` // dice «todavía»: cambia cuando el chat muestre las deudas (CON-5)
		NoAlcanza string `json:"no_alcanza"`
	} `json:"preocupacion"`
	// Crisis es lo único que recibe una persona en crisis, en el chat y en `POST /movimientos/interpretacion`. Una persona experta en
	// salud mental lo revisa antes de abrir producción.
	Crisis string `json:"crisis"`
}

var hueco = regexp.MustCompile(`\{[^{}]*\}`)

// CargarChat lee un chat.json. Falla si falta un texto o está vacío, si sobra una clave o si un texto no lleva justo sus huecos.
func CargarChat(datos []byte) (DelChat, error) {
	var t DelChat
	d := json.NewDecoder(bytes.NewReader(datos))
	d.DisallowUnknownFields()
	if err := d.Decode(&t); err != nil {
		return DelChat{}, fmt.Errorf("textos del chat: %w", err)
	}
	if _, err := d.Token(); err != io.EOF {
		return DelChat{}, errors.New("textos del chat: hay algo después del final")
	}
	if err := comprobar(reflect.ValueOf(t), ""); err != nil {
		return DelChat{}, fmt.Errorf("textos del chat: %w", err)
	}
	return t, nil
}

func comprobar(grupo reflect.Value, ruta string) error {
	for i := range grupo.NumField() {
		campo, valor := grupo.Type().Field(i), grupo.Field(i)
		clave := ruta + campo.Tag.Get("json")
		if valor.Kind() == reflect.Struct {
			if err := comprobar(valor, clave+"."); err != nil {
				return err
			}
			continue
		}
		texto := valor.String()
		if strings.TrimSpace(texto) == "" {
			return fmt.Errorf("falta %q", clave)
		}
		var quiere []string
		if v := campo.Tag.Get("variables"); v != "" {
			for _, nombre := range strings.Split(v, ",") {
				quiere = append(quiere, "{"+nombre+"}")
			}
		}
		lleva := hueco.FindAllString(texto, -1)
		slices.Sort(lleva)
		if !slices.Equal(lleva, quiere) {
			return fmt.Errorf("%q lleva los huecos %v y se esperaban %v", clave, lleva, quiere)
		}
	}
	return nil
}

// chat se carga al arrancar: un archivo malo se ve en el despliegue y no en el mensaje de una persona.
var chat = func() DelChat {
	t, err := CargarChat(chatIncluido)
	if err != nil {
		panic(err.Error())
	}
	return t
}()

// Chat son los textos del chat que van en el binario.
func Chat() DelChat { return chat }

// Con llena los huecos de un texto: Con("Este mes te quedan {monto}.", "monto", "$350.000"). Lo que se pone no se vuelve a leer: un
// valor con llaves queda tal cual.
func Con(texto string, nombreYValor ...string) string {
	pares := slices.Clone(nombreYValor)
	for i := 0; i < len(pares); i += 2 {
		pares[i] = "{" + pares[i] + "}"
	}
	return strings.NewReplacer(pares...).Replace(texto)
}
