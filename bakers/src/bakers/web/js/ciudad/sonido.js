// Lo que se oye en Bakerland, si alguien lo prende. Al fondo, la cascada es la Pi y la Caldera es Pixilate, que resopla más seguido mientras
// más trabaja; la máquina que no contesta se calla. Los pájaros y los grillos dicen si es de día. Encima van los avisos de `avisos.js`, uno a
// la vez, del lado donde quedó su edificio y siempre también por escrito. Las grabaciones y sus créditos: /web/sonidos/CREDITOS.txt.
import { el, poner } from "../util.js";
import { frase, NOMBRE, oir } from "./avisos.js";

const PRENDIDO = "bakery.sonido", OIDOS = "bakery.avisos";
// Decibeles de cada grabación. Son los de la muestra que se aprobó de oído: aquí no se mueven sin volver a oírla
const NIVEL = { rebato: -2.9, camotero: -3.2, campanada: -4.9, tren: -2.3, cascada: -18.7, pajaros: -6.2, grillos: -15.3, bufido: -20.9 };
const AVISOS = ["rebato", "camotero", "campanada", "tren"], AGACHADO = .5;  // cuánto queda del fondo mientras suena un aviso
const MANSA = 3.2, TOPE = .78, MAS = 6;  // la Caldera: segundos entre resoplidos sin trabajo y a tope, y cuántos decibeles sube
const CAE = Float32Array.from({ length: 33 }, (_, i) => Math.cos(i / 32 * Math.PI / 2) ** 2);
const db = (x) => 10 ** (x / 20), hora = (t) => new Date(t).toLocaleTimeString("es-MX", { timeStyle: "short" });

