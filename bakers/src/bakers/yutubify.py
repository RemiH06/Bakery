"""Puente del panel a Yutubify (`23.Yutubify`), para la subpestaña "Videos" de la hoja "Cola": las listas de YouTube, o
de canciones de Spotify, que se descargan para verlas o escucharlas, no para analizarlas.

Yutubify corre en la máquina del panel, se publica aparte en el tailnet y de ahí salen los videos y los audios; por
aquí solo pasan las listas y la cola. Se le reenvía quién está en el panel (`Tailscale-User-Login`), así que decide con su propia lista
de cuentas: el panel no tiene más permiso que la persona. `BAKERS_YUTUBIFY` cambia la URL.
"""
import json
import os
import re
from urllib import error, request

URL = "http://127.0.0.1:8023"
LISTA = re.compile(r"[\w-]{2,64}", re.ASCII)  # el mismo que en Yutubify: va en la ruta
CALIDADES = (0, 480, 720, 1080, 4320)  # 0 es solo el audio, y 4320, la mejor que haya
ESPERA = 90  # segundos: leer una lista de cientos de videos tarda
_ABRIR = request.build_opener(request.ProxyHandler({})).open


def pedir(metodo: str, ruta: str, quien: str, cuerpo: dict | None = None, espera: float = 10) -> tuple[int, dict]:
    """(código, JSON) de Yutubify, con el error en la forma del panel: `{"error": "..."}`."""
    peticion = request.Request(os.environ.get("BAKERS_YUTUBIFY", URL).rstrip("/") + ruta, method=metodo,
                               data=None if cuerpo is None else json.dumps(cuerpo).encode(),
                               headers={"Tailscale-User-Login": quien, "Content-Type": "application/json"})
    try:
        with _ABRIR(peticion, timeout=espera) as r:
            return r.status, json.loads(r.read()) or {}  # las acciones sin respuesta mandan `null`
    except error.HTTPError as err:
        try:
            detalle = json.loads(err.read())["detail"]
        except (ValueError, KeyError, TypeError):
            detalle = None
        # Si la petición está mal armada, FastAPI manda una lista en vez de un texto
        return err.code, {"error": detalle if isinstance(detalle, str) else f"Yutubify respondió {err.code}"}
    except (OSError, ValueError) as err:  # URLError es OSError; ValueError, un JSON roto
        return 502, {"error": f"Yutubify no responde: {err}"}


def lista(cual: str | None, quien: str) -> tuple[int, dict]:
    """Una lista con sus videos: cuáles ya están guardados, en video y en audio."""
    if not cual or not LISTA.fullmatch(cual):
        return 400, {"error": "falta la lista"}
    return pedir("GET", f"/api/listas/{cual}", quien)


def accion(cual: str, cuerpo: dict, quien: str) -> tuple[int, dict]:
    """`agregar` una lista (y descargarla), `descargar` lo que le falta, `leer` si hay nuevos, `pausar` o `reanudar`."""
    if cual in ("pausar", "reanudar"):
        return pedir("POST", f"/api/cola/{cual}", quien)
    if cual == "agregar":
        enlace, calidad = cuerpo.get("enlace"), cuerpo.get("calidad")
        if not isinstance(enlace, str) or not enlace.strip() or type(calidad) is not int or calidad not in CALIDADES:
            return 400, {"error": f"enlace de la lista y calidad ({', '.join(map(str, CALIDADES))})"}
        return pedir("POST", "/api/listas", quien, {"enlace": enlace, "calidad": calidad, "descargar": True}, ESPERA)
    if cual in ("descargar", "leer"):
        id_ = cuerpo.get("lista")
        if not isinstance(id_, str) or not LISTA.fullmatch(id_):
            return 400, {"error": "falta la lista"}
        return pedir("POST", f"/api/listas/{id_}/{cual}", quien, {}, ESPERA)
    return 404, {"error": "no existe"}
