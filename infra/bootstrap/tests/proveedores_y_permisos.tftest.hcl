# T3 (decisión del dueño, 2026-11-18): el bootstrap no registra proveedores de recursos (los registra infra/suscripcion,
# una sola vez, porque los dos ambientes comparten la suscripción), no usa azuread y el pipeline no gana roles.
# Lo que el plan no expone se comprueba en los archivos de esta raíz.
# Corre sin credenciales ni Azure: los proveedores son simulacros y solo se hace plan.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {
  mock_resource "azurerm_resource_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg"
    }
  }

  mock_resource "azurerm_storage_account" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/st"
    }
  }

  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
      client_id    = "00000000-0000-0000-0000-000000000000"
      principal_id = "00000000-0000-0000-0000-000000000000"
    }
  }
}

override_resource {
  target = azurerm_user_assigned_identity.pipeline
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/pipeline"
    client_id    = "11111111-1111-1111-1111-111111111111"
    principal_id = "22222222-2222-2222-2222-222222222222"
  }
}

variables {
  subscription_id              = "00000000-0000-0000-0000-000000000000"
  azure_devops_organizacion_id = "00000000-0000-0000-0000-000000000000"
  # Object ID inventado del dueño: el real va solo en los archivos de variables locales.
  dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
}

# Con una sola suscripción, dos bootstraps que registran los mismos proveedores serían dueños dobles (verificador de T3).
run "sin_registro_de_proveedores" {
  command = plan
  variables {
    ambiente = "uat"
  }

  assert {
    condition     = !anytrue([for f in fileset(path.module, "*.tf") : strcontains(file("${path.module}/${f}"), "azurerm_resource_provider_registration")])
    error_message = "El bootstrap no registra proveedores como recursos: lo hace infra/suscripcion."
  }

  assert {
    condition = alltrue([
      can(regex("resource_provider_registrations\\s*=\\s*\"none\"", file("${path.module}/versiones.tf"))),
      !can(regex("resource_providers_to_register", file("${path.module}/versiones.tf"))),
    ])
    error_message = "El proveedor azurerm del bootstrap lleva resource_provider_registrations = \"none\" y no registra nada."
  }
}

# Sin azuread, ni como proveedor, ni como recurso o dato, ni en el archivo de bloqueo (D-049, D-205 (1)).
run "sin_azuread" {
  command = plan
  variables {
    ambiente = "uat"
  }

  assert {
    condition = alltrue([
      !anytrue([for f in fileset(path.module, "*.tf") : can(regex("hashicorp/azuread", file("${path.module}/${f}")))]),
      !anytrue([for f in fileset(path.module, "*.tf") : can(regex("(?m)^\\s*provider\\s+\"azuread\"", file("${path.module}/${f}")))]),
      !anytrue([for f in fileset(path.module, "*.tf") : can(regex("(?m)^\\s*(resource|data)\\s+\"azuread_", file("${path.module}/${f}")))]),
      !can(regex("azuread", file("${path.module}/.terraform.lock.hcl"))),
    ])
    error_message = "El bootstrap no usa azuread."
  }
}

# El pipeline tiene solo dos roles. Además está el del dueño sobre la cuenta del estado (dueno_estado), y nada más. Otra asignación
# de rol (a cualquier identidad) obliga a cambiar esta prueba a propósito, y ninguna otra puede usar la identidad del pipeline.
run "pipeline_no_gana_mas_roles" {
  command = plan
  variables {
    ambiente = "produccion"
  }

  assert {
    condition = alltrue([
      toset([for m in regexall("(?m)^resource\\s+\"azurerm_role_assignment\"\\s+\"([a-z_]+)\"", join("\n", [for f in fileset(path.module, "*.tf") : file("${path.module}/${f}")])) : m[0]]) == toset(["pipeline", "dueno_estado"]),
      length(regexall("(?m)^resource\\s+\"azurerm_role_assignment\"", join("\n", [for f in fileset(path.module, "*.tf") : file("${path.module}/${f}")]))) == 2,
      length(regexall("azurerm_user_assigned_identity\\.pipeline\\.principal_id", join("\n", [for f in fileset(path.module, "*.tf") : file("${path.module}/${f}")]))) == 1,
    ])
    error_message = "Solo azurerm_role_assignment.pipeline (dos roles) puede usar la identidad del pipeline, y las únicas asignaciones son esa y la del dueño sobre el estado (los roles de secretos están en infra/secretos)."
  }

  assert {
    condition = alltrue([
      length(azurerm_role_assignment.pipeline) == 2,
      toset([for a in values(azurerm_role_assignment.pipeline) : a.role_definition_name]) == toset(["Contributor", "Storage Blob Data Contributor"]),
      alltrue([for i in values(azurerm_user_assigned_identity.carga) : i.principal_id != azurerm_user_assigned_identity.pipeline.principal_id]),
    ])
    error_message = "El pipeline tiene solo Contributor sobre su grupo y Storage Blob Data Contributor sobre su estado."
  }
}

