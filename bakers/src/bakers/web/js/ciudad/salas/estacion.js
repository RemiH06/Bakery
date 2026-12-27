// La Estación por dentro: una locomotora por proyecto que se despliega. Descansa en su cochera; la que espera visto bueno está en la
// tornamesa con la señal en rojo, y mientras se despliega la tornamesa da vueltas. El tablero dice la versión que corre cada una.
import { fecha } from "../../util.js";
import { centro, pared, seccion, servicios, varios } from "./comun.js";

const COCHERAS = { linneo: "LinNeo", mapo: "Mapo", proun: "Proun", ryoko: "Ryoko", senku: "Senku", tabularium: "Tabularium" };
const corta = (v) => (v || "").slice(0, 7);

function versiones(s) {
  const d = s.despliegue ?? {};
  return { texto: [d.etapa && `Va en la etapa «${d.etapa}».`, d.motivo],
    medidas: [["Corre la versión", corta(d.desplegado) || "ninguna"], d.pendiente && ["Espera la versión", corta(d.pendiente)], d.modo && ["Se despliega", d.modo === "auto" ? "solo, si su CI pasa" : "con tu visto bueno"], d.cambio && ["Último cambio", fecha(d.cambio)]].filter(Boolean) };
}

export const PIDE = [], ALIAS = { anden: "tablero", taller: "tablero" }, LISTA = "Vías";
export function leer(mundo) {
  const todos = servicios(mundo, s => s.proceso === "despliegue"), de = (p) => todos.find(s => s.proyecto === p), sin = todos.filter(s => !Object.hasOwn(COCHERAS, s.proyecto));
  const espera = todos.filter(s => s.animo === "espera"), sale = todos.find(s => s.estado === "desplegando"), mesa = sale ?? espera[0], nombre = (s) => COCHERAS[s.proyecto] ?? s.proyecto;
  const secciones = [
    seccion("tornamesa", "La tornamesa", "Aquí se para la que pide tu visto bueno", mesa ? { eco: true, procesos: [mesa], dice: `${nombre(mesa)} ${sale ? "va saliendo" : "espera"}`, ...versiones(mesa) } : { animo: "quieto", dice: "Libre", texto: ["Nadie espera."] }),
    seccion("tablero", "El tablero", "Qué versión corre cada proyecto", { eco: true, procesos: todos, dice: varios(todos.length, "proyecto", "proyectos"), texto: [sin.length && `Sin cochera todavía: ${sin.map(s => s.proyecto).join(", ")}.`] }),
    ...Object.entries(COCHERAS).map(([id, n]) => { const s = de(id); return seccion(id, n, "", s ? { procesos: [s], ...versiones(s) } : { animo: "descansa", dice: "Sin despliegue", texto: ["Ninguna máquina lo despliega ahora."] }); }),
  ];
  return { secciones, mesa: mesa && Object.hasOwn(COCHERAS, mesa.proyecto) ? mesa.proyecto : "", saliendo: !!sale,
    renglones: Object.entries(COCHERAS).map(([id, n]) => { const s = de(id); return { id, nombre: n, version: corta(s?.despliegue?.desplegado) || "-", animo: s?.animo ?? "descansa" }; }),
    frase: !todos.length ? "Preguntando a las máquinas…" : `${varios(todos.length, "proyecto", "proyectos")}${sale ? `; ${nombre(sale)} va saliendo` : espera.length ? "" : "; nadie espera"}.` };
}

// ---------------------------------------------------------------- la escena

const TABLERO = { fallo: "FALLÓ", espera: "ESPERA", corre: "SALE", atrasado: "TARDE", quieto: "BIEN", descansa: "QUIETA", nadie: "SIN SEÑAL" };
const CASA = 13.6, MESA = -.5, HUMOS = 9;  // a qué distancia del centro descansa una locomotora en su cochera y en la tornamesa

export function vistas(A) {
  return { tornamesa: { r: 0, z: 1.4, az: 200, el: 17, d: 12.4, angosta: 16 }, tablero: centro(202.5, 2.6, 10.4, 6, 4, { el: 1, lejos: 11 }),
    ...Object.fromEntries(Object.entries(A.cocheras).map(([k, a]) => [k, pared(a, 11.4, 2.7, 6.6, 5.6, { giro: -27, el: 7, lejos: 9.4 })])) };
}

