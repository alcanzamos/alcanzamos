variable "subscription_id" {
  description = "Suscripción del ambiente: la de pago por uso en producción; en UAT, por ahora, la Azure for Students del SENA. Se pasa al aplicar."
  type        = string
}

# Inquilino de Entra de la suscripción. Sin valor, el del inicio de sesión. Se pasa para que el proveedor no entre a otro inquilino por error.
variable "tenant_id" {
  description = "ID (GUID) del inquilino de Entra de la suscripción del ambiente. Sin valor, el de la sesión de Azure o el de la conexión federada."
  type        = string
  default     = null

  validation {
    condition     = var.tenant_id == null || can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", coalesce(var.tenant_id, "-")))
    error_message = "El inquilino es un GUID (8-4-4-4-12 hexadecimales), no un nombre de dominio."
  }
}

# Solo por digest (D-200 (8)(b)): UAT despliega el digest que construyó el pipeline y producción, ese mismo digest.
# Una etiqueta, aunque sea de versión, puede moverse a otra imagen: se rechaza en los dos ambientes.
variable "imagen_api" {
  description = "Imagen del API en GitHub Container Registry (D-076), solo por digest: ghcr.io/alcanzamos/alcanzamos-api@sha256:<64 hex>. En UAT la pasa el pipeline despliegue, del artefacto imagenes; en producción, la etapa de producción de ese pipeline, que todavía no existe."
  type        = string

  validation {
    condition     = can(regex("^ghcr\\.io/alcanzamos/alcanzamos-api@sha256:[0-9a-f]{64}$", var.imagen_api))
    error_message = "La imagen va solo por digest: ghcr.io/alcanzamos/alcanzamos-api@sha256:<64 caracteres hexadecimales en minúscula>. No se acepta una etiqueta (D-200 (8)(b))."
  }
}

# La web va en su propia imagen (E11-INF 2.16), también solo por digest: el mismo que se probó en UAT pasa a producción.
variable "imagen_web" {
  description = "Imagen de ca-web en GitHub Container Registry, solo por digest: ghcr.io/alcanzamos/alcanzamos-web@sha256:<64 hex>. En UAT la pasa el pipeline despliegue, del artefacto imagenes; en producción, la etapa de producción de ese pipeline, que todavía no existe."
  type        = string

  validation {
    condition     = can(regex("^ghcr\\.io/alcanzamos/alcanzamos-web@sha256:[0-9a-f]{64}$", var.imagen_web))
    error_message = "La imagen de la web va solo por digest: ghcr.io/alcanzamos/alcanzamos-web@sha256:<64 caracteres hexadecimales en minúscula>. No se acepta una etiqueta (D-200 (8)(b))."
  }
}

# caj-psql usa la copia privada de la imagen oficial de PostgreSQL 18 en ghcr.io (E11-INF 2.3 bis, nota del 2026-11-20 de D-207). La publica
# el pipeline de imágenes, por digest y con la regla de los 7 días, y escribe imagen_psql en su artefacto imagenes.tfvars. El pipeline despliegue
# la toma solo de ese artefacto; en una aplicación a mano, el dueño la pasa con -var. No tiene valor por defecto.
variable "imagen_psql" {
  description = "Imagen de caj-psql, la copia privada de PostgreSQL 18 en ghcr.io, solo por digest: ghcr.io/alcanzamos/alcanzamos-psql@sha256:<64 hex>."
  type        = string

  validation {
    condition     = can(regex("^ghcr\\.io/alcanzamos/alcanzamos-psql@sha256:[0-9a-f]{64}$", var.imagen_psql))
    error_message = "La imagen de caj-psql va solo por digest: ghcr.io/alcanzamos/alcanzamos-psql@sha256:<64 caracteres hexadecimales en minúscula>."
  }
}

# Dominios propios (E11-INF 2.7 y 2.16): la web en app y app-uat, el API en api y api-uat, todos de alcanzamos.co, «DNS only» en Cloudflare y con
# el certificado administrado de Azure. Sin valor, se arman con el ambiente; si se pasan, siguen la misma regla que el dominio de correo.
variable "dominio_de_la_web" {
  description = "Dominio propio de ca-web: app.alcanzamos.co en producción y app-uat.alcanzamos.co en UAT. Es también URL_PUBLICA del API."
  type        = string
  default     = null

  validation {
    condition     = var.dominio_de_la_web == null || (can(regex("^app(-[a-z0-9]+)?\\.alcanzamos\\.co$", coalesce(var.dominio_de_la_web, "-"))) && (var.ambiente == "produccion") == (var.dominio_de_la_web == "app.alcanzamos.co"))
    error_message = "Producción usa app.alcanzamos.co; UAT, su propio subdominio (app-uat.alcanzamos.co)."
  }
}

variable "dominio_del_api" {
  description = "Dominio propio de ca-api: api.alcanzamos.co en producción y api-uat.alcanzamos.co en UAT. Es también API_URL de ca-web."
  type        = string
  default     = null

  validation {
    condition     = var.dominio_del_api == null || (can(regex("^api(-[a-z0-9]+)?\\.alcanzamos\\.co$", coalesce(var.dominio_del_api, "-"))) && (var.ambiente == "produccion") == (var.dominio_del_api == "api.alcanzamos.co"))
    error_message = "Producción usa api.alcanzamos.co; UAT, su propio subdominio (api-uat.alcanzamos.co)."
  }
}

