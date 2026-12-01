# Tableau de bord CLIPFARM : état des services et progression des tâches
# (téléchargement, transcription, analyse, découpe, rendu), lue dans backend\logs\clipfarm.log.
param([string[]]$Services = @('django', 'worker', 'beat', 'frontend'))

. (Join-Path $PSScriptRoot 'common.ps1')

$py = Resolve-Python
$AllServices = Get-ClipfarmServices $py
$Host.UI.RawUI.WindowTitle = 'CLIPFARM - Tableau de bord'

$StepNames = @{
    'Download' = 'Téléchargement'; 'Transcription' = 'Transcription'; 'Analysis' = 'Analyse'
    'Cut' = 'Découpe'; 'Vertical render' = 'Rendu vertical'
}
$Active = [ordered]@{}                                   # "video 12" -> tâche en cours
$Events = New-Object System.Collections.Generic.List[object]   # dernières tâches terminées / erreurs
$StartedAt = Get-Date

function Add-Event([string]$Kind, [string]$Text) {
    $Events.Insert(0, [pscustomobject]@{ Time = Get-Date; Kind = $Kind; Text = $Text })
    while ($Events.Count -gt 8) { $Events.RemoveAt($Events.Count - 1) }
}

function Get-Label([string]$Kind, [string]$Id) {
    if ($Kind -eq 'video') { "Vidéo $Id" } else { "Clip $Id" }
}

