variable "ambiente" {
  description = "Ambiente que se prepara: uat o produccion, cada uno en la suscripción que le toca (ver el README). Forma los nombres (D-200 (8))."
  type        = string

  validation {
    condition     = contains(["uat", "produccion"], var.ambiente)
    error_message = "El ambiente debe ser «uat» o «produccion»."
  }
}

variable "subscription_id" {
  description = "Suscripción del ambiente: la de pago por uso en producción; en UAT, por ahora, la Azure for Students del SENA."
  type        = string
}

# Inquilino de Entra de la suscripción. Sin valor, el del inicio de sesión. Se pasa para que el proveedor no entre a otro inquilino por error.
variable "tenant_id" {
  description = "ID (GUID) del inquilino de Entra de la suscripción del ambiente. Sin valor, el de la sesión de Azure."
  type        = string
  default     = null

  validation {
    condition     = var.tenant_id == null || can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", coalesce(var.tenant_id, "-")))
    error_message = "El inquilino es un GUID (8-4-4-4-12 hexadecimales), no un nombre de dominio."
  }
}

# Producción va en East US 2 (D-208). UAT va en mexicocentral mientras esté en la suscripción del SENA, donde la política de regiones asignada a la suscripción solo
# permite cinco regiones: es la permitida más cercana (decisión del dueño del 2026-12-22). La región forma el sufijo de los nombres.
variable "ubicacion" {
  description = "Región del ambiente: eastus2 (sufijo eus2) o mexicocentral (sufijo mxc). Producción solo eastus2. UAT en la suscripción del SENA, mexicocentral."
  type        = string
  default     = "eastus2"
  nullable    = false

  validation {
    condition     = contains(["eastus2", "mexicocentral"], var.ubicacion)
    error_message = "La región es eastus2 o mexicocentral."
  }

  validation {
    condition     = var.ambiente != "produccion" || var.ubicacion == "eastus2"
    error_message = "Producción va en eastus2 (D-208): mexicocentral no tiene respaldo georredundante."
  }
}

variable "dueno_object_id" {
  description = "Object ID en Entra ID del dueño, quien aplica el bootstrap y corre a mano infra/azure: recibe «Storage Blob Data Contributor» solo sobre la cuenta del estado del ambiente. Se obtiene con az ad signed-in-user show --query id -o tsv. Sin valor por defecto."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", var.dueno_object_id))
    error_message = "El object ID del dueño es un GUID: 8-4-4-4-12 caracteres hexadecimales, sin espacios."
  }
}

variable "azure_devops_organizacion_id" {
  description = "ID (GUID) de la organización alcanzamos en Azure DevOps. Forma el emisor de la identidad federada."
  type        = string
}

variable "conexion_de_servicio" {
  description = "Nombre de la conexión de servicio de Azure DevOps que usa esta identidad. Por defecto, sc-<sufijo del ambiente>."
  type        = string
  default     = null
}

variable "credencial_federada_emisor" {
  description = "Emisor de la credencial federada, tal como lo muestra la conexión de servicio de Azure DevOps. Por defecto, https://vstoken.dev.azure.com/<ID de la organización>."
  type        = string
  default     = null
}

variable "credencial_federada_sujeto" {
  description = "Sujeto de la credencial federada, tal como lo muestra la conexión de servicio de Azure DevOps. Por defecto, sc://alcanzamos/alcanzamos/<conexión de servicio>."
  type        = string
  default     = null
}
