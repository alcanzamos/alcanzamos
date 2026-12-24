# Suscripción compartida con otros proyectos (la Azure for Students del SENA, oferta = "estudiante"): allí puede haber grupos de
# otros proyectos, con cualquier nombre (en las pruebas, rg-demo-6dic es el ejemplo de grupo ajeno). Las tres políticas (regiones y
# las dos de etiquetas) alcanzan solo los grupos cuyo nombre empieza con rg-alcanzamos- y sus recursos. En la de pago por uso
# (producción) todo queda como antes: mismas definiciones integradas de regiones, mismas reglas de etiquetas y ninguna definición nueva.
# Corre sin credenciales ni Azure: el proveedor es un simulacro y solo se hace plan. Los ID son inventados.
#   tofu init -backend=false && tofu test
#
# Cómo se comprueba qué alcanza una regla sin Azure: todas las condiciones del «if» van en un allOf (se tienen que cumplir todas),
# así que un grupo o un recurso queda fuera si alguna condición sobre su «id» no se cumple. Cada prueba aplica a ID de ejemplo
# cada condición «field: id» con «like» como la aplica Azure Policy: un solo comodín (*) y sin distinguir mayúsculas de minúsculas
# (documentación de Azure Policy, «Policy rule», condiciones «like» y comparación de cadenas). Las demás condiciones de la regla
# tienen que ser las de la definición original, sin cambios.
mock_provider "azurerm" {}

override_resource {
  target = azurerm_policy_definition.etiquetas["recursos"]
  values = {
    id = "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-heredar-etiqueta-del-grupo"
  }
}

override_resource {
  target = azurerm_policy_definition.etiquetas["grupos"]
  values = {
    id = "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-agregar-etiqueta-a-grupos"
  }
}

override_resource {
  target = azurerm_policy_definition.regiones["recursos"]
  values = {
    id = "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-regiones-recursos"
  }
}

override_resource {
  target = azurerm_policy_definition.regiones["grupos"]
  values = {
    id = "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-regiones-grupos"
  }
}

variables {
  oferta          = "estudiante"
  subscription_id = "11111111-2222-3333-4444-555555555555"
  tenant_id       = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  ubicacion       = "mexicocentral"
}

# Las dos copias de regiones: literales de las integradas de Azure/azure-policy (originales/), con su efecto parametrizado.
run "compartida_regiones_usan_copias_de_las_integradas" {
  command = plan

  # Los originales no se tocan: se fija su contenido.
  assert {
    condition = alltrue([
      filesha256("${path.module}/originales/AllowedLocations_Deny.json") == "2efaecfe7bb1ed7302c5bbcc58d9d9ed984933abe12561d6c7d550b37ec2ab20",
      filesha256("${path.module}/originales/ResourceGroupAllowedLocations_Deny.json") == "7d13cef3e035f938754036b52564ee61d8675112cb8ec5638bc03a79e79daa60",
      jsondecode(file("${path.module}/originales/AllowedLocations_Deny.json")).name == "e56962a6-4747-49cd-b67b-bf8b01975c4c",
      jsondecode(file("${path.module}/originales/ResourceGroupAllowedLocations_Deny.json")).name == "e765b5de-1225-4ba3-bd56-1ac6695af988",
    ])
    error_message = "originales/ lleva la copia literal de «Allowed locations» y de «Allowed locations for resource groups»; no se edita."
  }

  assert {
    condition = alltrue([
      toset(keys(azurerm_policy_definition.regiones)) == toset(["recursos", "grupos"]),
      alltrue([for d in values(azurerm_policy_definition.regiones) : d.policy_type == "Custom" && d.management_group_id == null]),
      alltrue([for d in values(azurerm_policy_definition.regiones) : startswith(d.display_name, "Copia de «") && strcontains(d.description, "rg-alcanzamos-")]),
      alltrue([for d in values(azurerm_policy_definition.regiones) : length(d.name) <= 64]),
      azurerm_policy_definition.regiones["recursos"].mode == "Indexed",
      azurerm_policy_definition.regiones["grupos"].mode == "All",
      jsondecode(azurerm_policy_definition.regiones["recursos"].parameters) == jsondecode(file("${path.module}/originales/AllowedLocations_Deny.json")).properties.parameters,
      jsondecode(azurerm_policy_definition.regiones["grupos"].parameters) == jsondecode(file("${path.module}/originales/ResourceGroupAllowedLocations_Deny.json")).properties.parameters,
      jsondecode(azurerm_policy_definition.regiones["recursos"].policy_rule).then == jsondecode(file("${path.module}/originales/AllowedLocations_Deny.json")).properties.policyRule.then,
      jsondecode(azurerm_policy_definition.regiones["grupos"].policy_rule).then == jsondecode(file("${path.module}/originales/ResourceGroupAllowedLocations_Deny.json")).properties.policyRule.then,
    ])
    error_message = "En la suscripción compartida, las regiones usan dos copias propias de las integradas: mismo mode, parámetros y efecto."
  }

  # Las asignaciones de regiones son las mismas (mismas direcciones y nombres), apuntan a las copias, siguen con Deny y con las mismas regiones.
  assert {
    condition = alltrue([
      toset(keys(azurerm_subscription_policy_assignment.regiones)) == toset(["recursos", "grupos"]),
      azurerm_subscription_policy_assignment.regiones["recursos"].name == "alcanzamos-regiones-recursos",
      azurerm_subscription_policy_assignment.regiones["grupos"].name == "alcanzamos-regiones-grupos",
      azurerm_subscription_policy_assignment.regiones["recursos"].policy_definition_id == azurerm_policy_definition.regiones["recursos"].id,
      azurerm_subscription_policy_assignment.regiones["grupos"].policy_definition_id == azurerm_policy_definition.regiones["grupos"].id,
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : jsondecode(a.parameters) == { listOfAllowedLocations = { value = ["mexicocentral", "global"] }, effect = { value = "Deny" } }]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : a.enforce == true && a.subscription_id == "/subscriptions/11111111-2222-3333-4444-555555555555"]),
    ])
    error_message = "Las asignaciones de regiones apuntan a las copias, en la suscripción, con Deny y solo mexicocentral y global."
  }
}

