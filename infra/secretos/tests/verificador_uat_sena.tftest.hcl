# Pruebas de la verificación independiente de infra/secretos para UAT en la suscripción Azure for Students del SENA (D-232).
# Los ID son inventados: los reales van solo en los archivos de variables locales, que no se suben.
#   tofu init -backend=false && tofu test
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
}

variables {
  ambiente        = "uat"
  ubicacion       = "mexicocentral"
  subscription_id = "11111111-2222-3333-4444-555555555555"
  tenant_id       = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  dueno_object_id = "12345678-1234-1234-1234-123456789abc"
}

# En UAT del SENA, los roles son los mismos que en producción: lectura dentro del Key Vault, nunca sobre el Key Vault completo, y la
# carga del dueño sobre su Key Vault.
run "uat_en_mexico_solo_lectura_por_secreto_y_carga_del_dueno" {
  command = plan

  assert {
    condition = alltrue([
      length(azurerm_role_assignment.lectura) == 7,
      alltrue([for a in values(azurerm_role_assignment.lectura) : a.role_definition_name == "Key Vault Secrets User"]),
      alltrue([for a in values(azurerm_role_assignment.lectura) : startswith(a.scope, "${data.azurerm_key_vault.boveda.id}/") && a.scope != data.azurerm_key_vault.boveda.id]),
      azurerm_role_assignment.carga_del_dueno.role_definition_name == "Key Vault Secrets Officer",
      azurerm_role_assignment.carga_del_dueno.scope == data.azurerm_key_vault.boveda.id,
      azurerm_role_assignment.carga_del_dueno.principal_id == "12345678-1234-1234-1234-123456789abc",
    ])
    error_message = "UAT en México Central: siete lecturas, cada una dentro del Key Vault y no sobre él, y la carga del dueño sobre el Key Vault."
  }
}

# El repositorio es público: ningún archivo de esta carpeta lleva un GUID que no sea uno de los inventados de las pruebas. Las demás
# pruebas solo miran el README. Un GUID inventado nuevo se suma a esta lista.
run "ningun_archivo_lleva_un_guid_que_no_sea_inventado" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for f in setunion(fileset(path.module, "*.tf"), fileset(path.module, "*.md"), fileset(path.module, "tests/*.tftest.hcl")) : [
        for g in regexall("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", file("${path.module}/${f}")) :
        contains([
          "00000000-0000-0000-0000-000000000000", "11111111-2222-3333-4444-555555555555", "12345678-1234-1234-1234-123456789abc",
          "66666666-7777-8888-9999-aaaaaaaaaaaa", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "abcdef12-3456-7890-abcd-ef1234567890",
          "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "bbbbbbbb-cccc-dddd-eeee-ffffffffffff", "cccccccc-cccc-cccc-cccc-cccccccccccc",
          "dddddddd-dddd-dddd-dddd-dddddddddddd", "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
        ], lower(g))
      ]
    ]))
    error_message = "Un archivo de infra/secretos lleva un GUID que no es de los inventados: los ID reales van solo en los .tfvars locales, que no se suben."
  }

  assert {
    condition = alltrue([
      can(regex("(?m)^\\*\\.tfvars$", file("${path.module}/.gitignore"))),
      can(regex("(?m)^\\*\\.tfstate$", file("${path.module}/.gitignore"))),
    ])
    error_message = "El .gitignore de infra/secretos deja fuera *.tfvars y *.tfstate."
  }
}
