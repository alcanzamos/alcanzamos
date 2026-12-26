# UAT en la suscripción Azure for Students del SENA, por ahora (decisión del dueño del 2026-12-22): su propio grupo, estado e identidades en
# mexicocentral, con el sufijo -mxc. Producción usa el mismo mecanismo de despliegue: identidad administrada con credencial federada, sin
# registro de aplicación. Los ID son inventados: los reales van solo en los archivos de variables locales, que no se suben.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {
  mock_resource "azurerm_resource_group" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg"
    }
  }

  mock_resource "azurerm_storage_account" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/st"
    }
  }

  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
      client_id    = "00000000-0000-0000-0000-000000000000"
      principal_id = "00000000-0000-0000-0000-000000000000"
    }
  }
}

override_resource {
  target = azurerm_user_assigned_identity.pipeline
  values = {
    id           = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/pipeline"
    client_id    = "11111111-1111-1111-1111-111111111111"
    principal_id = "22222222-2222-2222-2222-222222222222"
  }
}

variables {
  ambiente                     = "uat"
  ubicacion                    = "mexicocentral"
  subscription_id              = "11111111-2222-3333-4444-555555555555"
  tenant_id                    = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  azure_devops_organizacion_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
  # Los copia el dueño de la conexión de servicio de Azure DevOps.
  credencial_federada_emisor = "https://login.microsoftonline.com/66666666-7777-8888-9999-aaaaaaaaaaaa/v2.0"
  credencial_federada_sujeto = "/eid1/c/pub/t/uat/a/uat/sc/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/uat"
  # Object ID inventado del dueño: el real va solo en los archivos de variables locales.
  dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
}

run "uat_en_mexico_central_con_sus_nombres" {
  command = plan

  assert {
    condition = alltrue([
      azurerm_resource_group.principal.name == "rg-alcanzamos-uat-mxc",
      azurerm_resource_group.principal.location == "mexicocentral",
      azurerm_storage_account.estado.name == "stalcanzamostfuatmxc",
      azurerm_user_assigned_identity.pipeline.name == "id-alcanzamos-pipeline-uat-mxc",
      azurerm_federated_identity_credential.azure_devops.name == "azure-devops-sc-alcanzamos-uat-mxc",
      alltrue([for k, i in azurerm_user_assigned_identity.carga : i.name == "id-alcanzamos-${k}-uat-mxc" && i.resource_group_name == "rg-alcanzamos-uat-mxc"]),
      output.backend.resource_group_name == "rg-alcanzamos-uat-mxc",
      output.backend.storage_account_name == "stalcanzamostfuatmxc",
      output.backend.key == "uat.tfstate",
    ])
    error_message = "UAT en México Central: rg-alcanzamos-uat-mxc en mexicocentral, estado en stalcanzamostfuatmxc e identidades -uat-mxc."
  }

  # Las identidades y la cuenta del estado nacen en la región del grupo.
  assert {
    condition = alltrue([
      azurerm_storage_account.estado.location == "mexicocentral",
      azurerm_user_assigned_identity.pipeline.location == "mexicocentral",
      alltrue([for i in values(azurerm_user_assigned_identity.carga) : i.location == "mexicocentral"]),
      can(regex("^[a-z0-9]{3,24}$", azurerm_storage_account.estado.name)),
    ])
    error_message = "El estado y las identidades de UAT van en mexicocentral; el nombre de la cuenta cumple el límite de Azure."
  }
}

# La identidad del pipeline de UAT: credencial federada con el emisor y el sujeto que muestra la conexión de servicio, y solo dos roles.
run "uat_identidad_del_pipeline_con_credencial_federada" {
  command = plan

  assert {
    condition = alltrue([
      azurerm_federated_identity_credential.azure_devops.user_assigned_identity_id == azurerm_user_assigned_identity.pipeline.id,
      azurerm_federated_identity_credential.azure_devops.issuer == "https://login.microsoftonline.com/66666666-7777-8888-9999-aaaaaaaaaaaa/v2.0",
      azurerm_federated_identity_credential.azure_devops.subject == "/eid1/c/pub/t/uat/a/uat/sc/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/uat",
      azurerm_federated_identity_credential.azure_devops.audience == tolist(["api://AzureADTokenExchange"]),
    ])
    error_message = "La credencial federada de UAT confía en el emisor y el sujeto de su conexión de servicio."
  }

  assert {
    condition = alltrue([
      toset(keys(azurerm_role_assignment.pipeline)) == toset(["grupo", "estado"]),
      azurerm_role_assignment.pipeline["grupo"].role_definition_name == "Contributor",
      azurerm_role_assignment.pipeline["grupo"].scope == azurerm_resource_group.principal.id,
      azurerm_role_assignment.pipeline["estado"].role_definition_name == "Storage Blob Data Contributor",
      azurerm_role_assignment.pipeline["estado"].scope == azurerm_storage_account.estado.id,
      alltrue([for a in values(azurerm_role_assignment.pipeline) : a.principal_id == "22222222-2222-2222-2222-222222222222"]),
    ])
    error_message = "El pipeline de UAT tiene solo Contributor sobre su grupo y Storage Blob Data Contributor sobre su estado."
  }
}

