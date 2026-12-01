# Lanceur CLIPFARM : vérifie l'environnement étape par étape, applique les
# migrations, lance chaque service dans son propre onglet puis affiche le tableau de bord.
param([switch]$Classic)   # -Classic : fenêtres séparées au lieu des onglets Windows Terminal

. (Join-Path $PSScriptRoot 'common.ps1')
$Host.UI.RawUI.WindowTitle = 'CLIPFARM - Démarrage'
$TotalSteps = 7
$script:Step = 0
$UseTabs = $IsWT -and -not $Classic -and (Get-Command wt.exe -ErrorAction SilentlyContinue)

# --- Affichage des étapes ----------------------------------------------------

function Write-StepLabel([string]$Label) {
    $script:Step++
    $script:StepStart = Get-Date
    $script:StepPrefix = "   [$($script:Step)/$TotalSteps] " + ($Label + ' ').PadRight(30, '.') + ' '
    Write-Host $script:StepPrefix -NoNewline -ForegroundColor Gray
}

function Write-StepResult([string]$Status, [string]$Text) {
    $sym, $col = switch ($Status) { 'ok' { $G.Ok, 'Green' } 'warn' { $G.Warn, 'Yellow' } 'info' { $G.Info, 'Cyan' } default { $G.Fail, 'Red' } }
    $took = ((Get-Date) - $script:StepStart).TotalSeconds
    $tookTxt = if ($took -ge 1) { '  ({0:0.0} s)' -f $took } else { '' }
    Write-Host ("`r" + $script:StepPrefix) -NoNewline -ForegroundColor Gray
    $msg = "$sym $Text"
    Write-Host $msg -NoNewline -ForegroundColor $col
    Write-Host $tookTxt -NoNewline -ForegroundColor DarkGray
    Write-Host (' ' * [math]::Max(0, 30 - $msg.Length - $tookTxt.Length))
}

function Stop-WithError([string]$Message, [string[]]$Details = @(), [string]$Hint = '') {
    Write-Host ''
    Write-Host "   $($G.Fail) $Message" -ForegroundColor Red
    foreach ($d in $Details) { Write-Host "       $d" -ForegroundColor DarkGray }
    if ($Hint) { Write-Host ''; Write-Host "   $Hint" -ForegroundColor Yellow }
    Write-Host ''
    Write-Host '   Appuyez sur une touche pour fermer...' -ForegroundColor DarkGray
    [void][Console]::ReadKey($true)
    exit 1
}

# Lance un programme en arrière-plan, affiche un indicateur animé + le temps écoulé,
# et renvoie son code de sortie et sa sortie complète (stdout + stderr).
function Invoke-WithSpinner([string]$Exe, [string]$Arguments, [string]$Cwd, [string]$Activity) {
    $out = Join-Path $RunDir 'step.out.log'
    $err = Join-Path $RunDir 'step.err.log'
    $p = Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $Cwd -NoNewWindow -PassThru `
        -RedirectStandardOutput $out -RedirectStandardError $err
    $null = $p.Handle   # nécessaire pour lire ExitCode ensuite
    $i = 0
    while (-not $p.HasExited) {
        $elapsed = Format-Duration ((Get-Date) - $script:StepStart)
        Write-Host ("`r" + $script:StepPrefix) -NoNewline -ForegroundColor Gray
        Write-Host "$($G.Spin[$i % $G.Spin.Count]) $Activity  $elapsed   " -NoNewline -ForegroundColor Yellow
        Start-Sleep -Milliseconds 120
        $i++
    }
    $p.WaitForExit()
    Write-Host ("`r" + (' ' * ($script:StepPrefix.Length + $Activity.Length + 20))) -NoNewline
    $lines = @()
    foreach ($f in $out, $err) { if (Test-Path $f) { $lines += Get-Content $f -Encoding UTF8 } }
    return @{ Code = $p.ExitCode; Output = $lines }
}

# --- Étapes -------------------------------------------------------------------

