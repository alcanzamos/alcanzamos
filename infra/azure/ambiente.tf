# Parámetros de cada ambiente (US-79, D-200 (8)): el mismo código sirve a UAT y a producción.
# Los valores de cada uno están en uat.tfvars.example y produccion.tfvars.example.
variable "ambiente" {
  description = "Ambiente que se crea: uat o produccion, cada uno en la suscripción que le toca. Forma los nombres y las etiquetas (D-200 (8))."
  type        = string

  validation {
    condition     = contains(["uat", "produccion"], var.ambiente)
    error_message = "El ambiente debe ser «uat» o «produccion»."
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

# Un dominio por ambiente: es el del remitente y el que se verifica en el agente de Zoho CPaaS (D-205 (6), E11-INF 2.14).
variable "dominio_de_correo" {
  description = "Dominio propio del remitente: avisos.alcanzamos.co en producción (D-113) y avisos-uat.alcanzamos.co en UAT (S5)."
  type        = string

  validation {
    condition     = can(regex("^avisos(-[a-z0-9]+)?\\.alcanzamos\\.co$", var.dominio_de_correo)) && (var.ambiente == "produccion") == (var.dominio_de_correo == "avisos.alcanzamos.co")
    error_message = "Producción usa avisos.alcanzamos.co; UAT, su propio subdominio (avisos-uat.alcanzamos.co)."
  }
}

# Tamaños: por defecto, los de producción (ADR-006 §5.2). UAT los cambia solo si hace falta (D-200 (8)). Los valores que el dueño decidió
# distintos para UAT (registros, tope, Key Vault y réplicas) no tienen un valor fijo: sin valor, cada ambiente toma el suyo (locals, al final).
variable "postgres_sku" {
  description = "SKU de PostgreSQL flexible (ADR-006 §5.2)."
  type        = string
  default     = "B_Standard_B1ms"
}

variable "postgres_almacenamiento_mb" {
  description = "Almacenamiento de PostgreSQL en MiB (ADR-006 §5.2: 32 GiB)."
  type        = number
  default     = 32768
}

# Zona de disponibilidad (decisión del dueño del 2026-12-22, «Sin zona en UAT»): UAT va sin zona y Azure elige una. En producción es
# obligatoria: la que muestre `az postgres flexible-server list-skus --location eastus2`, que corre el dueño. La zona se fija al crear el
# servidor y datos.tf ignora sus cambios, así que crear producción sin ella no se podría corregir después.
variable "postgres_zona" {
  description = "Zona de disponibilidad de PostgreSQL: null en UAT; en producción, obligatoria, la que muestre list-skus en eastus2 (1, 2 o 3)."
  type        = string
  default     = null

  validation {
    condition     = var.postgres_zona == null || contains(["1", "2", "3"], coalesce(var.postgres_zona, "-"))
    error_message = "La zona de PostgreSQL es 1, 2 o 3, o ninguna (null)."
  }

  validation {
    condition     = var.ambiente != "uat" || var.postgres_zona == null
    error_message = "UAT va sin zona de PostgreSQL (decisión del dueño del 2026-12-22)."
  }

  validation {
    condition     = var.ambiente != "produccion" || var.postgres_zona != null
    error_message = "Producción necesita su zona de PostgreSQL (1, 2 o 3), la que muestre list-skus en eastus2: se fija al crear el servidor y no se corrige después."
  }
}

variable "registros_dias_de_retencion" {
  description = "Días que Log Analytics guarda los registros. Sin valor: 90 en producción (RNF-025) y 30 en UAT."
  type        = number
  default     = null
}

# Tope diario de ingesta (E11-INF 2.10; decisión del dueño del 2026-12-22): 1 GB en producción y 0,2 GB en UAT. Al llegar al tope,
# Log Analytics deja de guardar registros hasta su hora de reinicio, también los de la alerta de seguridad: por eso hay una alerta al 80 %.
# En UAT no se acepta más de 0,2 GB: es el tope que decidió el dueño.
variable "registros_tope_diario_gb" {
  description = "Tope diario de ingesta de Log Analytics, en GB. Sin valor: 1 en producción y 0.2 en UAT. En UAT, como máximo 0.2. La alerta salta al 80 %."
  type        = number
  default     = null

  validation {
    condition     = coalesce(var.registros_tope_diario_gb, 1) > 0
    error_message = "El tope diario de Log Analytics es mayor que 0: sin tope (-1) no se acepta."
  }

  validation {
    condition     = var.ambiente != "uat" || coalesce(var.registros_tope_diario_gb, 0.2) <= 0.2
    error_message = "En UAT el tope diario de Log Analytics es de 0,2 GB como máximo (decisión del dueño del 2026-12-22)."
  }
}

# Azure acepta de 7 a 90 días. La protección contra el borrado sigue activa en los dos ambientes (S11).
variable "secretos_dias_de_retencion" {
  description = "Días que se puede recuperar el Key Vault después de eliminarlo. Sin valor: 90 en producción y 7 en UAT."
  type        = number
  default     = null

  validation {
    condition     = coalesce(var.secretos_dias_de_retencion, 7) >= 7 && coalesce(var.secretos_dias_de_retencion, 7) <= 90
    error_message = "La retención del Key Vault eliminado es de 7 a 90 días."
  }
}

# Una red por ambiente, sin emparejar (E11-INF 2.2, P1): las dos pueden usar el mismo rango porque nunca se conectan entre sí.
# Se parte en una /27 para el entorno de Container Apps (el mínimo con perfiles de carga de trabajo) y una /28 delegada a PostgreSQL.
variable "red_espacio_de_direcciones" {
  description = "Espacio de direcciones de la red virtual del ambiente: una /24 privada (RFC 1918). De ahí salen la /27 del entorno de Container Apps y la /28 delegada a PostgreSQL."
  type        = string
  default     = "10.60.0.0/24"

  validation {
    condition = (
      can(regex("^(10\\.[0-9]{1,3}|172\\.(1[6-9]|2[0-9]|3[01])|192\\.168)\\.[0-9]{1,3}\\.[0-9]{1,3}/24$", var.red_espacio_de_direcciones)) &&
      can(cidrhost(var.red_espacio_de_direcciones, 0)) &&
      try(cidrhost(var.red_espacio_de_direcciones, 0) == split("/", var.red_espacio_de_direcciones)[0], false)
    )
    error_message = "La red del ambiente es una /24 privada (10.x.x.0/24, 172.16-31.x.0/24 o 192.168.x.0/24) con la dirección de red, como 10.60.0.0/24."
  }
}

variable "api_replicas_minimas" {
  description = "Réplicas mínimas del API. Sin valor: 1 en producción y 0 en UAT. Con 0 se apaga sin tráfico y el primer pedido espera el arranque."
  type        = number
  default     = null

  validation {
    condition     = contains([0, 1], coalesce(var.api_replicas_minimas, 0))
    error_message = "Las réplicas mínimas del API son 0 o 1 (la máxima es 1)."
  }
}

# D-206 (2): la web, como el API, con 1 réplica mínima en producción y 0 en UAT.
variable "web_replicas_minimas" {
  description = "Réplicas mínimas de ca-web. Sin valor: 1 en producción y 0 en UAT. Con 0 se apaga sin tráfico y la primera visita espera el arranque."
  type        = number
  default     = null

  validation {
    condition     = contains([0, 1], coalesce(var.web_replicas_minimas, 0))
    error_message = "Las réplicas mínimas de la web son 0 o 1 (la máxima es 1)."
  }
}

variable "contenedor_cpu" {
  description = "vCPU de cada app y de cada trabajo (API, web, tareas, migrador y caj-psql)."
  type        = number
  default     = 0.25
}

variable "contenedor_memoria" {
  description = "Memoria de cada app y de cada trabajo; en Container Apps de consumo es el doble de la vCPU, en GiB."
  type        = string
  default     = "0.5Gi"
}

# Valores de cada ambiente cuando no se pasan. Si falta uat.tfvars, UAT no hereda los de producción (1 GB, 1 réplica, 90 días): toma los que
# decidió el dueño (el 2026-11-10, en D-206 (2) y el 2026-12-22).
locals {
  es_uat = var.ambiente == "uat"

  registros_dias_de_retencion = coalesce(var.registros_dias_de_retencion, local.es_uat ? 30 : 90)
  registros_tope_diario_gb    = coalesce(var.registros_tope_diario_gb, local.es_uat ? 0.2 : 1)
  secretos_dias_de_retencion  = coalesce(var.secretos_dias_de_retencion, local.es_uat ? 7 : 90)
  api_replicas_minimas        = coalesce(var.api_replicas_minimas, local.es_uat ? 0 : 1)
  web_replicas_minimas        = coalesce(var.web_replicas_minimas, local.es_uat ? 0 : 1)
}
