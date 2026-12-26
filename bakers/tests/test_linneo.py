"""El puente a LinNeo contra uno falso: conteos, especies, ficha y fotos, y que no sirva de proxy a otro lado."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote, urlsplit

import httpx
import pytest

from bakers import agente, linneo, panel

YO = {"Tailscale-User-Login": "remi@example.com"}
COMMONS = "https://upload.wikimedia.org/wikipedia/commons/"
FOTO = "a/ab/Pan_troglodytes_(1).jpg"
FICHA = {
    "key": 7, "name": "Danaus plexippus", "authorship": "(Linnaeus, 1758)",
    "common_names": ["Monarch", "Monarca", "monarca", "Mariposa\ufffd"], "common_names_languages": ["en", "es", "es", "es"],
    "lineage": [{"rank": "order", "name": "Lepidoptera"}, {"rank": "family", "name": "Nymphalidae"}],
    "conservation_overall_code": "LC", "distribution": [{"country": "MX"}, {"country": "MX"}, {"country": "US"}],
    "descriptions": [{"lang": "en", "text": "A butterfly."}, {"lang": "es", "text": "Una\u200b  mariposa , migratoria .", "source": "wikipedia"}],
    "media": [{"type": "image", "url": "https://otro.ejemplo/x.jpg"}, {"type": "image", "url": COMMONS + "a/ab/Pan_troglodytes_%281%29.jpg"}],
}


class _LinNeo(BaseHTTPRequestHandler):
    pedidas: list[str] = []
    frenos = 0  # cuántas fotos redirige antes de darlas, como cuando Wikimedia contesta 429

    def log_message(self, *_):
        pass

    def do_GET(self):
        ruta = urlsplit(self.path).path
        self.pedidas.append(self.path)
        if ruta.startswith("/img/"):
            if type(self).frenos:
                type(self).frenos -= 1
                self.send_response(302)
                self.send_header("Location", f"http://127.0.0.1:{self.server.server_address[1]}/api/secreto")
                self.send_header("Content-Length", "0")
                return self.end_headers()
            return self.mandar(b"\xff\xd8foto", "text/html" if "pagina" in ruta else "image/jpeg")
        if ruta == "/api/taxon/44":
            aves = {"key": 212, "flags": {"species": 10, "images": 4, "descriptions": 3, "sounds": 2}}
            d = {"children": [aves, {"key": 587, "flags": {"species": 100, "images": 1, "descriptions": None, "sounds": None}}]}
        elif ruta.endswith("/infographic"):
            d = {"species_count": 5, "images_count": 2, "descriptions_count": 1, "sounds_count": 0}
        elif ruta == "/api/stats":
            d = {"total_species": 1234}
        elif ruta.startswith("/api/random/"):
            d = [{"key": 1, "name": "Danaus plexippus", "image": COMMONS + "a/ab/Pan_troglodytes_%281%29.jpg"},
                 {"key": 2, "name": "Aqu", "image": COMMONS + "a/ab/Boeing.jpg"},  # sin epíteto
                 {"key": 3, "name": "Pan paniscus", "image": "https://otro.ejemplo/a/ab/x.jpg"},
                 {"key": 4, "name": "Pan troglodytes", "image": None},
                 {"key": 5, "name": "Homo sapiens", "image": COMMONS + "a/ab/Mapa.svg"}]
        elif ruta == "/api/species/7":
            d = FICHA
        else:
            self.send_response(404)
            self.send_header("Content-Length", "0")
            return self.end_headers()
        self.mandar(json.dumps(d).encode(), "application/json")

    def mandar(self, datos, tipo):
        self.send_response(200)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(datos)))
        self.end_headers()
        self.wfile.write(datos)


def _servir(clase):
    s = agente.Servidor(("127.0.0.1", 0), clase)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f"http://127.0.0.1:{s.server_address[1]}"


@pytest.fixture
def falso(monkeypatch):
    s, url = _servir(_LinNeo)
    monkeypatch.setattr(_LinNeo, "pedidas", [])
    monkeypatch.setattr(_LinNeo, "frenos", 0)
    monkeypatch.setattr(linneo, "ESPERAS", (0, 0))
    monkeypatch.setattr(linneo, "_conteos", {"cuando": 0.0, "secciones": {}, "total": None})
    monkeypatch.setenv("BAKERS_LINNEO", url)
    yield _LinNeo
    s.shutdown()


@pytest.fixture
def url(falso, monkeypatch):
    monkeypatch.setattr(panel._Panel, "usuarios", set())
    monkeypatch.setattr(panel._Panel, "web", agente.estaticos(panel.WEB))
    monkeypatch.setattr(panel._Panel, "csp", agente.csp(()))
    s, u = _servir(panel._Panel)
    yield u
    s.shutdown()


def _uno(**q):
    return q.get


def _contadas() -> dict:
    limite = time.time() + 5
    while not (d := linneo.secciones())["listo"] and time.time() < limite:
        time.sleep(.02)
    return d


def test_conteos_por_seccion(falso):
    d = linneo.secciones()
    assert [s["id"] for s in d["secciones"]] == list(linneo.SECCIONES)
    d = _contadas()
    por = {s["id"]: s["conteos"] for s in d["secciones"]}
    assert d["total"] == 1234
    assert por["aviario"] == {"especies": 10, "fotos": 4, "descritas": 3, "sonidos": 2}
    assert por["insectario"]["especies"] == 10  # dos taxones, cada uno con su infografía
    # Los peces que Chordata trae como hijos salen de esa consulta; un hueco cuenta como cero
    assert por["acuario"]["especies"] == 100 + 5 * (len(linneo._PECES) - 1)
    antes = len(falso.pedidas)
    linneo.secciones()
    assert len(falso.pedidas) == antes  # guardados un día


def test_sin_linneo_la_lista_sigue(falso, monkeypatch):
    def caido(*_):
        raise linneo.BakerError("LinNeo no responde")

    monkeypatch.setattr(linneo, "pedir", caido)
    linneo.secciones()
    d = _contadas()
    assert d["listo"] and all(s["conteos"] is None for s in d["secciones"])
    assert linneo.atender("especies", _uno(s="aviario"))[0] == 502


def test_especies_con_foto_de_commons_y_nombre_completo(falso):
    codigo, d, _ = linneo.atender("especies", _uno(s="mariposario"))
    assert codigo == 200 and d == {"especies": [{"clave": 1, "nombre": "Danaus plexippus", "foto": FOTO}]}
    assert linneo.atender("especies", _uno(s="../stats"))[0] == 404


def test_ficha(falso):
    codigo, d, _ = linneo.atender("especie", _uno(clave="7"))
    assert codigo == 200
    assert (d["nombres"], d["familia"], d["orden"], d["paises"]) == (["monarca"], "Nymphalidae", "Lepidoptera", 2)
    assert (d["texto"], d["lengua"], d["fuente"], d["foto"]) == ("Una mariposa, migratoria.", "es", "wikipedia", FOTO)
    assert linneo.atender("especie", _uno(clave="7/../../stats"))[0] == 400
    assert linneo.atender("especie", _uno(clave="8"))[0] == 502


@pytest.mark.parametrize("ruta, ancho", [
    ("a/ab/../../../api/stats.jpg", "330"), ("a/cd/x.jpg", "330"), ("a/ab/x.svg", "330"), ("a/ab/x\r\nHost: y.jpg", "330"),
    ("https://otro.ejemplo/a/ab/x.jpg", "330"), ("a/ab/x.jpg", "331"), ("a/ab/x.jpg", "../330"), ("", "330"),
])
def test_solo_fotos_de_commons(falso, ruta, ancho):
    assert linneo.atender("foto", _uno(f=ruta, w=ancho))[0] == 400
    assert not falso.pedidas


def test_foto_frenada_se_vuelve_a_pedir_sin_seguir_la_redireccion(falso):
    falso.frenos = 2
    assert linneo.atender("foto", _uno(f=FOTO, w="330")) == (200, b"\xff\xd8foto", "image/jpeg")
    assert len(falso.pedidas) == 3 and not any("secreto" in p for p in falso.pedidas)
    assert unquote(falso.pedidas[0]) == "/img/commons/thumb/a/ab/Pan_troglodytes_(1).jpg/330px-Pan_troglodytes_(1).jpg"
    falso.frenos = 9
    assert linneo.atender("foto", _uno(f=FOTO, w="330"))[0] == 502
    falso.frenos = 0
    assert linneo.atender("foto", _uno(f="a/ab/pagina.jpg", w="330"))[0] == 502  # no es una imagen


def test_pagina_modelo_y_fotos_por_el_panel(url):
    assert httpx.get(f"{url}/web/linneo.html").status_code == 403
    r = httpx.get(f"{url}/web/linneo.html", headers=YO)
    assert r.status_code == 200 and "img-src 'self'" in r.headers["content-security-policy"]
    m = httpx.get(f"{url}/web/modelos/linneo.bin", headers=YO)
    assert m.headers["content-type"] == "application/octet-stream" and len(m.content) > 100_000
    otra = httpx.get(f"{url}/web/modelos/linneo.bin", headers={**YO, "If-None-Match": m.headers["etag"]})
    assert otra.status_code == 304 and not otra.content
    f = httpx.get(f"{url}/api/linneo/foto", params={"f": FOTO, "w": 500}, headers=YO)
    assert (f.status_code, f.headers["content-type"]) == (200, "image/jpeg") and "max-age" in f.headers["cache-control"]
    assert httpx.get(f"{url}/api/linneo/especies", params={"s": "aviario"}, headers=YO).headers["cache-control"] == "no-store"
    assert httpx.get(f"{url}/api/linneo/otra", headers=YO).status_code == 404


def test_secciones_iguales_en_el_panel_y_la_pagina():
    js = (panel.WEB / "js" / "ciudad" / "linneo.js").read_text("utf-8")
    vistas = js[js.index("const VISTAS"):js.index("const ESTADO")]
    assert all(f"\n  {s}: {{" in vistas for s in linneo.SECCIONES)
