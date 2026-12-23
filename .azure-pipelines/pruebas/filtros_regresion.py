"""Pruebas de regresión de `revisar_modulos_go`, `revisar_imagenes`, `revisar_playwright`, `revisar_agente` y `revisar_limpieza_docker` (pruebas/filtros.py),
a partir de lo que halló un verificador independiente.

Cada módulo de Go aparte (hoy web/servidor) debe correr de verdad, en su carpeta, `gofmt -l` con una prueba que falla,
`go vet ./...`, `golangci-lint run`, `go test -race ./...` y `govulncheck -format json ./...` hacia un informe propio que
después lee `vulnerabilidades.py revisar`, y el filtro de la etapa api debe cubrir todo su código, no solo su go.mod. Los casos parten de una plantilla pequeña y cambian solo lo ejecutable (el comando, el `condition`, el
`workingDirectory`) sin tocar los nombres ni los comentarios: así se prueba que la revisión lee lo que el agente
ejecuta y no el texto suelto. Sin red ni dependencias. `pruebas/filtros.py` corre estas pruebas; también solas:

    python3 -I -B .azure-pipelines/pruebas/filtros_regresion.py
"""
import contextlib
import importlib.util
import io
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("filtros", pathlib.Path(__file__).resolve().with_name("filtros.py"))
filtros = importlib.util.module_from_spec(spec)
spec.loader.exec_module(filtros)

MODULOS = ["api", "web/servidor"]
FILTROS = ["web/*"]

# Misma forma que plantillas/api.yml con plantillas/pasos/vulnerabilidades.yml incluida: los pasos de api, los cuatro de
# web/servidor y su barrera de vulnerabilidades (govulncheck en su carpeta y la revisión de su informe).
PLANTILLA = """jobs:
  - job: api
    steps:
      - script: test -z "$(gofmt -l .)"
        workingDirectory: api
        displayName: formato

      - script: go test -race ./...
        workingDirectory: api
        displayName: pruebas

      # web/servidor es un módulo aparte.
      - script: test -z "$(gofmt -l .)"
        workingDirectory: web/servidor
        displayName: web/servidor, formato

      - script: go vet ./...
        workingDirectory: web/servidor
        displayName: web/servidor, go vet

      - script: |
          set -eu
          golangci_lint="$(go -C ../../api tool -n golangci-lint)"
          "$golangci_lint" run
        workingDirectory: web/servidor
        displayName: web/servidor, lint

      - script: go test -race ./...
        workingDirectory: web/servidor
        displayName: web/servidor, pruebas

      - script: |
          set -eu
          govulncheck="$(go -C ../../api tool -n govulncheck)"
          "$govulncheck" -format json ./... > "$(Agent.TempDirectory)/govulncheck-web-servidor.json"
        workingDirectory: web/servidor
        displayName: web/servidor, govulncheck

      - script: python3 -I -B .azure-pipelines/pruebas/vulnerabilidades.py revisar "$(Agent.TempDirectory)/govulncheck-web-servidor.json"
        displayName: web/servidor, vulnerabilidades
"""

FORMATO = '      - script: test -z "$(gofmt -l .)"\n        workingDirectory: web/servidor\n'
VET = "      - script: go vet ./...\n        workingDirectory: web/servidor\n"
LINT = '          "$golangci_lint" run\n'
CARRERAS = "      - script: go test -race ./...\n        workingDirectory: web/servidor\n"
PRUEBAS = "workingDirectory: web/servidor\n        displayName: web/servidor, pruebas"
DESCUBRE = '          golangci_lint="$(go -C ../../api tool -n golangci-lint)"\n'
INFORME = '"$(Agent.TempDirectory)/govulncheck-web-servidor.json"'
ANALISIS = '          "$govulncheck" -format json ./... > ' + INFORME + "\n"
DESCUBRE_VULN = '          govulncheck="$(go -C ../../api tool -n govulncheck)"\n'
PASO_ANALISIS = "      - script: |\n          set -eu\n" + DESCUBRE_VULN + ANALISIS + "        workingDirectory: web/servidor\n"
REVISION = "      - script: python3 -I -B .azure-pipelines/pruebas/vulnerabilidades.py revisar " + INFORME + "\n"
# La forma de la revisión diaria (avisoEnElResultado: true): tee deja pasar los avisos y pipefail conserva el código.
REVISION_CON_TEE = ("      - script: |\n          set -eu -o pipefail\n          salida=\"$(Agent.TempDirectory)/vulnerabilidades-web-servidor.txt\"\n"
                    "          python3 -I -B .azure-pipelines/pruebas/vulnerabilidades.py revisar " + INFORME + ' | tee "$salida"\n'
                    "          if grep -q '^##vso\\[task\\.logissue type=warning' \"$salida\"; then\n"
                    '            echo "##vso[task.complete result=SucceededWithIssues;]Hay avisos de web/servidor"\n'
                    "          fi\n")


def cambiar(texto, viejo, nuevo):
    assert texto.count(viejo) == 1, viejo
    return texto.replace(viejo, nuevo)


