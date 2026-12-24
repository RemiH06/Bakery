"""Panel de control de Bakery, solo para el tailnet: explorador de la inspo y la bandeja, la cola (estado con
todos los detalles y una caja para pegar enlaces), las máquinas y Wicker (por `wicker.py`). Un texto pegado sin ningún enlace (un poema, un aforismo, una
idea) no va a la cola: se guarda tal cual en la bandeja.

Escucha en 127.0.0.1 y lo publica `tailscale serve`, que agrega `Tailscale-User-Login` con quien entra: sin ese
encabezado (algo que no llegó por el tailnet) responde 403, y con `BAKERS_PANEL_USUARIOS` (logins separados por
coma) solo deja pasar a esos. Las acciones van por POST con JSON: un sitio ajeno abierto en el navegador no
puede mandarlas sin un preflight de CORS que este servidor nunca contesta. Biblioteca estándar, sin dependencias.
La página y sus fuentes salen de `web/`, sin nada externo: la CSP no deja cargar ni ejecutar otra cosa.
"""
import json
import os
import re
import subprocess
import threading
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.resources import files
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import agente, clases, cola, core, notas, reel, wicker
from .core import BakerError

PUERTO = 8093  # registrado en 48.SkillShot/PORTS.md
MAX_CUERPO = 64_000
RENGLONES = 40  # de cada log y de errores.jsonl
LOGS = ("cola", "analizar", "panel")  # los de job.ps1 que tocan la cola; ahí también hay pruebas viejas
WEB = files("bakers").joinpath("web")
TIPOS = {".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2",
         ".svg": "image/svg+xml", ".txt": "text/plain"}
