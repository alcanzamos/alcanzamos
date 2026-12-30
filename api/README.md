# api/

API de Alcanzamos: monolito modular en Go con la biblioteca estándar (ADR-002). Incluye el motor de reglas en Go (ADR-005), las migraciones en `api/migraciones/`. El API no sirve la web: la sirve `ca-web`, otro Container App con su propia imagen (`web/Dockerfile`), en otro origen (E11-INF 2.16). El API responde solo bajo `/api/` y `/salud`, con CORS para el origen de la web.

- Archivo de construcción: `go.mod` en esta carpeta.
- Reglas: estándar de codificación (E17-ECO), pruebas con `go test -race`; las de integración usan `//go:build integration`.
- Código en `src/` y pruebas en `test/`, en espejo (D-145, E17-ECO 3.1 bis): `src/<paquete>` se prueba en `test/<paquete>`, siempre de caja negra (`package <paquete>_test`), sin `export_test.go` y sin `internal/`. Los ayudantes de prueba (`test/pgtest`, `test/servidor/accesotest`, `test/correo/correotest`, `test/reloj/relojtest`) son paquetes normales bajo `test/`. `src/cmd/api` solo llama a `src/app`, que tiene el compositor y los subcomandos: un paquete `main` no se puede importar desde las pruebas.
- Estructura del monorepo: ADR-001 en [`docs/adr/`](../docs/adr/ADR-001-estructura-de-repositorios.md).

## Uso

- Un solo binario con subcomandos. Sin subcomando corre el servidor (`api`).
- `GET /salud` responde 200 con `{"estado":"ok"}` (queda en la raíz).
- El puerto sale de `PUERTO` (por defecto 8080). El registro es JSON por la salida estándar.
- Con `SIGTERM` o `Ctrl+C` el servidor termina las peticiones en curso (plazo de 10 s).

```sh
cd api
go test -race ./...
go run ./src/cmd/api
cd ..    # la imagen se construye desde la raíz del monorepo
docker build -f api/Dockerfile -t alcanzamos-api:dev .
docker run --rm -p 127.0.0.1:8080:8080 alcanzamos-api:dev
```

## Rutas, CORS y cabeceras de seguridad (ADR-004, E11-INF 2.16)

El API no sirve la web y no tiene dominio fijo en el código. La web (`ca-web`) vive en otro origen, `app.alcanzamos.co` (`app-uat.alcanzamos.co` en UAT), y llama a este API (`api.alcanzamos.co`, `api-uat.alcanzamos.co`) con `fetch` y `credentials: "include"`. Los dos nombres son del mismo **sitio** (`alcanzamos.co`) pero no del mismo **origen**: de ahí el CORS, el `same-site` de la defensa contra CSRF y una CSP propia.

| Ruta | Respuesta |
|---|---|
| `GET /salud` | `{"estado":"ok"}`. `HEAD` responde como `GET`, sin cuerpo; cualquier otro método: 405 |
| `/api/...` | Todo endpoint nuevo del API va aquí. Una ruta desconocida da 404 con `{"error":"no_encontrado"}` en JSON |
| Cualquier otra ruta (`/`, `/index.html`, `/assets/...`, una ruta de la web) | 404 (el `404 page not found` de `net/http`). El API ya no sirve ni embebe la web: no hay `index.html` ni archivos estáticos |

- **CORS** (`src/servidor/cors.go`), solo bajo `/api/` (toda ruta que empieza por `/api/` tal como llegó, también la redirección canónica de `/api//v1/...`, que lleva `Vary: Origin` y, para el origen de la web, las cabeceras CORS) y solo para el origen exacto de `URL_PUBLICA` (esquema, anfitrión y puerto; la ruta y la barra final de la URL se ignoran). Lo pone el `Enrutador`, que ya conoce `URL_PUBLICA` (`ConURLPublica`):

  | Cabecera | Valor | Cuándo |
  |---|---|---|
  | `Access-Control-Allow-Origin` | el origen de `URL_PUBLICA`, **nunca `*`** | Respuesta de `/api/` a ese origen exacto, también en los errores (401, 403, 404, 415...) para que la web los lea |
  | `Access-Control-Allow-Credentials` | `true` | Igual |
  | `Access-Control-Expose-Headers` | `Content-Disposition` | Respuestas al origen de la web (no en el preflight): la web lee de ahí el nombre del ZIP de «Descargar mis datos» |
  | `Vary` | `Origin` | Toda respuesta de `/api/`, con o sin CORS, para que una caché no mezcle orígenes |
  | `Access-Control-Allow-Methods` | `GET, POST, PUT, DELETE` | Solo en el preflight |
  | `Access-Control-Allow-Headers` | `Content-Type` | Solo en el preflight |
  | `Access-Control-Max-Age` | `600` | Solo en el preflight |

  - **Preflight:** `OPTIONS` con `Origin` de la web y `Access-Control-Request-Method` responde `204` sin cuerpo, sin llegar a la ruta ni a la defensa contra CSRF. El de otro origen no recibe cabeceras CORS: cae al 404 de `/api/`.
  - **Otro origen** (un sitio ajeno, `null`, otro esquema o puerto, un hermano como `otro.alcanzamos.co`), un pedido sin `Origin` (Android) o con más de un `Origin`: ninguna cabecera `Access-Control-*`; la respuesta es la de siempre.
  - **Sin `URL_PUBLICA` válida** (vacía, sin esquema o mal escrita), ningún origen vale: ante la duda se niega, igual que en CSRF.
  - **Fuera de `/api/`** (`/salud`, lo desconocido) no hay CORS ni preflight.
  - La web solo manda `Content-Type` como cabecera propia (y `Accept`, que el navegador siempre permite): una cabecera propia nueva exige sumarla a `Access-Control-Allow-Headers`.
  - Pruebas (`test/servidor/cors_test.go`): `TestCORSElOrigenExactoRecibeSuOrigenConCredencialesYVary`, `TestCORSOtroOrigenNoRecibeCabeceras`, `TestCORSSinOrigenOConDosOrigenesNoRecibeCabeceras`, `TestCORSSinURLPublicaValidaNingunOrigenRecibeCabeceras`, `TestCORSPreflightDelOrigenDeLaWeb`, `TestCORSNuncaUnComodin`, `TestCORSPreflightDeOtroOrigenNoRecibeCabeceras`, `TestCORSUnOptionsQueNoEsPreflightNoSeResponde`, `TestCORSSoloEnAPI`.
- **Content-Security-Policy** en todas las respuestas (`/api/`, `/salud`, errores 404 y 405, rechazos de CSRF, preflight), puesta por un envoltorio del manejador en `src/servidor` con una sola constante (`politicaCSP`):

  ```
  default-src 'none'; frame-ancestors 'none'
  ```

  | Directiva | Para qué |
  |---|---|
  | `default-src 'none'` | El API solo responde JSON y el ZIP de «descargar mis datos»; nunca una página. Si una respuesta se abriera como página, no podría cargar scripts, estilos, imágenes ni conexiones |
  | `frame-ancestors 'none'` | Nadie puede incrustar una respuesta del API en un `<iframe>` (clickjacking); reemplaza a `X-Frame-Options` |

  La política de la web es la de `ca-web` (`default-src 'self'; connect-src 'self' <API_URL>; ...`), en `web/servidor`; no se repite aquí. Pruebas: `TestContentSecurityPolicyDelAPIEnTodasLasRespuestas` (valor exacto) y `TestElAPINoSirveLaWeb`.
- **`X-Content-Type-Options: nosniff`** en todas las respuestas (`/api/`, `/salud`, errores, preflight), puesta en el mismo envoltorio que la CSP y el HSTS (`conCabecerasDeSeguridad`): el navegador no adivina el tipo del JSON ni del ZIP (E11-INF 2.16). Prueba: `TestT17NosniffEnJSONYPreflight`.
- **Strict-Transport-Security** en todas las respuestas (`/api/`, `/salud`, errores 401, 403, 404, 405, 415, 429 y 500, rechazos de CSRF, preflight, CORS), puesta en el mismo envoltorio que la CSP (`conCabecerasDeSeguridad`, una sola constante `politicaHSTS`):

  ```
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  ```

  - **Por qué lo manda el API:** Cloudflare va «DNS only» y la entrada de Container Apps no agrega la cabecera (E11-INF 2.16). Si el API no la manda, nadie la manda.
  - **`max-age` de un año y `includeSubDomains`:** el navegador exige HTTPS para el host que envía la cabecera y sus descendientes durante un año. En `api.alcanzamos.co` cubre también los nombres bajo `.api.alcanzamos.co`; en `api-uat.alcanzamos.co`, los nombres bajo `.api-uat.alcanzamos.co`. Esos descendientes también deberán usar HTTPS si se crean. No cubre el dominio raíz `alcanzamos.co` ni los nombres hermanos `app.alcanzamos.co` y `app-uat.alcanzamos.co`: `ca-web` debe mandar su propia cabecera.
  - **Sin `preload`, a propósito.** Entrar en la lista de precarga de los navegadores casi no se deshace (quitarse tarda meses y los navegadores viejos la conservan). Es otra decisión, del dueño, y no va en el código por defecto. Quien la tome debe agregar `; preload` en `politicaHSTS` y cambiar `TestStrictTransportSecurityNoLlevaPreload`.
  - **También sin TLS (local).** El API manda la cabecera siempre, incluso en `http://localhost`. Los navegadores la ignoran sobre HTTP (RFC 6797, 8.1), así que no hace daño, y el servidor no tiene que saber si hay TLS delante (la entrada lo termina). Lo prueba `TestStrictTransportSecuritySaleTambienSobreHTTPSinTLS`.
  - **Pánicos:** el API no tiene un middleware que convierta un `panic` en 500. `net/http` aborta la conexión HTTP/1.x o reinicia el flujo HTTP/2. Si todavía no había enviado la respuesta, puede no llegar ninguna cabecera al cliente; si la respuesta ya había empezado a enviarse, conserva las cabeceras ya enviadas, incluida HSTS.
  - Pruebas: `TestStrictTransportSecurityEnTodasLasRespuestas` (200, 404, 405, 401, 403, 415, 429, 500, el preflight y la raíz), `TestStrictTransportSecurityNoLlevaPreload` y `TestHSTSNoCambiaLasDemasCabeceras`.
