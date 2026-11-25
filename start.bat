@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"

echo ============================================
echo     CLIPFARM - Lancement des services
echo ============================================
echo.

set "BACKEND_DIR=%CD%\backend"
set "FRONTEND_DIR=%CD%\frontend"
set "PYTHON_CMD=python"
set "CELERY_CMD=celery"
set "CAN_RUN_CELERY=0"

echo [1/7] Verification de Python...
rem Environnement virtuel : .venv a la racine (prioritaire), sinon backend\venv.
if exist "%CD%\.venv\Scripts\python.exe" (
    set "PYTHON_CMD=%CD%\.venv\Scripts\python.exe"
    set "CELERY_CMD=%CD%\.venv\Scripts\celery.exe"
) else if exist "%BACKEND_DIR%\venv\Scripts\python.exe" (
    set "PYTHON_CMD=%BACKEND_DIR%\venv\Scripts\python.exe"
    set "CELERY_CMD=%BACKEND_DIR%\venv\Scripts\celery.exe"
)

"%PYTHON_CMD%" --version >nul 2>nul
if errorlevel 1 (
    echo [ERREUR] Python est introuvable. Installe Python ou cree "%BACKEND_DIR%\venv".
    pause
    exit /b 1
)
echo [OK] Python detecte.
rem Les outils du venv (deno pour yt-dlp, celery...) doivent etre dans le PATH des services.
if exist "%CD%\.venv\Scripts" set "PATH=%CD%\.venv\Scripts;%PATH%"
rem YouTube exige un moteur JavaScript : yt-dlp-ejs + deno (audit A6, erreur 403).
"%PYTHON_CMD%" -c "import yt_dlp_ejs, deno" >nul 2>nul
if errorlevel 1 (
    echo [INFO] Installation de yt-dlp[default,deno] pour contourner l'erreur 403 de YouTube...
    "%PYTHON_CMD%" -m pip install -U "yt-dlp[default,deno]"
)

echo [2/7] Verification des dossiers projet...
if not exist "%BACKEND_DIR%\manage.py" (
    echo [ERREUR] Backend introuvable dans "%BACKEND_DIR%".
    pause
    exit /b 1
)
if not exist "%FRONTEND_DIR%\package.json" (
    echo [ERREUR] Frontend introuvable dans "%FRONTEND_DIR%".
    pause
    exit /b 1
)
echo [OK] Dossiers OK.

echo [3/7] Verification de npm...
where npm >nul 2>nul
if errorlevel 1 (
    echo [ERREUR] npm est introuvable. Installe Node.js puis relance ce script.
    pause
    exit /b 1
)
echo [OK] npm detecte.
if not exist "%FRONTEND_DIR%\node_modules\vite" (
    echo [INFO] Installation des dependances frontend...
    pushd "%FRONTEND_DIR%" && call npm install && popd
)

echo [4/7] Verification de Redis/Celery...
"%CELERY_CMD%" --version >nul 2>nul
if not errorlevel 1 (
    "%PYTHON_CMD%" -c "import redis; r=redis.Redis(host='localhost', port=6379, db=0, socket_connect_timeout=1); r.ping()" >nul 2>nul
    if not errorlevel 1 (
        set "CAN_RUN_CELERY=1"
        echo [OK] Celery + Redis detectes.
    ) else (
        echo [INFO] Redis indisponible — mode local sans broker.
    )
) else (
    echo [INFO] Celery indisponible — mode local sans broker.
)

echo [5/7] Migrations de la base de donnees...
pushd "%BACKEND_DIR%"
"%PYTHON_CMD%" manage.py migrate --noinput
if errorlevel 1 (
    popd
    echo [ERREUR] Les migrations ont echoue : verifie PostgreSQL et le fichier .env.
    pause
    exit /b 1
)
popd
echo [OK] Base de donnees a jour.

echo [6/7] Demarrage des services...
start "CLIPFARM Django" cmd /k "cd /d "%BACKEND_DIR%" && echo [Django] Demarrage... && "%PYTHON_CMD%" manage.py runserver"
timeout /t 2 >nul

if "%CAN_RUN_CELERY%"=="1" (
    start "CLIPFARM Celery Worker" cmd /k "cd /d "%BACKEND_DIR%" && echo [Celery Worker] Demarrage... && "%CELERY_CMD%" -A config worker -l info -c 2 -P threads"
    timeout /t 2 >nul
    start "CLIPFARM Celery Beat" cmd /k "cd /d "%BACKEND_DIR%" && echo [Celery Beat] Demarrage... && "%CELERY_CMD%" -A config beat -l info"
    timeout /t 2 >nul
)

timeout /t 2 >nul
start "CLIPFARM Frontend" cmd /k "cd /d "%FRONTEND_DIR%" && echo [Frontend] Demarrage... && npm run dev"

echo [7/7] Ouverture de la fenetre de logs...
timeout /t 2 >nul
set "LOG_FILE=%BACKEND_DIR%\logs\clipfarm.log"
if not exist "%LOG_FILE%" type nul > "%LOG_FILE%"
start "CLIPFARM Logs" powershell -NoExit -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Host '=== CLIPFARM - Logs en temps reel ===' -ForegroundColor Cyan; Write-Host 'Surveillance de backend\logs\clipfarm.log...' -ForegroundColor Gray; Write-Host ''; Get-Content -Path '%LOG_FILE%' -Encoding UTF8 -Wait -Tail 0"

echo.
echo ============================================
echo     CLIPFARM est lance !
echo ============================================
echo - Frontend      : http://localhost:5173
echo - API Django    : http://localhost:8000
echo - Fichier log   : %BACKEND_DIR%\logs\clipfarm.log
if "%CAN_RUN_CELERY%"=="1" (
    echo - Celery        : actif (Redis)
) else (
    echo - Celery        : inactif (mode local/thread)
)
echo.
echo Appuyez sur une touche pour fermer ce launcher...
pause >nul
