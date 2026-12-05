# pal — установка на этот ПК.
# Не запускается сам по себе: команду с кодом даёт окно pal на другом ПК (настройки → «Другие ПК»):
#     irm http://<адрес того ПК>:8787/setup/<код> | iex
# Что делает (всё — только для этого пользователя, без прав администратора):
#   Python 3.12 и ffmpeg → %LOCALAPPDATA%\Programs\pal-tools;  pal → %USERPROFILE%\pal;
#   распознавание GigaAM (с видеокартой NVIDIA — на ней);  Ollama + Qwen3 8B (локальный ИИ, ~6 ГБ);
#   автозапуск с Windows;  связь с тем ПК, откуда взята команда.
# Без ИИ: перед командой выполни  $env:PAL_NO_AI = 1
& {
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Base = '__BASE__'
$Code = '__CODE__'
$Peer = '__PEER__'
$Tools = Join-Path $env:LOCALAPPDATA 'Programs\pal-tools'
$Root = Join-Path $env:USERPROFILE 'pal'
$Srv = Join-Path $Root 'server'
$Tmp = Join-Path $env:TEMP 'pal-setup'
New-Item -ItemType Directory -Force $Tools, $Srv, $Tmp | Out-Null

function Say($t) { Write-Host "`n== $t" -ForegroundColor Magenta }
function Get-File($url, $dest) {
  if (Test-Path $dest) { return }
  & curl.exe -fL --retry 3 -C - -o "$dest.part" $url
  if ($LASTEXITCODE) { throw "не скачалось: $url" }
  Move-Item "$dest.part" $dest -Force
}
function Test-Signed($file, $who) {
  $s = Get-AuthenticodeSignature $file
  if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch $who) {
    Remove-Item $file -Force
    throw "у файла $file не та подпись — установка остановлена"
  }
}

