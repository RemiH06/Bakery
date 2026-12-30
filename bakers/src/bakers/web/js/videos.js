// Subpestaña "Videos" de la hoja Cola: listas de YouTube que se guardan para verlas o escucharlas (23.Yutubify), en su
// propia cola y sin pasar por el análisis. Las listas y las órdenes van por el puente del panel (`/api/yutubify/...`).
// Los archivos no: los enlaces llevan a Yutubify, que la misma máquina del panel publica en el tailnet. Ahí se ven, se
// escuchan y se borran, y de ahí sale el ZIP con la lista completa.
// Dos palabras para dos cosas: «traer» es de YouTube a Pixilate; «descargar», de Pixilate al equipo de quien lo abre.
import { api, el, enlace, indicador, listaMaquinas, poner } from "./util.js";

const PUERTO = 8023;
const CALIDADES = [[4320, "Video y audio, en la mejor calidad", "la mejor"], [1080, "Video en 1080p, y audio", "1080p"],
  [720, "Video en 720p, y audio", "720p"], [480, "Video en 480p, y audio", "480p"], [0, "Solo audio", "solo audio"]];
const BAJANDO = 2000, QUIETA = 15000;  // ms entre consultas con la subpestaña a la vista
const peso = (b) => b >= 1e9 ? `${+(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`;
const cuantos = (n, uno, varios = `${uno}s`) => `${n} ${n === 1 ? uno : varios}`;
const reloj_ = (s) => [s >= 3600 && Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].filter((x) => x !== false)
  .map((x, i) => i ? String(x).padStart(2, "0") : x).join(":");