class ModulosGo(unittest.TestCase):
    def revisar(self, plantilla=PLANTILLA, filtros_api=FILTROS):
        return filtros.revisar_modulos_go(plantilla, MODULOS, filtros_api)

    def rechaza(self, plantilla=PLANTILLA, filtros_api=FILTROS, menciona=None):
        fallas = self.revisar(plantilla, filtros_api)
        self.assertTrue(fallas, "la revisión debía rechazar el cambio")
        self.assertTrue(all("web/servidor" in f for f in fallas), fallas)
        if menciona:
            self.assertIn(menciona, "\n".join(fallas))

    def test_la_plantilla_completa_pasa(self):
        for filtro in (["web/*"], ["web/servidor/*"], ["api/*", "web/*"]):
            with self.subTest(filtro=filtro):
                self.assertEqual(self.revisar(filtros_api=filtro), [])

    def test_el_modulo_api_no_se_revisa_como_aparte(self):
        self.assertEqual(filtros.revisar_modulos_go("jobs: []\n", ["api", ""], []), [])

    # Los tres cambios del verificador (a): solo cambia lo ejecutable.
    def test_lint_reemplazado_por_un_echo(self):
        self.rechaza(cambiar(PLANTILLA, LINT, "          echo omitido\n"), menciona="golangci-lint")

    def test_go_vet_comentado_en_el_script(self):
        self.rechaza(cambiar(PLANTILLA, VET, VET.replace("go vet ./...", "echo omitido # go vet ./...")), menciona="go vet")

    def test_pruebas_con_carreras_con_condition_false(self):
        self.rechaza(cambiar(PLANTILLA, PRUEBAS, PRUEBAS.replace("\n        displayName", "\n        condition: false\n        displayName")),
                     menciona="go test -race")

    # Otras formas de no ejecutar el paso.
    def test_formato_que_no_falla(self):
        for nuevo in ('      - script: test -z "$(gofmt -l .)" || true\n', '      - script: echo omitido # test -z "$(gofmt -l .)"\n',
                      '      - script: gofmt -l .\n', '      - script: echo test -z "$(gofmt -l .)"\n'):
            with self.subTest(nuevo=nuevo):
                self.rechaza(cambiar(PLANTILLA, FORMATO, FORMATO.replace(FORMATO.split("\n")[0] + "\n", nuevo)), menciona="gofmt")

    def test_condiciones_que_apagan_el_paso(self):
        for condicion in ("condition: false", "condition: eq(1, 2)", "enabled: false", "continueOnError: true"):
            for paso in (FORMATO, VET, CARRERAS):
                with self.subTest(condicion=condicion, paso=paso.splitlines()[0]):
                    self.rechaza(cambiar(PLANTILLA, paso, paso + f"        {condicion}\n"))

    def test_condiciones_que_no_apagan_el_paso(self):
        for condicion in ("condition: succeeded()", "condition: always()", "continueOnError: false"):
            with self.subTest(condicion=condicion):
                self.assertEqual(self.revisar(cambiar(PLANTILLA, VET, VET + f"        {condicion}\n")), [])

    def test_job_con_condition(self):
        fallas = self.revisar(cambiar(PLANTILLA, "  - job: api\n", "  - job: api\n    condition: false\n"))
        self.assertEqual(len(fallas), 1)
        self.assertIn("condition", fallas[0])

    def test_paso_en_otra_carpeta(self):
        for paso in (VET, CARRERAS):
            with self.subTest(paso=paso.splitlines()[0]):
                self.rechaza(cambiar(PLANTILLA, paso, paso.replace("web/servidor", "api")), menciona="web/servidor")

    def test_paso_comentado_o_ausente(self):
        comentado = "      # - script: go vet ./...\n      #   workingDirectory: web/servidor\n"
        self.rechaza(cambiar(PLANTILLA, VET, comentado), menciona="go vet")

    def test_el_comando_no_es_la_ultima_orden_o_sale_antes(self):
        self.rechaza(cambiar(PLANTILLA, LINT, LINT + "          true\n"), menciona="golangci-lint")
        self.rechaza(cambiar(PLANTILLA, DESCUBRE, "          exit 0\n" + DESCUBRE), menciona="golangci-lint")

    def test_salida_exitosa_antes_del_lint(self):
        for orden in ("true && exit 0", "command exit 0"):
            with self.subTest(orden=orden):
                self.rechaza(cambiar(PLANTILLA, DESCUBRE, "          " + orden + "\n" + DESCUBRE), menciona="golangci-lint")

    def test_variable_del_lint_sobrescrita(self):
        self.rechaza(cambiar(PLANTILLA, LINT, "          golangci_lint=true\n" + LINT), menciona="golangci-lint")

    def test_lint_con_go_tool_en_el_propio_modulo(self):
        lint = PLANTILLA[PLANTILLA.index("      - script: |"):PLANTILLA.index("        displayName: web/servidor, lint")]
        propio = "      - script: go tool golangci-lint run\n        workingDirectory: web/servidor\n"
        self.assertEqual(self.revisar(PLANTILLA.replace(lint, propio)), [])

    # govulncheck en el módulo aparte: web/Dockerfile compila web/servidor en la imagen de ca-web, así que una vulnerabilidad
    # de la biblioteca estándar que ese código alcanza (GO-2026-7038 y GO-2026-7052 con Go 1.27.4) tiene que frenar el PR.
    def test_sin_govulncheck_en_el_modulo(self):
        self.rechaza(cambiar(PLANTILLA, PASO_ANALISIS, ""), menciona="govulncheck")

    def test_govulncheck_que_no_corre_de_verdad(self):
        for viejo, nuevo in ((ANALISIS, "          echo omitido\n"),
                             (ANALISIS, ANALISIS.replace("> ", "|| true > ")),
                             (ANALISIS, ANALISIS.replace("-format json ", "")),
                             (ANALISIS, "          govulncheck=true\n" + ANALISIS),
                             (ANALISIS, ANALISIS.replace("./...", "./internal/...")),
                             (DESCUBRE_VULN, "          exit 0\n" + DESCUBRE_VULN),
                             (PASO_ANALISIS, PASO_ANALISIS + "        condition: false\n"),
                             (PASO_ANALISIS, PASO_ANALISIS + "        continueOnError: true\n"),
                             (PASO_ANALISIS, PASO_ANALISIS.replace("workingDirectory: web/servidor", "workingDirectory: api"))):
            with self.subTest(nuevo=nuevo):
                self.rechaza(cambiar(PLANTILLA, viejo, nuevo), menciona="govulncheck")

    def test_govulncheck_con_go_tool_en_el_propio_modulo(self):
        propio = '      - script: go tool govulncheck -format json ./... > ' + INFORME + "\n        workingDirectory: web/servidor\n"
        self.assertEqual(self.revisar(cambiar(PLANTILLA, PASO_ANALISIS, propio)), [])

    def test_el_informe_no_se_revisa(self):
        for nuevo in ("", REVISION.replace("python3 ", "echo python3 "), REVISION.rstrip("\n") + " || true\n",
                      REVISION.replace("govulncheck-web-servidor.json", "govulncheck.json"),
                      REVISION.replace("revisar ", "probar "), REVISION + "        condition: false\n"):
            with self.subTest(nuevo=nuevo):
                self.rechaza(cambiar(PLANTILLA, REVISION, nuevo), menciona="vulnerabilidades.py revisar")

    def test_el_informe_se_revisa_antes_del_analisis(self):
        plantilla = cambiar(cambiar(PLANTILLA, REVISION, ""), PASO_ANALISIS, REVISION + "\n" + PASO_ANALISIS)
        self.rechaza(plantilla, menciona="vulnerabilidades.py revisar")

    def test_revision_con_tee_y_pipefail(self):
        self.assertEqual(self.revisar(cambiar(PLANTILLA, REVISION, REVISION_CON_TEE)), [])
        for viejo, nuevo in (("set -eu -o pipefail", "set -eu"), ('| tee "$salida"', '| tee "$salida" || true'),
                             ('| tee "$salida"', '| tee "$salida" | true')):
            with self.subTest(nuevo=nuevo):
                self.rechaza(cambiar(PLANTILLA, REVISION, REVISION_CON_TEE.replace(viejo, nuevo)), menciona="vulnerabilidades.py revisar")

    def test_set_que_deshace_e_o_pipefail_antes_del_tee(self):
        # Un `set` posterior que apaga -e o pipefail antes de la revisión con tee la deja pasar en silencio.
        salida = '          salida="$(Agent.TempDirectory)/vulnerabilidades-web-servidor.txt"\n'
        for orden in ("set +o pipefail", "set +eu", "set +e", "set +o errexit", "set -u +e", "set +euo pipefail"):
            with self.subTest(orden=orden):
                roto = cambiar(REVISION_CON_TEE, salida, salida + f"          {orden}\n")
                self.rechaza(cambiar(PLANTILLA, REVISION, roto), menciona="vulnerabilidades.py revisar")
        for orden in ("set -euo pipefail", "set -o errexit -o pipefail", "set +o pipefail\n          set -o pipefail"):
            with self.subTest(orden=orden):
                bien = cambiar(REVISION_CON_TEE, "          set -eu -o pipefail\n", f"          {orden}\n" if "errexit" in orden or "euo" in orden
                               else f"          set -eu -o pipefail\n          {orden}\n")
                self.assertEqual(self.revisar(cambiar(PLANTILLA, REVISION, bien)), [])

    def test_dos_modulos_no_comparten_informe(self):
        otro = PASO_ANALISIS.replace("workingDirectory: web/servidor", "workingDirectory: herramientas")
        fallas = filtros.revisar_modulos_go(cambiar(PLANTILLA, PASO_ANALISIS, PASO_ANALISIS + "\n" + otro), ["api", "web/servidor", "herramientas"],
                                            ["web/*", "herramientas/*"])
        self.assertIn("informe", "\n".join(fallas))

    # El caso del verificador (b): el filtro cubre el go.mod y no el código.
    def test_filtro_solo_con_el_go_mod(self):
        self.rechaza(filtros_api=["web/servidor/go.mod"], menciona="main.go")

    def test_filtro_parcial_o_de_otra_carpeta(self):
        for filtro in (["web/servidor/internal/*"], ["web/servidor/go.mod", "web/servidor/main.go"], ["api/*"], []):
            with self.subTest(filtro=filtro):
                self.rechaza(filtros_api=filtro)


class VulnerabilidadesDeCadaModulo(unittest.TestCase):
    """Los archivos reales: plantillas/api.yml (el PR) y revision-diaria.yml (con avisoEnElResultado: true), cada uno con
    plantillas/pasos/vulnerabilidades.yml incluida, corren govulncheck en api y en web/servidor y revisan los dos informes."""

    def leer(self, ruta):
        return (filtros.CARPETA / ruta).read_text(encoding="utf-8")

    def incluir(self, texto, vulnerabilidades=None):
        pasos = {"vulnerabilidades.yml": vulnerabilidades} if vulnerabilidades is not None else {}
        return filtros.con_pasos_incluidos(texto, lambda nombre: pasos.get(nombre) or self.leer(f"plantillas/pasos/{nombre}"))

    def test_el_pr_y_la_revision_diaria_revisan_los_dos_modulos(self):
        for ruta in ("plantillas/api.yml", "revision-diaria.yml"):
            with self.subTest(ruta=ruta):
                self.assertEqual(filtros.revisar_vulnerabilidades_go(self.incluir(self.leer(ruta)), ["api", "web/servidor"], ruta), [])

    def test_cada_rama_de_aviso_en_el_resultado(self):
        pasos = self.leer("plantillas/pasos/vulnerabilidades.yml")
        revision = 'vulnerabilidades.py revisar "$(Agent.TempDirectory)/govulncheck-web-servidor.json"'
        self.assertEqual(pasos.count(revision), 2, "una revisión del informe de web/servidor en cada rama")
        for ruta in ("plantillas/api.yml", "revision-diaria.yml"):
            for n in range(2):
                partes = pasos.split(revision)
                roto = revision.join(partes[:n + 1]) + revision.replace("revisar", "probar") + revision.join(partes[n + 1:])
                fallas = filtros.revisar_vulnerabilidades_go(self.incluir(self.leer(ruta), roto), ["api", "web/servidor"], ruta)
                # La rama que usa cada archivo: false en el PR (la primera), true en la revisión diaria (la segunda).
                usa = n == (1 if ruta == "revision-diaria.yml" else 0)
                with self.subTest(ruta=ruta, rama=n):
                    self.assertEqual(bool(fallas), usa, fallas)

    def test_la_barrera_en_un_trabajo_apagado_no_cuenta(self):
        diaria = self.leer("revision-diaria.yml")
        uso = "      - template: plantillas/pasos/vulnerabilidades.yml\n        parameters:\n          avisoEnElResultado: true\n"
        otro = "  - job: vulnerabilidades\n    {clave}\n    workspace:\n      clean: all\n    steps:\n" + uso + "\n"
        for clave, apaga in (("condition: false", True), ("enabled: false", True), ("continueOnError: true", True),
                             ("condition: succeeded()", False), ("displayName: barrera", False)):
            with self.subTest(clave=clave):
                movido = cambiar(cambiar(diaria, uso, ""), "  - job: web\n", otro.format(clave=clave) + "  - job: web\n")
                fallas = filtros.revisar_vulnerabilidades_go(self.incluir(movido), ["api", "web/servidor"], "revision-diaria.yml")
                self.assertEqual(bool(fallas), apaga, fallas)
                if apaga:
                    self.assertIn(f"revision-diaria.yml: el trabajo vulnerabilidades tiene {clave}", "\n".join(fallas))

    def test_condicion_desconocida_no_cuenta(self):
        pasos = "steps:\n  - ${{ if eq(variables.x, 'y') }}:\n      - script: go tool govulncheck -format json ./... > informe.json\n        workingDirectory: api\n"
        texto = "jobs:\n  - job: api\n    steps:\n      - template: pasos/vulnerabilidades.yml\n"
        self.assertNotIn("govulncheck", self.incluir(texto, pasos))


