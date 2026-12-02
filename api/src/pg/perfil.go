package pg

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/alcanzamos/alcanzamos/api/src/cuenta"
)

// Perfiles lee el nombre y el correo de la persona.
type Perfiles struct{ pool *pgxpool.Pool }

// NuevoPerfiles crea el repositorio sobre un pool.
func NuevoPerfiles(pool *pgxpool.Pool) *Perfiles { return &Perfiles{pool: pool} }

// PerfilDe lee `persona.nombre` y `perfil_adulto.correo`. El perfil de adulto solo existe para una persona adulta, así que el
// correo es nulo para un menor y para quien todavía no lo tiene. Si la persona ya no existe, cuenta.ErrNoExiste.
func (r *Perfiles) PerfilDe(ctx context.Context, persona string) (cuenta.Perfil, error) {
	var p cuenta.Perfil
	err := r.pool.QueryRow(ctx,
		`SELECT p.nombre, pa.correo
		 FROM persona p LEFT JOIN perfil_adulto pa ON pa.persona_id = p.id
		 WHERE p.id = $1::uuid`, persona).Scan(&p.Nombre, &p.Correo)
	if errors.Is(err, pgx.ErrNoRows) {
		return cuenta.Perfil{}, cuenta.ErrNoExiste
	}
	if err != nil {
		return cuenta.Perfil{}, fmt.Errorf("leer el perfil: %w", err)
	}
	return p, nil
}
