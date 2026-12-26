# Alerta de eventos de seguridad (RNF-025, E11-DAR §7).
# O-5 (D-120): más de 10 eventos de un mismo tipo en 15 minutos; aviso por
# correo a andres@alcanzamos.co. La prueba de que el aviso llega se hace en el
# primer despliegue.
resource "azurerm_monitor_action_group" "seguridad" {
  name                = "ag-seguridad-${local.sufijo}"
  resource_group_name = data.azurerm_resource_group.principal.name
  short_name          = "seguridad"
  tags                = local.etiquetas

  email_receiver {
    name          = "responsable"
    email_address = var.alerta_correo
  }
}

resource "azurerm_monitor_scheduled_query_rules_alert_v2" "eventos_de_seguridad" {
  name                 = "alrt-seguridad-${local.sufijo}"
  location             = data.azurerm_resource_group.principal.location
  resource_group_name  = data.azurerm_resource_group.principal.name
  scopes               = [azurerm_log_analytics_workspace.registros.id]
  severity             = 2
  evaluation_frequency = var.alerta_ventana
  window_duration      = var.alerta_ventana
  description          = "RNF-025: un tipo de evento de seguridad supera el umbral (O-5, D-120)."
  tags                 = local.etiquetas

  # Azure valida la consulta al crear la regla, y ContainerAppConsoleLogs_CL no existe en un Log Analytics nuevo hasta
  # que el entorno manda su primera línea: sin esto, el primer apply de un ambiente falla (pasó en UAT). La regla empieza
  # a contar cuando la tabla aparece; un error en la consulta ya no lo frena Azure al crearla.
  skip_query_validation = true

  # El API escribe una línea JSON por evento (E11-DAR §7). El nombre del campo
  # con el tipo de evento, «evento_seguridad», se fija con el registro en la US-45.
  # La dimensión «tipo» hace que el umbral se evalúe por cada tipo de evento.
  criteria {
    query                   = <<-KQL
      ContainerAppConsoleLogs_CL
      | extend evento = parse_json(Log_s)
      | where isnotempty(tostring(evento.evento_seguridad))
      | project TimeGenerated, tipo = tostring(evento.evento_seguridad)
    KQL
    time_aggregation_method = "Count"
    operator                = "GreaterThan"
    threshold               = var.alerta_umbral

    dimension {
      name     = "tipo"
      operator = "Include"
      values   = ["*"]
    }
  }

  action {
    action_groups = [azurerm_monitor_action_group.seguridad.id]
  }
}

# Alertas del registro de actividad (E11-INF 6.3): no cuestan y avisan al mismo grupo de acciones. Su ubicación es «global».

# Cada arranque de caj-psql, sea de quien sea (E11-INF 2.3 bis): quién lo arrancó queda en el registro de actividad.
resource "azurerm_monitor_activity_log_alert" "caj_psql" {
  name                = "alrt-caj-psql-${local.sufijo}"
  location            = "global"
  resource_group_name = data.azurerm_resource_group.principal.name
  scopes              = [azurerm_container_app_job.psql.id]
  description         = "Alguien arrancó caj-psql, el acceso de emergencia a la base (E11-INF 2.3 bis). Anota el uso en el registro de incidentes."
  tags                = local.etiquetas

  criteria {
    category       = "Administrative"
    operation_name = "Microsoft.App/jobs/start/action"
  }

  action {
    action_group_id = azurerm_monitor_action_group.seguridad.id
  }
}

# PostgreSQL de UAT vive apagado y se enciende solo para probar (decisión del dueño del 2026-12-22). Avisa si alguien lo enciende y si
# Azure lo enciende solo, a los 7 días de detenido. Dos reglas: el arranque a mano queda en el registro de actividad, y el estado del
# recurso pasa a disponible en cualquier arranque, también en el automático. En producción el servidor no se apaga.
# Un arranque deja varios eventos en el registro de actividad (empieza, se acepta y termina): la regla del arranque solo mira el que
# termina bien (Succeeded), para mandar un correo por arranque.
resource "azurerm_monitor_activity_log_alert" "postgres_encendido" {
  for_each = var.ambiente == "uat" ? {
    arranque = { categoria = "Administrative", operacion = "Microsoft.DBforPostgreSQL/flexibleServers/start/action", estado = "Succeeded" }
    estado   = { categoria = "ResourceHealth", operacion = null, estado = null }
  } : {}

  name                = "alrt-psql-encendido-${each.key}-${local.sufijo}"
  location            = "global"
  resource_group_name = data.azurerm_resource_group.principal.name
  scopes              = [azurerm_postgresql_flexible_server.datos.id]
  description         = "PostgreSQL de UAT se encendió (${each.key}). Si nadie está probando, apágalo (README de infra/azure)."
  tags                = local.etiquetas

  criteria {
    category       = each.value.categoria
    operation_name = each.value.operacion
    status         = each.value.estado

    dynamic "resource_health" {
      for_each = each.value.categoria == "ResourceHealth" ? [1] : []
      content {
        current  = ["Available"]
        previous = ["Unavailable", "Unknown"]
      }
    }
  }

  action {
    action_group_id = azurerm_monitor_action_group.seguridad.id
  }
}

# Tope diario de Log Analytics (E11-INF 2.10): al llegar al tope se deja de guardar todo, también lo de la alerta de seguridad. Avisa al
# 80 % del tope con lo facturable que la tabla Usage registra cada hora. No hay una métrica de la ingesta frente al tope, así que es una
# consulta (decisión del dueño del 2026-12-22). El tope no se reinicia a medianoche UTC sino a una hora propia de cada espacio de trabajo,
# que Azure fija y OpenTofu no conoce. Por eso la consulta suma las últimas 24 horas y no el día en UTC: puede contar parte del día
# anterior y avisar de más, pero nunca deja pasar un día que llega al 80 %.
resource "azurerm_monitor_scheduled_query_rules_alert_v2" "tope_de_registros" {
  name                 = "alrt-registros-tope-${local.sufijo}"
  location             = data.azurerm_resource_group.principal.location
  resource_group_name  = data.azurerm_resource_group.principal.name
  scopes               = [azurerm_log_analytics_workspace.registros.id]
  severity             = 2
  evaluation_frequency = "PT1H"
  window_duration      = "P1D"
  description          = "La ingesta de las últimas 24 horas pasó el 80 % del tope diario de Log Analytics (${local.registros_tope_diario_gb} GB)."
  tags                 = local.etiquetas

  criteria {
    query                   = <<-KQL
      Usage
      | where TimeGenerated > ago(24h) and IsBillable == true
      | summarize gb = sum(Quantity) / 1000.0
    KQL
    time_aggregation_method = "Maximum"
    metric_measure_column   = "gb"
    operator                = "GreaterThanOrEqual"
    threshold               = local.umbral_de_registros_gb
  }

  action {
    action_groups = [azurerm_monitor_action_group.seguridad.id]
  }
}

locals {
  umbral_de_registros_gb = local.registros_tope_diario_gb * 0.8
}