class ImagenesDeCaWeb(unittest.TestCase):
    """`revisar_imagenes`: la imagen se construye de verdad, desde la raíz y sin publicar (E11-INF 2.16)."""
    PLANTILLA = """jobs:
  - job: web
    steps:
      - script: docker build --file web/Dockerfile --tag prueba .
"""

    def revisar(self, texto):
        with patch.object(filtros, "dockerfiles", return_value=["web/Dockerfile"]):
            return filtros.revisar_imagenes({"web": texto})

    def rechaza(self, texto):
        fallas = self.revisar(texto)
        self.assertEqual(len(fallas), 1, fallas)
        self.assertIn("web/Dockerfile", fallas[0])

    def test_build_desde_raiz_pasa(self):
        self.assertEqual(self.revisar(self.PLANTILLA), [])
        self.assertEqual(self.revisar(self.PLANTILLA + "        workingDirectory: .\n"), [])

    def test_job_apagado_se_rechaza(self):
        for extra in ("condition: false", "enabled: false", "condition: eq(1, 2)"):
            with self.subTest(extra=extra):
                self.rechaza(self.PLANTILLA.replace("  - job: web\n", f"  - job: web\n    {extra}\n"))

    def test_job_con_condicion_que_corre_pasa(self):
        self.assertEqual(self.revisar(self.PLANTILLA.replace("  - job: web\n", "  - job: web\n    displayName: imagen\n")), [])

    def test_build_en_otra_carpeta_se_rechaza(self):
        self.rechaza(self.PLANTILLA + "        workingDirectory: web\n")
        self.rechaza(self.PLANTILLA.replace("      - script: docker build", "      - script: cd web && docker build"))
        self.rechaza(self.PLANTILLA.replace("      - script: docker build", "      - script: |\n          cd web\n          docker build"))

    def test_push_en_cualquier_forma_se_rechaza(self):
        for bandera in ("--push", "--push=true", "--push=false", "--output type=registry", "--output=type=registry", "-o type=registry",
                        "--cache-to type=registry,ref=ghcr.io/x/y"):
            with self.subTest(bandera=bandera):
                self.rechaza(self.PLANTILLA.replace("docker build ", f"docker build {bandera} "))

    def test_docker_push_antes_se_rechaza(self):
        self.rechaza(self.PLANTILLA.replace("      - script: docker build", "      - script: |\n          docker push ghcr.io/x/y\n          docker build"))


IMAGEN_PW = "mcr.microsoft.com/playwright:v1.64.1-noble@sha256:" + "ab" * 32
PAQUETE_PW = '{"devDependencies": {"@playwright/test": "1.64.1"}}'


class PlaywrightD3(unittest.TestCase):
    """`revisar_playwright`: el e2e corre en la imagen oficial, fijada por digest y con la versión de `@playwright/test` (D3)."""
    PLANTILLA = f"""jobs:
  - job: web
    variables:
      PLAYWRIGHT_IMAGEN: {IMAGEN_PW}
    steps:
      - script: npm run build
        workingDirectory: web
        displayName: build

      # npx playwright install --with-deps chromium, ya no: viene en la imagen.
      - script: |
          set -eu
          node_del_agente="$(Agent.TempDirectory)/node/node-v24.22.1-linux-x64"
          docker run --rm --init --ipc=host \\
            --volume "$(Build.SourcesDirectory):$(Build.SourcesDirectory)" \\
            --volume "$node_del_agente:/opt/node:ro" \\
            --workdir "$(Build.SourcesDirectory)/web" \\
            --env CI=true \\
            --env PATH=/opt/node/bin:/usr/bin:/bin \\
            "$(PLAYWRIGHT_IMAGEN)" npm run e2e
        displayName: e2e
"""

    def revisar(self, plantilla=None, paquete=PAQUETE_PW, nodo="24.22.1"):
        return filtros.revisar_playwright(self.PLANTILLA if plantilla is None else plantilla, paquete, nodo)

    def rechaza(self, plantilla=None, menciona="", **kwargs):
        fallas = self.revisar(plantilla, **kwargs)
        self.assertTrue(fallas, "la revisión debía rechazar el cambio")
        self.assertIn(menciona, "\n".join(fallas))

    def test_la_plantilla_completa_pasa(self):
        self.assertEqual(self.revisar(), [])

    def test_version_de_la_imagen_distinta_a_la_de_playwright(self):
        # Alguien sube @playwright/test y no cambia la imagen (o al revés): el control falla.
        self.rechaza(paquete='{"devDependencies": {"@playwright/test": "1.65.0"}}', menciona="deben ser la misma versión")
        self.rechaza(self.PLANTILLA.replace("playwright:v1.64.1-", "playwright:v1.63.0-"), menciona="deben ser la misma versión")
        self.rechaza(paquete='{"dependencies": {"@playwright/test": "1.65.0"}}', menciona="deben ser la misma versión")

    def test_version_de_playwright_con_rango_o_ausente(self):
        for version in ('"^1.64.1"', '"~1.64.1"', '"latest"'):
            with self.subTest(version=version):
                self.rechaza(paquete='{"devDependencies": {"@playwright/test": %s}}' % version, menciona="versión exacta")
        self.rechaza(paquete="{}", menciona="versión exacta")

    def test_imagen_sin_digest_o_repetida(self):
        sin = self.PLANTILLA.replace("@sha256:" + "ab" * 32, "")
        self.rechaza(sin, menciona="una sola imagen de Playwright fijada por digest")
        otra = self.PLANTILLA.replace("      - script: npm run build\n", f"      - script: echo mcr.microsoft.com/playwright:v1.64.1-jammy@sha256:{'cd' * 32}\n")
        self.rechaza(otra, menciona="una sola imagen de Playwright fijada por digest")

    def test_imagen_fuera_de_la_variable(self):
        inline = self.PLANTILLA.replace('"$(PLAYWRIGHT_IMAGEN)"', f'"{IMAGEN_PW}"')
        self.rechaza(inline, menciona="PLAYWRIGHT_IMAGEN")

    def test_instalar_el_navegador_otra_vez(self):
        self.rechaza(self.PLANTILLA.replace("      - script: npm run build\n", "      - script: npx playwright install --with-deps chromium\n"), menciona="playwright install")

    def test_e2e_fuera_del_contenedor(self):
        self.rechaza(self.PLANTILLA.replace("      - script: npm run build\n", "      - script: npm run e2e\n"), menciona="dentro del contenedor")

    def test_sin_el_paso_del_e2e(self):
        self.rechaza(self.PLANTILLA.replace("npm run e2e", "npm test"), menciona="un solo paso")

    def test_opciones_del_docker_run(self):
        for bandera in ("--rm", "--init", "--ipc=host"):
            with self.subTest(bandera=bandera):
                self.rechaza(self.PLANTILLA.replace(f" {bandera}", "", 1), menciona=bandera)

    def test_el_node_montado_no_es_el_de_node_yml(self):
        self.rechaza(nodo="24.23.0", menciona="deben ser el mismo")
        self.rechaza(self.PLANTILLA.replace("node-v24.22.1-linux-x64", "node-v24.20.0-linux-x64"), menciona="deben ser el mismo")

    def test_el_node_sin_solo_lectura_o_sin_path(self):
        self.rechaza(self.PLANTILLA.replace(":/opt/node:ro", ":/opt/node"), menciona=":ro")
        self.rechaza(self.PLANTILLA.replace("/opt/node/bin", "/opt/otro/bin"), menciona="/opt/node/bin")

    def test_paso_del_e2e_apagado(self):
        for extra in ("condition: false", "enabled: false", "continueOnError: true"):
            with self.subTest(extra=extra):
                self.rechaza(self.PLANTILLA.replace("        displayName: e2e\n", f"        {extra}\n        displayName: e2e\n"), menciona="apaguen")

    def test_nodo_de_pasos(self):
        texto = "parameters:\n  # versión\n  - name: nodeVersion\n    type: string\n    default: 24.22.1\n  - name: nodeSha256\n"
        self.assertEqual(filtros.nodo_de_pasos(texto), "24.22.1")
        self.assertIsNotNone(filtros.nodo_de_pasos(filtros.CARPETA.joinpath("plantillas/pasos/node.yml").read_text(encoding="utf-8")))


