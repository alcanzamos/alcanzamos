# infra/azure/

UAT y producción en Azure con OpenTofu (D-112, D-119, D-200 (8)). **Se valida en cada PR y no se aplica hasta el primer despliegue de cada ambiente.**

Es el mismo código para los dos ambientes, sin copiar la carpeta: solo cambian los parámetros (la suscripción, el inquilino, la región, los nombres, el dominio de correo y, si hace falta, los tamaños). Antes se llamaba `infra/produccion/` (renombrada en la US-79, S7).

| Ambiente | Suscripción | Datos | Variables |
|---|---|---|---|
| `uat` | Por ahora, Azure for Students del SENA, en `mexicocentral` (decisión del dueño del 2026-12-22) | Financieros inventados; solo las cuentas y los buzones del dueño | [`uat.tfvars.example`](uat.tfvars.example) |
| `produccion` | Pago por uso (D-200 (7)), en `eastus2` (D-208) | Reales | [`produccion.tfvars.example`](produccion.tfvars.example) |

El desarrollo sigue en local ([`infra/local/`](../local/README.md)).

## Qué crea

| Recurso | Producción (O-14) | UAT | Notas |
|---|---|---|---|
| Log Analytics | `log-alcanzamos-prod-eus2` | `log-alcanzamos-uat-mxc` | Registros de Container Apps y eventos de seguridad; 90 días en producción (RNF-025) y 30 en UAT (decisión del dueño del 2026-11-10). **Tope diario de ingesta:** 1 GB en producción y 0,2 GB en UAT (`registros_tope_diario_gb`), con alerta al 80 % (E11-INF 2.10) |
| Key Vault Standard | `kv-alcanzamos-prod-eus2` | `kv-alcanzamos-uat-mxc` | Permisos por RBAC; **firewall cerrado** (acceso denegado por defecto, sin reglas de IP en el código) salvo la subred del entorno, por el punto de conexión de servicio `Microsoft.KeyVault` (P9); protección contra purga en los dos ambientes; se recupera 90 días después de eliminarlo en producción y 7 en UAT (S11). Nombre único en todo Azure, de 3 a 24 caracteres (23 y 21) |
| Red virtual | `vnet-alcanzamos-prod-eus2` | `vnet-alcanzamos-uat-mxc` | Una por ambiente, sin emparejar (D-205 (2)). `/24` privada (`red_espacio_de_direcciones`, por defecto `10.60.0.0/24`) con dos subredes: `snet-entorno-…` (`/27`, delegada a `Microsoft.App/environments`) y `snet-postgres-…` (`/28`, delegada a `Microsoft.DBforPostgreSQL/flexibleServers`) |
| Zona DNS privada | `alcanzamos-prod-eus2.private.postgres.database.azure.com` | `alcanzamos-uat-mxc.private.postgres.database.azure.com` | Enlazada a la red del ambiente, sin registro automático. Resuelve el nombre del servidor de PostgreSQL solo desde esa red |
| PostgreSQL flexible 18 | `psql-alcanzamos-prod-eus2` | `psql-alcanzamos-uat-mxc` | B1ms, 32 GiB (ADR-006 §5.2). **Acceso solo privado**: subred delegada y zona DNS privada, sin acceso público ni regla de firewall. Solo Entra ID, sin contraseñas; TLS obligatorio. **Respaldo georredundante solo en producción** (D-208). Administradores de Entra: el migrador y `caj-psql`. **Zona:** ninguna en UAT; en producción, `postgres_zona` (ver «Orden de aplicación del dueño»). En UAT vive apagado (ver «PostgreSQL de UAT vive apagado»). Nombre único en todo Azure |
| Entorno de Container Apps | `cae-alcanzamos-prod-eus2` | `cae-alcanzamos-uat-mxc` | En la subred `/27`, con perfiles de carga de trabajo y solo el de consumo (`Consumption`); ningún perfil dedicado |
| App del API | `ca-api-alcanzamos-prod-eus2` | `ca-api-alcanzamos-uat-mxc` | 0,25 vCPU, 0,5 GiB, réplica mínima 1 en producción y 0 en UAT (decisión del dueño del 2026-11-10). Hasta 32 caracteres (27 y 25). Baja la imagen privada de ghcr.io con el token del Key Vault (ver «Acceso a la imagen privada»). Dominio propio `api.alcanzamos.co` o `api-uat.alcanzamos.co` |
| App de la web | `ca-web-alcanzamos-prod-eus2` | `ca-web-alcanzamos-uat-mxc` | El servidor de la web separada (E11-INF 2.16), con su propia imagen por digest (`imagen_web`) y su propia identidad, que solo lee `ghcr-lectura` (D-206 (7)). 0,25 vCPU, 0,5 GiB, réplica mínima 1 en producción y 0 en UAT (D-206 (2)). Réplica máxima 1, como el API: sirve archivos estáticos, y el tope limita el costo y el abuso; se sube junto con el API cuando haya carga (decisión del dueño del 2026-12-22). Recibe solo `API_URL` (`https://` y el dominio del API). Solo HTTPS; sondas de arranque, vida y listo en `/salud` (puerto 8080). Dominio propio `app.alcanzamos.co` o `app-uat.alcanzamos.co` |
| Trabajo de tareas | `caj-tareas-alcanzamos-prod-eus2` | `caj-tareas-alcanzamos-uat-mxc` | Misma imagen, comando `tareas`. **En producción, cada 15 minutos (UTC); en UAT, sin cron: se corre solo a mano** (decisión del dueño del 2026-12-22). Hasta 32 caracteres (31 y 29). Mismo acceso a ghcr.io y mismo correo que el API, con su propia identidad |
| Trabajo de migraciones | `caj-migrar-alcanzamos-prod-eus2` | `caj-migrar-alcanzamos-uat-mxc` | Manual. Misma imagen, comando `migrar`, con la identidad del migrador (ver «Conexión del API y rol de PostgreSQL») |
| Acceso de emergencia | `caj-psql-alcanzamos-prod-eus2` | `caj-psql-alcanzamos-uat-mxc` | Manual, con su propia identidad (la otra administradora de Entra) y la copia privada de PostgreSQL 18 (`imagen_psql`). Ver «caj-psql» |
| Correo | Zoho CPaaS (SMTP), sin recursos de Azure | Igual | Azure Communication Services quedó descartado (D-205 (6)): este código ya no crea servicio de correo, dominio ni Communication Services. Cada ambiente tiene su agente de envío en CPaaS y su dominio: `avisos.alcanzamos.co` y `avisos-uat.alcanzamos.co`. Remitente `no-responder@<dominio>` (D-120). Ver «Correo por Zoho CPaaS» |
| Grupo de acciones y alerta | `ag-seguridad-alcanzamos-prod-eus2`, `alrt-seguridad-alcanzamos-prod-eus2` | `ag-seguridad-alcanzamos-uat-mxc`, `alrt-seguridad-alcanzamos-uat-mxc` | RNF-025: más de 10 eventos de un mismo tipo en 15 minutos, aviso a `andres@alcanzamos.co` (O-5, D-120), el mismo correo en los dos ambientes (decisión del dueño del 2026-11-10) |
| Otras alertas | `alrt-caj-psql-…`, `alrt-registros-tope-…` | Las mismas, más `alrt-psql-encendido-arranque-…` y `alrt-psql-encendido-estado-…` | Al mismo grupo de acciones. **Cada arranque de `caj-psql`** (registro de actividad, sin costo; E11-INF 2.3 bis). **La ingesta de las últimas 24 horas al 80 % del tope** de Log Analytics (consulta sobre la tabla `Usage` cada hora; cuesta como una regla de consulta, E11-INF 2.10). Son 24 horas móviles y no el día en UTC porque el tope se reinicia a una hora propia de cada espacio de trabajo, que OpenTofu no conoce: puede avisar de más, nunca de menos. **Solo en UAT, PostgreSQL se encendió:** una regla del registro de actividad para el arranque a mano, solo con el evento que termina bien (`Succeeded`), para mandar un correo por arranque, y otra del estado del recurso (pasa a disponible) para cualquier arranque, también el automático de Azure a los 7 días; sin costo |
| Dominios propios | `app.alcanzamos.co` y `api.alcanzamos.co` | `app-uat.alcanzamos.co` y `api-uat.alcanzamos.co` | En `ca-web` y `ca-api`, con el certificado administrado de Azure (`cert-<web\|api>-…`, gratis), solo con `dominios_propios = true`; cada certificado se enlaza a su dominio a mano (ver «Orden de aplicación del dueño») |
| Presupuesto del grupo | `presupuesto-alcanzamos-prod-eus2` | `presupuesto-alcanzamos-uat-mxc` | D-206 (4). Mensual, con el monto que fija el dueño (`presupuesto_del_grupo_usd`); avisa por correo al 50, 75, 90 y 100 % y por gasto previsto al 100 %, como los de la suscripción; no detiene nada |
| Servicio de IA del chat | No existe | `aif-alcanzamos-uat-spc` | Solo con `ia_del_chat = true` (CON-3, D-235). Ver «Servicio de IA del chat» |

