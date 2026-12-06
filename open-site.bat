@echo off
cd /d "%~dp0"
echo MovieMatch is running at http://localhost:8000  (close this window to stop it)
start "" "http://localhost:8000/"
python -m http.server 8000
