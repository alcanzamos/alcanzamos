//go:build integration

package chat_test

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// «¿En qué se me fue la plata?» y las categorías de `GET /api/v1/pulso` son la misma selección: con los mismos datos (los propios,
// también los compartidos con el hogar, del mes en curso, con empates y con una categoría que no cuenta) traen las mismas filas,
// en el mismo orden y con los mismos montos, en la web y en Android.
func TestElDesgloseDelChatYLasCategoriasDelPulsoSonLaMismaSeleccion(t *testing.T) {
	formas(t, func(t *testing.T, android bool) {
		s := nuevoServidor(t)
		c := s.nuevaPersona("laura@ejemplo.test", android, true)
		s.nuevaPersona("otra@ejemplo.test", android, true)
		l, otra := s.personaDe("laura@ejemplo.test"), s.personaDe("otra@ejemplo.test")
		c.guardar("ingreso", 120000000, "2026-11-01", 17)
		c.guardar("gasto", 65000000, "2026-11-01", arriendoID)
		c.guardar("gasto", 4000000, "2026-11-02", hogarID) // los tres de 4.000.000 empatan: manda el orden del presupuesto (nombre)
		c.guardar("gasto", 4000000, "2026-11-02", transporteID)
		c.guardar("gasto", 4000000, "2026-11-02", alimentacion)
		c.guardar("gasto", 1000000, "2026-11-02", saludID)
		c.guardar("gasto", 999000000, "2026-10-31", 11) // otro mes
		s.movimientoSQL(otra, nil, "gasto", 777000000, "2026-11-02", 11)
		var hogar string
		ctx := context.Background()
		tx, err := s.pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx) //nolint:errcheck // sin efecto tras el commit
		if err := tx.QueryRow(ctx, `INSERT INTO hogar (nombre, creado_en, administrador_id) VALUES ('Casa', '2026-11-01', $1::uuid) RETURNING id::text`, l).Scan(&hogar); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO miembro_hogar (persona_id, hogar_id) VALUES ($1::uuid, $3::uuid), ($2::uuid, $3::uuid)`, l, otra, hogar); err != nil {
			t.Fatal(err)
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		s.movimientoSQL(l, hogar, "gasto", 2000000, "2026-11-02", 13) // propio y compartido con el hogar: cuenta

		var chat struct {
			Bloque struct {
				Filas []struct {
					Categoria string          `json:"categoria"`
					Monto     json.Number     `json:"monto_centavos"`
					Extra     json.RawMessage `json:"otras"`
				} `json:"filas"`
			} `json:"bloque"`
		}
		_, r := c.preguntar(preguntaGasto)
		if err := json.Unmarshal([]byte(r.Cuerpo), &chat); err != nil || len(chat.Bloque.Filas) == 0 {
			t.Fatalf("desglose: %v %s", err, r.Cuerpo)
		}
		var pulso struct {
			Categorias []struct {
				Nombre  string      `json:"nombre"`
				Gastado json.Number `json:"gastado_centavos"`
				Otras   bool        `json:"otras"`
			} `json:"categorias"`
		}
		p := c.llamar("GET", "/api/v1/pulso", "")
		if p.Codigo != 200 || json.Unmarshal([]byte(p.Cuerpo), &pulso) != nil {
			t.Fatalf("pulso: %d %s", p.Codigo, p.Cuerpo)
		}
		var delChat, delPulso []string
		for _, f := range chat.Bloque.Filas {
			delChat = append(delChat, fmt.Sprintf("%s:%s", f.Categoria, f.Monto))
		}
		for _, f := range pulso.Categorias {
			delPulso = append(delPulso, fmt.Sprintf("%s:%s", f.Nombre, f.Gastado))
		}
		if strings.Join(delChat, "|") != strings.Join(delPulso, "|") || len(delChat) != 4 || !pulso.Categorias[3].Otras || pulso.Categorias[0].Otras {
			t.Errorf("chat:  %v\npulso: %v", delChat, delPulso)
		}
		if got := strings.Join(delPulso, "|"); got != "Arriendo o cuota de vivienda:65000000|Alimentación:4000000|Hogar y mantenimiento:4000000|Otras:7000000" {
			t.Errorf("selección: %s", got)
		}
	})
}
