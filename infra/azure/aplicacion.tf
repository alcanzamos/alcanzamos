# Container Apps de consumo: el API, la web y los trabajos de tareas, migraciones y acceso de emergencia (E11-DAR §6.1, ADR-006 §5, E11-INF 2.16).
resource "azurerm_container_app_environment" "entorno" {
  name                = "cae-${local.sufijo}"
  location            = data.azurerm_resource_group.principal.location
  resource_group_name = data.azurerm_resource_group.principal.name
  # azurerm 5.x solo acepta el espacio de trabajo con el destino explícito (falló así en el primer apply de UAT).
  logs_destination           = "log-analytics"
  log_analytics_workspace_id = azurerm_log_analytics_workspace.registros.id
  infrastructure_subnet_id   = azurerm_subnet.entorno.id
  tags                       = local.etiquetas

  # Solo consumo (D-205 (2)): ningún perfil dedicado, así que no se paga capacidad reservada.
  workload_profile {
    name                  = local.perfil_de_consumo
    workload_profile_type = "Consumption"
  }
}

locals {
  perfil_de_consumo = "Consumption"

  # La base se conecta solo con la identidad administrada: ni una URL de conexión ni una contraseña, y siempre con verify-full.
  # El API se niega a arrancar en Azure si recibe la URL (src/bd); una prueba de infra/azure prohíbe que vuelva a estar aquí.
  variables_api = {
    PGHOST           = azurerm_postgresql_flexible_server.datos.fqdn
    PGDATABASE       = azurerm_postgresql_flexible_server_database.alcanzamos.name
    PGUSER           = data.azurerm_user_assigned_identity.api.name
    PGSSLMODE        = "verify-full"
    AZURE_CLIENT_ID  = data.azurerm_user_assigned_identity.api.client_id
    CORREO_SMTP      = "smtp.zeptomail.com:587"
    CORREO_USUARIO   = var.correo_usuario
    CORREO_REMITENTE = local.correo_remitente
    # El pie de cada correo y el origen de la web: base de los enlaces de los correos, único origen con CORS y el que acepta la defensa contra CSRF.
    CORREO_PRIVACIDAD = var.correo_privacidad
    URL_PUBLICA       = "https://${local.dominio_de_la_web}"
  }

  # El trabajo de tareas se conecta con su propia identidad: cambian PGUSER y AZURE_CLIENT_ID; el resto es igual al del API.
  variables_tareas = merge(local.variables_api, {
    PGUSER          = data.azurerm_user_assigned_identity.tareas.name
    AZURE_CLIENT_ID = data.azurerm_user_assigned_identity.tareas.client_id
  })

  # El migrador entra como administrador de Entra con su propia identidad y no necesita el correo: solo la conexión y la lista de roles.
  # ROLES_DE_APLICACION es la lista de pares <nombre de la identidad>=<object id> para los que crea un rol de PostgreSQL: uno por identidad y
  # con su nombre, que es el PGUSER de la pieza (api y tareas); nunca un rol compartido (E11-INF 2.4). Reemplaza las variables de un solo rol que tenía el migrador.
  roles_de_aplicacion = join(",", [
    for i in [data.azurerm_user_assigned_identity.api, data.azurerm_user_assigned_identity.tareas] : "${i.name}=${i.principal_id}"
  ])

  variables_migrar = {
    PGHOST              = azurerm_postgresql_flexible_server.datos.fqdn
    PGDATABASE          = azurerm_postgresql_flexible_server_database.alcanzamos.name
    PGUSER              = data.azurerm_user_assigned_identity.migrador.name
    PGSSLMODE           = "verify-full"
    AZURE_CLIENT_ID     = data.azurerm_user_assigned_identity.migrador.client_id
    ROLES_DE_APLICACION = local.roles_de_aplicacion
  }

  # caj-psql entra como el otro administrador de Entra, con su identidad: pide su token dentro del contenedor (IDENTITY_ENDPOINT), con
  # AZURE_CLIENT_ID para elegir la identidad. Nadie le pasa un token (E11-INF 2.3 bis) y no recibe nada del correo.
  variables_psql = {
    PGHOST          = azurerm_postgresql_flexible_server.datos.fqdn
    PGDATABASE      = azurerm_postgresql_flexible_server_database.alcanzamos.name
    PGUSER          = data.azurerm_user_assigned_identity.psql.name
    PGSSLMODE       = "verify-full"
    AZURE_CLIENT_ID = data.azurerm_user_assigned_identity.psql.client_id
  }

  # Remitente aprobado (D-120): no-responder@<dominio de correo del ambiente>, salvo que se pase otro del mismo dominio.
  correo_remitente = coalesce(var.correo_remitente, "no-responder@${var.dominio_de_correo}")

  # Dominios propios (E11-INF 2.7): app y api en producción, app-uat y api-uat en UAT.
  dominio_de_la_web = coalesce(var.dominio_de_la_web, var.ambiente == "produccion" ? "app.alcanzamos.co" : "app-uat.alcanzamos.co")
  dominio_del_api   = coalesce(var.dominio_del_api, var.ambiente == "produccion" ? "api.alcanzamos.co" : "api-uat.alcanzamos.co")

  # Token read:packages de ghcr.io en el Key Vault del ambiente (D-200 (9)(a)). Sin versión: Container Apps toma la
  # última, así renovar el token es solo cargar una versión nueva. El dueño carga el valor; OpenTofu no lo conoce.
  ghcr_secreto_en_key_vault = "${azurerm_key_vault.secretos.vault_uri}secrets/${var.ghcr_nombre_del_secreto}"

  # Contraseña de SMTP de Zoho CPaaS (US-80), también en el Key Vault del ambiente y sin versión. El dueño carga el valor
  # (README); OpenTofu no lo conoce, y el API la recibe en CORREO_CONTRASENA como referencia al secreto, nunca por valor.
  correo_secreto_en_key_vault = "${azurerm_key_vault.secretos.vault_uri}secrets/${var.correo_nombre_del_secreto}"
}

