# infra/suscripcion/

Lo que es **de una suscripción y no de un ambiente** (E11-INF 2.17). Lo aplica el dueño, **una vez por suscripción**, con su cuenta, **antes** de los bootstraps y de `infra/azure`. Ningún bootstrap ni el pipeline lo toca. Hoy son dos suscripciones (decisión del dueño del 2026-12-22):

| Suscripción | `oferta` | Ambiente | Regiones permitidas | Presupuestos de la suscripción | Estado |
|---|---|---|---|---|---|
| Pago por uso, con su inquilino | `pago-por-uso` (por defecto) | Producción | `eastus2`, `centralus`, `global` | Los dos de abajo | `suscripcion.tfstate` |
| Azure for Students del SENA, inquilino `soy.sena.edu.co` | `estudiante` | UAT, por ahora | La de la variable `ubicacion` (`mexicocentral` para UAT), `global` | Ninguno (ver «Suscripción de estudiante») | `suscripcion-estudiante.tfstate` |

Los ID reales de las suscripciones y de los inquilinos no van en el repositorio: el dueño los pasa al aplicar. Lo demás (proveedores, etiquetas, copias de las definiciones y el rol de sus identidades) es igual en las dos, salvo el alcance de las políticas: la del SENA es compartida (puede tener grupos de otros proyectos), y allí las tres políticas alcanzan solo los grupos `rg-alcanzamos-*` y sus recursos (ver «Suscripción compartida: solo `rg-alcanzamos-*`»).

La pausa de D-204 se levantó solo para UAT (D-231): esta raíz se aplica en la suscripción de UAT. En la de pago por uso, nada se aplica mientras siga la pausa para producción.

## Qué lleva

1. **Registro de los proveedores de recursos** (O-14, D-076), con la configuración del proveedor `azurerm`, **no como recursos**: `Microsoft.App`, `Microsoft.Consumption`, `Microsoft.DBforPostgreSQL`, `microsoft.insights`, `Microsoft.KeyVault`, `Microsoft.ManagedIdentity`, `Microsoft.Network`, `Microsoft.OperationalInsights`, `Microsoft.PolicyInsights` y `Microsoft.Storage` (diez; ver la tabla de servicios más abajo). No se registra `Microsoft.Communication`: el correo sale por Zoho CPaaS (D-205). Nunca se registran a mano con `az provider register`. `microsoft.insights` va en minúsculas porque Azure lo devuelve así y `azurerm` compara el nombre exacto: con mayúsculas lo salta sin error y queda sin registrar. Los proveedores se registran al iniciar el proveedor `azurerm`, así que ya un `tofu plan` los registra.
2. **Política P1** (Azure Policy, asignada a la suscripción). Las **regiones** siguen con efecto `Deny` y con las definiciones integradas; las **etiquetas** `proyecto` y `ambiente` ya **no se exigen**: se **agregan o se heredan** con efecto `Modify`, con **dos definiciones propias copiadas de las integradas** (solo cambia `roleDefinitionIds`, a Tag Contributor) y nunca se rechaza un recurso por no llevarlas (decisión del dueño, 2026-11-18):

   | Asignación | Definición | ID | Efecto | Parámetros |
   |---|---|---|---|---|
   | `alcanzamos-regiones-recursos` | Allowed locations | `e56962a6-4747-49cd-b67b-bf8b01975c4c` | `Deny` | `listOfAllowedLocations` = `eastus2`, `centralus`, `global` |
   | `alcanzamos-regiones-grupos` | Allowed locations for resource groups | `e765b5de-1225-4ba3-bd56-1ac6695af988` | `Deny` | `listOfAllowedLocations` = `eastus2`, `centralus`, `global` |
   | `alcanzamos-etiqueta-proyecto-recursos` y `alcanzamos-etiqueta-ambiente-recursos` | Propia: `alcanzamos-copia-heredar-etiqueta-del-grupo`, copia de «Inherit a tag from the resource group if missing» | ID de Azure al crearla (la integrada era `ea3f2387-…`) | `Modify` (fijo en la definición) | `tagName` = `proyecto` / `ambiente` |
   | `alcanzamos-etiqueta-proyecto-grupos` | Propia: `alcanzamos-copia-agregar-etiqueta-a-grupos`, copia de «Add a tag to resource groups» | ID de Azure al crearla (la integrada era `726aca4c-…`) | `Modify` (fijo en la definición) | `tagName` = `proyecto`, `tagValue` = `alcanzamos` |
   | `alcanzamos-etiqueta-ambiente-grupos` | Propia: `alcanzamos-copia-agregar-etiqueta-a-grupos` | ID de Azure al crearla | `Modify` (fijo en la definición) | `tagName` = `ambiente`, `tagValue` = `sin-asignar` |

   Esos son los valores de la suscripción de pago por uso. En la de estudiante, `listOfAllowedLocations` es la región de la variable `ubicacion` (`mexicocentral` para UAT) y `global`, la `location` de las asignaciones de etiquetas es esa misma región y, como la suscripción es compartida, las dos asignaciones de regiones usan dos copias propias de las integradas (`alcanzamos-copia-regiones-recursos` y `alcanzamos-copia-regiones-grupos`) y las cuatro reglas llevan una condición más: ver «Suscripción compartida: solo `rg-alcanzamos-*`».

   `eastus2` es la región de producción (D-208); `centralus` solo sirve para restaurar el respaldo georredundante de PostgreSQL (la política no puede distinguir ese uso: nada se crea allí antes del desastre, P12). Las definiciones integradas de regiones se tomaron de `Azure/azure-policy` (`built-in-policies/policyDefinitions`); las copias de etiquetas, de `Tags/` (ver abajo). Las dos de etiquetas de la versión anterior (`Require a tag on resources`, `871b6d14-…`, y `Require a tag on resource groups`, `96670d01-…`, ambas `Deny`) ya no se asignan.
3. **Presupuestos de la suscripción de pago por uso** (T9, D-206), mensuales, con aviso por correo (no detienen nada). La de estudiante no los lleva:

   | Presupuesto | Monto | Avisos (operador «mayor que») |
   |---|---|---|
   | `alcanzamos-gratuitos` | 2 USD | 50 y 100 % del gasto real y 100 % del gasto previsto (`Forecasted`, avisa antes de que el gasto ocurra). Cualquier gasto comprueba que un servicio gratuito dejó de serlo |
   | `alcanzamos-tope` | 24 USD (tope del dueño) | 50, 75, 90 y 100 % del gasto real y 100 % del gasto previsto (cinco avisos, el máximo de Azure) |

   El correo es la variable `correos_de_alerta` y el inicio, `presupuesto_inicio`: obligatorios en la de pago por uso; en la de estudiante se rechazan, porque allí no hay presupuestos de este código. Los presupuestos por grupo de recursos van en `infra/azure` (T9), en los dos ambientes.

