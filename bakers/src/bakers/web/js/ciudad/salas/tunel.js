// El Túnel por dentro: una boca por cada dirección pública. Si responde, se ve el día al otro lado y su señal está en verde; si no, está
// tapiada. El tren entra por una boca, da la vuelta por el anillo y sale por otra, siempre de las que responden: sin ninguna, se queda parado.
import { animoDe, donde, enlaces, MOTIVO, nombreEnlace, pared, responde, seccion, servicios, varios } from "./comun.js";

const LUGARES = 9;

export const PIDE = ["enlaces"], LISTA = "Bocas";
export function leer(mundo) {
  const nubes = servicios(mundo, s => (s.proceso || s.nombre).startsWith("cloudflared")), sitios = new Map(), llego = mundo.maquinas.some(m => !m.muda && m.enlaces);
  for (const x of enlaces(mundo, x => x.alcance !== "tailnet")) { const h = new URL(x.url).hostname; sitios.set(h, [...(sitios.get(h) ?? []), x]); }
  const todas = [...sitios].map(([h, xs]) => ({ nombre: h.split(".")[0], ligas: xs, bien: xs.every(responde) })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  const n = Math.min(todas.length, LUGARES), bocas = todas.slice(0, n).map((b, i) => ({ ...b, i: Math.floor(i * LUGARES / n) })), sobran = todas.slice(n), bien = todas.filter(b => b.bien).length;
  const secciones = [
    seccion("cabina", "La cabina", "Una palanca por boca, y el servicio que las conecta", { procesos: nubes, eco: bien < todas.length && !nubes.some(s => s.animo === "fallo"), animo: nubes.length ? animoDe(nubes) : todas.length ? bien ? "corre" : "fallo" : "nadie",
      dice: todas.length ? `${bien} de ${todas.length} abiertas` : llego ? "Nada público" : "Sin dato", texto: [sobran.length && `Sin boca: ${sobran.map(b => b.nombre).join(", ")}.`] }),
    ...bocas.map(b => seccion(`boca${b.i}`, b.nombre, "Se abre desde cualquier parte", { animo: b.bien ? "corre" : "fallo", dice: b.bien ? "Responde" : "No responde", aviso: "No responde",
      medidas: b.ligas.map(x => [nombreEnlace(x) === b.nombre ? "Sitio" : nombreEnlace(x), MOTIVO[x.estado] ?? "Sin probar"]), ligas: b.ligas.map(x => [x.url, nombreEnlace(x)]) })),
  ];
  return { secciones, bocas: bocas.map(({ i, nombre, bien }) => ({ i, nombre, bien })), animo: secciones[0].animo,
    frase: !llego ? "Probando qué responde…" : todas.length ? `${varios(todas.length, "dirección pública", "direcciones públicas")}${bien === todas.length ? "; todas responden" : ""}.` : "Nada sale a internet." };
}

// ---------------------------------------------------------------- la escena

const PRISA = 2.5, CARROS = [0, 3.35, 6.15, 8.95], COLA = 11, HUMOS = 8, ORILLA = 13;  // metros por segundo; a cuántos de la locomotora va cada vagón; hasta dónde se ve el humo
const { PI, sin, cos, atan2, hypot, floor } = Math, RAD = PI / 180;

// Un carril: a tantos metros de su inicio, dónde va un carro y hacia dónde apunta. Se apoya en sus dos ejes, así no brinca en las curvas
function carril(puntos) {
  const largo = [0]; for (let i = 1; i < puntos.length; i++) largo.push(largo[i - 1] + hypot(puntos[i][0] - puntos[i - 1][0], puntos[i][1] - puntos[i - 1][1]));
  const en = (s) => { let i = 1; while (i < puntos.length - 1 && largo[i] < s) i++; const u = (s - largo[i - 1]) / (largo[i] - largo[i - 1]), [a, b] = [puntos[i - 1], puntos[i]]; return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; };
  return { largo: largo.at(-1), en(s, eje = .7) { const [x0, y0] = en(s - eje), [x1, y1] = en(s + eje); return [(x0 + x1) / 2, (y0 + y1) / 2, atan2(y1 - y0, x1 - x0)]; } };
}

export function vistas(A) {
  return { "": { az: -10 }, cabina: { r: 0, z: 4.2, az: 160, el: 7, d: 8.4, angosta: 9.8 }, ...Object.fromEntries(A.marcos.boca.map((m, i) => [`boca${i}`, pared(donde(m).a, 13.6, 2.9, 6, 6.4, { giro: i % 2 ? -8 : 8, el: 7, lejos: 9 })])) };
}

export function crearVida(t, A) {
  const { por, en, escala, giraX, giraY, giraZ, valor, marcos, VERDE, ROJO, GRIS } = t, lugares = marcos("boca"), rotulos = marcos("rotulo"), brazos = marcos("brazo senal"), luces = marcos("luz senal"), leds = marcos("led plano"), palancas = marcos("palanca");
  const bocas = lugares.map((m, i) => {
    const sec = `boca${i}`, brazo = t.pieza("brazo senal", { sec }), palanca = t.pieza("palanca", { sec: "cabina" });
    return { tapia: t.pieza("tapia", { sec, m }), cerrado: t.pieza("cerrado", { sec, m }), tabla: t.pieza("rotulo boca", { sec, m: rotulos[i] }), nombre: t.letrero(por(rotulos[i], en(0, -.115, -.25)), { alto: .50, ancho: 3.45, sec }),
      roja: t.pieza("luz senal", { sec, m: por(luces[i], en(0, 0, .26)) }), verde: t.pieza("luz senal", { sec, m: por(luces[i], en(0, 0, -.26)) }), led: t.pieza("led plano", { sec: "cabina", m: leds[i] }),
      abre: valor((v, anda) => { brazo.poner(por(brazos[i], giraY(.72 * v)), anda); palanca.poner(por(palancas[i], giraX(.34 - .68 * v)), anda); }, 3) };
  });
  const tren = ["loco", "vagon 0", "vagon 1", "vagon 2"].map(p => t.pieza(p, { sec: "cabina", sombra: true })), humos = Array.from({ length: HUMOS }, () => t.pieza("humo").ver(false)), linterna = t.fija("torre senales");

  // Por las bocas nones se entra al anillo y por las pares se sale: así la locomotora siempre va adelante
  const angulo = lugares.map(m => { const e = m.elements; return atan2(e[12], -e[13]) / RAD; }), arco = (de, a) => { const v = ((a - de) % 360 + 360) % 360, k = floor(v / 4); return Array.from({ length: k }, (_, i) => { const q = (de + v * (i + 1) / (k + 1)) * RAD; return [A.anillo * sin(q), -A.anillo * cos(q)]; }); };
  const orilla = (p) => atan2(p[0], -p[1]) / RAD;
  let abiertas = [], ruta = null, s = 0, viaje = 0, puesto = NaN;
  function trazar(entrando) {
    const de = abiertas.filter(i => i % 2), a = abiertas.filter(i => i % 2 === 0);
    if (!de.length || !a.length) { ruta = { ...carril([...arco(0, 359.9), ...arco(0, 359.9), ...arco(0, 359.9)]), da: 2 * PI * A.anillo }; s = ruta.da; return; }  // sin por dónde entrar y salir, da vueltas
    const x = de[viaje % de.length], y = a[viaje % a.length], entra = [...A.ramales[x]].reverse(), sale = A.ramales[y];
    ruta = { ...carril([...entra, ...arco(orilla(entra.at(-1)), orilla(sale[0])), ...sale]), de: x, a: y }; viaje++;
    s = entrando ? 0 : 38;  // al abrir la sala ya viene adentro, por el anillo
  }
  trazar(false);

  return {
    datos(d) {
      bocas.forEach((b, i) => {
        const x = d.bocas.find(q => q.i === i); b.tapia.ver(!x?.bien); b.cerrado.ver(x && !x.bien); b.tabla.ver(x); b.nombre.decir(x?.nombre ?? "");
        b.abre.a(x?.bien ? 1 : 0); b.roja.luz(x && !x.bien ? ROJO : GRIS); b.verde.luz(x?.bien ? VERDE : GRIS); b.led.luz(!x ? GRIS : x.bien ? VERDE : ROJO);
      });
      const antes = abiertas.join(); abiertas = d.bocas.filter(b => b.bien).map(b => b.i);
      if (abiertas.join() !== antes && (ruta.da || !abiertas.includes(ruta.de) || !abiertas.includes(ruta.a))) trazar(false);
      linterna.luz(d.animo === "fallo" || d.bocas.some(b => !b.bien) ? ROJO : d.animo === "nadie" ? GRIS : null);
    },
    mover(reloj, dt, quieto) {
      for (const b of bocas) b.abre.paso(dt, quieto);
      const anda = abiertas.length > 0 && !quieto; if (anda) s += dt * PRISA;
      if (ruta.da) { if (s > 2 * ruta.da) s -= ruta.da; } else if (s > ruta.largo) trazar(true);
      if (s !== puesto) { puesto = s; tren.forEach((c, i) => { const [x, y, h] = ruta.en(s - CARROS[i], i ? .7 : .95); c.poner(por(en(x, y, .06), giraZ(h + PI / 2)), anda); }); }
      const [x, y, h] = ruta.en(s, .95), fuma = anda && hypot(x, y) < ORILLA;
      humos.forEach((f, i) => { const k = (reloj * .3 + i / HUMOS) % 1; f.ver(fuma); if (fuma) f.poner(por(en(x, y, .06), giraZ(h + PI / 2), en(.2 * sin(i * 2.4) * k, -1.5 + 2.6 * k, 2.5 + 1.9 * k), escala((.22 + .72 * k) * Math.min(1, k * 8) * Math.min(1, (1 - k) * 3))), true); });
    },
    estado: () => ({ s: +s.toFixed(1), largo: +ruta.largo.toFixed(1), de: ruta.de, a: ruta.a }),
  };
}
