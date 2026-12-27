# Revisa que Windows llegue a los servicios del WSL por 127.0.0.1. De ese paso (wslrelay.exe) depende todo lo que
# `tailscale serve` publica del WSL: si no arranca, los contenedores siguen sanos, pero por el tailnet dan 502.
# Solo revisa: si falla lanza un error, y el latido de job.ps1 hace que el agente avise por ntfy. Alta y arreglo en
# remote/README.md, «Paso de Windows al WSL».
param(
    # Basta con que conteste uno: así, un solo contenedor caído no se confunde con el paso roto
    [int[]]$Puertos = @(8096, 8091, 5678),
    # Unos minutos de margen: al arrancar, Docker tarda en levantar todo
    [int]$Intentos = 8,
    [int]$Pausa = 30
)
for ($i = 1; $i -le $Intentos; $i++) {
    foreach ($p in $Puertos) {
        curl.exe -s -m 5 -o NUL "http://127.0.0.1:$p/"  # cualquier respuesta HTTP da código 0
        if ($LASTEXITCODE -eq 0) { "Windows llega al WSL (puerto $p, intento $i)"; return }
    }
    if ($i -lt $Intentos) { Start-Sleep $Pausa }
}
$relevos = @(Get-Process wslrelay -ErrorAction SilentlyContinue).Count
throw "Windows no llega al WSL por los puertos $($Puertos -join ', ') (procesos wslrelay: $relevos). Por Tailscale, lo del WSL da 502"