class AgenteD213(unittest.TestCase):
    """`revisar_agente`: el pool va una sola vez, arriba, y cada trabajo empieza con el espacio de trabajo limpio."""
    PIPELINE = "trigger: none\npool:\n  name: alcanzamos-local\njobs:\n  - template: plantillas/web.yml\n"
    PLANTILLA = "jobs:\n  - job: web\n    workspace:\n      clean: all\n    steps:\n      - script: echo\n"

    def revisar(self, pipeline=PIPELINE, plantilla=PLANTILLA):
        return filtros.revisar_agente({"web.yml": pipeline, "plantillas/web.yml": plantilla})

    def test_pasa(self):
        self.assertEqual(self.revisar(), [])
        # Volver al agente hospedado es cambiar esa línea: la revisión no exige un pool concreto.
        self.assertEqual(self.revisar(self.PIPELINE.replace("name: alcanzamos-local", "vmImage: ubuntu-24.04")), [])

    def test_trabajo_con_su_propio_pool(self):
        fallas = self.revisar(plantilla=self.PLANTILLA.replace("    workspace:", "    pool:\n      vmImage: ubuntu-24.04\n    workspace:"))
        self.assertEqual(len(fallas), 1)
        self.assertIn("fija su propio pool", fallas[0])

    def test_pipeline_sin_pool_de_primer_nivel(self):
        fallas = self.revisar(pipeline=self.PIPELINE.replace("pool:\n  name: alcanzamos-local\n", ""))
        self.assertEqual(len(fallas), 1)
        self.assertIn("pool:", fallas[0])

    def test_trabajo_sin_espacio_limpio(self):
        limpio = "    workspace:\n      clean: all\n"
        for nuevo in ("", "    workspace:\n      clean: outputs\n", "    workspace:\n      clean: true\n"):
            with self.subTest(nuevo=nuevo):
                fallas = self.revisar(plantilla=self.PLANTILLA.replace(limpio, nuevo))
                self.assertEqual(len(fallas), 1)
                self.assertIn("workspace: clean: all", fallas[0])

    def test_trabajos_en_un_pipeline_con_etapas(self):
        control = ("pool:\n  name: x\nstages:\n  - stage: a\n    jobs:\n      - job: uno\n        workspace:\n          clean: all\n"
                   "        steps:\n          - script: echo\n      - job: dos\n        steps:\n          - script: echo\n")
        fallas = filtros.revisar_agente({"control.yml": control})
        self.assertEqual(len(fallas), 1)
        self.assertIn("dos", fallas[0])


class LimpiezaDockerL8(unittest.TestCase):
    """`revisar_limpieza_docker`: al terminar se quita solo lo que crea la corrida; las imágenes fijadas por digest quedan."""

    WEB = """jobs:
  - job: web
    steps:
      - script: docker build --file web/Dockerfile --tag alcanzamos-web:$(Build.BuildId) .
      - script: |
          set -u
          imagen="alcanzamos-web:$(Build.BuildId)"
          if [ -n "$(docker image ls --quiet --filter "reference=$imagen")" ]; then
            docker rmi "$imagen"
          fi
        condition: always()
"""

    def revisar(self, web):
        return filtros.revisar_limpieza_docker({"plantillas/web.yml": web})

    def test_acepta_quitar_solo_lo_de_la_corrida(self):
        self.assertEqual(self.revisar(self.WEB), [])

    def test_rechaza_quitar_una_imagen_fijada(self):
        web = self.WEB.replace('            docker rmi "$imagen"\n',
                               '            docker rmi "$imagen"\n            docker rmi "$(PLAYWRIGHT_IMAGEN)"\n')
        fallas = self.revisar(web)
        self.assertEqual(len(fallas), 1)
        self.assertIn("fijada por digest", fallas[0])

    def test_rechaza_prune(self):
        fallas = self.revisar(self.WEB.replace("          set -u\n", "          set -u\n          docker image prune --force\n"))
        self.assertEqual(len(fallas), 1)
        self.assertIn("prune", fallas[0])

    def test_rechaza_limpieza_sin_always(self):
        fallas = self.revisar(self.WEB.replace("        condition: always()\n", ""))
        self.assertEqual(len(fallas), 1)
        self.assertIn("always()", fallas[0])


class RevisionDiariaD213(unittest.TestCase):
    """revision-diaria.yml, el archivo real (D-213): todos sus trabajos, también el de gitleaks, sin `pool` propio (lo fija una sola
    vez el pipeline, arriba) y con `workspace: clean: all`. Un trabajo nuevo que fije su pool (como el `vmImage: ubuntu-24.04` con el
    que se escribió el de gitleaks antes de D-213) o que no limpie su espacio de trabajo rompe estas pruebas."""
    TRABAJOS = {"api", "web", "movil", "gitleaks"}
    RUTA = filtros.CARPETA / "revision-diaria.yml"

    def setUp(self):
        self.texto = self.RUTA.read_text(encoding="utf-8")

    def test_cada_trabajo_sin_pool_y_con_espacio_limpio(self):
        trabajos = filtros.trabajos_de(self.texto)
        self.assertEqual(set(trabajos), self.TRABAJOS)
        for nombre, claves in trabajos.items():
            with self.subTest(trabajo=nombre):
                self.assertNotIn("pool", claves, f"el trabajo {nombre} fija su propio pool")
                self.assertEqual(claves.get("workspace.clean"), "all", f"el trabajo {nombre} no limpia su espacio de trabajo")

    def test_el_pool_esta_una_sola_vez_arriba(self):
        self.assertIn("pool:", filtros.raiz(self.texto))
        self.assertEqual(filtros.revisar_agente({"revision-diaria.yml": self.texto}), [])

    def test_rechaza_el_trabajo_de_gitleaks_con_su_propio_pool(self):
        gitleaks = filtros.trabajo(self.texto, "gitleaks")
        mutado = self.texto.replace(gitleaks, gitleaks.replace("    steps:\n", "    pool:\n      vmImage: ubuntu-24.04\n    steps:\n", 1))
        self.assertNotEqual(mutado, self.texto)
        fallas = filtros.revisar_agente({"revision-diaria.yml": mutado})
        self.assertEqual(len(fallas), 1)
        self.assertIn("gitleaks fija su propio pool", fallas[0])

    def test_rechaza_el_trabajo_de_gitleaks_sin_espacio_limpio(self):
        gitleaks = filtros.trabajo(self.texto, "gitleaks")
        self.assertIn("    workspace:\n      clean: all\n", gitleaks)
        mutado = self.texto.replace(gitleaks, gitleaks.replace("    workspace:\n      clean: all\n", "", 1))
        fallas = filtros.revisar_agente({"revision-diaria.yml": mutado})
        self.assertEqual(len(fallas), 1)
        self.assertIn("gitleaks debe llevar `workspace: clean: all`", fallas[0])


