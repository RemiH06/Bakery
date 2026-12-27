// La Torre del reloj por dentro: cada engrane es un proceso con horario. Arriba, los de minutos; luego los de cada hora, los diarios y
// abajo los de cada semana. La aguja de su carátula avanza hasta la próxima vuelta, y el que falla se sale de los demás y se detiene.
import { nombreDe, quien } from "../cedula.js";
import { deUrgencia, pared, seccion, servicios, varios } from "./comun.js";

const UNIDAD = { min: 1, h: 60, d: 1440 };
const PISOS = [["minuto", "Cada pocos minutos", "El piso de arriba", 0, 60], ["hora", "Cada hora", "Bajo las campanas", 60, 1440], ["dia", "Cada día", "La corona grande", 1440, 2880], ["semana", "Cada semana", "Los engranes de abajo", 2880, Infinity]];
// «cada 6 h · terminó bien»: 360 minutos. Lo que trae próxima hora sin decir cada cuánto se toma como diario
export const cadaCuanto = (s) => { const m = /^cada ([\d.]+) (min|h|d)\b/.exec(s.detalle || ""); return m ? m[1] * UNIDAD[m[2]] : s.siguiente ? 1440 : 0; };
export const proxima = (s) => s.siguiente ? Date.parse(s.siguiente) : s.desde ? Date.parse(s.desde) + s.cada * 60000 : NaN;
const aLas = (ms) => new Date(ms).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

export const PIDE = [], ALIAS = { pendulo: "reloj", taller: "reloj" }, LISTA = "Engranes", SIGUE = true;
export function leer(mundo, ahora = Date.now()) {
  const todos = servicios(mundo, cadaCuanto).map(s => ({ ...s, cada: cadaCuanto(s) }));
  const pisos = PISOS.map(([id, nombre, que, de, a]) => { const procesos = todos.filter(s => s.cada >= de && s.cada < a); return seccion(id, nombre, que, { procesos, dice: varios(procesos.length, "proceso", "procesos") }); });
  const malos = todos.filter(s => s.animo === "fallo" || s.animo === "atrasado");
  const vienen = todos.filter(s => s.animo !== "nadie" && proxima(s) > ahora).sort((a, b) => proxima(a) - proxima(b)).slice(0, 5);
  const reloj = seccion("reloj", "El reloj", "Lo que sigue, a su hora", { animo: "corre", dice: aLas(ahora), medidas: vienen.map(s => [quien(s), aLas(proxima(s))]) });
  return { secciones: [reloj, ...pisos], pisos: Object.fromEntries(pisos.map(p => [p.id, [...p.procesos].sort(deUrgencia)])),
    frase: !todos.length ? "Preguntando a las máquinas…" : `${varios(todos.length, "proceso", "procesos")} con horario${malos.length ? "" : ", todos a tiempo"}.` };
}

// ---------------------------------------------------------------- la escena

const { sin, cos, floor, PI } = Math, RAD = PI / 180, VUELTAS = { semana: .03, dia: -.05, hora: .10, minuto: -.20 };  // rad/s de cada piso
const LUGARES = { semana: (i) => 157.5 + 90 * i };  // abajo pasa el péndulo: ahí no se pone ninguno

export function vistas(A) {
  const V = { reloj: pared(180, 7.6, A.zc, 7.4, 6.4, { giro: 16, el: 2, lejos: 9 }) };
  for (const [id, P] of Object.entries(A.pisos)) V[id] = { r: 0, z: P.z + (id === "semana" ? 0 : .9), az: { semana: 200, dia: 40, hora: 30, minuto: 0 }[id], el: id === "semana" ? 27 : 13, d: { semana: 7, dia: 7, hora: 6, minuto: 4.6 }[id], angosta: { semana: 7.2, dia: 8.6, hora: 8, minuto: 6 }[id] };
  return V;
}

// Las flechas de los cuatro relojes salen cada 90 grados, a la altura de los ojos: desde ahí taparían todo
const libre = (az) => { const d = (az % 90 + 90) % 90; return az - d + Math.min(66, Math.max(24, d)); };

