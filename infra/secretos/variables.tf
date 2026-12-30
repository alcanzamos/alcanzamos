variable "ambiente" {
  description = "Ambiente al que se asignan los roles: uat o produccion, cada uno en la suscripción que le toca. Forma los nombres del Key Vault y de las identidades."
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
# permite cinco regiones: es la permitida más cercana (decisión del dueño del 2026-12-22). La región forma el sufijo de los nombres: igual que en el bootstrap.
variable "ubicacion" {
  description = "Región del ambiente, la misma del bootstrap: eastus2 (sufijo eus2) o mexicocentral (sufijo mxc). Producción solo eastus2. UAT en la suscripción del SENA, mexicocentral."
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
  description = "Object ID en Entra ID del dueño, quien carga y rota los secretos: recibe «Key Vault Secrets Officer» sobre el Key Vault del ambiente. Se obtiene con az ad signed-in-user show --query id -o tsv. Sin valor por defecto."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", var.dueno_object_id))
    error_message = "El object ID del dueño es un GUID: 8-4-4-4-12 caracteres hexadecimales, sin espacios."
  }
}

# Los dos nombres son los mismos que las variables de infra/azure: si allá cambian, aquí también.
variable "ghcr_nombre_del_secreto" {
  description = "Nombre del secreto del Key Vault del ambiente con el token read:packages de ghcr.io. Igual a ghcr_nombre_del_secreto de infra/azure."
  type        = string
  default     = "ghcr-lectura"

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]{0,125}[a-z0-9])?$", var.ghcr_nombre_del_secreto))
    error_message = "El nombre del secreto va en minúsculas, números y guiones, sin guion al inicio ni al final (Key Vault y Container Apps)."
  }
}

variable "correo_nombre_del_secreto" {
  description = "Nombre del secreto del Key Vault del ambiente con la contraseña de SMTP de Zoho CPaaS. Igual a correo_nombre_del_secreto de infra/azure."
  type        = string
  default     = "correo-contrasena"

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]{0,125}[a-z0-9])?$", var.correo_nombre_del_secreto))
    error_message = "El nombre del secreto va en minúsculas, números y guiones, sin guion al inicio ni al final (Key Vault y Container Apps)."
  }

  validation {
    condition     = var.correo_nombre_del_secreto != var.ghcr_nombre_del_secreto
    error_message = "El secreto del correo no puede ser el mismo que el del registro de imágenes (ghcr_nombre_del_secreto)."
  }
}

variable "ia_del_chat" {
  description = "Da al API permiso para usar el servicio de IA del chat. Solo en UAT, y después de crearlo con ia_del_chat = true en infra/azure (D-235)."
  type        = bool
  default     = false
  nullable    = false

  validation {
    condition     = !var.ia_del_chat || var.ambiente == "uat"
    error_message = "El servicio de IA del chat existe solo en UAT (D-235)."
  }
}
