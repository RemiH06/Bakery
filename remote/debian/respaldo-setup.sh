#!/usr/bin/env bash
# Da de alta el respaldo de un proyecto (respaldo.sh) con copia en otra máquina. Se puede volver a correr.
#
# 1. En la máquina del proyecto, sin sudo, con ~/.config/bakery-cd/PROYECTO.respaldo ya escrito (ver respaldo.sh):
#      ./respaldo-setup.sh emisor PROYECTO HOST 'MIN HORA * * *'     HOST: nombre o IP del receptor en el tailnet
#    Crea una llave solo para este respaldo, su Host en ~/.ssh/config y el cron; al final imprime la llave pública.
# 2. En la que guarda la copia: sudo ./respaldo-setup.sh receptor PROYECTO GUARDAR 'ssh-ed25519 AAAA... comentario'
#    La llave solo puede correr recibir-respaldo para ese proyecto: ni terminal, ni leer, ni borrar.
set -euo pipefail
aqui="$(cd "$(dirname "$0")" && pwd)"
modo="${1:-}" proyecto="${2:-}"
[[ "$proyecto" =~ ^[a-z0-9][a-z0-9_-]{0,39}$ && $# -eq 4 ]] || { sed -n '4,8p' "$0" >&2; exit 64; }

case "$modo" in
emisor)
  host="$3" cuando="$4"
  re_cuando='^[0-9*/, -]+$'
  [[ "$host" =~ ^[A-Za-z0-9.-]+$ && "$cuando" =~ $re_cuando ]] || { echo "HOST u horario inválido" >&2; exit 64; }
  [[ -f "$HOME/.config/bakery-cd/$proyecto.respaldo" ]] || { echo "Falta ~/.config/bakery-cd/$proyecto.respaldo" >&2; exit 1; }
  destino="$HOME/.local/lib/bakery-cd"
  install -d -m 700 "$destino" "$HOME/.ssh" "$HOME/srv/respaldos"
  install -m 700 "$aqui/respaldo.sh" "$destino/"
  llave="$HOME/.ssh/respaldo_$proyecto"
  [[ -f "$llave" ]] || ssh-keygen -q -t ed25519 -N '' -C "respaldo-$proyecto" -f "$llave"
  if ! grep -qxF "Host respaldo-$proyecto" "$HOME/.ssh/config" 2>/dev/null; then
    printf '\nHost respaldo-%s\n    HostName %s\n    User respaldos\n    IdentityFile %s\n    IdentitiesOnly yes\n    BatchMode yes\n    ConnectTimeout 15\n' \
      "$proyecto" "$host" "$llave" >> "$HOME/.ssh/config"
    chmod 600 "$HOME/.ssh/config"
  fi
  log="$HOME/srv/respaldos/$proyecto.log"
  for r in "$cuando $destino/respaldo.sh $proyecto >> $log 2>&1" \
           "@reboot sleep 1200; $destino/respaldo.sh $proyecto --si-falta >> $log 2>&1"; do
    crontab -l 2>/dev/null | grep -xF "$r" >/dev/null || { crontab -l 2>/dev/null || true; echo "$r"; } | crontab -
  done
  cat "$llave.pub" ;;
receptor)
  guardar="$3" publica="$4"
  re_llave='^ssh-ed25519 [A-Za-z0-9+/=]+( [A-Za-z0-9@._-]+)?$'
  [[ $EUID -eq 0 ]] || { echo "Córrelo con sudo" >&2; exit 1; }
  [[ "$guardar" =~ ^[1-9][0-9]?$ && "$publica" =~ $re_llave ]] || { echo "GUARDAR o llave inválida" >&2; exit 64; }
  id respaldos &>/dev/null || useradd --system --create-home --home-dir /var/lib/respaldos --shell /bin/sh respaldos
  install -o root -g root -m 755 "$aqui/recibir-respaldo" /usr/local/bin/recibir-respaldo
  install -d -o respaldos -g respaldos -m 700 /srv/respaldos "/srv/respaldos/$proyecto" /var/lib/respaldos/.ssh
  llaves=/var/lib/respaldos/.ssh/authorized_keys
  touch "$llaves"
  linea="restrict,command=\"/usr/local/bin/recibir-respaldo $proyecto $guardar\" $publica"
  grep -qxF "$linea" "$llaves" || echo "$linea" >> "$llaves"
  chown respaldos:respaldos "$llaves"; chmod 600 "$llaves"
  echo "Receptor de $proyecto listo: guarda $guardar en /srv/respaldos/$proyecto" ;;
*) sed -n '4,8p' "$0" >&2; exit 64 ;;
esac
