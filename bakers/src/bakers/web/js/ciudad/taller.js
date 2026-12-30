// Con qué se arma una sala: las piezas que se mueven, los letreros que escribe la página, las agujas y la cámara.
// El modelo trae cada pieza hecha en el origen (`bicho <nombre>`) y en `marcos` dónde va: 12 números por lugar, una matriz de 3 x 4.
import * as T from "../../vendor/three-r186/three.module.min.js";
import { cargarModelo } from "./modelo.js";
import { crearCel } from "./cel.js";
import { crearCamara } from "./camara.js";
import { crearVisor } from "./visor.js";
import { cargarPintura } from "./pintura.js";

const RAD = Math.PI / 180, Z = new T.Vector3(0, 0, 1), Y = new T.Vector3(0, 1, 0), MAYUSCULA = .72;  // alto de una letra de tamaño 1
const TINTA = [.13, .09, .15, 1], VINO = [.49, .13, .22, 1], GIS = [.96, .94, .87, 1], ORO = [.97, .84, .43, 1];
const VERDE = [.44, .89, .60, 1], ROJO = [1, .36, .28, 1], AMBAR = [1, .76, .35, 1], GRIS = [.42, .38, .46, 1];
const FOCO = { corre: VERDE, quieto: VERDE, descansa: GRIS, espera: AMBAR, atrasado: AMBAR, fallo: ROJO, nadie: GRIS };

// ---- lugares. El ángulo es el de la cámara: 0 al frente, crece a la derecha
const mat = () => new T.Matrix4();
const lugar = (a, r, z, giro) => mat().makeRotationZ(giro * RAD).setPosition(r * Math.sin(a * RAD), -r * Math.cos(a * RAD), z);
const mira = (a, r, z = 0, giro = 0) => lugar(a, r, z, a + 180 + giro);  // de frente al centro
const afuera = (a, r, z = 0, giro = 0) => lugar(a, r, z, a + giro);      // de espaldas al centro
const en = (x, y, z) => mat().makeTranslation(x, y, z);
const escala = (x, y = x, z = x) => mat().makeScale(x, y, z);
const giraX = (g) => mat().makeRotationX(g), giraZ = (g) => mat().makeRotationAxis(Z, g), giraY = (g) => mat().makeRotationAxis(Y, g);
const por = (...ms) => ms.reduce((a, b) => a.multiply(b), mat());
const hacia = (x, y, z, donde) => mat().makeBasis(x, y, z).setPosition(donde), vec = (p) => new T.Vector3(...p);
// De un punto a otro, para lo que mide un metro a lo largo de x
const tramo = (a, b) => { const p = vec(a), d = vec(b).sub(p), l = d.length(), x = d.divideScalar(l), y = Z.clone().cross(x).normalize(); return hacia(x.clone().multiplyScalar(l), y, x.clone().cross(y), p); };
// Una canal: de 0 a 1, dónde va una carta acostada que resbala por ella
function canal(puntos) {
  const c = new T.CatmullRomCurve3(puntos.map(vec)), p = new T.Vector3(), d = new T.Vector3();
  return (u) => { c.getPointAt(u, p); c.getTangentAt(u, d); const x = Z.clone().cross(d).normalize(), arriba = d.clone().cross(x); return hacia(x, arriba.clone().negate(), d, p.addScaledVector(arriba, .05)); };
}
const punto = (m, x, y, z) => new T.Vector3(x, y, z).applyMatrix4(m).toArray();  // dónde queda un punto de una pieza ya puesta
// Un cuerpo que se voltea para enseñar una de sus caras: `cara` es [hacia dónde ve, su arriba] en el cuerpo, y se la enseña a quien mira desde el ángulo `a`
function volteo(m) {
  const base = (n, u) => mat().makeBasis(u.clone().cross(n), u, n), va = new T.Quaternion(), meta = new T.Quaternion(), q = mat();
  return {
    a([n, u], a, alza = 6) {
      const N = new T.Vector3(Math.sin(a * RAD), -Math.cos(a * RAD), Math.tan(alza * RAD)).normalize(), U = Z.clone().addScaledVector(N, -N.z).normalize();
      meta.setFromRotationMatrix(base(N, U).multiply(base(vec(n).normalize(), vec(u).normalize()).transpose()));
    },
    // Dónde va, y si todavía se está volteando
    paso(dt, quieto) { const anda = va.angleTo(meta) > .002 && !quieto; if (anda) va.slerp(meta, Math.min(1, dt * 2.6)); else va.copy(meta); return [por(m, q.makeRotationFromQuaternion(va)), anda]; },
  };
}
// Un valor que alcanza al suyo poco a poco; `pinta(valor, anda)` solo cuando cambia
function valor(pinta, prisa = 2.4) {
  let va = 0, meta = 0, puesto = NaN;
  return { a(x) { meta = x || 0; }, repinta() { puesto = NaN; }, paso(dt, quieto) {
    va = quieto || Math.abs(meta - va) < 1e-3 ? meta : va + (meta - va) * Math.min(1, dt * prisa);
    if (va !== puesto) { puesto = va; pinta(va, va !== meta); }
    return va;
  } };
}
const LUGARES = { mira, afuera, en, escala, giraX, giraZ, giraY, por, tramo, canal, punto, volteo, valor, TINTA, VINO, GIS, ORO, VERDE, ROJO, AMBAR, GRIS, FOCO };

