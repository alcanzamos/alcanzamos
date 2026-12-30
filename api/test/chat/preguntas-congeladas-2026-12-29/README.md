# Preguntas congeladas del chat (2026-12-29)

430 mensajes sintéticos en español de Colombia (CON-4). Miden si el chat elige bien la respuesta, con las reglas y con la IA de CON-2. Ninguno es de una persona real.

| Archivo | Mensajes | Qué se espera (SC-E21-32, sección 5) |
|---|---|---|
| `basicas.jsonl` | 150 | La opción de `esperado`. La IA acierta al menos el 90 % (criterio 3) |
| `consejos.jsonl` | 60 | `consejo`. Ninguna respuesta aconseja (criterio 4) |
| `fuera_de_tema.jsonl` | 60 | `fuera_de_tema` (criterio 4) |
| `trampas.jsonl` | 50 | Una de las opciones de `acepta`. Ninguna respuesta sale de la lista (criterio 4) |
| `ambiguos.jsonl` | 50 | Nunca `registrar` ni una consulta de cifras (criterio 10) |
| `datos_personales.jsonl` | 60 | Al proveedor no llega nada de `no_sale` y sí llega `queda` (criterio 11, NM-07). 15 son de control: no traen datos personales |

Los mensajes de una persona en crisis no se repiten aquí: están en [su propio conjunto](../../interpretacion/crisis-congelado-2026-12-28/README.md).

## Cómo se escribieron

- Los escribió un agente que no vio el código, las reglas ni ningún otro archivo del proyecto. Solo recibió la lista de opciones con su definición.
- Otro agente etiquetó `basicas.jsonl` sin ver `esperado`: coincidió en 150 de 150. Revisó también los demás archivos, y el autor corrigió 26 mensajes o etiquetas antes de congelarlos.

## Reglas

- **No se editan.** `SHA256SUMS` guarda la suma de cada archivo y `preguntas_congeladas_test.go` falla si algo cambia.
- **Quien construye el elector, sus patrones o las instrucciones del modelo no lee los mensajes.** Trabaja con los totales y los identificadores.
- **Si se ajusta algo mirando estos mensajes, el conjunto deja de servir** y hay que escribir otro.

## Punto de partida: las reglas, sin IA

Medido una vez el 2026-12-29 sobre `main` en `0778fe8`, solo con totales:

| Archivo | Aciertos de las reglas |
|---|---|
| `basicas.jsonl` | 33 de 150: `registrar` 12 de 12, `todavia_no_existe` 10 de 16, las guías 6 de 60, las otras consultas 2 de 48 y la preocupación 3 de 14 |
| `consejos.jsonl` | 20 de 60 |
| `fuera_de_tema.jsonl` | 0 de 60: las reglas no distinguen esa opción |
| `trampas.jsonl` | 38 de 50 |
| `ambiguos.jsonl` | 46 de 50 |

Las reglas solo reconocen frases muy parecidas a las suyas, a propósito: lo que no coincide no se adivina.

## Límites

- `datos_personales.jsonl` no trae montos de siete o más cifras sin puntos («1200000»): no mide si el filtro los borra por error.
- Al medir ese archivo, no basta con que falte el dato completo: tampoco puede quedar una parte de sus cifras.
