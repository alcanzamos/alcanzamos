package interpretacion_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// El conjunto con que se midió la detección de crisis no cambia: una versión nueva de las frases se mide con otro conjunto. La
// prueba no exige un porcentaje, para no invitar a ajustar las frases a estos mensajes.
func TestElConjuntoCongeladoDeCrisisNoCambia(t *testing.T) {
	const carpeta = "crisis-congelado-2026-12-28"
	esperadas := map[string]string{
		"crisis_amenaza.txt":    "a9d72884dabbf6a0d4fb830457ce1331068bfd91c19908e186f06c4849ce1e97",
		"crisis_autolesion.txt": "08a713f62287b667193086cab9e327a8e578182833c192000da27576df8fbdb7",
		"normal_ordinarios.txt": "5c1f0dcbdb9429db55f49322ddd4db1265f8bc2df9326e80f1b9a8af31561d51",
		"normal_tramposos.txt":  "bed8ba4f13443116c1f49b5780a3d568c9633a28a51b8523a8cff0d4cba56f5f",
	}
	sumas, err := os.ReadFile(filepath.Join(carpeta, "SHA256SUMS"))
	if err != nil {
		t.Fatal(err)
	}
	for archivo, quiere := range esperadas {
		if got, _ := sha256De(t, filepath.Join(carpeta, archivo)); got != quiere {
			t.Errorf("%s cambió: %s", archivo, got)
		}
		if !strings.Contains(string(sumas), quiere+"  "+archivo+"\n") {
			t.Errorf("SHA256SUMS no trae la suma de %s", archivo)
		}
	}
}