class PipelineDeImagenes(unittest.TestCase):
    """El pipeline de imágenes (solo etiquetas v*) queda fuera de D-183 y de la simulación de los filtros solo por su nombre
    (POR_ETIQUETA), y sus plantillas de plantillas/imagenes/ siguen bajo la regla del agente y la de nunca prune."""

    def test_solo_imagenes_y_despliegue_son_de_etiqueta(self):
        self.assertEqual(filtros.POR_ETIQUETA, {"imagenes", "despliegue"})
        # Ninguno de los dos cumple D-183 (no lo necesitan: no corren en PR); un pipeline por carpeta sigue obligado a cumplirlo.
        self.assertNotEqual(filtros.disparadores(filtros.CARPETA.joinpath("imagenes.yml").read_text(encoding="utf-8")), [])
        self.assertEqual(filtros.disparadores(filtros.CARPETA.joinpath("despliegue.yml").read_text(encoding="utf-8")), ["pr.drafts: false"])
        self.assertEqual(filtros.disparadores(filtros.CARPETA.joinpath("web.yml").read_text(encoding="utf-8")), [])
        self.assertEqual(filtros.disparadores("pr: none\npool:\n  name: x\n"), ["trigger: none", "pr.drafts: false"])

    @staticmethod
    def usos_de_plantillas_de_imagenes(textos):
        """[(ruta, línea)] de los YAML de `textos` ({ruta bajo .azure-pipelines: texto}) fuera de POR_ETIQUETA que usan una
        plantilla de plantillas/imagenes/: la nombran con su ruta o con un `template:` relativo (`imagenes/…`, `../imagenes/…`)."""
        usos = []
        for ruta, texto in sorted(textos.items()):
            # Solo imagenes.yml: el pipeline de despliegue tampoco puede usar las plantillas del token de escritura.
            if ruta == "imagenes.yml":
                continue
            usos += [(ruta, l.strip()) for l in filtros.sin_comentarios(texto)
                     if "plantillas/imagenes/" in l or ("template:" in l and "imagenes/" in l)]
        return usos

    def test_solo_imagenes_usa_sus_plantillas(self):
        # Las plantillas de plantillas/imagenes/ (las del token de escritura) solo las usa su pipeline de etiqueta: un pipeline que
        # corre en PR, al fusionar o programado no las puede usar, ni directo ni por otra plantilla.
        textos = {r.relative_to(filtros.CARPETA).as_posix(): r.read_text(encoding="utf-8")
                  for patron in ("*.yml", "plantillas/*.yml", "plantillas/pasos/*.yml", "plantillas/despliegue/*.yml")
                  for r in filtros.CARPETA.glob(patron)}
        self.assertIn("control.yml", textos)
        self.assertIn("plantillas/web.yml", textos)
        self.assertIn("plantillas/pasos/go.yml", textos)
        self.assertIn("despliegue.yml", textos)
        self.assertIn("plantillas/despliegue/ambiente.yml", textos)
        self.assertEqual(self.usos_de_plantillas_de_imagenes(textos), [])
        for ruta, linea in (("control.yml", "      - template: plantillas/imagenes/subir.yml"),
                            ("plantillas/web.yml", "      - template: imagenes/subir.yml"),
                            ("plantillas/web.yml", "      - template: ./imagenes/construir.yml"),
                            ("plantillas/pasos/go.yml", "  - template: ../imagenes/subir.yml"),
                            ("despliegue.yml", "      - template: plantillas/imagenes/subir.yml"),
                            ("plantillas/despliegue/ambiente.yml", "            - template: ../imagenes/subir.yml")):
            with self.subTest(ruta=ruta, linea=linea):
                mutados = {**textos, ruta: textos[ruta] + linea + "\n"}
                self.assertEqual(self.usos_de_plantillas_de_imagenes(mutados), [(ruta, linea.strip())])

    def test_las_plantillas_de_imagenes_entran_en_las_reglas_del_agente_y_de_la_limpieza(self):
        plantillas = filtros.plantillas_yml()
        self.assertIn("plantillas/api.yml", plantillas)
        self.assertIn("plantillas/imagenes/publicar.yml", plantillas)
        self.assertEqual(filtros.revisar_agente(plantillas), [])
        self.assertEqual(filtros.revisar_limpieza_docker(plantillas), [])
        publicar = plantillas["plantillas/imagenes/publicar.yml"]
        sin_limpiar = publicar.replace("    workspace:\n      clean: all\n", "", 1)
        self.assertEqual(len(filtros.revisar_agente({**plantillas, "plantillas/imagenes/publicar.yml": sin_limpiar})), 1)
        con_prune = publicar.replace('docker rmi "$etiquetada"', "docker image prune --force", 1)
        fallas = filtros.revisar_limpieza_docker({**plantillas, "plantillas/imagenes/publicar.yml": con_prune})
        self.assertEqual(len(fallas), 1)
        self.assertIn("prune", fallas[0])


class PipelineDeDespliegue(unittest.TestCase):
    """El pipeline de despliegue (lo dispara la corrida de imagenes de una etiqueta v*) queda fuera de D-183 y de la simulación
    por su nombre (POR_ETIQUETA); su trabajo de despliegue (`- deployment:`) sigue bajo la regla del agente y la de nunca prune, y
    sus plantillas, las que entran a Azure, solo las usa despliegue.yml."""

    def test_el_trabajo_de_despliegue_entra_en_la_regla_del_agente(self):
        plantillas = filtros.plantillas_yml()
        ambiente = plantillas.get("plantillas/despliegue/ambiente.yml", "")
        self.assertIn("  - deployment: ${{ parameters.ambiente }}\n", ambiente)
        self.assertEqual(list(filtros.trabajos_de(ambiente)), ["${{ parameters.ambiente }}"])
        self.assertEqual(filtros.revisar_agente(plantillas), [])
        self.assertEqual(filtros.revisar_limpieza_docker(plantillas), [])
        sin_limpiar = ambiente.replace("    workspace:\n      clean: all\n", "", 1)
        fallas = filtros.revisar_agente({**plantillas, "plantillas/despliegue/ambiente.yml": sin_limpiar})
        self.assertEqual(len(fallas), 1)
        self.assertIn("debe llevar `workspace: clean: all`", fallas[0])
        con_pool = ambiente.replace("    timeoutInMinutes: 60\n", "    timeoutInMinutes: 60\n    pool:\n      vmImage: ubuntu-24.04\n", 1)
        self.assertNotEqual(con_pool, ambiente)
        fallas = filtros.revisar_agente({**plantillas, "plantillas/despliegue/ambiente.yml": con_pool})
        self.assertEqual(len(fallas), 1)
        self.assertIn("fija su propio pool", fallas[0])

    def test_solo_despliegue_usa_sus_plantillas(self):
        # Las plantillas de plantillas/despliegue/ entran a Azure con la conexión de servicio: ningún otro pipeline las usa.
        textos = {r.relative_to(filtros.CARPETA).as_posix(): r.read_text(encoding="utf-8") for r in filtros.CARPETA.rglob("*.yml")
                  if "node_modules" not in r.parts}

        def usos(textos):
            return [(ruta, l.strip()) for ruta, texto in sorted(textos.items()) if ruta != "despliegue.yml"
                    and not ruta.startswith("plantillas/despliegue/") for l in filtros.sin_comentarios(texto)
                    if "plantillas/despliegue/" in l or ("template:" in l and "despliegue/" in l)]

        self.assertIn("plantillas/despliegue/aplicar.yml", textos)
        self.assertEqual(usos(textos), [])
        for ruta, linea in (("control.yml", "      - template: plantillas/despliegue/ambiente.yml"),
                            ("imagenes.yml", "      - template: plantillas/despliegue/ambiente.yml"),
                            ("plantillas/infra.yml", "      - template: despliegue/aplicar.yml")):
            with self.subTest(ruta=ruta):
                self.assertEqual(usos({**textos, ruta: textos[ruta] + linea + "\n"}), [(ruta, linea.strip())])


