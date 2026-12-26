"""Puente del panel a la administración de Wicker (`63.Wicker`, módulo `Wicker.Admin`), para la hoja "Wicker".

El navegador solo habla con el panel; el panel habla con Wicker por el loopback de Pixilate con el secreto
`BAKERS_WICKER_ADMIN_LLAVE`, que nunca llega al navegador. Sin esa variable, la hoja dice que falta configurarla.
`BAKERS_WICKER_ADMIN` cambia la URL. La llave de un cliente nuevo pasa por aquí una sola vez, sin anotarse.

Una entrega (`entregar`) aparta el cliente para un correo: la llave no pasa por el panel, la ve esa persona una vez
en la página de entrega de Wicker tras iniciar sesión en Access. El token de servicio de Access, si va, se queda en
Wicker solo hasta esa visita.
"""
import json
import os
import re
from urllib import error, request

# 127.0.0.1 y no localhost: en Pixilate `localhost` resuelve a ::1 y el WSL solo reenvía IPv4
URL = "http://127.0.0.1:8066"
NOMBRE = re.compile(r"[a-z0-9][a-z0-9_-]{0,39}")  # el mismo que en Wicker: va en la ruta
CAMBIABLES = ("nivel", "por_minuto", "fichas_dia", "floppy")
ENTREGA = ("correo", "access_id", "access_secreto")
_ABRIR = request.build_opener(request.ProxyHandler({})).open  # un HTTP_PROXY del sistema no debe ver el secreto


def pedir(metodo: str, ruta: str, cuerpo: dict | None = None) -> tuple[int, dict]:
    """(código, JSON) de Wicker, con el error en la forma del panel: `{"error": "..."}`."""
    llave = os.environ.get("BAKERS_WICKER_ADMIN_LLAVE")
    if not llave:
        return 404, {"error": "el panel arrancó sin BAKERS_WICKER_ADMIN_LLAVE"}
    url = os.environ.get("BAKERS_WICKER_ADMIN", URL).rstrip("/") + ruta
    datos = None if cuerpo is None else json.dumps(cuerpo).encode()
    peticion = request.Request(url, data=datos, method=metodo,
                               headers={"Authorization": f"Bearer {llave}", "Content-Type": "application/json"})
    try:
        with _ABRIR(peticion, timeout=10) as r:
            return r.status, json.loads(r.read())
    except error.HTTPError as err:
        try:
            mensaje = json.loads(err.read())["error"]["message"]
        except (ValueError, KeyError, TypeError):
            mensaje = f"Wicker respondió {err.code}"
        return err.code, {"error": mensaje}
    except (OSError, ValueError) as err:  # URLError es OSError; ValueError, un JSON roto
        return 502, {"error": f"Wicker no responde: {err}"}


def accion(cual: str, cuerpo: dict) -> tuple[int, dict]:
    """`crear`, `cambiar` o `revocar` un cliente, o `entregar` y `cancelar` una entrega; Wicker valida el resto."""
    nombre = cuerpo.get("nombre")
    if not isinstance(nombre, str) or not NOMBRE.fullmatch(nombre):
        return 400, {"error": "nombre: minúsculas, cifras, - y _, hasta 40"}
    if cual == "crear":
        return pedir("POST", "/clientes", {k: cuerpo.get(k) for k in ("nombre", *CAMBIABLES)})
    if cual == "cambiar":
        return pedir("PATCH", f"/clientes/{nombre}", {k: cuerpo[k] for k in CAMBIABLES if k in cuerpo})
    if cual == "revocar":
        return pedir("DELETE", f"/clientes/{nombre}")
    if cual == "entregar":
        campos = ("nombre", *CAMBIABLES, *ENTREGA)
        return pedir("POST", "/entregas", {k: v for k in campos if (v := cuerpo.get(k)) not in (None, "")})
    if cual == "cancelar":
        return pedir("DELETE", f"/entregas/{nombre}")
    return 404, {"error": "no existe"}
