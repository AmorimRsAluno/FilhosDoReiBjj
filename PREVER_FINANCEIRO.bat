@echo off
cd /d "%~dp0"
where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale o Node.js 22 LTS e abra novamente.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Instale as dependencias com npm ci antes de abrir a previa.
  pause
  exit /b 1
)
echo Previa local: dados ficticios, sem acesso ao banco ou cobrancas reais.
echo Mantenha esta janela aberta. Para encerrar, pressione Ctrl+C.
call npm.cmd run dev -w client -- --host 127.0.0.1 --port 5175 --strictPort --open /finance-preview.html
pause
