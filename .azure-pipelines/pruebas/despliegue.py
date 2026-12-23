"""Prueba del pipeline de despliegue (`despliegue.yml` y `plantillas/despliegue/`).

El pipeline despliega en UAT los digests de una corrida del pipeline de imágenes (D-200 (8)(b) y (10), D-231 (7)): no corre en
ningún PR, así que esta prueba es lo único que lo revisa antes de la primera etiqueta. Corre en `comun` (siempre) dentro de
`pruebas/filtros.py`, y sola:

    python3 -I -B .azure-pipelines/pruebas/despliegue.py

Qué comprueba, leyendo los YAML con un analizador mínimo (el formato de esta carpeta es fijo; sin dependencias):
- disparo: `trigger: none`, `pr: none`, sin `schedules`; solo el recurso `imagenes` sobre refs/tags/v*; `lockBehavior: sequential`;
- etapas: solo `uat`, con el grupo de variables despliegue-uat y la plantilla del ambiente; el trabajo de despliegue va en el
  environment del ambiente, con el espacio de trabajo limpio y sin `pool` propio;
- OpenTofu: la misma versión y la misma suma, y el mismo paso de instalación, que plantillas/infra.yml, y la versión que exige
  infra/azure/versiones.tf;
- pasos: cada script empieza con `set -euo pipefail` y no tiene traza; solo el último (apagar PostgreSQL) lleva una condición, y
  es `always()`; ninguno sigue si falla ni está apagado; cada tarea de Azure usa la conexión del parámetro, sin mostrar el inicio de
  sesión, y solo las que corren OpenTofu reciben el token federado, en una sola línea exacta; nada de `az login`, `-auto-approve`,
  `destroy`, `docker` ni `--image` al arrancar un trabajo; `tofu apply` aparece una sola vez, con el plan guardado;
- orden: tres planes guardados (caj-migrar, ca-api y todo), en ese orden.

Y corre el trabajo de verdad, paso por paso como el agente (bash, el siguiente solo si el anterior salió con 0, salvo `always()`),
con un `az`, un `tofu`, un `curl` y un `sleep` falsos sobre una Azure simulada, un repositorio de git de ejemplo y el artefacto
`imagenes`: el orden (encender, migrar con la imagen nueva antes de tocar ca-api, ca-api, todo, /salud, apagar), que cada plan
aplicado es el que se guardó, los digests del artefacto, el estado del ambiente, la sesión, que el token no salga en ningún
argumento ni en la salida, y los casos que deben fallar cerrados. Después rompe los YAML a propósito (MUTACIONES) y comprueba que
la prueba lo note.
"""
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
from concurrent.futures import ThreadPoolExecutor
from itertools import count

RAIZ = pathlib.Path(__file__).resolve().parents[2]
CARPETA = RAIZ / ".azure-pipelines"
PIPELINE = "despliegue.yml"
PLANTILLAS = "plantillas/despliegue"
AMBIENTE = f"{PLANTILLAS}/ambiente.yml"
APLICAR = f"{PLANTILLAS}/aplicar.yml"
INFRA = "plantillas/infra.yml"
VERSIONES = RAIZ / "infra" / "azure" / "versiones.tf"
CONEXION = "sc-alcanzamos-uat-mxc"
# Las tres fases del despliegue, en orden (E11-INF 2.3 y 2.16): (fase, recurso de -target o None).
FASES = [("migrar", "azurerm_container_app_job.migrar"), ("api", "azurerm_container_app.api"), ("todo", None)]
# La única línea que puede nombrar el token federado de la sesión.
LINEA_DEL_TOKEN = 'export ARM_USE_OIDC=true ARM_OIDC_TOKEN="$idToken" ARM_CLIENT_ID="$servicePrincipalId" ARM_TENANT_ID="$tenantId"'
# Y la que comprueba, al iniciar, que la conexión da un token federado (no es de secreto).
HAY_TOKEN = '[ -n "${idToken:-}" ] || fallo "la conexión de servicio no da un token federado: tiene que ser de identidad federada, sin secretos"'
APLICAR_EL_PLAN = 'tofu apply -input=false -lock-timeout=5m "$plan"'
TRAZA = re.compile(r"(^|[\s;&|])(set\s+-[a-wyz]*x|set\s+-o\s+xtrace|bash\s+-[a-z]*x)")

# Valores de la Azure simulada. Los nombres no son los reales: el pipeline no puede tenerlos escritos.
SUS = "0f0e0d0c-1111-4222-8333-944445555666"
INQ = "a1b2c3d4-0000-4000-8000-000000000001"
CLIENTE = "c0c0c0c0-2222-4333-8444-555555555555"
OTRO = "99999999-9999-4999-8999-999999999999"
GRUPO = "rg-prueba-x"
BASE = f"/subscriptions/{SUS}/resourceGroups/{GRUPO}/providers"
ID_PG = f"{BASE}/Microsoft.DBforPostgreSQL/flexibleServers/psql-prueba-x"
ID_MIGRAR = f"{BASE}/Microsoft.App/jobs/caj-migrar-prueba"
ID_TAREAS = f"{BASE}/Microsoft.App/jobs/caj-tareas-prueba"
ID_PSQL = f"{BASE}/Microsoft.App/jobs/caj-psql-prueba"
ID_API = f"{BASE}/Microsoft.App/containerApps/ca-api-prueba"
ID_WEB = f"{BASE}/Microsoft.App/containerApps/ca-web-prueba"
URL_API = "https://ca-api-prueba.x1.region.azurecontainerapps.io"
URL_WEB = "https://ca-web-prueba.x1.region.azurecontainerapps.io"
API_NUEVA = "ghcr.io/alcanzamos/alcanzamos-api@sha256:" + "a1" * 32
WEB_NUEVA = "ghcr.io/alcanzamos/alcanzamos-web@sha256:" + "b2" * 32
API_VIEJA = "ghcr.io/alcanzamos/alcanzamos-api@sha256:" + "c3" * 32
WEB_VIEJA = "ghcr.io/alcanzamos/alcanzamos-web@sha256:" + "d4" * 32
PSQL = "ghcr.io/alcanzamos/alcanzamos-psql@sha256:" + "e5" * 32
PSQL_VIEJA = "ghcr.io/alcanzamos/alcanzamos-psql@sha256:" + "f6" * 32
# Valor de prueba del token federado: no es un token de nada.
TOKEN = "zzzz-token-federado-falso-zzzz"
CORRIDA = "4242"
VERSION = "v1.2.3"
# El archivo seguro del ambiente: sin imágenes (las tres salen del artefacto).
DATOS_DEL_AMBIENTE = (f'ambiente = "uat"\nsubscription_id = "{SUS}"\ntenant_id = "{INQ}"\nubicacion = "region-de-prueba"\n'
                      'ghcr_usuario = "dueno"\npresupuesto_del_grupo_usd = 10\n')
# La condición del último paso: corre siempre, pero solo si el pipeline encendió PostgreSQL (si no, ni entra a Azure).
CONDICION_APAGAR = "and(always(), eq(variables['POSTGRES_ENCENDIDO_POR_EL_PIPELINE'], 'true'))"
PUBLICAR = CARPETA / "plantillas" / "imagenes" / "publicar.yml"


def tfvars_de(api=API_NUEVA, web=WEB_NUEVA, psql=PSQL):
    """imagenes.tfvars como lo arma plantillas/imagenes/publicar.yml."""
    return f'imagen_api = "{api}"\nimagen_web = "{web}"\nimagen_psql = "{psql}"\n'


def json_de(commit, **cambios):
    """imagenes.json como lo arma plantillas/imagenes/publicar.yml, con `cambios` (None quita la clave)."""
    datos = {"version": VERSION, "commit": commit, "imagen_api": API_NUEVA, "imagen_web": WEB_NUEVA, "imagen_psql": PSQL, **cambios}
    return json.dumps({k: v for k, v in datos.items() if v is not None}, indent=2) + "\n"


def artefacto_de_publicar(commit):
    """El artefacto que arman los printf de verdad de plantillas/imagenes/publicar.yml: de la primera línea `printf 'imagen_api` a la
    que termina en `> "$SALIDA/imagenes.json"`, corridas con bash. Si publicar.yml cambia el formato, el despliegue lo tiene que leer."""
    lineas = PUBLICAR.read_text(encoding="utf-8").splitlines()
    inicio = next(i for i, l in enumerate(lineas) if l.strip().startswith("printf 'imagen_api"))
    fin = next(i for i in range(inicio, len(lineas)) if lineas[i].rstrip().endswith('> "$SALIDA/imagenes.json"'))
    script = "set -euo pipefail\n" + textwrap.dedent("\n".join(lineas[inicio:fin + 1])) + "\n"
    with tempfile.TemporaryDirectory() as salida:
        entorno = {"PATH": os.environ["PATH"], "LANG": "C.UTF-8", "SALIDA": salida, "api": API_NUEVA, "web": WEB_NUEVA, "psql": PSQL,
                   "version": VERSION, "commit": commit}
        subprocess.run(["bash", "-c", script], env=entorno, capture_output=True, text=True, stdin=subprocess.DEVNULL, check=True,
                       timeout=30)
        return {n: (pathlib.Path(salida) / n).read_text(encoding="utf-8") for n in ("imagenes.tfvars", "imagenes.json")}


# --- lectura de los YAML -------------------------------------------------------------------------------------------------------
CLAVE = re.compile(r"^([A-Za-z_][\w.-]*):(\s|$)")


def escalar(valor):
    valor = valor.strip()
    if valor[:1] in ("'", '"'):
        return valor[1:-1] if len(valor) > 1 and valor[-1] == valor[0] else valor
    return re.sub(r"\s+#.*$", "", valor)


