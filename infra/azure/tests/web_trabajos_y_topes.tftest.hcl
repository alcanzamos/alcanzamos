# La web, caj-psql, las tareas por ambiente, los topes y las alertas (E11-INF 2.3 bis, 2.7, 2.10, 2.12 y 2.16; D-206; decisiones del dueño del
# 2026-12-22): ca-web con su identidad y su imagen por digest; caj-psql con su identidad y su alerta; CORREO_PRIVACIDAD y URL_PUBLICA en el
# API y las tareas; caj-tareas con cron solo en producción; PostgreSQL sin zona en UAT y con alerta de encendido; tope diario de Log
# Analytics con alerta al 80 %; dominios propios con certificado administrado; presupuesto del grupo. Corre sin credenciales ni Azure: el
# proveedor es un simulacro.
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

variables {
  subscription_id           = "00000000-0000-0000-0000-000000000000"
  imagen_api                = "ghcr.io/alcanzamos/alcanzamos-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
  imagen_web                = "ghcr.io/alcanzamos/alcanzamos-web@sha256:1111111111111111111111111111111111111111111111111111111111111111"
  imagen_psql               = "ghcr.io/alcanzamos/alcanzamos-psql@sha256:2222222222222222222222222222222222222222222222222222222222222222"
  ghcr_usuario              = "usuario-de-prueba"
  presupuesto_del_grupo_usd = 10
}

# --- ca-web ---------------------------------------------------------------------------------------------------------------------------

run "ca_web_en_produccion_con_su_identidad_su_imagen_y_api_url" {
  command = plan

  variables {
    ambiente          = "produccion"
    postgres_zona     = "1"
    dominio_de_correo = "avisos.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      azurerm_container_app.web.name == "ca-web-alcanzamos-prod-eus2",
      azurerm_container_app.web.workload_profile_name == "Consumption",
      azurerm_container_app.web.identity[0].identity_ids == toset([data.azurerm_user_assigned_identity.web.id]),
      azurerm_container_app.web.template[0].container[0].image == var.imagen_web,
      azurerm_container_app.web.template[0].container[0].cpu == 0.25,
      azurerm_container_app.web.template[0].container[0].memory == "0.5Gi",
      azurerm_container_app.web.template[0].min_replicas == 1,
      azurerm_container_app.web.template[0].max_replicas == 1,
      azurerm_container_app.web.tags == tomap({ proyecto = "alcanzamos", ambiente = "produccion", origen = "opentofu" }),
    ])
    error_message = "ca-web va en producción con su nombre, su identidad, la imagen de la web, 0,25 vCPU y 0,5 GiB y 1 réplica mínima (D-206 (2))."
  }

  # Solo lee ghcr-lectura, con su propia identidad (D-206 (7)): nada del correo ni de la base.
  assert {
    condition = alltrue([
      length(azurerm_container_app.web.secret) == 1,
      one(azurerm_container_app.web.secret).name == "ghcr-lectura",
      one(azurerm_container_app.web.secret).key_vault_secret_id == "${azurerm_key_vault.secretos.vault_uri}secrets/ghcr-lectura",
      one(azurerm_container_app.web.secret).identity == data.azurerm_user_assigned_identity.web.id,
      one(azurerm_container_app.web.secret).value == null,
      length(azurerm_container_app.web.registry) == 1,
      one(azurerm_container_app.web.registry).server == "ghcr.io",
      one(azurerm_container_app.web.registry).password_secret_name == "ghcr-lectura",
    ])
    error_message = "ca-web tiene un solo secreto, ghcr-lectura, como referencia al Key Vault y con la identidad de la web."
  }

  assert {
    condition = alltrue([
      [for e in azurerm_container_app.web.template[0].container[0].env : e.name] == ["API_URL"],
      [for e in azurerm_container_app.web.template[0].container[0].env : e.value] == ["https://api.alcanzamos.co"],
      length([for e in azurerm_container_app.web.template[0].container[0].env : e if e.secret_name != null]) == 0,
    ])
    error_message = "ca-web recibe solo API_URL = https://api.alcanzamos.co: ni PERMITIR_API_LOCAL ni variables por secreto."
  }

  assert {
    condition = alltrue([
      azurerm_container_app.web.ingress[0].external_enabled == true,
      azurerm_container_app.web.ingress[0].target_port == 8080,
      azurerm_container_app.web.ingress[0].allow_insecure_connections == false,
      one(azurerm_container_app.web.template[0].container[0].startup_probe).path == "/salud",
      one(azurerm_container_app.web.template[0].container[0].startup_probe).port == 8080,
      one(azurerm_container_app.web.template[0].container[0].liveness_probe).path == "/salud",
      one(azurerm_container_app.web.template[0].container[0].liveness_probe).port == 8080,
      one(azurerm_container_app.web.template[0].container[0].readiness_probe).path == "/salud",
      one(azurerm_container_app.web.template[0].container[0].readiness_probe).transport == "HTTP",
    ])
    error_message = "ca-web tiene entrada externa al puerto 8080, sin HTTP inseguro, y sus sondas de arranque, vida y listo en /salud."
  }
}

