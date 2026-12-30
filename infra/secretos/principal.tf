# Rol de lectura de cada secreto, con alcance en el secreto y no en el Key Vault ni en el grupo (E11-INF 2.5, 2.14;
# D-205 (5)), y el rol con el que el dueño carga y rota los secretos, el único con alcance en el Key Vault completo (P9).
# Nada aquí crea el Key Vault, las identidades ni los secretos, y nada lee el valor de un secreto.
# Mismos nombres que infra/azure y el bootstrap: el Key Vault es kv-<sufijo> y las identidades, id-alcanzamos-<rol>-<ambiente>-<región>.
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

  # Quién lee qué (E11-INF 2.5): el token de ghcr.io lo necesita toda pieza que baja una imagen de un paquete privado
  # (API, web, tareas y migrador, y caj-psql, que usa la copia privada alcanzamos-psql de la imagen de PostgreSQL). La
  # contraseña de CPaaS solo la usan las piezas que mandan correo: el API y las tareas.
  lectores = {
    ghcr   = ["api", "web", "tareas", "migrador", "psql"]
    correo = ["api", "tareas"]
  }
  nombres_de_secreto = {
    ghcr   = var.ghcr_nombre_del_secreto
    correo = var.correo_nombre_del_secreto
  }
  identidades_que_leen = toset(flatten(values(local.lectores)))

  # Una asignación por identidad y secreto: «ghcr-api», «correo-tareas», etc.
  lecturas = merge([
    for secreto, identidades in local.lectores : {
      for identidad in identidades : "${secreto}-${identidad}" => { secreto = secreto, identidad = identidad }
    }
  ]...)
}

# El Key Vault lo crea infra/azure. Solo se lee (control del recurso, sin acceso a los secretos).
data "azurerm_key_vault" "boveda" {
  name                = "kv-${local.sufijo}"
  resource_group_name = "rg-${local.sufijo}"
}

# Las identidades las crea el bootstrap.
data "azurerm_user_assigned_identity" "lectora" {
  for_each = local.identidades_que_leen

  name                = "id-alcanzamos-${each.key}-${local.abreviatura[var.ambiente]}-${local.region}"
  resource_group_name = "rg-${local.sufijo}"
}

# Este rol solo deja leer el valor de un secreto: no deja escribirlo, listarlo ni administrar el Key Vault.
# Si el secreto no existe todavía, Azure rechaza la asignación: primero se carga el valor (ver el README).
resource "azurerm_role_assignment" "lectura" {
  for_each = local.lecturas

  scope                = "${data.azurerm_key_vault.boveda.id}/secrets/${local.nombres_de_secreto[each.value.secreto]}"
  role_definition_name = "Key Vault Secrets User"
  principal_id         = data.azurerm_user_assigned_identity.lectora[each.value.identidad].principal_id
  principal_type       = "ServicePrincipal"
}

# El dueño carga y rota los secretos con su cuenta (az keyvault secret set). Es la única asignación sobre el Key Vault completo:
# las de lectura van sobre cada secreto. Con el firewall del Key Vault cerrado, además habilita su IP solo mientras carga (ver el README).
# El pipeline no tiene ningún rol aquí.
resource "azurerm_role_assignment" "carga_del_dueno" {
  scope                = data.azurerm_key_vault.boveda.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = var.dueno_object_id
  principal_type       = "User"
}

# El API usa el servicio de IA del chat con su identidad (CON-3, D-235): solo UAT y solo si ia_del_chat = true. El rol deja llamar al modelo;
# no deja leer claves (el servicio no las acepta), ni desplegar, ni cambiar nada. Ninguna otra identidad lo recibe.
data "azurerm_cognitive_account" "ia" {
  for_each = var.ia_del_chat ? { chat = true } : {}

  name                = "aif-alcanzamos-uat-spc"
  resource_group_name = "rg-${local.sufijo}"
}

resource "azurerm_role_assignment" "ia" {
  for_each = data.azurerm_cognitive_account.ia

  scope                = each.value.id
  role_definition_name = "Cognitive Services OpenAI User"
  principal_id         = data.azurerm_user_assigned_identity.lectora["api"].principal_id
  principal_type       = "ServicePrincipal"
}
