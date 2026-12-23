// Lógica pura de la comprobación del paquete de JavaScript (sin dependencias). La usan scripts/comprobar-bundle.mjs y
// tests/bundle.test.ts.
//
// Metro minifica el paquete y no deja las rutas de los módulos, así que además del nombre se buscan cadenas propias de
// cada paquete con excepción de auditoría (D-150, D-154). Verificado el 2026-10-23 con paquetes que sí los importan: las
// cadenas aparecen en el bytecode de Hermes (y en el JavaScript sin bytecode) y no aparecen en el paquete de la app.
// - node-forge: el algoritmo RSASSA-PKCS1-V1_5 y el prefijo de OID 1.2.840.113549.
// - zod: los nombres de clase y los códigos de error (`ZodError`, `invalid_type`, `too_small`, `invalid_enum_value`),
//   que sobreviven a la minificación porque son valores de datos y no identificadores.
// - argparse y caniuse-lite (D-182): las excepciones de licencia son permanentes porque «no van en la app», y esto lo
//   comprueba el pipeline. argparse: los nombres de clase y de método (`ArgumentParser`, `ArgumentError`, `add_argument`);
//   caniuse-lite: su nombre y la ruta de su desempaquetador de datos.
// - css-select y domutils (GHSA-42h4-gpjh-8xhf, 2026-12-22): la excepción de auditoría de domutils se apoya en que la
//   app no importa react-native-svg/css, el único que los trae. Verificado con `expo export` y un `import` temporal de
//   react-native-svg/css (y otro solo de domutils): las cadenas aparecen en el bytecode y no en el paquete de la app.
//   css-select: sus mensajes de error y una propiedad propia (`_flexibleDescendant`); domutils: campos de feeds RSS de
//   `feeds.js` (`managingEditor`, `lastBuildDate`, `samplingrate`). El nombre suelto no sirve: Hermes guarda la ruta
//   del archivo de entrada, que vive en TMPDIR, y una carpeta temporal con «domutils» en el nombre dio un falso
//   positivo.
export const MARCAS_POR_PAQUETE = {
  "node-forge": ["node_modules/node-forge", "node-forge", "RSASSA-PKCS1-V1_5", "1.2.840.113549"],
  zod: ["node_modules/zod", "ZodError", "invalid_type", "too_small", "invalid_enum_value"],
  argparse: ["node_modules/argparse", "ArgumentParser", "ArgumentError", "add_argument"],
  "caniuse-lite": ["node_modules/caniuse-lite", "caniuse-lite"],
  "css-select": [
    "node_modules/css-select",
    "Pseudo-elements are not supported by css-select",
    "Unknown pseudo-class",
    "_flexibleDescendant",
  ],
  domutils: ["node_modules/domutils", "managingEditor", "lastBuildDate", "samplingrate"],
};

// Se conserva para quien use solo las marcas de node-forge.
export const MARCAS_DE_NODE_FORGE = MARCAS_POR_PAQUETE["node-forge"];

// Marcas de `marcas` que aparecen en `contenido` (bytes o texto).
export function buscarMarcas(contenido, marcas = MARCAS_DE_NODE_FORGE) {
  const buffer = typeof contenido === "string" ? Buffer.from(contenido, "utf8") : Buffer.from(contenido);
  return marcas.filter((marca) => buffer.includes(marca));
}

// Revisa `archivos` ([{ nombre, contenido }]) contra `paquetes` (paquete → marcas). Devuelve { fallas, revisados }; falla
// también si no hay ningún archivo (una exportación vacía no prueba nada).
export function revisarArchivos(archivos, paquetes = MARCAS_POR_PAQUETE) {
  const fallas = [];
  if (archivos.length === 0) {
    fallas.push("la exportación no generó ningún paquete de JavaScript: no hay nada que comprobar");
  }
  for (const { nombre, contenido } of archivos) {
    for (const [paquete, marcas] of Object.entries(paquetes)) {
      const halladas = buscarMarcas(contenido, marcas);
      if (halladas.length > 0) {
        fallas.push(`${nombre} contiene ${paquete} (marcas: ${halladas.join(", ")})`);
      }
    }
  }
  return { fallas, revisados: archivos.length };
}