resource "azurerm_container_app" "api" {
  name                         = "ca-api-${local.sufijo}"
  container_app_environment_id = azurerm_container_app_environment.entorno.id
  resource_group_name          = data.azurerm_resource_group.principal.name
  revision_mode                = "Single"
  workload_profile_name        = local.perfil_de_consumo
  tags                         = local.etiquetas

  identity {
    type         = "UserAssigned"
    identity_ids = [data.azurerm_user_assigned_identity.api.id]
  }

  # Paquete privado: la identidad del API lee el token del Key Vault (su rol sobre el secreto lo asigna el dueño con infra/secretos).
  secret {
    name                = var.ghcr_nombre_del_secreto
    key_vault_secret_id = local.ghcr_secreto_en_key_vault
    identity            = data.azurerm_user_assigned_identity.api.id
  }

  secret {
    name                = var.correo_nombre_del_secreto
    key_vault_secret_id = local.correo_secreto_en_key_vault
    identity            = data.azurerm_user_assigned_identity.api.id
  }

  registry {
    server               = "ghcr.io"
    username             = var.ghcr_usuario
    password_secret_name = var.ghcr_nombre_del_secreto
  }

  template {
    min_replicas = local.api_replicas_minimas
    max_replicas = 1

    container {
      name   = "api"
      image  = var.imagen_api
      cpu    = var.contenedor_cpu
      memory = var.contenedor_memoria

      dynamic "env" {
        for_each = local.variables_api
        content {
          name  = env.key
          value = env.value
        }
      }

      # La contraseña va solo como referencia al secreto de arriba, nunca con valor.
      env {
        name        = "CORREO_CONTRASENA"
        secret_name = var.correo_nombre_del_secreto
      }
    }
  }

  ingress {
    external_enabled = true
    target_port      = 8080
    transport        = "auto"

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }
}

