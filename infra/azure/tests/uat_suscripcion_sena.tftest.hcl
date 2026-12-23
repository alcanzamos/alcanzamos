# UAT en la suscripción Azure for Students del SENA, por ahora (decisión del dueño del 2026-12-22): otra suscripción, otro inquilino y otra
# región, mexicocentral (la permitida más cercana). El mismo código que producción: solo cambian los parámetros. Producción sigue en eastus2.
# Los ID son inventados: los reales van solo en los archivos de variables locales, que no se suben.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {
  override_data {
    target = data.azurerm_client_config.actual
    values = {
      tenant_id = "66666666-7777-8888-9999-aaaaaaaaaaaa"
    }
  }

  # El grupo lo crea el bootstrap en la región del ambiente; los recursos toman su ubicación.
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

# Todos los nombres de UAT llevan el sufijo de México Central, -mxc, y leen el grupo y las identidades que el bootstrap creó con ese sufijo.
run "uat_en_mexico_central_con_sus_nombres" {
  command = plan

  assert {
    condition = alltrue([
      data.azurerm_resource_group.principal.name == "rg-alcanzamos-uat-mxc",
      data.azurerm_user_assigned_identity.api.name == "id-alcanzamos-api-uat-mxc",
      data.azurerm_user_assigned_identity.web.name == "id-alcanzamos-web-uat-mxc",
      data.azurerm_user_assigned_identity.tareas.name == "id-alcanzamos-tareas-uat-mxc",
      data.azurerm_user_assigned_identity.migrador.name == "id-alcanzamos-migrador-uat-mxc",
      data.azurerm_user_assigned_identity.psql.name == "id-alcanzamos-psql-uat-mxc",
      azurerm_log_analytics_workspace.registros.name == "log-alcanzamos-uat-mxc",
      "kv-alcanzamos-uat-mxc" == azurerm_key_vault.secretos.name,
      azurerm_postgresql_flexible_server.datos.name == "psql-alcanzamos-uat-mxc",
      azurerm_virtual_network.red.name == "vnet-alcanzamos-uat-mxc",
      azurerm_private_dns_zone.postgres.name == "alcanzamos-uat-mxc.private.postgres.database.azure.com",
      azurerm_container_app_environment.entorno.name == "cae-alcanzamos-uat-mxc",
      azurerm_container_app.api.name == "ca-api-alcanzamos-uat-mxc",
      azurerm_container_app.web.name == "ca-web-alcanzamos-uat-mxc",
      azurerm_container_app_job.tareas.name == "caj-tareas-alcanzamos-uat-mxc",
      azurerm_container_app_job.migrar.name == "caj-migrar-alcanzamos-uat-mxc",
      azurerm_container_app_job.psql.name == "caj-psql-alcanzamos-uat-mxc",
      azurerm_monitor_action_group.seguridad.name == "ag-seguridad-alcanzamos-uat-mxc",
      azurerm_monitor_scheduled_query_rules_alert_v2.eventos_de_seguridad.name == "alrt-seguridad-alcanzamos-uat-mxc",
      azurerm_consumption_budget_resource_group.grupo.name == "presupuesto-alcanzamos-uat-mxc",
    ])
    error_message = "UAT en México Central usa el sufijo -uat-mxc en todos sus recursos y lee el grupo y las identidades -uat-mxc del bootstrap."
  }

  # Los recursos con región la toman del grupo, que el bootstrap creó en mexicocentral. Las alertas del registro de actividad siguen en global.
  assert {
    condition = alltrue([
      azurerm_log_analytics_workspace.registros.location == "mexicocentral",
      azurerm_key_vault.secretos.location == "mexicocentral",
      azurerm_postgresql_flexible_server.datos.location == "mexicocentral",
      azurerm_virtual_network.red.location == "mexicocentral",
      azurerm_container_app_environment.entorno.location == "mexicocentral",
      azurerm_monitor_scheduled_query_rules_alert_v2.eventos_de_seguridad.location == "mexicocentral",
      azurerm_monitor_activity_log_alert.caj_psql.location == "global",
    ])
    error_message = "Los recursos regionales de UAT van en mexicocentral, la región de su grupo."
  }

  # Límites de Azure con el sufijo nuevo: Key Vault de 3 a 24 caracteres; apps y trabajos de Container Apps, hasta 32.
  assert {
    condition = alltrue([
      length(azurerm_key_vault.secretos.name) <= 24,
      alltrue([for n in [azurerm_container_app.api.name, azurerm_container_app.web.name, azurerm_container_app_job.tareas.name, azurerm_container_app_job.migrar.name, azurerm_container_app_job.psql.name] : length(n) <= 32]),
    ])
    error_message = "Los nombres de UAT con -mxc caben en los límites de Azure."
  }
}