class Yaml:
    """El YAML de esta carpeta: mapas, listas con guion, escalares en línea y bloques `|`. Sin flujo, anclas ni etiquetas."""

    def __init__(self, texto):
        self.lineas, self.i = texto.splitlines(), 0

    def leer(self):
        self._saltar()
        if self.i >= len(self.lineas):
            return None
        nodo = self._nodo(self._sangria())
        self._saltar()
        if self.i < len(self.lineas):
            raise ValueError(f"línea {self.i + 1} fuera de lugar: {self.lineas[self.i]!r}")
        return nodo

    def _saltar(self):
        while self.i < len(self.lineas) and (not self.lineas[self.i].strip() or self.lineas[self.i].lstrip().startswith("#")):
            self.i += 1

    def _sangria(self):
        return len(self.lineas[self.i]) - len(self.lineas[self.i].lstrip(" "))

    def _es_item(self):
        return self.lineas[self.i].lstrip(" ").startswith("- ")

    def _nodo(self, sangria):
        return self._lista(sangria) if self._es_item() else self._mapa(sangria)

    def _lista(self, sangria):
        lista = []
        while True:
            self._saltar()
            if self.i >= len(self.lineas) or self._sangria() != sangria or not self._es_item():
                return lista
            resto = self.lineas[self.i].lstrip(" ")[2:]
            if CLAVE.match(resto):
                self.lineas[self.i] = " " * (sangria + 2) + resto
                lista.append(self._mapa(sangria + 2))
            else:
                lista.append(escalar(resto))
                self.i += 1

    def _mapa(self, sangria):
        mapa = {}
        while True:
            self._saltar()
            if self.i >= len(self.lineas) or self._sangria() != sangria or self._es_item():
                return mapa
            limpia = self.lineas[self.i].strip()
            m = CLAVE.match(limpia)
            if not m:
                raise ValueError(f"línea {self.i + 1}: se esperaba una clave: {self.lineas[self.i]!r}")
            clave, crudo = m.group(1), re.sub(r"\s+#.*$", "", limpia[m.end():].strip())
            if clave in mapa:
                raise ValueError(f"línea {self.i + 1}: clave repetida {clave}")
            self.i += 1
            if crudo in ("|", "|-"):
                mapa[clave] = self._bloque(sangria)
            elif crudo:
                mapa[clave] = escalar(crudo)
            else:
                self._saltar()
                sigue = self.i < len(self.lineas) and (self._sangria() > sangria or (self._sangria() == sangria and self._es_item()))
                mapa[clave] = self._nodo(self._sangria()) if sigue else None

    def _bloque(self, sangria):
        lineas = []
        while self.i < len(self.lineas) and (not self.lineas[self.i].strip()
                                              or len(self.lineas[self.i]) - len(self.lineas[self.i].lstrip(" ")) > sangria):
            lineas.append(self.lineas[self.i])
            self.i += 1
        while lineas and not lineas[-1].strip():
            lineas.pop()
        return textwrap.dedent("\n".join(lineas)) + "\n"


def leer(texto):
    return Yaml(texto).leer()


def cargar_textos():
    """{ruta bajo .azure-pipelines: texto} de despliegue.yml, plantillas/despliegue/*.yml y plantillas/infra.yml."""
    textos = {}
    for ruta in [CARPETA / PIPELINE, CARPETA / INFRA, *sorted((CARPETA / PLANTILLAS).glob("*.yml"))]:
        if ruta.is_file():
            textos[ruta.relative_to(CARPETA).as_posix()] = ruta.read_text(encoding="utf-8")
    return textos


def renderizar(texto, valores):
    """La plantilla con sus `${{ parameters.x }}` reemplazados, como Azure al compilar (un booleano queda True o False)."""
    definiciones = {p["name"]: p for p in (leer(texto) or {}).get("parameters") or []}
    final = {}
    for nombre, d in definiciones.items():
        if nombre in valores:
            valor = valores[nombre]
        elif "default" in d:
            valor = d["default"]
        else:
            raise ValueError(f"falta el parámetro {nombre}")
        if d.get("type") == "boolean":
            valor = {"true": "True", "false": "False", "True": "True", "False": "False"}[str(valor)]
        if d.get("values") and valor not in d["values"]:
            raise ValueError(f"el parámetro {nombre} no acepta {valor}")
        final[nombre] = str(valor)
    sobran = set(valores) - set(definiciones)
    if sobran:
        raise ValueError(f"parámetros que la plantilla no declara: {sorted(sobran)}")
    return re.sub(r"\$\{\{\s*parameters\.(\w+)\s*\}\}", lambda m: final[m.group(1)], texto)


def trabajo_del_pipeline(textos, parametros=None):
    """(trabajo, pasos) del ambiente que usa la etapa `uat`, con las plantillas de pasos ya expandidas. `parametros` reemplaza los
    de despliegue.yml (por ejemplo, para producción)."""
    etapa = leer(textos[PIPELINE])["stages"][0]
    uso = etapa["jobs"][0]
    plantilla = uso["template"]
    valores = dict(parametros if parametros is not None else uso.get("parameters") or {})
    trabajo = leer(renderizar(textos[plantilla], valores))["jobs"][0]
    pasos = []
    for paso in trabajo["strategy"]["runOnce"]["deploy"]["steps"]:
        if "template" in paso:
            ruta = f"{PLANTILLAS}/{paso['template']}"
            pasos += leer(renderizar(textos[ruta], paso.get("parameters") or {}))["steps"]
        else:
            pasos.append(paso)
    return trabajo, pasos


def script_de(paso):
    return paso.get("script") or (paso.get("inputs") or {}).get("inlineScript")


def es_instalacion(paso):
    return "opentofu/releases/download" in (paso.get("script") or "")


# --- revisión de la forma ------------------------------------------------------------------------------------------------------
def revisar_pipeline(texto):
    fallas = []
    try:
        p = leer(texto)
    except ValueError as e:
        return [f"{PIPELINE} no se lee: {e}"]
    if p.get("trigger") != "none":
        fallas.append(f"{PIPELINE}: el disparo de ramas debe ser `trigger: none` (lo dispara solo la corrida de imagenes)")
    if p.get("pr") != "none":
        fallas.append(f"{PIPELINE}: debe llevar `pr: none` (no corre en ningún PR)")
    if "schedules" in p:
        fallas.append(f"{PIPELINE}: no puede tener schedules")
    recurso = [{"pipeline": "imagenes", "source": "imagenes", "trigger": {"branches": {"include": ["refs/tags/v*"]}}}]
    if p.get("resources") != {"pipelines": recurso}:
        fallas.append(f"{PIPELINE}: el único recurso es la corrida de imagenes sobre refs/tags/v*; hay {p.get('resources')}")
    if p.get("lockBehavior") != "sequential":
        fallas.append(f"{PIPELINE}: falta `lockBehavior: sequential` (dos despliegues no van a la vez)")
    if not isinstance(p.get("pool"), dict):
        fallas.append(f"{PIPELINE}: falta el pool de primer nivel")
    if "variables" in p or "parameters" in p:
        fallas.append(f"{PIPELINE}: sin variables ni parámetros de primer nivel (no se cambian al encolar)")
    uso = {"template": AMBIENTE, "parameters": {"ambiente": "uat", "conexion": CONEXION, "postgres_apagado": "true"}}
    etapas = p.get("stages") or []
    if [e.get("stage") for e in etapas] != ["uat"]:
        fallas.append(f"{PIPELINE}: la única etapa es `uat`; hay {[e.get('stage') for e in etapas]}")
    else:
        etapa = etapas[0]
        if etapa.get("variables") != [{"group": "despliegue-uat"}]:
            fallas.append(f"{PIPELINE}: la etapa uat lee solo el grupo de variables despliegue-uat")
        if etapa.get("jobs") != [uso]:
            fallas.append(f"{PIPELINE}: la etapa uat corre solo {AMBIENTE} con {uso['parameters']}; hay {etapa.get('jobs')}")
        sobran = set(etapa) - {"stage", "displayName", "variables", "jobs"}
        if sobran:
            fallas.append(f"{PIPELINE}: la etapa uat no lleva {sorted(sobran)} (ni condición ni dependencias)")
    return fallas


def variables_de_opentofu(texto):
    version = re.search(r"^\s+OPENTOFU_VERSION: (\S+)$", texto, re.M)
    suma = re.search(r"^\s+OPENTOFU_SHA256: ([0-9a-f]{64})$", texto, re.M)
    return (version.group(1) if version else None, suma.group(1) if suma else None)


