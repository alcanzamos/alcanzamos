# Pruebas de la verificación independiente del 2026-12-22 (D-231; E11-INF 2.3 bis, 2.7, 2.10, 2.12 y 2.16; D-206 (2), (4), (6) y (7)).
# Cubren lo que las pruebas de web_trabajos_y_topes no fijan: los valores de UAT del archivo de ejemplo, los ignore_changes que evitan
# recrear recursos, la forma completa de las alertas, el presupuesto con un monto distinto del de las demás pruebas, la matriz de
# identidades y lecturas de las cinco piezas, las dos fases de los dominios propios y los límites de las validaciones.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {
  override_data {
    target = data.azurerm_client_config.actual
    values = {
      tenant_id = "00000000-0000-0000-0000-000000000000"
    }
  }

  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg"
      location = "eastus2"
    }
  }

  mock_data "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
      principal_id = "00000000-0000-0000-0000-000000000000"
      client_id    = "00000000-0000-0000-0000-000000000000"
    }
  }

  mock_resource "azurerm_key_vault" {
    defaults = {
      id        = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.KeyVault/vaults/kv"
      vault_uri = "https://kv.vault.azure.net/"
    }
  }

  mock_resource "azurerm_log_analytics_workspace" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.OperationalInsights/workspaces/log"
    }
  }

  mock_resource "azurerm_postgresql_flexible_server" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.DBforPostgreSQL/flexibleServers/psql"
    }
  }

  mock_resource "azurerm_container_app_environment" {
    defaults = {
      id                            = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.App/managedEnvironments/cae"
      custom_domain_verification_id = "VERIFICACION-DEL-ENTORNO"
    }
  }

  mock_resource "azurerm_virtual_network" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet"
    }
  }

  mock_resource "azurerm_subnet" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet/subnets/snet"
    }
  }

  mock_resource "azurerm_private_dns_zone" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Network/privateDnsZones/zona.postgres.database.azure.com"
    }
  }

  mock_resource "azurerm_monitor_action_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Insights/actionGroups/ag"
    }
  }

  mock_resource "azurerm_container_app_job" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.App/jobs/caj"
    }
  }
}

# Cada identidad y cada app con su propio ID, para que las pruebas distingan una de otra.
override_data {
  target = data.azurerm_user_assigned_identity.api
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-api"
    principal_id = "11111111-1111-1111-1111-111111111111"
    client_id    = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
  }
}

override_data {
  target = data.azurerm_user_assigned_identity.web
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-web"
    principal_id = "55555555-5555-5555-5555-555555555555"
    client_id    = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee"
  }
}

override_data {
  target = data.azurerm_user_assigned_identity.psql
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-psql"
    principal_id = "33333333-3333-3333-3333-333333333333"
    client_id    = "cccccccc-cccc-cccc-cccc-cccccccccccc"
  }
}

override_resource {
  target = azurerm_container_app.api
  values = {
    id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.App/containerApps/ca-api"
  }
}

override_resource {
  target = azurerm_container_app.web
  values = {
    id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.App/containerApps/ca-web"
  }
}

override_resource {
  target = azurerm_container_app_job.psql
  values = {
    id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.App/jobs/caj-psql"
  }
}

override_data {
  target = data.azurerm_user_assigned_identity.tareas
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-tareas"
    principal_id = "22222222-2222-2222-2222-222222222222"
    client_id    = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
  }
}

override_data {
  target = data.azurerm_user_assigned_identity.migrador
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-migrador"
    principal_id = "44444444-4444-4444-4444-444444444444"
    client_id    = "dddddddd-dddd-dddd-dddd-dddddddddddd"
  }
}

variables {
  subscription_id           = "00000000-0000-0000-0000-000000000000"
  imagen_api                = "ghcr.io/alcanzamos/alcanzamos-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
  imagen_web                = "ghcr.io/alcanzamos/alcanzamos-web@sha256:1111111111111111111111111111111111111111111111111111111111111111"
  imagen_psql               = "ghcr.io/alcanzamos/alcanzamos-psql@sha256:2222222222222222222222222222222222222222222222222222222222222222"
  ghcr_usuario              = "usuario-de-prueba"
  presupuesto_del_grupo_usd = 37
}

