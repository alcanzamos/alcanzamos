# Imagen de ca-web, la web separada del API (E11-INF 2.16, D-205 (10)): el servidor de archivos estáticos de
# web/servidor con la web compilada, en una base mínima y sin root.
# Contexto de construcción: la raíz del monorepo (docker build -f web/Dockerfile .). Versiones fijadas a mano.
# Regla de los 7 días (D-201): cada base se fija por el digest de un índice multiarquitectura que lleva al menos 7 días
# publicado. Cómo se comprobó cada fecha: en el README de esta carpeta, «Imagen de ca-web».

# Etapa 1: compila web/ (necesita diseno/: los tokens y las fuentes se importan desde ../diseno, y el logo desde
# ../marca; de marca/ entran solo los dos logos y el símbolo inverso que importa la web, siempre por D-152).
# Etiqueta node:24.22.1-alpine3.24 (la misma versión de Node que .azure-pipelines/web.yml),
# digest del índice multiarquitectura; publicado en Docker Hub el 2026-10-22 (resuelto el 2026-10-22).
FROM node:24.22.1-alpine3.24@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53 AS web
# npm 12.2.1 fijado igual que en los pipelines: tarball del registro con su SHA-512 verificado (dist.integrity de
# https://registry.npmjs.org/npm/12.2.1 pasado a hexadecimal, consultado el 2026-10-24). Cambiar la versión obliga a cambiar
# también esta suma, web.yml, movil.yml y el campo engines de web/package.json.
ARG NPM_VERSION=12.2.1
ARG NPM_SHA512=6ca0a6151553fc107e60f1186d9c10d57508dcde6de31292a54d4cc4e8e8ef3de25b3281274657442d7115d10df930bb3794ddcb0681cdfd9d317189abf7b63d
RUN set -eu; \
    wget -q -O /tmp/npm.tgz "https://registry.npmjs.org/npm/-/npm-${NPM_VERSION}.tgz"; \
    echo "${NPM_SHA512}  /tmp/npm.tgz" | sha512sum -c -; \
    npm install --global /tmp/npm.tgz; \
    rm /tmp/npm.tgz; \
    test "$(npm --version)" = "${NPM_VERSION}"
WORKDIR /fuente/web
# El .npmrc va antes de npm ci: la instalación usa las mismas reglas que en local y en el pipeline.
COPY web/package.json web/package-lock.json web/.npmrc ./
RUN npm ci
COPY diseno /fuente/diseno
COPY marca/logo-horizontal-color.svg /fuente/marca/logo-horizontal-color.svg
COPY marca/logo-horizontal-inverso.svg /fuente/marca/logo-horizontal-inverso.svg
COPY marca/simbolo-inverso.svg /fuente/marca/simbolo-inverso.svg
COPY web ./
RUN npm run build

# Etapa 2: compila el servidor de web/servidor (módulo de Go aparte, solo con la biblioteca estándar: no hay nada que bajar).
# Etiqueta golang:1.27.5-alpine3.24 (la misma versión de Go que api/Dockerfile),
# digest del índice multiarquitectura resuelto el 2026-12-22; el índice se publicó en Docker Hub el 2026-12-11
# y su imagen de linux/amd64, el 2026-12-08.
FROM golang:1.27.5-alpine3.24@sha256:73ccbb50bd7aee45389a12248d61e76f144a841429551fd6208201b535b09868 AS servidor
WORKDIR /fuente/servidor
COPY web/servidor ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /servidor .

# Base de ejecución: distroless static (sin shell ni gestor de paquetes), variante nonroot (uid 65532).
# Etiqueta static-debian13:nonroot, digest del índice multiarquitectura subido el 2026-10-23 (D-161; cumple 7 días de antigüedad).
FROM gcr.io/distroless/static-debian13:nonroot@sha256:18f4cc26c9ffa7f20a359298be7deadac5c607c8e03a02b8119f1a5fc2f82c99
COPY --from=servidor /servidor /servidor
COPY --from=web /fuente/web/dist/ /web/
USER 65532:65532
# DIRECTORIO_WEB apunta a donde se copió la web compilada. API_URL no se fija aquí: la pone ca-web en cada ambiente y,
# sin ella, el servidor no arranca (la imagen es la misma de UAT a producción).
ENV PUERTO=8080 \
    DIRECTORIO_WEB=/web
EXPOSE 8080
ENTRYPOINT ["/servidor"]
