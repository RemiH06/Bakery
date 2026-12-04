#!/usr/bin/env bash
# CD por jalado (steps 1.17.c): despliega en esta máquina lo que haya en la rama `verde` de un proyecto.
# `verde` solo la adelanta el CI del proyecto cuando las pruebas pasan en ese commit exacto, así que aquí no hay
# API, tokens ni runner: solo `git fetch`.
#
# Uso: cd.sh PROYECTO [--aprobar | --modo auto|manual]
#   Lo corre cron cada 5 min (cd-setup.sh). El panel lo corre con --aprobar («Desplegar ya») o --modo (el toggle).
#   manual (por defecto): un commit nuevo en `verde` espera «Desplegar ya». auto: se despliega solo, salvo que toque
#   las rutas de FRENO. --aprobar despliega lo que espere (también un commit que ya falló, para reintentarlo).
#   --modo guarda el modo y sigue como una corrida normal: pasar a auto despliega lo que estaba esperando.
#
# Configuración en ~/.config/bakery-cd/PROYECTO.conf (fuera del repo; se lee con `source`):
#   DIR=~/srv/proyecto          clon del proyecto (ningún cambio sin commit en archivos con seguimiento)
#   RAMA=verde
#   DESPLEGAR='docker compose up -d --build'   se corre con bash en DIR
#   SALUD='...'                 opcional; con bash en DIR y CD_INICIO (date +%s del despliegue) en el entorno
#   RESPALDAR='...'             opcional; antes de desplegar
#   FRENO='^migraciones/|db\.py$'  opcional, ERE: si el cambio toca esas rutas, espera «Desplegar ya» aun en auto
#   USA=(bakery.wsl-debian)     opcional: flechas del grafo del panel
# Y en ~/.config/bakery-cd/maquina.conf: AGENTE (ruta de agente.py) y LATIDOS (carpeta de latidos).
#
# Pasos: candado, fetch, freno y modo, respaldo, checkout, desplegar, salud. Si desplegar o salud fallan, regresa
# al commit anterior, lo vuelve a desplegar y recuerda el commit malo para no reintentarlo cada 5 min.
# Para el panel: latido `PROYECTO.despliegue` al cambiar el resultado, y si no, una vez por hora (cada 1h), así
# «Corridas» no se ahoga en 288 «sin cambios» al día; y en LATIDOS/cd/ el estado (`agente.py despliegue`, con la
# etapa en curso) y el log, que el panel sigue en vivo.
set -uo pipefail

uso="Uso: cd.sh PROYECTO [--aprobar | --modo auto|manual]"
proyecto="${1:?$uso}"
[[ "$proyecto" =~ ^[a-z0-9][a-z0-9_-]{0,39}$ ]] || { echo "Nombre de proyecto inválido" >&2; exit 64; }
aprobar=0 modo_nuevo=""
case "${2:-}" in
  "") ;;
  --aprobar) aprobar=1 ;;
  --modo) [[ "${3:-}" =~ ^(auto|manual)$ ]] || { echo "$uso" >&2; exit 64; }; modo_nuevo=$3 ;;
  *) echo "$uso" >&2; exit 64 ;;
esac

conf="$HOME/.config/bakery-cd"
estado="${XDG_STATE_HOME:-$HOME/.local/state}/bakery-cd"
mkdir -p "$estado"
# shellcheck source=/dev/null
source "$conf/maquina.conf" || exit 78
vivo="$LATIDOS/cd"
mkdir -p "$vivo" || exit 73
log="$vivo/$proyecto.log"
RAMA=verde DESPLEGAR="" SALUD="" RESPALDAR="" FRENO="" USA=()
# shellcheck source=/dev/null
source "$conf/$proyecto.conf" || exit 78
[[ -n "$DESPLEGAR" && -d "${DIR:-}/.git" ]] || { echo "$proyecto.conf: falta DESPLEGAR o DIR no es un clon" >&2; exit 78; }

[[ -n "$modo_nuevo" ]] && echo "$modo_nuevo" > "$estado/$proyecto.modo"
modo=$(cat "$estado/$proyecto.modo" 2>/dev/null)
[[ "$modo" == auto ]] || modo=manual