def revisar_plantillas(textos, versiones):
    fallas = []
    try:
        trabajo, pasos = trabajo_del_pipeline(textos)
    except (ValueError, KeyError, TypeError, IndexError) as e:
        return [f"la plantilla del ambiente no se lee: {e!r}"]
    for clave, valor in (("environment", "uat"), ("deployment", "uat")):
        if trabajo.get(clave) != valor:
            fallas.append(f"{AMBIENTE}: el trabajo de despliegue va en el environment del ambiente ({clave}: {trabajo.get(clave)})")
    if trabajo.get("workspace") != {"clean": "all"}:
        fallas.append(f"{AMBIENTE}: el trabajo empieza con el espacio de trabajo limpio (workspace: clean: all)")
    for clave in ("pool", "condition", "continueOnError", "dependsOn"):
        if clave in trabajo:
            fallas.append(f"{AMBIENTE}: el trabajo no lleva `{clave}`")
    if (trabajo.get("timeoutInMinutes"), trabajo.get("cancelTimeoutInMinutes")) != ("60", "15"):
        fallas.append(f"{AMBIENTE}: el trabajo lleva timeoutInMinutes: 60 y cancelTimeoutInMinutes: 15 (para apagar PostgreSQL al cancelar)")
    # AZURE_SUSCRIPCION y AZURE_INQUILINO son variables secretas del grupo: solo llegan por `env:` con su mismo nombre.
    for ruta in (AMBIENTE, APLICAR):
        for linea in textos[ruta].splitlines():
            for variable in ("AZURE_SUSCRIPCION", "AZURE_INQUILINO"):
                if f"$({variable})" in linea and linea.strip() != f"{variable}: $({variable})":
                    fallas.append(f"{ruta}: {variable} es secreta: solo va en `env:` como `{variable}: $({variable})`: {linea.strip()}")
            if re.search(r'(fallo|echo) "[^"]*\$\{?id\b', linea):
                fallas.append(f"{ruta}: un mensaje no imprime el id de un recurso (lleva la suscripción): {linea.strip()}")
    if set(trabajo["strategy"]) != {"runOnce"} or set(trabajo["strategy"]["runOnce"]) != {"deploy"}:
        fallas.append(f"{AMBIENTE}: solo runOnce con deploy (sin ganchos que corran otros pasos)")
    # OpenTofu: lo mismo que plantillas/infra.yml y lo que exige infra/azure.
    propio, infra = variables_de_opentofu(textos[AMBIENTE]), variables_de_opentofu(textos.get(INFRA, ""))
    if None in propio or propio != infra:
        fallas.append(f"{AMBIENTE}: OpenTofu con la misma versión y suma que {INFRA}: {propio} y {infra}")
    exigida = re.search(r'required_version\s*=\s*"=\s*([0-9.]+)"', versiones or "")
    if not exigida or exigida.group(1) != propio[0]:
        fallas.append(f"{AMBIENTE}: OpenTofu {propio[0]} no es el que exige infra/azure/versiones.tf")
    instalar_infra = [s for s in (p.get("script") for p in leer(textos.get(INFRA, "jobs:\n  - job: x\n")).get("jobs")[0].get("steps") or [])
                      if s and "opentofu/releases/download" in s]
    instalar = [p for p in pasos if es_instalacion(p)]
    if len(instalar) != 1 or len(instalar_infra) != 1 or instalar[0]["script"] != instalar_infra[0]:
        fallas.append(f"{AMBIENTE}: el paso que instala OpenTofu es el mismo de {INFRA} (descarga y suma verificada)")
    # Cada paso.
    tipos = []
    for n, paso in enumerate(pasos):
        nombre = paso.get("displayName") or f"paso {n + 1}"
        ultimo = n == len(pasos) - 1
        condicion = paso.get("condition")
        if ultimo and condicion != CONDICION_APAGAR:
            fallas.append(f"{AMBIENTE}: el último paso (apagar PostgreSQL) lleva condition: {CONDICION_APAGAR}")
        if not ultimo and condicion is not None:
            fallas.append(f"{AMBIENTE}: {nombre}: solo el último paso lleva condición; este tiene {condicion}")
        for clave in ("continueOnError", "enabled", "retryCountOnTaskFailure"):
            if clave in paso:
                fallas.append(f"{AMBIENTE}: {nombre}: no lleva `{clave}`")
        if "task" in paso:
            tipos.append(paso["task"])
        else:
            tipos.append(next(iter(paso)))
        script = script_de(paso)
        if script is None:
            continue
        # La instalación de OpenTofu es la de plantillas/infra.yml, igual letra por letra (arriba).
        if not script.startswith("set -euo pipefail\n") and not es_instalacion(paso):
            fallas.append(f"{AMBIENTE}: {nombre}: el script empieza con `set -euo pipefail`")
        if TRAZA.search(script):
            fallas.append(f"{AMBIENTE}: {nombre}: un script no lleva traza (set -x)")
        for prohibido in ("az login", "-auto-approve", "destroy", "docker", "$(idToken)", "--yes"):
            if prohibido in script:
                fallas.append(f"{AMBIENTE}: {nombre}: un script no usa `{prohibido}`")
        if re.search(r"az containerapp job start\b[^\n]*--(image|command|args|env-vars|yaml)", script):
            fallas.append(f"{AMBIENTE}: {nombre}: caj-migrar corre con su plantilla, sin cambiarle la imagen ni el comando")
        lineas_token = [l.strip() for l in script.splitlines() if re.search(r"idToken|servicePrincipalId|ARM_OIDC", l)]
        if paso.get("task") == "AzureCLI@2":
            entradas = paso.get("inputs") or {}
            esperado = {"azureSubscription": CONEXION, "scriptType": "bash", "scriptLocation": "inlineScript", "visibleAzLogin": "false"}
            for clave, valor in esperado.items():
                if entradas.get(clave) != valor:
                    fallas.append(f"{AMBIENTE}: {nombre}: AzureCLI@2 con {clave}: {valor}; tiene {entradas.get(clave)}")
            usa_tofu = re.search(r"(^|[\s(|])tofu ", script) is not None
            if usa_tofu != (entradas.get("addSpnToEnvironment") == "true"):
                fallas.append(f"{AMBIENTE}: {nombre}: el token federado llega solo a los pasos que corren OpenTofu (addSpnToEnvironment)")
            lineas_token = [l for l in lineas_token if l != HAY_TOKEN or "tofu init" not in script]
            if lineas_token != ([LINEA_DEL_TOKEN] if usa_tofu else []):
                fallas.append(f"{AMBIENTE}: {nombre}: el token federado se usa solo en la línea {LINEA_DEL_TOKEN!r}; hay {lineas_token}")
        elif lineas_token:
            fallas.append(f"{AMBIENTE}: {nombre}: un paso fuera de AzureCLI@2 no nombra el token")
    esperados = ["checkout", "download", "script", "script", "DownloadSecureFile@1"] + ["AzureCLI@2"] * 8
    if tipos != esperados:
        fallas.append(f"{AMBIENTE}: los pasos son {esperados}; hay {tipos}")
    # Los tres planes y el único apply.
    usos = [(p.get("parameters") or {}) for p in leer(renderizar(textos[AMBIENTE], {"ambiente": "uat", "conexion": CONEXION}))
            ["jobs"][0]["strategy"]["runOnce"]["deploy"]["steps"] if p.get("template") == "aplicar.yml"]
    fases = [(u.get("fase"), u.get("objetivo")) for u in usos]
    if fases != FASES:
        fallas.append(f"{AMBIENTE}: tres planes, en orden: {FASES}; hay {fases}")
    aplicados = [(ruta, l.strip()) for ruta, t in textos.items() if ruta.startswith(PLANTILLAS) for l in t.splitlines()
                 if re.search(r"tofu\s+apply", l) and not l.lstrip().startswith("#")]
    if aplicados != [(APLICAR, APLICAR_EL_PLAN)]:
        fallas.append(f"`tofu apply` va una sola vez, en {APLICAR}, con el plan guardado: {APLICAR_EL_PLAN}; hay {aplicados}")
    return fallas


def revisar_forma(textos, versiones):
    faltan = [r for r in (PIPELINE, AMBIENTE, APLICAR, INFRA) if r not in textos]
    if faltan:
        return [f"despliegue: falta {r}" for r in faltan]
    return revisar_pipeline(textos[PIPELINE]) + revisar_plantillas(textos, versiones)


# --- la Azure simulada y los programas falsos -----------------------------------------------------------------------------------
COMUN_FALSO = """import json, os, sys
argv = sys.argv[1:]
with open(os.environ["MUNDO"], encoding="utf-8") as f:
    m = json.load(f)
def guardar():
    with open(os.environ["MUNDO"], "w", encoding="utf-8") as f:
        json.dump(m, f)
def registrar(texto):
    with open(os.environ["REGISTRO"], "a", encoding="utf-8") as f:
        f.write(texto + "\\n")
with open(os.environ["LLAMADAS"], "a", encoding="utf-8") as f:
    f.write(json.dumps({"programa": PROGRAMA, "argv": argv}) + "\\n")
def op(nombre):
    return argv[argv.index(nombre) + 1] if nombre in argv else None
def falla(clave):
    if clave in m["fallar"]:
        print(f"ERROR: {clave} (falso)", file=sys.stderr)
        sys.exit(1)
"""

AZ_FALSO = COMUN_FALSO + """
consulta = op("--query")
if argv[-2:] != ["--output", "tsv"] and argv[-3:-1] != ["--output", "tsv"] and argv[-2:] != ["--output", "none"]:
    sys.exit("az falso: cada orden termina con --output tsv o --output none")
if argv[:2] == ["account", "show"]:
    print({"id": m["sesion"]["suscripcion"], "tenantId": m["sesion"]["inquilino"]}[consulta])
elif argv[:2] == ["postgres", "flexible-server"]:
    if op("--ids") != m["postgres"]["id"]:
        sys.exit("az falso: otro servidor de PostgreSQL")
    if argv[2] == "show" and consulta == "state":
        print(m["postgres"]["estado"])
    elif argv[2] in ("start", "stop"):
        registrar(f"postgres {argv[2]}")
        if f"postgres {argv[2]}" in m["fallar"]:
            # Un arranque o un apagado que falla a medias deja el servidor en camino.
            m["postgres"]["estado"] = {"start": "Starting", "stop": "Stopping"}[argv[2]]
            guardar()
        falla(f"postgres {argv[2]}")
        m["postgres"]["estado"] = {"start": "Ready", "stop": "Stopped"}[argv[2]]
        guardar()
    else:
        sys.exit("az falso: orden de PostgreSQL desconocida")
elif argv[:3] == ["containerapp", "job", "start"]:
    if sorted(a for a in argv[3:] if a.startswith("-")) != ["--name", "--output", "--query", "--resource-group"]:
        sys.exit("az falso: caj-migrar arranca solo con su nombre y su grupo, sin cambiar su plantilla")
    ident = f"/subscriptions/{m['sesion']['suscripcion']}/resourceGroups/{op('--resource-group')}/providers/Microsoft.App/jobs/{op('--name')}"
    registrar(f"migrar {m['trabajos'][ident]['imagen']}")
    m["ejecucion"] = 0
    guardar()
    print("caj-migrar-prueba-ej1")
elif argv[:4] == ["containerapp", "job", "execution", "show"]:
    if (op("--name"), op("--resource-group"), op("--job-execution-name"), consulta) != ("caj-migrar-prueba", "rg-prueba-x", "caj-migrar-prueba-ej1", "properties.status"):
        sys.exit("az falso: otra ejecución")
    k = m["ejecucion"]
    m["ejecucion"] = k + 1
    guardar()
    print(m["ejecuciones"][min(k, len(m["ejecuciones"]) - 1)])
elif argv[:3] == ["containerapp", "job", "show"] and consulta == "properties.template.containers[0].image":
    print(m["trabajos"][op("--ids")]["imagen"])
elif argv[:2] == ["containerapp", "show"]:
    app = m["apps"][op("--ids")]
    print({"properties.template.containers[0].image": app["imagen"], "properties.latestRevisionName": app["ultima"],
           "properties.latestReadyRevisionName": app["lista"]}[consulta])
else:
    sys.exit("az falso: orden desconocida: " + " ".join(argv))
"""

