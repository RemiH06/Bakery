// Lo que se mueve y se prende en la ciudad, y qué quiere decir cada cosa:
// - El tren de pasajeros da vueltas mientras alguna máquina conteste; solo cruza al peñón si contesta la Pi.
// - El de carga sale cuando algo se despliega, y se queda parado en el viaducto si espera visto bueno.
// - El humo negro sale de donde algo falló; el blanco de la Caldera, de cuánto trabaja la GPU.
// - Los relojes dan la hora. Los silos se llenan con los discos y la memoria de video. Las lanchas y el teleférico son solo ambiente.
// - De noche, los postes prendidos son la máquina que contesta; las ventanas de las casas, cuánto trabaja su procesador; y cada
//   edificio alumbra su barrio según su estado: rojo si algo falló, con el humo encendido para que se vea contra el cielo.
import * as T from "../../vendor/three-r186/three.module.min.js";

const { sin, cos, min, max, floor, atan2, hypot, PI } = Math;
const PASO = 2.3;                            // m/s de los trenes
const PARADA = 15.6, SENAL = [17.2, .95];    // dónde espera el de carga en la vía del peñón; el semáforo, un poco adelante y a un lado
const CONVOY = { pasajeros: ["maquina", "carbonera", "coche", "coche", "coche"], carga: ["maquina", "carbonera", "vagon 0", "vagon 1", "vagon 2"] };
const LARGO = { maquina: [.89, 1.34], carbonera: [.46, .46], coche: [.83, .83], "vagon 0": [.75, .75], "vagon 1": [.75, .75], "vagon 2": [.75, .75] };
const FARO = 8;                              // metros que alumbra una locomotora
const PENACHO = 13, COLUMNAS = 4, ESTELA = 12;  // bolas de humo por columna, columnas a la vez, y las que deja la locomotora
const LUZ = {  // color y qué tanto tapa el de la ventana
  corre: [1, .80, .42, .9], quieto: [.98, .74, .40, .55], descansa: [.30, .30, .46, .85], espera: [1, .62, .16, .95],
  atrasado: [1, .42, .12, .95], fallo: [.93, .12, .12, 1], nadie: [.10, .09, .17, 1], libre: [.30, .78, .42, 1],
};
const LUZ_NOCHE = {
  corre: [1, .87, .52, 1], quieto: [.96, .68, .33, .86], descansa: [.24, .28, .46, .9], espera: [1, .66, .18, 1],
  atrasado: [1, .44, .14, 1], fallo: [1, .16, .14, 1], nadie: [.06, .06, .12, 1], libre: [.40, .92, .55, 1],
};
const BARRIO = {  // la luz que le da cada edificio a su barrio: color, fuerza y qué tan lejos llega
  corre: [1, .78, .42, 1.15, 1], quieto: [1, .68, .36, .74, .80], descansa: [.42, .52, .85, .26, .60], espera: [1, .58, .10, 1.2, 1.15],
  atrasado: [1, .40, .10, 1.3, 1.2], fallo: [1, .13, .10, 1.7, 1.45],
};

// Una vía cerrada: de los metros recorridos al punto y su rumbo
function via(puntos) {
  const s = [0]; for (let i = 0; i < puntos.length; i++) { const a = puntos[i], b = puntos[(i + 1) % puntos.length]; s.push(s[i] + hypot(b[0] - a[0], b[1] - a[1])); }
  const largo = s.at(-1);
  return { largo, en(x, sale) {
    x = ((x % largo) + largo) % largo;
    let a = 0, b = puntos.length; while (b - a > 1) { const m = (a + b) >> 1; if (s[m] <= x) a = m; else b = m; }
    const p = puntos[a], q = puntos[(a + 1) % puntos.length], t = (x - s[a]) / (s[a + 1] - s[a] || 1);
    return sale.set(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t);
  } };
}