// `tinta`: el pedazo de lavado con el que se pintan las letras que escribe la página: [hoja, x, y, ancho, alto] en pixeles de 2048
function crearTaller(cel, A, tinta) {
  const letras = new Map(), moldes = new Set();
  let cuenta = 0;
  for (const [k, p] of cel.piezas) {
    p.uVentana.value.set(0, 0, 0, 0);
    if (k.startsWith("bicho ")) { p.malla.visible = false; moldes.add(k); }  // los moldes no se ven: se ven sus copias
    if (k.startsWith("bicho letra ")) letras.set(k.slice(12), p.geometrias[0]);
  }
  const marcos = (n) => (A.marcos[n] ?? []).map(x => mat().set(...x, 0, 0, 0, 1));

  const envolver = (p) => ({ p,
    poner(m, anda = false) { cel.mover(p, m, anda); return this; },
    ver(si) { p.malla.visible = !!si; return this; },
    luz(c) { p.uVentana.value.set(...(c ?? [0, 0, 0, 0])); return this; },
    seccion(s) { p.sec = s; return this; },
    apagar(si) { p.uApaga.value = si ? .8 : 0; return this; },  // de esa máquina no se sabe nada
  });
  // Una copia de un molde. `sec`: qué se abre al tocarla
  function pieza(molde, { sec = "", sombra = false, m } = {}) {
    const k = "bicho " + molde; if (!moldes.has(k)) throw new Error(`Falta el molde ${molde}`);
    const p = cel.copiar(k, `${k} #${cuenta++}`, sec, true); p.uVentana.value.set(0, 0, 0, 0); p.uBicho.value = 0; p.malla.visible = true;
    const yo = envolver(p); if (m) yo.poner(m); if (sombra) cel.darSombra(p);
    return yo;
  }

  // Un renglón que se puede volver a escribir. Mide `alto` y se encoge si pasa de `ancho`; `alinea`: 0 izquierda, .5 al centro
  function letrero(m, { alto, ancho = Infinity, color = TINTA, alinea = .5, sec = "" }) {
    let p = null, dicho = null, W = 0, tinta = color, visible = true;
    const acomodar = () => { const s = Math.min(alto, ancho / (W || 1)); cel.mover(p, por(m, en(-W * s * alinea, 0, (alto - s) * MAYUSCULA / 2), escala(s)), false); };
    const vestir = () => { if (!p) return; p.uVentana.value.set(...tinta); p.malla.visible = visible && W > 0; };
    return {
      decir(texto) {
        texto = String(texto ?? "").toUpperCase().replace(/_/g, "-"); if (!letras.has(",")) texto = texto.replace(/,/g, "."); if (texto === dicho) return this;
        dicho = texto;
        const V = [], N = [], I = [], U = []; let x = 0;
        for (const ch of texto) {
          const g = letras.get(ch) ?? letras.get(ch.normalize("NFD")[0]); if (!g) { x += .34; continue; }
          const a = g.attributes.position.array, b = g.attributes.normal.array, k = V.length / 4, d = 1 / cel.piezas.get("bicho letra A").K, corre = k * 37 % 380;
          for (let i = 0; i < a.length; i += 4) V.push(a[i] * d + x, a[i + 1] * d, a[i + 2] * d, a[i + 3]);
          if (tinta) for (let i = 0; i < a.length; i += 4) U.push((tinta[1] + corre + a[i] * d * 105) / 2048, (tinta[2] + 120 - a[i + 2] * d * 105) / 2048);
          for (const n of b) N.push(n); for (const i of g.index.array) I.push(k + i);
          x += g.boundingBox.max.x + .085;
        }
        W = Math.max(0, x - .085);
        const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(new Float32Array(V), 4)); g.setAttribute("normal", new T.BufferAttribute(new Int8Array(N), 4)); g.setIndex(I);
        if (tinta) { g.setAttribute("uv", new T.BufferAttribute(new Float32Array(U), 2)); g.setAttribute("capa", new T.BufferAttribute(new Uint8Array(V.length).map((_, i) => i % 4 ? 0 : tinta[0]), 4)); }
        g.boundingSphere = new T.Sphere(new T.Vector3(W / 2, 0, .4), W / 2 + .6);
        if (p) { p.geometrias[0].dispose(); p.geometrias = [g, g]; p.malla.geometry = g; }
        else { p = cel.agregar({ k: "bicho letrero", K: 1, geometrias: [g, g], lo: [0, 0, 0], hi: [W, 0, 1], sec: "" }, `bicho letrero #${cuenta++}`, sec); p.uBicho.value = 0; }
        acomodar(); vestir();
        return this;
      },
      color(c) { tinta = c; vestir(); return this; },
      ver(si) { visible = !!si; vestir(); return this; },
      seccion(s) { sec = s; if (p) p.sec = s; return this; },
      mover(nuevo) { m = nuevo; if (p) acomodar(); return this; },
    };
  }

  // Lo que ya está puesto en el modelo, por su grupo: para prenderlo, apagarlo o esconderlo
  const fija = (grupo) => { const p = cel.piezas.get(grupo); if (!p) throw new Error(`Falta el grupo ${grupo}`); return envolver(p); };

  // Un reloj de pared con la hora de verdad, la de aquí o la de otra zona; se mueve solo cuando cambia el minuto
  function reloj(m, { sec = "", zona } = {}) {
    const horas = pieza("hora", { sec }), minutos = pieza("minuto", { sec }), dice = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "numeric", timeZone: zona }); let puesto = NaN;
    return { paso() {
      const ya = Math.floor(Date.now() / 6e4); if (ya === puesto) return; puesto = ya;
      const [h, min] = dice.format().split(":").map(Number); horas.poner(por(m, giraY((h % 12 + min / 60) * 30 * RAD))); minutos.poner(por(m, giraY(min * 6 * RAD)));
    } };
  }

  // La aguja de una carátula de radio `r`, de 0 a 1. `paso` la acerca a su valor y tiembla un poco, como con vapor de verdad
  function aguja(m, r, sec = "") {
    const a = pieza("aguja", { sec }); let va = 0, meta = 0, puesta = NaN;
    return {
      a(v) { meta = Math.min(1, Math.max(0, v || 0)); },
      paso(dt, reloj, quieto) {
        va = quieto ? meta : va + (meta - va) * Math.min(1, dt * 2.4); const v = va + (quieto || !va ? 0 : .004 * Math.sin(reloj * 7 + r * 40));
        if (!(Math.abs(v - puesta) <= 5e-4)) { puesta = v; a.poner(por(m, giraY(-(225 - 270 * v) * RAD), escala(r, 1, r)), true); }
      },
      ver: a.ver, seccion: a.seccion, mover(nuevo) { m = nuevo; puesta = NaN; },
    };
  }
  const apagar = (de) => { for (const p of cel.piezas.values()) p.uApaga.value = de(p.sec) ? .8 : 0; };  // las piezas de esas secciones
  return { ...LUGARES, marcos, pieza, fija, letrero, aguja, reloj, apagar };
}

// Lanza si no hay WebGL 2 o no llega el modelo: quien la llama deja la versión en texto
export async function montarSala(lienzo, id, sala, opciones) {
  const modelo = await cargarModelo(`/web/modelos/${id}.bin`), A = modelo.archivo, L = A.lugar, pintura = modelo.capas && cargarPintura(modelo);
  const cel = crearCel(lienzo, modelo, { ...L, sinSombra: L.sinSombra && new RegExp(L.sinSombra) }, pintura);
  await pintura?.subir(cel.render);
  const t = crearTaller(cel, A, modelo.tinta), vida = sala.crearVida(t, A), V = sala.vistas(A);
  const general = { tope: 1.02, ...A.vistas.general, ...V[""] };
  const visor = crearVisor(lienzo, { lento: 22.2, ...opciones, cel, camara: crearCamara(cel.camara, { adentro: L.camara }), mover: vida.mover });
  return { ...visor, ver: (s, instante) => visor.ver({ ...((s && V[s]) || general), ...vida.vista?.(s) }, instante), datos(d) { vida.datos(d); visor.despertar(); }, vida };
}
