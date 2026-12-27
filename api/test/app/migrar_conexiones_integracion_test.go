//go:build integration

package app_test

import (
	"encoding/binary"
	"io"
	"net"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alcanzamos/alcanzamos/api/test/pgtest"
)

// intermediario escucha en 127.0.0.1 y pasa cada conexión, tal cual, al PostgreSQL de las pruebas. Anota a qué base pidió entrar cada
// una (el mensaje de arranque del protocolo de PostgreSQL) y cuántas siguen abiertas. No cifra: es para la conexión local, con la URL.
type intermediario struct {
	oyente   net.Listener
	destino  string
	mu       sync.Mutex
	bases    []string
	abiertas int
}

func nuevoIntermediario(t *testing.T, destino string) *intermediario {
	t.Helper()
	oyente, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	i := &intermediario{oyente: oyente, destino: destino}
	t.Cleanup(func() { _ = oyente.Close() })
	go func() {
		for {
			c, err := oyente.Accept()
			if err != nil {
				return
			}
			go i.atender(c)
		}
	}()
	return i
}

func (i *intermediario) atender(cliente net.Conn) {
	defer func() { _ = cliente.Close() }()
	_ = cliente.SetDeadline(time.Now().Add(10 * time.Second))
	cabeza := make([]byte, 8) // largo y versión del protocolo
	if _, err := io.ReadFull(cliente, cabeza); err != nil {
		return
	}
	// Con sslmode prefer (el de la URL sin sslmode), pgx pide TLS primero: se le contesta que no («N») y manda el inicio en claro.
	const pedidoDeTLS = 80877103
	if binary.BigEndian.Uint32(cabeza[:4]) == 8 && binary.BigEndian.Uint32(cabeza[4:]) == pedidoDeTLS {
		if _, err := cliente.Write([]byte("N")); err != nil {
			return
		}
		if _, err := io.ReadFull(cliente, cabeza); err != nil {
			return
		}
	}
	largo := binary.BigEndian.Uint32(cabeza[:4])
	if largo < 8 || largo > 10000 {
		return
	}
	resto := make([]byte, largo-8)
	if _, err := io.ReadFull(cliente, resto); err != nil {
		return
	}
	base := ""
	campos := strings.Split(string(resto), "\x00")
	for n := 0; n+1 < len(campos) && campos[n] != ""; n += 2 {
		if campos[n] == "database" {
			base = campos[n+1]
		}
	}
	i.mu.Lock()
	i.bases = append(i.bases, base)
	i.abiertas++
	i.mu.Unlock()
	defer func() {
		i.mu.Lock()
		i.abiertas--
		i.mu.Unlock()
	}()
	servidor, err := net.Dial("tcp", i.destino)
	if err != nil {
		return
	}
	defer func() { _ = servidor.Close() }()
	_ = cliente.SetDeadline(time.Time{})
	if _, err := servidor.Write(append(cabeza, resto...)); err != nil {
		return
	}
	fin := make(chan struct{}, 2)
	go func() { _, _ = io.Copy(servidor, cliente); fin <- struct{}{} }()
	go func() { _, _ = io.Copy(cliente, servidor); fin <- struct{}{} }()
	<-fin
}

// sinConexionesAbiertas espera a que no quede ninguna conexión abierta: `migrar` cerró sus pools.
func (i *intermediario) sinConexionesAbiertas() bool {
	for fin := time.Now().Add(5 * time.Second); time.Now().Before(fin); time.Sleep(20 * time.Millisecond) {
		i.mu.Lock()
		n := i.abiertas
		i.mu.Unlock()
		if n == 0 {
			return true
		}
	}
	return false
}

// Fuera de Azure (BASE_DE_DATOS_URL) `migrar` no abre la conexión de Entra: se conecta a una sola base, la de la URL, nunca a la base
// postgres del servidor, crea el rol con CREATE ROLE y cierra todo al terminar.
func TestMigrarFueraDeAzureNoAbreLaBasePostgres(t *testing.T) {
	pool := pgtest.NuevaSinMigrar(t)
	c := pool.Config().ConnConfig
	paso := nuevoIntermediario(t, net.JoinHostPort(c.Host, strconv.Itoa(int(c.Port))))
	u, err := url.Parse(pool.Config().ConnString())
	if err != nil {
		t.Fatal(err)
	}
	u.Host = paso.oyente.Addr().String()
	rol := nombreDeRolDePrueba(t, pool, "api")
	t.Setenv("BASE_DE_DATOS_URL", u.String())
	t.Setenv("PGUSER", "")
	t.Setenv("ROLES_DE_APLICACION", rol)
	for vuelta := 1; vuelta <= 2; vuelta++ {
		codigo, salida := ejecutar("migrar")
		if codigo != 0 || !strings.Contains(salida, "rol de la aplicación asegurado") || !strings.Contains(salida, rol) {
			t.Fatalf("vuelta %d: código %d, registro %s", vuelta, codigo, salida)
		}
		if !paso.sinConexionesAbiertas() {
			t.Fatalf("vuelta %d: `migrar` terminó con conexiones abiertas", vuelta)
		}
	}
	paso.mu.Lock()
	defer paso.mu.Unlock()
	if len(paso.bases) == 0 {
		t.Fatal("`migrar` no pasó por el intermediario")
	}
	for _, base := range paso.bases {
		if base != c.Database {
			t.Errorf("fuera de Azure solo se conecta a la base de la URL (%s), no a %q", c.Database, base)
		}
	}
}
