# Configuration et fonctions partagées par le lanceur CLIPFARM
# (start.ps1, service.ps1, dashboard.ps1).

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

$Root        = Split-Path -Parent $PSScriptRoot
$BackendDir  = Join-Path $Root 'backend'
$FrontendDir = Join-Path $Root 'frontend'
$RunDir      = Join-Path $PSScriptRoot '.run'
$LogFile     = Join-Path $BackendDir 'logs\clipfarm.log'
if (-not (Test-Path $RunDir)) { New-Item -ItemType Directory -Path $RunDir | Out-Null }

# Windows Terminal affiche tous les symboles ; l'ancienne console (conhost) non.
$IsWT = [bool]$env:WT_SESSION
if ($IsWT) {
    $G = @{ Ok = '✔'; Fail = '✖'; Warn = '▲'; Info = '•'; Dot = '●'; Run = '▶'; Full = '█'; Empty = '░'; Line = '─'
            Spin = @('⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏') }
} else {
    $G = @{ Ok = '√'; Fail = 'x'; Warn = '!'; Info = '-'; Dot = '*'; Run = '>'; Full = '#'; Empty = '.'; Line = '-'
            Spin = @('|', '/', '-', '\') }
}

# --- Python / Node -----------------------------------------------------------

function Resolve-Python {
    # Environnement virtuel : .venv à la racine (prioritaire), sinon backend\venv.
    foreach ($dir in @((Join-Path $Root '.venv\Scripts'), (Join-Path $BackendDir 'venv\Scripts'))) {
        if (Test-Path (Join-Path $dir 'python.exe')) {
            return @{ Python = (Join-Path $dir 'python.exe'); Celery = (Join-Path $dir 'celery.exe'); Scripts = $dir }
        }
    }
    $py = Get-Command python -ErrorAction SilentlyContinue
    $ce = Get-Command celery -ErrorAction SilentlyContinue
    return @{
        Python  = $(if ($py) { $py.Source } else { $null })
        Celery  = $(if ($ce) { $ce.Source } else { $null })
        Scripts = $null
    }
}

function Initialize-ServiceEnv($Py) {
    # Les outils du venv (deno pour yt-dlp, celery...) doivent être dans le PATH des services.
    if ($Py.Scripts) { $env:PATH = "$($Py.Scripts);$env:PATH" }
    $env:PYTHONUNBUFFERED = '1'      # sinon les logs arrivent par paquets
    $env:PYTHONIOENCODING = 'utf-8'
    $env:NO_COLOR = '1'
}

function Get-ClipfarmServices($Py) {
    $node = Get-Command node -ErrorAction SilentlyContinue
    [ordered]@{
        django = @{
            Key = 'django'; Title = 'Django API'; TabColor = '#16A34A'; Fg = 'Green'
            Port = 8000; Url = 'http://localhost:8000'; Cwd = $BackendDir
            Exe = $Py.Python; Args = @('manage.py', 'runserver'); NeedsCelery = $false
            Ready = 'Starting development server|Quit the server'
        }
        worker = @{
            Key = 'worker'; Title = 'Celery worker'; TabColor = '#EA580C'; Fg = 'DarkYellow'
            Port = $null; Url = $null; Cwd = $BackendDir
            Exe = $Py.Celery; Args = @('-A', 'config', 'worker', '-l', 'info', '-c', '2', '-P', 'threads'); NeedsCelery = $true
            Ready = '\bready\.'
        }
        beat = @{
            Key = 'beat'; Title = 'Celery beat'; TabColor = '#9333EA'; Fg = 'Magenta'
            Port = $null; Url = $null; Cwd = $BackendDir
            Exe = $Py.Celery; Args = @('-A', 'config', 'beat', '-l', 'info'); NeedsCelery = $true
            Ready = 'beat: Starting|is starting'
        }
        frontend = @{
            Key = 'frontend'; Title = 'Frontend'; TabColor = '#2563EB'; Fg = 'Cyan'
            Port = 5173; Url = 'http://localhost:5173'; Cwd = $FrontendDir
            # Vite lancé directement (sans npm.cmd) : Ctrl+C ne demande pas « Terminer le programme de commandes ? ».
            Exe = $(if ($node) { $node.Source } else { 'node' }); Args = @('node_modules\vite\bin\vite.js'); NeedsCelery = $false
            Ready = 'ready in|Local:'
        }
    }
}

# --- Réseau ----------------------------------------------------------------

function Test-Port([int]$Port, [int]$TimeoutMs = 300) {
    # Vite peut n'écouter qu'en IPv6 (::1) : on teste les deux.
    foreach ($fam in @('InterNetwork', 'InterNetworkV6')) {
        $addr = if ($fam -eq 'InterNetwork') { '127.0.0.1' } else { '::1' }
        $client = New-Object Net.Sockets.TcpClient ([Net.Sockets.AddressFamily]::$fam)
        try {
            $iar = $client.BeginConnect($addr, $Port, $null, $null)
            if ($iar.AsyncWaitHandle.WaitOne($TimeoutMs) -and $client.Connected) { return $true }
        } catch {
        } finally { $client.Close() }
    }
    return $false
}

# --- État des services (fichiers launcher\.run\<service>.json) -------------

function Set-ServiceState([string]$Key, [string]$State) {
    $data = @{ pid = $PID; state = $State; since = (Get-Date).ToString('o') }
    $data | ConvertTo-Json -Compress | Set-Content -Path (Join-Path $RunDir "$Key.json") -Encoding UTF8
}

function Get-ServiceState([string]$Key) {
    $file = Join-Path $RunDir "$Key.json"
    if (-not (Test-Path $file)) { return $null }
    try { $s = Get-Content $file -Raw | ConvertFrom-Json } catch { return $null }
    $proc = Get-Process -Id $s.pid -ErrorAction SilentlyContinue
    $alive = $proc -and $proc.ProcessName -match 'powershell|pwsh'
    return [pscustomobject]@{
        Pid   = [int]$s.pid
        State = $(if ($alive) { $s.state } else { 'closed' })
        Since = [datetime]$s.since
        Alive = [bool]$alive
    }
}

# --- Affichage ---------------------------------------------------------------

function Format-Duration([TimeSpan]$Span) {
    if ($Span.TotalSeconds -lt 60) { return '{0} s' -f [int][math]::Floor($Span.TotalSeconds) }
    if ($Span.TotalMinutes -lt 60) { return '{0} min {1:00} s' -f [int][math]::Floor($Span.TotalMinutes), $Span.Seconds }
    return '{0} h {1:00} min' -f [int][math]::Floor($Span.TotalHours), $Span.Minutes
}

function Get-ProgressBar([double]$Fraction, [int]$Width = 20) {
    $Fraction = [math]::Max([double]0, [math]::Min([double]1, $Fraction))
    $full = [int][math]::Round($Fraction * $Width)
    return ($G.Full * $full) + ($G.Empty * ($Width - $full))
}

function Write-Title([string]$Text, [string]$Color = 'Cyan') {
    $width = [math]::Max(40, [math]::Min(78, [Console]::WindowWidth - 4))
    Write-Host ''
    Write-Host ('  ' + ($G.Line * $width)) -ForegroundColor DarkGray
    Write-Host "   $Text" -ForegroundColor $Color
    Write-Host ('  ' + ($G.Line * $width)) -ForegroundColor DarkGray
    Write-Host ''
}
