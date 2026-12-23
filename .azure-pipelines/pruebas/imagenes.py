"""Prueba del pipeline de imágenes por digest (`imagenes.yml` y `plantillas/imagenes/`).

El pipeline construye una sola vez las imágenes del API y de la web al crear una etiqueta `v*`, las sube a ghcr.io con el token de
escritura, copia por digest a ghcr.io la imagen oficial de PostgreSQL de `caj-psql` (D-207, nota del 2026-11-20) y deja los tres
digests en el artefacto `imagenes` (D-200 (8)(b) y (9), E17-ECO 11.5). No corre en ningún PR, así que esta
prueba es lo único que lo revisa antes de la primera etiqueta. Corre en `comun` (siempre) dentro de `pruebas/filtros.py`, y sola:

    python3 -I -B .azure-pipelines/pruebas/imagenes.py

Qué comprueba, leyendo los YAML (sin dependencias: el formato de esta carpeta es fijo y se lee con un analizador mínimo):
- disparo: solo etiquetas `v*` (`branches: exclude: '*'`, `tags: include: v*`), `pr: none`, sin `schedules` ni `resources`;
- etapas: `etiqueta` primero; después `comun`, las mismas etapas por carpeta del control (`pruebas/cambios.py`), cada una con su
  plantilla de siempre y ningún trabajo escrito en la etapa, y `vulnerabilidades`; `publicar` depende de todas y corre solo si
  todas quedaron Succeeded o SucceededWithIssues (nunca si una se saltó, falló o se canceló);
- secretos: GHCR_TOKEN_ESCRITURA aparece en cuatro líneas de todos los YAML: en el paso que sube y en el que copia, su `env` y el
  mensaje si falta. Ningún script lo usa con la macro de Azure, ninguno tiene `set -x`, y el token solo se usa en tres líneas exactas
  (comprobar que existe, pasarlo a una variable de la shell y mandarlo por la entrada estándar a `docker login --password-stdin`).
  El grupo de variables `ghcr-escritura`, que lo trae, solo lo usa la etapa `publicar`;
- vulnerabilidades: la regla del despliegue analiza cada módulo de Go que compila un Dockerfile publicado (lo lee de los
  Dockerfile: cada etapa con `go build` y la carpeta con go.mod que copia);
- imágenes fijadas: cada `FROM` de api/Dockerfile y web/Dockerfile va por digest, y el pipeline no baja ni corre otra imagen
  (`docker pull`, `docker run`, `container:`);
- la copia de PostgreSQL (copiar.yml): copia de registro a registro la imagen fijada en POSTGRES_IMAGEN de plantillas/api.yml (la
  misma etiqueta y el mismo digest, PostgreSQL 18), con su manifiesto linux/amd64 fijado en DIGEST_AMD64, y sin construir, bajar
  ni subir con docker push;
- limpieza: al final, con `condition: always()`, se quitan por nombre las imágenes de la versión, solo si llevan la etiqueta
  `alcanzamos.ci=imagenes`, la misma con que se construyen y se suben; nunca `prune`.

Y corre los scripts de verdad con un `docker` falso (y, para `etiqueta`, con repositorios de git de ejemplo; para la regla del
despliegue, con un `go` y un `govulncheck` falsos): qué etiquetas, qué motivos y qué ramas acepta la primera etapa (también con
una etiqueta anotada), los argumentos de `docker build`, que el token no salga en ningún argumento, en el entorno de ningún
proceso hijo ni en la salida, que la sesión vaya a la carpeta temporal y se cierre (también si `docker login` falla), el digest
que se anota, el resumen, la limpieza y que govulncheck corra en cada módulo. La copia de PostgreSQL corre con índices y
manifiestos de ejemplo (sus digests son los de sus bytes): falla cerrada, sin anotar imagen_psql, con cualquier digest que no
coincida (el índice, su entrada linux/amd64, el manifiesto, la copia en seco o la copia en ghcr.io) y con una imagen de menos de 7
días o sin fecha. Después rompe los YAML a propósito (MUTACIONES) y comprueba que la prueba lo note.
"""
import datetime
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import textwrap

RAIZ = pathlib.Path(__file__).resolve().parents[2]
CARPETA = RAIZ / ".azure-pipelines"
PIPELINE = "imagenes.yml"
PLANTILLAS = "plantillas/imagenes"
ETIQUETA_CI = "alcanzamos.ci=imagenes"
DOCKERFILES = ("api/Dockerfile", "web/Dockerfile")
# Las etapas propias del pipeline; las del medio son las del control (pruebas/cambios.py).
PRIMERA, COMUN, VULNERABILIDADES, ULTIMA = "etiqueta", "comun", "vulnerabilidades", "publicar"
PLANTILLA_PROPIA = {PRIMERA: f"{PLANTILLAS}/etiqueta.yml", COMUN: f"{PLANTILLAS}/comun.yml",
                    VULNERABILIDADES: f"{PLANTILLAS}/vulnerabilidades.yml", ULTIMA: f"{PLANTILLAS}/publicar.yml"}
DISPARO = ["trigger:", "  branches:", "    exclude:", "      - '*'", "  tags:", "    include:", "      - v*"]
# Las únicas líneas de script que pueden nombrar el token (comprobar, pasar a la shell, mandar por la entrada estándar).
USOS_DEL_TOKEN = {
    'case "${GHCR_TOKEN:-}" in',
    'token="$GHCR_TOKEN"',
    "printf '%s' \"$token\" | docker login ghcr.io --username \"$GHCR_USUARIO\" --password-stdin",
}
NOMBRA_EL_TOKEN = re.compile(r"\$\{?(GHCR_TOKEN|token)\b")
# Las únicas líneas (sin comentarios) de todos los YAML que nombran la variable secreta, de cualquier forma ($(…), $[variables…],
# ${{ variables… }} o suelta): el env de cada paso que entra a ghcr.io (subir.yml y copiar.yml) y su mensaje si falta.
VARIABLE_SECRETA = "GHCR_TOKEN_ESCRITURA"
NOMBRAN_LA_VARIABLE = sorted(
    (f"{PLANTILLAS}/{archivo}", linea) for archivo in ("subir.yml", "copiar.yml") for linea in (
        "GHCR_TOKEN: $(GHCR_TOKEN_ESCRITURA)",
        "''|'$('*) fallo \"falta la variable secreta GHCR_TOKEN_ESCRITURA del grupo ghcr-escritura (token clásico con solo write:packages)\" ;;",
    ))
# La copia de PostgreSQL para caj-psql (copiar.yml): el origen es la imagen fijada de la barrera de cobertura del API
# (POSTGRES_IMAGEN de plantillas/api.yml), PostgreSQL 18 por etiqueta y digest, y el destino, el paquete privado de ghcr.io.
IMAGEN_PSQL = "ghcr.io/alcanzamos/alcanzamos-psql"
PLANTILLA_POSTGRES = "plantillas/api.yml"
POSTGRES_IMAGEN = re.compile(r"^\s+POSTGRES_IMAGEN:\s*(\S+)\s*$", re.M)
ORIGEN_FIJADO = re.compile(r"postgres:18\.[0-9]+-alpine@sha256:[0-9a-f]{64}")
MANIFIESTO_OCI = "application/vnd.oci.image.manifest.v1+json"
INDICE_OCI = "application/vnd.oci.image.index.v1+json"
# El manifiesto linux/amd64 de cada índice que se puede fijar en POSTGRES_IMAGEN. Quien cambie la imagen lo resuelve con
# `docker buildx imagetools inspect --raw docker.io/library/<POSTGRES_IMAGEN>` (la entrada linux/amd64) y lo anota aquí y en
# DIGEST_AMD64 de copiar.yml: el pipeline no corre en ningún PR, y sin esto un par que no coincide solo fallaría al etiquetar.
AMD64_DEL_ORIGEN = {
    "postgres:18.6-alpine@sha256:898c60cb390d1085bc97bdd6a1ae968757421df394b071848b52b1c09c89d6a5":
        "sha256:3b0ef735388b2cb097fc29b8bb421d86d57d0ddbe7aa1fbd6493e06d65028503",
}
# Lo que lee imagenes.tfvars: cada imagen_<pieza> se valida allí con la misma expresión que en el resumen de publicar.yml.
VARIABLES_DE_INFRA = "infra/azure/variables.tf"
# El grupo de variables de la Library con el token; solo lo usa la etapa `publicar`, para que sus controles la cubran solo a ella.
GRUPO = "ghcr-escritura"
# Cualquier forma de nombrarlo: `- group: …`, en línea (`[{group: …}]`, `- {group: …}`) o con la clave entre comillas.
USA_EL_GRUPO = re.compile(rf"\bgroup['\"]?\s*:\s*['\"]?{re.escape(GRUPO)}")
TRAZA = re.compile(r"(^|[\s;&|])(set\s+-[a-wyz]*x|set\s+-o\s+xtrace|bash\s+-[a-z]*x)")
DIGEST = "sha256:" + "ab" * 32
OTRO_DIGEST = "sha256:" + "cd" * 32
# Valor de prueba para la variable secreta: no es un token de nada.
FALSO = "zzzz-valor-falso-zzzz"


# --- lectura de los YAML -------------------------------------------------------------------------------------------------------
def cargar_textos():
    """{ruta bajo .azure-pipelines: texto} de imagenes.yml y de plantillas/imagenes/*.yml."""
    textos = {}
    if (CARPETA / PIPELINE).is_file():
        textos[PIPELINE] = (CARPETA / PIPELINE).read_text(encoding="utf-8")
    for ruta in sorted((CARPETA / PLANTILLAS).glob("*.yml")):
        textos[f"{PLANTILLAS}/{ruta.name}"] = ruta.read_text(encoding="utf-8")
    return textos


def sin_comentarios(texto):
    return [l for l in texto.splitlines() if l.strip() and not l.lstrip().startswith("#")]


def bloque_raiz(texto, clave):
    """Las líneas (sin comentarios) de la clave de primer nivel `clave:` hasta la siguiente clave de primer nivel, o []."""
    lineas, dentro = [], False
    for linea in sin_comentarios(texto):
        if not linea.startswith(" "):
            dentro = linea.rstrip() == f"{clave}:" or linea.startswith(f"{clave}: ")
            if dentro:
                lineas.append(linea.rstrip())
            continue
        if dentro:
            lineas.append(linea.rstrip())
    return lineas


def pasos(texto):
    """Los pasos de la primera lista `steps:`: [{"tipo": "script"|"template"|…, <clave>: valor, "env": {…}, "parametros": {…}}].
    El `script` queda como texto con su sangría relativa (un `|` se lee entero; uno en línea, tal cual)."""
    lineas = texto.splitlines()
    inicio = next((i for i, l in enumerate(lineas) if l.strip() == "steps:"), None)
    if inicio is None:
        return []
    resultado, actual, base, sub, bloque = [], None, None, None, None
    for linea in lineas[inicio + 1:]:
        sangria, limpia = len(linea) - len(linea.lstrip()), linea.strip()
        if bloque is not None:
            if not limpia or sangria > bloque:
                bloque_lineas.append(linea)
                continue
            actual["script"] = textwrap.dedent("\n".join(bloque_lineas)).strip("\n") + "\n"
            bloque = None
        if not limpia or limpia.startswith("#"):
            continue
        if base is None:
            base = sangria
        if sangria < base:
            break
        if sangria == base and limpia.startswith("- "):
            actual = {"env": {}, "parametros": {}}
            resultado.append(actual)
            limpia, sangria = limpia[2:], base + 2
            actual["tipo"] = limpia.partition(":")[0].strip()
        if actual is None:
            continue
        if sangria == base + 2:
            clave, _, valor = limpia.partition(":")
            clave, valor, sub = clave.strip(), valor.strip(), clave.strip()
            if clave == "script" and valor in ("|", "|-", ">"):
                bloque, bloque_lineas = base + 2, []
            elif clave in ("env", "parameters") and not valor:
                pass
            else:
                actual[clave] = valor
        elif sangria == base + 4 and sub in ("env", "parameters"):
            clave, _, valor = limpia.partition(":")
            actual["env" if sub == "env" else "parametros"][clave.strip()] = valor.strip()
    if bloque is not None:
        actual["script"] = textwrap.dedent("\n".join(bloque_lineas)).strip("\n") + "\n"
    return resultado


def cabecera_del_trabajo(texto):
    """Lo que hay antes de `steps:` (las claves del trabajo)."""
    return texto.split("    steps:")[0]


def scripts(texto):
    return [p["script"] for p in pasos(texto) if "script" in p]


def etapas(texto):
    """{etapa: {"props": {clave: valor}, "dependsOn": [..] o None, "plantillas": [..], "trabajos": [..], "variables": [..]}} de
    `stages:`, en orden. `trabajos`: las líneas `- job:` o `- deployment:` escritas en la etapa; `variables`: los elementos de su
    `variables:` (por ejemplo `- group: …`)."""
    resultado, actual, sub = {}, None, None
    for linea in bloque_raiz(texto, "stages"):
        sangria, limpia = len(linea) - len(linea.lstrip()), linea.strip()
        if sangria == 2 and limpia.startswith("- stage: "):
            actual = {"props": {}, "dependsOn": None, "plantillas": [], "trabajos": [], "variables": []}
            resultado[limpia[len("- stage: "):].strip()] = actual
            continue
        if actual is None:
            continue
        if sangria == 4:
            clave, _, valor = limpia.partition(":")
            actual["props"][clave] = valor.strip()
            sub = clave
            if clave == "dependsOn":
                actual["dependsOn"] = [valor.strip()] if valor.strip() else []
        elif sangria == 6 and sub == "dependsOn" and limpia.startswith("- "):
            actual["dependsOn"].append(limpia[2:].strip())
        elif sangria > 4 and sub == "variables":
            actual["variables"].append(limpia)
        if limpia.startswith("- template: "):
            actual["plantillas"].append(limpia[len("- template: "):].strip())
        if re.match(r"- (job|deployment)\s*:", limpia):
            actual["trabajos"].append(limpia)
    return resultado


def condicion_de_publicar(dependencias):
    return "and(" + ", ".join(f"in(dependencies.{e}.result, 'Succeeded', 'SucceededWithIssues')" for e in dependencias) + ")"


