// Respuestas de `POST /api/v1/chat/mensajes` tal como las manda el API (api/README.md, «Chat de Inicio»): los montos
// van en centavos como número, igual que en la red, y el destino de la acción es una pantalla.
const ORIGEN = "Con tus movimientos al 14 de diciembre";

export const queda = {
  texto: "Este mes te quedan $350.000.",
  bloque: {
    tipo: "cifra",
    titulo: "Tu plata este mes",
    monto_centavos: 35000000,
    tono: "neutro",
    detalle:
      "Cuenta lo que entró y salió en diciembre. No incluye lo que tenías antes.",
  },
  origen: ORIGEN,
  accion: {
    texto: "Ver en Presupuesto",
    destino: { pantalla: "presupuesto", periodo: "2026-12" },
  },
  sugerencias: ["¿En qué se me fue la plata?"],
};

export const faltan = {
  texto: "Este mes te faltan $130.000.",
  bloque: {
    tipo: "cifra",
    titulo: "Tu plata este mes",
    monto_centavos: 13000000,
    tono: "atencion",
  },
  origen: ORIGEN,
  accion: { texto: "Ver por qué", destino: { pantalla: "aviso-de-faltante" } },
};

export const categoria = {
  texto: "En Alimentación te quedan $180.000 de $300.000.",
  bloque: {
    tipo: "cifra",
    titulo: "Alimentación",
    monto_centavos: 18000000,
    tono: "neutro",
    barra: { gastado_centavos: 12000000, presupuestado_centavos: 30000000 },
  },
  origen: ORIGEN,
  accion: {
    texto: "Ver en Presupuesto",
    destino: { pantalla: "presupuesto", periodo: "2026-12" },
  },
};

export const desglose = {
  texto: "Llevas $850.000 gastados en diciembre. Lo que más pesa es Arriendo.",
  bloque: {
    tipo: "desglose",
    total_centavos: 85000000,
    filas: [
      { categoria: "Arriendo", monto_centavos: 65000000 },
      { categoria: "Alimentación", monto_centavos: 12000000 },
      { categoria: "Transporte", monto_centavos: 4000000 },
      { categoria: "Otras", monto_centavos: 4000000 },
    ],
  },
  origen: ORIGEN,
  accion: {
    texto: "Ver en Movimientos",
    destino: { pantalla: "movimientos", periodo: "2026-12" },
  },
  sugerencias: ["¿Cuánto me queda este mes?"],
};

export const lista = {
  texto: "Estos son tus últimos movimientos.",
  bloque: {
    tipo: "lista",
    filas: [
      {
        categoria: "Alimentación",
        tipo: "gasto",
        fecha: "2026-12-13",
        fecha_en_palabras: "13 de diciembre",
        monto_centavos: 2200050,
      },
      {
        categoria: "Salario",
        tipo: "ingreso",
        fecha: "2026-12-01",
        fecha_en_palabras: "1 de diciembre",
        monto_centavos: 120000000,
      },
    ],
  },
  origen: ORIGEN,
  accion: {
    texto: "Ver en Movimientos",
    destino: { pantalla: "movimientos", periodo: "2026-12" },
  },
};

export const borrador = {
  texto: "¿Guardamos este gasto?",
  bloque: {
    tipo: "confirmacion",
    id_borrador: "8f0c2d5e-2f5b-4e0e-9a63-5d1c7a3b9c11",
    borrador: {
      tipo: "gasto",
      monto_centavos: 2200000,
      categoria: { id: 1, nombre: "Alimentación", sugerida: true },
      fecha: "2026-12-14",
      medio: "efectivo",
      descripcion: null,
    },
  },
  origen: null,
};

export const noSabemos = {
  texto:
    "No damos consejos de inversión. Lo que sí podemos mostrarte es cuánto te queda este mes.",
  bloque: { tipo: "no-sabemos" },
  origen: null,
  sugerencias: ["¿Cuánto me queda este mes?"],
};

export const noEntendimos = {
  texto:
    'No entendimos eso. Puedes preguntarnos por tu plata del mes o registrar un gasto, como "almuerzo 22 mil hoy".',
  bloque: { tipo: "no-entendimos" },
  origen: null,
  sugerencias: ["¿Cuánto me queda este mes?"],
};

export const conError = {
  texto: "No pudimos responder ahora. Lo que escribiste sigue ahí.",
  bloque: { tipo: "error" },
  origen: null,
};
