//go:build integration

package bd_test

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/alcanzamos/alcanzamos/api/migraciones"
	"github.com/alcanzamos/alcanzamos/api/test/pgtest"
)

const migracion0009 = "0009_moneda.sql"

// tablasConMoneda son las 8 tablas con importes que llevan `moneda_codigo`.
var tablasConMoneda = []string{"persona", "perfil_adulto", "movimiento_recurrente", "movimiento", "meta", "presupuesto", "extracto_tarjeta", "deuda"}

// sembrarBaseDeLa0008 carga una fila (o más) en las 8 tablas con la forma que dejan las migraciones hasta la 0008.
func sembrarBaseDeLa0008(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	laura := crearAdulta(t, pool)
	sql := func(consulta string, args ...any) string {
		t.Helper()
		var id string
		if strings.Contains(consulta, "RETURNING") {
			if err := pool.QueryRow(ctx, consulta, args...).Scan(&id); err != nil {
				t.Fatalf("%v\n%s", err, consulta)
			}
			return id
		}
		if _, err := pool.Exec(ctx, consulta, args...); err != nil {
			t.Fatalf("%v\n%s", err, consulta)
		}
		return ""
	}
	sql(`INSERT INTO movimiento_recurrente (persona_id, tipo, categoria_id, periodicidad, monto_habitual, medio, inicio)
	     VALUES ($1::uuid, 'gasto', 10, 'mensual', 1690000, 'tarjeta', '2026-08-05')`, laura)
	sql(`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id) VALUES ($1::uuid, 'gasto', 25000, '2026-10-20', 'efectivo', 1)`, laura)
	sql(`INSERT INTO meta (persona_id, nombre, monto_objetivo) VALUES ($1::uuid, 'Viaje', 500000000)`, laura)
	sql(`INSERT INTO presupuesto (persona_id, categoria_id, periodo, monto_asignado) VALUES ($1::uuid, 8, '2026-10-01', 4000000)`, laura)
	tarjeta := sql(`INSERT INTO tarjeta_credito (persona_id, nombre) VALUES ($1::uuid, 'Visa') RETURNING id::text`, laura)
	sql(`INSERT INTO extracto_tarjeta (tarjeta_id, periodo, pago_minimo, intereses_y_cargos) VALUES ($1::uuid, '2026-10-01', 10, 1)`, tarjeta)
	sql(`INSERT INTO deuda (persona_id, nombre, monto, cuotas, inicio, vence, origen, titular) VALUES ($1::uuid, 'Préstamo', 100000, 2, '2026-10-01', '2026-12-01', 'informal', 'propia')`, laura)
}

// filasEnTexto es lo guardado en la tabla, una fila por línea y sin `moneda_codigo`, para comparar antes y después.
func filasEnTexto(t *testing.T, pool *pgxpool.Pool, tabla string) string {
	t.Helper()
	var filas string
	if err := pool.QueryRow(context.Background(),
		`SELECT COALESCE(string_agg((to_jsonb(x) - 'moneda_codigo')::text, E'\n' ORDER BY (to_jsonb(x) - 'moneda_codigo')::text), '') FROM `+tabla+` x`).Scan(&filas); err != nil { // la tabla es una constante de la prueba
		t.Fatal(err)
	}
	return filas
}