export function crear(raiz) {
  let reloj = null, base = null, firma = null, dicho = null;
  const abiertas = new Map();  // id de la lista desplegada -> { de: cómo estaba la lista, videos }
  const ahora = el("div", { class: "indicadores" });
  const controles = el("div", { class: "fila controles" });
  const aviso = el("span", { role: "status" });
  const listas = el("ul", { class: "items" });
  const url = el("input", { id: "v-enlace", type: "url", required: true, autocomplete: "off", inputmode: "url",
    placeholder: "https://www.youtube.com/playlist?list=…" });
  const calidad = el("select", { id: "v-calidad" },
    CALIDADES.map(([v, t]) => el("option", { value: v }, t)));
  const guardar = el("button", { class: "boton primario", type: "submit" }, "Agregar y traer");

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
      !r.cabe ? `Se agregó sin traerla: pesa unos ${peso(r.por_bajar)} y no caben. Borra algo en Yutubify o baja la calidad.`
        : r.encolados ? `En cola: ${cuantos(r.encolados, "video")}, unos ${peso(r.por_bajar)}.` : "Esa lista ya estaba completa.");
    if (bien) url.value = "";
  } },
    el("p", { class: "ayuda" }, "Se guarda en Pixilate, video por video, y se ve o se escucha desde cualquier equipo con Tailscale. Para tenerla sin conexión, descarga la lista completa en un ZIP: los videos o puros audios."),
    el("div", { class: "indicadores" },
      el("div", {}, el("label", { for: "v-enlace" }, "Enlace de la lista"), url),
      el("div", {}, el("label", { for: "v-calidad" }, "Qué guardar"), calidad)),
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
      indicador("Trayendo de YouTube", a ? a.titulo : cola.pausada ? "En pausa" : cola.en_cola ? "Por empezar" : "Nada",
        a?.total ? `${peso(a.bytes)} de ${peso(a.total)}${a.velocidad ? `, a ${peso(a.velocidad)} por segundo` : ""}`
          : a ? "preparando, tarda unos segundos" : cola.aviso, medidor),
      indicador("En cola", cuantos(cola.en_cola, "video"), null),
      indicador("Guardado", `${cuantos(suma("con_video"), "video")}, ${cuantos(suma("con_audio"), "audio")}`, `${peso(suma("bytes"))} en Pixilate`),
      indicador("Disco", `${peso(cola.libre)} libres`, `se pausa con menos de ${peso(cola.min_libre)}`));
    if (cola.pausada && cola.aviso) ahora.firstChild.classList.add("alerta");
  }

  function pintarControles({ cola }) {
    const cual = cola.pausada ? "reanudar" : "pausar";
    poner(controles,
      el("button", { type: "button", class: "boton", "data-foco": "pausa", onclick: (ev) => ordenar(ev.currentTarget, cual, {}, () => "") },
        cola.pausada ? "Reanudar la cola" : "Pausar la cola"),
      enlace(base, "Abrir Yutubify", { class: "boton", "data-foco": "abrir" }));
  }

  // Toda la lista en un ZIP. Va en la misma pestaña: al ser una descarga, la página se queda donde está
  const paquete = (l, que, n, bytes) => n ? el("a", { class: "boton", "data-foco": `zip-${que}-${l.id}`, href: `${base}api/listas/${l.id}/zip/${que}`,
    "aria-label": `Descargar ${cuantos(n, que)} de ${l.titulo}, ${peso(bytes)}` }, `Descargar ${cuantos(n, que)} (${peso(bytes)})`) : null;

  function desplegada(l) {
    const abierta = abiertas.get(l.id);
    const ir = (v, modo, texto) => enlace(`${base}#/${modo}/${l.id}/${v.id}`, texto, { class: "boton", "data-foco": `${modo}-${l.id}-${v.id}`, "aria-label": `${texto}: ${v.titulo}` });
    return el("details", { class: "sueltos", open: !!abierta, ontoggle: (ev) => {
      if (ev.currentTarget.open === abiertas.has(l.id)) return;  // también avisa al pintarse abierta
      if (ev.currentTarget.open) abiertas.set(l.id, {}); else abiertas.delete(l.id);
      consultar();
    } },
      el("summary", { "data-foco": `abrir-${l.id}` }, l.calidad ? "Ver o escuchar uno por uno" : "Escuchar uno por uno"),
      !abierta ? null : !abierta.videos ? el("p", { class: "tenue" }, abierta.error || "Cargando…")
        : el("ol", { class: "guardados" }, abierta.videos.map((v) => el("li", {},
          el("span", {}, v.titulo, " ", el("span", { class: "tenue" }, [v.duracion && reloj_(v.duracion),
            { cola: "en cola", bajando: "llegando", error: v.error, pendiente: "sin traer" }[v.estado]].filter(Boolean).join(" · "))),
          v.video ? ir(v, "ver", "Ver") : null, v.audio ? ir(v, "oir", "Escuchar") : null))));
  }

  function renglon(l) {
    const faltan = l.total - l.listos - l.en_cola;
    const orden = (cual, texto, alTerminar) => el("button", { type: "button", class: "boton", "data-foco": `${cual}-${l.id}`,
      "aria-label": `${texto}: ${l.titulo}`, onclick: (ev) => ordenar(ev.currentTarget, cual, { lista: l.id }, alTerminar) }, texto);
    return el("li", {},
      el("div", { class: "fila" }, enlace(`${base}#/lista/${l.id}`, l.titulo),
        el("span", { class: `insignia ${l.errores ? "e-fallido" : l.listos === l.total ? "e-analizado" : l.en_cola ? "e-bajado" : "e-pendiente"}` },
          l.errores ? `${l.errores} con error` : l.listos === l.total ? "completa" : l.en_cola ? `${l.en_cola} en cola` : l.listos ? `${faltan === 1 ? "falta" : "faltan"} ${faltan}` : "sin traer")),
      el("span", { class: "tenue" }, [l.canal, `${l.listos} de ${cuantos(l.total, "video")}`, CALIDADES.find(([v]) => v === l.calidad)?.[2]].filter(Boolean).join(" · ")),
      el("div", { class: "fila" },
        paquete(l, "video", l.con_video, l.bytes_video), paquete(l, "audio", l.con_audio, l.bytes_audio),
        faltan > 0 ? orden("descargar", `Traer ${faltan === 1 ? "el que falta" : `los ${faltan} que faltan`} (${peso(l.por_bajar)})`,
          (r) => `En cola: ${cuantos(r.encolados, "video")}.`) : null,
        orden("leer", "Buscar nuevos", (r) => r.nuevos ? `${cuantos(r.nuevos, "video nuevo", "videos nuevos")}.` : "Nada nuevo."),
        dicho?.lista === l.id ? el("span", { class: dicho.error ? "error" : "tenue", role: "status" }, dicho.texto) : null),
      desplegada(l));
  }

  // Lo que tiene botones solo se rehace si cambió, y el foco regresa a su botón: la consulta corre cada 2 s
  function pintar(d) {
    pintarAhora(d);
    const nueva = JSON.stringify([d.listas, d.cola.pausada, dicho, [...abiertas]]);
    if (nueva === firma) return;
    firma = nueva;
    const foco = raiz.contains(document.activeElement) ? document.activeElement.dataset.foco : null;
    pintarControles(d);
    poner(listas, d.listas.length ? d.listas.map(renglon) : el("li", { class: "tenue" }, "Todavía no hay ninguna. Pega arriba el enlace de una lista pública o no listada."));
    if (foco) raiz.querySelector(`[data-foco="${CSS.escape(foco)}"]`)?.focus();
  }

  // Los videos de las listas desplegadas se piden de nuevo solo si algo cambió en la lista
  const alDia = (d) => Promise.all(d.listas.filter((l) => abiertas.has(l.id)).map(async (l) => {
    const de = JSON.stringify(l), antes = abiertas.get(l.id);
    if (antes.de === de) return;
    let nueva;
    try { nueva = { de, videos: (await api(`/api/yutubify/lista?id=${l.id}`)).lista.videos }; }
    catch (e) { nueva = { ...antes, error: e.message }; }
    if (abiertas.has(l.id)) abiertas.set(l.id, nueva);  // pudo cerrarse mientras respondía
  }));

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
        await alDia(d);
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
