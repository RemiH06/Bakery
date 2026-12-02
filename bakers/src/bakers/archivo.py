"""Copia en la Wayback Machine (Save Page Now) de los enlaces que citan las notas: artículos, repos y páginas que
pueden desaparecer. No es un respaldo: lo que se guarda ahí queda público. Por eso se salta lo que no debe salir
(enlaces de compartir, con token, de la red propia) y lo que no se puede capturar (las redes piden sesión).

El registro de lo ya capturado vive en `~/.bakers/archivo.jsonl`: cada enlace se manda una vez, y los que fallaron
se reintentan en la siguiente corrida, salvo que hayan fallado MUERTO veces seguidas con el mismo error: entonces la
página ya no existe o el sitio no deja capturarla, y no se vuelve a pedir.
"""
import ipaddress
import json
import re
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import httpx

from .core import BakerError

REGISTRO = Path.home() / ".bakers" / "archivo.jsonl"
SPN = "https://web.archive.org/save/"
ENTRE = 20        # segundos entre capturas: el límite anónimo es de unas cuantas por minuto
ESPERA = 120      # segundos por captura: Save Page Now carga la página completa antes de responder
MUERTO = 3        # fallas seguidas con el mismo error para dejar de pedirlo (un 404 de origen da 523 siempre)
# Redes (piden sesión o ya las baja la cola), lo que se comparte con enlace secreto y lo propio
_FUERA = ("instagram.com", "tiktok.com", "youtube.com", "youtu.be", "facebook.com", "fb.watch", "x.com",
          "twitter.com", "threads.net", "docs.google.com", "drive.google.com", "dropbox.com", "onedrive.live.com",
          "sharepoint.com", "wa.link", "wa.me", "t.me", "remlam.dev", "ts.net", "localhost", "web.archive.org",
          "archive.org")
_RASTREO = re.compile(r"^(utm_\w+|fbclid|gclid|igsh|igshid|si|usp|ref|ref_src)$", re.I)
_SECRETO = re.compile(r"token|key|sig|auth|code|pass|secret|session|share", re.I)
_ENLACE = re.compile(r"https?://[^\s)>\]\"'<`]+")


def limpiar(url: str) -> str | None:
    """El enlace sin parámetros de rastreo, o None si no se debe o no se puede archivar."""
    url = url.rstrip(".,;:!?")
    try:
        p = urlsplit(url)
        host = (p.hostname or "").lower()
    except ValueError:
        return None
    if not host or any(host == d or host.endswith(f".{d}") for d in _FUERA):
        return None
    try:
        ip = ipaddress.ip_address(host)
        if not ip.is_global:  # la red de casa o el tailnet
            return None
    except ValueError:
        pass
    params = parse_qsl(p.query, keep_blank_values=True)
    if any(_SECRETO.search(k) for k, _ in params):
        return None
    query = urlencode([(k, v) for k, v in params if not _RASTREO.match(k)])
    return urlunsplit((p.scheme, p.netloc, p.path, query, ""))


def enlaces(carpeta: str) -> list[str]:
    """Los enlaces archivables de las notas .md de la carpeta (con subcarpetas), sin repetir."""
    raiz = Path(carpeta).expanduser()
    if not raiz.is_dir():
        raise BakerError(f"No existe {raiz}")
    vistos = {}
    for nota in sorted(raiz.rglob("*.md")):
        for u in _ENLACE.findall(nota.read_text("utf-8", errors="replace")):
            if (limpio := limpiar(u)) and limpio not in vistos:
                vistos[limpio] = None
    return list(vistos)


def _registro() -> dict[str, list[dict]]:
    """Los intentos de cada enlace, del más viejo al último."""
    if not REGISTRO.is_file():
        return {}
    intentos = {}
    for linea in REGISTRO.read_text("utf-8").splitlines():
        if linea.strip():
            r = json.loads(linea)
            intentos.setdefault(r["url"], []).append(r)
    return intentos


def _muerto(intentos: list[dict]) -> bool:
    ultimos = intentos[-MUERTO:]
    return (len(ultimos) == MUERTO and all(r["estado"] == "fallido" for r in ultimos)
            and len({r.get("error") for r in ultimos}) == 1)


def _anotar(r: dict) -> None:
    REGISTRO.parent.mkdir(parents=True, exist_ok=True)
    with REGISTRO.open("a", encoding="utf-8") as f:
        f.write(json.dumps(r, ensure_ascii=False) + "\n")


def _capturar(url: str) -> str:
    """Pide la captura y regresa la dirección de la copia. Truena con el código si Save Page Now no la hizo."""
    with httpx.Client(timeout=ESPERA, headers={"User-Agent": "bakers-archivo"}) as c:
        r = c.get(SPN + url)
    if r.status_code == 429:
        raise BakerError("429: Save Page Now pide esperar")
    if r.status_code >= 400:
        raise BakerError(f"Save Page Now respondió {r.status_code}")
    copia = r.headers.get("Location") or r.headers.get("Content-Location") or ""
    return f"https://web.archive.org{copia}" if copia.startswith("/") else copia or str(r.url)


def archivar(urls: list[str] | None = None, carpeta: str | None = None, entre: float = ENTRE) -> dict:
    """Captura los enlaces dados y los de las notas de `carpeta` que no estén ya capturados. Con un 429 se detiene:
    lo que falta sale en la siguiente corrida."""
    pedidos = [x for x in map(limpiar, urls or []) if x]
    if carpeta:
        pedidos += [u for u in enlaces(carpeta) if u not in pedidos]
    registro = _registro()
    hechos = {u for u, rs in registro.items() if rs[-1]["estado"] == "hecho"}
    muertos = {u for u, rs in registro.items() if _muerto(rs)}
    faltan = [u for u in pedidos if u not in hechos | muertos]
    cuenta = {"capturados": 0, "fallidos": 0, "ya_estaban": sum(u in hechos for u in pedidos),
              "muertos": sum(u in muertos for u in pedidos), "pendientes": 0}
    for n, url in enumerate(faltan):
        if n:
            time.sleep(entre)
        ts = datetime.now().astimezone().isoformat(timespec="seconds")
        try:
            copia = _capturar(url)
        except (BakerError, httpx.HTTPError) as err:
            _anotar({"url": url, "ts": ts, "estado": "fallido", "error": str(err)[-200:]})
            print(f"[archivo] falló {url}: {err}", flush=True)
            if str(err).startswith("429"):
                cuenta["pendientes"] = len(faltan) - n
                break
            cuenta["fallidos"] += 1
            continue
        _anotar({"url": url, "ts": ts, "estado": "hecho", "copia": copia})
        print(f"[archivo] {url} -> {copia}", flush=True)
        cuenta["capturados"] += 1
    return cuenta