# PostgreSQL de UAT en mexicocentral: sin zona (list-skus no informa zonas allí) y sin respaldo georredundante (México Central no tiene
# región pareada). B1ms y PostgreSQL 18, como producción.
run "uat_en_mexico_sin_zona_ni_respaldo_georredundante" {
  command = plan

  assert {
    condition = alltrue([
      azurerm_postgresql_flexible_server.datos.zone == null,
      azurerm_postgresql_flexible_server.datos.geo_redundant_backup_enabled == false,
      azurerm_postgresql_flexible_server.datos.sku_name == "B_Standard_B1ms",
      azurerm_postgresql_flexible_server.datos.version == "18",
      azurerm_postgresql_flexible_server.datos.storage_mb == 32768,
    ])
    error_message = "PostgreSQL de UAT en mexicocentral va sin zona, sin respaldo georredundante, B1ms, versión 18 y 32 GiB."
  }
}

# El Key Vault y la autenticación de Entra de PostgreSQL usan el inquilino de la suscripción en la que entra el proveedor, nunca uno fijo.
run "uat_usa_el_inquilino_de_su_suscripcion" {
  command = plan

  assert {
    condition = alltrue([
      "66666666-7777-8888-9999-aaaaaaaaaaaa" == azurerm_key_vault.secretos.tenant_id,
      azurerm_postgresql_flexible_server.datos.authentication[0].tenant_id == "66666666-7777-8888-9999-aaaaaaaaaaaa",
      alltrue([for a in values(azurerm_postgresql_flexible_server_active_directory_administrator.admin) : a.tenant_id == "66666666-7777-8888-9999-aaaaaaaaaaaa"]),
    ])
    error_message = "El Key Vault y los administradores de Entra de PostgreSQL de UAT son del inquilino de su suscripción."
  }

  assert {
    condition = alltrue([
      can(regex("subscription_id\\s*=\\s*var\\.subscription_id", file("${path.module}/versiones.tf"))),
      can(regex("tenant_id\\s*=\\s*var\\.tenant_id", file("${path.module}/versiones.tf"))),
    ])
    error_message = "El proveedor entra con la suscripción y el inquilino de las variables del ambiente."
  }
}

# Cada pieza entra a PostgreSQL con el nombre de su identidad de UAT en México Central.
run "uat_pguser_y_roles_con_el_sufijo_de_mexico" {
  command = plan

  assert {
    condition = alltrue([
      [for e in azurerm_container_app.api.template[0].container[0].env : e.value if e.name == "PGUSER"] == ["id-alcanzamos-api-uat-mxc"],
      [for e in azurerm_container_app_job.tareas.template[0].container[0].env : e.value if e.name == "PGUSER"] == ["id-alcanzamos-tareas-uat-mxc"],
      [for e in azurerm_container_app_job.migrar.template[0].container[0].env : e.value if e.name == "PGUSER"] == ["id-alcanzamos-migrador-uat-mxc"],
      [for e in azurerm_container_app_job.psql.template[0].container[0].env : e.value if e.name == "PGUSER"] == ["id-alcanzamos-psql-uat-mxc"],
      azurerm_postgresql_flexible_server_active_directory_administrator.admin["migrador"].principal_name == "id-alcanzamos-migrador-uat-mxc",
      azurerm_postgresql_flexible_server_active_directory_administrator.admin["psql"].principal_name == "id-alcanzamos-psql-uat-mxc",
    ])
    error_message = "PGUSER y los administradores de Entra de UAT usan los nombres -uat-mxc."
  }
}