El grupo (`rg-alcanzamos-prod-eus2` o `rg-alcanzamos-uat-mxc`), las identidades de carga (`id-alcanzamos-<api|web|tareas|migrador|psql>-<prod-eus2|uat-mxc>`) y sus roles los crea [`infra/bootstrap/`](../bootstrap/README.md), una vez por ambiente. Aquí se leen las cinco, por nombre.

Los nombres siguen las abreviaturas de Microsoft Cloud Adoption Framework: tipo, proyecto, ambiente (`prod` o `uat`) y región: `eus2` (East US 2, D-208) en producción y `mxc` (México Central) en UAT mientras esté en la suscripción del SENA. La región sale de `ubicacion` y tiene que ser la misma del bootstrap. Los de producción están **aprobados por el dueño (O-14, D-120)**. Los de UAT siguen la misma regla. Nunca se reutilizan los de la prueba R-9. Todos los recursos llevan las etiquetas `proyecto`, `ambiente` (`uat` o `produccion`) y `origen`.

## Parámetros

Se declaran en `ambiente.tf` (más `subscription_id`, `imagen_api`, las de ghcr.io y las de correo en `variables.tf`).

| Variable | Producción | UAT | Notas |
|---|---|---|---|
| `ambiente` | `produccion` | `uat` | Solo esos dos valores. Forma los nombres y la etiqueta `ambiente` |
| `subscription_id` | Pago por uso | Por ahora, la Azure for Students del SENA | Sin valor por defecto. Cada ambiente, la suya. El ID real va solo en el `.tfvars` local, que no se sube |
| `tenant_id` | El de la suscripción de pago por uso | El del SENA (`soy.sena.edu.co`) | Inquilino de la suscripción, un GUID. Sin valor, el de la sesión de Azure o el de la conexión federada. El Key Vault y la autenticación de Entra de PostgreSQL usan el inquilino en el que entra el proveedor |
| `ubicacion` | `eastus2` (por defecto; la única que acepta) | `mexicocentral` | Región del ambiente y sufijo de los nombres (`eus2` o `mxc`), la misma del bootstrap y de `infra/secretos`. Los recursos toman la región de su grupo. Producción se rechaza fuera de `eastus2`: `mexicocentral` no tiene respaldo georredundante |
| `dominio_de_correo` | `avisos.alcanzamos.co` | `avisos-uat.alcanzamos.co` | Dominio del remitente. Se rechaza el de producción en UAT y otro en producción |
| `correo_remitente` | `no-responder@avisos.alcanzamos.co` | `no-responder@avisos-uat.alcanzamos.co` | `CORREO_REMITENTE`. Sin valor, se arma así con `dominio_de_correo`; si se pasa, tiene que ser de ese dominio |
| `correo_usuario` | `emailapikey` | Igual | `CORREO_USUARIO`, el usuario de SMTP de CPaaS. No es un secreto |
| `correo_nombre_del_secreto` | `correo-contrasena` | Igual | Secreto del Key Vault del ambiente con la contraseña de SMTP; nombra también el secreto en Container Apps. Ver «Correo por Zoho CPaaS» |
| `imagen_api` | El digest probado en UAT | El digest que construye el pipeline de imágenes | Solo por digest: `ghcr.io/alcanzamos/alcanzamos-api@sha256:<64 hex>` (D-200 (8)(b)). En UAT la pasa el pipeline `despliegue`, del artefacto `imagenes` de la corrida que lo disparó; en una aplicación a mano, como la primera, el dueño la pasa con `-var`. En producción la pasará la etapa de producción del pipeline de despliegue, que todavía no existe. Una etiqueta (`:1.0.0`, `:latest`, o etiqueta y digest juntos) se rechaza |
| `imagen_web` | El digest probado en UAT | El digest que construye el pipeline de imágenes | Igual, para `ca-web`: `ghcr.io/alcanzamos/alcanzamos-web@sha256:<64 hex>` |
| `imagen_psql` | El digest probado en UAT | El digest de la copia | Igual, para `caj-psql`: `ghcr.io/alcanzamos/alcanzamos-psql@sha256:<64 hex>`. La imagen de Docker Hub se rechaza. Ver «caj-psql» |
| `dominio_de_la_web`, `dominio_del_api` | `app.alcanzamos.co`, `api.alcanzamos.co` | `app-uat.alcanzamos.co`, `api-uat.alcanzamos.co` | Sin valor, se arman con el ambiente. Se rechaza el de producción en UAT y otro en producción. La web es `URL_PUBLICA` del API y el API es `API_URL` de la web |
| `dominios_propios` | `false` y después `true` | Igual | Crea los dos dominios y su certificado administrado. El enlace entre los dos es un paso a mano obligatorio. Ver «Orden de aplicación del dueño» |
| `correo_privacidad` | `privacidad@alcanzamos.co` | Igual | `CORREO_PRIVACIDAD`, el pie de cada correo (D-120, RF-060) |
| `presupuesto_del_grupo_usd` | `15` | `10` | USD al mes (decisión del dueño del 2026-12-22). Sin valor por defecto; mayor que 0 |
| `ia_del_chat` | `false`; `true` se rechaza | `false` (por defecto) o `true` | Crea el servicio de IA del chat. Ver «Servicio de IA del chat» |
| `ia_miles_de_tokens_por_minuto` | — | `10` (por defecto; de 1 a 20) | Capacidad del modelo. No es un tope de gasto |
| `ghcr_usuario` | Usuario de GitHub del token | Igual | Dueño del token `read:packages`. Sin valor por defecto; no puede ir vacío |
| `ghcr_nombre_del_secreto` | `ghcr-lectura` | Igual | Secreto del Key Vault del ambiente con el token; nombra también el secreto en Container Apps |
| `red_espacio_de_direcciones` | `10.60.0.0/24` | Igual | Una `/24` privada (RFC 1918) con la dirección de red. De ahí salen la `/27` del entorno (`.0` a `.31`) y la `/28` de PostgreSQL (`.32`). Las dos redes no se emparejan, así que pueden repetir el rango |
| `postgres_sku`, `postgres_almacenamiento_mb` | `B_Standard_B1ms`, `32768` | Igual | Por defecto, los de producción (ADR-006 §5.2) |
| `postgres_zona` | Obligatoria: la que muestre `list-skus` en `eastus2` (`1`, `2` o `3`) | Ninguna (en `mexicocentral`, `list-skus` no informa zonas) | UAT se rechaza con zona (decisión del dueño del 2026-12-22) y producción, sin ella. Se fija al crear el servidor y `datos.tf` ignora sus cambios: olvidarla no se podría corregir después |
| `contenedor_cpu`, `contenedor_memoria` | `0.25`, `0.5Gi` | Igual | Cada app y cada trabajo |
| `api_replicas_minimas` | `1` | `0` | Con `0` el API se apaga sin tráfico y el primer pedido espera el arranque. Sin valor, cada ambiente toma el suyo (como las tres filas siguientes y `secretos_dias_de_retencion`) |
| `web_replicas_minimas` | `1` | `0` | Lo mismo para `ca-web` (D-206 (2)) |
| `registros_dias_de_retencion` | `90` | `30` | RNF-025 en producción. 30 es el mínimo de Log Analytics con `PerGB2018` |
| `registros_tope_diario_gb` | `1` | `0.2` | Tope diario de ingesta (E11-INF 2.10). Al llegar, Log Analytics deja de guardar hasta su hora de reinicio, también lo de la alerta de seguridad; por eso avisa al 80 %. En UAT se rechaza un tope mayor que `0.2` |
| `secretos_dias_de_retencion` | `90` | `7` | Días para recuperar el Key Vault eliminado; de 7 a 90 (el rango de Azure). La protección contra purga sigue activa en los dos |

