import importlib.util
import sys
import types
from pathlib import Path

import pytest

MIB = 2**20
RUTA = Path(__file__).parents[1] / "servidor" / "vigilante.py"


class Maquina:
    """llama-swap, nvidia-smi y la RAM de mentiras: anota los cambios de marcha y las descargas."""

    def __init__(self, marcha="alta"):
        self.marcha, self.corriendo, self.usado, self.libre, self.reloj = marcha, [], 900, 27000, 1000.0
        self.respondiendo, self.descargados = False, []

    def cargar(self, modelo, estado="starting"):
        self.corriendo = [{"model": modelo, "state": estado, "proxy": "http://falso"}]

    def api(self, ruta, metodo="GET", cuerpo=None, **_):
        if ruta == "/running":
            return {"running": self.corriendo}
        if ruta == "/slots":
            return [{"is_processing": self.respondiendo}]
        if ruta == "/api/profiles":
            return {"active": self.marcha}
        if ruta == "/api/profiles/active":
            self.marcha = cuerpo["name"]
        elif ruta.startswith("/api/models/unload/"):
            self.descargados.append(ruta.rsplit("/", 1)[1])
            self.corriendo = []


@pytest.fixture
def m(monkeypatch):
    # psutil lo pone `uv run --script` en el servidor; aquí solo hace falta la RAM libre
    maquina = Maquina()
    monkeypatch.setitem(sys.modules, "psutil", types.SimpleNamespace(
        virtual_memory=lambda: types.SimpleNamespace(available=maquina.libre * MIB)))
    spec = importlib.util.spec_from_file_location("vigilante", RUTA)
    v = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(v)
    monkeypatch.setattr(v, "api", maquina.api)
    monkeypatch.setattr(v, "vram", lambda: (maquina.usado, 12288))
    monkeypatch.setattr(v, "ram_nuestra", lambda: 0)
    monkeypatch.setattr(v, "time", types.SimpleNamespace(monotonic=lambda: maquina.reloj))
    cabe_desde, cargando_desde = {}, {}

    def ciclo(segundos=5):
        maquina.reloj += segundos
        v.ciclo(0, 0, cabe_desde, cargando_desde)
    maquina.ciclo = ciclo
    return maquina


def test_la_ram_que_cae_al_cargar_no_baja_la_marcha(m):
    m.ciclo()
    m.cargar("qwen")
    m.usado, m.libre = 1080, 10573  # lo del 2026-12-24 a las 18:56:45
    m.ciclo()
    assert (m.marcha, m.descargados) == ("alta", [])


def test_la_misma_ram_con_el_modelo_ya_cargado_si_baja(m):
    m.cargar("qwen", "ready")
    m.usado, m.libre = 4600, 10573
    m.ciclo()
    assert (m.marcha, m.descargados) == ("ninguna", ["qwen"])


def test_un_juego_que_abre_a_media_carga_si_baja(m):
    m.cargar("qwen")
    m.usado = 3600 + 9000
    m.ciclo()
    assert (m.marcha, m.descargados) == ("ninguna", ["qwen"])


def test_no_sube_mientras_carga(m):
    """La VRAM de lo que carga ya se resta completa: el juego parece más chico de lo que es."""
    m.marcha = "media"
    m.usado = 5000
    m.cargar("qwen")
    for _ in range(14):
        m.ciclo()
    assert m.marcha == "media"


def test_una_carga_atorada_deja_de_contar(m):
    m.cargar("qwen")
    m.libre = 10573
    for _ in range(18):
        m.ciclo()
    assert m.marcha == "alta"
    m.ciclo(10)
    assert m.marcha == "ninguna"


def test_nunca_descarga_a_media_respuesta(m):
    m.cargar("bonsai", "ready")
    m.usado, m.respondiendo = 8100 + 9000, True
    m.ciclo()
    assert (m.marcha, m.descargados) == ("ninguna", [])
