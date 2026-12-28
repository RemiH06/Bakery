// Senku por dentro: la bola 8. El dado contesta «¿está bien Senku?» con la cara que toca según su estado y se la enseña a quien mira. En la
// ventanilla se lee la versión que corre, y suben burbujas mientras esté en orden. El pizarrón lleva la cuenta de lo que le preguntan.
import { hora } from "../../util.js";
import { animoDe, corta, enlaces, MOTIVO, nombreEnlace, num, pared, responde, seccion, servicios, varios, versiones } from "./comun.js";

const DICE = { quieto: ["SÍ", "CLARO", "ASÍ ES", "SEGURO", "SIN DUDA"], espera: ["ESPERA", "PUEDE SER", "CASI"], atrasado: ["MAÑANA", "OTRA VEZ"], fallo: ["NO", "MEJOR NO", "AHORA NO"], descansa: ["QUIZÁS", "TAL VEZ"], nadie: ["NI IDEA"] };
const CONTESTA = { ...DICE, corre: DICE.quieto };

// Cada pregunta le llega a un modelo por Wicker, que anota cuántas pide cada cliente. Sin uso anotado, nadie le ha preguntado
function preguntas({ uso }) {
  if (!uso?.clientes?.some(c => c.nombre === "senku")) return null;
  const { hoy, semana } = uso.uso?.senku ?? {};
  return { hoy: hoy?.peticiones ?? 0, semana: semana?.peticiones ?? 0, ultima: semana?.ultima, rechazos: Object.values(semana?.rechazos ?? {}).reduce((a, b) => a + b, 0) };
}

export const PIDE = ["enlaces", "uso"], LISTA = "Respuestas";
export function leer(mundo) {
  const todos = servicios(mundo, s => s.proyecto === "senku"), sale = todos.find(s => s.proceso === "despliegue"), ligas = enlaces(mundo, x => x.proyecto === "senku"), mal = ligas.filter(x => !responde(x));
  const animo = mal.length ? "fallo" : todos.length ? animoDe(todos) : "nadie", v = versiones(sale), p = preguntas(mundo), version = corta(sale?.despliegue?.desplegado);
  const secciones = [
    seccion("poliedro", "El dado", "¿Está bien Senku?", { animo, procesos: todos, dice: CONTESTA[animo][0].toLowerCase().replace(/^./, c => c.toUpperCase()), aviso: mal.length ? "No responde" : undefined,
      medidas: ligas.map(x => [nombreEnlace(x), MOTIVO[x.estado] ?? "Sin probar"]), ligas: ligas.map(x => [x.url, "Senku"]) }),
    seccion("ventanilla", "La ventanilla", "La versión que corre", sale ? { eco: true, procesos: [sale], dice: version || "Sin nombre", ...v } : { animo: "nadie", dice: "Sin dato" }),
    seccion("pizarron", "El pizarrón", "Lo que le han preguntado", p ? { animo: "quieto", dice: p.hoy ? varios(p.hoy, "pregunta hoy", "preguntas hoy") : "Ninguna hoy",
      medidas: [["Hoy", num(p.hoy)], ["En siete días", num(p.semana)], p.ultima && ["La última", hora(p.ultima)], p.rechazos && ["Rechazadas", num(p.rechazos)]].filter(Boolean) } : { animo: "nadie", dice: "Sin dato", texto: [mundo.uso === null && "Wicker no contesta."] }),
  ];
  return { secciones, animo, version, preguntas: p, animoVersion: secciones[1].animo, frase: !todos.length ? "Preguntando a las máquinas…" : `Corre la versión ${version || "sin nombre"}.` };
}

// ---------------------------------------------------------------- la escena

const CAMBIA = 14, BURBUJAS = 26, AZAR = (i, k) => (Math.sin(i * 127.1 + k * 311.7) * 43758.5453 % 1 + 1) % 1;  // segundos entre una respuesta y otra; un azar que siempre sale igual