def _csp(agentes: dict[str, str]) -> str:
    """Solo deja conectar al panel mismo y a los agentes de las otras máquinas (el navegador les habla directo)."""
    conectar = " ".join(["'self'", *sorted(set(agentes.values()))])
    return ("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; "
            f"connect-src {conectar}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


CSP = _csp({})


def _estaticos() -> dict[str, object]:
    """Lista blanca de `web/` (ruta relativa con `/` -> archivo): una petición solo puede pedir lo que está aquí."""
    def recorrer(d, pre=""):
        for x in d.iterdir():
            if x.is_dir():
                yield from recorrer(x, f"{pre}{x.name}/")
            elif Path(x.name).suffix in TIPOS:
                yield f"{pre}{x.name}", x
    return dict(recorrer(WEB))


def guardar_texto(texto: str, bandeja: Path, pista: str | None = None) -> Path:
    """Una nota por texto en `bandeja`, sin tocar una coma: ningún modelo lo lee. El nombre sale de la fecha y las
    primeras palabras; el frontmatter solo dice de dónde vino, para repartirlo después (AyP, AduSI, IDEAS)."""
    if not texto.strip():
        raise BakerError("Texto vacío")
    bandeja.mkdir(parents=True, exist_ok=True)
    ahora = cola._ahora()
    palabras = " ".join(re.findall(r"\w+", texto)[:6])
    base = f"{ahora:%Y-%m-%d-%H%M}-{reel._slug(palabras) or 'texto'}"
    nota, n = bandeja / f"{base}.md", 2
    while nota.exists():  # dos textos en el mismo minuto que empiezan igual
        nota, n = bandeja / f"{base}-{n}.md", n + 1
    fm = ["tipo: bandeja", "estado: semilla", f"fecha: {ahora:%Y-%m-%dT%H:%M}", "origen: panel de Bakery"]
    if pista:
        fm.append(f"pista: {json.dumps(pista, ensure_ascii=False)}")
    cuerpo = texto.replace("\r\n", "\n").strip("\n")  # solo los renglones vacíos de las orillas
    nota.write_text("---\n" + "\n".join(fm) + "\n---\n" + cuerpo + "\n", "utf-8", newline="\n")
    return nota


def _cola_de(ruta: Path, n: int = RENGLONES) -> list[str]:
    if not ruta.is_file():
        return []
    with ruta.open(encoding="utf-8", errors="replace") as f:
        return [x.rstrip() for x in deque(f, n)]


def datos(logs: Path | None = None) -> dict:
    """Todo lo que muestra el panel. La marcha puede faltar si llama-swap no responde."""
    try:
        marcha = core.estado()["marcha"]
    except BakerError as err:
        marcha = f"sin respuesta: {str(err)[-120:]}"
    items = [{"clave": k, **{c: i.get(c) for c in ("url", "estado", "seccion", "etiqueta", "intentos",
                                                     "intentos_analisis", "error", "clase",
                                                     "enviado", "descargado", "procesado")},
              "nota": Path(i["nota"]).name if i.get("nota") else None}
             for k, i in cola._leer()["items"].items()]
    errores = []
    for x in _cola_de(cola.ERRORES):
        try:
            errores.append(json.loads(x))
        except json.JSONDecodeError:
            continue
    return {"resumen": cola.estado(), "tope": cola.TOPE, "marcha": marcha, "libre_gb": round(cola._libre_gb()),
            "min_libre": cola.MIN_LIBRE, "items": items, "errores": errores[::-1],
            "logs": {n: _cola_de(logs / f"{n}.log") for n in LOGS if (logs / f"{n}.log").is_file()} if logs else {}}


PUENTE = Path(__file__).with_name("doll_puente.py")
_PREGUNTA = threading.Lock()  # un `bake` a la vez: en paralelo, el servidor corre los dos y uno se pierde


FLOPPY = re.compile(r"\w[\w.-]*")  # el mismo nombre válido que en Doll; vacío es el montado


def doll(python: str, modo: str, *args: str | int) -> dict:
    """Corre el puente con el Python de Doll. `buscar` tarda lo que indexar las notas nuevas y, por sentido, lo que
    tarde embeber sus fragmentos (unos 0.4 s cada uno en CPU); `preguntar`, lo que tarde el Baker `doll` (con la
    marcha `media` o un juego abierto, hasta un par de minutos)."""
    try:
        # -X utf8: con -I no valen las variables PYTHON*, y en Windows stderr saldría en cp1252
        p = subprocess.run([python, "-I", "-X", "utf8", str(PUENTE), modo, *map(str, args)], capture_output=True,
                           text=True, encoding="utf-8", errors="replace", timeout=60 if modo == "floppies" else 300)
    except (OSError, subprocess.TimeoutExpired) as err:
        raise BakerError(f"Doll no respondió: {err}") from None
    if p.returncode:
        raise BakerError(f"Doll falló: {(p.stderr or p.stdout).strip()[-300:]}")
    return json.loads(p.stdout)


def _con_notas(fragmentos: list[dict], carpeta: notas.Carpeta | None) -> list[dict]:
    """Agrupa los fragmentos por nota, en el orden de Doll (el de la mejor), con los datos de la nota del explorador.
    Por ruta y no por nombre: en un floppy como `boveda`, dos carpetas pueden tener notas con el mismo nombre. Solo
    se abre en el visor lo que está en la inspo; lo demás (otra nota de la bóveda, un PDF) se lee en sus fragmentos."""
    por_nota: dict[str, dict] = {}
    todas = carpeta.notas() if carpeta else {}
    for f in fragmentos:
        ruta = f["ruta"]
        if ruta not in por_nota:
            nombre = Path(ruta).name
            n = todas.get(nombre)
            por_nota[ruta] = {**(n.meta if n else {"nombre": nombre, "titulo": nombre.removesuffix(".md"), "grupos": ["otros"]}),
                              "ruta": ruta, "fuente": "inspo", "abrible": bool(n), "fragmentos": []}
        # Texto plano, sin el encabezado de la sección (ya va en `encabezado`) ni la sintaxis de tablas y enlaces
        texto = notas.legible(re.sub(r"\A#+ [^\n]*\n", "", f["texto"]))
        por_nota[ruta]["fragmentos"].append({**{k: f[k] for k in ("encabezado", "linea_ini", "linea_fin")}, "texto": texto})
    return list(por_nota.values())


def _clases(carpeta: notas.Carpeta) -> list[dict]:
    """Las clases que se le pueden poner a una nota, con los grupos de su destino. `ruido` no deja nota: fuera."""
    return [{"id": k, "nombre": v["nombre"], "grupos": notas.grupos_de(notas.ENLACE.findall(v["destino"]))}
            for k, v in clases.cargar(carpeta.ruta).items() if k != clases.RUIDO]


def cambiar_clase(carpeta: notas.Carpeta, cuerpo: dict) -> dict:
    """Clase y grupos de una nota, elegidos a mano; con `rehacer`, además vuelve a la cola (`cola.anotar_clase`)."""
    nombre, clase, grupos = cuerpo.get("nombre"), cuerpo.get("clase"), cuerpo.get("grupos")
    n = carpeta.nota(nombre) if isinstance(nombre, str) else None  # solo por nombre exacto del índice: nada de rutas
    if not n:
        raise BakerError("no existe esa nota")
    if not isinstance(grupos, list) or not all(g in notas.GRUPOS for g in grupos):
        raise BakerError(f"grupos: lista con {', '.join(notas.GRUPOS)}")
    tabla = clases.cargar(carpeta.ruta)
    valida = isinstance(clase, str) and clase in tabla and clase != clases.RUIDO
    if not valida and (clase is None or clase != n["clase"]):  # `revisar` se puede quedar, no poner
        raise BakerError(f"clase desconocida: {clase!r}")
    rehacer = cuerpo.get("rehacer") is True
    if rehacer and not (valida and n["url"]):
        raise BakerError("para rehacer la nota hace falta una clase de la lista y el enlace de su fuente")
    destino = clases.cambiar(carpeta.ruta / nombre, clase, set(grupos), tabla)
    vio = " ".join(str(cuerpo.get("vio") or "").split())[:500]
    return {"destino": destino, "cola": cola.anotar_clase(nombre, n["url"], clase, destino, rehacer, vio)}


def _estados_cola() -> dict[str, str]:
    """Nombre de la nota -> estado de su pieza en la cola (analizado, usado...)."""
    return {Path(i["nota"]).name: i["estado"] for i in cola._leer()["items"].values() if i.get("nota")}


class _Panel(BaseHTTPRequestHandler):
    logs: Path | None = None
    bandeja: Path | None = None
    usuarios: set[str] = set()
    carpetas: dict[str, notas.Carpeta] = {}  # "inspo" y "bandeja", las que se hayan dado al arrancar
    web: dict[str, object] = {}
    doll: str | None = None  # Python del entorno de Doll
    maquina: agente.Config = agente.Config("")  # esta máquina; sus `agentes` son las demás
    csp: str = CSP

    def _permitido(self) -> bool:
        quien = self.headers.get("Tailscale-User-Login")
        if not quien or (self.usuarios and quien not in self.usuarios):
            self._responder(403, {"error": "solo desde el tailnet"})
            return False
        return True

    def _responder(self, codigo: int, cuerpo: dict | str | bytes, tipo: str = "application/json",
                   cache: str = "no-store") -> None:
        if isinstance(cuerpo, dict):
            cuerpo = json.dumps(cuerpo, ensure_ascii=False)
        datos_ = cuerpo.encode() if isinstance(cuerpo, str) else cuerpo
        self.send_response(codigo)
        self.send_header("Content-Type", tipo if tipo.startswith("font/") else f"{tipo}; charset=utf-8")
        self.send_header("Content-Length", str(len(datos_)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")  # un enlace a Instagram no se lleva la URL del panel
        self.send_header("Content-Security-Policy", self.csp)
        self.end_headers()
        self.wfile.write(datos_)

    def _archivo(self, nombre: str) -> None:
        if not (x := self.web.get(nombre)):
            return self._responder(404, {"error": "no existe"})
        # Las fuentes no cambian; el resto se revalida en cada carga para que un `git pull` se vea de inmediato
        cache = "public, max-age=604800, immutable" if nombre.startswith("fuentes/") else "no-cache"
        self._responder(200, x.read_bytes(), TIPOS[Path(nombre).suffix], cache)

    def _carpeta(self, q: dict) -> notas.Carpeta | None:
        fuente = q.get("fuente", ["inspo"])[0]
        if not (c := self.carpetas.get(fuente)):
            self._responder(404, {"error": f"sin carpeta de notas para «{fuente}» (`--notas`, `--bandeja`)"})
        return c

    def _floppy(self, nombre: str | None) -> str | None:
        """El nombre tal cual, "" para el montado, o None tras responder 400."""
        if nombre and not FLOPPY.fullmatch(nombre):
            self._responder(400, {"error": f"nombre de floppy inválido: {nombre!r}"})
            return None
        return nombre or ""

    def do_GET(self) -> None:
        if not self._permitido():
            return
        url = urlsplit(self.path)
        q = parse_qs(url.query)
        uno = lambda k: (q.get(k, [""])[0].strip() or None)  # noqa: E731
        if url.path == "/":
            self._archivo("index.html")
        elif url.path.startswith("/web/"):
            self._archivo(url.path.removeprefix("/web/"))
        elif url.path == "/api/estado":
            self._responder(200, datos(self.logs))
        elif url.path == "/api/notas":
            if c := self._carpeta(q):
                res = notas.buscar(c, uno("q") or "", uno("grupo"), uno("clase"), uno("mes"), _estados_cola())
                self._responder(200, {**res, "fuentes": list(self.carpetas)})
        elif url.path == "/api/nota":
            if c := self._carpeta(q):
                n = c.nota(uno("nombre") or "")
                if n:
                    n["estado"] = _estados_cola().get(n["nombre"])
                self._responder(200 if n else 404, n or {"error": "no existe esa nota"})
        elif url.path == "/api/clases":
            if c := self._carpeta({}):
                try:
                    self._responder(200, {"clases": _clases(c)})
                except BakerError as err:
                    self._responder(404, {"error": str(err)})
        elif url.path == "/api/maquinas":  # la propia por el panel; las demás, por su agente
            self._responder(200, {"local": self.maquina.nombre, "agentes": self.maquina.agentes})
        elif url.path == agente.EN_VIVO:  # el navegador ya es del mismo origen: sin CORS
            agente.servir_eventos(self, self.maquina, q, [])
        elif url.path in agente.RUTAS:
            self._responder(*agente.atender(self.maquina, "GET", url.path, q))
        elif url.path in ("/api/wicker/estado", "/api/wicker/uso", "/api/wicker/entregas"):
            self._responder(*wicker.pedir("GET", url.path.removeprefix("/api/wicker")))
        elif url.path in ("/api/doll", "/api/doll/floppies"):
            if not self.doll:
                return self._responder(404, {"error": "el panel arrancó sin Doll (`--doll`)"})
            if url.path == "/api/doll/floppies":
                try:
                    return self._responder(200, doll(self.doll, "floppies"))
                except BakerError as err:
                    return self._responder(502, {"error": str(err)})
            if not (consulta := uno("q")):
                return self._responder(400, {"error": "falta la consulta"})
            if (floppy := self._floppy(uno("floppy"))) is None:
                return
            try:
                res = doll(self.doll, "buscar", floppy, consulta[:500], 30)
            except BakerError as err:
                return self._responder(502, {"error": str(err)})
            self._responder(200, {"floppy": res["floppy"], "como": res["como"],
                                  "notas": _con_notas(res["fragmentos"], self.carpetas.get("inspo"))})
        else:
            self._responder(404, {"error": "no existe"})

    def do_POST(self) -> None:
        if not self._permitido():
            return
        largo = int(self.headers.get("Content-Length") or 0)
        if not 0 < largo <= MAX_CUERPO:
            self.close_connection = True  # el cuerpo se queda sin leer: la conexión no sirve para otra petición
            return self._responder(400, {"error": "JSON de hasta 64 KB"})
        crudo = self.rfile.read(largo)  # aun si se rechaza: sin leerlo, Windows corta la conexión antes de responder
        if self.headers.get_content_type() != "application/json":
            return self._responder(400, {"error": "solo JSON"})
        try:
            cuerpo = json.loads(crudo)
            if self.path == "/api/agregar":
                texto, pista = str(cuerpo.get("texto") or ""), (cuerpo.get("seccion") or "").strip() or None
                if re.search(r"https?://", texto):
                    res = cola.agregar_texto(texto, pista)
                elif not self.bandeja:
                    return self._responder(400, {"error": "Sin enlaces y sin bandeja (`--bandeja`) para el texto"})
                else:
                    res = {"bandeja": guardar_texto(texto, self.bandeja, pista).name}
            elif self.path == "/api/reintentar":
                tipo = cuerpo.get("tipo") or None
                if tipo not in (None, "enlace", "bloqueo", "analisis"):
                    return self._responder(400, {"error": f"tipo desconocido: {tipo}"})
                res = cola.reintentar(tipo)
            elif self.path == "/api/pausa":
                if cuerpo.get("tarea") not in cola.TAREAS or not isinstance(cuerpo.get("pausar"), bool):
                    return self._responder(400, {"error": f"tarea ({' o '.join(cola.TAREAS)}) y pausar (true o false)"})
                res = cola.pausar(cuerpo["tarea"], cuerpo["pausar"])
            elif self.path == "/api/nota/clase":
                if not (c := self._carpeta({})):
                    return
                if not isinstance(cuerpo, dict):
                    return self._responder(400, {"error": "JSON inválido (un objeto)"})
                try:
                    res = cambiar_clase(c, cuerpo)
                except BakerError as err:
                    return self._responder(400, {"error": str(err)})
            elif self.path.startswith("/api/wicker/"):  # crear (la llave sale una vez), cambiar, revocar, entregar, cancelar
                if not isinstance(cuerpo, dict):
                    return self._responder(400, {"error": "JSON inválido (un objeto)"})
                return self._responder(*wicker.accion(self.path.removeprefix("/api/wicker/"), cuerpo))
            elif self.path in agente.RUTAS:
                if not isinstance(cuerpo, dict):
                    return self._responder(400, {"error": "JSON inválido (un objeto)"})
                return self._responder(*agente.atender(self.maquina, "POST", self.path, {}, cuerpo))
            elif self.path == "/api/doll/preguntar":  # POST: gasta GPU, un sitio ajeno no debe poder dispararlo
                if not self.doll:
                    return self._responder(404, {"error": "el panel arrancó sin Doll (`--doll`)"})
                consulta = str(cuerpo.get("q") or "").strip()[:500]
                if not consulta:
                    return self._responder(400, {"error": "falta la pregunta"})
                if (floppy := self._floppy(str(cuerpo.get("floppy") or "").strip() or None)) is None:
                    return
                if not _PREGUNTA.acquire(blocking=False):
                    return self._responder(409, {"error": "ya hay una pregunta en el horno; espera a que salga"})
                try:
                    r = doll(self.doll, "preguntar", floppy, consulta, 5)
                finally:
                    _PREGUNTA.release()
                carpeta = self.carpetas.get("inspo")
                todas = carpeta.notas() if carpeta else {}
                for c in r["citas"]:  # el visor solo abre notas de la inspo
                    c["abrible"] = Path(c["ruta"]).name in todas
                res = {**r, "notas": _con_notas(r.pop("fragmentos"), carpeta)}
            else:
                return self._responder(404, {"error": "no existe"})
        except (json.JSONDecodeError, UnicodeDecodeError, AttributeError):  # p. ej. un cuerpo en cp1252
            return self._responder(400, {"error": "JSON inválido (en UTF-8)"})
        except BakerError as err:
            return self._responder(500, {"error": str(err)})
        self._responder(200, res)

    def log_message(self, formato: str, *args) -> None:  # solo las acciones, no cada recarga del estado
        if self.command == "POST":
            super().log_message(formato, *args)


def configurar(logs: str | None = None, bandeja: str | None = None, inspo: str | None = None,
               doll_python: str | None = None) -> None:
    _Panel.doll = doll_python
    _Panel.logs = Path(logs).expanduser() if logs else None
    _Panel.bandeja = Path(bandeja).expanduser() if bandeja else None
    _Panel.carpetas = {f: notas.Carpeta(Path(r).expanduser(), f) for f, r in (("inspo", inspo), ("bandeja", bandeja)) if r}
    _Panel.web = _estaticos()
    _Panel.maquina = agente.cargar()
    _Panel.csp = _csp(_Panel.maquina.agentes)
    agente.muestrear()  # las gráficas de la hoja "Máquinas" ya traen historia al abrirla


class _Servidor(ThreadingHTTPServer):
    # En Windows, SO_REUSEADDR deja que un segundo panel haga bind al mismo puerto sin error y el
    # viejo (huérfano, con código anterior) se queda con las conexiones: mejor que el nuevo falle
    allow_reuse_address = os.name != "nt"


def servir(puerto: int = PUERTO, logs: str | None = None, bandeja: str | None = None, inspo: str | None = None,
           doll_python: str | None = None) -> None:
    configurar(logs, bandeja, inspo, doll_python)
    agente.vigilar(_Panel.maquina)  # los avisos de los procesos de esta máquina (las demás los dan sus agentes)
    # Leer y plegar ~450 notas tarda unos segundos: se hace al arrancar, no en la primera búsqueda
    threading.Thread(target=lambda: [c.notas() for c in _Panel.carpetas.values()], daemon=True).start()
    _Panel.usuarios = {u.strip() for u in os.environ.get("BAKERS_PANEL_USUARIOS", "").split(",") if u.strip()}
    with _Servidor(("127.0.0.1", puerto), _Panel) as s:
        print(f"[panel] http://127.0.0.1:{puerto} (publicar con `tailscale serve --bg --https={puerto} "
              f"http://127.0.0.1:{puerto}`)", flush=True)
        s.serve_forever()
