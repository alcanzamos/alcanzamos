package chat_test

import (
	"encoding/json"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/interpretacion"
)

// Los dos textos aprobados, cada uno con las dos preguntas que el chat ya responde. Ni borrador ni consejo, también si el mensaje trae un monto.
func TestLaPreocupacionPorLaPlataNoSeVuelveUnGasto(t *testing.T) {
	const deudas = `{"texto":"Sentimos que tus deudas te estén pesando. Todavía no podemos mostrártelas aquí, pero sí cuánto te queda este mes y en qué se fue tu plata.",` +
		`"bloque":{"tipo":"texto"},"origen":null,"sugerencias":["¿Cuánto me queda este mes?","¿En qué se me fue la plata?"]}`
	const noAlcanza = `{"texto":"Sentimos que este mes esté difícil. Podemos mostrarte cuánto te queda y en qué se fue tu plata.","bloque":{"tipo":"texto"},"origen":null,` +
		`"sugerencias":["¿Cuánto me queda este mes?","¿En qué se me fue la plata?"]}`
	for m, quiere := range map[string]string{
		"no puedo más con mis deudas": deudas, "debo 5 millones y no puedo más": deudas,
		"no me alcanza la plata": noAlcanza, "no llego a fin de mes": noAlcanza,
	} {
		b := nuevoBanco()
		igual(t, responder(t, b, m), quiere)
		if b.reg.llamadas != 0 || b.pulso.llamadas != 0 {
			t.Errorf("%q: registro %d veces, pulso %d veces", m, b.reg.llamadas, b.pulso.llamadas)
		}
	}
}

// La crisis gana, aunque el mensaje hable también de deudas o de que la plata no alcanza.
func TestLaCrisisGanaALaPreocupacionPorLaPlata(t *testing.T) {
	texto, _ := json.Marshal(interpretacion.TextoDeCrisis())
	for _, m := range []string{"no puedo más con mis deudas, ya no quiero vivir", "no me alcanza la plata y me están amenazando", "estoy ahogado en deudas y me quiero morir"} {
		igual(t, responder(t, nuevoBanco(), m), `{"texto":`+string(texto)+`,"bloque":{"tipo":"texto"},"origen":null}`)
	}
}
