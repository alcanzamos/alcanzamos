package pg

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/alcanzamos/alcanzamos/api/src/registro"
)

// Movimientos es la persistencia del formulario de registro (E13 `categoria`, `movimiento` y
// `movimiento_recurrente`): implementa registro.Repositorio.
type Movimientos struct{ pool *pgxpool.Pool }

// NuevoMovimientos crea el repositorio sobre un pool.
func NuevoMovimientos(pool *pgxpool.Pool) *Movimientos { return &Movimientos{pool: pool} }

// visible es la regla de qué categorías ve una persona, la misma para el catálogo y para guardar: una persona menor solo
// ve las aptas para menores (`apta_para_menores`, E09: «Bebidas alcohólicas y tabaco» queda oculta siempre); una adulta,
// todas; nadie ve las que ocultó. Espera `c` (categoria) y `p` (persona) en la consulta.
const visible = `(p.etapa = 'adulta' OR c.apta_para_menores)
		   AND NOT EXISTS (SELECT 1 FROM ocultamiento_categoria o WHERE o.persona_id = p.id AND o.categoria_id = c.id)`

// Categorias devuelve las categorías que la persona ve (regla `visible`), por tipo y id.
func (m *Movimientos) Categorias(ctx context.Context, persona string) ([]registro.Categoria, error) {
	filas, err := m.pool.Query(ctx,
		`SELECT c.id, c.nombre, c.general, c.tipo
		 FROM categoria c JOIN persona p ON p.id = $1::uuid
		 WHERE `+visible+`
		 ORDER BY c.tipo, c.id`, persona)
	if err != nil {
		return nil, fmt.Errorf("consultar las categorías: %w", err)
	}
	lista, err := pgx.CollectRows(filas, func(f pgx.CollectableRow) (registro.Categoria, error) {
		var c registro.Categoria
		return c, f.Scan(&c.ID, &c.Nombre, &c.General, &c.Tipo)
	})
	if err != nil {
		return nil, fmt.Errorf("leer las categorías: %w", err)
	}
	return lista, nil
}

