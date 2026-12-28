#!/usr/bin/env bash
# Instala o actualiza el agente de máquina de Bakery en una Pi (o cualquier Debian con systemd y polkit).
# Uso, en la máquina: sudo ./agente-setup.sh [ruta/a/agente.py]
#   Por defecto toma agente.py junto a este script o, en un clon del repo, bakers/src/bakers/agente.py.
# La primera vez deja una plantilla en /etc/bakery-agente.toml y se detiene: llénala y vuelve a correrlo.
# Cada vez que cambien `acciones` o `[despliegues]` en la configuración, volver a correrlo (rehace la regla de polkit).
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Córrelo con sudo" >&2; exit 1; }
aqui="$(cd "$(dirname "$0")" && pwd)"
origen="${1:-}"
[[ -n $origen ]] || for c in "$aqui/agente.py" "$aqui/../../bakers/src/bakers/agente.py"; do [[ -f $c ]] && origen="$c" && break; done
[[ -f ${origen:-} ]] || { echo "No encuentro agente.py; pásalo como argumento" >&2; exit 1; }
config=/etc/bakery-agente.toml
puerto=8094  # registrado en 48.SkillShot/PORTS.md

# Usuario propio, sin shell ni home: si el agente tuviera un error, no hereda los permisos de nadie.
# systemd-journal: leer el log de las unidades sin ser root.
id bakery-agente &>/dev/null || useradd --system --no-create-home --shell /usr/sbin/nologin bakery-agente
usermod -aG systemd-journal bakery-agente

# Latidos (ver `escribir_latido` en agente.py): los escriben las unidades de quien esté en bakery-latidos (y las de
# root); el agente solo los lee. setgid: cada latido nuevo queda del grupo, sea quien sea quien lo escriba.
dueno="${SUDO_USER:?córrelo con sudo desde tu usuario}"
getent group bakery-latidos >/dev/null || groupadd --system bakery-latidos
if ! id -nG "$dueno" | grep -qw bakery-latidos; then
  usermod -aG bakery-latidos "$dueno"
  echo "$dueno entra a bakery-latidos: sus unidades de usuario lo ven tras \`sudo systemctl restart user@$(id -u "$dueno")\`"
fi
install -d -o root -g root -m 755 /var/lib/bakery
install -d -o root -g bakery-latidos -m 2775 /var/lib/bakery/latidos

# Avisos: el token del tema `bakery` que deja `ntfy-setup.sh bakery`, legible solo para el agente
ntfy_origen="$(getent passwd "$dueno" | cut -d: -f6)/.config/ntfy/bakery.env"
[[ -f $ntfy_origen ]] && install -o root -g bakery-agente -m 640 "$ntfy_origen" /etc/bakery-agente.ntfy

# Copia de root: el usuario de siempre (con sudo) no puede cambiar el código que corre el servicio
install -d -o root -g root -m 755 /opt/bakery-agente
install -o root -g root -m 644 "$origen" /opt/bakery-agente/agente.py
# Avisos por tema para Bakerland (cuentas.py): los cuenta el usuario de ntfy, el único que puede abrir su caché, y al
# agente solo le deja números y nombres de tema. Sin red y sin ver las cuentas ni los tokens de ntfy.
if [[ -f "$aqui/cuentas.py" ]] && id ntfy &>/dev/null; then
  install -o root -g root -m 644 "$aqui/cuentas.py" /opt/bakery-agente/cuentas.py
  install -d -o ntfy -g bakery-agente -m 750 /var/lib/bakery/latidos/cuentas
  cat > /etc/systemd/system/bakery-cuentas.service <<EOF
[Unit]
Description=Cuentas para Bakerland: cuántos avisos salieron por tema

[Service]
Type=oneshot
User=ntfy
Group=bakery-agente
UMask=0027
ExecStart=/usr/bin/python3 -I /opt/bakery-agente/cuentas.py --carpeta /var/lib/bakery/latidos/cuentas avisos=/var/cache/ntfy/cache.db
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/bakery/latidos/cuentas
InaccessiblePaths=-/etc/ntfy -/var/lib/ntfy
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
PrivateNetwork=yes
RestrictAddressFamilies=AF_UNIX
RestrictNamespaces=yes
MemoryMax=64M
EOF
  cat > /etc/systemd/system/bakery-cuentas.timer <<EOF
[Unit]
Description=Cuentas para Bakerland cada 10 min

[Timer]
OnBootSec=2min
OnUnitActiveSec=10min

[Install]
WantedBy=timers.target
EOF
fi

# La página del panel, si viene junto a agente.py: solo se sirve con `pagina` y `panel` en la configuración
if [[ -f "$(dirname "$origen")/web/index.html" ]]; then
  rm -rf /opt/bakery-agente/web
  cp -r --no-preserve=all "$(dirname "$origen")/web" /opt/bakery-agente/web
  chmod -R u=rwX,go=rX /opt/bakery-agente/web
fi

if [[ ! -f $config ]]; then
  cat > "$config" <<EOF
# Agente de máquina de Bakery (ver la cabecera de agente.py). Sin \`usuarios\` no arranca.
nombre = "$(hostname)"
usuarios = []      # logins del tailnet que pueden entrar, p. ej. ["alguien@github"]
origenes = []      # el panel, p. ej. ["https://<pixilate>.<tailnet>.ts.net:8093"]
servicios = []     # unidades de systemd que se muestran, sin .service
acciones = []      # las que se pueden iniciar, detener y reiniciar (también en servicios)
# pagina = "/opt/bakery-agente/web"  # servir aquí también el panel; \`panel\` es el que tiene cola y notas
# panel = "https://<pixilate>.<tailnet>.ts.net:8093"
# ntfy = "/etc/bakery-agente.ntfy"  # avisos de procesos que fallan o dejan de correr (lo copia este script)

