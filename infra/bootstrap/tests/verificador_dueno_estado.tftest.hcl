# Pruebas del verificador para el rol del dueño sobre la cuenta del estado: el rol va al object ID que se pasa, la validación de
# dueno_object_id rechaza lo mismo que la de infra/secretos, y ninguna asignación de rol queda fuera de los archivos que leen las
# pruebas estáticas.
# Corre sin credenciales ni Azure: los proveedores son simulacros y solo se hace plan.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {
  mock_resource "azurerm_resource_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg"
    }
  }

  mock_resource "azurerm_storage_account" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.Storage/storageAccounts/st"
    }
  }

  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id"
      client_id    = "00000000-0000-0000-0000-000000000000"
      principal_id = "00000000-0000-0000-0000-000000000000"
    }
  }
}

override_resource {
  target = azurerm_user_assigned_identity.pipeline
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/pipeline"
    client_id    = "11111111-1111-1111-1111-111111111111"
    principal_id = "22222222-2222-2222-2222-222222222222"
  }
}

variables {
  subscription_id              = "00000000-0000-0000-0000-000000000000"
  azure_devops_organizacion_id = "00000000-0000-0000-0000-000000000000"
  # Object ID inventado del dueño: el real va solo en los archivos de variables locales.
  dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
}

# El rol va al object ID que se pasa, no a uno fijo: con otro valor cambia el principal, y el rol, el alcance y el pipeline no.
run "el_rol_del_dueno_sigue_al_object_id_que_se_pasa" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff"
  }

  assert {
    condition = alltrue([
      azurerm_role_assignment.dueno_estado.principal_id == "bbbbbbbb-cccc-dddd-eeee-ffffffffffff",
      azurerm_role_assignment.dueno_estado.role_definition_name == "Storage Blob Data Contributor",
      azurerm_role_assignment.dueno_estado.scope == azurerm_storage_account.estado.id,
      azurerm_role_assignment.dueno_estado.principal_type == "User",
      alltrue([for a in values(azurerm_role_assignment.pipeline) : a.principal_id == "22222222-2222-2222-2222-222222222222"]),
    ])
    error_message = "El rol del dueño va al object ID de dueno_object_id, sea cual sea, con el mismo rol y el mismo alcance; los del pipeline no cambian."
  }
}

# Igual que en infra/secretos: se aceptan mayúsculas.
run "dueno_object_id_en_mayusculas_se_acepta" {
  command = plan
  variables {
    ambiente        = "produccion"
    dueno_object_id = "BBBBBBBB-CCCC-DDDD-EEEE-FFFFFFFFFFFF"
  }

  assert {
    condition     = azurerm_role_assignment.dueno_estado.principal_id == "BBBBBBBB-CCCC-DDDD-EEEE-FFFFFFFFFFFF"
    error_message = "En producción es lo mismo, con el object ID que se pasa (se aceptan mayúsculas)."
  }
}

# La validación exige el GUID completo y nada más: ni vacío, ni entre llaves, ni con espacios o saltos de línea, ni más corto o
# más largo, ni con caracteres que no son hexadecimales.
run "dueno_object_id_vacio_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = ""
  }

  expect_failures = [var.dueno_object_id]
}

run "dueno_object_id_entre_llaves_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = "{bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb}"
  }

  expect_failures = [var.dueno_object_id]
}

run "dueno_object_id_con_espacio_al_inicio_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = " bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
  }

  expect_failures = [var.dueno_object_id]
}

run "dueno_object_id_con_espacio_al_final_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb "
  }

  expect_failures = [var.dueno_object_id]
}

# Un salto de línea al final es lo que deja un valor copiado de un archivo.
run "dueno_object_id_con_salto_de_linea_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb\n"
  }

  expect_failures = [var.dueno_object_id]
}

run "dueno_object_id_corto_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb"
  }

  expect_failures = [var.dueno_object_id]
}

run "dueno_object_id_largo_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbbb"
  }

  expect_failures = [var.dueno_object_id]
}

run "dueno_object_id_no_hexadecimal_se_rechaza" {
  command = plan
  variables {
    ambiente        = "uat"
    dueno_object_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbg"
  }

  expect_failures = [var.dueno_object_id]
}

# Las pruebas estáticas leen solo los *.tf de esta carpeta. OpenTofu también carga *.tofu y *.tf.json, y los módulos: una asignación
# de rol escrita ahí no la verían. Tampoco la verían con el bloque sangrado o con otro tipo de recurso que asigne roles.
run "ninguna_asignacion_de_rol_escapa_a_las_pruebas_estaticas" {
  command = plan
  variables {
    ambiente = "produccion"
  }

  assert {
    condition     = length(setunion(fileset(path.module, "*.tofu"), fileset(path.module, "*.tf.json"), fileset(path.module, "*.tofu.json"))) == 0
    error_message = "El bootstrap se escribe solo en archivos *.tf: las pruebas estáticas no leen *.tofu, *.tf.json ni *.tofu.json."
  }

  assert {
    condition     = length(regexall("(?m)^\\s*module\\s+\"", join("\n", [for f in fileset(path.module, "*.tf") : file("${path.module}/${f}")]))) == 0
    error_message = "El bootstrap no usa módulos: las pruebas estáticas no leen lo que un módulo declara."
  }

  assert {
    condition     = length(regexall("(?m)^\\s*resource\\s+\"[a-z0-9_]*role_assignment[a-z0-9_]*\"", join("\n", [for f in fileset(path.module, "*.tf") : file("${path.module}/${f}")]))) == 2
    error_message = "Los únicos recursos que asignan roles son azurerm_role_assignment.pipeline y azurerm_role_assignment.dueno_estado."
  }
}
