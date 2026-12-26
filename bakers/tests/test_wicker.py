import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from bakers import wicker

SECRETO = "s" * 32


class _Falso(BaseHTTPRequestHandler):
    """Wicker.Admin de mentiras: anota lo que recibe y contesta como Wicker."""
    vistas: list = []

    def _atender(self):
        largo = int(self.headers.get("Content-Length") or 0)
        cuerpo = json.loads(self.rfile.read(largo)) if largo else None
        self.vistas.append((self.command, self.path, self.headers.get("Authorization"), cuerpo))
        if self.headers.get("Authorization") != f"Bearer {SECRETO}":
            codigo, datos = 401, {"error": {"message": "llave de administración", "type": "wicker"}}
        elif self.path == "/clientes/nadie":
            codigo, datos = 404, {"error": {"message": "no existe el cliente nadie", "type": "wicker"}}
        else:
            codigo, datos = 200, {"ok": True}
        crudo = json.dumps(datos).encode()
        self.send_response(codigo)
        self.send_header("Content-Length", str(len(crudo)))
        self.end_headers()
        self.wfile.write(crudo)

    do_GET = do_POST = do_PATCH = do_DELETE = _atender

    def log_message(self, *_):
        pass


@pytest.fixture
def falso(monkeypatch):
    _Falso.vistas = []
    s = ThreadingHTTPServer(("127.0.0.1", 0), _Falso)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    monkeypatch.setenv("BAKERS_WICKER_ADMIN", f"http://127.0.0.1:{s.server_address[1]}")
    monkeypatch.setenv("BAKERS_WICKER_ADMIN_LLAVE", SECRETO)
    yield _Falso.vistas
    s.shutdown()


def test_sin_secreto_no_llama_a_nadie(falso, monkeypatch):
    monkeypatch.delenv("BAKERS_WICKER_ADMIN_LLAVE")
    assert wicker.pedir("GET", "/estado")[0] == 404
    assert falso == []


def test_manda_el_secreto_y_traduce_los_errores(falso, monkeypatch):
    assert wicker.pedir("GET", "/estado") == (200, {"ok": True})
    assert falso[0][2] == f"Bearer {SECRETO}"
    assert wicker.accion("revocar", {"nombre": "nadie"}) == (404, {"error": "no existe el cliente nadie"})
    monkeypatch.setenv("BAKERS_WICKER_ADMIN_LLAVE", "otra")
    assert wicker.pedir("GET", "/uso") == (401, {"error": "llave de administración"})


def test_acciones_van_a_su_ruta_solo_con_los_campos_que_tocan(falso):
    assert wicker.accion("crear", {"nombre": "nuevo", "nivel": "bajo", "sha256": "x" * 64})[0] == 200
    assert wicker.accion("cambiar", {"nombre": "nuevo", "fichas_dia": None, "nombre_nuevo": "z"})[0] == 200
    assert wicker.accion("revocar", {"nombre": "nuevo"})[0] == 200
    assert [(m, r, c) for m, r, _, c in falso] == [
        ("POST", "/clientes", {"nombre": "nuevo", "nivel": "bajo", "por_minuto": None, "fichas_dia": None, "floppy": None}),
        ("PATCH", "/clientes/nuevo", {"fichas_dia": None}),
        ("DELETE", "/clientes/nuevo", None),
    ]


def test_el_floppy_llega_a_wicker_y_nunca_se_pierde_en_silencio(falso):
    """Tirarlo dejaría una llave de chat libre donde se pidió una atada a una colección."""
    assert wicker.accion("crear", {"nombre": "docs", "nivel": "bajo", "floppy": "docs-iro"})[0] == 200
    assert wicker.accion("cambiar", {"nombre": "docs", "floppy": "otro"})[0] == 200
    assert wicker.accion("cambiar", {"nombre": "docs", "floppy": None})[0] == 200  # null lo quita
    assert wicker.accion("cambiar", {"nombre": "docs", "nivel": "alto"})[0] == 200  # sin la clave, se queda como está
    assert wicker.accion("entregar", {"nombre": "docs", "nivel": "bajo", "correo": "a@b.test", "floppy": "docs-iro"})[0] == 200
    assert [c.get("floppy", "sin clave") for _, _, _, c in falso] == ["docs-iro", "otro", None, "sin clave", "docs-iro"]


def test_entregar_manda_solo_lo_lleno_y_cancelar_va_a_su_ruta(falso):
    cuerpo = {"nombre": "nuevo", "nivel": "bajo", "por_minuto": None, "fichas_dia": 5, "correo": "a@b.test",
              "access_id": "", "access_secreto": None, "sha256": "x" * 64}
    assert wicker.accion("entregar", cuerpo)[0] == 200
    assert wicker.accion("cancelar", {"nombre": "nuevo"})[0] == 200
    assert [(m, r, c) for m, r, _, c in falso] == [
        ("POST", "/entregas", {"nombre": "nuevo", "nivel": "bajo", "fichas_dia": 5, "correo": "a@b.test"}),
        ("DELETE", "/entregas/nuevo", None),
    ]


def test_un_nombre_raro_no_llega_a_la_ruta(falso):
    for raro in ("../estado", "a/b", "Mayus", "", None, "x" * 41, "a?b=1"):
        assert wicker.accion("revocar", {"nombre": raro})[0] == 400
    assert wicker.accion("borrar_todo", {"nombre": "a"})[0] == 404
    assert falso == []


def test_wicker_apagado_da_502(monkeypatch):
    monkeypatch.setenv("BAKERS_WICKER_ADMIN", "http://127.0.0.1:9")
    monkeypatch.setenv("BAKERS_WICKER_ADMIN_LLAVE", SECRETO)
    codigo, datos = wicker.pedir("GET", "/estado")
    assert codigo == 502 and datos["error"].startswith("Wicker no responde")
