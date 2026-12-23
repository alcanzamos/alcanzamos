# Un bootstrap por ambiente, en la suscripción de ese ambiente, cada uno con su grupo, su estado y su identidad de pipeline
# (E11-INF 2.17): mismos nombres que infra/azure. Producción va en la de pago por uso, en eastus2; UAT, por ahora, en la Azure for
# Students del SENA, en mexicocentral (decisión del dueño del 2026-12-22).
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
  # Cuenta del estado: única en todo Azure, de 3 a 24 letras minúsculas y números. Producción conserva stalcanzamostfeus2; UAT agrega «uat»
  # (stalcanzamostfuateus2 en eastus2, stalcanzamostfuatmxc en mexicocentral).
  cuenta_de_estado = "stalcanzamostf${var.ambiente == "uat" ? "uat" : ""}${local.region}"
  etiquetas = {
    proyecto = "alcanzamos"
    ambiente = var.ambiente
    origen   = "opentofu"
  }
}

resource "azurerm_resource_group" "principal" {
  name     = "rg-${local.sufijo}"
  location = var.ubicacion
  tags     = local.etiquetas
}

# Estado remoto de OpenTofu, sin acceso por clave compartida.
resource "azurerm_storage_account" "estado" {
  name                            = local.cuenta_de_estado
  resource_group_name             = azurerm_resource_group.principal.name
  location                        = azurerm_resource_group.principal.location
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  shared_access_key_enabled       = false
  allow_nested_items_to_be_public = false
  tags                            = local.etiquetas

  # Respaldo del estado: cada escritura deja una versión y lo borrado se
  # recupera durante 30 días.
  blob_properties {
    versioning_enabled = true

    delete_retention_policy {
      days = 30
    }

    container_delete_retention_policy {
      days = 30
    }
  }
}

resource "azurerm_storage_container" "estado" {
  name               = "tfstate"
  storage_account_id = azurerm_storage_account.estado.id
}
