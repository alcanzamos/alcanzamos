# infra/bootstrap/

Lo que se crea **una sola vez por ambiente, con la cuenta del dueño**, antes del primer despliegue de ese ambiente (D-119, opción A). Cada ambiente vive en **su suscripción**, con su grupo de recursos, su estado y su identidad de pipeline (E11-INF 2.17). El mismo código, con las variables `ambiente` (`uat` o `produccion`), `subscription_id`, `tenant_id`, `ubicacion` y `dueno_object_id`.

| Ambiente | Suscripción e inquilino | Región (`ubicacion`) | Sufijo |
|---|---|---|---|
| `produccion` | Pago por uso, con su inquilino | `eastus2` (D-208), la única que acepta | `-prod-eus2` |
| `uat` | Por ahora, Azure for Students del SENA, inquilino `soy.sena.edu.co` (decisión del dueño del 2026-12-22) | `mexicocentral`, la permitida más cercana por la política de regiones asignada a la suscripción | `-uat-mxc` |

Los ID reales de la suscripción y del inquilino no van en el repositorio: el dueño los pasa al aplicar, desde sus archivos de variables locales, que no se suben. Si UAT vuelve a la suscripción de pago por uso, se aplica con `ubicacion = "eastus2"` y sus nombres pasan a `-uat-eus2`.

## Qué crea

| Recurso | Producción (O-14) | UAT |
|---|---|---|
| Grupo de recursos, en la región del ambiente | `rg-alcanzamos-prod-eus2` | `rg-alcanzamos-uat-mxc` |
| Cuenta del estado remoto (contenedor `tfstate`) | `stalcanzamostfeus2` | `stalcanzamostfuatmxc` |
| Identidad administrada del pipeline | `id-alcanzamos-pipeline-prod-eus2` | `id-alcanzamos-pipeline-uat-mxc` |
| Conexión de servicio de Azure DevOps (nombre por defecto) | `sc-alcanzamos-prod-eus2` | `sc-alcanzamos-uat-mxc` |
| Identidades de carga | `id-alcanzamos-<rol>-prod-eus2` | `id-alcanzamos-<rol>-uat-mxc` |
| Clave del estado de `infra/azure` (salida `backend`) | `produccion.tfstate` | `uat.tfstate` |
| Rol del dueño, solo sobre la cuenta del estado | «Storage Blob Data Contributor» sobre `stalcanzamostfeus2` | «Storage Blob Data Contributor» sobre `stalcanzamostfuatmxc` |

`<rol>` es `api`, `web`, `tareas`, `migrador` o `psql`.

La cuenta de almacenamiento admite solo de 3 a 24 letras minúsculas y números, y su nombre es único en todo Azure: UAT agrega `uat`.

1. **Sin registro de proveedores de recursos.** Un recurso de registro en el estado de un bootstrap sería un dueño doble si otro bootstrap comparte la suscripción, y destruir un bootstrap desregistraría los del otro. Los registra [`infra/suscripcion`](../suscripcion/README.md), una vez por suscripción, con la configuración del proveedor (`resource_providers_to_register`). Aquí el proveedor lleva `resource_provider_registrations = "none"` y no hay recursos `azurerm_resource_provider_registration`. Nunca se registran a mano con `az provider register`.
2. **Grupo de recursos** del ambiente, en su región.
3. **Estado remoto:** la cuenta de almacenamiento del ambiente, en su suscripción, con el contenedor `tfstate`, sin claves compartidas.
4. **Identidad del pipeline:** una identidad administrada asignada por el usuario, con una credencial federada para Azure DevOps (*workload identity federation*). **Sin secretos, sin registro de aplicación y sin proveedor `azuread`:** no pide permisos de directorio en Entra (D-049, D-205 (1)). Es el mismo mecanismo en los dos ambientes, para que UAT pruebe el camino de producción. El inquilino del SENA no deja crear registros de aplicación; una identidad administrada no lo necesita (la prueba R-9 de D-049 lo comprobó en esa suscripción).
   - Emisor y sujeto: **los que muestra la conexión de servicio de Azure DevOps**, copiados en `credencial_federada_emisor` y `credencial_federada_sujeto`. Sin valor, se derivan: emisor `https://vstoken.dev.azure.com/<ID de la organización>` y sujeto `sc://alcanzamos/alcanzamos/<conexión de servicio>` (`conexion_de_servicio`, por defecto `sc-<sufijo>`). Una conexión nueva suele mostrar otro formato (emisor `https://login.microsoftonline.com/<inquilino>/v2.0` y sujeto `/eid1/c/pub/t/…`): por eso se copian, en los dos ambientes.
   - Permisos: solo dos. «Contributor» **solo sobre el grupo de su ambiente** y «Storage Blob Data Contributor» solo sobre la cuenta de su estado. **No puede asignar roles** (ni Owner, ni User Access Administrator, ni Role Based Access Control Administrator). La de UAT no tiene permiso alguno fuera de su grupo y su estado, y vive en otra suscripción y otro inquilino que producción.
