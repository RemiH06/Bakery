// La cámara de un interior redondo: gira alrededor de su centro y vuela de una vista a otra siguiendo la vuelta, nunca cruzando por en medio.
// Una vista es { a, r, z, az, el, d }: el punto que se mira en polares (ángulo en grados, 0 = el frente y crece a la derecha; radio y altura),
// desde qué ángulo se mira, qué tan alto (grados) y a cuántos metros; en vez de `d` puede traer `caja: [ancho, alto]`, y la distancia
// sale de lo que quepa, sin pasar de `lejos` si hay algo atrás. Sin `a` es la vista general: mira al centro desde donde se esté y se le puede dar la vuelta completa.
const RAD = Math.PI / 180, SUAVE = 7;       // qué tan rápido alcanza a los dedos
const TOPES = { az: 48, abajo: 9, arriba: 26, cerca: .5, lejos: 1.35 };
const DERIVA = 1.6;                         // grados por segundo que gira sola la vista general hasta que alguien la toca
const suave = (t) => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
const entre = (x, a, b) => Math.min(b, Math.max(a, x));
const vuelta = (de, a) => de + ((a - de + 540) % 360 + 360) % 360 - 180;  // `a`, por el lado más corto desde `de`

// `adentro`: el radio del que la cámara no se sale, para un interior que se mira desde el centro
export function crearCamara(camara, { adentro = Infinity } = {}) {
  let base = null, desde = null, avance = 1, dura = 1, ancho = 1, alto = 1, hueco = { x: 0, y: 0 }, clave = "", sola = true;
  const pide = { az: 0, el: 0, z: 1 }, va = { ...pide }, tapa = { x: 0, y: 0 }, ahora = { a: 0, r: 0, z: 0, az: 0, el: 0, d: 1 };
  // Desde adentro no se puede hacer para atrás: si la cédula tapa la parte de abajo, se abre la lente
  const lente = Math.tan(camara.fov * RAD / 2), abre = (y) => adentro === Infinity ? lente : lente * (1 + y / alto);

  // La distancia a la que cabe la caja en lo que la cédula deja libre
  function resolver(v) {
    const w = Math.max(80, ancho - hueco.x), h = Math.max(80, alto - hueco.y), t = abre(hueco.y);
    if (v.d) return w / h > 1.2 ? v : { ...v, d: v.angosta };  // en una pantalla angosta no cabe el ancho: girar enseña lo demás
    return { ...v, d: Math.min(v.lejos ?? Infinity, Math.max(v.caja[1] / 2 / (t * h / alto), v.caja[0] / 2 / (t * w / alto)) * 1.08 + (v.fondo ?? 0)) };
  }

  function colocar() {
    const k = suave(avance), a = desde, b = resolver(base), m = (c) => a[c] + (b[c] - a[c]) * k;
    const v = a ? { a: m("a"), r: m("r"), z: m("z"), az: m("az"), el: m("el"), d: Math.exp(Math.log(a.d) + Math.log(b.d / a.d) * k) } : b;
    // Mientras más lejos queda lo que sigue, más se aparta a medio camino para enseñar la vuelta
    const aparta = a && adentro === Infinity ? 1 + Math.sin(Math.PI * k) * Math.min(.7, Math.abs(b.az - a.az) / 260) : 1;
    Object.assign(ahora, { a: v.a, r: v.r, z: v.z, az: v.az + va.az, el: entre(v.el + va.el, 1.5, 64), d: v.d * aparta * va.z });
    const p = ahora.a * RAD, q = ahora.az * RAD, el = ahora.el * RAD, x = ahora.r * Math.sin(p), y = -ahora.r * Math.cos(p);
    const cx = x + ahora.d * Math.sin(q) * Math.cos(el), cy = y - ahora.d * Math.cos(q) * Math.cos(el), cabe = Math.min(1, adentro / Math.hypot(cx, cy));
    camara.position.set(cx * cabe, cy * cabe, ahora.z + ahora.d * Math.sin(el));
    camara.lookAt(x, y, ahora.z);
    camara.fov = 2 * Math.atan(abre(tapa.y)) / RAD;
    camara.setViewOffset(ancho, alto, tapa.x / 2, tapa.y / 2, ancho, alto);  // el centro es el de la parte libre
  }

  return {
    ahora,
    get lista() { return !!base; },  // hasta la primera `ver` no hay nada que dibujar ni que girar
    get volando() { return avance < 1; },
    ver(vista, { instante = false } = {}) {
      const general = vista.a === undefined, yo = base ? ahora.az : vista.az ?? 0;
      desde = base && !instante ? { ...ahora } : null;
      // La general se abre desde donde se esté, sin dar la vuelta de regreso
      base = general ? { ...vista, a: desde?.a ?? 0, az: yo } : { ...vista, a: vuelta(ahora.a, vista.a), az: vuelta(yo, vista.a + (vista.az ?? 0)) };
      if (general && desde && !(desde.r > .01)) desde.a = base.a;
      if (!general && desde && !(desde.r > .01)) desde.a = base.a;  // desde el centro sale derecho hacia afuera
      Object.assign(pide, { az: 0, el: 0, z: 1 }); Object.assign(va, pide);
      if (!general) sola = false;
      avance = desde ? 0 : 1;
      if (desde) dura = entre(1 + Math.abs(base.az - desde.az) / 70 + Math.abs(base.z - desde.z) * .03, 1.1, 3);
    },
    // Tamaño del lienzo y cuánto le tapa la cédula, en pixeles de CSS
    medir(w, h, x, y) { ancho = w; alto = h; hueco = { x, y }; camara.aspect = w / h; },
    girar(dx, dy) {
      if (!base) return;
      sola = false;
      const libre = base.d !== undefined;
      pide.az -= dx * (libre ? .22 : .16);
      if (!libre) pide.az = entre(pide.az, -TOPES.az, TOPES.az);
      pide.el = entre(pide.el + dy * .12, -TOPES.abajo - (libre ? 9 : 0), TOPES.arriba);
    },
    acercar(k) { if (!base) return; sola = false; pide.z = entre(pide.z * k, TOPES.cerca, base.d ? base.tope ?? 1.45 : TOPES.lejos); },
    // Un paso; dice si la imagen cambió
    paso(dt, instante) {
      const k = instante ? 1 : 1 - Math.exp(-dt * SUAVE);
      if (avance < 1) avance = instante ? 1 : Math.min(1, avance + dt / dura);
      if (sola && !instante) pide.az += DERIVA * dt;
      for (const c in va) va[c] += (pide[c] - va[c]) * k;
      for (const c in tapa) tapa[c] += (hueco[c] - tapa[c]) * (instante ? 1 : 1 - Math.exp(-dt * 5));
      colocar();
      const nueva = [ahora.a, ahora.r, ahora.z, ahora.az, ahora.el, ahora.d, tapa.x, tapa.y, ancho, alto].map(x => x.toFixed(3)).join();
      const cambio = nueva !== clave;
      clave = nueva;
      return cambio;
    },
  };
}