UAT usa los mismos tamaños que producción para que el paso a producción sea transparente; se cambian solo si hace falta (D-200 (8)). Las diferencias de la tabla (réplicas, registros, tope y Key Vault) las decidió el dueño (el 2026-11-10, en D-206 y el 2026-12-22) y están en `uat.tfvars.example`. Si falta `uat.tfvars`, UAT las toma igual y no hereda las de producción (1 GB, 1 réplica, 90 días): sin valor, cada variable toma la de su ambiente (`ambiente.tf`). La zona de PostgreSQL y el cron de las tareas también dependen del ambiente. Las alertas van al mismo correo en los dos ambientes.

### PostgreSQL de UAT vive apagado

Decisión del dueño del 2026-12-22 («Apagado + alerta + pipeline»): el servidor de UAT es fijo y se apaga a mano cuando no se usa. OpenTofu no lo apaga ni lo enciende. Se apunta siempre por su ID exacto (salida `id_de_postgres`, D-206 (6)), nunca por un patrón de nombre, con la cuenta de UAT:

```sh
ID_PG="$(tofu output -raw id_de_postgres)"   # con el estado de UAT (ver «Estado de cada ambiente»)
az postgres flexible-server stop --ids "$ID_PG"
az postgres flexible-server start --ids "$ID_PG"
```

- **Avisos.** Dos alertas avisan al dueño cada vez que se enciende: una del registro de actividad, cuando alguien lo arranca, y otra del estado del recurso, cuando pasa a disponible, que también cubre el arranque automático. Si llega un aviso y nadie está probando, se apaga de nuevo.
- **Azure lo enciende solo a los 7 días** de detenido («Limits in Azure Database for PostgreSQL flexible server», consultado el 2026-12-22). Mientras está apagado se cobran el disco y el respaldo; encendido todo el mes cuesta unos 13,9 USD.
- **`tofu apply` con el servidor apagado puede fallar.** Antes de aplicar esta raíz en UAT se enciende y, al terminar, se apaga. En el despliegue por etiqueta lo hace el pipeline `despliegue`: si estaba apagado, lo enciende y al final lo apaga; si estaba encendido, lo deja así. En una aplicación a mano, como la primera, lo hace el dueño con los comandos de arriba.
- **Las tareas de UAT** no tienen cron: se corren a mano, con el servidor encendido (`az containerapp job start --name caj-tareas-alcanzamos-uat-mxc --resource-group rg-alcanzamos-uat-mxc`).

## Orden de aplicación del dueño (cada ambiente)

La primera vez, cada paso es una corrida manual del dueño, con su cuenta y desde su equipo, no el despliegue por etiqueta (acta de la sesión de arquitectura del 2026-12-22). Los dos ambientes despliegan igual: el pipeline entra a cada suscripción con la identidad administrada de su bootstrap y una credencial federada, sin registro de aplicación ni secretos. UAT prueba así el camino de producción.

### UAT, en la suscripción Azure for Students del SENA

Por ahora UAT va en esa suscripción (decisión del dueño del 2026-12-22). Antes de crear nada, el dueño borra la prueba R-9 (`rg-alcanzamos-prueba-r9` y `sc-alcanzamos-prueba-r9`), como decidió el 2026-12-02.

1. **Sesión en el inquilino del SENA.** `az login --tenant soy.sena.edu.co` y `az account set --subscription <id-de-la-suscripcion>` (el ID de la suscripción, no el del inquilino; los ID reales están solo en `uat.tfvars`, que no se sube).
2. **Comprobar México Central** con las consultas de solo lectura de «UAT: México Central».
3. [`infra/suscripcion`](../suscripcion/README.md) con `oferta = "estudiante"`, `ubicacion = "mexicocentral"` (obligatoria en la de estudiante) y su propio estado. Registra los proveedores (`Microsoft.DBforPostgreSQL`, `Microsoft.KeyVault`, `Microsoft.Network` y `Microsoft.Storage` estaban sin registrar) y pone la política propia de regiones (`mexicocentral` y `global`) y la de etiquetas. No crea presupuestos de la suscripción: el dueño ya tiene allí `alcanzamos-credito-estudiante`, de 100 USD al año.
4. **Conexión de servicio e identidad del pipeline.** En Azure DevOps, el dueño empieza la conexión de servicio de UAT (Azure Resource Manager, identidad federada, manual, con identidad administrada) y copia el emisor y el sujeto que muestra. Aplica [`infra/bootstrap`](../bootstrap/README.md) con `ambiente = "uat"`, `ubicacion = "mexicocentral"`, la suscripción y el inquilino del SENA, ese emisor y ese sujeto, y `dueno_object_id` (el object ID de su cuenta en el inquilino del SENA, `az ad signed-in-user show --query id -o tsv`). Con eso el bootstrap le da Storage Blob Data Contributor solo sobre la cuenta del estado, que necesita para iniciar esta raíz en las corridas a mano de los pasos 5, 6 y 8. Termina la conexión con las salidas `client_id_del_pipeline` y `tenant_id` y la suscripción. Lo que el dueño prepara en Azure DevOps para el pipeline `despliegue` está en [`.azure-pipelines/README.md`](../../.azure-pipelines/README.md), «Despliegue».
5. **Esta raíz, solo el Key Vault** (`-target`), y los secretos con [`infra/secretos`](../secretos/README.md): pasos 1 a 3 de «Acceso a la imagen privada», con `uat.tfvars` (lleva la suscripción, el inquilino y `ubicacion`). `dueno_object_id` es el object id de la cuenta del dueño en el inquilino del SENA. Este paso no necesita las imágenes: usa un digest de relleno.
6. **Esta raíz completa**, con `dominios_propios = false` y los tres digests reales (`imagen_api`, `imagen_web` e `imagen_psql`), que ya tienen que estar en ghcr.io (comando en «Estado de cada ambiente», con `tofu apply` en lugar de `tofu plan`). Si Azure rechaza un recurso por la oferta de estudiante (por ejemplo, PostgreSQL B1ms), no se cambia nada: decide el dueño.
7. **DNS.** `tofu output registros_dns` da cuatro registros: el CNAME de la web y el del API al nombre generado de cada app, y sus TXT `asuid.` con el identificador de verificación del entorno. El dueño los carga en Cloudflare, en la zona `alcanzamos.co`, todos «DNS only» (E11-INF 2.7), y comprueba que se ven en el DNS público.
8. **Esta raíz otra vez, con `dominios_propios = true`.** Crea los dos dominios propios y sus certificados administrados (validados por el CNAME), pero no los enlaza: en azurerm 5.11.0 el certificado administrado del dominio es solo de lectura (`container_app_environment_managed_certificate_id`). Los dominios quedan sin certificado (`Disabled`).
9. **Enlazar cada dominio con su certificado, a mano. Es obligatorio, para la web y para el API.** El ID de cada certificado sale del estado (`tofu state show 'azurerm_container_app_environment_managed_certificate.propio["web"]'`, campo `id`; lo mismo con `["api"]`):

   ```sh
   az containerapp hostname bind --hostname app-uat.alcanzamos.co --name ca-web-alcanzamos-uat-mxc \
     --resource-group rg-alcanzamos-uat-mxc --environment cae-alcanzamos-uat-mxc --certificate "<ID de cert-web-alcanzamos-uat-mxc>"
   az containerapp hostname bind --hostname api-uat.alcanzamos.co --name ca-api-alcanzamos-uat-mxc \
     --resource-group rg-alcanzamos-uat-mxc --environment cae-alcanzamos-uat-mxc --certificate "<ID de cert-api-alcanzamos-uat-mxc>"
   ```

   Después, `az containerapp hostname list --name <app> --resource-group <grupo>` tiene que mostrar cada dominio con `SniEnabled`. OpenTofu no revierte ese enlace.
