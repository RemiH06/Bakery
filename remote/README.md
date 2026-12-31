# Acceso remoto a Pixilate

Scripts por plataforma: [`windows/`](windows/) (Pixilate: `pixilate-setup.ps1`, `job.ps1`) y [`debian/`](debian/) (las Pi: `pi-setup.sh`, `agente-setup.sh` y `ntfy-setup.sh`). `aerilate.pub` es común.

Aerilate entra a Pixilate por SSH dentro de Tailscale: sin abrir puertos en el router, funciona con CGNAT, en redes ajenas (escuela, cafeterías) y también en casa (en la misma red Tailscale conecta directo por la LAN, sin dar la vuelta por internet).

```
Aerilate ──Tailscale + SSH :22──▶ Pixilate (RTX 3060)
```

Más adelante (opcional): una Raspberry siempre encendida despierta a Pixilate por Wake-on-LAN si está apagada.

## 1. Pixilate (una vez)

1. Clonar este repo en Pixilate. `remote/aerilate.pub` es la llave pública de Aerilate (pública por diseño: sin ella no se puede entrar a nada).
2. PowerShell como administrador, desde la raíz del repo:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\remote\windows\pixilate-setup.ps1
   ```
   Abre la URL que imprime Tailscale e inicia sesión. Anota el usuario SSH del resumen.

## 2. Aerilate

```powershell
winget install --id Tailscale.Tailscale -e
```

Inicia sesión con la misma cuenta de Tailscale y agrega a `~/.ssh/config` (fuera del repo):

```
Host pixilate
    HostName <nombre de Pixilate en Tailscale>
    User <usuario que imprimió el script>
```

Prueba: `ssh pixilate nvidia-smi`.

## Trabajos largos

Cerrar SSH mata lo que se lanzó en la sesión. `job.ps1` (corre en Pixilate) lo lanza como tarea programada que sigue aunque Aerilate se apague:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\remote\windows\job.ps1 start <nombre> <carpeta> "<comando>"
# -AtStartup: además al arrancar Windows · -Diario HH:mm: cada día a esa hora, sin lanzarlo ahora · -Cada <min>
# -Proyecto mapo -Proceso respaldo (con -Diario o -Cada): deja un latido al terminar (ver "Procesos y latidos")
# list · log <nombre> -Tail 50 · stop <nombre> (la borra) · kill <nombre> (la detiene y la deja registrada)
```

Logs en `~\bakery-jobs\<nombre>.log`. Si el comando lanza un error, queda en el log y la tarea termina con código 1 (antes el log se quedaba en «inicio»).

### Paso de Windows al WSL