run "ca_web_en_uat_escala_a_cero_y_apunta_al_api_de_uat" {
  command = plan

  variables {
    ambiente             = "uat"
    dominio_de_correo    = "avisos-uat.alcanzamos.co"
    web_replicas_minimas = 0
  }

  assert {
    condition = alltrue([
      azurerm_container_app.web.name == "ca-web-alcanzamos-uat-eus2",
      azurerm_container_app.web.template[0].min_replicas == 0,
      [for e in azurerm_container_app.web.template[0].container[0].env : e.value if e.name == "API_URL"] == ["https://api-uat.alcanzamos.co"],
      length(azurerm_container_app.web.name) <= 32,
    ])
    error_message = "ca-web de UAT se llama ca-web-alcanzamos-uat-eus2, escala a 0 y su API_URL es https://api-uat.alcanzamos.co."
  }
}

run "rechaza_la_web_con_etiqueta" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    imagen_web        = "ghcr.io/alcanzamos/alcanzamos-web:v0.1.0"
  }

  expect_failures = [var.imagen_web]
}

run "rechaza_la_imagen_del_api_como_web" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    imagen_web        = "ghcr.io/alcanzamos/alcanzamos-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
  }

  expect_failures = [var.imagen_web]
}

run "rechaza_replicas_de_la_web_fuera_de_rango" {
  command = plan

  variables {
    ambiente             = "uat"
    dominio_de_correo    = "avisos-uat.alcanzamos.co"
    web_replicas_minimas = 2
  }

  expect_failures = [var.web_replicas_minimas]
}

# --- caj-psql ---------------------------------------------------------------------------------------------------------------------------