# El «if» de cada una de las cuatro reglas (dos de regiones, dos de etiquetas): primero la condición de alcance y después, sin cambios,
# las condiciones de la definición original.
run "compartida_reglas_agregan_solo_la_condicion_de_alcance" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for d, original in {
        regiones-recursos = { regla = azurerm_policy_definition.regiones["recursos"].policy_rule, archivo = "AllowedLocations_Deny.json" }
        regiones-grupos   = { regla = azurerm_policy_definition.regiones["grupos"].policy_rule, archivo = "ResourceGroupAllowedLocations_Deny.json" }
        etiquetas-recur   = { regla = azurerm_policy_definition.etiquetas["recursos"].policy_rule, archivo = "InheritTag_Add_Modify.json" }
        etiquetas-grupos  = { regla = azurerm_policy_definition.etiquetas["grupos"].policy_rule, archivo = "AddTag_ResourceGroup_Modify.json" }
        } : [
        keys(jsondecode(original.regla).if) == ["allOf"],
        jsondecode(original.regla).if.allOf[0] == { field = "id", like = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-*" },
        slice(jsondecode(original.regla).if.allOf, 1, length(jsondecode(original.regla).if.allOf)) == jsondecode(file("${path.module}/originales/${original.archivo}")).properties.policyRule.if.allOf,
      ]
    ]))
    error_message = "Cada regla de la suscripción compartida agrega una sola condición (id like /subscriptions/<id>/resourceGroups/rg-alcanzamos-*) delante de las condiciones originales, sin cambiarlas."
  }

  # Las copias de etiquetas siguen agregando o heredando con Modify, Tag Contributor y la operación «add» de la original.
  assert {
    condition = alltrue(flatten([
      for k, archivo in { recursos = "InheritTag_Add_Modify.json", grupos = "AddTag_ResourceGroup_Modify.json" } : [
        jsondecode(azurerm_policy_definition.etiquetas[k].policy_rule).then.effect == "modify",
        jsondecode(azurerm_policy_definition.etiquetas[k].policy_rule).then.details.operations == jsondecode(file("${path.module}/originales/${archivo}")).properties.policyRule.then.details.operations,
        jsondecode(azurerm_policy_definition.etiquetas[k].policy_rule).then.details.roleDefinitionIds == ["/providers/Microsoft.Authorization/roleDefinitions/4a9ae827-6dc8-4573-8ac7-8239d42aa03f"],
        jsondecode(azurerm_policy_definition.etiquetas[k].parameters) == jsondecode(file("${path.module}/originales/${archivo}")).properties.parameters,
        strcontains(azurerm_policy_definition.etiquetas[k].description, "rg-alcanzamos-"),
      ]
    ]))
    error_message = "En la suscripción compartida, las copias de etiquetas siguen con Modify, add y Tag Contributor, y su descripción dice que solo alcanzan rg-alcanzamos-*."
  }
}

