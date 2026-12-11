-- +goose Up
-- E13-MDD · migración de REFERENCIA (D-228, SC-E21-27, chat de inicio). La copia del repositorio del producto llega en el PR gemelo del monorepo y será idéntica (D-122).
-- Clave de idempotencia del guardado. El chat de Inicio propone un movimiento en un borrador que vive en el teléfono: el API genera el identificador del borrador en la respuesta del chat y el guardado lo recibe como clave. Guardar el mismo borrador dos veces (doble toque, reintento tras un corte) no duplica: queda una sola fila y el API responde la que ya estaba, sin error. No hay tabla de borradores: este es el único cambio de la base que trae el chat.
-- Dos columnas `clave_idempotencia uuid NULL`, una en `movimiento` y otra en `movimiento_recurrente` (un guardado con repetición de fecha futura no crea movimiento, y tampoco se duplica), sin valor por defecto: ninguna fila que ya existe cambia y todas quedan con la clave en nulo. La clave es nula en todo lo que no sale de un borrador (formulario sin borrador, fechas confirmadas de una repetición, aportes de metas, datos anteriores).
-- Una restricción única por persona en cada tabla, `UNIQUE (persona_id, clave_idempotencia)`, y no una sobre la clave sola: una clave repetida por otra persona nunca devuelve una fila ajena, porque para esa persona la clave no existe. En PostgreSQL los nulos no chocan entre sí, así que no hace falta una condición: las filas sin clave, o sin persona (lo compartido que dejó una cuenta borrada, D-053), no entran en la regla. La restricción crea su índice, que sirve también a la búsqueda previa del guardado: no se crea otro.
-- Agregar la restricción construye su índice sobre toda la tabla y la bloquea mientras dura. Todas las claves existentes son nulas, así que ninguna fila la viola y la migración no falla por datos.
-- Sin cambio de roles ni de permisos: las dos tablas ya son del API.
ALTER TABLE movimiento ADD COLUMN clave_idempotencia uuid;
ALTER TABLE movimiento ADD CONSTRAINT uq_movimiento_persona_clave_idempotencia UNIQUE (persona_id, clave_idempotencia);
COMMENT ON COLUMN movimiento.clave_idempotencia IS 'Identificador del borrador del que nació el movimiento: lo genera el API en la respuesta del chat y el guardado lo recibe como clave de idempotencia. Con `persona_id` es único (`uq_movimiento_persona_clave_idempotencia`): guardar el mismo borrador dos veces no crea otra fila y el API responde la ya guardada. Nulo en todo lo que no sale de un borrador (formulario sin borrador, fechas confirmadas de una repetición, aportes de metas, datos anteriores). Es un `uuid` aleatorio, sin contenido de la persona.';
ALTER TABLE movimiento_recurrente ADD COLUMN clave_idempotencia uuid;
ALTER TABLE movimiento_recurrente ADD CONSTRAINT uq_movimiento_recurrente_persona_clave_idempotencia UNIQUE (persona_id, clave_idempotencia);
COMMENT ON COLUMN movimiento_recurrente.clave_idempotencia IS 'Identificador del borrador del que nació la repetición: lo genera el API en la respuesta del chat y el guardado lo recibe como clave de idempotencia. Con `persona_id` es único (`uq_movimiento_recurrente_persona_clave_idempotencia`): guardar el mismo borrador dos veces no crea otra repetición y el API responde la ya guardada. Una repetición con fecha futura no crea movimiento, así que su clave vive aquí. Nulo en todo lo que no sale de un borrador. Es un `uuid` aleatorio, sin contenido de la persona.';

-- +goose Down
-- Quita las claves guardadas: los movimientos y las repeticiones se conservan y ningún otro dato cambia, pero un reintento de un guardado anterior a la baja ya no se reconocería y crearía otra fila.
ALTER TABLE movimiento_recurrente DROP CONSTRAINT IF EXISTS uq_movimiento_recurrente_persona_clave_idempotencia;
ALTER TABLE movimiento_recurrente DROP COLUMN IF EXISTS clave_idempotencia;
ALTER TABLE movimiento DROP CONSTRAINT IF EXISTS uq_movimiento_persona_clave_idempotencia;
ALTER TABLE movimiento DROP COLUMN IF EXISTS clave_idempotencia;