# Los valores de UAT están en su archivo de variables y, si falta, en los valores por ambiente de ambiente.tf; el ejemplo debe traer los decididos.
run "el_ejemplo_de_uat_trae_lo_decidido_y_el_de_produccion_no_lo_pisa" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      can(regex("(?m)^registros_tope_diario_gb\\s*=\\s*0\\.2\\s*$", file("${path.module}/uat.tfvars.example"))),
      can(regex("(?m)^registros_dias_de_retencion\\s*=\\s*30\\s*$", file("${path.module}/uat.tfvars.example"))),
      can(regex("(?m)^api_replicas_minimas\\s*=\\s*0\\s*$", file("${path.module}/uat.tfvars.example"))),
      can(regex("(?m)^web_replicas_minimas\\s*=\\s*0\\s*$", file("${path.module}/uat.tfvars.example"))),
      can(regex("(?m)^secretos_dias_de_retencion\\s*=\\s*7\\s*$", file("${path.module}/uat.tfvars.example"))),
      !can(regex("(?m)^\\s*postgres_zona\\s*=", file("${path.module}/uat.tfvars.example"))),
      !can(regex("(?m)^\\s*dominios_propios\\s*=\\s*true", file("${path.module}/uat.tfvars.example"))),
    ])
    error_message = "uat.tfvars.example trae el tope de 0,2 GB, 30 días, 0 réplicas del API y de la web y 7 días del Key Vault, sin zona y sin dominios_propios = true."
  }

  assert {
    condition = alltrue([
      for v in ["registros_tope_diario_gb", "api_replicas_minimas", "web_replicas_minimas", "registros_dias_de_retencion", "secretos_dias_de_retencion"] :
      !can(regex("(?m)^\\s*${v}\\s*=", file("${path.module}/produccion.tfvars.example")))
    ])
    error_message = "produccion.tfvars.example no cambia los tamaños: usa los valores por defecto (1 GB, 90 días, 1 réplica)."
  }
}

# Sin estos ignore_changes, el plan siguiente recrea o mueve recursos: la zona que asigna Azure, el certificado que se enlaza fuera de
# OpenTofu y la fecha de inicio del presupuesto, que cambia cada mes.
run "los_ignore_changes_que_evitan_recrear" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      can(regex("ignore_changes\\s*=\\s*\\[zone\\]", file("${path.module}/datos.tf"))),
      can(regex("ignore_changes\\s*=\\s*\\[certificate_binding_type,\\s*container_app_environment_certificate_id\\]", file("${path.module}/aplicacion.tf"))),
      can(regex("ignore_changes\\s*=\\s*\\[time_period\\]", file("${path.module}/presupuesto.tf"))),
    ])
    error_message = "datos.tf ignora zone, aplicacion.tf ignora el enlace del certificado del dominio propio y presupuesto.tf ignora time_period."
  }
}

run "uat_alertas_completas_y_presupuesto_con_el_monto_que_se_pasa" {
  command = plan

  variables {
    ambiente                 = "uat"
    dominio_de_correo        = "avisos-uat.alcanzamos.co"
    registros_tope_diario_gb = 0.2
  }

  assert {
    condition = alltrue([
      alltrue([for a in azurerm_monitor_activity_log_alert.postgres_encendido : a.location == "global" && a.enabled != false]),
      length(azurerm_monitor_activity_log_alert.postgres_encendido["arranque"].criteria[0].resource_health) == 0,
      azurerm_monitor_activity_log_alert.postgres_encendido["estado"].criteria[0].operation_name == null,
      one(azurerm_monitor_activity_log_alert.postgres_encendido["estado"].criteria[0].resource_health).current == toset(["Available"]),
      one(azurerm_monitor_activity_log_alert.postgres_encendido["estado"].criteria[0].resource_health).previous == toset(["Unavailable", "Unknown"]),
    ])
    error_message = "Las dos alertas de encendido son globales y están activas; la de estado salta al pasar de no disponible o desconocido a disponible."
  }

  assert {
    condition = alltrue([
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.window_duration == "P1D",
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.evaluation_frequency == "PT1H",
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].time_aggregation_method == "Maximum",
      strcontains(azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].query, "IsBillable == true"),
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.enabled != false,
    ])
    error_message = "La alerta del tope mira lo facturable del día, en una ventana de un día y cada hora."
  }

  assert {
    condition     = azurerm_consumption_budget_resource_group.grupo.amount == 37
    error_message = "El presupuesto del grupo usa el monto que se le pasa (37), no uno fijo."
  }

  assert {
    condition = alltrue([
      length(azurerm_container_app_job.migrar.schedule_trigger_config) + length(azurerm_container_app_job.psql.schedule_trigger_config) == 0,
      length(azurerm_container_app_job.tareas.event_trigger_config) + length(azurerm_container_app_job.migrar.event_trigger_config) + length(azurerm_container_app_job.psql.event_trigger_config) == 0,
      length(azurerm_container_app.api.ingress[0].cors) == 0,
      length(azurerm_container_app.web.ingress[0].cors) == 0,
    ])
    error_message = "En UAT ningún trabajo corre solo, y la entrada de Container Apps no pone CORS: lo decide el API (D-205 (10))."
  }
}

