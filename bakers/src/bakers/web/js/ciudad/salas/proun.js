// Proun por dentro: la prensa imprime la versión que corre y baja una y otra vez mientras se despliega otra. Arriba, el disco gira y las
// ventanas del bloque están prendidas mientras el sitio responde; si deja de responder, el disco se vence y se para, y la cuña se sale.
// En el tendedero cuelga una hoja por cada fondo guardado, hasta cinco. No son los de verdad: esos solo los ve quien los hizo.
import { hora } from "../../util.js";
import { centro, corta, cuenta, enlaces, MOTIVO, nombreEnlace, num, responde, seccion, servicios, varios, versiones } from "./comun.js";

export const PIDE = ["enlaces", "cuentas"], LISTA = "Formas";
export function leer(mundo, ahora = Date.now()) {
  const todos = servicios(mundo, s => s.proyecto === "proun"), sale = todos.find(s => s.proceso === "despliegue"), otros = todos.filter(s => s !== sale);
  const ligas = enlaces(mundo, x => x.proyecto === "proun"), mal = ligas.filter(x => !responde(x)), llego = mundo.maquinas.some(m => !m.muda && m.enlaces), sitio = !ligas.length ? "nadie" : mal.length ? "fallo" : "corre";
  const v = versiones(sale), c = cuenta(mundo, "proun", ahora), secciones = [
    seccion("prensa", "La prensa", "La versión que corre", todos.length ? { procesos: todos, ...v, texto: [...v.texto, otros.length && `También corre ${otros.map(s => s.proceso || s.nombre).join(", ")}.`] } : { animo: "nadie", dice: "Sin dato" }),
    seccion("disco", "El disco", "El sitio: gira mientras responde", { animo: sitio, dice: !ligas.length ? llego ? "Sin dirección" : "Sin dato" : mal.length ? "No responde" : "Responde", aviso: "No responde",
      medidas: ligas.map(x => [nombreEnlace(x), MOTIVO[x.estado] ?? "Sin probar"]), ligas: ligas.map(x => [x.url, "Proun"]) }),
    seccion("fondos", "El tendedero", "Los fondos guardados", c ? { animo: "quieto", dice: c.fondos ? varios(c.fondos, "fondo", "fondos") : "Ninguno todavía", medidas: [["Guardados", num(c.fondos)], c.ultimo && ["El último", hora(c.ultimo)]].filter(Boolean),
      texto: ["Las hojas solo los cuentan: los fondos de verdad son privados.", c.vieja] } : { animo: "nadie", dice: "Sin dato" }),
  ];
  return { secciones, sitio, fondos: c ? c.fondos : null, animo: secciones[0].animo, sale: sale?.estado === "desplegando", version: corta(sale?.despliegue?.desplegado), espera: corta(sale?.despliegue?.pendiente),
    frase: !todos.length ? "Preguntando a las máquinas…" : [`Corre la versión ${corta(sale?.despliegue?.desplegado) || "sin nombre"}`, sitio === "corre" ? "el sitio responde" : sitio === "fallo" ? "el sitio no responde" : ""].filter(Boolean).join(" y ") + "." };
}

// ---------------------------------------------------------------- la escena

const CARRERA = .60, SALIDA = 1.7, VENCE = .52, CAE = .75, HOJAS = [0, 7, 2, 4, 3];  // cuánto baja la plancha hasta el papel y cuánto se sale la cuña, en metros; cuánto se ladea el disco (radianes) y cuánto cae; el dibujo de cada hoja

export function vistas() {
  return { prensa: { r: 0, z: 2.5, az: 128, el: 15, d: 8.4, angosta: 9.8 }, disco: { r: 0, z: 6.6, az: -8, el: 3, d: 9.4, angosta: 9.8 }, fondos: centro(235, 5, 4.9, 7, 3.9, { el: 2, lejos: 6.4 }) };
}

export function crearVida(t, A) {
  const { por, en, giraY, giraZ, valor, marcos, FOCO } = t, [prensa] = marcos("plancha"), [eje] = marcos("disco"), [hoja] = marcos("hoja");
  const disco = t.pieza("disco", { sec: "disco", sombra: true }), cuna = t.pieza("cuna", { sec: "disco", sombra: true }), plancha = t.pieza("plancha", { sec: "prensa", sombra: true }), tornillo = t.pieza("tornillo", { sec: "prensa", sombra: true });
  const focos = marcos("foco prensa").map(m => t.pieza("foco prensa", { sec: "prensa", m })), ventanas = t.fija("rascacielos");
  const versiones_ = marcos("version prensa").map(m => t.letrero(m, { alto: .24, ancho: 3, color: t.GIS, sec: "prensa" })), impresa = t.letrero(hoja, { alto: .42, ancho: 2, sec: "prensa" });
  const hojas = marcos("hoja fondo").map((m, i) => t.pieza(`hoja fondo ${HOJAS[i]}`, { sec: "fondos", m }).ver(false)), rotulos = marcos("fondos").map(m => t.letrero(m, { alto: .34, ancho: 2.6, sec: "fondos" }));
  const baja = valor((v, anda) => { const m = por(prensa, en(0, 0, -CARRERA * v)); plancha.poner(m, anda); tornillo.poner(por(m, giraZ(v * 5)), anda); }, 5);
  const fuera = valor((v, anda) => cuna.poner(en(...A.cuna.map(x => x * SALIDA * v)), anda), 1.6);
  let gira = false, sale = false, vuelta = 0, vencido = 0, puesta = "";
  const vence = valor(v => { vencido = v; }, 1.6);

  return {
    datos(d) {
      gira = d.sitio === "corre"; sale = d.sale; for (const x of [fuera, vence]) x.a(d.sitio === "fallo" ? 1 : 0); ventanas.luz(gira ? null : t.GRIS);
      impresa.decir(d.version); for (const x of versiones_) x.decir(d.sale ? `SALE ${d.espera || d.version}` : d.espera ? `${d.espera} ESPERA` : d.version ? `VERSIÓN ${d.version}` : "SIN DATO"); for (const f of focos) f.luz(FOCO[d.animo]);
      hojas.forEach((h, i) => h.ver(i < d.fondos)); for (const r of rotulos) r.decir(d.fondos === null ? "SIN DATO" : d.fondos ? varios(d.fondos, "fondo", "fondos") : "SIN FONDOS");
      t.apagar(s => s === "prensa" && d.animo === "nadie" || s === "disco" && d.sitio === "nadie");
    },
    mover(reloj, dt, quieto) {
      if (gira && !quieto) vuelta += dt * .28; vence.paso(dt, quieto);
      const firma = `${vuelta} ${vencido}`; if (firma !== puesta) { disco.poner(por(en(0, 0, -CAE * vencido), eje, giraY(VENCE * vencido), giraZ(vuelta)), puesta !== "" && !quieto); puesta = firma; }
      baja.a(sale && !quieto ? .5 - .5 * Math.cos(reloj * 2.4) : 0); baja.paso(dt, quieto); fuera.paso(dt, quieto);
    },
  };
}
