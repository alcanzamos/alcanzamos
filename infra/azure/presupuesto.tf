# D-206 (4): un presupuesto por grupo de recursos, para ver qué ambiente gasta. Avisa por correo, como los de la suscripción
# (infra/suscripcion), y no detiene nada. El monto lo fija el dueño (presupuesto_del_grupo_usd).
resource "azurerm_consumption_budget_resource_group" "grupo" {
  name              = "presupuesto-${local.sufijo}"
  resource_group_id = data.azurerm_resource_group.principal.id
  amount            = var.presupuesto_del_grupo_usd
  time_grain        = "Monthly"

  # Azure pide el primer día de un mes que no haya pasado: el del mes de la primera aplicación.
  time_period {
    start_date = formatdate("YYYY-MM-01'T'00:00:00Z", plantimestamp())
  }

  dynamic "notification" {
    for_each = [["Actual", 50], ["Actual", 75], ["Actual", 90], ["Actual", 100], ["Forecasted", 100]]

    content {
      enabled        = true
      operator       = "GreaterThan"
      threshold      = notification.value[1]
      threshold_type = notification.value[0]
      contact_emails = [var.alerta_correo]
    }
  }

  # La fecha de inicio cambia con cada plan; una vez creado, no se toma como un cambio.
  lifecycle {
    ignore_changes = [time_period]
  }
}