# La web (E11-INF 2.16): un servidor de archivos estáticos con su propia imagen y su propia identidad, que solo lee ghcr-lectura (D-206 (7)).
# Arma /config.json con API_URL al arrancar y no arranca sin ella; /salud responde sin tocar nada más.
resource "azurerm_container_app" "web" {
  name                         = "ca-web-${local.sufijo}"
  container_app_environment_id = azurerm_container_app_environment.entorno.id
  resource_group_name          = data.azurerm_resource_group.principal.name
  revision_mode                = "Single"
  workload_profile_name        = local.perfil_de_consumo
  tags                         = local.etiquetas

  identity {
    type         = "UserAssigned"
    identity_ids = [data.azurerm_user_assigned_identity.web.id]
  }

  secret {
    name                = var.ghcr_nombre_del_secreto
    key_vault_secret_id = local.ghcr_secreto_en_key_vault
    identity            = data.azurerm_user_assigned_identity.web.id
  }

  registry {
    server               = "ghcr.io"
    username             = var.ghcr_usuario
    password_secret_name = var.ghcr_nombre_del_secreto
  }

  template {
    min_replicas = local.web_replicas_minimas
    # Como el API, una réplica como máximo: solo sirve archivos estáticos, y el tope limita el costo y el abuso. Se sube junto con el
    # máximo del API cuando haya carga (decisión del dueño del 2026-12-22).
    max_replicas = 1

    container {
      name   = "web"
      image  = var.imagen_web
      cpu    = var.contenedor_cpu
      memory = var.contenedor_memoria

      env {
        name  = "API_URL"
        value = "https://${local.dominio_del_api}"
      }

      startup_probe {
        transport = "HTTP"
        port      = 8080
        path      = "/salud"
      }

      liveness_probe {
        transport = "HTTP"
        port      = 8080
        path      = "/salud"
      }

      readiness_probe {
        transport = "HTTP"
        port      = 8080
        path      = "/salud"
      }
    }
  }

  # Solo HTTPS: la entrada redirige HTTP a HTTPS (HSTS lo agrega el servidor de la web).
  ingress {
    external_enabled           = true
    allow_insecure_connections = false
    target_port                = 8080
    transport                  = "auto"

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }
}

# Dominios propios con el certificado administrado de Azure (gratis). Azure valida el CNAME y el TXT asuid que el dueño carga en Cloudflare
# con la salida registros_dns; por eso se crean solo con dominios_propios = true. OpenTofu crea el dominio y el certificado, pero no los
# enlaza: en azurerm 5.11.0 el certificado administrado del dominio (container_app_environment_managed_certificate_id) es solo de lectura.
# El enlace es un paso a mano obligatorio, `az containerapp hostname bind` para la web y para el API (README), y por eso esos dos campos no
# se toman como un cambio. Para volver a dominios_propios = false, primero se quita el enlace (README): Azure no borra un certificado en uso.
resource "azurerm_container_app_custom_domain" "propio" {
  for_each = var.dominios_propios ? { web = local.dominio_de_la_web, api = local.dominio_del_api } : {}

  name             = each.value
  container_app_id = each.key == "web" ? azurerm_container_app.web.id : azurerm_container_app.api.id

  lifecycle {
    ignore_changes = [certificate_binding_type, container_app_environment_certificate_id]
  }
}

resource "azurerm_container_app_environment_managed_certificate" "propio" {
  for_each = azurerm_container_app_custom_domain.propio

  name                         = "cert-${each.key}-${local.sufijo}"
  container_app_environment_id = azurerm_container_app_environment.entorno.id
  subject_name                 = each.value.name
  domain_control_validation    = "CNAME"
  tags                         = local.etiquetas
}

# Tareas: la misma imagen con el comando «tareas». En producción, cada 15 minutos (UTC); en UAT no hay cron y se corre solo a mano
# (decisión del dueño del 2026-12-22): así no enciende PostgreSQL de UAT ni manda avisos cuando nadie prueba.
resource "azurerm_container_app_job" "tareas" {
  name                         = "caj-tareas-${local.sufijo}"
  location                     = data.azurerm_resource_group.principal.location
  resource_group_name          = data.azurerm_resource_group.principal.name
  container_app_environment_id = azurerm_container_app_environment.entorno.id
  replica_timeout_in_seconds   = 300
  replica_retry_limit          = 1
  workload_profile_name        = local.perfil_de_consumo
  tags                         = local.etiquetas

  identity {
    type         = "UserAssigned"
    identity_ids = [data.azurerm_user_assigned_identity.tareas.id]
  }

  secret {
    name                = var.ghcr_nombre_del_secreto
    key_vault_secret_id = local.ghcr_secreto_en_key_vault
    identity            = data.azurerm_user_assigned_identity.tareas.id
  }

  secret {
    name                = var.correo_nombre_del_secreto
    key_vault_secret_id = local.correo_secreto_en_key_vault
    identity            = data.azurerm_user_assigned_identity.tareas.id
  }

  registry {
    server               = "ghcr.io"
    username             = var.ghcr_usuario
    password_secret_name = var.ghcr_nombre_del_secreto
  }

  dynamic "schedule_trigger_config" {
    for_each = var.ambiente == "produccion" ? ["*/15 * * * *"] : []
    content {
      cron_expression = schedule_trigger_config.value
    }
  }

  dynamic "manual_trigger_config" {
    for_each = var.ambiente == "produccion" ? [] : [1]
    content {
      parallelism              = 1
      replica_completion_count = 1
    }
  }

  template {
    container {
      name    = "tareas"
      image   = var.imagen_api
      command = ["/alcanzamos", "tareas"]
      cpu     = var.contenedor_cpu
      memory  = var.contenedor_memoria

      dynamic "env" {
        for_each = local.variables_tareas
        content {
          name  = env.key
          value = env.value
        }
      }

      # La contraseña va solo como referencia al secreto de arriba, nunca con valor.
      env {
        name        = "CORREO_CONTRASENA"
        secret_name = var.correo_nombre_del_secreto
      }
    }
  }
}