export function crearVida(t, A) {
  const { afuera, mira, por, en, giraY, giraZ, valor, FOCO } = t, [q, rp, zp, re, ze] = A.pendulo;
  const pisos = Object.entries(A.pisos).map(([id, P]) => ({ id, P, sol: t.pieza(`sol ${id}`, { sec: id }), giro: 0, puestos: Array.from({ length: P.tope }, (_, i) => {
    const p = { P, rueda: t.pieza(`engrane ${id} ${i % P.colores}`, { sec: id, sombra: true }).ver(false), base: t.pieza(`puesto ${id}`, { sec: id }).ver(false), aguja: t.aguja(en(0, 0, 0), P.esfera, id), arriba: t.letrero(en(0, 0, 0), { alto: P.esfera * .30, ancho: P.esfera * 2.9, sec: id }), abajo: t.letrero(en(0, 0, 0), { alto: P.esfera * .30, ancho: P.esfera * 2.9, sec: id, color: t.VINO }), a: NaN, s: null, fase: 0 };
    p.sale = valor((v) => { p.fuera = v; }, 1.5); p.fuera = 0; p.aguja.ver(false);
    return p;
  }) }));
  const caras = t.marcos("reloj").map(m => ({ m, hora: t.pieza("hora", { sec: "reloj" }), minuto: t.pieza("minuto", { sec: "reloj" }) }));
  const arbol = t.pieza("engrane arbol"), flechas = [0, 90, 180, 270].map(a => ({ m: mira(a, .95, A.zc), p: t.pieza("engrane flecha") })), pendulo = t.pieza("pendulo", { sec: "reloj" }), ancora = t.pieza("ancora", { sec: "reloj" }), escape = t.pieza("escape", { sec: "reloj" });
  let segundo = -1, viva = false;

  function acomodar(piso, procesos) {
    const { P, id } = piso, van = procesos.slice(0, P.tope).sort((a, b) => `${a.proyecto}.${a.nombre}`.localeCompare(`${b.proyecto}.${b.nombre}`, "es")), n = van.length, dist = P.r0 + P.r;  // si no caben todos, quedan los que más urgen
    piso.puestos.forEach((p, i) => {
      const s = p.s = van[i] ?? null; for (const x of [p.rueda, p.base, p.aguja, p.arriba, p.abajo]) x.ver(s); if (!s) return;
      const a = LUGARES[id]?.(i) ?? P.a0 + 360 / n * i, solo = s.proyecto === "bakery";
      if (a !== p.a) {
        p.a = a; const m = afuera(a, dist, P.z), y = P.y - .17, z = P.alto - P.esfera * 1.62;
        p.base.poner(m); p.aguja.mover(por(m, en(0, P.y, P.alto))); p.arriba.mover(por(m, en(0, y, z + P.esfera * (solo ? -.11 : .07)))); p.abajo.mover(por(m, en(0, y, z - P.esfera * .28)));
      }
      p.arriba.decir(solo ? nombreDe(s) : s.proyecto); p.abajo.decir(solo ? "" : nombreDe(s));
      p.base.luz(FOCO[s.animo]); p.sale.a(s.animo === "fallo" || s.animo === "atrasado" ? 1 : 0); for (const x of [p.rueda, p.base]) x.apagar(s.animo === "nadie");
    });
  }

  return {
    // Se abre viendo al que está mal; un piso sin fallas, al primero
    vista(id) { const ps = pisos.filter(x => !id || x.id === id).flatMap(x => x.puestos).filter(p => p.s), p = ps.find(p => ["fallo", "atrasado"].includes(p.s.animo)) ?? (id && ps[0]); return p ? { az: id ? p.a + 14 : libre(p.a + 14), ...(!id && { z: p.P.z + 2 }) } : null; },
    datos(d) { viva = d.secciones.some(s => s.procesos.length); for (const x of pisos) acomodar(x, d.pisos[x.id]); segundo = -1; },
    mover(reloj, dt, quieto) {
      const ya = Date.now();
      for (const x of pisos) {
        const { P } = x, dist = P.r0 + P.r; if (viva && !quieto) x.giro += dt * VUELTAS[x.id]; x.sol.poner(por(en(0, 0, P.z), giraZ(x.giro)));
        for (const p of x.puestos) {
          if (!p.s) continue;
          // Mismo diente en los dos: la fase sale del ángulo del que está en medio. El que se detiene se queda como iba
          const th = (p.a - 90) * RAD; p.sale.paso(dt, quieto); if (p.fuera < .02 && p.s.animo !== "nadie" || !p.puesta) p.fase = th + PI + PI / P.d + (th - x.giro) * P.d0 / P.d; p.puesta = true;
          p.rueda.poner(por(afuera(p.a, dist, P.z), giraZ(-p.a * RAD), giraZ(p.fase))); if (p.fuera) p.rueda.poner(por(afuera(p.a, dist + p.fuera * .30, P.z), giraZ(-p.a * RAD), giraZ(p.fase)));
          const falta = (proxima(p.s) - ya) / (p.s.cada * 60000); p.aguja.a(Number.isFinite(falta) ? 1 - Math.min(1, Math.max(0, falta)) : 0); p.aguja.paso(dt, reloj, true);
        }
      }
      // Las carátulas se ven por dentro, así que la hora va al revés, como en una torre de verdad
      const f = new Date(ya), s = f.getSeconds(); if (s !== segundo) { segundo = s; const m = f.getMinutes() + s / 60, h = f.getHours() % 12 + m / 60; for (const c of caras) { c.hora.poner(por(c.m, giraY(-h * 30 * RAD))); c.minuto.poner(por(c.m, giraY(-m * 6 * RAD))); } }
      const g = quieto ? 0 : reloj * .25; arbol.poner(por(en(0, 0, A.zc - .62), giraZ(g))); for (const x of flechas) x.p.poner(por(x.m, giraY(g * 26 / 17)));
      // Un péndulo de 15 metros tarda casi ocho segundos en ir y volver, y cada ida deja pasar un diente
      const w = 2 * PI / 7.7, medio = w * (quieto ? 0 : reloj), v = 6 * RAD * cos(medio), k = floor(medio / PI), paso = Math.min(1, (medio / PI - k) * 6); pendulo.poner(por(afuera(q, rp, zp), giraY(v)), !quieto); ancora.poner(por(afuera(q, rp, zp), giraY(v)), !quieto);
      escape.poner(por(afuera(q, re, ze), giraY((k + paso) * 6 * RAD)));
    },
  };
}
