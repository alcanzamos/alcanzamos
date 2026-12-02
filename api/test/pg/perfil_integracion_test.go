//go:build integration

package pg_test

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/alcanzamos/alcanzamos/api/src/cuenta"
	"github.com/alcanzamos/alcanzamos/api/src/pg"
	"github.com/alcanzamos/alcanzamos/api/test/pgtest"
)

func TestPerfilDeDaElNombreYElCorreoDeLaPersonaPedida(t *testing.T) {
	pool := pgtest.Nueva(t)
	laura := adulta(t, pool, "Laura Ríos", "laura@ejemplo.test")
	pedro := adulta(t, pool, "Pedro Gómez", "pedro@ejemplo.test")
	repo := pg.NuevoPerfiles(pool)
	for persona, quiere := range map[string][2]string{laura: {"Laura Ríos", "laura@ejemplo.test"}, pedro: {"Pedro Gómez", "pedro@ejemplo.test"}} {
		p, err := repo.PerfilDe(context.Background(), persona)
		if err != nil || p.Nombre != quiere[0] || p.Correo == nil || *p.Correo != quiere[1] {
			t.Errorf("%s: %+v %v", quiere[0], p, err)
		}
	}
}

func TestPerfilDeDaCorreoNuloSinPerfilDeAdultoOSinCorreo(t *testing.T) {
	pool := pgtest.Nueva(t)
	tutora := adulta(t, pool, "Ana Ruiz", "ana@ejemplo.test")
	mateo := menor(t, pool, "Mateo", "mateo.uno", tutora)
	// El correo opcional del menor no es el de la cuenta: no se entrega.
	ejecutar(t, pool, `UPDATE perfil_menor SET correo_opcional = 'tutora.de.mateo@ejemplo.test' WHERE persona_id = $1::uuid`, mateo)
	var sara string
	enTransaccion(t, pool, func(tx pgx.Tx) {
		if err := tx.QueryRow(context.Background(), `INSERT INTO persona (nombre, etapa) VALUES ('Sara', 'adulta') RETURNING id::text`).Scan(&sara); err != nil {
			t.Fatal(err)
		}
		dentro(t, tx, `INSERT INTO perfil_adulto (persona_id, fecha_de_paso) VALUES ($1::uuid, current_date)`, sara)
	})
	repo := pg.NuevoPerfiles(pool)
	for nombre, persona := range map[string]string{"Mateo": mateo, "Sara": sara} {
		p, err := repo.PerfilDe(context.Background(), persona)
		if err != nil || p.Nombre != nombre || p.Correo != nil {
			t.Errorf("%s: %+v %v", nombre, p, err)
		}
	}
}

func TestPerfilDeUnaCuentaBorradaEsNoExiste(t *testing.T) {
	pool := pgtest.Nueva(t)
	if _, err := pg.NuevoPerfiles(pool).PerfilDe(context.Background(), "0192f3c4-0000-7000-8000-0000000000ee"); !errors.Is(err, cuenta.ErrNoExiste) {
		t.Errorf("error %v", err)
	}
}