# Cada pieza usa solo su identidad, lee solo lo suyo (siempre por referencia al Key Vault) y no recibe nada reservado por valor.
run "matriz_de_identidades_y_lecturas" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      for p in [
        { r = azurerm_container_app.api, i = data.azurerm_user_assigned_identity.api.id, s = ["correo-contrasena", "ghcr-lectura"], e = ["CORREO_CONTRASENA"] },
        { r = azurerm_container_app.web, i = data.azurerm_user_assigned_identity.web.id, s = ["ghcr-lectura"], e = [] },
        { r = azurerm_container_app_job.tareas, i = data.azurerm_user_assigned_identity.tareas.id, s = ["correo-contrasena", "ghcr-lectura"], e = ["CORREO_CONTRASENA"] },
        { r = azurerm_container_app_job.migrar, i = data.azurerm_user_assigned_identity.migrador.id, s = ["ghcr-lectura"], e = [] },
        { r = azurerm_container_app_job.psql, i = data.azurerm_user_assigned_identity.psql.id, s = ["ghcr-lectura"], e = [] },
        ] : alltrue([
          p.r.identity[0].type == "UserAssigned",
          p.r.identity[0].identity_ids == toset([p.i]),
          join(",", sort([for x in p.r.secret : x.name])) == join(",", p.s),
          alltrue([for x in p.r.secret : x.identity == p.i && x.value == null && startswith(x.key_vault_secret_id, azurerm_key_vault.secretos.vault_uri)]),
          join(",", sort([for x in p.r.template[0].container[0].env : x.name if x.secret_name != null])) == join(",", p.e),
          alltrue([for x in p.r.template[0].container[0].env : x.value == null if x.secret_name != null]),
          length([for x in p.r.template[0].container[0].env : x if x.secret_name == null && can(regex("(?i)PASSWORD|CONTRASENA|TOKEN|SECRET|PGPASS|_KEY|CLAVE|BASE_DE_DATOS_URL", x.name))]) == 0,
          length(p.r.registry) == 1,
          one(p.r.registry).password_secret_name == "ghcr-lectura",
          one(p.r.registry).identity == null || one(p.r.registry).identity == "",
      ])
    ])
    error_message = "Alguna pieza usa una identidad ajena, lee de más, recibe un valor reservado o trae una variable con nombre reservado."
  }

  assert {
    condition     = length(distinct([data.azurerm_user_assigned_identity.api.id, data.azurerm_user_assigned_identity.web.id, data.azurerm_user_assigned_identity.tareas.id, data.azurerm_user_assigned_identity.migrador.id, data.azurerm_user_assigned_identity.psql.id])) == 5
    error_message = "El simulacro tiene que dar cinco identidades distintas."
  }
}

# Las dos fases del README: primero sin dominios y con los registros para Cloudflare; después, con dominios_propios, se suman los dos
# dominios y sus certificados, sin certificado propio (el administrado se enlaza fuera de OpenTofu).
run "fase_1_sin_dominios" {
  command = apply

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      [for r in output.registros_dns : "${r.tipo} ${r.nombre}"] == ["CNAME api-uat", "TXT asuid.api-uat", "CNAME app-uat", "TXT asuid.app-uat"],
      output.id_de_postgres == azurerm_postgresql_flexible_server.datos.id,
      length(azurerm_container_app_custom_domain.propio) == 0,
    ])
    error_message = "Fase 1: cuatro registros, el ID exacto de PostgreSQL y ningún dominio enlazado."
  }
}

