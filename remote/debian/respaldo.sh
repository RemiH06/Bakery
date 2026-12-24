#!/usr/bin/env bash
# Respaldo de un proyecto con copia en otra máquina y latido `PROYECTO.respaldo` (el agente avisa si falla o se atrasa).
#
# Uso: respaldo.sh PROYECTO [--si-falta]
#   Lo corre cron (respaldo-setup.sh emisor PROYECTO ...). --si-falta no hace nada si el último salió bien hace menos
#   de CADA: es el de @reboot, para no perder la corrida si la máquina estaba apagada.
#
# Configuración: ~/.config/bakery-cd/maquina.conf (AGENTE y LATIDOS, de cd-setup.sh) y PROYECTO.respaldo con:
#   VOLCAR='docker exec db pg_dump -U u -Fc base'   escribe el respaldo en su salida estándar
#   VERIFICAR='docker exec -i db pg_restore -l'     opcional: lee el respaldo por la entrada y falla si no sirve
#   CADA=1d                                          cada cuánto corre (para el latido)
#   USA=(bakery.wsl-debian)                          opcional: flechas del grafo del panel
#
# El respaldo queda también aquí, en ~/srv/respaldos/PROYECTO/ultimo (solo el último). Si no cambió desde la última
# copia verificada, no se vuelve a mandar. El destino es el Host `respaldo-PROYECTO` de ~/.ssh/config.
set -uo pipefail

proyecto="${1:?Uso: respaldo.sh PROYECTO [--si-falta]}"
[[ "$proyecto" =~ ^[a-z0-9][a-z0-9_-]{0,39}$ ]] || { echo "Nombre de proyecto inválido" >&2; exit 64; }
conf="$HOME/.config/bakery-cd"
VOLCAR="" VERIFICAR="" CADA=1d USA=()
# shellcheck source=/dev/null
source "$conf/maquina.conf" || exit 78
# shellcheck source=/dev/null
source "$conf/$proyecto.respaldo" || exit 78
[[ -n "$VOLCAR" && "$CADA" =~ ^[1-9][0-9]*[hd]$ ]] || { echo "$proyecto.respaldo: falta VOLCAR o CADA no es 12h, 1d..." >&2; exit 78; }

umask 077
dir="$HOME/srv/respaldos/$proyecto"
mkdir -p "$dir"
exec 9>"$dir/.candado"
flock -n 9 || { echo "$proyecto: ya hay un respaldo en curso"; exit 0; }
n="${CADA%[hd]}"; [[ "$CADA" == *d ]] && n=$((n * 24))
if [[ "${2:-}" == "--si-falta" && -n "$(find "$dir/enviado" -mmin "-$((n * 60))" 2>/dev/null)" ]]; then exit 0; fi

inicio=$(date +%s)
trap 'rm -f -- "${dir:?}/nuevo"' EXIT

respaldar() {  # el último renglón de su salida es el resumen del panel: nada de rutas ni datos
  if ! bash -o pipefail -c "$VOLCAR" > "$dir/nuevo" 2> "$dir/error.log"; then
    tail -n 5 "$dir/error.log"; echo "falló el volcado"; return 1
  fi
  [[ -s "$dir/nuevo" ]] || { echo "el volcado salió vacío"; return 1; }
  if [[ -n "$VERIFICAR" ]] && ! bash -o pipefail -c "$VERIFICAR" < "$dir/nuevo" > /dev/null 2> "$dir/error.log"; then
    tail -n 5 "$dir/error.log"; echo "el volcado no pasó la verificación"; return 1
  fi
  local sha remoto tam
  sha=$(sha256sum "$dir/nuevo" | cut -d' ' -f1)
  tam=$(du -h "$dir/nuevo" | cut -f1)
  mv "$dir/nuevo" "$dir/ultimo"
  if [[ "$(cat "$dir/enviado" 2>/dev/null)" == "$sha" ]]; then
    touch "$dir/enviado"; echo "sin cambios desde la última copia, $tam"; return 0
  fi
  # El receptor recibe el sha esperado y descarta lo que no coincida (corte a medias)
  remoto=$(timeout 3600 ssh -T "respaldo-$proyecto" "$sha" < "$dir/ultimo")
  [[ "$remoto" == "$sha" ]] || { echo "la copia en la otra máquina falló"; return 1; }
  echo "$sha" > "$dir/enviado"
  echo "copia verificada en la otra máquina, $tam"
}

salida=$(respaldar 2>&1)
codigo=$?
echo "$(date '+%F %T') $proyecto: $salida"
usa=(); for u in "${USA[@]}"; do usa+=(--usa "$u"); done
python3 -I "$AGENTE" latido "$proyecto" respaldo --cada "$CADA" --codigo "$codigo" --inicio "$inicio" \
  --unidad "$proyecto-respaldo" --resumen "$(tail -n 1 <<< "$salida")" "${usa[@]}" --carpeta "$LATIDOS" >/dev/null
exit "$codigo"