- **La cookie de sesión no cambia:** `__Host-sesion` con `HttpOnly; Secure; SameSite=Strict; Path=/`, sin `Domain` (D-083); ver [Sesiones](#sesiones-us-49). `SameSite=Strict` sigue funcionando con la web separada porque `app.alcanzamos.co` y `api.alcanzamos.co` son del **mismo sitio**: `SameSite` compara el sitio (el dominio registrable, `alcanzamos.co`, y el esquema), no el origen, así que un `fetch` de la web al API con `credentials: "include"` lleva la cookie y la respuesta que la pone también se guarda. Lo mismo vale para `app-uat.` y `api-uat.`. La cookie es del anfitrión del API (sin `Domain`, y el prefijo `__Host-` lo exige): `app.*` no la lee ni la ve (es `HttpOnly`). Si la web y el API dejaran de ser del mismo sitio, `Strict` dejaría de enviarla y habría que revisar esta decisión.
- **Defensa contra CSRF con la web separada:** el navegador manda `Sec-Fetch-Site: same-site` en todo pedido de la web al API, y también en el de cualquier otro subdominio de `alcanzamos.co`. Por eso `same-site` solo se acepta si `Origin` es el de `URL_PUBLICA`; `same-origin` sigue aceptándose; `cross-site` y `none`, nunca. Ver [Defensa contra CSRF](#defensa-contra-csrf-e17-315-d-173-a-d-175-d-194).
- Para ver la web real: `ca-web` (`web/servidor`, ver [`web/README.md`](../web/README.md#servidor-de-ca-web-webservidor)) con `API_URL` apuntando a este API, y este API con `URL_PUBLICA` igual al origen de `ca-web` (en local, `http://127.0.0.1:<puerto>`).

## Configuración

Ningún dominio ni dirección va fija en el código (D-129). `config.Cargar` lee estas variables y, si falta alguna o no es válida, devuelve un error que las nombra todas (`CORREO_USUARIO` y `CORREO_CONTRASENA` son opcionales, pero van juntas). Los comandos `api` y `tareas` la exigen al arrancar (`tareas` manda el aviso antes de la purga, ítem 294, D-203: el trabajo programado necesita las mismas cuatro variables del correo que el API; sin ellas no corre ninguna tarea y termina con código 1); `migrar` no la necesita.

| Variable | Qué es | Ejemplo local (Mailpit de `infra/local`) |
|---|---|---|
| `BASE_DE_DATOS_URL` | Cadena de conexión de PostgreSQL, solo para local y pruebas: si está, gana. **En Azure se rechaza**: con `AZURE_CLIENT_ID`, `IDENTITY_ENDPOINT` o `CONTAINER_APP_NAME` definidas, el API, las tareas y `migrar` no arrancan. Sin ella se usa la identidad administrada (siguiente fila) | `postgres://alcanzamos:solo-local@127.0.0.1:5432/alcanzamos` |
| `PGHOST`, `PGDATABASE`, `PGUSER`, `PGSSLMODE` y `AZURE_CLIENT_ID` | Conexión con identidad administrada de Azure, solo sin `BASE_DE_DATOS_URL`: las cinco son obligatorias y `PGSSLMODE` tiene que ser `verify-full` (ver [Base de datos y migraciones](#base-de-datos-y-migraciones)) | no se usan en local |
| `ROLES_DE_APLICACION` | Solo `migrar`. Lista, separada por comas, de pares `<nombre de la identidad de Entra>=<object id>` (por ejemplo `id-alcanzamos-api-uat-eus2=<guid>,id-alcanzamos-tareas-uat-eus2=<guid>`): `migrar` crea **un rol de PostgreSQL por identidad**, con el nombre exacto de la identidad (es su `PGUSER`), y a cada uno le da lo justo después de migrar (ver [Roles de las aplicaciones](#roles-de-las-aplicaciones-en-postgresql)). En Azure es obligatoria y cada par lleva su object id; fuera de Azure el object id puede faltar (`id-alcanzamos-api-local`) y el rol se crea con `CREATE ROLE`. Reemplaza a `ROL_API` y `ROL_API_OBJECT_ID`, que ya no se leen: si alguna está definida, `migrar` falla antes de migrar | vacía (local no la necesita) |
| `CORREO_SMTP` | `host:puerto` del servidor SMTP. En producción, Zoho CPaaS (antes ZeptoMail): `smtp.zeptomail.com:587`, con STARTTLS (D-205 (6), US-80). Sin `CORREO_USUARIO` usa STARTTLS si el servidor lo ofrece; con él, STARTTLS es obligatorio. No admite TLS implícito (puerto 465) | `127.0.0.1:1025` |
| `CORREO_USUARIO` | Opcional. Usuario del SMTP; con CPaaS es siempre `emailapikey`. Va junto con `CORREO_CONTRASENA`: una sola de las dos hace fallar el arranque y el error nombra la que falta | vacía (Mailpit no autentica) |
| `CORREO_CONTRASENA` | Opcional. Contraseña del SMTP; con CPaaS es el token del agente de envío («Send Mail Token»). **En Azure es un `secretRef` del Key Vault**: nunca va en claro en la plantilla, en un archivo ni en el repositorio. Se recorta de espacios y saltos de línea en los extremos. Nunca se registra ni sale en un error (ver «Correo») | vacía |
| `CORREO_REMITENTE` | Dirección que envía; no recibe respuestas (D-120). El valor sale de la configuración, no del código | `no-responder@avisos.ejemplo.test` |
| `CORREO_PRIVACIDAD` | Dirección del pie de cada correo, donde escribir sobre los datos (D-120, RF-060) | `privacidad@ejemplo.test` |
| `URL_PUBLICA` | **Origen de la web** (`ca-web`) y base de los enlaces de los correos, sin parámetros; la barra final se quita. Es el único origen que recibe CORS con credenciales y el que la defensa contra CSRF acepta como `same-site`. El enlace de verificación es `URL_PUBLICA/verificar?t=<token>` y el de recuperación, `URL_PUBLICA/recuperar?t=<token>` | `http://127.0.0.1:8080` |
| `PUERTO` | Puerto del servidor (opcional, 8080) | `8080` |

`infra/local/` queda fuera de esta carpeta: para una variable nueva allí, copia la tabla a su `.env.example`. Las pruebas inyectan los valores (`config.Cargar` recibe la función de lectura del entorno).

## Acceso negado por defecto (RNF-012, D-138, D-172 (5))

Toda ruta de `/api/` se registra con `Enrutador.Registrar(nivel, patron, manejador)` y **declara su nivel de acceso**. No existe un registro sin nivel: el valor cero, una ruta fuera de `/api/`, un patrón repetido (con el mismo nivel o con otro) o en conflicto hacen que `Construir` devuelva un error y el servidor no arranque. `Registrar` nunca hace `panic`. El nivel que se declara para «todo lo demás» es `requiere_autorizacion`: ante la duda, el más estricto.

| Nivel | Qué exige | Rutas |
|---|---|---|
| `publica` | nada | pedir la verificación del correo (crear la cuenta), reenviar el correo, completar la cuenta con el enlace (PN-74), iniciar sesión y recuperar el acceso (pedir el enlace y elegir la contraseña con él) |
| `sin_autorizacion` | cuenta con el correo **verificado**, aunque no haya autorizado lo necesario | cerrar sesión, las acciones de PN-64 (ver las finalidades, autorizar y «No autorizo», [Autorización](#autorización-us-50)) y, para la hoja de «No autorizo» de la cuenta a la que le falta una aceptación nueva, descargar los datos y borrar la cuenta con la contraseña ([Cuentas de antes del cambio](#cuentas-de-antes-del-cambio-modo-falta-una-aceptación-us-67), SC-E21-25 criterio 3) |
| `requiere_autorizacion` | cuenta verificada y con las finalidades necesarias de su etapa **autorizadas** (`ReglaDeFinalidades`) | el ingreso anterior de PN-71, el cambio de contraseña de PN-73, las categorías, guardar, consultar, corregir y borrar movimientos ([Registro](#registro-de-movimientos-us-51) y [Movimientos](#movimientos-lista-detalle-corregir-y-borrar-us-52)), el presupuesto y los ingresos del periodo ([Presupuesto](#presupuesto-del-periodo-us-77-srcpresupuesto)) y todo lo demás |

| Sujeto → | sin sesión | con sesión y sin correo verificado (solo un menor, hasta I11) | verificada sin autorizar | autorizada |
|---|---|---|---|---|
| `publica` | 200 | 200 | 200 | 200 |
| `sin_autorizacion` | 401 `sin_sesion` | 403 `verificacion_pendiente` | 200 | 200 |
| `requiere_autorizacion` | 401 `sin_sesion` | 403 `verificacion_pendiente` | 403 `autorizacion_pendiente` | 200 |

- **Hay tres niveles, no cuatro (D-172 (5), SEG-010).** Desapareció `sin_verificar`: crear una cuenta no da sesión, así que una cuenta sin verificar no tiene a dónde entrar, y una ruta no puede declararlo (no existe la constante ni un valor que valga: `TestElCodigoNoTieneElNivelSinVerificarNiLaSesionDeMentira` mira el árbol de sintaxis de `src/` y `TestRegistroInvalidoNoArranca` registra el cuarto valor y espera el error de arranque). Un nivel más bajo no hereda las rutas de uno más alto.
- Sin sesión: `401 {"error":"sin_sesion"}` y evento `error_autorizacion`. Con sesión que no alcanza el nivel: `403` con `verificacion_pendiente` o `autorizacion_pendiente` y evento `acceso_denegado` con la cuenta. Si falla la resolución de la sesión, `500`: ante la duda no pasa.
- **`seguridad.Sujeto`** (`Persona`, `Verificada`, `Autorizada`) lo arma quien implementa `servidor.Sesiones` (la interfaz `SujetoDe(r)` que resuelve la sesión; ver `sesion.Resolutor`) y el `Enrutador` lo deja en el contexto (`servidor.SujetoDe`).
- **Prueba por ruta** (`test/servidor/accesotest`): `ProbarRutas` recorre las rutas registradas y, para cada una y cada clase de Sujeto, comprueba el estado, el código de error y el evento de seguridad de la tabla de arriba. Una ruta nueva entra sola. `TestTodaRutaDeAPITieneSuNivelDeclarado` (`src/cmd/api`) es además el inventario de rutas: una ruta nueva obliga a añadirla con su nivel.

### Finalidades necesarias por etapa del titular (`cuenta.ReglaDeFinalidades`, D-139)

`0002_catalogo.sql` y `0005_transmision_a_encargados.sql` tienen cuatro finalidades necesarias y activas, pero a cada persona solo le tocan algunas. La regla está en un solo lugar (`src/cuenta/finalidades.go`) y según la etapa del **titular** (de quién son los datos; `autorizacion` separa `titular_id` de `otorgante_id`):

| Etapa del titular | Finalidades necesarias | Quién las otorga |
|---|---|---|
| adulta | `cuenta_y_acceso`, `funciones_financieras`, `transmision_a_encargados` | el titular mismo (`otorgante_id = titular_id`, PN-64) |
| menor | `cuenta_del_menor`, `transmision_a_encargados` | su tutor (PN-36) |
| a los 18 años (pasa a `adulta`) | la lista de adulto | la persona (PN-54), sin `cuenta_del_menor`; lo que dio su tutor no cuenta, así que `transmision_a_encargados` la da ella |

`transmision_a_encargados` (SC-E21-25, D-202) es la aceptación expresa de que los datos se envíen a los encargados que los guardan y los procesan por cuenta del responsable (Microsoft Azure y Zoho, los dos en Estados Unidos: el correo de la app sale por Zoho CPaaS y lo que se escribe a privacidad@alcanzamos.co queda en Zoho Mail; SC-E21-26, D-205 y D-208); es necesaria, no accesoria. Las accesorias (`avisos`, `horas_de_vida`, `correo_del_menor`) y `transferencia` (inactiva) no entran. `Cumple(etapa, titular, vigentes, tutores)` dice si se cumple y `Faltantes(etapa, titular, vigentes, tutores)` cuáles faltan, en el orden de la regla; una etapa desconocida no cumple. **Prueba guardiana** (`TestElCatalogoNoTieneNecesariasSinClasificar`): lee las finalidades de los INSERT de las migraciones embebidas (`0002` y `0005`, las mismas que se aplican a la base) y falla si hay una necesaria y activa que la regla no clasifica; la prueba inversa falla si la regla exige un código que el catálogo no tiene como necesario y activo.

## Seguridad (`src/seguridad`, US-49)

Lo que no depende de ningún módulo de negocio (E12 §5.9).

### Eventos de seguridad (RNF-025, E17-VTE 2.1)

Una línea JSON de `slog` por evento (`seguridad.Registro`), nivel `WARN`, `msg` «evento de seguridad», con estos campos y ninguno más: `time` (siempre en UTC: `nuevoRegistro` de `src/cmd/api`), `level`, `msg`, `evento_seguridad` (`inicio_sesion_fallido`, `acceso_denegado` o `error_autorizacion`), `cuenta` (uuid o `desconocida`), `ruta` (el patrón de `Request.Pattern`, sin valores), `codigo` (HTTP) y `peticion`. **No hay origen ni IP** (D-123), ni contraseñas, tokens, correos o cuerpos. El `peticion` es de 16 bytes aleatorios en hexadecimal; nunca se acepta el que mande el cliente.

### Tokens opacos (D-081)

`NuevoTokenOpaco` da 32 bytes de `crypto/rand` en base64 de URL sin relleno y su SHA-256, que es lo único que llega a la base. `HuellaDeToken` rechaza, sin tocar la base, lo que no decodifica a 32 bytes.

### Límites de intentos (`LimitadorDeIntentos`, RNF-014)

Es una **espera, no un bloqueo**: cada intento cuenta durante su ventana (deslizante) y deja de contar al cumplirla. Los contadores viven **solo en la memoria del API** (D-123): se reinician con él y no se comparten entre réplicas. La hora sale del `Reloj` inyectado (`src/reloj`), así que las pruebas la adelantan sin esperar. Lo vencido se borra al tocar la clave y en un barrido cada minuto, y cada clave guarda a lo sumo tantos instantes como su límite, así que la memoria está acotada. Las cuentas, los correos y los orígenes se guardan como SHA-256, no en claro.

| Qué | Por cuenta o dirección | Por origen | Ventana | Decisión |
|---|---|---|---|---|
| Inicio de sesión (cuenta los **fallos**, también la contraseña de ahora errónea de PN-73) | 5 | 20 | 15 minutos | D-136 |
| Pedido del enlace de recuperación | 3 | 20 | 1 hora | D-136 (4) |
| «Reenviar el correo» de PN-59 (contador propio), por la dirección escrita, exista o no la cuenta (no crea cuentas), más una espera corta de 30 segundos entre uno y otro a la misma dirección | 3 | 20 | 1 hora | D-172 (4), D-136, E14-PCP 4.2 (D-143 (5)) |
| Crear una cuenta (cuenta **todos** los intentos) | — | 20 | 1 hora | D-140 (1) |
| Correos a una misma dirección (verificación, reenvíos y aviso de que alguien intentó crear una cuenta con el correo), desde cualquier origen. **No cuentan los de recuperación**: tienen su propio límite, el de la fila «Pedido del enlace de recuperación» | 3 | — | 1 hora | D-140 (2), D-172 (7) |

- `PermitirIngreso` no cuenta: lo que cuenta es cada fallo (`RegistrarFalloDeIngreso`). Mientras dura la espera responde que no aunque la contraseña sea la correcta.
- Un pedido frenado no cuenta: la espera termina a la hora del primero, por mucho que se insista.
- El límite de la cuenta y el del origen se aplican juntos y solo cuenta si pasan los dos.
- **Origen:** lo decide quien llama; hoy es la dirección de la conexión. Detrás de Azure Container Apps todos llegarían con la dirección de su entrada y el límite por origen sería de todos juntos: se confiará solo en la dirección que agregue esa entrada (fila 17 del primer despliegue, D-143 (4)). No se lee `X-Forwarded-For` mientras tanto.
- Quien llama responde igual al cliente cuando no envía un correo por el límite de la dirección: el cliente no debe poder saberlo.

### Política de contraseñas (`PoliticaDeContrasena`, RF-035, D-089, D-142)

15 caracteres o más (se cuentan caracteres Unicode, no bytes), **sin reglas de composición** y sin recortar espacios. No consulta ningún servicio externo de contraseñas filtradas (E11-EIP). Todo se compara sin distinguir mayúsculas ni tildes («Contraseña» es «contrasena»). `Validar(contrasena, correo, usuario)` devuelve el primer error de esta lista:

| Código para el cliente | Error | Cuándo | Texto de E14-PCP (lo pone el cliente) |
|---|---|---|---|
| `contrasena_vacia` | `ErrContrasenaVacia` | no hay nada | «Falta la contraseña.» |
| `contrasena_corta` | `ErrContrasenaCorta` | menos de 15 caracteres | «Falta que la contraseña tenga al menos 15 caracteres.» |
| `contrasena_personal` | `ErrContrasenaPersonal` | contiene la parte local del correo (si tiene 4 caracteres o más), el nombre de usuario (ídem) o «alcanzamos» | «Falta una contraseña que no incluya tu correo ni el nombre de la app.» (propuesto, lo revisa el dueño) |
| `contrasena_comun` | `ErrContrasenaComun` | está en la lista de SecLists o en la propia; son todos los caracteres iguales o un bloque de hasta 4 repetido de punta a punta (`aaaaaaaaaaaaaaa`, `abababababababab`); es una secuencia de punta a punta, ascendente o descendente (`123456789012345`, `abcdefghijklmno`); o es un tramo seguido de las filas de un teclado en español, en cualquier sentido (`qwertyuiopasdfg`, `asdfghjklñzxcvb`) | «Falta una contraseña que no sea tan común. Prueba con una frase de tres o cuatro palabras.» |

Una prueba por regla en `test/seguridad/contrasena_test.go`. Las reglas miran la contraseña entera: una secuencia o una repetición dentro de una frase más larga no se rechaza.

- **Lista de SecLists** (`datos/contrasenas_comunes.txt`): [SecLists](https://github.com/danielmiessler/SecLists) (MIT), `xato-net-10-million-passwords-1000000.txt` en el commit `4c0fd59432ab8508edc23b3c880127edb12e34d5` (2026-10-22), filtrada a las 10.908 entradas de 15 o más caracteres. URL exacta, hashes, filtro y licencia están en `src/seguridad/datos/` (`README.md` y `LICENCIA-SecLists.txt`). Licencia MIT, compatible con la AGPLv3.
- **Lista propia en español** (`datos/contrasenas_comunes_es.txt`, AGPL-3.0-only): 502 entradas de 15 o más caracteres con frases y patrones de Colombia («contraseña», «teamo», «tequiero», ciudades, equipos) pegados a números y años. Sin datos filtrados. La genera [`datos/generar_es.go`](src/seguridad/datos/generar_es.go) (`go run generar_es.go > contrasenas_comunes_es.txt`); **el dueño la revisa antes de fusionar**. Detalle en `datos/README.md`.

### Correo (`src/correo`)

SMTP de la biblioteca estándar; texto plano en español. Los correos de la cuenta (el de verificación, E14-PCP 4.2 quater; el aviso de que alguien intentó crear una cuenta con el correo, 4.2 bis; la recuperación del acceso, y el aviso antes de la purga, D-203) terminan **exactamente** con «Si tienes dudas sobre tus datos, escribe a <CORREO_PRIVACIDAD>.» (D-143); una prueba compara el texto en todos. **El correo de verificación cambió su última frase** (el texto de E14-PCP 4.2 quater que aprobó D-176 decía «…no se crea ninguna cuenta.», lo que no era cierto: la cuenta pendiente ya existe y se borra a los 7 días): ahora dice «Si no lo pediste, ignora este mensaje: si nadie elige la contraseña, en 7 días borramos la cuenta y esta dirección de correo.» (D-203). **El aviso antes de la purga** (`EnviarAvisoDePurga`) lleva el asunto «Tu cuenta de Alcanzamos se borra en 2 días» y el cuerpo que dictó el dueño, palabra por palabra, con el pie de siempre; ver «Tareas programadas». `TestLosCuatroCorreosSonPalabraPorPalabraLosDeE14` compara asunto y cuerpo completos de los cuatro. El puerto `Correo` tiene un `Falso` para las pruebas. Nunca se registra el token, la dirección ni el cuerpo. Tampoco el texto que responde el servidor SMTP, que suele repetir la dirección (A-15): de un error con código queda solo el código, uno de la red o de la conexión cerrada se conserva y cualquier otro (por ejemplo una línea sin código) se reemplaza por «respuesta del servidor no válida». Una prueba con un servidor de mentira recorre esos casos y busca la dirección en cada línea del registro.

**Autenticación y categorías de error (US-80, D-205 (6)).** Con `CORREO_USUARIO` y `CORREO_CONTRASENA` el adaptador hace EHLO, **STARTTLS obligatorio**, EHLO otra vez y `AUTH PLAIN` (que la biblioteca estándar solo manda sobre una conexión cifrada), y solo entonces `MAIL FROM`. Si el servidor no ofrece STARTTLS (o alguien lo quita de la respuesta, una degradación), si STARTTLS falla (el servidor lo rechaza, el certificado no es de confianza o no vale para el nombre del servidor, o solo habla TLS 1.0 o 1.1: el mínimo es TLS 1.2) o si el servidor no ofrece AUTH, **no se manda AUTH, ni la contraseña, ni el mensaje** y no hay vuelta atrás a texto plano. En esos casos el error es `ErrAutenticacion`, con una excepción: si el servidor rechaza STARTTLS con un **4xx** (por ejemplo 454, «TLS no disponible por ahora»), el error es `ErrTransitorio`, porque 4xx significa «intenta más tarde» en cualquier paso; tampoco se envía nada. Un fallo de red o un plazo vencido durante la negociación también es transitorio. Sin credenciales nada cambia: Mailpit en local, sin AUTH y con STARTTLS solo si lo ofrece. Solo se usa PLAIN (CPaaS lo admite). Todo fallo es un `*correo.ErrorDeEnvio` con la categoría (se compara con `errors.Is`), el paso y el código; nunca el texto del servidor ni la contraseña:

| Categoría | Cuándo | Qué hacer |
|---|---|---|
| `ErrTransitorio` | 4xx (421, 450, 451, 454…) en cualquier paso, también al pedir STARTTLS, conexión cortada, sin respuesta o plazo vencido (la causa queda a mano: `errors.Is(err, io.EOF)`) | Reintentar más tarde |
| `ErrDestinatario` | 5xx al dar el destinatario (550, 553…) | Permanente para esa dirección |
| `ErrAutenticacion` | 530, 534, 535 o 538 en cualquier paso (también al dar el destinatario: no son del destinatario); cualquier 5xx al autenticar o al pedir STARTTLS; sin STARTTLS o AUTH con credenciales; fallo de TLS (certificado no confiable o de otro nombre, versión menor a 1.2, alerta del servidor) | Error de configuración: revisar las credenciales y el servidor; no se envió nada |
| `ErrPermanente` | cualquier otro 5xx (remitente, cuerpo, cierre del mensaje) | No reintentar sin cambiar algo |

Los llamadores no distinguen categorías hoy y no cambian; cada uno hace esto con cualquier error de envío: **(1)** `cuenta` (el correo de verificación y el aviso de correo ya registrado, en segundo plano) lo registra como ERROR, sin el destino ni el texto del servidor, y **no reintenta**: la persona tiene que pedir el correo otra vez; **(2)** `autenticacion` (la recuperación del acceso, `recuperacion.go`) lo registra como ERROR y tampoco reintenta: hace falta una solicitud nueva; **(3)** `tareas`, con el aviso antes de la purga, lo registra como WARN, **no marca el aviso como enviado** y por eso se reintenta solo en la corrida siguiente (cada 15 minutos), y así seguiría sin fin si el error fuera permanente. `ErrorDeEnvio.Codigo` y `Categoria` dejan listo el criterio para no reintentar sin fin lo que es permanente (ErrDestinatario, ErrPermanente). Un error de autenticación afecta a todos los envíos a la vez: se ve como una ráfaga de ERROR con el mismo código (530 o 535) en el registro. `config.Secreto` envuelve la contraseña y se imprime «[oculto]» con fmt, slog y JSON; solo `Revelar()` da el valor y solo lo llama el adaptador al autenticar. `SMTP` guarda las credenciales detrás de un puntero y sus `String` y `GoString` son por valor: ni el adaptador copiado por valor, ni por puntero, ni con `%v`, `%+v`, `%#v`, slog de texto o JSON deja ver la contraseña (`fmt` no llama métodos de un campo no exportado, por eso no basta con `Secreto`). Pruebas: `test/correo/autenticacion_test.go` y `test/correo/risk_smtp_test.go` (servidor SMTP falso en el mismo proceso, con certificado autofirmado, que exige AUTH después de STARTTLS) y `test/config/config_test.go`.

**El 250 a `DATA` cuenta como enviado (D-204 (2), D-205 (6)).** Una vez que el servidor acepta el mensaje, un fallo en `QUIT` (sin respuesta, 4xx, 5xx o conexión cortada) **no es un error del envío**: `Enviar…` devuelve `nil` y nadie reenvía. Antes devolvía «cerrar el diálogo con el servidor de correo» y el aviso se reenviaba aunque el mensaje ya estaba aceptado. Cualquier fallo anterior al 250 sigue siendo error. No se registra nada de ese cierre (el adaptador no tiene registro). `TestConElMensajeAceptadoUnFalloAlCerrarNoEsError` lo prueba.

**Envío real en local con Zoho CPaaS (US-80).** Todo lo anterior está probado con servidores de mentira. La prueba con CPaaS se hace en local, antes de UAT, con `api/scripts/envio-real-local.sh` y el agente de envío de UAT. El dominio `avisos-uat.alcanzamos.co` ya está verificado y el remitente queda restringido a `no-responder@avisos-uat.alcanzamos.co`.

- **Solo a buzones del dueño.** Sin el DPA de Zoho, CPaaS no manda correos con datos de personas (E11-INF 2.9).
- **El token** es la «Contraseña 1» del agente (usuario `emailapikey`). Vive en `~/.config/alcanzamos/correo-uat.token`, fuera del repositorio y con permisos 600. Para guardarlo sin que se vea, se copia en CPaaS y se corre `install -d -m 700 ~/.config/alcanzamos && install -m 600 /dev/null ~/.config/alcanzamos/correo-uat.token && wl-paste -n > ~/.config/alcanzamos/correo-uat.token` y después `wl-copy --clear`: el archivo nace con permisos 600 antes de recibir el token. Cuando pase al Key Vault con la US-79, el archivo se borra.
- **Qué hace el script:** comprueba que el archivo es tuyo y tiene permisos 600, que el proyecto de compose `alc-us80` no existe (así la base es nueva y ni el API ni la tarea programada escriben a una cuenta de prueba) y que los puertos 55432 y 18080 están libres. Pide escribir `ENVIAR`, levanta solo PostgreSQL en `alc-us80`, corre `migrar`, arranca el API con `CORREO_SMTP=smtp.zeptomail.com:587` y hace **un** `POST /api/v1/cuentas` con el correo que se le pasa. El envío corre en segundo plano y solo deja registro si falla («no se pudo enviar el correo», con la categoría y sin el destino ni el token). Si el API no arranca en 30 segundos, se detiene sin mandar nada. Después del pedido espera el plazo del envío (30 segundos) y apaga el API con SIGTERM (por su PID): al apagarse, el API espera los envíos en curso, así que cuando termina el envío ya terminó. Recién entonces revisa el registro y que el token no aparezca en él, y al salir baja el proyecto `alc-us80` con sus volúmenes. El API escucha en todas las interfaces, como siempre, pero solo durante esos segundos. El destino solo admite letras, números y `. _ % + -` a cada lado de la @, así que no puede cambiar el JSON del pedido.
- **Cómo se corre** (lo corre el dueño, desde cualquier carpeta del monorepo y en una terminal interactiva, porque pide `ENVIAR`): `api/scripts/envio-real-local.sh tu-buzon@ejemplo.com`. «Sin error de envío» quiere decir que CPaaS aceptó el mensaje (el 250 a `DATA`); la prueba se da por hecha cuando el correo llega al buzón.
- **Para probar el script sin CPaaS:** `CORREO_SMTP=127.0.0.1:1` y un archivo de token falso en `CORREO_TOKEN_ARCHIVO`. Termina en «FALLÓ el envío» con `connection refused` y no deja contenedores ni volúmenes de `alc-us80`.

## Cuenta (US-49, US-61)

Crear una cuenta **verifica primero** (D-172, D-174, D-192; US-61): PN-58 pide solo el correo y nunca da sesión; la contraseña y el nombre se piden al abrir el enlace del correo (PN-74) y **la sesión empieza solo al guardarlos**, con el correo ya verificado.

| Ruta | Nivel | Qué hace |
|---|---|---|
| `POST /api/v1/cuentas` | `publica` | PN-58: pide la verificación del correo (CU-43). Cuerpo: `{correo, mayor_de_edad}`. **Nunca da sesión ni `Set-Cookie`** |
| `POST /api/v1/cuentas/verificacion/reenvio` | `publica` | PN-59, «Reenviar el correo». Cuerpo: `{correo}`. Misma respuesta que crear, pero **solo actúa sobre cuentas que ya existen** |
| `POST /api/v1/cuentas/verificacion` | `publica` | PN-74, «Elige tu contraseña». Cuerpo: `{token, contrasena, nombre}`. Completa la cuenta y **empieza la sesión** |

**Retiradas (D-172 (5)):** `GET /api/v1/cuentas/estado` («Ya lo confirmé») y `POST /api/v1/cuentas/correo` («Cambiar el correo») ya no existen (responden el 404 de `/api/`): PN-59 no tiene sesión, y para cambiar de dirección se crea la cuenta de nuevo con la otra (PN-58). Tampoco existen la sesión limitada, la sesión de mentira ni la clave `SESION_SENUELO_CLAVE`.

### Crear la cuenta (PN-58)

- **Cuerpo y errores.** `{correo, mayor_de_edad}`; `mayor_de_edad` debe ser `true` (la web lo manda desde la casilla de PN-58; Android, tras PN-65). **La contraseña y el nombre ya no se reciben aquí** (D-172 (1), D-174 (2)): un campo que no esté en el contrato, también `contrasena` o `nombre`, da `400 {"error":"solicitud_invalida"}` sin crear nada. **La fecha de nacimiento tampoco se recibe ni se guarda** (D-089). Errores de campo: `422 {"error":"validacion","campos":{campo: código}}` con `correo_vacio`, `correo_invalido` y `mayor_de_edad_requerido`. Dependen de lo escrito, nunca de la cuenta. El API no manda textos: los clientes los toman de E14 (`diseno/textos/es.json`).
- **Siempre la misma respuesta (D-172 (1), SEG-013):** `202 {"estado":"verificacion_pendiente"}` con `Cache-Control: no-store` y sin `Set-Cookie`, tenga o no cuenta ese correo, esté verificada o no, también con `X-Alcanzamos-Cliente: android` (no hay token que entregar). Es una sola función (`Handler.responderVerificacionPedida`) para crear y reenviar.
- **Qué llega al correo (D-172 (2)):**

| El correo… | En la base | Correo |
|---|---|---|
| no tiene cuenta | se crea `persona` (etapa `adulta`, nombre provisional `Pendiente`) y `perfil_adulto` sin verificar, **sin credencial ni sesión**, y un `enlace_un_uso` de verificación de 24 horas | verificación (E14-PCP 4.2 quater) |
| tiene una cuenta **sin verificar** | **no se borra ni se recrea nada** (misma persona, misma fecha de creación): solo se borran sus enlaces pendientes y se guarda el nuevo | verificación con un enlace nuevo; el anterior deja de servir |
| tiene una cuenta **verificada** | no se toca nada | aviso «Alguien intentó crear una cuenta con tu correo» (E14-PCP 4.2 bis, aprobado en D-192) |

- **Sin migración.** `persona.nombre` es `NOT NULL` y PN-58 no pide el nombre: la cuenta pendiente lleva el nombre provisional `cuenta.NombreProvisional` hasta PN-74, que lo reemplaza. Nunca se muestra (una cuenta pendiente no tiene sesión) y la tarea de D-135 la borra a los 7 días si nadie la confirma. Los tokens son de 32 bytes de `crypto/rand`; en la base solo está su SHA-256.
- **Orden del trabajo en segundo plano (A1, A2).** Primero el **cupo global**: como máximo 100 pedidos de crear o reenviar trabajando a la vez (`cuenta.CupoDeSolicitudes`, `Dependencias.CupoDeSolicitudes`; un semáforo, no una cola: no hay trabajadores aparte). Con el cupo lleno el trabajo se descarta y se registra sin el correo ni el token («pedido de verificación descartado»), y el cliente recibe la misma respuesta; pedirlo otra vez lo recupera. Después el **límite de 3 correos por hora a la dirección, antes de tocar la base**: un pedido que no va a poder enviar nada no revoca el enlace que la persona ya tiene (el cuarto pedido de la hora no la deja sin un enlace que sirva). Pruebas: `TestElTrabajoEnSegundoPlanoTieneUnTopeGlobal`, `TestElCuartoPedidoDeLaHoraNoRevocaElEnlaceVigente`, `TestElCuartoPedidoNoDejaSinEnlaceQueSirva`.
- **Fuera del pedido.** Como la recuperación (D-144), todo lo que depende de la cuenta (la base y el envío) pasa **en segundo plano** (`Servicio.pedirVerificacion`): el pedido solo valida, cuenta los límites y responde, así que tarda lo mismo en los tres casos. Un fallo de la base o del correo se registra sin el correo ni el token y no cambia la respuesta; la persona pide otro enlace con «Reenviar el correo». `Servicio.Esperar` espera ese trabajo (pruebas y apagado). El trabajo en segundo plano está acotado por los límites de origen y por un tope global de 100 pedidos a la vez (`CupoDeSolicitudes`): con el tope lleno, el pedido se descarta y la respuesta es la misma.
- **Límites.** Por origen (D-140 (1)): 20 intentos por hora, **todos** (correos nuevos, ya registrados, errores de campo y JSON roto); el 21 es `429 {"error":"demasiados_intentos"}` con el mismo cuerpo siempre. El origen es la IP del otro extremo de la conexión (para IPv6, el prefijo /64) y vive solo en la memoria del limitador; **no se lee `X-Forwarded-For`** (ver «Gaps»). Por dirección (D-140 (2)): como máximo 3 correos por hora a una misma dirección, sumando verificación, reenvíos y aviso; el que no sale por el límite no cambia la respuesta. La recuperación del acceso no cuenta ahí (D-172 (7)).
- **Pre-hijacking (SEG-012).** Quien crea una cuenta con el correo de otra persona no recibe sesión (no hay sesión al crear), no puede fijar la contraseña (solo la fija quien abre el enlace, que llega al buzón de la dueña) y no le quita nada: la cuenta pendiente ni se borra ni se recrea, y la dueña, al pedir su propio correo, recibe un enlace nuevo que invalida el del atacante. Lo prueban `TestPrehijackingElQueCreaConElCorreoAjenoNuncaEntraNiBloqueaALaDuena` y, en el repositorio, `TestPedirOtraVezLaVerificacionNoBorraNiRecreaLaCuenta`.

### Completar la cuenta con el enlace (PN-74)

`POST /api/v1/cuentas/verificacion` con `{token, contrasena, nombre}`. Pública: el token del enlace es la autoridad, sirve desde cualquier dispositivo y **una sola vez**.

- **`200 {"estado":"activa"}`** con `Cache-Control: no-store` y la sesión nueva: el token va en la cookie `__Host-sesion` (web) o, con `X-Alcanzamos-Cliente: android`, en el cuerpo (`{"estado":"activa","token":"…"}`, sin `Set-Cookie`); con esa cabecera, un pedido con `Origin` o `Sec-Fetch-Site` da `400 solicitud_invalida` sin gastar el enlace (D-143 (3)). El cliente sigue a PN-63 con «Listo, confirmamos tu correo.»
- **Una sola transacción** (`pg.Cuentas.CompletarCuenta`): consume el enlace (un `UPDATE` con las condiciones en el `WHERE`, atómico: de dos usos simultáneos pasa uno), guarda el nombre y la credencial (Argon2id), marca el correo como verificado, borra los demás enlaces pendientes, **borra las sesiones previas de la persona** (A3, `TestCompletarLaCuentaBorraLasSesionesPrevias`) y crea la sesión. **Sin la contraseña guardada no hay sesión** (D-172 (3)); si algo falla no queda nada. Toma los candados de la cuenta en el mismo orden que el borrado y que la recuperación (credencial, persona, perfil).
- **Primero mira el enlace, sin gastarlo, y valida.** Contraseña con la política de D-142 usando el correo de la cuenta del enlace; nombre de hasta 60 caracteres. Si algo no cumple: `422 {"error":"validacion","campos":{…}}` con `contrasena` (`contrasena_vacia`, `contrasena_corta`, `contrasena_comun` o `contrasena_personal`) o `nombre` (`nombre_vacio`, `nombre_largo`), sin sesión, sin cookie y **sin gastar el enlace**: la persona corrige y vuelve a intentar. **`contrasena_personal` es el error de D-142 y D-192**: la contraseña incluye el correo o la palabra «Alcanzamos»; su texto «Falta una contraseña que no incluya tu correo ni la palabra «Alcanzamos».» vive solo en `diseno/textos/es.json` (D-160), el API manda el código.
- **El enlace (D-192).** Dura **24 horas** (`cuenta.VigenciaDelEnlaceDeVerificacion`; a las 24 horas exactas ya no sirve), sirve **una sola vez** y pedir uno nuevo (crear de nuevo o «Reenviar el correo») **invalida el anterior**. Un enlace vencido, ya usado, reemplazado, inexistente o mal formado da **el mismo error específico**: `400 {"error":"enlace_invalido"}`, sin sesión, sin `Set-Cookie` y sin cambiar nada. El cliente lo muestra como «Ese enlace ya no sirve.» con «Pedir otro enlace» (PN-74, como PN-62), nunca como un error genérico. Con 8 usos simultáneos del mismo enlace pasa uno solo: un `200` y siete `enlace_invalido`, con una credencial y una sesión (`TestOchoUsosSimultaneosDelMismoEnlaceSoloPasaUno`). Una prueba por condición: `TestElEnlaceSirveUnaSolaVez` (a), `TestPedirUnEnlaceNuevoInvalidaElAnterior` (b, creando de nuevo y con «Reenviar») y `TestUnEnlaceVencidoNoSirve` (c).
- **Una cuenta de antes** (sin verificar y con contraseña de la versión anterior) se completa igual: la credencial se reemplaza. Y una cuenta sin verificar **no entra**: `POST /api/v1/sesiones` responde `credenciales_invalidas` como con una cuenta que no existe (`pg.Autenticacion.CredencialPorCorreo` solo mira cuentas verificadas).
- **«No hay sesión hasta PN-74»:** `TestNoHaySesionHastaGuardarLaContrasena` (crear no abre ninguna sesión, ni siquiera con Android; sin contraseña no se entra; el enlace con la contraseña rechazada no da sesión; solo guardarla la da).

### Reenviar el correo (PN-59)

`POST /api/v1/cuentas/verificacion/reenvio` con `{correo}`. **Pública**: PN-59 no tiene sesión. Valida el correo como PN-58 (`422 validacion` con `correo_vacio` o `correo_invalido`) y responde **igual que crear**, con o sin cuenta: `202 {"estado":"verificacion_pendiente"}`. **No crea cuentas** (B1): crear la cuenta exige `mayor_de_edad`, que el reenvío no recibe. Con una cuenta sin verificar manda un enlace nuevo (el anterior deja de servir); con una verificada, el aviso; **sin cuenta no hace nada** (ninguna fila, ningún correo) y responde lo mismo (`TestReenviarConUnCorreoSinCuentaNoCreaNada`). Límites **por la dirección escrita**, exista o no la cuenta, con su propio contador: **espera corta de 30 segundos** (`seguridad.EsperaCortaDeReenvio`, E14-PCP 4.2, D-143 (5)), **3 por hora por dirección** y **20 por origen** (D-136), y además los 3 correos por hora a la dirección (D-140 (2)). La espera y los límites de la hora dan el mismo `429 {"error":"demasiados_intentos"}` (el «mismo texto de espera» de E14); un reenvío frenado no cuenta. Ya no hay `409 ya_verificada`: decir que la cuenta está verificada revelaría que existe.

### Qué prueba SEG-013 (A-16)

- `TestCrearYReenviarNoSeDistinguenEntreCorreoNuevoSinVerificarYVerificado` (`test/cuenta`): mismo estado, mismas cabeceras (con sus valores) y mismo cuerpo, sin cookie, en la web y en Android, en las dos rutas.
- `TestSEG013LaRespuestaYElTiempoNoDistinguenSiElCorreoTieneCuenta` (`test/app`, contra el enrutador de producción y la base): 360 repeticiones por caso, una dirección y un origen por pedido, un solo orden al azar de los 3×N pedidos (barajar dentro de cada grupo de tres sesgaba la mezcla del pedido anterior de cada caso, B2), las cuentas sembradas antes de medir, y la prueba de **Kolmogórov-Smirnov** de dos muestras (`test/estadistica`) de los tres pares (nuevo/sin verificar, nuevo/verificada, sin verificar/verificada). En el reenvío, «nuevo» es un correo sin cuenta, con nivel 0,01 (D-174 (4)): si p < 0,01 distingue los casos. **Un par que sale con p < 0,01 se mide otra vez con muestras nuevas y solo falla si lo distingue las dos veces**: con tres pares por ruta y 0,01 un equipo ruidoso daría un falso positivo cada tantas corridas, y una diferencia real (por ejemplo, hacer la consulta a la base dentro del pedido, que da D = 1 y p ≈ 10⁻¹⁶⁰) sale siempre. Un correo con cuenta no cambia lo que dura el pedido: el trabajo que depende de la cuenta pasa fuera de él.

## Borrar la cuenta (US-53, PN-69)

| Ruta | Nivel | Qué hace |
|---|---|---|
| `GET /api/v1/cuenta/borrado` | `sin_autorizacion` | Lo que PN-69 dice del hogar (fila 4) y de los menores (filas 5 y 6): `{"hogar": null \| {nombre, es_administradora, unica_adulta, nuevo_administrador}, "menores": [{"id", "nombre"}]}`. No cambia nada |
| `GET /api/v1/cuenta/datos` | `sin_autorizacion` | «Descargar mis datos» (RF-032, D-102, D-180): un ZIP armado al pedirlo, `Content-Type: application/zip`, `Content-Disposition: attachment; filename="alcanzamos-mis-datos.zip"`, `Cache-Control: no-store`. No guarda copia ni registra su contenido. `401` si la cuenta ya no existe |
| `POST /api/v1/cuenta/borrado` | `sin_autorizacion` | Borra la cuenta. Cuerpo `{contrasena, confirma_menores, menores}` |

**Las tres son `sin_autorizacion` desde la US-67 (SC-E21-25, criterio 3):** la cuenta a la que le falta una aceptación nueva (por ejemplo `transmision_a_encargados`) decide en la hoja de «No autorizo» de PN-54: descarga sus datos y borra la cuenta con la contraseña, sin tener que aceptar antes. No hay riesgo de un borrado sin querer: el borrado pide la contraseña y cuenta los fallos en el límite de D-136, igual que antes. El resto de las rutas sigue cerrado: toda otra ruta responde `403 autorizacion_pendiente`.

E12 no nombra la ruta (`CuentaServicio.BorrarCuenta(s, contrasena, confirmaMenores)`); es POST, como `POST /api/v1/cuenta/contrasena`, porque lleva la contraseña en el cuerpo y así cae en la defensa de E17-ECO 3.15 cuando llegue (hoy ninguna ruta la tiene: bug #214 de I06).

- **La confirmación de los menores es de cada menor (RN-006).** `menores` son los ids que la pantalla mostró (los del `GET`) y `confirma_menores` es la casilla marcada. Dentro de la transacción el servidor vuelve a calcular a quienes dependen solo de la persona; si no son **exactamente** los de `menores` (otro tutor borró su cuenta, o se sumó uno), `409 menores_cambiaron` y no se borra nada: el cliente vuelve a leer el resumen y muestra de nuevo el texto de E14. Sin `menores`, vale una lista vacía. Con menores que coinciden y `confirma_menores` falso, `422`.
- **Respuestas.** `200 {"estado":"cuenta_borrada"}` con la cookie `__Host-sesion` mandada a borrar (`Max-Age=0`) y `Cache-Control: no-store`; el cliente va a PN-60. `400 contrasena_incorrecta`, que cuenta como fallo del límite de D-136 (el mismo contador del inicio de sesión) y deja `inicio_sesion_fallido`; `429 demasiados_intentos`; `422 validacion` con `contrasena: contrasena_vacia` o `confirma_menores: confirmacion_requerida` (no cambia nada); `409 menores_cambiaron`; `403 cuenta_de_menor`, que se decide **antes** de mirar la contraseña (400 y 403 no deben decir si acertó); `503 ocupado` (la base siguió ocupada tras 3 intentos y la cuenta sigue: se puede intentar de nuevo); `401 sin_sesion`.
- **Una sola transacción** (`pg.Borrado.BorrarCuenta`): o queda todo borrado o no cambia nada.
  0. **Los candados van primero, en un orden global fijo, y después se lee y se calcula.** (0) El hogar de la persona: dos personas del mismo hogar se turnan enteras, sin cruzarse (una pasando el papel de administrador a la otra, que ya tendría su perfil bloqueado); si la persona cambió de hogar mientras se esperaba, se repite. (1) La credencial, la persona y su perfil de adulta: el orden de `IniciarSesion`, de **elegir la contraseña con el enlace** y de **pedir el enlace** (los dos toman la credencial y la persona antes de tocar el enlace; el borrado llega al enlace por la cascada, y con otro orden había interbloqueo). (2) Los menores que ella tutela: su persona, su perfil de menor y **todas las tutorías de esos menores**. Dos tutores de la misma menor que borran a la vez se turnan (la segunda ve a la menor a cargo solo de ella y responde `409 menores_cambiaron`); una tutoría nueva espera; lo que escribe la menor espera. (3) Los miembros del hogar. Corre en READ COMMITTED y no en SERIALIZABLE (se probaron los dos: con inicios de sesión seguidos que actualizan la credencial, en SERIALIZABLE el primer candado aborta con 40001 en los tres intentos y el borrado queda en `503`; en READ COMMITTED, con los candados puestos, las pruebas de concurrencia pasan). Si aun así la base aborta o una escritura se cuela se repite todo, hasta 3 veces, **solo** ante 40001, 40P01 o estas restricciones: `ck_movimiento_persona_o_hogar`, `ck_recurrente_persona_o_hogar`, `ck_meta_persona_o_hogar`, `ck_presupuesto_persona_o_hogar`, `ck_deuda_persona_o_hogar`, `fk_hogar_administrador_id` y `fk_hogar_administrador_miembro`. Cualquier otro error de integridad se intenta una vez y sale como `500` con su línea de registro (código y restricción, sin datos). Tras los intentos: `401` si la cuenta ya no existe y `503 ocupado` (que también deja su línea de registro) si sigue.
  - **Lo que otras rutas hacen a la vez.** Elegir la contraseña con un enlace de una cuenta que se borra responde `400 enlace_invalido` (el enlace se fue con la cuenta); cambiar la contraseña (`POST /api/v1/cuenta/contrasena`) y guardar un movimiento (`POST /api/v1/movimientos`) con la cuenta ya borrada responden `401 sin_sesion`, como cualquier sesión que ya no sirve. Las demás rutas de movimientos (corregir, borrar, listar) filtran por la persona de la sesión: sin cuenta no encuentran nada (`404` o lista vacía), nunca un 500.
  - **Inicio de sesión a la vez.** Un inicio de sesión que encuentra la cuenta borrada entre buscarla y entrar responde el mismo `401 credenciales_invalidas` de una cuenta que no existe.
  1. Los menores que dependen solo de la persona (su única tutoría es la suya) se borran con ella (RN-006), si coinciden con `menores`.
  2. Si administra el hogar y queda otra persona adulta, el papel pasa a la de `miembro_hogar.desde` más antigua (RN-007). Si era la única adulta, el hogar se disuelve: todo lo de ese `hogar_id` se borra con ella.
  3. Se borra lo **propio** (`hogar_id` nulo) de `movimiento`, `movimiento_recurrente`, `meta`, `presupuesto` y `deuda`. Hay que hacerlo antes: el `SET NULL` de `persona_id` dejaría la fila sin dueño y violaría `ck_*_persona_o_hogar`. Lo compartido de un hogar que sigue queda en el hogar con `persona_id` nulo (D-053).
  4. `autorizacion` no tiene llave a la persona: sus filas vigentes quedan retiradas y con `conservar_hasta` a 3 años (E13 §7, provisional); las reemplazadas por una versión nueva del texto (bug 308) no se retiraron y solo reciben `conservar_hasta`.
  5. `DELETE FROM persona` y el `CASCADE` se lleva perfiles, credencial, **todas las sesiones** y tokens de dispositivo, enlaces, avisos, pertenencia al hogar, tutorías y propuestas pendientes, y con el perfil de adulta lo que cuelga de él sin hogar, como las marcas de `presupuesto_en_cero` (`0004`; `TestBorrarSinHogarNoDejaNadaDeLaPersonaYNoTocaAOtra` las siembra y comprueba que no queda ninguna de la persona y que las de otra siguen).
- **Descargar mis datos.** Cuatro CSV en UTF-8 con marca de orden de bytes (para que Excel lea las tildes), la primera fila con los nombres de las columnas, montos en pesos con dos decimales y punto (`45000.00`; en la base van en centavos), fechas `AAAA-MM-DD` y meses `AAAA-MM`. Sin ningún id. Solo la librería estándar (`archive/zip`, `encoding/csv`).
  - `movimientos.csv`: `fecha, tipo, monto_en_pesos, categoria, medio_de_pago, descripcion, meta, sentido, compartido_con_el_hogar`. Son los movimientos con `persona_id` de la persona (los que ella registró, también los que compartió con el hogar, marcados «sí»); nada de lo que registró otra persona ni las filas compartidas sin dueño. `meta` solo es el nombre de una meta suya (un aporte); `sentido` es `entrada` o `salida`.
  - `presupuestos.csv` (`periodo, categoria, monto_asignado_en_pesos`, las columnas de D-180; se llena desde la US-77): una fila por **presupuesto propio** (`persona_id` suyo y `hogar_id` nulo), con el mes `AAAA-MM`, el nombre de la categoría y el monto (`2026-11,Transporte,40000.00`), y una fila por **mes dejado en cero** (`presupuesto_en_cero`), con la categoría vacía y el monto en cero (`2026-09,,0.00`). Por periodo y, en cada mes, la marca primero y después las categorías por id (el orden del catálogo, que no depende de la intercalación de la base). Nada de otra persona ni lo compartido con el hogar.
  - `metas.csv` (`nombre, monto_objetivo_en_pesos, fecha_objetivo, creada_el`) y `deudas.csv` (`nombre, monto_en_pesos, total_a_pagar_en_pesos, cuotas, inicio, vence, origen`): solo la fila de nombres hasta que existan esos temas (D-180). Los nombres de columnas los propuse con los de E13; los confirma el dueño al llenarlos.
  - Un texto que empieza con `= + - @` o un control lleva antes una comilla simple, para que la hoja de cálculo no lo ejecute como fórmula.
- **Segunda llamada.** Con la misma sesión es `401 sin_sesion`: la primera ya la borró. Con una carrera (las dos pasaron el control de acceso a la vez), la segunda encuentra la cuenta ya borrada y también responde `401`; las pruebas de `test/pg` y `test/app` lo recorren con PostgreSQL.
- **Registro.** Nada de lo borrado ni la contraseña quedan en el registro: ni correos, ni nombres, ni ids de menores. El id interno de la cuenta solo aparece en el evento `inicio_sesion_fallido` de una contraseña mal escrita (E17-ECO 3.13).
- **Pendiente (decide el dueño; D-180 cerró el aviso y la descarga).** No se avisa al nuevo administrador (decide el dueño, D-180: el aviso del hogar llega con I08); `autorizacion.otorgante_id` de un menor cuyo tutor borra su cuenta sigue apuntando a ese uuid (la retención de `autorizacion` no se tocó).

## Sesiones (US-49)

Es la capa de sesiones: el `Enrutador` resuelve la sesión de cada pedido con `sesion.Resolutor`, y la crean `POST /api/v1/cuentas/verificacion` (PN-74, arriba) y `POST /api/v1/sesiones` (abajo).

- **Almacén en PostgreSQL** (`pg.Sesiones`, E13 §5.3, D-081): `sesion` guarda solo el SHA-256 del token. Vencimiento **deslizante de 30 días** con **tope de 90 días** desde la creación (`vence_en = menor(ahora + 30 días, creada_en + 90 días)`). `ultimo_uso_en` solo se escribe si pasaron **más de 5 minutos** desde el anterior. **Máximo 5 sesiones por persona:** al crear una más se borran las menos recientes en la misma transacción. Cada sesión lleva un token nuevo. En cada petición se lee si la cuenta confirmó el correo y si tiene autorizadas las finalidades necesarias de su etapa (`ReglaDeFinalidades`), sin guardarlo: retirar una autorización surte efecto al instante.
- **Web: cookie `__Host-sesion`** con `HttpOnly; Secure; SameSite=Strict; Path=/` y `Max-Age=7776000` (90 días, el tope; el vencimiento real lo decide el servidor). El prefijo `__Host-` hace que el navegador exija `Secure` y `Path=/` y no deje fijarla a un subdominio.
- **Android: `Authorization: Bearer <token>`.** La web y Android se resuelven igual (gana el encabezado si vienen los dos). Un token ausente, mal formado o desconocido es `401 sin_sesion`.
- **Resolución** (`sesion.Resolutor`): consulta el almacén real. No hay sesiones de mentira (D-172 (5)): un token que el almacén no tiene es `401 sin_sesion`. Un fallo del almacén no se confunde con «sin sesión».

### Token para Android (D-143 (3))

Android no tiene cookies. Al crear la cuenta manda `X-Alcanzamos-Cliente: android` y recibe el token en el cuerpo, para guardarlo y mandarlo después en `Authorization: Bearer`. La web lo recibe solo en la cookie `HttpOnly`, que su JavaScript no puede leer.

`sesion.EntregaDe(r)` decide cómo entregar el token:

| `X-Alcanzamos-Cliente` | `Origin` o `Sec-Fetch-Site` | Resultado |
|---|---|---|
| ausente o distinto de `android` | cualquiera | cookie (camino de la web, sin cambios) |
| `android` | ninguno de los dos | token en el cuerpo, sin `Set-Cookie` |
| `android` | alguno presente, con **cualquier valor** | `400 {"error":"solicitud_invalida"}`, sin token ni `Set-Cookie` |

Los navegadores mandan `Origin` o `Sec-Fetch-Site` siempre y un script de una página no puede quitarlos (son cabeceras prohibidas para `fetch`): así un script de la web no puede pedir el token en el cuerpo para saltarse la cookie `HttpOnly`. La app de Android no las manda. Una prueba de tabla cubre cada combinación.

## Entrar y salir (US-49 parte 2)

| Ruta | Nivel | Qué hace |
|---|---|---|
| `POST /api/v1/sesiones` | `publica` | Inicia sesión (CU-52, PN-60). Cuerpo: `{identificador, contrasena}` |
| `DELETE /api/v1/sesiones/actual` | `sin_autorizacion` | Cierra la sesión de la petición (SEG-010) |
| `GET /api/v1/cuenta/seguridad` | `requiere_autorizacion` | El ingreso anterior (PN-71, RF-062) |
| `GET /api/v1/cuenta` | `requiere_autorizacion` | El nombre y el correo de la propia cuenta |
| `POST /api/v1/recuperacion` | `publica` | Pide el enlace para elegir una contraseña nueva (PN-61, RF-036). Cuerpo: `{correo}` |
| `POST /api/v1/recuperacion/contrasena` | `publica` | Elige la contraseña nueva con el enlace (PN-62). Cuerpo: `{token, contrasena}` |
| `POST /api/v1/cuenta/contrasena` | `requiere_autorizacion` | Cambia la contraseña con la sesión iniciada (PN-73, RF-065). Cuerpo: `{contrasena_actual, contrasena_nueva}` |

Código en `src/autenticacion` (`Servicio` y `Handler`; E12 `AutenticacionServicio`) y `pg.Autenticacion`.

### Iniciar sesión

- **«Identificador» genérico** (D-137 (3)). Hoy solo se acepta un correo; el nombre de usuario de los menores llega en I11 sin cambiar el contrato. Un identificador que no sea un correo se trata como una cuenta que no existe: el mismo `401`, con Argon2id contra el hash de relleno. Sin identificador o sin contraseña: `422 {"error":"validacion","campos":{...}}` con `identificador_vacio` y `contrasena_vacia`, sin contar ni calcular nada.
- **Respuesta.** `200` con `Cache-Control: no-store` y `{"estado":"activa"}`. **Una cuenta sin verificar no entra** (D-172 (3)): no tiene contraseña hasta que la elige con el enlace, así que responde `401 credenciales_invalidas` como una cuenta que no existe. Lo que la cuenta puede hacer después lo decide el `Enrutador` ruta por ruta. La entrega del token es la de completar la cuenta (`sesion.EntregaDe`): cookie `__Host-sesion` en la web; con `X-Alcanzamos-Cliente: android`, el token en el cuerpo (`{"estado":…,"token":"…"}`), y `400 solicitud_invalida` si el pedido trae `Origin` o `Sec-Fetch-Site` (D-143 (3)).
- **Token nuevo en cada inicio** (contra la fijación de sesión) y el máximo de 5 sesiones por persona de E13 §5.3: al iniciar la sexta se borra la menos reciente.
- **Límites (D-136).** 5 fallos por identificador y 20 por origen en 15 minutos (el identificador se compara en minúsculas y sin espacios). Es una espera: pasados los 15 minutos se puede intentar de nuevo. Con el límite alcanzado responde `429 {"error":"demasiados_intentos"}` **aunque la contraseña sea la correcta**, igual exista o no la cuenta, y sin calcular Argon2id. Solo cuentan los fallos, no los éxitos.
- **No revela si la cuenta existe** (CU-52 2a, RNF-014). Contraseña incorrecta, cuenta inexistente e identificador que no es un correo dan el mismo `401 {"error":"credenciales_invalidas"}` con las mismas cabeceras, y Argon2id corre **una vez** en cada caso (contra un hash de relleno que se calcula al arrancar). `TestElFalloEsIgualYArgon2idCorreUnaVezEnCadaCaso` lo prueba contando las llamadas al hasheador, sin medir tiempos de reloj.
- **Sube el hash de parámetros viejos (D-144, E12 `HasherArgon2id.NecesitaMejora`, ADR-002 §5.1).** Tras verificar la contraseña, si el hash guardado tiene memoria, iteraciones o paralelismo **menores** que los vigentes (o sal o clave más cortas), se calcula un hash nuevo con la misma contraseña, **fuera de la transacción** y con el mismo cupo de 4 operaciones de Argon2id, y se guarda en la misma transacción que la sesión y el ingreso anterior. Solo reemplaza el hash si sigue siendo el que se verificó (un cambio de contraseña en medio no se pisa). Si no se puede calcular, se registra sin correo, contraseña ni hash y se entra igual con el hash viejo. Con parámetros iguales o mayores no se toca. Pruebas: `TestNecesitaMejora` (`argon2id`), `TestIniciarSesionSubeElHashSoloSiTieneParametrosViejos` y `TestFallarAlSubirElHashNoImpideEntrar` (servicio), y contra la base `TestIniciarSesionSubeElHashDeParametrosViejos`, `TestIniciarSesionConParametrosVigentesNoReescribeElHash` y `TestLaMejoraDelHashNoPisaUnHashQueCambio`.
- **Eventos (D-136 (3), RNF-025).** Cada fallo (`401`) **y cada intento frenado** (`429`) deja `inicio_sesion_fallido`, con `cuenta` `desconocida` (no se atribuye ni cuando la cuenta existe, para que el registro tampoco la delate) y sin identificador ni origen.
- **Último ingreso (D-134).** Con la contraseña correcta, **en la misma transacción que inserta la sesión**: `credencial.ingreso_anterior = ultimo_ingreso` y `ultimo_ingreso = ahora` (la hora del `Reloj`, en UTC). En el primer ingreso `ingreso_anterior` queda `NULL`. Si la sesión no se puede guardar, el ingreso no se mueve. Solo fecha y hora, sin IP ni dispositivo (NM-03, D-123). Pruebas: `TestElIngresoAnteriorSeMueveEnLaMismaTransaccionQueLaSesion` (incluye el primer ingreso) y `TestUnInicioFallidoNoMueveElIngreso`.

### Cerrar sesión

`DELETE /api/v1/sesiones/actual` borra la fila de la sesión de la petición (revocar es borrar) y responde `204`. Siempre manda `Set-Cookie: __Host-sesion=; Max-Age=0` con los mismos atributos que la cookie de sesión (también en Android, donde no hace nada). Una segunda llamada con el mismo token ya no tiene sesión: `401 sin_sesion`.

### Seguridad de la cuenta (PN-71)

`GET /api/v1/cuenta/seguridad` responde `{"ingreso_anterior":"2026-11-02T02:40:00Z"}` (RFC 3339 en UTC) o `{"ingreso_anterior":null}`. El cliente pone en `null` «Este es tu primer ingreso.» y convierte la fecha a su zona. Es el ingreso **anterior**, nunca el de la sesión de ahora. Con la cuenta sin autorizar lo niega el `Enrutador` (`403`).

### Nombre y correo de la propia cuenta

`GET /api/v1/cuenta` responde `200 {"nombre":"Laura Ríos","correo":"laura@ejemplo.test"}` con `Cache-Control: no-store`. Nivel `requiere_autorizacion`, como las demás rutas que leen lo propio de la cuenta (`GET /api/v1/cuenta/seguridad`).

- **Solo lo de quien pide.** La persona sale de la sesión (la cookie o el `Bearer`); la ruta no lee ningún parámetro, cabecera ni cuerpo del pedido, así que nada de lo que el cliente mande cambia de quién son los datos. `nombre` es `persona.nombre` y `correo` es `perfil_adulto.correo`.
- **`correo` es `null`** si la cuenta no tiene perfil de adulto (un menor; su correo opcional de `perfil_menor` no se entrega) o si el perfil todavía no trae correo (quien pasó de menor a adulta). Hoy solo la cuenta con el correo verificado llega a esta ruta (los demás niveles responden como en cualquier otra: `403 verificacion_pendiente`); el `null` queda resuelto en el almacén para cuando entren los menores.
- **Errores.** `401 {"error":"sin_sesion"}` sin sesión o si la cuenta se borró entre la sesión y la lectura; `500 {"error":"error_interno"}` si falla la base, sin detalle en el cuerpo. Como las demás lecturas de la cuenta, no tiene límite propio; las cabeceras de seguridad son las del `Enrutador`.
- **Registro.** Ni el nombre ni el correo quedan en el registro, tampoco en un error: solo la línea de `error_interno` con el pedido y la causa técnica.
- Código en `src/cuenta/perfil.go` (`ServicioDePerfil` y `HandlerDePerfil`) y `pg.Perfiles`. Pruebas: `TestGetCuentaDaElNombreYElCorreoDeLaPersonaDeLaSesion`, `TestGetCuentaSinCorreoDaCorreoNulo`, `TestGetCuentaIgnoraLoQueVengaEnElPedido` y `TestGetCuentaSinSesionDa401YConErroresNoFiltraNada` (`test/cuenta`); con PostgreSQL, `TestLaCuentaPropiaDaElNombreYElCorreoSoloDeQuienPide`, `TestLaCuentaPropiaSinSesionOConLaCuentaBorradaDa401` y `TestLaCuentaPropiaSinCorreoVerificadoNoEntregaNada` (`test/app`) y `TestPerfilDeDaCorreoNuloSinPerfilDeAdultoOSinCorreo` (`test/pg`).

### Recuperar el acceso (PN-61 y PN-62, RF-036)

- **Pedir el enlace** (`POST /api/v1/recuperacion`, `{correo}`). **Responde siempre** `202 {"estado":"enlace_enviado"}` si el correo está bien escrito, tenga cuenta o no: mismo estado, mismas cabeceras y mismo cuerpo (CU-44 2a). Un correo vacío o sin dominio da `422 validacion` (`correo_vacio` o `correo_invalido`), que no depende de la cuenta.
  - Cuenta con el correo **verificado** (en el trabajador, ver abajo): se borran los enlaces de recuperación pendientes (pedir uno nuevo invalida los anteriores, E13 §5.4) y se guarda uno nuevo, con un token de 32 bytes (en la base solo su SHA-256) que **vence a la hora y sirve una vez**. El correo lleva `URL_PUBLICA/recuperar?t=<token>` y termina con el pie de D-143.
  - **Cuenta sin verificar: no se manda nada**, con la misma respuesta (ver «Gaps»).
  - **Fuera del pedido (D-144).** Responder distinto de prisa o despacio delataría qué correos están registrados (lo mismo que cuidó D-141), así que el pedido hace siempre el mismo trabajo y no toca la cuenta: valida el correo, cuenta los límites (por correo normalizado y por origen, exista o no la cuenta), pone el correo en una cola y responde `202` enseguida. Un trabajador (`Servicio.Iniciar`; 2 trabajadores y una cola de **100 pendientes como máximo**, `Dependencias.TrabajadoresDeRecuperacion` y `ColaDeRecuperacion`) busca la cuenta, guarda el enlace y manda el correo (sin el tope de 3 correos por hora de la verificación: la recuperación tiene su propio límite, el del pedido). Con la cola llena, el trabajo se descarta y se registra sin el correo; la respuesta es la misma. **Un correo perdido (cola llena, fallo del envío, apagado) se recupera pidiéndolo otra vez**, sin que el cliente lo note. Al apagar, el contexto del servidor detiene a los trabajadores: el trabajo en curso termina, lo que sigue en la cola se descarta (con su cuenta en el registro) y `Esperar` vuelve antes de cerrar la base. Pruebas, sin medir tiempos de reloj: `TestElPedidoDeRecuperacionNoTocaLaCuentaYRespondeIgualEnLosTresCasos` (la base y el correo no se llaman durante el pedido; mismo estado, cabeceras y cuerpo con cuenta verificada, sin verificar y sin cuenta), `TestElPedidoNoEsperaALaConsultaDeLaCuenta`, `TestLosLimitesDeLaRecuperacionNoDependenDeLaCuenta`, `TestConLaColaLlenaLaRecuperacionRespondeIgualYSeDescarta`, `TestLosTrabajadoresParanConElContexto` y, con el enrutador y PostgreSQL, `TestLaRecuperacionRespondeIgualYSaleDelPedido`.
  - Sin cuenta: no se hace nada.
  - **Cola llena:** si ya hay 100 pendientes, el pedido se descarta en silencio y responde el mismo `202`, para que no se note desde afuera (D-144). Se registra el descarte, sin el correo.
  - **Si el API se reinicia, los correos que estaban en la cola se pierden:** la cola vive en la memoria del proceso. La persona no recibe el enlace y lo pide de nuevo desde PN-61.
- **Límites.** D-136 (4): **3 pedidos por hora por correo y 20 por origen**, exista o no la cuenta; el siguiente es `429 {"error":"demasiados_intentos"}`, idéntico para todos, y un pedido frenado no cuenta. **Los correos de recuperación no cuentan en el tope de 3 correos por hora a una misma dirección de D-140 (verificación, reenvíos y aviso) ni se frenan en él (D-172 (7), A-17)**: con tres creaciones por hora con el correo de otra persona, esa persona seguiría recibiendo su enlace para recuperar el acceso. La recuperación tiene su propio contador por dirección (los 3 por hora de arriba), separado del de verificación y del del inicio de sesión.
- **Elegir la contraseña** (`POST /api/v1/recuperacion/contrasena`, `{token, contrasena}`). Primero mira el enlace, sin calcular nada: inexistente, mal formado, usado, vencido o de otro propósito (el de verificación no sirve aquí ni al revés) da `400 {"error":"enlace_invalido"}` («Ese enlace ya no sirve.»). Después aplica la política de contraseñas con el correo de la cuenta (`contrasena_personal`, D-142): si no cumple, `422 validacion` con el código en `contrasena` y **el enlace no se gasta**, así la persona corrige y vuelve a intentar.
- **Al guardar, en una sola transacción:** se marca el enlace usado (un `UPDATE` con las condiciones en el `WHERE`, atómico: de varios usos simultáneos pasa uno), se guarda el hash Argon2id nuevo y se **borran todas las sesiones de la persona**, la actual incluida (recuperar significa que la contraseña vieja pudo estar comprometida). Responde `200 {"estado":"contrasena_cambiada"}` **sin iniciar sesión** y sin cookie: el cliente va a PN-60 con «Listo, cambiaste tu contraseña.» E12 (s2, CU-44) y E14 (PN-62) dicen lo mismo: no hay inicio automático.
- Pruebas: `TestRecuperarElAccesoCierraTodasLasSesiones`, `TestElEnlaceDeRecuperacionVenceALaHora`, `TestPedirOtroEnlaceDeRecuperacionInvalidaLosPendientes`, `TestRecuperacionSoloParaCuentasVerificadas`, `TestLosEnlacesNoSeIntercambian` y `TestDosUsosSimultaneosDelEnlaceSoloPasaUno` (contra la base); las del 429 y de la política, en `test/autenticacion/contrasenas_test.go`; las de A-17 (SEG-009), `TestLaRecuperacionNoSeFrenaPorLosCorreosDeVerificacionNiDeAviso` y `TestLosCorreosDeRecuperacionNoGastanElLimiteDeVerificacionNiDeAviso`, en `test/autenticacion/recuperacion_test.go`.

### Cambiar la contraseña con la sesión iniciada (PN-73, RF-065, D-090)

`POST /api/v1/cuenta/contrasena`, `{contrasena_actual, contrasena_nueva}`, nivel `requiere_autorizacion`.

- La de ahora se verifica con Argon2id. Si no es la de la cuenta: `400 {"error":"contrasena_actual_incorrecta"}` («No pudimos confirmar tu contraseña de ahora. Escríbela de nuevo.»). **Cuenta como un fallo del mismo límite por cuenta del inicio de sesión** (D-136: 5 en 15 minutos por correo, y 20 por origen) y deja `inicio_sesion_fallido` con la cuenta (aquí quien llama ya tiene sesión, así que se atribuye). Con el límite alcanzado: `429 demasiados_intentos`, también con evento, **aunque la de ahora sea la correcta**. Los dos caminos comparten el contador, así que el cambio de contraseña no da cinco intentos más para adivinar la contraseña.
- La nueva pasa la política con el correo de la cuenta: `422 validacion` con el código en `contrasena_nueva`; sin la de ahora, `contrasena_actual: contrasena_vacia`.
- **En una transacción:** hash nuevo y se borran todas las **demás** sesiones de la persona, **menos la actual** (la de la cookie o el `Bearer` de la petición, D-090). `200 {"estado":"contrasena_cambiada"}`; el cliente vuelve a PN-71 con «Listo, cambiamos tu contraseña. Cerramos tus otras sesiones. Esta sigue abierta.»
- Pruebas: `TestCambiarLaContrasenaCierraLasOtrasSesionesYConservaLaActual` (cuatro sesiones: la de crear la cuenta y tres de inicio de sesión; cambia desde una, las demás dan `401` y la actual sigue), `TestCambiarLaContrasenaConLaActualIncorrectaNoCambiaNada`, `TestLaContrasenaActualIncorrectaCuentaComoFalloDeIngreso`.

### Códigos de error para los clientes (iniciar sesión, recuperar y cambiar la contraseña)

| Ruta | Estado | `error` | Para el cliente |
|---|---|---|---|
| `POST /api/v1/sesiones` | 401 | `credenciales_invalidas` | PN-60 «Datos que no coinciden» |
| `POST /api/v1/sesiones` | 429 | `demasiados_intentos` | PN-60 «Demasiados intentos» |
| `POST /api/v1/sesiones` | 422 | `validacion` (`identificador_vacio`, `contrasena_vacia`) | errores de campo de PN-60 |
| `POST /api/v1/sesiones` | 400 | `solicitud_invalida` | cuerpo roto, campo desconocido, o modo Android con cabeceras de navegador |
| `POST /api/v1/recuperacion` | 202 | — (`estado: enlace_enviado`) | PN-61 «Enlace enviado», tenga cuenta o no |
| `POST /api/v1/recuperacion` | 422 | `validacion` (`correo_vacio`, `correo_invalido`) | errores de campo de PN-61 |
| `POST /api/v1/recuperacion` | 429 | `demasiados_intentos` | PN-61 «Demasiados intentos» |
| `POST /api/v1/recuperacion/contrasena` | 200 | — (`estado: contrasena_cambiada`) | a PN-60 con «Listo, cambiaste tu contraseña.» |
| `POST /api/v1/recuperacion/contrasena` | 400 | `enlace_invalido` | PN-62 «Enlace vencido» («Ese enlace ya no sirve.») |
| `POST /api/v1/recuperacion/contrasena` | 422 | `validacion` (`contrasena`: `contrasena_vacia`, `contrasena_corta`, `contrasena_comun`, `contrasena_personal`) | errores de campo de PN-62 |
| `POST /api/v1/cuenta/contrasena` | 200 | — (`estado: contrasena_cambiada`) | a PN-71 con el aviso de logro |
| `POST /api/v1/cuenta/contrasena` | 400 | `contrasena_actual_incorrecta` | PN-73 «No pudimos confirmar tu contraseña de ahora…» |
| `POST /api/v1/cuenta/contrasena` | 422 | `validacion` (`contrasena_actual`: `contrasena_vacia`; `contrasena_nueva`: los de la política) | errores de campo de PN-73 |
| `POST /api/v1/cuenta/contrasena` | 429 | `demasiados_intentos` | PN-73, mismo texto de espera que PN-60 |
| las de `/api/` que piden sesión | 401 | `sin_sesion` | PN-60 «Sesión cerrada» |
| `GET /api/v1/cuenta/seguridad` | 403 | `autorizacion_pendiente` (`verificacion_pendiente` solo para un menor, hasta I11) | el cliente sigue a PN-63 |

## Autorización (US-50)

PN-63 es solo información (no llama al API). PN-64 usa estas tres rutas, todas `sin_autorizacion`: las usa la sesión de una cuenta con el correo verificado que aún no autorizó lo necesario. Código en `src/autorizacion` (`Servicio` y `Handler`) y `pg.Autorizaciones`. **El API no manda textos de interfaz:** los textos de las finalidades salen de E14-PCP 5 (`diseno/textos`) y cada app asocia el `codigo` con su texto.

| Ruta | Nivel | Qué hace |
|---|---|---|
| `GET /api/v1/autorizaciones` | `sin_autorizacion` | Las finalidades que una persona adulta puede autorizar ahora, el `modo` y la versión vigente del texto |
| `POST /api/v1/autorizaciones` | `sin_autorizacion` | Guarda la autorización (PN-64, «Autorizar y continuar»). Cuerpo: `{"finalidades":[…],"version":"1.2"}` |
| `POST /api/v1/autorizaciones/rechazo` | `sin_autorizacion` | «No autorizo»: borra la cuenta recién creada y cierra la sesión (RF-031, D-089). Una cuenta que ya autorizó algo antes no se borra por aquí |
| `PUT /api/v1/dispositivos/{dispositivo_id}/token` | `requiere_autorizacion` | Registra el token de dispositivo de los avisos con la app cerrada; exige `avisos` vigente ([Avisos con la app cerrada](#avisos-con-la-app-cerrada-el-token-de-dispositivo-us-67)) |

### Ver las finalidades

`200` con `Cache-Control: no-store`:

```json
{
  "version": { "numero": "1.2", "fecha": "2026-11-17" },
  "modo": "completo",
  "finalidades": [
    { "codigo": "cuenta_y_acceso", "tipo": "necesaria", "otorgada": false },
    { "codigo": "funciones_financieras", "tipo": "necesaria", "otorgada": false },
    { "codigo": "transmision_a_encargados", "tipo": "necesaria", "otorgada": false },
    { "codigo": "avisos", "tipo": "accesoria", "otorgada": false },
    { "codigo": "horas_de_vida", "tipo": "accesoria", "otorgada": false }
  ]
}
```

- **`modo`.** `completo`: todas las que se ofrecen, cada una con `otorgada`. `falta_una_aceptacion`: la cuenta ya autorizó algo antes y le falta alguna necesaria (nueva, o aceptada con una versión anterior del texto: bug 308); `finalidades` trae **solo las necesarias que le faltan**, con `otorgada` en falso, y nada de lo opcional (ver [Cuentas de antes del cambio](#cuentas-de-antes-del-cambio-modo-falta-una-aceptación-us-67)).
- **Por qué solo estas cinco (D-139).** La lista sale de `cuenta.ReglaDeFinalidades` (`Codigos` y `Accesorias` de la etapa adulta): las tres necesarias de la persona adulta y las accesorias activas que PN-64 le ofrece. Quedan fuera `cuenta_del_menor` (necesaria, pero se autoriza en PN-36 con la tutoría), `correo_del_menor` (es del menor, I11) y `transferencia` (inactiva, NM-06). Lo que no está en la lista no se puede autorizar: el `POST` lo rechaza.
- `otorgada` es verdadero si la persona tiene esa finalidad vigente (ni `retirada_en` ni `reemplazada_en`) otorgada por ella misma y, si es necesaria, con la versión vigente del texto o una posterior.
- `version` es el texto vigente (`autorizacion.VersionActual`). **1.2 del 2026-11-17** (SC-E21-26, D-205 y D-208): el correo sale por Zoho CPaaS y Azure queda en Estados Unidos; la 1.1 («1.1 del 2026-11-12», SC-E21-25, RF-063) sumó la aceptación expresa de la transmisión a los encargados y la 1.0 era «1.0 del 2026-10-30». En la base se guarda como «1.2 del 2026-11-17» (`autorizacion.version_del_texto`); cada app escribe la fecha en palabras con la función común (D-090): «Texto versión 1.2 del 17 de noviembre de 2026.». Cuando la versión cambia, **la persona vuelve a aceptar lo necesario** (bug 308, D-210, [abajo](#versión-nueva-del-texto-bug-308)): una necesaria guardada con un número de versión anterior no cuenta. Un `POST` con `"version":"1.0"` o `"version":"1.1"` es `409 version_desactualizada`: web y Android van con la 1.2 a la vez.

### Autorizar

Cuerpo `{"finalidades":["cuenta_y_acceso","funciones_financieras","transmision_a_encargados","avisos"],"version":"1.2"}`; un campo que no esté en el contrato da `400 solicitud_invalida`. Respuesta `200 {"estado":"autorizada"}` con `Cache-Control: no-store`.

| Código | Error | Cuándo |
|---|---|---|
| `409` | `version_desactualizada` | `version` no es la vigente (o falta). Se revisa primero. El cliente vuelve a pedir la lista y muestra el texto nuevo: es un conflicto con el estado actual, no un campo mal escrito |
| `422` | `finalidad_invalida` | un código desconocido, inactivo o que no le toca a una persona adulta |
| `422` | `faltan_necesarias` | no vienen todas las necesarias que la persona aún no tiene: la persona nueva, las tres (`cuenta_y_acceso` y `funciones_financieras` viajan juntas, en una sola casilla; `transmision_a_encargados` tiene la suya, SC-E21-25 criterio 1); la cuenta de antes del cambio, solo la que le falta. No se guarda nada. Las accesorias son libres |
| `401` | `sin_sesion` | la cuenta se borró entre el guard y la escritura |

- **Una transacción** inserta una fila de `autorizacion` por finalidad: `titular_id = otorgante_id = la persona`, `version_del_texto = "1.2 del 2026-11-17"`, `otorgada_en` = la hora del `Reloj`. Antes toma la fila de la persona (`FOR UPDATE`) para turnarse con «No autorizo».
- **A los 18 años la aceptación propia reemplaza a la del tutor (PN-54).** Si de una finalidad hay una vigente dada por otra persona (el tutor, cuando era menor), ocupa el único lugar de las vigentes por (titular, finalidad) y `ReglaDeFinalidades` solo cuenta la dada por la persona: sin más, el `POST` respondería 200 y la cuenta seguiría en `sin_autorizacion`. Dentro de la misma transacción, antes de insertar, se **retira** la del otro otorgante (`retirada_en`, sin `conservar_hasta`) y queda como historia con su fecha, versión y otorgante; no se borra y no se cambia el esquema (la unicidad de las vigentes de E13 es la correcta). `otorgada_en` es la hora del `Reloj` salvo que ya exista una fila de esa finalidad igual o posterior: entonces queda un microsegundo después (la clave `(titular, finalidad, otorgada_en)` es única). Pruebas: `TestALos18LaTransmisionPropiaReemplazaLaDelTutor` y `TestALos18LoDelTutorQuedaComoHistoria`.
- **Idempotente.** Repetir la llamada no duplica nada ni mueve la fecha: `ON CONFLICT … DO NOTHING` sobre el índice único de las vigentes (`ix_autorizacion_vigente`, que excluye las retiradas y las reemplazadas). Si se suma una accesoria, solo entra esa. Una finalidad repetida en la lista cuenta una vez.
- **La misma sesión sube de nivel, sin reautenticar.** El nivel no se guarda: `pg.Sesiones.Sujeto` calcula `Autorizada` en cada petición desde la base. No hay sesión nueva, no se rota el token y **`credencial.ingreso_anterior` no se toca**: tras autorizar, PN-71 de la misma sesión responde `{"ingreso_anterior":null}` y la persona ve «Este es tu primer ingreso.» (registro de iteraciones v0.28, Ejecución de I05, cierre de la US-49; `TestLaPersonaNuevaAutorizaYVeSuPrimerIngresoEnLaMismaSesion`).
- **Evento.** No hay un evento de seguridad nuevo: el conjunto de E17-VTE 2.1 es cerrado (`inicio_sesion_fallido`, `acceso_denegado`, `error_autorizacion`) y la alerta de producción cuenta por esos tres valores; agregar uno cambiaría `infra/azure/alertas.tf`. Un otorgamiento correcto no es un fallo ni una negación: queda en el registro común (`INFO`, solo el identificador de la petición).

### «No autorizo»

`POST /api/v1/autorizaciones/rechazo` (sin cuerpo): `204`, `Cache-Control: no-store` y la cookie `__Host-sesion` vencida (Android no tiene cookie: el token ya no sirve porque la sesión se borró). La app va a PN-60.

- **Solo la sesión de nivel exactamente `sin_autorizacion` y de una cuenta que nunca autorizó nada.** Con lo necesario ya autorizado responde `403 {"error":"ya_autorizada"}`; con **alguna autorización de antes** (vigente o retirada, como titular; la cuenta a la que le falta una aceptación nueva), `403 {"error":"cuenta_con_historial"}` (SC-E21-25, sección 5, paso 3: una cuenta con historial no lo pierde de un toque). Las dos dejan el evento `acceso_denegado` con la cuenta, no borran nada, no tocan la cookie y no cierran la sesión. Quien ya autorizó borra su cuenta por PN-69 (`POST /api/v1/cuenta/borrado`, con la contraseña, que también sirve en `sin_autorizacion`). La condición se vuelve a comprobar **dentro de la transacción** (si autorizó entre el guard y el borrado, también `403`).
- **Una transacción** borra la persona y, por `ON DELETE CASCADE`, todo lo que tenga llave a ella: `perfil_adulto`, `credencial`, `sesion` (todas, no solo la de la petición), `enlace_un_uso` (verificación y recuperación), `token_dispositivo`, `ocultamiento_categoria`, `aviso`… La prueba recorre las llaves foráneas desde el catálogo de PostgreSQL (la consulta de E13 §7), así que una tabla nueva con llave a la persona entra sola, y comprueba que no queda ninguna fila.
- **`autorizacion` es la excepción de E13 §7 y D-135.** No tiene llave a la persona, así que no se borra en cascada: las que hubiera quedan conservadas hasta `conservar_hasta` (3 años, plazo provisional, `cuenta.AniosDeLaPruebaDeAutorizacion`) como prueba mínima, sin datos de contacto: las vigentes, retiradas (`retirada_en`); las reemplazadas por una versión nueva (bug 308), sin retirar, solo con el plazo (`retirada_en` sigue nulo y `reemplazada_en` no cambia). Es el mismo criterio de `BorrarSinConfirmar` y de PN-69. Desde la US-67 una cuenta con alguna fila no llega a este borrado, así que aquí no hay ninguna; el `UPDATE` queda como defensa.
- Después, el correo y la contraseña ya no sirven (`401 credenciales_invalidas`) y la persona puede empezar de nuevo.

### Versión nueva del texto (bug 308)

`autorizacion.VersionActual` promete que, cuando sale un texto nuevo, la persona vuelve a autorizar lo que cambió. La regla vive solo en el API (las apps no comparan versiones):

- **Qué cuenta.** `autorizacion.CuentaComoOtorgada(finalidad, version)`: una finalidad **necesaria** guardada con un número de versión anterior al de `VersionActual` no cuenta como otorgada; una **opcional** (`avisos`, `horas_de_vida`) cuenta con la versión con que se aceptó, así que no se vuelve obligatoria. `VersionAnterior` compara solo el número, por partes y como enteros (1.10 es posterior a 1.9); la fecha no cuenta. La misma función la usan el servicio (`GET` y `POST /api/v1/autorizaciones`, y «No autorizo») y `pg.Sesiones.Sujeto` (el guard que decide `sin_autorizacion` en todas las rutas), de modo que lo «completo» se decide igual en los dos sitios. El efecto vale en las tres etapas: la necesaria de un menor que dio su tutor también se pide de nuevo cuando cambia la versión (cuando exista el flujo del tutor, tendrá que ofrecerlo).
- **`GET`.** La cuenta que aceptó la 1.1 recibe `falta_una_aceptacion` con las necesarias que cambiaron (con `otorgada` en falso, sin las opcionales) y `Sujeto.Autorizada = false`: solo quedan abiertas las rutas `sin_autorizacion` (cerrar sesión, las de PN-64 —`GET` y `POST /api/v1/autorizaciones` y el rechazo—, `GET /api/v1/cuenta/datos` y `GET` y `POST /api/v1/cuenta/borrado`); toda otra ruta es `403 autorizacion_pendiente`. «No autorizo» le responde `403 cuenta_con_historial` y no borra nada.
- **`POST`.** Con la versión vigente y las necesarias que faltan o cambiaron guarda la aceptación nueva. La de antes **no se borra ni se retira**: la fila queda con `reemplazada_en` (migración `0007`) y todo lo demás igual; la persona no retiró nada y `retirada_en` sigue siendo solo del retiro y del borrado de la cuenta. Es una transacción, bajo el bloqueo de la persona: se pone `reemplazada_en` solo en las necesarias propias vigentes de versión anterior y después se inserta. Resultado: dos filas por necesaria (la de la 1.1 reemplazada y la de la 1.2 vigente), el modo vuelve a `completo` y repetir la llamada no suma filas.
- **Una vigente es la que no está retirada ni reemplazada** (`retirada_en IS NULL AND reemplazada_en IS NULL`): `Vigentes`, `Retirar`, el registro de tokens de `avisos` y `pg.Sesiones.Sujeto` lo usan, y el índice único `ix_autorizacion_vigente` lo exige (una vigente por titular y finalidad). Al borrar la cuenta (borrado, purga de la cuenta sin confirmar y el `UPDATE` de defensa de «No autorizo»), las vigentes quedan retiradas y con `conservar_hasta`, y las reemplazadas **no se retiran**: solo reciben `conservar_hasta`, para que no se queden sin plazo de conservación (E13 §7). La condición de «vigente» está escrita una sola vez en `pg.condicionVigente` (también en el `ON CONFLICT`) y `TestLaCondicionDeVigenteSoloExisteEnSuConstante` impide copias. **Limitación de hoy:** el menor cuyo tutor aceptó las necesarias con la versión anterior queda `sin_autorizacion` con la versión nueva y todavía no hay flujo para que el tutor acepte de nuevo (`TestLimitacionDeHoyElMenorConLaAceptacionDelTutorDeLa11QuedaSinAutorizacion`). «Descargar mis datos» no lista aceptaciones.
- **Cuentas de prueba.** Las de antes de la 1.2 quedan en `falta_una_aceptacion` hasta que acepten; las que se creen de nuevo con la 1.2 no notan nada.
- **Pruebas** (de caja negra por HTTP, web y Android): `TestCuandoLaVersionPasaALa12LaCuentaDeLa11QuedaEnFaltaUnaAceptacion`, `TestAceptarLa12DejaLaDeLa11ReemplazadaYLaNuevaVigente`, `TestSoloSeReemplazaLaNecesariaConVersionAnterior`, `TestLasOpcionalesNoSeVuelvenObligatoriasConLaVersionNueva`; la unidad (`TestVersionAnterior`, `TestCuentaComoOtorgada`) y `TestSujetoNoCuentaLaNecesariaDeUnaVersionAnterior` en `test/pg`.

### Cuentas de antes del cambio: modo «falta una aceptación» (US-67)

Las cuentas creadas antes de `transmision_a_encargados` (todas de prueba hoy, SC-E21-25 sección 5) **no están rotas**: el API las reconoce solo, sin migración de datos. (Desde el bug 308, las necesarias que tengan una versión anterior a la vigente tampoco cuentan: ver [arriba](#versión-nueva-del-texto-bug-308).)

- **Nivel.** `ReglaDeFinalidades` suma la finalidad y `pg.Sesiones.Sujeto` deja `Autorizada = false` a la cuenta que no la tiene. Queda en `sin_autorizacion`: solo cierra sesión y usa las rutas de PN-64, más la hoja de «No autorizo» (descargar los datos y borrar la cuenta); toda otra ruta es `403 autorizacion_pendiente`. No se borra ni se cambia ningún dato.
- **`GET /api/v1/autorizaciones`** trae `"modo":"falta_una_aceptacion"` y solo las necesarias que le faltan, con `otorgada` en falso. Para la cuenta de antes del cambio que ya tiene las otras necesarias con la **versión vigente**, es solo `transmision_a_encargados`; si esas otras tienen una versión anterior (las cuentas de prueba de la 1.0 y la 1.1 descritas aquí), también faltan y vienen las tres (bug 308). El modo exige las dos cosas: faltante alguna necesaria **y** alguna autorización de antes como titular (la misma condición de la tarea diaria y de «No autorizo»). La persona nueva, sin historial, ve la lista completa. La cuenta ya completa, también.
- **`POST /api/v1/autorizaciones`** con `{"finalidades":["transmision_a_encargados"],"version":"1.2"}` vale **solo cuando las otras necesarias ya están con la versión vigente**; entonces guarda solo esa fila (versión «1.2 del 2026-11-17», otorgante la persona). Lo de antes no se repite ni se duplica (RF-063) y la misma sesión llega a Inicio con todos sus datos. Sin ella, `422 faltan_necesarias` y no se guarda nada; con las otras necesarias en una versión anterior, también hay que mandarlas (todas las que falten, `422 faltan_necesarias` si no) y la aceptación de antes queda `reemplazada_en`, como se explica arriba.
- **«No autorizo» no borra sin preguntar.** `POST /api/v1/autorizaciones/rechazo` responde `403 cuenta_con_historial` (ver arriba). La app abre la hoja de PN-54 (D-102): `GET /api/v1/cuenta/datos` y `POST /api/v1/cuenta/borrado` con la contraseña, ya en `sin_autorizacion`.
- **Pruebas:** `TestLaCuentaDeAntesDelCambioEntraAlModoLimitadoYAlAceptarRecuperaTodo`, `TestLaCuentaDeAntesDescargaYBorraDesdeLaHojaDeNoAutorizo`, `TestRechazarConUnaAutorizacionParcialNoBorraLaCuenta`, `TestOtorgarQueFallaDespuesDeReemplazarNoDejaNadaReemplazado` (si `Otorgar` falla después de reemplazar, la tabla queda idéntica), `TestBorrarConservaLaReemplazadaConPlazoYSinRetirarla`, `TestLaPurgaConservaLaReemplazadaConPlazoYSinRetirarla` y `TestRechazarConUnaReemplazadaNoBorraNiTocaNada` y los de `ReglaDeFinalidades` en las tres etapas.
- **Pendiente para las historias de las pantallas.** El API ya aplica la regla en las tres etapas (adulto, menor otorgada por el tutor, y a los 18 años otorgada por la persona; `TestCumple` y `TestFaltantes`), pero **el endpoint que crea la cuenta de un menor (PN-36, I11) y el que registra el primer ingreso a los 18 años (PN-54, I12) no existen todavía**: esas historias deben otorgar `transmision_a_encargados` con `titular_id` = el menor y `otorgante_id` = el tutor (o la persona a los 18), y exigirla antes de crear la cuenta (criterios 4 y 5 de SC-E21-25).

### Avisos con la app cerrada: el token de dispositivo (US-67)

El registro del token (E12 `AvisosServicio.RegistrarTokenDeDispositivo`, CU-21, NM-17) vive en `src/autorizacion/tokens.go` y `pg.Tokens`, junto a la autorización de la que depende. Los adaptadores de FCM y Web Push y el envío son otra historia (Boards 302); hoy no hay envío, así que lo que se prueba es lo que ese adaptador leerá: las filas de `token_dispositivo`.

`PUT /api/v1/dispositivos/{dispositivo_id}/token` (`requiere_autorizacion`), cuerpo `{"token":"…"}`; `dispositivo_id` es el identificador aleatorio que la app genera al instalarse (1 a 64 caracteres) y `token` el de FCM o la suscripción de Web Push (1 a 2048). La app lo manda al abrirse, como mucho una vez al día. Es idempotente.

| Código | Respuesta | Cuándo |
|---|---|---|
| `204` | sin cuerpo | guardado o confirmado (`ultimo_uso_en`) |
| `403` | `avisos_no_autorizados` | la persona no tiene `avisos` vigente: no se guarda nada y queda el evento `acceso_denegado` (condición (a), SC-E21-25 criterio 10) |
| `400` | `solicitud_invalida` | dispositivo o token fuera de la longitud o del formato de abajo, o un campo que no está en el contrato. No se guarda nada |
| `401` | `sin_sesion` | la cuenta ya no existe |

- **Formato (además de la longitud).** `dispositivo_id`: `[A-Za-z0-9._-]`, de 1 a 64 (el identificador aleatorio que la app genera al instalarse: UUID o base64url); un blanco, `/`, un carácter de control o uno fuera de ASCII es `400`. `token`: ASCII imprimible **sin espacio** (`0x21` a `0x7E`), de 1 a 2048; sin NUL ni otros caracteres de control (la base rechaza el NUL: antes era un `500`), sin blancos al principio, al final ni en medio, y sin letras fuera de ASCII. Cubre el token de FCM (`[A-Za-z0-9_:-]`) y la suscripción de Web Push, que la web debe mandar como **JSON compacto** (`JSON.stringify(suscripcion)`, sin blancos: la URL del servicio de push y las claves en base64url son ASCII). Si un servicio de push pusiera blancos o letras no ASCII en lo que entrega, la regla se ensancha en `src/autorizacion/tokens.go` y aquí. Pruebas: `TestElTokenYElDispositivoInvalidosSeRechazanSinGuardarNada` y `TestElTokenYElDispositivoValidosSeGuardan`.
- **Una transacción** toma la fila de la persona (`FOR UPDATE`), comprueba `avisos` vigente, borra el mismo token si estaba en otro dispositivo o persona (E13: un token, un dispositivo) y lo guarda o lo reemplaza. El retiro de `avisos` toma el mismo bloqueo: un registro y un retiro a la vez nunca dejan un token sin autorización (`TestRegistrarElTokenYRetirarLosAvisosAlMismoTiempoQuedanCoherentes`).
- **Retirar `avisos` borra los tokens (condición (c), criterio 12).** `autorizacion.Servicio.Retirar(ctx, persona, finalidad)` retira una accesoria (`avisos` u `horas_de_vida`; una necesaria no se retira, se borra la cuenta) y, si es `avisos`, borra en **la misma transacción** todas las filas de `token_dispositivo` de la persona, de todos sus dispositivos; la fila de `autorizacion` queda con `retirada_en` y sin `conservar_hasta` (la cuenta existe). Si el borrado falla, el retiro se deshace. **Todavía no hay ruta HTTP de retiro:** la pone la historia que construya PN-67, sobre `Servicio.Retirar` (para la cuenta de un menor, el tutor retira con `titular` = el menor, I11).
- Ni el token ni el dispositivo van al registro.
- **Lo que no está aquí:** que el adaptador no reciba nada tras el retiro y que por FCM y Web Push solo salgan el token y el texto fijo «Tienes un aviso en Alcanzamos.» con un `aviso_id` aleatorio (criterios 10, 11 y 12, partes del adaptador) son del ítem 302. También `BorrarTokensSinUso` (180 días) y borrar el token al cerrar sesión a propósito (NM-17, D-085).

### «Nada se guarda antes de autorizar» (RF-031, Ley 1581)

Las rutas por debajo de `requiere_autorizacion` son solo las del ingreso (crear la cuenta y verificar el correo, entrar, recuperar el acceso, cerrar sesión, las tres de arriba y, desde la US-67, descargar los datos y borrar la cuenta, que solo leen o borran); hoy la única que escribe datos de la persona más allá de eso, el cambio de contraseña (PN-73), exige autorización, igual que PN-71. `TestSoloLasRutasDelIngresoNoExigenAutorizacion` (`test/app`) falla si aparece una ruta nueva por debajo de `requiere_autorizacion` que no esté en esa lista a propósito. `TestSinAutorizarLasRutasProtegidasDan403YAutorizandoPasan` prueba `403 autorizacion_pendiente` sin autorizar y que, al autorizar en la misma sesión, pasan.

## Registro de movimientos (US-51)

El formulario de registro (E14-PPN 3.1) y PN-03 usan estas tres rutas, todas `requiere_autorizacion`: sin autorizar dan `403 autorizacion_pendiente` (las dos primeras escriben y leen datos financieros de la persona; la tercera no toca datos, pero solo la usa quien ya puede registrar). Código en `src/registro` (`Servicio` y `Handler`), `src/fechas` (las fechas de una repetición, E15 5.2) y `pg.Movimientos`. **El API no manda textos de interfaz:** manda ids, claves del catálogo y códigos de error, y cada app pone el texto de E14 (`diseno/textos`). Alcance de D-164: solo «Efectivo» y «Transferencia» (sin «Tarjeta» ni «Cuotas»), «Solo mío» (`hogar_id` nulo) y sin lenguaje natural.

| Ruta | Nivel | Qué hace |
|---|---|---|
| `GET /api/v1/categorias` | `requiere_autorizacion` | Las categorías visibles de la persona, por tipo |
| `POST /api/v1/movimientos` | `requiere_autorizacion` | Guarda un gasto o un ingreso, con o sin repetición |
| `GET /api/v1/repeticiones/proximas` | `requiere_autorizacion` | Las próximas fechas de una repetición, antes de guardarla (PN-03) |

### Categorías

`200` con `Cache-Control: no-store`:

```json
{
  "gasto": [{ "id": 1, "nombre": "Alimentación", "general": false }, …, { "id": 16, "nombre": "Otros gastos", "general": true }, { "id": 26, "nombre": "Ayuda a la familia", "general": false }],
  "ingreso": [{ "id": 17, "nombre": "Salario", "general": false }, …, { "id": 25, "nombre": "Otros ingresos", "general": true }]
}
```

- **`id` es lo que las apps usan** (es estable entre ambientes, `0002_catalogo.sql`) para elegir el texto y el ícono de E14; `nombre` es la clave del catálogo de E09 (`ClaveDeCategoria` de E12: nombre y tipo), no el texto de la pantalla. Los nombres están en español en la base porque el catálogo es dato de E09, pero la fuente de los textos de interfaz es `diseno/textos/es.json` (E17-ECO 4.13, D-160): una app que mostrara `nombre` directamente duplicaría esa fuente.
- Una persona adulta ve todas menos las que ocultó (`ocultamiento_categoria`, RN-011: las generales nunca se ocultan). Una persona menor ve solo las `apta_para_menores`. Ordenadas por `id`. `general` marca «Otros gastos» y «Otros ingresos», la categoría de reserva (RF-005).

### Guardar un movimiento

Cuerpo (un campo que no esté en el contrato, como `persona_id` o `hogar_id`, da `400 solicitud_invalida`: la dueña de la fila es siempre la persona de la sesión):

```json
{
  "tipo": "gasto",
  "monto_centavos": 65000000,
  "fecha": "2026-08-15",
  "categoria_id": 4,
  "medio": "transferencia",
  "descripcion": "Arriendo",
  "repeticion": { "periodicidad": "mensual" },
  "clave_idempotencia": "0192f3c4-aaaa-4000-8000-000000000001"
}
```

`descripcion`, `repeticion` y `clave_idempotencia` son opcionales. `periodicidad`: `semanal`, `quincenal`, `mensual`, `semestral` o `anual` (D-084). Respuesta `201` con `Cache-Control: no-store`; las fechas van como `AAAA-MM-DD`:

```json
{ "movimiento_id": "…", "recurrente_id": "…", "proximas": ["2026-11-15", "2026-12-15", "2027-01-15"], "pendientes": [] }
```

| Campo | Cuándo |
|---|---|
| `movimiento_id` | El `movimiento` guardado; `null` si solo se guardó la repetición (fecha futura) |
| `recurrente_id` | El `movimiento_recurrente`; `null` si no se repite |
| `proximas` | Hasta tres fechas programadas **posteriores a hoy** (PN-03, «Próximas fechas desde Hoy»); `[]` sin repetición |
| `pendientes` | Fechas de la repetición que ya llegaron y están por confirmar (`FechasPendientes` de E15 5.2, con `f ≤ hoy`); `[]` sin repetición |

**Reglas.**

- **Montos en centavos, enteros (D-082, EXA-001).** `monto_centavos` es un entero de `int64` mayor que cero; el API nunca usa `float64` para dinero (se lee como texto del JSON y se convierte con `strconv.ParseInt`). `12345678901` es $123.456.789,01 y vuelve igual.
- **«Hoy» es el de Colombia** (UTC−5 fijo, sin horario de verano), calculado con el `Reloj` (`fechas.HoyEnColombia`).
- **`clave_idempotencia` (UUID opcional): guardar dos veces el mismo borrador no duplica (D-228).** Es el `id_borrador` de la confirmación del chat (el API lo genera, el borrador vive en el teléfono y no se guarda nada en el servidor). La clave es de **la persona de la sesión** y de **un solo contenido**:
  - **Misma persona, misma clave y el mismo contenido:** el **mismo `201` y el mismo formato**, con los ids de lo que ya estaba, sin error y sin una segunda fila. Las `proximas` y las `pendientes` de una repetición se calculan otra vez, con la repetición guardada y el día de hoy.
  - **Misma persona, misma clave y otro contenido:** `409 clave_idempotencia_reutilizada`; no se guarda nada y lo guardado no cambia (el borrador que la persona corrige en la web se guarda con una clave nueva).
  - **Otra persona con la misma clave** guarda lo suyo: nunca recibe ni toca lo ajeno (la restricción única de E13 es por persona, `uq_movimiento_persona_clave_idempotencia` y `uq_movimiento_recurrente_persona_clave_idempotencia`, migración `0010`).
  - **Qué es «el mismo contenido».** Se compara el pedido ya validado y normalizado (`registro.Guardado`: la descripción recortada y nula si queda vacía, el monto en centavos, la fecha como día) contra lo guardado con la clave, en `contenidoIgual` (`src/pg/movimientos.go`):
    - *Sin repetición:* hay un movimiento con la clave, sin repetición con la clave y sin enlace a una repetición, y son iguales `tipo`, `monto_centavos`, `fecha`, `categoria_id`, `medio` y `descripcion` (omitida, vacía o con solo blancos es lo mismo: sin descripción).
    - *Con repetición:* hay una repetición con la clave y la misma `periodicidad`, y son iguales `tipo`, `monto_centavos` (el monto habitual), `categoria_id`, `medio` y el inicio (`fecha`). Si hay movimiento, es el de esa fecha, enlazado a esa repetición, con los mismos `tipo`, `monto_centavos`, `fecha`, `categoria_id`, `medio` y `descripcion`. Sin movimiento también es el mismo guardado: una repetición con fecha futura repetida cuando esa fecha ya llegó sigue siendo solo la repetición, y una repetición a la que ya le borraron el movimiento sigue siendo la misma. Lo que se guardó manda.
    - *Lo que no se compara:* la clave en mayúscula o minúscula (se guarda en minúscula) y la descripción de una repetición con fecha futura (la repetición no guarda descripción; no hay con qué compararla). Un movimiento ya corregido con `PUT` ya no es el contenido del borrador: repetir el borrador da `409`.
    - *Otro contenido* es cualquier diferencia de esos campos, un movimiento solo contra una repetición (con o sin movimiento) o al revés, o con otra periodicidad.
  - **Dónde queda la clave:** en cada fila que se crea: en `movimiento`, en `movimiento_recurrente` o en las dos (una repetición con fecha futura no crea movimiento, así que la clave queda solo en la repetición).
  - **Carreras.** Antes de buscar la clave el guardado toma el **candado consultivo de la transacción** `pg_advisory_xact_lock(hashtextextended(persona || '|' || clave, 0))`: dos guardados de la misma persona con la misma clave se hacen uno detrás del otro, también entre las dos tablas (un movimiento solo y una repetición futura no comparten ninguna restricción única). Con el candado, el segundo ve lo que guardó el primero: mismo contenido, `201` con lo guardado; otro contenido, `409`. Siempre queda **un solo objeto** por persona y clave. Los `INSERT … ON CONFLICT (persona_id, clave_idempotencia) DO NOTHING` siguen como red de la restricción única: si uno no devuelve fila, se descarta la transacción entera (no queda una repetición sola) y se compara con lo que guardó el otro; si ese guardado desapareció antes de leerlo, `409 conflicto_concurrente`, que se puede reintentar.
  - **La búsqueda va antes de revisar la categoría:** repetir un guardado cuya categoría la persona ocultó después sigue dando `201`; uno nuevo con esa categoría sigue dando `422`.
  - **Borrar y volver a guardar crea otro (decisión del dueño).** Borrar el movimiento borra su clave: repetir el mismo guardado después crea un movimiento nuevo. La clave solo protege el doble toque y el reintento mientras lo guardado sigue ahí. Con repetición, la clave sigue en la repetición mientras exista.
  - **El UUID de ceros** (`00000000-0000-0000-0000-000000000000`) no es una clave: `422 clave_idempotencia_invalida`.
  - Sin la clave, cada guardado crea su movimiento, como antes.
- **Sin repetición:** una fila de `movimiento` con la fecha escrita, también si todavía no llegó (RF-057: «Regalos de Navidad» del 20 de diciembre, E14-PPN 9). No queda nada pendiente: D-091 es solo de los recurrentes.
- **Con repetición y fecha de hoy o pasada (D-164):** en una transacción, un `movimiento_recurrente` (`inicio` = `fecha`, `monto_habitual` = el monto, `creado_en` = ahora) y el `movimiento` de esa fecha, enlazado con `recurrente_id` y `fecha_programada = fecha` (su fecha confirmada).
- **Con repetición y fecha futura:** solo el `movimiento_recurrente`; esa fecha queda pendiente y aparece en `proximas`. **Nunca se guarda un movimiento con fecha futura.**
- **Las fechas intermedias son historia (E15 5.2, D-164 «E15 como está»).** `pendientes` solo trae fechas desde el día en que se creó la repetición (`f ≥ máx(inicio, creado_en)`), sin confirmadas ni omitidas. El arriendo del 15 de agosto, mensual, escrito el 26 de octubre de 2026, guarda el movimiento del 15 de agosto; el 15 de septiembre y el 15 de octubre **no** quedan pendientes (`pendientes: []`) y `proximas` es el 15 de noviembre, el 15 de diciembre y el 15 de enero de 2027. Una fecha programada de hoy que no es la escrita sí queda pendiente (el lunes 19 de octubre, semanal, escrito el lunes 26: `pendientes: ["2026-10-26"]`).
- **Fechas de la repetición (`src/fechas`, código puro):** semanal cada 7 días desde `inicio`; quincenal `base` y `base + 15` (con `base` el día de `inicio`, menos 15 si pasa de 15); mensual el día de `inicio`; semestral solo si `(mes − mes de inicio) mod 6 = 0`; anual solo en el mes de `inicio`. Un día que no existe en el mes (el 31, el 30 de febrero) cae el último día. Las pruebas son los casos FP-01 a FP-16 de E15.
- `medio` es `efectivo` o `transferencia`; `tarjeta` da `422 medio_invalido` (D-164; llega con las tarjetas en I07). `descripcion` admite hasta 280 caracteres (no bytes); se recorta y, vacía, no se guarda. La fecha no puede ser anterior al año 1900.

**Errores.** `422 {"error":"datos_invalidos","campos":{"<campo>":"<código>"}}` con **todos** los campos inválidos a la vez (E14-PPN 3.1 los muestra juntos); no se guarda nada. `400 solicitud_invalida` si el cuerpo no es JSON, un campo trae un tipo que no es el suyo o sobra un campo. `409 clave_idempotencia_reutilizada` si la misma persona ya guardó esa `clave_idempotencia` con otro contenido (ver arriba); `409 conflicto_concurrente` (reintentable) en la carrera que se describe arriba.

| Campo | Códigos |
|---|---|
| `tipo` | `tipo_requerido` («Falta elegir si es un gasto o un ingreso.»), `tipo_invalido` |
| `monto_centavos` | `monto_requerido` («Falta el monto.»), `monto_no_positivo` (cero o negativo: «El monto debe ser mayor que $0.»), `monto_invalido` (no es un entero que quepa en `int64`: decimal, texto, notación científica) |
| `fecha` | `fecha_requerida` («Falta la fecha.»), `fecha_invalida` (no es `AAAA-MM-DD` ni una fecha real) |
| `categoria_id` | `categoria_requerida`, `categoria_invalida` (no existe, es del otro tipo —la llave `(categoria_id, tipo)` de E13 lo hace cumplir, también para la repetición— o la persona no la ve: el POST aplica la misma regla que `GET /api/v1/categorias`, así que una persona menor no guarda en «Bebidas alcohólicas y tabaco» (E09) y nadie guarda en una categoría que ocultó; no se guarda nada, tampoco la repetición) |
| `medio` | `medio_requerido` («Falta elegir el medio de pago.»), `medio_invalido` (incluye `tarjeta`) |
| `descripcion` | `descripcion_larga` |
| `repeticion` | `periodicidad_requerida` («Falta elegir cada cuánto se repite.»), `periodicidad_invalida` |
| `clave_idempotencia` | `clave_idempotencia_invalida` (no es un UUID: se acepta en mayúscula o minúscula y se guarda en minúscula; ni vacía, ni con llaves, ni sin guiones, ni con `urn:uuid:`, ni el UUID de ceros). Un valor que no es texto da `400 solicitud_invalida` |

Pruebas de la clave de idempotencia: `test/registro/clave_idempotencia_test.go` (validación, la misma respuesta al repetir, otro contenido `409` campo por campo, las fechas de una repetición recalculadas, la clave de ceros y el `409` reintentable), `test/registro/clave_idempotencia_integracion_test.go` (de punta a punta en web y Android: el `id_borrador` de una confirmación del chat guardado dos veces deja un movimiento, otra persona con la misma clave, repeticiones pasadas y futuras, y ocho pedidos simultáneos con la misma clave en seis rondas, y pedidos simultáneos de contenidos distintos entre las dos tablas, que dejan un solo objeto: un `201` y los demás `409`, o el mismo `201`; también el otro contenido campo por campo en la base, la repetición futura repetida cuando su fecha ya llegó, y borrar y guardar otra vez), `test/pg/clave_idempotencia_integracion_test.go` (el repositorio: el candado de la clave antes de buscarla, qué es «el mismo contenido» campo por campo, la carrera con otra transacción sin confirmar, confirmada o deshecha, y los fallos de la base) y `test/bd/clave_idempotencia_integracion_test.go` (la migración `0010` y la restricción única por persona).

Pruebas: `test/fechas` (E15 5.2), `test/registro/handler_test.go` (contrato y validación con un repositorio falso) y `test/registro/integracion_test.go` (de punta a punta contra PostgreSQL, en web con cookie y en Android con Bearer, incluido el caso del arriendo).

### Próximas fechas de una repetición

`GET /api/v1/repeticiones/proximas?periodicidad=mensual&inicio=2026-08-15` calcula las fechas de «Próximas fechas desde Hoy» de PN-03 **antes de guardar** (D-165): el cliente no lleva reglas de negocio (E17-ECO 4.7), llama al API y muestra lo que recibe. No lee ni escribe en la base. `200` con `Cache-Control: no-store`, hasta tres fechas `AAAA-MM-DD` **posteriores a hoy** (el de Colombia, del `Reloj`), con `fechas.Proximas` y las mismas tres (`ProximasQueSeMuestran`) que `proximas` del POST:

```json
{ "proximas": ["2026-11-15", "2026-12-15", "2027-01-15"] }
```

Es el arriendo del 15 de agosto, mensual, a 26 de octubre de 2026; con `inicio=2026-11-01` salen el 1 de noviembre, el 1 de diciembre y el 1 de enero de 2027 (un inicio futuro cuenta como primera fecha). `periodicidad` es una de las cinco de D-084 y `inicio` no puede ser anterior al año 1900: las mismas reglas y códigos del POST. Si falla alguno, `422 {"error":"datos_invalidos","campos":{…}}` con todos a la vez:

| Campo | Códigos |
|---|---|
| `periodicidad` | `periodicidad_requerida` (falta o vacía), `periodicidad_invalida` |
| `inicio` | `fecha_requerida`, `fecha_invalida` |

Pruebas: `test/registro/handler_test.go` (arriendo, inicio futuro, casos de E15 por periodicidad, cada código) y `test/registro/integracion_test.go` (401, 403, 200 con cookie y con Bearer).

## Movimientos: lista, detalle, corregir y borrar (US-52)

PN-01 (lista y filtros) y PN-02 (detalle, corregir y borrar) usan estas cuatro rutas, todas `requiere_autorizacion` (sin autorizar, `403 autorizacion_pendiente` antes de leer o tocar nada; sin sesión, `401`), iguales en web (cookie) y Android (Bearer). Código en `src/registro` (`movimientos.go`, `Handler`) y `pg.Movimientos` (`movimientos_consulta.go`). Como el resto del registro, **el API no manda textos**: ids, claves y códigos. Solo ve y toca lo suyo: toda consulta lleva `persona_id` de la sesión, y un id ajeno, inexistente o mal formado da el mismo `404 {"error":"no_encontrado"}` (sin revelar que existe).

| Ruta | Qué hace |
|---|---|
| `GET /api/v1/movimientos?periodo=AAAA-MM&categoria=<id>` | Los movimientos del mes de la persona y lo que necesitan los filtros de PN-01 |
| `GET /api/v1/movimientos/{id}` | El detalle de PN-02 |
| `PUT /api/v1/movimientos/{id}` | Corregir (PN-02 «Corregir»); un aporte o un retiro, `409` (D-170) |
| `DELETE /api/v1/movimientos/{id}` | Borrar (PN-02, hoja «Borrar»): `204`; un aporte o un retiro, `409` (D-170) |

### Lista

`periodo` es opcional (por defecto el mes de hoy en Colombia, no el del servidor) y `categoria` también. `200` con `Cache-Control: no-store`; `422 {"error":"datos_invalidos","campos":{…}}` con `periodo` (`periodo_invalido`: no es `AAAA-MM`, o antes de 1900) y `categoria` (`categoria_invalida`: no es un entero entre 1 y 32767), a la vez. Una categoría sin movimientos o que la persona ocultó no es un error: la lista sale vacía o con sus filas.

```json
{
  "periodo_actual": "2026-11",
  "periodo": "2026-11",
  "categoria_id": 1,
  "resumen": { "movimientos": 2, "total_centavos": 12000000 },
  "meses": ["2026-12", "2026-11", "2026-10", "2026-09"],
  "categorias": [{ "categoria_id": 1, "movimientos": 2, "oculta": false }, { "categoria_id": 4, "movimientos": 2, "oculta": false }, { "categoria_id": 3, "movimientos": 1, "oculta": true }],
  "movimientos": [
    { "id": "…", "tipo": "gasto", "monto_centavos": 4500000, "fecha": "2026-11-01", "categoria_id": 1, "medio": "efectivo", "descripcion": "Mercado",
      "compartido": false, "meta": null, "sentido": null, "recurrente": null }
  ]
}
```

| Campo | Qué es (E14-PRR PN-01) |
|---|---|
| `periodo_actual` | El mes de hoy: el que llega seleccionado y el que el cliente usa para «Noviembre» y «Octubre» (el anterior) |
| `meses` | Los meses con al menos un movimiento de la persona, del más reciente al más antiguo, **sin importar la categoría elegida**: es la lista de «Otro mes». Los de fecha futura cuentan (un gasto sin repetición se guarda con su fecha, RF-057) |
| `categorias` | Las categorías con movimientos en `periodo`, de más a menos movimientos (y por `id` si empatan), **sin importar la categoría elegida**. Las primeras tres son los chips; la lista completa es «Ver todas» e **incluye las ocultas** (`oculta: true`, `ocultamiento_categoria`), para que ningún movimiento quede sin poder filtrarse (RN-011). Un aporte no tiene categoría y no cuenta aquí: se ve con «Todas» |
| `resumen` | `movimientos` es la cantidad de filas de la lista. `total_centavos` es la suma **exacta** de sus montos (se calcula con enteros grandes, sin `float64`, y no desborda `int64`), y solo viene con una categoría elegida; sin ella es `null`, porque mezclaría gastos, ingresos y aportes |
| `movimientos` | Del más reciente al más antiguo: `fecha` descendente y, con la misma fecha, el que se registró después primero (`creado_en` descendente). `[]` si no hay |

Cada movimiento (también el de `GET /api/v1/movimientos/{id}`):

| Campo | Qué es |
|---|---|
| `id`, `tipo` | `tipo` es `gasto`, `ingreso` o `aporte` |
| `monto_centavos`, `fecha` | Entero de centavos (D-082) y `AAAA-MM-DD` |
| `categoria_id` | `null` en un aporte |
| `medio`, `descripcion` | `efectivo` o `transferencia` (D-164); `descripcion` puede ser `null` |
| `compartido` | `true` si `hogar_id` no es nulo: la marca «Compartido con el hogar» (NM-05, SEG-002, NC-E16-40) |
| `meta` | Solo en un aporte: `{"id":"…","nombre":"Arriendo de enero"}`. La fila de PN-01 muestra este nombre en lugar de la categoría (E14-PRR 2.2, fila 7). Con `sentido` (`entrada` o `salida`, un retiro) |
| `recurrente` | Solo si es una fecha confirmada de una repetición: `{"recurrente_id":"…","fecha_programada":"2026-10-26","periodicidad":"quincenal","vuelve_a_pendiente":true}`. Con él la app muestra la fila «Se repite», quita «Fecha» de «Corregir» y, solo si `vuelve_a_pendiente` es `true`, agrega «Esta fecha volverá a quedar por confirmar.» a la hoja de borrar (D-169). Sin `recurrente` no hay `vuelve_a_pendiente` |

**Contexto.** Esta versión lista lo propio (`persona_id` de la sesión), que incluye lo que la persona compartió con su hogar, con `compartido: true` («Mis finanzas»). La vista de un hogar, con lo compartido de todas las personas y «Registrado por», llega con los hogares. Los aportes y los retiros de una meta se listan y se ven en el detalle, pero **no se corrigen ni se borran** (D-170, ver «Aportes y retiros» más abajo); todavía no hay cómo crearlos (llegan con las metas). No hay paginación: es un mes de una persona.

### Corregir: `PUT`

Es `PUT` y no `PATCH`: «Corregir» abre el formulario con todos los campos ya llenos y los manda todos, así valen exactamente las validaciones del POST sin distinguir «no cambia» de «se borra». Cuerpo, con los mismos nombres y códigos que el POST (`tipo_requerido`, `monto_no_positivo`, `fecha_invalida`, `categoria_invalida`, `medio_invalido`, `descripcion_larga`…, todos a la vez); no lleva `repeticion`, y un campo fuera del contrato (`persona_id`, `hogar_id`…) da `400 solicitud_invalida`:

```json
{ "tipo": "gasto", "monto_centavos": 4000000, "fecha": "2026-11-01", "categoria_id": 1, "medio": "efectivo", "descripcion": "Mercado" }
```

`200` con el movimiento ya corregido (la forma de arriba) y `Cache-Control: no-store`. `descripcion` omitida o vacía la borra. `hogar_id`, `recurrente_id` y `fecha_programada` nunca cambian: corregir no cambia de quién es un movimiento ni lo suelta de su repetición.

- **Categoría y tipo.** Debe existir, ser del tipo del movimiento (la llave `(categoria_id, tipo)` de E13: pasar de gasto a ingreso exige una categoría de ingreso) y que la persona la vea, como en el POST. **Excepción:** la categoría que el movimiento ya tiene vale aunque la persona la haya ocultado después: un movimiento conserva su categoría (RN-011).
- **D-168: una fecha de un recurrente.** «Corregir» no muestra Fecha: el cuerpo la omite. Si llega y es **la misma**, se acepta; si es otra, `422 {"campos":{"fecha":"fecha_no_editable"}}` (también con un valor que no es fecha). Tampoco cambia el tipo (`tipo_no_editable`). **Monto, categoría, medio y descripción cambian solo en esa fila:** `movimiento_recurrente` (`monto_habitual`, `categoria_id`, `medio`) queda como estaba, y las demás fechas siguen igual.
- **Un aporte o un retiro de una meta no se corrige** (D-170): `409 {"error":"movimiento_no_editable"}`, sin cambiar nada y antes de validar el cuerpo. Ver «Aportes y retiros».
- Sin Fecha en un movimiento suelto, `fecha_requerida`.

### Aportes y retiros: sin corregir ni borrar (D-170)

`PUT` y `DELETE` sobre un aporte o un retiro de una meta (`tipo` `aporte`, con `meta` y `sentido` `entrada` o `salida`) responden `409 {"error":"movimiento_no_editable"}` y no cambian nada. Se eligió `409` y no `422`: el cuerpo no tiene nada inválido y el mismo `PUT` valdría cuando llegue la historia de metas; es un conflicto con el estado del movimiento, como `ya_verificada` y `version_desactualizada` en el resto del API (`422` queda para `datos_invalidos` con `campos`). El `404` de lo ajeno va primero: un aporte de otra persona da `404 no_encontrado`, igual que uno inexistente, sin revelar que existe. La lista y el detalle no cambian.

**Contradicción pendiente, para resolver en la historia de metas:** E14-PRR PN-02 («Un aporte a una meta»: «El avance nunca queda por debajo de cero») frente a E14-PMH (D-084, punto 5: se rechaza si la meta queda con más retiros que aportes). Este API no aplica ninguna de las dos reglas: por eso no deja corregir ni borrar. Hoy nada crea aportes.

### Borrar: `DELETE`

`204` sin cuerpo y `Cache-Control: no-store`; la segunda vez, `404`; un aporte o un retiro, `409 movimiento_no_editable` (D-170). Quita la fila. **D-168 y D-091:** si era una fecha confirmada de una repetición, esa fecha **vuelve a quedar pendiente**: no se omite (no se crea ninguna `ocurrencia_omitida`), la repetición sigue y E15 5.2 (`fechas.PorConfirmar`) la vuelve a calcular; la restricción única `(recurrente_id, fecha_programada)` permite confirmarla otra vez, y entonces nace con la fecha programada (D-094). **D-169: no toda fecha vuelve.** `recurrente.vuelve_a_pendiente` (booleano, en la lista y en el detalle) dice si al borrar el movimiento su fecha vuelve a pendiente: `true` si `fecha_programada` es igual o posterior al día (hora de Colombia) en que se creó la repetición (`movimiento_recurrente.creado_en`), porque las anteriores son historia en E15 5.2 y no quedan pendientes. Ejemplo: el arriendo mensual con inicio 2026-08-15 creado el 2026-10-26: su movimiento del 2026-08-15 trae `false`; al borrarlo la fecha se borra sin quedar pendiente y `fechas.PorConfirmar` no la devuelve. Una repetición creada hoy con la fecha de hoy trae `true`. El API lo calcula con `fechas.VuelveAPendiente`, que usa la misma condición (`fechas.EsHistoria`) que `fechas.Pendientes` y por tanto `PorConfirmar`: no pueden separarse. Para cambiar el día **no** se borra: la persona marca «No pasó» y registra un movimiento aparte.

**Una salvedad de E15 5.2.** Las fechas anteriores al día en que se creó la repetición son historia y no quedan pendientes (D-164). Si la persona borra el movimiento de la primera fecha de una repetición que empezó en el pasado (el arriendo del 15 de agosto, creado el 26 de octubre), esa fecha no vuelve a «Por confirmar»: queda sin movimiento y sin pendiente, y se registra a mano. Con una repetición que empieza hoy o después, o con cualquier fecha confirmada desde el día de su creación, sí vuelve.

Pruebas: `test/registro/movimientos_test.go` (contrato, validación y D-168 con un repositorio falso) y `test/registro/movimientos_integracion_test.go` (de punta a punta contra PostgreSQL, en web y en Android): la lista con orden, filtros, meses y categorías ocultas; el 404 de lo ajeno en las tres rutas; **D-170: el `409 movimiento_no_editable` al corregir o borrar un aporte y un retiro, sin cambiar nada;** D-168 al corregir y al borrar (con `fechas.PorConfirmar` sobre lo que queda en la base y la restricción única); **D-169: `vuelve_a_pendiente` en lista y detalle para el arriendo de agosto (`false`, y tras borrar `PorConfirmar` no lo devuelve) y para una repetición creada hoy (`true`, y tras borrar vuelve), con una prueba de consistencia entre el booleano y `PorConfirmar`;** **SEG-002 con «Arriendo de enero»**: se siembran por SQL un hogar con la persona como miembro, la meta «Arriendo de enero» y un aporte compartido de $100.000, y la lista y el detalle lo traen con `compartido: true` y su `meta`, mientras quien no es del hogar no lo ve (RNF-003); y el 401 y 403 de las cuatro rutas. `test/app/rutas_test.go` lleva el inventario de rutas.

## Por confirmar: fechas pendientes de una repetición (US-60, API)

La sección «Por confirmar» de PN-01 y «Confirmar todos» (E14-PRR 4.8) usan estas cuatro rutas, todas `requiere_autorizacion`. Las reglas viven aquí (E17-ECO 4.7): el cliente no calcula fechas ni cuentas. Código en `src/fechas` (`ConfirmarVarias`, `FechaDelMovimiento`, `PorConfirmar`), `src/registro` (`pendientes.go`: `PorConfirmar`, `ConfirmarOcurrencia`, `OmitirOcurrencia`, `ConfirmarVarias`), `pg.Movimientos` (`Recurrentes`, `Decidir`); la defensa contra CSRF la aplica el `Enrutador` a todo pedido que no es GET (D-194). **E12 y E17 no fijan las rutas HTTP: estas son una propuesta** consistente con `/api/v1/repeticiones/proximas`. Sin PN-72 ni la tarjeta de Inicio (D-170).

| Ruta | Qué hace | Éxito |
|---|---|---|
| `GET /api/v1/repeticiones/pendientes` | Las fechas pendientes que ya llegaron (`f ≤ hoy`) y las cuentas del resumen | `200` |
| `POST /api/v1/repeticiones/{id}/confirmacion` | Confirma una fecha con el monto habitual o con otro | `201` con el `Movimiento` |
| `POST /api/v1/repeticiones/{id}/omision` | «No pasó»: guarda la fecha omitida, no crea movimiento | `204` |
| `POST /api/v1/repeticiones/decisiones` | «Confirmar todos»: solo las filas marcadas y las «No pasó», todo o nada | `200` |

**Qué fecha está pendiente (E15 5.2, D-091).** `pendiente(f) ⇔ f ∈ fechasDelMes ∧ f ≥ máx(inicio, día de creación) ∧ (sin detenido_en ∨ f < detenido_en) ∧ ¬∃ movimiento (recurrente, f) ∧ ¬∃ omitida (recurrente, f)`; la lista agrega `f ≤ hoy` (el «hoy» es el de Colombia, del `Reloj`). Es `fechas.PorConfirmar`, la misma que usa el POST de movimientos. **Solo las repeticiones de la persona** (`persona_id`): las de un hogar no se ofrecen (E14 4.8: «puede confirmar quien registró el recurrente»). Una fecha futura no se puede confirmar ni omitir: da `409` (decisión de esta API; E15 solo habla de las que ya llegaron).

### Lista: `GET /api/v1/repeticiones/pendientes`

`200` con `Cache-Control: no-store`, de la más antigua a la más reciente y, con la misma fecha, primero el ingreso (E14 4.8). La repetición no guarda un nombre: la fila se titula con la categoría, que la app resuelve por `categoria_id`. Montos en centavos enteros.

```json
{
  "pendientes": [
    {"recurrente_id": "0192f3c4-…", "fecha": "2026-11-27", "tipo": "gasto", "categoria_id": 4,
     "medio": "transferencia", "monto_habitual_centavos": 65000000, "periodicidad": "mensual"},
    {"recurrente_id": "0192f3c4-…", "fecha": "2026-11-26", "tipo": "ingreso", "categoria_id": 17,
     "medio": "transferencia", "monto_habitual_centavos": 120000000, "periodicidad": "quincenal"}
  ],
  "resumen": {"total": 13, "ingresos": 2, "gastos": 11}
}
```

`resumen` trae lo de «13 por confirmar: 2 ingresos y 11 gastos»; el texto lo arma la app. Sin fechas, `{"pendientes":[],"resumen":{"total":0,"ingresos":0,"gastos":0}}`. «Por confirmar» no se muestra con una categoría elegida: es del cliente.

### Confirmar una: `POST /api/v1/repeticiones/{id}/confirmacion`

```json
{"fecha": "2026-11-26", "monto_centavos": 110000000}
```

`monto_centavos` es opcional (omitido o `null`: el habitual); el cambio es solo para esa fecha y no toca `monto_habitual`. `201` con el `Movimiento` (el mismo de la lista y el detalle de PN-01 y PN-02), con `recurrente.vuelve_a_pendiente` y **la fecha programada, nunca la de hoy (D-094, FP-22 y FP-23)**: un salario del 16 de noviembre confirmado el 14 de diciembre queda en noviembre; `creado_en` es el momento de la confirmación. El tipo, la categoría y el medio son los de la repetición.

### «No pasó»: `POST /api/v1/repeticiones/{id}/omision`

```json
{"fecha": "2026-11-26"}
```

`204` sin cuerpo. Guarda la fecha en `ocurrencia_omitida` (D-092), no crea ningún movimiento, y la fecha deja de ofrecerse y de contarse como esperada. No lleva monto (un campo `monto_centavos` es `400`). Una fecha confirmada y una omitida son exclusivas.

### Confirmar todos: `POST /api/v1/repeticiones/decisiones`

```json
{"decisiones": [
  {"recurrente_id": "0192f3c4-…", "fecha": "2026-11-12", "omitida": true},
  {"recurrente_id": "0192f3c4-…", "fecha": "2026-12-01", "monto_centavos": 110000000},
  {"recurrente_id": "0192f3c4-…", "fecha": "2026-11-05"}
]}
```

Solo van las filas marcadas y las «No pasó»; lo desmarcado no se manda y **sigue pendiente (FP-18)**. `200` con `Cache-Control: no-store`:

```json
{
  "movimientos": [{"id": "…", "tipo": "gasto", "monto_centavos": 12000000, "fecha": "2026-11-05", "…": "…"}],
  "omitidas": [{"recurrente_id": "0192f3c4-…", "fecha": "2026-11-12"}],
  "siguen_pendientes": 0,
  "resumen": {"guardados": 12, "omitidas": 1, "ingresos_centavos": 230000000, "gastos_centavos": 225000000}
}
```

`resumen.guardados` y `resumen.omitidas` son los números del aviso «Listo, guardamos 12 movimientos y dejamos de contar 1 fecha.»; los centavos son la suma exacta (FP-17: ingresos $2.300.000 y gastos $2.250.000). **Es una sola transacción** (D-093): si una decisión no vale, no se guarda ninguna, ni las válidas ni las «No pasó» («No se guardó ninguno», E14 4.8). Sin decisiones válidas que guardar, `422`. Tope: `DecisionesMaximas` (500) decisiones y 72 KB de cuerpo; con más, `422 demasiadas_decisiones` y la persona confirma en tandas.

### Errores

| Código | Cuándo | Rutas |
|---|---|---|
| `422 datos_invalidos` con `campos` | `fecha_requerida`, `fecha_invalida` (AAAA-MM-DD, año ≥ 1900), `monto_requerido`, `monto_invalido` (no es un entero de centavos que quepa en `int64`; también un monto en una «No pasó»), `monto_no_positivo`, `recurrente_requerido`, `recurrente_invalido` (no es un identificador), `decisiones_requeridas`, `demasiadas_decisiones`. En «Confirmar todos» la clave es `decisiones[i].<campo>`, todas a la vez | confirmación, omisión, decisiones |
| `404 no_encontrado` | La repetición no existe **o es de otra persona** (el mismo código: no revela que existe); en la ruta, un id mal formado también | las cuatro rutas con id |
| `409 fecha_no_pendiente` | Ya confirmada u omitida, todavía no llegó, anterior a la creación de la repetición o a `inicio`, no es una fecha de su periodicidad, de `detenido_en` en adelante, dos decisiones sobre la misma fecha en una operación, **o alguien la resolvió a la vez**: `ErrFechaNoPendiente` (E15 `ErrFechaNoPendiente`) | confirmación, omisión, decisiones |
| `400 solicitud_invalida` | Cuerpo que no es un JSON de un objeto o con un campo fuera del contrato | POST |
| `403 solicitud_no_permitida` · `415 tipo_de_contenido_no_permitido` | La defensa contra CSRF (abajo) | POST, PUT y DELETE (D-194) |
| `401 sin_sesion` · `403 autorizacion_pendiente` · `403 verificacion_pendiente` | El guard de `requiere_autorizacion` | todas |
| `409 conflicto_concurrente` | La base abortó la operación por un bloqueo mutuo o un fallo de serialización con otra petición; no se guardó nada y se puede reintentar (ver «Concurrencia») | confirmación, omisión, decisiones |
| `500 error_interno` | Fallo de la base o datos incoherentes | todas |

El orden es: forma (`422`), dueña (`404`), estado (`409`). `ErrMontoInvalido` y `ErrFechaNoPendiente` de E15 son los de `fechas.ConfirmarVarias`; el servicio traduce el primero a `422` con el campo antes de llamarla.

### Concurrencia

Confirmar dos veces la misma fecha a la vez no crea dos movimientos: la restricción única `uq_movimiento_recurrente_programada` hace fallar al segundo `INSERT` (`23505`) y el repositorio lo traduce a `409 fecha_no_pendiente`, no a `500`. Confirmar y omitir la misma fecha a la vez: los disparadores de E13 (`fn_movimiento_sin_omitida` y `fn_omitida_sin_movimiento`) bloquean la fila de la repetición y rechazan al segundo (`check_violation` sin restricción), con el mismo `409`. Dos «Confirmar todos» iguales: gana uno entero y el otro no guarda nada (misma transacción).

**Sin bloqueos mutuos.** Esos disparadores toman `FOR UPDATE` de la fila de la repetición en el orden de las decisiones; dos «Confirmar todos» de la misma persona sobre las mismas repeticiones en orden contrario (`[r1, r2]` y `[r2, r1]`) se bloqueaban entre sí (`deadlock detected`, `500`). `pg.Decidir` ahora toma, al empezar su transacción y antes de cualquier `INSERT`, `SELECT … FROM movimiento_recurrente WHERE id = ANY(…) AND persona_id = … ORDER BY id FOR UPDATE` con todas las repeticiones que intervienen: el orden de los bloqueos es siempre el mismo (por id). Confirmar una y «No pasó» pasan por la misma operación, así que valen igual. Una repetición que no sale en ese `SELECT` (no existe o es de otra persona) es `404`: cada operación bloquea y escribe solo con `persona_id` propio.

**Segunda línea: `409 conflicto_concurrente`.** Si aun así la base aborta la operación con `40P01` (`deadlock_detected`) o `40001` (`serialization_failure`), la respuesta es `409 {"error":"conflicto_concurrente"}` y no se guardó nada. Se eligió el `409` reintentable en lugar de reintentar dentro del API porque el servicio calculó las fechas pendientes con lo que leyó antes: tras un choque, ese estado pudo cambiar, y el reintento correcto es el del cliente, que vuelve a pedir la lista y decide con lo nuevo. No usa `fecha_no_pendiente`, que dice otra cosa (la fecha no se puede decidir). El cliente puede repetir el mismo pedido o recargar «Por confirmar». Cada `INSERT` lee la repetición con `persona_id`: una ajena no inserta nada aunque el servicio fallara antes. No hace falta migración.

**Pendiente de decisión con hogares:** el movimiento que nace de confirmar una repetición se guarda con `hogar_id = NULL` (de la persona), y hoy solo se ofrecen las repeticiones con `persona_id` propio. Cuando lleguen los hogares hay que decidir quién confirma las de un hogar y si su movimiento queda compartido.

### Defensa contra CSRF (E17 3.15, D-173 a D-175, D-194)

Todo pedido que no es GET (POST, PUT y DELETE: todo pedido que cambia algo, D-194) pasa por la defensa, que el `Enrutador` aplica antes del guard de acceso (`Enrutador.ConURLPublica`; US-61, SEG-016): (a) si viene `Sec-Fetch-Site`, solo `same-origin`, o `same-site` con el `Origin` de `URL_PUBLICA` (la web en `app.*` y el API en `api.*`, E11-INF 2.16; `same-site` sin `Origin`, con otro `Origin`, o con `Authorization: Bearer` en lugar de `Origin`, da `403`; `cross-site` y `none`, siempre `403`, aunque el `Origin` sea el de la web); (b) si no, si viene `Origin`, igual al origen de `URL_PUBLICA`; (c) si no viene ninguna, exige `Authorization: Bearer` o `X-Alcanzamos-Cliente` (Android); lo incumplido da `403 solicitud_no_permitida` sin tocar nada y sin `Set-Cookie`; (d) `Content-Type: application/json`, con o sin cuerpo, o `415 tipo_de_contenido_no_permitido`. Una ruta nueva que cambia algo queda cubierta sola, sea cual sea su método (el `Enrutador` solo deja registrar GET, POST, PUT y DELETE), y `test/app/rutas_test.go` lo comprueba recorriendo las rutas del `Enrutador` de producción; `test/app/csrf_put_delete_integracion_test.go` prueba los casos (a) a (d) de SEG-016 en `PUT` y `DELETE /api/v1/movimientos/{id}` y `DELETE /api/v1/sesiones/actual`, con la base real: ni el movimiento ni la sesión cambian. Los códigos de rechazo (`solicitud_no_permitida`, `tipo_de_contenido_no_permitido`) son una propuesta: D-174 fija el `403` y el `415`, no el texto del código. **Los clientes web y móvil mandan `Content-Type: application/json` en todo POST, PUT y DELETE, con o sin cuerpo, y nunca en GET** (D-175, D-194).

Pruebas: `test/fechas/confirmar_test.go` (FP-17 a FP-23 por nombre, más montos, desbordes y casos vacíos); `test/registro/pendientes_test.go` (contrato, errores y CSRF con un repositorio falso); `test/registro/pendientes_integracion_test.go` (de punta a punta contra PostgreSQL, en web y Android: la lista, D-094 en la lista de noviembre y diciembre, «No pasó», todo o nada, carreras con 8 pedidos a la vez, lotes en orden contrario a la vez (36 pares, sin 500), 40P01 y 40001 como `conflicto_concurrente`, lo ajeno, hogar, `detenido_en`, categoría oculta, 401/403 y CSRF); `test/pg/repeticiones_integracion_test.go`; `test/servidor/csrf_test.go` (con los casos de `same-site`) y `test/servidor/cors_test.go` (`TestAndroidSigueIgualConLaWebSeparada`: sin `Origin` ni `Sec-Fetch-Site`, con `X-Alcanzamos-Cliente: android` y `Authorization: Bearer`, el pedido pasa igual y no recibe CORS); `test/app/repeticiones_integracion_test.go` (`verificacion_pendiente` en las cuatro rutas y el cableado de producción: `URL_PUBLICA` llega a la defensa CSRF). `test/app/rutas_test.go` lleva el inventario de rutas.

## Presupuesto del periodo (US-77, `src/presupuesto`)

PN-06 (presupuesto por categorías), PN-07 (la misma pantalla con un ingreso bajo o nulo) y PN-08 (los ingresos del periodo de varias fuentes) de E14-PPA usan estas rutas, todas `requiere_autorizacion` (sin sesión `401`, sin autorizar `403 autorizacion_pendiente`, antes de leer nada), iguales en web (cookie) y Android (Bearer). Código en `src/presupuesto` (`Servicio`, `Handler`; E12 §5.4) y `pg.Presupuestos`. **Las reglas viven aquí** (E17-ECO 4.7): modo de la pantalla, sumas, estados y orden; la app solo pone los textos de E14. Como el resto del API, **no manda textos**: ids, claves del catálogo, montos en centavos y códigos. Solo lee lo propio (`persona_id` de la sesión). **E12 y E17 no fijan las rutas HTTP: estas son una propuesta.**

| Ruta | Qué hace |
|---|---|
| `GET /api/v1/presupuestos?periodo=AAAA-MM` | PN-06 y PN-07: el resumen del periodo y «Por categoría» |
| `GET /api/v1/ingresos?periodo=AAAA-MM` | PN-08: los ingresos del periodo por fuente, registrados, esperados y por confirmar |
| `GET /api/v1/pulso` | «Tu plata este mes» de Inicio (E14-PPN 4.1.2.2, D-228): faltan o quedan del mes en curso |
| `POST /api/v1/presupuestos` | «Poner presupuesto» a una categoría en el mes en curso (CU-09 3); si ya tiene, lo corrige |
| `PUT /api/v1/presupuestos/{id}` | «Corregir» el monto de un presupuesto del mes en curso (CU-09 3a) |
| `DELETE /api/v1/presupuestos/{id}` | «Quitar presupuesto» del mes en curso (CU-09 3b); ningún gasto cambia |
| `POST /api/v1/presupuestos/en-cero` | «Dejar el presupuesto en cero» del mes en curso (PN-07, CU-10 2a): guarda la marca del mes |

`periodo` es opcional en las dos: por defecto el mes de hoy **en Colombia** (`registro.LeerPeriodo`, la misma lectura de `GET /api/v1/movimientos`); `422 {"error":"datos_invalidos","campos":{"periodo":"periodo_invalido"}}` si no es `AAAA-MM` o es anterior a 1900. Las dos responden `200` con `Cache-Control: no-store`. **Montos en centavos enteros y sumas exactas** (RNF-002, D-082): toda suma se hace con enteros grandes (`math/big`) y sale como número JSON entero, también si no cabe en `int64`; lo gastado por categoría es `sum(monto)` de la base (`numeric`, exacto).

### PN-06 y PN-07: `GET /api/v1/presupuestos`

```json
{
  "periodo_actual": "2026-11",
  "periodo": "2026-11",
  "editable": true,
  "resumen": {
    "modo": "normal",
    "en_cero": false,
    "ingreso_registrado_centavos": 120000000,
    "asignado_centavos": 4000000,
    "sin_asignar_centavos": 116000000,
    "asignado_supera_por_centavos": null,
    "llega_despues_centavos": 120000000,
    "por_confirmar_centavos": 0
  },
  "llega_despues": [
    { "recurrente_id": "0192f3c4-…", "fecha": "2026-11-16", "categoria_id": 17, "monto_centavos": 120000000, "marca": "esperado" }
  ],
  "categorias": [
    { "categoria_id": 8, "nombre": "Transporte", "oculta": false, "presupuesto": { "id": "…", "monto_centavos": 4000000 },
      "gastado_centavos": 4000000, "estado": "usado_todo", "quedan_centavos": null },
    { "categoria_id": 4, "nombre": "Arriendo o cuota de vivienda", "oculta": false, "presupuesto": null,
      "gastado_centavos": 65000000, "estado": null, "quedan_centavos": null }
  ]
}
```

Es Laura el 2 de noviembre de 2026 (E14-PPA 2.2, caso F): «Ingreso registrado $1.200.000», «Asignado $40.000», «Sin asignar $1.160.000» y «Llega después: $1.200.000 (esperado)».

| Campo | Qué es |
|---|---|
| `periodo_actual`, `periodo` | El mes de hoy en Colombia y el que se muestra |
| `editable` | `periodo` es el mes en curso: solo entonces se pone, corrige y quita un presupuesto (D-094, SC-E21-13) |
| `resumen.modo` | Qué tarjeta muestra la app (D-094, P-3): `normal` (PN-06) si hay ingreso registrado y lo asignado no lo supera; `ingreso_bajo` (PN-07) si lo asignado supera el ingreso registrado; `ingreso_nulo` (PN-07) si el ingreso registrado es cero, haya o no algo asignado |
| `resumen.en_cero` | La persona dejó el periodo en cero («Dejar el presupuesto en cero», `POST /api/v1/presupuestos/en-cero`) **y sigue en cero**: sin ingreso registrado y sin nada asignado. Con `true` la app muestra que el mes quedó en cero y no vuelve a ofrecer el botón. Ver «Dejar el presupuesto en cero» abajo |
| `ingreso_registrado_centavos` | La suma de los movimientos de **ingreso** del periodo (RF-007: nunca supone un salario). Un retiro de una meta no es un ingreso (RN-013) |
| `asignado_centavos` | La suma de los presupuestos **propios** del periodo (`hogar_id` nulo, como la escritura y la descarga; E12-DOO v1.26, 5.4): uno compartido con el hogar no suma ni es fila de `categorias` |
| `sin_asignar_centavos` | Registrado menos asignado, **solo en `normal`** (≥ 0); `null` en los otros dos modos |
| `asignado_supera_por_centavos` | Asignado menos registrado, **solo en `ingreso_bajo`** (> 0): «Lo asignado supera por $10.000 lo que registraste.» El API da el hecho y la app lo dice sin signo menos (RNF-017); `null` en los otros modos. Con `ingreso_nulo` no hay diferencia (E14-PPA 4.2) |
| `llega_despues` | «Llega después» (E14-PPA v1.7, 4.1): las fechas pendientes de las repeticiones de **ingreso** del periodo, por fecha y, con la misma fecha, por `recurrente_id`. Cada una con su `marca`: `esperado` si todavía no llega (`fecha` > hoy en Colombia) y `por_confirmar` si ya llegó (`fecha` ≤ hoy). Cada una trae `recurrente_id` y `fecha`, los de las rutas de confirmar y omitir de la US-60, `categoria_id` y `monto_centavos` (el habitual). Sin pendientes, `[]` |
| `llega_despues_centavos` | La suma de las fechas `esperado` de `llega_despues`: la línea «Llega después: $X (esperado)». `0` sin esperadas: la línea no se ve |
| `por_confirmar_centavos` | La suma de las fechas `por_confirmar` de `llega_despues`: la línea «Por confirmar: $Y». `0` sin fechas por confirmar: la línea no se ve |
| `categorias` | «Por categoría»: las categorías de gasto con presupuesto en el periodo, **también las ocultas** (`oculta: true`, RN-011, CU-55 2c), y las demás categorías de gasto con gasto en el periodo que la persona **no** ocultó. Primero las que tienen presupuesto y después las demás, cada grupo de mayor a menor `gastado_centavos` y, si empatan, **por nombre** (E14-PPA v1.10, 4.1, PN-06 fila 4). El nombre del catálogo se compara en Go con la intercalación del español de Unicode (CLDR, `golang.org/x/text/collate` con `language.Spanish`, la versión de `go.mod`), no con la de la base, que depende de cómo se creó: las tildes y las mayúsculas no cambian el orden de las letras (`Educación` antes que `Transporte`, `Árbol` antes que `Bebida`), la «ñ» va entre la «n» y la «o» y, con las mismas letras, sin tilde va antes. Dos nombres iguales quedan por `categoria_id`. Solo gasto: ni ingresos ni aportes (RN-013). `[]` sin nada |
| `presupuesto` | `{id, monto_centavos}` o `null` («Poner presupuesto») |
| `gastado_centavos` | La suma de los gastos del periodo en esa categoría (`0` sin gastos) |
| `estado` | Solo con presupuesto: `quedan` («Quedan $X por gastar.», con `quedan_centavos` = presupuesto − gastado), `usado_todo` («Ya usaste todo lo presupuestado.») o `superado` («Gastado $X de $Y presupuestados.»). Describe sin calificar |

**Reglas.**

- **Lo pendiente es E15 5.2** (`fechas.Pendientes`, la misma regla de «Por confirmar» de la US-60): sin las fechas confirmadas, las omitidas («No pasó», D-092), las anteriores a la creación de la repetición ni las de `detenido_en` en adelante. Es por confirmar si `fecha ≤ hoy` (Colombia). Solo las repeticiones de la persona (`persona_id`). Así, en un mes **terminado** toda fecha pendiente está por confirmar (`llega_despues_centavos` es `0`) y en un mes que no ha empezado, esperada (`por_confirmar_centavos` es `0`).
- **Lo esperado y lo por confirmar no cuentan en «Sin asignar» ni deciden el modo** (D-094, P-1 y P-3) hasta que se confirman: el modo sale solo de lo registrado y lo asignado. Una persona con el salario vencido sin confirmar y nada registrado en el mes ve `modo: ingreso_nulo` (PN-07) con el salario en `por_confirmar_centavos` y en `llega_despues`; al confirmarlo pasa a `ingreso_registrado_centavos` y sale de la lista.
- **Lo registrado y lo pendiente salen de la misma lectura** (`REPEATABLE READ`, solo lectura): una fecha que se confirma a la vez no cuenta dos veces.
- **Solo una persona adulta presupuesta** (E12 §6, RF-007): una persona menor recibe `403 {"error":"solo_personas_adultas"}`, también al poner. Hoy un menor no llega a ninguna ruta con sesión (I11); la base lo asegura también (`presupuesto.persona_id` apunta a `perfil_adulto`).
- **«Dejar el presupuesto en cero»** (PN-07, CU-10 2a) se guarda (E14-PPA 4.2): ver abajo.

### PN-08: `GET /api/v1/ingresos`

```json
{
  "periodo_actual": "2026-11",
  "periodo": "2026-11",
  "meses": ["2026-11", "2026-10"],
  "total": { "entran_centavos": 240000000, "registrado_centavos": 120000000, "esperado_centavos": 120000000, "por_confirmar": 0 },
  "fuentes": [
    { "categoria_id": 17, "nombre": "Salario", "oculta": false, "total_centavos": 240000000, "ingresos": [
      { "fecha": "2026-11-01", "marca": "registrado", "monto_centavos": 120000000, "medio": "transferencia", "descripcion": null,
        "movimiento_id": "…", "recurrente_id": null },
      { "fecha": "2026-11-16", "marca": "esperado", "monto_centavos": 120000000, "medio": "transferencia", "descripcion": null,
        "movimiento_id": null, "recurrente_id": "0192f3c4-…" }
    ] }
  ]
}
```

| Campo | Qué es |
|---|---|
| `meses` | Los meses con ingresos registrados, del más reciente al más antiguo: la lista de «Otro mes». Los chips del mes anterior, el actual y el siguiente los arma la app con `periodo_actual` |
| `total` | «Entran este mes»: `entran_centavos` = `registrado_centavos` + `esperado_centavos`, el «ingresos del mes» de la simulación (E14-PPN 9.3). **Lo esperado incluye lo por confirmar** (D-091, E15 5.5: lo pendiente no es registrado aunque su fecha haya llegado). `por_confirmar` cuenta las fechas por confirmar del periodo: con dos o más la app ofrece «Confirmar todos» (D-093). Si el periodo ya terminó, la app dice «Entraron este mes» comparando `periodo` con `periodo_actual` |
| `fuentes` | Una por categoría de ingreso con algo en el periodo (RF-009), de mayor a menor `total_centavos` y, si empatan, por `categoria_id`; también una categoría oculta (`oculta: true`): un movimiento conserva su categoría. `[]` sin ingresos («Todavía no registras ingresos este mes.») |
| `ingresos` | Por fecha y, con la misma fecha, primero lo registrado. `marca`: `registrado` (con `movimiento_id`, el de PN-02), `esperado` o `por_confirmar` (con `recurrente_id`: «Confirmar» es `POST /api/v1/repeticiones/{recurrente_id}/confirmacion` con `fecha`, y «No pasó», `/omision`, de la US-60; el monto es el habitual y el medio, el de la repetición). La marca va siempre en texto, nunca solo en color |

PN-08 no comprueba la etapa: muestra ingresos propios, que una persona menor también registra.

### Pulso del mes: `GET /api/v1/pulso`

La tarjeta «Tu plata este mes» de Inicio (E14-PPN 4.1.2.2, D-228, SC-E21-27). Sin parámetros: siempre el mes de hoy en Colombia y solo lo de la persona de la sesión (`Servicio.Pulso`, en `src/presupuesto/pulso.go`, sobre la misma lectura de PN-06: no repite ninguna consulta ni regla). `200` con `Cache-Control: no-store`; sin sesión `401`, sin autorizar `403`. La fórmula es la de `pulsoDelMes` del worker de movimientos:

`balance = ingresos − gastado − por gastar`; `faltan = max(0, −balance)`; `quedan = max(0, balance)`.

| Campo | Qué es |
|---|---|
| `periodo` | El mes, `AAAA-MM` |
| `ingresos_centavos` | Ingresos **registrados** del mes: no cuenta lo esperado ni lo por confirmar (D-091) |
| `gastado_centavos` | Gastos registrados del mes: no cuenta aportes ni retiros de metas (RN-013) |
| `por_gastar_centavos` | Suma, de cada categoría con presupuesto propio, de `max(0, presupuestado − gastado)`: una categoría pasada no resta de otra. 0 sin presupuestos |
| `faltan_centavos`, `quedan_centavos` | Uno de los dos es la cifra; el otro es 0. Nunca hay negativos (RNF-017) |
| `estado` | `faltan` o `quedan` (con balance 0, `quedan`: «Te quedan $0») |
| `con_presupuesto` | Hay algún presupuesto propio en el mes: elige el detalle de la tarjeta (con o sin «lo que falta de tu presupuesto») |
| `con_movimientos` | El mes tiene al menos un ingreso o un gasto registrado. Con `false` la app muestra el estado vacío de Inicio |
| `categorias` | Lo gastado por categoría para la barra «Lo que has gastado»: hasta cuatro objetos `{"nombre", "gastado_centavos", "otras"}` de mayor a menor gasto. Son las tres categorías de gasto con más gasto del mes y, si quedan más con gasto, una cuarta, «Otras» (`"otras": true`), con la suma del resto. `[]` (nunca `null`) si no hay gasto. `nombre` es el del catálogo y `gastado_centavos` es un entero en centavos, como los demás montos del pulso |

**`categorias` es la misma selección que «¿En qué se me fue la plata?» del chat**, con los mismos datos, empates y filtros: es una sola función, `presupuesto.DelMes.Desglose` (`src/presupuesto/desglose.go`), que usan el chat y el pulso, así que no pueden discrepar. Una categoría con gasto cero no cuenta; con el mismo gasto manda el orden de «Por categoría» (nombre con la intercalación del español y después id); los ingresos y los aportes no cuentan. Solo se leen movimientos de la persona de la sesión (también los que comparte con el hogar), del mes de hoy en Colombia, y el pulso lo arma con la misma lectura que ya hacía, sin consultas nuevas para una persona adulta. **RN-011:** en la cuenta de un menor, el pulso aplica `presupuesto.DelMes.SoloVisibles` con el catálogo del registro (`Servicio.ConCatalogo`, que `src/app/app.go` cablea con `registro.Servicio`): solo ve las categorías aptas que no ocultó y la que ocultó y tiene gasto, y una no apta («Bebidas alcohólicas y tabaco») no se nombra ni se suma en «Otras». Un `presupuesto.Servicio` sin `ConCatalogo` falla cerrado: `Pulso` responde `ErrSinCatalogo` (`500 error_interno`) en vez de mostrar categorías de más.

Una cuenta de menor responde `200` igual: lo que le entró menos lo que gastó, `por_gastar_centavos` 0 y `con_presupuesto` `false`. **Contexto del hogar:** el API no tiene hoy un selector de contexto; como PN-06 y la descarga, el pulso es de lo propio (presupuestos con `hogar_id` nulo; movimientos de la persona). Pruebas: `test/presupuesto/pulso_test.go` (fórmula con los ejemplos de E14-PPN 4.1.2.2, menor, sumas exactas, HTTP), `test/presupuesto/desglose_test.go` (la selección de tres más «Otras», empates, menos de cuatro, ninguna, y el filtro de un menor), `test/presupuesto/pulso_categorias_test.go` (la forma del JSON, `con_movimientos`, el menor, el pulso y el desglose del chat eligen lo mismo, sin catálogo falla cerrado), `test/presupuesto/pulso_integracion_test.go` (de punta a punta en web y Android, lo ajeno, el hogar, dos personas, la cuenta de un menor con un gasto en una categoría no apta, 401 y 403), `test/chat/integracion_pulso_test.go` (el desglose del chat y las categorías del pulso, con los mismos datos, traen lo mismo) y `test/app/pulso_integracion_test.go` (el cableado de producción trae el catálogo).

## Chat de Inicio (D-228, SC-E21-27, `src/chat`)

`POST /api/v1/chat/mensajes` con `{"texto":"…"}` (hasta 280 caracteres, como la interpretación). `requiere_autorizacion` (sin sesión `401`, sin autorizar `403`, antes de ejecutar nada), igual en web (cookie) y Android (Bearer). `200` con `Cache-Control: no-store` y la respuesta de formato fijo de E14-PPN 4.1.2.3 a 4.1.2.5: `texto`, `bloque`, `origen` (siempre; `null` sin cifras), `accion` y `sugerencias` (solo si hay). Los montos van en centavos y el destino de la acción es una pantalla, no una ruta. `422 datos_invalidos` con `texto` (`texto_requerido`, `texto_largo`, los códigos de la interpretación); `400 solicitud_invalida` con un campo fuera del contrato. Lo que no se entiende **no es un error**: es una respuesta `no-entendimos`, `no-sabemos` o `error` con `200`; un fallo del servidor es `500 error_interno`.

**Arquitectura.** «El modelo solo elige la herramienta; el API la ejecuta con los permisos de la persona y arma la respuesta.» El puerto es `chat.Elector` (`Elegir(ctx, texto) (Eleccion, error)`): recibe solo el texto, sin la persona ni datos financieros, y devuelve una `Herramienta` y, si es un modelo, hasta dos líneas. La primera versión es `ElectorPorReglas`: una lista cerrada de preguntas guionadas (en [`src/interpretacion/preguntas.json`](#preguntas-guionadas-del-chat-srcinterpretacionpreguntasjson), nunca en el código del chat) y todo lo demás a «registrar», cuyo intérprete de reglas (`src/interpretacion`) decide si es un registro. Un modelo externo entra detrás de la misma interfaz, con los topes de `uso_ia` del worker, sin cambiar el servicio ni el formato. **No hay llamadas externas y nada sale del servidor.** El texto no se registra: ni el handler ni el servicio lo ponen en la bitácora ni en un error. Una herramienta que el API no conoce no se ejecuta (`no-entendimos`).

**Tope de dos líneas.** `Respuesta.ConLineasDelModelo` es el único lugar donde un modelo puede agregar texto: como mucho `MaxLineasDelModelo` (2) líneas, sin las vacías, cada una en una sola línea y sin pasar de 280 caracteres en total; lo que no cabe se descarta. El elector por reglas nunca trae líneas.

| Herramienta | Con qué se elige | Respuesta |
|---|---|---|
| `registrar` | Cualquier texto que no es una pregunta guionada; lo resuelve `registro.Servicio.InterpretarTexto` (la lógica de `POST /movimientos/interpretacion`: categoría solo si la persona la ve) | `propuesta` → `confirmacion` con el borrador y su `id_borrador` (UUID v4 que genera el API; **no se guarda** nada, ni el borrador ni el id; el id es la `clave_idempotencia` de `POST /api/v1/movimientos` cuando la persona toca «Guardar», y por eso guardar dos veces no duplica); sin categoría, el texto «Falta la categoría. Toca Corregir para completar el borrador.»; `monto_ambiguo` → `texto` con «¿Quisiste decir $12.500 o $12,50?»; `recomendacion` y `pregunta` → `no-sabemos`; `no_entendido` → `no-entendimos`; `tiempo_agotado` → `error` |
| `cuanto_queda` | «¿Cuánto me queda este mes?» y variantes de la lista | `cifra` con el pulso del mes (`presupuesto.Servicio.Pulso`): «Este mes te quedan $X.» en `neutro` con «Ver en Presupuesto», o «Este mes te faltan $X.» en `atencion` con «Ver por qué» (destino `aviso-de-faltante`); origen «Con tus movimientos al {día} de {mes}». El detalle es el aprobado de E14-PPN 4.1.2.2: con presupuesto, «Cuenta lo que entró y salió en {mes} y lo que falta de tu presupuesto. No incluye lo que tenías antes.»; sin presupuesto y en la cuenta de un menor, «Cuenta lo que entró y salió en {mes}. No incluye lo que tenías antes.», con {mes} en minúscula y en hora de Colombia |
| `desglose` | «¿En qué se me fue la plata?» | `desglose`: el total gastado del mes y las tres categorías de mayor gasto más «Otras» (sin «Otras» si no sobra ninguna), cada una con su monto en centavos; con empate manda el orden de «Por categoría» (nombre con la intercalación del español y, después, id). Texto «Llevas {total} gastados en {mes}. Lo que más pesa es {categoría}.», origen y «Ver en Movimientos»; sugerencias: cuánto me queda y los últimos movimientos. Es también el texto que envía «Ver detalle» |
| `ultimos_movimientos` | «¿Cuáles son mis últimos movimientos?», «mis últimos movimientos del mes» y «últimos movimientos» (sin «mis», con o sin tilde) | `lista`: hasta 5 filas del mes en curso (`registro.Servicio.Listar`, del más reciente al más antiguo; con la misma fecha y el mismo instante de registro, el id más alto primero, así que con los mismos datos salen siempre las mismas cinco filas), sin aportes ni retiros de metas; en la cuenta de un menor, un gasto de una categoría que no es apta para su edad (solo se guarda con SQL) se salta y la lista sigue con el siguiente, sin nombrarlo (si no queda ninguno, el estado vacío); para una persona adulta, una categoría que el catálogo no tiene es un error de la herramienta; cada fila lleva `categoria`, `tipo`, `fecha` (AAAA-MM-DD), `fecha_en_palabras` («2 de noviembre») y `monto_centavos`. «Estos son tus últimos movimientos.» y «Ver en Movimientos» |
| `guia_empezar`, `guia_que_puedo_hacer`, `guia_ingreso`, `guia_gasto` y `guia_presupuesto` | «¿Por dónde empezamos?», «¿Qué puedo hacer contigo?», «¿Cómo registro un ingreso?», «registrar gasto», «quiero hacer un presupuesto» y variantes de la lista | `texto` fijo, sin origen ni sugerencias. La del presupuesto lleva «Ver en Presupuesto». No reciben líneas de un modelo |
| `presupuesto_categoria` | «¿Cuánto me queda en {categoría}?» y «¿Cuánto me queda este mes en {categoría}?», con una categoría de gasto que la persona ve (no oculta); el nombre se reconoce sin tildes, mayúsculas ni artículo y, si caben dos, gana el más largo. Si el texto no trae un nombre completo, vale un nombre parcial (lo que se dice después del último «en», sin artículo, como «el arriendo» por «Arriendo o cuota de vivienda»: sus palabras seguidas dentro del nombre) **solo si coincide con una única categoría de las que la persona ve**; con dos o más no se adivina y el texto sigue por `registrar`, igual que una categoría que no existe | `cifra` con lo que queda, `barra` con `gastado_centavos` y `presupuestado_centavos`, y «Ver en Presupuesto»: «En {categoría} te quedan {monto} de {presupuesto}.»; pasado del presupuesto, «En {categoría} llevas {monto}, más que los {presupuesto} que presupuestaste.» (sin signo menos); sin presupuesto, `texto` con «No tienes presupuesto en {categoría}. Este mes llevas {monto}.». Si no nombra una categoría que la persona ve (oculta, de ingreso o inexistente), no se adivina: sigue por `registrar`. **Un menor sigue el mismo camino que una persona adulta**: sin presupuesto en esa categoría recibe el mismo texto («No tienes presupuesto en {categoría}. Este mes llevas {monto}.»), y no el pulso. Hoy `presupuesto.Servicio.DelMes` no le entrega presupuestos, así que siempre cae en ese caso. **RN-011:** una categoría no apta para un menor («Bebidas alcohólicas y tabaco») queda oculta siempre en su cuenta: el chat la descarta de `DelMes` con las que `registro.Servicio.Categorias` le muestra al menor, así que no se nombra en el desglose ni en la lista y preguntar por ella sigue por `registrar`, como por una categoría inexistente |

**Datos y alcance.** Las tres preguntas usan solo el mes en curso (Colombia) y lo de la persona de la sesión, con la misma lectura del pulso: sus movimientos, también los que comparte con el hogar, y sus presupuestos propios (nunca los de otra persona del hogar). El desglose y los últimos movimientos también funcionan en la cuenta de un menor. En el desglose, un mes sin gastos (haya o no ingresos) responde `texto` con «Este mes todavía no registras gastos.»; en los últimos movimientos, un mes sin movimientos responde «Todavía no hay movimientos. Registra el primero y aquí verás cómo va el mes.». La respuesta del presupuesto de una categoría no manda `detalle` cuando está vacío. La selección del desglose (tres categorías más «Otras») es `presupuesto.DelMes.Desglose` y el filtro de un menor es `presupuesto.DelMes.SoloVisibles`, las mismas que usa el pulso (`GET /api/v1/pulso`, campo `categorias`). Las categorías salen de `presupuesto.Servicio.DelMes` (sobre `Repositorio.Presupuesto`, sin consultas nuevas) y los movimientos de `registro.Servicio.Listar`; `chat.Registrador` y `chat.Pulsador` agregan `Listar` y `DelMes`. Las preguntas viven en `preguntas.json`, nunca en Go. El nombre `aviso-de-faltante` del destino es una propuesta: E14 no nombra la pantalla del aviso de 4.2. Pruebas: `test/chat/preguntas_test.go` (ninguna pregunta guionada queda escrita en el código del chat, la normalización de siempre y que cada pregunta del archivo elige una herramienta que el API tiene), `test/chat/chat_test.go`, `test/chat/consultas_test.go` y `test/chat/consultas_parciales_test.go` (las frases nuevas, «últimos movimientos» con y sin «mis» y con y sin tilde, el nombre parcial de una categoría y los últimos movimientos de un menor; cada herramienta y formato con los textos y ejemplos de E14, el id del borrador, el tope de líneas, 280 caracteres, el detalle del pulso con el mes de Colombia, empates, más de cinco movimientos, menores), `test/presupuesto/delmes_test.go` (`DelMes`) y, contra PostgreSQL, `test/chat/integracion_test.go`, `test/chat/integracion_consultas_test.go` y `test/chat/integracion_orden_test.go` (el orden con empates en el corte de las cinco filas y el nombre parcial de una categoría; HTTP en web y Android: 401 y 403, lo ajeno no se usa, el hogar, el mes vacío, empates, la cuenta de un menor, no guarda, el texto no llega a la bitácora).

### Poner, corregir y quitar

**Solo el mes en curso** (D-094, SC-E21-13; E12 `ErrPeriodoNoEditable`): el de hoy **en Colombia** (el `Reloj` en Bogotá). A las 23:59 del 30 de noviembre en Colombia (04:59 UTC del 1 de diciembre) noviembre sigue en curso. Presupuestar otros meses es de E21. Todo presupuesto es **propio**: `persona_id` de la sesión y `hogar_id` nulo (E12-DOO v1.26, 5.4: el campo de E13 ya está y el hogar llega en I08 sin migración); un campo fuera del contrato (`persona_id`, `hogar_id`…) da `400 solicitud_invalida`. La escritura, como la lectura y la descarga, **solo toca lo propio** (E12-DOO v1.26, 5.4): uno compartido con el hogar, aunque sea de la misma persona, no se corrige ni se quita (`404 no_encontrado`), no cuenta como presupuesto que la categoría ya tiene al poner (una oculta que solo tiene uno compartido es `422 categoria_invalida`), no se pisa al poner (`409 presupuesto_compartido`, abajo) ni suma en lo asignado al dejar el mes en cero.

`POST /api/v1/presupuestos`:

```json
{ "periodo": "2026-11", "categoria_id": 5, "monto_centavos": 40000000 }
```

`periodo` va explícito para que un formulario abierto el último día del mes no guarde en el siguiente sin saberlo. `201` con el presupuesto creado, o `200` si la categoría ya tenía presupuesto en ese mes y se corrigió (E13: único por persona, periodo y categoría; dos «Guardar» a la vez dejan una sola fila). La categoría tiene que ser **de gasto** y que la persona **la vea** (la misma regla del catálogo); una que ocultó vale solo si ya tiene presupuesto en el mes (RN-011: sigue en la lista con «Corregir»). La general («Otros gastos») vale.

**Con un presupuesto compartido con el hogar en la misma categoría y mes: `409 presupuesto_compartido`** (D-201 (4), opción A). La clave única de E13 (persona, periodo, categoría) no lleva `hogar_id`, así que el presupuesto propio chocaría con esa fila compartida, y antes `ON CONFLICT … DO UPDATE` le cambiaba el monto. Ahora **nunca toca una fila compartida**: el `DO UPDATE … WHERE presupuesto.hogar_id IS NULL` lo decide la base en la misma sentencia, sobre la fila con la que chocó ya bloqueada y en su última versión, sin una lectura previa que una fila compartida recién confirmada pueda adelantar; si no vuelve ninguna fila, el repositorio da `ErrPresupuestoCompartido`. Se eligió `409` y no `422`: el cuerpo es válido y es un conflicto con lo guardado, como `periodo_no_editable`. La app muestra su error genérico de guardar. Pruebas: `TestIntegracionPonerConUnPresupuestoCompartidoEs409` (HTTP y repositorio, la fila compartida igual, lo propio de otra categoría y otro mes sigue creando y corrigiendo) y `TestIntegracionPonerNoPisaUnCompartidoQueLlegaALaVez` (la fila compartida se siembra en una transacción sin confirmar, «Poner» queda esperando en el índice único y, al confirmar, responde `ErrPresupuestoCompartido` sin pisarla).

```json
{ "id": "0192f3c4-…", "categoria_id": 5, "periodo": "2026-11", "monto_centavos": 40000000 }
```

`PUT /api/v1/presupuestos/{id}` con `{"monto_centavos": 4000000}`: `200` con el presupuesto (la misma forma). `DELETE /api/v1/presupuestos/{id}`: `204` sin cuerpo; lo gastado no cambia y la fila vuelve a «Sin presupuesto». Las tres con `Cache-Control: no-store`. El repositorio corrige y quita con el periodo en la condición: si el mes cambió o la fila desapareció entre leer y escribir, no toca nada (`404`).

### Dejar el presupuesto en cero

E14-PPA 4.2 y CU-10 2a dicen que el periodo queda definido en cero; antes no se guardaba y el botón volvía al recargar. Ahora se guarda una **marca por persona adulta y mes** en `presupuesto_en_cero` (migración `0004`), propia (sin hogar), como `valoracion_mensual`: la llave apunta a `perfil_adulto` y se borra con la cuenta.

`POST /api/v1/presupuestos/en-cero` con `{"periodo": "2026-11"}`: `204` sin cuerpo y `Cache-Control: no-store`. **Es idempotente**: otra vez es `204` y la marca sigue siendo una (`ON CONFLICT DO NOTHING`). Solo el **mes en curso** de Colombia, como poner un presupuesto, y solo si el mes **sigue en cero**: la suma de los ingresos registrados del mes y la de lo asignado propio son cero (las mismas sumas de `resumen`; uno compartido con el hogar no cuenta; un gasto no cuenta, y lo esperado o por confirmar de una repetición tampoco, porque no es registrado). Es cuando la app ofrece el botón (`modo: ingreso_nulo` y `asignado_centavos: 0`).

**Qué pasa con la marca después (decisión de esta historia).** La marca **se conserva** como historia (también en «Descargar mis datos»); no se borra al llegar un ingreso ni al asignar algo. La lectura la muestra (`resumen.en_cero`) **solo mientras el mes siga en cero**: con un ingreso registrado o algo asignado `en_cero` es `false` y la pantalla vuelve a su modo de siempre («Cuando llegue un ingreso, puedes repartirlo.»); si después el mes vuelve a quedar en cero (se borra el ingreso o se quita el presupuesto), vuelve a ser `true`, porque la persona ya lo había definido en cero. Así ninguna otra ruta (registrar, confirmar, poner) tiene que tocar la marca, y una carrera entre dejarlo en cero y registrar un ingreso no deja nada incoherente: la comprobación y la escritura no se bloquean, y si la marca se cuela, la lectura no la muestra. Un mes pasado conserva su `en_cero` en la lectura.

Los errores son los de la tabla que sigue; el orden es forma (`422` o `400`), mes en curso (`409 periodo_no_editable`) y lo que la base rechaza (`409 periodo_con_ingreso_o_presupuesto`, `403 solo_personas_adultas`, `401 sin_sesion`).

### Errores y registro de las rutas que escriben

**Errores.** El orden es forma (`422`), dueña (`404`) y estado (`409`), como en la US-60.

| Código | Cuándo | Rutas |
|---|---|---|
| `422 datos_invalidos` con `campos` (todos a la vez) | `periodo` (también al dejar en cero): `periodo_requerido`, `periodo_invalido`. `categoria_id`: `categoria_requerida`, `categoria_invalida` (fuera de 1 a 32767, no existe, no es de gasto u oculta sin presupuesto en el mes). `monto_centavos`: `monto_requerido` («Falta el monto.»), `monto_invalido` (no es un entero de centavos que quepa en `int64`; la app muestra «El monto puede tener hasta dos decimales.» antes de mandarlo), `monto_no_positivo` («El monto debe ser mayor que $0.») | POST; PUT solo `monto_centavos` |
| `404 no_encontrado` | El presupuesto no existe, es de otra persona, es uno compartido con el hogar o el id está mal formado (el mismo código: no revela que existe) | PUT, DELETE |
| `409 periodo_no_editable` | El periodo no es el mes en curso | POST, PUT, DELETE |
| `409 periodo_con_ingreso_o_presupuesto` | El mes ya tiene ingreso registrado o algo asignado: no se deja en cero (E14-PPA 4.2) | `POST /api/v1/presupuestos/en-cero` |
| `409 presupuesto_compartido` | La categoría ya tiene en el mes un presupuesto compartido con el hogar de la persona: no se toca ni cambia nada (la clave única de E13 no lleva `hogar_id`). La app muestra su error genérico de guardar | `POST /api/v1/presupuestos` |
| `403 solo_personas_adultas` | Una persona menor (hoy no llega a ninguna ruta con sesión; la base lo asegura con la llave a `perfil_adulto`) | todas menos `GET /api/v1/ingresos` |
| `400 solicitud_invalida` | Cuerpo que no es un JSON de un objeto o con un campo fuera del contrato | POST, PUT |
| `403 solicitud_no_permitida` · `415 tipo_de_contenido_no_permitido` | La defensa contra CSRF del `Enrutador` (E17 3.15, D-194) | POST, PUT, DELETE |
| `401 sin_sesion` · `403 autorizacion_pendiente` · `403 verificacion_pendiente` | El guard de `requiere_autorizacion`; `401` también si la cuenta se borró mientras tanto | todas |
| `500 error_interno` | Fallo de la base o datos incoherentes | todas |

**Registro (SEG-006).** «presupuesto guardado» (con `creado`), «presupuesto corregido», «presupuesto quitado» y «presupuesto dejado en cero», con el id de la petición: nunca el monto, la categoría, el id del presupuesto, el periodo ni la persona.

Pruebas: `test/presupuesto/presupuesto_test.go` (contrato con un repositorio falso: Laura en noviembre, el caso P de octubre, los modos de D-094 P-3, «Llega después» con lo esperado y lo por confirmar y un total para cada uno (en curso, terminado y por empezar), los estados, las ocultas, el empate por nombre en español (tildes, «ñ», mayúsculas y nombres iguales), lo omitido y lo detenido, un mes pasado, el periodo de Colombia, sumas al centavo por encima de `int64` y los errores), `test/presupuesto/escritura_test.go` (poner, corregir, quitar y dejar en cero con un repositorio falso: cada código, el orden de los errores, el mes en curso de Colombia, la idempotencia y el registro sin montos), `test/presupuesto/integracion_test.go`, `test/presupuesto/escritura_integracion_test.go` y `test/presupuesto/en_cero_integracion_test.go` (de punta a punta contra PostgreSQL, en web y Android: E14-PPA 2.2 con lo de otra persona, sumas exactas de la base, aportes y retiros fuera, categorías ocultas, el empate por nombre con el catálogo de la base, PN-08 con la confirmación de la US-60, «Llega después» con una fecha esperada y dos por confirmar, solo por confirmar y en un mes terminado, poner, corregir y quitar con la fila propia y sin hogar, lo compartido con el hogar que no se lee, corrige, quita ni cuenta al poner o al dejar en cero, el `409 presupuesto_compartido` al poner sobre uno compartido (también cuando llega a la vez, sin confirmar), qué categorías se presupuestan, otro mes y lo ajeno sin cambiar nada, ocho «Guardar» a la vez, dejar en cero (la marca de cada persona, idempotente, `en_cero` con un ingreso o un presupuesto y otra vez en cero, otro mes), la defensa contra CSRF, una persona menor y una cuenta borrada contra el repositorio, 401 y 403). `test/app/seg006_integracion_test.go` suma poner, corregir, quitar y dejar en cero a SEG-006, `test/app/csrf_integracion_test.go` pasa todo POST del inventario (también el de dejar en cero) por SEG-016, `test/app/csrf_put_delete_integracion_test.go` suma el `PUT` y el `DELETE` a SEG-016 y `test/app/rutas_test.go` lleva el inventario de rutas.

## Interpretación (US-62, `src/interpretacion`)

Convierte un texto escrito en español en una interpretación **con reglas y sin IA** (opción D, D-075, D-191). Es el puerto `Interpretador` de ADR-005 §5.1 y E12 §5.2 con su motor. La ruta HTTP que lo usa es [`POST /api/v1/movimientos/interpretacion`](#interpretar-un-texto-post-apiv1movimientosinterpretacion).

```go
type Interpretador interface {
	Interpretar(ctx context.Context, entrada Entrada) (Interpretacion, error)
}
type Entrada struct { Texto string; FechaReferencia time.Time }   // de la fecha solo cuenta el día
type Interpretacion struct {
	Monto *int64; Tipo Tipo; Fecha *time.Time; Categoria string; Intencion Intencion; ReglasVersion string
}
```

| Parte | Qué hace |
|---|---|
| `Interpretacion` | **Transitoria: nunca se guarda** (RN-001). `Monto` en **centavos** (D-082; las reglas dan pesos enteros y se multiplican por 100), `nil` si el texto no trae uno. Solo un texto con intención `registro` trae tipo, fecha (día en UTC) y categoría; una `pregunta` o una `recomendacion` los trae vacíos. La categoría es el nombre del catálogo: `RegistroServicio` la resuelve |
| `InterpretadorPorReglas` | El motor. Port a Go de `motor.py` (E11-PDC-D): normaliza (minúsculas, sin tildes, sustituciones) y aplica las reglas de `reglas.json` en orden de prioridad (intención, fecha, monto, tipo, categoría). **Reproduce D-1.0 sin tocar ninguna regla** (D-075 (4)). `NuevoPorReglas(reglas, ConPresupuesto(d))` |
| `ConjuntoDeReglas` | `CargarReglas(datos)` / `ReglasIncluidas()` leen `reglas.json`, expanden las macros `<<NOMBRE>>` y compilan cada patrón con **RE2** (`regexp`, tiempo lineal: sin ReDoS). **Falla al cargar**, no al interpretar, si un patrón sale del subconjunto portable (`EsPortable`) o no compila. Se carga una vez al arrancar y se comparte entre goroutines |
| `InterpretadorFalso` | Segunda implementación, con respuestas fijas (`Respuesta` y `Err`), para IAR-003 y para probar el flujo sin reglas |
| Límites (D-084 (2)) | **280 caracteres** (no bytes): más es `ErrTextoLargo`; vacío o solo espacios, `ErrTextoVacio`. **200 ms** por texto, con el contexto: `ErrTiempoAgotado`. RE2 no se puede interrumpir, así que el plazo se revisa entre etapas. Ante cualquier error la persona sigue con el formulario (RF-002) |
| `DetectorDeVariosMovimientos` | Heurística aparte (D-077 (4), E12 §6.3, E15 5.15): `ContarMontos(texto)` y `HayVarios(texto)` (dos o más). No usa el motor ni `reglas.json`. No cuenta fechas y días, la cantidad de una compra por precio, el valor de las cuotas ni el total explícito; es una heurística y se equivoca (DV-21 y DV-22). Su exactitud no se mide aquí: la mide E18 con un conjunto nuevo |
| `MontoAmbiguo(texto)` | D-084 (8): un número de 1 a 3 dígitos con un solo punto o una sola coma y 1 o 2 dígitos después («12.5», «12,50», «$8,5») se rechaza sin adivinar y devuelve las dos lecturas (`12.500` con punto de miles y `12,50` con coma decimal). No cuentan «8.500», «1.234,56», «12,5 mil», los porcentajes ni las fechas. Un número de cuatro dígitos o más antes de la coma («1234,50») no es ambiguo. **No cubre** «más de dos decimales» de E14 (por ejemplo «12,345»): lo lee el motor como siempre |
| Sin efectos | No guarda el texto ni lo registra (RN-001, RNF-005): el paquete no importa `log`, `slog`, `os`, red ni base de datos, y ningún error lleva el texto (lo comprueban las pruebas) |

**Dónde viven las reglas.** `reglas/reglas.json` es la fuente (con su SHA-256 en `reglas/SHA256SUMS`); `src/interpretacion/reglas.json` es una copia idéntica que va dentro del binario con `go:embed`, porque Go no embebe archivos de fuera de `api/` y la imagen solo copia `api/`. Una prueba y el pipeline de `reglas/` comprueban que sean idénticas. Ver [`reglas/README.md`](../reglas/README.md).

**Diferencias con el prototipo** (solo en entradas que el prototipo no resuelve: lanza una excepción o no tiene tope): un importe mayor que 2^53 pesos (o que desborda `float64`) da `Monto` `nil`; una fecha relativa fuera del calendario (año < 1) se ignora en vez de lanzar `OverflowError`; el UTF-8 inválido se sustituye por «�». Con las entradas de los dos conjuntos congelados y de 1 476 variaciones de los mensajes de desarrollo y de los autores externos (en mayúsculas, con otra fecha de referencia, con un «hace 2 días» agregado), la salida es idéntica.

**Pruebas** (`test/interpretacion`): **IAR-004** (misma salida que el prototipo, mensaje por mensaje, en los dos conjuntos, con el SHA-256 verificado antes); **IAR-001** (exactitud del código real contra RNF-006; imprime los porcentajes con `-v`); portabilidad RE2 (los 83 patrones compilan y están en el subconjunto portable); límites de 280 caracteres y de 200 ms; sin registro ni almacenamiento del texto; `InterpretadorFalso` cumple el puerto (IAR-003); `varios_test.go` (DV-01 a DV-22 de E15 5.15 y los montos ambiguos). La ruta se prueba en `test/registro` (ver arriba). La referencia está en `reglas/referencia/`.

### Preguntas guionadas del chat (`src/interpretacion/preguntas.json`)

La lista cerrada de preguntas que el chat responde sin pasar por la interpretación. Es un archivo propio del chat, aparte de `reglas.json`: las reglas D-1.0 no cambian ni su medición. Va dentro del binario con `go:embed` y lo lee `CargarPreguntas` con el mismo compilador de patrones de las reglas (macros `<<NOMBRE>>`, RE2 y subconjunto portable). Cada entrada tiene `herramienta` (la que responde), `pregunta` (el texto con que el chat la sugiere) y `patrones`.

- El texto de la persona se normaliza con `NormalizarPregunta` (minúsculas, sin tildes, diéresis ni signos, un solo espacio entre palabras; la «ñ» se compara como «n», a propósito, para quien escribe sin ñ, y lo que se muestra no cambia) y los patrones se leen sobre ese texto. Van anclados (`^…$`): una frase que no coincide no se adivina y sigue el camino de «registrar».
- Al cargar falla si falta la versión, si una entrada no trae herramienta, texto o patrones, si repite una herramienta, si un patrón no va anclado, si no es portable, o si los patrones de una entrada no reconocen su propia `pregunta`. El chat rechaza además una herramienta que el API no tiene (`chat.HerramientasGuionadas`).
- **Guías (CON-1, SC-E21-32 parte A):** `guia_empezar`, `guia_que_puedo_hacer`, `guia_ingreso`, `guia_gasto` y `guia_presupuesto` responden un texto fijo sobre cómo usar la app, sin IA y sin leer datos de la persona. Un texto con un monto («registrar ingreso 2 millones salario») no es una guía: sigue por `registrar`. Tampoco lo es una pregunta sobre sus finanzas («por dónde empiezo a pagar mis deudas»). Reconocen maneras distintas de pedir lo mismo, con errores de ortografía y abreviaturas. Los patrones se escribieron con [`ejemplos-de-guias.txt`](test/chat/ejemplos-de-guias.txt), que trae también mensajes parecidos que no deben recibir una guía, como «no sé qué hacer». **No se ajustan con las preguntas congeladas** de `test/chat`: esas solo miden.
- **`ingresos` (CON-16):** quien escribe que registra un ingreso («registrar ingreso 2 millones salario», «ingreso de 500 mil», «registrar mi sueldo de 2 millones») recibe un borrador de ingreso. Las reglas D-1.0 están congeladas y solo reconocen verbos como «me pagaron», así que el registro antepone la `pista` («recibí») al texto que le pasa al motor (`AclararIngreso`). No toca «ingreso al parque», que es una entrada, ni «el salario de la empleada». Vale igual en el chat y en el formulario (`POST /movimientos/interpretacion`). El aviso de varios movimientos y el monto ambiguo se leen del mensaje original.
- Las preguntas que leen datos son cuatro: `cuanto_queda`, `desglose`, `ultimos_movimientos` (también «mis últimos movimientos del mes», «de este mes», «este mes» y «en el mes»; y, como frase propia y no como palabra opcional, «últimos movimientos» sin «mis», con las mismas colas: «cuales son últimos movimientos» sigue por `registrar`. La agregó el dueño el 2026-12-22, después de la sesión 8 del celular, donde «ultimos movimientos» respondía «No entendimos eso.»; las tildes ya no contaban, faltaba la frase sin «mis») y `presupuesto_categoria`. La última es el patrón «cuanto me queda en …», o «cuanto me queda este mes en …» (de tres letras o más, con artículo opcional; «cuanto me queda este mes en el mes» sigue por `registrar`): el elector no sabe qué categorías ve la persona, así que quien decide si el nombre es una categoría suya es el servicio del chat; si no lo es, el texto sigue por «registrar». «cuanto me queda en el mes» sigue siendo `cuanto_queda`, que va primero.
- Para agregar una pregunta se escribe aquí, no en Go. Pruebas: `test/interpretacion/preguntas_test.go`, `test/chat/preguntas_test.go` y `test/chat/guias_test.go`.

### Textos del chat (`src/textos/chat.json`)

Todos los textos que responde el chat están en este archivo, también los de crisis y los de preocupación por la plata (E14-PPN 4.1.2.10, nota del 2026-12-28, que precisa D-160). Los aprueba el dueño. Lo fijo de la pantalla (saludo, cuadro de texto, botones) sigue en `diseno/textos/es.json`.

- `textos.Chat()` los entrega con nombre (`textos.Chat().Queda.Quedan`) y `textos.Con` llena los huecos `{monto}`.
- Va dentro del binario. Si falta un texto, sobra una clave o un hueco no es el esperado, el programa no arranca.
- Las preguntas que el chat sugiere siguen en `preguntas.json`, junto a los patrones que las reconocen: así una sugerencia siempre se puede responder.
- `nosabemos.fuera_de_tema` está aprobado y sin uso hasta CON-2: las reglas no distinguen lo que está fuera de tema.
- `desglose.otras` es también la fila «Otras» de `GET /api/v1/pulso`.
- Pruebas: `test/textos/chat_test.go`, y en `test/chat/guias_test.go` la que falla si un texto vuelve al código del chat.

### Persona en crisis (`src/interpretacion/crisis.json`)

Un mensaje de alguien que habla de hacerse daño o de no querer vivir, o que cuenta que lo amenazan o lo agreden, recibe solo un texto fijo aprobado por el dueño: sin borrador, botones ni sugerencias, aunque traiga un monto. Estar preocupado por la plata no es crisis («no puedo más con mis deudas»).

- **Va antes que todo y sin IA.** `POST /api/v1/chat/mensajes` lo comprueba antes del `Elector` (tampoco un modelo recibiría ese mensaje) y responde un bloque `texto`. `POST /api/v1/movimientos/interpretacion` lo comprueba antes del motor y responde `persona_en_crisis` con el mismo `texto`.
- **Las frases van en este archivo,** aparte de `reglas.json` (congelado), y el texto, en [`src/textos/chat.json`](#textos-del-chat-srctextoschatjson). `figuradas` se quita primero («me quiero morir de la risa»); después se busca `frases` en lo que queda. Si el archivo está mal, el programa no arranca.
- **La bitácora no lo distingue:** ese resultado se anota como `no_entendido`.
- **Es un borrador (`C-0.3`).** Una persona experta en salud mental revisa las frases y el texto **antes de abrir producción**. Las reglas no reconocen todas las formas de decirlo, y a veces responden este texto a una frase figurada. En una medición a ciegas del 2026-12-28, con mensajes sintéticos, reconocieron 68 de 80 mensajes de crisis y se equivocaron en 2 de 100 que no lo eran. Ese conjunto está [congelado](test/interpretacion/crisis-congelado-2026-12-28/README.md): las frases no se ajustan a él y una versión nueva se mide con otro.
- Pruebas: `test/interpretacion/crisis_test.go`, `test/chat/crisis_test.go` y `test/registro/interpretacion_test.go`.

### Preocupación por la plata (`src/interpretacion/preocupacion.json`)

A quien cuenta que sus deudas lo angustian («no puedo más con mis deudas») o que la plata no le alcanza, el chat le responde un texto fijo aprobado por el dueño, sin aconsejar y sin proponer un gasto. Con las deudas, también si trae un monto («debo 5 millones y no puedo más»).

- **La crisis gana:** `crisis.json` se comprueba antes.
- **Los dos llevan dos sugerencias:** «¿Cuánto me queda este mes?» y «¿En qué se me fue la plata?».
- Los textos están en [`src/textos/chat.json`](#textos-del-chat-srctextoschatjson).
- **Deudas:** dice «todavía»: **hay que cambiarlo cuando el chat muestre las deudas.**
- **No alcanza:** solo si el mensaje no trae un monto («no me alcanza la plata para el taxi, bus 3 mil» puede ser un gasto). Si el mensaje habla también de deudas, gana el de las deudas.
- Un registro normal no cambia: «pagué 200 mil de la deuda» sigue siendo un gasto. Si el mensaje cuenta un pago o un ingreso ya hecho, se sigue registrando aunque hable de deudas.
- **Solo en el chat.** `POST /api/v1/movimientos/interpretacion` no lo usa.
- Pruebas: `test/interpretacion/preocupacion_test.go` y `test/chat/preocupacion_test.go`.

### Interpretar un texto: `POST /api/v1/movimientos/interpretacion`

CU-03 (RF-001, RF-004). Nivel `requiere_autorizacion`, con la defensa contra CSRF de abajo, que pone el `Enrutador` (la ruta no la lleva); `TestElEnrutadorProtegeLaRutaDeInterpretacion` comprueba que sigue protegida y que un rechazo no llega al Interpretador. **No guarda nada** (RN-001): la persona revisa la propuesta en «Revisa y confirma» y, si confirma, el cliente guarda con `POST /api/v1/movimientos` y los campos que ella confirmó. Las reglas viven solo aquí (E17-ECO 4.7): el cliente muestra lo que recibe.

Cuerpo: `{"texto": "gasté 15 mil en almuerzo ayer"}`. Hasta **280 caracteres** (no bytes). La fecha de referencia es el hoy de Colombia (`Reloj`). `200` con `Cache-Control: no-store`; el resultado va siempre en `resultado`:

| `resultado` | Cuándo | Qué más trae | Qué muestra el cliente (E14-PPN 3.1) |
|---|---|---|---|
| `propuesta` | Un registro con monto | `tipo` (`gasto`/`ingreso`), `monto_centavos` (entero, D-082), `categoria` (`{id, nombre}` o `null`), `fecha` (`AAAA-MM-DD`), `varios_movimientos` | Llena el formulario y pasa a «Revisa y confirma» |
| `monto_ambiguo` | Un registro con un monto como «12.5» (D-084 (8)) | Lo mismo, con `monto_centavos: null`, y `lecturas_del_monto: {con_punto_de_miles, con_coma_decimal}` | «¿Quisiste decir $12.500 o $12,50?» en el campo Monto |
| `recomendacion` | Pide una recomendación financiera: RF-021, RE-001 (RP-027, RP-028) | nada | «Aquí no damos recomendaciones sobre créditos ni inversiones.» |
| `pregunta` | Una pregunta, no un registro (RF-044) | nada | «Aquí solo registramos movimientos.» |
| `persona_en_crisis` | Habla de hacerse daño, o la amenazan o agreden | `texto` | El `texto`, tal cual |
| `no_entendido` | Un registro sin monto (CU-03 2c) | nada | «No pudimos entender el texto.» |
| `tiempo_agotado` | Pasaron los 200 ms (D-084 (2)) | nada | Lo mismo: la persona sigue con el formulario (RF-002) |

- **Categoría.** Solo una que la persona ve (RN-011, RF-005): si la que sugiere el motor está oculta o no es apta para un menor, `categoria` es `null` y ella elige; nunca se cambia por otra. El motor no usa la base de datos; el servicio hace una lectura del catálogo visible.
- **Varios movimientos** (D-077): `varios_movimientos: true` cuando el detector cuenta dos o más montos; solo se propone el primero («Tomamos solo el primer movimiento. Registra los otros por separado.»). Es una pista, no una decisión: nada se guarda.
- **Con varios montos, sin categoría** (D-196, paso 1, provisional hasta la US-68): con `varios_movimientos: true` la `categoria` es `null`, porque el motor puede sacarla de otro movimiento que el del monto y la fecha («mercado 45 mil ayer y 12 mil de pasajes» daba «Transporte»). El monto y la fecha siguen siendo los del primero y la persona elige la categoría; el cliente no pasa a «Revisa y confirma» sin ella («Falta elegir la categoría.»). La regla vive en el servicio (`src/registro/interpretar.go`), no en el motor: `reglas.json` no cambia. `TestInterpretarConMasDeUnMontoDejaLaCategoriaVacia` lo prueba, también que con un solo monto la categoría se sigue proponiendo.
- Errores: `422 datos_invalidos` con `campos.texto` = `texto_requerido` (vacío, solo espacios o sin el campo) o `texto_largo` (más de 280 caracteres), sin llamar al motor; `400 solicitud_invalida` con un campo fuera del contrato; `403`/`415` de la defensa CSRF; `401`/`403` del acceso. Un fallo inesperado del interpretador o del catálogo es `500 error_interno`; el tiempo agotado **no** es un 500.
- **El texto no se registra ni se guarda.** El registro técnico solo lleva la petición y el `resultado`.
- **IAR-003 y RN-005.** El `Servicio` recibe el `Interpretador` con `ConInterpretador`: el motor, el falso o un espía. `test/registro/interpretacion_test.go` comprueba que cambiarlo no cambia ninguna otra función (el mismo recorrido de categorías, guardar, listar, detalle, corregir, borrar, próximas y pendientes da byte a byte lo mismo), y que ninguna ruta que no es la de interpretación lo llama (un espía que falla), también con todo el Enrutador y PostgreSQL (`interpretacion_integracion_test.go`): los montos, totales y repeticiones que calcula el API nunca pasan por él (RN-005).

## Gaps de la US-49

- **Origen detrás de un proxy:** el límite por origen usa la dirección de la conexión. Detrás de Azure Container Apps todos los pedidos llegarían con la dirección de su entrada y el límite se volvería de todos juntos. Es la fila 17 del primer despliegue (D-143 (4)): se confiará solo en la dirección que agregue esa entrada. No se lee `X-Forwarded-For` mientras tanto.
- **Texto del correo de recuperación:** asunto («Recupera el acceso a tu cuenta de Alcanzamos») y cuerpo en E14-PCP 4.4 bis, aprobados por el dueño (D-144). El pie es el de D-143.
- **Recuperar y cambiar la contraseña de un menor:** el menor no tiene correo (no hay enlace) y PN-73 le llega con I11, cuando exista su inicio de sesión; por ahora `requiere_autorizacion` lo deja fuera.
- **Hash de relleno y parámetros nuevos:** el hash de relleno se calcula al arrancar con los parámetros del `Hasheador`; si estos suben, hay que reiniciar para que el relleno los siga (la mejora de hashes ya existe, D-144, ver «Iniciar sesión»).
- **Inicio de sesión de menores y de cuentas con credencial temporal:** solo entra quien tiene correo (I11 suma el nombre de usuario; la exigencia de fijar contraseña propia, NM-14, tampoco está).
- **Respuesta `200` al iniciar sesión** (no `201`) y `204` al cerrar: E12 no fija el código; la web y Android solo dependen del cuerpo.
- **Menores:** una persona menor no tiene correo que verificar y su `Verificada` queda en falso: con `sin_verificar` fuera, no llega a ninguna ruta con sesión (tampoco a cerrarla, que es `sin_autorizacion` como dice E18-PPR SEG-010) hasta que I11 defina su ingreso. Hoy no hay forma de iniciar sesión como menor.
- **Recuperar con la cuenta sin verificar:** no se manda enlace y la respuesta es la misma. Quien no confirmó su correo no tiene contraseña que recuperar; vuelve a PN-58 y recibe un enlace nuevo (D-172 (2)).
- **Quien insiste con el correo de otra persona puede agotarle los correos de la hora (D-140 (2), D-172 (2)):** los tres correos por hora a una dirección valen para quien lo pide y para quien lo recibe, así que 3 pedidos de un atacante hacen que durante esa hora no salga el de la dueña. No le da acceso a nada y la dueña puede intentar de nuevo pasada la hora; la recuperación de acceso no se afecta (A-17). Es el costo de limitar el correo por dirección, decidido por el dueño.
- **Trabajo en segundo plano de PN-58 y PN-59:** una goroutine por pedido, acotada solo por los límites de origen (20 por hora cada uno) y no por una cola: con muchos orígenes distintos a la vez, la base recibe todos esos trabajos. La recuperación sí tiene cola y trabajadores (D-144); si el despliegue lo pide, `pedirVerificacion` puede pasar a la misma cola.
- **La espera corta y el límite de la hora dan el mismo código** (`demasiados_intentos`): E14 dice que comparten texto.
- **Contadores y réplicas:** los contadores de los límites y la espera de 30 segundos viven en la memoria de cada réplica (D-123): con varias, cada una cuenta aparte. No afecta a la sesión de mentira, que se reconoce sin estado.

## Imagen

- Dos etapas (la etapa de Node y la web embebida pasaron a la imagen de `ca-web`, ver [`web/README.md`](../web/README.md#imagen-de-ca-web)): `golang:1.27.5-alpine3.24` (digest `sha256:73ccbb50bd7aee45389a12248d61e76f144a841429551fd6208201b535b09868`, índice multiarquitectura, resuelto el 2026-12-22; el índice se publicó el 2026-12-11 a las 10:23 UTC y su imagen de linux/amd64, el 2026-12-08) compila un binario estático; `gcr.io/distroless/static-debian13:nonroot` lo ejecuta, fijada por digest `sha256:18f4cc26c9ffa7f20a359298be7deadac5c607c8e03a02b8119f1a5fc2f82c99` (índice multiarquitectura subido el 2026-10-23, D-161; se usa el más nuevo que cumple 7 días de antigüedad: el del 2026-11-12 todavía no los cumple).
- **El binario no embebe la web:** no hay `src/web` ni `//go:embed` de archivos estáticos. La web real la sirve `ca-web`, en su propia imagen, y el API responde `404` a todo lo que no es `/salud` ni `/api/`.
- El contexto es la raíz del monorepo; el `.dockerignore` de la raíz lo comparten las imágenes del API y de la web y deja pasar `api/`, `web/`, `diseno/` y el logo de `marca/`. La imagen del API solo copia `api/`. El pipeline (`plantillas/api.yml`) la construye sin publicarla, así que un `Dockerfile` roto falla el PR.
- Distroless no trae shell, así que no hay `HEALTHCHECK` ni comandos en forma de shell; la salud se consulta por `/salud` desde fuera.
- Corre como usuario 65532 (nonroot), sin root. El `ENTRYPOINT` es el binario.
- Go 1.27.5 (go.dev, 2026-12-22; SHA-256 del tarball `174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91`, fijado en `.azure-pipelines/plantillas/pasos/go.yml`). Corrige GO-2026-7037, GO-2026-7038, GO-2026-7039, GO-2026-7049, GO-2026-7051 y GO-2026-7052 (encoding/json, mime/multipart, net/http, net/http/httputil), que afectaban a 1.27.4; GO-2026-7051 y GO-2026-7052 también se corrigen en `golang.org/x/net` v0.64.0 (ver [Dependencias](#dependencias)).

## Base de datos y migraciones

### Dos formas de conectar (D-204 (1), D-123)

`bd.Conectar` es la única conexión del API a su base: la usan `api`, `tareas` y `migrar` (en Azure, `migrar` abre además la de Entra, ver abajo). Abre un pool de `pgx` v5 (`pgxpool`) y hace un ping. Toda conexión del pool fija `TimeZone=UTC` (E17 3.9), en las dos formas y aunque la URL o `PGTZ` pidan otra zona (A-05).

| Forma | Cuándo | Cómo conecta |
|---|---|---|
| **URL** | `BASE_DE_DATOS_URL` está y el proceso **no** corre en Azure (local, pruebas y el compose de `infra/local`) | La URL tal cual, con su contraseña y su `sslmode`. **Gana** a las variables de la identidad, que no se miran |
| **Identidad administrada** | `BASE_DE_DATOS_URL` falta (Azure; D-123) | `PGHOST`, `PGDATABASE`, `PGUSER` y `PGSSLMODE` arman el destino y la contraseña es un **token de Entra ID** de la identidad administrada de usuario cuyo client id es `AZURE_CLIENT_ID` |

**En Azure la URL no vale** (E11-INF 2.3 bis): llevaría una contraseña fija o una conexión sin `verify-full`. Si `BASE_DE_DATOS_URL` está y el proceso corre en Azure, `bd.ConfigurarPool` falla antes de abrir ninguna conexión, y con él el API, `tareas` y `migrar`. «Corre en Azure» es que esté definida alguna de `AZURE_CLIENT_ID` (la pone `infra/azure`), `IDENTITY_ENDPOINT` o `CONTAINER_APP_NAME` (las pone Container Apps en toda réplica, aunque alguien quite la primera); una en blanco no cuenta. El error nombra las variables y nunca repite la URL. Quien trabaje en local con alguna de esas variables en su terminal tiene que quitarla (`unset AZURE_CLIENT_ID`). La prueba de `infra/azure` que impide que la URL vuelva a la plantilla del API y de los trabajos **no está en este PR**: va en el #143, que toca `infra/azure`.

Con la identidad administrada:

- **Las cinco variables son obligatorias.** Si falta alguna, el error nombra todas las que faltan (y `BASE_DE_DATOS_URL` como la otra forma de conectar) y no se pide ningún token.
- **`PGSSLMODE` tiene que ser exactamente `verify-full`** (TLS con el certificado y el nombre del servidor verificados, sin alternativas más débiles). Cualquier otro valor (`require`, `verify-ca`, `prefer`…) se rechaza al arrancar: el token viaja como contraseña y no se manda por una conexión que no se verifica. Con la URL no se exige (en local no hay TLS).
- **El token se pide en cada conexión nueva del pool**, con `BeforeConnect` de `pgxpool` y el contexto de la conexión: una cancelación o un plazo cortan la petición. Alcance (`bd.AlcanceEntra`): `https://ossrdbms-aad.database.windows.net/.default`. La credencial es `azidentity.ManagedIdentityCredential` con el client id de `AZURE_CLIENT_ID`; `azidentity` guarda el token en memoria hasta que está por vencer, así que no toda conexión llega hasta Entra ID, y una conexión nueva después de la renovación lleva el token nuevo. Las conexiones abiertas no necesitan renovarse: el token solo se usa al autenticar.
- **Un error del token es un error de la conexión** (`obtener el token de Entra ID para PostgreSQL: …`, con la causa envuelta: `errors.Is` encuentra `context.Canceled`), también un token vacío. **El token nunca se escribe**: el paquete no registra nada y ningún error lo lleva; no se guarda en la configuración del pool, solo en la copia de cada conexión.
- **`migrar` conecta igual** y lo hará con la identidad que le den: en Azure, la del migrador (propia, distinta de la del API, D-204 (1)), con su `AZURE_CLIENT_ID` y su `PGUSER`; esa identidad es administradora de Entra del servidor. Además crea los roles de las aplicaciones (ver «Roles de las aplicaciones en PostgreSQL»). En Azure abre para eso una segunda conexión (`bd.ConectarEntra`), a la base `postgres` del mismo servidor, con la misma identidad, el mismo token y el mismo `verify-full`, sin ninguna variable nueva: las funciones de Entra solo existen en esa base. La cierra al terminar. El trabajo de Container Apps que lo corre es de `infra/`, no de esta carpeta.
- **La fuente de tokens se inyecta** (`bd.FuenteDeTokens`, `bd.NuevaFuente`, `bd.ConectarCon` y `bd.ConfigurarPool` reciben el entorno y la fábrica de fuentes), así que las pruebas (`test/bd/identidad_test.go`) usan una falsa y no tocan la red: configuración incompleta con cada variable, la prioridad de la URL, `verify-full`, error y cancelación del token, una petición por conexión nueva (y el token renovado), y que el token no sale en errores ni en el registro (`slog` ni `log`).
- **Qué no está probado aquí:** la conexión real con Entra ID y con PostgreSQL de Azure solo se prueba dentro de Azure. Todavía no hay ningún recurso creado: el despliegue espera la sesión de arquitectura de la infraestructura (D-204, nota del 2026-11-17). Hasta entonces, lo de esta carpeta está probado con la fuente falsa y la conexión real sigue sin verse.

### Roles de las aplicaciones en PostgreSQL

Ni el API ni las tareas se conectan como administrador. Sus identidades **no** son administradoras de Entra del servidor (lo son el migrador y `caj-psql`); cada una entra con un rol de PostgreSQL propio que le crea el migrador (`bd.RolDeLaAplicacion`, `src/bd/rol.go`), con lo justo. **Un rol por identidad, con el nombre exacto de su identidad de Entra, y nunca un rol compartido entre el API y las tareas** (E11-INF 2.4): así se revoca o se rota una sin tocar la otra. **Todos los roles de la lista reciben exactamente los mismos permisos mínimos**, los del API:

| Sobre | Permisos de cada rol de aplicación |
|---|---|
| Tablas de la aplicación (todas las de `public`, también las que traigan migraciones nuevas) | `SELECT`, `INSERT`, `UPDATE`, `DELETE` |
| Catálogo (`categoria`, `finalidad` y `moneda`, que solo cambian por migración) | `SELECT` |
| `goose_db_version` (control de las migraciones) | Ninguno |
| Esquema `public` | `USAGE`; sin `CREATE`: ningún DDL |
| Funciones del esquema | `EXECUTE`, que PostgreSQL da a `PUBLIC` y aquí no se revoca (las usan los disparadores y las consultas); no puede crear, cambiar ni borrar ninguna |
| Todo lo demás | `TRUNCATE`, `REFERENCES`, `TRIGGER`, secuencias, crear roles o bases: ninguno. El rol no es superusuario, ni administrador de Azure, ni `CREATEROLE`, `CREATEDB`, `REPLICATION` ni `BYPASSRLS`, y **no es miembro de ningún otro rol** (lo que heredara de uno, como `pg_read_all_data`, no se le puede quitar: por eso un rol con membresías se rechaza) |

**Contrato con `infra/azure`:** el migrador lee `ROLES_DE_APLICACION`, pares `<nombre de la identidad de Entra>=<object id>` separados por comas, por ejemplo `id-alcanzamos-api-uat-eus2=<guid>,id-alcanzamos-tareas-uat-eus2=<guid>`. En `infra/azure`, el trabajo del migrador recibe esa variable con las identidades `api` y `tareas`, y el `PGUSER` de `ca-api` y de `caj-tareas` es el nombre de su identidad. Se lee y se valida **entera antes de migrar** (una configuración mala, o un rol que ya existe con más de lo justo, no deja el esquema a medias ni crea ni toca ningún rol):

- En Azure (está definida alguna de las variables de «corre en Azure», ver arriba) la lista es **obligatoria**: vacía o en blanco es un error, y cada par lleva su object id. Fuera de Azure puede faltar la lista (no se crea nada) y el object id de cada par (el rol se crea con `CREATE ROLE`): se conserva la diferencia de antes entre local y Azure.
- Cada nombre pasa la regla de nombres de abajo; cada object id, si está, es un GUID. Una entrada vacía (`a,,b`, una coma de más), sin nombre (`=<guid>`) o con más de un `=` rechaza la lista entera.
- **Un rol por identidad:** el mismo nombre dos veces (sin distinguir mayúsculas) o el mismo object id con dos nombres se rechaza. Es la forma de impedir un rol compartido entre el API y las tareas. `AsegurarRoles` repite esta validación sobre la lista antes de crear nada.
- **Contra quien de verdad conectó, y contra el estado de la base, antes de migrar:** `migrar` conecta, lee `current_user` de esa conexión (no `PGUSER`, que con `BASE_DE_DATOS_URL` puede estar vacío o ser otro) y corre `bd.ValidarRoles` antes de aplicar ninguna migración: la lista entera contra los nombres reservados y contra `current_user`, y cada rol que ya existe contra los puntos 2 y 3 de abajo. Es de solo lectura: no crea ni toca nada. Una lista que incluya al usuario que conecta, o un rol que ya existe con más de lo justo, falla **antes** de migrar y nombra `ROLES_DE_APLICACION`.
- `ROL_API` y `ROL_API_OBJECT_ID` ya no se leen. Si alguna sigue definida (no en blanco), `migrar` falla nombrándola y diciendo que use `ROLES_DE_APLICACION`, en vez de ignorarla en silencio y dejar a esa identidad sin rol.

Con todo eso revisado, `migrar` migra y después hace esto **para cada rol de la lista, en el orden dado** (cada vuelta escribe «rol de la aplicación asegurado» con el nombre):

1. Si el rol no existe, lo crea. En Azure, con la función de Entra `pgaadauth_create_principal_with_oid(nombre, object id, 'service', false, false)` (identidad administrada, sin administración, sin MFA); fuera de Azure, con `CREATE ROLE … LOGIN` (local y pruebas, sin contraseña). **Los roles de Entra se crean y se comprueban desde la base `postgres` del servidor**, porque `pgaadauth_create_principal_with_oid` y `pgaadauth_list_principals` solo existen ahí (con la conexión de la base de la aplicación, Azure responde «function … does not exist», SQLSTATE 42883); los roles son de todo el servidor, así que valen en la base de la aplicación. Las migraciones, los permisos y las demás revisiones siguen en la base de la aplicación.
2. Si el rol ya existe, solo se acepta si cumple las tres cosas; si no, **falla sin tocar nada de ese rol** y dice cuál:
   - **Sin administración:** ni el rol ni un rol del que es miembro es superusuario, `CREATEROLE`, `CREATEDB`, `REPLICATION`, `BYPASSRLS` o `azure_pg_admin`.
   - **Sin membresías:** no es miembro de **ningún** otro rol (`pg_auth_members`), tampoco de los predefinidos (`pg_read_all_data`…) ni de un grupo común con `CREATE` o `TRUNCATE`. El error nombra al grupo. **No se quita la membresía en silencio:** quitarla es de quien la dio (`REVOKE <grupo> FROM <rol>`), y después se vuelve a correr `migrar`. Revocar solo los permisos directos del rol no quitaría lo que hereda.
   - **En Azure, ligado a su object id:** el rol tiene que ser un principal de Entra (figurar en `pgaadauth_list_principals(false)`) con el object id configurado, sin distinguir mayúsculas. Un rol con el mismo nombre y otro object id, o que no es de Entra, se rechaza: otra identidad no puede quedarse con los permisos de la aplicación. Las firmas salen del catálogo de la base `postgres` de UAT (Azure Database for PostgreSQL 18, 2026-12-27, con `pg_get_function_result` y `pg_get_function_arguments`): `pgaadauth_list_principals(boolean)` devuelve `TABLE(rolname name, principaltype text, objectid text, tenantid text, ismfa integer, isadmin integer)` y `pgaadauth_create_principal_with_oid` recibe `(rolename text, objectid text, objecttype text, isadmin boolean, ismfa boolean, tenantid text DEFAULT NULL::text, skipvalidation boolean DEFAULT false)` y devuelve `text`. La [documentación de Microsoft](https://learn.microsoft.com/en-us/azure/postgresql/security/security-manage-entra-users) da otros nombres de columnas (`rolename`, `objectId`); mandan los del catálogo, y la función falsa de las pruebas de integración tiene esas mismas firmas. **El código lee las columnas por nombre, no por posición:** busca `rolname` y `objectid` entre las columnas que devuelve la consulta (`rows.FieldDescriptions()`), así que otro orden no importa. **Falla cerrado** (el rol se rechaza sin tocarlo y el error nombra al rol, la función y la columna) si falta alguna de las dos, si una aparece más de una vez, si `objectid` no llega como texto, y también si la lista viene sin filas. La búsqueda no distingue mayúsculas (`objectId` o `objectid`), porque la página no dice cómo quedan en el catálogo las mayúsculas de `principalType`, `objectId` y las demás (sin comillas PostgreSQL las plegaría a minúsculas) y exigir una sola forma rechazaría en UAT un rol legítimo; el resto del nombre tiene que ser exacto. Si difieren, `migrar` falla cerrado con el nombre de la columna que falta y hay que corregir las dos constantes de `src/bd/rol.go`, no relajar la lectura.

   Antes de tocar nada se revisa la lista entera (`ValidarRoles` otra vez, dentro de `AsegurarRoles`): un rol malo no deja asegurado ni creado a uno bueno que vaya antes. Un fallo después de revisar (la creación, los permisos) sí puede dejar asegurados los anteriores; volver a correr `migrar` termina el resto (todo es idempotente).
3. Quita todo lo que el rol tenga sobre las tablas y el esquema y le da exactamente lo de la tabla de arriba. Cada `migrar` lo repite, así una tabla nueva (de una migración nueva) queda cubierta para todos los roles y un permiso dado de más se va.

El nombre de cada rol se valida antes de llegar a SQL: empieza con una letra, lleva solo letras, números, punto, guion y guion bajo (hasta 63), no es uno reservado (`postgres`, `public`, `pg_*`, `azure*`…) y no es el del propio migrador. Esa comparación se hace contra el usuario que de verdad conectó (`current_user`), antes de migrar; `PGUSER` puede faltar o ser otro con la URL. Si `PGUSER` viene, también se rechaza al leer la lista, pero eso es solo un aviso temprano: la protección es la de `current_user`.

Pruebas: `test/bd/rol_test.go` (la lectura de `ROLES_DE_APLICACION`, sin PostgreSQL: Azure y fuera, object ids, entradas mal formadas, repetidos, variables viejas, nombres peligrosos) y `test/bd/rol_integracion_test.go` y `test/app/rol_integracion_test.go` (con PostgreSQL). Las de permisos corren **para cada rol de la lista** (`api` y `tareas`): la tabla de permisos, lo que la aplicación hace de verdad, DDL y administración rechazados con `42501`, idempotencia y tablas nuevas, y la llamada a la función de Entra con una copia local de ella. **La copia de las funciones de Entra se crea solo en la base `postgres` del servidor de pruebas, como en Azure** (la base de la prueba no las tiene, y un candado consultivo reserva esa base compartida mientras dura cada prueba): las pruebas comprueban que el código las llama por la conexión de Entra, que los permisos quedan en la base de la aplicación y no en `postgres`, que sin esa conexión un rol de Azure falla cerrado sin crear ni tocar nada, y que `bd.ConectarEntraCon` llega a la base `postgres` del mismo servidor (`test/bd/identidad_test.go` comprueba, sin PostgreSQL, que esa conexión es la de la aplicación con otra base). Además: una lista con un rol compartido o un nombre malo no crea ninguno; los roles no se afectan entre sí; rol con administración rechazado; **rol miembro de otro rechazado sin tocarlo, para `api` y `tareas`** (`pg_read_all_data`, un grupo común con `CREATE` en el esquema, uno con `TRUNCATE` y uno sin permisos); **en Azure, un rol existente con otro object id o que no es de Entra rechazado** (con una copia local de `pgaadauth_list_principals` con los nombres de columna que documenta Microsoft, en mayúsculas y minúsculas); **la lista de Entra se lee por nombre y falla cerrado, para `api` y `tareas`**: columnas en otro orden o en minúsculas se aceptan, y sin `objectId` o sin `rolename` (ausente, renombrada, repetida, que no es texto o con la lista vacía) el rol se rechaza nombrando la columna, también en la validación de solo lectura de `migrar`; nombres peligrosos; y `migrar` de punta a punta, con la lista buena y con las malas, también con `PGUSER` vacío y la lista igual al usuario que conecta, y con un rol miembro de `pg_read_all_data`: las dos fallan antes de migrar, sin tablas. Se comprobó además, una vez (con un solo rol, antes de generalizar la lista), el conjunto de pruebas de integración corriendo con el rol del API en vez del dueño: todo lo que falló fue de las pruebas mismas (sus montajes crean funciones, secuencias o tablas, renombran tablas, leen `goose_db_version` o bloquean filas del catálogo), ninguna ruta del API pidió un permiso de más. Las tareas (`api tareas`) corren el mismo código y las mismas tablas, así que esa comprobación no se repitió con su rol. Hay dos cosas que PostgreSQL deja a todo el que se conecta y que estos roles conservan: crear tablas temporales (`TEMPORARY` sobre la base es de `PUBLIC`) y ejecutar las funciones del esquema. **Qué no está probado aquí:** las funciones de Entra reales (`pgaadauth_create_principal_with_oid` y `pgaadauth_list_principals`: sus columnas, con su mayúscula y su tipo exactos, y que un rol creado así no nazca como miembro de otro, lo que esta revisión rechazaría) y los permisos de `azure_pg_admin` solo se comprueban en Azure, en UAT. Que el `PGUSER` de `ca-api` y de `caj-tareas` coincida con estos nombres lo comprueba `infra/azure`, no esta carpeta: esa prueba va en el #143, no en este PR. Lo que PostgreSQL da a `PUBLIC` (tablas temporales, `EXECUTE` de las funciones) no se revoca.

### Migraciones

- `goose` v3 se usa como biblioteca. Las migraciones van embebidas en el binario (`embed`).
- `api migrar` aplica las migraciones pendientes y termina. Usa la misma conexión que el API (arriba).
- `0001_esquema_inicial.sql`, `0002_catalogo.sql`, `0003_ingreso_anterior.sql` (la columna `credencial.ingreso_anterior`, D-134), `0004_presupuesto_en_cero.sql` (la tabla `presupuesto_en_cero`, la marca de «Dejar el presupuesto en cero», US-77) `0005_transmision_a_encargados.sql` (la finalidad necesaria `transmision_a_encargados`, US-67, SC-E21-25) `0006_aviso_de_purga.sql` (la columna `perfil_adulto.aviso_de_purga_en`, ítem 294, D-203) `0007_autorizacion_reemplazada.sql` (la columna `autorizacion.reemplazada_en` y el índice de las vigentes que la excluye, bug 308, D-210) `0008_integridad_e_indices.sql` (borrar un recurrente conserva la fecha de sus movimientos y tres índices, US-103, D-219) `0009_moneda.sql` (el catálogo `moneda` y `moneda_codigo` en las 8 tablas con importes, US-102, D-219) y `0010_clave_idempotencia.sql` (la columna `clave_idempotencia` y su restricción única por persona en `movimiento` y en `movimiento_recurrente`, D-228, SC-E21-27) son copia idéntica de las de E13 (D-122). No se editan aquí. Si hay que cambiar algo, el cambio vuelve primero a E13, con nota fechada y versión nueva. **`0004` nace aquí** (decisión del dueño en la US-77, E14-PPA 4.2): su copia y su nota están en E13 v1.18, 4.2.

| Archivo | SHA-256 (igual en E13 y aquí) |
|---|---|
| `migraciones/0001_esquema_inicial.sql` | `1244bc98f8218c202851a2a7cc18ae212b0c5a316d9238220e55ff48f351ab30` |
| `migraciones/0002_catalogo.sql` | `f95c1a03e3a956cec11b448d913ebb79df5c96c72f1e475b446a35566c36de3b` |
| `migraciones/0003_ingreso_anterior.sql` | `005fb34328e7ab1a2bc2842ffa722b7b2f3fb3382e4adbdc216ed6a7c0ff87c5` |
| `migraciones/0004_presupuesto_en_cero.sql` | `f6dc137db7f1e67d9bcbb1f535d571b9da76b1a1ec8bb0ee4b55b14cf6ca4a24` |
| `migraciones/0005_transmision_a_encargados.sql` | `26428c5541ae9d2de12400101280c7e9acb271b73e3529387f1b2682befa3259` |
| `migraciones/0006_aviso_de_purga.sql` | `7b4b52251afd2092a86b5eb47af459665db5d00103dc7bae9ba697d62b7094f0` |
| `migraciones/0007_autorizacion_reemplazada.sql` | `18251cdf29dc42f7336517998e076666a2ee6d0b3f2072c7083adb2d6bdfde78` |
| `migraciones/0008_integridad_e_indices.sql` | `6ec4e2d134146667752af4a35b06bada14cf6af7355d7b30ea4340dc5085b328` |
| `migraciones/0009_moneda.sql` | `0682f54ba45d23397249f5541dc99bfa5835138178593782464fedbb02c8294f` |
| `migraciones/0010_clave_idempotencia.sql` | `625910e641430f76f8987dbfe49fc33a8d770aa0a02265aff21bf00afd30fbb4` |

`test/migraciones/migraciones_test.go` compara el SHA-256 de cada archivo embebido con el de esta tabla. `TestMigracion0003AgregaYQuitaIngresoAnterior` comprueba que la columna (`timestamptz`) existe tras subir y no existe tras bajar solo esa migración (baja antes la `0007`, la `0006`, la `0005` y la `0004`, que van después). `TestMigracion0004CreaYQuitaPresupuestoEnCero` comprueba las columnas y las restricciones de `presupuesto_en_cero` (día 1, una por persona y mes, solo con perfil de adulta y el `CASCADE` al borrar la cuenta), que bajar solo esa migración la quita sin tocar `presupuesto` ni el catálogo, y que vuelve a subir.

**`0005` nace aquí** (US-67): solo siembra `transmision_a_encargados` (necesaria, activa) en `finalidad`, sin cambio de esquema; el catálogo pasa de 7 a 8 finalidades. Su copia idéntica y su nota fechada están en E13 v1.19, 5.3 y 5.8. `TestMigracion0005SiembraYQuitaLaTransmisionAEncargados` comprueba la fila tras subir, que bajar solo esa migración la quita y deja las 7 de `0002`, y que **bajar falla si ya hay autorizaciones de esa finalidad** (`fk_autorizacion_finalidad` es `RESTRICT`: la prueba de lo que la persona aceptó no se borra al bajar). El Down de `0002` tiene la misma restricción.

**`0006` nace aquí** (ítem 294, D-203): una columna `perfil_adulto.aviso_de_purga_en timestamptz NULL`, sin valor por defecto, así que las cuentas que ya existen nacen sin aviso y la primera pasada de la tarea después de desplegar avisa a las que ya pasaron el día 5. Como `0003`, es un `ALTER TABLE … ADD COLUMN` con su `COMMENT`; el esquema no define roles ni permisos (no hay `GRANT` en ninguna migración), así que no suma ninguno. Su copia idéntica y la nota fechada en E13 las lleva el repositorio de documentos. `TestMigracion0006AgregaYQuitaElAvisoDePurga` comprueba el tipo (`timestamptz`), que admite nulo, su comentario, que una cuenta nueva nace sin aviso, que bajar solo esa migración la quita sin tocar el perfil ni el catálogo y que vuelve a subir.

**`0007` nace aquí** (bug 308, D-210): una columna `autorizacion.reemplazada_en timestamptz NULL` (sin valor por defecto, con `COMMENT` y `CHECK (reemplazada_en IS NULL OR reemplazada_en >= otorgada_en)`) y el índice único de las vigentes `ix_autorizacion_vigente`, con el mismo nombre, pasa de `WHERE retirada_en IS NULL` a `WHERE retirada_en IS NULL AND reemplazada_en IS NULL`. Es aditiva: **no cambia ninguna fila** (la columna nace vacía y las vigentes de antes siguen siéndolo), no cambia roles ni permisos y no hay nada desplegado que dependa del índice de antes. La aceptación que reemplaza una versión nueva no se marca como retirada: la persona no retiró nada. Su Down vuelve a crear el índice de la `0001` y quita la columna, y **falla si alguna finalidad de una persona tiene una fila reemplazada y otra vigente** (el índice de antes exige una sola): la prueba de lo que la persona aceptó no se borra al bajar. Su copia idéntica y la nota fechada en E13 las lleva el repositorio de documentos. `TestMigracion0007AgregaLaColumnaReemplazadaYElIndiceDeLasVigentes` comprueba, sobre una base con datos de la `0006`, que subir no cambia ninguna fila, el tipo y que admite nulo, el comentario, el índice nuevo (dos vigentes de una finalidad no caben; una reemplazada y una vigente, sí), el `CHECK`, que bajar con una reemplazada y una vigente falla sin dejar cambios a medias y que sin ella baja y vuelve a subir.

**`0008` nace aquí** (US-103, D-219 y D-220): **BD-03.** Borrar un `movimiento_recurrente` que ya generó movimientos fallaba con `23514 ck_movimiento_recurrencia`: la llave `fk_movimiento_recurrente_id` ya era `ON DELETE SET NULL`, pero el CHECK exigía `recurrente_id` y `fecha_programada` nulos o no nulos a la vez, y el `SET NULL` dejaba la fecha. Ahora el CHECK es `(recurrente_id IS NULL OR fecha_programada IS NOT NULL) AND (fecha_programada IS NULL OR tipo <> 'aporte')`: un movimiento con recurrente lleva siempre su fecha, la fecha puede quedar sin recurrente y nunca hay fecha programada en un aporte. La llave no cambia. `uq_movimiento_recurrente_programada` sigue igual (un recurrente no repite fecha; con `recurrente_id` nulo, nulo no choca con nulo). **BD-05 y BD-06**: `ix_invitacion_aceptada_por` (parcial, `WHERE aceptada_por IS NOT NULL`), `ix_propuesta_proponente` y `ix_movimiento_persona_categoria_fecha (persona_id, categoria_id, fecha)`; este último sirve al filtro por categoría de la lista de Movimientos (`src/pg/movimientos_consulta.go`: `persona_id = $1 AND fecha >= $2 AND fecha < $3 AND ($4 IS NULL OR categoria_id = $4)`; el orden `fecha DESC, creado_en DESC, id DESC` lo termina un `Sort` sobre las filas del mes, que son pocas). Los demás `categoria_id` no tienen índice porque ninguna consulta los pide (BD-06). Es aditiva: **no cambia ninguna fila** (todo dato que cumplía el CHECK de antes cumple el nuevo) y no cambia roles ni permisos. Su Down vuelve al CHECK de la `0001`, quita los índices y **falla con un mensaje que nombra `fecha_programada` y `recurrente_id` si ya hay movimientos con fecha y sin recurrente**: esas fechas no se borran en silencio. **BD-02**: `ck_persona_preferencias` exige que `persona.preferencias` sea un objeto JSON con todos los valores booleanos (`jsonb_path_exists(preferencias, 'strict $.* ? (@.type() != "boolean")')`; en `strict`, porque en `lax` una lista como `{"a": [true]}` pasaría); no hay lista cerrada de claves, la fija la historia de PN-67; si una fila ya tiene un valor no booleano, subir falla nombrando la restricción. **BD-04**: sin cambio de esquema; la historia que construya `clave_grupo` la arma sin el nombre de la categoría, con `categoria_id`. `TestMigracion0008BorrarUnRecurrenteConservaLaFechaProgramada` (sobre una base con datos de la `0007`: antes de subir el borrado falla; subir no cambia ninguna fila; borrar el recurrente conserva los movimientos con su fecha y `recurrente_id` nulo sin tocar los de otros, y el CHECK y el `UNIQUE` siguen rechazando lo que rechazaban), `TestMigracion0008BajarSeNiegaSiHayFechasSinRecurrente`, `TestMigracion0008CreaLosIndices` (incluye el plan de la lista filtrada por categoría) `TestMigracion0008NoCambiaOtrasTablas`, `TestMigracion0008PreferenciasSoloAceptaValoresBooleanos` y `TestMigracion0008PreferenciasSobreDatosCargados`, en `test/bd/integridad_indices_integracion_test.go`.

**`0009` nace aquí** (US-102, D-219): **BD-01.** La tabla `moneda` (`codigo`, `numero`, `nombre` en inglés, `decimales`, `habilitada`) trae 155 monedas de la lista «list one» de ISO 4217 de SIX Group (versión del 2026-09-17): una por código, sin fondos (marca `IsFund` de SIX) ni monedas sin unidad menor (metales, códigos de prueba y de «sin moneda»); el criterio y la fuente están en el encabezado de la migración. Solo `COP` está habilitada (`ck_moneda_solo_cop`: habilitar otra falla hasta que el código use `moneda.decimales` en vez de 100) y `COP` tiene 2 decimales. `COP` no se deshabilita (`ck_moneda_cop_habilitada`) ni se borra, no cambia de código y el catálogo no se vacía (disparadores `tr_moneda_cop_intocable` y `tr_moneda_sin_vaciar`, `23514`): la llave `RESTRICT` solo la protegía mientras hubiera filas. **Permisos:** `moneda` está en `tablasDeSoloLectura` (`src/bd/rol.go`), como `categoria` y `finalidad`: los roles de la aplicación solo tienen `SELECT` (una tabla nueva que no esté ahí recibe `INSERT`, `UPDATE` y `DELETE`); la prueba de roles lo comprueba. Las 8 tablas con importes (`persona`, `perfil_adulto`, `movimiento_recurrente`, `movimiento`, `meta`, `presupuesto`, `extracto_tarjeta` y `deuda`) ganan `moneda_codigo char(3) NOT NULL DEFAULT 'COP'` con llave a `moneda` (`ON DELETE RESTRICT`) y un disparador que rechaza una moneda no habilitada al insertar o actualizar (`23514`). Las filas que ya existen quedan en `COP` y ninguna otra columna cambia. **El API no la expone**: el JSON, la exportación y las apps no cambian y los `INSERT` no nombran la columna (la base pone `COP`). Su Down quita disparadores, función, columnas y catálogo sin perder datos. `TestMigracion0009MonedaSobreDatosCargados`, en `test/bd/moneda_integracion_test.go`, siembra las 8 tablas con la forma de la `0008`, sube, y comprueba que toda fila queda en `COP` sin otro cambio, las 155 monedas, `COP` con 2 decimales, que habilitar otra falla, que una moneda no habilitada o desconocida se rechaza al insertar y al actualizar en las 8 tablas, y que baja y vuelve a subir. Su copia idéntica y la nota fechada en E13 las lleva el repositorio de documentos.

**`0010` nace aquí** (D-228, SC-E21-27): la clave de idempotencia del guardado. `movimiento` y `movimiento_recurrente` ganan `clave_idempotencia uuid NULL`, sin valor por defecto, y cada una `UNIQUE (persona_id, clave_idempotencia)` (`uq_movimiento_persona_clave_idempotencia` y `uq_movimiento_recurrente_persona_clave_idempotencia`): **por persona**, no de toda la tabla, para que una clave repetida por otra persona nunca devuelva una fila ajena. Es el único cambio de base que trae el chat: **no hay tabla de borradores** (el borrador vive en el teléfono). Es `NULL` en todo lo que no sale de un borrador y en todas las filas que ya existen; en PostgreSQL los nulos no chocan, así que no hace falta una condición (tampoco para lo compartido que dejó una cuenta borrada, `persona_id` nulo). **No cambia roles ni permisos** (no hay tabla nueva: los roles de la aplicación ya tienen `SELECT`, `INSERT`, `UPDATE` y `DELETE` sobre las dos tablas). **Peso:** la restricción crea un índice, que cuesta unos 20 MB por 504.000 movimientos con la clave nula y 24 MB con todas llenas (medido en E13, 5.10); se dejó la restricción simple y no un índice único parcial. Agregarla construye el índice sobre toda la tabla y la bloquea mientras dura. Su Down quita las restricciones y las columnas: conserva los movimientos y las repeticiones, pero un reintento de un guardado anterior a la baja ya no se reconocería. El código la usa en `pg.Movimientos.Guardar` (el candado consultivo por persona y clave, la búsqueda previa con la comparación del contenido y `ON CONFLICT (persona_id, clave_idempotencia) DO NOTHING` como red de la restricción) y en `registro.Servicio.Registrar` (ver «Guardar un movimiento»). `TestMigracion0010ClaveDeIdempotenciaSobreDatosCargados`, en `test/bd/clave_idempotencia_integracion_test.go`, siembra las dos tablas con la forma de la `0009`, sube y comprueba que ninguna fila cambia y que todas quedan con la clave nula, el tipo, la nulidad, el comentario y la restricción de cada tabla, y que baja y vuelve a subir; `TestLaClaveDeIdempotenciaEsUnicaPorPersonaEnLasDosTablas` comprueba la unicidad por persona, los nulos y `ON CONFLICT`. Su copia idéntica y la nota fechada en E13 las lleva el repositorio de documentos.

`0004_presupuesto_en_cero.sql`:

```sql
CREATE TABLE presupuesto_en_cero (
    persona_id uuid NOT NULL,
    periodo date NOT NULL,
    creado_en timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_presupuesto_en_cero PRIMARY KEY (persona_id, periodo),
    CONSTRAINT ck_presupuesto_en_cero_periodo CHECK (EXTRACT(day FROM periodo) = 1),
    CONSTRAINT fk_presupuesto_en_cero_persona_id FOREIGN KEY (persona_id) REFERENCES perfil_adulto (persona_id) ON DELETE CASCADE
);
-- Down: DROP TABLE IF EXISTS presupuesto_en_cero;
```

Prueba de integración (PostgreSQL 18 del compose local; deja la base sin tablas):

```sh
POSTGRES_PORT=55432 docker compose -f infra/local/compose.yaml --env-file infra/local/.env.example up -d --wait postgres
cd api
BASE_DE_DATOS_URL=postgres://alcanzamos:solo-local@127.0.0.1:55432/alcanzamos go test -race -tags integration ./...
docker compose -f ../infra/local/compose.yaml --env-file ../infra/local/.env.example down -v
```

## Cobertura y barrera del pipeline (E17-ECO 5.5, D-146, D-148, D-149)

Las pruebas viven en `test/` y miden `src/` con `-coverpkg=./src/...`. Las dos listas de paquetes son explícitas (E17-ECO 5.5) y se comparan por ruta completa relativa a `src/` (`cmd/api` es ese paquete; `cmd` solo no lo es). El pipeline `api` (`.azure-pipelines/api.yml`) falla si:

- el grupo **núcleo y seguridad** (`nucleo` cuando exista, `seguridad`, `argon2id`, `sesion`, `servidor`, `autenticacion`, `cuenta`, D-151, `autorizacion`, US-50, `fechas` y `registro`, US-51, `interpretacion`, US-62, y `presupuesto`, US-77) queda bajo **90 %**;
- el grupo **resto del API** (`app`, `bd`, `cmd/api`, `config`, `correo`, `pg`, `reloj` y `tareas`) queda bajo **75 %**;
- algún grupo queda bajo la base de `test/cobertura-base.json` (sin bajar respecto de `main`). Un PR que sube la cobertura puede subir la base (valores con un decimal, redondeados hacia abajo); **nunca bajarla**;
- aparece un paquete de `src/` que **no está en ninguna de las dos listas**. Se busca en el perfil de cobertura y también en un recorrido de las carpetas de `src/` con archivos `.go` (tercer argumento de `medir`), así que un paquete sin pruebas tampoco pasa. Hay que clasificarlo en E17-ECO 5.5 y en `cobertura.py`. Un paquete nuevo de seguridad no cae al 75 % sin que nadie lo note. `nucleo` puede no existir todavía: su ausencia no falla.

El recorrido ignora los archivos `.go` con `//go:build ignore` (generadores que se corren con `go run`, como `src/seguridad/datos/generar_es.go`): no forman parte de ningún paquete.

Para correr la barrera en local, con el PostgreSQL del compose (ver arriba) y desde la raíz del monorepo:

```sh
cd api
export BASE_DE_DATOS_URL=postgres://alcanzamos:solo-local@127.0.0.1:55432/alcanzamos?sslmode=disable
go run ./src/cmd/api migrar
go test -count=1 -p 1 -tags integration -coverpkg=./src/... -coverprofile=c.out ./test/...
cd ..
python3 -I -B .azure-pipelines/pruebas/cobertura.py medir api/c.out api/test/cobertura-base.json api/src
python3 -I -B .azure-pipelines/pruebas/cobertura.py probar   # prueba del propio script
```

La salida es una tabla por grupo y por paquete; el código de salida es 1 si algo falla. `c.out` no se confirma. Sin PostgreSQL las pruebas de integración se saltan y la cobertura sale más baja de lo que el pipeline mide.

## Pruebas de escritorio de E15 (EXA-006, D-111, D-181)

Regla fuerte de D-111 (Q-13): cada id de E15 existe como subprueba `t.Run("<id>", …)` y pasa. EXA-006 se cumple **por algoritmo**, no de una vez (D-181): **cada historia que construye un algoritmo de E15 trae todas sus filas como subpruebas con su id, y pasan** (E17-ECO paso 41). Hoy el API implementa el 5.2 y el 5.15. El 5.2 (`src/fechas`, con `src/registro`) tiene sus 23 ids (FP-01 a FP-23) en `test/fechas`, bajo `TestFP` (`go test ./test/fechas -run 'TestFP/^FP-17$' -v`). El 5.15, el detector de varios movimientos (`src/interpretacion`), tiene sus 22 ids (DV-01 a DV-22) en `test/interpretacion/varios_test.go`. Los otros 17 algoritmos (241 ids) entran con la historia que los construya.

`test/e15` lo vigila (`TestEXA_006…`): lee `test/e15/ids.json`, una copia de los ids de E15 (los documentos están en otro repositorio y el pipeline no los ve), y falla si a un prefijo de `construidos` le falta una subprueba, o si alguna subprueba con forma de id de E15 usa un id que E15 no tiene. **Agregar el prefijo a `construidos` en `ids.json` es parte de la historia que construye el algoritmo.** Si cambia E15 (una fila nueva o retirada), se regenera la copia con el repositorio de documentos al lado:

```sh
python3 -I -B api/test/e15/generar_ids.py <documentos>/docs/adso/proyecto/03-diseno/E15-diseno-algoritmico/01-diseno-algoritmico.md > /tmp/ids.json && mv /tmp/ids.json api/test/e15/ids.json
```

El generador solo lee E15, usa la lógica de `e18-ids-e15.py` y conserva la lista `construidos` del archivo actual.

## Análisis estático (golangci-lint)

El pipeline `api` corre `go vet ./...` y después `go tool golangci-lint run` (v2.15.0, publicado el 2026-10-16), con la configuración `api/.golangci.yml`. La herramienta es una directiva `tool` de `go.mod` (D-161), como `govulncheck`: no se instala nada aparte, no entra en el binario del API y no está en `src/`. Activa solo los cuatro analizadores de E17-ECO 3.5 (`Q-2`, D-110): `errcheck` (con `check-blank`: también marca `_ = f()`), `staticcheck`, `asciicheck` y `depguard`. Reglas de `depguard` (E17 3.2): el núcleo (`reloj`, `fechas`) no importa paquetes del proyecto, `seguridad` no importa módulos de negocio, y ningún módulo ni `seguridad` importa `pg`, `bd`, `app` ni `pgx`. E17 no trae una lista concreta de paquetes: las reglas son las mínimas de E12 §4 (reglas 1, 3 y 4) y E17 3.10; se amplían cuando E12 §4 se actualice (D-1 de la auditoría).

Excepciones de `errcheck` (A-13, D-178 (2)), todas con su razón en la configuración o junto al código: `crypto/rand.Read` (desde Go 1.24 no devuelve error: si no hay entropía, el programa se detiene); `pgx.Tx.Rollback` (el `defer tx.Rollback(ctx)` tras el `Commit` devuelve `ErrTxClosed` y no hay nada que hacer); todo `api/test/`; y cinco `//nolint:errcheck` con su razón junto al código (`EscribirJSON`: la conexión ya cerrada por la persona; `SetDeadline` de una conexión TCP recién abierta; el cierre de la conexión y del cliente SMTP cuando ya se devuelve otro error; el `QUIT` del SMTP, porque el mensaje ya está aceptado). En local: `cd api && go tool golangci-lint run` (con `go vet ./...` aparte, que no está en el agregador).

## Vulnerabilidades (govulncheck)

El pipeline `api` corre `go tool govulncheck -format json ./...` (v1.9.0, 2026-10-11) después de `golangci-lint`, y `.azure-pipelines/pruebas/vulnerabilidades.py` aplica la regla de los 7 días a cada vulnerabilidad que el código alcanza (las que harían salir a govulncheck con código 3): avisa sin fallar si el arreglo se publicó hace menos de 7 días, con el momento en que los cumple (para Go, contados desde el final del día de publicación, 00:00 UTC del día siguiente, D-201: la regla que obliga a adoptar una versión nunca se adelanta a la que permite adoptarla); falla si tiene 7 días o más, si no hay arreglo, si es solo una pseudo-versión o si no puede obtener la fecha. El aviso solo vale para fusionar, no para desplegar. Las fuentes de la fecha y el detalle están en `.azure-pipelines/README.md`. La herramienta está como directiva `tool` en `go.mod`, con sus sumas en `go.sum`, así que la versión queda fijada con el resto de las dependencias; no entra en el binario del API (`go version -m` lista los mismos módulos) y no está en `src/`, de modo que la barrera de cobertura no la ve. En local, desde la raíz del repositorio:

```sh
(cd api && mkdir -p bin && go tool govulncheck -format json ./... > bin/govulncheck.json)
python3 -I -B .azure-pipelines/pruebas/vulnerabilidades.py revisar api/bin/govulncheck.json
```

Con la salida de texto (`cd api && go tool govulncheck ./...`) se ven las trazas, sin la regla de los 7 días.

Hallazgo conocido y documentado: `GO-2026-5932` (el paquete `golang.org/x/crypto/openpgp` está sin mantenimiento y es inseguro por diseño; su único arreglo es la pseudo-versión `v0.58.1-0.20261009181718-2f1f834330b2`). Afecta al módulo `golang.org/x/crypto` que el API requiere, pero solo importa `x/crypto/argon2` y no llama a `openpgp`: govulncheck lo informa como «vulnerabilidad en módulos que requiere» y no cuenta. Si algún día el código llama a `openpgp`, el paso falla (el arreglo es solo una pseudo-versión).

Desde 2026-12-22, con `golang.org/x/crypto` v0.60.0 (traída por la subida de `x/net` a v0.64.0), govulncheck ya no informa `GO-2026-5932`; el párrafo anterior queda como antecedente.

## Dependencias

Últimas versiones estables, verificadas en `proxy.golang.org` el 2026-10-22, salvo `golang.org/x/crypto`: v0.60.0 se verificó el 2026-12-22 en `proxy.golang.org` y con la marca de tiempo de `index.golang.org` (más de 7 días, D-201). No es la última estable: es la que pide `golang.org/x/net` v0.64.0 (ver el párrafo de Go 1.27.5, abajo).

| Módulo | Versión | Licencia |
|---|---|---|
| `github.com/jackc/pgx/v5` | v5.11.0 (2026-09-07) | MIT |
| `github.com/pressly/goose/v3` | v3.29.0 (2026-10-11) | MIT |
| `golang.org/x/crypto` | v0.60.0 (2026-12-04) | BSD de 3 cláusulas |

Agregadas con la conexión por identidad administrada (D-204 (1), US-79; verificadas el 2026-11-17 en `proxy.golang.org` y con la marca de tiempo de `index.golang.org`, todas con más de 7 días, D-201; `golang.org/x/net` v0.64.0 se verificó el 2026-12-22 con las mismas dos fuentes):

| Módulo | Versión (publicación en el índice) | Licencia |
|---|---|---|
| `github.com/Azure/azure-sdk-for-go/sdk/azidentity` | v1.15.0 (2026-10-14, 20:21 UTC) | MIT |
| `github.com/Azure/azure-sdk-for-go/sdk/azcore` | v1.23.3 (2026-10-06) | MIT |
| `github.com/Azure/azure-sdk-for-go/sdk/internal` | v1.13.0 (2026-09-30) | MIT |
| `github.com/AzureAD/microsoft-authentication-library-for-go` | v1.10.1 (2026-09-29) | MIT |
| `golang.org/x/net` | v0.64.0 (2026-12-08, 22:16 UTC) | BSD de 3 cláusulas |
| `github.com/golang-jwt/jwt/v5` | v5.3.1 (2026-01-28) | MIT |
| `github.com/google/uuid` | v1.6.0 (2024-01-23) | BSD de 3 cláusulas |
| `github.com/pkg/browser` | v0.0.0-20240102092130-5ac0b6a4141c (2024-01-02) | BSD de 2 cláusulas |

`azidentity` es la última versión estable (la v1.14.1 ya aparecía en el grafo de módulos; `azcore` es directa porque `src/bd` la importa). `kylelemons/godebug` v1.1.0 (2019, licencia Apache 2.0) queda solo en `go.mod`: no se compila en el binario. `govulncheck` (`go tool govulncheck ./...`) no encuentra vulnerabilidades que el código alcance, antes ni después de agregarlas.

Herramienta (directiva `tool`): `golang.org/x/vuln` v1.9.0 (2026-10-11, BSD de 3 cláusulas), que sube `golang.org/x/mod` a v0.42.0 (2026-10-09) y `golang.org/x/tools` a v0.52.0 (2026-10-10) y suma `golang.org/x/telemetry` (2026-10-10), todos con más de 7 días.

Indirectas: `pgpassfile`, `pgservicefile`, `puddle/v2`, `mfridman/interpolate`, `multierr` (MIT), `go-retry` (Apache-2.0), `x/sync` y `x/text` (BSD de 3 cláusulas). Todas son compatibles con la AGPLv3.

Con Go 1.27.5 (2026-12-22): `golang.org/x/net` sube de v0.61.0 a v0.64.0 porque GO-2026-7051 (`x/net/idna`) y GO-2026-7052 (`x/net/http2`) también se corrigen ahí; el API llega a `x/net/http2` por `src/bd` → `azidentity` → `azure-sdk-for-go/sdk/internal/transport` (`go mod why -m golang.org/x/net`). El `go.mod` de `x/net` v0.64.0 sube `golang.org/x/crypto` de v0.58.0 a v0.60.0, `golang.org/x/text` de v0.43.0 a v0.44.0 y `golang.org/x/sys` de v0.49.0 a v0.50.0, y `go mod tidy` sube `golang.org/x/sync` de v0.24.0 a v0.25.0. Todas tienen más de 7 días según la marca de tiempo de `index.golang.org` (la más nueva, `x/net` v0.64.0, cumplió el 2026-12-15 a las 22:16 UTC) y la misma licencia (BSD de 3 cláusulas).

## Contraseñas (Argon2id)

- Paquete `src/argon2id`, sobre `golang.org/x/crypto/argon2`. Lo usa `cuenta.Servicio` al crear la cuenta. La política de contraseñas está en [Seguridad](#política-de-contraseñas-politicadecontrasena-rf-035-d-089-d-142).
- Parámetros OWASP: 19 MiB, 2 iteraciones, paralelismo 1. Sal de 16 bytes, clave de 32.
- Formato PHC: `$argon2id$v=19$m=19456,t=2,p=1$<sal>$<clave>`, base64 sin relleno.
- `Verificar` lee los parámetros del hash y compara en tiempo constante. Rechaza hashes con parámetros fuera de tope (memoria máxima 256 MiB).
- `NecesitaMejora` dice si un hash guardado quedó por debajo de los parámetros del `Hasher` (cualquiera de memoria, iteraciones o paralelismo menor, o sal o clave más cortas); un hash mal formado da `ErrFormato`. Lo usa el inicio de sesión (D-144).
- Un semáforo limita a 4 las operaciones simultáneas.
- Pruebas con los vectores Argon2id de la implementación de referencia (D-083): `src/test.c` de `P-H-C/phc-winner-argon2`, commit `92cd2e19b50b9a58d177e61e1d8ce925315d3d91` (último cambio del archivo; HEAD de `master` `f57e61e19229e23c4445b85494dbf7c07de721cb`, 2021-06-25). Los 8 vectores del bloque Argon2id no usan secreto ni datos asociados, así que aplican todos.
- Benchmark de una verificación: `go test -bench Verificar -run '^$' ./test/argon2id`.

## Tareas programadas

- `api tareas` es el punto de entrada del trabajo programado (`tareas.Ejecutor`, E12 `EjecutorDeTareas`), y corre **cada 15 minutos**. Carga la configuración del correo (la misma del API: `CORREO_SMTP`, `CORREO_REMITENTE`, `CORREO_PRIVACIDAD` y `URL_PUBLICA`, más `CORREO_USUARIO` y `CORREO_CONTRASENA` si el servidor autentica), se conecta con PostgreSQL, arma las tareas con **`app.ArmarTareas`** (el único lugar donde se arman, las tres: `correrTareas` y las pruebas lo llaman, así que lo que se prueba es lo que corre; usa el mismo adaptador SMTP que el API), corre cada tarea aunque otra falle, registra `tareas: inicio` y `tareas: fin` (con cuántas de las tres terminaron bien) y termina con código 0, o 1 si falta la configuración, una tarea falla o no hay base. **Son tres tareas y corren siempre en este orden (ítem 294, D-203 (17)):** (1) `BorrarCuentasSinConfirmar`, la purga; (2) `LimpiarSesionesYEnlaces`; (3) `AvisarAntesDeLaPurga`, los avisos. **La limpieza nunca espera al correo:** los avisos van al final porque son lo único que depende de un servidor de correo que puede no contestar, y la purga ya no manda ningún correo. `TestLaLimpiezaTerminaAntesDeQueEmpieceCualquierEnvio` (con un correo que se queda esperando: al empezar el primer envío la purga y la limpieza ya terminaron) y `TestArmarTareasLaLimpiezaTerminaAntesDeQueEmpieceElPrimerEnvio` (con `ArmarTareas` y un servidor de correo que mira la base al recibir la conexión) lo prueban. **Las tres son independientes:** si la purga o el aviso fallan, la limpieza corre igual (y la falla de la purga no salta los avisos) y la tarea informa la falla al final (error y código 1); un pánico de una tarea cuenta como falla de esa tarea (línea ERROR con el nombre de la tarea y el valor del pánico) y tampoco salta las demás. `cuenta.NuevoServicio` devuelve `ErrDependenciaFaltante` si falta cualquiera de sus puertos (`Repo`, `Correo`, `Politica`, `Hasher`, `Reloj`, `Limitador`, `Log`), de modo que una dependencia que falta se descubre al armar y no a mitad de una corrida (antes, el servicio de las tareas sin `Correo` se caía con el primer aviso). `TestArmarTareasEnviaElAvisoDeVerdad` manda un aviso real por el adaptador SMTP a un servidor de mentira que guarda lo que recibe; `TestArmarTareasConElCorreoCaidoNoSaltaLaLimpieza`, `TestSiLaPurgaOElAvisoFallanLaLimpiezaCorreIgual` y `TestUnPanicoDeUnaTareaNoSaltaLasDemas` prueban la independencia.
- **`BorrarCuentasSinConfirmar` (D-135, DAT-006):** borra la `persona` (el `CASCADE` se lleva perfil, credencial, **sesiones**, enlaces y datos) de las cuentas adultas que no confirmaron el correo (**caso 1**: a los 7 días de creadas) **o** que lo confirmaron y **nunca autorizaron nada** (**caso 2**): sin ninguna fila en `autorizacion` como titular, vigente o retirada (SC-E21-25 sección 5, D-202). El caso 2 ya no se borra a los 7 días a secas: espera el aviso, ver el punto siguiente (D-203). **Ya no mira las finalidades necesarias:** una cuenta que ya autorizó algo antes y a la que le falta una nueva (la de antes de `transmision_a_encargados`) no se borra nunca por esta tarea; queda en `sin_autorizacion`, sin plazo, hasta que acepte. Antes de la US-67 la tarea borraba a todas las que no tuvieran vigentes las necesarias de `ReglaDeFinalidades`, y sumar una finalidad a la regla habría borrado todas las cuentas de más de 7 días. La regla de los 7 días para el correo sin confirmar no cambia. **Dos sentencias en una transacción** (`pg.Cuentas.BorrarSinConfirmar`): la primera elige los candidatos y **bloquea** sus filas de `persona` (`FOR UPDATE`, por id); la segunda, con foto nueva, **vuelve a evaluar** la condición sobre esas filas y solo entonces retira las autorizaciones y borra. Con una sola sentencia, un otorgamiento en curso (que tiene la fila de la persona y escribe en `autorizacion`, que no tiene llave a persona) haría esperar a la purga y, al confirmarse, la purga seguiría con los candidatos de su foto antigua: en READ COMMITTED solo se relee la fila bloqueada, no el `NOT EXISTS` de otra tabla. Habría borrado a quien acababa de autorizar, dejando autorizaciones vigentes huérfanas. `TestPurgaNoBorraTrasOtorgamientoConcurrente` fija ese orden y `TestLaPurgaYUnOtorgamientoAlMismoTiempoQuedanCoherentes` lo prueba con carreras al azar. Si dos tareas se cruzan por una cuenta con otra operación que bloquee varias filas, PostgreSQL detecta el interbloqueo y la tarea falla y reintenta al día siguiente. El caso 1 no recibe aviso: la dirección no está confirmada y puede ser de otra persona. La cuenta que no confirmó el correo se borra aunque tenga autorizaciones: quedan conservadas como prueba mínima (las vigentes retiradas; las reemplazadas por una versión nueva, bug 308, sin retirar). `TestLaTareaNoBorraUnaCuentaQueYaAutorizoAlgo` es la prueba que pidió el dueño: una cuenta de 8 días, con el correo confirmado, `cuenta_y_acceso` y `funciones_financieras` pero sin `transmision_a_encargados`, sigue con todos sus datos (perfil, credencial, sesión, movimiento y autorizaciones vigentes); una de control sin ninguna autorización recibe el aviso y se borra a las 48 horas; la prueba falla si la tarea borra la primera. Nunca toca una cuenta con el correo confirmado que ya autorizó algo. **Con D-172 es la limpieza de las cuentas pendientes** (solo correo y enlace, sin credencial ni sesión): a los 7 días de su primera creación (pedir de nuevo el correo no reinicia el plazo) se borran con su enlace; `TestLaTareaBorraLaCuentaPendienteALosSieteDias` y `TestBorrarCuentasSinConfirmar` lo prueban. Excluye las cuentas que pasaron de menor a adulta (`fecha_de_paso`) y las de menores. Como `autorizacion` no tiene llave a la persona, las filas que hubiera quedan conservadas 3 años (E13 §7, plazo provisional), las vigentes retiradas en ese instante y las reemplazadas (bug 308) sin retirar. Es idempotente.
- **El aviso antes de la purga (ítem 294, D-203).** El caso 2 (adulta, sin `fecha_de_paso`, correo confirmado y ninguna fila en `autorizacion` como titular) recibe un correo **una sola vez**, en la primera pasada de la tarea (cada 15 minutos) a partir de `creada_en` + 5 días (120 h), y se borra cuando se cumplen **las dos**: 7 días desde `creada_en` y 48 horas desde el aviso (`aviso_de_purga_en`, migración `0006`). Las cuentas que ya pasaron el día 5 al desplegar reciben el aviso en la primera pasada y se borran 48 horas después. La purga (`Servicio.BorrarCuentasSinConfirmar`) y el aviso (`Servicio.AvisarAntesDeLaPurga`) son **dos tareas distintas**, y el ejecutor corre **primero la purga, después la limpieza de sesiones y enlaces y al final el aviso**: así una cuenta que ya pasó el límite no gana 48 horas por un aviso de última hora y la limpieza no espera al correo. La purga no manda ningún correo (`TestLaPurgaNoMandaAvisos`).
  - **Límite del día 14.** Sin aviso registrado (el servidor de correo caído, por ejemplo), la cuenta del caso 2 espera, pero si a los 14 días de `creada_en` el aviso todavía no salió se borra igual, y la tarea deja una línea **ERROR** con el id de la persona (`persona_id`), nunca el correo (`ResultadoDeLaPurga.SinAviso`). Hasta entonces no se borra.
  - **Una cuenta por transacción** (`pg.Cuentas.AvisarAntesDeLaPurga`): (1) bloquea la fila de `persona` y la de `perfil_adulto`, en ese orden, el de la purga y el del resto de las operaciones sobre una cuenta; (2) con una sentencia nueva, **vuelve a evaluar el caso 2 sobre las filas bloqueadas**: si la persona acaba de autorizar (un otorgamiento en curso tiene la fila y escribe en `autorizacion`), o ya la avisó otra pasada que corría a la vez, no se manda nada; (3) envía; (4) solo si el correo salió, escribe `aviso_de_purga_en` en esa misma transacción y confirma. La hora que se escribe es la **leída justo antes de enviar ese correo, por cada cuenta** (el reloj del servicio, no la `ahora` con que empezó la pasada), la misma con que se calculó la fecha del correo: una purga o unos envíos lentos no acortan las 48 horas desde el correo real (`TestI294AvisoDespuesDeUnaPurgaLenta`). Si el correo sale y la escritura falla, la pasada siguiente lo manda otra vez.
  - **Si el envío falla**, no se registra nada, la tarea no falla, queda una línea **WARN** («aviso de purga no enviado…», con el id y sin el correo) y la pasada siguiente lo reintenta; una cuenta que falla no impide el aviso de las demás. Un fallo de la base sí es un fallo de la tarea.
  - **Tiempo de espera del envío con las filas bloqueadas (D-203 (7)).** El envío se hace con la fila de la persona y la de su perfil bloqueadas; un servidor de correo que no responde las dejaría así (y con ellas, iniciar sesión, autorizar o borrar la cuenta de esa persona). `cuenta.PlazoDeEnvioConFilasBloqueadas` son **10 segundos**, bien por encima del diálogo SMTP de un servidor sano y muy por debajo de los 30 s del adaptador (`Dependencias.PlazoDeEnvioConFilasBloqueadas` lo acorta en las pruebas). Al cumplirse, el envío falla, no se registra y las filas quedan libres. Como se avisa de una cuenta a la vez, una corrida con el servidor de correo caído tardaría 10 segundos por cuenta pendiente: de ahí el tiempo total del punto siguiente.
  - **Tiempo total de los avisos: 2 minutos (D-203 (18)).** `caj-tareas` (`infra/azure/aplicacion.tf`) tiene `replica_timeout_in_seconds = 300`: Azure mata el proceso a los 5 minutos, y con el correo caído unas 30 cuentas pendientes (10 s cada una) llegan a ese tope y la corrida termina muerta a mitad de un envío. Por eso la tarea de los avisos tiene un presupuesto total, `cuenta.PresupuestoDeLosAvisos` = **2 minutos** (justificado en el comentario de la constante: deja 3 minutos para la purga y la limpieza, que van antes, y para cerrar; `Dependencias.PresupuestoDeLosAvisos` lo acorta en las pruebas, igual que el plazo del envío). Es un plazo sobre el contexto de la tarea: al cumplirse, el envío en curso se interrumpe, su transacción se deshace (sin registrar nada y sin dejar filas bloqueadas) y no se toca ninguna cuenta más. Lo que no alcanzó queda **sin registrar, para la corrida siguiente** (15 minutos después), y la tarea deja una línea **WARN** («avisos de purga: se acabó el tiempo total de la tarea…») con `pendientes` (cuántas cuentas faltaron, la interrumpida incluida) y `presupuesto`, sin ningún correo. Agotar el presupuesto no es una falla de la tarea (código 0); que el proceso se cancele (el contenedor se apaga), sí. El plazo de 10 s de cada envío sigue igual. `TestElPresupuestoDeLosAvisosCortaConElServidorColgado` (un servidor que acepta y calla, 30 cuentas: la tarea se detiene en el presupuesto y no en el plazo de cada envío, intenta con una sola cuenta, no registra nada, deja las filas libres y ninguna transacción abierta, deja el WARN y la corrida siguiente avisa a las 30), `TestElPresupuestoDeLosAvisosConservaLoYaEnviadoYSigueConElResto` (lo enviado antes queda registrado y no se repite), y con el repositorio falso `TestAlAcabarseElPresupuestoLoQueFaltaQuedaParaLaCorridaSiguiente`, `TestUnaCancelacionNoEsUnPresupuestoAgotado` y `TestElPresupuestoDeLosAvisosEsDeDosMinutos`.
  - **Fuera del límite de correos por hora (D-203).** El límite de 3 correos por hora a una dirección (D-140 (2), D-172 (7)) no mira el aviso: el aviso **sale igual** aunque la persona ya haya gastado los 3 de la hora (pedir la verificación, reenviarla o los avisos de «alguien intentó crear una cuenta»), y **tampoco suma al contador de la dirección**: después del aviso la persona todavía puede pedir 3. El aviso lo manda la tarea y no la persona, y es la única advertencia antes de borrar la cuenta; el camino del aviso no llama a `Limitador.PermitirCorreo`. `TestElAvisoDePurgaNoCuentaEnElLimiteDeCorreosPorHora` (con un repositorio falso) y `TestElAvisoDePurgaNoPasaPorElLimiteDeCorreosPorHoraNiSumaAlContador` (contra PostgreSQL) lo prueban en los dos sentidos: con 3 pedidos en la última hora el aviso sale y el cuarto pedido sigue detenido; con el aviso primero, salen los 3 pedidos y el cuarto queda detenido.
  - **El texto** (el que dictó el dueño el 2026-11-13, palabra por palabra; `smtp.go`). Asunto: «Tu cuenta de Alcanzamos se borra en 2 días». Dice «la borramos el {fecha}», con la fecha del **borrado real**, en palabras y en hora de Colombia (`fechas.EnPalabras`, D-090: «18 de noviembre de 2026, a las 9:30 a. m.»): lo que llegue más tarde entre `creada_en` + 7 días y el aviso + 48 horas (con el aviso saliendo desde el día 5, siempre es el aviso + 48 horas). El enlace es `URL_PUBLICA` + `/entrar` (iniciar sesión, sin token) y después va el pie de siempre. La hora que dice es la del primer momento en que la cuenta cumple las dos condiciones; la tarea corre cada 15 minutos, así que el borrado ocurre en esa pasada o hasta 15 minutos después.
  - **Pruebas.** `test/cuenta/aviso_de_purga_test.go` (con un repositorio falso: el aviso desde el día 5, la fecha del correo, el fallo y su registro, el error de la cuenta sin aviso y el plazo del envío) y `test/pg/aviso_de_purga_integracion_test.go` (contra PostgreSQL): `TestElCaso2SinAvisoNoSeBorraAntesDelDia14YDesdeElDia14Si`, `TestUnaCuentaQueAutorizaDespuesDelAvisoNoSeBorra`, `TestElCaso1NuncaRecibeElAviso`, `TestSinAutorizarElAvisoSaleUnaSolaVezAunqueLaTareaCorraMuchasVeces` (150 pasadas seguidas y 8 a la vez), `TestLaFechaDelCorreoEsLaDelBorradoReal`, `TestLasCuentasQueYaPasaronElDia5AlDesplegarReciebenElAvisoYSeBorran48HorasDespues`, `TestLaPurgaDelCaso2EsperaLasDosCondiciones`, `TestSiElEnvioFallaNoSeRegistraYSeReintentaEnLaPasadaSiguiente`, `TestElAvisoVuelveAEvaluarElCasoConLaFilaBloqueada`, `TestElPresupuestoDeLosAvisos…` y `TestUnServidorDeCorreoQueNoResponde` (un servidor que acepta la conexión y calla: el envío falla dentro del plazo, no se registra, las filas estaban bloqueadas durante el envío y quedan libres).
- **`LimpiarSesionesYEnlaces` (CU-52):** borra las filas de `sesion` y `enlace_un_uso` con `vence_en` anterior a ahora. Es idempotente.
- Se prueba con la misma imagen del API:

```sh
docker run --rm --network alcanzamos-local_default \
  -e BASE_DE_DATOS_URL=postgres://alcanzamos:solo-local@postgres:5432/alcanzamos \
  -e CORREO_SMTP=mailpit:1025 -e CORREO_REMITENTE=no-responder@avisos.ejemplo.test \
  -e CORREO_PRIVACIDAD=privacidad@ejemplo.test -e URL_PUBLICA=http://127.0.0.1:8080 \
  alcanzamos-api:dev tareas
```

La imagen es la misma (ya no lleva la web: esa es la imagen de `ca-web`).

## Medición de O-10

Método y cifras en [`MEDICION-O10.md`](MEDICION-O10.md).