# Qué alcanza cada regla: rg-alcanzamos-uat-mxc y sus recursos sí; un grupo ajeno (rg-demo-6dic) y sus recursos, no. Tampoco un grupo
# que crea Azure (NetworkWatcherRG, ME_…), un grupo con el mismo nombre en otra suscripción ni un recurso de la suscripción sin grupo.
run "compartida_alcanza_solo_rg_alcanzamos_y_sus_recursos" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for regla in [
        azurerm_policy_definition.regiones["recursos"].policy_rule,
        azurerm_policy_definition.regiones["grupos"].policy_rule,
        azurerm_policy_definition.etiquetas["recursos"].policy_rule,
        azurerm_policy_definition.etiquetas["grupos"].policy_rule,
        ] : [
        for caso in [
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-uat-mxc", alcanzado = true },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-uat-mxc/providers/Microsoft.App/containerApps/ca-api", alcanzado = true },
          # La CLI de Azure escribe «resourcegroups» en minúsculas: «like» no distingue mayúsculas de minúsculas.
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourcegroups/RG-ALCANZAMOS-UAT-MXC/providers/Microsoft.KeyVault/vaults/kv-uat", alcanzado = true },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-demo-6dic", alcanzado = false },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-demo-6dic/providers/Microsoft.App/containerApps/ca-ajena", alcanzado = false },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-demo-6dic/providers/Microsoft.App/managedEnvironments/cae-ajeno", alcanzado = false },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/NetworkWatcherRG", alcanzado = false },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/ME_cae-alcanzamos-uat_rg-alcanzamos-uat-mxc_mexicocentral", alcanzado = false },
          { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-alcanzamos-uat-mxc", alcanzado = false },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Security/pricings/VirtualMachines", alcanzado = false },
          # El prefijo es «rg-alcanzamos-», con el guion, y va al principio del nombre del grupo: estos son de otro.
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos", alcanzado = false },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamosotro/providers/Microsoft.Storage/storageAccounts/stotro", alcanzado = false },
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/otro-rg-alcanzamos-uat", alcanzado = false },
          # Un recurso de un grupo ajeno que se llama como un grupo de Alcanzamos sigue fuera: cuenta el grupo, no el nombre del recurso.
          { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-demo-6dic/providers/Microsoft.Storage/storageAccounts/rg-alcanzamos-uat-mxc", alcanzado = false },
        ] :
        # Alcanzado si se cumplen todas las condiciones «field: id» con «like» (allOf). Sin ninguna, la regla alcanza todo.
        alltrue([
          for c in jsondecode(regla).if.allOf : (
            length(split("*", c.like)) == 2
            && startswith(lower(caso.id), lower(split("*", c.like)[0]))
            && endswith(lower(caso.id), lower(split("*", c.like)[1]))
            && length(caso.id) >= length(c.like) - 1
          ) if try(c.field, "") == "id" && can(c.like)
        ]) == caso.alcanzado
      ]
    ]))
    error_message = "En la suscripción compartida, las cuatro reglas alcanzan rg-alcanzamos-* y sus recursos, y no un grupo ajeno ni sus recursos, ni grupos de Azure, ni otra suscripción, ni recursos sin grupo."
  }
}