exec 9>"$estado/$proyecto.lock"
if (( aprobar )) || [[ -n "$modo_nuevo" ]]; then
  # Desde el panel: espera a que termine la corrida de cron en vez de perderse
  flock -w 900 9 || { echo "$(date -Is) otra corrida no soltó el candado en 15 min" >> "$log"; exit 75; }
else
  flock -n 9 || exit 0
fi
inicio=$(date +%s) despliegue=$(date +%s) pendiente="" motivo=""

# El panel lee el log en vivo: pasado de 512 KB se queda con sus últimos 2000 renglones
if (( $(stat -c %s "$log" 2>/dev/null || echo 0) > 524288 )); then
  tail -n 2000 "$log" > "$log.tmp" && mv "$log.tmp" "$log"
fi

git_() { git -C "$DIR" "$@"; }

publicar() {  # publicar ETAPA: lo que muestra el panel (etapa vacía = en reposo)
  python3 -I "$AGENTE" despliegue "$proyecto" --modo="$modo" --etapa="$1" --desplegado="$(git_ rev-parse HEAD 2>/dev/null)" \
    --pendiente="$pendiente" --motivo="$motivo" --carpeta="$LATIDOS" >/dev/null 2>> "$log"
}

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
  (( $1 )) && motivo=$2  # una falla se lee en la fila del panel sin abrir el log
  publicar ""
  exit "$1"
}

esperar() {  # esperar MOTIVO: el commit nuevo queda pendiente hasta «Desplegar ya» (--aprobar); el agente avisa
  pendiente=$nuevo motivo=$1
  terminar 0 "$corto espera visto bueno: $1"
}

correr() {  # correr ETAPA COMANDO [DETALLE]: en DIR, salida al log
  [[ -z "$2" ]] && return 0
  echo "$(date -Is) $1${3:+ $3}" >> "$log"
  publicar "$1"
  (cd "$DIR" && CD_INICIO="$despliegue" bash -c "$2") >> "$log" 2>&1
}

git_ fetch -q origin "$RAMA" 2>> "$log" || terminar 0 "sin rama $RAMA en origin todavía (o sin red)"
actual=$(git_ rev-parse HEAD)
nuevo=$(git_ rev-parse FETCH_HEAD)
corto=${nuevo:0:7}
[[ "$actual" == "$nuevo" ]] && terminar 0 "al día en $corto"

[[ -z "$(git_ status --porcelain --untracked-files=no)" ]] || terminar 1 "$DIR tiene cambios sin commit: no se despliega"
git_ merge-base --is-ancestor "$actual" "$nuevo" || terminar 1 "$RAMA ($corto) no desciende de lo desplegado (${actual:0:7}): revisar a mano"
if (( ! aprobar )); then
  [[ "$(cat "$estado/$proyecto.fallido" 2>/dev/null)" == "$nuevo" ]] && terminar 1 "$corto falló y se revirtió; espera un commit nuevo en $RAMA"
  if [[ -n "$FRENO" ]]; then
    rutas=$(git_ diff --name-only "$actual" "$nuevo" | grep -E "$FRENO" | head -3 | paste -sd, -)
    [[ -n "$rutas" ]] && esperar "toca $rutas"
  fi
  [[ "$modo" == manual ]] && esperar "modo manual"
fi

echo "$(date -Is) $corto: $( (( aprobar )) && echo "aprobado desde el panel" || echo "modo automático")" >> "$log"
correr respaldar "$RESPALDAR" || terminar 1 "falló el respaldo; $corto sin desplegar"

despliegue=$(date +%s)
git_ -c advice.detachedHead=false checkout -q --detach "$nuevo" 2>> "$log" || terminar 1 "no se pudo cambiar a $corto"
if correr desplegar "$DESPLEGAR" "$corto" && correr salud "$SALUD"; then
  rm -f "$estado/$proyecto.fallido"
  terminar 0 "desplegado $corto: $(git_ log -1 --format=%s | cut -c1-120)"
fi

# Reversa
echo "$nuevo" > "$estado/$proyecto.fallido"
despliegue=$(date +%s)
git_ -c advice.detachedHead=false checkout -q --detach "$actual" 2>> "$log"
if correr reversa "$DESPLEGAR" "a ${actual:0:7}" && correr salud "$SALUD"; then
  terminar 1 "$corto falló; revertido a ${actual:0:7}"
fi
terminar 2 "$corto falló y la reversa a ${actual:0:7} también: revisar a mano"
