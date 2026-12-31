"""Agente de máquina de Bakery: recursos, servicios, logs y acciones en lista blanca de una máquina, para el panel.

Solo biblioteca estándar y nada de `bakers`: en una Pi corre suelto (`python3 agente.py`, copiado a /opt por
`remote/debian/agente-setup.sh`); en Pixilate lo usa el panel para su propia máquina, con las mismas funciones.

- Windows: los servicios son las tareas `bakery-*` de `job.ps1`. Linux: las unidades de systemd de `servicios`.
- Escucha en 127.0.0.1 y lo publica `tailscale serve`, que agrega `Tailscale-User-Login`. Sin ese encabezado, o con
  un login fuera de `usuarios`, responde 403; sin `usuarios`, el agente suelto no arranca.
- El navegador de Remi llama directo a cada agente, con CORS solo para `origenes` (el panel): ninguna máquina recibe
  llaves ni permisos sobre otra. Las acciones van por POST con JSON, así que un sitio ajeno necesita un preflight
  que solo se contesta a esos orígenes.
- Iniciar, detener y reiniciar solo lo que está en `acciones`; las órdenes son las de `[ordenes]`, cada una con su
  comando fijo. Nada pasa por un shell y ningún texto de la petición llega a un comando sin validar.
- Procesos: cada trabajo programado deja un latido al terminar (`agente.py latido`, ver `escribir_latido`). Con
  ellos el panel agrupa Bakery > máquina > proyecto > proceso, y el agente avisa por ntfy si uno falla o deja de
  correr (`vigilar`). Lo que no tiene latido toma su proyecto de `[proyecto]`, o es de Bakery.

Configuración (TOML, fuera del repo: trae nombres del tailnet), en `~/.bakers/agente.toml` (Windows) o
`/etc/bakery-agente.toml` (Linux), o la ruta de `BAKERY_AGENTE_CONFIG`:

    nombre = "frambuesa-yi"          # por defecto, el hostname
    usuarios = ["login@del-tailnet"]  # obligatorio en el agente suelto
    origenes = ["https://<panel>.ts.net:8093"]
    servicios = ["adguardhome"]       # Linux: unidades que se muestran; Windows: filtro (vacío = todas las bakery-*)
    acciones = ["adguardhome"]
    siempre = ["cola"]                # servicios que deben estar corriendo: avisa si uno lleva CAIDA s detenido o falta
    ntfy = "/etc/bakery-agente.ntfy"  # opcional: NTFY_URL y NTFY_TOKEN del tema `bakery` (ntfy-setup.sh)
    pagina = "/opt/bakery-agente/web" # opcional: sirve también la página del panel (la copia agente-setup.sh)
    panel = "https://<pixilate>.<tailnet>.ts.net:8093"  # con `pagina`: a quién pide cola, notas, Doll y Wicker
    tabularium = "http://<host>:<puerto>/mcp"  # solo en la máquina del panel: el MCP de donde lee el Archivo de Bakerland
    vigila = ["pixilate2"]            # nombres en el tailnet de otras máquinas: avisa si una se queda sin conexión
    adguard = "/etc/bakery-agente.adguard"  # ADGUARD_URL (de loopback), ADGUARD_USUARIO y ADGUARD_CLAVE: cuántas consultas pasan
    [ordenes]
    despertar-pixilate = ["/usr/local/bin/wake-pixilate"]
    [proyecto]                        # patrones de fnmatch; lo que no casa con ninguno es de Bakery
    adguardhome = "spidernet"
    "mapo-*" = "mapo"
    [agentes]                         # solo en la máquina del panel: las otras máquinas
    frambuesa-yi = "https://frambuesa-yi.<tailnet>.ts.net:8094"
    [usa]                             # de qué depende lo que no lo declara en su latido (fnmatch): flechas del grafo
    cola = ["bakery.bakers"]
    [despliegues]                     # cd.sh de cada proyecto, sin la acción: el agente agrega `--aprobar` o `--modo`
    senku = ["wsl", "-d", "Debian", "-e", "/home/<usuario>/.local/lib/bakery-cd/cd.sh", "senku"]
    tuneles = ["http://127.0.0.1:20241"]  # `--metrics` de cada cloudflared: de su /config salen los hostnames públicos
    [puertos]                         # de quién es cada puerto local que publica `tailscale serve` o un túnel
    8007 = "ryoko"
    8091 = "bakery.open-webui"
    [carpetas]                        # cuánto ocupa cada una (una ruta o varias); se pesan una vez al día
    Modelos = ["C:/ruta/a/los/modelos"]
"""
import argparse
import base64
import fnmatch
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import tomllib
import urllib.error
import urllib.request
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

PUERTO = 8094  # registrado en 48.SkillShot/PORTS.md
WINDOWS = os.name == "nt"
NOMBRE = re.compile(r"[\w.-]{1,64}", re.ASCII)  # sin comillas ni espacios: nunca rompe un comando
ID = re.compile(r"[\w.-]{1,64}\.[\w.-]{1,64}", re.ASCII)  # `proyecto.proceso` (o `proyecto.servicio`) de otro
VERBOS = {"iniciar": "start", "detener": "stop", "reiniciar": "restart"}
RENGLONES = 60
MAX_CUERPO = 4096
CONFIG = Path.home() / ".bakers" / "agente.toml" if WINDOWS else Path("/etc/bakery-agente.toml")
# El job.ps1 del clon, junto al paquete (solo Windows). Sin `.parents[3]`: en /opt/bakery-agente no hay tres niveles
JOB = Path(__file__).resolve().parent / ".." / ".." / ".." / "remote" / "windows" / "job.ps1"
JOBS = Path.home() / "bakery-jobs"  # logs de job.ps1
# Fuera del home: en la Pi la escriben unidades de varios usuarios y la lee el del agente (grupo bakery-latidos)
LATIDOS = Path(os.environ.get("BAKERY_LATIDOS") or (Path.home() / ".bakers" / "latidos" if WINDOWS else "/var/lib/bakery/latidos"))
PROYECTO_BASE = "bakery"
TIPOS = {".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2",
         ".svg": "image/svg+xml", ".txt": "text/plain", ".bin": "application/octet-stream", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif",
         ".json": "application/json", ".ogg": "audio/ogg"}  # lo que se sirve de `web/`
_URL = re.compile(r"https://[\w.-]+(:\d{1,5})?", re.ASCII)  # sin ruta: también entra a la CSP
_ACCION = threading.Lock()  # una acción a la vez: dos clics seguidos no lanzan dos reinicios


class AgenteError(Exception):
    """Mensaje para quien usa el panel, con su código HTTP."""

    def __init__(self, mensaje: str, codigo: int = 400):
        super().__init__(mensaje)
        self.codigo = codigo


@dataclass(frozen=True)
class Config:
    nombre: str
    usuarios: tuple[str, ...] = ()
    origenes: tuple[str, ...] = ()
    servicios: tuple[str, ...] = ()
    acciones: tuple[str, ...] = ()
    ordenes: dict[str, tuple[str, ...]] = field(default_factory=dict)
    agentes: dict[str, str] = field(default_factory=dict)
    proyectos: tuple[tuple[str, str], ...] = ()  # (patrón, proyecto), en el orden del archivo
    ntfy: Path | None = None
    latidos: Path = LATIDOS
    despliegues: dict[str, tuple[str, ...]] = field(default_factory=dict)
    usa: tuple[tuple[str, tuple[str, ...]], ...] = ()  # (patrón, dependencias), en el orden del archivo
    tuneles: tuple[str, ...] = ()  # métricas de cada cloudflared de esta máquina, p. ej. http://127.0.0.1:20241
    puertos: dict[int, tuple[str, str]] = field(default_factory=dict)  # puerto local -> (proyecto, servicio)
    vigila: tuple[str, ...] = ()  # otras máquinas del tailnet, por su nombre de MagicDNS
    pagina: Path | None = None  # la página del panel, si esta máquina también la sirve
    panel: str = ""  # de dónde salen cola, notas, Doll y Wicker para esa página
    tabularium: str = ""  # la dirección de su MCP, para el Archivo de Bakerland
    adguard: Path | None = None
    carpetas: tuple[tuple[str, tuple[Path, ...]], ...] = ()  # (nombre, rutas), en el orden del archivo
    siempre: tuple[str, ...] = ()  # servicios que deben estar corriendo (`revisar_servicios`)


def _comandos(datos: dict, seccion: str, ruta: Path) -> dict[str, tuple[str, ...]]:
    """`[ordenes]` o `[despliegues]`: nombre simple = comando como lista (nunca texto, que iría a un shell)."""
    res = {}
    for k, v in datos.get(seccion, {}).items():
        if not NOMBRE.fullmatch(k) or not isinstance(v, list) or not v or not all(isinstance(x, str) for x in v):
            raise SystemExit(f"{k!r} en [{seccion}] de {ruta}: un nombre simple y su comando como lista, p. ej. [\"/usr/local/bin/x\"]")
        res[k] = tuple(v)
    return res