## Suscripción de estudiante (UAT, por ahora)

UAT va en la suscripción Azure for Students del SENA mientras el dueño no decida otra cosa (decisión del 2026-12-22). Se aplica esta misma raíz con `oferta = "estudiante"`. Lo que encontró la revisión de solo lectura del 2026-12-22:

- **Política de regiones asignada a la suscripción.** Una asignación «Allowed resource deployment regions», que no es de este código, solo permite `francecentral`, `spaincentral`, `chilecentral`, `switzerlandnorth` y `mexicocentral`. UAT va en `mexicocentral`, una de esas cinco (decisión del dueño del 2026-12-23: la suscripción admite un solo entorno de Container Apps en total, en cualquier región, y queda para UAT allí).
- **Proveedores sin registrar:** `Microsoft.DBforPostgreSQL`, `Microsoft.KeyVault`, `Microsoft.Network` y `Microsoft.Storage`. Esta raíz los registra con los demás; no se registran a mano.
- **Presupuesto del dueño:** ya existe `alcanzamos-credito-estudiante`, de 100 USD al año, y la oferta tiene límite de gasto. Esta raíz no crea presupuestos allí, para no duplicarlo. El presupuesto del grupo de UAT (10 USD al mes) sigue en `infra/azure`.
- **El inquilino no deja crear registros de aplicación.** No hace falta: el pipeline entra con una identidad administrada y una credencial federada (ver `infra/bootstrap`).

**Regiones adicionales, solo para recursos.** `regiones_adicionales_de_recursos = ["spaincentral"]` deja crear en Spain Central el servicio de IA del chat de UAT (CON-3, D-235): México Central no ofrece el modelo. Los grupos siguen solo en `ubicacion`. Por defecto no hay ninguna y producción las rechaza. Una vez aplicada, se pasa en cada aplicación.

**La región sale de la variable `ubicacion`.** Con `oferta = "estudiante"`, `ubicacion` es la única región permitida por la política propia (con `global`) y la de las identidades de las asignaciones de etiquetas. Es obligatoria en la práctica: su valor por defecto es `eastus2`, el de producción, y la de estudiante solo acepta una de las cinco regiones que permite la política del SENA (`francecentral`, `spaincentral`, `chilecentral`, `switzerlandnorth` o `mexicocentral`); sin ella el plan se rechaza. UAT pasa `ubicacion = "mexicocentral"`. Con la oferta de pago por uso no se pasa: solo acepta `eastus2`, que es el valor por defecto, y allí las regiones permitidas siguen siendo `eastus2`, `centralus` y `global`; otra región se rechaza en vez de ignorarse. Así el plan de producción no cambia.

**Por qué se asigna igual la política propia de regiones.** La política de regiones asignada a la suscripción ya niega todo fuera de cinco regiones, pero la propia es más estricta: solo la de `ubicacion` (`mexicocentral`) y `global`. Así ningún recurso de UAT queda en otra de las cinco (por ejemplo `chilecentral` o una de Europa) por un error de parámetros, y la regla no depende de que esa asignación se mantenga. No cuesta nada y es el mismo código que en la de pago por uso. Las dos políticas se suman: un recurso de `rg-alcanzamos-*` tiene que cumplir las dos (la propia no alcanza otros grupos, ver abajo).

## Suscripción compartida: solo `rg-alcanzamos-*`

La suscripción del SENA no es solo de Alcanzamos: puede tener grupos de otros proyectos, con cualquier nombre, hoy o más adelante. Decisión del dueño (2026-12-23): con `oferta = "estudiante"`, las tres políticas (regiones y las dos de etiquetas) alcanzan **solo los grupos cuyo nombre empieza con `rg-alcanzamos-` y sus recursos**; en la de pago por uso el plan queda idéntico al de antes.

**La condición.** Cada una de las cuatro reglas (las dos copias de regiones y las dos copias de etiquetas) lleva, delante de sus condiciones originales y dentro del mismo `allOf`, esta condición (`local.solo_alcanzamos`):

```json
{ "field": "id", "like": "/subscriptions/<id-de-la-suscripcion>/resourceGroups/rg-alcanzamos-*" }
```

