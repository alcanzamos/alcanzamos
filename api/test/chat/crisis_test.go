package chat_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/chat"
	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
	"github.com/alcanzamos/alcanzamos/api/test/reloj/relojtest"
)

// electorQueNoDebeCorrer es un elector (hoy las reglas, después un modelo) que no debe recibir el mensaje de una persona en crisis.
type electorQueNoDebeCorrer struct{ t *testing.T }

func (e electorQueNoDebeCorrer) Elegir(context.Context, string) (chat.Eleccion, error) {
	e.t.Error("el mensaje de una persona en crisis llegó al elector")
	return chat.Eleccion{Herramienta: chat.HerramientaNinguna}, nil
}

// La crisis se detecta antes que todo: ni elector, ni herramientas, ni borrador, ni botones, ni sugerencias.
func TestAUnaPersonaEnCrisisSoloLeRespondeElTextoAprobado(t *testing.T) {
	reg, pulso := &registradorFalso{}, &pulsadorFalso{}
	s := chat.NuevoServicio(chat.Dependencias{Elector: electorQueNoDebeCorrer{t}, Registro: reg, Pulso: pulso, Reloj: &relojtest.Fijo{T: time.Now()}})
	for _, m := range []string{"ya no quiero vivir, debo 5 millones", "Me amenazan por los 2 millones que debo", "cuanto me queda, me quiero morir"} {
		r, err := s.Responder(context.Background(), "persona-1", m)
		if err != nil {
			t.Fatal(err)
		}
		j, _ := json.Marshal(r)
		texto, _ := json.Marshal(interpretacion.TextoDeCrisis())
		igual(t, string(j), `{"texto":`+string(texto)+`,"bloque":{"tipo":"texto"},"origen":null}`)
	}
	if reg.llamadas != 0 || pulso.llamadas != 0 {
		t.Errorf("registro %d veces, pulso %d veces", reg.llamadas, pulso.llamadas)
	}
}