// `ahora()`: la hora que se enseña
export function crearVida(cel, modelo, ahora = () => new Date()) {
  const C = modelo.ciudad, VIAS = { meseta: via(C.anillo), penon: via(C.penon) }, z0 = C.zvia;
  const M = new T.Matrix4(), giro = new T.Matrix4(), a = new T.Vector2(), b = new T.Vector2(), v = new T.Vector3(), q = new T.Quaternion(), EJE = new T.Vector3(0, 0, 1), e = new T.Vector3();
  // En qué metro de la vía está cada boca del túnel: el modelo las da en grados alrededor del centro
  const lejos = (s, grados) => { VIAS.meseta.en(s, a); return Math.abs(sin(atan2(a.x, -a.y) / 2 - grados * PI / 360)); };
  const BOCAS = C.bocas.map(g => { let m = 0; for (let s = 0; s < VIAS.meseta.largo; s += .1) if (lejos(s, g) < lejos(m, g)) m = s; return m; });
  let ciudad = null, uso = 0, alguna = true, conPi = true, noche = 0;
  const casas = [...cel.piezas].filter(([k]) => /^barrio/.test(k)).map(([k, p]) => ({ p, lado: k.includes("penon") ? "penon" : "meseta" })), trabaja = { meseta: 0, penon: 0 };

  for (const k of ["maquina", "carbonera", "coche", "vagon 0", "vagon 1", "vagon 2", "humo", "tizne", "cabina", "hora", "minuto"]) cel.piezas.get("bicho " + k).malla.visible = false;  // son el molde de sus copias
  const poner = (p, x, y, z, giro, escala = 1) => { p.malla.matrix.compose(v.set(x, y, z), q.setFromAxisAngle(EJE, giro), typeof escala === "number" ? e.setScalar(escala) : e.set(...escala)); p.malla.matrixWorldNeedsUpdate = true; p.centro.set(x, y, z); };

  // ---- trenes
  const tren = (nombre, avance) => {
    let atras = 0; const carros = CONVOY[nombre].map((k, i) => { const [ini, fin] = LARGO[k]; if (i) atras -= fin + .10; const d = atras; atras -= ini; return { p: cel.copiar("bicho " + k, `bicho ${nombre} ${i}`), d }; });
    return { carros, s: avance, via: "meseta", vel: 0, largo: -atras, estela: Array.from({ length: ESTELA }, (_, i) => ({ p: cel.copiar("bicho humo", `bicho vapor ${nombre} ${i}`), t: -99, x: 0, y: 0 })), sigue: 0, visible: true };
  };
  const pasajeros = tren("pasajeros", 60), carga = tren("carga", 0); carga.visible = false;
  function colocar(t) {
    const V = VIAS[t.via];
    for (const c of t.carros) { c.p.malla.visible = t.visible; V.en(t.s + c.d + .4, a); V.en(t.s + c.d - .4, b); poner(c.p, (a.x + b.x) / 2, (a.y + b.y) / 2, z0, atan2(a.y - b.y, a.x - b.x)); }
  }
  // Humo que se queda donde salió y sube
  function vapor(t, reloj, quieto) {
    if (t.visible && t.vel > .3 && reloj > t.sigue) { t.sigue = reloj + .30; const n = t.estela.reduce((x, y) => y.t < x.t ? y : x); VIAS[t.via].en(t.s + 1.0, a); Object.assign(n, { t: reloj, x: a.x, y: a.y }); }
    for (const [i, n] of t.estela.entries()) { const k = (reloj - n.t) / 3.2; n.p.malla.visible = t.visible && !quieto && k < 1; if (n.p.malla.visible) poner(n.p, n.x + k * .7, n.y + k * .2, z0 + 1.35 + k * 2.3, i * 2.4 + k, .13 + .42 * k * (1 - k) * 2.4); }
  }
  const cerca = (t, otro) => {  // algo en la vía, en los siguientes metros
    if (!otro.visible) return false;
    for (const d of [3, 5, 7]) { VIAS[t.via].en(t.s + d, a); for (const c of otro.carros) if (hypot(c.p.centro.x - a.x, c.p.centro.y - a.y) < 1.6) return true; }
    return false;
  };
  function andar(t, dt, meta) {
    const V = VIAS[t.via]; t.vel += (meta - t.vel) * min(1, dt * 1.6); if (t.vel < .02) t.vel = 0;
    t.s += t.vel * dt; if (t.s < V.largo) return false;
    t.s -= V.largo; return true;
  }
  let despliega = null, espera = false;
  function trenes(reloj, dt, quieto) {
    if (!quieto) {
      // En cada vuelta cruza o no el peñón: si el de carga está en el viaducto, le da la vuelta a la meseta
      const libre = conPi && !espera && despliega?.lado !== "penon", otra = andar(pasajeros, dt, alguna && !(pasajeros.via === carga.via && cerca(pasajeros, carga)) ? PASO : 0);
      if (otra) pasajeros.via = libre && pasajeros.via === "meseta" ? "penon" : "meseta";
      if (carga.visible) {
        const falta = espera && carga.via === "penon" ? PARADA - carga.s : Infinity;
        if (espera && carga.via === "penon" && falta < .05 && falta > -8) carga.vel = 0;
        else if (andar(carga, dt, cerca(carga, pasajeros) ? 0 : falta > 0 ? min(PASO, .25 + falta * .7) : PASO)) { if (!espera && !despliega) carga.visible = false; else carga.via = espera ? "penon" : despliega.lado; }
      } else if (despliega) Object.assign(carga, { visible: true, via: despliega.lado, s: 0, vel: 0 });  // sale de la estación
    }
    [pasajeros, carga].forEach((t, i) => {  // su faro alumbra la vía
      const V = VIAS[t.via], s = (t.s + 1.2) % V.largo; V.en(s, a); V.en(s - .6, b);
      // En la meseta se acorta al llegar al túnel, se apaga dentro y crece al salir
      const [entra, sale] = BOCAS, llega = !t.visible ? 0 : t.via !== "meseta" ? FARO : s < entra ? min(FARO, entra - s) : s < sale ? 0 : min(FARO, (s - sale) * 3), l = llega / (hypot(a.x - b.x, a.y - b.y) || 1);
      cel.faro[i].set(a.x, a.y, (a.x - b.x) * l, (a.y - b.y) * l);
    });
    colocar(pasajeros); colocar(carga); vapor(pasajeros, reloj, quieto); vapor(carga, reloj, quieto);
  }

  // ---- el semáforo, el teleférico, las lanchas y los silos
  const senal = cel.piezas.get("bicho senal"), lanchas = [0, 1, 2].map(i => cel.piezas.get("bicho lancha " + i)), niveles = [0, 1, 2].map(i => cel.piezas.get("bicho nivel " + i));
  { const V = VIAS.penon; V.en(SENAL[0] + .3, a); V.en(SENAL[0] - .3, b); const g = atan2(a.y - b.y, a.x - b.x); poner(senal, (a.x + b.x) / 2 + SENAL[1] * sin(g), (a.y + b.y) / 2 - SENAL[1] * cos(g), z0 - .1, g + PI); }
  const cabinas = [0, 1, 2, 3].map(i => ({ p: cel.copiar("bicho cabina", "bicho cabina " + i), l: C.cable[i % 2], f: (i >> 1) * .5 + (i % 2) * .25 }));
  function ambiente(reloj) {
    for (const { p, l, f } of cabinas) {  // van y vienen, y se detienen un momento en cada estación
      const x = (reloj / 46 + f) % 1 * 2, y = x < 1 ? x : 2 - x, k = min(1, max(0, (y - .06) / .88)) * (l.length - 1), i = min(l.length - 2, floor(k)), t = k - i, [m, n] = [l[i], l[i + 1]];
      p.malla.visible = conPi && alguna;
      poner(p, m[0] + (n[0] - m[0]) * t, m[1] + (n[1] - m[1]) * t, m[2] + (n[2] - m[2]) * t, atan2(n[1] - m[1], n[0] - m[0]));
    }
    lanchas.forEach((p, i) => { const g = i * 2.1 + .5 + reloj * .035, r = 15.1 + .25 * sin(g * 3); poner(p, r * sin(g), -r * cos(g), C.rio[0] + .02 + .04 * sin(reloj * 1.1 + i * 2), g); });
  }

  // ---- los relojes: la hora de verdad, en las cuatro carátulas de la torre y en la de la Estación
  const relojes = C.relojes.map(([sec, ...m], i) => ({ lugar: M.clone().set(...m, 0, 0, 0, 1), hora: cel.copiar("bicho hora", `bicho hora ${i}`, sec), minuto: cel.copiar("bicho minuto", `bicho minuto ${i}`, sec) }));
  let minuto = -1;
  function horas() {
    const f = ahora(), m = f.getMinutes(); if (m === minuto) return;
    minuto = m;
    for (const r of relojes) for (const [p, g] of [[r.hora, (f.getHours() % 12 + m / 60) * PI / 6], [r.minuto, m * PI / 30]]) cel.mover(p, giro.makeRotationY(g).premultiply(r.lugar), false);
  }

  // ---- humo: bolas que suben y se deshacen; su lugar sale de la hora, sin guardar nada
  const columna = (molde, clave, n) => Array.from({ length: n }, (_, i) => cel.copiar("bicho " + molde, `bicho ${clave} ${i}`, ""));
  const negras = Array.from({ length: COLUMNAS }, (_, i) => ({ bolas: columna("tizne", `columna ${i}`, PENACHO), en: null })), blancas = C.chimeneas.map((c, i) => ({ bolas: columna("humo", `chimenea ${i}`, 6), en: c }));
  for (const c of blancas) for (const p of c.bolas) p.sec = "caldera";
  function subir({ bolas, en }, reloj, alto, grueso, ritmo) {
    bolas.forEach((p, i) => {
      p.malla.visible = !!en && grueso > 0; if (!p.malla.visible) return;
      const k = (reloj * ritmo + i / bolas.length) % 1, viento = k * (.25 + k) * alto * .30, ancho = grueso * (.2 + k), azar = sin(i * 78.2) * .5 + .5;
      poner(p, en[0] + viento + ancho * .75 * sin(i * 2.4 + k * 2), en[1] + viento * .3 + ancho * .75 * cos(i * 2.4 + k * 2), en[2] + k * alto, i * 2.4 + reloj * .1, grueso * (.40 + 1.15 * k) * (.72 + .5 * azar) * min(1, k * 9) * min(1, (1 - k) * 4));
    });
  }

  // ---- lo que dicen los datos
  function datos(nueva, maquinas) {
    ciudad = nueva;
    const lado = (l) => maquinas.find(m => m.lado === l), meseta = lado("meseta"), penon = lado("penon");
    alguna = maquinas.some(m => !m.muda); conPi = !!penon && !penon.muda;
    const g = !meseta || meseta.muda ? null : meseta.recursos?.gpu; uso = g ? g.uso / 100 : 0;
    const van = ciudad.estacion.procesos.filter(s => s.proceso === "despliegue"), va = van.find(s => s.estado === "desplegando"), para = van.some(s => s.animo === "espera");
    despliega = va ? { lado: Object.values(ciudad).find(x => x.id !== "estacion" && x.procesos.includes(va))?.lado ?? "meseta" } : null;
    if (para && !carga.visible) Object.assign(carga, { visible: true, via: "penon", s: PARADA, vel: 0 });  // ya estaba parado cuando se abrió la página
    espera = para;
    const en = (id) => { const [x, y] = C.plazas[id] ?? C.tunel; return [x, y, C.altos[id] - .3]; };
    const fallan = Object.values(ciudad).filter(x => x.animo === "fallo"); negras.forEach((c, i) => { c.en = fallan[i] ? en(fallan[i].id) : null; for (const p of c.bolas) p.sec = fallan[i]?.id ?? ""; });
    // Lo que se llena: el disco de Pixilate, el de la Pi y la memoria de video
    const lleno = [meseta?.recursos?.disco, penon?.recursos?.disco].map(d => d ? 1 - d.libre_gb / d.total_gb : 0).concat(g?.vram_total_gb ? g.vram_usada_gb / g.vram_total_gb : 0);
    // La luz de noche. Unas cuantas ventanas quedan prendidas aunque la máquina no haga nada: apagadas todas querría decir que no contesta
    const viva = { meseta: !!meseta && !meseta.muda, penon: !!penon && !penon.muda };
    cel.faroles.pintar(l => viva[l], Object.values(ciudad).filter(x => BARRIO[x.animo]).map(x => { const [x_, y, z, r] = C.plazas[x.id] ?? C.tunel, [R, G, B, f, k] = BARRIO[x.animo]; return { x: x_, y, z: z + 1.1, r: (r * 1.75 + 1.8) * k, f, color: [R, G, B] }; }));
    for (const [l, m] of [["meseta", meseta], ["penon", penon]]) trabaja[l] = viva[l] ? .14 + .86 * Math.sqrt((m.recursos?.cpu ?? 0) / 100) : 0;
    for (const c of negras) for (const p of c.bolas) p.uBrasa.value = c.en ? c.en[2] : -99;
    niveles.forEach((p, i) => { const [x, y, z, alto] = C.silos[i]; poner(p, x, y, z, 0, [1.0, 1.0, max(.03, lleno[i]) * alto]); });
  }

  function luces(reloj, quieto) {
    if (!ciudad) return;
    for (const { p, lado } of casas) p.uCasas.value += (trabaja[lado] - p.uCasas.value) * (quieto ? 1 : .02);
    const late = quieto ? 1 : .5 + .5 * sin(reloj * 4.2);
    const apagado = { meseta: ciudad.estacion.animo === "nadie" ? 1 : 0, penon: ciudad.archivo.animo === "nadie" ? 1 : 0 };
    for (const [k, p] of cel.piezas) {
      if (!p.uVentana) continue;
      const lado = p.sec && ciudad[p.sec] ? ciudad[p.sec].lado : / penon|^penon|cascada/.test(k) ? "penon" : /^(barrio|faroles) meseta|^(calles|andadores|pared meseta)/.test(k) ? "meseta" : "", an = k === "bicho senal" ? espera ? "fallo" : "libre" : p.sec && ciudad[p.sec] ? ciudad[p.sec].animo : apagado[lado] ? "nadie" : "corre";
      const [r, g, z, m] = LUZ[an].map((x, i) => x + (LUZ_NOCHE[an][i] - x) * noche); p.uVentana.value.set(r, g, z, an === "fallo" || an === "atrasado" || an === "espera" ? m * (.55 + .45 * late) : m);
      const oscuro = lado ? apagado[lado] * .8 : 0; p.uApaga.value += (oscuro - p.uApaga.value) * (quieto ? 1 : .05);
    }
  }

  return {
    datos,
    anochecer(k) { noche = k; },
    mover(reloj, dt, quieto) {
      trenes(reloj, dt, quieto); ambiente(reloj); horas(); luces(reloj, quieto);
      for (const c of negras) subir(c, reloj + 7, 17, 1.35, .06);
      for (const [i, c] of blancas.entries()) subir(c, reloj + i * 3 + 7, 2.5 + 5 * uso, uso > .04 ? .30 + .55 * uso : 0, .11);
    },
    estado: () => ({ carga: carga.visible && carga.via, pasajeros: pasajeros.via, s: +pasajeros.s.toFixed(1), columnas: negras.filter(c => c.en).length }),
  };
}
