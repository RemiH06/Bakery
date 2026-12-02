<#
.SYNOPSIS
  Da de alta un proyecto como cliente de Wicker y escribe su URL y su llave en el .env del proyecto.

.DESCRIPTION
  Corre en Aerilate. Por SSH le pide a la administración de Wicker (127.0.0.1:8066 de Pixilate, con
  el mismo secreto que usa el panel) un cliente nuevo, y agrega WICKER_URL y WICKER_KEY al archivo
  dado. La llave no se imprime. Se niega si el archivo ya trae WICKER_KEY o si git no lo ignora.
  Cuotas, nivel y baja se cambian después en la hoja Wicker del panel.

.EXAMPLE
  .\wicker-cliente.ps1 -Nombre linneo -Nivel bajo -FichasDia 300000 -Archivo ..\..\..\35.LinNeo\.env

.EXAMPLE
  # Un proyecto que corre en el Docker del WSL de Pixilate, en la red `wicker`:
  .\wicker-cliente.ps1 -Nombre bot -Archivo .\.env -Url http://wicker:8064/v1
#>
param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9][a-z0-9_-]{0,39}$')][string]$Nombre,
  [ValidateSet('alto', 'medio', 'bajo')][string]$Nivel = 'bajo',
  [ValidateRange(1, [int]::MaxValue)][int]$PorMinuto,
  [ValidateRange(1, [int]::MaxValue)][int]$FichasDia,
  [Parameter(Mandatory)][string]$Archivo,
  # Base que se escribe en el archivo. Sin ella, el 8063 de Pixilate por el tailnet.
  [string]$Url,
  [string]$Pixilate = 'pixilate'
)
$ErrorActionPreference = 'Stop'

$dir = Split-Path -Parent $Archivo
$ruta = Join-Path (Resolve-Path ($dir ? $dir : '.')) (Split-Path -Leaf $Archivo)

if ((Test-Path $ruta) -and (Select-String -Path $ruta -Pattern '^\s*WICKER_KEY=' -Quiet)) {
  throw "$ruta ya tiene WICKER_KEY. Revoca el cliente viejo en el panel y borra la línea antes."
}
# Un archivo rastreado o sin regla en .gitignore terminaría con la llave en git.
git -C (Split-Path -Parent $ruta) rev-parse --is-inside-work-tree 2>$null | Out-Null
if ($LASTEXITCODE -eq 0) {
  git -C (Split-Path -Parent $ruta) check-ignore -q -- $ruta
  if ($LASTEXITCODE -ne 0) { throw "git no ignora $ruta (o ya lo rastrea): agrégalo al .gitignore antes." }
}

$datos = [ordered]@{ nombre = $Nombre; nivel = $Nivel }
if ($PSBoundParameters.ContainsKey('PorMinuto')) { $datos.por_minuto = $PorMinuto }
if ($PSBoundParameters.ContainsKey('FichasDia')) { $datos.fichas_dia = $FichasDia }
$cuerpo = $datos | ConvertTo-Json -Compress

# Corre en el Windows de Pixilate. Va codificado para no pelear con tres capas de comillas.
$remoto = @'
$ErrorActionPreference = 'Stop'
# Sin esto, la barra de progreso de PowerShell llega como CLIXML por el error estándar.
$ProgressPreference = 'SilentlyContinue'
$s = (Get-Content -Raw "$env:USERPROFILE\bakers\wicker-admin-llave.txt").Trim()
try {
  $r = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8066/clientes -ContentType 'application/json' -Headers @{ Authorization = "Bearer $s" } -Body 'CUERPO'
} catch {
  [Console]::Error.WriteLine("Wicker: $($_.ErrorDetails.Message)")
  exit 1
}
$dns = (tailscale status --json | ConvertFrom-Json).Self.DNSName.TrimEnd('.')
@{ llave = $r.llave; dns = $dns } | ConvertTo-Json -Compress
'@.Replace('CUERPO', $cuerpo)
$codificado = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($remoto))

$salida = ssh $Pixilate "powershell -NoProfile -NonInteractive -EncodedCommand $codificado"
if ($LASTEXITCODE -ne 0) { throw "No se creó el cliente $Nombre (el error de Wicker va arriba)." }
$r = ($salida | Out-String) | ConvertFrom-Json
if (-not $Url) { $Url = "https://$($r.dns):8063/v1" }

try {
  $lineas = @('', "# Wicker: cliente $Nombre, nivel $Nivel ($(Get-Date -Format yyyy-MM-dd))", "WICKER_URL=$Url", "WICKER_KEY=$($r.llave)")
  [IO.File]::AppendAllLines($ruta, [string[]]$lineas)
} catch {
  throw "El cliente $Nombre ya existe en Wicker pero no se pudo escribir ${ruta}: revócalo en el panel. ($($_.Exception.Message))"
}

try {
  $m = Invoke-RestMethod -Uri "$Url/models" -Headers @{ Authorization = "Bearer $($r.llave)" } -TimeoutSec 15
  "Cliente $Nombre ($Nivel) listo en $ruta. Modelos: $($m.data.id -join ', ')."
} catch {
  "Cliente $Nombre ($Nivel) escrito en $ruta, pero $Url no respondió desde aquí ($($_.Exception.Message)). Normal si es una URL de la red de Docker."
}