10. **Apagar PostgreSQL** (ver «PostgreSQL de UAT vive apagado»).
11. **Después, el pipeline.** Con la primera aplicación hecha, cada etiqueta `vX.Y.Z` despliega sola en UAT: el pipeline `imagenes` publica las imágenes y, si termina bien, dispara `despliegue` ([`.azure-pipelines/README.md`](../../.azure-pipelines/README.md), «Despliegue»). El pipeline pasa `subscription_id` y `tenant_id` del grupo de variables `despliegue-uat` (`AZURE_SUSCRIPCION` y `AZURE_INQUILINO`) y falla si el archivo seguro `uat.tfvars` trae `imagen_api`, `imagen_web` o `imagen_psql`.

En UAT solo entran las cuentas que crea el dueño, con sus propios buzones, también en las pruebas de usuario; los datos financieros son inventados.

### Producción, en la suscripción de pago por uso

Sin cambios: el mismo orden, en su suscripción y su inquilino, con `produccion.tfvars`.

1. **`list-skus` en East US 2** (ver «Producción: East US 2»). La zona que muestre va en `postgres_zona` de `produccion.tfvars`: es obligatoria, y sin ella el plan de producción falla. Si `list-skus` no muestra zonas, producción no se aplica hasta que el dueño decida.
2. [`infra/suscripcion`](../suscripcion/README.md) en la suscripción de pago por uso (`oferta` por defecto), con sus presupuestos.
3. **Conexión de servicio e identidad del pipeline,** como el paso 4 de UAT, con `ambiente = "produccion"`, sin `ubicacion` (`eastus2`), y la suscripción, el inquilino, el emisor y el sujeto de producción. La aprobación manual va en el «environment» `produccion` de Azure DevOps, con la etapa de producción del pipeline de despliegue, que todavía no existe.
4. Pasos 5 a 9 de UAT, con `kv-alcanzamos-prod-eus2`, `app.alcanzamos.co`, `api.alcanzamos.co` y los nombres `-prod-eus2`. PostgreSQL de producción no se apaga.

**Volver a `dominios_propios = false`.** Primero se quita cada dominio enlazado, porque Azure no borra un certificado en uso y la aplicación fallaría: `az containerapp hostname delete --hostname <dominio> --name <app> --resource-group <grupo> --yes`, para la web y para el API. Después se aplica con `dominios_propios = false`, que borra los certificados. Los registros de Cloudflare pueden quedar.

## Estado de cada ambiente

Cada ambiente tiene su propio estado remoto, en su suscripción. Cada uno tiene su grupo de recursos, su red, sus identidades y su Key Vault (E11-INF 2.17): el bootstrap de cada ambiente crea una cuenta de almacenamiento con el contenedor `tfstate`, y la clave del estado es `<ambiente>.tfstate`. El bloque `backend "azurerm" {}` de `versiones.tf` queda vacío y los valores se pasan con `-backend-config` al iniciar. No son secretos (nombres y los ID de la suscripción y del inquilino), pero no se guardan en archivos del repositorio. La salida `backend` del bootstrap da los nombres y la clave.

| Ambiente | `resource_group_name` | `storage_account_name` | `container_name` | `key` |
|---|---|---|---|---|
| `produccion` | `rg-alcanzamos-prod-eus2` | `stalcanzamostfeus2` | `tfstate` | `produccion.tfstate` |
| `uat` | `rg-alcanzamos-uat-mxc` | `stalcanzamostfuatmxc` | `tfstate` | `uat.tfstate` |

Plan de un ambiente (ejemplo de UAT; para producción, cambian los valores de la tabla y el archivo de variables, el presupuesto es `15` y `postgres_zona` es obligatoria). En UAT, el pipeline `despliegue` planea y aplica con la conexión de servicio federada del ambiente, los tres digests del artefacto `imagenes` y el archivo seguro `uat.tfvars`, sin imágenes (ver [`.azure-pipelines/README.md`](../../.azure-pipelines/README.md), «Despliegue»). En producción lo hará la etapa de producción del pipeline de despliegue, que todavía no existe. En una aplicación a mano, como la primera de cada ambiente, lo corre el dueño:

```sh
cd infra/azure
cp uat.tfvars.example uat.tfvars          # y completar; nunca se sube
export TF_DATA_DIR=.terraform/uat         # una carpeta de trabajo por ambiente: los dos backends no se mezclan
tofu init -reconfigure \
  -backend-config="resource_group_name=rg-alcanzamos-uat-mxc" \
  -backend-config="storage_account_name=stalcanzamostfuatmxc" \
  -backend-config="container_name=tfstate" \
  -backend-config="key=uat.tfstate" \
  -backend-config="use_azuread_auth=true" \
  -backend-config="subscription_id=<id-de-la-suscripcion>" \
  -backend-config="tenant_id=<id-del-inquilino>"
tofu plan -var-file=uat.tfvars \
  -var="imagen_api=ghcr.io/alcanzamos/alcanzamos-api@sha256:<digest>" \
  -var="imagen_web=ghcr.io/alcanzamos/alcanzamos-web@sha256:<digest>" \
  -var="imagen_psql=ghcr.io/alcanzamos/alcanzamos-psql@sha256:<digest>" \
  -var="presupuesto_del_grupo_usd=10"
```

Con `-reconfigure`, OpenTofu toma el backend nuevo sin copiar el estado del anterior. Las variables (`-var-file`) y el backend (`-backend-config`) tienen que ser del mismo ambiente, y la sesión de `az`, de su inquilino. En producción, el backend lleva la suscripción y el inquilino de pago por uso.

## Decisiones de seguridad