run "caj_psql_con_su_identidad_su_imagen_y_sin_correo" {
  command = plan

  variables {
    ambiente          = "produccion"
    postgres_zona     = "1"
    dominio_de_correo = "avisos.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      azurerm_container_app_job.psql.name == "caj-psql-alcanzamos-prod-eus2",
      length(azurerm_container_app_job.psql.schedule_trigger_config) == 0,
      length(azurerm_container_app_job.psql.manual_trigger_config) == 1,
      azurerm_container_app_job.psql.replica_retry_limit == 0,
      azurerm_container_app_job.psql.identity[0].identity_ids == toset([data.azurerm_user_assigned_identity.psql.id]),
      azurerm_container_app_job.psql.template[0].container[0].image == var.imagen_psql,
      azurerm_container_app_job.psql.template[0].container[0].command == tolist(["psql"]),
      azurerm_container_app_job.psql.template[0].container[0].args == tolist(["--version"]),
      azurerm_container_app_job.psql.tags["ambiente"] == "produccion",
    ])
    error_message = "caj-psql es manual, sin reintentos, con solo la identidad de caj-psql, la imagen alcanzamos-psql y, sin argumentos, solo psql --version."
  }

  assert {
    condition = alltrue([
      length(azurerm_container_app_job.psql.secret) == 1,
      one(azurerm_container_app_job.psql.secret).name == "ghcr-lectura",
      one(azurerm_container_app_job.psql.secret).identity == data.azurerm_user_assigned_identity.psql.id,
      one(azurerm_container_app_job.psql.secret).value == null,
      one(azurerm_container_app_job.psql.registry).server == "ghcr.io",
    ])
    error_message = "caj-psql solo lee ghcr-lectura, con su propia identidad, para bajar su imagen."
  }

  # Entra como administrador de Entra con su identidad y pide su token adentro: ni una contraseña, ni un token, ni nada del correo.
  assert {
    condition = alltrue([
      { for e in azurerm_container_app_job.psql.template[0].container[0].env : e.name => e.value } == {
        PGHOST          = azurerm_postgresql_flexible_server.datos.fqdn
        PGDATABASE      = "alcanzamos"
        PGUSER          = "id-alcanzamos-psql-prod-eus2"
        PGSSLMODE       = "verify-full"
        AZURE_CLIENT_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc"
      },
      length([for e in azurerm_container_app_job.psql.template[0].container[0].env : e if e.secret_name != null]) == 0,
    ])
    error_message = "caj-psql recibe PGHOST, PGDATABASE, PGUSER (su identidad), PGSSLMODE = verify-full y AZURE_CLIENT_ID, y nada más."
  }

  # Cada arranque avisa al dueño (E11-INF 2.3 bis).
  assert {
    condition = alltrue([
      azurerm_monitor_activity_log_alert.caj_psql.scopes == toset([azurerm_container_app_job.psql.id]),
      azurerm_monitor_activity_log_alert.caj_psql.location == "global",
      azurerm_monitor_activity_log_alert.caj_psql.criteria[0].category == "Administrative",
      azurerm_monitor_activity_log_alert.caj_psql.criteria[0].operation_name == "Microsoft.App/jobs/start/action",
      [for a in azurerm_monitor_activity_log_alert.caj_psql.action : a.action_group_id] == [azurerm_monitor_action_group.seguridad.id],
    ])
    error_message = "La alerta del registro de actividad avisa al grupo del dueño en cada arranque de caj-psql."
  }
}

run "caj_psql_tambien_en_uat_con_su_alerta" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      azurerm_container_app_job.psql.name == "caj-psql-alcanzamos-uat-eus2",
      [for e in azurerm_container_app_job.psql.template[0].container[0].env : e.value if e.name == "PGUSER"] == ["id-alcanzamos-psql-uat-eus2"],
      azurerm_monitor_activity_log_alert.caj_psql.criteria[0].operation_name == "Microsoft.App/jobs/start/action",
    ])
    error_message = "UAT tiene su caj-psql, con su identidad de UAT y su alerta."
  }
}

run "rechaza_la_imagen_de_docker_hub_para_caj_psql" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    imagen_psql       = "postgres:18"
  }

  expect_failures = [var.imagen_psql]
}

run "rechaza_caj_psql_con_etiqueta" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    imagen_psql       = "ghcr.io/alcanzamos/alcanzamos-psql:18"
  }

  expect_failures = [var.imagen_psql]
}

# --- Variables del API y de las tareas ----------------------------------------------------------------------------------------------------

run "api_y_tareas_reciben_privacidad_y_url_publica_en_produccion" {
  command = plan

  variables {
    ambiente          = "produccion"
    postgres_zona     = "1"
    dominio_de_correo = "avisos.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      for env in [azurerm_container_app.api.template[0].container[0].env, azurerm_container_app_job.tareas.template[0].container[0].env] : alltrue([
        [for e in env : e.value if e.name == "CORREO_PRIVACIDAD"] == ["privacidad@alcanzamos.co"],
        [for e in env : e.value if e.name == "URL_PUBLICA"] == ["https://app.alcanzamos.co"],
      ])
    ])
    error_message = "ca-api y caj-tareas de producción reciben CORREO_PRIVACIDAD = privacidad@alcanzamos.co y URL_PUBLICA = https://app.alcanzamos.co."
  }

  # Las tareas corren cada 15 minutos solo en producción.
  assert {
    condition = alltrue([
      [for c in azurerm_container_app_job.tareas.schedule_trigger_config : c.cron_expression] == ["*/15 * * * *"],
      length(azurerm_container_app_job.tareas.manual_trigger_config) == 0,
    ])
    error_message = "caj-tareas de producción corre cada 15 minutos y no es manual."
  }
}

