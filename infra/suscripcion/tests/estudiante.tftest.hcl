# La suscripción Azure for Students del SENA, donde va UAT por ahora (decisión del dueño del 2026-12-22): mismos proveedores y mismas
# etiquetas que la de pago por uso; regiones: la de la variable ubicacion (mexicocentral para UAT) y global; sin presupuestos de
# suscripción, porque el dueño ya tiene el suyo
# de 100 USD al año allí. Los ID son inventados: los reales van solo en los archivos de variables locales, que no se suben.
#   tofu init -backend=false && tofu test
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

# Sin correos ni inicio de presupuesto: esta suscripción no lleva presupuestos de este código.
variables {
  oferta          = "estudiante"
  subscription_id = "11111111-2222-3333-4444-555555555555"
  tenant_id       = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  ubicacion       = "mexicocentral"
}

# Las mismas dos asignaciones de regiones, con Deny, pero solo mexicocentral (la de UAT, de la variable ubicacion) y global.
run "regiones_de_la_suscripcion_de_estudiante" {
  command = plan

  assert {
    condition = alltrue([
      toset(keys(azurerm_subscription_policy_assignment.regiones)) == toset(["recursos", "grupos"]),
      # Suscripción compartida: copias propias de las integradas, con la condición de alcance rg-alcanzamos-* delante.
      azurerm_subscription_policy_assignment.regiones["recursos"].policy_definition_id == "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-regiones-recursos",
      azurerm_subscription_policy_assignment.regiones["grupos"].policy_definition_id == "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-regiones-grupos",
      alltrue([for d in values(azurerm_policy_definition.regiones) : jsondecode(d.policy_rule).if.allOf[0] == { field = "id", like = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg-alcanzamos-*" }]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : a.subscription_id == "/subscriptions/11111111-2222-3333-4444-555555555555"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : jsondecode(a.parameters).listOfAllowedLocations.value == ["mexicocentral", "global"]]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : jsondecode(a.parameters).effect.value == "Deny"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : a.enforce == true]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : !strcontains(a.description, "eastus2") && !strcontains(a.description, "centralus")]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : startswith(a.description, "Solo mexicocentral, ")]),
    ])
    error_message = "En la suscripción de estudiante, la política de regiones niega todo lo que no sea mexicocentral o global, en recursos y en grupos."
  }
}

# Las etiquetas, como en la de pago por uso, con la identidad de cada asignación Modify en la región de UAT (mexicocentral).
run "etiquetas_en_la_region_de_uat" {
  command = plan

  assert {
    condition = alltrue([
      toset(keys(azurerm_subscription_policy_assignment.etiquetas)) == toset(["recursos-proyecto", "recursos-ambiente", "grupos-proyecto", "grupos-ambiente"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.etiquetas) : a.location == "mexicocentral"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.etiquetas) : a.identity[0].type == "SystemAssigned"]),
      alltrue([for r in values(azurerm_role_assignment.etiquetas) : r.scope == "/subscriptions/11111111-2222-3333-4444-555555555555"]),
      alltrue([for r in values(azurerm_role_assignment.etiquetas) : r.role_definition_id == "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/roleDefinitions/4a9ae827-6dc8-4573-8ac7-8239d42aa03f"]),
    ])
    error_message = "Las cuatro asignaciones de etiquetas van en mexicocentral, con Tag Contributor en la suscripción de estudiante."
  }
}

# El dueño ya creó el presupuesto de 100 USD al año en esta suscripción: aquí no se duplica.
run "sin_presupuestos_de_la_suscripcion" {
  command = plan

  assert {
    condition     = length(azurerm_consumption_budget_subscription.suscripcion) == 0
    error_message = "La suscripción de estudiante no lleva presupuestos de este código."
  }
}

# Los mismos diez proveedores: el dueño los registra aplicando esta raíz, no a mano.
run "mismos_proveedores" {
  command = plan

  assert {
    condition     = toset(output.proveedores_registrados) == toset(["Microsoft.App", "Microsoft.Consumption", "Microsoft.DBforPostgreSQL", "microsoft.insights", "Microsoft.KeyVault", "Microsoft.ManagedIdentity", "Microsoft.Network", "Microsoft.OperationalInsights", "Microsoft.PolicyInsights", "Microsoft.Storage"])
    error_message = "La suscripción de estudiante registra los mismos diez proveedores."
  }
}

# La de pago por uso sigue pidiendo los correos y el inicio de sus presupuestos.
run "pago_por_uso_sin_correos_ni_inicio_se_rechaza" {
  command = plan

  variables {
    oferta    = "pago-por-uso"
    ubicacion = "eastus2"
  }

  expect_failures = [var.correos_de_alerta, var.presupuesto_inicio]
}

# La región de la suscripción de estudiante sale de la variable ubicacion: con otra de las cinco que permite el SENA (aquí chilecentral),
# las regiones permitidas, la ubicación de las identidades y la descripción la siguen.
run "region_de_estudiante_sale_de_la_variable" {
  command = plan

  variables {
    ubicacion = "chilecentral"
  }

  assert {
    condition = alltrue([
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : jsondecode(a.parameters).listOfAllowedLocations.value == ["chilecentral", "global"]]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : strcontains(a.description, "chilecentral") && !strcontains(a.description, "mexicocentral")]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.etiquetas) : a.location == "chilecentral"]),
    ])
    error_message = "En la suscripción de estudiante, la región permitida (con global), la de las identidades y la descripción salen de la variable ubicacion."
  }
}

# Sin la región (su valor por defecto es eastus2, el de producción), la de estudiante se rechaza: hay que pasarla.
run "estudiante_sin_region_se_rechaza" {
  command = plan

  variables {
    ubicacion = "eastus2"
  }

  expect_failures = [var.ubicacion]
}

