// La escena del Archivo: un pozo excavado en la peña, visto desde adentro. Las salas suben en espiral por la pared, la torre del
// fichero queda al centro y abajo hay una bóveda por año. Lo que se mueve quiere decir algo:
// - Un faro prendido junto a la puerta: esa área cambió en los últimos 90 días.
// - Una cápsula por el tubo: va a la sala que contestó la búsqueda; si nadie busca, lleva los cambios recientes a su sala.
// - El carro de tomos: da vueltas mientras la actualización diaria termine bien. Las fichas vuelan más rápido al buscar.
import * as T from "../../vendor/three-r186/three.module.min.js";
import { cargarModelo } from "./modelo.js";
import { crearCel } from "./cel.js";
import { cargarPintura } from "./pintura.js";
import { crearCamara } from "./camara.js";
import { crearVisor } from "./visor.js";

const CAFE = [.17, .11, .12];
const LUGAR = {
  vista: 56, cerca: .7, lejos: 70, lejania: 13, adentro: 5,  // `adentro`: lo que está de este lado, más allá de esos metros, no da sombra
  fondo: 0x2b1c1f, cielo: [CAFE, CAFE, CAFE, CAFE], aire: [.93, .70, .48], bruma: { antes: -5, largo: 20, tope: .26 },
  sombra: { ancho: 13, alto: 15, centro: 10, dista: 30, hasta: 62 }, sinSombra: /^(pena|arriba|piso|libros|lamparas|fosiles)/,
};
const GENERAL = { r: 0, z: 9.4, az: 96, el: 7, d: 9, angosta: 9, tope: 1.02 };
const BORDE = 9.1;     // la cámara no pasa de aquí: atrás está el barandal
// Desde qué lado se mira cada sala, para ver también una de sus paredes
const GIRO = { laboral: -15, consumo: 14, salud: -13, civil: 13, penal: -14, fiscal: 10, financiero: 14, mercantil: -14, intelectual: 13, datos: -13, administrativo: -12 };
const APAGADO = [.27, .21, .25, .94], PRENDIDO = [1, .93, .66, .35];
const { sin, cos, min, max, PI } = Math, RAD = PI / 180;

function vistas(A) {
  const V = {
    constitucional: { a: 0, r: 0, z: 7.7, az: 30, el: 27, caja: [5.4, 4.6] },
    salida: { a: A.salida[0], r: 10.6, z: A.salida[1] + 1.9, az: 176, el: 3, caja: [4.4, 4.2] },
  };
  // Las de arriba caben desde el otro lado del pozo; en las de abajo estorbaría la torre
  for (const [k, [a, , z, ancho]] of Object.entries(A.salas)) V[k] = { a, r: 11.6, z: z + 2.7, az: 180 + GIRO[k], el: 11, caja: [ancho + 1.7, 6.3], lejos: z > 9 ? 17 : 8.6 };
  for (const [anio, a] of Object.entries(A.bovedas)) V["v" + anio] = { a, r: 11.4, z: 1.7, az: 188, el: 13, caja: [6.8, 4.3], lejos: 8.2 };
  return V;
}

// Una ruta de puntos, con su largo: de los metros recorridos al lugar y hacia dónde va
function camino(puntos) {
  const P = puntos.map(p => new T.Vector3(...p)), s = [0];
  for (let i = 1; i < P.length; i++) s.push(s[i - 1] + P[i].distanceTo(P[i - 1]));
  return { largo: s.at(-1), en(x, donde, rumbo) {
    let i = 1; while (i < P.length - 1 && s[i] < x) i++;
    donde.lerpVectors(P[i - 1], P[i], min(1, max(0, (x - s[i - 1]) / (s[i] - s[i - 1])))); rumbo.subVectors(P[i], P[i - 1]).normalize();
  } };
}