5. **Cinco identidades de carga,** una por pieza: API, web (D-206 (7)), tareas (E11-INF 2.4), migrador (2.3) y `caj-psql` (2.3 bis). Se crean aquí para que el pipeline no pueda asignar roles. La salida `identidades_de_carga` da de cada una el nombre, el ID, el `client_id` y el `principal_id`, para `infra/azure`.
   - **El bootstrap no les asigna ningún rol.** El rol provisional del API («Key Vault Secrets User» sobre el grupo) se quitó. El segundo paso, [`infra/secretos`](../secretos/README.md), asigna «Key Vault Secrets User» **sobre cada secreto**: `ghcr-lectura` al API, la web, las tareas, el migrador y `caj-psql` (la imagen de PostgreSQL 18 se copia por digest a ghcr.io como paquete privado `alcanzamos-psql`), y la contraseña de CPaaS (`correo-contrasena`) al API y a las tareas. También da al dueño «Key Vault Secrets Officer» sobre el Key Vault de cada ambiente, para cargar y rotar los secretos: es la única asignación sobre el Key Vault completo. Va aparte porque necesita el Key Vault y los secretos, que existen solo después de `infra/azure`; y el pipeline no puede asignar roles.
   - Las tareas (`caj-tareas`) tienen su propia identidad, `id-alcanzamos-tareas-<ambiente>-<región>`. Que `infra/azure` la use en vez de la del API es un cambio de `infra/azure`, no de este bootstrap.
6. **Rol del dueño sobre el estado.** La cuenta del dueño (`dueno_object_id`) recibe «Storage Blob Data Contributor» **solo sobre la cuenta del estado** de su ambiente. Nada sobre el grupo ni la suscripción, y ningún rol que asigne roles. Es el mismo rol en los dos ambientes.
   - Sirve para dos cosas: subir la copia `bootstrap.tfstate` y correr a mano `infra/azure` (la primera vez y cuando haga falta). El estado de `infra/azure` vive en esta cuenta, con `use_azuread_auth`.
   - Owner no da acceso a los blobs, y la cuenta tiene las claves compartidas apagadas. Sin este rol, la copia con `--auth-mode login` y el `tofu init` de `infra/azure` fallan.
   - El pipeline sigue con sus dos roles y nada más.
   - El object ID se obtiene con `az ad signed-in-user show --query id -o tsv`, con la sesión abierta en el inquilino del ambiente. Cada inquilino da otro: no va en el repositorio.

## Primer despliegue de cada ambiente (orden)

1. **Antes de cualquier bootstrap,** el dueño aplica `infra/suscripcion` en la suscripción del ambiente (proveedores y política P1; en la de pago por uso, también los presupuestos). Sin eso, Azure rechaza crear la cuenta de almacenamiento y las identidades: en la del SENA, `Microsoft.Storage`, `Microsoft.KeyVault`, `Microsoft.Network` y `Microsoft.DBforPostgreSQL` no estaban registrados.
2. En Azure DevOps, el dueño empieza la conexión de servicio del ambiente: Azure Resource Manager, identidad federada, **manual, con identidad administrada**. Al nombrarla, Azure DevOps muestra el emisor y el sujeto: los copia.
3. El dueño corre `tofu apply` en `infra/bootstrap/` con su cuenta, en la suscripción del ambiente, con el emisor y el sujeto del paso 2 (ver «Dónde queda su estado»). Necesita el ID de la organización de Azure DevOps y el object ID de su cuenta en el inquilino del ambiente.
4. Termina la conexión de servicio con las salidas: `client_id_del_pipeline`, `tenant_id` y la suscripción del ambiente. Los pasos de Azure DevOps (conexión, grupo de variables `despliegue-<ambiente>`, archivo seguro y environment) están en [`.azure-pipelines/README.md`](../../.azure-pipelines/README.md), «Despliegue». Por ahora el pipeline solo tiene la etapa de UAT.
5. **La primera vez, el dueño aplica a mano** `infra/azure/` con `-target`, solo el Key Vault, con la salida `backend` y su rol sobre la cuenta del estado (ver «Estado de cada ambiente» en su [README](../azure/README.md)). No es el despliegue por etiqueta.
6. **Segundo paso:** el dueño aplica [`infra/secretos`](../secretos/README.md). Primero solo su rol «Key Vault Secrets Officer» (`-target`). Después carga los dos secretos (el token `read:packages` de ghcr.io y la contraseña de CPaaS), con su IP habilitada en el Key Vault solo mientras carga. Por último aplica la raíz completa, que da a cada identidad el rol de lectura de cada secreto que necesita. El procedimiento está en el README de `infra/secretos`.
7. **La primera vez, el dueño aplica a mano** todo `infra/azure`. Las siguientes, lo aplica el despliegue por etiqueta.
8. En PostgreSQL, el administrador de Entra ID crea el rol de la identidad del API, con los permisos mínimos.

