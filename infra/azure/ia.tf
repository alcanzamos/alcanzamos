# Servicio de IA del chat (CON-3, SC-E21-32, D-235): solo UAT y solo si ia_del_chat = true. En producción no existe: con «true» el plan se
# rechaza. Que el servicio exista no enciende la IA: eso lo decide el API, con su propio interruptor (CON-2).
#
# La región no es la del ambiente: México Central no ofrece el modelo. Va en Spain Central, una de las cinco que permite la política del SENA;
# la política propia la admite solo para recursos (regiones_adicionales_de_recursos, en infra/suscripcion), que se aplica antes que esta raíz.
#
# GlobalStandard: el mensaje se puede procesar en cualquier país donde Azure tenga el modelo. Es una excepción a D-071, solo para UAT y con
# datos inventados (D-235, nota del 2026-12-28).
variable "ia_del_chat" {
  description = "Crea el servicio de IA del chat (gpt-oss-120b en Spain Central). Solo en UAT; por defecto no se crea (D-235)."
  type        = bool
  default     = false
  nullable    = false

  validation {
    condition     = !var.ia_del_chat || var.ambiente == "uat"
    error_message = "El servicio de IA del chat existe solo en UAT (D-235)."
  }
}

# Miles de tokens por minuto. No es un tope de gasto: Azure no corta por dinero. Frena las ráfagas; los topes por persona y por mes van en el API.
variable "ia_miles_de_tokens_por_minuto" {
  description = "Capacidad del modelo, en miles de tokens por minuto: de 1 a 20. Con 10 caben unos 10 mensajes por minuto."
  type        = number
  default     = 10
  nullable    = false

  validation {
    condition     = var.ia_miles_de_tokens_por_minuto >= 1 && var.ia_miles_de_tokens_por_minuto <= 20 && floor(var.ia_miles_de_tokens_por_minuto) == var.ia_miles_de_tokens_por_minuto
    error_message = "La capacidad es un entero de 1 a 20 (miles de tokens por minuto)."
  }
}

locals {
  ia           = var.ia_del_chat ? { chat = true } : {}
  ia_ubicacion = "spaincentral"
  ia_nombre    = "aif-alcanzamos-uat-spc"
}

resource "azurerm_cognitive_account" "ia" {
  for_each = local.ia

  name                = local.ia_nombre
  location            = local.ia_ubicacion
  resource_group_name = data.azurerm_resource_group.principal.name
  kind                = "AIServices"
  sku_name            = "S0"

  # Sin claves: solo entra una identidad de Entra con su rol, que asigna el dueño en infra/secretos. El subdominio propio hace falta para eso.
  local_auth_enabled    = false
  custom_subdomain_name = local.ia_nombre

  # El API sale a internet sin IP fija, así que el servicio tiene acceso público; lo que lo protege es la identidad.
  public_network_access_enabled = true

  # gpt-oss-120b solo se puede desplegar en una cuenta con proyectos, y los proyectos piden identidad. Esa identidad no recibe ningún rol.
  project_management_enabled = true
  identity {
    type = "SystemAssigned"
  }

  tags = local.etiquetas
}

resource "azurerm_cognitive_account_project" "ia" {
  for_each = local.ia

  name                 = "proj-chat"
  cognitive_account_id = azurerm_cognitive_account.ia[each.key].id
  location             = local.ia_ubicacion
  display_name         = "Chat de Alcanzamos (UAT)"

  identity {
    type = "SystemAssigned"
  }

  tags = local.etiquetas
}

# La versión queda fija: una nueva se mide antes con las preguntas congeladas (CON-4). Azure retira el modelo el 2027-09-15.
resource "azurerm_cognitive_deployment" "ia" {
  for_each = local.ia

  name                   = "gpt-oss-120b"
  cognitive_account_id   = azurerm_cognitive_account.ia[each.key].id
  version_upgrade_option = "NoAutoUpgrade"

  model {
    format  = "OpenAI-OSS"
    name    = "gpt-oss-120b"
    version = "4"
  }

  sku {
    name     = "GlobalStandard"
    capacity = var.ia_miles_de_tokens_por_minuto
  }

  depends_on = [azurerm_cognitive_account_project.ia]
}

# Lo que el API necesita para llamar al modelo (CON-2). Vacío si el servicio no existe. No es un secreto.
output "ia_del_chat" {
  description = "Dirección del servicio de IA y nombre del modelo desplegado, o null si no se creó."
  value = one([for k, d in azurerm_cognitive_deployment.ia : {
    url    = "https://${local.ia_nombre}.openai.azure.com/openai/v1/"
    modelo = d.name
  }])
}
