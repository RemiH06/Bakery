// Lee un modelo de Bakerland (`modelos/*.bin`): un gzip con [largo u32][JSON][planos de bytes]. Lo escribe `zoo_empaca.mjs`.
// Los vértices vienen como diferencias en zigzag, en dos planos de bytes; los índices, como distancia al vértice más nuevo.
import * as T from "../../vendor/three-r186/three.module.min.js";

const COLUMNAS = 8;  // x, y, z, pieza, nx, ny, nz, clase

export async function cargarModelo(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const u8 = new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const largo = new DataView(u8.buffer).getUint32(0, true), datos = u8.subarray(4 + largo);
  const cab = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + largo)));
  return { ...cab, mallas: cab.mallas.map(m => ({ ...m, geometrias: geometrias(m, datos) })) };
}

function geometrias(m, datos) {
  const n = m.v, total = n * COLUMNAS, pos = new Int16Array(n * 4), nor = new Int8Array(n * 4);
  for (let c = 0; c < COLUMNAS; c++) {
    let x = 0;
    for (let i = 0; i < n; i++) {
      const j = m.ve + c * n + i, z = datos[j] | datos[j + total] << 8;
      x = (x + ((z >> 1) ^ -(z & 1))) << 16 >> 16;
      if (c < 4) pos[i * 4 + c] = x; else nor[i * 4 + c - 4] = x;
    }
  }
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
  const atributos = { position: new T.BufferAttribute(pos, 4), normal: new T.BufferAttribute(nor, 4) };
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