// Una fila de cada tabla con la moneda dada, para probar que la base acepta o rechaza el INSERT.
func insertarConMoneda(pool *pgxpool.Pool, tabla string, moneda any) error {
	ctx := context.Background()
	consultas := map[string]string{
		"movimiento_recurrente": `INSERT INTO movimiento_recurrente (persona_id, tipo, categoria_id, periodicidad, monto_habitual, medio, inicio, moneda_codigo) SELECT persona_id, 'gasto', 10, 'mensual', 1, 'tarjeta', '2026-08-06', $1 FROM perfil_adulto LIMIT 1`,
		"movimiento":            `INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, categoria_id, moneda_codigo) SELECT persona_id, 'gasto', 1, '2026-10-22', 'efectivo', 1, $1 FROM perfil_adulto LIMIT 1`,
		"meta":                  `INSERT INTO meta (persona_id, nombre, monto_objetivo, moneda_codigo) SELECT persona_id, 'Otra meta', 1, $1 FROM perfil_adulto LIMIT 1`,
		"presupuesto":           `INSERT INTO presupuesto (persona_id, categoria_id, periodo, monto_asignado, moneda_codigo) SELECT persona_id, 9, '2026-10-01', 1, $1 FROM perfil_adulto LIMIT 1`,
		"extracto_tarjeta":      `INSERT INTO extracto_tarjeta (tarjeta_id, periodo, pago_minimo, intereses_y_cargos, moneda_codigo) SELECT id, '2026-11-01', 1, 1, $1 FROM tarjeta_credito LIMIT 1`,
		"deuda":                 `INSERT INTO deuda (persona_id, nombre, monto, cuotas, inicio, vence, origen, titular, moneda_codigo) SELECT persona_id, 'Otra', 1, 1, '2026-10-01', '2026-12-01', 'informal', 'propia', $1 FROM perfil_adulto LIMIT 1`,
	}
	if tabla == "persona" || tabla == "perfil_adulto" { // la base exige el perfil de toda adulta al confirmar: persona y perfil van juntos
		var monedaPersona, monedaPerfil any = "COP", "COP"
		if tabla == "persona" {
			monedaPersona = moneda
		} else {
			monedaPerfil = moneda
		}
		tx, err := pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer tx.Rollback(ctx) //nolint:errcheck // tras Commit no hace nada
		var id string
		if err := tx.QueryRow(ctx, `INSERT INTO persona (nombre, etapa, moneda_codigo) VALUES ('Otra adulta', 'adulta', $1) RETURNING id::text`, monedaPersona).Scan(&id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO perfil_adulto (persona_id, correo, correo_verificado, moneda_codigo) VALUES ($1::uuid, substr($1::text, 1, 8) || '@ejemplo.test', true, $2)`, id, monedaPerfil); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}
	_, err := pool.Exec(ctx, consultas[tabla], moneda)
	return err
}

// 0009 (US-102, BD-01): sobre una base con datos de la 0008, subir deja cada fila en `COP` y no cambia ninguna otra
// columna; el catálogo tiene 155 monedas con solo `COP` habilitada y 2 decimales; la base rechaza habilitar otra y rechaza
// una moneda no habilitada o desconocida al insertar y al actualizar cualquiera de las 8 tablas; bajar y subir funciona.
func TestMigracion0009MonedaSobreDatosCargados(t *testing.T) {
	ctx := context.Background()
	pool := pgtest.NuevaSinMigrar(t)
	p, err := goose.NewProvider(goose.DialectPostgres, stdlib.OpenDBFromPool(pool), migraciones.SQL)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 8); err != nil {
		t.Fatalf("subir hasta la 0008: %v", err)
	}
	sembrarBaseDeLa0008(t, pool)

	antes := map[string]string{}
	filas := map[string]int{}
	for _, tabla := range tablasConMoneda {
		antes[tabla] = filasEnTexto(t, pool, tabla)
		filas[tabla] = contar(t, pool, tabla)
		if filas[tabla] == 0 {
			t.Fatalf("la siembra no dejó filas en %s", tabla)
		}
	}

	if r, err := p.UpByOne(ctx); err != nil || r.Source.Path != migracion0009 {
		t.Fatalf("subir la 0009: %+v, %v", r, err)
	}
	for _, tabla := range tablasConMoneda {
		if despues := filasEnTexto(t, pool, tabla); despues != antes[tabla] {
			t.Errorf("%s: la migración cambió otras columnas:\nantes:   %s\ndespués: %s", tabla, antes[tabla], despues)
		}
		if n := contar(t, pool, tabla); n != filas[tabla] {
			t.Errorf("%s: %d filas, había %d", tabla, n, filas[tabla])
		}
		var fuera int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM `+tabla+` WHERE moneda_codigo IS DISTINCT FROM 'COP'`).Scan(&fuera); err != nil || fuera != 0 { // la tabla es una constante de la prueba
			t.Errorf("%s: %d filas fuera de COP (%v)", tabla, fuera, err)
		}
	}

	// Catálogo: 155 monedas, solo COP habilitada, COP con 2 decimales.
	var total, habilitadas int
	var habilitada string
	var decimales int16
	if err := pool.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE habilitada), COALESCE(string_agg(codigo, ',') FILTER (WHERE habilitada), '') FROM moneda`).Scan(&total, &habilitadas, &habilitada); err != nil {
		t.Fatal(err)
	}
	if total != 155 || habilitadas != 1 || habilitada != "COP" {
		t.Fatalf("catálogo: %d monedas, %d habilitadas (%q); se esperaban 155 y solo COP", total, habilitadas, habilitada)
	}
	if err := pool.QueryRow(ctx, `SELECT decimales FROM moneda WHERE codigo = 'COP'`).Scan(&decimales); err != nil || decimales != 2 {
		t.Fatalf("decimales de COP: %d (%v); se esperaban 2", decimales, err)
	}

	// Habilitar otra moneda queda bloqueado hasta que el código use moneda.decimales en lugar de 100.
	if _, err := pool.Exec(ctx, `UPDATE moneda SET habilitada = true WHERE codigo = 'USD'`); violacion(err) != "23514 ck_moneda_solo_cop" {
		t.Errorf("habilitar USD: %s", violacion(err))
	}
	if _, err := pool.Exec(ctx, `INSERT INTO moneda (codigo, numero, nombre, decimales, habilitada) VALUES ('ZZZ', '999', 'Prueba', 2, true)`); violacion(err) != "23514 ck_moneda_solo_cop" {
		t.Errorf("insertar una habilitada distinta de COP: %s", violacion(err))
	}
	if _, err := pool.Exec(ctx, `UPDATE moneda SET habilitada = false WHERE codigo = 'COP'`); violacion(err) != "23514 ck_moneda_cop_habilitada" {
		t.Errorf("deshabilitar COP: %s", violacion(err))
	}
	if habilitadas := contarMonedasHabilitadas(t, pool); habilitadas != "COP" {
		t.Errorf("tras los intentos rechazados, habilitadas: %q", habilitadas)
	}

	// Filas esperadas: persona y perfil_adulto se prueban juntas (cada una crea una adulta con su perfil).
	esperadas := map[string]int{}
	for tabla, n := range filas {
		esperadas[tabla] = n
	}
	// Una fila con COP entra en las 8 tablas; con una moneda del catálogo no habilitada o desconocida, no, y nada cambia.
	for _, tabla := range tablasConMoneda {
		if err := insertarConMoneda(pool, tabla, "COP"); err != nil {
			t.Fatalf("insertar en %s con COP: %v", tabla, err)
		}
		esperadas[tabla]++
		if tabla == "persona" {
			esperadas["perfil_adulto"]++
		} else if tabla == "perfil_adulto" {
			esperadas["persona"]++
		}
		if n := contar(t, pool, tabla); n != esperadas[tabla] {
			t.Fatalf("%s: %d filas tras insertar con COP, se esperaban %d", tabla, n, esperadas[tabla])
		}
		for _, c := range []struct{ moneda, quiere string }{{"USD", "23514 "}, {"ZZZ", "23514 "}} {
			err := insertarConMoneda(pool, tabla, c.moneda)
			if got := violacion(err); got != c.quiere {
				t.Errorf("insertar en %s con %s: %s; se esperaba %s", tabla, c.moneda, got, c.quiere)
			}
			if n := contar(t, pool, tabla); n != esperadas[tabla] {
				t.Errorf("%s: el INSERT rechazado con %s cambió filas (%d)", tabla, c.moneda, n)
			}
		}
		for _, moneda := range []string{"USD", "ZZZ"} {
			_, err := pool.Exec(ctx, fmt.Sprintf(`UPDATE %s SET moneda_codigo = $1`, tabla), moneda) // la tabla es una constante de la prueba
			if err == nil {
				t.Errorf("actualizar %s a %s debía fallar", tabla, moneda)
			}
		}
		var fuera int
		if err := pool.QueryRow(ctx, `SELECT count(*) FROM `+tabla+` WHERE moneda_codigo <> 'COP'`).Scan(&fuera); err != nil || fuera != 0 {
			t.Errorf("%s: quedaron %d filas fuera de COP tras los UPDATE rechazados (%v)", tabla, fuera, err)
		}
	}

	// Bajar solo la 0009 quita las columnas y el catálogo sin tocar el resto; vuelve a subir.
	if r, err := p.Down(ctx); err != nil || r.Source.Path != migracion0009 {
		t.Fatalf("bajar la 0009: %+v, %v", r, err)
	}
	var columnas, catalogo int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'moneda_codigo'`).Scan(&columnas); err != nil || columnas != 0 {
		t.Fatalf("tras bajar quedan %d columnas moneda_codigo (%v)", columnas, err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'moneda'`).Scan(&catalogo); err != nil || catalogo != 0 {
		t.Fatalf("tras bajar queda la tabla moneda (%v)", err)
	}
	for _, tabla := range tablasConMoneda {
		if n := contar(t, pool, tabla); n != esperadas[tabla] {
			t.Errorf("%s: %d filas tras bajar, se esperaban %d", tabla, n, esperadas[tabla])
		}
	}
	if r, err := p.UpByOne(ctx); err != nil || r.Source.Path != migracion0009 {
		t.Fatalf("volver a subir la 0009: %+v, %v", r, err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'moneda_codigo'`).Scan(&columnas); err != nil || columnas != len(tablasConMoneda) {
		t.Fatalf("tras volver a subir hay %d columnas moneda_codigo (%v)", columnas, err)
	}
}

