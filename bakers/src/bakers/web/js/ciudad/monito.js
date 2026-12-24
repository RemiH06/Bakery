// El monito de un proceso. Cada ánimo cambia la pose, lo que trae y dónde está, no solo el color: se tiene que
// entender de lejos y sin distinguir el rojo del verde. Los pies que apoyan no patinan (la regla de la caminata de Zootropo).
import * as T from "../../vendor/three-r186/three.module.min.js";
import { HOLLIN, bola, caja, liberar, malla, pay, pieza, tubo } from "./masa.js";

const PIEL = "#E9B48C", BLANCO = "#FFF6EE", BOTA = "#5A3140", FRENTE = Math.PI / 4;  // FRENTE: de cara a la cámara
const PIERNA = .34;
const CALLE = { z: 1.55, desde: -1.75, hasta: 1.75, vel: .62, giro: .7 };  // giro: segundos de media vuelta
// Medio paso; siete ciclos justos por calle: la vuelta empieza y acaba con los mismos pies
const PASO = (CALLE.hasta - CALLE.desde) / 28;
const TRAMO = (CALLE.hasta - CALLE.desde) / CALLE.vel, VUELTA = 2 * (TRAMO + CALLE.giro);

// Un pie: medio ciclo apoyado, quieto en el suelo mientras el cuerpo avanza, y medio en el aire hacia adelante
function pie(avance, desfase) {
  const p = (avance / (4 * PASO) + desfase) % 1;
  const x = p < .5 ? PASO * (1 - 4 * p) : PASO * (4 * (p - .5) - 1);
  return { giro: -Math.asin(x / PIERNA), sube: p < .5 ? 0 : Math.sin((p - .5) * 2 * Math.PI) * .07 };
}

function caminar(t) {
  let u = t % VUELTA, ida = 1;
  if (u >= VUELTA / 2) { u -= VUELTA / 2; ida = -1; }
  const anda = Math.min(u, TRAMO), gira = Math.max(0, u - TRAMO) / CALLE.giro;
  const avance = anda * CALLE.vel, x = ida > 0 ? CALLE.desde + avance : CALLE.hasta - avance;
  const suave = gira * gira * (3 - 2 * gira);
  // La media vuelta pasa por el frente (y = 0): nunca da la espalda a quien mira
  const asoma = ida < 0 ? 1 - suave : suave;  // de ida a la izquierda daría la espalda: gira el torso, no los pies
  return { x, z: CALLE.z, torsoY: asoma * .5, cabezaY: asoma * .45, y: ida * (Math.PI / 2) * (1 - 2 * suave), pies: gira ? [pie(0, .125), pie(0, .625)] : [pie(avance, .125), pie(avance, .625)] };
}

// Lo que no se nombra se queda en reposo
const REPOSO = { x: 0, y: 0, z: CALLE.z, alto: 0, torso: 0, torsoY: 0, cabezaX: 0, cabezaY: 0, cabezaZ: 0,
  izqX: 0, izqZ: -.15, derX: 0, derZ: .15, piernaI: 0, piernaD: 0, ojos: 1 };
const dormir = (t) => ({ x: 1.85, z: .15, y: -.35, alto: -.27, piernaI: -1.42, piernaD: -1.5, torso: -.1 + Math.sin(t * 1.6) * .03,
  cabezaX: .3 + Math.sin(t * 1.6) * .04, cabezaZ: .3, izqX: -.35, derX: -.35, ojos: .12 });
const POSE = {
  corre(t) {
    const { pies, ...donde } = caminar(t);
    return { ...donde, izqX: -1.2, derX: -1.2, izqZ: .12, derZ: -.12, piernaI: pies[0].giro, piernaD: pies[1].giro, subeI: pies[0].sube, subeD: pies[1].sube };
  },
  quieto: dormir, descansa: dormir,
  // Voltea a un lado y al otro, y golpea el suelo con un pie
  atrasado: (t) => ({ x: .5, y: FRENTE, izqZ: -.5, derZ: .5, cabezaY: Math.sin(t * 1.1) * .7, piernaD: -Math.max(0, Math.sin(t * 7)) * .3 }),
  espera: (t) => ({ x: -.35, z: 1.45, y: FRENTE, derX: -2.5, derZ: .5 + Math.sin(t * 9) * .22, cabezaZ: -.12 }),
  fallo: (t) => ({ x: .1, y: FRENTE, izqZ: -2.6 + Math.sin(t * 8) * .2, derZ: 2.6 - Math.sin(t * 8) * .2,
    alto: Math.abs(Math.sin(t * 5)) * .07, cabezaX: -.15, cabezaY: Math.sin(t * 4) * .2 }),
};

