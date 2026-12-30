# Pruebas de la verificación independiente de UAT en la suscripción Azure for Students del SENA (D-232): lo que las demás pruebas no
# fijaban. Los ID son inventados: los reales van solo en los archivos de variables locales, que no se suben.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {
  override_data {
    target = data.azurerm_client_config.actual
    values = {
      tenant_id = "66666666-7777-8888-9999-aaaaaaaaaaaa"
    }
  }

  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg"
      location = "mexicocentral"
    }
  }

  mock_data "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
      principal_id = "00000000-0000-0000-0000-000000000000"
      client_id    = "00000000-0000-0000-0000-000000000000"
    }
  }

  mock_resource "azurerm_key_vault" {
    defaults = {
      id        = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.KeyVault/vaults/kv"
      vault_uri = "https://kv.vault.azure.net/"
    }
  }

  mock_resource "azurerm_log_analytics_workspace" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.OperationalInsights/workspaces/log"
    }
  }

  mock_resource "azurerm_postgresql_flexible_server" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.DBforPostgreSQL/flexibleServers/psql"
    }
  }

  mock_resource "azurerm_container_app_environment" {
    defaults = {
      id                            = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.App/managedEnvironments/cae"
      custom_domain_verification_id = "VERIFICACION-DEL-ENTORNO"
    }
  }

  mock_resource "azurerm_virtual_network" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet"
    }
  }

  mock_resource "azurerm_subnet" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet/subnets/snet"
    }
  }

  mock_resource "azurerm_private_dns_zone" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Network/privateDnsZones/zona.postgres.database.azure.com"
    }
  }

  mock_resource "azurerm_monitor_action_group" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Insights/actionGroups/ag"
    }
  }

  mock_resource "azurerm_container_app_job" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.App/jobs/caj"
    }
  }
}

variables {
  subscription_id           = "11111111-2222-3333-4444-555555555555"
  tenant_id                 = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  ambiente                  = "uat"
  ubicacion                 = "mexicocentral"
  dominio_de_correo         = "avisos-uat.alcanzamos.co"
  imagen_api                = "ghcr.io/alcanzamos/alcanzamos-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
  imagen_web                = "ghcr.io/alcanzamos/alcanzamos-web@sha256:1111111111111111111111111111111111111111111111111111111111111111"
  imagen_psql               = "ghcr.io/alcanzamos/alcanzamos-psql@sha256:2222222222222222222222222222222222222222222222222222222222222222"
  ghcr_usuario              = "usuario-de-prueba"
  presupuesto_del_grupo_usd = 10
}

# Los tres trabajos y la alerta del tope de registros también toman la región del grupo: las demás pruebas no los miraban, y una región
# fija en cualquiera de ellos pasaba (mutación de la verificación).
run "uat_trabajos_y_alerta_del_tope_en_la_region_del_grupo" {
  command = plan

  assert {
    condition = alltrue([
      azurerm_container_app_job.tareas.location == "mexicocentral",
      azurerm_container_app_job.migrar.location == "mexicocentral",
      azurerm_container_app_job.psql.location == "mexicocentral",
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.location == "mexicocentral",
      alltrue([for a in values(azurerm_monitor_activity_log_alert.postgres_encendido) : a.location == "global"]),
    ])
    error_message = "Los trabajos y la alerta del tope de registros de UAT van en la región de su grupo; las alertas del registro de actividad, en global."
  }
}

# Ningún .tf fija una región en un recurso: location es la del grupo o «global». Así UAT no queda en eastus2 ni producción en México. La única
# excepción es el servicio de IA de UAT, en ia.tf: México Central no ofrece el modelo (D-235).
run "ningun_recurso_fija_una_region" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for f in fileset(path.module, "*.tf") : [
        for l in regexall("(?m)^\\s*location\\s*=\\s*(\\S.*?)\\s*$", file("${path.module}/${f}")) :
        contains(["data.azurerm_resource_group.principal.location", "\"global\""], l[0]) || (f == "ia.tf" && l[0] == "local.ia_ubicacion")
      ]
    ]))
    error_message = "En infra/azure, location solo es data.azurerm_resource_group.principal.location o \"global\", salvo el servicio de IA de UAT (ia.tf)."
  }
}

# El repositorio es público: ningún archivo de esta carpeta (código, pruebas, ejemplos ni README) lleva un GUID que no sea uno de los
# inventados de las pruebas. Un ID real de suscripción o de inquilino en un .tf o en una prueba pasaba las demás pruebas, que solo miran
# el README y los ejemplos. Un GUID inventado nuevo se suma a esta lista.
run "ningun_archivo_lleva_un_guid_que_no_sea_inventado" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for f in setunion(fileset(path.module, "*.tf"), fileset(path.module, "*.example"), fileset(path.module, "*.md"), fileset(path.module, "tests/*.tftest.hcl")) : [
        for g in regexall("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", file("${path.module}/${f}")) :
        contains([
          "00000000-0000-0000-0000-000000000000", "11111111-1111-1111-1111-111111111111", "11111111-2222-3333-4444-555555555555",
          "22222222-2222-2222-2222-222222222222", "33333333-3333-3333-3333-333333333333", "44444444-4444-4444-4444-444444444444",
          "55555555-5555-5555-5555-555555555555", "66666666-7777-8888-9999-aaaaaaaaaaaa", "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", "bbbbbbbb-cccc-dddd-eeee-ffffffffffff", "cccccccc-cccc-cccc-cccc-cccccccccccc",
          "dddddddd-dddd-dddd-dddd-dddddddddddd", "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
        ], lower(g))
      ]
    ]))
    error_message = "Un archivo de infra/azure lleva un GUID que no es de los inventados: los ID reales van solo en los .tfvars locales, que no se suben."
  }

  # Los archivos de variables y el estado locales no se suben; los ejemplos, sí.
  assert {
    condition = alltrue([
      can(regex("(?m)^\\*\\.tfvars$", file("${path.module}/.gitignore"))),
      can(regex("(?m)^\\*\\.tfstate$", file("${path.module}/.gitignore"))),
      can(regex("(?m)^!\\*\\.tfvars\\.example$", file("${path.module}/.gitignore"))),
    ])
    error_message = "El .gitignore de infra/azure deja fuera *.tfvars y *.tfstate, y conserva *.tfvars.example."
  }
}
