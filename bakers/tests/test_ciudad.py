"""Reglas de la ciudad (web/js/ciudad/estados.js) contra los estados que de verdad reporta el agente."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from bakers import agente

REGLAS = Path(agente.__file__).with_name("web") / "js" / "ciudad" / "estados.js"


@pytest.mark.skipif(not shutil.which("node"), reason="sin node")
def test_reglas_de_la_ciudad():
    del_agente = sorted({*agente._ESTADO_TAREA.values(), *agente._ESTADO_UNIDAD.values(), "sin latido", "esperando", "desplegando",
                         "no existe", *(agente._estado_latido(c, edad, 24) for c, edad in ((0, 1), (0, 99), (1, 1)))})
    servicios = [{"nombre": "viejo", "suelto": True, "estado": "detenido"}, {"nombre": "roto", "suelto": True, "estado": "falló"},
                 {"nombre": "web", "suelto": False, "estado": "detenido"}]
    # Todo en un solo arranque de node: en Aerilate cada uno tarda unos 5 s
    codigo = f"""const e = await import({json.dumps(REGLAS.as_uri())});
        console.log(JSON.stringify({{
          animos: Object.fromEntries({json.dumps(del_agente)}.map(s => [s, e.animo(s)])), nuevo: e.animo("algo nuevo"),
          peores: [["quieto", "espera", "corre"], ["corre", "atrasado", "fallo"], []].map(e.peor),
          vecinos: e.vecinos({json.dumps(servicios)}).map(s => s.nombre) }}))"""
    r = subprocess.run(["node", "--input-type=module", "-"], input=codigo, capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    d = json.loads(r.stdout)
    animos = d["animos"]
    assert {s for s, a in animos.items() if a == "fallo"} == {"falló", "no existe"}  # solo falla lo que falló
    assert (animos["activo"], animos["bien"], animos["atrasado"], animos["esperando"]) == ("corre", "quieto", "atrasado", "espera")
    assert d["nuevo"] == "fallo"  # lo desconocido llama la atención, no se duerme
    assert d["peores"] == ["espera", "fallo", "descansa"]  # la casa muestra lo más urgente
    assert d["vecinos"] == ["roto", "web"]  # lo de una vez que ya acabó no sale; lo que falló, sí