TOFU_FALSO = COMUN_FALSO + """
e = os.environ
if (e.get("ARM_USE_OIDC"), e.get("ARM_OIDC_TOKEN"), e.get("ARM_CLIENT_ID"), e.get("ARM_TENANT_ID")) != ("true", m["token"], m["cliente"], m["sesion"]["inquilino"]):
    sys.exit("tofu falso: sin las credenciales federadas de la sesión (ARM_USE_OIDC, ARM_OIDC_TOKEN, ARM_CLIENT_ID, ARM_TENANT_ID)")
datos = e.get("TF_DATA_DIR")
if datos != m["datos"] or os.getcwd() != m["carpeta"]:
    sys.exit(f"tofu falso: corre en {os.getcwd()} con TF_DATA_DIR {datos}, no en infra/azure con la carpeta de trabajo del despliegue")
if argv[0] != "init" and not os.path.isfile(os.path.join(datos, "iniciado")):
    sys.exit("tofu falso: falta tofu init")
def tfvars(ruta):
    valores = {}
    with open(ruta, encoding="utf-8") as f:
        for linea in f:
            if linea.strip():
                clave, _, valor = linea.partition("=")
                valores[clave.strip()] = valor.strip().strip('"')
    return valores
if argv[0] == "init":
    if "-lockfile=readonly" not in argv or "-input=false" not in argv:
        sys.exit("tofu falso: init sin -lockfile=readonly o sin -input=false")
    m["init"] = [a for a in argv if a.startswith("-backend-config=")]
    os.makedirs(datos, exist_ok=True)
    open(os.path.join(datos, "iniciado"), "w").close()
    registrar("tofu init")
elif argv[0] == "output" and argv[1] == "-raw":
    print(m["salidas"][argv[2]], end="")
elif argv[0] == "plan":
    salida = [a[len("-out="):] for a in argv if a.startswith("-out=")]
    variables, archivos = {}, []
    for a in argv[1:]:
        if a.startswith("-var-file="):
            archivos.append(a[len("-var-file="):])
            variables.update(tfvars(archivos[-1]))
        elif a.startswith("-var="):
            clave, _, valor = a[len("-var="):].partition("=")
            variables[clave] = valor
    plan = {"ruta": salida[0], "objetivos": [a[len("-target="):] for a in argv if a.startswith("-target=")],
            "variables": variables, "archivos": archivos}
    with open(salida[0], "w", encoding="utf-8") as f:
        json.dump(plan, f)
    m["planes"].append(plan)
    registrar("tofu plan " + (",".join(plan["objetivos"]) or "todo"))
    print("Plan: (falso)")
elif argv[0] == "show" and argv[1] == "-json":
    if argv[2:]:
        if argv[2] not in [p["ruta"] for p in m["planes"]]:
            sys.exit("tofu falso: ese plan no existe")
        print(json.dumps({"format_version": "1.2", "resource_changes": m["cambios"]}))
    else:
        print(json.dumps({"values": {"root_module": {"resources": [{"address": a, "values": {"id": i}} for a, i in m["estado"].items()]}}}))
elif argv[0] == "apply":
    planes = [p for p in m["planes"] if p["ruta"] == argv[-1]]
    if not planes or argv[-1] in m["aplicados"]:
        sys.exit("tofu falso: apply sin un plan guardado sin aplicar")
    plan = planes[0]
    m["aplicados"].append(argv[-1])
    for direccion in plan["objetivos"] or list(m["estado"]):
        ident = m["estado"][direccion]
        if direccion in m["apply_omite"]:
            continue
        if direccion.startswith("azurerm_container_app_job."):
            m["trabajos"][ident]["imagen"] = plan["variables"]["imagen_psql" if direccion.endswith(".psql") else "imagen_api"]
        elif direccion.startswith("azurerm_container_app."):
            app = m["apps"][ident]
            app["imagen"] = plan["variables"]["imagen_" + ("api" if direccion.endswith(".api") else "web")]
            app["ultima"] = f"rev-{len(m['aplicados'])}"
            if direccion not in m["revision_no_lista"]:
                app["lista"] = app["ultima"]
    registrar("tofu apply " + (",".join(plan["objetivos"]) or "todo"))
else:
    sys.exit("tofu falso: orden desconocida: " + " ".join(argv))
guardar()
"""

CURL_FALSO = COMUN_FALSO + """
if not {"--fail", "--silent", "--show-error"} <= set(argv) or op("--proto") != "=https":
    sys.exit("curl falso: sin --fail, --silent, --show-error o --proto =https")
registrar("salud " + argv[-1])
respuesta = m["salud"].get(argv[-1])
if respuesta is None:
    print("curl: (7) Failed to connect (falso)", file=sys.stderr)
    sys.exit(7)
sys.stdout.write(respuesta)
"""

SLEEP_FALSO = "import time\ntime.sleep(0.05)\n"


def git(cwd, *args):
    entorno = {"PATH": os.environ["PATH"], "HOME": str(cwd), "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull,
               "GIT_AUTHOR_NAME": "prueba", "GIT_AUTHOR_EMAIL": "prueba@ejemplo.invalid", "GIT_COMMITTER_NAME": "prueba",
               "GIT_COMMITTER_EMAIL": "prueba@ejemplo.invalid"}
    r = subprocess.run(["git", *args], cwd=cwd, env=entorno, capture_output=True, text=True, stdin=subprocess.DEVNULL, check=True)
    return r.stdout.strip()


