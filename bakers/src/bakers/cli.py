"""CLI `baker` para Remi: misma lógica que el MCP."""
import argparse
import json
import sys

from . import archivo, chat, clases, cola, core, panel, reel


def main() -> None:
    ap = argparse.ArgumentParser(prog="baker", description="Llama a un Baker de Pixilate.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    run = sub.add_parser("run", help="manda archivos a un Baker")
    run.add_argument("baker", choices=sorted(n for n, cfg in core.BAKERS.items() if cfg["esquema"] not in ("reel", "chat")))
    run.add_argument("-f", "--file", dest="rutas", action="append", required=True, help="repetible")
    run.add_argument("-t", "--tarea", required=True, help="qué debe sacar de los archivos")
    run.add_argument("-c", "--categoria", dest="categorias", action="append", help="clasificador; repetible")
    run.add_argument("--local", action="store_true", help="solo Pixilate, aunque el Baker tenga `nube`")
    rr = sub.add_parser("reel", help="reels o videos cortos a nota de inspiración")
    rr.add_argument("fuentes", nargs="+", help="enlaces o rutas de video")
    rr.add_argument("-d", "--destino", help="carpeta de notas del proyecto (por defecto, junto al material)")
    cl = sub.add_parser("cola", help="descargas de reels en cola: bajar despacio, analizar después")
    cs = cl.add_subparsers(dest="accion", required=True)
    cs.add_parser("agregar", help="enlaces de un archivo, uno por renglón").add_argument("archivo")
    cb = cs.add_parser("bajar", help="solo descarga, días seguidos")
    cb.add_argument("--tope", type=int, help=f"descargas por día (por defecto, una al azar entre {cola.TOPE[0]} y {cola.TOPE[1]} cada día)")
    cb.add_argument("--seguir", action="store_true", help="con la cola vacía, espera enlaces nuevos en vez de terminar")
    ca = cs.add_parser("analizar", help="`reel` sobre lo ya bajado y clase a cada pieza, sin tocar Instagram")
    ca.add_argument("-d", "--destino", required=True, help="carpeta de notas (con la nota de clases)")
    ca.add_argument("--lote", type=int, default=cola.LOTE)
    ca.add_argument("-m", "--modelo", help="cambia el de bakers.toml, p. ej. vision-abliterado")
    ca.add_argument("--min-libre", type=float, default=cola.MIN_LIBRE, help="GB libres para correr")
    ca.add_argument("--clases", help=f"nota de clases (por defecto, {clases.NOTA_CLASES} del destino)")
    cr = cs.add_parser("reclasificar", help="clase y plantilla para las notas que no tienen clase")
    cr.add_argument("--revisar", action="store_true", help="también las que quedaron en `revisar` (tras agregar una clase)")
    cr.add_argument("-d", "--destino", required=True, help="carpeta de notas")
    cr.add_argument("--clases", help=f"nota de clases (por defecto, {clases.NOTA_CLASES} del destino)")
    cs.add_parser("estado", help="bajados, pendientes, fallidos y próximo intento")
    cs.add_parser("reintentar", help="regresa los fallidos a la cola").add_argument(
        "--tipo", choices=("enlace", "bloqueo", "analisis"), help="solo los de este error (por defecto, todos)")
    cs.add_parser("reanudar", help="quita la pausa de Instagram (la del freno o una a mano)")
    for verbo, ayuda in (("pausar", "detiene bajar o analizar hasta `continuar`; sobrevive a reinicios"),
                         ("continuar", "quita la pausa de `pausar` (no el freno de Instagram)")):
        cs.add_parser(verbo, help=ayuda).add_argument("tarea", choices=cola.TAREAS)
    cp = cs.add_parser("panel", help="panel de control: explorador de la inspo y la cola, para el tailnet")
    cp.add_argument("--puerto", type=int, default=panel.PUERTO)
    cp.add_argument("--logs", help="carpeta con los .log de las tareas (p. ej. ~/bakery-jobs)")
    cp.add_argument("--bandeja", help="carpeta para los textos pegados sin enlaces (poemas, ideas), tal cual")
    cp.add_argument("--notas", help="carpeta de las notas de inspiración, para el explorador")
    cp.add_argument("--doll", help="python del entorno de Doll, para buscar y preguntar en la inspo con Doll")
    ar = sub.add_parser("archivar", help="copia en la Wayback Machine de los enlaces de unas notas o dados a mano")
    ar.add_argument("urls", nargs="*", help="enlaces sueltos")
    ar.add_argument("-c", "--carpeta", help="carpeta de notas .md: archiva los enlaces que citen")
    ch = sub.add_parser("chat", help="Baker de atención a clientes: probar, ver escaladas, evaluar")
    chs = ch.add_subparsers(dest="accion", required=True)
    chs.add_parser("hablar", help="conversación nueva en la terminal (vacío o Ctrl+C para salir)").add_argument(
        "producto", help=f"nombre de la hoja en {chat.HOJAS}")
    chs.add_parser("pendientes", help="conversaciones escaladas al dueño").add_argument("producto", nargs="?")
    chs.add_parser("eval", help="set de evaluación TOML contra el modelo real").add_argument("set")
    sub.add_parser("status", help="qué modelo atiende cada Baker y cuál está cargado")
    sub.add_parser("log", help="uso real por Baker y modelo: llamadas, % ok, segundos, tok/s").add_argument(
        "--desde", help="fecha ISO, p. ej. 2026-10-28")
    sys.stdout.reconfigure(encoding="utf-8")  # antes de parsear: la ayuda también lleva acentos
    sys.stderr.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")  # `baker chat hablar`: sin esto, Windows lee en cp1252
    a = ap.parse_args()
    try:
        if a.cmd == "run":
            res = core.bake(a.baker, a.tarea, a.rutas, a.categorias, a.local)
        elif a.cmd == "reel":
            res = reel.reel(a.fuentes, a.destino)
        elif a.cmd == "cola" and a.accion == "panel":
            return panel.servir(a.puerto, a.logs, a.bandeja, a.notas, a.doll)
        elif a.cmd == "cola":
            res = {"agregar": lambda: cola.agregar(a.archivo), "bajar": lambda: cola.bajar(a.tope, a.seguir),
                   "analizar": lambda: cola.analizar(a.destino, a.lote, a.modelo, a.min_libre, a.clases),
                   "reclasificar": lambda: cola.reclasificar(a.destino, a.clases, a.revisar), "estado": cola.estado,
                   "reintentar": lambda: cola.reintentar(a.tipo), "reanudar": cola.reanudar,
                   "pausar": lambda: cola.pausar(a.tarea), "continuar": lambda: cola.pausar(a.tarea, False)}[a.accion]()
        elif a.cmd == "archivar":
            if not a.urls and not a.carpeta:
                ap.error("archivar pide enlaces o --carpeta")
            res = archivo.archivar(a.urls, a.carpeta)
        elif a.cmd == "chat":
            if a.accion == "hablar":
                return _hablar(a.producto)
            res = chat.pendientes(a.producto) if a.accion == "pendientes" else chat.evaluar(a.set)
        elif a.cmd == "log":
            res = core.resumen_log(a.desde)
        else:
            res = core.estado()
    except core.BakerError as e:
        sys.exit(f"baker: {e}")
    # En un renglón si no hay terminal: el latido de job.ps1 toma como resumen el último, y era «}»
    print(json.dumps(res, ensure_ascii=False, indent=2 if sys.stdout.isatty() else None))


def _hablar(producto: str) -> None:
    cid = chat.nueva(producto)
    try:
        while texto := input("> ").strip():
            r = chat.responder(cid, texto)
            print(r["respuesta"] + ("  [escalada]" if r["escalar"] else ""))
    except (KeyboardInterrupt, EOFError):
        pass
