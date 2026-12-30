import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest

from bakers import panel, yutubify

YO = {"Tailscale-User-Login": "remi@example.com"}
HTTP = httpx.Client(verify=False)  # uno para todas: cada `httpx.get` suelto relee los certificados, y aquí no hay HTTPS


class _Falso(BaseHTTPRequestHandler):
    """Yutubify de mentiras: anota lo que recibe y contesta como él, con su propia lista de cuentas."""
    vistas: list = []

    def _atender(self):
        largo = int(self.headers.get("Content-Length") or 0)
        cuerpo = json.loads(self.rfile.read(largo)) if largo else None
        quien = self.headers.get("Tailscale-User-Login")
        self.vistas.append((self.command, self.path, quien, cuerpo))
        if quien != YO["Tailscale-User-Login"]:
            codigo, datos = 403, {"detail": "Solo desde el tailnet, con una cuenta de la lista."}
        elif self.path == "/api/listas/PLnada/leer":
            codigo, datos = 404, {"detail": "Esa lista no está en la biblioteca."}
        elif self.path == "/api/listas/PLmal/leer":
            codigo, datos = 422, {"detail": [{"loc": ["body"], "msg": "mal"}]}
        elif self.path.startswith("/api/cola/"):
            codigo, datos = 200, None
        else:
            codigo, datos = 200, {"ok": True}
        crudo = json.dumps(datos).encode()
        self.send_response(codigo)
        self.send_header("Content-Length", str(len(crudo)))
        self.end_headers()
        self.wfile.write(crudo)

    do_GET = do_POST = _atender

    def log_message(self, *_):
        pass


def _levantar(manejador):
    s = ThreadingHTTPServer(("127.0.0.1", 0), manejador)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f"http://127.0.0.1:{s.server_address[1]}"


@pytest.fixture
def falso(monkeypatch):
    _Falso.vistas = []
    s, url = _levantar(_Falso)
    monkeypatch.setenv("BAKERS_YUTUBIFY", url)
    yield _Falso.vistas
    s.shutdown()


@pytest.fixture
def url(falso, monkeypatch):
    monkeypatch.setattr(panel._Panel, "usuarios", set())
    s, url = _levantar(panel._Panel)
    yield url
    s.shutdown()


def test_el_panel_reenvia_quien_es_y_no_su_propio_permiso(url, falso):
    assert HTTP.get(f"{url}/api/yutubify", headers=YO).json() == {"ok": True}
    otra = HTTP.get(f"{url}/api/yutubify", headers={"Tailscale-User-Login": "otra@example.com"})

    assert (otra.status_code, otra.json()) == (403, {"error": "Solo desde el tailnet, con una cuenta de la lista."})
    assert [(m, r, q) for m, r, q, _ in falso] == [
        ("GET", "/api/listas", "remi@example.com"), ("GET", "/api/listas", "otra@example.com")]


def test_los_videos_de_una_lista_se_piden_por_su_id_y_nada_mas(url, falso):
    assert HTTP.get(f"{url}/api/yutubify/lista", params={"id": "PLx"}, headers=YO).status_code == 200
    for malo in ("", "../videos/x", "PLx/zip/video", "PLx?a=1"):
        assert HTTP.get(f"{url}/api/yutubify/lista", params={"id": malo}, headers=YO).status_code == 400, malo
    assert [(m, r) for m, r, *_ in falso] == [("GET", "/api/listas/PLx")]


def test_sin_tailnet_el_panel_no_le_pregunta_a_nadie(url, falso):
    assert HTTP.get(f"{url}/api/yutubify").status_code == 403
    assert HTTP.get(f"{url}/api/yutubify/lista?id=PLx").status_code == 403
    assert HTTP.post(f"{url}/api/yutubify/pausar", json={}).status_code == 403
    assert falso == []


def test_las_acciones_van_a_su_ruta_solo_con_los_campos_que_tocan(url, falso):
    for cual, cuerpo in [("agregar", {"enlace": "https://youtube.com/playlist?list=PLx", "calidad": 0, "otro": 1}),
                         ("descargar", {"lista": "PLx"}), ("leer", {"lista": "PLx"}), ("pausar", {}), ("reanudar", {})]:
        assert HTTP.post(f"{url}/api/yutubify/{cual}", headers=YO, json=cuerpo).status_code == 200, cual

    assert [(r, c) for _, r, _, c in falso] == [
        ("/api/listas", {"enlace": "https://youtube.com/playlist?list=PLx", "calidad": 0, "descargar": True}),
        ("/api/listas/PLx/descargar", {}), ("/api/listas/PLx/leer", {}), ("/api/cola/pausar", None), ("/api/cola/reanudar", None)]


@pytest.mark.parametrize("cual, cuerpo, codigo", [
    ("agregar", {"enlace": "", "calidad": 720}, 400), ("agregar", {"enlace": "x", "calidad": 999}, 400),
    ("agregar", {"enlace": "x"}, 400), ("agregar", {"enlace": "x", "calidad": False}, 400),
    ("agregar", {"enlace": ["x"], "calidad": 720}, 400), ("agregar", {"enlace": "x", "calidad": [720]}, 400),
    ("leer", {"lista": "../videos/x"}, 400), ("descargar", {"lista": "PLx/../../cola/pausar"}, 400), ("descargar", {}, 400),
    ("borrar", {"lista": "PLx"}, 404), ("agregar", ["x"], 400)])
def test_lo_mal_armado_no_sale_del_panel(url, falso, cual, cuerpo, codigo):
    assert HTTP.post(f"{url}/api/yutubify/{cual}", headers=YO, json=cuerpo).status_code == codigo
    assert falso == []


def test_los_errores_llegan_en_una_frase(falso, monkeypatch):
    quien = YO["Tailscale-User-Login"]
    assert yutubify.accion("leer", {"lista": "PLnada"}, quien) == (404, {"error": "Esa lista no está en la biblioteca."})
    assert yutubify.accion("leer", {"lista": "PLmal"}, quien) == (422, {"error": "Yutubify respondió 422"})
    monkeypatch.setenv("BAKERS_YUTUBIFY", "http://127.0.0.1:9")  # nadie escucha ahí
    codigo, cuerpo = yutubify.pedir("GET", "/api/listas", quien, espera=1)
    assert codigo == 502 and cuerpo["error"].startswith("Yutubify no responde")