export function crearVida(t, A) {
  const { mira, por, en, escala, giraY, valor, marcos, ROJO, VERDE, GRIS } = t, IDS = Object.keys(COCHERAS), RAD = Math.PI / 180;
  const locos = Object.fromEntries(IDS.map(k => [k, t.pieza(`loco ${k}`, { sec: k, sombra: true })])), puente = t.pieza("puente", { sec: "tornamesa", sombra: true }), humos = Array.from({ length: HUMOS }, () => t.pieza("humo").ver(false));
  const brazos = marcos("brazo senal"), luces = marcos("luz senal"), senales = Object.fromEntries(IDS.map((k, i) => { const brazo = t.pieza("brazo senal", { sec: k });
    return [k, { sube: valor((v, anda) => brazo.poner(por(brazos[i], giraY(.72 * v)), anda), 3), roja: t.pieza("luz senal", { sec: k, m: por(luces[i], en(0, 0, .26)) }), verde: t.pieza("luz senal", { sec: k, m: por(luces[i], en(0, 0, -.26)) }) }]; }));
  const renglones = marcos("tablero").flatMap(m => IDS.map((k, j) => [[-1.45, 1.75], [.35, 1.35], [1.75, 1.15]].map(([x, ancho]) => t.letrero(por(m, en(x, -.10, .62 - .36 * j)), { alto: .20, ancho, color: t.ORO, sec: "tablero" }))));
  const relojes = marcos("reloj").map(m => [m, t.pieza("hora", { sec: "tablero" }), t.pieza("minuto", { sec: "tablero" })]);
  // La tornamesa: `en` es la que tiene encima, `sale` qué tan adentro va (0 en su cochera, 1 sobre la mesa) y `giro` hacia dónde apunta
  const mesa = { en: "", sale: 0, giro: A.cocheras.tabularium }; let quiere = "", saliendo = false, primera = true, puesto = "", minuto = -1;
  const llegar = (de, a, paso) => Math.abs(a - de) <= paso ? a : de + Math.sign(a - de) * paso, cerca = (a) => mesa.giro + ((a - mesa.giro + 540) % 360 + 360) % 360 - 180;

  function andar(dt, quieto) {
    if (quieto || primera) { Object.assign(mesa, { en: quiere, sale: quiere ? 1 : 0, giro: A.cocheras[quiere || mesa.en] ?? mesa.giro }); return; }
    const va = mesa.en || quiere; if (!va) return;
    const regresa = mesa.en && mesa.en !== quiere, a = cerca(A.cocheras[va]);
    if (mesa.en && !regresa && mesa.sale === 1) { if (saliendo) mesa.giro += dt * 14; return; }  // ya está arriba: espera, o da vueltas mientras se despliega
    if (mesa.giro !== a) { mesa.giro = llegar(mesa.giro, a, dt * 26); return; }              // primero apunta la vía
    mesa.en = va; mesa.sale = llegar(mesa.sale, regresa ? 0 : 1, dt * .17); if (regresa && !mesa.sale) mesa.en = "";
  }

  return {
    vista: (s) => quiere && (!s || s === "tornamesa") ? { az: A.cocheras[quiere] + 202.5 } : null,  // casi de frente a la que espera, entre dos columnas
    datos(d) {
      quiere = d.mesa; saliendo = d.saliendo;
      d.renglones.forEach((r, j) => {
        const mal = r.animo === "fallo", para = mal || r.animo === "espera" || r.animo === "atrasado", s = senales[r.id];
        s.sube.a(para ? 0 : 1); s.roja.luz(para ? ROJO : GRIS); s.verde.luz(para || r.animo === "nadie" ? GRIS : VERDE); locos[r.id].apagar(r.animo === "nadie");
        for (let b = 0; b < 4; b++) { const [n, v, e] = renglones[b * IDS.length + j]; n.decir(r.nombre); v.decir(r.version); e.decir(TABLERO[r.animo]).color(para ? ROJO : r.animo === "nadie" ? GRIS : t.ORO); }
      });
    },
    mover(reloj, dt, quieto) {
      andar(dt, quieto); primera = false;
      const firma = `${mesa.en} ${mesa.sale} ${mesa.giro}`, anda = firma !== puesto && puesto !== "" && !quieto;
      if (firma !== puesto) {
        puesto = firma; puente.poner(mira(mesa.giro, 0), anda);
        for (const k of IDS) { const mia = mesa.en === k, r = mia ? CASA + (MESA - CASA) * mesa.sale : CASA; locos[k].poner(mira(mia ? mesa.giro : A.cocheras[k], r, .02), mia && anda); }
      }
      for (const s of Object.values(senales)) s.sube.paso(dt, quieto);
      // El vapor de la que está en la mesa: poco mientras espera, mucho cuando sale
      const fuerza = !mesa.en || quieto ? 0 : saliendo || anda ? 1 : .45, r = CASA + (MESA - CASA) * mesa.sale;
      humos.forEach((h, i) => { h.ver(fuerza); if (!fuerza) return; const k = (reloj * (.16 + .12 * fuerza) + i / HUMOS) % 1; h.poner(por(mira(mesa.giro, r, .02), en(.5 * k * Math.sin(i * 2.4), -2.95 + k * 1.1, 3.9 + k * 3.6), escala((.25 + 1.25 * k) * fuerza * Math.min(1, k * 8) * Math.min(1, (1 - k) * 3))), true); });
      const f = new Date(), m = f.getMinutes(); if (m !== minuto) { minuto = m; for (const [x, a, b] of relojes) { a.poner(por(x, giraY((f.getHours() % 12 + m / 60) * 30 * RAD))); b.poner(por(x, giraY(m * 6 * RAD))); } }
    },
    estado: () => ({ mesa: mesa.en, sale: +mesa.sale.toFixed(2), giro: Math.round(mesa.giro) }),
  };
}
