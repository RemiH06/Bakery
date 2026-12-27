// Lo que leen todas las salas, sin nada de 3D: así se prueba solo (tests/test_salas.py).
// Cada sala exporta `leer(mundo)`, que dice qué hay en cada sección; la escena y la lista en texto salen de ahí mismo, así que no
// pueden contar cosas distintas. Una sección: { id, nombre, que, animo, dice, medidas, procesos, texto, ligas, eco, aviso }. `eco`: junta lo
// de otras secciones, que ya avisan solas. `aviso`: qué se dice de ella si urge y no es por un proceso.
import { animo, peor, TEXTO, urgencia, vecinos } from "../estados.js";

export const lado = (mundo, l) => mundo.maquinas.find(m => m.lado === l);  // "meseta" es Pixilate y "penon", la Pi
export const viva = (m) => !!m && !m.muda && !!m.recursos;
export const servicios = (mundo, cuales) => mundo.maquinas.flatMap(m => vecinos(m.servicios).map(s => ({ ...s, maquina: m.nombre, lado: m.lado, animo: m.muda ? "nadie" : animo(s.estado) }))).filter(cuales);
export const deUrgencia = (a, b) => urgencia(a.animo) - urgencia(b.animo) || `${a.proyecto}.${a.nombre}`.localeCompare(`${b.proyecto}.${b.nombre}`, "es");
export const animoDe = (procesos) => procesos.length && procesos.every(s => s.animo === "nadie") ? "nadie" : peor(procesos.map(s => s.animo));

export function seccion(id, nombre, que, { animo: a, dice, medidas = [], procesos = [], texto = [], ligas = [], eco = false, aviso } = {}) {
  procesos = [...procesos].sort(deUrgencia); a ??= animoDe(procesos);
  return { id, nombre, que, animo: a, dice: dice ?? TEXTO[a], medidas, procesos, texto: texto.filter(Boolean), ligas, eco, aviso: aviso ?? TEXTO[a] };
}
export const num = (n) => n.toLocaleString("es-MX");
export const varios = (n, uno, mas) => `${num(n)} ${n === 1 ? uno : mas}`;
export const pct = (x) => `${Math.round(x)} %`;

// ---- desde dónde se mira cada sección (`camara.js` explica las medidas). Lo de la pared se ve desde el centro; lo del centro, desde
// la pared. `lejos`: hasta dónde puede hacerse para atrás sin meterse en lo que hay en medio
export const pared = (a, r, z, ancho, alto, { giro = 0, el = 8, lejos } = {}) => ({ a, r, z, az: 180 + giro, el, caja: [ancho, alto], lejos });
export const centro = (a, r, z, ancho, alto, { giro = 0, el = 8, lejos } = {}) => ({ a, r, z, az: giro, el, caja: [ancho, alto], lejos });
export const donde = (m) => ({ a: Math.atan2(m[3], -m[7]) * 180 / Math.PI, r: Math.hypot(m[3], m[7]), z: m[11] });  // de un lugar del modelo a polares
