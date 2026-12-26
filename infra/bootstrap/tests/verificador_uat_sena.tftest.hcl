# Pruebas de la verificación independiente del bootstrap de UAT en la suscripción Azure for Students del SENA (D-232): lo que las demás
# pruebas no fijaban. Los ID son inventados: los reales van solo en los archivos de variables locales, que no se suben.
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

variables {
  ambiente                     = "uat"
  ubicacion                    = "mexicocentral"
  subscription_id              = "11111111-2222-3333-4444-555555555555"
  tenant_id                    = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  azure_devops_organizacion_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
  # Object ID inventado del dueño: el real va solo en los archivos de variables locales.
  dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
}

# Sin el emisor y el sujeto copiados, UAT en México Central deriva los de siempre, con el nombre -uat-mxc de su conexión de servicio.
run "uat_en_mexico_deriva_emisor_y_sujeto_si_no_se_copian" {
  command = plan

  assert {
    condition = alltrue([
      azurerm_federated_identity_credential.azure_devops.issuer == "https://vstoken.dev.azure.com/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      azurerm_federated_identity_credential.azure_devops.subject == "sc://alcanzamos/alcanzamos/sc-alcanzamos-uat-mxc",
      azurerm_federated_identity_credential.azure_devops.name == "azure-devops-sc-alcanzamos-uat-mxc",
    ])
    error_message = "Sin emisor ni sujeto copiados, la credencial federada de UAT en México Central usa los derivados, con sc-alcanzamos-uat-mxc."
  }
}

# El pipeline de UAT en la suscripción del SENA no puede asignar roles: ni Owner, ni User Access Administrator, ni Role Based Access
# Control Administrator, y ninguna asignación llega a la suscripción.
run "uat_en_mexico_el_pipeline_no_puede_asignar_roles" {
  command = plan

  assert {
    condition = alltrue([
      length(azurerm_role_assignment.pipeline) == 2,
      alltrue([for a in values(azurerm_role_assignment.pipeline) : !contains(["Owner", "User Access Administrator", "Role Based Access Control Administrator"], a.role_definition_name)]),
      alltrue([for a in values(azurerm_role_assignment.pipeline) : !can(regex("^/subscriptions/[^/]+$", a.scope))]),
      alltrue([for a in values(azurerm_role_assignment.pipeline) : a.principal_type == "ServicePrincipal"]),
    ])
    error_message = "El pipeline de UAT tiene dos roles, ninguno que asigne roles y ninguno sobre la suscripción completa."
  }

  # El rol del dueño tampoco asigna roles ni llega a la suscripción: es solo sobre la cuenta del estado.
  assert {
    condition = alltrue([
      !contains(["Owner", "User Access Administrator", "Role Based Access Control Administrator"], azurerm_role_assignment.dueno_estado.role_definition_name),
      !can(regex("^/subscriptions/[^/]+$", azurerm_role_assignment.dueno_estado.scope)),
      azurerm_role_assignment.dueno_estado.principal_type == "User",
    ])
    error_message = "El rol del dueño en UAT no asigna roles y no va sobre la suscripción completa."
  }
}

# La cuenta del estado si UAT vuelve a East US 2: la de antes, sin tocar la de producción.
run "cuenta_del_estado_de_uat_en_east_us_2" {
  command = plan

  variables {
    ubicacion = "eastus2"
  }

  assert {
    condition = alltrue([
      azurerm_storage_account.estado.name == "stalcanzamostfuateus2",
      azurerm_resource_group.principal.name == "rg-alcanzamos-uat-eus2",
      azurerm_resource_group.principal.location == "eastus2",
    ])
    error_message = "Si UAT vuelve a eastus2, su estado es stalcanzamostfuateus2 y su grupo rg-alcanzamos-uat-eus2."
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
          "00000000-0000-0000-0000-000000000000", "11111111-1111-1111-1111-111111111111", "11111111-2222-3333-4444-555555555555",
          "22222222-2222-2222-2222-222222222222", "66666666-7777-8888-9999-aaaaaaaaaaaa", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "bbbbbbbb-cccc-dddd-eeee-ffffffffffff",
        ], lower(g))
      ]
    ]))
    error_message = "Un archivo de infra/bootstrap lleva un GUID que no es de los inventados: los ID reales van solo en los .tfvars locales, que no se suben."
  }

  # Los archivos de variables y el estado locales (uat.tfstate, produccion.tfstate) no se suben.
  assert {
    condition = alltrue([
      can(regex("(?m)^\\*\\.tfvars$", file("${path.module}/.gitignore"))),
      can(regex("(?m)^\\*\\.tfstate$", file("${path.module}/.gitignore"))),
      can(regex("(?m)^\\*\\.tfstate\\.\\*$", file("${path.module}/.gitignore"))),
    ])
    error_message = "El .gitignore de infra/bootstrap deja fuera *.tfvars, *.tfstate y *.tfstate.*."
  }
}