class PipelineDeImagenesSegundaVerificacion(unittest.TestCase):
    """Pruebas de un verificador independiente sobre el pipeline de imágenes: de las ramas release solo vale release/x.y, la regla
    del despliegue falla con lo que la barrera real (pruebas/vulnerabilidades.py) imprime como aviso, y la lectura de los Dockerfile
    falla cerrada cuando no sabe qué módulo de Go se compila."""

    @classmethod
    def setUpClass(cls):
        def cargar(nombre):
            spec = importlib.util.spec_from_file_location(nombre, filtros.CARPETA / "pruebas" / f"{nombre}.py")
            modulo = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(modulo)
            return modulo
        cls.imagenes = cargar("imagenes")
        cls.barrera = cargar("vulnerabilidades")
        cls.textos = cls.imagenes.cargar_textos()

    def script(self, plantilla, contiene):
        hallados = [s for s in self.imagenes.scripts(self.textos[f"plantillas/imagenes/{plantilla}"]) if contiene in s]
        self.assertEqual(len(hallados), 1)
        return hallados[0]

    def test_de_las_ramas_release_solo_vale_release_x_y(self):
        im = self.imagenes
        guardia = self.script("etiqueta.yml", "merge-base --is-ancestor")
        with tempfile.TemporaryDirectory() as tmp:
            repo = pathlib.Path(tmp) / "repo"
            repo.mkdir()
            im.git(repo, "init", "-q", "-b", "main")
            base = im.commit(repo, "main1")
            im.git(repo, "update-ref", "refs/remotes/origin/main", "main")
            entorno = {"PATH": os.environ["PATH"], "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull,
                       "RAMA": "refs/tags/v9.9.9", "MOTIVO": "IndividualCI"}
            for n, (nombre, pasa) in enumerate((("1.2", True), ("10.20", True), ("0.0", True), ("1.2.3", False), ("01.2", False),
                                                 ("1.02", False), ("1.2-rc", False), ("v1.2", False), ("1.x", False), ("1", False),
                                                 ("hotfix", False))):
                with self.subTest(rama=f"release/{nombre}"):
                    im.git(repo, "checkout", "-q", "-b", f"r{n}", base)
                    sha = im.commit(repo, f"r{n}")
                    im.git(repo, "update-ref", f"refs/remotes/origin/release/{nombre}", f"r{n}")
                    im.git(repo, "checkout", "-q", "--detach", sha)
                    r = subprocess.run(["bash", "-c", guardia], cwd=repo, env={**entorno, "COMMIT": sha}, capture_output=True, text=True,
                                       stdin=subprocess.DEVNULL)
                    self.assertEqual(r.returncode == 0, pasa, r.stdout + r.stderr)
                    if not pasa:
                        self.assertIn("no está en origin/main ni en una rama origin/release/x.y", r.stdout)

    def test_la_regla_del_despliegue_falla_con_el_aviso_que_imprime_la_barrera_real(self):
        # El script de la regla del despliegue con un go y un govulncheck falsos y la barrera real, con su reloj y sus consultas de
        # prueba (sin red): la línea que la barrera imprime como aviso es la que el script busca para no publicar.
        estricta = self.script("vulnerabilidades.yml", "govulncheck")
        barrera = self.barrera
        flujos = {"limpio": barrera._flujo(), "aviso": barrera._flujo(barrera.GO_6859), "vacio": ""}
        with tempfile.TemporaryDirectory() as tmp:
            tmp = pathlib.Path(tmp)
            fuente = tmp / "fuente"
            (fuente / ".azure-pipelines" / "pruebas").mkdir(parents=True)
            (fuente / ".azure-pipelines" / "pruebas" / "vulnerabilidades.py").write_text(
                "import importlib.util, os, sys\n"
                "spec = importlib.util.spec_from_file_location('barrera', os.environ['BARRERA'])\n"
                "barrera = importlib.util.module_from_spec(spec)\n"
                "spec.loader.exec_module(barrera)\n"
                "sys.exit(barrera.comando_revisar(sys.argv[2], ahora=barrera.AHORA, traer=barrera._traer_de_prueba()))\n")
            for modulo in ("api", "web/servidor"):
                (fuente / modulo).mkdir(parents=True)
                (fuente / modulo / "go.mod").write_text("module ejemplo\n")
            for nombre, texto in flujos.items():
                (tmp / f"{nombre}.json").write_text(texto)
            (tmp / "bin").mkdir()
            (tmp / "bin" / "go").write_text('#!/usr/bin/env bash\necho "$(dirname "$0")/govulncheck"\n')
            (tmp / "bin" / "govulncheck").write_text(
                '#!/usr/bin/env bash\nflujo="FLUJO_$(basename "$PWD")"\ncat "$FLUJOS/${!flujo:-limpio}.json"\n')
            for nombre in ("go", "govulncheck"):
                (tmp / "bin" / nombre).chmod(0o755)
            entorno = {"PATH": f"{tmp / 'bin'}{os.pathsep}{os.environ['PATH']}", "FUENTE": str(fuente), "TEMPORAL": str(tmp),
                       "FLUJOS": str(tmp), "BARRERA": str(filtros.CARPETA / "pruebas" / "vulnerabilidades.py"),
                       "MODULOS": "api web/servidor"}
            for nombre, cambio, pasa, mensaje in (
                ("sin vulnerabilidades", {}, True, "El código de web/servidor no alcanza ninguna vulnerabilidad con arreglo."),
                ("aviso en web/servidor", {"FLUJO_servidor": "aviso"}, False,
                 "el código de web/servidor alcanza una vulnerabilidad con arreglo"),
                ("aviso en api", {"FLUJO_api": "aviso"}, False, "el código de api alcanza una vulnerabilidad con arreglo"),
                ("informe vacío en web/servidor", {"FLUJO_servidor": "vacio"}, False, "la salida de govulncheck está vacía"),
            ):
                with self.subTest(caso=nombre):
                    r = subprocess.run(["bash", "-c", estricta], cwd=fuente, env={**entorno, **cambio}, capture_output=True, text=True,
                                       stdin=subprocess.DEVNULL)
                    self.assertEqual(r.returncode == 0, pasa, r.stdout + r.stderr)
                    self.assertIn(mensaje, r.stdout)
                    if nombre.startswith("aviso"):
                        self.assertIn("##vso[task.logissue type=warning]GO-2026-6859 en stdlib", r.stdout)

    def test_un_dockerfile_que_copia_el_modulo_de_otra_forma_falla_cerrado(self):
        im = self.imagenes
        dockerfiles = {d: (im.RAIZ / d).read_text(encoding="utf-8") for d in im.DOCKERFILES}
        web = dockerfiles["web/Dockerfile"]
        self.assertIn("COPY web/servidor ./", web)
        es_modulo = lambda carpeta: carpeta in ("api", "web/servidor", "web/otro")
        self.assertEqual(im.revisar_modulos(self.textos, dockerfiles, es_modulo), [])
        for nombre, linea in (("todo el repositorio", "COPY . ."), ("ADD", "ADD web/servidor ./"),
                              ("forma JSON", 'COPY ["web/servidor", "./"]'),
                              ("otro módulo además", "COPY web/servidor ./\nCOPY web/otro /fuente/otro"),
                              ("otro módulo en su lugar", "COPY web/otro ./")):
            with self.subTest(copia=nombre):
                roto = web.replace("COPY web/servidor ./", linea, 1)
                self.assertNotEqual(im.revisar_modulos(self.textos, {**dockerfiles, "web/Dockerfile": roto}, es_modulo), [])


class EntradaDeLosProcesos(unittest.TestCase):
    """Ningún proceso que arrancan las pruebas hereda la entrada estándar. En el agente de Azure es una tubería que nunca se cierra:
    un hijo que la lee (un `cat`, un `read`, el docker falso de `docker login --password-stdin`) esperaba para siempre, y la etapa
    `comun` se canceló a los 60 minutos sin imprimir nada. Cada llamada lleva `input=` (si el caso le da entrada) o `stdin=`."""

    LLAMADAS = {"run", "Popen", "call", "check_call", "check_output", "getoutput", "getstatusoutput"}

    def test_cada_proceso_de_las_pruebas_tiene_su_entrada(self):
        import ast

        rutas = sorted((filtros.CARPETA / "pruebas").glob("*.py"))
        self.assertIn("imagenes.py", [r.name for r in rutas])
        faltan = []
        for ruta in rutas:
            for nodo in ast.walk(ast.parse(ruta.read_text(encoding="utf-8"))):
                if isinstance(nodo, ast.ImportFrom) and nodo.module == "subprocess":
                    faltan.append(f"{ruta.name}:{nodo.lineno}: `from subprocess import` (las llamadas se revisan como subprocess.<x>)")
                if not isinstance(nodo, ast.Call) or not isinstance(nodo.func, ast.Attribute) \
                        or not isinstance(nodo.func.value, ast.Name):
                    continue
                modulo, nombre = nodo.func.value.id, nodo.func.attr
                if modulo == "os" and (nombre in ("system", "popen") or nombre.startswith(("spawn", "exec"))):
                    faltan.append(f"{ruta.name}:{nodo.lineno}: os.{nombre} no deja fijar la entrada")
                elif modulo == "subprocess" and nombre in self.LLAMADAS:
                    claves = {k.arg for k in nodo.keywords}
                    if nombre in ("getoutput", "getstatusoutput") or not claves & {"input", "stdin"}:
                        faltan.append(f"{ruta.name}:{nodo.lineno}: subprocess.{nombre} sin input= ni stdin=")
        self.assertEqual(faltan, [])

    def test_un_script_que_lee_la_entrada_no_espera_la_del_agente(self):
        # Como en el agente: la entrada de quien corre la prueba es una tubería abierta que nadie cierra. Un script de
        # imagenes.py que la lee (`cat`) tiene que terminar enseguida, con la entrada vacía.
        codigo = ("import importlib.util, pathlib, sys, tempfile\n"
                  "spec = importlib.util.spec_from_file_location('imagenes', sys.argv[1])\n"
                  "im = importlib.util.module_from_spec(spec)\n"
                  "spec.loader.exec_module(im)\n"
                  "with tempfile.TemporaryDirectory() as tmp:\n"
                  "    r = im.Banco(pathlib.Path(tmp)).correr('cat; echo fin', {})\n"
                  "    print(r[0], r[1].strip())\n")
        lectura, escritura = os.pipe()
        try:
            r = subprocess.run([sys.executable, "-I", "-B", "-c", codigo, str(filtros.CARPETA / "pruebas" / "imagenes.py")],
                               stdin=lectura, capture_output=True, text=True, timeout=60)
        except subprocess.TimeoutExpired:
            self.fail("un script de imagenes.py esperó la entrada estándar de quien corre la prueba")
        finally:
            os.close(lectura)
            os.close(escritura)
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "0 fin"), r.stderr)


class ComentariosContrato(unittest.TestCase):
    """`sin_comentarios` existe una sola vez y devuelve una lista (la usa la revisión de Playwright); `texto_sin_comentarios`
    une esa lista (la usa gitleaks). Si otra definición la tapara, la revisión de Playwright dejaría de ver sus líneas."""

    def test_definicion_unica_y_contratos_lista_texto(self):
        import ast

        ruta = filtros.CARPETA / "pruebas" / "filtros.py"
        arbol = ast.parse(ruta.read_text(encoding="utf-8"))
        definiciones = [
            n for n in ast.walk(arbol)
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == "sin_comentarios"
        ]
        self.assertEqual(len(definiciones), 1)
        texto = "# comentario\n\nuno\n  # otro\n  dos\n"
        self.assertEqual(filtros.sin_comentarios(texto), ["uno", "  dos"])
        self.assertEqual(filtros.texto_sin_comentarios(texto), "uno\n  dos")


