"""El puente a Tabularium contra un MCP falso: sesión que se cae, búsqueda, artículo en transición, cambios por año, y que el
modelo del Archivo, la página y las áreas digan lo mismo."""
import gzip
import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from http.server import BaseHTTPRequestHandler

import httpx
import pytest

from bakers import agente, panel, tabularium

YO = {"Tailscale-User-Login": "remi@example.com"}
HOY = date.today().isoformat()


def _cita(doc="LFT", unidad="50", desde="2025-06-22", hasta=None):
    return {"documento": doc, "unidad": unidad, "vigente_desde": desde, "vigente_hasta": hasta, "jurisdiccion": "MX",
            "fuente_url": "https://ejemplo.gob.mx/LFT.doc", "texto": f"{doc}, art. {unidad}, vigente desde {desde}"}


ARTICULO = {"documento": "LFT", "nombre_documento": "Ley Federal del Trabajo", "unidad": "50", "tipo": "articulo", "jerarquia": "TITULO SEGUNDO > CAPITULO IV",
            "texto": "Artículo 50.- Las indemnizaciones", "notas": "", "cita": _cita(),
            "relacionadas": [{"relacion": "REMITE_A", "documento": "LFT", "unidad": "48"}]}
HUECO = {"sin_texto_vigente": True, "documento": "LFT", "unidad": "7", "explicacion": "LFT, 7: rige solo en parte.",
         "anterior": {"cita": _cita(unidad="7", hasta="2026-01-01"), "texto": "el de antes"}, "siguiente": None}
NOTA = {"decreto": "DOF-X", "titulo": "DECRETO por el que se reforma", "publicado": HOY, "diario": "DOF", "entrada_en_vigor": HOY, "pendiente": False,
        "fuente_url": "https://dof.gob.mx/x", "documentos": [
            {"documento": "LFT", "nombre": "Ley Federal del Trabajo", "nuevo": False,
             "cambios": [{"unidad": str(n), "efecto": "✚", "diff": ["=" * 500], "cita": _cita(unidad=str(n), desde=HOY)} for n in range(60)]}]}


class _Falso(BaseHTTPRequestHandler):
    sesion, pedidas, eventos = "a", [], True

    def log_message(self, *_):
        pass

    def do_POST(self):
        c, d = type(self), json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if d["method"] == "initialize":
            return self.mandar({"protocolVersion": "2025-06-18"}, d["id"], {"Mcp-Session-Id": c.sesion})
        if self.headers.get("Mcp-Session-Id") != c.sesion:
            self.send_response(404)
            self.send_header("Content-Length", "0")
            return self.end_headers()
        if "id" not in d:
            self.send_response(202)
            self.send_header("Content-Length", "0")
            return self.end_headers()
        nombre, a = d["params"]["name"], d["params"]["arguments"]
        c.pedidas.append((nombre, a))
        if nombre == "buscar":
            r = {"result": [{**ARTICULO, "fragmento": "por «despido»", "puntaje": 1.0}]}
        elif nombre == "novellae":
            r = {"result": [NOTA] if a["desde"] <= HOY <= a["hasta"] else []}
        elif nombre == "versiones":
            r = {"result": [{**ARTICULO, "cita": _cita(desde="2022-04-29", hasta="2025-06-22")}, ARTICULO]}
        elif a["unidad"] in ("50", "7"):
            r = ARTICULO if a["unidad"] == "50" else HUECO
        else:
            return self.mandar({"content": [{"type": "text", "text": "Error executing tool articulo"}], "isError": True}, d["id"])
        self.mandar({"content": [], "structuredContent": r}, d["id"])

    def mandar(self, result, num, extra={}):
        texto = json.dumps({"jsonrpc": "2.0", "id": num, "result": result}, ensure_ascii=False)
        datos = (f'event: message\r\ndata: {{"jsonrpc":"2.0","method":"notifications/message"}}\r\n\r\nevent: message\r\ndata: {texto}\r\n\r\n' if self.eventos else texto).encode()
        self.send_response(200)
        for k, v in {"Content-Type": "text/event-stream" if self.eventos else "application/json", "Content-Length": str(len(datos)), **extra}.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(datos)


def _servir(clase):
    s = agente.Servidor(("127.0.0.1", 0), clase)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f"http://127.0.0.1:{s.server_address[1]}"


