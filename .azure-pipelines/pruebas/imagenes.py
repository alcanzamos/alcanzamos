"""Prueba del pipeline de imágenes por digest (`imagenes.yml` y `plantillas/imagenes/`).

El pipeline construye una sola vez las imágenes del API y de la web al crear una etiqueta `v*`, las sube a ghcr.io con el token de
escritura y deja sus digests en el artefacto `imagenes` (D-200 (8)(b) y (9), E17-ECO 11.5). No corre en ningún PR, así que esta
prueba es lo único que lo revisa antes de la primera etiqueta. Corre en `comun` (siempre) dentro de `pruebas/filtros.py`, y sola:

    python3 -I -B .azure-pipelines/pruebas/imagenes.py

Qué comprueba, leyendo los YAML (sin dependencias: el formato de esta carpeta es fijo y se lee con un analizador mínimo):
- disparo: solo etiquetas `v*` (`branches: exclude: '*'`, `tags: include: v*`), `pr: none`, sin `schedules` ni `resources`;
- etapas: `etiqueta` primero; después `comun`, las mismas etapas por carpeta del control (`pruebas/cambios.py`), cada una con su
  plantilla de siempre, y `vulnerabilidades`; `publicar` depende de todas y corre solo si todas quedaron Succeeded o
  SucceededWithIssues (nunca si una se saltó, falló o se canceló);
- secretos: GHCR_TOKEN_ESCRITURA aparece una sola vez en todos los YAML, como `env` del paso que sube; ningún script lo usa con la
  macro de Azure, ninguno tiene `set -x`, y el token solo se usa en tres líneas exactas (comprobar que existe, pasarlo a una variable
  de la shell y mandarlo por la entrada estándar a `docker login --password-stdin`);
- imágenes fijadas: cada `FROM` de api/Dockerfile y web/Dockerfile va por digest, y el pipeline no baja ni corre otra imagen
  (`docker pull`, `docker run`, `container:`);
- limpieza: al final, con `condition: always()`, se quitan por nombre las imágenes de la versión, solo si llevan la etiqueta
  `alcanzamos.ci=imagenes`, la misma con que se construyen y se suben; nunca `prune`.

Y corre los scripts de verdad con un `docker` falso (y, para `etiqueta`, con repositorios de git de ejemplo): qué etiquetas y qué
motivos acepta la primera etapa, los argumentos de `docker build`, que el token no salga en ningún argumento, en el entorno de
ningún proceso hijo ni en la salida, que la sesión vaya a la carpeta temporal y se cierre, el digest que se anota, el resumen y la
limpieza. Después rompe los YAML a propósito (MUTACIONES) y comprueba que la prueba lo note.
"""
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
TRAZA = re.compile(r"(^|[\s;&|])(set\s+-[a-wyz]*x|set\s+-o\s+xtrace|bash\s+-[a-z]*x)")
DIGEST = "sha256:" + "ab" * 32
OTRO_DIGEST = "sha256:" + "cd" * 32
COMMIT = "0123456789abcdef0123456789abcdef01234567"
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
    """{etapa: {"props": {clave: valor}, "dependsOn": [..] o None, "plantillas": [..]}} de `stages:`, en orden."""
    resultado, actual, en_depende = {}, None, False
    for linea in bloque_raiz(texto, "stages"):
        sangria, limpia = len(linea) - len(linea.lstrip()), linea.strip()
        if sangria == 2 and limpia.startswith("- stage: "):
            actual = {"props": {}, "dependsOn": None, "plantillas": []}
            resultado[limpia[len("- stage: "):].strip()] = actual
            continue
        if actual is None:
            continue
        if sangria == 4:
            clave, _, valor = limpia.partition(":")
            actual["props"][clave] = valor.strip()
            en_depende = clave == "dependsOn"
            if en_depende:
                actual["dependsOn"] = [valor.strip()] if valor.strip() else []
        elif sangria == 6 and en_depende and limpia.startswith("- "):
            actual["dependsOn"].append(limpia[2:].strip())
        if limpia.startswith("- template: "):
            actual["plantillas"].append(limpia[len("- template: "):].strip())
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
    if orden != [("template", "construir.yml", "api"), ("template", "construir.yml", "web"),
                 ("template", "subir.yml", "api"), ("template", "subir.yml", "web")]:
        fallas.append(f"{ruta}: se construyen las dos imágenes (construir.yml api y web) antes de subir ninguna (subir.yml api y web); es {orden}")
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
    """`otros`: {ruta: texto} del resto de los YAML de .azure-pipelines (ninguno puede nombrar la variable secreta)."""
    fallas = []
    # La macro es lo que pone el valor: en un script, Azure lo escribiría en el archivo del script. El nombre suelto (un mensaje) no.
    apariciones = [(r, l.strip()) for r, t in {**otros, **textos}.items() for l in sin_comentarios(t) if "$(GHCR_TOKEN_ESCRITURA)" in l]
    if apariciones != [(f"{PLANTILLAS}/subir.yml", "GHCR_TOKEN: $(GHCR_TOKEN_ESCRITURA)")]:
        fallas.append("$(GHCR_TOKEN_ESCRITURA) aparece una sola vez en todos los YAML, como `GHCR_TOKEN: $(GHCR_TOKEN_ESCRITURA)` en el env "
                      f"de {PLANTILLAS}/subir.yml; aparece en {apariciones}")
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


