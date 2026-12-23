# infra/

Infraestructura como código con OpenTofu (MPL 2.0), sin secretos (ADR-001, ADR-006). Producción en East US 2 (D-208). UAT, por ahora, en la suscripción Azure for Students del SENA, en México Central (decisión del dueño del 2026-12-22).

- Nunca van aquí: secretos, `.env`, estado de OpenTofu, volcados de base de datos ni datos de personas reales.
- Reglas: estándar de codificación (E17-ECO) y revisión con `gitleaks`.

| Carpeta | Qué es | Se aplica |
|---|---|---|
| [`local/`](local/README.md) | Ambiente de desarrollo en Docker: PostgreSQL 18 y Mailpit | En el equipo del dueño |
| [`suscripcion/`](suscripcion/README.md) | Lo de toda la suscripción: registro de proveedores, política P1 (regiones y etiquetas) y, en la de pago por uso, presupuestos | **Una vez por suscripción, el dueño, primero**; estado local del dueño, un archivo por suscripción |
| [`bootstrap/`](bootstrap/README.md) | Grupo, estado remoto, identidades del pipeline y de carga, por ambiente (sin registrar proveedores) | Una vez por ambiente, con la cuenta del dueño, después de `suscripcion/` y antes de su primer despliegue |
| [`secretos/`](secretos/README.md) | «Key Vault Secrets User» sobre cada secreto, para cada identidad que lo lee, y «Key Vault Secrets Officer» del dueño sobre el Key Vault para cargar y rotar los secretos (E11-INF 2.14, segundo paso del bootstrap). No lee valores | Una vez por ambiente, el dueño, después de crear el Key Vault con `azure/` y antes del `apply` completo de `azure/` |
| [`azure/`](azure/README.md) | Recursos de UAT y de producción: el mismo código con los parámetros de cada ambiente | La primera vez de cada ambiente, **el dueño a mano** (primero solo el Key Vault, después completo); después, en UAT, el despliegue por etiqueta (pipeline `despliegue`); en producción, su etapa, que todavía no existe |

## Ambientes (D-200 (8))

| Ambiente | Dónde | Datos | Código | Variables y estado |
|---|---|---|---|---|
| Desarrollo | Local, en Docker | Sintéticos; ningún correo sale del equipo | `local/` | `local/.env` |
| UAT | Por ahora, suscripción Azure for Students del SENA (inquilino `soy.sena.edu.co`), en `mexicocentral` | Financieros inventados; solo las cuentas y los buzones del dueño | `bootstrap/` y `azure/` con `ambiente = "uat"` y `ubicacion = "mexicocentral"` | `azure/uat.tfvars`; estado `uat.tfstate` en `stalcanzamostfuatmxc` |
| Producción | Suscripción de pago por uso, en `eastus2` | Reales | `bootstrap/` y `azure/` con `ambiente = "produccion"` | `azure/produccion.tfvars`; estado `produccion.tfstate` en `stalcanzamostfeus2` |

UAT y producción usan el mismo código de `azure/`, sin copiar la carpeta: solo cambian la suscripción, el inquilino, la región, los nombres, el dominio de correo y, si hace falta, los tamaños. Los ID reales de las suscripciones y de los inquilinos van solo en los archivos de variables locales (`*.tfvars`, que no se suben). Los dos despliegan igual: el pipeline entra a cada suscripción con una identidad administrada y una credencial federada, sin registro de aplicación. En la suscripción del SENA, la política de regiones asignada a la suscripción solo permite `francecentral`, `spaincentral`, `chilecentral`, `switzerlandnorth` y `mexicocentral`; UAT va en la más cercana. Los nombres de cada ambiente, el plan y el backend están en [`azure/README.md`](azure/README.md).

| Recurso | Producción | UAT |
|---|---|---|
| Grupo | `rg-alcanzamos-prod-eus2` | `rg-alcanzamos-uat-mxc` |
| Estado remoto | `stalcanzamostfeus2` | `stalcanzamostfuatmxc` |
| Identidad del pipeline | `id-alcanzamos-pipeline-prod-eus2` | `id-alcanzamos-pipeline-uat-mxc` |
| Conexión de servicio | `sc-alcanzamos-prod-eus2` | `sc-alcanzamos-uat-mxc` |
| Resto de los recursos | `<tipo>-alcanzamos-prod-eus2` | `<tipo>-alcanzamos-uat-mxc` |
| Dominio de correo | `avisos.alcanzamos.co` | `avisos-uat.alcanzamos.co` |

## Orden de aplicación

1. [`suscripcion/`](suscripcion/README.md): una vez por suscripción, el dueño. Registra los proveedores (con la configuración del proveedor `azurerm`, no como recursos y nunca a mano) y pone la política P1. En la de pago por uso, también los presupuestos de la suscripción; en la del SENA (`oferta = "estudiante"`), no, porque el dueño ya tiene allí el suyo.
2. [`bootstrap/`](bootstrap/README.md): una vez por ambiente (`uat`, `produccion`), el dueño, en la suscripción del ambiente. Crea la identidad administrada del pipeline con su credencial federada. Lleva `resource_provider_registrations = "none"`.
3. [`azure/`](azure/README.md) con `-target`, solo el Key Vault de cada ambiente: **la primera vez lo corre el dueño a mano**, con su cuenta, no el despliegue por etiqueta. Después, [`secretos/`](secretos/README.md) con `-target`, solo su rol de «Key Vault Secrets Officer», y el dueño carga los secretos. Con el firewall del Key Vault cerrado a la subred (P9), habilita su IP solo mientras carga y la quita al terminar (ver «Cargar y rotar secretos» en `secretos/`).
4. [`secretos/`](secretos/README.md) completo: una vez por ambiente, el dueño. Asigna «Key Vault Secrets User» sobre cada secreto. Container Apps resuelve las referencias al Key Vault al crear la app y el trabajo, así que este paso va antes del `apply` completo.
5. [`azure/`](azure/README.md) completo: **la primera vez de cada ambiente lo corre el dueño a mano**, con su cuenta; no es el despliegue por etiqueta. También con `resource_provider_registrations = "none"`. Los despliegues siguientes van por etiqueta: en UAT, con el pipeline `despliegue` ([`.azure-pipelines/README.md`](../.azure-pipelines/README.md), «Despliegue»); en producción, con la etapa de producción del pipeline de despliegue, que todavía no existe.

Hasta el primer despliegue de cada ambiente, nada de esto se aplica en Azure (D-119). La pausa de D-204 sigue para producción; D-231 la levantó solo para UAT. El pipeline `infra` solo valida.