- Sin secretos en el repositorio. El estado de OpenTofu va en Azure Storage, con Entra ID y sin claves compartidas.
- El API entra a PostgreSQL y Key Vault con su identidad administrada, sin contraseñas ni claves. La única contraseña de la aplicación es la de SMTP de Zoho CPaaS, y vive en el Key Vault (ver «Correo por Zoho CPaaS»).
- **PostgreSQL no tiene acceso público** (D-205 (2)). El servidor vive en su subred delegada y se resuelve por la zona DNS privada; no hay regla de firewall (ni la de `0.0.0.0`, que dejaba pasar a servicios de otros clientes de Azure). Solo entran los recursos de la red del ambiente: el entorno de Container Apps, en su propia subred. Una prueba de `tofu test` falla si un `.tf` vuelve a declarar una regla de firewall.
- **Los administradores de Entra de PostgreSQL son el migrador y `caj-psql`** (`ServicePrincipal`), no el dueño ni el API (E11-INF 2.3 bis). El API se conecta con un rol propio, **sin DDL ni administración**, que le crea el migrador (ver «Conexión del API y rol de PostgreSQL»).
- **El API y los trabajos no reciben una URL de conexión ni una contraseña de PostgreSQL.** Llevan `PGHOST`, `PGDATABASE`, `PGUSER`, `PGSSLMODE = verify-full` y `AZURE_CLIENT_ID`. Con el cambio del API que va en el PR #144, el API se niega a arrancar en Azure si recibe además la variable de la URL. Una prueba de esta carpeta falla si algún `.tf` la nombra, si baja `PGSSLMODE` o si pasa `PGPASSWORD`.
- **Respaldo georredundante** (D-208): `geo_redundant_backup_enabled` es verdadero solo en producción. Azure solo permite activarlo al crear el servidor; crear producción sin él obliga a recrearlo.
- El API escucha en el puerto 8080 (`ENV PUERTO=8080` y `EXPOSE 8080` en `api/Dockerfile`).
- OpenTofu no administra el DNS. Los registros de los dominios propios de la web y del API salen de la salida `registros_dns` y los carga el dueño en Cloudflare, «DNS only» (ver «Orden de aplicación del dueño»). Los registros del dominio de correo (DKIM, dominio de rebotes y DMARC) los entrega el agente de envío de CPaaS y los carga el dueño en Cloudflare, «DNS only» (E11-INF 2.7 y 2.9). Ya no hay una salida con registros de Azure Communication Services.
- La alerta cuenta por tipo de evento (E11-DAR §7): la consulta agrupa por la dimensión `tipo`, y el umbral vale para cada tipo por separado.
- Las imágenes no tienen valor por defecto y van solo por digest (D-200 (8)(b)): una etiqueta puede moverse a otra imagen, así que se rechaza en los dos ambientes. En UAT las pasa el pipeline `despliegue`, del artefacto `imagenes`; en producción las pasará la etapa de producción del pipeline de despliegue, que todavía no existe.
- Los paquetes de ghcr.io son privados (D-200 (9)(a)). Container Apps los baja con un token clásico `read:packages` que está en el Key Vault del ambiente y que lee con la identidad de cada pieza (la del API en `ca-api`, la de la web en `ca-web`, la de tareas en `caj-tareas`, la del migrador en `caj-migrar` y la de `caj-psql` en `caj-psql`). El valor del token nunca pasa por OpenTofu ni por el estado.
- Cada correo dice dónde escribir: `privacidad@alcanzamos.co` (RF-060). Es la condición del remitente (D-120) y los correos del API ya lo cumplen (ver «Correo» en [`api/README.md`](../../api/README.md)).

## Conexión del API y rol de PostgreSQL (D-205 (2), E11-INF 2.3 bis)

El API y `caj-tareas` entran a PostgreSQL cada uno con su propia identidad administrada: el API con `id-alcanzamos-api-<prod-eus2|uat-mxc>` y las tareas con `id-alcanzamos-tareas-<prod-eus2|uat-mxc>`. `PGUSER` es el nombre de esa identidad y la contraseña es un token de Entra ID de esa identidad. Ninguna de las dos es administradora del servidor. Los administradores son el migrador y `caj-psql`.

Los roles de PostgreSQL de las piezas los crea el migrador, no OpenTofu: `api migrar` aplica las migraciones y después crea un rol por identidad y le da solo lo que el API necesita (lectura y escritura de las tablas, lectura del catálogo, ningún permiso de DDL ni de administración; ver [`api/README.md`](../../api/README.md), «Rol del API»). Cada pieza tiene el suyo y **nunca se comparte uno** entre el API y las tareas: el rol se llama como la identidad de Entra de la pieza. Esta carpeta pasa la lista al migrador (`ROLES_DE_APLICACION`) y la prueba la compara con el `PGUSER` de cada pieza; la creación de los roles y sus permisos van en el PR #144, del API.

El trabajo `caj-migrar` (manual, la misma imagen con `/alcanzamos migrar`, con la identidad del migrador) recibe la lista de roles en `ROLES_DE_APLICACION`: pares `<nombre de la identidad de Entra>=<object id>` separados por comas, armados con los datos de las identidades (`name` y `principal_id`). Por ejemplo:

```
ROLES_DE_APLICACION=id-alcanzamos-api-uat-mxc=<object id del API>,id-alcanzamos-tareas-uat-mxc=<object id de tareas>
```

Reemplaza las dos variables que antes llevaban el rol y el object id del API. El `PGUSER` de `ca-api` y el de `caj-tareas` son exactamente el nombre de su identidad, es decir, el nombre de su rol en esa lista; una prueba de esta carpeta (`tests/red_privada.tftest.hcl`) compara `ca-api`, `caj-tareas` y `caj-migrar`: cada `PGUSER` aparece como rol en `ROLES_DE_APLICACION` con el object id de esa identidad, los dos son distintos y la lista tiene exactamente esas dos entradas. Si se agrega una pieza con identidad propia que entre a PostgreSQL, se suma a la lista y a esa prueba.

La conexión real, el certificado `verify-full` contra el nombre privado del servidor y el rol del API solo se comprueban dentro de Azure, en UAT.

## Acceso a la imagen privada (D-200 (9)(a))

El API, la web, el trabajo de tareas, el de migraciones y `caj-psql` tienen un bloque `registry` con `server = "ghcr.io"`, el usuario `ghcr_usuario` y la contraseña en el secreto `ghcr_nombre_del_secreto` de Container Apps. Ese secreto no tiene valor: apunta al secreto del mismo nombre en el Key Vault del ambiente (`<vault_uri>secrets/ghcr-lectura`, sin versión) y se lee con la identidad de cada pieza: la del API en `ca-api`, la de la web en `ca-web`, la de tareas en `caj-tareas`, la del migrador en `caj-migrar` y la de `caj-psql` en `caj-psql`. Esas identidades las crea [`infra/bootstrap/`](../bootstrap/README.md) sin permisos sobre el Key Vault; el rol «Key Vault Secrets User» **sobre cada secreto** lo asigna el dueño con la raíz [`infra/secretos`](../secretos/README.md), nunca esta raíz ni el pipeline. Sin versión, Container Apps toma la última: renovar el token es cargar una versión nueva con el mismo nombre.

El token lo crea el dueño (US-79 T3): un token clásico con **solo** `read:packages`, con vencimiento, uno por ambiente. La fecha de renovación se anota como la del token de D-167.

Primer despliegue de cada ambiente, en este orden: el bootstrap del ambiente, solo el Key Vault de esta raíz (`-target`), la carga de los secretos y sus roles con [`infra/secretos/`](../secretos/README.md) y, por último, esta raíz completa. Container Apps necesita leer el token al crear la app y el trabajo, así que el token va en el Key Vault, y los roles que lo leen asignados, antes. **Los pasos 1 y 4 son una corrida manual del dueño**, con su cuenta y desde su equipo, no el despliegue por etiqueta del pipeline:

1. Crear solo el Key Vault. Con `-target` no se crea ninguna app ni trabajo, así que las imágenes no se usan, pero sus variables se validan igual. Como las imágenes pueden no estar publicadas todavía (también la copia de `caj-psql`), este paso usa un digest de relleno de 64 ceros. Solo en este paso: sin `-target`, crearía las apps con una imagen que no existe.

   ```sh
   RELLENO=0000000000000000000000000000000000000000000000000000000000000000   # 64 ceros, solo para este paso
   tofu apply -var-file=uat.tfvars \
     -var="imagen_api=ghcr.io/alcanzamos/alcanzamos-api@sha256:$RELLENO" \
     -var="imagen_web=ghcr.io/alcanzamos/alcanzamos-web@sha256:$RELLENO" \
     -var="imagen_psql=ghcr.io/alcanzamos/alcanzamos-psql@sha256:$RELLENO" \
     -var="presupuesto_del_grupo_usd=10" \
     -target=azurerm_key_vault.secretos
   ```

   Nace con el firewall cerrado: solo entra la subred del entorno, por su punto de conexión de servicio.
2. Los roles sobre el Key Vault y sobre cada secreto los da `infra/secretos`, por código; esta raíz no asigna roles. Cómo se aplica, quién corre cada paso y el orden entre los roles y los secretos está en [`infra/secretos/README.md`](../secretos/README.md).
3. Cargar el token. Se lee de la entrada estándar, para que no quede en la línea de comandos, en la lista de procesos ni en el historial. `--expires` lleva la fecha de vencimiento del token. Como el firewall del Key Vault está cerrado, el dueño abre su IP solo mientras carga y la quita al terminar; ese procedimiento (cargar y rotar) está en [`infra/secretos/README.md`](../secretos/README.md):

   ```sh
   read -rs GHCR_TOKEN    # pega el token read:packages y presiona Enter; no se muestra
   printf '%s' "$GHCR_TOKEN" | az keyvault secret set --vault-name kv-alcanzamos-uat-mxc --name ghcr-lectura \
     --file /dev/stdin --encoding utf-8 --content-type "token clásico read:packages de ghcr.io" \
     --expires "<AAAA-MM-DD>T00:00:00Z" --output none
   unset GHCR_TOKEN
   ```

4. Aplicar todo (`tofu apply` sin `-target`), con los tres digests reales, nunca con el de relleno. Esta aplicación también cierra cualquier IP que el dueño haya dejado abierta en el firewall: el código no tiene reglas de IP.

En producción, lo mismo con `kv-alcanzamos-prod-eus2`, `produccion.tfvars` y el token de producción. Para renovar, solo el paso 3; la app toma la versión nueva sin volver a aplicar.

## caj-psql: acceso de emergencia a la base (E11-INF 2.3 bis)

Con la red privada, ninguna persona llega a la base desde su equipo. `caj-psql` es un trabajo manual dentro de la red, que arranca solo el dueño:

- **Identidad propia,** `id-alcanzamos-psql-<prod-eus2|uat-mxc>`: es la otra administradora de Entra de PostgreSQL (la primera es el migrador) y solo lee `ghcr-lectura`, para bajar su imagen. No recibe nada del correo.
- **Sin contraseña ni token en la plantilla.** Recibe `PGHOST`, `PGDATABASE`, `PGUSER` (el nombre de su identidad), `PGSSLMODE = verify-full` y `AZURE_CLIENT_ID`; el token de Entra lo pide adentro del contenedor, por `IDENTITY_ENDPOINT`. Nadie le pasa uno: quedaría legible en la plantilla de la ejecución.
- **Qué corre.** Sin argumentos, solo `psql --version`. Cómo pide el token de Entra y qué script corre lo define el pipeline de despliegue (decisión del dueño del 2026-12-22). El script SQL versionado y revisado en un PR irá como argumento de la ejecución (`az containerapp job start`). Imprime solo conteos o identificadores internos, nunca datos personales: la salida va a Log Analytics.
- **Cada arranque avisa al dueño** (alerta del registro de actividad) y se anota en el registro de incidentes, con la fecha, el motivo y el script.
- **La imagen la publica el pipeline de imágenes.** `ghcr.io/alcanzamos/alcanzamos-psql` es la copia privada, por digest, de la imagen oficial de PostgreSQL 18. La publica el pipeline de imágenes con la regla de los 7 días (D-207, nota del 2026-11-20) y escribe `imagen_psql` en su artefacto `imagenes.tfvars`, junto con los digests del API y de la web. El pipeline `despliegue` la toma solo de ese artefacto, como las del API y de la web; en una aplicación a mano, el dueño la pasa con `-var`. Mientras no haya una corrida publicada, no hay digest real y el paso 6 de «Orden de aplicación del dueño» espera, igual que con las imágenes del API y de la web. El paso 5 (solo el Key Vault) no espera: usa el digest de relleno (ver «Acceso a la imagen privada», paso 1).

## Correo por Zoho CPaaS (D-205 (6), US-80)

El API y el trabajo de tareas mandan el correo por SMTP autenticado contra Zoho CPaaS (antes ZeptoMail), no por Azure Communication Services. Las dos apps reciben las mismas variables:

| Variable | Valor | De dónde sale |
|---|---|---|
| `CORREO_SMTP` | `smtp.zeptomail.com:587` | Fijo en `aplicacion.tf`; el API hace STARTTLS y después se autentica |
| `CORREO_USUARIO` | `emailapikey` | Variable `correo_usuario` |
| `CORREO_CONTRASENA` | Referencia al secreto `correo-contrasena` | `secret_name`, nunca un valor. El secreto de Container Apps tiene `key_vault_secret_id` (`<vault_uri>secrets/correo-contrasena`, sin versión) y se lee con la identidad que tiene asignada cada una: la del API en `ca-api` y la de tareas en `caj-tareas` |
| `CORREO_REMITENTE` | `no-responder@<dominio_de_correo>` | Variable `correo_remitente` (o el valor armado con `dominio_de_correo`) |
| `CORREO_PRIVACIDAD` | `privacidad@alcanzamos.co` | Variable `correo_privacidad` (D-120, RF-060) |
| `URL_PUBLICA` | `https://app.alcanzamos.co` o `https://app-uat.alcanzamos.co` | El dominio de la web (`dominio_de_la_web`): base de los enlaces de los correos, único origen con CORS y el que acepta la defensa contra CSRF |

Los nombres son los de la US-80 ([`api/README.md`](../../api/README.md), «Correo»). `CORREO_ENDPOINT` ya no existe.

**La contraseña.** Es el «Send Mail Token» del agente de envío del ambiente en CPaaS (`avisos-uat` en UAT y `avisos` en producción). **Solo la carga el dueño**, directo en el Key Vault del ambiente, por la entrada estándar, con vencimiento. No se escribe en archivos, notas, chats, tickets ni variables del pipeline, y nunca pasa por OpenTofu ni por el estado (E11-INF P12):

```sh
read -rs CPAAS_TOKEN    # pega el Send Mail Token del agente del ambiente y presiona Enter; no se muestra
printf '%s' "$CPAAS_TOKEN" | az keyvault secret set --vault-name kv-alcanzamos-uat-mxc --name correo-contrasena \
  --file /dev/stdin --encoding utf-8 --content-type "Send Mail Token de Zoho CPaaS" \
  --expires "<AAAA-MM-DD>T00:00:00Z" --output none
unset CPAAS_TOKEN
```

Va con la carga de secretos de «Acceso a la imagen privada» (paso 3, con la IP del dueño abierta solo mientras carga): Container Apps lee el secreto al crear la app y el trabajo, así que tiene que estar en el Key Vault antes del `tofu apply` completo, igual que el token de ghcr.io. En producción, lo mismo con `kv-alcanzamos-prod-eus2` y el token del agente de producción. Para renovar, solo ese comando: la app toma la versión nueva. En un desastre no se cargan copias: se genera un token nuevo (E11-INF P12).