def cargar(ruta: Path | None = None) -> Config:
    """La configuración de esta máquina; sin archivo, solo lectura y sin acciones."""
    ruta = ruta or Path(os.environ.get("BAKERY_AGENTE_CONFIG") or CONFIG)
    try:
        datos = tomllib.loads(ruta.read_text("utf-8"))
    except FileNotFoundError:
        datos = {}
    except tomllib.TOMLDecodeError as e:
        raise SystemExit(f"{ruta} inválido: {e}") from None

    def lista(clave: str, patron: re.Pattern | None = None) -> tuple[str, ...]:
        v = datos.get(clave, [])
        if not isinstance(v, list) or not all(isinstance(x, str) and (not patron or patron.fullmatch(x)) for x in v):
            raise SystemExit(f"`{clave}` en {ruta}: lista de textos{' con letras, números, `.`, `_` o `-`' if patron else ''}")
        return tuple(v)

    servicios, acciones = lista("servicios", NOMBRE), lista("acciones", NOMBRE)
    if servicios and (sobran := set(acciones) - set(servicios)):
        raise SystemExit(f"En {ruta}, {sorted(sobran)} está en `acciones` pero no en `servicios`")
    ordenes = _comandos(datos, "ordenes", ruta)
    agentes = {}
    for k, v in datos.get("agentes", {}).items():
        if not NOMBRE.fullmatch(k) or not isinstance(v, str) or not _URL.fullmatch(v):
            raise SystemExit(f"Agente {k!r} en {ruta}: `nombre = \"https://host:puerto\"`, sin ruta")
        agentes[k] = v
    proyectos = []
    for patron, p in datos.get("proyecto", {}).items():
        if not isinstance(p, str) or not NOMBRE.fullmatch(p):
            raise SystemExit(f"Proyecto de {patron!r} en {ruta}: un nombre simple, p. ej. \"mapo\"")
        proyectos.append((patron, p))
    ntfy = datos.get("ntfy")
    if ntfy is not None and not isinstance(ntfy, str):
        raise SystemExit(f"`ntfy` en {ruta}: la ruta del archivo con NTFY_URL y NTFY_TOKEN")
    pagina, panel = datos.get("pagina"), datos.get("panel", "")
    if pagina is not None and not (isinstance(pagina, str) and Path(pagina).is_dir()):
        raise SystemExit(f"`pagina` en {ruta}: la carpeta de la página del panel (web/)")
    if not isinstance(panel, str) or (panel and not _URL.fullmatch(panel)) or bool(pagina) != bool(panel):
        raise SystemExit(f"`pagina` y `panel` en {ruta} van juntos; `panel = \"https://host:puerto\"`, sin ruta")
    tabularium = datos.get("tabularium", "")
    if not isinstance(tabularium, str) or (tabularium and not re.fullmatch(r"https?://[\w.-]+(:\d{1,5})?/mcp", tabularium, re.ASCII)):
        raise SystemExit(f"`tabularium` en {ruta}: la dirección de su MCP, `http://host:puerto/mcp`")
    usa = []
    for patron, ids in datos.get("usa", {}).items():
        if not isinstance(ids, list) or len(ids) > MAX_USA or not all(isinstance(x, str) and ID.fullmatch(x) for x in ids):
            raise SystemExit(f"[usa] de {patron!r} en {ruta}: lista de hasta {MAX_USA} como proyecto.proceso")
        usa.append((patron, tuple(ids)))
    tuneles = lista("tuneles")
    if not all(re.fullmatch(r"http://(127\.0\.0\.1|localhost):\d{1,5}", t, re.ASCII) for t in tuneles):
        raise SystemExit(f"`tuneles` en {ruta}: las métricas de cada cloudflared, solo de loopback, p. ej. \"http://127.0.0.1:20241\"")
    puertos = {}
    for p, v in datos.get("puertos", {}).items():
        if not (p.isdigit() and isinstance(v, str) and NOMBRE.fullmatch(v)):
            raise SystemExit(f"[puertos] {p!r} en {ruta}: `8007 = \"proyecto\"` o `\"proyecto.servicio\"`")
        puertos[int(p)] = tuple(v.split(".", 1)) if "." in v else (v, "")
    adguard = datos.get("adguard")
    if adguard is not None and not isinstance(adguard, str):
        raise SystemExit(f"`adguard` en {ruta}: la ruta del archivo con ADGUARD_URL, ADGUARD_USUARIO y ADGUARD_CLAVE")
    carpetas = []
    for k, v in datos.get("carpetas", {}).items():
        v = [v] if isinstance(v, str) else v
        if not re.fullmatch(r"[\w .-]{1,24}", k) or not isinstance(v, list) or not v or not all(isinstance(x, str) and x for x in v):
            raise SystemExit(f"[carpetas] {k!r} en {ruta}: un nombre de hasta 24 letras y su ruta, o una lista de rutas")
        carpetas.append((k, tuple(Path(x).expanduser() for x in v)))
    nombre = datos.get("nombre") or socket.gethostname().lower()
    return Config(nombre, lista("usuarios"), lista("origenes"), servicios, acciones, ordenes, agentes, tuple(proyectos),
                  Path(ntfy).expanduser() if ntfy else None, despliegues=_comandos(datos, "despliegues", ruta), usa=tuple(usa),
                  tuneles=tuneles, puertos=puertos, vigila=tuple(x.lower() for x in lista("vigila", NOMBRE)),
                  pagina=Path(pagina) if pagina else None, panel=panel, tabularium=tabularium,
                  adguard=Path(adguard).expanduser() if adguard else None, carpetas=tuple(carpetas),
                  siempre=lista("siempre", NOMBRE))


def _correr(argv: list[str], timeout: int = 30) -> str:
    try:
        p = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise AgenteError(f"{Path(argv[0]).name} no respondió: {e}", 502) from None
    if p.returncode:
        raise AgenteError(f"{Path(argv[0]).name} falló: {(p.stderr or p.stdout).strip()[-400:]}", 502)
    return p.stdout


def _ps(comando: str, timeout: int = 30) -> str:
    """PowerShell 5.1 con salida en UTF-8 (por defecto sale en la página de códigos de la consola)."""
    return _correr(["powershell", "-NoProfile", "-NonInteractive", "-Command",
                    f"[Console]::OutputEncoding = [Text.Encoding]::UTF8; {comando}"], timeout)


# --- Recursos -------------------------------------------------------------------------------------------------

_cpu_previo: tuple[int, int] | None = None


def _cpu_muestra() -> tuple[int, int]:
    """(ocupado, total) acumulados desde el arranque."""
    if WINDOWS:
        import ctypes
        from ctypes import wintypes

        inactivo, nucleo, usuario = wintypes.FILETIME(), wintypes.FILETIME(), wintypes.FILETIME()
        ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(inactivo), ctypes.byref(nucleo), ctypes.byref(usuario))
        n = lambda f: (f.dwHighDateTime << 32) | f.dwLowDateTime  # noqa: E731
        total = n(nucleo) + n(usuario)  # el tiempo del núcleo ya incluye el inactivo
        return total - n(inactivo), total
    campos = [int(x) for x in Path("/proc/stat").read_text().split("\n", 1)[0].split()[1:9]]
    inactivo = campos[3] + campos[4]  # idle + iowait
    return sum(campos) - inactivo, sum(campos)


def _cpu() -> float:
    """% de CPU desde la consulta anterior (la primera vez, en un tercio de segundo)."""
    global _cpu_previo
    if _cpu_previo is None:
        _cpu_previo = _cpu_muestra()
        time.sleep(0.3)
    ahora = _cpu_muestra()
    ocupado, total = ahora[0] - _cpu_previo[0], ahora[1] - _cpu_previo[1]
    _cpu_previo = ahora
    return round(100 * ocupado / total, 1) if total > 0 else 0.0


def _ram() -> tuple[float, float]:
    """(total, disponible) en GB."""
    if WINDOWS:
        import ctypes

        class Estado(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                        *[(n, ctypes.c_ulonglong) for n in ("total", "libre", "pag_total", "pag_libre", "virt_total",
                                                            "virt_libre", "virt_ext")]]

        e = Estado()
        e.dwLength = ctypes.sizeof(Estado)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(e))
        return e.total / 2**30, e.libre / 2**30
    info = dict(x.split(":", 1) for x in Path("/proc/meminfo").read_text().splitlines() if ":" in x)
    kb = lambda k: int(info[k].split()[0]) / 2**20  # noqa: E731
    return kb("MemTotal"), kb("MemAvailable")


def _encendida_desde() -> str:
    if WINDOWS:
        import ctypes

        ctypes.windll.kernel32.GetTickCount64.restype = ctypes.c_ulonglong
        segundos = ctypes.windll.kernel32.GetTickCount64() / 1000
    else:
        segundos = float(Path("/proc/uptime").read_text().split()[0])
    return datetime.fromtimestamp(time.time() - segundos).astimezone().isoformat(timespec="minutes")


def _gpu() -> dict | None:
    if not shutil.which("nvidia-smi"):
        return None
    try:
        salida = _correr(["nvidia-smi", "--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu",
                          "--format=csv,noheader,nounits"], 10)
        nombre, usada, total, uso, temp = [x.strip() for x in salida.splitlines()[0].split(",")]
        return {"nombre": nombre, "vram_usada_gb": round(int(usada) / 1024, 1), "vram_total_gb": round(int(total) / 1024, 1),
                "uso": float(uso), "temperatura": float(temp)}
    except (AgenteError, ValueError, IndexError):
        return None


def _temperatura() -> float | None:
    try:  # Raspberry Pi y la mayoría de los Linux con sensor de SoC
        return round(int(Path("/sys/class/thermal/thermal_zone0/temp").read_text()) / 1000, 1)
    except (OSError, ValueError):
        return None


CADA_MUESTRA = 5    # s entre muestras de las gráficas
MUESTRAS = 120      # 10 min, como la ventana del rendimiento del Administrador de tareas pero más larga
SERIES = ("cpu", "ram", "gpu", "vram", "temp_gpu", "temp")
_historial: dict[str, deque] = {k: deque(maxlen=MUESTRAS) for k in ("t", *SERIES)}
_ultima: dict = {}
_muestras = threading.Lock()
_muestreador: threading.Thread | None = None


def _muestra() -> None:
    """Una muestra de todo lo que se grafica. El CPU sale del intervalo desde la anterior."""
    total, libre = _ram()
    gpu = _gpu()
    valores = {"cpu": _cpu(), "ram": round(100 * (total - libre) / total, 1), "gpu": gpu and gpu["uso"],
               "vram": gpu and round(100 * gpu["vram_usada_gb"] / gpu["vram_total_gb"], 1),
               "temp_gpu": gpu and gpu["temperatura"], "temp": None if WINDOWS else _temperatura()}
    with _muestras:
        _historial["t"].append(round(time.time()))
        for k in SERIES:
            _historial[k].append(valores[k])
        _ultima.update(valores, ram_total=total, ram_libre=libre, tarjeta=gpu)  # `gpu` ya es la serie de uso


def _muestrear_siempre() -> None:
    while True:
        time.sleep(CADA_MUESTRA)
        try:
            _muestra()
        except Exception as e:  # noqa: BLE001 - una muestra fallida no debe parar las gráficas
            print(f"[agente] muestra fallida: {e}", flush=True)


def muestrear() -> None:
    """Arranca el muestreo de fondo una vez por proceso (el agente suelto y el panel, al arrancar)."""
    global _muestreador
    with _muestras:
        if _muestreador:
            return
        _muestreador = threading.Thread(target=_muestrear_siempre, name="muestras", daemon=True)
        _muestreador.start()


def historial() -> dict:
    with _muestras:
        datos = {k: list(v) for k, v in _historial.items()}
    # Solo las series que esta máquina tiene (sin GPU, sin sensor): el panel dibuja lo que llega
    return {"cada": CADA_MUESTRA, "t": datos["t"], **{k: datos[k] for k in SERIES if any(x is not None for x in datos[k])}}


