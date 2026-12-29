// Lo que Bakerland sabe de las máquinas, para la ciudad y sus salas: pregunta cada pocos segundos y escucha los avisos de cada agente.
import { api, listaMaquinas } from "../util.js";

const CADA = 8000;       // ms entre consultas: un servicio que se cae no deja latido, así que /api/eventos no lo avisa
const AL_FONDO = 60000;  // lo mismo con la pestaña escondida y el sonido prendido
const DESPACIO = { red: [30000, 8000], enlaces: [60000, 14000], cuentas: [60000, 8000] };  // lo que cambia poco o tarda: cada cuánto y cuánto se le espera
const ESPERA = 8000;     // lo que se espera a una máquina, igual que en la hoja «Máquinas»
const INTENTOS = 2;      // fallas seguidas antes de darla por muda: una sola puede ser la red

// `pide`: qué más hace falta, "estado" (los modelos y la cola) o "uso" (quién le pregunta a los modelos), del panel, y "red", "enlaces" o
// "cuentas", de cada máquina. `cambio(mundo)`: llegó algo. En `mundo.estado`, `mundo.uso`, `m.red`, `m.enlaces` y `m.cuentas`, null es que no contestó y undefined que todavía no se sabe
const DEL_PANEL = { estado: ["/api/estado?breve=1", CADA], uso: ["/api/wicker/uso", 60000] };  // de dónde sale y cada cuánto
// `atento`: con la pestaña escondida no se pregunta nada, salvo que diga que sí (la ciudad con el sonido prendido: un aviso se oye desde otra pestaña)
export function crearMundo({ pide = [], cambio, atento = () => false }) {
  const duerme = () => document.hidden && !atento();
  const mundo = { maquinas: [], panel: "", estado: undefined, uso: undefined, falla: "" }, relojes = {};

  async function consultar(m) {
    clearTimeout(m.reloj);
    if (duerme() || m.pidiendo) return;
    m.pidiendo = true;
    try {
      const d = await api(`${m.url}/api/maquina`, null, AbortSignal.timeout(ESPERA));
      Object.assign(m, { servicios: d.servicios ?? [], recursos: d.recursos, visto: d.hora, fallas: 0, muda: false });
    } catch { m.fallas++; m.muda = m.fallas >= INTENTOS || !m.visto; }
    m.pidiendo = false;
    if (!m.muda) for (const que of pide) if (DESPACIO[que]) traer(m, que);
    cambio(mundo);
    clearTimeout(m.reloj);
    if (!duerme()) m.reloj = setTimeout(consultar, m.fallas === 1 ? 1000 : document.hidden ? AL_FONDO : CADA, m);
  }

  async function traer(m, que) {
    const [cada, espera] = DESPACIO[que];
    if (Date.now() - (m.pedido[que] ?? 0) < cada) return;
    m.pedido[que] = Date.now();
    try { m[que] = await api(`${m.url}/api/${que}`, null, AbortSignal.timeout(espera)); } catch { m[que] = null; }
    cambio(mundo);
  }

  async function traerDelPanel(que) {
    clearTimeout(relojes[que]);
    if (document.hidden) return;
    const [ruta, cada] = DEL_PANEL[que];
    try { mundo[que] = await api(ruta, null, AbortSignal.timeout(ESPERA)); } catch { mundo[que] = null; }
    cambio(mundo);
    clearTimeout(relojes[que]); relojes[que] = setTimeout(traerDelPanel, cada, que);
  }
  const delPanel = () => pide.filter(que => DEL_PANEL[que]).map(traerDelPanel);

  function escuchar() {
    for (const m of mundo.maquinas) {
      m.fuente?.close(); m.fuente = null;
      if (duerme()) continue;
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
    document.addEventListener("visibilitychange", () => { escuchar(); mundo.maquinas.forEach(consultar); delPanel(); });
    escuchar();
    await Promise.race([Promise.all([...mundo.maquinas.map(consultar), ...delPanel()]), new Promise(r => setTimeout(r, 2500))]);
  }
  // Lo que se le dice a quien mira cuando no hay datos
  const aviso = () => mundo.falla || (mundo.maquinas.length && mundo.maquinas.every(m => m.muda) ? "Ninguna máquina contesta: puede ser la conexión de este dispositivo." : "");
  return { mundo, arrancar, aviso };
}
