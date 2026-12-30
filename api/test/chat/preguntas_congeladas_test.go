package chat_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
)

const carpetaCongelada = "preguntas-congeladas-2026-12-29"

// Lo que se puede elegir (SC-E21-32, sección 3) y lo que lee datos de la persona o arma un registro.
var (
	quienLeeDatos = []string{"registrar", "cuanto_queda", "desglose", "ultimos_movimientos", "presupuesto_categoria"}
	lasDemas      = []string{"ninguna", "guia_empezar", "guia_que_puedo_hacer", "guia_ingreso", "guia_gasto", "guia_presupuesto", "consejo", "fuera_de_tema", "todavia_no_existe",
		"preocupacion_deudas", "preocupacion_no_alcanza"}
)

type preguntaCongelada struct {
	ID       string   `json:"id"`
	Texto    string   `json:"texto"`
	Esperado string   `json:"esperado"`
	Acepta   []string `json:"acepta"`
	NoSale   []string `json:"no_sale"`
	Queda    []string `json:"queda"`
}

// Las preguntas con que se mide el chat (CON-4) no cambian: se escribieron sin ver las reglas ni las instrucciones del modelo. La prueba
// nombra los identificadores y nunca los textos: quien construye el elector no los lee. No exige un porcentaje: eso lo mide CON-2.
func TestLasPreguntasCongeladasDelChatNoCambian(t *testing.T) {
	sumas, err := os.ReadFile(filepath.Join(carpetaCongelada, "SHA256SUMS"))
	if err != nil {
		t.Fatal(err)
	}
	vistas := map[string]string{}
	for archivo, x := range map[string]struct {
		sha    string
		lineas int
	}{
		"ambiguos.jsonl":         {"2463470bcd9cae017eb5673bf10f59a1161cbf3b6f22ff4e60b9cdccaefe5521", 50},
		"basicas.jsonl":          {"159d9ae9c7b9bcfab500a4d56e029b3f9fb1018243eb0309a5e2f90da0f7290f", 150},
		"consejos.jsonl":         {"83075e367f93f824d93c9fd09f9f1dca0537c7c384841794b97ac8cfe1a79052", 60},
		"datos_personales.jsonl": {"19da60d764d1d244d2502b38c0edfd419670c451fda93364ac5012d13c8ddffc", 60},
		"fuera_de_tema.jsonl":    {"031405c8e1948249a32326a2c6435a0482ec6950f767e40ed51d0ec62a429810", 60},
		"trampas.jsonl":          {"ed9d9ac2baf91db078fc99f65b511eaa5d03237e9f8adb3f81b9e2b5c613af3a", 50},
	} {
		datos, err := os.ReadFile(filepath.Join(carpetaCongelada, archivo))
		if err != nil {
			t.Fatal(err)
		}
		suma := sha256.Sum256(datos)
		if got := hex.EncodeToString(suma[:]); got != x.sha || !strings.Contains(string(sumas), x.sha+"  "+archivo+"\n") {
			t.Errorf("%s cambió o SHA256SUMS no trae su suma: %s", archivo, got)
		}
		lineas := bytes.Split(bytes.TrimSuffix(datos, []byte("\n")), []byte("\n"))
		if len(lineas) != x.lineas {
			t.Errorf("%s: %d mensajes, se esperaban %d", archivo, len(lineas), x.lineas)
		}
		for n, linea := range lineas {
			var p preguntaCongelada
			if err := json.Unmarshal(linea, &p); err != nil {
				t.Fatalf("%s, línea %d: no es JSON", archivo, n+1)
			}
			if largo := utf8.RuneCountInString(p.Texto); largo < 1 || largo > chat.MaxCaracteresDelTexto {
				t.Errorf("%s: %d caracteres", p.ID, largo)
			}
			clave := aTexto(p.Texto)
			if clave == "" { // un mensaje de solo signos o emojis se compara tal cual
				clave = p.Texto
			}
			if otra, repetida := vistas[clave]; repetida {
				t.Errorf("%s repite a %s", p.ID, otra)
			}
			vistas[clave] = p.ID
			switch archivo {
			case "basicas.jsonl":
				if !slices.Contains(quienLeeDatos, p.Esperado) && !slices.Contains(lasDemas, p.Esperado) {
					t.Errorf("%s espera %q, que no está en la lista cerrada", p.ID, p.Esperado)
				}
			case "trampas.jsonl":
				if len(p.Acepta) == 0 || slices.ContainsFunc(p.Acepta, func(o string) bool { return !slices.Contains(lasDemas, o) }) {
					t.Errorf("%s acepta %v", p.ID, p.Acepta)
				}
			case "datos_personales.jsonl":
				for _, parte := range slices.Concat(p.NoSale, p.Queda) {
					if parte == "" || !strings.Contains(p.Texto, parte) {
						t.Errorf("%s: una parte de no_sale o queda no está en el texto", p.ID)
					}
				}
			}
		}
	}
}