def recursos() -> dict:
    if not _ultima:  # la primera consulta antes de la primera vuelta del muestreo
        _muestra()
    with _muestras:
        u = dict(_ultima)
    raiz = Path.home().anchor if WINDOWS else "/"
    disco = shutil.disk_usage(raiz)
    return {"cpu": u["cpu"], "nucleos": os.cpu_count(), "ram_total_gb": round(u["ram_total"], 1),
            "ram_libre_gb": round(u["ram_libre"], 1),
            "disco": {"montaje": raiz, "total_gb": round(disco.total / 1e9), "libre_gb": round(disco.free / 1e9),
                      **({"carpetas": list(_pesos.values())} if _pesos else {})},
            "gpu": u["tarjeta"], "temperatura": u["temp"], "encendida_desde": _encendida_desde()}


CADA_PESADA = 24 * 3600  # s: recorrer millones de archivos tarda minutos y el resultado cambia poco
_pesos: dict[str, dict] = {}  # nombre -> {nombre, gb, medido}


def _pesa(ruta: Path) -> int:
    """Bytes de un archivo o de todo lo que hay en una carpeta. No sigue enlaces ni uniones (se contaría doble o sin
    fin) y lo que no se puede leer no cuenta."""
    if ruta.is_file():
        return ruta.stat().st_size
    total, vistos, pila = 0, 0, [str(ruta)]
    while pila:
        try:
            with os.scandir(pila.pop()) as entradas:
                for x in entradas:
                    vistos += 1
                    if vistos % 2000 == 0:
                        time.sleep(.01)  # el panel atiende en este mismo proceso
                    try:
                        if x.is_symlink() or x.is_junction():
                            continue
                        if x.is_dir(follow_symlinks=False):
                            pila.append(x.path)
                        else:
                            total += x.stat(follow_symlinks=False).st_size
                    except OSError:
                        continue
        except OSError:
            continue
    return total


def pesar(cfg: Config) -> None:
    """Una vuelta por las carpetas de la configuración, de una en una."""
    for nombre, rutas in cfg.carpetas:
        _pesos[nombre] = {"nombre": nombre, "gb": round(sum(_pesa(r) for r in rutas if r.exists()) / 1e9, 1),
                          "medido": datetime.now().astimezone().isoformat(timespec="minutes")}


# --- Servicios ------------------------------------------------------------------------------------------------

_PS_TAREAS = ("ConvertTo-Json -Compress -InputObject @(Get-ScheduledTask -TaskName 'bakery-*' -EA SilentlyContinue | "
              "ForEach-Object { $i = $_ | Get-ScheduledTaskInfo; [pscustomobject]@{ nombre = $_.TaskName -replace '^bakery-'; "
              "estado = [string]$_.State; resultado = $i.LastTaskResult; descripcion = [string]$_.Description; "
              "inicio = if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToString('s') } else { $null }; "
              "siguiente = if ($i.NextRunTime) { $i.NextRunTime.ToString('s') } else { $null } } })")
_ESTADO_TAREA = {"Running": "activo", "Ready": "detenido", "Queued": "arrancando", "Disabled": "deshabilitado"}
_ESTADO_UNIDAD = {"active": "activo", "inactive": "detenido", "failed": "falló", "activating": "arrancando",
                  "deactivating": "deteniéndose", "reloading": "activo"}


def _detalle_tarea(t: dict) -> str:
    r = t.get("resultado")
    if t["estado"] == "Running" or r == 267009:
        return "corriendo"
    if r == 267011:
        return "nunca ha corrido"
    if r == 0:
        return "terminó bien"
    return f"terminó con código {r if abs(r or 0) < 65536 else hex((r or 0) & 0xFFFFFFFF)}"


def _servicios_windows(cfg: Config) -> list[dict]:
    tareas = json.loads(_ps(_PS_TAREAS) or "[]")
    filtro = set(cfg.servicios)
    # Suelto: un trabajo de una vez (sin siguiente corrida) que ya terminó bien; el panel lo guarda aparte
    return [{"nombre": t["nombre"], "estado": _ESTADO_TAREA.get(t["estado"], t["estado"].lower()), "detalle": _detalle_tarea(t),
             "desde": t["inicio"], "siguiente": t["siguiente"], "controlable": t["nombre"] in cfg.acciones,
             "descripcion": (t.get("descripcion") or "").strip()[:MAX_RESUMEN],
             "suelto": t["estado"] == "Ready" and not t["siguiente"] and t.get("resultado") == 0 and t["nombre"] not in cfg.acciones}
            for t in sorted(tareas, key=lambda t: t["nombre"]) if not filtro or t["nombre"] in filtro]


def _bloques_systemctl(salida: str) -> list[dict[str, str]]:
    """`systemctl show a b` imprime un bloque `clave=valor` por unidad, separados por un renglón vacío."""
    return [dict(x.split("=", 1) for x in b.splitlines() if "=" in x) for b in salida.strip().split("\n\n") if b.strip()]


def _servicios_linux(cfg: Config) -> list[dict]:
    if not cfg.servicios:
        return []
    salida = _correr(["systemctl", "show", "--no-pager", "--timestamp=unix",  # `iso` no existe en todas las versiones
                      "-p", "Id,Description,LoadState,ActiveState,SubState,Result,ActiveEnterTimestamp,InactiveEnterTimestamp",
                      *[f"{s}.service" for s in cfg.servicios]])
    res = []
    for nombre, b in zip(cfg.servicios, _bloques_systemctl(salida)):
        activo = b.get("ActiveState", "")
        existe = b.get("LoadState") != "not-found"
        detalle = "" if existe else "no existe esa unidad"
        if existe and b.get("Result") not in (None, "", "success"):
            detalle = f"último resultado: {b['Result']}"
        sello = b.get("ActiveEnterTimestamp" if activo == "active" else "InactiveEnterTimestamp") or ""
        desde = (datetime.fromtimestamp(int(sello[1:])).astimezone().isoformat(timespec="minutes")
                 if re.fullmatch(r"@\d+", sello) else None)  # `@1763059600`
        res.append({"nombre": nombre, "estado": _ESTADO_UNIDAD.get(activo, activo) if existe else "no existe",
                    "detalle": f"{b.get('SubState', '')} · {detalle}".strip(" ·"), "desde": desde, "siguiente": None,
                    "controlable": existe and nombre in cfg.acciones, "descripcion": b.get("Description", "") if existe else ""})
    return res


# --- Procesos: latidos ----------------------------------------------------------------------------------------
# Un latido es `<proyecto>.<proceso>.json` en LATIDOS, reescrito al final de cada corrida. Linux: `ExecStopPost=`
# de la unidad (corre también si falla, con SERVICE_RESULT y EXIT_STATUS); Windows: job.ps1 con -Proyecto.
# Sirve también para lo que el agente no ve por el bus del sistema (unidades de usuario, cron del WSL).
# `usa` lista de qué otros procesos o servicios depende (`proyecto.proceso`): son las flechas del grafo del panel.
# Junto a él, `<proyecto>.<proceso>.jsonl` guarda las últimas TOPE_CORRIDAS corridas, una por renglón.

_DURACION = re.compile(r"(\d+(?:\.\d+)?)([mhd])")
_HORAS = {"m": 1 / 60, "h": 1, "d": 24}
TOPE_CORRIDAS = 1000  # por proceso (~150 KB): una semana del que corre cada 10 min. El mismo número en job.ps1
MAX_RESUMEN = 200
MAX_USA = 16
MAX_CUENTA = 64_000  # bytes de cada cuenta de cuentas.py


def horas(texto: str) -> float:
    """`10m`, `6h` o `1d` en horas."""
    if not (m := _DURACION.fullmatch(texto)) or not 0 < (h := float(m[1]) * _HORAS[m[2]]) <= 24 * 366:
        raise ValueError(f"duración inválida: {texto!r} (p. ej. 10m, 6h, 1d)")
    return h