// `boton` lo prende y lo apaga, `letrero` dice qué sonó, `lado(edificio)` va de -1 (izquierda) a 1 e `ir(edificio)` lleva a él
export function crearSonido({ boton, letrero, lado, ir }) {
  let ctx = null, salida, fondo, vivo = false, falla = false, piezas = {}, capas = {}, maquinas = [], ciudad = null, noche = 0;
  let memoria = {}, cola = [], sonando = false, ultimo = null, uso = -1, bufido = null, reloj = 0, toca = 0;

  const suave = (p, v, s = .5) => p.setTargetAtTime(v, ctx.currentTime, s);
  const traer = (n) => piezas[n] ??= fetch(`/web/sonidos/${n}.ogg`).then(r => { if (!r.ok) throw new Error(`${n}: ${r.status}`); return r.arrayBuffer(); }).then(b => ctx.decodeAudioData(b));
  function tocar(pieza, sale, cuando = 0) { const s = ctx.createBufferSource(); s.buffer = pieza; s.connect(sale); s.start(cuando); return s; }
  // Una pieza de un solo canal, puesta de un lado. A la mitad, el paneo le quita 3 dB a cada oído: se le regresan
  function desde(edificio, fuerza, sale) {
    const g = ctx.createGain(), p = ctx.createStereoPanner(); g.gain.value = fuerza * Math.SQRT2; p.pan.value = lado(edificio) * .8;
    g.connect(p).connect(sale); return g;
  }

  // ---------------------------------------------------------------- el fondo

  // Una grabación que da vueltas. Se baja la primera vez que hace falta: de día no se piden los grillos
  function capa(n, cuanto) {
    const c = capas[n] ??= { cuanto: 0, gana: null };
    c.cuanto = cuanto * db(NIVEL[n]);
    if (c.gana) return suave(c.gana.gain, c.cuanto, 1);
    if (!cuanto || c.pide) return;
    c.pide = true; const suyo = ctx;
    traer(n).then(b => {
      if (suyo !== ctx) return;
      c.gana = ctx.createGain(); c.gana.gain.value = 0; c.gana.connect(fondo); tocar(b, c.gana).loop = true; suave(c.gana.gain, c.cuanto, 1);
    }).catch(fallar(suyo));
  }

  function resoplar() {
    clearTimeout(reloj); reloj = 0;
    if (!vivo || uso < 0 || document.hidden || !bufido) return;
    const cada = MANSA * (1 - uso) + TOPE * uso, dura = Math.min(1.75, cada * 1.25), cae = Math.min(1.1, cada * .8), fuerza = db(NIVEL.bufido + MAS * uso), g = desde("caldera", fuerza, fondo);
    toca = Math.max(toca, ctx.currentTime + .05);
    g.gain.setValueCurveAtTime(CAE.map(x => x * fuerza * Math.SQRT2), toca + dura - cae, cae);
    tocar(bufido, g, toca).stop(toca + dura);
    toca += cada; reloj = setTimeout(resoplar, (toca - ctx.currentTime - .1) * 1000);
  }

  const agachar = () => suave(fondo.gain, document.hidden ? 0 : sonando ? AGACHADO : 1, .3);
  function ambiente() {
    const viva = (l) => maquinas.find(m => m.lado === l && m.visto && !m.muda), pix = viva("meseta")?.recursos;
    capa("cascada", viva("penon") ? 1 : 0); capa("pajaros", 1 - noche); capa("grillos", noche);
    uso = pix ? Math.min(1, Math.max(pix.cpu ?? 0, pix.gpu?.uso ?? 0) / 100) : -1;
    if (!reloj) resoplar();
  }

  // ---------------------------------------------------------------- los avisos

  function escuchar() {
    const r = oir(memoria, maquinas, ciudad, Date.now());
    memoria = r.memoria; cola.push(...r.suenan);
    try { sessionStorage.setItem(OIDOS, JSON.stringify(memoria)); } catch { /* sin almacenamiento: al volver de un edificio suenan otra vez */ }
    if (!sonando) siguiente();
  }

  async function siguiente() {
    const a = cola.shift(), suyo = ctx, seguir = () => { if (suyo === ctx) siguiente(); };
    sonando = !!a; agachar();
    if (!a) return dormir();
    ultimo = { ...a, hora: Date.now() }; pintar();
    try {
      const b = await traer(a.que); await suyo.resume();
      if (suyo !== ctx) return;
      if (a.que === "tren") { const g = ctx.createGain(); g.gain.value = db(NIVEL.tren); g.connect(salida); tocar(b, g).onended = seguir; }  // ya viene cruzando de un lado al otro
      else tocar(b, desde(a.edificio, db(NIVEL[a.que]), salida)).onended = seguir;
    } catch (e) { fallar(suyo)(e); seguir(); }
  }

  // Con la pestaña escondida el fondo se calla y el audio se duerme; un aviso lo despierta
  function dormir() { const suyo = ctx; if (document.hidden) setTimeout(() => { if (document.hidden && suyo === ctx && !sonando) ctx?.suspend(); }, 1500); }
  document.addEventListener("visibilitychange", () => {
    if (!vivo) return;
    agachar();
    if (document.hidden) dormir(); else { ctx.resume(); ambiente(); }
  });

  // ---------------------------------------------------------------- prenderlo

  const fallar = (suyo) => (e) => { if (suyo !== ctx) return; console.warn("Sin sonido:", e); falla = true; pintar(); };

  function pintar() {
    boton.textContent = `Sonido: ${ctx ? "sí" : "no"}`;
    letrero.hidden = !ctx;
    if (!ctx) return;
    poner(letrero, falla && "No se pudieron bajar los sonidos: apágalo y préndelo para intentar otra vez. ", !vivo ? "El navegador no deja que suene hasta que toques la página."
      : ultimo ? [`${hora(ultimo.hora)}, ${NOMBRE[ultimo.que].toLowerCase()}: `, el("button", { type: "button", onclick: () => ir(ultimo.edificio) }, frase(ultimo))]
      : !falla && "Al fondo, la cascada es la Pi y la Caldera es Pixilate.");
  }

  // El navegador no deja sonar una página que nadie ha tocado: si se quedó prendido, arranca con el primer toque o tecla
  function empezar() {
    if (!ctx || vivo || ctx.state !== "running") return;
    vivo = true; for (const t of TOQUES) removeEventListener(t, despertar, true);
    pintar();
    if (ciudad) datos(maquinas, ciudad);
  }
  const TOQUES = ["pointerup", "keydown", "click"], despertar = () => ctx?.resume();

  function prender(antes) {
    ctx = new AudioContext(); salida = ctx.createGain(); fondo = ctx.createGain(); fondo.gain.value = 0; fondo.connect(salida).connect(ctx.destination);
    memoria = antes; const suyo = ctx;
    for (const t of TOQUES) addEventListener(t, despertar, true);
    ctx.onstatechange = empezar;
    // Los avisos se bajan de una vez: si la que se cae es la máquina que los sirve, ya están aquí
    Promise.all(AVISOS.map(traer)).catch(fallar(suyo));
    traer("bufido").then(b => { if (suyo !== ctx) return; bufido = b; if (vivo && !reloj) resoplar(); }).catch(fallar(suyo));
    ctx.resume(); pintar();
  }

  function apagar() {
    clearTimeout(reloj); for (const t of TOQUES) removeEventListener(t, despertar, true);
    ctx.onstatechange = null; ctx.close();
    ctx = null; vivo = sonando = falla = false; piezas = {}; capas = {}; cola = []; ultimo = bufido = null; reloj = toca = 0;
    pintar();
  }

  boton.addEventListener("click", () => {
    if (ctx) apagar(); else prender({});  // al prenderlo suena lo que ya esté esperando
    try { if (ctx) localStorage.setItem(PRENDIDO, "sí"); else { localStorage.removeItem(PRENDIDO); sessionStorage.removeItem(OIDOS); } } catch { /* sin almacenamiento: vale esta visita */ }
  });
  boton.hidden = !window.AudioContext;
  let quedo = null, antes = {};
  try { quedo = localStorage.getItem(PRENDIDO); antes = JSON.parse(sessionStorage.getItem(OIDOS)) ?? {}; } catch { /* sin almacenamiento, o ilegible */ }
  if (quedo && !boton.hidden) prender(antes); else pintar();

  function datos(ms, c) { maquinas = ms; ciudad = c; if (vivo) { escuchar(); ambiente(); } }
  return {
    datos,
    anochecer(k) { noche = k; if (vivo) ambiente(); },
    get prendido() { return vivo; },
    // Al entrar a un edificio el sonido se va con la luz, y de regreso vuelve
    irse(si) { if (ctx) suave(salida.gain, si ? 0 : 1, .3); },
    estado: () => ({ ctx, salida, vivo, noche, uso, sonando, cola: cola.map(a => a.que), ultimo, capas: Object.fromEntries(Object.entries(capas).map(([n, c]) => [n, c.gana?.gain.value])) }),
  };
}