Lo que `tailscale serve` publica del WSL pasa por `wslrelay.exe`, que nace con la máquina virtual. En un arranque muy cargado puede no iniciar: los contenedores quedan sanos y lo del túnel de Cloudflare sigue (vive dentro del WSL), pero todo lo del WSL da 502 por Tailscale. `windows-a-wsl.ps1` lo revisa cada 10 min y, si falla durante unos 4 min, llega el aviso por ntfy. Alta, desde el clon:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\remote\windows\job.ps1 start windows-a-wsl $PWD "& .\remote\windows\windows-a-wsl.ps1" -Cada 10 -Proyecto bakery -Proceso windows-a-wsl -Usa bakery.wsl-debian
```

- **Confirmar:** `Get-Process wslrelay` no da nada, y el puerto contesta dentro del WSL pero no desde Windows.
- **Arreglar:** reiniciar el WSL, que corta un par de minutos todos sus servicios. Docker primero, para que las bases cierren bien:

```powershell
wsl -d Debian -u root -- systemctl stop docker.socket docker
wsl --shutdown
Start-ScheduledTask bakery-wsl-debian
```

## 3. Wake-on-LAN (opcional, cuando el clúster esté armado)

El script ya deja lista la tarjeta de red si Pixilate tiene cable. Falta el BIOS (Asus B550, `Supr` al arrancar): `Advanced > APM Configuration`: `ErP Ready = Disabled`, `Power On By PCI-E = Enabled`. En la Pi:

```bash
remote/debian/pi-setup.sh AA:BB:CC:DD:EE:FF   # la MAC del resumen
```

Desde Aerilate: `ssh <pi> wake-pixilate`, esperar ~1 min, `ssh pixilate`. Apagar al terminar: `ssh pixilate "shutdown /s /t 0"`.

## 4. Agente de máquina (cada Pi)

Para la hoja "Máquinas" del panel de los Bakers. En la Pi, con `agente.py` y este script en la misma carpeta (o desde un clon):

```bash
sudo remote/debian/agente-setup.sh   # la primera vez deja /etc/bakery-agente.toml: llénalo y vuelve a correrlo
```

Crea el usuario `bakery-agente` (sin shell ni home, en `systemd-journal` para leer logs), copia el agente a `/opt/bakery-agente` (de root: el usuario de siempre no puede cambiar el código del servicio), genera la regla de polkit que solo le deja iniciar, detener y reiniciar las unidades de `acciones`, instala la unidad `bakery-agente` endurecida (`NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`, 128 MB) y la publica solo al tailnet en el 8094. Volver a correrlo al actualizar el agente o cambiar `acciones`. Verificar: `sudo -u bakery-agente systemctl --no-ask-password restart ssh` debe dar `Access denied`. Apagar: `sudo tailscale serve --https=8094 off && sudo systemctl disable --now bakery-agente`.

### El panel desde una Pi

Con `pagina = "/opt/bakery-agente/web"` y `panel = "https://<pixilate>.<tailnet>.ts.net:8093"` en `/etc/bakery-agente.toml`, el agente sirve también la página del panel en `https://<pi>.<tailnet>.ts.net:8094`: con Pixilate apagada sigue mostrando las máquinas y el botón para despertarla. Lo de cada máquina sale de su agente; la cola, las notas, Doll y Wicker se los pide el navegador al panel de Pixilate, así que esas hojas necesitan que esté encendida. Hacen falta tres cosas:

- En la Pi, `[agentes]` con Pixilate: `pixilate = "https://<pixilate>.<tailnet>.ts.net:8093"`.
- En `~\.bakers\agente.toml` de Pixilate, `origenes = ["https://<pi>.<tailnet>.ts.net:8094"]`: sin eso el panel no contesta a otra página. Reiniciar `panel`.
- Correr `agente-setup.sh` desde un clon o con `web/` junto a `agente.py`. La página es una copia: al cambiar `bakers/src/bakers/web/`, volver a correrlo.

### Procesos y latidos

