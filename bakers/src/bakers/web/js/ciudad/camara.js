// La cámara de un interior: vuela de una vista a otra y deja asomarse alrededor sin salirse del escenario.
// Una vista es { x, y, z, az, el, d }: el punto que se mira, de qué lado (0 = de frente), qué tan alto (grados) y a cuántos metros;
// en vez de `d` puede traer `caja: [ancho, alto]`, y la distancia sale de lo que quepa en la pantalla.
import { VISTA } from "./cel.js";

const RAD = Math.PI / 180, SUAVE = 9;       // qué tan rápido alcanza a los dedos
const TOPES = { az: 34, abajo: 12, arriba: 26, cerca: .55, lejos: 1.35 };
const suave = (t) => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
const entre = (x, a, b) => Math.min(b, Math.max(a, x));

export function crearCamara(camara) {
  let base = null, desde = null, avance = 1, dura = 1, ancho = 1, alto = 1, hueco = { x: 0, y: 0 }, panea = 0, clave = "";
  const pide = { az: 0, el: 0, z: 1, x: 0 }, va = { ...pide }, tapa = { x: 0, y: 0 }, ahora = {};

  // La distancia a la que cabe la caja en lo que la cédula deja libre
  function resolver(v) {
    const w = Math.max(80, ancho - hueco.x), h = Math.max(80, alto - hueco.y), t = Math.tan(VISTA * RAD / 2);
    if (v.d && w / h > 1.2) return { ...v, panea: 0 };
    if (v.d) {  // la vista general en una pantalla angosta: de cerca, y arrastrar recorre el árbol
      const medio = v.d * t * w / h;
      return { ...v, panea: Math.max(0, v.media - medio) };
    }
    return { ...v, panea: 0, d: Math.max(v.caja[1] / 2 / (t * h / alto), v.caja[0] / 2 / (t * w / alto)) * 1.12 + (v.fondo ?? 0) };
  }

  function colocar() {
    const k = suave(avance), a = desde, b = resolver(base), m = (x, y) => x + (y - x) * k;
    panea = b.panea;
    const v = a ? { x: m(a.x, b.x), y: m(a.y, b.y), z: m(a.z, b.z), az: m(a.az, b.az), el: m(a.el, b.el), d: Math.exp(m(Math.log(a.d), Math.log(b.d))) } : b;
    // Al cruzar de un lado a otro se aleja un poco: así no atraviesa el tronco
    const vuelo = a ? Math.sin(Math.PI * k) * Math.min(9, Math.hypot(b.x - a.x, b.z - a.z) * .4) : 0;
    Object.assign(ahora, { x: v.x + va.x, y: v.y, z: v.z, az: v.az + va.az, el: entre(v.el + va.el, 1.5, 68), d: (v.d + vuelo) * va.z });
    const az = ahora.az * RAD, el = ahora.el * RAD;
    camara.position.set(ahora.x + ahora.d * Math.sin(az) * Math.cos(el), ahora.y - ahora.d * Math.cos(az) * Math.cos(el), ahora.z + ahora.d * Math.sin(el));
    camara.lookAt(ahora.x, ahora.y, ahora.z);
    camara.setViewOffset(ancho, alto, tapa.x / 2, tapa.y / 2, ancho, alto);  // el centro es el de la parte libre
  }

  return {
    get volando() { return avance < 1; },
    ver(vista, { instante = false } = {}) {
      desde = base && !instante ? { ...ahora } : null;
      base = vista; Object.assign(pide, { az: 0, el: 0, z: 1, x: 0 }); Object.assign(va, pide);
      avance = desde ? 0 : 1;
      if (desde) dura = entre(.9 + Math.hypot(vista.x - desde.x, vista.z - desde.z) * .06, 1, 2.2);
    },
    // Tamaño del lienzo y cuánto le tapa la cédula, en pixeles de CSS
    medir(w, h, x, y) { ancho = w; alto = h; hueco = { x, y }; camara.aspect = w / h; },
    girar(dx, dy) {
      if (panea > .5) pide.x = entre(pide.x - dx * .045, -panea, panea);
      else pide.az = entre(pide.az - dx * .16, -(base.giro ?? TOPES.az), base.giro ?? TOPES.az);
      pide.el = entre(pide.el + dy * .12, -TOPES.abajo, TOPES.arriba);
    },
    acercar(k) { pide.z = entre(pide.z * k, TOPES.cerca, base.d ? 1 : TOPES.lejos); },
    // Un paso; dice si la imagen cambió
    paso(dt, instante) {
      const k = instante ? 1 : 1 - Math.exp(-dt * SUAVE);
      if (avance < 1) avance = instante ? 1 : Math.min(1, avance + dt / dura);
      for (const c in va) va[c] += (pide[c] - va[c]) * k;
      for (const c in tapa) tapa[c] += (hueco[c] - tapa[c]) * (instante ? 1 : 1 - Math.exp(-dt * 5));
      colocar();
      const nueva = [ahora.x, ahora.y, ahora.z, ahora.az, ahora.el, ahora.d, tapa.x, tapa.y, ancho, alto].map(x => x.toFixed(3)).join();
      const cambio = nueva !== clave;
      clave = nueva;
      return cambio;
    },
  };
}
