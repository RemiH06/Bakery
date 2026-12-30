// Subpestaña "Videos" de la hoja Cola: listas de YouTube que se descargan para verlas (23.Yutubify), en su propia
// cola y sin pasar por el análisis. Todo va por el puente del panel (`/api/yutubify/...`); los videos se ven y se
// borran en la página de Yutubify, publicada en el tailnet por la misma máquina que el panel.
import { api, el, enlace, indicador, listaMaquinas, poner } from "./util.js";

const PUERTO = 8023;
const BAJANDO = 2000, QUIETA = 15000;  // ms entre consultas con la subpestaña a la vista
const peso = (b) => b >= 1e9 ? `${+(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`;
const cuantos = (n, uno, varios = `${uno}s`) => `${n} ${n === 1 ? uno : varios}`;

export function crear(raiz) {
  let reloj = null, base = null, firma = null, dicho = null;
  const ahora = el("div", { class: "indicadores" });
  const controles = el("div", { class: "fila controles" });
  const aviso = el("span", { role: "status" });
  const listas = el("ul", { class: "items" });
  const url = el("input", { id: "v-enlace", type: "url", required: true, autocomplete: "off", inputmode: "url",
    placeholder: "https://www.youtube.com/playlist?list=…" });
  const calidad = el("select", { id: "v-calidad" },
    [[480, "480p, la más ligera"], [720, "720p"], [1080, "1080p, la más pesada"]].map(([v, t]) => el("option", { value: v, selected: v === 720 }, t)));
  const guardar = el("button", { class: "boton primario", type: "submit" }, "Agregar y descargar");

  // Lo que se responde a un botón de una lista sale en su renglón; lo demás, junto al formulario
  const avisar = (texto, error = false, lista = null) => {
    dicho = lista && { lista, texto, error };
    aviso.textContent = lista ? "" : texto; aviso.className = error ? "error" : "tenue";
  };

  // Una orden: el botón queda apagado mientras responde (leer una lista larga tarda) y luego se ve cómo quedó todo
  async function ordenar(boton, cual, cuerpo, alTerminar) {
    boton.disabled = true; boton.setAttribute("aria-busy", "true");
    try { avisar(alTerminar(await api(`/api/yutubify/${cual}`, cuerpo)) || "", false, cuerpo.lista); return true; }
    catch (e) { avisar(e.message, true, cuerpo.lista); return false; }
    finally {
      boton.disabled = false; boton.removeAttribute("aria-busy");
      if (document.activeElement === document.body) boton.focus();  // apagarlo le quitó el foco
      consultar();
    }
  }

  const form = el("form", { class: "pila", onsubmit: async (ev) => {
    ev.preventDefault();
    avisar("Leyendo la lista en YouTube…");
    const bien = await ordenar(guardar, "agregar", { enlace: url.value, calidad: Number(calidad.value) }, (r) =>
      !r.cabe ? `Se agregó sin descargar: pesa unos ${peso(r.por_bajar)} y no caben. Borra algo en Yutubify o baja la calidad.`
        : r.encolados ? `En cola: ${cuantos(r.encolados, "video")}, unos ${peso(r.por_bajar)}.` : "Esa lista ya estaba completa.");
    if (bien) url.value = "";
  } },
    el("p", { class: "ayuda" }, "Se guardan en Pixilate, de uno en uno, y se ven en Yutubify desde cualquier equipo con Tailscale. Para verlos sin conexión, ahí mismo cada video tiene un botón que lo guarda en tu equipo."),
    el("div", { class: "indicadores" },
      el("div", {}, el("label", { for: "v-enlace" }, "Enlace de la lista"), url),
      el("div", {}, el("label", { for: "v-calidad" }, "Calidad"), calidad)),
    el("div", { class: "fila" }, guardar, aviso));

  raiz.append(
    el("section", { class: "tarjeta", "aria-labelledby": "t-v-ahora" }, el("h3", { id: "t-v-ahora" }, "Ahora"), ahora, controles),
    el("section", { class: "tarjeta", "aria-labelledby": "t-v-agregar" }, el("h3", { id: "t-v-agregar" }, "Agregar una lista de YouTube"), form),
    el("section", { class: "tarjeta", "aria-labelledby": "t-v-listas" }, el("h3", { id: "t-v-listas" }, "Listas"), listas));

  function pintarAhora({ cola, listas }) {
    const a = cola.actual, pct = a?.total ? Math.min(100, Math.round(100 * a.bytes / a.total)) : 0;
    const medidor = a && el("span", { class: "medidor", role: "img", "aria-label": `${pct} % de este video` }, el("span", {}));
    if (medidor) medidor.firstChild.style.width = `${pct}%`;
    const suma = (k) => listas.reduce((s, l) => s + l[k], 0);
    poner(ahora,
      indicador("Descargando", a ? a.titulo : cola.pausada ? "En pausa" : cola.en_cola ? "Por empezar" : "Nada",
        a?.total ? `${peso(a.bytes)} de ${peso(a.total)}${a.velocidad ? `, a ${peso(a.velocidad)} por segundo` : ""}`
          : a ? "preparando, tarda unos segundos" : cola.aviso, medidor),
      indicador("En cola", cuantos(cola.en_cola, "video"), null),
      indicador("Descargados", cuantos(suma("listos"), "video"), `${peso(suma("bytes"))} en Pixilate`),
      indicador("Disco", `${peso(cola.libre)} libres`, `se pausa con menos de ${peso(cola.min_libre)}`));
    if (cola.pausada && cola.aviso) ahora.firstChild.classList.add("alerta");
  }

  function pintarControles({ cola }) {
    const cual = cola.pausada ? "reanudar" : "pausar";
    poner(controles,
      el("button", { type: "button", class: "boton", "data-foco": "pausa", onclick: (ev) => ordenar(ev.currentTarget, cual, {}, () => "") },
        cola.pausada ? "Continuar descargas" : "Pausar descargas"),
      enlace(base, "Abrir Yutubify", { class: "boton", "data-foco": "abrir" }));
  }

  function renglon(l) {
    const faltan = l.total - l.listos - l.en_cola;
    const orden = (cual, texto, alTerminar) => el("button", { type: "button", class: "boton", "data-foco": `${cual}-${l.id}`,
      "aria-label": `${texto}: ${l.titulo}`, onclick: (ev) => ordenar(ev.currentTarget, cual, { lista: l.id }, alTerminar) }, texto);
    return el("li", {},
      el("div", { class: "fila" }, enlace(`${base}#/lista/${l.id}`, l.titulo),
        el("span", { class: `insignia ${l.errores ? "e-fallido" : l.listos === l.total ? "e-analizado" : l.en_cola ? "e-bajado" : "e-pendiente"}` },
          l.errores ? `${l.errores} con error` : l.listos === l.total ? "completa" : l.en_cola ? `${l.en_cola} en cola` : l.listos ? `${faltan === 1 ? "falta" : "faltan"} ${faltan}` : "sin descargar")),
      el("span", { class: "tenue" }, [l.canal, `${l.listos} de ${cuantos(l.total, "video")}`, `${l.calidad}p`, l.bytes ? peso(l.bytes) : null].filter(Boolean).join(" · ")),
      el("div", { class: "fila" },
        faltan > 0 ? orden("descargar", `Descargar ${faltan === 1 ? "el que falta" : `los ${faltan} que faltan`} (${peso(l.por_bajar)})`,
          (r) => `En cola: ${cuantos(r.encolados, "video")}.`) : null,
        orden("leer", "Buscar nuevos", (r) => r.nuevos ? `${cuantos(r.nuevos, "video nuevo", "videos nuevos")}.` : "Nada nuevo."),
        dicho?.lista === l.id ? el("span", { class: dicho.error ? "error" : "tenue", role: "status" }, dicho.texto) : null));
  }

  // Lo que tiene botones solo se rehace si cambió, y el foco regresa a su botón: la consulta corre cada 2 s
  function pintar(d) {
    pintarAhora(d);
    const nueva = JSON.stringify([d.listas, d.cola.pausada, dicho]);
    if (nueva === firma) return;
    firma = nueva;
    const foco = raiz.contains(document.activeElement) ? document.activeElement.dataset.foco : null;
    pintarControles(d);
    poner(listas, d.listas.length ? d.listas.map(renglon) : el("li", { class: "tenue" }, "Todavía no hay ninguna. Pega arriba el enlace de una lista pública o no listada."));
    if (foco) raiz.querySelector(`[data-foco="${CSS.escape(foco)}"]`)?.focus();
  }

  async function consultar() {
    clearTimeout(reloj);
    if (raiz.closest("[hidden]")) return;  // en otra hoja o subpestaña: `mostrar` vuelve a empezar
    let cada = QUIETA;
    if (!document.hidden) {
      try {
        if (!base) {  // la publica la máquina del panel, que no siempre es la que sirve esta página
          const u = new URL("/", (await listaMaquinas()).panel || location.origin);
          u.port = PUERTO; base = u.href;
        }
        const d = await api("/api/yutubify");
        pintar(d);
        if (d.cola.actual || (d.cola.en_cola && !d.cola.pausada)) cada = BAJANDO;
      } catch (e) {
        firma = null;
        poner(ahora, indicador("Yutubify", "sin respuesta", e.message)); poner(controles); poner(listas);
      }
    }
    clearTimeout(reloj);  // otra consulta pudo empezar durante la espera
    reloj = setTimeout(consultar, cada);
  }

  return { mostrar: consultar };
}