export function vistas() {
  return { poliedro: { r: 0, z: 4.4, az: 22, el: 3, d: 8, angosta: 9.8 }, ventanilla: pared(262, 11.6, 5.6, 6.6, 6.2, { giro: 10, el: 2, lejos: 7.4 }), pizarron: pared(98, 10.9, 2.35, 3.9, 2.8, { giro: -16, el: 3, lejos: 5.4 }) };
}

export function crearVida(t, A) {
  const { por, en, escala, giraZ, volteo, mira, marcos, AMBAR, ROJO, GRIS } = t, dado = t.pieza("poliedro", { sec: "poliedro", sombra: true }), [aro] = marcos("orbita"), orbita = t.pieza("orbita", { sec: "poliedro" });
  const [arriba, abajo] = marcos("ventanilla"), titulo = t.letrero(arriba, { alto: .40, ancho: 2, sec: "ventanilla" }), version = t.letrero(abajo, { alto: .46, ancho: 2.5, sec: "ventanilla" }), ventanilla = t.fija("ventanilla");
  const [hoy, semana] = marcos("pizarron").map((m, i) => t.letrero(m, { alto: i ? .28 : .40, ancho: 2.4, color: t.GIS, sec: "pizarron" }));
  const giro = volteo(en(0, 0, A.poliedro)), burbujas = Array.from({ length: BURBUJAS }, (_, i) => ({ p: t.pieza("burbuja").ver(false), a: 360 * AZAR(i, 1), r: 4.2 + 2.4 * AZAR(i, 2), e: .07 + .14 * AZAR(i, 3), prisa: .05 + .05 * AZAR(i, 4), fase: AZAR(i, 5) }));
  let animo = "", cara = "", turno = 0, sigue = 0, desde = NaN, cambia = false, vivo = false, puesto = false;

  return {
    datos(d) {
      if (d.animo !== animo) { animo = d.animo; turno = 0; cambia = true; }
      vivo = animo === "quieto" || animo === "corre"; for (const b of burbujas) b.p.ver(vivo);
      titulo.decir(d.version ? "VERSIÓN" : "SIN"); version.decir(d.version || "DATO"); ventanilla.luz({ fallo: ROJO, espera: AMBAR, atrasado: AMBAR, nadie: GRIS }[d.animoVersion] ?? null);
      hoy.decir(d.preguntas ? `Hoy ${num(d.preguntas.hoy)}` : "Sin"); semana.decir(d.preguntas ? `7 días ${num(d.preguntas.semana)}` : "dato");
      t.apagar(s => s === "poliedro" && animo === "nadie");
    },
    mover(reloj, dt, quieto, vista) {
      const opciones = CONTESTA[animo] ?? CONTESTA.nadie;
      if (cambia || !quieto && reloj > sigue) { if (!cambia) turno++; cambia = false; sigue = reloj + CAMBIA; cara = opciones[turno % opciones.length]; desde = NaN; }
      // Sigue a quien mira, pero solo cuando ya se le fue de lado: si no, no pararía nunca de moverse
      if (!(Math.abs(((vista.az - desde) % 360 + 540) % 360 - 180) < (quieto ? .5 : 15))) { desde = vista.az ?? 0; giro.a(A.caras[cara], desde); }
      const [m, anda] = giro.paso(dt, quieto || !puesto); if (anda || !puesto || quieto) dado.poner(m, anda); puesto = true;
      orbita.poner(por(aro, giraZ(vivo && !quieto ? reloj * .12 : 0)), vivo && !quieto);
      if (vivo) for (const b of burbujas) { const u = quieto ? b.fase : (reloj * b.prisa + b.fase) % 1, e = b.e * (.6 + .6 * u) * Math.min(1, (1 - u) * 8); b.p.poner(por(mira(b.a + 14 * Math.sin(u * 9 + b.fase * 6), b.r, -.5 + 12.6 * u), escala(Math.max(.001, e))), !quieto); }
    },
    estado: () => ({ cara, animo }),
  };
}
