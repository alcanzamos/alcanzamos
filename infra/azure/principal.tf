# Nombres definitivos (O-14), con las abreviaturas de Microsoft Cloud Adoption Framework:
# tipo, proyecto, ambiente y región. Aprobados por el dueño (D-120). Nunca se reutilizan los de la prueba R-9.
# El mismo código sirve a UAT y a producción (D-200 (8)): solo cambian los parámetros de cada ambiente.
locals {
  abreviatura = {
    uat        = "uat"
    produccion = "prod"
  }
  # Sufijo de la región en los nombres (Microsoft Cloud Adoption Framework): eus2 para East US 2 (D-208) y mxc para México Central.
  abreviatura_de_region = {
    eastus2       = "eus2"
    mexicocentral = "mxc"
  }
  region = local.abreviatura_de_region[var.ubicacion]
  sufijo = "alcanzamos-${local.abreviatura[var.ambiente]}-${local.region}"
  etiquetas = {
    proyecto = "alcanzamos"
    ambiente = var.ambiente
    origen   = "opentofu"
  }
}

# El grupo lo crea el módulo bootstrap con la cuenta del dueño (D-119, opción A):
# la identidad del pipeline solo tiene permisos dentro de este grupo.
data "azurerm_resource_group" "principal" {
  name = "rg-${local.sufijo}"
}

data "azurerm_client_config" "actual" {}

# Registros de Container Apps y eventos de seguridad (RNF-025): 90 días en producción. Con tope diario de ingesta (alertas.tf avisa al 80 %).
resource "azurerm_log_analytics_workspace" "registros" {
  name                = "log-${local.sufijo}"
  location            = data.azurerm_resource_group.principal.location
  resource_group_name = data.azurerm_resource_group.principal.name
  sku                 = "PerGB2018"
  retention_in_days   = local.registros_dias_de_retencion
  daily_quota_gb      = local.registros_tope_diario_gb
  tags                = local.etiquetas
}

# Las identidades de carga las crea el módulo bootstrap (id-alcanzamos-<rol>-<ambiente>-<región>, una por rol). Aquí solo se leen, y cada
# pieza usa la suya. El API se conecta a PostgreSQL con su identidad, con un rol sin administración que le crea el migrador. Los
# administradores de Entra del servidor son el migrador y caj-psql (datos.tf), nunca el API.
data "azurerm_user_assigned_identity" "api" {
  name                = "id-alcanzamos-api-${local.abreviatura[var.ambiente]}-${local.region}"
  resource_group_name = data.azurerm_resource_group.principal.name
}

data "azurerm_user_assigned_identity" "web" {
  name                = "id-alcanzamos-web-${local.abreviatura[var.ambiente]}-${local.region}"
  resource_group_name = data.azurerm_resource_group.principal.name
}

data "azurerm_user_assigned_identity" "tareas" {
  name                = "id-alcanzamos-tareas-${local.abreviatura[var.ambiente]}-${local.region}"
  resource_group_name = data.azurerm_resource_group.principal.name
}

data "azurerm_user_assigned_identity" "migrador" {
  name                = "id-alcanzamos-migrador-${local.abreviatura[var.ambiente]}-${local.region}"
  resource_group_name = data.azurerm_resource_group.principal.name
}

data "azurerm_user_assigned_identity" "psql" {
  name                = "id-alcanzamos-psql-${local.abreviatura[var.ambiente]}-${local.region}"
  resource_group_name = data.azurerm_resource_group.principal.name
}

# Secretos con identidad administrada (D-026), con permisos por RBAC.
resource "azurerm_key_vault" "secretos" {
  name                       = "kv-${local.sufijo}"
  location                   = data.azurerm_resource_group.principal.location
  resource_group_name        = data.azurerm_resource_group.principal.name
  tenant_id                  = data.azurerm_client_config.actual.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = true
  soft_delete_retention_days = local.secretos_dias_de_retencion
  tags                       = local.etiquetas

  # Firewall cerrado salvo la subred del entorno (P9, E11-INF 6.3): Container Apps llega por el punto de conexión de servicio de la
  # subred. Sin bypass ni reglas de IP en el código: el dueño abre su IP solo mientras carga secretos (README de infra/secretos), y la
  # siguiente aplicación de esta raíz la cierra.
  network_acls {
    default_action             = "Deny"
    bypass                     = "None"
    virtual_network_subnet_ids = [azurerm_subnet.entorno.id]
  }
}
