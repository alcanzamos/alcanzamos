# Permiso del API sobre el servicio de IA del chat (CON-3, D-235): solo UAT, solo si se pide y solo para la identidad del API.
mock_provider "azurerm" {
  mock_data "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.KeyVault/vaults/kv"
    }
  }

  mock_data "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
      client_id    = "00000000-0000-0000-0000-000000000000"
      principal_id = "00000000-0000-0000-0000-000000000000"
    }
  }

  mock_data "azurerm_cognitive_account" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/aif"
    }
  }
}

# La identidad del API lleva un principal propio: así la prueba nota si el rol va a otra.
override_data {
  target = data.azurerm_user_assigned_identity.lectora["api"]
  values = {
    id           = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-api"
    client_id    = "00000000-0000-0000-0000-000000000000"
    principal_id = "12345678-1234-1234-1234-123456789abc"
  }
}

variables {
  ambiente        = "uat"
  ubicacion       = "mexicocentral"
  subscription_id = "11111111-2222-3333-4444-555555555555"
  tenant_id       = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  dueno_object_id = "12345678-1234-1234-1234-123456789abc"
}

run "sin_ia_por_defecto" {
  command = plan

  assert {
    condition     = length(azurerm_role_assignment.ia) == 0 && length(data.azurerm_cognitive_account.ia) == 0
    error_message = "Sin ia_del_chat no se busca el servicio ni se asigna ningún rol nuevo."
  }
}

run "uat_con_ia" {
  command = plan

  variables {
    ia_del_chat = true
  }

  assert {
    condition = alltrue([
      length(azurerm_role_assignment.ia) == 1,
      data.azurerm_cognitive_account.ia["chat"].name == "aif-alcanzamos-uat-spc",
      data.azurerm_cognitive_account.ia["chat"].resource_group_name == "rg-alcanzamos-uat-mxc",
      azurerm_role_assignment.ia["chat"].scope == data.azurerm_cognitive_account.ia["chat"].id,
      azurerm_role_assignment.ia["chat"].role_definition_name == "Cognitive Services OpenAI User",
      azurerm_role_assignment.ia["chat"].principal_id == "12345678-1234-1234-1234-123456789abc",
      data.azurerm_user_assigned_identity.lectora["tareas"].principal_id != "12345678-1234-1234-1234-123456789abc",
      length(azurerm_role_assignment.lectura) == 7,
    ])
    error_message = "Solo la identidad del API puede llamar al modelo, sobre esa cuenta y sin leer claves. Lo demás no cambia."
  }
}

run "produccion_no_admite_ia" {
  command = plan

  variables {
    ambiente    = "produccion"
    ubicacion   = "eastus2"
    ia_del_chat = true
  }

  expect_failures = [var.ia_del_chat]
}
