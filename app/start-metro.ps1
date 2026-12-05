# Запуск Metro для dev client. Запускать из папки app:  .\start-metro.ps1
# Телефон должен быть в той же Wi-Fi, что и ноут (позже — через Tailscale).
$tools = Join-Path $env:LOCALAPPDATA 'Programs\pal-tools'
$env:Path = "$tools\node-v22.23.5-win-x64;$tools\git\cmd;$env:Path"
Set-Location $PSScriptRoot
npx expo start --dev-client --lan
