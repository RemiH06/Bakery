// Lee un modelo de Bakerland (`modelos/*.bin`): un gzip con [largo u32][JSON][planos de bytes]. Se arma fuera del repo.
// Los vértices vienen como diferencias en zigzag, en dos planos de bytes; los índices, como distancia al vértice más nuevo.
import * as T from "../../vendor/three-r186/three.module.min.js";

// x, y, z, pieza, nx, ny, nz, clase; con pintura, además u, v y capa + 32 * modo
const REPITE = [1, 2, 3];  // el pasto, la barranca y las tiras de la ciudad: su u y su v pasan de 1; las salas dicen cuáles son las suyas

export async function cargarModelo(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const u8 = new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const largo = new DataView(u8.buffer).getUint32(0, true), datos = u8.subarray(4 + largo);
  const cab = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + largo)));
  return { ...cab, mallas: cab.mallas.map(m => ({ ...m, geometrias: geometrias(m, datos, cab.columnas ?? 8, cab.repite ?? REPITE) })) };
}

function geometrias(m, datos, COLUMNAS, repite) {
  const n = m.v, total = n * COLUMNAS, pos = new Int16Array(n * 4), nor = new Int8Array(n * 4), uv = COLUMNAS > 8 && new Float32Array(n * 2), capa = uv && new Uint8Array(n * 4);
  for (let c = 0; c < COLUMNAS; c++) {
    let x = 0;
    for (let i = 0; i < n; i++) {
      const j = m.ve + c * n + i, z = datos[j] | datos[j + total] << 8;
      x = (x + ((z >> 1) ^ -(z & 1))) << 16 >> 16;
      if (c < 4) pos[i * 4 + c] = x; else if (c < 8) nor[i * 4 + c - 4] = x; else if (c < 10) uv[i * 2 + c - 8] = x; else { capa[i * 4] = x & 31; capa[i * 4 + 1] = x >> 5; }
    }
  }
  if (uv) for (let i = 0; i < n; i++) { const k = repite.includes(capa[i * 4]) ? 3e3 : 3e4; uv[i * 2] /= k; uv[i * 2 + 1] /= k; }
  const indices = (en, cuantos) => {
    const xs = n < 65536 ? new Uint16Array(cuantos) : new Uint32Array(cuantos);
    let alto = 0;
    for (let i = 0; i < cuantos; i++) {
      const x = (alto - (datos[en + i] | datos[en + i + cuantos] << 8 | datos[en + i + 2 * cuantos] << 16)) & 0xffffff;
      xs[i] = x;
      if (x === alto) alto++;
    }
    return new T.BufferAttribute(xs, 1);
  };
  const atributos = { position: new T.BufferAttribute(pos, 4), normal: new T.BufferAttribute(nor, 4), ...(uv && { uv: new T.BufferAttribute(uv, 2), capa: new T.BufferAttribute(capa, 4) }) };
  const caja = new T.Box3(new T.Vector3(...m.lo), new T.Vector3(...m.hi)), bola = caja.getBoundingSphere(new T.Sphere());
  bola.radius += .5;  // el viento y las alas mueven vértices en la gráfica
  // De cerca y de lejos: los mismos vértices, menos triángulos
  return [indices(m.ie, m.i), indices(m.le, m.l)].map(ix => {
    const g = new T.BufferGeometry();
    for (const [k, a] of Object.entries(atributos)) g.setAttribute(k, a);
    g.setIndex(ix); g.boundingBox = caja; g.boundingSphere = bola;
    return g;
  });
}
