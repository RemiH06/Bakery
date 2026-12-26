// Lo que se mueve solo en LinNeo: mariposas, aves, abejas, peces y hormigas. Cada uno tiene su pieza, con el cuerpo en el
// origen, y aquí se decide dónde está y hacia dónde mira. El aleteo lo hace la gráfica (`cel.js`); aquí sale su ángulo.
import * as T from "../../vendor/three-r186/three.module.min.js";

const V = (x, y, z) => new T.Vector3(x, y, z), ARRIBA = V(0, 0, 1), FRENTE = V(0, -1, 0);
const { sin, cos, abs, max, min, hypot, floor } = Math;
const DOMO = { x: 9.8, y: .4, piso: 7.5, r: 2.35 }, JAULA = { x: -15, y: .15, r: 1.15 }, PANAL = { x: 4.9, y: -1.5 };
const TANQUES = [[4.68, .82], [6.4, .99], [8.16, .82]].map(([x, r]) => ({ x, r: r - .42, y: -2.42 }));
const PASO_HORMIGA = .42;  // m/s: a escala del árbol

export function crearAnimales(cel, modelo) {
  const lista = [...cel.piezas].filter(([k]) => k.startsWith("bicho ")).map(([k, p], i) => {
    const o = V().fromArray(p.pose, 12), escala = hypot(...p.pose.slice(0, 3));
    return { clase: k.split(" ")[1], p, o, escala, i, fase: i * 2.399, sec: p.sec };
  });
  const de = (c) => lista.filter(b => b.clase === c);
  const pos = V(), otra = V(), x = V(), y = V(), z = V();

  // Coloca una pieza con sus ejes: `a` hacia adelante y `alto` hacia su lomo
  function poner(b, a, lomo, eje) {
    if (eje === "z") {  // mariposa: el cuerpo va en z y el lomo en -y
      z.copy(a).normalize(); y.copy(lomo).addScaledVector(z, -lomo.dot(z)).normalize().negate(); x.crossVectors(y, z);
    } else {
      x.copy(a).normalize(); z.copy(lomo).addScaledVector(x, -lomo.dot(x)).normalize(); y.crossVectors(z, x);
    }
    b.p.malla.matrix.makeBasis(x, y, z).scale(otra.setScalar(b.escala)).setPosition(pos);
    b.p.malla.matrixWorldNeedsUpdate = true;
    b.p.centro.copy(pos);
  }
  // Rumbo por diferencia: dónde va a estar en un instante menos dónde está
  const rumbo = V(), luego = V();
  function seguir(camino, t, b) { camino(t, b, pos); camino(t + .04, b, luego); return rumbo.subVectors(luego, pos); }

  const enDomo = (t, b, s) => {
    const f = b.fase, w = .5 + .25 * sin(f * 3);
    s.set(b.o.x + .55 * sin(t * w + f), b.o.y + .45 * sin(t * w * 1.3 + f * 2), b.o.z + .35 * sin(t * w * 1.7 + f) + .05 * sin(t * 7 + f));
    const dx = s.x - DOMO.x, dy = s.y - DOMO.y, r = hypot(dx, dy), cabe = DOMO.r * Math.sqrt(max(.05, 1 - max(0, (s.z - 8.6) / 3) ** 2));
    if (r > cabe) { s.x = DOMO.x + dx * cabe / r; s.y = DOMO.y + dy * cabe / r; }
    s.z = max(s.z, DOMO.piso);
  };
  const suelta = (t, b, s) => {
    const f = b.fase; s.set(b.o.x + 1.5 * sin(t * .31 + f), b.o.y - .3 + .5 * sin(t * .43 + f), b.o.z + .7 * sin(t * .53 + f * 2) + .10 * sin(t * 6 + f));
  };
  const enJaula = (t, b, s) => {
    const a = (b.i % 2 ? 1 : -1) * t * (.55 + .08 * (b.i % 3)) + b.fase;
    s.set(JAULA.x + JAULA.r * cos(a), JAULA.y + JAULA.r * .8 * sin(a), b.o.z + .18 * sin(t * .8 + b.fase));
  };
  const libre = (t, b, s) => {  // óvalos largos por delante del árbol, cada quien a su altura
    const n = b.i % 9, a = (n % 2 ? 1 : -1) * t * (.20 + .03 * (n % 4)) + b.fase, rx = 6 + n % 4;
    s.set(max(-15, min(15, b.o.x * .8)) + rx * cos(a), -4.6 + .9 * sin(a), 7.6 + (n * .618 % 1) * 3.4 + .5 * sin(a * 2 + n));
  };
  const enPanal = (t, b, s) => {
    const a = t * (1.1 + .12 * (b.i % 4)) + b.fase;
    s.set(PANAL.x + 2.3 * cos(a) , PANAL.y + .35 * sin(a * 2), b.o.z + .5 * sin(a * 1.4) + .04 * sin(t * 9));
  };
  const enTanque = (t, b, s) => {
    const q = TANQUES.reduce((m, c) => abs(c.x - b.o.x) < abs(m.x - b.o.x) ? c : m), a = (b.i % 2 ? 1 : -1) * t * (.45 + .1 * (b.i % 3)) + b.fase;
    s.set(q.x + q.r * cos(a), q.y + .20 * sin(a), b.o.z + .06 * sin(t * .9 + b.fase));
  };

  // ---- hormigas: caminan por los túneles y se detienen un momento en cada cámara
  const nudos = [], aristas = [], cerca = (p) => {
    let i = nudos.findIndex(n => hypot(n.p[0] - p[0], n.p[1] - p[1]) < .2);
    if (i < 0) { nudos.push({ p, sale: [] }); i = nudos.length - 1; }
    return i;
  };
  const camino = (P, n = 28) => Array.from({ length: n }, (_, i) => {  // la misma curva suave con la que se dibujó el túnel
    const t = i / (n - 1) * (P.length - 1), k = min(floor(t), P.length - 2), u = t - k, q = (j) => P[j] ?? (j < 0 ? P[0].map((c, m) => 2 * c - P[1][m]) : P.at(-1).map((c, m) => 2 * c - P.at(-2)[m]));
    return [0, 1].map(c => { const [a, b, d, e] = [q(k - 1)[c], q(k)[c], q(k + 1)[c], q(k + 2)[c]]; return .5 * (2 * b + (d - a) * u + (2 * a - 5 * b + 4 * d - e) * u * u + (3 * b - a - 3 * d + e) * u ** 3); });
  });
  const PASTO = .12, boca = modelo.tuneles[0][0];
  for (const P of [...modelo.tuneles, [boca, [boca[0], PASTO]], [[boca[0], PASTO], [-4.4, PASTO]], [[boca[0], PASTO], [4.8, PASTO]]]) {
    const puntos = camino(P), a = cerca(P[0]), b = cerca(P.at(-1)), n = aristas.length;
    const largo = puntos.slice(1).reduce((s, p, i) => s + hypot(p[0] - puntos[i][0], p[1] - puntos[i][1]), 0);
    aristas.push({ puntos, a, b, largo }); nudos[a].sale.push(n); nudos[b].sale.push(n);
  }
  const en = (e, s) => { const k = max(0, min(.9999, s / e.largo)) * (e.puntos.length - 1), i = floor(k), u = k - i, [p, q] = [e.puntos[i], e.puntos[i + 1]]; return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]; };
  for (const b of de("hormiga")) {
    let mejor = 0, d = 1e9;
    nudos.forEach((n, i) => { const q = hypot(n.p[0] - b.o.x, n.p[1] - b.o.z); if (q < d) { d = q; mejor = i; } });
    Object.assign(b, { nudo: mejor, arista: null, s: 0, espera: 1 + b.i % 5, dir: V(1, 0, 0) });
  }
  function hormiga(b, t, dt) {
    if (b.arista == null) {
      b.espera -= dt;
      if (b.espera > 0) return;
      const { sale } = nudos[b.nudo], nuevas = sale.filter(n => n !== b.antes);
      b.arista = (nuevas.length ? nuevas : sale)[floor(Math.random() * (nuevas.length || sale.length))]; b.s = 0;
    }
    const e = aristas[b.arista], alReves = e.a !== b.nudo;
    b.s += dt * PASO_HORMIGA * (1 + .2 * sin(b.fase));
    const s = alReves ? e.largo - b.s : b.s, [px, pz] = en(e, s), [qx, qz] = en(e, s + (alReves ? -.06 : .06));
    if (hypot(qx - px, qz - pz) > 1e-4) b.dir.lerp(otra.set(qx - px, 0, qz - pz).normalize(), min(1, dt * 9)).normalize();
    pos.set(px, modelo.yf - .30, pz);
    poner(b, b.dir, FRENTE);
    if (b.s >= e.largo) { b.antes = b.arista; b.nudo = alReves ? e.a : e.b; b.arista = null; b.espera = Math.random() < .5 ? 0 : .6 + Math.random() * 2; }
  }

  const lomo = V();
  return function mover(t, dt) {
    for (const b of lista) {
      const f = b.fase;
      if (b.clase === "mariposa") {
        const a = seguir(b.sec === "mariposario" ? enDomo : suelta, t, b).setLength(.6).add(otra.set(0, 0, .45));  // vuela con la cabeza en alto
        poner(b, a, lomo.set(.25 * sin(f), -.85, .5), "z");
        b.p.uAleteo.value = .28 + 1.0 * sin(t * (9 + 2 * sin(f)) + f) ** 2;
      } else if (b.clase === "ave") {
        const jaula = b.sec === "aviario", a = seguir(jaula ? enJaula : libre, t, b);
        poner(b, a, ARRIBA);
        const planea = max(0, min(1, sin(t * .8 + f) * 2 + .6));  // aletea un rato y luego planea
        b.p.uAleteo.value = -.25 + planea * .75 * sin(t * (jaula ? 11 : 8) + f);
      } else if (b.clase === "abeja") {
        poner(b, seguir(enPanal, t, b), ARRIBA);
        b.p.uAleteo.value = .5 * sin(t * 47 + f);
      } else if (b.clase === "pez") {
        poner(b, seguir(enTanque, t, b), ARRIBA);
        b.p.uAleteo.value = t * 7 + f;
      } else hormiga(b, t, dt);
    }
  };
}