En la suscripción del SENA, antes de crear nada de UAT, el dueño borra los recursos de la prueba R-9 (`rg-alcanzamos-prueba-r9` y `sc-alcanzamos-prueba-r9`), como decidió el 2026-12-02.

## Dónde queda su estado y cómo se respalda

- **El estado del bootstrap es local, un archivo por ambiente.** El bloque `backend "local" {}` recibe la ruta al iniciar, así los dos ambientes no comparten estado. UAT, en la suscripción del SENA:

  ```sh
  az login --tenant soy.sena.edu.co
  cd infra/bootstrap
  tofu init -reconfigure -backend-config="path=uat.tfstate"
  tofu apply -var="ambiente=uat" -var="ubicacion=mexicocentral" \
    -var="subscription_id=<id-de-la-suscripcion>" -var="tenant_id=<id-del-inquilino>" \
    -var="azure_devops_organizacion_id=<ID>" \
    -var="dueno_object_id=<object id de la cuenta del dueño en el inquilino>" \
    -var="credencial_federada_emisor=<emisor de la conexión de servicio>" -var="credencial_federada_sujeto=<sujeto de la conexión de servicio>"
  ```

  El object ID sale de `az ad signed-in-user show --query id -o tsv`, después del `az login` al inquilino del ambiente.

  Producción: `path=produccion.tfstate`, `-var="ambiente=produccion"`, sin `ubicacion` (`eastus2`), con la suscripción y el inquilino de pago por uso, el emisor y el sujeto de su propia conexión de servicio y `-var="dueno_object_id=<object id de la cuenta del dueño en ese inquilino>"`.

  Los archivos `uat.tfstate` y `produccion.tfstate` quedan en el equipo del dueño. Están en `.gitignore` y nunca se suben. No tienen contraseñas, porque nada aquí usa secretos, pero sí identificadores de la suscripción y de Entra ID.
- **Respaldo.** Después del primer `apply` de cada ambiente, el dueño sube una copia al contenedor `tfstate` de ese ambiente como `bootstrap.tfstate`, con su cuenta y su rol sobre la cuenta del estado. En UAT: `az storage blob upload --auth-mode login --account-name stalcanzamostfuatmxc --container-name tfstate --name bootstrap.tfstate --file uat.tfstate --overwrite`; en producción, con `stalcanzamostfeus2` y `produccion.tfstate`. Repite la copia después de cada `apply` del bootstrap. `--overwrite` hace falta desde la segunda copia, porque el blob ya existe. El rol puede tardar unos minutos en aplicarse después del primer `apply`: si la primera copia o el primer `tofu init` de `infra/azure` responden que no hay permiso, se espera y se repite.
- **Protección del contenedor.** Cada cuenta tiene versionado de blobs y borrado suave de 30 días para blobs y contenedores. Así se recupera una versión anterior del estado del bootstrap o de `infra/azure`.
- **Si se pierde el estado local,** se baja la copia del contenedor del ambiente. Sin estado, OpenTofu no sabe que los recursos existen y habría que importarlos.

## Validación

Sin credenciales y sin aplicar. `tofu test` hace solo plan, con los proveedores simulados. Comprueba los nombres de cada ambiente, la región por defecto `eastus2`, UAT en `mexicocentral` con el sufijo `-mxc` y la suscripción y el inquilino del SENA, que producción solo acepte `eastus2`, que el inquilino sea un GUID y que el proveedor use la suscripción y el inquilino de las variables, que el pipeline tenga solo «Contributor» sobre su grupo y «Storage Blob Data Contributor» sobre su estado, la credencial federada (derivada o copiada de la conexión de servicio) con el mismo mecanismo en los dos ambientes, las cinco identidades de carga con sus salidas, que no haya `azuread`, ni `Microsoft.Communication`, ni el rol «Communication and Email Service Owner» (ningún `.tf` nombra Communication), que los únicos roles del plan sean los dos del pipeline y el del dueño, y ninguna identidad de carga reciba un rol, ni «Key Vault Secrets User» sobre el grupo (ese rol está en `infra/secretos`), que no haya recursos de registro de proveedores y el proveedor lleve `resource_provider_registrations = "none"`, que el pipeline no tenga más roles que esos dos, que el dueño tenga solo «Storage Blob Data Contributor» sobre la cuenta del estado, como usuario, que `dueno_object_id` sea obligatorio y un GUID y que se rechace un ambiente desconocido (`tests/*.tftest.hcl`). `tests/verificador_dueno_estado.tftest.hcl` comprueba que el rol del dueño siga al object ID que se pasa, que `dueno_object_id` rechace lo mismo que en `infra/secretos` y que ninguna asignación de rol quede en archivos `*.tofu` o `*.tf.json`, en módulos o en otro recurso cuyo tipo diga `role_assignment` (no ve una asignación hecha con `azapi` o con una plantilla ARM).

```sh
cd infra/bootstrap
tofu init -backend=false
tofu validate
tofu test
```
