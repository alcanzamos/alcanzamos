# Pruebas de la verificación independiente de la suscripción Azure for Students del SENA (D-232): lo que las demás pruebas no fijaban.
# Los ID son inventados: los reales van solo en los archivos de variables locales, que no se suben.
#   tofu init -backend=false && tofu test
mock_provider "azurerm" {}

override_resource {
  target = azurerm_policy_definition.etiquetas["recursos"]
  values = {
    id = "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-heredar-etiqueta-del-grupo"
  }
}

override_resource {
  target = azurerm_policy_definition.etiquetas["grupos"]
  values = {
    id = "/subscriptions/11111111-2222-3333-4444-555555555555/providers/Microsoft.Authorization/policyDefinitions/alcanzamos-copia-agregar-etiqueta-a-grupos"
  }
}

variables {
  oferta          = "estudiante"
  subscription_id = "11111111-2222-3333-4444-555555555555"
  tenant_id       = "66666666-7777-8888-9999-aaaaaaaaaaaa"
  ubicacion       = "mexicocentral"
}

# La de pago por uso pide las dos cosas, cada una por separado.
run "pago_por_uso_sin_inicio_se_rechaza" {
  command = plan

  variables {
    oferta            = "pago-por-uso"
    ubicacion         = "eastus2"
    correos_de_alerta = ["dueno@example.com"]
  }

  expect_failures = [var.presupuesto_inicio]
}

run "pago_por_uso_sin_correos_se_rechaza" {
  command = plan

  variables {
    oferta             = "pago-por-uso"
    ubicacion          = "eastus2"
    presupuesto_inicio = "2026-12-01T00:00:00Z"
  }

  expect_failures = [var.correos_de_alerta]
}

# Lo que la de estudiante sí crea: dos asignaciones de regiones, dos definiciones propias, cuatro asignaciones de etiquetas y sus
# cuatro roles, todos Tag Contributor. Ninguna región de producción queda en el plan.
run "estudiante_crea_lo_mismo_menos_los_presupuestos" {
  command = plan

  assert {
    condition = alltrue([
      length(azurerm_subscription_policy_assignment.regiones) == 2,
      length(azurerm_policy_definition.etiquetas) == 2,
      length(azurerm_subscription_policy_assignment.etiquetas) == 4,
      length(azurerm_role_assignment.etiquetas) == 4,
      length(azurerm_consumption_budget_subscription.suscripcion) == 0,
      alltrue([for r in values(azurerm_role_assignment.etiquetas) : endswith(r.role_definition_id, "/4a9ae827-6dc8-4573-8ac7-8239d42aa03f")]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.regiones) : !strcontains(a.parameters, "eastus2") && !strcontains(a.parameters, "centralus")]),
      alltrue([for a in values(azurerm_subscription_policy_assignment.etiquetas) : a.location != "eastus2"]),
    ])
    error_message = "La suscripción de estudiante crea las políticas y los roles de etiquetas, sin presupuestos y sin regiones de producción."
  }
}

# El repositorio es público: ningún archivo de esta carpeta lleva un GUID que no sea uno de los inventados de las pruebas o un ID
# público de una definición o un rol integrado de Azure. Las demás pruebas solo miran el README. Uno nuevo se suma a esta lista.
run "ningun_archivo_lleva_un_guid_que_no_sea_inventado_o_publico" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for f in setunion(fileset(path.module, "*.tf"), fileset(path.module, "*.md"), fileset(path.module, "tests/*.tftest.hcl"), fileset(path.module, "originales/*.json")) : [
        for g in regexall("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", file("${path.module}/${f}")) :
        contains([
          # Inventados.
          "00000000-0000-0000-0000-000000000000", "11111111-2222-3333-4444-555555555555", "66666666-7777-8888-9999-aaaaaaaaaaaa",
          # Públicos de Azure: definiciones integradas de Azure Policy (regiones y etiquetas) y roles integrados (Tag Contributor, Contributor).
          "e56962a6-4747-49cd-b67b-bf8b01975c4c", "e765b5de-1225-4ba3-bd56-1ac6695af988", "ea3f2387-9b95-492a-a190-fcdc54f7b070",
          "726aca4c-86e9-4b04-b0c5-073027359532", "40df99da-1232-49b1-a39a-6da8d878f469", "871b6d14-10aa-478d-b590-94f262ecfa99",
          "96670d01-0a4d-4649-9c89-2d3abc0a5025", "4a9ae827-6dc8-4573-8ac7-8239d42aa03f", "b24988ac-6180-42a0-ab88-20f7382dd24c",
        ], lower(g))
      ]
    ]))
    error_message = "Un archivo de infra/suscripcion lleva un GUID que no es inventado ni un ID público de Azure: los ID reales van solo en los .tfvars locales, que no se suben."
  }

  # El estado de cada suscripción (suscripcion.tfstate y suscripcion-estudiante.tfstate) no se sube.
  assert {
    condition = alltrue([
      can(regex("(?m)^\\*\\.tfvars$", file("${path.module}/.gitignore"))),
      can(regex("(?m)^\\*\\.tfstate$", file("${path.module}/.gitignore"))),
      can(regex("(?m)^\\*\\.tfstate\\.\\*$", file("${path.module}/.gitignore"))),
    ])
    error_message = "El .gitignore de infra/suscripcion deja fuera *.tfvars, *.tfstate y *.tfstate.*."
  }
}

# La de estudiante no crea presupuestos: si se le pasan los correos o el inicio, se rechazan en vez de ignorarse en silencio (el plan
# salía bien, sin presupuestos y sin aviso).
run "estudiante_con_correos_de_alerta_se_rechaza" {
  command = plan

  variables {
    correos_de_alerta = ["dueno@example.com"]
  }

  expect_failures = [var.correos_de_alerta]
}

run "estudiante_con_inicio_de_presupuesto_se_rechaza" {
  command = plan

  variables {
    presupuesto_inicio = "2026-12-01T00:00:00Z"
  }

  expect_failures = [var.presupuesto_inicio]
}