def carpetas_del_control():
    """Las etapas por carpeta del control (pruebas/cambios.py), o None si no está."""
    ruta = CARPETA / "pruebas" / "cambios.py"
    if not ruta.is_file():
        return None
    spec = importlib.util.spec_from_file_location("cambios", ruta)
    modulo = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(modulo)
    return list(modulo.CARPETAS)


# --- revisión de la forma ------------------------------------------------------------------------------------------------------
def revisar_disparo(texto):
    fallas = []
    if bloque_raiz(texto, "trigger") != DISPARO:
        fallas.append(f"{PIPELINE}: el disparo debe ser solo etiquetas v*, ninguna rama: {DISPARO}; es {bloque_raiz(texto, 'trigger')}")
    if bloque_raiz(texto, "pr") != ["pr: none"]:
        fallas.append(f"{PIPELINE}: debe tener `pr: none` (sin `pr`, Azure lo corre en todo PR de GitHub)")
    for clave in ("schedules", "resources"):
        if bloque_raiz(texto, clave):
            fallas.append(f"{PIPELINE}: no puede tener `{clave}:` (solo lo dispara una etiqueta v*)")
    return fallas


def revisar_etapas(texto, carpetas, existe):
    """`existe(ruta bajo .azure-pipelines)`: si la plantilla está."""
    fallas = []
    leidas = etapas(texto)
    esperadas = [PRIMERA, COMUN, *carpetas, VULNERABILIDADES, ULTIMA]
    if sorted(leidas) != sorted(esperadas):
        fallas.append(f"{PIPELINE}: etapas {list(leidas)}; deben ser {esperadas} (las del control, pruebas/cambios.py, más las propias)")
    if leidas and list(leidas)[0] != PRIMERA:
        fallas.append(f"{PIPELINE}: la primera etapa debe ser `{PRIMERA}` (falla rápido si la corrida no es de una etiqueta)")
    for nombre, etapa in leidas.items():
        props, depende = etapa["props"], etapa["dependsOn"]
        plantilla = PLANTILLA_PROPIA.get(nombre, f"plantillas/{nombre}.yml")
        if etapa["plantillas"] != [plantilla]:
            fallas.append(f"{PIPELINE}: la etapa {nombre} debe usar solo {plantilla}; usa {etapa['plantillas']}")
        if etapa["trabajos"]:
            fallas.append(f"{PIPELINE}: la etapa {nombre} no puede tener trabajos escritos en la etapa ({etapa['trabajos']}): solo su plantilla")
        if nombre == ULTIMA:
            if props.get("variables", None) != "" or etapa["variables"] != [f"- group: {GRUPO}"]:
                fallas.append(f"{PIPELINE}: `{ULTIMA}` toma el token solo del grupo {GRUPO} (`variables:` con `- group: {GRUPO}` y nada más); "
                              f"tiene {etapa['variables']}")
        elif "variables" in props:
            fallas.append(f"{PIPELINE}: la etapa {nombre} no puede tener `variables:` (el grupo {GRUPO} es solo de `{ULTIMA}`)")
        for usada in etapa["plantillas"]:
            if not existe(usada):
                fallas.append(f"{PIPELINE}: la etapa {nombre} usa {usada}, que no existe")
        if nombre == PRIMERA:
            if depende not in (None, []) or "condition" in props:
                fallas.append(f"{PIPELINE}: `{PRIMERA}` corre primero, sin dependsOn ni condition")
        elif nombre == ULTIMA:
            otras = [e for e in leidas if e != ULTIMA]
            if sorted(depende or []) != sorted(otras):
                fallas.append(f"{PIPELINE}: `{ULTIMA}` debe depender de todas las demás etapas {otras}; depende de {depende}")
            if props.get("condition") != condicion_de_publicar(depende or []):
                fallas.append(f"{PIPELINE}: la condition de `{ULTIMA}` debe ser {condicion_de_publicar(depende or [])} "
                              "(cada barrera Succeeded o SucceededWithIssues; una que se salta, falla o se cancela no deja publicar)")
        else:
            if depende != [PRIMERA]:
                fallas.append(f"{PIPELINE}: la etapa {nombre} debe depender de `{PRIMERA}`; depende de {depende}")
            if "condition" in props:
                fallas.append(f"{PIPELINE}: la etapa {nombre} no puede tener condition (es una barrera)")
    return fallas


def paso_que_corre(paso):
    return (paso.get("condition", "") == "" and paso.get("enabled", "true") == "true"
            and paso.get("continueOnError", "false") == "false")


def revisar_trabajo_sin_apagar(ruta, texto):
    if re.search(r"^\s+(condition|enabled|continueOnError)\s*:", cabecera_del_trabajo(texto), re.M):
        return [f"{ruta}: el trabajo no puede tener condition, enabled ni continueOnError"]
    return []


def postgres_del_api(otros):
    """POSTGRES_IMAGEN de plantillas/api.yml (la imagen fijada con que se prueba el API), o None."""
    hallados = POSTGRES_IMAGEN.findall("\n".join(sin_comentarios(otros.get(PLANTILLA_POSTGRES, ""))))
    return hallados[0] if len(hallados) == 1 else None


def revisar_copia(textos, origen):
    """copiar.yml: un solo script que copia `origen` (POSTGRES_IMAGEN del API) a ghcr.io/alcanzamos/alcanzamos-psql."""
    fallas = []
    ruta = f"{PLANTILLAS}/copiar.yml"
    texto = textos.get(ruta, "")
    if origen is None or not ORIGEN_FIJADO.fullmatch(origen):
        fallas.append(f"{PLANTILLA_POSTGRES}: POSTGRES_IMAGEN debe ser una sola, PostgreSQL 18 por etiqueta y digest "
                      f"(postgres:18.<n>-alpine@sha256:<64 hex>); es {origen}")
    p = pasos(texto)
    if re.search(r"^parameters\s*:", texto, re.M) or len(p) != 1 or "script" not in p[0] or not paso_que_corre(p[0]):
        return fallas + [f"{ruta}: debe ser un solo script, sin parámetros, condition, enabled ni continueOnError"]
    env = dict(p[0]["env"])
    amd64 = env.pop("DIGEST_AMD64", "")
    esperado = {"GHCR_TOKEN": "$(GHCR_TOKEN_ESCRITURA)", "GHCR_USUARIO": "$(GHCR_USUARIO)", "RAMA": "$(Build.SourceBranch)",
                "ORIGEN": origen, "IMAGEN": IMAGEN_PSQL, "CONFIG_DOCKER": "$(Agent.TempDirectory)/docker-ghcr",
                "DIGESTS": "$(Agent.TempDirectory)/digests", "TEMPORAL": "$(Agent.TempDirectory)"}
    if env != esperado:
        fallas.append(f"{ruta}: env debe ser {esperado} más DIGEST_AMD64 (el origen es POSTGRES_IMAGEN de {PLANTILLA_POSTGRES}, la sesión "
                      f"va a la carpeta temporal que cierra la limpieza y el token entra solo por env); es {p[0]['env']}")
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", amd64):
        fallas.append(f"{ruta}: DIGEST_AMD64 es el digest del manifiesto linux/amd64 del índice fijado (sha256:<64 hex>); es {amd64!r}")
    if origen is not None and AMD64_DEL_ORIGEN.get(origen) != amd64:
        fallas.append(f"{ruta}: DIGEST_AMD64 debe ser el manifiesto linux/amd64 del índice fijado ({origen}): "
                      f"{AMD64_DEL_ORIGEN.get(origen, 'falta anotarlo en AMD64_DEL_ORIGEN de pruebas/imagenes.py')}; es {amd64!r}")
    if re.search(r"docker\s+(push|pull|tag|build|save|load)\b", p[0]["script"]):
        fallas.append(f"{ruta}: la copia no construye, no baja la imagen al demonio ni sube con docker push: solo docker buildx imagetools")
    return fallas


def revisar_plantillas(textos):
    fallas = []
    ruta = f"{PLANTILLAS}/etiqueta.yml"
    texto = textos.get(ruta, "")
    p = pasos(texto)
    fallas += revisar_trabajo_sin_apagar(ruta, texto)
    if [x.get("tipo") for x in p] != ["checkout", "script"] or p[0].get("fetchDepth") != "0":
        fallas.append(f"{ruta}: debe ser un checkout con fetchDepth: 0 (las ramas de origin) y un script")
    elif not paso_que_corre(p[1]) or p[1]["env"] != {"RAMA": "$(Build.SourceBranch)", "MOTIVO": "$(Build.Reason)",
                                                      "COMMIT": "$(Build.SourceVersion)"}:
        fallas.append(f"{ruta}: el script lee RAMA, MOTIVO y COMMIT de Build.SourceBranch, Build.Reason y Build.SourceVersion, sin condition")

    ruta = f"{PLANTILLAS}/comun.yml"
    texto = textos.get(ruta, "")
    p = pasos(texto)
    fallas += revisar_trabajo_sin_apagar(ruta, texto)
    tipos = [(x.get("tipo"), x.get("template") or x.get("script") or x.get("checkout")) for x in p]
    if tipos[:3] != [("checkout", "self"), ("template", "../pasos/gitleaks.yml"),
                     ("script", "python3 -I -B .azure-pipelines/pruebas/filtros.py")]:
        fallas.append(f"{ruta}: debe ser checkout, ../pasos/gitleaks.yml y pruebas/filtros.py, en ese orden; es {tipos}")
    elif p[0].get("fetchDepth") != "0" or p[1]["parametros"] != {"rango": "HEAD"} or not all(paso_que_corre(x) for x in p[:3]):
        fallas.append(f"{ruta}: gitleaks revisa todo el historial etiquetado (fetchDepth: 0, rango: HEAD) y ningún paso se apaga")

    ruta = f"{PLANTILLAS}/vulnerabilidades.yml"
    texto = textos.get(ruta, "")
    p = pasos(texto)
    fallas += revisar_trabajo_sin_apagar(ruta, texto)
    tipos = [(x.get("tipo"), x.get("template")) for x in p]
    if tipos[:3] != [("checkout", None), ("template", "../pasos/go.yml"), ("template", "../pasos/vulnerabilidades.yml")] \
            or len(p) != 4 or "script" not in p[3] or not paso_que_corre(p[3]) or p[2]["parametros"]:
        fallas.append(f"{ruta}: debe ser checkout, ../pasos/go.yml, ../pasos/vulnerabilidades.yml (la barrera del PR) y el script "
                      "de la regla del despliegue, sin condition")

    for nombre in ("construir.yml", "subir.yml"):
        ruta = f"{PLANTILLAS}/{nombre}"
        texto = textos.get(ruta, "")
        if "parameters:\n  - name: nombre\n    type: string\n    values:\n      - api\n      - web\n\nsteps:\n" not in texto:
            fallas.append(f"{ruta}: el parámetro `nombre` solo acepta api y web")
        p = pasos(texto)
        if len(p) != 1 or "script" not in p[0] or not paso_que_corre(p[0]):
            fallas.append(f"{ruta}: debe ser un solo script, sin condition, enabled ni continueOnError")
            continue
        env = p[0]["env"]
        if env.get("ETIQUETA_CI") != ETIQUETA_CI or env.get("IMAGEN") != "ghcr.io/alcanzamos/alcanzamos-${{ parameters.nombre }}" \
                or env.get("RAMA") != "$(Build.SourceBranch)":
            fallas.append(f"{ruta}: env debe tener ETIQUETA_CI: {ETIQUETA_CI}, IMAGEN: ghcr.io/alcanzamos/alcanzamos-${{{{ parameters.nombre }}}} "
                          "y RAMA: $(Build.SourceBranch)")
        if nombre == "construir.yml":
            if env.get("DOCKERFILE") != "${{ parameters.nombre }}/Dockerfile" or env.get("COMMIT") != "$(Build.SourceVersion)":
                fallas.append(f"{ruta}: construye <pieza>/Dockerfile (el del control) con COMMIT: $(Build.SourceVersion)")
            if re.search(r"--push|--output|--cache-to|\s-o\s|docker push", p[0]["script"]):
                fallas.append(f"{ruta}: construir no publica nada (--push, --output, --cache-to): sube subir.yml")
        else:
            if env.get("GHCR_TOKEN") != "$(GHCR_TOKEN_ESCRITURA)" or env.get("GHCR_USUARIO") != "$(GHCR_USUARIO)":
                fallas.append(f"{ruta}: el token entra solo por env (GHCR_TOKEN: $(GHCR_TOKEN_ESCRITURA)) y el usuario por GHCR_USUARIO")
            if not env.get("CONFIG_DOCKER", "").startswith("$(Agent.TempDirectory)/"):
                fallas.append(f"{ruta}: la sesión de docker (CONFIG_DOCKER) va en $(Agent.TempDirectory), que el agente borra al terminar")
            if f'--filter "label=$ETIQUETA_CI" --filter "reference=$etiquetada"' not in p[0]["script"]:
                fallas.append(f"{ruta}: antes de subir, comprueba que la imagen la construyó este trabajo (nombre y etiqueta {ETIQUETA_CI})")

    ruta = f"{PLANTILLAS}/publicar.yml"
    texto = textos.get(ruta, "")
    p = pasos(texto)
    fallas += revisar_trabajo_sin_apagar(ruta, texto)
    orden = [(x.get("tipo"), x.get("template"), x["parametros"].get("nombre")) for x in p if x.get("tipo") == "template"]
    if orden != [("template", "construir.yml", "api"), ("template", "construir.yml", "web"), ("template", "copiar.yml", None),
                 ("template", "subir.yml", "api"), ("template", "subir.yml", "web")]:
        fallas.append(f"{ruta}: se construyen las dos imágenes (construir.yml api y web) y se copia la de PostgreSQL (copiar.yml) antes de "
                      f"subir ninguna (subir.yml api y web); es {orden}")
    publica = [x for x in p if x.get("tipo") == "publish"]
    if len(publica) != 1 or publica[0].get("publish") != "$(Agent.TempDirectory)/imagenes" or publica[0].get("artifact") != "imagenes" \
            or not paso_que_corre(publica[0]):
        fallas.append(f"{ruta}: publica $(Agent.TempDirectory)/imagenes como el artefacto `imagenes`, sin condition")
    con_script = [x for x in p if "script" in x]
    resumen = [x for x in con_script if "imagenes.tfvars" in x["script"]]
    if len(resumen) != 1 or not paso_que_corre(resumen[0]) or "task.uploadsummary" not in resumen[0]["script"]:
        fallas.append(f"{ruta}: un solo paso de resumen, sin condition, que escribe imagenes.tfvars y sube resumen.md (task.uploadsummary)")
    limpieza = [x for x in con_script if "docker rmi" in x["script"]]
    if len(limpieza) != 1 or limpieza[0].get("condition") != "always()" or limpieza[0]["env"].get("ETIQUETA_CI") != ETIQUETA_CI:
        fallas.append(f"{ruta}: un solo paso quita las imágenes, con condition: always() y ETIQUETA_CI: {ETIQUETA_CI}")
    elif 'docker rmi "$etiquetada"' not in limpieza[0]["script"] \
            or '--filter "label=$ETIQUETA_CI" --filter "reference=$etiquetada"' not in limpieza[0]["script"]:
        fallas.append(f"{ruta}: la limpieza lista con la etiqueta {ETIQUETA_CI} y el nombre, y quita solo `docker rmi \"$etiquetada\"`")
    if len(limpieza) == 1 and len(publica) == 1 and p.index(limpieza[0]) < p.index(publica[0]):
        fallas.append(f"{ruta}: la limpieza va después de publicar el artefacto")
    return fallas