// Guardar inserta en una transacción la repetición (si la hay) y el movimiento (si hay que guardarlo). El movimiento de
// una repetición queda enlazado a ella con `recurrente_id` y `fecha_programada = fecha`: es su fecha confirmada. La
// llave compuesta (categoría, tipo) de E13 rechaza una categoría de otro tipo; antes, una categoría que la persona no ve
// (regla `visible`, la del catálogo) da ErrCategoriaInvalida sin guardar nada.
//
// Con `g.Clave` (la clave de idempotencia, E13 `uq_movimiento_persona_clave_idempotencia` y
// `uq_movimiento_recurrente_persona_clave_idempotencia`) la deja en cada fila que crea. Lo primero que hace es tomar el candado
// consultivo de la transacción para (persona, clave) (`pg_advisory_xact_lock`): dos guardados de la misma persona con la misma
// clave se hacen uno detrás del otro, también entre las dos tablas (un movimiento solo y una repetición con fecha futura no
// comparten ninguna restricción única, así que solo el candado evita que queden los dos). Con el candado busca la clave, antes
// de revisar la categoría (que la persona pudo ocultar después del primer guardado), en `movimiento` y en
// `movimiento_recurrente`:
//   - si no está, guarda;
//   - si está y el contenido es el mismo (contenidoIgual), no escribe nada y devuelve los ids de lo que ya estaba con `Repetido`;
//   - si está con otro contenido, ErrClaveReutilizada y no escribe nada.
//
// Los INSERT siguen con `ON CONFLICT (persona_id, clave_idempotencia) DO NOTHING`: es la red de la restricción única por si un
// guardado llega sin pasar por el candado. Si un INSERT no devuelve fila, otro guardado con la misma clave ya confirmó; se
// descarta esta transacción (no deja nada a medias, tampoco la repetición ya insertada) y se compara con lo que guardó el otro,
// con una lectura nueva. Otra persona con la misma clave no choca: la restricción y el candado son por persona.
func (m *Movimientos) Guardar(ctx context.Context, g registro.Guardado, ahora time.Time) (registro.Creados, error) {
	var creados registro.Creados
	tx, err := m.pool.Begin(ctx)
	if err != nil {
		return creados, fmt.Errorf("abrir la transacción: %w", err)
	}
	defer tx.Rollback(ctx)

	var clave any // nulo sin clave: en PostgreSQL los nulos no chocan
	if g.Clave != "" {
		clave = g.Clave
		if _, err := tx.Exec(ctx, candadoDeLaClave, g.Persona, g.Clave); err != nil {
			return registro.Creados{}, fmt.Errorf("tomar el candado de la clave: %w", err)
		}
		if previo, ok, err := buscarPorClave(ctx, tx, g); err != nil {
			return registro.Creados{}, err
		} else if ok {
			return previo, nil
		}
	}

	// Si la persona no existe (la cuenta se borró entre la sesión y este pedido) no es un problema de la categoría: se
	// sigue y la llave de `persona` lo rechaza como un fallo, no como un error de validación.
	var existe, puedeVerla bool
	if err := tx.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM persona WHERE id = $1::uuid),
		        EXISTS (SELECT 1 FROM categoria c JOIN persona p ON p.id = $1::uuid WHERE c.id = $2 AND `+visible+`)`,
		g.Persona, g.CategoriaID).Scan(&existe, &puedeVerla); err != nil {
		return registro.Creados{}, fmt.Errorf("revisar la categoría: %w", err)
	}
	if existe && !puedeVerla {
		return registro.Creados{}, registro.ErrCategoriaInvalida
	}

	var recurrente *string
	if g.Periodicidad != "" {
		if err := tx.QueryRow(ctx,
			`INSERT INTO movimiento_recurrente (persona_id, tipo, categoria_id, periodicidad, monto_habitual, medio, inicio, creado_en, clave_idempotencia)
			 VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::uuid)
			 ON CONFLICT (persona_id, clave_idempotencia) DO NOTHING RETURNING id::text`,
			g.Persona, g.Tipo, g.CategoriaID, string(g.Periodicidad), g.Monto, g.Medio, g.Fecha, ahora, clave).Scan(&creados.RecurrenteID); errors.Is(err, pgx.ErrNoRows) {
			return m.ganoOtroGuardado(ctx, tx, g)
		} else if err != nil {
			return registro.Creados{}, errorDeGuardar("guardar la repetición", err)
		}
		recurrente = &creados.RecurrenteID
	}
	if g.ConMovimiento {
		var programada *time.Time
		if recurrente != nil {
			programada = &g.Fecha
		}
		if err := tx.QueryRow(ctx,
			`INSERT INTO movimiento (persona_id, tipo, monto, fecha, medio, descripcion, categoria_id, recurrente_id, fecha_programada, creado_en, clave_idempotencia)
			 VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8::uuid, $9, $10, $11::uuid)
			 ON CONFLICT (persona_id, clave_idempotencia) DO NOTHING RETURNING id::text`,
			g.Persona, g.Tipo, g.Monto, g.Fecha, g.Medio, g.Descripcion, g.CategoriaID, recurrente, programada, ahora, clave).Scan(&creados.MovimientoID); errors.Is(err, pgx.ErrNoRows) {
			return m.ganoOtroGuardado(ctx, tx, g)
		} else if err != nil {
			return registro.Creados{}, errorDeGuardar("guardar el movimiento", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return registro.Creados{}, fmt.Errorf("confirmar la transacción: %w", err)
	}
	return creados, nil
}

// candadoDeLaClave toma, hasta el final de la transacción, el candado consultivo de (persona, clave). La clave del candado es el
// hash de 64 bits del texto «persona|clave» con los dos uuid en su forma canónica; dos claves distintas pueden compartir hash
// (casi imposible) y entonces solo se esperan sin necesidad: nunca se mezclan, porque la búsqueda es por persona y clave.
const candadoDeLaClave = `SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text || '|' || $2::uuid::text, 0))`

// lector es lo que comparten una transacción y el pool para leer una fila.
type lector interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// movimientoGuardado y repeticionGuardada son las filas que la persona ya guardó con una clave.
type movimientoGuardado struct {
	id          string
	recurrente  *string
	tipo, medio string
	monto       int64
	fecha       time.Time
	descripcion *string
	categoria   *int
	programada  *time.Time
}

type repeticionGuardada struct {
	id, tipo, medio, periodicidad string
	monto                         int64
	categoria                     int
	inicio                        time.Time
}

// buscarPorClave busca lo que la persona ya guardó con `g.Clave`, en `movimiento` y en `movimiento_recurrente` (se leen las dos:
// el movimiento solo y la repetición con fecha futura viven en tablas distintas). No hay nada: (cero, false, nil). Hay algo del
// mismo contenido (contenidoIgual): sus ids con Repetido. Hay algo de otro contenido: ErrClaveReutilizada.
func buscarPorClave(ctx context.Context, l lector, g registro.Guardado) (registro.Creados, bool, error) {
	var mov *movimientoGuardado
	var f movimientoGuardado
	err := l.QueryRow(ctx,
		`SELECT id::text, recurrente_id::text, tipo, monto, fecha, medio, descripcion, categoria_id, fecha_programada
		 FROM movimiento WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`,
		g.Persona, g.Clave).Scan(&f.id, &f.recurrente, &f.tipo, &f.monto, &f.fecha, &f.medio, &f.descripcion, &f.categoria, &f.programada)
	switch {
	case err == nil:
		mov = &f
	case !errors.Is(err, pgx.ErrNoRows):
		return registro.Creados{}, false, fmt.Errorf("buscar la clave en los movimientos: %w", err)
	}
	var rec *repeticionGuardada
	var r repeticionGuardada
	err = l.QueryRow(ctx,
		`SELECT id::text, tipo, categoria_id, periodicidad, monto_habitual, medio, inicio
		 FROM movimiento_recurrente WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`,
		g.Persona, g.Clave).Scan(&r.id, &r.tipo, &r.categoria, &r.periodicidad, &r.monto, &r.medio, &r.inicio)
	switch {
	case err == nil:
		rec = &r
	case !errors.Is(err, pgx.ErrNoRows):
		return registro.Creados{}, false, fmt.Errorf("buscar la clave en las repeticiones: %w", err)
	}
	if mov == nil && rec == nil {
		return registro.Creados{}, false, nil
	}
	if !contenidoIgual(g, mov, rec) {
		return registro.Creados{}, false, registro.ErrClaveReutilizada
	}
	c := registro.Creados{Repetido: true}
	if mov != nil {
		c.MovimientoID = mov.id
	}
	if rec != nil {
		c.RecurrenteID = rec.id
	}
	return c, true, nil
}

// contenidoIgual dice si lo guardado con la clave es lo mismo que pide `g` (el pedido ya validado y normalizado: la descripción
// recortada y nula si queda vacía, la clave en minúscula). Es el mismo contenido si:
//   - sin repetición: hay un movimiento y no hay repetición con la clave; el movimiento no está enlazado a una repetición; y
//     tipo, monto, fecha, categoría, medio y descripción (nula igual a nula) son iguales;
//   - con repetición: hay una repetición con la misma periodicidad, y el mismo tipo, monto (habitual), categoría, medio e
//     inicio (la fecha del pedido); y el movimiento, si lo hay, es el de la fecha del pedido (enlazado a esa repetición, con
//     tipo, monto, fecha, categoría, medio y descripción iguales). Sin movimiento es el mismo guardado si `g` no trae
//     movimiento (repetición con fecha futura) o si el movimiento ya se borró, o si la fecha futura ya llegó cuando se repite el
//     pedido (`g.ConMovimiento` hoy, y entonces lo guardado fue solo la repetición): lo guardado manda. Un movimiento que existe
//     cuando `g` no trae movimiento (el pedido era de fecha futura) es otro contenido.
//
// La descripción de una repetición con fecha futura no se guarda en ninguna parte (la repetición no tiene descripción), así que
// ahí no se compara. Los días se comparan como fechas de calendario, no como instantes.
func contenidoIgual(g registro.Guardado, mov *movimientoGuardado, rec *repeticionGuardada) bool {
	const formato = "2006-01-02"
	descripcion := func(d *string) string {
		if d == nil {
			return ""
		}
		return *d
	}
	delMovimiento := func(m *movimientoGuardado) bool {
		return m.tipo == g.Tipo && m.monto == g.Monto && m.fecha.Format(formato) == g.Fecha.Format(formato) && m.medio == g.Medio &&
			m.categoria != nil && *m.categoria == g.CategoriaID && descripcion(m.descripcion) == descripcion(g.Descripcion)
	}
	if g.Periodicidad == "" {
		return rec == nil && mov != nil && mov.recurrente == nil && delMovimiento(mov)
	}
	if rec == nil || rec.periodicidad != string(g.Periodicidad) || rec.tipo != g.Tipo || rec.monto != g.Monto ||
		rec.categoria != g.CategoriaID || rec.medio != g.Medio || rec.inicio.Format(formato) != g.Fecha.Format(formato) {
		return false
	}
	if mov == nil {
		return true
	}
	return g.ConMovimiento && mov.recurrente != nil && *mov.recurrente == rec.id && delMovimiento(mov) &&
		mov.programada != nil && mov.programada.Format(formato) == g.Fecha.Format(formato)
}

// ganoOtroGuardado es la salida de un INSERT con `ON CONFLICT DO NOTHING` que no devolvió fila: otro guardado de la misma
// persona con la misma clave ya confirmó. Descarta esta transacción y lee lo que el otro guardó, con una lectura nueva (la
// de esta transacción vería su propia repetición, que se descarta). Si ya no está (la persona lo borró en ese instante) es un
// conflicto reintentable.
func (m *Movimientos) ganoOtroGuardado(ctx context.Context, tx pgx.Tx, g registro.Guardado) (registro.Creados, error) {
	if err := tx.Rollback(ctx); err != nil {
		return registro.Creados{}, fmt.Errorf("descartar el guardado repetido: %w", err)
	}
	previo, ok, err := buscarPorClave(ctx, m.pool, g)
	switch {
	case err != nil:
		return registro.Creados{}, err
	case !ok:
		return registro.Creados{}, registro.ErrConflictoConcurrente
	}
	return previo, nil
}

// errorDeGuardar traduce la violación de la llave (categoría, tipo) a ErrCategoriaInvalida y la de la llave de `persona`
// (la cuenta se borró mientras se guardaba) a ErrSinCuenta.
func errorDeGuardar(que string, err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23503" &&
		(pgErr.ConstraintName == "fk_movimiento_persona_id" || pgErr.ConstraintName == "fk_movimiento_recurrente_persona_id") {
		return registro.ErrSinCuenta
	}
	if errors.As(err, &pgErr) && pgErr.Code == "23503" &&
		(pgErr.ConstraintName == "fk_movimiento_categoria_tipo" || pgErr.ConstraintName == "fk_recurrente_categoria_tipo") {
		return registro.ErrCategoriaInvalida
	}
	return fmt.Errorf("%s: %w", que, err)
}