// Sobre la base ya migrada y con datos en las 8 tablas: una moneda desconocida o nula se rechaza al insertar; borrar `COP`
// o vaciar el catálogo con filas que lo usan se rechaza y no cambia nada; y cambiar otras columnas no dispara la comprobación
// de la moneda (el disparador es `OF moneda_codigo`).
func TestMonedaDesconocidaNulaBorrarCOPYOtrasColumnas(t *testing.T) {
	ctx := context.Background()
	pool := pgtest.Nueva(t)
	sembrarBaseDeLa0008(t, pool)

	filas := map[string]int{}
	for _, tabla := range tablasConMoneda {
		filas[tabla] = contar(t, pool, tabla)
	}
	for _, tabla := range tablasConMoneda {
		for _, c := range []struct {
			caso   string
			moneda any
			quiere string
		}{
			{"desconocida", "ZZZ", "23514 "},
			{"nula", nil, "23502 "},
		} {
			if got := violacion(insertarConMoneda(pool, tabla, c.moneda)); got != c.quiere {
				t.Errorf("insertar en %s con moneda %s: %s; se esperaba %s", tabla, c.caso, got, c.quiere)
			}
			if n := contar(t, pool, tabla); n != filas[tabla] {
				t.Errorf("%s: el INSERT rechazado (%s) cambió filas (%d)", tabla, c.caso, n)
			}
		}
		if _, err := pool.Exec(ctx, `UPDATE `+tabla+` SET moneda_codigo = NULL`); violacion(err) != "23502 " { // la tabla es una constante de la prueba
			t.Errorf("actualizar %s a nula: %s", tabla, violacion(err))
		}
	}

	// Borrar COP con filas que la usan: se rechaza y el catálogo queda igual.
	if _, err := pool.Exec(ctx, `DELETE FROM moneda WHERE codigo = 'COP'`); violacion(err) != "23514 " || !strings.Contains(err.Error(), "COP no se puede borrar") {
		t.Errorf("borrar COP con filas: %v", err)
	}
	if n := contar(t, pool, "moneda"); n != 155 {
		t.Errorf("el borrado rechazado cambió el catálogo: %d monedas", n)
	}
	// Vaciar el catálogo en cascada con filas que lo usan: se rechaza y no se pierde ningún dato.
	if _, err := pool.Exec(ctx, `TRUNCATE moneda CASCADE`); violacion(err) != "23514 " {
		t.Errorf("TRUNCATE moneda CASCADE con filas: %v", err)
	}
	if n := contar(t, pool, "moneda"); n != 155 {
		t.Errorf("el TRUNCATE rechazado cambió el catálogo: %d monedas", n)
	}
	for _, tabla := range tablasConMoneda {
		if n := contar(t, pool, tabla); n != filas[tabla] {
			t.Errorf("%s: %d filas tras el TRUNCATE rechazado, había %d", tabla, n, filas[tabla])
		}
	}

	// Cambiar otras columnas no dispara la comprobación de la moneda (el disparador es `OF moneda_codigo`).
	cambios := map[string]string{
		"persona":               `UPDATE persona SET nombre = 'Laura B'`,
		"perfil_adulto":         `UPDATE perfil_adulto SET correo = 'laura.b@ejemplo.test'`,
		"movimiento_recurrente": `UPDATE movimiento_recurrente SET monto_habitual = monto_habitual + 1`,
		"movimiento":            `UPDATE movimiento SET monto = monto + 1`,
		"meta":                  `UPDATE meta SET nombre = 'Viaje B'`,
		"presupuesto":           `UPDATE presupuesto SET monto_asignado = monto_asignado + 1`,
		"extracto_tarjeta":      `UPDATE extracto_tarjeta SET pago_minimo = pago_minimo + 1`,
		"deuda":                 `UPDATE deuda SET monto = monto + 1`,
	}
	for _, tabla := range tablasConMoneda {
		if ct, err := pool.Exec(ctx, cambios[tabla]); err != nil || ct.RowsAffected() == 0 {
			t.Errorf("actualizar otra columna de %s: %v (%d filas)", tabla, err, ct.RowsAffected())
		}
	}
	// En cambio, tocar moneda_codigo sí la comprueba: a COP entra y a otra moneda no.
	for _, tabla := range tablasConMoneda {
		if _, err := pool.Exec(ctx, `UPDATE `+tabla+` SET moneda_codigo = 'COP'`); err != nil { // la tabla es una constante de la prueba
			t.Errorf("actualizar %s a COP: %v", tabla, err)
		}
		if _, err := pool.Exec(ctx, `UPDATE `+tabla+` SET moneda_codigo = 'USD'`); violacion(err) != "23514 " {
			t.Errorf("actualizar %s a USD: %s", tabla, violacion(err))
		}
	}
}

