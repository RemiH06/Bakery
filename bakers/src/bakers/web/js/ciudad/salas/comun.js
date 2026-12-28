// Lo que leen todas las salas, sin nada de 3D: así se prueba solo (tests/test_salas.py).
// Cada sala exporta `leer(mundo)`, que dice qué hay en cada sección; la escena y la lista en texto salen de ahí mismo, así que no
// pueden contar cosas distintas. Una sección: { id, nombre, que, animo, dice, medidas, procesos, texto, ligas, eco, aviso }. `eco`: junta lo
// de otras secciones, que ya avisan solas. `aviso`: qué se dice de ella si urge y no es por un proceso.
import { fecha, hora } from "../../util.js";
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

// ---- las direcciones que sirve cada máquina (`PIDE` "enlaces"); de una que no contesta no se sabe nada
export const enlaces = (mundo, cuales = () => true) => mundo.maquinas.filter(m => !m.muda).flatMap(m => m.enlaces?.enlaces ?? []).filter(cuales);
export const responde = (x) => !x.estado || x.estado === "responde";
export const MOTIVO = { responde: "Responde", "no responde": "No responde", falla: "Contesta con error" };
export const nombreEnlace = (x) => { const u = new URL(x.url); return x.servicio || u.hostname.split(".")[0] + (u.port && `:${u.port}`); };
// ---- lo que `remote/debian/cuentas.py` cuenta por dentro de un servicio (`PIDE` "cuentas"); undefined si nadie lo ha contado
export function cuenta(mundo, cual, ahora) {
  const c = mundo.maquinas.find(m => !m.muda && m.cuentas?.cuentas?.[cual])?.cuentas.cuentas[cual];
  return c && { ...c, vieja: ahora - Date.parse(c.hora) > 36e5 && `Es la cuenta del ${hora(c.hora)}: no se ha vuelto a hacer.` };
}
// ---- lo que dice un despliegue: qué versión corre, cuál espera y desde cuándo
export const corta = (v) => (v || "").slice(0, 7);
export function versiones(s) {
  const d = s?.despliegue ?? {};
  return { texto: [d.etapa && `Va en la etapa «${d.etapa}».`, d.motivo],
    medidas: [["Corre la versión", corta(d.desplegado) || "ninguna"], d.pendiente && ["Espera la versión", corta(d.pendiente)], d.modo && ["Se despliega", d.modo === "auto" ? "solo, si su CI pasa" : "con tu visto bueno"], d.cambio && ["Último cambio", fecha(d.cambio)]].filter(Boolean) };
}
// ---- qué día fue, en una palabra
const DIAS = ["DOM", "LUN", "MAR", "MIÉ", "JUE", "VIE", "SÁB"];
export function dia(iso, ahora) {
  if (!iso) return "NUNCA";
  const d = new Date(iso), h = new Date(ahora), pasan = Math.round((new Date(h.getFullYear(), h.getMonth(), h.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return pasan <= 0 ? "HOY" : pasan === 1 ? "AYER" : pasan < 7 ? DIAS[d.getDay()] : `${pasan} D`;
}

export const num = (n) => n.toLocaleString("es-MX");
export const varios = (n, uno, mas) => `${num(n)} ${n === 1 ? uno : mas}`;
export const pct = (x) => `${Math.round(x)} %`;

// ---- desde dónde se mira cada sección (`camara.js` explica las medidas). Lo de la pared se ve desde el centro; lo del centro, desde
// la pared. `lejos`: hasta dónde puede hacerse para atrás sin meterse en lo que hay en medio
export const pared = (a, r, z, ancho, alto, { giro = 0, el = 8, lejos } = {}) => ({ a, r, z, az: 180 + giro, el, caja: [ancho, alto], lejos });
export const centro = (a, r, z, ancho, alto, { giro = 0, el = 8, lejos } = {}) => ({ a, r, z, az: giro, el, caja: [ancho, alto], lejos });
export const donde = (m) => ({ a: Math.atan2(m[3], -m[7]) * 180 / Math.PI, r: Math.hypot(m[3], m[7]), z: m[11] });  // de un lugar del modelo a polares
