#!/usr/bin/env bash
# CD por jalado (steps 1.17.c): despliega en esta máquina lo que haya en la rama `verde` de un proyecto.
# `verde` solo la adelanta el CI del proyecto cuando las pruebas pasan en ese commit exacto, así que aquí no hay
# API, tokens ni runner: solo `git fetch`.
#
# Uso: cd.sh PROYECTO [--aprobar]
#   Lo corre cron cada 5 min (cd-setup.sh). --aprobar despliega un commit detenido por el freno de rutas.
#
# Configuración en ~/.config/bakery-cd/PROYECTO.conf (fuera del repo; se lee con `source`):
#   DIR=~/srv/proyecto          clon del proyecto (ningún cambio sin commit en archivos con seguimiento)
#   RAMA=verde
#   DESPLEGAR='docker compose up -d --build'   se corre con bash en DIR
#   SALUD='...'                 opcional; con bash en DIR y CD_INICIO (date +%s del despliegue) en el entorno
#   RESPALDAR='...'             opcional; antes de desplegar
#   FRENO='^migraciones/|db\.py$'  opcional, ERE: si el cambio toca esas rutas, no se despliega sin --aprobar
#   USA=(bakery.wsl-debian)     opcional: flechas del grafo del panel
# Y en ~/.config/bakery-cd/maquina.conf: AGENTE (ruta de agente.py) y LATIDOS (carpeta de latidos).
#
# Pasos: candado, fetch, freno, respaldo, checkout, desplegar, salud. Si desplegar o salud fallan, regresa al
# commit anterior, lo vuelve a desplegar y recuerda el commit malo para no reintentarlo cada 5 min.
# Latido `PROYECTO.despliegue` en el panel: al cambiar el resultado, y si no, una vez por hora (cada 1h). Así
# «Corridas» muestra los despliegues sin ahogarlos en 288 «sin cambios» al día.
set -uo pipefail

proyecto="${1:?Uso: cd.sh PROYECTO [--aprobar]}"
[[ "$proyecto" =~ ^[a-z0-9][a-z0-9_-]{0,39}$ ]] || { echo "Nombre de proyecto inválido" >&2; exit 64; }
aprobar=0; [[ "${2:-}" == "--aprobar" ]] && aprobar=1

conf="$HOME/.config/bakery-cd"
estado="${XDG_STATE_HOME:-$HOME/.local/state}/bakery-cd"
mkdir -p "$estado"
log="$estado/$proyecto.log"
# shellcheck source=/dev/null
source "$conf/maquina.conf" || exit 78
RAMA=verde DESPLEGAR="" SALUD="" RESPALDAR="" FRENO="" USA=()
# shellcheck source=/dev/null
source "$conf/$proyecto.conf" || exit 78
[[ -n "$DESPLEGAR" && -d "${DIR:-}/.git" ]] || { echo "$proyecto.conf: falta DESPLEGAR o DIR no es un clon" >&2; exit 78; }

exec 9>"$estado/$proyecto.lock"
flock -n 9 || exit 0  # otra corrida sigue en curso
inicio=$(date +%s)

latido() {  # latido CODIGO RESUMEN
  local ultimo="$estado/$proyecto.ultimo" previo="" usa=()
  [[ -f "$ultimo" ]] && previo=$(<"$ultimo")
  # Mismo resultado y latido de hace menos de 50 min: nada que contar.
  if [[ "$previo" == "$1 $2" && -n "$(find "$ultimo" -mmin -50 2>/dev/null)" ]]; then return; fi
  printf '%s' "$1 $2" > "$ultimo"
  for u in "${USA[@]}"; do usa+=(--usa "$u"); done
  python3 -I "$AGENTE" latido "$proyecto" despliegue --cada 1h --codigo "$1" --inicio "$inicio" \
    --unidad "$proyecto-despliegue" --resumen "$2" "${usa[@]}" --carpeta "$LATIDOS" >/dev/null
}

terminar() {  # terminar CODIGO RESUMEN
  echo "$(date -Is) [$1] $2" >> "$log"
  latido "$1" "$2"
  exit "$1"
}

correr() {  # correr ETIQUETA COMANDO: en DIR, salida al log
  [[ -z "$2" ]] && return 0
  echo "$(date -Is) $1" >> "$log"
  (cd "$DIR" && CD_INICIO="$despliegue" bash -c "$2") >> "$log" 2>&1
}

git_() { git -C "$DIR" "$@"; }

git_ fetch -q origin "$RAMA" 2>> "$log" || terminar 0 "sin rama $RAMA en origin todavía (o sin red)"
actual=$(git_ rev-parse HEAD)
nuevo=$(git_ rev-parse FETCH_HEAD)
corto=${nuevo:0:7}
[[ "$actual" == "$nuevo" ]] && terminar 0 "al día en $corto"

[[ -z "$(git_ status --porcelain --untracked-files=no)" ]] || terminar 1 "$DIR tiene cambios sin commit: no se despliega"
git_ merge-base --is-ancestor "$actual" "$nuevo" || terminar 1 "$RAMA ($corto) no desciende de lo desplegado (${actual:0:7}): revisar a mano"
[[ "$(cat "$estado/$proyecto.fallido" 2>/dev/null)" == "$nuevo" ]] && terminar 1 "$corto falló y se revirtió; espera un commit nuevo en $RAMA"

if [[ -n "$FRENO" && $aprobar -eq 0 ]]; then
  rutas=$(git_ diff --name-only "$actual" "$nuevo" | grep -E "$FRENO" | head -3 | paste -sd, -)
  [[ -n "$rutas" ]] && terminar 1 "$corto toca $rutas: pide visto bueno (cd.sh $proyecto --aprobar)"
fi

correr respaldar "$RESPALDAR" || terminar 1 "falló el respaldo; $corto sin desplegar"

despliegue=$(date +%s)
git_ -c advice.detachedHead=false checkout -q --detach "$nuevo" 2>> "$log" || terminar 1 "no se pudo cambiar a $corto"
if correr "desplegar $corto" "$DESPLEGAR" && correr salud "$SALUD"; then
  rm -f "$estado/$proyecto.fallido"
  terminar 0 "desplegado $corto: $(git_ log -1 --format=%s | cut -c1-120)"
fi

# Reversa
echo "$nuevo" > "$estado/$proyecto.fallido"
despliegue=$(date +%s)
git_ -c advice.detachedHead=false checkout -q --detach "$actual" 2>> "$log"
if correr "reversa a ${actual:0:7}" "$DESPLEGAR" && correr salud "$SALUD"; then
  terminar 1 "$corto falló; revertido a ${actual:0:7}"
fi
terminar 2 "$corto falló y la reversa a ${actual:0:7} también: revisar a mano"