function crearVida(cel, A) {
  const M = new T.Matrix4(), q = new T.Quaternion(), v = new T.Vector3(), d = new T.Vector3(), UNO = new T.Vector3(1, 1, 1), ADELANTE = new T.Vector3(1, 0, 0), ARRIBA = new T.Vector3(0, 0, 1), giro = new T.Quaternion();
  const molde = (k) => { cel.piezas.get("bicho " + k).malla.visible = false; }, copia = (k, i) => cel.copiar("bicho " + k, `bicho ${k} ${i}`);
  const poner = (p) => { p.malla.matrix.copy(M.compose(v, q, UNO)); p.malla.matrixWorldNeedsUpdate = true; p.centro.copy(v); p.malla.visible = true; };
  for (const p of cel.piezas.values()) p.uVentana.value.set(0, 0, 0, 0);
  for (const k of ["capsula", "ficha"]) molde(k);

  const rutas = Object.fromEntries(Object.entries(A.rutas).map(([k, ps]) => [k, camino(ps)]));
  const capsulas = [0, 1, 2].map(i => ({ p: copia("capsula", i), ruta: null, s: 0 })), fichas = Array.from({ length: 14 }, (_, i) => ({ p: copia("ficha", i), i }));
  const carro = cel.piezas.get("bicho carro");
  let recientes = [], sigue = 4, prisa = 0, buscando = false, anda = false, vuelta = 205 * RAD;
  for (const c of capsulas) c.p.malla.visible = false;

  function mandar(area) {
    const ruta = rutas[area], libre = capsulas.find(c => !c.ruta); if (!ruta || !libre) return;  // la Constitución está en la torre: no necesita tubo
    Object.assign(libre, { ruta, s: 0 });
  }
  function mover(reloj, dt, quieto) {
    if (!quieto && reloj > sigue) { sigue = reloj + 5 + 4 * Math.random(); if (recientes.length) mandar(recientes[Math.floor(Math.random() * recientes.length)]); }
    for (const c of capsulas) {
      if (c.ruta) { c.s += dt * 6.5; if (c.s >= c.ruta.largo || quieto) c.ruta = null; }
      if (!c.ruta) { c.p.malla.visible = false; continue; }
      c.ruta.en(c.s, v, d); q.setFromUnitVectors(ADELANTE, d); poner(c.p);
    }
    prisa += ((buscando ? 1 : 0) - prisa) * min(1, dt * 3);
    for (const f of fichas) {  // suben en espiral alrededor de la torre, cada una en su vuelta
      f.t = ((f.t ?? f.i / fichas.length) + dt * (.018 + prisa * .16)) % 1;
      const g = f.i * 2.4 + f.t * 11, r = 4.1 + .5 * sin(f.i * 1.7 + f.t * 6); v.set(r * sin(g), -r * cos(g), .8 + 9.6 * f.t);
      q.setFromAxisAngle(ARRIBA, g).multiply(giro.setFromAxisAngle(ADELANTE, .5 * sin(f.t * 40 + f.i))); poner(f.p);
      if (quieto) f.p.malla.visible = f.i % 3 === 0;
    }
    if (anda && !quieto) vuelta += dt * .085;
    v.set(A.riel * sin(vuelta), -A.riel * cos(vuelta), 0); q.setFromAxisAngle(ARRIBA, vuelta); poner(carro);
  }
  return { mover, mandar, buscar(si) { buscando = si; }, diario(bien) { anda = bien; },
    areas(ids) { recientes = ids; for (const k of Object.keys(A.salas)) cel.piezas.get("sala " + k).uVentana.value.set(...(ids.includes(k) ? PRENDIDO : APAGADO)); },
    estado: () => ({ anda, recientes, capsulas: capsulas.filter(c => c.ruta).length }) };
}

// Lanza si no hay WebGL 2 o no llega el modelo: quien la llama deja la versión en texto
export async function montarPozo(lienzo, opciones) {
  const modelo = await cargarModelo("/web/modelos/archivo.bin"), pintura = modelo.capas && cargarPintura(modelo), cel = crearCel(lienzo, modelo, LUGAR, pintura), A = modelo.archivo, V = vistas(A), vida = crearVida(cel, A);
  await pintura?.subir(cel.render);
  const visor = crearVisor(lienzo, { lento: 22.2, ...opciones, cel, camara: crearCamara(cel.camara, { adentro: BORDE }), mover: vida.mover });
  return { ...visor, ver: (s, instante) => visor.ver(typeof s === "object" ? { ...GENERAL, ...s } : V[s] ?? GENERAL, instante), vida };
}