El panel ordena todo en cuatro niveles: Bakery (la opción «Bakery (todas)» del menú de máquinas) > máquina > proyecto > proceso. Un **proceso** es un trabajo programado que deja un latido al terminar: un JSON en `/var/lib/bakery/latidos/` (Linux) o `~\.bakers\latidos\` (Windows) con su proyecto, proceso, código de salida y cada cuánto debe correr. El agente lo marca `bien`, `falló` o `atrasado` (pasó medio periodo de más, y al menos una hora) y avisa por ntfy una vez por cambio, también cuando vuelve a terminar bien. Durante 30 min tras arrancar no avisa atrasos: los timers se están poniendo al día.

Cada latido suma su corrida (inicio, fin, código y un resumen de hasta 200 caracteres) a `<proyecto>.<proceso>.jsonl` en la misma carpeta, con tope de 1000 por proceso; el botón «Corridas» del panel muestra las últimas 100 con su duración. En systemd el inicio sale de `systemctl show` de la propia unidad (funciona aislada, si deja `AF_UNIX`) y el resumen de una falla es el resultado de systemd (`timeout`, `oom-kill`); en `job.ps1`, el resumen es el último renglón del comando o el mensaje de su excepción: nada de secretos en ese renglón.

- Unidad de systemd (de sistema o de usuario): `ExecStopPost=/usr/bin/python3 -I /opt/bakery-agente/agente.py latido PROYECTO PROCESO --cada 1d --unidad %N`. Corre aunque la unidad falle y toma el código de `SERVICE_RESULT` y `EXIT_STATUS`. Con `ProtectSystem=strict`, sumar `-/var/lib/bakery/latidos` a `ReadWritePaths`. `--sin-aviso-falla` si el proyecto ya avisa sus fallas (solo se avisan atrasos).
- Unidad de otro proyecto, sin tocar su repo: la misma línea en un drop-in, p. ej. `~/.config/systemd/user/<unidad>.service.d/bakery-latido.conf` con `[Service]`, `ReadWritePaths=` y `ExecStopPost=`. El despliegue del proyecto reescribe la unidad pero no el drop-in.
- Tarea de Windows: `job.ps1 start ... -Diario 04:00 -Proyecto tabularium -Proceso respaldo`.
- Servicio que corre siempre (un compose del WSL) y no deja latido: `remote/debian/salud.sh PROYECTO` corre cada 5 min el comando `SALUD` de `~/.config/bakery-cd/PROYECTO.conf` (la misma configuración que `cd.sh`) y deja `PROYECTO.salud` con su último renglón como resumen, al cambiar y si no una vez por hora. Alta: `cd-setup.sh AGENTE LATIDOS --salud PROYECTO`.
- Tarea de `job.ps1` o unidad que debe estar corriendo (la cola, el panel): `siempre = ["cola", "panel"]` en la configuración del agente. Avisa por ntfy si una lleva 10 min sin correr o ya no está registrada (`job.ps1 stop` la borra), y cuando regresa. No deja latido: es para lo que no termina.
- De qué depende: `--usa PROYECTO.PROCESO` en el latido (se repite) o `-Usa 'bakery.cola,bakery.bakers'` en `job.ps1` (entre comillas: sin ellas PowerShell parte la coma). También vale un servicio sin latido, como `bakery.bakers`. Son las flechas del botón «Grafo» de «Bakery (todas)»: cada ficha se arrastra o se mueve con el teclado, y su lugar se guarda en ese navegador. Si nadie reporta lo declarado, sale como ficha hueca («no se ve»). «Correr ya» aparece en los procesos que están en `acciones` de su máquina.
- Cron u otro: `agente.py latido PROYECTO PROCESO --cada 1d --codigo $?` (con `--inicio` como `date +%s` para que tenga duración, `--resumen` si hay algo que decir, y `--carpeta` si escribe en otra máquina, como el WSL a `/mnt/c/Users/<usuario>/.bakers/latidos`).

`agente-setup.sh` crea la carpeta (grupo `bakery-latidos`, setgid) y mete ahí a quien corrió sudo. Sus unidades de usuario lo ven tras reiniciar su manager. Los servicios sin latido toman su proyecto de `[proyecto]` en la configuración del agente (patrones de fnmatch, p. ej. `"mapo-*" = "mapo"`); el resto es de Bakery. Un latido sin servicio en la lista (una unidad de usuario) aparece igual, con su log del journal.

### Cuentas para Bakerland

Algunas salas enseñan lo que solo se sabe por dentro de un servicio. [`cuentas.py`](debian/cuentas.py) lo resume en `LATIDOS/cuentas/<cuál>.json` y el agente lo sirve en `/api/cuentas`. Solo lee, y de cada servicio saca lo mínimo:

| Cuenta | De dónde | Qué deja |
|---|---|---|
| `avisos` | la caché de ntfy | cuántos por tema en un día y en tres, y la hora del último; nunca su título ni su texto |
| `ryoko` | su SQLite | el viaje vigente más barato de cada ruta activa |
| `proun` | `docker exec` en su contenedor | cuántos fondos hay entre todos y la hora del último; nunca de quién ni cómo se llaman |

- **En una Pi con ntfy** lo instala `agente-setup.sh` como `bakery-cuentas.timer`, cada 10 min. Corre como el usuario `ntfy`, el único que puede abrir esa caché, sin red y sin ver sus llaves: el agente sigue sin poder leer un solo aviso.
- **En el WSL de Pixilate** va en el cron: `*/10 * * * * python3 -I <clon>/remote/debian/cuentas.py --carpeta /mnt/c/Users/<usuario>/.bakers/latidos/cuentas ryoko=$HOME/srv/ryoko/data/ryoko.db proun=proun-proun-1 2>/dev/null`.
- **Si una falla**, las demás siguen y su archivo se queda con la hora vieja: la sala lo dice. No deja latido porque nadie depende de estos números.

### Despliegue continuo (CD por jalado)

El CI de cada proyecto (GitHub Actions, sin secretos ni runner propio) adelanta la rama `verde` solo cuando las pruebas pasan en ese commit. Cada máquina la jala: `remote/debian/cd.sh PROYECTO` corre cada 5 min por cron (`cd-setup.sh AGENTE LATIDOS PROYECTO`), con su configuración en `~/.config/bakery-cd/PROYECTO.conf` (cabecera de `cd.sh`). Pasos: candado, fetch, freno y modo, respaldo, checkout, desplegar, salud; si algo falla, regresa al commit anterior y no reintenta el malo.

- **Modo:** `manual` por defecto: el commit nuevo queda esperando y el agente avisa por ntfy una vez. `auto`: se despliega solo, salvo que toque las rutas de `FRENO`. Se cambia con `cd.sh PROYECTO --modo auto|manual`; `--aprobar` despliega lo que espera (también un commit que falló, para reintentarlo).
- **Panel:** el proceso `despliegue` del proyecto trae «Desplegar ya», el botón «Automático» y «En vivo» (su log mientras corre). Las acciones con pregunta piden un segundo clic: el botón cambia a «Confirmar» por 8 s y la pregunta, y luego el resultado, salen en el renglón del proceso. Ya confirmado, se sombrea y dice «Desplegando…» hasta que la máquina reporta que terminó. No usa `confirm()`: un navegador que bloquea los diálogos lo regresa falso sin mostrar nada. Para eso el agente de la máquina necesita el comando en `[despliegues]` de su configuración, p. ej. en Pixilate `senku = ["wsl", "-d", "Debian", "-e", "/home/<usuario>/.local/lib/bakery-cd/cd.sh", "senku"]`. El agente solo agrega `--aprobar` o `--modo auto|manual`: nada de la petición llega al comando. En una Pi el agente corre como `bakery-agente` y el clon es de otro usuario: ahí va `proyecto = ["systemd"]` en `[despliegues]` de `/etc/bakery-agente.toml` y `sudo agente-setup.sh` instala `bakery-cd-desplegar@`, `bakery-cd-auto@` y `bakery-cd-manual@` (con el usuario que corrió sudo, salida al log del despliegue) y deja al agente solo arrancarlas por polkit. El cron de `cd-setup.sh` va en ese usuario, con `AGENTE=/opt/bakery-agente/agente.py` y `LATIDOS=/var/lib/bakery/latidos`.
- **Estado y log:** `cd.sh` los deja en `LATIDOS/cd/PROYECTO.json` (con `agente.py despliegue`) y `LATIDOS/cd/PROYECTO.log`, para que el agente los lea aunque `cd.sh` corra en el WSL. El log se recorta solo pasados 512 KB.
- **En vivo:** el agente abre `/api/eventos` (Server-Sent Events, hasta 8 pestañas a la vez): avisa al panel cuando cambia un latido o un despliegue, y con `?log=PROYECTO` manda el log renglón por renglón.

### Respaldos con copia en otra máquina

`remote/debian/respaldo.sh PROYECTO` vuelca, verifica, manda la copia por SSH y deja el latido `PROYECTO.respaldo`: si falla o deja de correr, llega el aviso. Qué se vuelca va en `~/.config/bakery-cd/PROYECTO.respaldo` (`VOLCAR`, `VERIFICAR`, `CADA`; ver la cabecera del script), así que sirve para cualquier base que sepa escribir su respaldo en la salida estándar.

```bash
./respaldo-setup.sh emisor PROYECTO HOST '45 4 * * *'              # donde corre el proyecto; imprime la llave pública
sudo ./respaldo-setup.sh receptor PROYECTO 7 'ssh-ed25519 AAAA...'  # donde queda la copia; 7 = cuántas guarda
```

- Una llave por proyecto, que en el destino solo puede correr `recibir-respaldo` para ese proyecto: no abre terminal, ni lee, ni borra. El sha256 se manda antes que el archivo, así que una conexión cortada no desplaza a una copia buena.
- El destino rechaza lo que lo dejaría con menos de 20 GB libres. Lo que no cambió no se vuelve a mandar.
- La copia no va cifrada: queda en `/srv/respaldos/PROYECTO`, legible solo para el usuario `respaldos` y root.
- Restaurar: `sudo cat /srv/respaldos/PROYECTO/<la más nueva>` hacia el `pg_restore` (o lo que use el proyecto). Un respaldo sin restaurar una vez no cuenta.

### Una máquina entera sin conexión

Cada agente puede vigilar a otras con `vigila = ["<nombre en el tailnet>"]` en su configuración: cada 5 min lee `tailscale status` y avisa si una lleva 10 min sin conexión, y otra vez cuando regresa. No pide permisos ni puertos entre máquinas. Si quien no tiene red es la propia máquina, no avisa de nadie. Límite: ntfy vive en `frambuesa-yi`, así que si cae ella, el aviso de Pixilate sale cuando ntfy vuelva a responder.

## 5. Avisos con ntfy (frambuesa-yi)

Notificaciones al teléfono para los proyectos que corren en la Pi. Un tema por proyecto:

```bash
sudo remote/debian/ntfy-setup.sh tabularium   # se puede volver a correr; no cambia contraseñas ni tokens que ya existen
```

Instala ntfy del repositorio oficial (verifica la huella de la llave antes de confiar en ella), lo deja en `127.0.0.1:8095` con `auth-default-access: deny-all` y lo publica solo al tailnet. Cada tema recibe un usuario de ntfy que solo puede escribir en él y un token en `~/.config/ntfy/TEMA.env` (600) del usuario que corrió sudo. El usuario `remi` solo lee; su contraseña queda en `/etc/ntfy/remi.txt` (de root). En el teléfono: app de ntfy (con Tailscale activo), servidor `https://frambuesa-yi.<tailnet>.ts.net:8095`, usuario `remi`, suscribirse al tema. Verificar: publicar sin token da 403. Los procesos de cada máquina avisan en el tema `bakery`: `sudo remote/debian/ntfy-setup.sh bakery` antes de `agente-setup.sh`, que copia el token a `/etc/bakery-agente.ntfy` (640, solo el agente); en Pixilate, el mismo archivo con la URL del tailnet y su ruta en `ntfy` de `~\.bakers\agente.toml`. Límite: si la Pi se apaga, nadie avisa. Apagar: `sudo tailscale serve --https=8095 off && sudo systemctl disable --now ntfy`.

Desde el 2026-11-14 las unidades de `frambuesa-yi` respetan `MemoryMax`: `cgroup_enable=memory` al final de `/boot/firmware/cmdline.txt` (original en `cmdline.txt.antes-cgroup`). Verificar: `cat /sys/fs/cgroup/cgroup.controllers` incluye `memory`.

## Seguridad

- sshd solo acepta llave (sin contraseña) y el firewall solo deja pasar 100.64.0.0/10 (Tailscale): desde la LAN por IP normal o desde internet no responde.
- Si Aerilate se pierde: quitarla del panel de Tailscale y borrar su línea en `C:\ProgramData\ssh\administrators_authorized_keys` de Pixilate.
