#!/usr/bin/env bash
# Salud de un proyecto hosteado, para el panel: corre su comando SALUD y deja el latido `PROYECTO.salud`.
# Sirve para lo que corre siempre (un compose) y no deja latido propio; el agente avisa por ntfy al cambiar.
#
# Uso: salud.sh PROYECTO
#   Lo corre cron cada 5 min (cd-setup.sh --salud PROYECTO).
#
# Configuración: la misma de cd.sh, ~/.config/bakery-cd/maquina.conf (AGENTE, LATIDOS) y PROYECTO.conf con:
#   DIR=~/srv/proyecto
#   SALUD='bash tools/healthcheck.sh'   se corre con bash en DIR; su último renglón es el resumen del panel
#   USA=(bakery.wsl-debian)              opcional: flechas del grafo del panel
# Un proyecto sin renglón de cd.sh en el cron no se despliega solo: DESPLEGAR puede quedar vacío.
#
# Latido al cambiar el resultado, y si no, una vez por hora (cada 1h): si cron deja de correr, el panel lo marca
# atrasado. Un cambio de resumen con el mismo código (p. ej. el número de eventos en cola) no cuenta como cambio.
set -uo pipefail

proyecto="${1:?Uso: salud.sh PROYECTO}"
[[ "$proyecto" =~ ^[a-z0-9][a-z0-9_-]{0,39}$ ]] || { echo "Nombre de proyecto inválido" >&2; exit 64; }

conf="$HOME/.config/bakery-cd"
estado="${XDG_STATE_HOME:-$HOME/.local/state}/bakery-cd"
mkdir -p "$estado"
# shellcheck source=/dev/null
source "$conf/maquina.conf" || exit 78
SALUD="" USA=()
# shellcheck source=/dev/null
source "$conf/$proyecto.conf" || exit 78
[[ -n "$SALUD" && -d "${DIR:-}" ]] || { echo "$proyecto.conf: falta SALUD o DIR no existe" >&2; exit 78; }

exec 9>"$estado/$proyecto.salud.lock"
flock -n 9 || exit 0  # la corrida anterior sigue (un curl colgado): no encimar
inicio=$(date +%s)

salida=$(cd "$DIR" && timeout 120 bash -c "$SALUD" 2>&1)
codigo=$?
resumen=$(tail -n 1 <<< "$salida")
(( codigo == 124 )) && resumen="SALUD tardó más de 2 min"
[[ -n "$resumen" ]] || resumen="sin resumen"

ultimo="$estado/$proyecto.salud.ultimo"
if [[ "$(cat "$ultimo" 2>/dev/null)" == "$codigo" && -n "$(find "$ultimo" -mmin -50 2>/dev/null)" ]]; then exit "$codigo"; fi
printf '%s' "$codigo" > "$ultimo"
usa=(); for u in "${USA[@]}"; do usa+=(--usa "$u"); done
python3 -I "$AGENTE" latido "$proyecto" salud --cada 1h --codigo "$codigo" --inicio "$inicio" \
  --unidad "$proyecto-salud" --resumen "$resumen" "${usa[@]}" --carpeta "$LATIDOS" >/dev/null
exit "$codigo"