const parpadea = (t) => t % 4.2 < 3 / 12 ? .12 : 1;  // tres cuadros a 12 por segundo

export function crearMonito(masa, color) {
  const grupo = new T.Group(), cuerpo = new T.Group();
  const torso = new T.Group(), cabeza = new T.Group();
  torso.position.y = PIERNA;
  cabeza.position.y = .56;
  torso.add(pieza(masa, [[tubo(.17, .28, .5), "#FFF1E4", [0, .2, 0]], [tubo(.255, .295, .15), color, [0, .03, 0]],
    [tubo(.19, .2, .08), color, [0, .44, 0]]]), cabeza);
  cabeza.add(pieza(masa, [[bola(.25), PIEL, [0, .15, 0]], [tubo(.19, .18, .17), BLANCO, [0, .38, 0]], [bola(.25), BLANCO, [0, .55, 0]],
    [bola(.13), BLANCO, [.17, .5, .05]], [bola(.13), BLANCO, [-.17, .5, .05]],
    [bola(.045), "#E88C86", [-.15, .09, .19]], [bola(.045), "#E88C86", [.15, .09, .19]]]));
  const ojos = pieza(masa, [[bola(.036), "#2A1319", [-.085, 0, .235]], [bola(.036), "#2A1319", [.085, 0, .235]]], [0, .17, 0]);
  cabeza.add(ojos);
  const brazo = (lado) => {
    const b = pieza(masa, [[tubo(.06, .055, .32), "#FFF1E4", [0, -.15, 0]], [bola(.075), PIEL, [0, -.34, 0]]], [lado * .21, .4, 0]);
    torso.add(b);
    return b;
  };
  const pierna = (lado) => {
    const p = pieza(masa, [[tubo(.07, .07, PIERNA - .08), PIEL, [0, -PIERNA / 2, 0]], [caja(.15, .13, .24), BOTA, [0, .065 - PIERNA, .03]]], [lado * .11, PIERNA, 0]);
    cuerpo.add(p);
    return p;
  };
  const izq = brazo(-1), der = brazo(1), piernaI = pierna(-1), piernaD = pierna(1);
  cuerpo.add(torso);
  grupo.add(cuerpo);

  // Utilería: cada ánimo enseña la suya
  const rojo = masa.luz("#FF5A48", .9), azul = masa.luz("#A9C8FF", .5), negro = masa.luz(HOLLIN, .1);
  const enManos = pieza(masa, pay(color, .95), [0, .3, .42]);
  torso.add(enManos);
  const listo = pieza(masa, pay(color, 1.3), [-.95, .14, 1.45]);
  const quemado = pieza(masa, pay(color, 1.5, true), [1.35, .16, 1.55]);
  const tufo = [0, 1, 2].map(() => malla(bola(.2), negro));
  const senal = new T.Group();
  senal.scale.setScalar(1.2);
  senal.add(malla(tubo(.13, .08, .46), rojo, [0, .24, 0]), malla(bola(.11), rojo, [0, -.13, 0]));
  const zetas = [.6, .8, 1].map((e) => {
    const g = new T.Group(), palo = malla(caja(.44, .1, .1), azul);
    palo.rotation.z = .8;
    g.add(malla(caja(.36, .1, .1), azul, [0, .18, 0]), malla(caja(.36, .1, .1), azul, [0, -.18, 0]), palo);
    g.scale.setScalar(e); g.rotation.y = FRENTE;
    return g;
  });
  const reloj = new T.Group(), manecilla = pieza(masa, [[caja(.05, .24, .05), "#3A2A30", [0, .11, .11]]]);
  reloj.add(pieza(masa, [[tubo(.4, .4, .14), "#F0A020", [0, 0, 0], [Math.PI / 2, 0, 0]], [tubo(.32, .32, .17), BLANCO, [0, 0, 0], [Math.PI / 2, 0, 0]],
    [caja(.17, .05, .05), "#3A2A30", [.07, 0, .1]], [bola(.09), "#F0A020", [-.25, .37, 0]], [bola(.09), "#F0A020", [.25, .37, 0]]]), manecilla);
  reloj.rotation.y = FRENTE;
  const campana = pieza(masa, [[tubo(.05, .05, .14), "#8F5A2B", [0, -.02, 0]], [bola(.13), "#F0B020", [0, -.14, 0]],
    [tubo(.13, .22, .24), "#F0B020", [0, -.25, 0]], [tubo(.25, .25, .05), "#F0CB98", [0, -.38, 0]], [bola(.07), "#8F5A2B", [0, -.42, 0]]], [0, -.38, 0]);
  der.add(campana);
  const cerrada = pieza(masa, [[caja(.78, .42, .78, .1), "#FBE3EA", [0, .23, 0]], [caja(.82, .1, .82, .2), color, [0, .45, 0]],
    [caja(.13, .46, .8, .1), "#F0A020", [0, .25, 0]], [caja(.8, .46, .13, .1), "#F0A020", [0, .25, 0]],
    [caja(.24, .09, .15), "#F0A020", [-.11, .56, 0], [0, 0, -.5]], [caja(.24, .09, .15), "#F0A020", [.11, .56, 0], [0, 0, .5]]], [.75, .02, 1.6]);
  grupo.add(listo, quemado, ...tufo, senal, ...zetas, reloj, cerrada);
  const UTILERIA = { corre: [enManos], quieto: [listo, ...zetas], descansa: zetas, espera: [campana, cerrada],
    atrasado: [reloj], fallo: [quemado, ...tufo, senal], nadie: [] };
  const toda = new Set(Object.values(UTILERIA).flat());

  const repica = new T.Quaternion(), EJE_Z = new T.Vector3(0, 0, 1);
  let animo = "nadie", v = null;  // v: la pose de ahora, que persigue a la de su ánimo
  return {
    grupo,
    poner(nuevo) {
      if (nuevo === animo) return;
      if (animo === "nadie") v = null;  // al volver la máquina aparece en su lugar, no llega desde donde estaba
      animo = nuevo;
      cuerpo.visible = animo !== "nadie";
      for (const o of toda) o.visible = UTILERIA[animo].includes(o);
    },
    mover(t, k) {
      if (animo === "nadie") return;
      const meta = { ...REPOSO, ojos: parpadea(t), ...POSE[animo](t) };
      if (v) for (const c of Object.keys(REPOSO)) v[c] += (meta[c] - v[c]) * k;
      else v = { ...meta };
      if (animo === "corre" && Math.abs(v.x - meta.x) < .05) Object.assign(v, meta);  // ya en la calle: exacto, o los pies patinan
      cuerpo.position.set(v.x, v.alto, v.z);
      cuerpo.rotation.y = v.y;
      torso.rotation.set(v.torso, v.torsoY, 0);
      cabeza.rotation.set(v.cabezaX, v.cabezaY, v.cabezaZ);
      ojos.scale.y = v.ojos;
      izq.rotation.set(v.izqX, 0, v.izqZ);
      der.rotation.set(v.derX, 0, v.derZ);
      campana.quaternion.copy(der.quaternion).invert().multiply(repica.setFromAxisAngle(EJE_Z, Math.sin(t * 9 - .6) * .5));
      piernaI.rotation.x = v.piernaI; piernaI.position.y = PIERNA + (meta.subeI || 0);
      piernaD.rotation.x = v.piernaD; piernaD.position.y = PIERNA + (meta.subeD || 0);
      reloj.position.set(v.x, 2.05, v.z);
      manecilla.rotation.z = -Math.floor(t) * Math.PI / 6;
      senal.position.set(v.x, 2.05 + v.alto * 2, v.z);
      zetas.forEach((z, i) => {
        const u = (t / 3.6 + i / 3) % 1;
        z.position.set(v.x + .4 + u * .35, 1.2 + u * 1.3, v.z + .1 - u * .35);
        z.scale.setScalar(Math.max(.01, Math.sin(Math.PI * u)) * (.6 + u * .5));
      });
      tufo.forEach((h, i) => {
        const u = (t / 2.4 + i / 3) % 1;
        h.position.set(1.35 + Math.sin(u * 6) * .06, .35 + u * 1.1, 1.55);
        h.scale.setScalar(Math.max(.01, Math.sin(Math.PI * Math.min(1, u + .15)) * (.5 + u * .7)));
      });
    },
    liberar() { liberar(grupo); for (const m of [rojo, azul, negro]) m.dispose(); },
  };
}