# Producción (pago por uso): el plan es el mismo de antes. Las regiones siguen con las definiciones integradas y los mismos argumentos,
# las reglas de etiquetas son las originales (solo cambia roleDefinitionIds), y no hay ninguna definición de regiones propia.
run "produccion_queda_igual" {
  command = plan

  variables {
    oferta             = "pago-por-uso"
    ubicacion          = "eastus2"
    subscription_id    = "00000000-0000-0000-0000-000000000000"
    tenant_id          = null
    correos_de_alerta  = ["dueno@example.com"]
    presupuesto_inicio = "2026-12-01T00:00:00Z"
  }

  assert {
    condition = alltrue([
      length(azurerm_policy_definition.regiones) == 0,
      length(azurerm_policy_definition.etiquetas) == 2,
      length(azurerm_subscription_policy_assignment.regiones) == 2,
      length(azurerm_subscription_policy_assignment.etiquetas) == 4,
      length(azurerm_role_assignment.etiquetas) == 4,
      length(azurerm_consumption_budget_subscription.suscripcion) == 2,
    ])
    error_message = "En producción no se crea ninguna definición ni asignación nueva."
  }

  # Mismos argumentos que antes, hasta la cadena JSON de los parámetros.
  assert {
    condition = alltrue([
      azurerm_subscription_policy_assignment.regiones["recursos"].policy_definition_id == "/providers/Microsoft.Authorization/policyDefinitions/e56962a6-4747-49cd-b67b-bf8b01975c4c",
      azurerm_subscription_policy_assignment.regiones["grupos"].policy_definition_id == "/providers/Microsoft.Authorization/policyDefinitions/e765b5de-1225-4ba3-bd56-1ac6695af988",
      azurerm_subscription_policy_assignment.regiones["recursos"].name == "alcanzamos-regiones-recursos",
      azurerm_subscription_policy_assignment.regiones["grupos"].name == "alcanzamos-regiones-grupos",
      azurerm_subscription_policy_assignment.regiones["recursos"].display_name == "Regiones permitidas para recursos",
      azurerm_subscription_policy_assignment.regiones["grupos"].display_name == "Regiones permitidas para grupos de recursos",
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : a.parameters == "{\"effect\":{\"value\":\"Deny\"},\"listOfAllowedLocations\":{\"value\":[\"eastus2\",\"centralus\",\"global\"]}}"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : startswith(a.description, "Solo eastus2, centralus (para restaurar el respaldo georredundante) y global")]),
    ])
    error_message = "En producción, las asignaciones de regiones conservan las definiciones integradas, los nombres, la descripción y los parámetros de antes."
  }

  # Las reglas de etiquetas son exactamente las de antes: el «if» original, sin la condición de alcance, y la descripción sin agregados.
  assert {
    condition = alltrue(flatten([
      for k, archivo in { recursos = "InheritTag_Add_Modify.json", grupos = "AddTag_ResourceGroup_Modify.json" } : [
        azurerm_policy_definition.etiquetas[k].policy_rule == jsonencode({
          if = jsondecode(file("${path.module}/originales/${archivo}")).properties.policyRule.if
          then = {
            effect = jsondecode(file("${path.module}/originales/${archivo}")).properties.policyRule.then.effect
            details = {
              roleDefinitionIds = ["/providers/Microsoft.Authorization/roleDefinitions/4a9ae827-6dc8-4573-8ac7-8239d42aa03f"]
              operations        = jsondecode(file("${path.module}/originales/${archivo}")).properties.policyRule.then.details.operations
            }
          }
        }),
        endswith(azurerm_policy_definition.etiquetas[k].description, "No recibe las actualizaciones de la integrada."),
        !strcontains(azurerm_policy_definition.etiquetas[k].description, "rg-alcanzamos-"),
      ]
    ]))
    error_message = "En producción, las reglas y las descripciones de las copias de etiquetas son las de antes, sin condición de alcance."
  }

  # Nada de la suscripción compartida llega a producción.
  assert {
    condition = alltrue(concat(
      [for d in values(azurerm_policy_definition.etiquetas) : !strcontains(d.policy_rule, "rg-alcanzamos-")],
      [for a in values(azurerm_subscription_policy_assignment.regiones) : !strcontains(a.parameters, "rg-alcanzamos-") && !strcontains(a.description, "rg-alcanzamos-")],
    ))
    error_message = "En producción ninguna regla ni asignación menciona rg-alcanzamos-*: alcanzan toda la suscripción, como antes."
  }
}

