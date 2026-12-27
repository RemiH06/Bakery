// Lo que Bakerland sabe de las máquinas, para la ciudad y sus salas: pregunta cada pocos segundos y escucha los avisos de cada agente.
import { api, listaMaquinas } from "../util.js";

const CADA = 8000;       // ms entre consultas: un servicio que se cae no deja latido, así que /api/eventos no lo avisa
const DESPACIO = { red: [30000, 8000], enlaces: [60000, 14000] };  // lo que cambia poco o tarda: cada cuánto y cuánto se le espera
const ESPERA = 8000;     // lo que se espera a una máquina, igual que en la hoja «Máquinas»
const INTENTOS = 2;      // fallas seguidas antes de darla por muda: una sola puede ser la red

// `pide`: qué más hace falta, "estado" (los modelos y la cola, del panel), "red" o "enlaces" (de cada máquina). `cambio(mundo)`: llegó algo.
// En `mundo.estado`, `m.red` y `m.enlaces`, null es que no contestó y undefined que todavía no se sabe
export function crearMundo({ pide = [], cambio }) {
  const mundo = { maquinas: [], panel: "", estado: undefined, falla: "" };
  let relojEstado = 0;

  async function consultar(m) {
    clearTimeout(m.reloj);
    if (document.hidden || m.pidiendo) return;
    m.pidiendo = true;
    try {
      const d = await api(`${m.url}/api/maquina`, null, AbortSignal.timeout(ESPERA));
      Object.assign(m, { servicios: d.servicios ?? [], recursos: d.recursos, visto: d.hora, fallas: 0, muda: false });
    } catch { m.fallas++; m.muda = m.fallas >= INTENTOS || !m.visto; }
    m.pidiendo = false;
    if (!m.muda) for (const que of pide) if (DESPACIO[que]) traer(m, que);
    cambio(mundo);
    clearTimeout(m.reloj);
    if (!document.hidden) m.reloj = setTimeout(consultar, m.fallas === 1 ? 1000 : CADA, m);
  }

  async function traer(m, que) {
    const [cada, espera] = DESPACIO[que];
    if (Date.now() - (m.pedido[que] ?? 0) < cada) return;
    m.pedido[que] = Date.now();
    try { m[que] = await api(`${m.url}/api/${que}`, null, AbortSignal.timeout(espera)); } catch { m[que] = null; }
    cambio(mundo);
  }

  async function traerEstado() {
    clearTimeout(relojEstado);
    if (document.hidden) return;
    try { mundo.estado = await api("/api/estado?breve=1", null, AbortSignal.timeout(ESPERA)); } catch { mundo.estado = null; }
    cambio(mundo);
    clearTimeout(relojEstado); relojEstado = setTimeout(traerEstado, CADA);
  }

  function escuchar() {
    for (const m of mundo.maquinas) {
      m.fuente?.close(); m.fuente = null;
      if (document.hidden) continue;
      m.fuente = new EventSource(`${m.url}/api/eventos`);
      m.fuente.addEventListener("cambio", () => consultar(m));
    }
  }

  // Termina cuando ya contestaron, o a los 2.5 s: una apagada tarda 8 s y no se le espera
  async function arrancar() {
    try {
      const d = await listaMaquinas();
      mundo.panel = d.panel || "";
      // La primera es la del panel (Pixilate): su mitad es la meseta. Si la página la sirve la Pi, viene al revés
      const todas = [{ nombre: d.local, url: "" }, ...Object.entries(d.agentes).map(([nombre, url]) => ({ nombre, url }))];
      mundo.maquinas = todas.map(m => ({ ...m, lado: /^frambuesa/.test(m.nombre) ? "penon" : "meseta", servicios: [], pedido: {}, fallas: 0, muda: false }));
    } catch (e) { mundo.falla = `Sin lista de máquinas: ${e.message}`; return; }
    document.addEventListener("visibilitychange", () => { escuchar(); mundo.maquinas.forEach(consultar); if (pide.includes("estado")) traerEstado(); });
    escuchar();
    await Promise.race([Promise.all([...mundo.maquinas.map(consultar), pide.includes("estado") && traerEstado()]), new Promise(r => setTimeout(r, 2500))]);
  }
  // Lo que se le dice a quien mira cuando no hay datos
  const aviso = () => mundo.falla || (mundo.maquinas.length && mundo.maquinas.every(m => m.muda) ? "Ninguna máquina contesta: puede ser la conexión de este dispositivo." : "");
  return { mundo, arrancar, aviso };
}