# Azure solo enlaza un dominio propio si ya ve en el DNS su CNAME y su TXT asuid. Esos valores salen de la primera aplicación (salida
# registros_dns); el dueño los carga en Cloudflare y recién entonces pasa esta variable a true y vuelve a aplicar. Después enlaza a mano cada
# certificado con su dominio, y antes de volver a false quita ese enlace (README, «Orden de aplicación del dueño»).
variable "dominios_propios" {
  description = "Crea los dominios propios de ca-web y ca-api y su certificado administrado; el enlace entre los dos es un paso a mano. false hasta que el dueño cargue los registros de la salida registros_dns en Cloudflare."
  type        = bool
  default     = false
}

# D-206 (4): un presupuesto por grupo de recursos, para ver qué ambiente gasta. El monto lo fija el dueño en el archivo de variables de
# cada ambiente: 10 USD en UAT y 15 USD en producción (decisión del dueño del 2026-12-22). No tiene valor por defecto.
variable "presupuesto_del_grupo_usd" {
  description = "Monto mensual en USD del presupuesto del grupo de recursos del ambiente. Avisa al 50, 75, 90 y 100 % y por gasto previsto al 100 %; no detiene nada."
  type        = number

  validation {
    condition     = var.presupuesto_del_grupo_usd > 0
    error_message = "El presupuesto del grupo es un monto en USD mayor que 0."
  }
}

# El paquete de ghcr.io es privado (D-200 (9)(a)): Container Apps baja la imagen con un token clásico read:packages
# guardado en el Key Vault del ambiente y leído con la identidad de cada pieza (API, web, tareas, migrador y caj-psql). El valor nunca pasa por OpenTofu.
variable "ghcr_usuario" {
  description = "Usuario de GitHub dueño del token read:packages con el que Container Apps baja la imagen de ghcr.io."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9]([A-Za-z0-9-]{0,37}[A-Za-z0-9])?$", var.ghcr_usuario))
    error_message = "El usuario de GitHub no puede ir vacío: de 1 a 39 letras, números o guiones, sin guion al inicio ni al final."
  }
}

variable "ghcr_nombre_del_secreto" {
  description = "Nombre del secreto del Key Vault del ambiente con el token read:packages de ghcr.io. También nombra el secreto en Container Apps."
  type        = string
  default     = "ghcr-lectura"

  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]{0,125}[a-z0-9])?$", var.ghcr_nombre_del_secreto))
    error_message = "El nombre del secreto va en minúsculas, números y guiones, sin guion al inicio ni al final (Key Vault y Container Apps)."
  }
}

# Correo por Zoho CPaaS (D-205 (6), US-80): SMTP autenticado contra smtp.zeptomail.com:587 después de STARTTLS. Servidor y puerto
# son fijos en aplicacion.tf. La contraseña (el «Send Mail Token» del agente de envío del ambiente) vive en el Key Vault y la
# carga el dueño por la entrada estándar; el valor nunca pasa por OpenTofu ni por el estado.
variable "correo_remitente" {
  description = "Remitente de los correos (CORREO_REMITENTE): no-responder@avisos-uat.alcanzamos.co en UAT y no-responder@avisos.alcanzamos.co en producción (D-120). Sin valor, se arma con dominio_de_correo; si se pasa, tiene que ser de ese dominio."
  type        = string
  default     = null

  validation {
    condition     = var.correo_remitente == null || can(regex("^[a-z0-9][a-z0-9._-]*@${replace(var.dominio_de_correo, ".", "\\.")}$", var.correo_remitente))
    error_message = "El remitente es <usuario>@<dominio_de_correo>, en minúsculas y del mismo dominio de correo del ambiente."
  }
}

# Pie de cada correo (D-120, RF-060): la dirección donde escribir sobre los datos. La misma en los dos ambientes.
variable "correo_privacidad" {
  description = "Dirección del pie de cada correo (CORREO_PRIVACIDAD), donde escribir sobre los datos: privacidad@alcanzamos.co (D-120, RF-060)."
  type        = string
  default     = "privacidad@alcanzamos.co"

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9._-]*@[a-z0-9-]+(\\.[a-z0-9-]+)+$", var.correo_privacidad))
    error_message = "La dirección de privacidad es <usuario>@<dominio>, en minúsculas."
  }
}

variable "correo_usuario" {
  description = "Usuario de SMTP del agente de envío de Zoho CPaaS (CORREO_USUARIO). Siempre es emailapikey; no es un secreto."
  type        = string
  default     = "emailapikey"

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9._-]*$", var.correo_usuario))
    error_message = "El usuario de SMTP no puede ir vacío: letras, números, punto, guion y guion bajo."
  }
}

variable "correo_nombre_del_secreto" {
  description = "Nombre del secreto del Key Vault del ambiente con la contraseña de SMTP de Zoho CPaaS. También nombra el secreto en Container Apps y es el que CORREO_CONTRASENA referencia."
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

# O-5 (D-120): más de 10 eventos de un mismo tipo en 15 minutos, por correo.
variable "alerta_umbral" {
  description = "Eventos de un mismo tipo que se pueden tolerar en la ventana; la alerta salta con más (O-5, D-120)."
  type        = number
  default     = 10
}

variable "alerta_ventana" {
  description = "Ventana de evaluación en formato ISO 8601 (O-5, D-120)."
  type        = string
  default     = "PT15M"
}

variable "alerta_correo" {
  description = "Correo que recibe el aviso de la alerta (O-5, D-120)."
  type        = string
  default     = "andres@alcanzamos.co"
}
