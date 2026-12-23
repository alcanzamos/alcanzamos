# UAT en la suscripción Azure for Students del SENA, por ahora (decisión del dueño del 2026-12-22): el Key Vault y las identidades de UAT
# llevan el sufijo de México Central, -mxc. Producción sigue con -eus2. Los ID de la suscripción y del inquilino no son secretos.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {
  mock_data "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/977bcd6f-b43b-4642-b249-9bd3bce00afa/resourceGroups/rg/providers/Microsoft.KeyVault/vaults/kv"
    }
  }

  mock_data "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/977bcd6f-b43b-4642-b249-9bd3bce00afa/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
      client_id    = "00000000-0000-0000-0000-000000000000"
      principal_id = "00000000-0000-0000-0000-000000000000"
    }
  }
}

variables {
  ambiente        = "uat"
  ubicacion       = "mexicocentral"
  subscription_id = "977bcd6f-b43b-4642-b249-9bd3bce00afa"
  tenant_id       = "2bac32fd-d9a2-40d9-a272-3a35920f5607"
  dueno_object_id = "12345678-1234-1234-1234-123456789abc"
}

run "uat_en_mexico_central_lee_sus_nombres" {
  command = plan

  assert {
    condition = alltrue([
      "kv-alcanzamos-uat-mxc" == data.azurerm_key_vault.boveda.name,
      data.azurerm_key_vault.boveda.resource_group_name == "rg-alcanzamos-uat-mxc",
      alltrue([for k, i in data.azurerm_user_assigned_identity.lectora : i.name == "id-alcanzamos-${k}-uat-mxc" && i.resource_group_name == "rg-alcanzamos-uat-mxc"]),
      length(azurerm_role_assignment.lectura) == 7,
    ])
    error_message = "UAT en México Central lee kv-alcanzamos-uat-mxc y las identidades -uat-mxc, en rg-alcanzamos-uat-mxc."
  }
}

run "produccion_sigue_en_east_us_2" {
  command = plan

  variables {
    ambiente        = "produccion"
    ubicacion       = null
    subscription_id = "00000000-0000-0000-0000-000000000000"
    tenant_id       = "6f454959-6f1c-4805-9f4c-d04876ef8eec"
  }

  assert {
    condition = alltrue([
      "kv-alcanzamos-prod-eus2" == data.azurerm_key_vault.boveda.name,
      data.azurerm_key_vault.boveda.resource_group_name == "rg-alcanzamos-prod-eus2",
    ])
    error_message = "Producción sigue con kv-alcanzamos-prod-eus2 en rg-alcanzamos-prod-eus2."
  }
}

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