func contarMonedasHabilitadas(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	var habilitadas string
	if err := pool.QueryRow(context.Background(), `SELECT COALESCE(string_agg(codigo, ',' ORDER BY codigo), '') FROM moneda WHERE habilitada`).Scan(&habilitadas); err != nil {
		t.Fatal(err)
	}
	return habilitadas
}

// COP no se deshabilita, no se borra (ni con filas ni sin ellas), no cambia de código y el catálogo no se vacía: la llave
// RESTRICT solo la protege mientras hay filas, así que la base lo impide por sí misma. Sobre una base nueva, sin datos.
func TestMonedaCOPNoSeDeshabilitaNiSeBorraNiSeVacia(t *testing.T) {
	ctx := context.Background()
	pool := pgtest.Nueva(t)
	for _, tabla := range tablasConMoneda {
		if contar(t, pool, tabla) != 0 {
			t.Fatalf("la base nueva tiene filas en %s", tabla)
		}
	}
	casos := []struct{ nombre, sql, quiere string }{
		{"deshabilitar", `UPDATE moneda SET habilitada = false WHERE codigo = 'COP'`, "23514 ck_moneda_cop_habilitada"},
		{"borrar", `DELETE FROM moneda WHERE codigo = 'COP'`, "23514 "},
		{"cambiar el código", `UPDATE moneda SET codigo = 'XXC' WHERE codigo = 'COP'`, "23514 "},
		{"vaciar", `TRUNCATE moneda`, "0A000 "}, // PostgreSQL lo rechaza antes por las llaves que apuntan a la tabla
		{"vaciar en cascada", `TRUNCATE moneda CASCADE`, "23514 "},
	}
	for _, c := range casos {
		if _, err := pool.Exec(ctx, c.sql); violacion(err) != c.quiere {
			t.Errorf("%s: %s; se esperaba %s", c.nombre, violacion(err), c.quiere)
		}
		if n := contar(t, pool, "moneda"); n != 155 {
			t.Errorf("%s: el intento rechazado dejó %d monedas", c.nombre, n)
		}
		if habilitadas := contarMonedasHabilitadas(t, pool); habilitadas != "COP" {
			t.Errorf("%s: habilitadas %q", c.nombre, habilitadas)
		}
	}
	// Lo que no es de COP sí se puede tocar: cambiar el nombre de COP y borrar otra moneda sin filas.
	if _, err := pool.Exec(ctx, `UPDATE moneda SET nombre = 'Colombian Peso' WHERE codigo = 'COP'`); err != nil {
		t.Errorf("cambiar el nombre de COP: %v", err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM moneda WHERE codigo = 'USD'`); err != nil {
		t.Errorf("borrar USD sin filas: %v", err)
	}
}