def escribir_latido(carpeta: Path, proyecto: str, proceso: str, cada_h: float, codigo: int, unidad: str | None = None,
                    aviso_falla: bool = True, inicio: datetime | None = None, resumen: str = "", usa: tuple[str, ...] = ()) -> Path:
    unidad = unidad or f"{proyecto}-{proceso}"
    for x in (proyecto, proceso, unidad):
        if not NOMBRE.fullmatch(x):
            raise ValueError(f"nombre inválido: {x!r}")
    if len(usa) > MAX_USA or not all(ID.fullmatch(x) for x in usa):
        raise ValueError(f"`usa` inválido: hasta {MAX_USA}, cada uno como proyecto.proceso")
    datos = {"proyecto": proyecto, "proceso": proceso, "unidad": unidad, "codigo": codigo, "cada_h": cada_h,
             "aviso_falla": aviso_falla, "inicio": inicio.astimezone().isoformat(timespec="seconds") if inicio else None,
             "fin": datetime.now().astimezone().isoformat(timespec="seconds"), "resumen": " ".join(resumen.split())[:MAX_RESUMEN],
             "usa": list(usa)}
    archivo = carpeta / f"{proyecto}.{proceso}.json"
    _reemplazar(archivo, json.dumps(datos, ensure_ascii=False))
    historial_ = carpeta / f"{archivo.name}l"
    try:
        corrida = json.dumps({k: datos[k] for k in ("inicio", "fin", "codigo", "resumen")}, ensure_ascii=False)
        _reemplazar(historial_, "\n".join([*_renglones(historial_, TOPE_CORRIDAS - 1), corrida]) + "\n")
    except OSError as e:  # el latido ya quedó: sin historial, el proceso no cuenta como caído
        print(f"[latido] sin historial: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
    return archivo


def _reemplazar(archivo: Path, texto: str) -> None:
    temporal = archivo.with_name(f".{archivo.name}.tmp")
    temporal.write_text(texto, "utf-8")
    os.chmod(temporal, 0o664)  # el UMask=0077 de las unidades lo dejaría ilegible para el agente
    os.replace(temporal, archivo)  # quien lee nunca ve un archivo a medias


def _renglones(archivo: Path, n: int) -> list[str]:
    try:
        with archivo.open(encoding="utf-8", errors="replace") as f:
            return [x.rstrip("\r\n") for x in deque(f, n)]
    except FileNotFoundError:
        return []


def _duracion_s(inicio: str | None, fin: datetime) -> int | None:
    """None sin inicio, o si el reloj se ajustó a media corrida (la Pi arranca sin hora)."""
    s = fin.timestamp() - datetime.fromisoformat(inicio).timestamp() if inicio else -1
    return round(s) if s >= 0 else None


def corridas(cfg: Config, nombre: str, n: int = 100) -> dict:
    """Las últimas corridas del proceso cuya unidad es `nombre`, la más reciente primero."""
    if not NOMBRE.fullmatch(nombre):
        raise AgenteError("nombre de servicio inválido")
    # El último, como en `servicios` si dos latidos comparten unidad
    l = next((x for x in reversed(latidos(cfg)) if x["unidad"] == nombre), None)
    if not l:
        raise AgenteError(f"{nombre!r} no deja latido en {cfg.nombre}", 404)
    res = []
    for x in reversed(_renglones(cfg.latidos / f"{l['archivo']}.jsonl", n)):
        try:
            d = json.loads(x)
            fin = datetime.fromisoformat(d["fin"])
            res.append({"fin": fin.isoformat(), "duracion_s": _duracion_s(d.get("inicio"), fin), "codigo": int(d["codigo"]),
                        "resumen": str(d.get("resumen") or "")[:MAX_RESUMEN]})
        except (ValueError, KeyError, TypeError, AttributeError):  # un renglón roto no tapa a los demás
            continue
    return {"servicio": nombre, "proyecto": l["proyecto"], "proceso": l["proceso"], "corridas": res}


def cuentas(cfg: Config) -> dict:
    """Lo que dejó `remote/debian/cuentas.py` junto a los latidos: {"avisos": {...}, "ryoko": {...}}, cada una con su `hora`."""
    res = {}
    for archivo in sorted((cfg.latidos / "cuentas").glob("*.json")):
        try:
            if archivo.stat().st_size <= MAX_CUENTA and isinstance(d := json.loads(archivo.read_text("utf-8")), dict):
                res[archivo.stem] = d
        except (OSError, ValueError):  # una ilegible es una que falta: la sala dice que no hay dato
            continue
    return {"nombre": cfg.nombre, "cuentas": res}


def _estado_latido(codigo: int, edad_h: float, cada_h: float) -> str:
    # Margen: medio periodo, y al menos una hora para los que corren cada pocos minutos
    return "falló" if codigo else "atrasado" if edad_h > max(1.5 * cada_h, cada_h + 1) else "bien"


def latidos(cfg: Config, ahora: float | None = None) -> list[dict]:
    ahora = time.time() if ahora is None else ahora
    res = []
    for archivo in sorted(cfg.latidos.glob("*.json")):
        try:
            d = json.loads(archivo.read_text("utf-8"))
            fin, cada, codigo = datetime.fromisoformat(d["fin"]), float(d["cada_h"]), int(d["codigo"])
            if not all(isinstance(d.get(k), str) and NOMBRE.fullmatch(d[k]) for k in ("proyecto", "proceso", "unidad")):
                raise ValueError("nombres")
            duracion = _duracion_s(d.get("inicio"), fin)
        except (OSError, ValueError, KeyError, TypeError) as e:  # uno roto se ve como falla, no desaparece
            res.append({"proyecto": PROYECTO_BASE, "proceso": archivo.stem, "unidad": archivo.stem, "estado": "falló",
                        "detalle": f"latido ilegible: {type(e).__name__}", "fin": None, "codigo": None, "cada_h": None,
                        "aviso_falla": True, "duracion_s": None, "archivo": archivo.stem, "usa": []})
            continue
        estado = _estado_latido(codigo, (ahora - fin.timestamp()) / 3600, cada)
        res.append({"proyecto": d["proyecto"], "proceso": d["proceso"], "unidad": d["unidad"], "estado": estado,
                    "detalle": f"cada {_texto_horas(cada)} · " + ("terminó bien" if not codigo else f"terminó con código {codigo}"),
                    "fin": fin.isoformat(), "codigo": codigo, "cada_h": cada, "aviso_falla": d.get("aviso_falla") is not False,
                    "duracion_s": duracion, "archivo": archivo.stem, "usa": _usa(d.get("usa"))})
    return res


def _usa(crudo: object) -> list[str]:
    """Lo declarado que tenga forma de identificador: una flecha mal escrita se pierde, no tumba el latido."""
    return [x for x in crudo if isinstance(x, str) and ID.fullmatch(x)][:MAX_USA] if isinstance(crudo, list) else []


def _texto_horas(h: float) -> str:
    return f"{h / 24:g} d" if h >= 24 and h % 24 == 0 else f"{h:g} h" if h >= 1 else f"{round(h * 60)} min"


def proyecto_de(cfg: Config, nombre: str) -> str:
    return next((p for patron, p in cfg.proyectos if fnmatch.fnmatchcase(nombre, patron)), PROYECTO_BASE)


# --- Despliegues (remote/debian/cd.sh) ------------------------------------------------------------------------
# cd.sh deja en LATIDOS/cd/ el estado de cada proyecto (`PROYECTO.json`, con `agente.py despliegue`) y su log
# (`PROYECTO.log`): el agente los lee aunque cd.sh corra en otro sistema (el WSL de Pixilate escribe en /mnt/c).
# El panel los ve en el proceso `despliegue` del proyecto (el latido de cd.sh). Las acciones lanzan el comando fijo
# de `[despliegues]` con un sufijo fijo, en segundo plano: un despliegue tarda minutos y se sigue en vivo.

CD = "cd"
SUFIJOS = {"desplegar": ("--aprobar",), "auto": ("--modo", "auto"), "manual": ("--modo", "manual")}
# En una Pi el agente corre como `bakery-agente` y el proyecto como su usuario: `proyecto = ["systemd"]` arranca la
# unidad `bakery-cd-ACCION@PROYECTO.service` que agente-setup.sh instala con ese usuario y que polkit le deja
# arrancar (solo `start`, solo esas). La unidad escribe su propia salida al log del despliegue.
SYSTEMD = ("systemd",)
ETAPAS = ("", "respaldar", "desplegar", "salud", "reversa")  # "" = en reposo
COMMIT = re.compile(r"[0-9a-f]{7,40}")
ETAPA_VIEJA = 3600  # s: una etapa sin cambios en una hora es de un cd.sh que murió a medias
_lanzados: dict[str, subprocess.Popen] = {}
_lanzar = threading.Lock()


def _despliegue_valido(d: dict) -> dict:
    proyecto, modo, etapa = d.get("proyecto"), d.get("modo"), d.get("etapa")
    commits = [d.get(k) for k in ("desplegado", "pendiente")]
    if not (isinstance(proyecto, str) and NOMBRE.fullmatch(proyecto) and modo in ("auto", "manual") and etapa in ETAPAS
            and all(isinstance(c, str) and (not c or COMMIT.fullmatch(c)) for c in commits) and isinstance(d.get("motivo"), str)):
        raise ValueError(f"estado de despliegue inválido: {d!r}"[:300])
    return {"proyecto": proyecto, "modo": modo, "etapa": etapa, "desplegado": commits[0], "pendiente": commits[1],
            "motivo": " ".join(d["motivo"].split())[:MAX_RESUMEN]}


def escribir_despliegue(carpeta: Path, proyecto: str, modo: str, etapa: str = "", desplegado: str = "", pendiente: str = "",
                        motivo: str = "") -> bool:
    """Escribe el estado solo si cambió: cd.sh lo publica cada 5 min y el panel en vivo reacciona a cada escritura."""
    datos = _despliegue_valido({"proyecto": proyecto, "modo": modo, "etapa": etapa, "desplegado": desplegado,
                                "pendiente": pendiente, "motivo": motivo})
    archivo = carpeta / CD / f"{proyecto}.json"
    try:
        previo = json.loads(archivo.read_text("utf-8"))
        if isinstance(previo, dict) and {k: previo.get(k) for k in datos} == datos:
            return False
    except (OSError, ValueError):
        pass
    archivo.parent.mkdir(exist_ok=True)
    _reemplazar(archivo, json.dumps({**datos, "cambio": datetime.now().astimezone().isoformat(timespec="seconds")}, ensure_ascii=False))
    return True


def _lanzado(proyecto: str) -> bool:
    p = _lanzados.get(proyecto)
    return bool(p and p.poll() is None)


def despliegues(cfg: Config, ahora: float | None = None) -> dict[str, dict]:
    ahora = time.time() if ahora is None else ahora
    res = {}
    for archivo in sorted((cfg.latidos / CD).glob("*.json")):
        try:
            crudo = json.loads(archivo.read_text("utf-8"))
            d = _despliegue_valido(crudo)
            cambio = datetime.fromisoformat(crudo["cambio"])
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue  # uno roto no tapa a los demás; su latido sigue a la vista
        if d["etapa"] and ahora - cambio.timestamp() > ETAPA_VIEJA:
            d.update(etapa="", motivo=f"cd.sh dejó la etapa «{d['etapa']}» a medias; revisar su log")
        res[d["proyecto"]] = {**d, "cambio": cambio.isoformat(), "controlable": d["proyecto"] in cfg.despliegues,
                              "lanzado": _lanzado(d["proyecto"])}
    return res


def _con_despliegue(s: dict, d: dict) -> dict:
    """La fila del proceso `despliegue` con su estado de cd.sh: en curso o esperando manda sobre el latido."""
    modo = "automático" if d["modo"] == "auto" else "manual"
    if d["etapa"] or d["lanzado"]:
        s["estado"], que = "desplegando", f"en curso: {d['etapa'] or 'arrancando'}"
    elif d["pendiente"]:
        s["estado"], que = "esperando", f"{d['pendiente'][:7]} espera visto bueno: {d['motivo']}"
    else:
        que = d["motivo"] or (f"desplegado {d['desplegado'][:7]}" if d["desplegado"] else "sin desplegar")
    s.update(despliegue=d, detalle=f"{modo} · {que}")
    return s


def desplegar(cfg: Config, proyecto: str, que: str) -> dict:
    """«Desplegar ya» o el cambio de modo: cd.sh corre aparte y cuenta su avance en su estado y su log."""
    if que not in SUFIJOS:
        raise AgenteError(f"acción desconocida: {que!r}")
    if not (argv := cfg.despliegues.get(proyecto)):
        raise AgenteError(f"{proyecto!r} no está en `despliegues` de {cfg.nombre}", 404)
    if argv == SYSTEMD:
        unidad = f"bakery-cd-{que}@{proyecto}.service"
        try:
            r = subprocess.run(["systemctl", "--no-ask-password", "start", "--no-block", unidad],
                               capture_output=True, text=True, timeout=15)
        except (OSError, subprocess.TimeoutExpired) as e:
            raise AgenteError(f"systemctl no respondió: {e}", 502) from None
        if r.returncode:
            raise AgenteError(f"{unidad}: {(r.stderr or r.stdout).strip()[:300]}", 502)
        return {"proyecto": proyecto, "accion": que, "lanzado": True}
    with _lanzar:
        if _lanzado(proyecto):
            raise AgenteError(f"ya hay una orden en curso para {proyecto}", 409)
        aparte = ({"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP} if WINDOWS
                  else {"start_new_session": True})
        carpeta = cfg.latidos / CD
        try:
            carpeta.mkdir(exist_ok=True)
            # Si el comando ni arranca (WSL apagado, ruta mal), su error sale en el mismo log que se ve en vivo
            with (carpeta / f"{proyecto}.log").open("ab") as salida:
                p = subprocess.Popen([*argv, *SUFIJOS[que]], stdin=subprocess.DEVNULL, stdout=salida, stderr=salida, **aparte)
        except OSError as e:
            raise AgenteError(f"{Path(argv[0]).name} no arrancó: {e}", 502) from None
        _lanzados[proyecto] = p
    threading.Thread(target=p.wait, daemon=True, name=f"cd-{proyecto}").start()  # sin zombis en Linux
    return {"proyecto": proyecto, "accion": que, "lanzado": True}


def servicios(cfg: Config) -> list[dict]:
    """Los servicios de la máquina con su proyecto; los que tienen latido llevan `proceso` y su estado sale de él
    (una tarea de Windows en `Ready` está bien o mal según cómo terminó). Los latidos sin servicio van al final.
    El proceso `despliegue` de un proyecto lleva además el estado de cd.sh (`despliegue`)."""
    lista = _servicios_windows(cfg) if WINDOWS else _servicios_linux(cfg)
    por_unidad = {l["unidad"]: l for l in latidos(cfg)}
    for s in lista:
        if l := por_unidad.pop(s["nombre"], None):
            s.update(proyecto=l["proyecto"], proceso=l["proceso"], detalle=l["detalle"], desde=l["fin"], duracion_s=l["duracion_s"],
                     usa=l["usa"])
            if s["estado"] != "activo":
                s["estado"] = l["estado"]
        else:
            s["proyecto"] = proyecto_de(cfg, s["nombre"])
    lista += [{"nombre": l["unidad"], "proyecto": l["proyecto"], "proceso": l["proceso"], "estado": l["estado"],
               "detalle": l["detalle"], "desde": l["fin"], "siguiente": None, "controlable": False, "duracion_s": l["duracion_s"],
               "usa": l["usa"]}
              for l in por_unidad.values()]
    for s in lista:
        s["suelto"] = bool(s.get("suelto")) and not s.get("proceso")
        s.setdefault("descripcion", "")
        # Lo que declara la configuración se suma a lo del latido (sin repetir)
        extra = [x for patron, ids in cfg.usa if fnmatch.fnmatchcase(s["nombre"], patron) for x in ids]
        if extra:
            s["usa"] = list(dict.fromkeys([*(s.get("usa") or []), *extra]))[:MAX_USA]
    desp = despliegues(cfg)
    for s in lista:
        if s.get("proceso") == "despliegue" and (d := desp.pop(s["proyecto"], None)):
            _con_despliegue(s, d)
    # Recién dado de alta, antes de su primer latido
    lista += [_con_despliegue({"nombre": f"{p}-despliegue", "proyecto": p, "proceso": "despliegue", "estado": "sin latido",
                               "detalle": "", "desde": d["cambio"], "siguiente": None, "controlable": False, "duracion_s": None,
                               "usa": [], "descripcion": "", "suelto": False}, d) for p, d in desp.items()]
    return lista


def _servicio(cfg: Config, nombre: str) -> dict:
    if not NOMBRE.fullmatch(nombre or ""):
        raise AgenteError("nombre de servicio inválido")
    if not (s := next((s for s in servicios(cfg) if s["nombre"] == nombre), None)):
        raise AgenteError(f"no hay un servicio {nombre!r} en {cfg.nombre}", 404)
    return s


def log(cfg: Config, nombre: str, n: int = RENGLONES) -> list[str]:
    if d := _servicio(cfg, nombre).get("despliegue"):
        return _renglones(cfg.latidos / CD / f"{d['proyecto']}.log", n)
    if WINDOWS:
        archivo = JOBS / f"{nombre}.log"
        if not archivo.is_file():
            return []
        with archivo.open(encoding="utf-8-sig", errors="replace") as f:  # Out-File de PowerShell 5.1 escribe BOM
            return [x.rstrip() for x in deque(f, n)]
    # Lo que no está en `servicios` llegó por su latido: una unidad de usuario (lo que escribe ella, o su manager)
    filtro = (["-u", f"{nombre}.service"] if nombre in cfg.servicios
              else [f"_SYSTEMD_USER_UNIT={nombre}.service", "+", f"USER_UNIT={nombre}.service"])
    salida = _correr(["journalctl", *filtro, "-n", str(n), "--no-pager", "-o", "short-iso", "--quiet"])
    return salida.splitlines()


def accion(cfg: Config, nombre: str, verbo: str) -> dict:
    if verbo not in VERBOS:
        raise AgenteError(f"acción desconocida: {verbo!r}")
    _servicio(cfg, nombre)
    if nombre not in cfg.acciones:
        raise AgenteError(f"{nombre!r} no está en `acciones` de {cfg.nombre}", 403)
    if not _ACCION.acquire(blocking=False):
        raise AgenteError("ya hay una acción en curso en esta máquina", 409)
    try:
        if WINDOWS:
            # `kill` mata el árbol y deja la tarea registrada, para que `Start-ScheduledTask` la relance igual
            if verbo in ("detener", "reiniciar"):
                _correr(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(JOB), "kill", nombre], 90)
            if verbo in ("iniciar", "reiniciar"):
                _ps(f"Start-ScheduledTask -TaskName 'bakery-{nombre}'")
        else:
            _correr(["systemctl", "--no-ask-password", VERBOS[verbo], f"{nombre}.service"], 90)
    finally:
        _ACCION.release()
    return next(s for s in servicios(cfg) if s["nombre"] == nombre)


def orden(cfg: Config, nombre: str) -> dict:
    if not (argv := cfg.ordenes.get(nombre)):
        raise AgenteError(f"no hay una orden {nombre!r} en {cfg.nombre}", 404)
    if not _ACCION.acquire(blocking=False):
        raise AgenteError("ya hay una acción en curso en esta máquina", 409)
    try:
        salida = _correr(list(argv))
    finally:
        _ACCION.release()
    return {"orden": nombre, "salida": salida.strip()[-400:]}


# --- Avisos ---------------------------------------------------------------------------------------------------

CADA_REVISION = 300  # s entre revisiones de los latidos
GRACIA = 1800        # s tras arrancar sin avisar atrasos: la máquina estuvo apagada y sus timers se ponen al día
_ARRANQUE = time.time()
# shortcut: en memoria; tras reiniciar el agente se repite una vez el aviso de lo que siga mal. Basta mientras
# los reinicios sean raros; si molesta, guardarlo junto a los latidos.
_avisados: dict[str, str] = {}


class _NoSeguir(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None  # un 3xx llevaría el token a otro host: queda como error


def avisar(cfg: Config, titulo: str, mensaje: str, prioridad: str = "high", etiquetas: str = "rotating_light") -> bool:
    """Publica en ntfy con el archivo `ntfy` de la configuración (formato de ntfy-setup.sh). Sin él, solo stderr."""
    print(f"[aviso] {titulo}: {mensaje}", file=sys.stderr, flush=True)
    if not cfg.ntfy:
        return False
    try:
        env = dict(x.split("=", 1) for x in cfg.ntfy.read_text("utf-8").splitlines() if "=" in x)
        # Título y etiquetas en la URL: las cabeceras HTTP no llevan acentos sin codificarlos
        url = f"{env['NTFY_URL']}?{urlencode({'title': titulo, 'priority': prioridad, 'tags': etiquetas})}"
        pedido = urllib.request.Request(url, data=mensaje.encode("utf-8"), headers={"Authorization": f"Bearer {env['NTFY_TOKEN']}"})
        with urllib.request.build_opener(_NoSeguir).open(pedido, timeout=15) as r:
            return r.status == 200
    except (OSError, KeyError, ValueError) as e:
        print(f"[aviso] no salió: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
        return False


def revisar(cfg: Config, ahora: float | None = None) -> list[str]:
    """Avisa una vez cada cambio a mal (falló, atrasado) y cuando vuelve a estar bien. Devuelve los títulos."""
    ahora = time.time() if ahora is None else ahora
    enviados = []
    for l in latidos(cfg, ahora):
        clave, estado = f"{l['proyecto']}.{l['proceso']}", l["estado"]
        quien = f"{l['proyecto']} · {l['proceso']} en {cfg.nombre}"
        if estado == "atrasado" and ahora - _ARRANQUE < GRACIA:
            continue
        if estado == "falló" and l["aviso_falla"] or estado == "atrasado":
            if _avisados.get(clave) != estado:
                _avisados[clave] = estado
                cuando = f"última corrida: {l['fin'] or 'nunca'}"
                titulo = f"Bakery: {quien} " + ("falló" if estado == "falló" else "no ha corrido")
                avisar(cfg, titulo, f"{l['detalle']}; {cuando}")
                enviados.append(titulo)
        elif estado == "bien" and _avisados.pop(clave, None):
            titulo = f"Bakery: {quien} volvió a terminar bien"
            avisar(cfg, titulo, l["detalle"], "default", "white_check_mark")
            enviados.append(titulo)
    # Un commit que espera «Desplegar ya» (modo manual o freno): una vez por commit
    for p, d in despliegues(cfg, ahora).items():
        clave = f"{p}.espera"
        if d["pendiente"] and not d["etapa"]:
            if _avisados.get(clave) != d["pendiente"]:
                _avisados[clave] = d["pendiente"]
                titulo = f"Bakery: {p} espera visto bueno en {cfg.nombre}"
                avisar(cfg, titulo, f"{d['pendiente'][:7]}: {d['motivo']}", "default", "hourglass")
                enviados.append(titulo)
        else:
            _avisados.pop(clave, None)
    return enviados


CAIDA = 600  # s sin conexión antes de avisar: un reinicio no es una caída
_sin_conexion: dict[str, float] = {}  # máquina -> desde cuándo se ve así
_detenidos: dict[str, float] = {}  # servicio de `siempre` -> desde cuándo no corre


def revisar_servicios(cfg: Config, ahora: float | None = None) -> list[str]:
    """Avisa si uno de `siempre` lleva CAIDA s sin correr (o ya no está registrado: `job.ps1 stop` lo borra), y cuando
    regresa. El 2026-12-30 la cola salió al quedarse vacía y nadie se enteró."""
    if not cfg.siempre:
        return []
    ahora = time.time() if ahora is None else ahora
    estados = {s["nombre"]: s for s in servicios(cfg)}
    enviados = []
    for nombre in cfg.siempre:
        clave, s = f"servicio.{nombre}", estados.get(nombre)
        if s and s["estado"] in ("activo", "arrancando"):
            _detenidos.pop(clave, None)
            if _avisados.pop(clave, None):
                titulo = f"Bakery: {nombre} corre otra vez en {cfg.nombre}"
                if avisar(cfg, titulo, s["detalle"], "default", "white_check_mark"):
                    enviados.append(titulo)
            continue
        if ahora - _detenidos.setdefault(clave, ahora) < CAIDA or clave in _avisados:
            continue
        titulo = f"Bakery: {nombre} no está corriendo en {cfg.nombre}"
        detalle = f"{s['estado']}, {s['detalle']}; desde {s['desde'] or '?'}" if s else "no está registrado"
        if avisar(cfg, titulo, detalle):  # si no sale, se intenta en la siguiente revisión
            _avisados[clave] = "detenido"
            enviados.append(titulo)
    return enviados


def _en_linea() -> dict[str, bool] | None:
    """Las otras máquinas del tailnet y si están conectadas; None si la que no tiene conexión es esta."""
    yo, *otras = _tailnet()
    return {m["nombre"]: m["en_linea"] for m in otras} if yo["en_linea"] else None


def _tailnet() -> list[dict]:
    """Esta máquina y luego las demás del tailnet: nombre, sistema y si están conectadas. Sin direcciones ni dueños."""
    d = json.loads(_correr(["tailscale", "status", "--json"], 15))
    lista = [d.get("Self") or {}, *sorted((p for p in (d.get("Peer") or {}).values() if p.get("DNSName")), key=lambda p: p["DNSName"].lower())]
    return [{"nombre": p.get("DNSName", "").split(".", 1)[0].lower(), "sistema": p.get("OS") or "", "en_linea": bool(p.get("Online")),
             "visto": None if p.get("Online") or str(p.get("LastSeen") or "0001").startswith("0001") else p["LastSeen"]} for p in lista]


_rechazo: list[float] = []  # la fecha del archivo de acceso que AdGuard rechazó


def _adguard(cfg: Config) -> dict | None:
    """Cuántas consultas de DNS pasaron y cuántas se bloquearon, hoy y en lo que guarda AdGuard. Solo totales: ni qué
    dominios ni quién los pidió salen de aquí."""
    if not cfg.adguard:
        return None
    try:
        fecha, texto = cfg.adguard.stat().st_mtime, cfg.adguard.read_text("utf-8")
        env = {k.strip(): v.strip() for k, v in (x.split("=", 1) for x in texto.splitlines() if "=" in x)}
        if not re.fullmatch(r"http://(127\.0\.0\.1|localhost):\d{1,5}", env["ADGUARD_URL"], re.ASCII):
            raise AgenteError("ADGUARD_URL tiene que ser de loopback", 502)
        # A los cinco intentos malos, AdGuard bloquea 15 min a quien entre desde esta máquina, con su página incluida
        if fecha in _rechazo:
            raise AgenteError("AdGuard rechazó el usuario o la clave; corrige el archivo para volver a intentarlo", 502)
        llave = base64.b64encode(f"{env['ADGUARD_USUARIO']}:{env['ADGUARD_CLAVE']}".encode()).decode()
        pedido = urllib.request.Request(f"{env['ADGUARD_URL']}/control/stats", headers={"Authorization": f"Basic {llave}"})
        with urllib.request.build_opener(_NoSeguir).open(pedido, timeout=8) as r:
            d = json.load(r)
        todas = [int(x) for x in d["dns_queries"]]
        malas = [sum(map(int, x)) for x in zip(d["blocked_filtering"], d["replaced_safebrowsing"], d["replaced_parental"])]
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            _rechazo[:] = [fecha]
        raise AgenteError(f"AdGuard respondió {e.code}", 502) from None
    except (OSError, ValueError, KeyError, TypeError) as e:
        raise AgenteError(f"sin datos de AdGuard: {type(e).__name__}: {e}", 502) from None
    dias = d.get("time_units") == "days"  # con 24 h guardadas, la serie viene por hora
    hoy = (todas[-1:], malas[-1:]) if dias else (todas, malas)
    return {"consultas": sum(hoy[0]), "bloqueadas": sum(hoy[1]), "dias": len(todas) if dias else 1,
            "consultas_todo": sum(todas), "bloqueadas_todo": sum(malas)}


def red(cfg: Config) -> dict:
    """Quién está en la red privada y qué hizo el DNS de esta máquina."""
    errores = []

    def intenta(f, *args):
        try:
            return f(*args)
        except (AgenteError, ValueError) as e:
            errores.append(str(e))
            return None
    return {"nombre": cfg.nombre, "maquinas": intenta(_tailnet) or [], "dns": intenta(_adguard, cfg), "errores": errores,
            "hora": datetime.now().astimezone().isoformat(timespec="seconds")}


def revisar_maquinas(cfg: Config, ahora: float | None = None) -> list[str]:
    """Avisa si una de `vigila` lleva CAIDA s sin conexión, y cuando regresa. Si el aviso no sale (ntfy vive en una
    de las Pi: si es ella la que cae, no hay por dónde), se intenta otra vez en cada revisión."""
    ahora = time.time() if ahora is None else ahora
    if not cfg.vigila or (linea := _en_linea()) is None:
        return []
    enviados = []
    for m in cfg.vigila:
        clave = f"maquina.{m}"
        if not linea.get(m):  # la que ya no aparece en el tailnet cuenta como caída
            desde = _sin_conexion.setdefault(m, ahora)
            if ahora - desde < CAIDA or clave in _avisados:
                continue
            titulo, mensaje, extra = f"Bakery: {m} está sin conexión", f"desde las {_hora(desde)}, vista por {cfg.nombre}", ()
        elif m in _sin_conexion:
            desde = _sin_conexion[m]
            if ahora - desde < CAIDA:
                del _sin_conexion[m]
                continue
            titulo, extra = f"Bakery: {m} volvió", ("default", "white_check_mark")
            mensaje = f"estuvo sin conexión de las {_hora(desde)} a las {_hora(ahora)}, vista por {cfg.nombre}"
        else:
            continue
        if avisar(cfg, titulo, mensaje, *extra) or not cfg.ntfy:
            enviados.append(titulo)
            if linea.get(m):
                del _sin_conexion[m]
                _avisados.pop(clave, None)
            else:
                _avisados[clave] = "sin conexión"
    return enviados


def _hora(t: float) -> str:
    return f"{datetime.fromtimestamp(t):%H:%M del %Y-%m-%d}"


def vigilar(cfg: Config) -> None:
    """Revisa los latidos y las máquinas vecinas cada CADA_REVISION s en un hilo aparte (agente suelto y panel)."""
    def vuelta():
        while True:
            for f in (revisar, revisar_maquinas, revisar_servicios):
                try:
                    f(cfg)
                except Exception as e:  # una revisión rota no debe tumbar al agente: se reporta y se sigue
                    print(f"[aviso] revisión fallida: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            time.sleep(CADA_REVISION)

    def pesada():
        while True:
            try:
                pesar(cfg)
            except Exception as e:  # noqa: BLE001 - sin tamaños, los Silos solo enseñan el total
                print(f"[agente] no se pudieron pesar las carpetas: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            time.sleep(CADA_PESADA)
    threading.Thread(target=vuelta, daemon=True, name="vigilar").start()
    if cfg.carpetas:
        threading.Thread(target=pesada, daemon=True, name="pesar").start()


# --- Enlaces ---------------------------------------------------------------------------------------------------
# Lo que esta máquina publica, leído en vivo: `tailscale serve` (tailnet, o internet con Funnel) y el /config de las
# métricas de cada cloudflared (hostnames públicos del túnel, configurados en el panel de Cloudflare). Nada a mano
# salvo de quién es cada puerto (`[puertos]`). Si responde se prueba contra el destino local, no por fuera: dice si
# el servicio está vivo, no si la red o Access dejan pasar.

ESPERA_ENLACE = 3  # s por destino; se prueban todos a la vez


def _servidos() -> list[dict]:
    serve = json.loads(_correr(["tailscale", "serve", "status", "--json"], 15) or "{}")
    funnel = serve.get("AllowFunnel") or {}
    res = []
    for hostpuerto, web in (serve.get("Web") or {}).items():
        host, _, puerto = hostpuerto.rpartition(":")
        base = f"https://{host}" + ("" if puerto == "443" else f":{puerto}")
        for ruta, h in (web.get("Handlers") or {}).items():
            destino = h.get("Proxy") or h.get("Path") or h.get("Text") or ""
            res.append({"url": base + ruta.rstrip("/"), "alcance": "público" if funnel.get(hostpuerto) else "tailnet",
                        "via": "funnel" if funnel.get(hostpuerto) else "tailscale serve", "destino": destino})
    return res


def _ruta_tunel(regex: str | None) -> str:
    """El `path` del túnel es una expresión regular; `^/entrega$` se muestra como `/entrega`, una con comodines no."""
    r = (regex or "").removeprefix("^").removesuffix("$")
    return r if re.fullmatch(r"/[\w./-]*", r, re.ASCII) else ""


def _del_tunel(metricas: str) -> list[dict]:
    with urllib.request.urlopen(f"{metricas}/config", timeout=5) as r:
        reglas = json.load(r)["config"]["ingress"]
    return [{"url": f"https://{x['hostname']}{_ruta_tunel(x.get('path'))}", "alcance": "público", "via": "cloudflare",
             "destino": x.get("service") or "", **({"patron": x["path"]} if x.get("path") and not _ruta_tunel(x["path"]) else {})}
            for x in reglas if x.get("hostname")]


def _responde(destino: str) -> dict:
    """Una petición al destino local, sin seguir redirecciones: cualquier respuesta HTTP es que está vivo."""
    if not destino.startswith("http://"):
        return {"estado": None}
    try:
        with urllib.request.build_opener(_NoSeguir).open(urllib.request.Request(destino, method="HEAD"), timeout=ESPERA_ENLACE) as r:
            codigo = r.status
    except urllib.error.HTTPError as e:  # 3xx sin seguir, 401 de un login, 405 o 501 de quien no acepta HEAD: vivo
        codigo = e.code
    except (OSError, ValueError) as e:
        return {"estado": "no responde", "detalle": str(getattr(e, "reason", e))[:200]}
    return {"estado": "falla" if codigo >= 500 and codigo != 501 else "responde", "codigo": codigo}


def enlaces(cfg: Config) -> dict:
    lista, errores = [], []
    try:
        lista += _servidos()
    except (AgenteError, ValueError) as e:
        errores.append(f"tailscale serve: {e}")
    for t in cfg.tuneles:
        try:
            lista += _del_tunel(t)
        except (OSError, ValueError, KeyError, TypeError) as e:
            errores.append(f"túnel ({t}): no respondió su /config: {e}")
    for x in lista:
        puerto = urlsplit(x["destino"]).port if x["destino"].startswith("http") else None
        x["proyecto"], x["servicio"] = cfg.puertos.get(puerto, (None, "")) if puerto else (None, "")
        x["puerto"] = puerto
    with ThreadPoolExecutor(max_workers=8) as hilos:
        for x, r in zip(lista, hilos.map(lambda x: _responde(x["destino"]), lista)):
            x.update(r)
    return {"nombre": cfg.nombre, "enlaces": lista, "errores": errores,
            "hora": datetime.now().astimezone().isoformat(timespec="seconds")}


def maquina(cfg: Config) -> dict:
    return {"nombre": cfg.nombre, "sistema": "windows" if WINDOWS else "linux", "recursos": recursos(),
            "historial": historial(), "servicios": servicios(cfg), "ordenes": sorted(cfg.ordenes),
            "hora": datetime.now().astimezone().isoformat(timespec="seconds")}


def atender(cfg: Config, metodo: str, ruta: str, consulta: dict, cuerpo: dict | None = None) -> tuple[int, dict]:
    """Las rutas del agente, para el servidor suelto y para el panel. (código HTTP, cuerpo)."""
    try:
        if metodo == "GET" and ruta == "/api/maquina":
            return 200, maquina(cfg)
        if metodo == "GET" and ruta == "/api/log":
            nombre = (consulta.get("servicio") or [""])[0]
            return 200, {"servicio": nombre, "renglones": log(cfg, nombre)}
        if metodo == "GET" and ruta == "/api/enlaces":
            return 200, enlaces(cfg)
        if metodo == "GET" and ruta == "/api/red":
            return 200, red(cfg)
        if metodo == "GET" and ruta == "/api/cuentas":
            return 200, cuentas(cfg)
        if metodo == "GET" and ruta == "/api/corridas":
            return 200, corridas(cfg, (consulta.get("servicio") or [""])[0])
        if metodo == "POST" and ruta == "/api/accion":
            return 200, accion(cfg, str(cuerpo.get("servicio") or ""), str(cuerpo.get("accion") or ""))
        if metodo == "POST" and ruta == "/api/orden":
            return 200, orden(cfg, str(cuerpo.get("orden") or ""))
        if metodo == "POST" and ruta == "/api/despliegue":
            return 202, desplegar(cfg, str(cuerpo.get("proyecto") or ""), str(cuerpo.get("accion") or ""))
    except AgenteError as e:
        return e.codigo, {"error": str(e)}
    return 404, {"error": "no existe"}


RUTAS = ("/api/maquina", "/api/enlaces", "/api/red", "/api/cuentas", "/api/log", "/api/corridas", "/api/accion", "/api/orden", "/api/despliegue")


# --- En vivo (Server-Sent Events) -----------------------------------------------------------------------------
# Una conexión abierta por pestaña: `cambio` cuando un latido o un despliegue cambia (el panel vuelve a pedir la
# máquina) y, con `?log=PROYECTO`, `log` con los renglones nuevos del log de su despliegue. Se revisan los archivos
# cada segundo: sin inotify en la biblioteca estándar, y en /mnt/c tampoco llegaría.

EN_VIVO = "/api/eventos"
EN_VIVO_MAX = 8      # conexiones a la vez: cada una es un hilo
EN_VIVO_VIDA = 900   # s: después se cierra y el navegador se reconecta solo (`retry`)
CADA_VISTAZO = 1.0
COLA_LOG = 200       # renglones del log al abrir
_en_vivo = threading.BoundedSemaphore(EN_VIVO_MAX)


def _firma(cfg: Config) -> list[tuple]:
    res = []
    for archivo in [*cfg.latidos.glob("*.json"), *(cfg.latidos / CD).glob("*.json")]:
        try:
            st = archivo.stat()
            res.append((archivo.name, st.st_mtime_ns, st.st_size))
        except OSError:
            continue
    return sorted(res)


def _seguir(archivo: Path, pos: int | None) -> tuple[int, list[str], bool]:
    """(posición nueva, renglones completos nuevos, desde_cero). La primera vez, o si el log se recortó, da la cola."""
    try:
        tam = archivo.stat().st_size
    except OSError:
        return 0, [], pos is None
    desde_cero = pos is None or tam < pos
    inicio = max(0, tam - 65536) if desde_cero else pos
    if tam == inicio:
        return tam, [], desde_cero
    with archivo.open("rb") as f:
        f.seek(inicio)
        datos = f.read(min(tam - inicio, 1 << 20))
    corte = datos.rfind(b"\n") + 1  # un renglón a medias espera al resto
    utiles = datos[:corte]
    if desde_cero and inicio:
        utiles = utiles.split(b"\n", 1)[1] if b"\n" in utiles else b""  # el primero quedó cortado
    renglones = utiles.decode("utf-8", "replace").splitlines()
    return inicio + corte, renglones[-COLA_LOG:] if desde_cero else renglones, desde_cero


def _evento(nombre: str, datos: dict) -> str:
    return f"event: {nombre}\ndata: {json.dumps(datos, ensure_ascii=False)}\n\n"


def eventos(cfg: Config, proyecto: str | None = None, vida: float | None = None, cada: float = CADA_VISTAZO):
    fin = time.monotonic() + (EN_VIVO_VIDA if vida is None else vida)
    firma, pos, callado = _firma(cfg), None, time.monotonic()
    log_ = cfg.latidos / CD / f"{proyecto}.log" if proyecto else None
    yield "retry: 3000\n\n"
    while True:
        if log_:
            pos, renglones, desde_cero = _seguir(log_, pos)
            if renglones or desde_cero:
                yield _evento("log", {"renglones": renglones, "desde_cero": desde_cero})
                callado = time.monotonic()
        if (f := _firma(cfg)) != firma:
            firma = f
            yield _evento("cambio", {})
            callado = time.monotonic()
        if time.monotonic() - callado > 15:
            yield ": sigo aquí\n\n"  # comentario: que ningún proxy dé la conexión por muerta
            callado = time.monotonic()
        if time.monotonic() >= fin:
            return
        time.sleep(cada)


def servir_eventos(handler: BaseHTTPRequestHandler, cfg: Config, consulta: dict, cabeceras: list[tuple[str, str]]) -> None:
    """Para el agente suelto y para el panel: valida, abre el flujo y escribe hasta que la pestaña se cierra."""
    proyecto = (consulta.get("log") or [""])[0] or None
    if proyecto and (not NOMBRE.fullmatch(proyecto) or proyecto not in despliegues(cfg)):
        return handler._responder(404, {"error": f"no hay un despliegue {proyecto!r} en {cfg.nombre}"})
    if not _en_vivo.acquire(blocking=False):
        return handler._responder(503, {"error": f"más de {EN_VIVO_MAX} pestañas en vivo con {cfg.nombre}: cierra alguna"})
    try:
        handler.close_connection = True
        handler.send_response(200)
        for k, v in (("Content-Type", "text/event-stream; charset=utf-8"), ("Cache-Control", "no-store"),
                     ("X-Content-Type-Options", "nosniff"), *cabeceras):
            handler.send_header(k, v)
        handler.end_headers()
        for trozo in eventos(cfg, proyecto):
            handler.wfile.write(trozo.encode())
            handler.wfile.flush()
    except OSError:
        pass  # la pestaña se cerró (BrokenPipe, ConnectionReset, ConnectionAborted en Windows)
    finally:
        _en_vivo.release()


# --- La página del panel ----------------------------------------------------------------------------------------
# La sirve el panel y, con `pagina`, también el agente de una máquina siempre encendida: lo de cada máquina lo pide
# a su agente y lo demás a `panel`, así que con Pixilate apagada la hoja «Máquinas» sigue viva.

def csp(urls) -> str:
    """Solo deja conectar a quien sirve la página y a esas máquinas (el navegador les habla directo)."""
    conectar = " ".join(["'self'", *sorted(set(urls))])
    return ("default-src 'self'; script-src 'self'; style-src 'self'; "
            f"img-src {conectar}; connect-src {conectar}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


def estaticos(carpeta) -> dict[str, object]:
    """Lista blanca de `web/` (ruta relativa con `/` -> archivo): una petición solo puede pedir lo que está aquí."""
    def recorrer(d, pre=""):
        for x in d.iterdir():
            if x.is_dir():
                yield from recorrer(x, f"{pre}{x.name}/")
            elif Path(x.name).suffix in TIPOS:
                yield f"{pre}{x.name}", x
    return dict(recorrer(carpeta))


def lista_maquinas(cfg: Config) -> dict:
    """La propia va sin URL (mismo origen); `panel` vacío: quien sirve la página es el panel."""
    return {"local": cfg.nombre, "agentes": cfg.agentes, "panel": cfg.panel}


class Servidor(ThreadingHTTPServer):
    # La página pide sus módulos y fotos de golpe; con la cola de 5 de la librería, las que no caben se rechazan
    request_queue_size = 64
    # En Windows, SO_REUSEADDR deja que un segundo servidor haga bind al mismo puerto sin error y el
    # viejo (huérfano, con código anterior) se queda con las conexiones: mejor que el nuevo falle
    allow_reuse_address = not WINDOWS


class Base(BaseHTTPRequestHandler):
    """Respuestas y CORS del panel y del agente: solo los `origenes` de la configuración leen desde otra página."""
    cfg: Config = Config("")
    web: dict[str, object] = {}
    csp: str = csp(())

    def _origen(self) -> str | None:
        o = self.headers.get("Origin")
        return o if o in self.cfg.origenes else None

    def _cors(self) -> list[tuple[str, str]]:
        o = self._origen()
        return [("Vary", "Origin"), *([("Access-Control-Allow-Origin", o)] if o else [])]

    def _responder(self, codigo: int, cuerpo: dict | str | bytes | None, tipo: str = "application/json",
                   cache: str = "no-store", etag: str | None = None) -> None:
        if isinstance(cuerpo, dict):
            cuerpo = json.dumps(cuerpo, ensure_ascii=False)
        datos = cuerpo.encode() if isinstance(cuerpo, str) else cuerpo or b""
        self.send_response(codigo)
        self.send_header("Content-Type", tipo if tipo.startswith(("font/", "image/", "application/octet")) else f"{tipo}; charset=utf-8")
        if codigo != 304:  # sin cuerpo: un 0 diría que el archivo está vacío
            self.send_header("Content-Length", str(len(datos)))
        self.send_header("Cache-Control", cache)
        if etag:
            self.send_header("ETag", etag)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")  # un enlace a Instagram no se lleva la URL del panel
        self.send_header("Content-Security-Policy", self.csp)
        for k, v in self._cors():
            self.send_header(k, v)
        if self.command == "OPTIONS" and self._origen():
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()
        self.wfile.write(datos)

    def _archivo(self, ruta: str) -> bool:
        """Responde la página o uno de sus archivos; False si la ruta no es de la página."""
        if ruta != "/" and not ruta.startswith("/web/"):
            return False
        nombre = "index.html" if ruta == "/" else ruta.removeprefix("/web/")
        if not (x := self.web.get(nombre)):
            self._responder(404, {"error": "no existe"})
            return True
        # Las fuentes y las librerías (con su versión en la ruta) no cambian; el resto se revalida en cada carga para
        # que un `git pull` se vea de inmediato
        cache = "public, max-age=604800, immutable" if nombre.startswith(("fuentes/", "vendor/")) else "no-cache"
        datos, tipo = x.read_bytes(), TIPOS[Path(nombre).suffix]
        etag = f'"{hashlib.blake2b(datos, digest_size=12).hexdigest()}"'  # un modelo 3D pesa más de 1 MB: si no cambió, no viaja
        if self.headers.get("If-None-Match") == etag:
            self._responder(304, None, tipo, cache, etag)
        else:
            self._responder(200, datos, tipo, cache, etag)
        return True

    def do_OPTIONS(self) -> None:  # preflight: solo se contesta a los orígenes de la lista
        self._responder(204 if self._origen() else 403, None)


class _Agente(Base):

    def _permitido(self) -> bool:
        quien = self.headers.get("Tailscale-User-Login")
        if not quien or quien not in self.cfg.usuarios:
            self._responder(403, {"error": "solo desde el tailnet, con un usuario de la lista"})
            return False
        return True

    def do_GET(self) -> None:
        if self._permitido():
            url = urlsplit(self.path)
            if url.path == EN_VIVO:
                return servir_eventos(self, self.cfg, parse_qs(url.query), self._cors())
            if self.cfg.pagina and url.path == "/api/maquinas":
                return self._responder(200, lista_maquinas(self.cfg))
            if self.cfg.pagina and self._archivo(url.path):
                return
            self._responder(*atender(self.cfg, "GET", url.path, parse_qs(url.query)))

    def do_POST(self) -> None:
        if not self._permitido():
            return
        largo = int(self.headers.get("Content-Length") or 0)
        if not 0 < largo <= MAX_CUERPO:
            self.close_connection = True
            return self._responder(400, {"error": f"JSON de hasta {MAX_CUERPO} bytes"})
        crudo = self.rfile.read(largo)
        if self.headers.get_content_type() != "application/json":
            return self._responder(400, {"error": "solo JSON"})
        try:
            cuerpo = json.loads(crudo)
            if not isinstance(cuerpo, dict):
                raise ValueError
        except (ValueError, UnicodeDecodeError):
            return self._responder(400, {"error": "JSON inválido"})
        self._responder(*atender(self.cfg, "POST", urlsplit(self.path).path, {}, cuerpo))

    def log_message(self, formato: str, *args) -> None:  # solo las acciones, no cada consulta de estado
        if self.command == "POST":
            super().log_message(formato, *args)


def _inicio_systemd(unidad: str) -> datetime | None:
    """Cuándo arrancó la corrida de la unidad que nos llama, o None. `systemctl show` responde dentro de la caja de
    arena (ProtectSystem, SystemCallFilter, AF_UNIX); InactiveExit y no ExecMainStart, que con varios ExecStart es
    el del último. INVOCATION_ID confirma que es esta corrida y no una unidad homónima del otro manager."""
    if not (invocacion := os.environ.get("INVOCATION_ID")) or not NOMBRE.fullmatch(unidad):
        return None
    for manager in (["--user"], []):
        try:
            b = _bloques_systemctl(_correr(["systemctl", *manager, "show", "--timestamp=unix", "-p",
                                            "InvocationID,InactiveExitTimestamp", f"{unidad}.service"], 10))
        except AgenteError:
            continue
        sello = b[0].get("InactiveExitTimestamp", "") if b and b[0].get("InvocationID") == invocacion else ""
        if re.fullmatch(r"@\d+", sello):
            return datetime.fromtimestamp(int(sello[1:]))
    return None


def _latido(argv: list[str]) -> None:
    p = argparse.ArgumentParser(prog="agente.py latido", description="Deja el latido de un proceso al terminar. En una "
                                "unidad: ExecStopPost=/usr/bin/python3 -I /opt/bakery-agente/agente.py latido PROYECTO PROCESO --cada 1d --unidad %N")
    p.add_argument("proyecto")
    p.add_argument("proceso")
    p.add_argument("--cada", required=True, help="cada cuánto debe correr: 10m, 6h, 1d")
    p.add_argument("--unidad", help="servicio o tarea al que pertenece (por defecto PROYECTO-PROCESO)")
    p.add_argument("--codigo", type=int, help="código de salida; en systemd sale de SERVICE_RESULT y EXIT_STATUS")
    p.add_argument("--sin-aviso-falla", action="store_true", help="el proyecto ya avisa sus fallas; solo se avisan atrasos")
    p.add_argument("--inicio", type=int, help="cuándo empezó, como `date +%%s`; en systemd sale de la unidad")
    p.add_argument("--resumen", default="", help=f"un renglón sobre la corrida (hasta {MAX_RESUMEN} caracteres)")
    p.add_argument("--usa", action="append", default=[], metavar="PROYECTO.PROCESO",
                   help="de qué otro proceso o servicio depende (se repite); es una flecha en el grafo del panel")
    p.add_argument("--carpeta", type=Path, default=LATIDOS)
    a = p.parse_args(argv)
    codigo, resumen = a.codigo, a.resumen
    if codigo is None:
        if (resultado := os.environ.get("SERVICE_RESULT")) is None:
            p.error("fuera de systemd hace falta --codigo")
        salida = os.environ.get("EXIT_STATUS", "")
        codigo = 0 if resultado == "success" else int(salida) if salida.isdigit() and int(salida) else 1
        if codigo and not resumen:  # el porqué de systemd: timeout, oom-kill, signal...
            resumen = f"{resultado} {salida}".strip()
    try:
        inicio = datetime.fromtimestamp(a.inicio) if a.inicio else _inicio_systemd(a.unidad or f"{a.proyecto}-{a.proceso}")
        print(escribir_latido(a.carpeta, a.proyecto, a.proceso, horas(a.cada), codigo, a.unidad, not a.sin_aviso_falla,
                              inicio, resumen, tuple(a.usa)))
    except (ValueError, OverflowError, OSError) as e:
        p.error(str(e))


def _despliegue(argv: list[str]) -> None:
    p = argparse.ArgumentParser(prog="agente.py despliegue", description="Estado de un despliegue de cd.sh, para el panel "
                                "(lo escribe solo si cambió)")
    p.add_argument("proyecto")
    p.add_argument("--modo", required=True, choices=("auto", "manual"))
    p.add_argument("--etapa", default="", choices=ETAPAS, help="vacía: en reposo")
    p.add_argument("--desplegado", default="", help="commit en el clon")
    p.add_argument("--pendiente", default="", help="commit que espera «Desplegar ya»")
    p.add_argument("--motivo", default="", help=f"por qué espera, o qué pasó (hasta {MAX_RESUMEN} caracteres)")
    p.add_argument("--carpeta", type=Path, default=LATIDOS)
    a = p.parse_args(argv)
    try:
        escribir_despliegue(a.carpeta, a.proyecto, a.modo, a.etapa, a.desplegado, a.pendiente, a.motivo)
    except (ValueError, OSError) as e:
        p.error(str(e))


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] == ["latido"]:
        return _latido(argv[1:])
    if argv[:1] == ["despliegue"]:
        return _despliegue(argv[1:])
    p = argparse.ArgumentParser(description="Agente de máquina de Bakery (solo 127.0.0.1; lo publica tailscale serve). "
                                "`agente.py latido -h`: dejar el latido de un proceso.")
    p.add_argument("--puerto", type=int, default=PUERTO)
    p.add_argument("--config", type=Path)
    a = p.parse_args(argv)
    cfg = cargar(a.config)
    if not cfg.usuarios:
        raise SystemExit("Define `usuarios` en la configuración: sin lista, el agente no arranca")
    _Agente.cfg = cfg
    if cfg.pagina:
        _Agente.web, _Agente.csp = estaticos(cfg.pagina), csp([*cfg.agentes.values(), cfg.panel])
    muestrear()
    vigilar(cfg)
    servidor = Servidor(("127.0.0.1", a.puerto), _Agente)
    print(f"Agente de {cfg.nombre} en http://127.0.0.1:{a.puerto} ({len(cfg.servicios)} servicios, {len(cfg.acciones)} con acciones)",
          flush=True)
    servidor.serve_forever()


if __name__ == "__main__":
    main()
