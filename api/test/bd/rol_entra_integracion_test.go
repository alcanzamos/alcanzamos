//go:build integration

package bd_test

import (
	"context"
	"testing"

	"github.com/alcanzamos/alcanzamos/api/src/bd"
	"github.com/alcanzamos/alcanzamos/api/test/pgtest"
)

// Asegurar (un solo rol) también crea el rol de Azure por la conexión de Entra: una sola llamada a la función, en la base postgres, y los
// permisos en la base de la aplicación. La segunda vez el rol ya existe y no se vuelve a crear.
func TestEnAzureAsegurarCreaElRolPorLaConexionDeEntra(t *testing.T) {
	pool := pgtest.Nueva(t)
	entra := entraFalsa(t, pool)
	rol := nuevoRol(t, pool)
	for i := 0; i < 2; i++ {
		if err := asegurarEnAzure(t, pool, entra, rol, objectIDDelAPI); err != nil {
			t.Fatalf("vuelta %d: %v", i+1, err)
		}
	}
	llamadas := llamadasAEntra(t, entra)
	if len(llamadas) != 1 || llamadas[0] != [5]string{rol, objectIDDelAPI, "service", "false", "false"} {
		t.Fatalf("se esperaba una sola llamada, como servicio y sin administración: %v", llamadas)
	}
	if !tienePermiso(t, pool, rol, "persona", "DELETE") {
		t.Error("el rol de Entra queda con los permisos justos en la base de la aplicación")
	}
	if tienePermiso(t, entra, rol, "llamadas_a_entra", "SELECT") {
		t.Error("los permisos se dieron en la base postgres, no en la de la aplicación")
	}
}

// bd.ConectarEntra lee el entorno del proceso, como bd.Conectar, y llega a la base postgres del mismo servidor.
func TestConectarEntraLeeElEntornoDelProcesoYVaALaBasePostgres(t *testing.T) {
	ctx := context.Background()
	pool := pgtest.NuevaSinMigrar(t)
	t.Setenv("BASE_DE_DATOS_URL", pool.Config().ConnString())
	for _, senal := range []string{"AZURE_CLIENT_ID", "IDENTITY_ENDPOINT", "CONTAINER_APP_NAME"} {
		t.Setenv(senal, "")
	}
	entra, err := bd.ConectarEntra(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer entra.Close()
	var base string
	if err := entra.QueryRow(ctx, "SELECT current_database()").Scan(&base); err != nil || base != "postgres" {
		t.Fatalf("la conexión de Entra va a la base postgres, no a %q (%v)", base, err)
	}
	if deLaPrueba := pool.Config().ConnConfig.Database; deLaPrueba == "postgres" {
		t.Fatalf("la base de la prueba no puede ser postgres: %q", deLaPrueba)
	}
}