**Quién la lee.** La identidad del API (en `ca-api`) y la de tareas (en `caj-tareas`), cada una con «Key Vault Secrets User» **sobre el secreto `correo-contrasena`** y sobre `ghcr-lectura`; las demás identidades no leen la contraseña de CPaaS. Esos roles los asigna el dueño con la raíz [`infra/secretos`](../secretos/README.md), antes de aplicar esta raíz completa. Esta raíz no asigna roles (una prueba lo fija).

## Servicio de IA del chat (CON-3, SC-E21-32, D-235)

Solo en UAT y apagado por defecto. Con `ia_del_chat = true`, [`ia.tf`](ia.tf) crea tres recursos:

| Recurso | Nombre | Detalle |
|---|---|---|
| Cuenta de Azure AI | `aif-alcanzamos-uat-spc` | En Spain Central, en el grupo de UAT. **Sin claves:** solo entra la identidad del API |
| Proyecto | `proj-chat` | Lo exige Azure para desplegar este modelo. No recibe roles |
| Modelo | `gpt-oss-120b`, versión 4 | `GlobalStandard`, 10.000 tokens por minuto. La versión no se actualiza sola |

**Crear el servicio no enciende la IA.** El API no recibe ninguna variable nueva; el interruptor llega con CON-2.

**Orden, con la cuenta del dueño.** Cada paso va con su plan antes:

1. `infra/suscripcion`, con `-var='regiones_adicionales_de_recursos=["spaincentral"]'`: la política propia deja de negar Spain Central, solo para recursos. Cambia una asignación y no crea ni borra nada.
2. Esta raíz, con `ia_del_chat = true` en `uat.tfvars`. El plan debe decir **3 to add, 0 to change, 0 to destroy**. Si dice otra cosa, no se aplica: antes que nada, revisar que `uat.tfvars` tenga `dominios_propios = true` y los digests que están desplegados.
3. [`infra/secretos`](../secretos/README.md), con `-var="ia_del_chat=true"`: la identidad del API recibe «Cognitive Services OpenAI User» sobre esa cuenta. Crea una asignación.

Los tres valores se quedan puestos: si falta uno en una aplicación posterior, el plan quita lo que creó.

**Lo que hay que saber.**

- **Cuesta por uso, no por existir.** Azure no corta el gasto: el presupuesto del grupo avisa por correo. Los topes por persona y por mes van en el API.
- **El mensaje se puede procesar en cualquier país** donde Azure tenga el modelo. Es una excepción a D-071, solo para UAT y con datos inventados.
- **Sin registros de diagnóstico:** lo que se escribe en el chat no va a Log Analytics (D-228).
- **Azure retira el modelo el 2027-09-15.** Consultado el 2026-12-30 (`az cognitiveservices model list`), con una cuota de 5.000 en la suscripción y el proveedor `Microsoft.CognitiveServices` ya registrado.
- **Para quitarlo:** `ia_del_chat = false` en `infra/secretos` y después aquí. Azure guarda la cuenta borrada unos días, y mientras tanto el nombre sigue ocupado.

## Regiones

Cada ambiente va en una región: producción en `eastus2` (D-208) y UAT, mientras esté en la suscripción del SENA, en `mexicocentral`. La variable `ubicacion` la fija y forma el sufijo de los nombres.

### Producción: East US 2 (D-208)

La región es `eastus2` (sufijo `eus2`), con el respaldo georredundante de producción en Central US (su región pareada). Nada de esto se ha comprobado en Azure todavía. El dueño levantó la pausa de D-204 para UAT el 2026-12-22 (producción sigue en pausa), y estas consultas de solo lectura se hacen antes del primer despliegue de producción, con la cuenta del dueño, en la suscripción de pago por uso:

| Qué | Consulta | Se espera |
|---|---|---|
| Región | `az rest --method get --url https://management.azure.com/subscriptions/<id>/locations?api-version=2022-12-01` | `eastus2` existe para la suscripción, con zonas 1, 2 y 3 |
| PostgreSQL flexible | `az postgres flexible-server list-skus --location eastus2 --subscription <id>` | Burstable con `Standard_B1ms`; versión 18; respaldo georredundante disponible; las zonas que muestre, para `postgres_zona` de producción (UAT va sin zona) |
| Container Apps | `az provider show -n Microsoft.App --subscription <id>` | `managedEnvironments`, `containerApps` y `jobs` en `eastus2`, con perfiles de carga de trabajo |
| Cuota de Container Apps | `az rest --method get --url https://management.azure.com/subscriptions/<id>/providers/Microsoft.App/locations/eastus2/usages?api-version=2024-03-01` | Un entorno por ambiente. Se repite después de que `infra/suscripcion` registre los proveedores |
| Política de la suscripción | `az policy assignment list --subscription <id> --disable-scope-strict-match` | La política P1 de `infra/suscripcion` deja `eastus2`, `centralus` (solo para restaurar el respaldo) y `global` |

### UAT: México Central (suscripción del SENA)

La política de regiones asignada a la suscripción solo permite `francecentral`, `spaincentral`, `chilecentral`, `switzerlandnorth` y `mexicocentral`; UAT va en la más cercana (decisión del dueño del 2026-12-22), con el sufijo `mxc`. Los datos de UAT quedan en México: son inventados, y las únicas cuentas son las del dueño.

Lo que ya se sabe, de consultas de solo lectura en esta misma suscripción (E11-CYR, 2026-10-17, y ADR-006, 2026-10-19):

- PostgreSQL flexible: Burstable `Standard_B1ms` sin `reason` ni `restricted`, versiones 11 a 18.
- `Microsoft.App/managedEnvironments`, `Microsoft.KeyVault/vaults` y `Microsoft.DBforPostgreSQL/flexibleServers` existen en `mexicocentral`.
- Sin respaldo georredundante (`geoBackupSupported` «Disabled») ni región pareada. UAT no lo usa: `geo_redundant_backup_enabled` es solo de producción.
- `list-skus` no informa zonas en `mexicocentral`. UAT va sin zona (decisión del dueño del 2026-12-22) y Azure elige una.
- Container Apps, PostgreSQL, Key Vault, Log Analytics, las alertas de Azure Monitor y el almacenamiento tienen precio en `mexicocentral` (E11-INF, 2026-11-17).

Antes del primer despliegue de UAT, el dueño corre estas consultas de solo lectura, en la sesión del SENA:

| Qué | Consulta | Se espera |
|---|---|---|
| PostgreSQL flexible | `az postgres flexible-server list-skus --location mexicocentral --subscription <id-de-la-suscripcion>` | Burstable con `Standard_B1ms`, sin restricción; versión 18 |
| Container Apps | `az provider show -n Microsoft.App --subscription <id-de-la-suscripcion>` | `managedEnvironments`, `containerApps` y `jobs` en Mexico Central |
| Alertas de consultas | `az provider show -n Microsoft.Insights --subscription <id-de-la-suscripcion>` | `scheduledQueryRules` en Mexico Central |
| Cuota de Container Apps | `az rest --method get --url https://management.azure.com/subscriptions/<id-de-la-suscripcion>/providers/Microsoft.App/locations/mexicocentral/usages?api-version=2024-03-01` | Un entorno. Se repite después de que `infra/suscripcion` registre los proveedores |
| Políticas | `az policy assignment list --subscription <id-de-la-suscripcion> --disable-scope-strict-match` | La política de regiones asignada a la suscripción (cinco regiones) y, después de `infra/suscripcion`, la propia: `mexicocentral` y `global` |