class Banco:
    """Carpeta temporal con los programas falsos y un repositorio de ejemplo (el checkout del despliegue, con infra/azure)."""

    def __init__(self, tmp):
        self.tmp = tmp
        self.bin = tmp / "bin"
        self.bin.mkdir()
        for nombre, texto in (("az", AZ_FALSO), ("tofu", TOFU_FALSO), ("curl", CURL_FALSO), ("sleep", SLEEP_FALSO)):
            ruta = self.bin / nombre
            prefijo = "" if nombre == "sleep" else f"PROGRAMA = {nombre!r}\n"
            ruta.write_text(f"#!{sys.executable} -ISB\n" + prefijo + texto, encoding="utf-8")
            ruta.chmod(0o755)
        self.repo = tmp / "fuentes"
        (self.repo / "infra" / "azure").mkdir(parents=True)
        (self.repo / "infra" / "azure" / "versiones.tf").write_text("# ejemplo\n", encoding="utf-8")
        git(self.repo, "init", "-q", "-b", "main")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-q", "-m", "ejemplo")
        self.head = git(self.repo, "rev-parse", "HEAD")
        self.contador = count(1)

    def escenario(self):
        """Lo de una corrida buena: las variables de Azure DevOps, el artefacto, el archivo seguro y la Azure simulada."""
        return {
            "variables": {"Build.Reason": "ResourceTrigger", "Build.SourceBranch": f"refs/tags/{VERSION}",
                          "resources.pipeline.imagenes.sourceBranch": f"refs/tags/{VERSION}",
                          "resources.pipeline.imagenes.runID": CORRIDA, "AZURE_SUSCRIPCION": SUS, "AZURE_INQUILINO": INQ,
                          "ESTADO_GRUPO": "rg-estado-prueba", "ESTADO_CUENTA": "stestadoprueba"},
            "parametros": None,
            "artefacto": {"imagenes.tfvars": tfvars_de(), "imagenes.json": json_de(self.head)},
            "seguros": {"uat.tfvars": DATOS_DEL_AMBIENTE},
            "mundo": {
                "token": TOKEN, "cliente": CLIENTE, "sesion": {"suscripcion": SUS, "inquilino": INQ},
                "postgres": {"id": ID_PG, "estado": "Stopped"},
                "trabajos": {ID_MIGRAR: {"imagen": API_VIEJA}, ID_TAREAS: {"imagen": API_VIEJA}, ID_PSQL: {"imagen": PSQL_VIEJA}},
                "apps": {ID_API: {"imagen": API_VIEJA, "ultima": "rev-0", "lista": "rev-0"},
                         ID_WEB: {"imagen": WEB_VIEJA, "ultima": "rev-0", "lista": "rev-0"}},
                "ejecuciones": ["Running", "Succeeded"],
                "salud": {URL_API + "/salud": '{"estado":"ok"}', URL_WEB + "/salud": '{"estado":"ok"}\n'},
                "cambios": [{"address": "azurerm_container_app.api", "type": "azurerm_container_app", "change": {"actions": ["update"]}}],
                "estado": {"azurerm_postgresql_flexible_server.datos": ID_PG, "azurerm_container_app_job.migrar": ID_MIGRAR,
                           "azurerm_container_app_job.tareas": ID_TAREAS, "azurerm_container_app_job.psql": ID_PSQL,
                           "azurerm_container_app.api": ID_API,
                           "azurerm_container_app.web": ID_WEB},
                "salidas": {"id_de_postgres": ID_PG, "url_del_api": URL_API, "url_de_la_web": URL_WEB},
                "fallar": [], "apply_omite": [], "revision_no_lista": [], "planes": [], "aplicados": [],
            },
            # Las esperas, cortas: el `sleep` falso duerme 0,05 s y SECONDS de bash cuenta de verdad.
            "entorno": {"ESPERA": "4", "PAUSA": "1"},
        }

    def correr(self, textos, esc):
        """Corre los pasos del trabajo como el agente. Devuelve {pasos: [(nombre, estado)], salida, registro, llamadas, mundo,
        resumenes, conexiones, init, planes}."""
        caso = self.tmp / f"caso-{next(self.contador)}"
        temporal, espacio = caso / "agente-tmp", caso / "pipeline"
        temporal.mkdir(parents=True)
        espacio.mkdir()
        mundo_ruta, registro, llamadas = caso / "mundo.json", caso / "registro.txt", caso / "llamadas.jsonl"
        mundo = dict(esc["mundo"], datos=str(temporal / "despliegue" / "tofu"), carpeta=str(self.repo / "infra" / "azure"))
        mundo_ruta.write_text(json.dumps(mundo), encoding="utf-8")
        variables = {"Agent.TempDirectory": str(temporal), "Pipeline.Workspace": str(espacio), "Build.SourcesDirectory": str(self.repo),
                     **esc["variables"]}
        # Un valor vacío (`OBJETIVO:` en la fase todo) llega como cadena vacía, como en el agente.
        expandir = lambda v: "" if v is None else re.sub(r"\$\(([\w.]+)\)", lambda m: variables.get(m.group(1), m.group(0)), str(v))
        trabajo, pasos = trabajo_del_pipeline(textos, esc["parametros"])
        base = {"PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}", "HOME": str(caso), "TMPDIR": str(temporal), "LANG": "C.UTF-8",
                "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull, "MUNDO": str(mundo_ruta),
                "REGISTRO": str(registro), "LLAMADAS": str(llamadas)}
        resultado = {"pasos": [], "salida": "", "resumenes": [], "conexiones": []}
        fallo = False
        for n, paso in enumerate(pasos):
            nombre = paso.get("displayName") or next(iter(paso))
            if not corre(paso.get("condition"), fallo, variables):
                resultado["pasos"].append((nombre, "saltado"))
                continue
            entorno = dict(base)
            entorno.update({k.upper().replace(".", "_"): expandir(v) for k, v in (trabajo.get("variables") or {}).items()})
            entorno.update({k: expandir(v) for k, v in (paso.get("env") or {}).items()})
            entorno.update(esc["entorno"])
            codigo, salida = 0, ""
            if "checkout" in paso or es_instalacion(paso):
                pass
            elif "download" in paso:
                destino = espacio / paso["download"] / paso.get("artifact", "")
                destino.mkdir(parents=True)
                for archivo, contenido in esc["artefacto"].items():
                    (destino / archivo).write_text(contenido, encoding="utf-8")
            elif paso.get("task") == "DownloadSecureFile@1":
                nombre_seguro = expandir(paso["inputs"]["secureFile"])
                if nombre_seguro in esc["seguros"]:
                    ruta = temporal / "seguros" / nombre_seguro
                    ruta.parent.mkdir(exist_ok=True)
                    ruta.write_text(esc["seguros"][nombre_seguro], encoding="utf-8")
                    variables[f"{paso['name']}.secureFilePath"] = str(ruta)
                else:
                    codigo, salida = 1, f"no existe el archivo seguro {nombre_seguro}\n"
            elif "script" in paso or paso.get("task") == "AzureCLI@2":
                entradas = paso.get("inputs") or {}
                if paso.get("task") == "AzureCLI@2":
                    resultado["conexiones"].append(entradas.get("azureSubscription"))
                    if entradas.get("addSpnToEnvironment") == "true":
                        # Una conexión de identidad federada da idToken; una de secreto, no.
                        entorno.update(servicePrincipalId=CLIENTE, tenantId=INQ, **({} if esc.get("sin_token") else {"idToken": TOKEN}))
                cwd = expandir(entradas.get("workingDirectory") or paso.get("workingDirectory") or str(self.repo))
                archivo = caso / f"paso-{n}.sh"
                archivo.write_text(expandir(script_de(paso)), encoding="utf-8")
                # Sin la entrada de quien corre la prueba: en el agente es una tubería que nunca se cierra (filtros_regresion.py).
                r = subprocess.run(["bash", str(archivo)], cwd=cwd, env=entorno, capture_output=True, text=True,
                                   stdin=subprocess.DEVNULL, timeout=60)
                codigo, salida = r.returncode, r.stdout + r.stderr
                for linea in r.stdout.splitlines():
                    v = re.search(r"##vso\[task\.setvariable variable=([\w.]+)\](.*)$", linea)
                    if v:
                        variables[v.group(1)] = v.group(2)
                    s = re.search(r"##vso\[task\.uploadsummary\](.*)$", linea)
                    if s:
                        resultado["resumenes"].append(pathlib.Path(s.group(1)).read_text(encoding="utf-8"))
            else:
                codigo, salida = 1, f"paso desconocido: {paso}\n"
            resultado["salida"] += f"== {nombre}\n{salida}"
            resultado["pasos"].append((nombre, "ok" if codigo == 0 else "falla"))
            fallo = fallo or codigo != 0
        final = json.loads(mundo_ruta.read_text(encoding="utf-8"))
        lineas = registro.read_text(encoding="utf-8").splitlines() if registro.is_file() else []
        # Las consultas repetidas a /salud cuentan una vez.
        resultado["registro"] = [l for i, l in enumerate(lineas) if i == 0 or l != lineas[i - 1]]
        resultado["llamadas"] = [json.loads(l) for l in llamadas.read_text(encoding="utf-8").splitlines()] if llamadas.is_file() else []
        resultado.update(mundo=final, init=final.get("init"), planes=final["planes"], fallo=fallo)
        # El token federado solo puede estar en la Azure simulada (mundo.json): en ningún archivo que deja la corrida.
        resultado["archivos_con_token"] = sorted(str(a.relative_to(caso)) for a in caso.rglob("*")
                                                 if a.is_file() and a != mundo_ruta and TOKEN in a.read_text(encoding="utf-8", errors="replace"))
        return resultado


def corre(condicion, fallo, variables):
    """Si el agente corre un paso con esa condición: la de siempre (succeeded()), always() o la del último paso."""
    if condicion in (None, "succeeded()"):
        return not fallo
    if condicion == "always()":
        return True
    m = re.fullmatch(r"and\(always\(\), eq\(variables\['([\w.]+)'\], '(\w+)'\)\)", condicion)
    if m:
        return variables.get(m.group(1), "").lower() == m.group(2).lower()
    raise ValueError(f"condición que la prueba no sabe evaluar: {condicion}")


# --- casos de ejecución ---------------------------------------------------------------------------------------------------------
def orden_feliz(encender=True):
    return (["tofu init"] + (["postgres start"] if encender else [])
            + ["tofu plan azurerm_container_app_job.migrar", "tofu apply azurerm_container_app_job.migrar", f"migrar {API_NUEVA}",
               "tofu plan azurerm_container_app.api", "tofu apply azurerm_container_app.api", "tofu plan todo", "tofu apply todo",
               f"salud {URL_API}/salud", f"salud {URL_WEB}/salud"] + (["postgres stop"] if encender else []))


def sin_tofu_ni_azure(r):
    return not [l for l in r["llamadas"] if l["programa"] in ("tofu", "az")]