function Read-LogLine([string]$Line) {
    if ($Line -notmatch '^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)[,\.]\d+\] (\w+) ([\w\.]+): (.*)$') { return }
    $ts = [datetime]::ParseExact($Matches[1], 'yyyy-MM-dd HH:mm:ss', $null)
    $lvl, $msg = $Matches[2], $Matches[4]

    if ($msg -match '^\[Pipeline\] Step (\d)/(\d) — (.+?) (started|finished|failed|skipped|cancelled) for (video|clip) (\d+)(.*)$') {
        $step, $total, $name, $what, $kind, $id, $rest = [int]$Matches[1], [int]$Matches[2], $Matches[3], $Matches[4], $Matches[5], $Matches[6], $Matches[7]
        $key = "$kind $id"
        $fr = if ($StepNames.ContainsKey($name)) { $StepNames[$name] } else { $name }
        $label = Get-Label $kind $id
        switch ($what) {
            'started' {
                $Active[$key] = [pscustomobject]@{ Label = $label; Step = $step; Total = $total; Name = $fr; Started = $ts; Fraction = $null; Detail = '' }
            }
            'cancelled' {
                $Active.Remove($key)
                Add-Event 'warn' "$label · $fr arrêté"
            }
            'failed' {
                $Active.Remove($key)
                $err = ($rest -replace '^:\s*', '').Trim()
                if ($err.Length -gt 90) { $err = $err.Substring(0, 87) + '...' }
                Add-Event 'fail' "$label · $fr échoué : $err"
            }
            default {
                $took = if ($Active.Contains($key)) { ' en ' + (Format-Duration ($ts - $Active[$key].Started)) } else { '' }
                $Active.Remove($key)
                $verb = if ($what -eq 'skipped') { 'ignoré (déjà fait)' } else { "terminé$took" }
                Add-Event 'ok' "$label · $fr $verb"
            }
        }
        return
    }
    if ($msg -match '^\[Pipeline\] Step \d/\d — Clip (\d+) already rendered') {
        Add-Event 'ok' "Clip $($Matches[1]) · Rendu vertical déjà fait"
        return
    }
    if ($msg -match '^Transcription (\d+) : (\d+)/(\d+) s audio') {
        $key = "video $($Matches[1])"
        $done, $total = [double]$Matches[2], [double]$Matches[3]
        if ($Active.Contains($key) -and $total -gt 0) {
            $Active[$key].Fraction = $done / $total
            $Active[$key].Detail = "{0} / {1} audio" -f (Format-Duration ([TimeSpan]::FromSeconds($done))), (Format-Duration ([TimeSpan]::FromSeconds($total)))
        }
        return
    }
    if ($lvl -in 'ERROR', 'CRITICAL') {
        $m = $msg.Replace($Root + '\', '')
        if ($m.Length -gt 100) { $m = $m.Substring(0, 97) + '...' }
        Add-Event 'fail' $m
    }
    elseif ($lvl -eq 'WARNING') {
        $m = $msg.Replace($Root + '\', '')
        if ($m.Length -gt 100) { $m = $m.Substring(0, 97) + '...' }
        Add-Event 'warn' $m
    }
}

# Lecture incrémentale du fichier de log (supporte la rotation du fichier).
$script:LogPos = if (Test-Path $LogFile) { (Get-Item $LogFile).Length } else { 0 }
$script:LogRest = ''
function Update-FromLog {
    if (-not (Test-Path $LogFile)) { return }
    $len = (Get-Item $LogFile).Length
    if ($len -lt $script:LogPos) { $script:LogPos = 0; $script:LogRest = '' }
    if ($len -eq $script:LogPos) { return }
    $fs = [IO.File]::Open($LogFile, 'Open', 'Read', 'ReadWrite')
    try {
        [void]$fs.Seek($script:LogPos, 'Begin')
        $buf = New-Object byte[] ($len - $script:LogPos)
        $n = $fs.Read($buf, 0, $buf.Length)
        $script:LogPos += $n
    } finally { $fs.Close() }
    $text = $script:LogRest + [Text.Encoding]::UTF8.GetString($buf, 0, $n)
    $lines = $text -split "`r?`n"
    $script:LogRest = $lines[-1]
    foreach ($l in $lines[0..($lines.Count - 2)]) { if ($l) { Read-LogLine $l } }
}

# --- État des services ----------------------------------------------------

$script:SvcStatus = @{}
$script:LastSvcCheck = [datetime]::MinValue
function Update-Services {
    if (((Get-Date) - $script:LastSvcCheck).TotalSeconds -lt 3) { return }
    $script:LastSvcCheck = Get-Date
    foreach ($k in $Services) {
        $svc = $AllServices[$k]
        $st = Get-ServiceState $k
        $portUp = if ($svc.Port) { Test-Port $svc.Port 200 } else { $null }
        $status = if ($portUp) { 'up' }
                  elseif ($st -and $st.State -eq 'ready') { 'up' }
                  elseif ($st -and $st.State -eq 'starting') { 'starting' }
                  elseif ($st -and $st.State -eq 'crashed') { 'crashed' }
                  else { 'down' }
        $script:SvcStatus[$k] = $status
    }
    $script:RedisUp = Test-Port 6379 200
}

# --- Rendu -------------------------------------------------------------------

$script:PrevLines = 0
$script:PrevWidth = 0
$script:Frame = 0

function Write-Screen($Lines) {
    $width = [Console]::WindowWidth - 1
    if ($width -ne $script:PrevWidth) { Clear-Host; $script:PrevWidth = $width }
    [Console]::SetCursorPosition(0, 0)
    foreach ($line in $Lines) {
        $used = 0
        foreach ($seg in $line) {
            $t = [string]$seg[0]
            if ($used + $t.Length -gt $width) { $t = $t.Substring(0, [math]::Max(0, $width - $used)) }
            Write-Host $t -NoNewline -ForegroundColor $seg[1]
            $used += $t.Length
        }
        Write-Host (' ' * [math]::Max(0, $width - $used))
    }
    for ($i = $Lines.Count; $i -lt $script:PrevLines; $i++) { Write-Host (' ' * $width) }
    $script:PrevLines = $Lines.Count
}

function Get-Screen {
    $L = New-Object System.Collections.Generic.List[object]
    $sep = $G.Line * [math]::Max(40, [math]::Min(78, [Console]::WindowWidth - 4))
    $spin = $G.Spin[$script:Frame % $G.Spin.Count]
    $now = Get-Date

    $L.Add(@(, @("  $sep", 'DarkGray')))
    $L.Add(@(@('   CLIPFARM  ', 'Cyan'), @("$($G.Line)  Tableau de bord", 'White'), @("      $($now.ToString('HH:mm:ss'))  ·  lancé depuis $(Format-Duration ($now - $StartedAt))", 'DarkGray')))
    $L.Add(@(, @("  $sep", 'DarkGray')))
    $L.Add(@(, @('', 'Gray')))

    $L.Add(@(, @('   SERVICES', 'White')))
    foreach ($k in $Services) {
        $svc = $AllServices[$k]
        $st = $script:SvcStatus[$k]
        $sym, $txt, $col = switch ($st) {
            'up'       { $G.Dot, 'en ligne', 'Green' }
            'starting' { $spin, 'démarrage...', 'Yellow' }
            'crashed'  { $G.Fail, 'arrêté (voir son onglet)', 'Red' }
            default    { $G.Dot, 'arrêté', 'DarkGray' }
        }
        $L.Add(@(@("     $sym ", $col), @($svc.Title.PadRight(16), 'Gray'), @(([string]$svc.Url).PadRight(24), 'DarkCyan'), @($txt, $col)))
    }
    $redisTxt, $redisCol = if ($script:RedisUp) { 'en ligne', 'Green' } else { 'absent (tâches en mode local)', 'DarkGray' }
    $L.Add(@(@("     $($G.Dot) ", $redisCol), @('Redis'.PadRight(16), 'Gray'), @('localhost:6379'.PadRight(24), 'DarkCyan'), @($redisTxt, $redisCol)))
    $L.Add(@(, @('', 'Gray')))

    $L.Add(@(, @("   TÂCHES EN COURS ($($Active.Count))", 'White')))
    if ($Active.Count -eq 0) {
        $L.Add(@(, @('     Aucune tâche en cours.', 'DarkGray')))
    }
    foreach ($t in $Active.Values) {
        $elapsed = Format-Duration ($now - $t.Started)
        $head = @(@("     $spin ", 'Yellow'), @($t.Label.PadRight(11), 'White'), @(("Étape $($t.Step)/$($t.Total) · $($t.Name)").PadRight(30), 'Gray'))
        if ($null -ne $t.Fraction) {
            $pct = [int]($t.Fraction * 100)
            $L.Add($head + @(@((Get-ProgressBar $t.Fraction 18), 'Cyan'), @((" {0,3}%  " -f $pct), 'White'), @("$($t.Detail) · $elapsed", 'DarkGray')))
        } else {
            $L.Add($head + @(, @("en cours depuis $elapsed", 'DarkGray')))
        }
    }
    $L.Add(@(, @('', 'Gray')))

    $L.Add(@(, @('   DERNIERS ÉVÉNEMENTS', 'White')))
    if ($Events.Count -eq 0) {
        $L.Add(@(, @('     Rien pour le moment.', 'DarkGray')))
    }
    foreach ($e in $Events) {
        $sym, $col = switch ($e.Kind) { 'ok' { $G.Ok, 'Green' } 'warn' { $G.Warn, 'Yellow' } default { $G.Fail, 'Red' } }
        $L.Add(@(@("     $sym ", $col), @(($e.Time.ToString('HH:mm:ss') + '  '), 'DarkGray'), @($e.Text, $col)))
    }
    $L.Add(@(, @('', 'Gray')))
    $L.Add(@(, @("  $sep", 'DarkGray')))
    $L.Add(@(@('   [O]', 'Cyan'), @(' ouvrir l''app    ', 'Gray'), @('[A]', 'Cyan'), @(' arrêter les rendus    ', 'Gray'), @('[J]', 'Cyan'), @(' journal complet    ', 'Gray'), @('[Q]', 'Cyan'), @(' tout arrêter', 'Gray')))
    if ($IsWT) { $L.Add(@(, @('   Les détails de chaque service sont dans les onglets en haut de la fenêtre.', 'DarkGray'))) }
    return $L
}

function Stop-All {
    foreach ($k in $Services) {
        $st = Get-ServiceState $k
        if ($st -and $st.Alive) { & taskkill.exe /PID $st.Pid /T /F 2>&1 | Out-Null }
    }
}

# --- Boucle principale -------------------------------------------------------

[Console]::CursorVisible = $false
Clear-Host
try {
    while ($true) {
        Update-FromLog
        Update-Services
        Write-Screen (Get-Screen)
        $script:Frame++
        for ($i = 0; $i -lt 5; $i++) {
            if ([Console]::KeyAvailable) {
                $k = [Console]::ReadKey($true).Key.ToString()
                switch ($k) {
                    'O' { Start-Process 'http://localhost:5173' }
                    'A' {
                        try {
                            $r = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8000/api/videos/clips/render/stop/' -TimeoutSec 10
                            Add-Event 'warn' "Arrêt des rendus demandé : $($r.stopped) clip(s)"
                        } catch {
                            Add-Event 'fail' "Arrêt des rendus impossible : Django ne répond pas"
                        }
                        foreach ($key in @($Active.Keys | Where-Object { $_ -like 'clip *' })) { $Active.Remove($key) }
                    }
                    'J' { if (Test-Path $LogFile) { Start-Process notepad.exe $LogFile } }
                    'Q' {
                        [Console]::CursorVisible = $true
                        Clear-Host
                        Write-Host ''
                        Write-Host '   Arrêter tous les services CLIPFARM ? [O/N] ' -NoNewline -ForegroundColor Yellow
                        if ([Console]::ReadKey($true).Key.ToString() -eq 'O') {
                            Write-Host 'oui'
                            Stop-All
                            Write-Host "   $($G.Ok) Services arrêtés." -ForegroundColor Green
                            Start-Sleep -Seconds 1
                            return
                        }
                        [Console]::CursorVisible = $false
                        Clear-Host
                        $script:PrevLines = 0
                    }
                }
            }
            Start-Sleep -Milliseconds 100
        }
    }
} finally {
    [Console]::CursorVisible = $true
}