run "api_y_tareas_de_uat_apuntan_a_la_web_de_uat_y_las_tareas_son_manuales" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    correo_privacidad = "privacidad@ejemplo.test"
  }

  assert {
    condition = alltrue([
      for env in [azurerm_container_app.api.template[0].container[0].env, azurerm_container_app_job.tareas.template[0].container[0].env] : alltrue([
        [for e in env : e.value if e.name == "CORREO_PRIVACIDAD"] == ["privacidad@ejemplo.test"],
        [for e in env : e.value if e.name == "URL_PUBLICA"] == ["https://app-uat.alcanzamos.co"],
      ])
    ])
    error_message = "En UAT, URL_PUBLICA es https://app-uat.alcanzamos.co y CORREO_PRIVACIDAD sale de correo_privacidad."
  }

  assert {
    condition = alltrue([
      length(azurerm_container_app_job.tareas.schedule_trigger_config) == 0,
      length(azurerm_container_app_job.tareas.manual_trigger_config) == 1,
      one(azurerm_container_app_job.tareas.manual_trigger_config).parallelism == 1,
    ])
    error_message = "caj-tareas de UAT no tiene cron: se corre solo a mano."
  }
}

run "rechaza_una_direccion_de_privacidad_invalida" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    correo_privacidad = "privacidad"
  }

  expect_failures = [var.correo_privacidad]
}

# --- PostgreSQL: zona y encendido en UAT ---------------------------------------------------------------------------------------------

run "uat_va_sin_zona_y_avisa_si_postgres_se_enciende" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition     = azurerm_postgresql_flexible_server.datos.zone == null
    error_message = "PostgreSQL de UAT va sin zona."
  }

  assert {
    condition = alltrue([
      toset(keys(azurerm_monitor_activity_log_alert.postgres_encendido)) == toset(["arranque", "estado"]),
      alltrue([for a in azurerm_monitor_activity_log_alert.postgres_encendido : a.scopes == toset([azurerm_postgresql_flexible_server.datos.id])]),
      alltrue([for a in azurerm_monitor_activity_log_alert.postgres_encendido : [for x in a.action : x.action_group_id] == [azurerm_monitor_action_group.seguridad.id]]),
      azurerm_monitor_activity_log_alert.postgres_encendido["arranque"].criteria[0].category == "Administrative",
      azurerm_monitor_activity_log_alert.postgres_encendido["arranque"].criteria[0].operation_name == "Microsoft.DBforPostgreSQL/flexibleServers/start/action",
      azurerm_monitor_activity_log_alert.postgres_encendido["arranque"].criteria[0].status == "Succeeded",
      azurerm_monitor_activity_log_alert.postgres_encendido["estado"].criteria[0].status == null,
      azurerm_monitor_activity_log_alert.postgres_encendido["estado"].criteria[0].category == "ResourceHealth",
      one(azurerm_monitor_activity_log_alert.postgres_encendido["estado"].criteria[0].resource_health).current == toset(["Available"]),
    ])
    error_message = "UAT avisa al dueño si alguien enciende PostgreSQL (registro de actividad, un aviso por arranque: solo el evento Succeeded) y si se enciende de cualquier forma, también la automática (estado del recurso)."
  }
}

run "produccion_va_sin_alerta_de_encendido_y_con_la_zona_que_se_le_pase" {
  command = plan

  variables {
    ambiente          = "produccion"
    dominio_de_correo = "avisos.alcanzamos.co"
    postgres_zona     = "2"
  }

  assert {
    condition = alltrue([
      azurerm_postgresql_flexible_server.datos.zone == "2",
      length(azurerm_monitor_activity_log_alert.postgres_encendido) == 0,
      !can(regex("zone\\s*=\\s*\"", file("${path.module}/datos.tf"))),
    ])
    error_message = "Producción usa la zona que le pasa el dueño, que no queda fija en el código, y no lleva la alerta de encendido de UAT."
  }
}

