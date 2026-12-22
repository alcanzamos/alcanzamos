import {
  MARCAS_DE_NODE_FORGE,
  MARCAS_POR_PAQUETE,
  buscarMarcas,
  revisarArchivos,
} from "../scripts/bundle-logica.mjs";

describe("buscarMarcas", () => {
  it("no encuentra nada en un paquete sin node-forge", () => {
    expect(buscarMarcas("function a(){return 1}var b='hola'")).toEqual([]);
  });

  it("encuentra el nombre y las cadenas propias, en texto o en bytes", () => {
    const texto = "x node_modules/node-forge/lib/rsa.js y RSASSA-PKCS1-V1_5";
    expect(buscarMarcas(texto)).toEqual([
      "node_modules/node-forge",
      "node-forge",
      "RSASSA-PKCS1-V1_5",
    ]);
    expect(buscarMarcas(new Uint8Array([0, 255, ...new TextEncoder().encode("1.2.840.113549")]))).toEqual([
      "1.2.840.113549",
    ]);
  });

  it("encuentra las marcas de zod con las marcas del paquete", () => {
    const texto = "xZodError y invalid_type, too_small e invalid_enum_value";
    expect(buscarMarcas(texto, MARCAS_POR_PAQUETE.zod)).toEqual([
      "ZodError",
      "invalid_type",
      "too_small",
      "invalid_enum_value",
    ]);
    expect(buscarMarcas("limpio", MARCAS_POR_PAQUETE.zod)).toEqual([]);
  });

  it("acepta otras marcas", () => {
    expect(buscarMarcas("abc", ["b", "z"])).toEqual(["b"]);
    expect(MARCAS_DE_NODE_FORGE.length).toBeGreaterThan(1);
  });
});

describe("marcas de argparse y caniuse-lite (D-182)", () => {
  it("encuentra las de argparse y las de caniuse-lite", () => {
    expect(buscarMarcas("new ArgumentParser(); p.add_argument('x')", MARCAS_POR_PAQUETE.argparse)).toEqual([
      "ArgumentParser",
      "add_argument",
    ]);
    expect(buscarMarcas("require('caniuse-lite/dist/unpacker/agents')", MARCAS_POR_PAQUETE["caniuse-lite"])).toEqual([
      "caniuse-lite",
    ]);
    expect(buscarMarcas("limpio", MARCAS_POR_PAQUETE.argparse)).toEqual([]);
  });

  it("falla y nombra el paquete si aparecen en el paquete de la app", () => {
    const { fallas } = revisarArchivos([
      { nombre: "a.hbc", contenido: "ArgumentError y node_modules/caniuse-lite" },
    ]);
    expect(fallas).toEqual([
      "a.hbc contiene argparse (marcas: ArgumentError)",
      "a.hbc contiene caniuse-lite (marcas: node_modules/caniuse-lite, caniuse-lite)",
    ]);
  });
});

describe("marcas de css-select y domutils (GHSA-42h4-gpjh-8xhf)", () => {
  // Cadenas que salen del bytecode de Hermes de `expo export` con un `import` temporal de react-native-svg/css
  // (2026-12-22).
  const conCssSelect =
    "throw new Error('Pseudo-elements are not supported by css-select');x._flexibleDescendant;'Unknown pseudo-class :'";
  const conDomutils = "['managingEditor','lastBuildDate'];{samplingrate:1}";

  it("encuentra las marcas de cada uno", () => {
    expect(buscarMarcas(conCssSelect, MARCAS_POR_PAQUETE["css-select"])).toEqual([
      "Pseudo-elements are not supported by css-select",
      "Unknown pseudo-class",
      "_flexibleDescendant",
    ]);
    expect(buscarMarcas(conDomutils, MARCAS_POR_PAQUETE.domutils)).toEqual([
      "managingEditor",
      "lastBuildDate",
      "samplingrate",
    ]);
    expect(buscarMarcas("require('node_modules/css-select/lib/index.js')", MARCAS_POR_PAQUETE["css-select"])).toEqual([
      "node_modules/css-select",
    ]);
    expect(buscarMarcas("require('node_modules/domutils/lib/index.js')", MARCAS_POR_PAQUETE.domutils)).toEqual([
      "node_modules/domutils",
    ]);
  });

  it("falla y nombra los dos paquetes si entran en el paquete de la app", () => {
    const { fallas } = revisarArchivos([
      { nombre: "a.hbc", contenido: "limpio" },
      { nombre: "b.hbc", contenido: new TextEncoder().encode(`${conCssSelect} ${conDomutils}`) },
    ]);
    expect(fallas).toEqual([
      "b.hbc contiene css-select (marcas: Pseudo-elements are not supported by css-select, Unknown pseudo-class, _flexibleDescendant)",
      "b.hbc contiene domutils (marcas: managingEditor, lastBuildDate, samplingrate)",
    ]);
  });

  it("pasa sin ellos, aunque la ruta temporal de la exportación lleve el nombre de domutils", () => {
    // Hermes guarda la ruta del archivo de entrada, que vive en TMPDIR: el nombre suelto no sirve de marca.
    const contenido = "/home/x/domutils-trabajo/tmp/expo-bundler-0.49/index.js DISCONNECTED compareDocumentPosition";
    expect(revisarArchivos([{ nombre: "index.hbc", contenido }])).toEqual({ fallas: [], revisados: 1 });
  });
});

describe("revisarArchivos", () => {
  it("pasa con paquetes limpios", () => {
    const r = revisarArchivos([{ nombre: "index.hbc", contenido: "limpio" }]);
    expect(r).toEqual({ fallas: [], revisados: 1 });
  });

  it("falla y nombra el archivo si aparece node-forge", () => {
    const { fallas } = revisarArchivos([
      { nombre: "a.hbc", contenido: "limpio" },
      { nombre: "b.hbc", contenido: "require('node-forge')" },
    ]);
    expect(fallas).toEqual(["b.hbc contiene node-forge (marcas: node-forge)"]);
  });

  it("falla y nombra el paquete si aparece zod", () => {
    const { fallas } = revisarArchivos([
      { nombre: "a.hbc", contenido: "limpio" },
      { nombre: "b.hbc", contenido: "new ZodError([{code:'invalid_type'}])" },
    ]);
    expect(fallas).toEqual(["b.hbc contiene zod (marcas: ZodError, invalid_type)"]);
  });

  it("detecta los dos paquetes en el mismo archivo", () => {
    const { fallas } = revisarArchivos([
      { nombre: "c.hbc", contenido: "node-forge ZodError" },
    ]);
    expect(fallas).toEqual([
      "c.hbc contiene node-forge (marcas: node-forge)",
      "c.hbc contiene zod (marcas: ZodError)",
    ]);
  });

  it("falla si no hay ningún paquete", () => {
    expect(revisarArchivos([]).fallas[0]).toContain("no generó ningún paquete");
  });
});
