import json

import pytest

from bakers import archivo
from bakers.core import BakerError


@pytest.fixture
def registro(monkeypatch, tmp_path):
    monkeypatch.setattr(archivo, "REGISTRO", tmp_path / "archivo.jsonl")
    return tmp_path / "archivo.jsonl"


@pytest.mark.parametrize("url", [
    "https://www.instagram.com/reel/abc/",
    "https://docs.google.com/spreadsheets/d/x/edit?usp=sharing",
    "https://panel.remlam.dev/api",
    "http://192.168.1.10:8094/",
    "http://100.64.0.3/",
    "https://ejemplo.com/descarga?token=abc",
    "https://ejemplo.com/p?api_key=abc",
])
def test_no_archiva_redes_privados_ni_secretos(url):
    assert archivo.limpiar(url) is None


def test_quita_rastreo_y_puntuacion():
    assert archivo.limpiar("https://ejemplo.com/a?id=3&utm_source=ig&fbclid=x.") == "https://ejemplo.com/a?id=3"
    assert archivo.limpiar("https://github.com/a/b#readme") == "https://github.com/a/b"


def test_enlaces_de_notas(tmp_path):
    (tmp_path / "sub").mkdir()
    (tmp_path / "a.md").write_text("Fuente: https://www.instagram.com/reel/x/\n[repo](https://github.com/a/b)", "utf-8")
    (tmp_path / "sub" / "b.md").write_text("ver https://github.com/a/b y <https://nature.com/art>", "utf-8")
    assert archivo.enlaces(str(tmp_path)) == ["https://github.com/a/b", "https://nature.com/art"]


def test_no_repite_lo_capturado_y_para_con_429(registro, monkeypatch):
    pedidas = []

    def capturar(url):
        pedidas.append(url)
        if url.endswith("/3"):
            raise BakerError("429: Save Page Now pide esperar")
        if url.endswith("/2"):
            raise BakerError("Save Page Now respondió 523")
        return f"https://web.archive.org/web/1/{url}"

    monkeypatch.setattr(archivo, "_capturar", capturar)
    urls = [f"https://ejemplo.com/{n}" for n in range(1, 5)]
    assert archivo.archivar(urls, entre=0) == {"capturados": 1, "fallidos": 1, "ya_estaban": 0, "muertos": 0, "pendientes": 2}
    assert pedidas == urls[:3]  # el 4 no se pidió tras el 429
    pedidas.clear()
    assert archivo.archivar(urls, entre=0)["ya_estaban"] == 1
    assert pedidas == urls[1:3]  # el 2 (falló) se reintenta; el 1 no
    estados = [json.loads(l)["estado"] for l in registro.read_text("utf-8").splitlines()]
    assert estados.count("hecho") == 1


def test_tres_fallas_iguales_lo_dan_por_muerto(registro, monkeypatch):
    errores = iter(["523", "523", "500", "523", "523", "523"])
    pedidas = []

    def capturar(url):
        pedidas.append(url)
        raise BakerError(f"Save Page Now respondió {next(errores)}")

    monkeypatch.setattr(archivo, "_capturar", capturar)
    for _ in range(6):  # un error distinto reinicia la cuenta: 523, 523, 500 y luego tres 523
        archivo.archivar(["https://ejemplo.com/x"], entre=0)
    assert len(pedidas) == 6
    assert archivo.archivar(["https://ejemplo.com/x"], entre=0)["muertos"] == 1
    assert len(pedidas) == 6
