# Raíz de cada suscripción (E11-INF 2.17): lo que es de toda la suscripción y no de un ambiente. La aplica el dueño, una vez por
# suscripción, con su cuenta, antes de los bootstraps y de infra/azure: la de pago por uso (producción) y, por ahora, la Azure for
# Students del SENA (UAT), con oferta = "estudiante".
terraform {
  required_version = "= 1.13.2"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "= 5.11.0"
    }
  }

  # Estado local, un archivo por suscripción, en el equipo del dueño: suscripcion.tfstate para la de pago por uso y, con
  # -backend-config="path=suscripcion-estudiante.tfstate", otro para la del SENA. No depende de la cuenta de almacenamiento de
  # ningún ambiente: destruir un bootstrap no puede tocarlo (ver README).
  backend "local" {
    path = "suscripcion.tfstate"
  }
}

# Aquí, y solo aquí, se registran los proveedores de recursos (azurerm 5.11.0: resource_providers_to_register).
# No son recursos: el estado no los posee, nunca se desregistran y registrar dos veces no falla.
# Los bootstraps y infra/azure llevan resource_provider_registrations = "none".
provider "azurerm" {
  features {}
  subscription_id                 = var.subscription_id
  tenant_id                       = var.tenant_id
  resource_provider_registrations = "none"
  resource_providers_to_register  = local.proveedores
}
