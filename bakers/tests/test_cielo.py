"""El cielo de Bakerland (web/js/ciudad/cielo.js) contra fechas conocidas, y lo que necesita la noche para dibujarse."""
import gzip
import json
import re
import shutil
import struct
import subprocess
from pathlib import Path

import pytest

from bakers import agente

WEB = Path(agente.__file__).with_name("web")
CIUDAD = WEB / "js" / "ciudad"
MODELOS = WEB / "modelos"


@pytest.fixture(scope="module")
def cielo():
    if not shutil.which("node"):
        pytest.skip("sin node")
    codigo = f"""const c = await import({json.dumps((CIUDAD / "cielo.js").as_uri())}), G = Math.PI / 180;
        const ver = (f) => {{ const x = c.cielo(Date.parse(f)); return {{ ...x, junto: x.luna.reduce((a, v, i) => a + v * x.sol[i], 0) }}; }};
        const polar = [0, 6, 12, 18].map(h => c.mirar(37.95 * G, 89.26 * G, c.giro(Date.UTC(2026, 11, 28, h))));
        console.log(JSON.stringify({{
          noche: [0, 5.9, 6.5, 7, 12, 18.5, 19, 19.5, 23.9].map(h => c.noche(new Date(2026, 11, 28, Math.floor(h), Math.round(h % 1 * 60)))), polar,
          eclipse: ver("2024-04-08T18:12:00Z"), llena: ver("2026-12-24T01:28:00Z"), nueva: ver("2027-01-07T20:24:00Z"),
          sale: ver("2026-12-28T05:36:00Z"), mediodia: ver("2026-12-28T18:55:00Z"), tarde: ver("2026-12-28T23:55:00Z") }}))"""
    r = subprocess.run(["node", "--input-type=module", "-"], input=codigo, capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_a_que_horas_es_de_noche(cielo):
    assert cielo["noche"] == [1, 1, .5, 0, 0, 0, .5, 1, 1]


def test_la_luna_en_fechas_conocidas(cielo):
    assert cielo["eclipse"]["junto"] > .9995  # el eclipse del 8 de abril de 2024 se vio parcial desde Guadalajara: menos de 2 grados entre los dos
    assert cielo["llena"]["llena"] > .995 and cielo["nueva"]["llena"] < .005
    x, y, z = cielo["sale"]["luna"]
    assert z > 0 and y < 0  # cuatro días después de la llena, a las 23:36, ya salió por el oriente
    assert .7 < cielo["sale"]["llena"] < .85
    assert cielo["sale"]["luz"][1] < 0  # el sol le pega por abajo: es de noche y va saliendo


def test_el_sol_y_la_polar_en_su_lugar(cielo):
    assert .68 < cielo["mediodia"]["sol"][2] < .73 and cielo["mediodia"]["sol"][0] < 0  # a mediodía de diciembre, al sur y a unos 46 grados
    assert cielo["tarde"]["sol"][1] > .8 and 0 < cielo["tarde"]["sol"][2] < .15  # a las 17:55, bajo y al poniente
    for x, y, z in cielo["polar"]:  # la polar no se mueve: al norte, a la altura de la latitud
        assert x > .9 and abs(y) < .02 and .33 < z < .38


def test_lo_que_se_pinta_a_lo_lejos():
    servidos = agente.estaticos(WEB)
    assert {f"modelos/{x}" for x in ("ciudad.bin", "horizonte.png", "luna.png", "estrellas.json")} <= set(servidos)
    ancho, alto = struct.unpack(">II", (MODELOS / "horizonte.png").read_bytes()[16:24])
    assert (ancho, alto) == (8192, 420)  # 13 grados de alto: lo que supone `cielo()` en fondo.js
    e = json.loads((MODELOS / "estrellas.json").read_text(encoding="utf-8"))
    assert len(e) % 3 == 0 and len(e) > 6000
    assert all(0 <= ra < 360 and -90 <= dec <= 90 and m <= 5.6 for ra, dec, m in zip(e[::3], e[1::3], e[2::3]))


def test_la_noche_dice_lo_mismo_que_el_dia():
    """Cada estado tiene su luz de día, de noche y en su barrio (menos la máquina muda, que no alumbra), y el modelo trae los postes y letreros."""
    vida = (CIUDAD / "vida.js").read_text(encoding="utf-8")
    tabla = {n: set(re.findall(r"(\w+): \[", re.search(rf"const {n} = {{(.*?)\n}};", vida, re.S)[1])) for n in ("LUZ", "LUZ_NOCHE", "BARRIO")}
    animos = set(re.findall(r"(\w+): \"", re.search(r"export const TEXTO = {(.*?)}", (CIUDAD / "estados.js").read_text(encoding="utf-8"), re.S)[1]))
    assert tabla["LUZ"] == tabla["LUZ_NOCHE"] == animos | {"libre"} and tabla["BARRIO"] == animos - {"nadie"}
    crudo = gzip.decompress((MODELOS / "ciudad.bin").read_bytes())
    cab = json.loads(crudo[4:4 + int.from_bytes(crudo[:4], "little")])
    mallas = {m["k"] for m in cab["mallas"]}
    assert {"faroles meseta 0", "faroles penon 0"} <= mallas and not mallas & {"cerros", "nubes"}
    crudo = gzip.decompress((MODELOS / "siembra.bin").read_bytes())
    siembra = json.loads(crudo[4:4 + int.from_bytes(crudo[:4], "little")])
    assert {casa[0] for casa in siembra["casas"]} == {0, 1}  # las casas se siembran al abrir: hay barrio en la meseta y en el peñón
    assert {c[6] for c in cab["clases"] if len(c) > 6} >= {1, 2, 3, 4, 5}
