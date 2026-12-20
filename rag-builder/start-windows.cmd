@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 (
    py -3.12 -c "import sys" >nul 2>nul
    if not errorlevel 1 (
        set "RUN=py -3.12"
        goto startup
    )
    py -3 -c "import sys" >nul 2>nul
    if not errorlevel 1 (
        set "RUN=py -3"
        goto startup
    )
)
where python >nul 2>nul
if not errorlevel 1 (
    python -c "import sys" >nul 2>nul
    if not errorlevel 1 (
        set "RUN=python"
        goto startup
    )
)
where winget >nul 2>nul
if errorlevel 1 (
    echo Python is required for this development release.
    echo Get Python from https://www.python.org/downloads/windows/
    pause
    exit /b 1
)
echo Preparing the local runtime. This may download Python once.
winget install --id Python.Python.3.12 --exact --accept-package-agreements --accept-source-agreements
if errorlevel 1 goto fail
set "RUN=py -3.12"
:startup
%RUN% -c "import sys;sys.path.insert(0, '.runtime-deps');import PIL,pypdfium2,docx,openpyxl" >nul 2>nul
if not errorlevel 1 goto launch
echo Preparing document readers. This step requires internet access.
%RUN% -m pip install --disable-pip-version-check --target "%~dp0.runtime-deps" -r "%~dp0requirements.txt"
if errorlevel 1 goto fail
:launch
%RUN% "%~dp0server.py" --open
if errorlevel 1 goto fail
exit /b 0
:fail
echo Startup could not finish. Check the network or close any previous instance and retry.
pause
exit /b 1