`list-skus` muestra el SKU sin restricción, pero una suscripción de estudiante puede rechazar un recurso por una restricción de la oferta que la consulta no muestra (ADR-006). Se sabe al crearlo: si pasa, se para y decide el dueño.

## Antes del primer despliegue (D-120)

No bloquean la US-44.

1. **Red de PostgreSQL.** Decidida (D-205 (2)): red privada, sin regla `0.0.0.0` ni acceso público. Esa elección no se cambia después en el mismo servidor, y el respaldo georredundante de producción tampoco: los dos se fijan al crearlo.
2. **Contraseña de CPaaS** en el Key Vault de cada ambiente, cargada por el dueño (ver «Correo por Zoho CPaaS»). Ya no hay rol de correo de Azure (D-205 (6)).
3. **Comprobar con `list-skus`** que PostgreSQL 18 existe en East US 2 y qué zonas muestra (ver «Producción: East US 2»): esa zona va en `postgres_zona` de producción, donde es obligatoria. UAT va sin zona y se comprueba en México Central (ver «UAT: México Central»). El inquilino de UAT es el del SENA (`soy.sena.edu.co`); el de producción, el de la suscripción de pago por uso.
4. **Costos en ADR-006:** la regla de alerta y la retención de 90 días.
5. **Probar que el aviso de la alerta llega** a `andres@alcanzamos.co` (O-5).
6. **Variables de la base (D-123, D-204).** La configuración pasa `PGHOST`, `PGDATABASE`, `PGUSER`, `PGSSLMODE` (`verify-full`) y `AZURE_CLIENT_ID`, y nunca `BASE_DE_DATOS_URL`: con `AZURE_CLIENT_ID` presente, el API no arranca si la recibe. Ese rechazo lo agrega el PR #144 (`api/README.md`, «Dos formas de conectar»); hasta que entre, el API de `main` todavía acepta la URL. La conexión real solo se prueba dentro de Azure, en UAT.

## Registro de eventos de seguridad

- El campo con el tipo de evento se llama `evento_seguridad`; la alerta depende de ese nombre. El API ya lo escribe así (`api/README.md`, «Eventos de seguridad»).
- E11-DAR §7 habla de un «contador por origen», pero el registro del API **no incluye origen ni IP** (D-123; `api/README.md`): sigue sin ser un dato personal (NM-03).

## Versiones

Consultadas el 2026-10-22:

- OpenTofu 1.13.2 (publicada el 2026-10-21): `https://github.com/opentofu/opentofu/releases`.
- Proveedor `hashicorp/azurerm` 5.11.0 (2026-10-23): `https://github.com/hashicorp/terraform-provider-azurerm/releases`. Desde la versión 5 el valor por defecto de `resource_provider_registrations` es `none`; `versiones.tf` lo fija en `none` de forma explícita. Los proveedores los registra `infra/suscripcion`, una vez por suscripción, con la cuenta del dueño; la identidad del pipeline no puede registrarlos.
- Sin proveedor `azuread` en ninguna raíz (D-049, D-205 (1)).

## Validación

Sin credenciales y sin aplicar. `tofu test` hace solo plan, con el proveedor simulado (`tests/ambientes.tftest.hcl`): comprueba los nombres, las etiquetas, los tamaños y el remitente de cada ambiente, los valores de UAT (S11), que producción conserve sus nombres (`tests/proveedores.tftest.hcl` comprueba además que no hay recursos de registro de proveedores y que el proveedor lleva `resource_provider_registrations = "none"`) y que se rechacen un ambiente desconocido, un dominio de otro ambiente y una retención del Key Vault fuera de 7 a 90 días. `tests/red_privada.tftest.hcl` comprueba la red (subred `/27` del entorno con solo el perfil de consumo, subred delegada y zona DNS privada de PostgreSQL), que PostgreSQL no tenga acceso público ni regla de firewall, el respaldo georredundante solo en producción, que los administradores de Entra sean el migrador y `caj-psql` (`ServicePrincipal`) y no el API, que ni el API ni los trabajos lleven la URL de conexión ni una contraseña de PostgreSQL, que el Key Vault niegue todo por defecto y solo deje pasar la subred del entorno (con su punto de conexión de servicio), que cada pieza lea su propia identidad y que producción no vuelva a la región anterior (ni su ejemplo nombre México Central ni su sufijo deje de ser `-eus2`). `tests/registro.tftest.hcl` comprueba, en los dos ambientes, que el API y el trabajo programado bajen la imagen de ghcr.io con el token del Key Vault leído con la identidad de cada uno (la del API en `ca-api` y la de tareas en `caj-tareas`), que la imagen se acepte solo por digest (se rechazan `:1.0.0`, `:v0.1.0`, `:latest`, etiqueta con digest, un digest corto, en mayúsculas o de otro algoritmo y otra imagen) y que el usuario de ghcr.io y el nombre del secreto sean válidos. `tests/correo.tftest.hcl` comprueba que no quede ningún recurso de Azure Communication Services, ni `CORREO_ENDPOINT`, ni la salida de sus registros DNS; que el API y el trabajo de tareas tengan `CORREO_SMTP`, `CORREO_USUARIO`, `CORREO_REMITENTE` y `CORREO_CONTRASENA`; que la contraseña vaya solo como `secret_name`, nunca como valor, y que su secreto apunte al Key Vault con la identidad de la app; y que se rechacen un remitente de otro dominio o sin arroba, un usuario vacío y un nombre de secreto inválido.

`tests/web_trabajos_y_topes.tftest.hcl` comprueba `ca-web` (su identidad, su imagen por digest, solo `API_URL`, solo HTTPS y sus sondas en `/salud`) y `caj-psql` (manual, su identidad, su imagen por digest, sin correo ni secretos en variables, y su alerta); `CORREO_PRIVACIDAD` y `URL_PUBLICA` en el API y las tareas; el cron de las tareas solo en producción; PostgreSQL sin zona en UAT, con sus alertas de encendido (la del arranque, solo con el evento `Succeeded`), y la zona de producción por variable y obligatoria; el tope diario de Log Analytics, como máximo 0,2 GB en UAT, y su alerta al 80 % sobre las últimas 24 horas; que UAT sin su archivo de variables no herede los valores de producción; los dominios propios con su certificado administrado y la salida `registros_dns`; el presupuesto del grupo; que UAT lea solo sus identidades y que esta raíz no asigne roles; y que el ejemplo de producción no nombre la suscripción de estudiante ni el SENA (D-205 (11)).

`tests/verificador_uat.tftest.hcl` suma las pruebas de la verificación independiente: los valores de `uat.tfvars.example`, los `ignore_changes` que evitan recrear recursos, la forma completa de las alertas, el presupuesto con el monto que se le pasa, la matriz de identidades y lecturas de las cinco piezas, las dos fases de los dominios propios y los límites de las validaciones.

`tests/uat_suscripcion_sena.tftest.hcl` comprueba UAT en la suscripción del SENA, en `mexicocentral`: el sufijo `-uat-mxc` en todos los recursos, el grupo y las identidades que lee; que los recursos regionales tomen la región del grupo; los límites de longitud de los nombres; PostgreSQL sin zona ni respaldo georredundante; que el Key Vault y la autenticación de Entra de PostgreSQL usen el inquilino de la suscripción; que el proveedor use `subscription_id` y `tenant_id` de las variables; que producción siga en `eastus2` y se rechace en `mexicocentral`; que se rechacen una región desconocida y un inquilino que no es un GUID; y los ID de cada ejemplo de variables.

```sh
cd infra/azure
tofu init -backend=false
tofu validate
tofu test
tofu fmt -check -recursive ..
```
