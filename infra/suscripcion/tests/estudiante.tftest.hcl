# La suscripción Azure for Students del SENA, donde va UAT por ahora (decisión del dueño del 2026-12-22): mismos proveedores y mismas
# etiquetas que la de pago por uso; regiones mexicocentral y global; sin presupuestos de suscripción, porque el dueño ya tiene el suyo
# de 100 USD al año allí. Los ID de la suscripción y del inquilino no son secretos.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {}

override_resource {
  target = azurerm_policy_definition.etiquetas["recursos"]
  values = {
    id = "/subscriptions/977bcd6f-b43b-4642-b249-9bd3bce00afa/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-heredar-etiqueta-del-grupo"
  }
}

override_resource {
  target = azurerm_policy_definition.etiquetas["grupos"]
  values = {
    id = "/subscriptions/977bcd6f-b43b-4642-b249-9bd3bce00afa/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-agregar-etiqueta-a-grupos"
  }
}

# Sin correos ni inicio de presupuesto: esta suscripción no lleva presupuestos de este código.
variables {
  oferta          = "estudiante"
  subscription_id = "977bcd6f-b43b-4642-b249-9bd3bce00afa"
  tenant_id       = "2bac32fd-d9a2-40d9-a272-3a35920f5607"
}

# Las mismas dos asignaciones de regiones, con Deny, pero solo mexicocentral y global.
run "regiones_de_la_suscripcion_de_estudiante" {
  command = plan

  assert {
    condition = alltrue([
      toset(keys(azurerm_subscription_policy_assignment.regiones)) == toset(["recursos", "grupos"]),
      azurerm_subscription_policy_assignment.regiones["recursos"].policy_definition_id == "/providers/Microsoft.Authorization/policyDefinitions/e56962a6-4747-49cd-b67b-bf8b01975c4c",
      azurerm_subscription_policy_assignment.regiones["grupos"].policy_definition_id == "/providers/Microsoft.Authorization/policyDefinitions/e765b5de-1225-4ba3-bd56-1ac6695af988",
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : a.subscription_id == "/subscriptions/977bcd6f-b43b-4642-b249-9bd3bce00afa"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : jsondecode(a.parameters).listOfAllowedLocations.value == ["mexicocentral", "global"]]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : jsondecode(a.parameters).effect.value == "Deny"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : a.enforce == true]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : !strcontains(a.description, "eastus2") && !strcontains(a.description, "centralus")]),
    ])
    error_message = "En la suscripción de estudiante, la política de regiones niega todo lo que no sea mexicocentral o global, en recursos y en grupos."
  }
}

# Las etiquetas, como en la de pago por uso, con la identidad de cada asignación Modify en mexicocentral.
run "etiquetas_en_mexico_central" {
  command = plan

  assert {
    condition = alltrue([
      toset(keys(azurerm_subscription_policy_assignment.etiquetas)) == toset(["recursos-proyecto", "recursos-ambiente", "grupos-proyecto", "grupos-ambiente"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.etiquetas) : a.location == "mexicocentral"]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.etiquetas) : a.identity[0].type == "SystemAssigned"]),
      alltrue([for r in values(azurerm_role_assignment.etiquetas) : r.scope == "/subscriptions/977bcd6f-b43b-4642-b249-9bd3bce00afa"]),
      alltrue([for r in values(azurerm_role_assignment.etiquetas) : r.role_definition_id == "/subscriptions/977bcd6f-b43b-4642-b249-9bd3bce00afa/providers/Microsoft.Authorization/roleDefinitions/4a9ae827-6dc8-4573-8ac7-8239d42aa03f"]),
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
    condition     = toset(output.proveedores_registrados) == toset(["Microsoft.App", "Microsoft.Consumption", "Microsoft.DBforPostgreSQL", "Microsoft.Insights", "Microsoft.KeyVault", "Microsoft.ManagedIdentity", "Microsoft.Network", "Microsoft.OperationalInsights", "Microsoft.PolicyInsights", "Microsoft.Storage"])
    error_message = "La suscripción de estudiante registra los mismos diez proveedores."
  }
}

# La de pago por uso sigue pidiendo los correos y el inicio de sus presupuestos.
run "pago_por_uso_sin_correos_ni_inicio_se_rechaza" {
  command = plan

  variables {
    oferta = "pago-por-uso"
  }

  expect_failures = [var.correos_de_alerta, var.presupuesto_inicio]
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
}