# El dueño tiene un solo rol en esta raíz: Storage Blob Data Contributor solo sobre la cuenta del estado. Es para la copia de
# bootstrap.tfstate y para las corridas manuales de infra/azure, cuyo estado vive en esa cuenta. Nada sobre el grupo ni la
# suscripción, y ningún rol que asigne roles.
run "dueno_solo_tiene_el_estado" {
  command = plan
  variables {
    ambiente = "produccion"
  }

  assert {
    condition = alltrue([
      azurerm_role_assignment.dueno_estado.role_definition_name == "Storage Blob Data Contributor",
      azurerm_role_assignment.dueno_estado.scope == azurerm_storage_account.estado.id,
      azurerm_role_assignment.dueno_estado.principal_id == "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      azurerm_role_assignment.dueno_estado.principal_type == "User",
    ])
    error_message = "El dueño tiene Storage Blob Data Contributor sobre la cuenta del estado, como usuario, con el object ID de dueno_object_id."
  }

  assert {
    condition = alltrue([
      azurerm_role_assignment.dueno_estado.scope != azurerm_resource_group.principal.id,
      !can(regex("^/subscriptions/[^/]+$", azurerm_role_assignment.dueno_estado.scope)),
      !contains(["Owner", "Contributor", "User Access Administrator", "Role Based Access Control Administrator"], azurerm_role_assignment.dueno_estado.role_definition_name),
      azurerm_role_assignment.dueno_estado.principal_id != azurerm_user_assigned_identity.pipeline.principal_id,
      alltrue([for i in values(azurerm_user_assigned_identity.carga) : i.principal_id != azurerm_role_assignment.dueno_estado.principal_id]),
    ])
    error_message = "El rol del dueño no va sobre el grupo ni la suscripción, no asigna roles y no es de una identidad del bootstrap."
  }

  # Solo esta asignación usa dueno_object_id: el dueño no recibe otro rol en esta raíz.
  assert {
    condition     = length(regexall("var\\.dueno_object_id", join("\n", [for f in fileset(path.module, "*.tf") : file("${path.module}/${f}") if f != "variables.tf"]))) == 1
    error_message = "dueno_object_id se usa solo en azurerm_role_assignment.dueno_estado."
  }
}

run "dueno_object_id_que_no_es_guid_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = "dueno@ejemplo.com"
  }

  expect_failures = [var.dueno_object_id]
}

# dueno_object_id es obligatorio: sin valor por defecto, el plan no corre sin él.
run "dueno_object_id_es_obligatorio" {
  command = plan
  variables {
    ambiente = "uat"
  }

  assert {
    condition = alltrue([
      can(regex("(?s)variable\\s+\"dueno_object_id\"\\s*\\{.*?\\n\\}", file("${path.module}/variables.tf"))),
      !can(regex("(?m)^\\s*default\\s*=", try(regex("(?s)variable\\s+\"dueno_object_id\"\\s*\\{.*?\\n\\}", file("${path.module}/variables.tf")), "default ="))),
    ])
    error_message = "La variable dueno_object_id existe y no tiene valor por defecto."
  }
}