[proyecto]
# adguardhome = "spidernet"        # a qué proyecto va cada servicio sin latido (fnmatch); el resto es de Bakery

[ordenes]
# despertar-pixilate = ["/usr/local/bin/wake-pixilate"]

[despliegues]
# tabularium = ["systemd"]          # CD con cd.sh: «Desplegar ya» y el modo desde el panel (ver remote/README.md)
EOF
  chown root:bakery-agente "$config"; chmod 640 "$config"
  echo "Plantilla en $config: llénala y vuelve a correr este script."
  exit 0
fi
chown root:bakery-agente "$config"; chmod 640 "$config"

# La configuración la valida el mismo agente (falla aquí y no al arrancar el servicio). Renglón 1: las unidades de
# `acciones`; renglón 2: las de los despliegues por systemd (`proyecto = ["systemd"]` en [despliegues]).
unidades="$(python3 -I - "$config" <<'EOF'
import sys
sys.path.insert(0, "/opt/bakery-agente")
import agente
cfg = agente.cargar(__import__("pathlib").Path(sys.argv[1]))
if not cfg.usuarios:
    sys.exit("Falta `usuarios` en la configuración")
print(" ".join(f'"{a}.service"' for a in cfg.acciones))
print(" ".join(f'"bakery-cd-{q}@{p}.service"' for p, argv in cfg.despliegues.items() if argv == agente.SYSTEMD
               for q in agente.SUFIJOS))
EOF
)"
acciones="$(sed -n 1p <<< "$unidades")"
despliegues="$(sed -n 2p <<< "$unidades")"

# CD (remote/debian/cd.sh): «Desplegar ya» y el modo desde el panel. Una plantilla por acción, con el usuario que
# corrió sudo (dueño de los clones y de ~/.local/lib/bakery-cd); el agente solo puede arrancarlas (polkit, abajo) y
# no elige ningún argumento: el proyecto es el nombre de la instancia y cd.sh lo valida.
casa="$(getent passwd "$dueno" | cut -d: -f6)"
install -d -o "$dueno" -g bakery-latidos -m 2775 /var/lib/bakery/latidos/cd
for par in "desplegar:--aprobar" "auto:--modo auto" "manual:--modo manual"; do
  cat > "/etc/systemd/system/bakery-cd-${par%%:*}@.service" <<EOF
[Unit]
Description=CD de Bakery: ${par%%:*} %i (cd.sh, pedido desde el panel)

[Service]
Type=oneshot
User=$dueno
Group=$dueno
SupplementaryGroups=bakery-latidos
# systemctl --user de los despliegues (Tabularium) necesita el bus del usuario
Environment=XDG_RUNTIME_DIR=/run/user/$(id -u "$dueno")
ExecStart=$casa/.local/lib/bakery-cd/cd.sh %i ${par#*:}
StandardOutput=append:/var/lib/bakery/latidos/cd/%i.log
StandardError=append:/var/lib/bakery/latidos/cd/%i.log
EOF
done

# polkit: el agente puede iniciar, detener y reiniciar solo las unidades de `acciones`, sin sudo (el servicio
# corre con NoNewPrivileges, que de todos modos impediría sudo)
cat > /etc/polkit-1/rules.d/50-bakery-agente.rules <<EOF
// Generado por agente-setup.sh de Bakery: no editar a mano, cambiar \`acciones\` en $config y volver a correrlo.
polkit.addRule(function (action, subject) {
  if (action.id == "org.freedesktop.systemd1.manage-units" && subject.user == "bakery-agente") {
    var unidades = [${acciones// /, }];
    var verbos = ["start", "stop", "restart"];
    if (unidades.indexOf(action.lookup("unit")) >= 0 && verbos.indexOf(action.lookup("verb")) >= 0) {
      return polkit.Result.YES;
    }
    // Despliegues: solo arrancarlos (no detener uno a medias)
    var despliegues = [${despliegues// /, }];
    if (despliegues.indexOf(action.lookup("unit")) >= 0 && action.lookup("verb") == "start") {
      return polkit.Result.YES;
    }
    return polkit.Result.NO;
  }
});
EOF
chmod 644 /etc/polkit-1/rules.d/50-bakery-agente.rules

cat > /etc/systemd/system/bakery-agente.service <<EOF
[Unit]
Description=Agente de máquina de Bakery (panel, solo tailnet)
After=network-online.target
Wants=network-online.target

[Service]
User=bakery-agente
Group=bakery-agente
ExecStart=/usr/bin/python3 -I /opt/bakery-agente/agente.py --puerto $puerto
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
RestrictNamespaces=yes
LockPersonality=yes
MemoryMax=128M

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable bakery-agente.service >/dev/null
systemctl restart bakery-agente.service
if [[ -f /etc/systemd/system/bakery-cuentas.timer ]]; then
  systemctl enable --now bakery-cuentas.timer >/dev/null
  systemctl start bakery-cuentas.service || echo "Las cuentas de avisos fallaron: journalctl -u bakery-cuentas" >&2
fi
# Solo al tailnet; tailscale serve agrega Tailscale-User-Login, que el agente exige
tailscale serve --bg --https=$puerto http://127.0.0.1:$puerto >/dev/null
sleep 1
systemctl --no-pager --lines=3 status bakery-agente.service | head -5
codigo=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$puerto/api/maquina || true)
echo "Sin identidad del tailnet responde $codigo (debe ser 403)."
echo "Apagar: sudo tailscale serve --https=$puerto off && sudo systemctl disable --now bakery-agente"