# Solo una de las cinco regiones que permite la política de regiones de la suscripción del SENA.
run "estudiante_fuera_de_las_cinco_regiones_se_rechaza" {
  command = plan

  variables {
    ubicacion = "brazilsouth"
  }

  expect_failures = [var.ubicacion]
}

run "estudiante_con_global_como_region_se_rechaza" {
  command = plan

  variables {
    ubicacion = "global"
  }

  expect_failures = [var.ubicacion]
}

# La región se escribe con el nombre corto de Azure, en minúsculas y sin espacios: con otra grafía se rechaza en vez de pasar tal
# cual a listOfAllowedLocations y a la ubicación de las identidades.
run "estudiante_con_region_en_otra_grafia_se_rechaza" {
  command = plan

  variables {
    ubicacion = "MexicoCentral"
  }

  expect_failures = [var.ubicacion]
}

run "estudiante_con_region_con_espacio_se_rechaza" {
  command = plan

  variables {
    ubicacion = "mexicocentral "
  }

  expect_failures = [var.ubicacion]
}

# Las regiones que acepta la de estudiante son las cinco que permite la política de regiones del SENA, ni una más ni una menos, y
# se comparan tal cual (sin pasar a minúsculas ni recortar espacios). Las pruebas de arriba cubren tres valores; la lista se fija aquí.
run "estudiante_acepta_solo_las_cinco_regiones_del_sena" {
  command = plan

  assert {
    condition     = length(regexall("contains\\(\\[\"francecentral\", \"spaincentral\", \"chilecentral\", \"switzerlandnorth\", \"mexicocentral\"\\], var\\.ubicacion\\)", file("${path.module}/variables.tf"))) == 1
    error_message = "La validación de ubicacion en la de estudiante acepta exactamente francecentral, spaincentral, chilecentral, switzerlandnorth y mexicocentral, comparadas tal cual."
  }
}

run "oferta_desconocida_se_rechaza" {
  command = plan

  variables {
    oferta = "students"
  }

  expect_failures = [var.oferta]
}

run "inquilino_por_nombre_se_rechaza" {
  command = plan

  variables {
    tenant_id = "soy.sena.edu.co"
  }

  expect_failures = [var.tenant_id]
}

run "proveedor_con_suscripcion_e_inquilino" {
  command = plan

  assert {
    condition = alltrue([
      can(regex("subscription_id\\s*=\\s*var\\.subscription_id", file("${path.module}/versiones.tf"))),
      can(regex("tenant_id\\s*=\\s*var\\.tenant_id", file("${path.module}/versiones.tf"))),
    ])
    error_message = "El proveedor usa var.subscription_id y var.tenant_id."
  }

  # Ningún ID real de suscripción ni de inquilino en el README: van solo en los archivos de variables locales, que no se suben.
  assert {
    condition     = alltrue([for g in regexall("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", file("${path.module}/README.md")) : contains(["40df99da-1232-49b1-a39a-6da8d878f469", "4a9ae827-6dc8-4573-8ac7-8239d42aa03f", "726aca4c-86e9-4b04-b0c5-073027359532", "b24988ac-6180-42a0-ab88-20f7382dd24c", "e56962a6-4747-49cd-b67b-bf8b01975c4c", "e765b5de-1225-4ba3-bd56-1ac6695af988", "ea3f2387-9b95-492a-a190-fcdc54f7b070"], g)])
    error_message = "El README de infra/suscripcion solo lleva los ID públicos de las definiciones y los roles integrados de Azure: ningún ID real de suscripción ni de inquilino."
  }
}

# Servicio de IA del chat (CON-3, D-235): Spain Central se admite solo para recursos. Los grupos siguen solo en la región de UAT.
run "region_adicional_solo_para_recursos" {
  command = plan

  variables {
    regiones_adicionales_de_recursos = ["spaincentral"]
  }

  assert {
    condition = alltrue([
      jsondecode(azurerm_subscription_policy_assignment.regiones["recursos"].parameters).listOfAllowedLocations.value == ["mexicocentral", "global", "spaincentral"],
      jsondecode(azurerm_subscription_policy_assignment.regiones["grupos"].parameters).listOfAllowedLocations.value == ["mexicocentral", "global"],
      strcontains(azurerm_subscription_policy_assignment.regiones["recursos"].description, "spaincentral"),
      !strcontains(azurerm_subscription_policy_assignment.regiones["grupos"].description, "spaincentral"),
      length(azurerm_subscription_policy_assignment.regiones["recursos"].description) <= 512,
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : jsondecode(a.parameters).effect.value == "Deny"]),
    ])
    error_message = "La región adicional vale solo para recursos; la política sigue con Deny y los grupos no cambian."
  }
}

run "region_adicional_fuera_del_sena_se_rechaza" {
  command = plan

  variables {
    regiones_adicionales_de_recursos = ["eastus2"]
  }

  expect_failures = [var.regiones_adicionales_de_recursos]
}

run "region_adicional_igual_a_la_de_uat_se_rechaza" {
  command = plan

  variables {
    regiones_adicionales_de_recursos = ["mexicocentral"]
  }

  expect_failures = [var.regiones_adicionales_de_recursos]
}

run "produccion_no_lleva_regiones_adicionales" {
  command = plan

  variables {
    oferta                           = "pago-por-uso"
    ubicacion                        = "eastus2"
    correos_de_alerta                = ["alguien@ejemplo.test"]
    presupuesto_inicio               = "2026-12-01T00:00:00Z"
    regiones_adicionales_de_recursos = ["spaincentral"]
  }

  expect_failures = [var.regiones_adicionales_de_recursos]
}