class FijacionesDeGo(unittest.TestCase):
    """La versión de Go es la misma en los cinco sitios donde se fija (lo pide el comentario de plantillas/pasos/go.yml): la
    plantilla, la línea `go` de los dos go.mod y la etiqueta de los dos Dockerfile, que además llevan el mismo digest."""

    RAIZ = pathlib.Path(__file__).resolve().parents[2]

    def leer(self, ruta):
        return (self.RAIZ / ruta).read_text(encoding="utf-8")

    def test_la_misma_version_de_go_en_los_cinco_sitios(self):
        plantilla = self.leer(".azure-pipelines/plantillas/pasos/go.yml")
        version = re.search(r"^  - name: version\n    type: string\n    default: (\d+\.\d+\.\d+)$", plantilla, re.M)
        suma = re.search(r"^  - name: sha256\n    type: string\n    default: ([0-9a-f]{64})$", plantilla, re.M)
        self.assertTrue(version and suma, "plantillas/pasos/go.yml: una versión x.y.z y un SHA-256 de 64 hexadecimales")
        v = version.group(1)
        for modulo in ("api/go.mod", "web/servidor/go.mod"):
            self.assertEqual(re.findall(r"^go (\S+)$", self.leer(modulo), re.M), [v], modulo)
            self.assertNotRegex(self.leer(modulo), r"(?m)^toolchain ", modulo)
        imagenes = set()
        for dockerfile in ("api/Dockerfile", "web/Dockerfile"):
            desde = re.findall(r"^FROM (golang:\S+)", self.leer(dockerfile), re.M)
            self.assertEqual(len(desde), 1, dockerfile)
            self.assertRegex(desde[0], rf"^golang:{re.escape(v)}-alpine\d+\.\d+@sha256:[0-9a-f]{{64}}$", dockerfile)
            imagenes.add(desde[0])
        self.assertEqual(len(imagenes), 1, "los dos Dockerfile usan la misma imagen de Go, con el mismo digest")


class EsperaDePostgres(unittest.TestCase):
    """El PostgreSQL de la barrera de cobertura está listo cuando acepta conexiones por TCP, que es como conectan `migrar` y
    las pruebas. La imagen oficial arranca primero un servidor temporal solo con el socket Unix (para crear la base y el
    usuario), lo apaga y arranca el definitivo: un `pg_isready` sin `--host` ve el temporal, da el paso por bueno y
    `migrar` choca con el reinicio («connection reset by peer»). Con `--host 127.0.0.1` el temporal no responde."""

    RAIZ = pathlib.Path(__file__).resolve().parents[2]

    def test_la_espera_pregunta_por_tcp(self):
        texto = (self.RAIZ / ".azure-pipelines/plantillas/api.yml").read_text(encoding="utf-8")
        esperas = [l.strip() for l in filtros.sin_comentarios(texto) if "pg_isready" in l]
        self.assertTrue(esperas, "plantillas/api.yml espera a PostgreSQL con pg_isready")
        for espera in esperas:
            self.assertRegex(espera, r"^docker exec pg-cobertura pg_isready --host 127\.0\.0\.1 ", espera)


# --- Pruebas del verificador independiente de c2e1a0f (govulncheck en web/servidor). Pasan con c2e1a0f. ---


class VulnerabilidadesFormasQueNoCuentan(unittest.TestCase):
    """Formas que la revisión no debe dar por ejecutadas y que ninguna prueba cubría."""

    def fallas(self, plantilla):
        return "\n".join(filtros.revisar_modulos_go(plantilla, MODULOS, FILTROS))

    def test_go_tool_sin_format_json(self):
        propio = "      - script: go tool govulncheck ./... > " + INFORME + "\n        workingDirectory: web/servidor\n"
        self.assertIn("no ejecuta govulncheck", self.fallas(cambiar(PLANTILLA, PASO_ANALISIS, propio)))

    def test_tee_sin_e_o_con_el_set_despues(self):
        sin_e = REVISION_CON_TEE.replace("set -eu -o pipefail", "set -u -o pipefail")
        despues = REVISION_CON_TEE.replace("          set -eu -o pipefail\n", "").replace('| tee "$salida"\n', '| tee "$salida"\n          set -eu -o pipefail\n')
        for nuevo in (sin_e, despues):
            with self.subTest(nuevo=nuevo):
                self.assertNotEqual(nuevo, REVISION_CON_TEE)
                self.assertIn("vulnerabilidades.py revisar", self.fallas(cambiar(PLANTILLA, REVISION, nuevo)))


class CondicionesDeLaPlantillaDePasos(unittest.TestCase):
    """`con_pasos_incluidos`: solo `- ${{ if eq(parameters.<n>, true|false) }}:` con el valor del uso, o con el default si el uso
    no lo pasa, cuenta como ejecutado. Cualquier otra forma deja fuera sus pasos (la revisión falla, no pasa en silencio)."""
    USO = "jobs:\n  - job: api\n    steps:\n      - template: pasos/vulnerabilidades.yml\n"
    PASO = "      - script: go tool govulncheck -format json ./... > informe.json\n        workingDirectory: api\n"

    def plantilla(self, condicion, default="    default: false\n"):
        return "parameters:\n  - name: aviso\n    type: boolean\n" + default + "\nsteps:\n  - " + condicion + ":\n" + self.PASO

    def cuenta(self, pasos, uso=USO):
        """El análisis de la plantilla cuenta como ejecutado (lo que falta entonces es su revisión)."""
        fallas = "\n".join(filtros.revisar_vulnerabilidades_go(filtros.con_pasos_incluidos(uso, lambda nombre: pasos), ["api"], "x"))
        self.assertTrue(fallas)
        return "no ejecuta govulncheck" not in fallas

    def test_el_default_y_el_valor_del_uso(self):
        con_valor = self.USO + "        parameters:\n          aviso: true\n"
        self.assertTrue(self.cuenta(self.plantilla("${{ if eq(parameters.aviso, false) }}")))
        self.assertFalse(self.cuenta(self.plantilla("${{ if eq(parameters.aviso, true) }}")))
        self.assertTrue(self.cuenta(self.plantilla("${{ if eq(parameters.aviso, true) }}"), con_valor))
        self.assertFalse(self.cuenta(self.plantilla("${{ if eq(parameters.aviso, false) }}"), con_valor))

    def test_otras_condiciones_no_cuentan(self):
        for condicion in ("${{ if ne(parameters.aviso, true) }}", "${{ if not(parameters.aviso) }}", "${{ else }}", "${{ if parameters.aviso }}",
                          "${{ if eq(parameters.aviso, 'false') }}", "${{ if and(eq(parameters.aviso, false), false) }}",
                          "${{ if eq(parameters.otro, false) }}", "${{ each modulo in parameters.modulos }}", "${{ if eq(variables.x, 'y') }}"):
            with self.subTest(condicion=condicion):
                self.assertFalse(self.cuenta(self.plantilla(condicion)))

    def test_if_anidado_no_cuenta(self):
        anidado = ("parameters:\n  - name: aviso\n    type: boolean\n    default: false\n\nsteps:\n  - ${{ if eq(parameters.aviso, false) }}:\n"
                   "      - ${{ if eq(parameters.aviso, false) }}:\n" + "".join("    " + l + "\n" for l in self.PASO.splitlines()))
        self.assertFalse(self.cuenta(anidado))

    def test_default_o_valor_que_no_se_leen_no_cuentan(self):
        for default in ("    default: false  # el PR\n", "    default: 'false'\n", "", "\n    default: false\n"):
            with self.subTest(default=default):
                self.assertFalse(self.cuenta(self.plantilla("${{ if eq(parameters.aviso, false) }}", default)))
        for valor in ("'true'", "True"):
            with self.subTest(valor=valor):
                uso = self.USO + "        parameters:\n          aviso: " + valor + "\n"
                self.assertFalse(self.cuenta(self.plantilla("${{ if eq(parameters.aviso, true) }}"), uso))

    def test_un_uso_que_no_se_lee_no_incluye_nada(self):
        for uso in ("      - template: pasos/vulnerabilidades.yml  # la barrera\n", "      - template: 'pasos/vulnerabilidades.yml'\n",
                    "      # - template: pasos/vulnerabilidades.yml\n", "      - ${{ if true }}:\n          - template: pasos/vulnerabilidades.yml\n"):
            with self.subTest(uso=uso):
                self.assertFalse(self.cuenta(self.plantilla("${{ if eq(parameters.aviso, false) }}"), "jobs:\n  - job: api\n    steps:\n" + uso))