# Migraciones: la misma imagen con el comando «migrar», solo a mano. Se conecta con la identidad del migrador (administradora de Entra de
# PostgreSQL) y, después de migrar, crea el rol de cada identidad de ROLES_DE_APLICACION con solo lo que el API necesita.
resource "azurerm_container_app_job" "migrar" {
  name                         = "caj-migrar-${local.sufijo}"
  location                     = data.azurerm_resource_group.principal.location
  resource_group_name          = data.azurerm_resource_group.principal.name
  container_app_environment_id = azurerm_container_app_environment.entorno.id
  replica_timeout_in_seconds   = 600
  replica_retry_limit          = 0
  workload_profile_name        = local.perfil_de_consumo
  tags                         = local.etiquetas

  identity {
    type         = "UserAssigned"
    identity_ids = [data.azurerm_user_assigned_identity.migrador.id]
  }

  secret {
    name                = var.ghcr_nombre_del_secreto
    key_vault_secret_id = local.ghcr_secreto_en_key_vault
    identity            = data.azurerm_user_assigned_identity.migrador.id
  }

  registry {
    server               = "ghcr.io"
    username             = var.ghcr_usuario
    password_secret_name = var.ghcr_nombre_del_secreto
  }

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }

  template {
    container {
      name    = "migrar"
      image   = var.imagen_api
      command = ["/alcanzamos", "migrar"]
      cpu     = var.contenedor_cpu
      memory  = var.contenedor_memoria

      dynamic "env" {
        for_each = local.variables_migrar
        content {
          name  = env.key
          value = env.value
        }
      }
    }
  }
}

# Acceso de emergencia a la base (E11-INF 2.3 bis): un trabajo manual dentro de la red, con su propia identidad (la otra administradora de
# Entra de PostgreSQL). Solo lee ghcr-lectura, para bajar su imagen. Lo arranca el dueño con el script versionado como argumento de la
# ejecución; sin argumentos solo muestra la versión de psql. Cada arranque dispara una alerta (alertas.tf).
resource "azurerm_container_app_job" "psql" {
  name                         = "caj-psql-${local.sufijo}"
  location                     = data.azurerm_resource_group.principal.location
  resource_group_name          = data.azurerm_resource_group.principal.name
  container_app_environment_id = azurerm_container_app_environment.entorno.id
  replica_timeout_in_seconds   = 1800
  replica_retry_limit          = 0
  workload_profile_name        = local.perfil_de_consumo
  tags                         = local.etiquetas

  identity {
    type         = "UserAssigned"
    identity_ids = [data.azurerm_user_assigned_identity.psql.id]
  }

  secret {
    name                = var.ghcr_nombre_del_secreto
    key_vault_secret_id = local.ghcr_secreto_en_key_vault
    identity            = data.azurerm_user_assigned_identity.psql.id
  }

  registry {
    server               = "ghcr.io"
    username             = var.ghcr_usuario
    password_secret_name = var.ghcr_nombre_del_secreto
  }

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }

  template {
    # Cómo pide el token de Entra y qué script corre lo define el pipeline de despliegue (decisión del dueño del 2026-12-22). Hasta
    # entonces, solo muestra la versión de psql.
    container {
      name    = "psql"
      image   = var.imagen_psql
      command = ["psql"]
      args    = ["--version"]
      cpu     = var.contenedor_cpu
      memory  = var.contenedor_memoria

      dynamic "env" {
        for_each = local.variables_psql
        content {
          name  = env.key
          value = env.value
        }
      }
    }
  }
}
