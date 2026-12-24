// Qué hace cada servicio o proceso, en una línea, por su nombre (tarea `bakery-*`, unidad de systemd o latido).
// Manda sobre la descripción que traiga la máquina (Description de systemd o de la tarea). Lo que no está aquí ni
// trae descripción se queda sin ella. Sin rutas ni datos de la red: el repo es público.
const PROCESOS = {
  // Bakery
  bakers: "Los modelos locales (llama-swap) para los Bakers, Wicker y Senku",
  "bakers-vigilante": "Baja la marcha de los modelos cuando Pixilate tiene otro uso",
  cola: "Baja reels y enlaces de la cola, a un ritmo que Instagram no bloquee",
  analizar: "Analiza lo bajado con los Bakers y escribe su nota en la bóveda",
  panel: "Este panel",
  archivar: "Pide a la Wayback Machine una copia de los enlaces que citan las notas",
  "bakery-respaldo": "Respaldo diario de Open WebUI, con copia en la Pi",
  "wsl-debian": "Mantiene vivo el WSL; sin él se caen los contenedores hosteados",
  "ab-modelos": "Bajó los modelos para la comparación A/B",
  tailscaled: "La red privada (tailnet) de esta máquina",
  ssh: "Entrada por SSH, solo con llave",
  ntfy: "Avisos al teléfono",
  // Doll
  "doll-sentido": "Reindexa la inspo de la bóveda para buscar por sentido",
  // LinNeo
  "linneo-build": "Reconstruyó el árbol de GBIF y bajó los artículos faltantes de Wikipedia",
  "linneo-dump": "Respaldo de la base de LinNeo",
  "linneo-lote": "Extrae datos por lotes con un modelo local, cediendo el turno en Wicker",
  "linneo-restore": "Restauró un respaldo de LinNeo (prueba de restauración)",
  "linneo-s2c": "Exportó e importó el grafo midiendo tiempos (S2c)",
  "linneo-vigia": "Revisa que LinNeo responda",
  // Mapo
  "mapo-respaldo": "Respaldo diario de la base de Mapo, con copia en la Pi",
  "mapo-deploy": "Despliegue a mano de Mapo",
  "mapo-arbolado": "Preparó el inventario de arbolado",
  "mapo-edificios": "Cruzó edificios con arbolado",
  "mapo-crudos": "Bajó los crudos ambientales",
  "mapo-imagenes": "Bajó imágenes satelitales",
  "mapo-img-arbol": "Bajó imágenes satelitales del arbolado",
  "mapo-img-zmg": "Bajó imágenes satelitales de la zona metropolitana",
  "mapo-no2": "NO₂ de Sentinel-5P sobre Guadalajara",
  "mapo-ocr": "OCR de planos municipales en PDF",
  "mapo-ocr-ixtla": "OCR de planos de Ixtlahuacán",
  "mapo-ocr-tlajo": "OCR de planos de Tlajomulco",
  "mapo-ocr-zmg": "OCR de planos de la zona metropolitana",
  "mapo-paramapo": "Armó los paquetes para cargar a Mapo",
  "mapo-rehacer": "Rehízo los paquetes de Mapo desde cero",
  // Tabularium
  "tabularium-diario": "DOF del día, descargas, reconstrucción del corpus y glosas",
  "tabularium-oido": "Busca publicaciones nuevas en los diarios oficiales",
  "tabularium-respaldo": "Copia diaria del corpus desde la Pi",
  "tabularium-vectores": "Vectorizó con la GPU los fragmentos nuevos",
  "tabularium-vec20": "Vectorizó con la GPU el lote 20",
  "cloudflared-tabularium": "Túnel que publica la página de Tabularium",
  // SpiderNet
  adguardhome: "DNS que bloquea anuncios y rastreadores en la red de casa",
};

// Los de cd.sh, salud.sh y respaldo.sh se nombran solos
export function descripcion(s) {
  if (PROCESOS[s.nombre]) return PROCESOS[s.nombre];
  // La fila del despliegue puede venir sin latido (solo con el estado de cd.sh): basta el nombre
  const [, proyecto, cual] = /^(.+)-(despliegue|salud|respaldo)$/.exec(s.nombre) || [];
  if (cual === "despliegue") return `Despliega ${proyecto} cuando su CI pasa`;
  if (cual === "salud") return `Revisa que ${proyecto} responda`;
  if (cual === "respaldo") return `Respaldo de ${proyecto}, con copia en otra máquina`;
  return s.descripcion || "";
}