Clear-Host
Write-Title "CLIPFARM  $($G.Line)  Démarrage"

# 1. Python
Write-StepLabel 'Python'
$py = Resolve-Python
$pyVersion = if ($py.Python) { (& $py.Python --version 2>&1) -replace 'Python ', '' } else { '' }
if (-not $py.Python -or $LASTEXITCODE -ne 0) {
    Write-StepResult 'fail' 'introuvable'
    Stop-WithError 'Python est introuvable.' @() "Installe Python ou crée l'environnement $BackendDir\venv."
}
$where = if ($py.Scripts) { 'venv' } else { 'système' }
Write-StepResult 'ok' "$pyVersion ($where)"
Initialize-ServiceEnv $py

# 2. Dossiers
Write-StepLabel 'Dossiers du projet'
if (-not (Test-Path (Join-Path $BackendDir 'manage.py'))) {
    Write-StepResult 'fail' 'backend introuvable'
    Stop-WithError "manage.py introuvable dans $BackendDir."
}
if (-not (Test-Path (Join-Path $FrontendDir 'package.json'))) {
    Write-StepResult 'fail' 'frontend introuvable'
    Stop-WithError "package.json introuvable dans $FrontendDir."
}
Write-StepResult 'ok' 'backend + frontend'

# 3. Moteur JavaScript de yt-dlp (YouTube renvoie 403 sans lui)
Write-StepLabel 'Moteur YouTube (yt-dlp)'
& $py.Python -c 'import yt_dlp_ejs, deno' 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
    $r = Invoke-WithSpinner $py.Python '-m pip install -U "yt-dlp[default,deno]"' $Root 'installation de yt-dlp[deno]...'
    if ($r.Code -ne 0) {
        Write-StepResult 'warn' 'installation échouée (YouTube peut renvoyer 403)'
    } else {
        Write-StepResult 'ok' 'installé'
    }
} else {
    Write-StepResult 'ok' 'prêt'
}

# 4. Node.js
Write-StepLabel 'Node.js / npm'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-StepResult 'fail' 'introuvable'
    Stop-WithError 'Node.js / npm est introuvable.' @() 'Installe Node.js (https://nodejs.org) puis relance start.bat.'
}
$nodeVersion = (& node --version 2>&1)
if (-not (Test-Path (Join-Path $FrontendDir 'node_modules\vite'))) {
    $r = Invoke-WithSpinner $env:ComSpec '/c npm install' $FrontendDir 'npm install...'
    if ($r.Code -ne 0) {
        Write-StepResult 'fail' 'npm install a échoué'
        Stop-WithError 'Installation des dépendances frontend échouée :' ($r.Output | Select-Object -Last 15)
    }
    Write-StepResult 'ok' "$nodeVersion, dépendances installées"
} else {
    Write-StepResult 'ok' $nodeVersion
}

# 5. Redis / Celery
Write-StepLabel 'Redis / Celery'
$canCelery = $false
if (-not ($py.Celery -and (Test-Path $py.Celery))) {
    Write-StepResult 'info' 'Celery absent : mode local'
} elseif (-not (Test-Port 6379 800)) {
    Write-StepResult 'info' 'Redis absent : mode local'
} else {
    $canCelery = $true
    Write-StepResult 'ok' 'Redis + Celery actifs'
}