def casos(banco):
    """[(nombre, cambiar(esc), comprobar(r) -> bool)]: cada caso cambia la corrida buena y dice qué tiene que pasar."""
    def con(**cambios):
        def cambiar(esc):
            for ruta, valor in cambios.items():
                *camino, ultima = ruta.split("__")
                destino = esc
                for parte in camino:
                    destino = destino[parte]
                destino[ALIAS.get(ultima, ultima)] = valor
        return cambiar

    def falla_en(texto, *extra):
        """Falla, con un error del pipeline (##vso[task.logissue type=error]despliegue: …) que dice `texto`, y cumple `extra`."""
        errores = lambda r: [l for l in r["salida"].splitlines() if l.startswith("##vso[task.logissue type=error]despliegue: ")]
        return lambda r: r["fallo"] and any(texto in l for l in errores(r)) and all(c(r) for c in extra)

    apagado_al_final = lambda r: r["mundo"]["postgres"]["estado"] == "Stopped" and r["registro"][-1] == "postgres stop"
    api_sin_tocar = lambda r: r["mundo"]["apps"][ID_API]["imagen"] == API_VIEJA and "tofu plan azurerm_container_app.api" not in r["registro"]
    nada_aplicado = lambda r: not r["mundo"]["aplicados"] and r["mundo"]["postgres"]["estado"] == "Stopped"

    def feliz(r):
        planes = r["planes"]
        rutas = [p["ruta"] for p in planes]
        return (not r["fallo"] and r["registro"] == orden_feliz()
                and [p["objetivos"] for p in planes] == [[f] if f else [] for _, f in FASES]
                and len(set(rutas)) == 3 and r["mundo"]["aplicados"] == rutas
                and all(p["variables"]["imagen_api"] == API_NUEVA and p["variables"]["imagen_web"] == WEB_NUEVA
                        and p["variables"]["imagen_psql"] == PSQL and p["variables"]["ambiente"] == "uat"
                        and p["variables"]["subscription_id"] == SUS and p["variables"]["tenant_id"] == INQ
                        and p["variables"]["ubicacion"] == "region-de-prueba" for p in planes)
                and all(p["archivos"][0].endswith("/uat.tfvars") and p["archivos"][1].endswith("/imagenes/imagenes/imagenes.tfvars")
                        and len(p["archivos"]) == 2 for p in planes)
                and r["init"] == ["-backend-config=resource_group_name=rg-estado-prueba", "-backend-config=storage_account_name=stestadoprueba",
                                  "-backend-config=container_name=tfstate", "-backend-config=key=uat.tfstate",
                                  "-backend-config=use_azuread_auth=true", f"-backend-config=subscription_id={SUS}",
                                  f"-backend-config=tenant_id={INQ}"]
                and r["mundo"]["postgres"]["estado"] == "Stopped"
                and [r["mundo"]["apps"][i]["imagen"] for i in (ID_API, ID_WEB)] == [API_NUEVA, WEB_NUEVA]
                and [r["mundo"]["trabajos"][i]["imagen"] for i in (ID_MIGRAR, ID_TAREAS, ID_PSQL)] == [API_NUEVA, API_NUEVA, PSQL]
                and r["archivos_con_token"] == []
                and set(r["conexiones"]) == {CONEXION} and len(r["conexiones"]) == 8
                and TOKEN not in r["salida"] and not any(TOKEN in " ".join(l["argv"]) for l in r["llamadas"])
                and any(CORRIDA in s and VERSION in s and banco.head in s and API_NUEVA in s and WEB_NUEVA in s and PSQL in s
                        for s in r["resumenes"])
                and any("/salud" in s and API_NUEVA in s for s in r["resumenes"][1:]))

    pg_estado = lambda estado: con(mundo__postgres={"id": ID_PG, "estado": estado})
    rama = lambda valor: con(variables__Build_SourceBranch=valor)
    return [
        ("una corrida buena enciende PostgreSQL, migra con la imagen nueva antes de tocar ca-api, aplica ca-api y después todo, "
         "comprueba /salud y lo apaga", con(), feliz),
        ("con PostgreSQL ya encendido, lo deja encendido y el último paso no entra a Azure", pg_estado("Ready"),
         lambda r: not r["fallo"] and r["registro"] == orden_feliz(False) and r["mundo"]["postgres"]["estado"] == "Ready"
         and len(r["conexiones"]) == 7 and r["pasos"][-1][1] == "saltado"),
        ("PostgreSQL arrancando falla antes del primer plan y no lo apaga", pg_estado("Starting"),
         falla_en("PostgreSQL está", lambda r: r["registro"] == ["tofu init"] and r["mundo"]["postgres"]["estado"] == "Starting")),
        ("PostgreSQL deteniéndose falla antes del primer plan", pg_estado("Stopping"),
         falla_en("PostgreSQL está", lambda r: "tofu plan azurerm_container_app_job.migrar" not in r["registro"])),
        ("si el encendido falla, igual lo apaga al final", con(mundo__fallar=["postgres start"]),
         lambda r: r["fallo"] and r["registro"] == ["tofu init", "postgres start", "postgres stop"]),
        ("caj-migrar que falla detiene el despliegue: ca-api queda con la versión anterior y PostgreSQL se apaga",
         con(mundo__ejecuciones=["Running", "Failed"]), falla_en("caj-migrar terminó en", api_sin_tocar, apagado_al_final)),
        ("caj-migrar que no termina falla por tiempo", con(mundo__ejecuciones=["Running"]),
         falla_en("caj-migrar no terminó", api_sin_tocar, apagado_al_final)),
        ("caj-migrar sin la imagen del artefacto después de su plan falla sin arrancarlo",
         con(mundo__apply_omite=["azurerm_container_app_job.migrar"]),
         falla_en("caj-migrar no tiene la imagen", lambda r: not any(l.startswith("migrar ") for l in r["registro"]), apagado_al_final)),
        ("/salud de la web que no responde falla", con(mundo__salud={URL_API + "/salud": '{"estado":"ok"}'}),
         falla_en("/salud no respondió", apagado_al_final)),
        ("/salud con otra respuesta falla", con(mundo__salud={URL_API + "/salud": '{"estado":"ok"}', URL_WEB + "/salud": "<html>"}),
         falla_en("/salud no respondió")),
        ("ca-web sin el digest nuevo falla", con(mundo__apply_omite=["azurerm_container_app.web"]),
         falla_en("azurerm_container_app.web tiene", apagado_al_final)),
        ("caj-tareas sin el digest nuevo falla", con(mundo__apply_omite=["azurerm_container_app_job.tareas"]),
         falla_en("azurerm_container_app_job.tareas tiene")),
        ("caj-psql sin el digest del artefacto falla", con(mundo__apply_omite=["azurerm_container_app_job.psql"]),
         falla_en("azurerm_container_app_job.psql tiene", apagado_al_final)),
        ("un apagado de PostgreSQL que falla deja la corrida en rojo y pide apagarlo a mano", con(mundo__fallar=["postgres stop"]),
         falla_en("hay que apagarlo a mano", lambda r: "tofu apply todo" in r["registro"] and r["pasos"][-1][1] == "falla")),
        ("id_de_postgres de otra suscripción falla sin encenderlo",
         con(mundo__salidas={"id_de_postgres": ID_PG.replace(SUS, OTRO), "url_del_api": URL_API, "url_de_la_web": URL_WEB}),
         falla_en("id_de_postgres no es un servidor", lambda r: "postgres start" not in r["registro"] and OTRO not in r["salida"])),
        ("caj-migrar de otra suscripción en el estado falla sin arrancarlo",
         lambda esc: (esc["mundo"]["estado"].update({"azurerm_container_app_job.migrar": ID_MIGRAR.replace(SUS, OTRO)}),
                      esc["mundo"]["trabajos"].update({ID_MIGRAR.replace(SUS, OTRO): {"imagen": API_VIEJA}})),
         falla_en("el estado no da el id de caj-migrar", lambda r: not any(l.startswith("migrar ") for l in r["registro"])
                  and OTRO not in r["salida"])),
        ("una revisión de ca-api que no queda lista falla", con(mundo__revision_no_lista=["azurerm_container_app.api"]),
         falla_en("no quedó lista", apagado_al_final)),
        ("un plan que reemplaza PostgreSQL no se aplica",
         con(mundo__cambios=[{"address": "azurerm_postgresql_flexible_server.datos", "type": "azurerm_postgresql_flexible_server",
                              "change": {"actions": ["delete", "create"]}}]),
         falla_en("el plan migrar no se aplica", nada_aplicado, apagado_al_final)),
        ("un plan que borra el Key Vault no se aplica",
         con(mundo__cambios=[{"address": "azurerm_key_vault.secretos", "type": "azurerm_key_vault", "change": {"actions": ["delete"]}}]),
         falla_en("el plan migrar no se aplica", nada_aplicado)),
        ("un plan que reemplaza la base de PostgreSQL no se aplica",
         con(mundo__cambios=[{"address": "azurerm_postgresql_flexible_server_database.alcanzamos",
                              "type": "azurerm_postgresql_flexible_server_database", "change": {"actions": ["create", "delete"]}}]),
         falla_en("el plan migrar no se aplica", nada_aplicado)),
        ("una corrida a mano falla sin entrar a Azure, ni siquiera para apagar PostgreSQL", con(variables__Build_Reason="Manual"),
         falla_en("la corrida no la disparó", sin_tofu_ni_azure, lambda r: r["conexiones"] == [])),
        ("una corrida de la etiqueta (no del recurso) falla", con(variables__Build_Reason="IndividualCI"), falla_en("la corrida no la disparó")),
        ("una corrida programada falla", con(variables__Build_Reason="Schedule"), falla_en("la corrida no la disparó")),
        ("una corrida sobre main falla", rama("refs/heads/main"), falla_en("la corrida no es de la etiqueta", sin_tofu_ni_azure)),
        ("una corrida sobre otra etiqueta falla", rama("refs/tags/v1.2.4"), falla_en("la corrida no es de la etiqueta")),
        ("imagenes sobre main falla",
         con(variables__resources_pipeline_imagenes_sourceBranch="refs/heads/main", variables__Build_SourceBranch="refs/heads/main"),
         falla_en("la corrida de imagenes no es de una etiqueta")),
        ("v1.2.3-rc.1 falla", con(variables__resources_pipeline_imagenes_sourceBranch="refs/tags/v1.2.3-rc.1",
                                  variables__Build_SourceBranch="refs/tags/v1.2.3-rc.1"), falla_en("no es de una etiqueta")),
        ("v01.2.3 falla", con(variables__resources_pipeline_imagenes_sourceBranch="refs/tags/v01.2.3",
                              variables__Build_SourceBranch="refs/tags/v01.2.3"), falla_en("no es de una etiqueta")),
        ("sin el id de la corrida de imagenes falla", con(variables__resources_pipeline_imagenes_runID="$(resources.pipeline.imagenes.runID)"),
         falla_en("falta el id de la corrida")),
        ("un artefacto de otra versión falla",
         con(artefacto__imagenes_json=json_de(banco.head, version="v1.2.2")),
         falla_en("el artefacto es de la versión", sin_tofu_ni_azure)),
        ("un artefacto de otro commit falla",
         con(artefacto__imagenes_json=json_de("f" * 40)),
         falla_en("el checkout no está en el commit")),
        ("digests distintos en imagenes.json e imagenes.tfvars fallan",
         con(artefacto__imagenes_json=json_de(banco.head, imagen_api=API_VIEJA)), falla_en("no traen los mismos digests")),
        ("otro imagen_psql en imagenes.json falla", con(artefacto__imagenes_json=json_de(banco.head, imagen_psql=PSQL_VIEJA)),
         falla_en("no traen los mismos digests")),
        ("un imagenes.json sin imagen_psql (el formato anterior) falla", con(artefacto__imagenes_json=json_de(banco.head, imagen_psql=None)),
         falla_en("imagenes.json no se puede leer")),
        ("un imagenes.json con otra clave falla",
         con(artefacto__imagenes_json=json_de(banco.head, otra="x")), falla_en("imagenes.json no se puede leer")),
        ("una imagen por etiqueta en imagenes.tfvars falla",
         con(artefacto__imagenes_tfvars=tfvars_de(api=f"ghcr.io/alcanzamos/alcanzamos-api:{VERSION}")),
         falla_en("imagen_api no es alcanzamos-api por digest")),
        ("la web en el lugar del API falla", con(artefacto__imagenes_tfvars=tfvars_de(api=WEB_NUEVA)), falla_en("imagen_api no es")),
        ("imagen_psql por etiqueta en imagenes.tfvars falla",
         con(artefacto__imagenes_tfvars=tfvars_de(psql="ghcr.io/alcanzamos/alcanzamos-psql:18")),
         falla_en("imagen_psql no es alcanzamos-psql por digest")),
        ("la imagen oficial de Docker Hub como imagen_psql falla",
         con(artefacto__imagenes_tfvars=tfvars_de(psql="docker.io/library/postgres@sha256:" + "e5" * 32)), falla_en("imagen_psql no es")),
        ("una línea de más en imagenes.tfvars falla",
         con(artefacto__imagenes_tfvars=tfvars_de() + 'ambiente = "produccion"\n'), falla_en("imagenes.tfvars tiene que traer exactamente")),
        ("imagenes.tfvars sin imagen_psql (el formato anterior) falla",
         con(artefacto__imagenes_tfvars=f'imagen_api = "{API_NUEVA}"\nimagen_web = "{WEB_NUEVA}"\n'),
         falla_en("imagenes.tfvars tiene que traer exactamente")),
        ("sin imagenes.json falla", con(artefacto={"imagenes.tfvars": tfvars_de()}), falla_en("falta imagenes.tfvars o imagenes.json")),
        ("el artefacto que arman los printf de verdad de imagenes/publicar.yml se despliega",
         con(artefacto=artefacto_de_publicar(banco.head)),
         lambda r: not r["fallo"] and r["registro"] == orden_feliz()
         and all((p["variables"]["imagen_api"], p["variables"]["imagen_web"], p["variables"]["imagen_psql"]) == (API_NUEVA, WEB_NUEVA, PSQL)
                 for p in r["planes"])),
        ("uat.tfvars con imagen_api falla antes de iniciar OpenTofu",
         con(seguros={"uat.tfvars": DATOS_DEL_AMBIENTE + f'imagen_api = "{API_VIEJA}"\n'}),
         falla_en("uat.tfvars no puede traer imagen_api", lambda r: not r["init"])),
        ("uat.tfvars con imagen_web sangrada falla", con(seguros={"uat.tfvars": DATOS_DEL_AMBIENTE + f'  imagen_web="{WEB_VIEJA}"\n'}),
         falla_en("no puede traer imagen_api, imagen_web ni imagen_psql")),
        ("uat.tfvars con imagen_psql falla antes de iniciar OpenTofu", con(seguros={"uat.tfvars": DATOS_DEL_AMBIENTE + f'imagen_psql = "{PSQL_VIEJA}"\n'}),
         falla_en("no puede traer imagen_api, imagen_web ni imagen_psql", lambda r: not r["init"])),
        ("uat.tfvars con ambiente produccion igual despliega uat (gana el parámetro)",
         con(seguros={"uat.tfvars": DATOS_DEL_AMBIENTE.replace('ambiente = "uat"', 'ambiente = "produccion"')}),
         lambda r: not r["fallo"] and all(p["variables"]["ambiente"] == "uat" for p in r["planes"]) and "-backend-config=key=uat.tfstate" in r["init"]),
        ("sin uat.tfvars falla", con(seguros={}), lambda r: r["fallo"] and not r["init"]),
        ("uat.tfvars con otra suscripción falla antes de iniciar OpenTofu",
         con(seguros={"uat.tfvars": DATOS_DEL_AMBIENTE.replace(SUS, OTRO)}), falla_en("subscription_id de uat.tfvars", lambda r: not r["init"])),
        ("uat.tfvars con otro inquilino falla", con(seguros={"uat.tfvars": DATOS_DEL_AMBIENTE.replace(INQ, OTRO)}),
         falla_en("tenant_id de uat.tfvars")),
        ("uat.tfvars sin suscripción ni inquilino usa los del grupo de variables",
         con(seguros={"uat.tfvars": DATOS_DEL_AMBIENTE.replace(f'subscription_id = "{SUS}"\n', "").replace(f'tenant_id = "{INQ}"\n', "")}),
         lambda r: not r["fallo"] and all((p["variables"]["subscription_id"], p["variables"]["tenant_id"]) == (SUS, INQ) for p in r["planes"])),
        ("una sesión en otra suscripción falla antes de iniciar OpenTofu",
         con(mundo__sesion={"suscripcion": OTRO, "inquilino": INQ}), falla_en("la conexión de servicio entra a otra suscripción",
                                                                             lambda r: not r["init"])),
        ("una sesión en otro inquilino falla", con(mundo__sesion={"suscripcion": SUS, "inquilino": OTRO}),
         falla_en("la conexión de servicio entra a otro inquilino")),
        ("una conexión sin token federado (de secreto) falla antes de iniciar OpenTofu", con(sin_token=True),
         falla_en("no da un token federado", lambda r: not r["init"])),
        ("sin AZURE_SUSCRIPCION falla", con(variables__AZURE_SUSCRIPCION="$(AZURE_SUSCRIPCION)"), falla_en("AZURE_SUSCRIPCION")),
        ("AZURE_SUSCRIPCION en mayúsculas falla", con(variables__AZURE_SUSCRIPCION=SUS.upper()), falla_en("AZURE_SUSCRIPCION")),
        ("sin ESTADO_CUENTA falla", con(variables__ESTADO_CUENTA="$(ESTADO_CUENTA)"), falla_en("ESTADO_CUENTA")),
        ("la plantilla en producción no enciende ni apaga PostgreSQL y usa su estado",
         con(parametros={"ambiente": "produccion", "conexion": CONEXION},
             seguros={"produccion.tfvars": DATOS_DEL_AMBIENTE.replace('"uat"', '"produccion"')}, mundo__postgres={"id": ID_PG, "estado": "Ready"}),
         lambda r: not r["fallo"] and r["registro"] == orden_feliz(False) and "-backend-config=key=produccion.tfstate" in r["init"]
         and all(p["variables"]["ambiente"] == "produccion" for p in r["planes"])),
    ]


