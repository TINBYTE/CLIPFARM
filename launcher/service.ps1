# Lance un service CLIPFARM (django, worker, beat, frontend) dans son onglet
# et met en forme sa sortie : heure, niveau coloré, chemins raccourcis.
param([Parameter(Mandatory = $true)][string]$Service)

. (Join-Path $PSScriptRoot 'common.ps1')

$py = Resolve-Python
Initialize-ServiceEnv $py
$svc = (Get-ClipfarmServices $py)[$Service]
if (-not $svc) { Write-Host "Service inconnu : $Service" -ForegroundColor Red; exit 1 }

$Host.UI.RawUI.WindowTitle = "CLIPFARM - $($svc.Title)"
$Esc = [char]27
$RootPrefix = $Root + '\'
$script:Ready = $false
$script:InTrace = $false

function Write-Header {
    Clear-Host
    Write-Title "CLIPFARM  $($G.Line)  $($svc.Title)" $svc.Fg
    if ($svc.Url) { Write-Host "   Adresse   : $($svc.Url)" -ForegroundColor Gray }
    Write-Host "   Dossier   : $($svc.Cwd.Replace($RootPrefix, ''))" -ForegroundColor Gray
    Write-Host "   Commande  : $([IO.Path]::GetFileName($svc.Exe)) $($svc.Args -join ' ')" -ForegroundColor Gray
    Write-Host "   Arrêt     : Ctrl+C" -ForegroundColor DarkGray
    Write-Host ''
    Write-Host "   $($G.Spin[0]) Démarrage..." -ForegroundColor DarkGray
    Write-Host ''
}

function Write-Row([string]$Time, [string]$Tag, [string]$TagColor, [string]$Text, [string]$TextColor = 'Gray') {
    Write-Host "  $Time " -NoNewline -ForegroundColor DarkGray
    Write-Host ($Tag.PadRight(6)) -NoNewline -ForegroundColor $TagColor
    Write-Host " $Text" -ForegroundColor $TextColor
}

function Format-Message([string]$Msg) {
    # Tâches Celery : « Task apps.videos.tasks.xxx[uuid] received / succeeded in 12.3s: {...} »
    if ($Msg -match '^Task [\w\.]*?(\w+)\[[\w-]+\] received') {
        return @("$($G.Run) $($Matches[1]) : reçue", 'White')
    }
    if ($Msg -match '^Task [\w\.]*?(\w+)\[[\w-]+\] succeeded in ([\d\.]+)s') {
        $d = Format-Duration ([TimeSpan]::FromSeconds([double]$Matches[2]))
        return @("$($G.Ok) $($Matches[1]) : terminée en $d", 'Green')
    }
    if ($Msg -match '^Task [\w\.]*?(\w+)\[[\w-]+\] (raised unexpected|failed): ?(.*)') {
        return @("$($G.Fail) $($Matches[1]) : échec $($Matches[3])", 'Red')
    }
    if ($Msg -match '\[Pipeline\]') {
        $Msg = $Msg -replace '\[Pipeline\] Step (\d)/(\d) — ', 'Étape $1/$2 · '
        if ($Msg -match 'failed') { return @($Msg, 'Red') }
        if ($Msg -match 'finished|skipp') { return @($Msg, 'Green') }
        return @($Msg, 'White')
    }
    return @($Msg, 'Gray')
}

function Write-ServiceLine([string]$Line) {
    $Line = ($Line -replace "$Esc\[[0-9;?]*[A-Za-z]", '').TrimEnd()
    if ($Line -eq '') { return }
    $Line = $Line.Replace($RootPrefix, '')
    $now = Get-Date -Format 'HH:mm:ss'

    # Pile d'erreur Python : en rouge, jusqu'à la ligne finale (non indentée).
    if ($Line -match '^Traceback \(most recent call last\)') { $script:InTrace = $true }
    if ($script:InTrace) {
        Write-Host "           | $Line" -ForegroundColor Red
        if ($Line -match '^\S' -and $Line -notmatch '^Traceback') { $script:InTrace = $false }
        return
    }

    if ($Line -match '"(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\S+) HTTP/[\d\.]+" (\d{3})') {
        # Requête HTTP de runserver : discrète si tout va bien.
        $method, $path, $code = $Matches[1], $Matches[2], [int]$Matches[3]
        $t = if ($Line -match '(\d\d:\d\d:\d\d)') { $Matches[1] } else { $now }
        $color = if ($code -ge 500) { 'Red' } elseif ($code -ge 400) { 'Yellow' } elseif ($method -eq 'GET') { 'DarkGray' } else { 'Gray' }
        Write-Row $t $method $color "$code  $path" $color
    }
    elseif ($Line -match '^\[\d{4}-\d\d-\d\d (\d\d:\d\d:\d\d)[,\.]\d+(?:\] |: )(DEBUG|INFO|WARNING|ERROR|CRITICAL)(?:/[\w-]+\])? ?(?:([\w\.]+): )?(.*)$') {
        # Format des logs Django/Celery : [date heure] NIVEAU module: message
        $t, $lvl, $msg = $Matches[1], $Matches[2], $Matches[4]
        $tag, $tagColor = switch ($lvl) {
            'WARNING'  { 'ALERTE', 'Yellow' }
            'ERROR'    { 'ERREUR', 'Red' }
            'CRITICAL' { 'ERREUR', 'Red' }
            'DEBUG'    { 'debug', 'DarkGray' }
            default    { 'info', 'DarkCyan' }
        }
        $text, $color = Format-Message $msg
        if ($lvl -eq 'WARNING') { $color = 'Yellow' } elseif ($lvl -in 'ERROR', 'CRITICAL') { $color = 'Red' }
        Write-Row $t $tag $tagColor $text $color
    }
    else {
        $color = if ($Line -match '(?i)\berror\b|exception|erreur') { 'Red' } elseif ($Line -match '(?i)\bwarn') { 'Yellow' } else { 'Gray' }
        Write-Host "           $Line" -ForegroundColor $color
    }

    if (-not $script:Ready -and $Line -match $svc.Ready) {
        $script:Ready = $true
        Set-ServiceState $Service 'ready'
        Write-Host ''
        $where = if ($svc.Url) { " sur $($svc.Url)" } else { '' }
        Write-Host "  $($G.Ok) $($svc.Title) est prêt$where" -ForegroundColor Green
        Write-Host ''
    }
}

Push-Location $svc.Cwd
try {
    while ($true) {
        Write-Header
        Set-ServiceState $Service 'starting'
        $script:Ready = $false
        $script:InTrace = $false
        $started = Get-Date

        & $svc.Exe @($svc.Args) 2>&1 | ForEach-Object { Write-ServiceLine "$_" }
        $code = $LASTEXITCODE

        Set-ServiceState $Service 'crashed'
        $elapsed = Format-Duration ((Get-Date) - $started)
        Write-Host ''
        Write-Host "  $($G.Fail) $($svc.Title) s'est arrêté (code $code) après $elapsed." -ForegroundColor Red
        Write-Host "    [R] relancer      [Échap] fermer cet onglet" -ForegroundColor Gray
        $key = $null
        while ($key -notin 'R', 'Escape', 'Q') { $key = [Console]::ReadKey($true).Key.ToString() }
        if ($key -ne 'R') { break }
    }
} finally {
    Set-ServiceState $Service 'stopped'
    Pop-Location
}