# Producción no cambia: sin ubicacion sigue en eastus2, con sus nombres -prod-eus2 y su respaldo georredundante.
run "produccion_sigue_en_east_us_2" {
  command = plan

  variables {
    ambiente          = "produccion"
    ubicacion         = null
    tenant_id         = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff"
    subscription_id   = "00000000-0000-0000-0000-000000000000"
    dominio_de_correo = "avisos.alcanzamos.co"
    postgres_zona     = "1"
  }

  assert {
    condition = alltrue([
      data.azurerm_resource_group.principal.name == "rg-alcanzamos-prod-eus2",
      azurerm_postgresql_flexible_server.datos.name == "psql-alcanzamos-prod-eus2",
      "kv-alcanzamos-prod-eus2" == azurerm_key_vault.secretos.name,
      azurerm_postgresql_flexible_server.datos.geo_redundant_backup_enabled == true,
      azurerm_postgresql_flexible_server.datos.zone == "1",
    ])
    error_message = "Producción sigue en eastus2 con sus nombres aprobados, su zona y su respaldo georredundante."
  }
}

# Producción solo va en East US 2 (D-208): México Central no tiene respaldo georredundante.
run "produccion_en_mexico_central_se_rechaza" {
  command = plan

  variables {
    ambiente          = "produccion"
    dominio_de_correo = "avisos.alcanzamos.co"
    postgres_zona     = "1"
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

# El inquilino es un GUID: el proveedor no acepta el nombre de dominio.
run "inquilino_por_nombre_se_rechaza" {
  command = plan

  variables {
    tenant_id = "soy.sena.edu.co"
  }

  expect_failures = [var.tenant_id]
}

# Los ejemplos traen marcadores, nunca los ID reales: esos van solo en los .tfvars locales, que no se suben. El de UAT trae la región del
# SENA; el de producción no nombra México Central. En los ejemplos y el README, el único GUID que puede aparecer es el de ceros.
run "los_ejemplos_traen_marcadores_y_no_ids_reales" {
  command = plan

  assert {
    condition = alltrue([
      can(regex("(?m)^ubicacion\\s*=\\s*\"mexicocentral\"\\s*$", file("${path.module}/uat.tfvars.example"))),
      can(regex("(?m)^subscription_id\\s*=\\s*\"<id-de-la-suscripcion>\"\\s*$", file("${path.module}/uat.tfvars.example"))),
      can(regex("(?m)^tenant_id\\s*=\\s*\"<id-del-inquilino>\"\\s*$", file("${path.module}/uat.tfvars.example"))),
      can(regex("(?m)^tenant_id\\s*=\\s*\"<id-del-inquilino>\"\\s*$", file("${path.module}/produccion.tfvars.example"))),
      !can(regex("mexicocentral", file("${path.module}/produccion.tfvars.example"))),
    ])
    error_message = "uat.tfvars.example lleva mexicocentral y los marcadores <id-de-la-suscripcion> y <id-del-inquilino>; produccion.tfvars.example, el marcador del inquilino y nada de México Central."
  }

  assert {
    condition = alltrue(flatten([
      for f in ["uat.tfvars.example", "produccion.tfvars.example", "README.md"] : [
        for g in regexall("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", file("${path.module}/${f}")) :
        g == "00000000-0000-0000-0000-000000000000"
      ]
    ]))
    error_message = "Los ejemplos y el README de infra/azure no llevan ningún ID real de suscripción ni de inquilino: solo marcadores o el GUID de ceros."
  }
}
