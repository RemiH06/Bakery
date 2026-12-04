#!/usr/bin/env bash
# Instala o actualiza el CD por jalado (cd.sh) y la salud (salud.sh) para el usuario actual y da de alta
# proyectos en su cron.
# Uso, en la máquina y sin sudo: ./cd-setup.sh AGENTE LATIDOS [PROYECTO...] [--salud PROYECTO...]
#   Los de antes de --salud se despliegan solos; los de después solo dejan latido de salud (ver salud.sh).
#   AGENTE: ruta de bakers/src/bakers/agente.py del clon de Bakery; LATIDOS: carpeta que lee el panel.
#   En el WSL de Pixilate: /mnt/c/Users/<usuario>/Desktop/Personal/iroFactory/Bakery/bakers/src/bakers/agente.py
#   y /mnt/c/Users/<usuario>/.bakers/latidos. En Debian (1.16): /var/lib/bakery/latidos.
#   Cada PROYECTO necesita ~/.config/bakery-cd/PROYECTO.conf (ver la cabecera de cd.sh) y su clon en DIR.
# Cron y no un timer de systemd: sin linger, el systemd de usuario del WSL no está garantizado, y el respaldo de
# Mapo ya corre con este cron. Se puede volver a correr: copia cd.sh de nuevo y no duplica renglones.
# Quitar un proyecto: borrar su renglón con `crontab -e`.
set -euo pipefail
(( $# >= 2 )) || { echo "Uso: $0 AGENTE LATIDOS [PROYECTO...]" >&2; exit 1; }
agente="$1" latidos="$2"; shift 2
[[ -f "$agente" ]] || { echo "No existe $agente" >&2; exit 1; }
[[ -d "$latidos" ]] || { echo "No existe $latidos" >&2; exit 1; }
command -v flock git python3 >/dev/null

destino="$HOME/.local/lib/bakery-cd"
conf="$HOME/.config/bakery-cd"
install -d -m 700 "$destino" "$conf"
install -m 700 "$(dirname "$0")/cd.sh" "$(dirname "$0")/salud.sh" "$destino/"
printf 'AGENTE=%q\nLATIDOS=%q\n' "$agente" "$latidos" > "$conf/maquina.conf"
chmod 600 "$conf/maquina.conf"

script=cd.sh
for p in "$@"; do
  [[ "$p" == "--salud" ]] && { script=salud.sh; continue; }
  [[ -f "$conf/$p.conf" ]] || { echo "Falta $conf/$p.conf: ver la cabecera de $script" >&2; exit 1; }
  renglon="*/5 * * * * $destino/$script $p"
  if ! crontab -l 2>/dev/null | grep -qxF "$renglon"; then
    { crontab -l 2>/dev/null || true; echo "$renglon"; } | crontab -  # sin crontab previo, `crontab -l` falla y set -e cortaba antes del echo
    echo "Cron: $script $p cada 5 min"
  fi
done
echo "Listo. Log y estado de cada proyecto: $latidos/cd/PROYECTO.log y .json (el panel los sigue en vivo)"