def revisar_forma(textos, dockerfiles, otros, carpetas):
    if PIPELINE not in textos:
        return [f"falta {PIPELINE}"]
    existe = lambda ruta: ruta in textos or (CARPETA / ruta).is_file()
    return (revisar_disparo(textos[PIPELINE]) + revisar_etapas(textos[PIPELINE], carpetas, existe) + revisar_plantillas(textos)
            + revisar_secretos(textos, otros) + revisar_imagenes_fijadas(textos, dockerfiles) + revisar_limpieza(textos))


# --- scripts con un docker falso ------------------------------------------------------------------------------------------------
# Anota cada llamada con su entorno (DOCKER_CONFIG, DOCKER_HOST y si heredó GHCR_TOKEN) en $DOCKER_LLAMADAS; `login` guarda su entrada
# estándar en $DOCKER_ENTRADA; `build` guarda sus argumentos en $DOCKER_ARGS; `push` imprime $FALSO_PUSH con el código
# $FALSO_PUSH_CODIGO; `image ls --quiet` imprime $FALSO_IMAGEN; `rmi` sale con $FALSO_RMI_CODIGO.
DOCKER_FALSO = """#!/usr/bin/env bash
printf '%s\\n' "docker $* || DOCKER_CONFIG=${DOCKER_CONFIG:-} DOCKER_HOST=${DOCKER_HOST:-} GHCR_TOKEN=${GHCR_TOKEN:-}" >> "$DOCKER_LLAMADAS"
case "$1" in
  login) cat > "$DOCKER_ENTRADA"; echo "Login Succeeded" ;;
  logout) echo "Removing login credentials for ghcr.io" ;;
  context) echo "unix:///run/user/4242/docker.sock" ;;
  build) printf '%s\\n' "$@" > "$DOCKER_ARGS" ;;
  push) printf '%s\\n' "$FALSO_PUSH"; exit "${FALSO_PUSH_CODIGO:-0}" ;;
  image) case "$*" in *--quiet*) if [ -n "${FALSO_IMAGEN:-}" ]; then echo "$FALSO_IMAGEN"; fi ;; *) echo "REPOSITORY TAG IMAGE ID" ;; esac ;;
  rmi) echo "Untagged: $2"; exit "${FALSO_RMI_CODIGO:-0}" ;;
esac
exit 0
"""
# Un pruebas/vulnerabilidades.py falso: imprime $FALSO_SALIDA y sale con $FALSO_CODIGO.
VULNERABILIDADES_FALSO = "import os, sys\nprint(os.environ['FALSO_SALIDA'])\nsys.exit(int(os.environ['FALSO_CODIGO']))\n"


def git(cwd, *args):
    entorno = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull,
               "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
               "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}
    return subprocess.run(["git", *args], cwd=cwd, env=entorno, check=True, capture_output=True, text=True).stdout.strip()


def commit(repo, nombre):
    (repo / f"{nombre}.txt").write_text(f"{nombre}\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", nombre)
    return git(repo, "rev-parse", "HEAD")


