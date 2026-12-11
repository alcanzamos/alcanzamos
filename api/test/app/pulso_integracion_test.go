//go:build integration

package app_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/src/fechas"
)

// El cableado de producción arma el pulso con el catálogo de las categorías visibles (`ConCatalogo`): sin él, el servicio no sabe qué
// categorías ve la persona (RN-011: un menor no ve las no aptas) y falla cerrado con 500. Con el enrutador de producción y la base, una
// persona con sesión recibe 200 con las categorías de su mes, y sin sesión 401. Una cuenta de menor todavía no inicia sesión, así
// que lo que el catálogo filtra se prueba contra el servicio en `test/presupuesto`.
func TestElPulsoDeProduccionTraeLasCategoriasDelMes(t *testing.T) {
	h, pool := apiArmada(t)
	token, id := persona(t, pool, "laura@ejemplo.test", true, true)
	hoy := fechas.HoyEnColombia(time.Now()).Format(time.DateOnly)
	if _, err := pool.Exec(context.Background(), `INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid, 'gasto', 1500000, $2::date, 'efectivo', 1)`, id, hoy); err != nil {
		t.Fatal(err)
	}
	codigo, cuerpo := enviar(h, token, "GET", "/api/v1/pulso", "")
	if codigo != 200 || !strings.HasSuffix(cuerpo, `"con_movimientos":true,"categorias":[{"nombre":"Alimentación","gastado_centavos":1500000,"otras":false}]}`) {
		t.Errorf("con sesión: %d %s", codigo, cuerpo)
	}
	if codigo, cuerpo := enviar(h, "", "GET", "/api/v1/pulso", ""); codigo != 401 {
		t.Errorf("sin sesión: %d %s", codigo, cuerpo)
	}
}