# Las claves con puntos (variables de Azure DevOps y archivos del artefacto) se escriben con «_» en los casos.
ALIAS = {"Build_Reason": "Build.Reason", "Build_SourceBranch": "Build.SourceBranch",
         "resources_pipeline_imagenes_sourceBranch": "resources.pipeline.imagenes.sourceBranch",
         "resources_pipeline_imagenes_runID": "resources.pipeline.imagenes.runID",
         "imagenes_json": "imagenes.json", "imagenes_tfvars": "imagenes.tfvars"}


def preparar(banco, cambiar):
    esc = banco.escenario()
    cambiar(esc)
    return esc


def correr_caso(textos, banco, caso):
    nombre, cambiar, comprobar = caso
    try:
        r = banco.correr(textos, preparar(banco, cambiar))
        return r, bool(comprobar(r))
    except (ValueError, KeyError, TypeError, IndexError, subprocess.TimeoutExpired) as e:
        return {"salida": repr(e), "registro": []}, False


def probar_scripts(textos, banco, callar=False, solo=None):
    """Corre los casos, varios a la vez (cada uno en su carpeta). Con `solo`, solo los que tienen ese texto en el nombre.
    Devuelve la lista de fallas."""
    elegidos = [c for c in casos(banco) if solo is None or solo in c[0]]
    if not elegidos:
        return [f"despliegue: no hay un caso que se llame «{solo}»"]
    with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 1)) as hilos:
        resultados = list(hilos.map(lambda c: correr_caso(textos, banco, c), elegidos))
    fallas = []
    for (nombre, _, _), (r, bien) in zip(elegidos, resultados):
        if not callar:
            print(f"{'ok' if bien else 'FALLA':5} despliegue: {nombre}")
            if not bien:
                print(textwrap.indent(f"registro: {r.get('registro')}\n{r.get('salida', '')[-3000:]}", "      "))
        if not bien:
            fallas.append(f"despliegue: {nombre}")
    return fallas