def repos_de_ejemplo(tmp):
    """Lo que baja Azure con fetchDepth: 0: main en origin/main, una rama release/1.2 que sale del primer commit y una rama de
    trabajo (feat/x) con un commit que no está en main. Devuelve (repo, {nombre: sha}, repo sin ramas de origin, clon superficial)."""
    repo = tmp / "repo"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    c = {"main1": commit(repo, "main1"), "main2": commit(repo, "main2")}
    git(repo, "update-ref", "refs/remotes/origin/main", "main")
    git(repo, "checkout", "-q", "-b", "rel", c["main1"])
    c["release"] = commit(repo, "release")
    git(repo, "update-ref", "refs/remotes/origin/release/1.2", "rel")
    git(repo, "checkout", "-q", "-b", "feat", "main")
    c["feat"] = commit(repo, "feat")
    git(repo, "update-ref", "refs/remotes/origin/feat/x", "feat")
    git(repo, "checkout", "-q", "--detach", "main")
    solo = tmp / "sin-origin"
    solo.mkdir()
    git(solo, "init", "-q", "-b", "main")
    c["solo"] = commit(solo, "solo")
    superficial = tmp / "superficial"
    git(tmp, "clone", "-q", "--depth", "1", "--branch", "main", repo.as_uri(), str(superficial))
    return repo, c, solo, superficial