def revisar_secretos(textos, otros):
    """`otros`: {ruta: texto} del resto de los YAML de .azure-pipelines (ninguno puede nombrar la variable secreta ni su grupo)."""
    fallas = []
    # Cualquier forma de nombrarla ($(…), $[variables['…']], ${{ variables.… }}) pondría el valor o abriría otro camino hacia él.
    todos = {**otros, **textos}
    apariciones = sorted((r, l.strip()) for r, t in todos.items() for l in sin_comentarios(t) if VARIABLE_SECRETA in l)
    if apariciones != NOMBRAN_LA_VARIABLE:
        fallas.append(f"{VARIABLE_SECRETA} aparece solo en cuatro líneas de todos los YAML, el env y el mensaje si falta de "
                      f"{PLANTILLAS}/subir.yml y de {PLANTILLAS}/copiar.yml: {NOMBRAN_LA_VARIABLE}; aparece en {apariciones}")
    grupos = [(r, l.strip()) for r, t in todos.items() for l in sin_comentarios(t) if USA_EL_GRUPO.search(l)]
    if grupos != [(PIPELINE, f"- group: {GRUPO}")]:
        fallas.append(f"el grupo {GRUPO} (el del token) se usa una sola vez, en la etapa `{ULTIMA}` de {PIPELINE}; se usa en {grupos}")
    for ruta, texto in sorted(textos.items()):
        for script in scripts(texto):
            for linea in script.splitlines():
                limpia = linea.strip()
                if limpia.startswith("#"):
                    continue
                if TRAZA.search(limpia):
                    fallas.append(f"{ruta}: `{limpia}` imprimiría cada orden, con el token incluido")
                if NOMBRA_EL_TOKEN.search(limpia) and limpia not in USOS_DEL_TOKEN:
                    fallas.append(f"{ruta}: el token solo se usa para comprobar que existe, pasarlo a la shell y mandarlo por la entrada "
                                  f"estándar a docker login: `{limpia}`")
                if "docker login" in limpia and ("--password-stdin" not in limpia or re.search(r"(\s-p\s|--password[\s=])", limpia)):
                    fallas.append(f"{ruta}: docker login solo con --password-stdin: `{limpia}`")
            # El token sale de la shell apenas se usa: la línea siguiente a docker login es `unset token`.
            lineas = [l.strip() for l in script.splitlines() if l.strip() and not l.strip().startswith("#")]
            for n, limpia in enumerate(lineas):
                if "docker login" in limpia and lineas[n + 1:n + 2] != ["unset token"]:
                    fallas.append(f"{ruta}: después de `{limpia}` va `unset token` (el token no queda en la shell)")
    return fallas


def revisar_imagenes_fijadas(textos, dockerfiles):
    fallas = []
    for ruta, texto in sorted(dockerfiles.items()):
        desde = [l.strip() for l in texto.splitlines() if re.match(r"\s*FROM\s", l, re.I)]
        if not desde:
            fallas.append(f"{ruta}: no tiene FROM")
        for linea in desde:
            if not re.match(r"FROM\s+\S+:\S+@sha256:[0-9a-f]{64}(\s+AS\s+\S+)?$", linea, re.I):
                fallas.append(f"{ruta}: `{linea}` debe ir fijada por etiqueta y digest (regla de los 7 días, D-201)")
    for ruta, texto in sorted(textos.items()):
        for linea in sin_comentarios(texto):
            if re.search(r"docker\s+(pull|run|create)\b|^\s*-?\s*container:|^\s*image:", linea):
                fallas.append(f"{ruta}: el pipeline de imágenes no baja ni corre otra imagen: `{linea.strip()}`")
    return fallas


def modulos_compilados(dockerfiles, es_modulo):
    """Los módulos de Go que compilan los Dockerfile publicados: en cada etapa (FROM) con `go build` o `go install`, las carpetas con
    go.mod (`es_modulo`) que copia con COPY (la carpeta o su go.mod). Devuelve (módulos, fallas)."""
    modulos, fallas = set(), []
    for ruta, texto in sorted(dockerfiles.items()):
        etapas_del_dockerfile = []
        for linea in texto.splitlines():
            if linea.lstrip().startswith("#"):
                continue
            if re.match(r"\s*FROM\s", linea, re.I):
                etapas_del_dockerfile.append([])
            elif etapas_del_dockerfile:
                etapas_del_dockerfile[-1].append(linea)
        for n, lineas in enumerate(etapas_del_dockerfile, 1):
            if not any(re.search(r"\bgo\s+(build|install)\b", l) for l in lineas):
                continue
            copiados = set()
            for linea in lineas:
                m = re.match(r"\s*COPY\s+(.*)$", linea, re.I)
                if not m or "--from" in m.group(1):
                    continue
                for fuente in [a for a in m.group(1).split() if not a.startswith("--")][:-1]:
                    fuente = fuente.rstrip("*").rstrip("/")
                    carpeta = fuente[:-len("/go.mod")] if fuente.endswith("/go.mod") else fuente
                    if es_modulo(carpeta):
                        copiados.add(carpeta)
            if not copiados:
                fallas.append(f"{ruta}: la etapa {n} compila Go y no copia ninguna carpeta con go.mod: no se sabe qué módulo analizar")
            modulos |= copiados
    return modulos, fallas


def revisar_modulos(textos, dockerfiles, es_modulo):
    """La regla del despliegue (vulnerabilidades.yml, env MODULOS del paso con govulncheck) analiza cada módulo de Go que compila un
    Dockerfile publicado."""
    ruta = f"{PLANTILLAS}/vulnerabilidades.yml"
    compilados, fallas = modulos_compilados(dockerfiles, es_modulo)
    if dockerfiles and not compilados:
        fallas.append(f"ningún Dockerfile publicado ({sorted(dockerfiles)}) compila un módulo de Go: la lectura de los Dockerfile se rompió")
    estrictos = [p for p in pasos(textos.get(ruta, "")) if "govulncheck" in p.get("script", "")]
    analizados = estrictos[0]["env"].get("MODULOS", "").split() if len(estrictos) == 1 else []
    if len(estrictos) != 1:
        fallas.append(f"{ruta}: debe tener un solo paso que corre govulncheck con la regla del despliegue; tiene {len(estrictos)}")
    faltan = sorted(compilados - set(analizados))
    if faltan:
        fallas.append(f"{ruta}: la regla del despliegue (MODULOS: {' '.join(analizados)}) no analiza {faltan}, que compila un Dockerfile "
                      "publicado")
    for modulo in analizados:
        if not es_modulo(modulo):
            fallas.append(f"{ruta}: MODULOS nombra {modulo}, que no es un módulo de Go (no tiene go.mod)")
    return fallas


def es_modulo_del_repositorio(carpeta):
    return bool(carpeta) and ".." not in carpeta and (RAIZ / carpeta / "go.mod").is_file()


def revisar_limpieza(textos):
    fallas = []
    for ruta, texto in sorted(textos.items()):
        for script in scripts(texto):
            for linea in script.splitlines():
                if re.search(r"\bprune\b", linea) and not linea.strip().startswith("#"):
                    fallas.append(f"{ruta}: `{linea.strip()}`: nada de prune, solo por nombre y etiqueta (AGENTS.md)")
                for m in re.finditer(r"docker\s+(rmi|rm|image\s+rm)\s+(.*)", linea):
                    if m.group(2).strip() != '"$etiquetada" || echo "##vso[task.logissue type=warning]No se pudo quitar la imagen $etiquetada"':
                        fallas.append(f"{ruta}: solo se quita la imagen de la versión por su nombre: `{linea.strip()}`")
        for p in pasos(texto):
            valor = p["env"].get("ETIQUETA_CI")
            if valor is not None and valor != ETIQUETA_CI:
                fallas.append(f"{ruta}: ETIQUETA_CI debe ser {ETIQUETA_CI} en todos los pasos (con ella se construye, se sube y se quita)")
    return fallas


def revisar_forma_de_infra(textos, variables_tf):
    """El resumen de publicar.yml y infra/azure/variables.tf aceptan la misma forma de imagen_api, imagen_web e imagen_psql."""
    resumen = "".join(s for s in scripts(textos.get(f"{PLANTILLAS}/publicar.yml", "")) if "imagenes.tfvars" in s)
    fallas = []
    for pieza in ("api", "web", "psql"):
        forma = rf"^ghcr\.io/alcanzamos/alcanzamos-{pieza}@sha256:[0-9a-f]{{64}}$"
        en_infra = 'can(regex("' + forma.replace("\\", "\\\\") + f'", var.imagen_{pieza}))'
        if f'[[ "${pieza}" =~ {forma} ]]' not in resumen:
            fallas.append(f"{PLANTILLAS}/publicar.yml: el resumen valida imagen_{pieza} con {forma}")
        if en_infra not in variables_tf:
            fallas.append(f"{VARIABLES_DE_INFRA}: imagen_{pieza} se valida con la misma expresión que el resumen de publicar.yml: {en_infra}")
    return fallas


def revisar_forma(textos, dockerfiles, otros, carpetas):
    if PIPELINE not in textos:
        return [f"falta {PIPELINE}"]
    existe = lambda ruta: ruta in textos or (CARPETA / ruta).is_file()
    return (revisar_disparo(textos[PIPELINE]) + revisar_etapas(textos[PIPELINE], carpetas, existe) + revisar_plantillas(textos)
            + revisar_copia(textos, postgres_del_api(otros)) + revisar_secretos(textos, otros) + revisar_imagenes_fijadas(textos, dockerfiles)
            + revisar_modulos(textos, dockerfiles, es_modulo_del_repositorio) + revisar_limpieza(textos))


# --- scripts con un docker falso ------------------------------------------------------------------------------------------------
# Anota cada llamada con su entorno (DOCKER_CONFIG, DOCKER_HOST y si heredó GHCR_TOKEN) en $DOCKER_LLAMADAS y su entorno completo
# en $DOCKER_ENTORNOS; `login` guarda su entrada estándar en $DOCKER_ENTRADA y sale con $FALSO_LOGIN_CODIGO; `build` guarda sus
# argumentos en $DOCKER_ARGS; `push` imprime $FALSO_PUSH con el código $FALSO_PUSH_CODIGO; `image ls --quiet` imprime
# $FALSO_IMAGEN; `rmi` sale con $FALSO_RMI_CODIGO. `buildx imagetools inspect --raw <ref>` imprime los bytes de $FALSO_COPIA (una
# referencia de ghcr.io), $FALSO_AMD64 (postgres@<digest>) o $FALSO_INDICE (la etiqueta fijada), y falla si el archivo no está;
# `buildx imagetools create --dry-run` imprime $FALSO_SECO con --prefer-index=false y un índice nuevo sin él (como buildx); sin
# --dry-run guarda sus argumentos en $DOCKER_ARGS y sale con $FALSO_CREATE_CODIGO.
DOCKER_FALSO = """#!/usr/bin/env bash
printf '%s\\n' "docker $* || DOCKER_CONFIG=${DOCKER_CONFIG:-} DOCKER_HOST=${DOCKER_HOST:-} GHCR_TOKEN=${GHCR_TOKEN:-}" >> "$DOCKER_LLAMADAS"
env >> "$DOCKER_ENTORNOS"
case "$1" in
  login)
    cat > "$DOCKER_ENTRADA"
    if [ "${FALSO_LOGIN_CODIGO:-0}" = 0 ]; then echo "Login Succeeded"; else echo "Error response from daemon: denied"; fi
    exit "${FALSO_LOGIN_CODIGO:-0}" ;;
  logout) echo "Removing login credentials for ghcr.io" ;;
  context) echo "unix:///run/user/4242/docker.sock" ;;
  build) printf '%s\\n' "$@" > "$DOCKER_ARGS" ;;
  push) printf '%s\\n' "$FALSO_PUSH"; exit "${FALSO_PUSH_CODIGO:-0}" ;;
  image) case "$*" in *--quiet*) if [ -n "${FALSO_IMAGEN:-}" ]; then echo "$FALSO_IMAGEN"; fi ;; *) echo "REPOSITORY TAG IMAGE ID" ;; esac ;;
  rmi) echo "Untagged: $2"; exit "${FALSO_RMI_CODIGO:-0}" ;;
  buildx)
    case "$2 $3" in
      "imagetools inspect")
        for ref in "$@"; do :; done
        case "$ref" in
          ghcr.io/*) archivo="${FALSO_COPIA:-}" ;;
          */postgres@*) archivo="${FALSO_AMD64:-}" ;;
          *) archivo="${FALSO_INDICE:-}" ;;
        esac
        if [ -n "$archivo" ] && [ -f "$archivo" ]; then cat "$archivo"; else echo "ERROR: $ref: not found" >&2; exit 1; fi ;;
      "imagetools create")
        case " $* " in
          *" --dry-run "*)
            case " $* " in
              *" --prefer-index=false "*) cat "$FALSO_SECO" ;;
              *) printf '{"schemaVersion": 2, "mediaType": "application/vnd.oci.image.index.v1+json", "manifests": []}\\n' ;;
            esac ;;
          *) printf '%s\\n' "$@" > "$DOCKER_ARGS"; exit "${FALSO_CREATE_CODIGO:-0}" ;;
        esac ;;
    esac ;;
esac
exit 0
"""
# Un go falso: `go -C <carpeta> tool -n govulncheck` da la ruta del govulncheck falso; anota cada llamada en $GO_LLAMADAS.
GO_FALSO = """#!/usr/bin/env bash
printf '%s\\n' "go $*" >> "$GO_LLAMADAS"
if [ "$#" -eq 5 ] && [ "$1" = -C ] && [ "$3 $4 $5" = "tool -n govulncheck" ]; then
  echo "$(dirname "$0")/govulncheck"
  exit 0
fi
exit 2
"""
# Un govulncheck falso: anota su carpeta y sus argumentos en $GOVULNCHECK_LLAMADAS, deja la carpeta como informe y sale con
# $FALSO_GOVULNCHECK_CODIGO.
GOVULNCHECK_FALSO = """#!/usr/bin/env bash
printf '%s\\n' "$PWD $*" >> "$GOVULNCHECK_LLAMADAS"
printf '{"modulo": "%s"}\\n' "$PWD"
exit "${FALSO_GOVULNCHECK_CODIGO:-0}"
"""
# Un pruebas/vulnerabilidades.py falso: si el informe es de un módulo de $FALSO_MODULOS, imprime $FALSO_SALIDA y sale con
# $FALSO_CODIGO; si no, no alcanza nada.
VULNERABILIDADES_FALSO = """import json, os, sys
with open(sys.argv[2], encoding="utf-8") as informe:
    modulo = json.load(informe)["modulo"]
if any(modulo.endswith("/" + m) for m in os.environ.get("FALSO_MODULOS", "").split()):
    print(os.environ["FALSO_SALIDA"])
    sys.exit(int(os.environ["FALSO_CODIGO"]))
print("El código no alcanza ninguna vulnerabilidad conocida.")
"""
MODULOS_DE_PRUEBA = ("api", "web/servidor")


