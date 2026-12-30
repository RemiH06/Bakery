// Las casas y los árboles se siembran al abrir: de unos cuantos moldes pintados (`modelos/siembra.bin`) y la lista de dónde va cada uno
// salen mallas por cuadra, de cerca y de lejos, con la misma forma que las de `modelo.js`.
import * as T from "../../vendor/three-r186/three.module.min.js";

const COL = 11;  // x y z, normal, u v, capa, modo, clase
// Cuántos metros mide una cuadra. Cada una es un dibujo aparte y eso le cuesta al procesador: lejos del centro, donde solo hay árboles, son más grandes
const CUADRA = (que, x, y) => que !== "arboles" ? 24 : Math.hypot(x, y) > 48 ? 60 : 30;

export async function cargarSiembra(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(), largo = new DataView(b).getUint32(0, true), cab = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, largo)));
  const molde = ([v, i, en]) => ({ v, V: new Float32Array(b, 4 + largo + en, v * COL), I: new Uint32Array(b, 4 + largo + en + v * COL * 4, i) });
  return { ...cab, moldes: Object.fromEntries(Object.entries(cab.moldes).map(([k, ms]) => [k, ms.map(molde)])) };
}

// `puestos`: [{ molde: [de cerca, de lejos], pon(V, k, sale) }]; `pon` escribe en `sale` x y z nx ny nz u v capa modo azar del vértice k
function malla(k, puestos, extra) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], s = new Float32Array(11); let K = 0;
  const geometrias = [0, 1].map(lod => {
    let n = 0, m = 0; for (const p of puestos) { n += p.molde[lod].v; m += p.molde[lod].I.length; }
    const P = new Float32Array(n * 3), pos = new Int16Array(n * 4), nor = new Int8Array(n * 4), uv = new Float32Array(n * 2), capa = new Uint8Array(n * 4), azar = new Float32Array(n), I = n < 65536 ? new Uint16Array(m) : new Uint32Array(m);
    let v = 0, i = 0;
    for (const p of puestos) {
      const { V, v: cuantos, I: ix } = p.molde[lod];
      for (const x of ix) I[i++] = x + v;
      for (let j = 0; j < cuantos; j++, v++) {
        p.pon(V, j * COL, s); P[v * 3] = s[0]; P[v * 3 + 1] = s[1]; P[v * 3 + 2] = s[2];
        const l = 127 / (Math.hypot(s[3], s[4], s[5]) || 1); nor[v * 4] = s[3] * l; nor[v * 4 + 1] = s[4] * l; nor[v * 4 + 2] = s[5] * l; nor[v * 4 + 3] = V[j * COL + 10] - 128;
        uv[v * 2] = s[6]; uv[v * 2 + 1] = s[7]; capa[v * 4] = s[8]; capa[v * 4 + 1] = s[9]; azar[v] = s[10];
      }
    }
    if (!lod) { for (let q = 0; q < P.length; q++) { lo[q % 3] = Math.min(lo[q % 3], P[q]); hi[q % 3] = Math.max(hi[q % 3], P[q]); } K = Math.floor(32000 / Math.max(...lo.map(Math.abs), ...hi.map(Math.abs))); }
    for (let q = 0; q < n; q++) for (let c = 0; c < 3; c++) pos[q * 4 + c] = Math.round(P[q * 3 + c] * K);
    const g = new T.BufferGeometry(); for (const [a, x, z] of [["position", pos, 4], ["normal", nor, 4], ["uv", uv, 2], ["capa", capa, 4], ["azar", azar, 1]]) if (a !== "azar" || extra.azar) g.setAttribute(a, new T.BufferAttribute(x, z));
    g.setIndex(new T.BufferAttribute(I, 1)); return g;
  });
  const caja = new T.Box3(new T.Vector3(...lo), new T.Vector3(...hi)); for (const g of geometrias) { g.boundingBox = caja; g.boundingSphere = caja.getBoundingSphere(new T.Sphere()); }
  return { k, sec: "", K, lo, hi, geometrias, ...extra };
}

export function sembrar(modelo, { moldes, altos, base: [W, D], renglon, casas, arboles }) {
  const par = (k, i) => [moldes[k][2 * i], moldes[k][2 * i + 1]], cuadras = new Map(), en = (que, x, y, p) => { const c = CUADRA(que, x, y), k = `${que} ${c} ${Math.floor(x / c + .5)},${Math.floor(y / c + .5)}`; (cuadras.get(k) ?? cuadras.set(k, []).get(k)).push(p); };
  casas.forEach(([lado, x, y, z, g, w, d, h, cual, tejado], n) => {
    const c = Math.cos(g), s = Math.sin(g), sx = w / W, sy = d / D, H = altos[cual];
    const poner = (V, k, o, alto) => {
      const a = V[k] * sx, b = V[k + 1] * sy, e = V[k + 3] / sx, f = V[k + 4] / sy;
      o[0] = x + a * c - b * s; o[1] = y + a * s + b * c; o[2] = z + alto; o[3] = e * c - f * s; o[4] = e * s + f * c; o[5] = V[k + 5]; o[6] = V[k + 6]; o[7] = V[k + 7]; o[8] = V[k + 8]; o[9] = V[k + 9]; o[10] = 0;
    };
    // El muro se estira hasta su alto; el piñón y el tejado conservan su pendiente. A cada ventana le toca un número, siempre el mismo: se prende si su máquina trabaja más que eso
    en(`barrio ${lado ? "penon" : "meseta"}`, x, y, { molde: par("muros", cual), pon(V, k, o) { const t = V[k + 2]; poner(V, k, o, t < 0 ? t : t < H ? t * h / H : h + (t - H) * sy); if (modelo.clases[V[k + 10]][6] === 1) o[10] = Math.max(.001, Math.abs(Math.sin(n * 12.9898 + (k / COL >> 2) * 78.233) * 43758.5453) % 1); } });
    en(`barrio ${lado ? "penon" : "meseta"}`, x, y, { molde: par("techo", tejado), pon(V, k, o) { poner(V, k, o, h + V[k + 2] * sy); } });
  });
  for (const [x, y, z, e0, color, cual, g] of arboles) {
    const c = Math.cos(g), s = Math.sin(g), e = e0 * .80;
    en("arboles", x, y, { molde: par("arbol", cual), pon(V, k, o) {
      const a = V[k] * e, b = V[k + 1] * e, modo = V[k + 9];
      o[0] = x + a * c - b * s; o[1] = y + a * s + b * c; o[2] = z + V[k + 2] * e; o[3] = V[k + 3] * c - V[k + 4] * s; o[4] = V[k + 3] * s + V[k + 4] * c; o[5] = V[k + 5];
      o[6] = V[k + 6]; o[7] = V[k + 7] + (modo ? color * renglon : 0); o[8] = V[k + 8]; o[9] = modo === 1 ? 1 : 0; o[10] = 0;  // cada color de copa es un renglón de la misma hoja
    } });
  }
  let i = 0; for (const [k, puestos] of cuadras) { const casa = k.startsWith("barrio"); modelo.mallas.push(malla(`${k.split(" ").slice(0, casa ? 2 : 1).join(" ")} ${i++}`, puestos, casa ? { azar: true, lejania: 14 } : { hoja: 1, lejania: 10 })); }
}