class Banco:
    """Carpeta temporal con el docker falso, los repositorios de ejemplo y el pruebas/vulnerabilidades.py falso."""

    def __init__(self, tmp):
        self.tmp = tmp
        self.bin = tmp / "bin"
        self.bin.mkdir()
        (self.bin / "docker").write_text(DOCKER_FALSO)
        (self.bin / "docker").chmod(0o755)
        self.repo, self.commits, self.solo, self.superficial = repos_de_ejemplo(tmp)
        self.vuln = tmp / "vuln"
        (self.vuln / ".azure-pipelines" / "pruebas").mkdir(parents=True)
        (self.vuln / ".azure-pipelines" / "pruebas" / "vulnerabilidades.py").write_text(VULNERABILIDADES_FALSO)
        self.n = 0

    def correr(self, script, entorno, cwd=None):
        """Corre `script` con bash y el docker falso. Devuelve (código, salida, llamadas a docker, entrada de login, args de build, carpeta)."""
        self.n += 1
        caso = self.tmp / f"caso-{self.n}"
        caso.mkdir()
        archivos = {"DOCKER_LLAMADAS": caso / "llamadas.txt", "DOCKER_ENTRADA": caso / "entrada.txt", "DOCKER_ARGS": caso / "args.txt"}
        env = {"PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}", "HOME": str(caso), "TEMPORAL": str(caso),
               "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull, **{k: str(v) for k, v in archivos.items()}}
        env.update(entorno)
        env = {k: (v.replace("{caso}", str(caso)) if isinstance(v, str) else v) for k, v in env.items() if v is not None}
        r = subprocess.run(["bash", "-c", script], cwd=cwd or caso, env=env, capture_output=True, text=True)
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

    def script_de(ruta, contiene):
        hallados = [s for s in scripts(textos.get(ruta, "")) if contiene in s]
        return hallados[0] if len(hallados) == 1 else None

    # Etiqueta: solo una versión SemVer, disparada por la etiqueta, sobre main o release/x.y.
    guardia = script_de(f"{PLANTILLAS}/etiqueta.yml", "merge-base --is-ancestor")
    if not toca(f"{PLANTILLAS}/etiqueta.yml"):
        pass
    elif guardia is None:
        caso("etiqueta.yml tiene el script que revisa la etiqueta", False)
    else:
        c = banco.commits
        for nombre, rama, motivo, sha, repo, pasa in (
            ("v1.2.3 sobre la punta de main, disparada por la etiqueta", "refs/tags/v1.2.3", "IndividualCI", c["main2"], banco.repo, True),
            ("v0.1.0 sobre un commit anterior de main, en lote", "refs/tags/v0.1.0", "BatchedCI", c["main1"], banco.repo, True),
            ("v1.2.4 sobre release/1.2", "refs/tags/v1.2.4", "IndividualCI", c["release"], banco.repo, True),
            ("una etiqueta sobre una rama de trabajo falla", "refs/tags/v1.3.0", "IndividualCI", c["feat"], banco.repo, False),
            ("una corrida a mano falla aunque elija la etiqueta", "refs/tags/v1.2.3", "Manual", c["main2"], banco.repo, False),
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
                git(repo, "checkout", "-q", "--detach", sha if nombre != "un commit que no es el del clon falla" else c["main2"])
            codigo, salida, *_ = banco.correr(guardia, {"RAMA": rama, "MOTIVO": motivo, "COMMIT": sha}, cwd=repo)
            caso(f"etiqueta: {nombre}", (codigo == 0) == pasa and (pasa or "##vso[task.logissue type=error]etiqueta:" in salida))

    # Construir: los argumentos exactos de docker build.
    construir = script_de(f"{PLANTILLAS}/construir.yml", "docker build")
    if not toca(f"{PLANTILLAS}/construir.yml"):
        pass
    elif construir is None:
        caso("construir.yml tiene el docker build", False)
    else:
        base = {"RAMA": "refs/tags/v1.2.3", "COMMIT": COMMIT, "DOCKERFILE": "api/Dockerfile",
                "IMAGEN": "ghcr.io/alcanzamos/alcanzamos-api", "ETIQUETA_CI": ETIQUETA_CI}
        codigo, _, llamadas, _, args, _ = banco.correr(construir, base)
        esperado = ["build", "--file", "api/Dockerfile", "--platform", "linux/amd64", "--provenance=false", "--label", ETIQUETA_CI,
                    "--label", "org.opencontainers.image.source=https://github.com/alcanzamos/alcanzamos",
                    "--label", f"org.opencontainers.image.revision={COMMIT}", "--label", "org.opencontainers.image.version=v1.2.3",
                    "--tag", "ghcr.io/alcanzamos/alcanzamos-api:v1.2.3", "."]
        caso("construir: docker build con el Dockerfile, la etiqueta alcanzamos.ci=imagenes, las de OCI y la versión, sin publicar",
             codigo == 0 and args == esperado and len(llamadas) == 1)
        for nombre, cambio in (("una rama", {"RAMA": "refs/heads/main"}), ("un commit inválido", {"COMMIT": "main"})):
            codigo, _, llamadas, *_ = banco.correr(construir, {**base, **cambio})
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

    # Resumen: imagenes.tfvars, imagenes.json y resumen.md con las dos referencias por digest.
    resumen = script_de(f"{PLANTILLAS}/publicar.yml", "imagenes.tfvars")
    if not toca(f"{PLANTILLAS}/publicar.yml"):
        pass
    elif resumen is None:
        caso("publicar.yml tiene el paso del resumen", False)
    else:
        api, web = f"ghcr.io/alcanzamos/alcanzamos-api@{DIGEST}", f"ghcr.io/alcanzamos/alcanzamos-web@{OTRO_DIGEST}"

        def con_digests(contenido):
            n = banco.n + 1
            digests = banco.tmp / f"digests-{n}"
            digests.mkdir()
            for variable, valor in contenido.items():
                (digests / variable).write_text(valor + "\n")
            return {"RAMA": "refs/tags/v1.2.3", "COMMIT": COMMIT, "DIGESTS": str(digests), "SALIDA": "{caso}/imagenes"}

        codigo, salida, _, _, _, carpeta = banco.correr(resumen, con_digests({"imagen_api": api, "imagen_web": web}))
        salida_dir = carpeta / "imagenes"
        tfvars = (salida_dir / "imagenes.tfvars").read_text() if (salida_dir / "imagenes.tfvars").is_file() else ""
        try:
            datos = json.loads((salida_dir / "imagenes.json").read_text())
        except (OSError, ValueError):
            datos = None
        caso("resumen: imagenes.tfvars con imagen_api e imagen_web por digest",
             codigo == 0 and tfvars == f'imagen_api = "{api}"\nimagen_web = "{web}"\n')
        caso("resumen: imagenes.json con la versión, el commit y los dos digests",
             datos == {"version": "v1.2.3", "commit": COMMIT, "imagen_api": api, "imagen_web": web})
        caso("resumen: resumen.md con las dos imágenes, subido con task.uploadsummary",
             (salida_dir / "resumen.md").is_file() and api in (salida_dir / "resumen.md").read_text()
             and f"##vso[task.uploadsummary]{salida_dir}/resumen.md" in salida)
        for nombre, contenido in (
            ("sin el digest de la web", {"imagen_api": api}),
            ("con la imagen por etiqueta y no por digest", {"imagen_api": "ghcr.io/alcanzamos/alcanzamos-api:v1.2.3", "imagen_web": web}),
            ("con las dos imágenes cruzadas", {"imagen_api": web, "imagen_web": api}),
            ("con otro registro", {"imagen_api": f"docker.io/alcanzamos/alcanzamos-api@{DIGEST}", "imagen_web": web}),
        ):
            codigo, _, _, _, _, carpeta = banco.correr(resumen, con_digests(contenido))
            caso(f"resumen: {nombre} falla sin escribir imagenes.tfvars", codigo != 0 and not (carpeta / "imagenes" / "imagenes.tfvars").exists())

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

    # Regla del despliegue: un aviso de la barrera de vulnerabilidades (arreglo de menos de 7 días) falla.
    estricta = script_de(f"{PLANTILLAS}/vulnerabilidades.yml", "vulnerabilidades.py revisar")
    if not toca(f"{PLANTILLAS}/vulnerabilidades.yml"):
        pass
    elif estricta is None:
        caso("vulnerabilidades.yml tiene el paso de la regla del despliegue", False)
    else:
        for nombre, impreso, codigo_falso, pasa in (
            ("sin vulnerabilidades alcanzadas pasa", "El código no alcanza ninguna vulnerabilidad conocida.", "0", True),
            ("un arreglo de menos de 7 días (aviso) falla", "##vso[task.logissue type=warning]GO-2026-0001 en stdlib", "0", False),
            ("una falla de la barrera falla", "##vso[task.logissue type=error]GO-2026-0002 en stdlib", "1", False),
        ):
            codigo, *_ = banco.correr(estricta, {"FALSO_SALIDA": impreso, "FALSO_CODIGO": codigo_falso}, cwd=banco.vuln)
            caso(f"vulnerabilidades: {nombre}", (codigo == 0) == pasa)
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
    # La primera etapa.
    (f"{PLANTILLAS}/etiqueta.yml", r"^refs/tags/v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$", r"^refs/tags/v"),
    (f"{PLANTILLAS}/etiqueta.yml", "IndividualCI|BatchedCI) ;;", "IndividualCI|BatchedCI|Manual) ;;"),
    (f"{PLANTILLAS}/etiqueta.yml", "refs/remotes/origin/main 'refs/remotes/origin/release/*'", "'refs/remotes/origin/*'"),
    (f"{PLANTILLAS}/etiqueta.yml", "        fetchDepth: 0\n", "        fetchDepth: 1\n"),
    (f"{PLANTILLAS}/etiqueta.yml", '[ "$(git rev-parse HEAD)" = "$COMMIT" ] || fallo', '[ "$(git rev-parse HEAD)" = "$COMMIT" ] || true'),
    # comun y vulnerabilidades.
    (f"{PLANTILLAS}/comun.yml", "          rango: HEAD\n", "          rango: PR\n"),
    (f"{PLANTILLAS}/comun.yml", "      - script: python3 -I -B .azure-pipelines/pruebas/filtros.py\n",
     "      - script: python3 -I -B .azure-pipelines/pruebas/filtros.py\n        condition: false\n"),
    (f"{PLANTILLAS}/vulnerabilidades.yml", "            exit 1\n", "            true\n"),
    (f"{PLANTILLAS}/vulnerabilidades.yml", "      - template: ../pasos/vulnerabilidades.yml\n", ""),
    # Construir.
    (f"{PLANTILLAS}/construir.yml", '        --label "$ETIQUETA_CI" \\\n', ""),
    (f"{PLANTILLAS}/construir.yml", "docker build --file", "docker build --push --file"),
    (f"{PLANTILLAS}/construir.yml", "      ETIQUETA_CI: alcanzamos.ci=imagenes\n", "      ETIQUETA_CI: alcanzamos.ci=otra\n"),
    (f"{PLANTILLAS}/construir.yml", "      - web\n", "      - web\n      - movil\n"),
    # Subir y el token.
    (f"{PLANTILLAS}/subir.yml", "printf '%s' \"$token\" | docker login ghcr.io --username \"$GHCR_USUARIO\" --password-stdin",
     "docker login ghcr.io --username \"$GHCR_USUARIO\" --password \"$token\""),
    (f"{PLANTILLAS}/subir.yml", "      set -euo pipefail\n", "      set -euxo pipefail\n"),
    (f"{PLANTILLAS}/subir.yml", "      token=\"$GHCR_TOKEN\"\n", "      token=\"$GHCR_TOKEN\"\n      echo \"$GHCR_TOKEN\"\n"),
    (f"{PLANTILLAS}/subir.yml", "      unset GHCR_TOKEN\n", ""),
    (f"{PLANTILLAS}/subir.yml", "      trap 'docker logout ghcr.io > /dev/null' EXIT\n", ""),
    (f"{PLANTILLAS}/subir.yml", "      export DOCKER_CONFIG=\"$CONFIG_DOCKER\"\n", ""),
    (f"{PLANTILLAS}/subir.yml", '--filter "label=$ETIQUETA_CI" ', ""),
    (f"{PLANTILLAS}/subir.yml", "      CONFIG_DOCKER: $(Agent.TempDirectory)/docker-ghcr\n", "      CONFIG_DOCKER: $(HOME)/.docker\n"),
    (f"{PLANTILLAS}/construir.yml", "      ETIQUETA_CI: alcanzamos.ci=imagenes\n", "      ETIQUETA_CI: alcanzamos.ci=imagenes\n      GHCR_TOKEN: $(GHCR_TOKEN_ESCRITURA)\n"),
    (f"{PLANTILLAS}/subir.yml", '      echo "$VARIABLE = $referencia"\n', '      echo "$VARIABLE = $referencia $(GHCR_TOKEN_ESCRITURA)"\n'),
    # Publicar: orden, artefacto, resumen y limpieza.
    (f"{PLANTILLAS}/publicar.yml", "      - template: construir.yml\n        parameters:\n          nombre: web\n\n      - template: subir.yml\n        parameters:\n          nombre: api\n",
     "      - template: subir.yml\n        parameters:\n          nombre: api\n\n      - template: construir.yml\n        parameters:\n          nombre: web\n"),
    (f"{PLANTILLAS}/publicar.yml", "        artifact: imagenes\n", "        artifact: imagenes\n        condition: false\n"),
    (f"{PLANTILLAS}/publicar.yml", r"^ghcr\.io/alcanzamos/alcanzamos-api@sha256:[0-9a-f]{64}$", r"^ghcr\.io/alcanzamos/alcanzamos-api[:@]"),
    (f"{PLANTILLAS}/publicar.yml", "        condition: always()\n        displayName: Quitar", "        displayName: Quitar"),
    (f"{PLANTILLAS}/publicar.yml", 'docker rmi "$etiquetada"', 'docker image prune --force --filter "label=$ETIQUETA_CI"'),
    (f"{PLANTILLAS}/publicar.yml", 'docker rmi "$etiquetada"', 'docker rmi "$(docker image ls --quiet)"'),
    (f"{PLANTILLAS}/publicar.yml", '--filter "label=$ETIQUETA_CI" --filter "reference=$etiquetada")" ]; then',
     '--filter "reference=$etiquetada")" ]; then'),
    (f"{PLANTILLAS}/publicar.yml", "      - checkout: self\n", "      - checkout: self\n      - script: docker pull ghcr.io/alcanzamos/alcanzamos-api:latest\n"),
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
    # Otro YAML que nombra la variable secreta.
    if not revisar_secretos(textos, {**otros, "plantillas/web.yml": otros.get("plantillas/web.yml", "") + "\n      X: $(GHCR_TOKEN_ESCRITURA)\n"}):
        fallas.append("imagenes: la prueba no detecta la variable secreta en otro YAML")
    return fallas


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
        forma = revisar_forma(textos, dockerfiles, otros, carpetas)
        for falla in forma:
            print(f"FALLA {falla}")
        print(f"{'ok' if not forma else 'FALLA':5} imagenes: disparo solo por etiqueta v*, etapas del control, secreto solo por env, "
              "bases por digest y limpieza por nombre y etiqueta")
        fallas = [f"falta {d}" for d in faltan] + forma + probar_scripts(textos, banco)
        mutaciones = revisar_mutaciones(textos, dockerfiles, otros, carpetas, banco)
        for falla in mutaciones:
            print(f"FALLA {falla}")
        print(f"{'ok' if not mutaciones else 'FALLA':5} imagenes: la prueba detecta {len(MUTACIONES) + len(dockerfiles) + 1} cambios que rompen el pipeline")
    return fallas + mutaciones


if __name__ == "__main__":
    resultado = principal()
    print(f"\n{'Todo pasa.' if not resultado else f'{len(resultado)} falla(s).'}")
    sys.exit(1 if resultado else 0)