Como todas las condiciones del `allOf` se tienen que cumplir, la regla solo evalúa lo que cumple esta. Según la documentación de Azure Policy (<https://learn.microsoft.com/en-us/azure/governance/policy/concepts/definition-structure-policy-rule>, leída el 2026-12-23):

- El campo `id`: «Returns the resource ID of the resource that is being evaluated. Example: /subscriptions/…/resourceGroups/myRG/providers/Microsoft.KeyVault/vaults/myVault». El de un grupo es `/subscriptions/<id>/resourceGroups/<nombre>`, así que la misma condición vale para el grupo y para todo lo que vive en él.
- `like`: «When using the like and notLike conditions, you provide a wildcard character (*) in the value. The value shouldn't have more than one wildcard character.» La condición lleva un solo `*`, al final.
- Mayúsculas: «While match and notMatch are case-sensitive, all other conditions that evaluate a stringValue are case-insensitive.» Un ID escrito `resourcegroups` (como lo escribe la CLI de Azure) también cumple.

Qué queda dentro y qué fuera en la suscripción compartida:

| Grupo o recurso | ¿Lo alcanzan las tres políticas? |
|---|---|
| El grupo de UAT (`rg-alcanzamos-uat-…`), cualquier otro `rg-alcanzamos-*` y sus recursos | Sí: regiones con `Deny` (`mexicocentral` y `global`) y etiquetas con `Modify` |
| Cualquier grupo de otro proyecto (un nombre que no empieza con `rg-alcanzamos-`), existente o nuevo, y sus recursos | No (no hace falta listarlo) |
| Grupos que crea Azure: `NetworkWatcherRG`, `ME_…` de Container Apps | No: su nombre no empieza con `rg-alcanzamos-`. No reciben las etiquetas por política en esta suscripción; si hacen falta, se ponen a mano |
| Recursos de la suscripción que no están en un grupo (su ID es `/subscriptions/<id>/providers/…`) | No: la condición no se cumple y la regla no los evalúa, así que no los niega ni los modifica. Siguen bajo la política de regiones que ya tenía la suscripción (cinco regiones) |
| Un grupo `rg-alcanzamos-*` de otra suscripción | No: el ID de la suscripción está en la condición |

**Por qué el campo `id` y no `resourceGroup().name`.** Con `"value": "[resourceGroup().name]"` habría que tratar aparte lo que no está en un grupo, y la documentación advierte: «If the result of a template function is an error, policy evaluation fails. A failed evaluation is an implicit deny.» Con `Deny`, un recurso de la suscripción sin grupo podría quedar negado por error. El campo `id` existe para todo grupo y todo recurso, no usa funciones y no puede fallar así. El ID de la suscripción se escribe en la regla al aplicar (la definición vive en esa suscripción), no en el repositorio.

**Por qué no `not_scopes` ni asignaciones por grupo.** `not_scopes` obliga a listar los grupos ajenos: uno nuevo quedaría alcanzado hasta que alguien lo agregue. Asignar las políticas a cada grupo `rg-alcanzamos-*` obliga a que el grupo exista antes (lo crea el bootstrap, que va después de esta raíz) y a repetir las asignaciones, identidades y roles por grupo. Los selectores de recursos de una asignación (`resourceSelectors`) filtran por región o tipo, no por nombre. Una condición en la regla es lo más simple que cumple las dos cosas: alcanza lo nuevo de `rg-alcanzamos-*` y nada ajeno.

**Regiones: copias propias en la suscripción compartida.** A una definición integrada no se le puede agregar una condición. Por eso, solo con `oferta = "estudiante"`, hay dos definiciones propias (`azurerm_policy_definition.regiones`, `Custom`, en la suscripción, `prevent_destroy`), **copias de las integradas con un solo cambio: la condición de arriba**. `mode`, `parameters` (incluido `effect`, `Deny` por defecto) y el resto de la regla se leen de los JSON literales de `originales/`. Las asignaciones son las mismas (`alcanzamos-regiones-recursos` y `alcanzamos-regiones-grupos`, mismos parámetros: `listOfAllowedLocations` y `effect = Deny`); solo cambia la definición a la que apuntan. El ID de cada copia se arma con su nombre (`/subscriptions/<id>/providers/Microsoft.Authorization/policyDefinitions/<nombre>`, el que Azure da a una definición de la suscripción), así se ve ya en el plan. Tomadas de `https://raw.githubusercontent.com/Azure/azure-policy/master/built-in-policies/policyDefinitions/General/` el **2026-12-23** (solo lectura), sin cambios:

| Definición propia | Copia de | Archivo | ID de la integrada | `mode` | SHA-256 |
|---|---|---|---|---|---|
| `alcanzamos-copia-regiones-recursos` | «Allowed locations» | `AllowedLocations_Deny.json` | `e56962a6-4747-49cd-b67b-bf8b01975c4c` | `Indexed` | `2efaecfe7bb1ed7302c5bbcc58d9d9ed984933abe12561d6c7d550b37ec2ab20` |
| `alcanzamos-copia-regiones-grupos` | «Allowed locations for resource groups» | `ResourceGroupAllowedLocations_Deny.json` | `e765b5de-1225-4ba3-bd56-1ac6695af988` | `All` | `7d13cef3e035f938754036b52564ee61d8675112cb8ec5638bc03a79e79daa60` |

Las dos están en la versión `1.1.0`; el último commit que las cambió es `ea69a5b769581fa246a934c603b6db255a4c5ce5` (2026-04-17, «Built-in Policy Release 3.2026.0410.1 (#1564)»), y `master` estaba en `f00a11fea9d0ed9db48f9eed7d1fa04ff7a9810e` (2026-12-05). Como las de etiquetas, **no reciben las actualizaciones de la integrada**: se revisan igual (ver «Qué se pierde con la copia»).

**Etiquetas en la suscripción compartida.** Las dos copias de etiquetas son las mismas definiciones; en la del SENA su `if` lleva además la condición de arriba, delante, y su `description` lo dice. Siguen con `Modify`, la operación `add` y Tag Contributor. **El rol de las cuatro identidades sigue en toda la suscripción** (Tag Contributor): la regla solo escribe etiquetas en `rg-alcanzamos-*`, pero el permiso alcanza también los grupos de otros proyectos que haya en la suscripción (ver «Qué puede modificar esta identidad»). Acotarlo al grupo pediría que el grupo exista antes.

**Producción queda igual.** Con la oferta de pago por uso, `azurerm_policy_definition.regiones` no tiene ninguna instancia, las asignaciones de regiones apuntan a las integradas con los mismos argumentos, y el `if` de las copias de etiquetas es el original (`allOf` es su única clave y no se le agrega nada). La prueba `produccion_queda_igual` lo fija hasta la cadena JSON de los parámetros y de las reglas.

**Lo que solo Azure confirma.** La condición se comprueba sin Azure aplicando `like` como lo describe la documentación (pruebas `compartida_alcanza_solo_rg_alcanzamos_y_sus_recursos` y `compartida_crear_grupo_rg_alcanzamos_fuera_de_region_se_niega`). Con Azure, después de aplicar esta raíz en la del SENA:

1. **Un grupo fuera de la región se niega, y lo niega la propia.** Una asignación nueva tarda unos cinco minutos en aplicarse ([Microsoft Learn](https://learn.microsoft.com/en-us/azure/governance/policy/troubleshoot/general)), pero puede tardar más. Por eso el dueño espera 15 minutos después del `apply` y corre (decisión del dueño del 2026-12-23):

   ```sh
   az group create --name rg-alcanzamos-prueba-region --location chilecentral
   ```

   Tiene que fallar con `RequestDisallowedByPolicy`, y el mensaje tiene que nombrar la asignación de Alcanzamos (`alcanzamos-regiones-grupos`, «Regiones permitidas para grupos de recursos»), no la del SENA. `chilecentral` la permite la política del SENA y la propia no: si el rechazo viene de la propia, la condición `rg-alcanzamos-*` alcanza los grupos al crearlos. **Si el grupo se crea**, se borra enseguida por ese nombre (`az group delete --name rg-alcanzamos-prueba-region --yes`) y la prueba se repite a los 30 minutos del `apply`: puede que la asignación todavía no se haya aplicado. **Si a los 30 minutos todavía se crea**, se borra otra vez, no se sigue con los bootstraps y se revisa la regla: la política propia no está actuando.
2. **Los grupos ajenos no quedan alcanzados.** Si la suscripción tiene grupos de otros proyectos, que ninguno de sus recursos haya recibido las etiquetas `proyecto` o `ambiente` ni un rechazo de las asignaciones `alcanzamos-*` (registro de actividad). En el cumplimiento (`az policy state list`), lo que no cumple el `if` aparece como conforme: esos grupos y sus recursos pueden figurar así, sin que la regla actúe sobre ellos.
3. **Las etiquetas se heredan en `rg-alcanzamos-*`.** En el primer despliegue de UAT, que un recurso nuevo del grupo de UAT herede `proyecto` y `ambiente` del grupo.

4. **Identidades y rol de las asignaciones Modify** (cuatro `azurerm_role_assignment` de **Tag Contributor** en la suscripción, una por asignación de etiquetas; ninguna de Contributor): ver «Etiquetas: se agregan o se heredan».

Todos los recursos (incluidas las definiciones propias) llevan `prevent_destroy = true`: mientras el bloque permanezca en la configuración, OpenTofu rechaza planes que lo destruyan. Eliminar el bloque también elimina esa protección; cualquier retirada de recursos exige revisión explícita.

## Etiquetas: se agregan o se heredan

**Por qué `Modify` y no `Deny`.** Con `Deny`, Azure podía rechazar los grupos que crea por su cuenta y sin etiquetas: `ME_…` (grupo administrado de Container Apps con perfiles de carga de trabajo), `NetworkWatcherRG` (al crear la primera red virtual) y otros (`DefaultResourceGroup-…`). Con `Modify`, la etiqueta se agrega en la misma solicitud y ningún grupo se rechaza por no tener estas etiquetas. No hace falta ninguna exclusión (`not_scopes`). No se puede comprobar sin Azure: se mira en el primer despliegue en la de pago por uso que `ME_…` y `NetworkWatcherRG` salen con las dos etiquetas (en la del SENA no aplica: ver la frase siguiente). En la suscripción compartida del SENA esos grupos quedan fuera de la política (su nombre no empieza con `rg-alcanzamos-`) y no reciben las etiquetas por política.

### Copias de las definiciones integradas (decisión del dueño, 2026-11-18)

Las dos definiciones integradas de Modify declaran **Contributor** en `roleDefinitionIds`, y la identidad de la asignación recibe ese rol. El dueño no aceptó Contributor para esas identidades. Por eso hay **dos definiciones propias** (`azurerm_policy_definition.etiquetas`, tipo `Custom`, en la suscripción, `prevent_destroy`), **copiadas de las integradas y con un solo cambio: `roleDefinitionIds` es Tag Contributor** (`/providers/Microsoft.Authorization/roleDefinitions/4a9ae827-6dc8-4573-8ac7-8239d42aa03f`).

| Definición propia (nombre) | Copia de | ID de la integrada | `mode` |
|---|---|---|---|
| `alcanzamos-copia-heredar-etiqueta-del-grupo` | «Inherit a tag from the resource group if missing» (`Tags/InheritTag_Add_Modify.json`) | `ea3f2387-9b95-492a-a190-fcdc54f7b070` | `Indexed` |
| `alcanzamos-copia-agregar-etiqueta-a-grupos` | «Add a tag to resource groups» (`Tags/AddTag_ResourceGroup_Modify.json`) | `726aca4c-86e9-4b04-b0c5-073027359532` | `All` |

Su `displayName` empieza por «Copia de «…» con Tag Contributor» y su `description` dice que es una copia, de cuál y por qué.

**Cómo se hizo la copia.** Los dos JSON, **literales**, están en `originales/` (no se aplican ni se editan; la prueba fija su SHA-256). `mode`, `parameters`, el `if`, el efecto y las operaciones se leen de esos archivos en `principal.tf`; solo `roleDefinitionIds` se reemplaza. Tomados de `https://raw.githubusercontent.com/Azure/azure-policy/master/built-in-policies/policyDefinitions/Tags/` el **2026-11-18** (solo lectura):

| Archivo | Último commit que lo cambió | SHA-256 |
|---|---|---|
| `InheritTag_Add_Modify.json` | `f7319d6eb87769be8ba87d4d6f7b37eafd992cb0` (2024-03-13, «Built-in Policy Release 090250c3 (#1287)») | `596cd52a5ceffc8832240f486e6f3fd753045cc99a4fd04a58abcbce75a37fec` |
| `AddTag_ResourceGroup_Modify.json` | el mismo, `f7319d6e…` | `57533fda3aa62ecba1b043842d1dff8627e34c274612b08e0f20f40de3250329` |

`master` de `Azure/azure-policy` estaba en `f096d8de10fb25e71dd7f82b78ded110ec711d73` (2026-10-28) al tomarlas; ambas definiciones están en la versión `1.0.0`, sin cambios desde 2024-03-13. Qué dicen (citado de esos archivos):

- **Recursos (`Indexed`):** parámetro `tagName`. Regla: `if` = `allOf` de [`tags[tagName]` con `"exists": "false"`, y `resourceGroup().tags[tagName]` con `notEquals ""`]; `then.effect` = `modify`, una operación `add` de `tags[tagName]` con el valor de la etiqueta del grupo. `description` original: «Adds the specified tag with its value from the parent resource group when any resource missing this tag is created or updated. Existing resources can be remediated by triggering a remediation task. If the tag exists with a different value it will not be changed.»
- **Grupos (`All`):** parámetros `tagName` y `tagValue`. Regla: `if` = `allOf` de [`type` = `Microsoft.Resources/subscriptions/resourceGroups`, y `tags[tagName]` con `"exists": "false"`]; `then.effect` = `modify`, una operación `add` de `tags[tagName]` con `tagValue`. `description` original: «Adds the specified tag and value when any resource group missing this tag is created or updated. Existing resource groups can be remediated by triggering a remediation task. If the tag exists with a different value it will not be changed.»
- Las dos tenían `"roleDefinitionIds": ["/providers/microsoft.authorization/roleDefinitions/b24988ac-6180-42a0-ab88-20f7382dd24c"]` (Contributor). Es lo único que cambia.
- Ninguna tiene parámetro `effect`: la asignación **no pasa `effect`** (la prueba lo exige).

**Una corrección a mano no se revierte (decisión del dueño, 2026-11-18).** Las dos reglas usan la operación **`add`**, no `addOrReplace`, y su `if` exige **`exists: false`** sobre la misma etiqueta que escribe. Si la etiqueta existe, con cualquier valor, el recurso o grupo ya cumple y `Modify` no hace nada. La documentación define las dos operaciones así (<https://learn.microsoft.com/en-us/azure/governance/policy/concepts/effect-modify>): «`addOrReplace` — Adds the defined property or tag and value to the resource, even if the property or tag already exists with a different value.» y «`add` — Adds the defined property or tag and value to the resource.» La prueba `correccion_a_mano_no_se_revierte` lo demuestra: toda operación es `add`, ninguna es `addOrReplace`, y el `if` pide `exists: false` sobre la etiqueta de la operación; la prueba estática exige que ningún `.tf` diga `addOrReplace`.

**Qué se pierde con la copia.** Una definición propia **no recibe las actualizaciones de la integrada**. Si Microsoft cambia la regla (otro `if`, otro `mode`, una operación nueva), la copia sigue con la regla de 2024. **Hay que revisarla en cada cambio de Azure Policy** (por ejemplo, al subir la versión de `azurerm` o al revisar las novedades de Azure Policy): comparar `originales/` con el archivo actual de `Azure/azure-policy` (`curl -sSf <URL> | diff - originales/<archivo>`); si difiere, decidir en un cambio revisado si se actualiza la copia (se reemplaza el JSON de `originales/`, se actualiza el SHA-256 de la prueba y se anota aquí el commit y la fecha). Además, la documentación avisa de que cambiar una definición no actualiza sola a la asignación ni a su identidad (<https://learn.microsoft.com/en-us/azure/governance/policy/how-to/remediate-resources>: «Changing a policy definition does not automatically update the assignment or the associated managed identity.»): si `roleDefinitionIds` cambia, el rol de las cuatro identidades hay que cambiarlo igual en `azurerm_role_assignment.etiquetas`.

**Por qué no «Inherit a tag from the subscription if missing»** (`InheritTag_Add_FromSubscription.json`, `40df99da-1232-49b1-a39a-6da8d878f469`): su `mode` es `Indexed`, que no evalúa grupos de recursos. Los recursos heredan del grupo (la copia de arriba); y el grupo, de la copia de «Add a tag to resource groups».

### Fuente: Tag Contributor basta para `Modify` en etiquetas (documentación oficial de Microsoft, leída el 2026-11-18)

1. **Efecto `modify`**, <https://learn.microsoft.com/en-us/azure/governance/policy/concepts/effect-modify>:
   - «Policy assignments with effect set as Modify require a managed identity to do remediation.»
   - Sobre `roleDefinitionIds`: «This property must include an array of strings that match role-based access control role ID accessible by the subscription.» y **«The role defined must include all operations granted to the Contributor/Tag Contributor role.»** Es la frase que nombra a Tag Contributor como el rol de referencia para las operaciones de etiquetas.
   - Sobre las operaciones: «Add, replace, or remove resource tags. […] For tags, a Modify policy should have mode set to indexed unless the target resource is a resource group.» (por eso la copia de grupos es `All`).
2. **Remediación**, <https://learn.microsoft.com/en-us/azure/governance/policy/how-to/remediate-resources>:
   - «When Azure Policy starts a template deployment when evaluating deployIfNotExists policies or modifies a resource when evaluating modify policies, it does so using a managed identity associated with the policy assignment.»
   - «The managed identity needs to be assigned the minimum Azure role-based access control (Azure RBAC) role required to remediate resources.»
   - «Permissions should be restricted to the smallest possible set when defining roleDefinitionIds within a policy definition or assigning permissions to a managed identity manually.»
   - Para una definición propia: «For a custom policy definition, under the details property, add a roleDefinitionIds property.» y, con un SDK o con Terraform (no el portal): «the assignment's managed identity must be manually granted access through the addition of roles, or else the remediation deployment will fail.» (por eso `azurerm_role_assignment.etiquetas`).
3. **Rol Tag Contributor**, <https://learn.microsoft.com/en-us/azure/role-based-access-control/built-in-roles/management-and-governance> (ID `4a9ae827-6dc8-4573-8ac7-8239d42aa03f`):
   - «Lets you manage tags on entities, without providing access to the entities themselves.»
   - Acciones: `Microsoft.Authorization/*/read`, `Microsoft.Resources/subscriptions/resourceGroups/read`, `Microsoft.Resources/subscriptions/resourceGroups/resources/read`, `Microsoft.Resources/subscriptions/resources/read`, `Microsoft.Resources/deployments/*`, `Microsoft.Insights/alertRules/*`, `Microsoft.Support/*` y **`Microsoft.Resources/tags/*`**. `NotActions`, `DataActions` y `NotDataActions`: ninguna.

**Conclusión de la lectura, con su límite dicho.** Las tres páginas dicen que el rol de `roleDefinitionIds` debe cubrir lo que hacen Contributor o **Tag Contributor** (la frase nombra los dos), que debe ser el mínimo, y que Tag Contributor puede escribir etiquetas (`Microsoft.Resources/tags/*`) y leer grupos de recursos y recursos. **Ninguna página dice con esas palabras «Tag Contributor basta para esta definición integrada».** Tampoco dicen cómo escribe `Modify` en una remediación sobre un grupo de recursos (si por la API de etiquetas, que Tag Contributor cubre, o por una escritura del grupo, que no cubre: Tag Contributor **no** tiene `Microsoft.Resources/subscriptions/resourceGroups/write`). No hay evidencia en contra; sí hay una parte que solo se comprueba con Azure (pausa de D-204): (a) en el primer despliegue en la de pago por uso, que `ME_…` y `NetworkWatcherRG` salgan con las dos etiquetas (en la del SENA quedan fuera de la política, ver «Suscripción compartida: solo `rg-alcanzamos-*`») y (b) en el primer despliegue de UAT, que una tarea de reparación sobre un grupo `rg-alcanzamos-*` y sobre un recurso suyo existentes termine en `Succeeded` (ver «Existentes»). Si (b) falla por falta de permiso, el dueño decide; no se vuelve a Contributor sin su decisión.

### Valor de las etiquetas en los grupos

- `proyecto` = `alcanzamos`. Es el único proyecto de la suscripción.
- `ambiente` = **`sin-asignar`** (aprobado por el dueño, 2026-11-18). Un grupo que Azure crea solo no dice a qué ambiente sirve: `NetworkWatcherRG` es de toda la suscripción, y `ME_…` es del entorno de Container Apps de **un** ambiente, pero ninguna definición integrada lo deduce. Un valor falso como `uat` o `produccion` escondería el error; `sin-asignar` dice la verdad.
- Los grupos propios (`rg-alcanzamos-<ambiente>-<región>`) llevan `proyecto`, `ambiente` y `origen` desde el bootstrap, con su valor real. `Modify` solo agrega si falta: nunca cambia una etiqueta existente.
- Los recursos heredan del grupo donde nacen. Los de un `ME_…` quedan con `ambiente = sin-asignar`.
- Si hace falta la etiqueta exacta en `ME_…`, se corrige a mano después de crearse: **la regla no la revierte** (`add` + `exists: false`, ver arriba).
- La política no valida el valor de las etiquetas, solo las agrega.

### Existentes: hace falta una tarea de reparación

`Modify` actúa **al crear o actualizar** un recurso o grupo. Lo que ya existía sin etiqueta **no cambia solo**: requiere una tarea de reparación (`remediation task`) por asignación. No se crea en `apply`: dependería de que la asignación de rol ya se haya propagado (puede tardar varios minutos) y la suscripción es nueva. Si al aplicar ya existe algo, el dueño la lanza después con su cuenta, por ejemplo:

```sh
az policy remediation create --name reparar-etiqueta-proyecto-grupos --policy-assignment alcanzamos-etiqueta-proyecto-grupos
```

Una por cada una de las cuatro asignaciones. Es opcional y se puede repetir; `az policy remediation list` muestra el resultado. Primero los grupos y después los recursos, porque los recursos heredan del grupo.

### Qué puede modificar esta identidad (es un privilegio)

Cada asignación `Modify` tiene una **identidad administrada asignada por el sistema** (cuatro, con `location = eastus2` en la de pago por uso y la de `ubicacion`, `mexicocentral`, en la de estudiante), y cada una tiene el rol **Tag Contributor** (`4a9ae827-6dc8-4573-8ac7-8239d42aa03f`, el de `roleDefinitionIds` de las dos copias) con alcance **toda la suscripción** (`azurerm_role_assignment.etiquetas`, `prevent_destroy`). En la suscripción compartida del SENA ese alcance incluye los grupos de otros proyectos que haya, aunque la regla solo escribe en `rg-alcanzamos-*`. Ya no hay ninguna asignación de **Contributor** en esta raíz (decisión del dueño, 2026-11-18; la prueba estática lo exige).

- **Quién:** solo Azure Policy la usa, al aplicar `Modify` y en una tarea de reparación. Nadie tiene su credencial: no hay secreto, ni un pipeline ni un trabajo la usa.
- **Qué puede hacer** (acciones de Tag Contributor, arriba), en todo lo que viva en esa suscripción (hoy, un ambiente en cada una), porque el alcance es toda la suscripción:
  - **Puede:** crear, cambiar y borrar etiquetas de cualquier recurso y grupo (`Microsoft.Resources/tags/*`; incluye **borrar** etiquetas, también la de `ambiente`); leer grupos de recursos y recursos; leer roles y asignaciones de roles; crear y gestionar despliegues de plantillas (`Microsoft.Resources/deployments/*`); crear y gestionar alertas clásicas de métricas (`Microsoft.Insights/alertRules/*`); crear y actualizar tickets de soporte (`Microsoft.Support/*`).
  - **No puede:** crear, cambiar ni borrar los recursos o los grupos del proyecto (no tiene `…/write` ni `…/delete` sobre ellos; las únicas escrituras que tiene son las de la lista de arriba: etiquetas, despliegues de plantillas, alertas clásicas y tickets de soporte); leer secretos ni datos (`DataActions` vacío: no entra a Key Vault, a la base ni a los blobs); asignar roles ni cambiar políticas (solo lee). Un despliegue de plantilla creado por esta identidad no podría crear recursos, porque no tiene permiso para escribirlos.
  - **Matiz:** cambiar etiquetas no es inocuo si algo decide por ellas (un presupuesto o una política por etiqueta). Hoy nada en el repositorio decide por etiquetas: la política solo las agrega.
- **Qué hace en la práctica:** solo lo que dice la copia de la definición: `add` de la etiqueta `proyecto` o `ambiente` si falta. Nunca cambia una etiqueta existente ni toca otra propiedad.
- **Quién puede abusar de ella:** quien tenga permiso de escribir asignaciones o definiciones de política en la suscripción (el dueño) podría cambiar la regla de la copia y usar la identidad. Quien aplica esta raíz es solo el dueño; el pipeline no tiene permiso en la suscripción.
- Las cuatro identidades se crean con las asignaciones y desaparecen con ellas; `prevent_destroy` evita quitarlas por descuido.

## Proveedores: cómo se registran, y confirmado en la documentación

El proveedor `azurerm` 5.11.0 (el del archivo de bloqueo) registra proveedores de recursos con su configuración. `versiones.tf` fija `resource_provider_registrations = "none"` y `resource_providers_to_register = local.proveedores` (la lista de arriba, también en la salida `proveedores_registrados`). Documentación de esa versión, <https://registry.terraform.io/providers/hashicorp/azurerm/5.11.0/docs> (fuente: `website/docs/index.html.markdown` de la etiqueta `v5.11.0`):

> `resource_provider_registrations` - (Optional) Specifies a pre-determined set of Azure Resource Providers to automatically register when initializing the AzureRM Provider. Allowed values for this property are `core`, `extended`, `all`, `legacy`, or `none`. […] Defaults to `none`.
>
> `resource_providers_to_register` - (Optional) A list of arbitrary Azure Resource Providers to automatically register when initializing the AzureRM Provider. Can be used in combination with the `resource_provider_registrations` property.
>
> **Note:** In version 5.0 and later, the default value for `resource_provider_registrations` is `none`, meaning no Resource Providers will be automatically registered. […] If you're running in an environment with restricted permissions, or wish to manage Resource Provider Registration outside of Terraform, `none` is the recommended setting.

El esquema del proveedor 5.11.0 (`tofu providers schema`) tiene los dos argumentos. Consecuencias:

- **No hay recursos de registro** (`azurerm_resource_provider_registration`) en ningún estado: ni aquí, ni en los bootstraps, ni en `infra/azure`. Así no hay dueño doble, y destruir un bootstrap no desregistra nada.
- El registro ocurre al planear o aplicar esta raíz, y es idempotente: registrar un proveedor ya registrado no falla.
- Los bootstraps y `infra/azure` llevan `resource_provider_registrations = "none"` y no registran nada. La identidad del pipeline no tiene permiso para registrar.
- Si hace falta otro proveedor, se suma a `local.proveedores` en un cambio revisado y el dueño vuelve a aplicar esta raíz. No se registra a mano.

### Qué servicio pide cada proveedor (D-205, E11-INF 2)

Cada servicio de Azure que nombran D-205 y E11-INF 2 (con su sección), contra el espacio de nombres de su proveedor de recursos:

| Servicio (E11-INF) | Proveedor | ¿Se registra aquí? |
|---|---|---|
| Container Apps: entorno, `ca-api`, `ca-web`, trabajos `caj-*`, dominios propios y certificado administrado (2.3, 2.4, 2.7, 2.16) | `Microsoft.App` | Sí |
| PostgreSQL Flexible Server, respaldo georredundante, administradores de Entra (2.2, 2.3, 2.18) | `Microsoft.DBforPostgreSQL` | Sí |
| Key Vault Standard y su punto de conexión de servicio (2.13, 6.1 A6) | `Microsoft.KeyVault` | Sí |
| Identidades administradas y credencial federada: pipeline, migrador, `caj-psql`, tareas, API, web (2.1, 2.3, 2.4) | `Microsoft.ManagedIdentity` | Sí |
| Log Analytics: registros y tope diario (2.10) | `Microsoft.OperationalInsights` | Sí |
| Azure Monitor: grupo de acciones, alertas de consultas, de métricas y del registro de actividad, diagnóstico de PostgreSQL y del Key Vault (2.10, 6.3) | `Microsoft.Insights` | Sí |
| Cuenta de almacenamiento del estado de OpenTofu (6.1 A6) | `Microsoft.Storage` | Sí |
| Red virtual, subredes (`/27` del entorno y delegada a PostgreSQL), zona DNS privada y punto de conexión de servicio (2.2, 2.17) | `Microsoft.Network` | Sí (se sumó) |
| Azure Policy: remediación de las políticas Modify de las etiquetas (P1, 2.17) | `Microsoft.PolicyInsights` | Sí (se sumó) |
| Presupuestos de Cost Management de la suscripción y de cada grupo (2.12, 6.3) | `Microsoft.Consumption` | Sí (se sumó) |
| Grupos de recursos, asignaciones de rol, definiciones y asignaciones de política, bloqueos `CanNotDelete` (2.17, 6.4) | `Microsoft.Resources` y `Microsoft.Authorization` | No: Azure los trae registrados en toda suscripción |
| Servicio de IA del chat, solo UAT (CON-3) | `Microsoft.CognitiveServices` | No: ya estaba registrado en la suscripción del SENA (consulta del 2026-12-30). En otra suscripción habría que sumarlo |
| Azure Communication Services (2.14) | `Microsoft.Communication` | No: se quitó, el correo sale por Zoho CPaaS |
| Static Web Apps, Front Door, Container Registry, NAT Gateway, API Management, Azure DNS (2.6, 2.13, 2.16: descartados) | `Microsoft.Web`, `Microsoft.Cdn`, `Microsoft.ContainerRegistry`, `Microsoft.Network`, `Microsoft.ApiManagement` | No se usan |
| ghcr.io, Cloudflare, Zoho CPaaS, Azure DevOps | Ninguno (no son de Azure) | — |

La prueba `proveedores_registrados` fija la lista exacta de los diez: sumar o quitar uno obliga a cambiar la prueba, y esta tabla se actualiza con ella.

## Dónde queda su estado y quién lo guarda

- **Estado local, un archivo por suscripción, en el equipo del dueño:** `infra/suscripcion/suscripcion.tfstate` para la de pago por uso (la ruta del bloque `backend "local"`) y `infra/suscripcion/suscripcion-estudiante.tfstate` para la del SENA, con `-backend-config` al iniciar. **Solo el dueño los guarda.** Antes de cada plan se inicia con la ruta de esa suscripción (`tofu init -reconfigure`, ver «Orden de aplicación»). Si un plan propone crear, cambiar o reemplazar algo que ya existe en la otra suscripción, el estado es el equivocado: no se aplica y se vuelve a iniciar con la ruta correcta. Está en `.gitignore` y nunca se sube. Tiene los IDs de la suscripción, de las asignaciones de política y **el correo de los avisos** (dato personal del dueño).
- **Por qué local y no en la cuenta de almacenamiento de un ambiente:** el estado de la suscripción no puede depender de nada que un bootstrap cree, porque cada bootstrap se puede destruir y recrear sin afectar a la suscripción. Una cuenta de almacenamiento propia pediría crear primero otra cosa a mano, y se aplica una vez por suscripción. Un archivo pequeño en el equipo del dueño basta.
- **Respaldo:** después del `apply`, y de cada cambio, el dueño guarda una copia cifrada en su propio respaldo personal. **No la sube a la cuenta de ningún ambiente** (el estado no puede depender de ellas).
- **Si se pierde,** no se pierde Azure: las asignaciones y los presupuestos siguen vigentes. Se recupera con `tofu import` de cada recurso (dos definiciones propias de etiquetas, cuatro asignaciones de etiquetas, cuatro asignaciones de rol de sus identidades —Tag Contributor—, dos de regiones, en la de estudiante las dos copias de regiones y, en la de pago por uso, dos presupuestos) y se revisa que `tofu plan` no proponga cambios; sin eso no se aplica nada.

## Orden de aplicación

1. **`infra/suscripcion`, una vez por suscripción, el dueño** (esta carpeta). Quien aplica necesita poder asignar roles en la suscripción (Owner o User Access Administrator): crea las dos definiciones propias y las cuatro asignaciones de rol (Tag Contributor) de las identidades de `Modify`. Primero, porque registra los proveedores que necesitan los bootstraps y pone la política (las etiquetas se agregan solas, así que los bootstraps no tienen que cumplir nada).
2. **`infra/bootstrap`, una vez por ambiente** (`uat` y `produccion`), el dueño.
3. **`infra/azure`,** una vez por ambiente, desde el pipeline.

La de pago por uso (producción):

```sh
cd infra/suscripcion
tofu init
tofu plan  -var="subscription_id=<suscripción de pago por uso>" -var="tenant_id=<id-del-inquilino>" -var='correos_de_alerta=["<correo del dueño>"]' -var="presupuesto_inicio=<AAAA-MM>-01T00:00:00Z"
tofu apply -var="subscription_id=<suscripción de pago por uso>" -var="tenant_id=<id-del-inquilino>" -var='correos_de_alerta=["<correo del dueño>"]' -var="presupuesto_inicio=<AAAA-MM>-01T00:00:00Z"
```

La del SENA (UAT, por ahora), con su propio estado y la sesión de `az` en su inquilino:

```sh
az login --tenant soy.sena.edu.co
az account set --subscription <id-de-la-suscripcion>   # el ID de la suscripción, no el del inquilino
cd infra/suscripcion
tofu init -reconfigure -backend-config="path=suscripcion-estudiante.tfstate"
tofu plan  -var="oferta=estudiante" -var="ubicacion=mexicocentral" -var="subscription_id=<id-de-la-suscripcion>" -var="tenant_id=<id-del-inquilino>"
tofu apply -var="oferta=estudiante" -var="ubicacion=mexicocentral" -var="subscription_id=<id-de-la-suscripcion>" -var="tenant_id=<id-del-inquilino>"
```

Después del `apply`, la comprobación del grupo en `chilecentral` (ver «Lo que solo Azure confirma»), antes de los bootstraps.

Para volver a la de pago por uso: `tofu init -reconfigure` (sin `-backend-config`).

`presupuesto_inicio` es el primer día del mes en que se aplica: Azure no admite un mes ya pasado (después no se vuelve a evaluar, `ignore_changes`).

## Riesgos conocidos al aplicar

- **Etiquetas y grupos que crea Azure.** Con `Modify`, `ME_…` y `NetworkWatcherRG` no deberían rechazarse, y en la de pago por uso se espera que nazcan con `ambiente = sin-asignar` (ver «Valor de las etiquetas en los grupos»); se comprueba en su primer despliegue. En la suscripción compartida del SENA esos grupos quedan fuera de la política y no reciben las etiquetas. En el primer despliegue de UAT se comprueba una tarea de reparación sobre un grupo `rg-alcanzamos-*` y un recurso suyo existentes (ver «Fuente: Tag Contributor basta…», el límite de la lectura). El costo de `Modify` es una identidad con Tag Contributor en la suscripción, no Contributor.
- **Cambiar el nombre de una definición propia la reemplaza** (y con ella el ID que usan las asignaciones), y `prevent_destroy` lo rechaza. Cambiar su regla la actualiza en sitio. Esta versión no afecta nada porque nada se ha aplicado (pausa de D-204); si algún día hay que reemplazar una definición ya aplicada, hay que quitar la protección en un cambio revisado.
- **Las copias no siguen a las integradas** (ver «Copias de las definiciones integradas»): revisarlas en cada cambio de Azure Policy. También las dos de regiones de la suscripción compartida.
- **Suscripción compartida.** En la del SENA, un grupo de Alcanzamos que no se llame `rg-alcanzamos-…` queda fuera de las tres políticas, y los grupos que crea Azure (`ME_…`, `NetworkWatcherRG`) no reciben las etiquetas. El rol Tag Contributor de las identidades sigue en toda la suscripción.
- La política no valida el valor de las etiquetas, solo que existan.

## Validación

Sin credenciales y sin aplicar. `tofu test` hace solo plan, con el proveedor simulado:

- `tests/estudiante.tftest.hcl`: la suscripción del SENA, con `oferta = "estudiante"` y `ubicacion = "mexicocentral"`: regiones `mexicocentral` y `global` con `Deny`, con las copias propias de regiones y la condición `rg-alcanzamos-*`, las cuatro asignaciones de etiquetas en `mexicocentral` con Tag Contributor, que la región salga de `ubicacion` (con `chilecentral` todo la sigue), ningún presupuesto de la suscripción, los mismos diez proveedores, que el proveedor use la suscripción y el inquilino de las variables, y que se rechacen una oferta desconocida, un inquilino que no es un GUID, la de pago por uso sin correos ni inicio, la de estudiante con correos o con inicio, y la de estudiante sin región (`eastus2`, el valor por defecto), con una región fuera de las cinco del SENA, con `global` o escrita de otra forma (`MexicoCentral`, con un espacio al final); además, que la descripción de regiones empiece por la región de `ubicacion` y que la validación acepte exactamente las cinco regiones del SENA.
- `tests/verificador_estudiante.tftest.hcl`: pruebas de la verificación independiente de la suscripción de estudiante (lo mismo que la de pago por uso menos los presupuestos, los rechazos de correos e inicio y que ningún archivo lleve un GUID que no sea inventado o público).
- `tests/politicas_compartida.tftest.hcl`: la suscripción compartida, con `ubicacion = "mexicocentral"`. Las copias de regiones son literales de `originales/` (SHA-256) con la condición de alcance delante; las cuatro reglas agregan solo esa condición y conservan las originales; aplicando `like` como lo describe la documentación, alcanzan los grupos `rg-alcanzamos-*` y sus recursos y no un grupo ajeno ni sus recursos (tampoco uno que se llame como un grupo de Alcanzamos), ni `NetworkWatcherRG` o `ME_…`, ni nombres parecidos (`rg-alcanzamos`, `rg-alcanzamosotro`, `otro-rg-alcanzamos-…`), ni otra suscripción, ni un recurso sin grupo; las regiones siguen con `Deny` y solo `mexicocentral` y `global`, y las etiquetas con `Modify`, `add` y Tag Contributor. `compartida_crear_grupo_rg_alcanzamos_fuera_de_region_se_niega` evalúa la regla de grupos sobre la solicitud que crea un grupo: `rg-alcanzamos-*` se niega en `chilecentral` (la permite el SENA, la propia no), en una región de Europa o en `eastus`, y se crea en `mexicocentral`; un grupo ajeno no queda alcanzado en ninguna región. `compartida_textos_dentro_de_los_limites_de_azure` y `produccion_textos_dentro_de_los_limites_de_azure`: ningún nombre de más de 64 caracteres, nombre visible de más de 128 ni descripción de más de 512 (Azure rechazaría la definición o la asignación). Y `produccion_queda_igual`: en la de pago por uso ninguna definición nueva, las integradas de regiones con los mismos nombres y la misma cadena de parámetros, y las reglas de etiquetas idénticas a las de antes.
- `tests/suscripcion.tftest.hcl`: las asignaciones de regiones (siguen con `Deny` y con las definiciones integradas); las dos definiciones propias (copia exacta de `originales/` salvo `roleDefinitionIds` = Tag Contributor, nombre y descripción que dicen que son copias, SHA-256 de los originales); que la regla usa `add` y `exists: false` (una corrección a mano no se revierte); las asignaciones de etiquetas (usan las copias, parámetros exactos con `ambiente` = `sin-asignar`, identidad `SystemAssigned` con `location = eastus2`, ninguna con `effect` ni `Deny`); el rol de las cuatro identidades (Tag Contributor en la suscripción, nunca Contributor), los dos presupuestos (montos y avisos), la lista de proveedores y que se rechacen valores inválidos, también una `ubicacion` distinta de `eastus2` en la de pago por uso.
- `tests/estatico.tftest.hcl`: lo que el plan no expone, leído de los archivos: sin recursos de registro de proveedores, `resource_provider_registrations = "none"` con `resource_providers_to_register`, `prevent_destroy` en cada recurso (seis: copias de regiones de la suscripción compartida, asignaciones de regiones, definiciones propias, asignaciones de etiquetas, su rol y presupuestos), ninguna asignación ni `roleDefinitionIds` con Contributor en los `.tf`, ningún `addOrReplace`, `sin-asignar` y ni rastro del valor anterior de `ambiente`, el rol asignado al `principal_id` de la identidad de la asignación, las definiciones `Require a tag` (`Deny`) ausentes y sin `azuread`.

```sh
cd infra/suscripcion
tofu init -backend=false
tofu validate
tofu test
```