# La zona se fija al crear el servidor y datos.tf ignora sus cambios: si producción se creara sin ella, no se podría corregir después.
run "produccion_exige_su_zona" {
  command = plan

  variables {
    ambiente          = "produccion"
    dominio_de_correo = "avisos.alcanzamos.co"
  }

  expect_failures = [var.postgres_zona]
}

run "rechaza_una_zona_en_uat" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    postgres_zona     = "1"
  }

  expect_failures = [var.postgres_zona]
}

run "rechaza_una_zona_que_no_existe" {
  command = plan

  variables {
    ambiente          = "produccion"
    dominio_de_correo = "avisos.alcanzamos.co"
    postgres_zona     = "4"
  }

  expect_failures = [var.postgres_zona]
}

# --- Tope de Log Analytics ---------------------------------------------------------------------------------------------------------------

run "produccion_tope_de_1_gb_con_alerta_al_80" {
  command = plan

  variables {
    ambiente          = "produccion"
    postgres_zona     = "1"
    dominio_de_correo = "avisos.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      azurerm_log_analytics_workspace.registros.daily_quota_gb == 1,
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].threshold == 0.8,
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].operator == "GreaterThanOrEqual",
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].metric_measure_column == "gb",
      strcontains(azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].query, "Usage"),
      strcontains(azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].query, "TimeGenerated > ago(24h)"),
      !strcontains(azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].query, "startofday"),
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.scopes == tolist([azurerm_log_analytics_workspace.registros.id]),
      azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.action[0].action_groups == tolist([azurerm_monitor_action_group.seguridad.id]),
    ])
    error_message = "Producción tiene un tope diario de 1 GB y la alerta salta con la ingesta de las últimas 24 horas al 80 % (0,8 GB), no con la del día en UTC."
  }
}

run "uat_tope_de_0_2_gb_con_alerta_al_80" {
  command = plan

  variables {
    ambiente                 = "uat"
    dominio_de_correo        = "avisos-uat.alcanzamos.co"
    registros_tope_diario_gb = 0.2
  }

  assert {
    condition = alltrue([
      azurerm_log_analytics_workspace.registros.daily_quota_gb == 0.2,
      abs(azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].threshold - 0.16) < 0.000001,
    ])
    error_message = "UAT tiene un tope diario de 0,2 GB y la alerta salta a 0,16 GB."
  }
}

# Si falta el archivo de variables de UAT, UAT no hereda los valores de producción (1 GB, 1 réplica, 90 días).
run "uat_sin_su_archivo_de_variables_no_hereda_produccion" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      azurerm_log_analytics_workspace.registros.daily_quota_gb == 0.2,
      abs(azurerm_monitor_scheduled_query_rules_alert_v2.tope_de_registros.criteria[0].threshold - 0.16) < 0.000001,
      azurerm_log_analytics_workspace.registros.retention_in_days == 30,
      azurerm_key_vault.secretos.soft_delete_retention_days == 7,
      azurerm_container_app.api.template[0].min_replicas == 0,
      azurerm_container_app.web.template[0].min_replicas == 0,
    ])
    error_message = "Sin valores, UAT usa los suyos: tope de 0,2 GB (alerta a 0,16), 30 días de registros, 7 del Key Vault y 0 réplicas del API y de la web."
  }
}

run "uat_acepta_un_tope_menor" {
  command = plan

  variables {
    ambiente                 = "uat"
    dominio_de_correo        = "avisos-uat.alcanzamos.co"
    registros_tope_diario_gb = 0.1
  }

  assert {
    condition     = azurerm_log_analytics_workspace.registros.daily_quota_gb == 0.1
    error_message = "UAT acepta un tope menor que 0,2 GB."
  }
}

run "rechaza_en_uat_un_tope_mayor_que_0_2" {
  command = plan

  variables {
    ambiente                 = "uat"
    dominio_de_correo        = "avisos-uat.alcanzamos.co"
    registros_tope_diario_gb = 0.3
  }

  expect_failures = [var.registros_tope_diario_gb]
}