try {
  # --- если pal уже стоит и работает — останавливаем, чтобы обновить файлы ---
  Get-CimInstance Win32_Process -Filter "Name like 'python%'" |
    Where-Object { $_.CommandLine -like "*$Srv*run.py*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  # --- Python 3.12 ---
  $Py = Join-Path $Tools 'python\python.exe'
  if (-not (Test-Path $Py)) {
    Say 'Python 3.12'
    $f = Join-Path $Tmp 'python-3.12.10-amd64.exe'
    Get-File 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe' $f
    Test-Signed $f 'Python Software Foundation'
    Start-Process $f -Wait -ArgumentList '/quiet', 'InstallAllUsers=0', "TargetDir=`"$Tools\python`"", 'Include_launcher=0',
      'PrependPath=0', 'Include_test=0', 'Shortcuts=0', 'AssociateFiles=0'
    if (-not (Test-Path $Py)) {
      # Python 3.12 уже стоял в другом месте — берём его
      $reg = Get-ItemProperty 'HKCU:\Software\Python\PythonCore\3.12\InstallPath' -ErrorAction SilentlyContinue
      if ($reg) { $Py = Join-Path $reg.'(default)' 'python.exe' }
    }
    if (-not (Test-Path $Py)) { throw 'Python не поставился' }
  }

  # --- ffmpeg (перевод звука для распознавания) ---
  $ffDir = Join-Path $Tools 'ffmpeg'
  if (-not (Get-ChildItem $ffDir -Recurse -Filter ffmpeg.exe -ErrorAction SilentlyContinue)) {
    Say 'ffmpeg'
    $f = Join-Path $Tmp 'ffmpeg.zip'
    Get-File 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' $f
    $want = ((& curl.exe -fsSL 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip.sha256') -join '').Trim().Split(' ')[0]
    if (-not $want -or (Get-FileHash $f -Algorithm SHA256).Hash -ne $want.ToUpper()) {
      Remove-Item $f -Force
      throw 'ffmpeg скачался битым — запусти команду ещё раз'
    }
    Expand-Archive $f $ffDir -Force
  }

  # --- сам pal (с того ПК) ---
  Say 'pal'
  $z = Join-Path $Tmp 'pal.zip'
  Invoke-WebRequest "$Base/setup/$Code/pal.zip" -OutFile $z -UseBasicParsing
  Expand-Archive $z $Srv -Force
  Remove-Item $z -Force

  # --- библиотеки и распознавание ---
  $VPy = Join-Path $Srv '.venv\Scripts\python.exe'
  if (-not (Test-Path $VPy)) {
    Say 'окружение Python'
    & $Py -m venv (Join-Path $Srv '.venv')
    if ($LASTEXITCODE) { throw 'не получилось создать окружение Python' }
  }
  & $VPy -m pip install --upgrade pip -q --disable-pip-version-check
  $gpu = [bool](Get-CimInstance Win32_VideoController | Where-Object { $_.Name -match 'NVIDIA' })
  & $VPy -c "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('torch') else 1)"
  if ($LASTEXITCODE) {
    Say $(if ($gpu) { 'PyTorch для видеокарты NVIDIA (~3 ГБ)' } else { 'PyTorch (~200 МБ)' })
    $indexes = if ($gpu) { 'cu128', 'cu126', 'cpu' } else { 'cpu' }
    foreach ($ix in $indexes) {
      & $VPy -m pip install torch torchaudio --index-url "https://download.pytorch.org/whl/$ix" -q --disable-pip-version-check
      if (-not $LASTEXITCODE) { break }
    }
    if ($LASTEXITCODE) { throw 'PyTorch не поставился' }
  }
  Say 'распознавание (GigaAM) и остальное'
  & $VPy -m pip install -r (Join-Path $Srv 'requirements.txt') -q --disable-pip-version-check
  if ($LASTEXITCODE) { throw 'библиотеки не поставились' }
  Say 'скачиваю модель распознавания'
  & $VPy -c "import gigaam; gigaam.load_model('v3_e2e_rnnt', device='cpu'); print('модель на месте')"

  # --- локальный ИИ: Ollama + Qwen3 8B ---
  if (-not $env:PAL_NO_AI) {
    $Ol = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
    if (-not (Test-Path $Ol)) {
      Say 'Ollama (локальный ИИ)'
      $f = Join-Path $Tmp 'OllamaSetup.exe'
      Get-File 'https://ollama.com/download/OllamaSetup.exe' $f
      Test-Signed $f 'Ollama'
      # без -Wait: установщик в конце запускает фоновое приложение Ollama, и -Wait ждал бы его вечно
      $p = Start-Process $f -PassThru -ArgumentList '/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES'
      $p.WaitForExit()
      for ($i = 0; $i -lt 60 -and -not (Test-Path $Ol); $i++) { Start-Sleep 2 }
      if (-not (Test-Path $Ol)) { throw 'Ollama не поставилась' }
    }
    $up = $false
    try { Invoke-RestMethod 'http://127.0.0.1:11434/api/version' -TimeoutSec 3 | Out-Null; $up = $true } catch { }
    if (-not $up) { Start-Process $Ol -ArgumentList 'serve' -WindowStyle Hidden; Start-Sleep 5 }
    Say 'модель Qwen3 8B (~5 ГБ, можно пить чай)'
    & $Ol pull qwen3:8b
    if ($LASTEXITCODE) { Write-Host 'модель не скачалась — pal работает и без неё; повтори позже: ollama pull qwen3:8b' -ForegroundColor Yellow }
  }

  # --- запуск, автозапуск, связь с тем ПК ---
  Say 'запускаю pal'
  $W = Join-Path $Srv '.venv\Scripts\pythonw.exe'
  Start-Process $W -ArgumentList "`"$Srv\run.py`"" -WorkingDirectory $Srv
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    try { Invoke-RestMethod 'http://127.0.0.1:8787/health' -TimeoutSec 2 | Out-Null; $up = $true } catch { Start-Sleep 2 }
  }
  if (-not $up) { throw 'pal не запустился — лог: ' + (Join-Path $Srv 'data\pal.log') }
  Start-Sleep 3
  Invoke-RestMethod -Method Put 'http://127.0.0.1:8787/local/api/settings' -ContentType 'application/json' `
    -Body '{"autostart": true}' | Out-Null
  $linked = $false
  $why = ''
  for ($i = 0; $i -lt 5 -and -not $linked; $i++) {
    try {
      $p = Invoke-RestMethod -Method Post 'http://127.0.0.1:8787/local/api/peers' -ContentType 'application/json; charset=utf-8' `
        -Body ([Text.Encoding]::UTF8.GetBytes((@{ code = $Peer } | ConvertTo-Json))) -TimeoutSec 60
      Write-Host "связан с ПК «$($p.name)» — записи синхронизируются сами" -ForegroundColor Green
      $linked = $true
    } catch {
      $why = "$($_.ErrorDetails.Message) $($_.Exception.Message)"
      Start-Sleep 4
    }
  }
  if (-not $linked) {
    Write-Host "с тем ПК не связался: $why" -ForegroundColor Yellow
    Write-Host 'Можно связать вручную: окно pal → настройки → «Другие ПК» → вставь код того ПК.' -ForegroundColor Yellow
  }
  Start-Process $W -ArgumentList "`"$Srv\run.py`"", '--window' -WorkingDirectory $Srv

  Say 'готово'
  Write-Host 'Если Windows спросит, пускать ли Python в сеть, — «Разрешить» (иначе телефон не найдёт этот ПК дома).'
  Write-Host 'Телефон: pal → Настройки → ПК → «сканировать QR», QR — в окне pal → настройки → «QR для телефона».'
} catch {
  Write-Host "`nУстановка остановилась: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Можно просто запустить ту же команду ещё раз — скачанное не потеряется (код живёт 30 минут).'
}
}