run "fase_2_con_dominios" {
  command = apply

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    dominios_propios  = true
  }

  assert {
    condition = alltrue([
      { for k, d in azurerm_container_app_custom_domain.propio : k => d.name } == { api = "api-uat.alcanzamos.co", web = "app-uat.alcanzamos.co" },
      alltrue([for d in azurerm_container_app_custom_domain.propio : d.certificate_binding_type == null && d.container_app_environment_certificate_id == null]),
      { for k, c in azurerm_container_app_environment_managed_certificate.propio : k => "${c.name}|${c.subject_name}|${c.domain_control_validation}" } == {
        api = "cert-api-alcanzamos-uat-eus2|api-uat.alcanzamos.co|CNAME"
        web = "cert-web-alcanzamos-uat-eus2|app-uat.alcanzamos.co|CNAME"
      },
    ])
    error_message = "Fase 2: app-uat en ca-web y api-uat en ca-api, sin certificado propio, cada uno con su certificado administrado por CNAME."
  }
}

run "registros_dns_de_produccion" {
  command = plan

  variables {
    ambiente          = "produccion"
    postgres_zona     = "1"
    dominio_de_correo = "avisos.alcanzamos.co"
  }

  assert {
    condition     = [for r in output.registros_dns : "${r.tipo} ${r.nombre}"] == ["CNAME api", "TXT asuid.api", "CNAME app", "TXT asuid.app"]
    error_message = "Producción: CNAME y TXT asuid de app y de api."
  }
}

# --- Límites de las validaciones ---------------------------------------------------------------------------------------------------

run "rechaza_una_zona_vacia" {
  command = plan

  variables {
    ambiente          = "produccion"
    dominio_de_correo = "avisos.alcanzamos.co"
    postgres_zona     = ""
  }

  expect_failures = [var.postgres_zona]
}

run "rechaza_la_zona_0" {
  command = plan

  variables {
    ambiente          = "produccion"
    dominio_de_correo = "avisos.alcanzamos.co"
    postgres_zona     = "0"
  }

  expect_failures = [var.postgres_zona]
}

run "rechaza_un_tope_de_0" {
  command = plan

  variables {
    ambiente                 = "uat"
    dominio_de_correo        = "avisos-uat.alcanzamos.co"
    registros_tope_diario_gb = 0
  }

  expect_failures = [var.registros_tope_diario_gb]
}

run "rechaza_un_presupuesto_negativo" {
  command = plan

  variables {
    ambiente                  = "uat"
    dominio_de_correo         = "avisos-uat.alcanzamos.co"
    presupuesto_del_grupo_usd = -5
  }

  expect_failures = [var.presupuesto_del_grupo_usd]
}

run "rechaza_la_web_con_el_prefijo_del_api" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    dominio_de_la_web = "api-uat.alcanzamos.co"
  }

  expect_failures = [var.dominio_de_la_web]
}

run "rechaza_el_api_de_produccion_en_uat" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    dominio_del_api   = "api.alcanzamos.co"
  }

  expect_failures = [var.dominio_del_api]
}

run "rechaza_la_web_de_uat_en_produccion" {
  command = plan

  variables {
    ambiente          = "produccion"
    postgres_zona     = "1"
    dominio_de_correo = "avisos.alcanzamos.co"
    dominio_de_la_web = "app-uat.alcanzamos.co"
  }

  expect_failures = [var.dominio_de_la_web]
}

run "rechaza_el_digest_de_la_web_en_mayusculas" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    imagen_web        = "ghcr.io/alcanzamos/alcanzamos-web@sha256:ABABABABABABABABABABABABABABABABABABABABABABABABABABABABABABABAB"
  }

  expect_failures = [var.imagen_web]
}

run "rechaza_la_privacidad_en_mayusculas" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    correo_privacidad = "Privacidad@alcanzamos.co"
  }

  expect_failures = [var.correo_privacidad]
}

run "rechaza_replicas_negativas_de_la_web" {
  command = plan

  variables {
    ambiente             = "uat"
    dominio_de_correo    = "avisos-uat.alcanzamos.co"
    web_replicas_minimas = -1
  }

  expect_failures = [var.web_replicas_minimas]
}
