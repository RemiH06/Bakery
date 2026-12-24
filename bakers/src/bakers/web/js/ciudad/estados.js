// Qué hace un monito según el estado que reporta el agente. Sin nada de 3D: es la regla que decide si la ciudad dice
// la verdad, y se prueba sola (tests/test_ciudad.py).

const ANIMO = {
  activo: "corre", arrancando: "corre", desplegando: "corre",
  bien: "quieto",
  detenido: "descansa", "deteniéndose": "descansa", "sin latido": "descansa", deshabilitado: "descansa",
  esperando: "espera", atrasado: "atrasado", "falló": "fallo", "no existe": "fallo",
};
// De lo más urgente a lo menos: la casa muestra el primero que tenga alguno de sus monitos
const GRAVEDAD = ["fallo", "atrasado", "espera", "corre", "quieto", "descansa"];

export const TEXTO = {
  corre: "Trabajando", quieto: "Durmiendo: terminó bien", descansa: "Descansando: no está en marcha",
  espera: "Tocando la campana: espera tu visto bueno", atrasado: "Con las manos vacías: ya debió correr",
  fallo: "Se le quemó el pay: falló", nadie: "La máquina no responde",
};

// Un estado que esta página no conoce se ve como falla: mejor una falsa alarma que un problema dormido
export const animo = (estado) => ANIMO[estado] ?? "fallo";
export const peor = (animos) => GRAVEDAD.find(g => animos.includes(g)) ?? "descansa";
// Los trabajos de una vez que ya acabaron no salen a la calle
export const vecinos = (servicios) => servicios.filter(s => !(s.suelto && s.estado === "detenido"));
export const clave = (s) => `${s.proyecto}.${s.proceso || s.nombre}`;
