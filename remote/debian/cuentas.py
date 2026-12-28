#!/usr/bin/env python3
"""Cuentas para las salas de Bakerland: deja en CARPETA/<cuál>.json un resumen de lo que solo se sabe por dentro de un
servicio. El agente las sirve en /api/cuentas (ver `cuentas` en agente.py). Biblioteca estándar, solo lectura.

Uso: python3 -I cuentas.py --carpeta CARPETA avisos=/var/cache/ntfy/cache.db ryoko=RUTA/ryoko.db proun=CONTENEDOR

- avisos: cuántos avisos de ntfy salieron por tema y cuándo fue el último. Nunca su título ni su texto.
- ryoko: el viaje vigente más barato de cada ruta activa; el redondo y el de solo ida van aparte.
- proun: cuántos fondos hay guardados entre todos y cuándo se guardó el último. Nunca de quién son ni cómo se llaman.

En la Pi lo instala agente-setup.sh (bakery-cuentas.timer); en el WSL de Pixilate va en el cron (remote/README.md).
"""
import argparse
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
from contextlib import closing
from datetime import datetime
from pathlib import Path

DIA = 86400
TOPE = 50  # temas o rutas: de sobra para lo que cabe en una sala
CONTENEDOR = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*")

AVISOS = """
SELECT topic, SUM(time > ?), SUM(time > ?), MAX(time) FROM messages
WHERE published = 1 AND event = 'message' GROUP BY topic ORDER BY MAX(time) DESC LIMIT ?"""

# «Vigente», como en Ryoko: lo último que se vio de cada viaje que todavía no sale. Con un solo MIN, SQLite toma lo demás
# de ese mismo renglón
RUTAS = """
WITH v AS (
  SELECT c.*, ROW_NUMBER() OVER (PARTITION BY ruta_id, salida, regreso ORDER BY observada_en DESC) AS n
  FROM consultas c WHERE estado IN ('ok', 'vacio') AND salida > date('now'))
SELECT r.nombre, r.origen, v.regreso IS NULL AS ida, MIN(v.precio_min), v.salida, v.regreso, v.rango_min, v.rango_max, v.observada_en
FROM v JOIN rutas r ON r.id = v.ruta_id
WHERE v.n = 1 AND v.precio_min IS NOT NULL AND r.activa GROUP BY r.id, ida ORDER BY ida, r.id LIMIT ?"""


def _iso(segundos: float) -> str:
    return datetime.fromtimestamp(segundos).astimezone().isoformat(timespec="seconds")


def _consulta(base: str, sql: str, *args) -> list[tuple]:
    with closing(sqlite3.connect(f"{Path(base).resolve().as_uri()}?mode=ro", uri=True, timeout=5)) as c:
        return c.execute(sql, args).fetchall()


def avisos(base: str) -> dict:
    ahora = time.time()
    return {"temas": [{"tema": t, "dia": dia, "tres_dias": tres, "ultimo": _iso(ultimo)}
                      for t, dia, tres, ultimo in _consulta(base, AVISOS, ahora - DIA, ahora - 3 * DIA, TOPE)]}


def ryoko(base: str) -> dict:
    return {"rutas": [{"nombre": nombre, "origen": origen, "ida": bool(ida), "precio": precio, "salida": salida, "regreso": regreso,
                       "rango": [desde, hasta] if desde and hasta else None, "visto": visto}
                      for nombre, origen, ida, precio, salida, regreso, desde, hasta, visto in _consulta(base, RUTAS, TOPE)]}


def proun(contenedor: str) -> dict:
    if not CONTENEDOR.fullmatch(contenedor):
        raise ValueError(f"contenedor inválido: {contenedor!r}")
    # Cada fondo guarda un .json con su receta (api/routes_render.py de Proun): solo se piden las fechas
    r = subprocess.run(["docker", "exec", contenedor, "find", "/app/usuarios", "-path", "*/wallpapers/*", "-name", "*.json", "-printf", r"%T@\n"],
                       capture_output=True, text=True, timeout=30)
    if r.returncode:
        raise OSError(f"docker: {r.stderr.strip()[:200]}")
    fechas = [float(x) for x in r.stdout.split()]
    return {"fondos": len(fechas), "ultimo": _iso(max(fechas)) if fechas else None}


CUENTAS = {"avisos": avisos, "ryoko": ryoko, "proun": proun}


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Deja cuentas de los servicios para las salas de Bakerland")
    p.add_argument("--carpeta", type=Path, required=True)
    p.add_argument("fuentes", nargs="+", metavar="CUÁL=DÓNDE", help=f"cuál: {', '.join(CUENTAS)}")
    a = p.parse_args(argv)
    pares = [f.partition("=")[::2] for f in a.fuentes]
    if malas := [k for k, donde in pares if k not in CUENTAS or not donde]:
        p.error(f"no sé contar: {', '.join(malas)}")
    a.carpeta.mkdir(exist_ok=True)
    mal = 0
    for cual, donde in pares:
        try:
            datos = {"hora": _iso(time.time()), **CUENTAS[cual](donde)}
            temporal = a.carpeta / f".{cual}.tmp"
            temporal.write_text(json.dumps(datos, ensure_ascii=False), "utf-8")
            os.replace(temporal, a.carpeta / f"{cual}.json")
        except (OSError, ValueError, sqlite3.Error, subprocess.TimeoutExpired) as e:  # una que falla no calla a las demás, y su archivo viejo delata la hora
            print(f"[cuentas] {cual}: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            mal = 1
    return mal


if __name__ == "__main__":
    sys.exit(main())