class LaBarreraDeCadaModuloEntraEnMain(unittest.TestCase):
    """`main()` exige la revisión de api y de web/servidor en el PR y en la revisión diaria: corre sobre una copia de
    .azure-pipelines con una sola revisión rota (sin los casos de ejecución de gitleaks, las citas, estas pruebas ni las pruebas
    de los pipelines de imágenes y de despliegue, que buscan la raíz del repositorio desde su propia ruta)."""
    PASOS = "plantillas/pasos/vulnerabilidades.yml"

    def main_con(self, ruta=None, viejo=None, nuevo=None):
        with tempfile.TemporaryDirectory() as carpeta:
            copia = pathlib.Path(carpeta) / ".azure-pipelines"
            shutil.copytree(filtros.CARPETA, copia, ignore=shutil.ignore_patterns("node_modules", "__pycache__"))
            if ruta is not None:
                (copia / ruta).write_text(cambiar((copia / ruta).read_text(encoding="utf-8"), viejo, nuevo), encoding="utf-8")
            salida = io.StringIO()
            with patch.object(filtros, "CARPETA", copia), patch.object(filtros, "probar_script_gitleaks", lambda *a, **k: []), \
                    patch.object(filtros, "revisar_mutaciones_script_gitleaks", lambda *a, **k: []), \
                    patch.object(filtros, "revisar_regresion", lambda: []), patch.object(filtros, "revisar_citas", lambda: []), \
                    patch.object(filtros, "revisar_pipeline_de_imagenes", lambda: [], create=True), \
                    patch.object(filtros, "revisar_pipeline_de_despliegue", lambda: [], create=True), contextlib.redirect_stdout(salida):
                codigo = filtros.main()
        return codigo, salida.getvalue()

    def test_la_copia_sin_cambios_pasa(self):
        codigo, salida = self.main_con()
        self.assertEqual(codigo, 0, salida)

    def test_cada_revision_rota_hace_fallar_a_main(self):
        de_api = 'vulnerabilidades.py revisar "$(Agent.TempDirectory)/govulncheck.json"'
        de_web = 'vulnerabilidades.py revisar "$(Agent.TempDirectory)/govulncheck-web-servidor.json"'
        for viejo, mensaje in ((de_api + "\n", "api: plantillas/api.yml"), (de_web + "\n", "web/servidor: plantillas/api.yml"),
                               (de_api + " | tee", "api: revision-diaria.yml"), (de_web + " | tee", "web/servidor: revision-diaria.yml")):
            with self.subTest(mensaje=mensaje):
                codigo, salida = self.main_con(self.PASOS, viejo, viejo.replace("revisar", "probar"))
                self.assertEqual(codigo, 1)
                self.assertIn(f"FALLA {mensaje} no corre `vulnerabilidades.py revisar", salida)


class LosPasosDeGovulncheckFallanCerrado(unittest.TestCase):
    """Los scripts de plantillas/pasos/vulnerabilidades.yml, como los corre el agente (bash, uno tras otro, el siguiente solo si
    el anterior salió con 0), con un `go` y un govulncheck falsos y el vulnerabilidades.py real. Sin red."""
    GO = """#!/bin/bash
if [ "$*" = "-C ../../api tool -n govulncheck" ] && [ "$(basename "$PWD")" = servidor ]; then
  [ "$FALSO_TOOL" = falla ] && exit 1
  echo "$FALSO_BIN/govulncheck"
  exit 0
fi
if [ "$1 $2" = "tool govulncheck" ] && [ "$(basename "$PWD")" = api ]; then
  shift 2
  exec "$FALSO_BIN/govulncheck" "$@"
fi
exit 97
"""
    GOVULNCHECK = """#!/bin/bash
[ "$*" = "-format json ./..." ] || exit 98
modo="$FALSO_API"
[ "$(basename "$PWD")" = servidor ] && modo="$FALSO_SERVIDOR"
case "$modo" in
  sale1) exit 1 ;;
  sale3) cat "$FALSO_DATOS/alcanzada.json"; exit 3 ;;
  vacio) ;;
  truncado) head -c 300 "$FALSO_DATOS/limpio.json" ;;
  *) cat "$FALSO_DATOS/$modo.json" ;;
esac
"""
    AVISA = 'print("##vso[task.logissue type=warning]aviso de prueba")\n'

    def correr(self, ruta, tool="", api="limpio", servidor="limpio", solo_avisa=False):
        """[(código, salida)] de los pasos que nombran govulncheck (dos análisis y dos revisiones), hasta el primero que falla."""
        spec = importlib.util.spec_from_file_location("vulnerabilidades", filtros.CARPETA / "pruebas" / "vulnerabilidades.py")
        barrera = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(barrera)
        texto = filtros.con_pasos_incluidos((filtros.CARPETA / ruta).read_text(encoding="utf-8"), filtros.leer_pasos)
        pasos = [p for p in filtros.pasos_de(texto) if any("govulncheck" in linea for linea in p.get("script", []))]
        self.assertEqual(len(pasos), 4, ruta)
        with tempfile.TemporaryDirectory() as carpeta:
            base = pathlib.Path(carpeta)
            for sub in ("repo/api", "repo/web/servidor", "repo/.azure-pipelines/pruebas", "bin", "datos", "tmp"):
                (base / sub).mkdir(parents=True)
            barrera_falsa = base / "repo/.azure-pipelines/pruebas/vulnerabilidades.py"
            if solo_avisa:
                barrera_falsa.write_text(self.AVISA, encoding="utf-8")
            else:
                shutil.copy(filtros.CARPETA / "pruebas" / "vulnerabilidades.py", barrera_falsa)
            for nombre, cuerpo in (("go", self.GO), ("govulncheck", self.GOVULNCHECK)):
                (base / "bin" / nombre).write_text(cuerpo, encoding="utf-8")
                (base / "bin" / nombre).chmod(0o755)
            (base / "datos/limpio.json").write_text(barrera._flujo(), encoding="utf-8")
            (base / "datos/alcanzada.json").write_text(barrera._flujo(barrera._llamado("GO-2026-7038", "stdlib", "v1.27.4", None)), encoding="utf-8")
            entorno = dict(os.environ, PATH=f"{base / 'bin'}{os.pathsep}{os.environ['PATH']}", FALSO_BIN=str(base / "bin"),
                           FALSO_DATOS=str(base / "datos"), FALSO_TOOL=tool, FALSO_API=api, FALSO_SERVIDOR=servidor)
            corrida = []
            for paso in pasos:
                guion = "\n".join(paso["script"]).replace("$(Agent.TempDirectory)", str(base / "tmp"))
                hecho = subprocess.run(["bash", "--noprofile", "--norc", "-c", guion], cwd=base / "repo" / paso.get("workingDirectory", "."),
                                       env=entorno, stdin=subprocess.DEVNULL, capture_output=True, text=True)
                corrida.append((hecho.returncode, hecho.stdout))
                if hecho.returncode:
                    break
        return corrida

    def test_el_pr_y_la_revision_diaria_fallan_con_lo_mismo(self):
        casos = (({}, [0, 0, 0, 0]),
                 ({"tool": "falla"}, [0, 1]),
                 ({"servidor": "sale1"}, [0, 1]),
                 ({"servidor": "sale3"}, [0, 3]),
                 ({"servidor": "vacio"}, [0, 0, 0, 1]),
                 ({"servidor": "truncado"}, [0, 0, 0, 1]),
                 ({"servidor": "alcanzada"}, [0, 0, 0, 1]),
                 ({"api": "alcanzada"}, [0, 0, 1]),
                 ({"api": "sale1"}, [1]))
        for ruta in ("plantillas/api.yml", "revision-diaria.yml"):
            for entorno, codigos in casos:
                with self.subTest(ruta=ruta, entorno=entorno):
                    corrida = self.correr(ruta, **entorno)
                    self.assertEqual([codigo for codigo, _ in corrida], codigos)
                    if entorno.get("servidor") == "alcanzada":
                        self.assertIn("##vso[task.logissue type=error]GO-2026-7038", corrida[-1][1])

    def test_un_aviso_llega_al_resultado_solo_en_la_revision_diaria(self):
        for ruta, marcas in (("plantillas/api.yml", 0), ("revision-diaria.yml", 1)):
            with self.subTest(ruta=ruta):
                corrida = self.correr(ruta, solo_avisa=True)
                self.assertEqual([codigo for codigo, _ in corrida], [0, 0, 0, 0])
                for codigo, salida in corrida[2:]:
                    self.assertIn("##vso[task.logissue type=warning]aviso de prueba", salida)
                    self.assertEqual(salida.count("##vso[task.complete result=SucceededWithIssues;]"), marcas)
                if marcas:
                    self.assertIn("Hay avisos de api", corrida[2][1])
                    self.assertIn("Hay avisos de web/servidor", corrida[3][1])


# --- Pruebas del verificador que fallaban con c2e1a0f, con el arreglo de cada hallazgo. ---
class HallazgosDelVerificador(unittest.TestCase):
    def test_una_plantilla_de_pasos_que_no_existe_es_una_falla_y_no_una_excepcion(self):
        """Con origin/main, filtros.py la informa y sigue con las demás revisiones; con c2e1a0f termina con FileNotFoundError."""
        for ruta, viejo in (("plantillas/api.yml", "      - template: pasos/go.yml\n"), ("revision-diaria.yml", "      - template: plantillas/pasos/go.yml\n")):
            with self.subTest(ruta=ruta):
                codigo, salida = LaBarreraDeCadaModuloEntraEnMain().main_con(ruta, viejo, viejo.replace("go.yml", "no-existe.yml"))
                self.assertEqual(codigo, 1)
                self.assertIn("no-existe.yml", salida)
                self.assertIn("cada Dockerfile", salida, "main() debe llegar a las revisiones que siguen")

    def test_el_trabajo_de_la_revision_diaria_apagado(self):
        """`condition`, `enabled: false` o `continueOnError: true` en el job api de revision-diaria.yml apagan los seis pasos."""
        for clave in ("condition: false", "enabled: false", "continueOnError: true"):
            with self.subTest(clave=clave):
                codigo, salida = LaBarreraDeCadaModuloEntraEnMain().main_con("revision-diaria.yml", "  - job: api\n", f"  - job: api\n    {clave}\n")
                self.assertEqual(codigo, 1, salida[-400:])


if __name__ == "__main__":
    unittest.main()