# Índices y manifiestos de ejemplo para la copia de PostgreSQL: su digest es el de sus bytes, como en un registro.
def digest_de(datos):
    return "sha256:" + hashlib.sha256(datos).hexdigest()


def fecha_hace(**delta):
    return (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%SZ")


def manifiesto_de_prueba(creado, tipo=MANIFIESTO_OCI, config="aa"):
    anotaciones = {"org.opencontainers.image.version": "18.6-alpine3.24"}
    if creado is not None:
        anotaciones["org.opencontainers.image.created"] = creado
    return json.dumps({"schemaVersion": 2, "mediaType": tipo,
                       "config": {"mediaType": "application/vnd.oci.image.config.v1+json", "digest": "sha256:" + config * 32, "size": 1},
                       "layers": [], "annotations": anotaciones}, indent=3).encode()


def indice_de_prueba(*entradas):
    """`entradas`: (digest, arquitectura, sistema, tipo)."""
    return json.dumps({"schemaVersion": 2, "mediaType": INDICE_OCI,
                       "manifests": [{"mediaType": t, "digest": d, "size": 1, "platform": {"architecture": a, "os": s}}
                                     for d, a, s, t in entradas]}, indent=3).encode()


def git(cwd, *args):
    entorno = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull,
               "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
               "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}
    return subprocess.run(["git", *args], cwd=cwd, env=entorno, check=True, capture_output=True, text=True,
                          stdin=subprocess.DEVNULL).stdout.strip()


def commit(repo, nombre):
    (repo / f"{nombre}.txt").write_text(f"{nombre}\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", nombre)
    return git(repo, "rev-parse", "HEAD")


def repos_de_ejemplo(tmp):
    """Lo que baja Azure con fetchDepth: 0: main en origin/main, con la etiqueta anotada v1.2.3 en su punta; una rama release/1.2
    que sale del primer commit; otra release/hotfix-x (no es x.y) y dos ramas de trabajo (feat/x y fix/y), cada una con un commit
    que no está en main. Devuelve (repo, {nombre: sha}, repo sin ramas de origin, clon superficial); `anotada` es el sha del objeto
    de la etiqueta, no el de su commit."""
    repo = tmp / "repo"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    c = {"main1": commit(repo, "main1"), "main2": commit(repo, "main2")}
    git(repo, "update-ref", "refs/remotes/origin/main", "main")
    git(repo, "tag", "-a", "v1.2.3", "-m", "v1.2.3", c["main2"])
    c["anotada"] = git(repo, "rev-parse", "refs/tags/v1.2.3")
    git(repo, "checkout", "-q", "-b", "rel", c["main1"])
    c["release"] = commit(repo, "release")
    git(repo, "update-ref", "refs/remotes/origin/release/1.2", "rel")
    git(repo, "checkout", "-q", "-b", "rel-otra", c["main1"])
    c["release_otra"] = commit(repo, "release-otra")
    git(repo, "update-ref", "refs/remotes/origin/release/hotfix-x", "rel-otra")
    # Otras release/* que no son release/x.y: tres números, un cero a la izquierda y un sufijo.
    for n, nombre in enumerate(("1.2.3", "01.2", "1.2-rc")):
        git(repo, "checkout", "-q", "-b", f"rel-mala-{n}", c["main1"])
        c[f"release_mala_{n}"] = commit(repo, f"release-mala-{n}")
        git(repo, "update-ref", f"refs/remotes/origin/release/{nombre}", f"rel-mala-{n}")
    git(repo, "checkout", "-q", "-b", "feat", "main")
    c["feat"] = commit(repo, "feat")
    git(repo, "update-ref", "refs/remotes/origin/feat/x", "feat")
    git(repo, "checkout", "-q", "-b", "fix", "main")
    c["fix"] = commit(repo, "fix")
    git(repo, "update-ref", "refs/remotes/origin/fix/y", "fix")
    git(repo, "checkout", "-q", "--detach", "main")
    solo = tmp / "sin-origin"
    solo.mkdir()
    git(solo, "init", "-q", "-b", "main")
    c["solo"] = commit(solo, "solo")
    superficial = tmp / "superficial"
    git(tmp, "clone", "-q", "--depth", "1", "--branch", "main", repo.as_uri(), str(superficial))
    return repo, c, solo, superficial


class Banco:
    """Carpeta temporal con el docker, el go y el govulncheck falsos, los repositorios de ejemplo y una copia mínima del monorepo
    (los go.mod de los módulos y el pruebas/vulnerabilidades.py falso)."""

    def __init__(self, tmp):
        self.tmp = tmp
        self.bin = tmp / "bin"
        self.bin.mkdir()
        for nombre, texto in (("docker", DOCKER_FALSO), ("go", GO_FALSO), ("govulncheck", GOVULNCHECK_FALSO)):
            (self.bin / nombre).write_text(texto)
            (self.bin / nombre).chmod(0o755)
        self.repo, self.commits, self.solo, self.superficial = repos_de_ejemplo(tmp)
        self.vuln = tmp / "vuln"
        (self.vuln / ".azure-pipelines" / "pruebas").mkdir(parents=True)
        (self.vuln / ".azure-pipelines" / "pruebas" / "vulnerabilidades.py").write_text(VULNERABILIDADES_FALSO)
        for modulo in MODULOS_DE_PRUEBA:
            (self.vuln / modulo).mkdir(parents=True)
            (self.vuln / modulo / "go.mod").write_text(f"module ejemplo/{modulo}\n")
        self.n = 0

    def correr(self, script, entorno, cwd=None):
        """Corre `script` con bash y el docker falso. Devuelve (código, salida, llamadas a docker, entrada de login, args de build, carpeta).
        En la carpeta del caso quedan también entornos.txt (el entorno completo de cada docker), go.txt y govulncheck.txt."""
        self.n += 1
        caso = self.tmp / f"caso-{self.n}"
        caso.mkdir()
        archivos = {"DOCKER_LLAMADAS": caso / "llamadas.txt", "DOCKER_ENTRADA": caso / "entrada.txt", "DOCKER_ARGS": caso / "args.txt",
                    "DOCKER_ENTORNOS": caso / "entornos.txt", "GO_LLAMADAS": caso / "go.txt",
                    "GOVULNCHECK_LLAMADAS": caso / "govulncheck.txt"}
        env = {"PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}", "HOME": str(caso), "TEMPORAL": str(caso),
               "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull, **{k: str(v) for k, v in archivos.items()}}
        env.update(entorno)
        env = {k: (v.replace("{caso}", str(caso)) if isinstance(v, str) else v) for k, v in env.items() if v is not None}
        # Sin la entrada de quien corre la prueba: en el agente es una tubería que nunca se cierra (filtros_regresion.py).
        r = subprocess.run(["bash", "-c", script], cwd=cwd or caso, env=env, capture_output=True, text=True, stdin=subprocess.DEVNULL)
        leer = lambda p: p.read_text() if p.is_file() else None
        llamadas = (leer(archivos["DOCKER_LLAMADAS"]) or "").splitlines()
        args = leer(archivos["DOCKER_ARGS"])
        return r.returncode, r.stdout + r.stderr, llamadas, leer(archivos["DOCKER_ENTRADA"]), args.splitlines() if args else None, caso


def probar_scripts(textos, banco, callar=False, solo=None):
    """Corre cada script con el docker falso. Devuelve la lista de fallas. Con `solo` (una ruta) corre solo los casos de ese archivo."""
    fallas = []
    toca = lambda ruta: solo is None or solo == ruta

    def caso(nombre, bien):
        if not callar:
            print(f"{'ok' if bien else 'FALLA':5} imagenes: {nombre}")
        if not bien:
            fallas.append(f"imagenes: {nombre}")

    def paso_de(ruta, contiene):
        hallados = [p for p in pasos(textos.get(ruta, "")) if contiene in p.get("script", "")]
        return hallados[0] if len(hallados) == 1 else None

    def script_de(ruta, contiene):
        paso = paso_de(ruta, contiene)
        return paso["script"] if paso else None

    # Etiqueta: solo una versión SemVer, disparada por la etiqueta, sobre main o release/x.y.
    guardia = script_de(f"{PLANTILLAS}/etiqueta.yml", "merge-base --is-ancestor")
    if not toca(f"{PLANTILLAS}/etiqueta.yml"):
        pass
    elif guardia is None:
        caso("etiqueta.yml tiene el script que revisa la etiqueta", False)
    else:
        c = banco.commits
        # Lo que el clon tiene en HEAD cuando no es el mismo Build.SourceVersion.
        en_el_clon = {"un commit que no es el del clon falla": c["main2"], "un Build.SourceVersion que no está en el clon falla": c["main2"]}
        for nombre, rama, motivo, sha, repo, pasa in (
            ("v1.2.3 sobre la punta de main, disparada por la etiqueta", "refs/tags/v1.2.3", "IndividualCI", c["main2"], banco.repo, True),
            ("v0.1.0 sobre un commit anterior de main, en lote", "refs/tags/v0.1.0", "BatchedCI", c["main1"], banco.repo, True),
            ("v1.2.4 sobre release/1.2", "refs/tags/v1.2.4", "IndividualCI", c["release"], banco.repo, True),
            ("v1.2.3 anotada: Build.SourceVersion es el objeto de la etiqueta y se pela hasta su commit", "refs/tags/v1.2.3",
             "IndividualCI", c["anotada"], banco.repo, True),
            ("una etiqueta sobre una rama de trabajo falla", "refs/tags/v1.3.0", "IndividualCI", c["feat"], banco.repo, False),
            ("una etiqueta sobre fix/y, con su propio commit, falla", "refs/tags/v1.3.0", "IndividualCI", c["fix"], banco.repo, False),
            ("una etiqueta sobre release/hotfix-x (no es release/x.y) falla", "refs/tags/v1.2.5", "IndividualCI", c["release_otra"],
             banco.repo, False),
            ("una etiqueta sobre release/1.2.3 (tres números) falla", "refs/tags/v1.2.5", "IndividualCI", c["release_mala_0"], banco.repo, False),
            ("una etiqueta sobre release/01.2 (cero a la izquierda) falla", "refs/tags/v1.2.5", "IndividualCI", c["release_mala_1"], banco.repo, False),
            ("una etiqueta sobre release/1.2-rc (con sufijo) falla", "refs/tags/v1.2.5", "IndividualCI", c["release_mala_2"], banco.repo, False),
            ("una corrida a mano falla aunque elija la etiqueta", "refs/tags/v1.2.3", "Manual", c["main2"], banco.repo, False),
            ("una corrida programada falla", "refs/tags/v1.2.3", "Schedule", c["main2"], banco.repo, False),
            ("una corrida disparada por otro recurso falla", "refs/tags/v1.2.3", "ResourceTrigger", c["main2"], banco.repo, False),
            ("una corrida sin motivo falla", "refs/tags/v1.2.3", "", c["main2"], banco.repo, False),
            ("un Build.SourceVersion que no está en el clon falla", "refs/tags/v1.2.3", "IndividualCI", "f" * 40, banco.repo, False),
            ("una corrida de PR falla", "refs/pull/7/merge", "PullRequest", c["main2"], banco.repo, False),
            ("una rama falla", "refs/heads/main", "IndividualCI", c["main2"], banco.repo, False),
            ("v1.2 (sin parche) falla", "refs/tags/v1.2", "IndividualCI", c["main2"], banco.repo, False),
            ("v1.2.3-rc.1 falla", "refs/tags/v1.2.3-rc.1", "IndividualCI", c["main2"], banco.repo, False),
            ("v01.2.3 falla", "refs/tags/v01.2.3", "IndividualCI", c["main2"], banco.repo, False),
            ("1.2.3 sin v falla", "refs/tags/1.2.3", "IndividualCI", c["main2"], banco.repo, False),
            ("un commit que no es el del clon falla", "refs/tags/v1.2.3", "IndividualCI", c["main1"], banco.repo, False),
            ("sin ramas de origin falla", "refs/tags/v1.2.3", "IndividualCI", c["solo"], banco.solo, False),
            ("un clon superficial falla", "refs/tags/v1.2.3", "IndividualCI", c["main2"], banco.superficial, False),
        ):
            if repo == banco.repo:
                git(repo, "checkout", "-q", "--detach", en_el_clon.get(nombre, sha))
            codigo, salida, *_ = banco.correr(guardia, {"RAMA": rama, "MOTIVO": motivo, "COMMIT": sha}, cwd=repo)
            caso(f"etiqueta: {nombre}", (codigo == 0) == pasa and (pasa or "##vso[task.logissue type=error]etiqueta:" in salida))

    # Construir: los argumentos exactos de docker build. Corre en el clon de ejemplo, con el checkout en el commit de v1.2.3.
    construir = script_de(f"{PLANTILLAS}/construir.yml", "docker build")
    c = banco.commits
    if not toca(f"{PLANTILLAS}/construir.yml"):
        pass
    elif construir is None:
        caso("construir.yml tiene el docker build", False)
    else:
        git(banco.repo, "checkout", "-q", "--detach", c["main2"])
        base = {"RAMA": "refs/tags/v1.2.3", "COMMIT": c["main2"], "DOCKERFILE": "api/Dockerfile",
                "IMAGEN": "ghcr.io/alcanzamos/alcanzamos-api", "ETIQUETA_CI": ETIQUETA_CI}
        esperado = ["build", "--file", "api/Dockerfile", "--platform", "linux/amd64", "--provenance=false", "--label", ETIQUETA_CI,
                    "--label", "org.opencontainers.image.source=https://github.com/alcanzamos/alcanzamos",
                    "--label", f"org.opencontainers.image.revision={c['main2']}", "--label", "org.opencontainers.image.version=v1.2.3",
                    "--tag", "ghcr.io/alcanzamos/alcanzamos-api:v1.2.3", "."]
        codigo, _, llamadas, _, args, _ = banco.correr(construir, base, cwd=banco.repo)
        caso("construir: docker build con el Dockerfile, la etiqueta alcanzamos.ci=imagenes, las de OCI y la versión, sin publicar",
             codigo == 0 and args == esperado and len(llamadas) == 1)
        codigo, _, llamadas, _, args, _ = banco.correr(construir, {**base, "COMMIT": c["anotada"]}, cwd=banco.repo)
        caso("construir: con una etiqueta anotada, la etiqueta OCI revision es el commit, no el objeto de la etiqueta",
             codigo == 0 and args == esperado and c["anotada"] not in (args or []))
        for nombre, cambio in (("una rama", {"RAMA": "refs/heads/main"}), ("un commit inválido", {"COMMIT": "main"}),
                               ("un commit que no es el del clon", {"COMMIT": c["main1"]}),
                               ("un Build.SourceVersion que no está en el clon", {"COMMIT": "f" * 40})):
            codigo, _, llamadas, *_ = banco.correr(construir, {**base, **cambio}, cwd=banco.repo)
            caso(f"construir: con {nombre} falla sin construir", codigo != 0 and not llamadas)

    # Subir: el token solo por la entrada estándar de docker login, la sesión en la carpeta temporal y el digest.
    subir = script_de(f"{PLANTILLAS}/subir.yml", "docker push")
    if not toca(f"{PLANTILLAS}/subir.yml"):
        pass
    elif subir is None:
        caso("subir.yml tiene el docker push", False)
    else:
        base = {"GHCR_TOKEN": FALSO, "GHCR_USUARIO": "usuario-falso", "RAMA": "refs/tags/v1.2.3", "NOMBRE": "api",
                "IMAGEN": "ghcr.io/alcanzamos/alcanzamos-api", "VARIABLE": "imagen_api", "ETIQUETA_CI": ETIQUETA_CI,
                "CONFIG_DOCKER": "{caso}/docker-ghcr", "DIGESTS": "{caso}/digests", "FALSO_IMAGEN": "sha256:1234",
                "FALSO_PUSH": f"The push refers to repository [ghcr.io/alcanzamos/alcanzamos-api]\nv1.2.3: digest: {DIGEST} size: 1234",
                "DOCKER_HOST": None}
        codigo, salida, llamadas, entrada, _, carpeta = banco.correr(subir, base)
        ordenes = [l.split(" || ")[0] for l in llamadas]
        entornos = {l.split(" || ")[0].split()[1]: l.split(" || ")[1] for l in llamadas}
        digest = (carpeta / "digests" / "imagen_api")
        caso("subir: pasa y anota ghcr.io/alcanzamos/alcanzamos-api@sha256:<digest> en imagen_api",
             codigo == 0 and digest.is_file() and digest.read_text() == f"ghcr.io/alcanzamos/alcanzamos-api@{DIGEST}\n")
        caso("subir: el token llega solo por la entrada estándar de docker login --password-stdin", entrada == FALSO
             and "docker login ghcr.io --username usuario-falso --password-stdin" in ordenes)
        caso("subir: el token no sale en ningún argumento, en el entorno de ningún docker ni en la salida",
             FALSO not in "\n".join(llamadas) and FALSO not in salida and all(l.endswith("GHCR_TOKEN=") for l in llamadas))
        completos = (carpeta / "entornos.txt").read_text() if (carpeta / "entornos.txt").is_file() else ""
        caso("subir: el token no está en el entorno completo de ningún proceso hijo", completos != "" and FALSO not in completos)
        caso("subir: comprueba la imagen de este trabajo, entra, sube y cierra la sesión, en ese orden",
             ordenes == ["docker image ls --quiet --filter label=alcanzamos.ci=imagenes --filter reference=ghcr.io/alcanzamos/alcanzamos-api:v1.2.3",
                         "docker context inspect --format {{.Endpoints.docker.Host}}", "docker login ghcr.io --username usuario-falso --password-stdin",
                         "docker push ghcr.io/alcanzamos/alcanzamos-api:v1.2.3", "docker logout ghcr.io"])
        caso("subir: la sesión va a la carpeta temporal (DOCKER_CONFIG) y al demonio del contexto del agente (DOCKER_HOST)",
             all(f"DOCKER_CONFIG={carpeta}/docker-ghcr DOCKER_HOST=unix:///run/user/4242/docker.sock" in entornos.get(o, "")
                 for o in ("login", "push", "logout")))
        codigo, _, llamadas, *_ = banco.correr(subir, {**base, "DOCKER_HOST": "unix:///otro.sock"})
        caso("subir: con DOCKER_HOST ya fijado no lo cambia", codigo == 0 and not any("context" in l for l in llamadas)
             and all("DOCKER_HOST=unix:///otro.sock" in l for l in llamadas))
        for nombre, cambio, mensaje in (
            ("sin la variable secreta", {"GHCR_TOKEN": ""}, "GHCR_TOKEN_ESCRITURA"),
            ("con la variable secreta sin definir en Azure", {"GHCR_TOKEN": "$(GHCR_TOKEN_ESCRITURA)"}, "GHCR_TOKEN_ESCRITURA"),
            ("sin el usuario", {"GHCR_USUARIO": "$(GHCR_USUARIO)"}, "GHCR_USUARIO"),
            ("con una rama", {"RAMA": "refs/heads/main"}, "etiqueta de versión"),
        ):
            codigo, salida, llamadas, *_ = banco.correr(subir, {**base, **cambio})
            caso(f"subir: {nombre} falla sin llamar a docker", codigo != 0 and not llamadas and mensaje in salida)
        codigo, salida, llamadas, *_ = banco.correr(subir, {**base, "FALSO_IMAGEN": ""})
        caso("subir: sin la imagen de este trabajo falla antes de entrar a ghcr.io",
             codigo != 0 and not any("login" in l for l in llamadas) and "construyó este trabajo" in salida)
        for nombre, cambio in (
            ("si docker push falla", {"FALSO_PUSH_CODIGO": "1"}),
            ("si docker push no informa el digest", {"FALSO_PUSH": "v1.2.3: pushed"}),
            ("si docker push informa dos digests", {"FALSO_PUSH": f"a: digest: {DIGEST} size: 1\nb: digest: {OTRO_DIGEST} size: 2"}),
            ("si el digest no tiene 64 hexadecimales", {"FALSO_PUSH": "v1.2.3: digest: sha256:abc size: 1"}),
        ):
            codigo, _, llamadas, _, _, carpeta = banco.correr(subir, {**base, **cambio})
            caso(f"subir: {nombre}, falla, no anota nada y cierra la sesión", codigo != 0 and not (carpeta / "digests" / "imagen_api").exists()
                 and llamadas and llamadas[-1].startswith("docker logout ghcr.io"))
        codigo, salida, llamadas, _, _, carpeta = banco.correr(subir, {**base, "FALSO_LOGIN_CODIGO": "1"})
        caso("subir: si docker login falla, falla sin docker push, cierra la sesión, no muestra el token y no anota nada",
             codigo != 0 and not any(l.startswith("docker push") for l in llamadas) and bool(llamadas)
             and llamadas[-1].startswith("docker logout ghcr.io") and FALSO not in salida
             and not (carpeta / "digests" / "imagen_api").exists())

    # Copiar: la imagen oficial de PostgreSQL, tal cual y por digest, solo si cada digest coincide; el token, como en subir.
    copiar = script_de(f"{PLANTILLAS}/copiar.yml", "imagetools create")
    if not toca(f"{PLANTILLAS}/copiar.yml"):
        pass
    elif copiar is None:
        caso("copiar.yml tiene la copia con docker buildx imagetools create", False)
    else:
        bueno = manifiesto_de_prueba(fecha_hace(days=30))
        d_bueno = digest_de(bueno)
        otros_manifiestos = [(digest_de(b"arm64"), "arm64", "linux", MANIFIESTO_OCI),
                             (digest_de(b"atestacion"), "unknown", "unknown", MANIFIESTO_OCI)]

        def con_psql(amd64=bueno, indice=None, servido=None, copia=None, seco=None, digest_indice=None, digest_amd64=None):
            """El entorno de copiar.yml con los archivos que da el docker falso. `amd64`: el manifiesto que nombra el índice;
            `servido`: lo que da el registro por su digest (si no, `amd64`)."""
            if indice is None:
                indice = indice_de_prueba((digest_de(amd64), "amd64", "linux", MANIFIESTO_OCI), *otros_manifiestos)
            servido = amd64 if servido is None else servido
            carpeta = pathlib.Path(tempfile.mkdtemp(prefix="psql-", dir=banco.tmp))
            entorno = {}
            for nombre, datos in (("FALSO_INDICE", indice), ("FALSO_AMD64", servido), ("FALSO_COPIA", servido if copia is None else copia),
                                  ("FALSO_SECO", servido + b"\n" if seco is None else seco)):
                (carpeta / nombre).write_bytes(datos)
                entorno[nombre] = str(carpeta / nombre)
            return {"GHCR_TOKEN": FALSO, "GHCR_USUARIO": "usuario-falso", "RAMA": "refs/tags/v1.2.3",
                    "ORIGEN": f"postgres:18.6-alpine@{digest_de(indice) if digest_indice is None else digest_indice}",
                    "DIGEST_AMD64": digest_de(amd64) if digest_amd64 is None else digest_amd64, "IMAGEN": IMAGEN_PSQL,
                    "CONFIG_DOCKER": "{caso}/docker-ghcr", "DIGESTS": "{caso}/digests", "DOCKER_HOST": None, **entorno}

        copia_real = lambda llamadas: any(l.startswith("docker buildx imagetools create --prefer-index") for l in llamadas)
        sin_anotar = lambda carpeta: not (carpeta / "digests" / "imagen_psql").exists()
        entorno = con_psql()
        indice_bueno = entorno["ORIGEN"].partition("@")[2]
        codigo, salida, llamadas, entrada, args, carpeta = banco.correr(copiar, entorno)
        ordenes = [l.split(" || ")[0] for l in llamadas]
        anotado = carpeta / "digests" / "imagen_psql"
        caso("copiar: pasa y anota ghcr.io/alcanzamos/alcanzamos-psql@<digest del manifiesto linux/amd64> en imagen_psql",
             codigo == 0 and anotado.is_file() and anotado.read_text() == f"{IMAGEN_PSQL}@{d_bueno}\n")
        caso("copiar: copia de registro a registro el manifiesto linux/amd64 por digest, tal cual (--prefer-index=false), con la versión",
             args == ["buildx", "imagetools", "create", "--prefer-index=false", "--tag", f"{IMAGEN_PSQL}:v1.2.3",
                      f"docker.io/library/postgres@{d_bueno}"])
        caso("copiar: lee el índice fijado y el manifiesto, copia en seco, entra, copia, relee la copia y cierra la sesión, en ese orden",
             ordenes == ["docker context inspect --format {{.Endpoints.docker.Host}}",
                         f"docker buildx imagetools inspect --raw docker.io/library/postgres:18.6-alpine@{indice_bueno}",
                         f"docker buildx imagetools inspect --raw docker.io/library/postgres@{d_bueno}",
                         f"docker buildx imagetools create --dry-run --prefer-index=false --tag {IMAGEN_PSQL}:v1.2.3 docker.io/library/postgres@{d_bueno}",
                         "docker login ghcr.io --username usuario-falso --password-stdin",
                         f"docker buildx imagetools create --prefer-index=false --tag {IMAGEN_PSQL}:v1.2.3 docker.io/library/postgres@{d_bueno}",
                         f"docker buildx imagetools inspect --raw {IMAGEN_PSQL}:v1.2.3", "docker logout ghcr.io"])
        caso("copiar: el token llega solo por la entrada estándar de docker login --password-stdin", entrada == FALSO)
        completos = (carpeta / "entornos.txt").read_text() if (carpeta / "entornos.txt").is_file() else ""
        caso("copiar: el token no sale en ningún argumento, en el entorno de ningún proceso hijo ni en la salida",
             FALSO not in "\n".join(llamadas) and FALSO not in salida and completos != "" and FALSO not in completos)
        caso("copiar: todo va con la sesión de la carpeta temporal (DOCKER_CONFIG) y el demonio del contexto del agente (DOCKER_HOST)",
             len(llamadas) > 1 and all(f"DOCKER_CONFIG={carpeta}/docker-ghcr DOCKER_HOST=unix:///run/user/4242/docker.sock" in l
                                       for l in llamadas[1:]))
        codigo, _, llamadas, *_ = banco.correr(copiar, {**con_psql(), "DOCKER_HOST": "unix:///otro.sock"})
        caso("copiar: con DOCKER_HOST ya fijado no lo cambia", codigo == 0 and not any("context" in l for l in llamadas))
        codigo, _, _, _, _, carpeta = banco.correr(copiar, con_psql(amd64=manifiesto_de_prueba(fecha_hace(days=7, hours=1))))
        caso("copiar: una imagen de 7 días y una hora pasa", codigo == 0 and not sin_anotar(carpeta))
        for nombre, cambio, mensaje in (
            ("sin la variable secreta", {"GHCR_TOKEN": ""}, "GHCR_TOKEN_ESCRITURA"),
            ("con la variable secreta sin definir en Azure", {"GHCR_TOKEN": "$(GHCR_TOKEN_ESCRITURA)"}, "GHCR_TOKEN_ESCRITURA"),
            ("sin el usuario", {"GHCR_USUARIO": "$(GHCR_USUARIO)"}, "GHCR_USUARIO"),
            ("con una rama", {"RAMA": "refs/heads/main"}, "etiqueta de versión"),
            ("con el origen sin digest", {"ORIGEN": "postgres:18.6-alpine"}, "ORIGEN"),
            ("con el origen de otro registro", {"ORIGEN": f"ghcr.io/otro/postgres:18.6-alpine@{DIGEST}"}, "ORIGEN"),
            ("con DIGEST_AMD64 que no es un digest", {"DIGEST_AMD64": "sha256:abc"}, "DIGEST_AMD64"),
            ("con otro destino", {"IMAGEN": "ghcr.io/alcanzamos/alcanzamos-api"}, "alcanzamos-psql"),
        ):
            codigo, salida, llamadas, _, _, carpeta = banco.correr(copiar, {**con_psql(), **cambio})
            caso(f"copiar: {nombre} falla sin llamar a docker", codigo != 0 and not llamadas and mensaje in salida and sin_anotar(carpeta))
        indice_con = lambda *entradas: indice_de_prueba(*entradas, *otros_manifiestos)
        como_indice = manifiesto_de_prueba(fecha_hace(days=30), tipo=INDICE_OCI)
        for nombre, entorno, mensaje in (
            ("si los bytes del índice no tienen el digest fijado en ORIGEN", con_psql(digest_indice=OTRO_DIGEST), OTRO_DIGEST),
            ("si el índice no tiene linux/amd64", con_psql(indice=indice_con()), "linux/amd64"),
            ("si el linux/amd64 del índice es otro digest", con_psql(indice=indice_con((OTRO_DIGEST, "amd64", "linux", MANIFIESTO_OCI))),
             "linux/amd64"),
            ("si el índice tiene dos linux/amd64", con_psql(indice=indice_con((d_bueno, "amd64", "linux", MANIFIESTO_OCI),
                                                                             (OTRO_DIGEST, "amd64", "linux", MANIFIESTO_OCI))), "linux/amd64"),
            ("si el linux/amd64 del índice no es un manifiesto", con_psql(indice=indice_con((d_bueno, "amd64", "linux", INDICE_OCI))),
             "linux/amd64"),
            ("si los bytes del manifiesto no tienen DIGEST_AMD64", con_psql(servido=manifiesto_de_prueba(fecha_hace(days=30), config="bb")),
             d_bueno),
            ("si DIGEST_AMD64 no es el linux/amd64 del índice", con_psql(digest_amd64=OTRO_DIGEST), "linux/amd64"),
            ("si el manifiesto es un índice", con_psql(amd64=como_indice), "no es el manifiesto de una imagen"),
            ("si la imagen tiene 2 días", con_psql(amd64=manifiesto_de_prueba(fecha_hace(days=2))), "menos de 7 días"),
            ("si la imagen tiene 6 días y 23 horas", con_psql(amd64=manifiesto_de_prueba(fecha_hace(days=6, hours=23))), "menos de 7 días"),
            ("si la imagen no dice su fecha", con_psql(amd64=manifiesto_de_prueba(None)), "fecha"),
            ("si la fecha no tiene zona horaria", con_psql(amd64=manifiesto_de_prueba("2026-10-21T22:54:26")), "fecha"),
            ("si la fecha es del futuro", con_psql(amd64=manifiesto_de_prueba("2999-01-01T00:00:00Z")), "menos de 7 días"),
            ("si la copia en seco no es el mismo manifiesto", con_psql(seco=indice_con()), "tal cual"),
            ("si la copia en seco es el mismo JSON con otros bytes", con_psql(seco=json.dumps(json.loads(bueno)).encode() + b"\n"), "tal cual"),
            ("si la copia en seco tiene un salto de línea de más", con_psql(seco=bueno + b"\n\n"), "tal cual"),
            ("si no puede leer el índice", {**con_psql(), "FALSO_INDICE": "{caso}/no-existe"}, "no se pudo leer"),
        ):
            codigo, salida, llamadas, _, _, carpeta = banco.correr(copiar, entorno)
            caso(f"copiar: {nombre}, falla antes de entrar a ghcr.io, sin copiar ni anotar nada",
                 codigo != 0 and mensaje in salida and "type=error]copiar:" in salida and sin_anotar(carpeta)
                 and not any(l.startswith("docker login") for l in llamadas) and not copia_real(llamadas))
        # Sondas de la verificación independiente del 2026-12-22.
        hace = lambda zona, **delta: (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(**delta)).astimezone(
            datetime.timezone(datetime.timedelta(hours=zona))).isoformat()
        otro_json = lambda cambio: json.dumps({**json.loads(bueno), **cambio}).encode()
        for nombre, entorno, mensaje in (
            ("si el índice repite la misma entrada linux/amd64",
             con_psql(indice=indice_con((d_bueno, "amd64", "linux", MANIFIESTO_OCI), (d_bueno, "amd64", "linux", MANIFIESTO_OCI))), "linux/amd64"),
            ("si el amd64 del índice es de windows", con_psql(indice=indice_con((d_bueno, "amd64", "windows", MANIFIESTO_OCI))), "linux/amd64"),
            ("si la imagen tiene 6 días y 23 horas escritos con -12:00", con_psql(amd64=manifiesto_de_prueba(hace(-12, days=6, hours=23))),
             "menos de 7 días"),
            ("si la copia en seco agrega una anotación", con_psql(seco=otro_json({"annotations": {"x": "y"}})), "tal cual"),
        ):
            codigo, salida, llamadas, _, _, carpeta = banco.correr(copiar, entorno)
            caso(f"copiar: {nombre}, falla antes de entrar a ghcr.io, sin copiar ni anotar nada",
                 codigo != 0 and mensaje in salida and "type=error]copiar:" in salida and sin_anotar(carpeta)
                 and not any(l.startswith("docker login") for l in llamadas) and not copia_real(llamadas))
        codigo, _, llamadas, _, _, carpeta = banco.correr(copiar, con_psql(amd64=manifiesto_de_prueba(1760000000)))
        caso("copiar: si la fecha no es un texto falla cerrado, sin entrar a ghcr.io, sin copiar ni anotar nada",
             codigo != 0 and sin_anotar(carpeta) and not any(l.startswith("docker login") for l in llamadas) and not copia_real(llamadas))
        for zona in (14,):
            codigo, _, _, _, _, carpeta = banco.correr(copiar, con_psql(amd64=manifiesto_de_prueba(hace(zona, days=7, hours=1))))
            caso(f"copiar: una imagen de 7 días y una hora escritos con {zona:+d}:00 pasa", codigo == 0 and not sin_anotar(carpeta))
        for nombre, entorno in (
            ("envuelta en un índice", con_psql(copia=indice_de_prueba((d_bueno, "amd64", "linux", MANIFIESTO_OCI)))),
            ("con un salto de línea de más", con_psql(copia=bueno + b"\n")),
        ):
            codigo, salida, llamadas, _, _, carpeta = banco.correr(copiar, entorno)
            caso(f"copiar: si ghcr.io devuelve la copia {nombre}, falla, no anota imagen_psql y cierra la sesión",
                 codigo != 0 and d_bueno in salida and sin_anotar(carpeta) and bool(llamadas)
                 and llamadas[-1].startswith("docker logout ghcr.io") and FALSO not in salida)
        for nombre, entorno, mensaje in (
            ("si docker login falla", {**con_psql(), "FALSO_LOGIN_CODIGO": "1"}, ""),
            ("si la copia falla", {**con_psql(), "FALSO_CREATE_CODIGO": "1"}, "no se pudo copiar"),
            ("si la copia en ghcr.io tiene otro digest", con_psql(copia=manifiesto_de_prueba(fecha_hace(days=30), config="cc")), d_bueno),
            ("si no puede leer la copia en ghcr.io", {**con_psql(), "FALSO_COPIA": "{caso}/no-existe"}, "no se pudo leer"),
        ):
            codigo, salida, llamadas, _, _, carpeta = banco.correr(copiar, entorno)
            caso(f"copiar: {nombre}, falla, no anota imagen_psql, cierra la sesión y no muestra el token",
                 codigo != 0 and mensaje in salida and sin_anotar(carpeta) and bool(llamadas)
                 and llamadas[-1].startswith("docker logout ghcr.io") and FALSO not in salida)
        codigo, _, llamadas, *_ = banco.correr(copiar, {**con_psql(), "FALSO_LOGIN_CODIGO": "1"})
        caso("copiar: si docker login falla, no copia", codigo != 0 and not copia_real(llamadas))

    # Resumen: imagenes.tfvars, imagenes.json y resumen.md con las tres referencias por digest.
    resumen = script_de(f"{PLANTILLAS}/publicar.yml", "imagenes.tfvars")
    if not toca(f"{PLANTILLAS}/publicar.yml"):
        pass
    elif resumen is None:
        caso("publicar.yml tiene el paso del resumen", False)
    else:
        api, web = f"ghcr.io/alcanzamos/alcanzamos-api@{DIGEST}", f"ghcr.io/alcanzamos/alcanzamos-web@{OTRO_DIGEST}"
        psql = f"{IMAGEN_PSQL}@sha256:{'ef' * 32}"
        tres = {"imagen_api": api, "imagen_web": web, "imagen_psql": psql}

        def con_digests(contenido):
            n = banco.n + 1
            digests = banco.tmp / f"digests-{n}"
            digests.mkdir()
            for variable, valor in contenido.items():
                (digests / variable).write_text(valor + "\n")
            return {"RAMA": "refs/tags/v1.2.3", "COMMIT": c["main2"], "DIGESTS": str(digests), "SALIDA": "{caso}/imagenes"}

        def leer_json(ruta):
            try:
                return json.loads(ruta.read_text())
            except (OSError, ValueError):
                return None

        git(banco.repo, "checkout", "-q", "--detach", c["main2"])
        codigo, salida, _, _, _, carpeta = banco.correr(resumen, con_digests(tres), cwd=banco.repo)
        salida_dir = carpeta / "imagenes"
        tfvars = (salida_dir / "imagenes.tfvars").read_text() if (salida_dir / "imagenes.tfvars").is_file() else ""
        try:
            datos = json.loads((salida_dir / "imagenes.json").read_text())
        except (OSError, ValueError):
            datos = None
        caso("resumen: imagenes.tfvars con imagen_api, imagen_web e imagen_psql por digest",
             codigo == 0 and tfvars == f'imagen_api = "{api}"\nimagen_web = "{web}"\nimagen_psql = "{psql}"\n')
        caso("resumen: imagenes.json con la versión, el commit y los tres digests",
             datos == {"version": "v1.2.3", "commit": c["main2"], **tres})
        md = (salida_dir / "resumen.md").read_text() if (salida_dir / "resumen.md").is_file() else ""
        caso("resumen: resumen.md con las tres imágenes, subido con task.uploadsummary",
             all(f"| `{variable}` | `{valor}` |" in md for variable, valor in tres.items())
             and f"##vso[task.uploadsummary]{salida_dir}/resumen.md" in salida)
        codigo, _, _, _, _, carpeta = banco.correr(resumen, {**con_digests(tres), "COMMIT": c["anotada"]}, cwd=banco.repo)
        md = (carpeta / "imagenes" / "resumen.md").read_text() if (carpeta / "imagenes" / "resumen.md").is_file() else ""
        caso("resumen: con una etiqueta anotada, imagenes.json y resumen.md llevan el commit, no el objeto de la etiqueta",
             codigo == 0 and leer_json(carpeta / "imagenes" / "imagenes.json") == {"version": "v1.2.3", "commit": c["main2"], **tres}
             and c["main2"] in md and c["anotada"] not in md)
        for nombre, commit_falso in (("un commit que no es el del clon", c["main1"]), ("un Build.SourceVersion que no está en el clon", "f" * 40)):
            codigo, _, _, _, _, carpeta = banco.correr(resumen, {**con_digests(tres), "COMMIT": commit_falso}, cwd=banco.repo)
            caso(f"resumen: con {nombre} falla sin escribir imagenes.tfvars", codigo != 0 and not (carpeta / "imagenes" / "imagenes.tfvars").exists())
        for nombre, contenido in (
            ("sin el digest de la web", {"imagen_api": api, "imagen_psql": psql}),
            ("sin el digest de PostgreSQL (imagen_psql)", {"imagen_api": api, "imagen_web": web}),
            ("con la imagen por etiqueta y no por digest", {**tres, "imagen_api": "ghcr.io/alcanzamos/alcanzamos-api:v1.2.3"}),
            ("con la web por etiqueta", {**tres, "imagen_web": "ghcr.io/alcanzamos/alcanzamos-web:v1.2.3"}),
            ("con PostgreSQL por etiqueta", {**tres, "imagen_psql": f"{IMAGEN_PSQL}:v1.2.3"}),
            ("con PostgreSQL de Docker Hub", {**tres, "imagen_psql": f"docker.io/library/postgres@{DIGEST}"}),
            ("con PostgreSQL cruzada con el API", {**tres, "imagen_psql": api}),
            ("con dos referencias de PostgreSQL", {**tres, "imagen_psql": psql + "\n" + psql}),
            ("con PostgreSQL y un retorno de carro", {**tres, "imagen_psql": psql + "\r"}),
            ("con las dos imágenes cruzadas", {**tres, "imagen_api": web, "imagen_web": api}),
            ("con otro registro", {**tres, "imagen_api": f"docker.io/alcanzamos/alcanzamos-api@{DIGEST}"}),
        ):
            codigo, _, _, _, _, carpeta = banco.correr(resumen, con_digests(contenido), cwd=banco.repo)
            caso(f"resumen: {nombre} falla sin escribir imagenes.tfvars", codigo != 0 and not (carpeta / "imagenes" / "imagenes.tfvars").exists())
        codigo, salida, *_ = banco.correr(resumen, con_digests({"imagen_api": api, "imagen_web": web}), cwd=banco.repo)
        caso("resumen: sin imagen_psql dice que falta la copia de PostgreSQL",
             codigo != 0 and "##vso[task.logissue type=error]resumen: falta imagen_psql" in salida)

    # Limpieza: solo las imágenes de la versión, por nombre y con la etiqueta; nunca prune.
    limpieza = script_de(f"{PLANTILLAS}/publicar.yml", "docker rmi")
    if not toca(f"{PLANTILLAS}/publicar.yml"):
        pass
    elif limpieza is None:
        caso("publicar.yml tiene el paso de limpieza", False)
    else:
        base = {"RAMA": "refs/tags/v1.2.3", "ETIQUETA_CI": ETIQUETA_CI, "CONFIG_DOCKER": "{caso}", "FALSO_IMAGEN": "sha256:1234"}
        codigo, _, llamadas, *_ = banco.correr(limpieza, base)
        quitadas = [l.split(" || ")[0] for l in llamadas if l.startswith("docker rmi")]
        caso("limpieza: quita por nombre las dos imágenes de la versión y cierra la sesión de la carpeta temporal",
             codigo == 0 and quitadas == ["docker rmi ghcr.io/alcanzamos/alcanzamos-api:v1.2.3", "docker rmi ghcr.io/alcanzamos/alcanzamos-web:v1.2.3"]
             and any(l.startswith("docker logout ghcr.io") for l in llamadas)
             and all("label=alcanzamos.ci=imagenes" in l for l in llamadas if l.startswith("docker image ls")))
        caso("limpieza: nunca prune ni otra orden que quite algo", not any(re.search(r"prune|docker (rm|image rm|system|volume)\b", l) for l in llamadas))
        codigo, _, llamadas, *_ = banco.correr(limpieza, {**base, "FALSO_IMAGEN": ""})
        caso("limpieza: sin imágenes de esta corrida no quita nada y no falla", codigo == 0 and not any(l.startswith("docker rmi") for l in llamadas))
        codigo, salida, llamadas, *_ = banco.correr(limpieza, {**base, "FALSO_RMI_CODIGO": "1"})
        caso("limpieza: si no puede quitar una imagen avisa y no falla", codigo == 0 and "No se pudo quitar la imagen" in salida)
        codigo, _, llamadas, *_ = banco.correr(limpieza, {**base, "RAMA": "refs/heads/main"})
        caso("limpieza: si la corrida no es de una etiqueta no toca Docker", codigo == 0 and not llamadas)

    # Regla del despliegue: govulncheck en cada módulo (MODULOS, el del YAML) y un aviso (arreglo de menos de 7 días) falla.
    estricta = paso_de(f"{PLANTILLAS}/vulnerabilidades.yml", "govulncheck")
    if not toca(f"{PLANTILLAS}/vulnerabilidades.yml"):
        pass
    elif estricta is None:
        caso("vulnerabilidades.yml tiene el paso de la regla del despliegue", False)
    else:
        vuln = banco.vuln
        base = {"MODULOS": estricta["env"].get("MODULOS", ""), "FUENTE": str(vuln), "FALSO_MODULOS": "",
                "FALSO_SALIDA": "", "FALSO_CODIGO": "0"}
        aviso = {"FALSO_SALIDA": "##vso[task.logissue type=warning]GO-2026-0001 en stdlib", "FALSO_CODIGO": "0"}
        error = {"FALSO_SALIDA": "##vso[task.logissue type=error]GO-2026-0002 en stdlib", "FALSO_CODIGO": "1"}
        codigo, salida, _, _, _, carpeta = banco.correr(estricta["script"], base, cwd=vuln)
        leer = lambda nombre: (carpeta / nombre).read_text().splitlines() if (carpeta / nombre).is_file() else []
        caso("vulnerabilidades: sin vulnerabilidades alcanzadas pasa", codigo == 0)
        caso("vulnerabilidades: govulncheck (el fijado en api/go.mod) corre en api y en web/servidor, cada uno en su carpeta",
             leer("go.txt") == [f"go -C {vuln}/api tool -n govulncheck"]
             and leer("govulncheck.txt") == [f"{vuln}/{m} -format json ./..." for m in MODULOS_DE_PRUEBA])
        for nombre, cambio, mensaje in (
            ("un arreglo de menos de 7 días (aviso) en api falla", {**aviso, "FALSO_MODULOS": "api"}, "el código de api alcanza"),
            ("un arreglo de menos de 7 días (aviso) solo en web/servidor falla", {**aviso, "FALSO_MODULOS": "web/servidor"},
             "el código de web/servidor alcanza"),
            ("una falla de la barrera en api falla", {**error, "FALSO_MODULOS": "api"}, "GO-2026-0002"),
            ("una falla de la barrera solo en web/servidor falla", {**error, "FALSO_MODULOS": "web/servidor"}, "GO-2026-0002"),
            ("si govulncheck no termina, falla", {"FALSO_GOVULNCHECK_CODIGO": "1"}, ""),
            ("un módulo sin go.mod falla", {"MODULOS": "api web/otro"}, "web/otro no es un módulo de Go"),
            ("sin módulos falla", {"MODULOS": ""}, "no hay módulos de Go"),
            ("con MODULOS solo de espacios falla", {"MODULOS": "  "}, "no hay módulos de Go"),
        ):
            codigo, salida, *_ = banco.correr(estricta["script"], {**base, **cambio}, cwd=vuln)
            caso(f"vulnerabilidades: {nombre}", codigo != 0 and mensaje in salida)
    return fallas


# --- mutaciones -----------------------------------------------------------------------------------------------------------------
# Cambios que la prueba debe rechazar: (archivo, texto, reemplazo). Unos los ve la revisión de la forma; otros, solo los scripts.
MUTACIONES = (
    # Disparo.
    (PIPELINE, "trigger:\n  branches:\n    exclude:\n      - '*'\n", "trigger:\n  branches:\n    include:\n      - main\n"),
    (PIPELINE, "    include:\n      - v*\n", "    include:\n      - '*'\n"),
    (PIPELINE, "pr: none\n", ""),
    (PIPELINE, "pr: none\n", "pr:\n  drafts: false\n  branches:\n    include:\n      - main\n"),
    (PIPELINE, "pr: none\n", "pr: none\nschedules:\n  - cron: \"0 10 * * *\"\n    branches:\n      include:\n        - main\n"),
    # Etapas.
    (PIPELINE, "  - stage: movil\n    displayName: movil\n    dependsOn: etiqueta\n    jobs:\n      - template: plantillas/movil.yml\n\n", ""),
    (PIPELINE, "      - template: plantillas/api.yml\n", "      - template: plantillas/web.yml\n"),
    (PIPELINE, "in(dependencies.infra.result, 'Succeeded', 'SucceededWithIssues')", "in(dependencies.infra.result, 'Succeeded', 'SucceededWithIssues', 'Skipped')"),
    (PIPELINE, "    condition: and(in(dependencies.etiqueta.result", "    condition: always()\n    # and(in(dependencies.etiqueta.result"),
    (PIPELINE, "      - infra\n      - vulnerabilidades\n    condition:", "      - infra\n    condition:"),
    (PIPELINE, "    displayName: api\n    dependsOn: etiqueta\n", "    displayName: api\n    dependsOn: []\n"),
    (PIPELINE, "    displayName: web\n    dependsOn: etiqueta\n", "    displayName: web\n    dependsOn: etiqueta\n    condition: false\n"),
    (PIPELINE, "      - template: plantillas/api.yml\n",
     "      - job: atajo\n        steps:\n          - script: echo sin barreras\n      - template: plantillas/api.yml\n"),
    # El grupo con el token: solo en `publicar`.
    (PIPELINE, "    variables:\n      - group: ghcr-escritura\n", ""),
    (PIPELINE, "    displayName: api\n    dependsOn: etiqueta\n", "    displayName: api\n    dependsOn: etiqueta\n    variables:\n      - group: ghcr-escritura\n"),
    (PIPELINE, "variables:\n  GOPATH:", "variables:\n  - group: ghcr-escritura\n  GOPATH:"),
    # La primera etapa.
    (f"{PLANTILLAS}/etiqueta.yml", r"^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$", r"^refs/tags/v"),
    (f"{PLANTILLAS}/etiqueta.yml", "IndividualCI|BatchedCI) ;;", "IndividualCI|BatchedCI|Manual) ;;"),
    (f"{PLANTILLAS}/etiqueta.yml", "IndividualCI|BatchedCI) ;;", "IndividualCI|BatchedCI|Schedule) ;;"),
    (f"{PLANTILLAS}/etiqueta.yml", "refs/remotes/origin/main 'refs/remotes/origin/release/*'", "'refs/remotes/origin/*'"),
    (f"{PLANTILLAS}/etiqueta.yml", "refs/remotes/origin/main 'refs/remotes/origin/release/*'",
     "refs/remotes/origin/main 'refs/remotes/origin/release/*' 'refs/remotes/origin/fix/*'"),
    (f"{PLANTILLAS}/etiqueta.yml", r"^refs/remotes/origin/release/(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$", r"^refs/remotes/origin/release/.+$"),
    (f"{PLANTILLAS}/etiqueta.yml", r"^refs/remotes/origin/release/(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$", r"^refs/remotes/origin/release/(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)"),
    (f"{PLANTILLAS}/etiqueta.yml", r"^refs/remotes/origin/release/(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$", r"^refs/remotes/origin/release/[0-9]+\.[0-9]+$"),
    (f"{PLANTILLAS}/etiqueta.yml", "        fetchDepth: 0\n", "        fetchDepth: 1\n"),
    (f"{PLANTILLAS}/etiqueta.yml", '[ "$(git rev-parse HEAD)" = "$commit" ] || fallo', '[ "$(git rev-parse HEAD)" = "$commit" ] || true'),
    (f"{PLANTILLAS}/etiqueta.yml", 'commit="$(git rev-parse --verify --quiet "$COMMIT^{commit}")"', 'commit="$COMMIT"'),
    # comun y vulnerabilidades.
    (f"{PLANTILLAS}/comun.yml", "          rango: HEAD\n", "          rango: PR\n"),
    (f"{PLANTILLAS}/comun.yml", "      - script: python3 -I -B .azure-pipelines/pruebas/filtros.py\n",
     "      - script: python3 -I -B .azure-pipelines/pruebas/filtros.py\n        condition: false\n"),
    (f"{PLANTILLAS}/vulnerabilidades.yml", "            exit 1\n", "            true\n"),
    (f"{PLANTILLAS}/vulnerabilidades.yml", "      - template: ../pasos/vulnerabilidades.yml\n", ""),
    (f"{PLANTILLAS}/vulnerabilidades.yml", "          MODULOS: api web/servidor\n", "          MODULOS: api\n"),
    (f"{PLANTILLAS}/vulnerabilidades.yml", '(cd "$FUENTE/$modulo" && "$govulncheck" -format json ./...)',
     '(cd "$FUENTE/api" && "$govulncheck" -format json ./...)'),
    # Construir.
    (f"{PLANTILLAS}/construir.yml", '        --label "$ETIQUETA_CI" \\\n', ""),
    (f"{PLANTILLAS}/construir.yml", "docker build --file", "docker build --push --file"),
    (f"{PLANTILLAS}/construir.yml", "      ETIQUETA_CI: alcanzamos.ci=imagenes\n", "      ETIQUETA_CI: alcanzamos.ci=otra\n"),
    (f"{PLANTILLAS}/construir.yml", "      - web\n", "      - web\n      - movil\n"),
    (f"{PLANTILLAS}/construir.yml", 'commit="$(git rev-parse --verify --quiet "$COMMIT^{commit}")"', 'commit="$COMMIT"'),
    (f"{PLANTILLAS}/construir.yml", '[ "$(git rev-parse HEAD)" = "$commit" ] || fallo', '[ "$(git rev-parse HEAD)" = "$commit" ] || true'),
    (f"{PLANTILLAS}/construir.yml", '--label "org.opencontainers.image.revision=$commit"', '--label "org.opencontainers.image.revision=$COMMIT"'),
    # Subir y el token.
    (f"{PLANTILLAS}/subir.yml", "printf '%s' \"$token\" | docker login ghcr.io --username \"$GHCR_USUARIO\" --password-stdin",
     "docker login ghcr.io --username \"$GHCR_USUARIO\" --password \"$token\""),
    (f"{PLANTILLAS}/subir.yml", "      set -euo pipefail\n", "      set -euxo pipefail\n"),
    (f"{PLANTILLAS}/subir.yml", "      token=\"$GHCR_TOKEN\"\n", "      token=\"$GHCR_TOKEN\"\n      echo \"$GHCR_TOKEN\"\n"),
    (f"{PLANTILLAS}/subir.yml", "      unset GHCR_TOKEN\n", ""),
    (f"{PLANTILLAS}/subir.yml", "      token=\"$GHCR_TOKEN\"\n", "      token=\"$GHCR_TOKEN\"\n      export token\n"),
    (f"{PLANTILLAS}/subir.yml", "      set -euo pipefail\n", "      set -euo pipefail\n      set -a\n"),
    (f"{PLANTILLAS}/subir.yml", "      set -euo pipefail\n", "      set -eu\n"),
    (f"{PLANTILLAS}/subir.yml", "--password-stdin\n      unset token\n", "--password-stdin || echo \"sin sesión\"\n      unset token\n"),
    (f"{PLANTILLAS}/subir.yml", "      trap 'docker logout ghcr.io > /dev/null' EXIT\n", ""),
    (f"{PLANTILLAS}/subir.yml", "      export DOCKER_CONFIG=\"$CONFIG_DOCKER\"\n", ""),
    (f"{PLANTILLAS}/subir.yml", '--filter "label=$ETIQUETA_CI" ', ""),
    (f"{PLANTILLAS}/subir.yml", "      CONFIG_DOCKER: $(Agent.TempDirectory)/docker-ghcr\n", "      CONFIG_DOCKER: $(HOME)/.docker\n"),
    (f"{PLANTILLAS}/construir.yml", "      ETIQUETA_CI: alcanzamos.ci=imagenes\n", "      ETIQUETA_CI: alcanzamos.ci=imagenes\n      GHCR_TOKEN: $(GHCR_TOKEN_ESCRITURA)\n"),
    (f"{PLANTILLAS}/subir.yml", '      echo "$VARIABLE = $referencia"\n', '      echo "$VARIABLE = $referencia $(GHCR_TOKEN_ESCRITURA)"\n'),
    # Publicar: orden, artefacto, resumen y limpieza.
    (f"{PLANTILLAS}/publicar.yml", "      - template: construir.yml\n        parameters:\n          nombre: web\n\n      - template: copiar.yml\n\n"
     "      - template: subir.yml\n        parameters:\n          nombre: api\n",
     "      - template: copiar.yml\n\n      - template: subir.yml\n        parameters:\n          nombre: api\n\n"
     "      - template: construir.yml\n        parameters:\n          nombre: web\n"),
    (f"{PLANTILLAS}/publicar.yml", "      - template: copiar.yml\n\n", ""),
    (f"{PLANTILLAS}/publicar.yml", "[ -f \"$DIGESTS/imagen_psql\" ] || fallo", "true || fallo"),
    (f"{PLANTILLAS}/publicar.yml", r"^ghcr\.io/alcanzamos/alcanzamos-psql@sha256:[0-9a-f]{64}$", r"@sha256:[0-9a-f]{64}$"),
    (f"{PLANTILLAS}/publicar.yml", r'imagen_web = "%s"\nimagen_psql = "%s"\n', r'imagen_web = "%s"\n'),
    (f"{PLANTILLAS}/publicar.yml", "        artifact: imagenes\n", "        artifact: imagenes\n        condition: false\n"),
    (f"{PLANTILLAS}/publicar.yml", 'commit="$(git rev-parse --verify --quiet "$COMMIT^{commit}")"', 'commit="$COMMIT"'),
    (f"{PLANTILLAS}/publicar.yml", '[ "$(git rev-parse HEAD)" = "$commit" ] || fallo', '[ "$(git rev-parse HEAD)" = "$commit" ] || true'),
    (f"{PLANTILLAS}/publicar.yml", '"$version" "$commit" "$api" "$web" "$psql"', '"$version" "$COMMIT" "$api" "$web" "$psql"'),
    # Copiar la imagen de PostgreSQL: origen, copia tal cual, cada digest, la regla de los 7 días y la sesión.
    (f"{PLANTILLAS}/copiar.yml", "      ORIGEN: postgres:18.6-alpine@sha256:", "      ORIGEN: postgres:18.6-alpine\n      X: sha256:"),
    (f"{PLANTILLAS}/copiar.yml", "      ORIGEN: postgres:18.6-alpine@sha256:8", "      ORIGEN: postgres:18.6-alpine@sha256:9"),
    (f"{PLANTILLAS}/copiar.yml", "      IMAGEN: ghcr.io/alcanzamos/alcanzamos-psql\n", "      IMAGEN: ghcr.io/alcanzamos/postgres\n"),
    (f"{PLANTILLAS}/copiar.yml", "      DIGEST_AMD64: sha256:3b0ef735", "      DIGEST_AMD64: sha256:4b0ef735"),
    (f"{PLANTILLAS}/copiar.yml", 'fuente="docker.io/library/postgres@$DIGEST_AMD64"', 'fuente="docker.io/library/$ORIGEN"'),
    (f"{PLANTILLAS}/copiar.yml", "      token=\"$GHCR_TOKEN\"\n", "      token=\"$GHCR_TOKEN\"\n      export token\n"),
    (f"{PLANTILLAS}/copiar.yml", "      CONFIG_DOCKER: $(Agent.TempDirectory)/docker-ghcr\n", "      CONFIG_DOCKER: $(HOME)/.docker\n"),
    (f"{PLANTILLAS}/copiar.yml", 'create --prefer-index=false --tag "$IMAGEN:$version" "$fuente"', 'create --tag "$IMAGEN:$version" "$fuente"'),
    (f"{PLANTILLAS}/copiar.yml", 'create --dry-run --prefer-index=false --tag', 'create --dry-run --tag'),
    (f"{PLANTILLAS}/copiar.yml", "    if real != digest:\n", "    if False:\n"),
    (f"{PLANTILLAS}/copiar.yml", "and plataforma.get(\"architecture\") == \"amd64\"", "and plataforma.get(\"architecture\") in (\"amd64\", \"arm64\")"),
    (f"{PLANTILLAS}/copiar.yml", "    if [m.get(\"digest\") for m in amd64] != [digest_amd64]", "    if not amd64"),
    (f"{PLANTILLAS}/copiar.yml", "or amd64[0].get(\"mediaType\") not in MANIFIESTO:", "or False:"),
    (f"{PLANTILLAS}/copiar.yml", "    if manifiesto.get(\"mediaType\") not in MANIFIESTO:\n", "    if False:\n"),
    (f"{PLANTILLAS}/copiar.yml", "datetime.timedelta(days=7)", "datetime.timedelta(days=1)"),
    (f"{PLANTILLAS}/copiar.yml", "    if fecha.tzinfo is None:\n", "    if False:\n"),
    (f"{PLANTILLAS}/copiar.yml", "    if real != digest_amd64:\n", "    if False:\n"),
    (f"{PLANTILLAS}/copiar.yml", "seco = seco[:-1]", "seco = seco.rstrip(b\"\\n\")"),
    (f"{PLANTILLAS}/copiar.yml", '      verificar seco ', '      true '),
    (f"{PLANTILLAS}/copiar.yml", "--password-stdin\n      unset token\n", "--password-stdin\n"),
    (f"{PLANTILLAS}/subir.yml", "--password-stdin\n      unset token\n", "--password-stdin\n"),
    (f"{PLANTILLAS}/copiar.yml", '      verificar copia "$TEMPORAL/psql-copia.json" "$DIGEST_AMD64"\n', ""),
    (f"{PLANTILLAS}/copiar.yml", '      verificar origen ', '      true '),
    (f"{PLANTILLAS}/copiar.yml", "      trap 'docker logout ghcr.io > /dev/null' EXIT\n", ""),
    (f"{PLANTILLAS}/copiar.yml", "      export DOCKER_CONFIG=\"$CONFIG_DOCKER\"\n", ""),
    (f"{PLANTILLAS}/copiar.yml", "      unset GHCR_TOKEN\n", ""),
    (f"{PLANTILLAS}/copiar.yml", "      set -euo pipefail\n", "      set -euxo pipefail\n"),
    (f"{PLANTILLAS}/copiar.yml", "--password-stdin\n      unset token\n", "--password-stdin || echo \"sin sesión\"\n      unset token\n"),
    (f"{PLANTILLAS}/copiar.yml", '      docker buildx imagetools create --prefer-index', '      docker pull "$fuente"\n      docker buildx imagetools create --prefer-index'),
    (f"{PLANTILLAS}/publicar.yml", r"^ghcr\.io/alcanzamos/alcanzamos-api@sha256:[0-9a-f]{64}$", r"^ghcr\.io/alcanzamos/alcanzamos-api[:@]"),
    (f"{PLANTILLAS}/publicar.yml", '          [[ "$web" =~ ^ghcr\\.io/alcanzamos/alcanzamos-web@sha256:[0-9a-f]{64}$ ]] || fallo "imagen_web no es '
     'alcanzamos-web por digest: $web"\n', ""),
    (f"{PLANTILLAS}/publicar.yml", "        condition: always()\n        displayName: Quitar", "        displayName: Quitar"),
    (f"{PLANTILLAS}/publicar.yml", 'docker rmi "$etiquetada"', 'docker image prune --force --filter "label=$ETIQUETA_CI"'),
    (f"{PLANTILLAS}/publicar.yml", 'docker rmi "$etiquetada"', 'docker rmi "$(docker image ls --quiet)"'),
    (f"{PLANTILLAS}/publicar.yml", '--filter "label=$ETIQUETA_CI" --filter "reference=$etiquetada")" ]; then',
     '--filter "reference=$etiquetada")" ]; then'),
    (f"{PLANTILLAS}/publicar.yml", "      - checkout: self\n", "      - checkout: self\n      - script: docker pull ghcr.io/alcanzamos/alcanzamos-api:latest\n"),
)


# Lo que revisar_mutaciones agrega a otro YAML (plantillas/web.yml): la variable secreta con la macro o con una expresión, y el
# grupo en cada forma que Azure acepta (en bloque, en línea dentro de un trabajo de plantilla y con la clave entre comillas).
AGREGADOS = (
    "\n      X: $(GHCR_TOKEN_ESCRITURA)\n",
    "\n      X: $[variables['GHCR_TOKEN_ESCRITURA']]\n",
    "\nvariables:\n  - group: ghcr-escritura\n",
    "\njobs:\n  - job: atajo\n    variables: [{group: ghcr-escritura}]\n",
    "\njobs:\n  - job: atajo\n    variables:\n      - {group: ghcr-escritura}\n",
    "\njobs:\n  - job: atajo\n    variables:\n      - \"group\": ghcr-escritura\n",
)


def revisar(textos, dockerfiles, otros, carpetas, banco, callar=False, solo=None):
    return revisar_forma(textos, dockerfiles, otros, carpetas) + probar_scripts(textos, banco, callar, solo)


def revisar_mutaciones(textos, dockerfiles, otros, carpetas, banco):
    """Cada mutación debe hacer fallar una prueba que, sin ella, pasa."""
    if revisar(textos, dockerfiles, otros, carpetas, banco, callar=True):
        return ["imagenes: las mutaciones no se prueban porque el pipeline sin cambios ya falla"]
    fallas = []
    for archivo, viejo, nuevo in MUTACIONES:
        texto = textos.get(archivo, "")
        if viejo not in texto:
            fallas.append(f"imagenes: mutación sin su texto en {archivo}: {viejo!r}")
            continue
        mutados = {**textos, archivo: texto.replace(viejo, nuevo, 1)}
        if not revisar(mutados, dockerfiles, otros, carpetas, banco, callar=True, solo=archivo):
            fallas.append(f"imagenes: la prueba no detecta el cambio en {archivo}: {viejo!r} -> {nuevo!r}")
    # Una base del Dockerfile sin digest.
    for ruta, texto in dockerfiles.items():
        roto = re.sub(r"@sha256:[0-9a-f]{64}", "", texto, count=1)
        if roto == texto or not revisar_imagenes_fijadas(textos, {**dockerfiles, ruta: roto}):
            fallas.append(f"imagenes: la prueba no detecta un FROM sin digest en {ruta}")
    # Otro YAML que nombra la variable secreta (con la macro o con una expresión) o usa su grupo.
    for agregado in AGREGADOS:
        if not revisar_secretos(textos, {**otros, "plantillas/web.yml": otros.get("plantillas/web.yml", "") + agregado}):
            fallas.append(f"imagenes: la prueba no detecta en otro YAML: {agregado.strip()!r}")
    # POSTGRES_IMAGEN y ORIGEN pasan juntos a otro índice sin anotar su manifiesto linux/amd64 (DIGEST_AMD64 queda con el anterior).
    actual, otro = postgres_del_api(otros) or "", "postgres:18.7-alpine@sha256:" + "9" * 64
    ruta = f"{PLANTILLAS}/copiar.yml"
    if not actual or not revisar_copia({**textos, ruta: textos.get(ruta, "").replace(actual, otro)}, otro):
        fallas.append("imagenes: la prueba no detecta que POSTGRES_IMAGEN y ORIGEN cambien sin el DIGEST_AMD64 de su índice")
    # Un Dockerfile que compila Go sin copiar una carpeta con go.mod, o que compila un módulo que la regla del despliegue no analiza.
    web = dockerfiles.get("web/Dockerfile", "")
    for roto, es_modulo in ((web.replace("COPY web/servidor ./", "COPY web/otro ./", 1), es_modulo_del_repositorio),
                            (web.replace("COPY web/servidor ./", "COPY web/otro ./", 1), lambda c: c in ("api", "web/servidor", "web/otro"))):
        if roto == web or not revisar_modulos(textos, {**dockerfiles, "web/Dockerfile": roto}, es_modulo):
            fallas.append("imagenes: la prueba no detecta un módulo de Go que compila web/Dockerfile y no se analiza")
    return fallas


# Lo que revisar_mutaciones rompe aparte de MUTACIONES: un FROM sin digest por Dockerfile, un YAML ajeno por AGREGADOS y dos
# web/Dockerfile.
OTRAS_MUTACIONES = len(AGREGADOS) + 2 + 2


def principal():
    """Corre todo y devuelve la lista de fallas (la usa pruebas/filtros.py)."""
    textos = cargar_textos()
    dockerfiles = {d: (RAIZ / d).read_text(encoding="utf-8") for d in DOCKERFILES if (RAIZ / d).is_file()}
    faltan = [d for d in DOCKERFILES if d not in dockerfiles]
    otros = {p.relative_to(CARPETA).as_posix(): p.read_text(encoding="utf-8") for p in sorted(CARPETA.rglob("*.yml"))
             if p.relative_to(CARPETA).as_posix() not in textos and "node_modules" not in p.parts}
    carpetas = carpetas_del_control()
    if carpetas is None:
        return ["imagenes: falta pruebas/cambios.py (las etapas del control)"]
    with tempfile.TemporaryDirectory() as tmp:
        banco = Banco(pathlib.Path(tmp))
        variables_tf = (RAIZ / VARIABLES_DE_INFRA).read_text(encoding="utf-8") if (RAIZ / VARIABLES_DE_INFRA).is_file() else ""
        forma = revisar_forma(textos, dockerfiles, otros, carpetas) + revisar_forma_de_infra(textos, variables_tf)
        for falla in forma:
            print(f"FALLA {falla}")
        print(f"{'ok' if not forma else 'FALLA':5} imagenes: disparo solo por etiqueta v*, etapas del control, secreto solo por env, "
              "bases por digest y limpieza por nombre y etiqueta")
        fallas = [f"falta {d}" for d in faltan] + forma + probar_scripts(textos, banco)
        mutaciones = revisar_mutaciones(textos, dockerfiles, otros, carpetas, banco)
        if not forma and not revisar_forma_de_infra(textos, variables_tf.replace("alcanzamos-psql@sha256:[0-9a-f]{64}$", "alcanzamos-psql[:@]")):
            mutaciones.append(f"imagenes: la prueba no detecta que {VARIABLES_DE_INFRA} acepte imagen_psql por etiqueta")
        for falla in mutaciones:
            print(f"FALLA {falla}")
        print(f"{'ok' if not mutaciones else 'FALLA':5} imagenes: la prueba detecta {len(MUTACIONES) + len(dockerfiles) + OTRAS_MUTACIONES} "
              "cambios que rompen el pipeline")
    return fallas + mutaciones


if __name__ == "__main__":
    resultado = principal()
    print(f"\n{'Todo pasa.' if not resultado else f'{len(resultado)} falla(s).'}")
    sys.exit(1 if resultado else 0)
