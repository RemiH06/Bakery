// Árbol de enlaces de Bakery: máquina > proyecto > enlace, cada uno con su alcance (público o tailnet) y si su
// servicio responde. Cada máquina lo lee en vivo de `tailscale serve` y del /config de sus túneles de Cloudflare
// (ver `enlaces` en agente.py): aquí no hay lista a mano. El proyecto sale de `[puertos]` del agente de cada máquina.
import { api, el, enlace, listaMaquinas, poner } from "./util.js";

const CADA = 60000;    // ms entre consultas con la hoja a la vista
const ESPERA = 12000;  // cada máquina prueba sus destinos (3 s) después de leer tailscale y los túneles
const SIN = "sin etiqueta";
const ESTADO = { responde: "e-analizado", falla: "e-fallido", "no responde": "e-fallido" };
const FILTROS = [["", "Todo"], ["público", "Público"], ["tailnet", "Tailnet"]];
const motivoDe = (e) => e.name === "TimeoutError" ? `no respondió en ${ESPERA / 1000} s: apagada, dormida o fuera del tailnet` : e.message;

function porProyecto(enlaces) {
  const grupos = new Map();
  for (const x of enlaces) grupos.set(x.proyecto || SIN, [...(grupos.get(x.proyecto || SIN) || []), x]);
  return [...grupos].sort(([a], [b]) => (a === SIN) - (b === SIN) || a.localeCompare(b, "es"));
}

function renglon(x) {
  const estado = x.estado || "sin probar";
  const titulo = x.estado === "no responde" ? x.detalle : x.codigo ? `HTTP ${x.codigo} del destino local` : "solo se prueban destinos http://";
  const como = [`vía ${x.via}`, x.destino && `→ ${x.destino}`, x.patron && `ruta ${x.patron}`].filter(Boolean).join(" ");
  return el("li", { class: "renglon" },
    el("span", { class: `insignia ${ESTADO[estado] || "e-pendiente"}`, title: titulo }, estado),
    el("div", { class: "que" }, x.servicio ? el("b", {}, x.servicio) : null, enlace(x.url),
      el("span", { class: `insignia ${x.alcance === "público" ? "e-clasificar" : "e-bajado"}` }, x.alcance)),
    el("div", { class: "como" }, como));
}

export function crear(raiz, navegar) {
  let maquinas = null, estado = {}, reloj = null, resultados = null, ultimo = 0;
  const sello = el("span", { class: "tenue", role: "status" });
  const arbol = el("div", { class: "pila todas", "aria-label": "Enlaces por máquina" });
  const filtros = el("div", { class: "fila", role: "group", "aria-label": "Alcance" }, FILTROS.map(([a, texto]) =>
    el("button", { type: "button", class: "boton", "data-a": a, onclick: () => navegar("enlaces", { ...estado, a }) }, texto)));
  const recargar = el("button", { type: "button", class: "boton", onclick: () => consultar() }, "Volver a probar");
  raiz.append(el("div", { class: "barra-maquinas" }, filtros, recargar, sello), arbol);

  function pintar() {
    const a = estado.a || "";
    for (const b of filtros.children) b.setAttribute("aria-pressed", String(b.dataset.a === a));
    poner(arbol, resultados.map(([m, d, e]) => {
      const lista = (d?.enlaces || []).filter(x => !a || x.alcance === a);
      return el("section", { class: "tarjeta", "aria-label": m.nombre },
        el("div", { class: "fila" }, el("h3", {}, m.nombre),
          el("span", { class: d ? "tenue" : "error" }, d ? `${lista.length} ${lista.length === 1 ? "enlace" : "enlaces"}` : `sin respuesta: ${motivoDe(e)}`)),
        (d?.errores || []).map(t => el("p", { class: "error" }, t)),
        d && !lista.length ? el("p", { class: "tenue" }, a ? `Nada ${a === "público" ? "público" : "en la tailnet"} en esta máquina.` : "No publica nada.") : null,
        porProyecto(lista).map(([p, xs]) => {
          const caidos = xs.filter(x => x.estado === "no responde" || x.estado === "falla").length;
          return el("details", { class: "proyecto", open: true },
            el("summary", {}, el("b", {}, p), ` · ${xs.length} `,
              caidos ? el("span", { class: "insignia e-fallido" }, `${caidos} sin responder`) : null,
              p === SIN ? el("span", { class: "tenue" }, " (ponle proyecto en [puertos] del agente)") : null),
            el("ul", { class: "items" }, xs.map(renglon)));
        }));
    }));
  }

  async function consultar() {
    if (!maquinas) return;
    ultimo = Date.now();
    sello.textContent = "Probando…";
    recargar.disabled = true;
    resultados = await Promise.all(maquinas.map(m => api(`${m.url}/api/enlaces`, null, AbortSignal.timeout(ESPERA))
      .then(d => [m, d, null], e => [m, null, e])));
    recargar.disabled = false;
    sello.textContent = `Probado ${new Date().toLocaleTimeString("es-MX")}`;
    pintar();
  }

  return {
    async mostrar(params) {
      estado = params;
      if (!maquinas) {
        try {
          const d = await listaMaquinas();
          maquinas = [{ nombre: d.local, url: "" }, ...Object.entries(d.agentes).map(([nombre, url]) => ({ nombre, url }))];
        } catch (e) { sello.textContent = `Sin lista de máquinas: ${e.message}`; return; }
      }
      clearInterval(reloj);
      reloj = setInterval(() => { if (!raiz.hidden && !document.hidden) consultar(); }, CADA);
      if (resultados) pintar();
      else poner(arbol, el("p", { class: "tenue" }, "Consultando todas las máquinas…"));
      if (Date.now() - ultimo > 15000) consultar();  // cambiar el filtro no vuelve a probar todo
    },
  };
}