run "rechaza_en_uat_el_tope_de_produccion" {
  command = plan

  variables {
    ambiente                 = "uat"
    dominio_de_correo        = "avisos-uat.alcanzamos.co"
    registros_tope_diario_gb = 1
  }

  expect_failures = [var.registros_tope_diario_gb]
}

run "rechaza_un_tope_sin_limite" {
  command = plan

  variables {
    ambiente                 = "uat"
    dominio_de_correo        = "avisos-uat.alcanzamos.co"
    registros_tope_diario_gb = -1
  }

  expect_failures = [var.registros_tope_diario_gb]
}

# --- Dominios propios ---------------------------------------------------------------------------------------------------------------------

# Primera aplicación: los dominios todavía no se enlazan, y la salida da los cuatro registros que el dueño carga en Cloudflare.
run "uat_sin_dominios_enlazados_da_los_registros_para_cloudflare" {
  command = apply

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      length(azurerm_container_app_custom_domain.propio) == 0,
      length(azurerm_container_app_environment_managed_certificate.propio) == 0,
    ])
    error_message = "Sin dominios_propios no se enlaza ningún dominio: Azure los rechazaría sin el CNAME y el TXT asuid."
  }

  assert {
    condition = output.registros_dns == [
      { tipo = "CNAME", nombre = "api-uat", valor = azurerm_container_app.api.ingress[0].fqdn },
      { tipo = "TXT", nombre = "asuid.api-uat", valor = "VERIFICACION-DEL-ENTORNO" },
      { tipo = "CNAME", nombre = "app-uat", valor = azurerm_container_app.web.ingress[0].fqdn },
      { tipo = "TXT", nombre = "asuid.app-uat", valor = "VERIFICACION-DEL-ENTORNO" },
    ]
    error_message = "La salida registros_dns da el CNAME de app-uat y de api-uat al nombre generado de cada app y su TXT asuid con la verificación del entorno."
  }
}

run "uat_con_dominios_enlaza_app_uat_y_api_uat_con_certificado_administrado" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    dominios_propios  = true
  }

  assert {
    condition = alltrue([
      azurerm_container_app_custom_domain.propio["web"].name == "app-uat.alcanzamos.co",
      azurerm_container_app_custom_domain.propio["web"].container_app_id == azurerm_container_app.web.id,
      azurerm_container_app_custom_domain.propio["api"].name == "api-uat.alcanzamos.co",
      azurerm_container_app_custom_domain.propio["api"].container_app_id == azurerm_container_app.api.id,
      azurerm_container_app_environment_managed_certificate.propio["web"].subject_name == "app-uat.alcanzamos.co",
      azurerm_container_app_environment_managed_certificate.propio["api"].subject_name == "api-uat.alcanzamos.co",
      alltrue([for c in azurerm_container_app_environment_managed_certificate.propio : c.domain_control_validation == "CNAME" && c.container_app_environment_id == azurerm_container_app_environment.entorno.id]),
    ])
    error_message = "Con dominios_propios, ca-web lleva app-uat.alcanzamos.co y ca-api api-uat.alcanzamos.co, cada uno con su certificado administrado validado por CNAME."
  }
}

run "produccion_con_dominios_enlaza_app_y_api" {
  command = plan

  variables {
    ambiente          = "produccion"
    postgres_zona     = "1"
    dominio_de_correo = "avisos.alcanzamos.co"
    dominios_propios  = true
  }

  assert {
    condition = alltrue([
      azurerm_container_app_custom_domain.propio["web"].name == "app.alcanzamos.co",
      azurerm_container_app_custom_domain.propio["api"].name == "api.alcanzamos.co",
      azurerm_container_app_environment_managed_certificate.propio["web"].name == "cert-web-alcanzamos-prod-eus2",
    ])
    error_message = "Producción enlaza app.alcanzamos.co a ca-web y api.alcanzamos.co a ca-api."
  }
}

run "rechaza_el_dominio_de_produccion_en_uat" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    dominio_de_la_web = "app.alcanzamos.co"
  }

  expect_failures = [var.dominio_de_la_web]
}