# El dueño, en UAT, tiene Storage Blob Data Contributor solo sobre stalcanzamostfuatmxc: copia bootstrap.tfstate y corre infra/azure
# a mano, con use_azuread_auth.
run "uat_el_dueno_solo_tiene_la_cuenta_del_estado" {
  command = plan

  assert {
    condition = alltrue([
      azurerm_storage_account.estado.name == "stalcanzamostfuatmxc",
      azurerm_role_assignment.dueno_estado.role_definition_name == "Storage Blob Data Contributor",
      azurerm_role_assignment.dueno_estado.scope == azurerm_storage_account.estado.id,
      azurerm_role_assignment.dueno_estado.scope != azurerm_resource_group.principal.id,
      azurerm_role_assignment.dueno_estado.principal_id == "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      azurerm_role_assignment.dueno_estado.principal_type == "User",
    ])
    error_message = "En UAT, el dueño tiene Storage Blob Data Contributor solo sobre la cuenta del estado stalcanzamostfuatmxc."
  }
}

# Producción, en su suscripción y su inquilino, usa el mismo camino: la misma identidad administrada con credencial federada y los mismos
# dos roles, sobre su grupo y su estado. Sigue en eastus2 con sus nombres aprobados.
run "produccion_usa_el_mismo_mecanismo" {
  command = plan

  variables {
    ambiente                   = "produccion"
    ubicacion                  = null
    subscription_id            = "00000000-0000-0000-0000-000000000000"
    tenant_id                  = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff"
    credencial_federada_emisor = "https://login.microsoftonline.com/bbbbbbbb-cccc-dddd-eeee-ffffffffffff/v2.0"
    credencial_federada_sujeto = "/eid1/c/pub/t/prod/a/prod/sc/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/prod"
  }

  assert {
    condition = alltrue([
      azurerm_resource_group.principal.name == "rg-alcanzamos-prod-eus2",
      azurerm_resource_group.principal.location == "eastus2",
      azurerm_storage_account.estado.name == "stalcanzamostfeus2",
      azurerm_user_assigned_identity.pipeline.name == "id-alcanzamos-pipeline-prod-eus2",
      azurerm_federated_identity_credential.azure_devops.user_assigned_identity_id == azurerm_user_assigned_identity.pipeline.id,
      azurerm_federated_identity_credential.azure_devops.issuer == "https://login.microsoftonline.com/bbbbbbbb-cccc-dddd-eeee-ffffffffffff/v2.0",
      azurerm_federated_identity_credential.azure_devops.subject == "/eid1/c/pub/t/prod/a/prod/sc/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/prod",
      toset(keys(azurerm_role_assignment.pipeline)) == toset(["grupo", "estado"]),
      azurerm_role_assignment.pipeline["grupo"].role_definition_name == "Contributor",
      azurerm_role_assignment.pipeline["estado"].role_definition_name == "Storage Blob Data Contributor",
    ])
    error_message = "Producción usa la misma identidad administrada con credencial federada y los mismos dos roles, en eastus2."
  }
}

# Producción solo va en East US 2 (D-208).
run "produccion_en_mexico_central_se_rechaza" {
  command = plan

  variables {
    ambiente = "produccion"
  }

  expect_failures = [var.ubicacion]
}

run "region_desconocida_se_rechaza" {
  command = plan

  variables {
    ubicacion = "francecentral"
  }

  expect_failures = [var.ubicacion]
}

run "inquilino_por_nombre_se_rechaza" {
  command = plan

  variables {
    tenant_id = "soy.sena.edu.co"
  }

  expect_failures = [var.tenant_id]
}

# El proveedor entra con la suscripción y el inquilino de las variables, y no registra proveedores de recursos.
run "proveedor_con_suscripcion_e_inquilino" {
  command = plan

  assert {
    condition = alltrue([
      can(regex("subscription_id\\s*=\\s*var\\.subscription_id", file("${path.module}/versiones.tf"))),
      can(regex("tenant_id\\s*=\\s*var\\.tenant_id", file("${path.module}/versiones.tf"))),
      can(regex("resource_provider_registrations\\s*=\\s*\"none\"", file("${path.module}/versiones.tf"))),
    ])
    error_message = "El proveedor usa var.subscription_id y var.tenant_id, sin registrar proveedores."
  }

  # Ningún ID real de suscripción ni de inquilino en el README: van solo en los archivos de variables locales, que no se suben.
  assert {
    condition     = alltrue([for g in regexall("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", file("${path.module}/README.md")) : contains([], g)])
    error_message = "El README del bootstrap no lleva ningún GUID: los ID reales de la suscripción y del inquilino van solo en los .tfvars locales."
  }
}
