# Servicio de IA del chat (CON-3, SC-E21-32, D-235): apagado por defecto, solo UAT, sin claves y con la versión del modelo fija.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {
  override_data {
    target = data.azurerm_client_config.actual
    values = {
      tenant_id = "66666666-7777-8888-9999-aaaaaaaaaaaa"
    }
  }

  # El grupo lo crea el bootstrap en la región del ambiente; los recursos toman su ubicación.
  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg"
      location = "mexicocentral"
    }
  }

  mock_data "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
      principal_id = "00000000-0000-0000-0000-000000000000"
      client_id    = "00000000-0000-0000-0000-000000000000"
    }
  }

  mock_resource "azurerm_key_vault" {
    defaults = {
      id        = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.KeyVault/vaults/kv"
      vault_uri = "https://kv.vault.azure.net/"
    }
  }

  mock_resource "azurerm_log_analytics_workspace" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.OperationalInsights/workspaces/log"
    }
  }

  mock_resource "azurerm_postgresql_flexible_server" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.DBforPostgreSQL/flexibleServers/psql"
    }
  }

  mock_resource "azurerm_container_app_environment" {
    defaults = {
      id                            = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.App/managedEnvironments/cae"
      custom_domain_verification_id = "VERIFICACION-DEL-ENTORNO"
    }
  }

  mock_resource "azurerm_virtual_network" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet"
    }
  }

  mock_resource "azurerm_subnet" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/vnet/subnets/snet"
    }
  }

  mock_resource "azurerm_private_dns_zone" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Network/privateDnsZones/zona.postgres.database.azure.com"
    }
  }

  mock_resource "azurerm_monitor_action_group" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.Insights/actionGroups/ag"
    }
  }

  mock_resource "azurerm_container_app_job" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.App/jobs/caj"
    }
  }

  mock_resource "azurerm_cognitive_account" {
    defaults = {
      id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/aif"
    }
  }
}

variables {
  subscription_id           = "11111111-2222-3333-4444-555555555555"
  tenant_id                 = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  ambiente                  = "uat"
  ubicacion                 = "mexicocentral"
  dominio_de_correo         = "avisos-uat.alcanzamos.co"
  imagen_api                = "ghcr.io/alcanzamos/alcanzamos-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
  imagen_web                = "ghcr.io/alcanzamos/alcanzamos-web@sha256:1111111111111111111111111111111111111111111111111111111111111111"
  imagen_psql               = "ghcr.io/alcanzamos/alcanzamos-psql@sha256:2222222222222222222222222222222222222222222222222222222222222222"
  ghcr_usuario              = "usuario-de-prueba"
  presupuesto_del_grupo_usd = 10
}

# Sin ia_del_chat no se crea nada de esto: el plan de UAT queda como antes.
run "sin_ia_por_defecto" {
  command = plan

  assert {
    condition = alltrue([
      length(azurerm_cognitive_account.ia) == 0,
      length(azurerm_cognitive_account_project.ia) == 0,
      length(azurerm_cognitive_deployment.ia) == 0,
      output.ia_del_chat == null,
    ])
    error_message = "El servicio de IA no se crea si no se pide."
  }
}

run "uat_con_ia" {
  command = plan

  variables {
    ia_del_chat = true
  }

  assert {
    condition = alltrue([
      azurerm_cognitive_account.ia["chat"].name == "aif-alcanzamos-uat-spc",
      azurerm_cognitive_account.ia["chat"].location == "spaincentral",
      azurerm_cognitive_account.ia["chat"].resource_group_name == "rg-alcanzamos-uat-mxc",
      azurerm_cognitive_account.ia["chat"].kind == "AIServices",
      azurerm_cognitive_account.ia["chat"].sku_name == "S0",
      azurerm_cognitive_account.ia["chat"].project_management_enabled,
      azurerm_cognitive_account.ia["chat"].tags == tomap(local.etiquetas),
      azurerm_cognitive_account_project.ia["chat"].location == "spaincentral",
    ])
    error_message = "La cuenta de IA de UAT va en Spain Central, en el grupo de UAT y con sus etiquetas."
  }

  # Solo entra una identidad con su rol: sin claves y con el subdominio que exige la autenticación de Entra.
  assert {
    condition = alltrue([
      azurerm_cognitive_account.ia["chat"].local_auth_enabled == false,
      azurerm_cognitive_account.ia["chat"].custom_subdomain_name == "aif-alcanzamos-uat-spc",
    ])
    error_message = "El servicio de IA no acepta claves."
  }

  assert {
    condition = alltrue([
      azurerm_cognitive_deployment.ia["chat"].name == "gpt-oss-120b",
      azurerm_cognitive_deployment.ia["chat"].model[0].format == "OpenAI-OSS",
      azurerm_cognitive_deployment.ia["chat"].model[0].name == "gpt-oss-120b",
      azurerm_cognitive_deployment.ia["chat"].model[0].version == "4",
      azurerm_cognitive_deployment.ia["chat"].version_upgrade_option == "NoAutoUpgrade",
      azurerm_cognitive_deployment.ia["chat"].sku[0].name == "GlobalStandard",
      azurerm_cognitive_deployment.ia["chat"].sku[0].capacity == 10,
    ])
    error_message = "El modelo es gpt-oss-120b, con la versión fija, GlobalStandard y 10.000 tokens por minuto."
  }

  assert {
    condition     = output.ia_del_chat == { url = "https://aif-alcanzamos-uat-spc.openai.azure.com/openai/v1/", modelo = "gpt-oss-120b" }
    error_message = "La salida da la dirección y el modelo que usará el API."
  }

  # Crear el servicio no enciende la IA: el API no recibe nada nuevo hasta CON-2.
  assert {
    condition     = alltrue([for e in azurerm_container_app.api.template[0].container[0].env : !startswith(e.name, "IA_")])
    error_message = "El API no recibe variables de IA en CON-3."
  }
}

# En producción el recurso no existe (D-235).
run "produccion_no_admite_ia" {
  command = plan

  variables {
    ambiente                  = "produccion"
    ubicacion                 = "eastus2"
    dominio_de_correo         = "avisos.alcanzamos.co"
    postgres_zona             = "1"
    presupuesto_del_grupo_usd = 24
    ia_del_chat               = true
  }

  expect_failures = [var.ia_del_chat]
}

run "capacidad_mayor_se_rechaza" {
  command = plan

  variables {
    ia_del_chat                   = true
    ia_miles_de_tokens_por_minuto = 21
  }

  expect_failures = [var.ia_miles_de_tokens_por_minuto]
}

run "capacidad_cero_se_rechaza" {
  command = plan

  variables {
    ia_del_chat                   = true
    ia_miles_de_tokens_por_minuto = 0
  }

  expect_failures = [var.ia_miles_de_tokens_por_minuto]
}

run "capacidad_con_decimales_se_rechaza" {
  command = plan

  variables {
    ia_del_chat                   = true
    ia_miles_de_tokens_por_minuto = 1.5
  }

  expect_failures = [var.ia_miles_de_tokens_por_minuto]
}

# Lo que se escribe en el chat no va a Log Analytics (D-228) ni hay claves en el código.
run "sin_diagnosticos_ni_claves" {
  command = plan

  assert {
    condition = alltrue([
      for f in fileset(path.module, "*.tf") :
      !can(regex("azurerm_monitor_diagnostic_setting|primary_access_key|secondary_access_key", file("${path.module}/${f}")))
    ])
    error_message = "El servicio de IA no manda registros de diagnóstico y nadie lee sus claves."
  }
}
