variable "subscription_id" {
  description = "Suscripción que se prepara: la de pago por uso, de producción, o la Azure for Students del SENA, donde va UAT por ahora. Se pasa al aplicar."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", var.subscription_id))
    error_message = "El ID de la suscripción es un GUID."
  }
}

# Inquilino de Entra de la suscripción. Sin valor, el del inicio de sesión. Se pasa para que el proveedor no entre a otro inquilino por error.
variable "tenant_id" {
  description = "ID (GUID) del inquilino de Entra de la suscripción. Sin valor, el de la sesión de Azure."
  type        = string
  default     = null

  validation {
    condition     = var.tenant_id == null || can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", coalesce(var.tenant_id, "-")))
    error_message = "El inquilino es un GUID (8-4-4-4-12 hexadecimales), no un nombre de dominio."
  }
}

# Qué suscripción es (decisión del dueño del 2026-12-22: UAT va, por ahora, en la Azure for Students del SENA). Cambia las regiones
# permitidas, la ubicación de las identidades de la política y si lleva los presupuestos de la suscripción. Lo demás es igual.
variable "oferta" {
  description = "Oferta de la suscripción: «pago-por-uso» (producción, eastus2, con presupuestos) o «estudiante» (Azure for Students del SENA, UAT, en la región de ubicacion, sin presupuestos de este código)."
  type        = string
  default     = "pago-por-uso"
  nullable    = false

  validation {
    condition     = contains(["pago-por-uso", "estudiante"], var.oferta)
    error_message = "La oferta es «pago-por-uso» o «estudiante»."
  }
}

# Región de la suscripción. En la de pago por uso es eastus2, la de producción (allí se permiten eastus2, centralus y global), y no
# se cambia: el valor por defecto deja su plan como antes. En la de estudiante es la única región permitida, con global, y la de las
# identidades de las asignaciones de etiquetas: una de las cinco que permite la política de regiones del SENA. UAT va en mexicocentral
# (decisión del dueño del 2026-12-23: la suscripción admite un solo entorno de Container Apps, en cualquier región). Allí no hay valor por defecto que sirva: eastus2 se rechaza, así que hay que pasarla.
variable "ubicacion" {
  description = "Región de la suscripción: eastus2 en la de pago por uso (producción; la única que acepta, y el valor por defecto) o, en la de estudiante, una de las cinco que permite la política del SENA: francecentral, spaincentral, chilecentral, switzerlandnorth o mexicocentral. UAT va en mexicocentral."
  type        = string
  default     = "eastus2"
  nullable    = false

  validation {
    condition     = var.oferta != "estudiante" || contains(["francecentral", "spaincentral", "chilecentral", "switzerlandnorth", "mexicocentral"], var.ubicacion)
    error_message = "La suscripción de estudiante necesita su región, una de las cinco que permite la política del SENA: francecentral, spaincentral, chilecentral, switzerlandnorth o mexicocentral. UAT va en mexicocentral (ubicacion = \"mexicocentral\")."
  }

  validation {
    condition     = var.oferta != "pago-por-uso" || var.ubicacion == "eastus2"
    error_message = "La suscripción de pago por uso (producción) va en eastus2: no se pasa otra ubicacion."
  }
}

# Otras regiones para los recursos, no para los grupos. Hoy sirve solo para el servicio de IA del chat de UAT (CON-3, D-235): México Central no
# ofrece el modelo y Spain Central sí. Sin valor, las políticas quedan como antes.
variable "regiones_adicionales_de_recursos" {
  description = "Regiones, además de ubicacion, en las que puede haber recursos (no grupos) en la suscripción de estudiante. UAT con el servicio de IA: [\"spaincentral\"]. Por defecto, ninguna."
  type        = list(string)
  default     = []
  nullable    = false

  validation {
    condition     = length(var.regiones_adicionales_de_recursos) == 0 || var.oferta == "estudiante"
    error_message = "Las regiones adicionales son solo de la suscripción de estudiante: producción no las lleva."
  }

  validation {
    condition     = alltrue([for r in var.regiones_adicionales_de_recursos : contains(["francecentral", "spaincentral", "chilecentral", "switzerlandnorth", "mexicocentral"], r) && r != var.ubicacion])
    error_message = "Cada región adicional es una de las cinco que permite la política del SENA, distinta de ubicacion."
  }
}

variable "correos_de_alerta" {
  description = "Correos que reciben los avisos de los presupuestos de la suscripción de pago por uso (T9). Va al estado local del dueño y no se sube al repositorio. La de estudiante los rechaza."
  type        = list(string)
  default     = null

  validation {
    condition     = var.oferta != "pago-por-uso" || var.correos_de_alerta != null
    error_message = "La suscripción de pago por uso necesita los correos de los avisos de sus presupuestos."
  }

  validation {
    condition     = var.oferta == "pago-por-uso" || var.correos_de_alerta == null
    error_message = "La suscripción de estudiante no lleva presupuestos de este código: no se pasan correos_de_alerta (el dueño ya tiene allí su presupuesto)."
  }

  validation {
    condition     = try(length(var.correos_de_alerta) > 0 && alltrue([for c in var.correos_de_alerta : can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", c))]), var.correos_de_alerta == null)
    error_message = "Hace falta al menos un correo, y cada uno debe tener la forma usuario@dominio."
  }
}

variable "presupuesto_inicio" {
  description = "Inicio de los presupuestos de la suscripción de pago por uso: el primer día de un mes, en UTC, por ejemplo 2026-12-01T00:00:00Z. Azure lo pide así y no admite un mes ya pasado. La de estudiante lo rechaza."
  type        = string
  default     = null

  validation {
    condition     = var.oferta != "pago-por-uso" || var.presupuesto_inicio != null
    error_message = "La suscripción de pago por uso necesita el inicio de sus presupuestos."
  }

  validation {
    condition     = var.oferta == "pago-por-uso" || var.presupuesto_inicio == null
    error_message = "La suscripción de estudiante no lleva presupuestos de este código: no se pasa presupuesto_inicio (el dueño ya tiene allí su presupuesto)."
  }

  validation {
    condition     = var.presupuesto_inicio == null || can(regex("^[0-9]{4}-(0[1-9]|1[0-2])-01T00:00:00Z$", coalesce(var.presupuesto_inicio, "-")))
    error_message = "El inicio debe ser el primer día de un mes, con la forma AAAA-MM-01T00:00:00Z."
  }
}
