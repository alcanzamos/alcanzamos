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
// `uq_movimiento_recurrente_persona_clave_idempotencia`) la deja en cada fila que crea. Si la misma persona ya la guardó
// no escribe nada: busca primero (antes de revisar la categoría, que la persona pudo ocultar después del primer guardado)
// en `movimiento` y, si no está, en `movimiento_recurrente`, y devuelve sus ids con `Repetido`. Si no está, inserta con
// `ON CONFLICT (persona_id, clave_idempotencia) DO NOTHING`: si el INSERT no devuelve fila, otro guardado con la misma clave
// ganó la carrera; se descarta esta transacción (no deja nada a medias, tampoco la repetición ya insertada) y se lee lo que
// guardó el otro. La restricción única es la que protege del doble toque simultáneo; la búsqueda previa solo evita escribir
// de más. Otra persona con la misma clave no choca: la restricción es por persona.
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
		if previo, ok, err := buscarPorClave(ctx, tx, g.Persona, g.Clave); err != nil {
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

// lector es lo que comparten una transacción y el pool para leer una fila.
type lector interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// buscarPorClave busca lo que la persona ya guardó con la clave: primero el movimiento (con la repetición a la que está
// enlazado, si la tiene) y, si no hay, la repetición sola (una repetición con fecha futura no crea movimiento).
func buscarPorClave(ctx context.Context, l lector, persona, clave string) (registro.Creados, bool, error) {
	var movimiento, recurrente *string
	err := l.QueryRow(ctx,
		`SELECT id::text, recurrente_id::text FROM movimiento WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`,
		persona, clave).Scan(&movimiento, &recurrente)
	if err == nil {
		c := registro.Creados{MovimientoID: *movimiento, Repetido: true}
		if recurrente != nil {
			c.RecurrenteID = *recurrente
		}
		return c, true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return registro.Creados{}, false, fmt.Errorf("buscar la clave en los movimientos: %w", err)
	}
	var id string
	err = l.QueryRow(ctx,
		`SELECT id::text FROM movimiento_recurrente WHERE persona_id = $1::uuid AND clave_idempotencia = $2::uuid`,
		persona, clave).Scan(&id)
	switch {
	case err == nil:
		return registro.Creados{RecurrenteID: id, Repetido: true}, true, nil
	case errors.Is(err, pgx.ErrNoRows):
		return registro.Creados{}, false, nil
	}
	return registro.Creados{}, false, fmt.Errorf("buscar la clave en las repeticiones: %w", err)
}

// ganoOtroGuardado es la salida de un INSERT con `ON CONFLICT DO NOTHING` que no devolvió fila: otro guardado de la misma
// persona con la misma clave ya confirmó. Descarta esta transacción y lee lo que el otro guardó, con una lectura nueva (la
// de esta transacción vería su propia repetición, que se descarta). Si ya no está (la persona lo borró en ese instante) es un
// conflicto reintentable.
func (m *Movimientos) ganoOtroGuardado(ctx context.Context, tx pgx.Tx, g registro.Guardado) (registro.Creados, error) {
	if err := tx.Rollback(ctx); err != nil {
		return registro.Creados{}, fmt.Errorf("descartar el guardado repetido: %w", err)
	}
	previo, ok, err := buscarPorClave(ctx, m.pool, g.Persona, g.Clave)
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
