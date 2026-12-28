"""Las cuentas para Bakerland (remote/debian/cuentas.py) con bases inventadas, y cómo las sirve el agente."""
import importlib.util
import json
import sqlite3
import subprocess
import time
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest

from bakers import agente

RUTA = Path(__file__).parents[2] / "remote" / "debian" / "cuentas.py"
_spec = importlib.util.spec_from_file_location("cuentas", RUTA)
cuentas = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cuentas)


def _base(archivo, esquema, tabla, filas):
    c = sqlite3.connect(archivo)
    c.executescript(esquema)
    if filas:
        c.executemany(f"INSERT INTO {tabla} VALUES ({','.join('?' * len(filas[0]))})", filas)
    c.commit()
    c.close()


def _deja(carpeta, *fuentes):
    codigo = cuentas.main(["--carpeta", str(carpeta), *fuentes])
    return codigo, {a.stem: json.loads(a.read_text("utf-8")) for a in carpeta.glob("*.json")}


def test_avisos_solo_cuantos_y_cuando(tmp_path):
    ahora, hora = int(time.time()), 3600
    _base(tmp_path / "cache.db", "CREATE TABLE messages (topic TEXT, time INT, event TEXT, published INT, title TEXT, message TEXT)", "messages", [
        ("mapo", ahora - 50 * hora, "message", 1, "título", "secreto"), ("mapo", ahora - hora, "message", 1, "título", "secreto"),
        ("mapo", ahora - 60, "message_delete", 1, "", ""), ("mapo", ahora + 9 * hora, "message", 0, "programado", "secreto"),
        ("bakery", ahora - 30 * hora, "message", 1, "título", "secreto")])
    codigo, d = _deja(tmp_path / "c", f"avisos={tmp_path / 'cache.db'}")
    temas = d["avisos"]["temas"]
    assert codigo == 0 and [(t["tema"], t["dia"], t["tres_dias"]) for t in temas] == [("mapo", 1, 2), ("bakery", 0, 1)]
    assert datetime.fromisoformat(temas[0]["ultimo"]).timestamp() == ahora - hora
    assert "secreto" not in json.dumps(d) and "título" not in json.dumps(d, ensure_ascii=False)


def test_ryoko_el_mas_barato_que_sigue_vigente(tmp_path):
    def dia(n):
        return (date.today() + timedelta(days=n)).isoformat()
    _base(tmp_path / "r.db", """CREATE TABLE rutas (id INT, nombre TEXT, origen TEXT, activa INT);
        INSERT INTO rutas VALUES (1, 'Aquí → Allá', 'AQI', 1), (2, 'Cerrada', 'AQI', 0);
        CREATE TABLE consultas (ruta_id INT, salida TEXT, regreso TEXT, observada_en TEXT, estado TEXT, precio_min INT, rango_min INT, rango_max INT)""", "consultas", [
        (1, dia(30), dia(40), "2026-01-01T00:00:00Z", "ok", 100, 200, 400),   # ya no cuesta eso: lo de abajo es lo último que se vio
        (1, dia(30), dia(40), "2026-01-02T00:00:00Z", "ok", 300, 200, 400),
        (1, dia(31), dia(41), "2026-01-02T00:00:00Z", "ok", 250, 220, 410),
        (1, dia(50), dia(60), "2026-01-01T00:00:00Z", "ok", 90, 1, 2), (1, dia(50), dia(60), "2026-01-02T00:00:00Z", "vacio", None, None, None),  # ya no hay
        (1, dia(-3), dia(9), "2026-01-02T00:00:00Z", "ok", 10, 1, 2),         # ya salió
        (1, dia(30), None, "2026-01-02T00:00:00Z", "ok", 80, None, None),     # solo ida: nunca compite con el redondo
        (2, dia(30), dia(40), "2026-01-02T00:00:00Z", "ok", 5, 1, 2)])
    codigo, d = _deja(tmp_path / "c", f"ryoko={tmp_path / 'r.db'}")
    redondo, ida = d["ryoko"]["rutas"]
    assert codigo == 0 and (redondo["precio"], redondo["salida"], redondo["regreso"], redondo["rango"], redondo["ida"]) == (250, dia(31), dia(41), [220, 410], False)
    assert (ida["precio"], ida["regreso"], ida["rango"], ida["ida"], ida["origen"]) == (80, None, None, True, "AQI")


def test_proun_cuenta_fechas(tmp_path, monkeypatch):
    pedido = []

    def corre(argv, **_):
        pedido.append(argv)
        return subprocess.CompletedProcess(argv, 0, "1700000100.5\n1700000300.25\n1700000200.0\n", "")
    monkeypatch.setattr(cuentas.subprocess, "run", corre)
    _, d = _deja(tmp_path / "c", "proun=un-contenedor")
    assert d["proun"]["fondos"] == 3 and datetime.fromisoformat(d["proun"]["ultimo"]).timestamp() == 1700000300
    monkeypatch.setattr(cuentas.subprocess, "run", lambda argv, **_: subprocess.CompletedProcess(argv, 0, "", ""))
    assert _deja(tmp_path / "c", "proun=un-contenedor")[1]["proun"]["ultimo"] is None  # sin fondos todavía
    assert _deja(tmp_path / "d", "proun=--privileged")[0] == 1 and len(pedido) == 1  # no llega a docker


def test_la_que_falla_no_calla_a_las_demas(tmp_path, capsys):
    _base(tmp_path / "cache.db", "CREATE TABLE messages (topic TEXT, time INT, event TEXT, published INT)", "messages", [])
    codigo, d = _deja(tmp_path / "c", f"ryoko={tmp_path / 'no-existe.db'}", f"avisos={tmp_path / 'cache.db'}")
    assert codigo == 1 and d["avisos"]["temas"] == [] and "ryoko" not in d
    assert "ryoko" in capsys.readouterr().err and not (tmp_path / "no-existe.db").exists()  # solo lectura: no la crea
    with pytest.raises(SystemExit):
        cuentas.main(["--carpeta", str(tmp_path), "otra=cosa"])


def test_el_agente_las_sirve(tmp_path):
    cfg = agente.Config("fresa", latidos=tmp_path)
    assert agente.atender(cfg, "GET", "/api/cuentas", {}) == (200, {"nombre": "fresa", "cuentas": {}})  # sin contador instalado
    c = tmp_path / "cuentas"
    c.mkdir()
    for nombre, texto in (("avisos.json", '{"temas": []}'), ("roto.json", "{"), ("lista.json", "[]"), ("enorme.json", '{"x": "' + "y" * agente.MAX_CUENTA + '"}'), (".ryoko.tmp", "{}")):
        (c / nombre).write_text(texto, "utf-8")
    assert agente.atender(cfg, "GET", "/api/cuentas", {})[1]["cuentas"] == {"avisos": {"temas": []}}
    assert "/api/cuentas" in agente.RUTAS and not agente.latidos(cfg)  # no se confunden con latidos