run "rechaza_un_dominio_de_uat_en_produccion" {
  command = plan

  variables {
    ambiente          = "produccion"
    postgres_zona     = "1"
    dominio_de_correo = "avisos.alcanzamos.co"
    dominio_del_api   = "api-uat.alcanzamos.co"
  }

  expect_failures = [var.dominio_del_api]
}

run "rechaza_un_dominio_ajeno" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
    dominio_del_api   = "api-uat.alcanzamos.co.ejemplo.test"
  }

  expect_failures = [var.dominio_del_api]
}

# --- Presupuesto del grupo y aislamiento de UAT -----------------------------------------------------------------------------------------

run "presupuesto_del_grupo_avisa_al_dueno" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      azurerm_consumption_budget_resource_group.grupo.name == "presupuesto-alcanzamos-uat-eus2",
      azurerm_consumption_budget_resource_group.grupo.resource_group_id == data.azurerm_resource_group.principal.id,
      azurerm_consumption_budget_resource_group.grupo.amount == 10,
      azurerm_consumption_budget_resource_group.grupo.time_grain == "Monthly",
      can(regex("^[0-9]{4}-(0[1-9]|1[0-2])-01T00:00:00Z$", one(azurerm_consumption_budget_resource_group.grupo.time_period).start_date)),
      toset([for n in azurerm_consumption_budget_resource_group.grupo.notification : "${n.threshold_type}-${n.threshold}"]) == toset(["Actual-50", "Actual-75", "Actual-90", "Actual-100", "Forecasted-100"]),
      alltrue([for n in azurerm_consumption_budget_resource_group.grupo.notification : n.enabled && n.contact_emails == tolist(["andres@alcanzamos.co"])]),
    ])
    error_message = "El presupuesto del grupo de UAT usa el monto del dueño y avisa al 50, 75, 90 y 100 % y por gasto previsto al 100 %."
  }
}

run "rechaza_un_presupuesto_sin_monto" {
  command = plan

  variables {
    ambiente                  = "uat"
    dominio_de_correo         = "avisos-uat.alcanzamos.co"
    presupuesto_del_grupo_usd = 0
  }

  expect_failures = [var.presupuesto_del_grupo_usd]
}

# UAT no toca producción: cada identidad que lee es de UAT, todo va en el grupo de UAT, y esta raíz no asigna roles.
run "uat_solo_usa_identidades_y_grupo_de_uat" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      data.azurerm_resource_group.principal.name == "rg-alcanzamos-uat-eus2",
      alltrue([for i in [data.azurerm_user_assigned_identity.api, data.azurerm_user_assigned_identity.web, data.azurerm_user_assigned_identity.tareas, data.azurerm_user_assigned_identity.migrador, data.azurerm_user_assigned_identity.psql] : endswith(i.name, "-uat-eus2") && i.resource_group_name == "rg-alcanzamos-uat-eus2"]),
      alltrue([for f in fileset(path.module, "*.tf") : !can(regex("resource\\s+\"azurerm_(role_assignment|role_definition)\"", file("${path.module}/${f}")))]),
    ])
    error_message = "UAT lee solo sus identidades, en su grupo, y esta raíz no asigna roles: nada de UAT recibe permisos sobre producción."
  }
}

# Producción va en la suscripción de pago por uso (D-205 (11)). UAT va, por ahora, en la Azure for Students del SENA (decisión del dueño
# del 2026-12-22): el código, el ejemplo de UAT y el README ya la nombran; el ejemplo de producción no.
run "produccion_no_nombra_la_suscripcion_de_estudiante" {
  command = plan

  variables {
    ambiente          = "uat"
    dominio_de_correo = "avisos-uat.alcanzamos.co"
  }

  assert {
    condition = alltrue([
      !can(regex("(?i)students|estudiante|\\bsena\\b|977bcd6f|2bac32fd", file("${path.module}/produccion.tfvars.example"))),
    ])
    error_message = "produccion.tfvars.example no nombra Azure for Students ni el SENA: producción va en la suscripción de pago por uso (D-205 (11))."
  }
}