# --- mutaciones -----------------------------------------------------------------------------------------------------------------
# Cambios que la prueba debe rechazar: (archivo, texto, reemplazo, quién lo detecta): «forma» es la revisión de la forma; si no, el
# caso que tiene ese texto en su nombre (solo ese corre, para que la revisión de las mutaciones no tarde minutos).
MUTACIONES = (
    # Disparo y etapa.
    (PIPELINE, "trigger: none\n", "trigger:\n  branches:\n    include:\n      - main\n", 'forma'),
    (PIPELINE, "pr: none\n", "", 'forma'),
    (PIPELINE, "pr: none\n", "pr: none\nschedules:\n  - cron: \"0 10 * * *\"\n    branches:\n      include:\n        - main\n", 'forma'),
    (PIPELINE, "            - refs/tags/v*\n", "            - '*'\n", 'forma'),
    (PIPELINE, "lockBehavior: sequential\n", "", 'forma'),
    (PIPELINE, "      - group: despliegue-uat\n", "      - group: despliegue-produccion\n", 'forma'),
    (PIPELINE, "          conexion: sc-alcanzamos-uat-mxc\n", "          conexion: sc-alcanzamos-prod-eus2\n", 'forma'),
    (PIPELINE, "          postgres_apagado: true\n", "", 'forma'),
    # La corrida y el artefacto.
    (AMBIENTE, "- download: imagenes\n", "- download: current\n", 'una corrida buena'),
    (AMBIENTE, '[ "$MOTIVO" = ResourceTrigger ] \\', '[ "$MOTIVO" = ResourceTrigger ] || [ "$MOTIVO" = Manual ] \\', 'una corrida a mano'),
    (AMBIENTE, r"version='^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'", "version='^refs/tags/v'", 'v1.2.3-rc.1'),
    (AMBIENTE, '[ "$RAMA" = "$RAMA_IMAGENES" ] || fallo', '[ -n "$RAMA" ] || fallo', 'una corrida sobre main'),
    (AMBIENTE, '[ "${#lineas[@]}" -eq 3 ] || fallo', '[ "${#lineas[@]}" -ge 3 ] || fallo', 'una línea de más'),
    (AMBIENTE, '[ "${#lineas[@]}" -eq 3 ] || fallo', '[ "${#lineas[@]}" -ge 2 ] || fallo', 'sin imagen_psql (el formato anterior) falla'),
    (AMBIENTE, r"""patron_psql='^imagen_psql = "(ghcr\.io/alcanzamos/alcanzamos-psql@sha256:[0-9a-f]{64})"$'""",
     """patron_psql='^imagen_psql = "(.*)"$'""", 'imagen_psql por etiqueta'),
    (AMBIENTE, '[ "${campos[4]}" = "$psql" ]', "true", 'otro imagen_psql en imagenes.json'),
    (AMBIENTE, r"""patron_api='^imagen_api = "(ghcr\.io/alcanzamos/alcanzamos-api@sha256:[0-9a-f]{64})"$'""",
     """patron_api='^imagen_api = "(.*)"$'""", 'una imagen por etiqueta'),
    (AMBIENTE, '[ "${campos[0]}" = "${RAMA_IMAGENES#refs/tags/}" ] \\', '[ -n "${campos[0]}" ] \\', 'un artefacto de otra versión'),
    (AMBIENTE, '[ "$(git rev-parse HEAD)" = "${campos[1]}" ]', "true", 'un artefacto de otro commit'),
    (AMBIENTE, '[ "${campos[2]}" = "$api" ] && [ "${campos[3]}" = "$web" ] && [ "${campos[4]}" = "$psql" ]', "true", 'digests distintos'),
    (AMBIENTE, "                set -euo pipefail\n                fallo() {", "                set -euxo pipefail\n                fallo() {", 'forma'),
    # La sesión, el archivo del ambiente y el estado.
    (AMBIENTE, '[ "$(az account show --query id --output tsv)" = "$AZURE_SUSCRIPCION" ]', '[ -n "$(az account show --query id --output tsv)" ]', 'otra suscripción'),
    (AMBIENTE, '[ "$(az account show --query tenantId --output tsv)" = "$AZURE_INQUILINO" ]',
     '[ -n "$(az account show --query tenantId --output tsv)" ]', 'otro inquilino'),
    (AMBIENTE, """if grep -Eq '^[[:space:]]*"?imagen_(api|web|psql)"?[[:space:]]*=' "$VARIABLES_DEL_AMBIENTE"; then""",
     """if grep -Eq '^imagen_(api|web|psql) =' "$VARIABLES_DEL_AMBIENTE"; then""", 'imagen_web sangrada'),
    (AMBIENTE, """if grep -Eq '^[[:space:]]*"?imagen_(api|web|psql)"?[[:space:]]*=' "$VARIABLES_DEL_AMBIENTE"; then""",
     """if grep -Eq '^[[:space:]]*"?imagen_(api|web)"?[[:space:]]*=' "$VARIABLES_DEL_AMBIENTE"; then""", 'uat.tfvars con imagen_psql'),
    (AMBIENTE, '-backend-config="key=$AMBIENTE.tfstate"', '-backend-config="key=terraform.tfstate"', 'una corrida buena'),
    (AMBIENTE, "tofu init -input=false -lockfile=readonly -reconfigure", "tofu init -input=false -reconfigure", 'una corrida buena'),
    (AMBIENTE, "visibleAzLogin: false", "visibleAzLogin: true", 'forma'),
    (AMBIENTE, HAY_TOKEN + "\n", "", 'sin token federado'),
    (AMBIENTE, "addSpnToEnvironment: true", "addSpnToEnvironment: false", 'forma'),
    (AMBIENTE, 'export ARM_USE_OIDC=true ARM_OIDC_TOKEN="$idToken"', 'echo "$idToken"; export ARM_USE_OIDC=true ARM_OIDC_TOKEN="$idToken"', 'forma'),
    (AMBIENTE, "      OPENTOFU_VERSION: 1.13.2\n", "      OPENTOFU_VERSION: 1.13.1\n", 'forma'),
    # PostgreSQL.
    (AMBIENTE, 'if [ "$POSTGRES_APAGADO" != True ]; then', 'if [ "$POSTGRES_APAGADO" = True ]; then', 'una corrida buena'),
    (AMBIENTE, "                        printf '%s\\n' \"$id\" > \"$MARCA\"\n", "", 'una corrida buena'),
    (AMBIENTE, '                        fallo "PostgreSQL está', '                        echo "PostgreSQL está', 'PostgreSQL arrancando'),
    (AMBIENTE, "              condition: " + CONDICION_APAGAR + "\n", "              condition: always()\n", 'forma'),
    (AMBIENTE, "echo \"##vso[task.setvariable variable=POSTGRES_ENCENDIDO_POR_EL_PIPELINE]true\"\n", "", 'una corrida buena'),
    (AMBIENTE, "    cancelTimeoutInMinutes: 15\n", "", 'forma'),
    (AMBIENTE, '|| fallo "id_de_postgres no es un servidor', '|| echo "id_de_postgres no es un servidor', 'id_de_postgres de otra suscripción'),
    (AMBIENTE, "[[ \"$id\" =~ ^/subscriptions/$AZURE_SUSCRIPCION/resourceGroups/([^/]+)/providers/Microsoft\\.App/jobs/([^/]+)$ ]]",
     "[[ \"$id\" =~ ^/subscriptions/[^/]+/resourceGroups/([^/]+)/providers/Microsoft\\.App/jobs/([^/]+)$ ]]", 'caj-migrar de otra suscripción'),
    (AMBIENTE, 'if [ -f "$MARCA" ]; then', "if false; then", 'una corrida buena'),
    # Los tres planes y caj-migrar.
    (AMBIENTE, "                fase: migrar\n                objetivo: azurerm_container_app_job.migrar\n", "                fase: todo\n", 'forma'),
    (AMBIENTE, "                fase: api\n                objetivo: azurerm_container_app.api\n", "                fase: api\n", 'forma'),
    (AMBIENTE, '[ "$imagen" = "$IMAGEN_API" ] || fallo "caj-migrar no tiene', 'true || fallo "caj-migrar no tiene', 'caj-migrar sin la imagen'),
    (AMBIENTE, "Succeeded) break ;;", "Succeeded|Failed) break ;;", 'caj-migrar que falla'),
    # Lo desplegado.
    (AMBIENTE, ' "azurerm_container_app_job.tareas $IMAGEN_API"', "", 'caj-tareas sin el digest'),
    (AMBIENTE, ' "azurerm_container_app_job.psql $IMAGEN_PSQL"', "", 'caj-psql sin el digest'),
    (AMBIENTE, '[ "$imagen" = "$esperada" ] || fallo', "true || fallo", 'caj-psql sin el digest'),
    (AMBIENTE, "az containerapp show --ids \"$id\" --query 'properties.template.containers[0].image' --output tsv)\"\n"
               '                    [ "$imagen" = "$esperada" ] || fallo',
     "az containerapp show --ids \"$id\" --query 'properties.template.containers[0].image' --output tsv)\"\n"
     "                    true || fallo", 'ca-web sin el digest'),
    (AMBIENTE, '[ -n "$ultima" ] && [ "$ultima" = "$lista" ] && break', '[ -n "$ultima" ] && break', 'una revisión de ca-api'),
    (AMBIENTE, """= '{"estado":"ok"}' ]; do""", "!= '' ]; do", '/salud con otra respuesta'),
    (AMBIENTE, '"$url/salud")"', '"$url/")"', 'una corrida buena'),
    # El plan guardado.
    (APLICAR, APLICAR_EL_PLAN, "tofu apply -input=false -lock-timeout=5m -auto-approve", 'forma'),
    (APLICAR, '-var-file="$VARIABLES_DEL_AMBIENTE" -var-file="$IMAGENES"', '-var-file="$IMAGENES" -var-file="$VARIABLES_DEL_AMBIENTE"', 'una corrida buena'),
    (APLICAR, ' -var="subscription_id=$AZURE_SUSCRIPCION"', "", 'sin suscripción ni inquilino'),
    (APLICAR, ' -var="tenant_id=$AZURE_INQUILINO"', "", 'sin suscripción ni inquilino'),
    (AMBIENTE, '[ -z "$valores" ] || [ "$valores" = "$esperado" ]', '[ -z "$valores" ] || true', 'uat.tfvars con otra suscripción'),
    (APLICAR, '"delete" in c["change"]["actions"]', '["delete"] == c["change"]["actions"]', 'reemplaza PostgreSQL'),
    (APLICAR, ', "azurerm_key_vault"}', "}", 'borra el Key Vault'),
    (APLICAR, ' "azurerm_postgresql_flexible_server_database",', "", 'reemplaza la base de PostgreSQL'),
    (APLICAR, '-var="ambiente=$AMBIENTE" ', "", 'ambiente produccion igual despliega uat'),
    (APLICAR, "        tofu plan -input=false", '        env > "$TRABAJO/entorno.txt"\n        tofu plan -input=false', 'una corrida buena'),
    (APLICAR, '        if [ -n "$OBJETIVO" ]; then\n          objetivo=("-target=$OBJETIVO")\n        fi\n', "", 'una corrida buena'),
    (APLICAR, '|| fallo "el plan $FASE no se aplica"', "|| true", 'reemplaza PostgreSQL'),
)


def revisar_mutacion(textos, versiones, banco, mutacion):
    """La falla de una mutación que la prueba no detecta, o None."""
    archivo, viejo, nuevo, caso = mutacion
    texto = textos.get(archivo, "")
    if viejo not in texto:
        return f"despliegue: mutación sin su texto en {archivo}: {viejo!r}"
    mutados = {**textos, archivo: texto.replace(viejo, nuevo, 1)}
    if revisar_forma(mutados, versiones) or (caso != "forma" and probar_scripts(mutados, banco, callar=True, solo=caso)):
        return None
    return f"despliegue: la prueba no detecta el cambio en {archivo}: {viejo!r} -> {nuevo!r} (caso: {caso})"


def revisar_mutaciones(textos, versiones, banco):
    """Cada mutación debe hacer fallar la revisión de la forma («forma») o el caso que nombra, que sin ella pasan. Varias a la vez."""
    with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 1)) as hilos:
        return [f for f in hilos.map(lambda m: revisar_mutacion(textos, versiones, banco, m), MUTACIONES) if f]


def principal():
    """Corre todo y devuelve la lista de fallas (la usa pruebas/filtros.py)."""
    textos = cargar_textos()
    versiones = VERSIONES.read_text(encoding="utf-8") if VERSIONES.is_file() else None
    with tempfile.TemporaryDirectory() as tmp:
        banco = Banco(pathlib.Path(tmp))
        forma = revisar_forma(textos, versiones)
        for falla in forma:
            print(f"FALLA {falla}")
        print(f"{'ok' if not forma else 'FALLA':5} despliegue: disparo solo por la corrida de imagenes de una etiqueta v*, una etapa uat, "
              "OpenTofu fijado, scripts que fallan cerrados, token solo en una línea y un solo apply del plan guardado")
        if forma:
            return forma
        fallas = probar_scripts(textos, banco)
        if fallas:
            return fallas
        mutaciones = revisar_mutaciones(textos, versiones, banco)
        for falla in mutaciones:
            print(f"FALLA {falla}")
        print(f"{'ok' if not mutaciones else 'FALLA':5} despliegue: la prueba detecta {len(MUTACIONES)} cambios que rompen el pipeline")
    return mutaciones


if __name__ == "__main__":
    resultado = principal()
    print(f"\n{'Todo pasa.' if not resultado else f'{len(resultado)} falla(s).'}")
    sys.exit(1 if resultado else 0)
