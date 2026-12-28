// Las reglas de la ciudad, sin nada de 3D: en qué edificio vive cada proceso y qué dice su estado.
// Son las que deciden si la ciudad dice la verdad, y se prueban solas (tests/test_ciudad.py).

const ANIMO = {
  activo: "corre", arrancando: "corre", desplegando: "corre",
  bien: "quieto",
  detenido: "descansa", "deteniéndose": "descansa", "sin latido": "descansa", deshabilitado: "descansa",
  esperando: "espera", atrasado: "atrasado", "falló": "fallo", "no existe": "fallo",
};
// De lo más urgente a lo menos: un edificio muestra el primero que tenga alguno de sus procesos
const GRAVEDAD = ["fallo", "atrasado", "espera", "corre", "quieto", "descansa"];

export const TEXTO = {
  fallo: "Falló", atrasado: "Ya debió correr", espera: "Espera tu visto bueno", corre: "En marcha",
  quieto: "Terminó bien", descansa: "En reposo", nadie: "La máquina no responde",
};

// Un estado que esta página no conoce se ve como falla: mejor una falsa alarma que un problema dormido
export const animo = (estado) => ANIMO[estado] ?? "fallo";
export const peor = (animos) => GRAVEDAD.find(g => animos.includes(g)) ?? "descansa";
export const urgencia = (a) => a === "nadie" ? -1 : GRAVEDAD.indexOf(a);
// Los trabajos de una vez que ya acabaron no se cuentan
export const vecinos = (servicios) => servicios.filter(s => !(s.suelto && s.estado === "detenido"));
export const clave = (s) => `${s.proyecto}.${s.proceso || s.nombre}`;

// El peñón es la Pi y la meseta es Pixilate: si una máquina calla, se apaga su mitad de la ciudad
export const EDIFICIOS = {
  archivo: { nombre: "Archivo", que: "Las leyes de Tabularium", lado: "penon", entrar: "/web/archivo.html", al: "al Archivo" },
  correos: { nombre: "Correos", que: "Los avisos al teléfono", lado: "penon", entrar: "/web/sala.html?e=correos", al: "a Correos" },
  garita: { nombre: "Garita", que: "Quién entra y qué se bloquea en la red", lado: "penon", entrar: "/web/sala.html?e=garita", al: "a la Garita" },
  reloj: { nombre: "Torre del reloj", que: "Todo lo que corre a sus horas", lado: "penon", entrar: "/web/sala.html?e=reloj", al: "a la Torre" },
  estacion: { nombre: "Estación", que: "Los despliegues y el panel", lado: "meseta", entrar: "/web/sala.html?e=estacion", al: "a la Estación" },
  bakers: { nombre: "Bakers", que: "Los modelos locales y su cola", lado: "meseta", entrar: "/web/sala.html?e=bakers", al: "a los Bakers" },
  linneo: { nombre: "LinNeo", que: "El zoológico de la vida", lado: "meseta", entrar: "/web/linneo.html", al: "a LinNeo" },
  mapo: { nombre: "Mapo", que: "Los mapas de Guadalajara", lado: "meseta", entrar: "/web/sala.html?e=mapo", al: "a Mapo" },
  senku: { nombre: "Senku", que: "Preguntas y respuestas con los modelos de casa", lado: "meseta", entrar: "/web/sala.html?e=senku", al: "a Senku" },
  proun: { nombre: "Proun", que: "El sitio de Proun", lado: "meseta", entrar: "/web/sala.html?e=proun", al: "a Proun" },
  ryoko: { nombre: "Ryoko", que: "Los viajes", lado: "meseta", entrar: "/web/sala.html?e=ryoko", al: "a Ryoko" },
  central: { nombre: "La Central", que: "Los proyectos que todavía no tienen edificio", lado: "meseta", entrar: "/web/sala.html?e=central", al: "a La Central" },
  caldera: { nombre: "Caldera", que: "La GPU, los contenedores y los trabajos pesados", lado: "meseta", entrar: "/web/sala.html?e=caldera", al: "a la Caldera" },
  silos: { nombre: "Silos", que: "Los discos, la memoria de video y los respaldos de Bakery", lado: "meseta", entrar: "/web/sala.html?e=silos", al: "a los Silos" },
  tunel: { nombre: "Túnel", que: "Por donde sale lo público", lado: "meseta", entrar: "/web/sala.html?e=tunel", al: "al Túnel" },
};

const DE_BAKERY = { bakers: "bakers", "bakers-vigilante": "bakers", cola: "bakers", analizar: "bakers", panel: "estacion",
  ntfy: "correos", tailscaled: "garita", ssh: "garita", respaldo: "silos", archivar: "silos" };
const DE_PROYECTO = { tabularium: "archivo", spidernet: "garita", linneo: "linneo", mapo: "mapo", senku: "senku", proun: "proun", ryoko: "ryoko" };

export function edificioDe(s) {
  const p = s.proceso || s.nombre;
  if (p.startsWith("cloudflared")) return "tunel";
  if (s.proyecto === "bakery") return DE_BAKERY[p] ?? "caldera";
  return DE_PROYECTO[s.proyecto] ?? "central";
}

// `maquinas`: [{ nombre, lado, muda, servicios }]. Regresa cada edificio con sus procesos, del más urgente al menos, y su ánimo
export function repartir(maquinas) {
  const mudas = new Set(maquinas.filter(m => m.muda).map(m => m.lado));
  const ciudad = Object.fromEntries(Object.entries(EDIFICIOS).map(([id, e]) => [id, { id, ...e, procesos: [], animo: "descansa" }]));
  const todos = maquinas.flatMap(m => vecinos(m.servicios).map(s => ({ ...s, maquina: m.nombre, animo: m.muda ? "nadie" : animo(s.estado) })));
  for (const s of todos) {
    ciudad[edificioDe(s)].procesos.push(s);
    if (s.proceso === "despliegue") ciudad.estacion.procesos.push(s);              // la estación los ve pasar todos
    if (s.siguiente || /^cada /.test(s.detalle || "")) ciudad.reloj.procesos.push(s);  // y la torre, lo que tiene horario
  }
  for (const e of Object.values(ciudad)) {
    e.procesos.sort((a, b) => urgencia(a.animo) - urgencia(b.animo) || clave(a).localeCompare(clave(b), "es"));
    const vivos = e.procesos.map(s => s.animo).filter(a => a !== "nadie");
    e.animo = mudas.has(e.lado) ? "nadie" : peor(vivos);
  }
  // La torre solo dice si algo va tarde: la falla se ve en el edificio donde pasó
  if (ciudad.reloj.animo !== "nadie") ciudad.reloj.animo = ciudad.reloj.procesos.some(s => s.animo === "atrasado") ? "atrasado" : "corre";
  return ciudad;
}

// Lo que hay que atender, cada proceso una vez, con el edificio donde vive
export function pendientes(ciudad) {
  const vistos = new Map();
  for (const e of Object.values(ciudad)) if (e.id !== "estacion" && e.id !== "reloj") for (const s of e.procesos) if (["fallo", "atrasado", "espera"].includes(s.animo)) vistos.set(`${s.maquina} ${clave(s)}`, { ...s, edificio: e.id });
  for (const s of ciudad.estacion.procesos) if (["fallo", "atrasado", "espera"].includes(s.animo)) { const k = `${s.maquina} ${clave(s)}`; if (!vistos.has(k)) vistos.set(k, { ...s, edificio: "estacion" }); }
  return [...vistos.values()].sort((a, b) => urgencia(a.animo) - urgencia(b.animo) || clave(a).localeCompare(clave(b), "es"));
}