# Crear un grupo en la suscripción compartida: la regla de regiones de grupos, evaluada sobre la solicitud que crea el grupo. Azure
# Policy evalúa el grupo como un recurso de tipo Microsoft.Resources/subscriptions/resourceGroups: su «id» es
# /subscriptions/<id>/resourceGroups/<nombre>, sin nada detrás del nombre (el comodín de «like» también vale por nada o por el resto
# del nombre), y su «location» es la región pedida. La solicitud se niega si se cumplen todas las condiciones del «if» (allOf) y la
# asignación lleva effect = Deny. Crear rg-alcanzamos-<x> fuera de las regiones permitidas se niega, también en chilecentral, que la
# política del SENA permite y la propia no; en mexicocentral, la región de UAT, no; y un grupo ajeno (rg-demo-6dic) no queda
# alcanzado en ninguna región.
run "compartida_crear_grupo_rg_alcanzamos_fuera_de_region_se_niega" {
  command = plan

  # El modelo de abajo sabe evaluar estas tres condiciones, en este orden. Si la regla cambia, esta prueba falla y se revisa el modelo.
  assert {
    condition = [
      for c in jsondecode(azurerm_policy_definition.regiones["grupos"].policy_rule).if.allOf : "${c.field}:${one(setsubtract(keys(c), ["field"]))}"
    ] == ["id:like", "type:equals", "location:notIn"]
    error_message = "La regla de regiones de grupos de la suscripción compartida tiene tres condiciones: id like, type equals y location notIn."
  }

  # La regla es la que niega: modo All (el único que evalúa grupos), efecto por parámetro, y la asignación la usa con Deny y la exige.
  assert {
    condition = alltrue([
      azurerm_policy_definition.regiones["grupos"].mode == "All",
      keys(jsondecode(azurerm_policy_definition.regiones["grupos"].policy_rule).if) == ["allOf"],
      jsondecode(azurerm_policy_definition.regiones["grupos"].policy_rule).if.allOf[1] == { field = "type", equals = "Microsoft.Resources/subscriptions/resourceGroups" },
      jsondecode(azurerm_policy_definition.regiones["grupos"].policy_rule).if.allOf[2] == { field = "location", notIn = "[parameters('listOfAllowedLocations')]" },
      jsondecode(azurerm_policy_definition.regiones["grupos"].policy_rule).then == { effect = "[parameters('effect')]" },
      azurerm_subscription_policy_assignment.regiones["grupos"].policy_definition_id == "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/${azurerm_policy_definition.regiones["grupos"].name}",
      jsondecode(azurerm_subscription_policy_assignment.regiones["grupos"].parameters).effect.value == "Deny",
      jsondecode(azurerm_subscription_policy_assignment.regiones["grupos"].parameters).listOfAllowedLocations.value == ["mexicocentral", "global"],
      azurerm_subscription_policy_assignment.regiones["grupos"].enforce == true,
      azurerm_subscription_policy_assignment.regiones["grupos"].subscription_id == "/subscriptions/11111111-2222-3333-4444-555555555555",
    ])
    error_message = "La asignación de regiones de grupos usa la copia (modo All, efecto por parámetro) con Deny, exigida, en toda la suscripción."
  }

  assert {
    condition = alltrue([
      for caso in [
        # Lo que pidió el dueño: crear un grupo rg-alcanzamos-<x> en una región no permitida se niega.
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-x", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "eastus", se_niega = true },
        # francecentral la permite la política que ya tenía la suscripción; la propia, no.
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-uat-mxc", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "francecentral", se_niega = true },
        # La CLI de Azure escribe «resourcegroups» en minúsculas, y ni «like» ni «equals» distinguen mayúsculas de minúsculas.
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourcegroups/RG-ALCANZAMOS-X", type = "microsoft.resources/subscriptions/resourcegroups", location = "EastUS", se_niega = true },
        # chilecentral la permite también la política del SENA, y la propia no: es la comprobación que hace el dueño después de aplicar.
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-prueba-region", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "chilecentral", se_niega = true },
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-x", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "Chile Central", se_niega = true },
        # En la región permitida, la de UAT, el mismo grupo se crea.
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-x", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "mexicocentral", se_niega = false },
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-prueba-region", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "Mexico Central", se_niega = false },
        # Un grupo ajeno y cualquier grupo con otro nombre: no quedan alcanzados, en ninguna región.
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-demo-6dic", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "eastus", se_niega = false },
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-demo-6dic", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "chilecentral", se_niega = false },
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-demo-6dic", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "mexicocentral", se_niega = false },
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/NetworkWatcherRG", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "eastus", se_niega = false },
        # El prefijo es «rg-alcanzamos-», con el guion: estos nombres son de otro.
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "eastus", se_niega = false },
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamosotro", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "eastus", se_niega = false },
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/otro-rg-alcanzamos-x", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "eastus", se_niega = false },
        # Otra suscripción.
        { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-alcanzamos-x", type = "Microsoft.Resources/subscriptions/resourceGroups", location = "eastus", se_niega = false },
        # Un recurso dentro del grupo no es un grupo: esta regla no lo evalúa (lo niega la de recursos).
        { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-x/providers/Microsoft.Storage/storageAccounts/stx", type = "Microsoft.Storage/storageAccounts", location = "eastus", se_niega = false },
      ] :
      alltrue([
        for c in jsondecode(azurerm_policy_definition.regiones["grupos"].policy_rule).if.allOf : (
          # «like»: un solo comodín, sin distinguir mayúsculas de minúsculas.
          c.field == "id" ? (
            length(split("*", try(c.like, ""))) == 2
            && startswith(lower(caso.id), lower(split("*", try(c.like, "*"))[0]))
            && endswith(lower(caso.id), lower(split("*", try(c.like, "*"))[1]))
            && length(caso.id) >= length(try(c.like, "")) - 1
          ) :
          # «equals» no distingue mayúsculas de minúsculas.
          c.field == "type" ? lower(caso.type) == lower(try(c.equals, "")) :
          # «notIn» con las regiones de la asignación; Azure Policy normaliza la región («Mexico Central» es mexicocentral).
          c.field == "location" ? !contains([for r in jsondecode(azurerm_subscription_policy_assignment.regiones["grupos"].parameters).listOfAllowedLocations.value : lower(r)], replace(lower(caso.location), " ", "")) :
          false
        )
      ]) == caso.se_niega
    ])
    error_message = "En la suscripción compartida, crear un grupo rg-alcanzamos-* fuera de mexicocentral se niega, también en chilecentral; en mexicocentral se crea; y un grupo ajeno, otros nombres y otra suscripción no quedan alcanzados."
  }
}

# Azure Policy limita el nombre visible a 128 caracteres y la descripción a 512, en las definiciones y en las asignaciones, y el nombre
# de una asignación de suscripción a 64 (documentación de Azure Policy, «definition structure basics» y «assignment structure»). El
# proveedor simulado no lo comprueba: Azure rechazaría la definición al aplicar.
run "compartida_textos_dentro_de_los_limites_de_azure" {
  command = plan

  assert {
    condition = alltrue(flatten([
      [for d in values(azurerm_policy_definition.regiones) : length(d.name) <= 64 && length(d.display_name) <= 128 && length(d.description) <= 512],
      [for d in values(azurerm_policy_definition.etiquetas) : length(d.name) <= 64 && length(d.display_name) <= 128 && length(d.description) <= 512],
      [for a in values(azurerm_subscription_policy_assignment.regiones) : length(a.name) <= 64 && length(a.display_name) <= 128 && length(a.description) <= 512],
      [for a in values(azurerm_subscription_policy_assignment.etiquetas) : length(a.name) <= 64 && length(a.display_name) <= 128 && length(a.description) <= 512],
    ]))
    error_message = "En la suscripción compartida, ningún nombre pasa de 64 caracteres, ningún nombre visible de 128 ni ninguna descripción de 512: Azure rechazaría la definición o la asignación."
  }
}

run "produccion_textos_dentro_de_los_limites_de_azure" {
  command = plan

  variables {
    oferta             = "pago-por-uso"
    ubicacion          = "eastus2"
    subscription_id    = "00000000-0000-0000-0000-000000000000"
    tenant_id          = null
    correos_de_alerta  = ["dueno@example.com"]
    presupuesto_inicio = "2026-12-01T00:00:00Z"
  }

  assert {
    condition = alltrue(flatten([
      [for d in values(azurerm_policy_definition.etiquetas) : length(d.name) <= 64 && length(d.display_name) <= 128 && length(d.description) <= 512],
      [for a in values(azurerm_subscription_policy_assignment.regiones) : length(a.name) <= 64 && length(a.display_name) <= 128 && length(a.description) <= 512],
      [for a in values(azurerm_subscription_policy_assignment.etiquetas) : length(a.name) <= 64 && length(a.display_name) <= 128 && length(a.description) <= 512],
    ]))
    error_message = "En producción, ningún nombre pasa de 64 caracteres, ningún nombre visible de 128 ni ninguna descripción de 512."
  }
}
