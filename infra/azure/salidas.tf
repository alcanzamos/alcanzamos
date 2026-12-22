output "url_del_api" {
  value = "https://${azurerm_container_app.api.ingress[0].fqdn}"
}

output "url_de_la_web" {
  value = "https://${azurerm_container_app.web.ingress[0].fqdn}"
}

# Registros que el dueño carga en Cloudflare, en la zona alcanzamos.co y todos «DNS only» (E11-INF 2.7), antes de dominios_propios = true:
# un CNAME al nombre generado de cada app y el TXT asuid con el identificador de verificación del entorno.
output "registros_dns" {
  description = "Registros de los dominios propios para Cloudflare (zona alcanzamos.co, «DNS only»): tipo, nombre y valor."
  value = flatten([
    for dominio, fqdn in {
      (local.dominio_de_la_web) = azurerm_container_app.web.ingress[0].fqdn
      (local.dominio_del_api)   = azurerm_container_app.api.ingress[0].fqdn
      } : [
      { tipo = "CNAME", nombre = trimsuffix(dominio, ".alcanzamos.co"), valor = fqdn },
      { tipo = "TXT", nombre = "asuid.${trimsuffix(dominio, ".alcanzamos.co")}", valor = azurerm_container_app_environment.entorno.custom_domain_verification_id },
    ]
  ])
}

# El servidor de PostgreSQL por su ID exacto (D-206 (6)): lo usan quien lo enciende y lo apaga, nunca un patrón de nombre.
output "id_de_postgres" {
  value = azurerm_postgresql_flexible_server.datos.id
}
