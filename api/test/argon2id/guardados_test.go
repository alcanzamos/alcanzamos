package argon2id_test

import (
	"context"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/argon2id"
)

// Hashes con los parámetros de producción (m=19456, t=2, p=1) que este paquete calculó con golang.org/x/crypto v0.58.0 y
// Go 1.27.4 el 2026-12-22. Una versión nueva de x/crypto o de Go no puede dejar sin entrar a quien ya tiene contraseña.
var hashesGuardados = []struct{ contrasena, codificado string }{
	{"correcta-caballo-bateria-grapa", "$argon2id$v=19$m=19456,t=2,p=1$LQLPH48tiuEUsW19bHsmSg$i6kbfkXw1Om2Mb8g4VosCL+piSvyyavHAGMfiku0Hcc"},
	{"a", "$argon2id$v=19$m=19456,t=2,p=1$9PnkgGvi1biav3c69+6D3A$zfBnwHOi4eLPVVYMyGatHM2R/BckQdJFA4jQ86vXaPE"},
}

func TestLosHashesGuardadosSiguenVerificando(t *testing.T) {
	h := argon2id.Predeterminado()
	for _, g := range hashesGuardados {
		ok, err := h.Verificar(context.Background(), g.contrasena, g.codificado)
		if err != nil || !ok {
			t.Errorf("%q: el hash guardado ya no verifica: %v, %v", g.contrasena, ok, err)
		}
		ok, err = h.Verificar(context.Background(), g.contrasena+"x", g.codificado)
		if err != nil || ok {
			t.Errorf("%q: una contraseña distinta dio %v, %v", g.contrasena, ok, err)
		}
		mejora, err := h.NecesitaMejora(g.codificado)
		if err != nil || mejora {
			t.Errorf("%q: un hash con los parámetros vigentes pide mejora: %v, %v", g.contrasena, mejora, err)
		}
	}
}