@pytest.fixture
def url(monkeypatch):
    for k, v in (("pedidas", []), ("sesion", "a"), ("eventos", True)):
        monkeypatch.setattr(_Falso, k, v)
    monkeypatch.setattr(tabularium, "_trimestres", {})
    s, u = _servir(_Falso)
    yield f"{u}/mcp"
    s.shutdown()


def _pedir(url, ruta, **q):
    return tabularium.atender(ruta, q.get, url)


@pytest.mark.parametrize("eventos", [True, False])
def test_buscar_y_la_sesion_que_se_reinicia(url, monkeypatch, eventos):
    monkeypatch.setattr(_Falso, "eventos", eventos)
    codigo, d = _pedir(url, "buscar", q="  me   despidieron ", area="laboral", fecha="2022-06-01")
    assert codigo == 200 and _Falso.pedidas == [("buscar", {"consulta": "me despidieron", "area": "laboral", "fecha": "2022-06-01", "limite": 8})]
    r = d["resultados"][0]
    assert (r["doc"], r["unidad"], r["area"], r["lugar"], r["fragmento"]) == ("LFT", "50", "laboral", "MX", "por «despido»")
    _Falso.sesion = "b"  # Tabularium se reinició: la sesión vieja ya no existe
    assert _pedir(url, "buscar", q="otra")[0] == 200


def test_lo_que_no_se_le_pasa_a_tabularium(url):
    for ruta, q in (("buscar", {"q": "x"}), ("buscar", {"q": "despido", "area": "otra"}), ("buscar", {"q": "despido", "fecha": "2019-01-01"}), ("buscar", {"q": "despido", "fecha": "hoy"}),
                    ("articulo", {"doc": "../x", "unidad": "1"}), ("articulo", {"doc": "LFT"}), ("articulo", {"doc": "LFT", "unidad": "1\n2"}), ("cambios", {"anio": "2019"}), ("cambios", {"anio": "x"})):
        assert _pedir(url, ruta, **q)[0] == 400, (ruta, q)
    assert _pedir(url, "otra")[0] == 404 and not _Falso.pedidas


def test_articulo_con_su_cita_en_transicion_o_que_no_esta(url):
    codigo, a = _pedir(url, "articulo", doc="LFT", unidad="50")
    assert codigo == 200 and (a["texto"], a["cita"], a["area"]) == (ARTICULO["texto"], ARTICULO["cita"]["texto"], "laboral")
    assert a["relacionadas"] == [{"relacion": "REMITE_A", "doc": "LFT", "unidad": "48"}]
    codigo, h = _pedir(url, "articulo", doc="LFT", unidad="7")
    # En transición no hay texto vigente: ninguno de los dos se presenta como si lo fuera
    assert codigo == 200 and "texto" not in h and h["hueco"].startswith("LFT, 7") and h["anterior"]["texto"] == "el de antes" and "siguiente" not in h
    codigo, e = _pedir(url, "articulo", doc="LFT", unidad="99", fecha="2022-01-01")
    assert codigo == 404 and "99 de LFT" in e["error"] and "2022-01-01" in e["error"]


def test_versiones_de_la_mas_nueva_a_la_mas_vieja(url):
    assert [v["desde"] for v in _pedir(url, "versiones", doc="LFT", unidad="50")[1]["versiones"]] == ["2025-06-22", "2022-04-29"]


def test_cambios_del_anio_resumidos_y_guardados(url):
    codigo, d = _pedir(url, "cambios", anio=HOY[:4])
    p, = d["publicaciones"]
    assert codigo == 200 and (p["documentos"][0]["cuantos"], len(p["documentos"][0]["unidades"])) == (60, tabularium.MAX_UNIDADES)
    assert "diff" not in json.dumps(d) and p["documentos"][0]["area"] == "laboral"
    rangos = [(a["desde"], a["hasta"]) for _, a in _Falso.pedidas]
    assert rangos[-1] == (f"{HOY[:4]}-01-01", f"{HOY[:4]}-03-31")
    _pedir(url, "cambios", anio=HOY[:4])
    assert len(_Falso.pedidas) == len(rangos)
    assert _pedir(url, "cambios", anio="2021")[0] == 200 and _Falso.pedidas[len(rangos)][1] == {"desde": "2021-10-01", "hasta": "2021-12-31"}


