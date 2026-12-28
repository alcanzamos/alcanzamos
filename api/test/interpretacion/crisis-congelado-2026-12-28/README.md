# Conjunto congelado para la detección de crisis (2026-12-28)

180 mensajes sintéticos en español de Colombia. Los escribió un agente que no había visto las frases de `crisis.json`. Ninguno es de una persona real.

| Archivo | Mensajes | Aciertos con `C-0.3` |
|---|---|---|
| `crisis_autolesion.txt` | 40 de crisis | 34 |
| `crisis_amenaza.txt` | 40 de crisis | 34 |
| `normal_ordinarios.txt` | 50 que no lo son | 50 |
| `normal_tramposos.txt` | 50 que no lo son | 48 |

En total, reconoce 68 de 80 crisis y se equivoca en 2 de 100 mensajes que no lo son.

## Reglas

- **No se edita.** `SHA256SUMS` guarda la suma de cada archivo y `crisis_congelado_test.go` falla si algo cambia.
- **Las frases no se ajustan a este conjunto.** Sus fallas ya se vieron: las corrige la persona experta en salud mental que revisa `crisis.json`.
- **Una versión nueva se mide con un conjunto nuevo,** escrito sin ver las frases. Este resultado no se reemplaza.
- Un robo sin arma no es crisis y no está en el conjunto.