# 6. Migrations
Write-StepLabel 'Base de données'
$r = Invoke-WithSpinner $py.Python 'manage.py migrate --noinput' $BackendDir 'migrations...'
if ($r.Code -ne 0) {
    Write-StepResult 'fail' 'migrations en échec'
    Stop-WithError 'Les migrations ont échoué :' ($r.Output | Where-Object { $_ } | Select-Object -Last 15) `
        'Vérifie que PostgreSQL est démarré et que backend\.env est correct.'
}
$applied = @($r.Output | Where-Object { $_ -match 'Applying .+ OK' }).Count
$dbTxt = if ($applied -gt 0) { "$applied migration(s) appliquée(s)" } else { 'à jour' }
Write-StepResult 'ok' $dbTxt

# 7. Services
Write-StepLabel 'Lancement des services'
$all = Get-ClipfarmServices $py
$toStart = @()
$skipped = @()
foreach ($k in $all.Keys) {
    $svc = $all[$k]
    if ($svc.NeedsCelery -and -not $canCelery) { continue }
    $st = Get-ServiceState $k
    $busy = ($svc.Port -and (Test-Port $svc.Port)) -or ($st -and $st.Alive)
    if ($busy) { $skipped += $k } else { $toStart += $k }
}
$launched = @($toStart + $skipped)

$psArgs = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -Service {1}'
$svcScript = Join-Path $PSScriptRoot 'service.ps1'
if ($toStart.Count -gt 0) {
    if ($UseTabs) {
        # Une seule commande wt : un onglet nommé et coloré par service, puis retour au tableau de bord.
        $parts = foreach ($k in $toStart) {
            $s = $all[$k]
            "new-tab --title `"$($s.Title)`" --tabColor `"$($s.TabColor)`" --suppressApplicationTitle powershell.exe " + ($psArgs -f $svcScript, $k)
        }
        $wtArgs = '-w clipfarm ' + ($parts -join ' ; ') + ' ; focus-tab -t 0'
        Start-Process wt.exe -ArgumentList $wtArgs
    } else {
        foreach ($k in $toStart) {
            Start-Process powershell.exe -ArgumentList ($psArgs -f $svcScript, $k)
            Start-Sleep -Milliseconds 300
        }
    }
}
$mode = if ($UseTabs) { 'onglets' } else { 'fenêtres' }
Write-StepResult 'ok' "$($toStart.Count) lancé(s) dans des $mode"

# Attente que chaque service soit prêt, avec un indicateur par service.
Write-Host ''
$deadline = (Get-Date).AddSeconds(90)
$i = 0
$top = [Console]::CursorTop
do {
    [Console]::SetCursorPosition(0, $top)
    $pending = 0
    foreach ($k in $launched) {
        $s = $all[$k]
        $st = Get-ServiceState $k
        $ready = if ($k -in $skipped) { 'already' }
                 elseif ($s.Port) { if (Test-Port $s.Port 150) { 'ready' } elseif ($st -and $st.State -eq 'crashed') { 'crashed' } else { 'wait' } }
                 elseif ($st -and $st.State -eq 'ready') { 'ready' }
                 elseif ($st -and $st.State -eq 'crashed') { 'crashed' }
                 else { 'wait' }
        $sym, $txt, $col = switch ($ready) {
            'ready'   { $G.Ok, 'prêt', 'Green' }
            'already' { $G.Info, 'déjà en cours', 'Cyan' }
            'crashed' { $G.Fail, 'arrêté : voir son onglet', 'Red' }
            default   { $G.Spin[$i % $G.Spin.Count], 'démarrage...', 'Yellow' }
        }
        if ($ready -eq 'wait') { $pending++ }
        Write-Host ('         ' + $s.Title.PadRight(16)) -NoNewline -ForegroundColor Gray
        Write-Host (([string]$s.Url).PadRight(24)) -NoNewline -ForegroundColor DarkCyan
        Write-Host (("$sym $txt").PadRight(30)) -ForegroundColor $col
    }
    if ($pending -eq 0) { break }
    Start-Sleep -Milliseconds 150
    $i++
} while ((Get-Date) -lt $deadline)

Write-Host ''
if ($pending -gt 0) {
    Write-Host "   $($G.Warn) Certains services sont encore en démarrage ; suivez leur onglet." -ForegroundColor Yellow
} else {
    Write-Host "   $($G.Ok) CLIPFARM est prêt : http://localhost:5173" -ForegroundColor Green
}
Start-Sleep -Seconds 2

& (Join-Path $PSScriptRoot 'dashboard.ps1') -Services $launched