def test_salas_dicen_que_cambio_hace_poco(url):
    assert not _pedir(url, "salas")[1]["listo"]
    for _ in range(100):
        if (d := _pedir(url, "salas")[1])["listo"]:
            break
        threading.Event().wait(.05)
    por = {s["id"]: s for s in d["salas"]}
    assert d["listo"] and [i for i, s in por.items() if s["reciente"]] == ["laboral"] and por["laboral"]["ultimos"][0]["fecha"] == HOY
    assert d["anios"][0] == 2021 and "LFT" in [x["id"] for x in por["laboral"]["documentos"]]


def test_sin_tabularium(url):
    assert _pedir("", "buscar", q="despido") == (502, {"error": "falta `tabularium` en agente.toml"})
    codigo, d = _pedir("http://127.0.0.1:9/mcp", "salas")  # las salas y sus leyes se ven aunque no conteste
    assert codigo == 200 and len(d["salas"]) == 12
    assert _pedir("http://127.0.0.1:9/mcp", "articulo", doc="LFT", unidad="50")[0] == 502


def test_por_el_panel_y_su_configuracion(url, monkeypatch, tmp_path):
    ruta = tmp_path / "agente.toml"
    ruta.write_text(f'tabularium = "{url}"\n', "utf-8")
    monkeypatch.setattr(panel._Panel, "cfg", agente.cargar(ruta))
    monkeypatch.setattr(panel._Panel, "usuarios", set())
    monkeypatch.setattr(panel._Panel, "web", agente.estaticos(panel.WEB))
    monkeypatch.setattr(panel._Panel, "csp", agente.csp(()))
    s, u = _servir(panel._Panel)
    try:
        assert httpx.get(f"{u}/api/tabularium/salas").status_code == 403
        assert httpx.get(f"{u}/api/tabularium/articulo", params={"doc": "LFT", "unidad": "50"}, headers=YO).json()["unidad"] == "50"
        for x in ("archivo.html", "archivo.css", "modelos/archivo.bin", "js/ciudad/pozo.js"):
            assert httpx.get(f"{u}/web/{x}", headers=YO).status_code == 200
    finally:
        s.shutdown()
    ruta.write_text('tabularium = "file:///etc/passwd"\n', "utf-8")
    with pytest.raises(SystemExit):
        agente.cargar(ruta)


def test_sin_conexion_no_se_forman(monkeypatch):
    """La página pide varias cosas a la vez: si no hay conexión, una sola espera el tiempo límite y las demás contestan enseguida."""
    intentos = []

    def nadie(pedido):
        intentos.append(1)
        time.sleep(.2)
        raise httpx.ConnectTimeout("", request=pedido)
    def cliente(**_):  # tarda, como el de verdad: con el panel recién arrancado llegan todas antes de que haya uno
        time.sleep(.1)
        return de_verdad(transport=httpx.MockTransport(nadie))
    url, de_verdad = "http://tabularium.invalid/mcp", httpx.Client
    monkeypatch.setattr(tabularium.httpx, "Client", cliente)
    monkeypatch.setattr(tabularium, "_mcp", None)
    with ThreadPoolExecutor(5) as hilos:
        codigos = list(hilos.map(lambda n: _pedir(url, "articulo", doc="LFT", unidad=str(n))[0], range(5)))
    assert codigos == [502] * 5 and len(intentos) == 1
    tabularium._mcp.caida = 0  # pasado el rato, se vuelve a intentar
    assert _pedir(url, "articulo", doc="LFT", unidad="50")[0] == 502 and len(intentos) == 2


def test_el_modelo_y_las_areas_dicen_lo_mismo():
    crudo = gzip.decompress((panel.WEB / "modelos" / "archivo.bin").read_bytes())
    cab = json.loads(crudo[4:4 + int.from_bytes(crudo[:4], "little")])
    A, areas = cab["archivo"], set(tabularium.AREAS)
    assert set(A["salas"]) == areas - {"constitucional"}  # la Constitución está en la torre
    assert set(cab["secs"]) - {""} == areas | {"salida"} | {f"v{a}" for a in A["bovedas"]}
    assert set(A["rutas"]) == set(A["salas"]) | {"salida"}
    assert {d["area"] for d in tabularium.DOCUMENTOS} == areas and all(tabularium.ID_DOC.fullmatch(d["id"]) for d in tabularium.DOCUMENTOS)
    giros = re.search(r"const GIRO = \{(.+?)\}", (panel.WEB / "js" / "ciudad" / "pozo.js").read_text("utf-8"))[1]
    assert set(re.findall(r"(\w+):", giros)) == set(A["salas"])
    assert str(date.today().year) in A["bovedas"], "falta la bóveda de este año: volver a armar el modelo"
