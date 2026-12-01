# Start the Vibe-Wizard development server and its local AI API gateway.
# Run from any directory: .\start-vibe-wizard.ps1

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
Set-Location -LiteralPath $Root

$PythonCommand = $null
$PythonArgs = @()

# The Python launcher can be installed without the requested runtime. Its
# diagnostic is written to stderr; keep that probe non-terminating under
# PowerShell's global Stop preference so we can fall back to another Python.
$PreviousErrorActionPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        $LauncherOutput = & py -3.11 --version 2>&1
        $LauncherExitCode = $LASTEXITCODE
        if ($LauncherExitCode -eq 0) {
            $PythonCommand = 'py'
            $PythonArgs = @('-3.11')
        }
    }

    if (-not $PythonCommand -and (Get-Command python -ErrorAction SilentlyContinue)) {
        $PythonOutput = & python --version 2>&1
        $PythonExitCode = $LASTEXITCODE
        if ($PythonExitCode -eq 0 -and ($PythonOutput -match 'Python (\d+)\.(\d+)')) {
            $Major = [int]$Matches[1]
            $Minor = [int]$Matches[2]
            if (($Major -gt 3) -or ($Major -eq 3 -and $Minor -ge 11)) {
                $PythonCommand = 'python'
            }
        }
    }
}
finally {
    $ErrorActionPreference = $PreviousErrorActionPreference
}
if (-not $PythonCommand) {
    throw 'Python 3.11 or newer was not found. Install Python and try again.'
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw 'Node.js/npm was not found. Install a supported Node.js version (see README.md).'
}

$VenvPython = Join-Path $Root '.venv\Scripts\python.exe'

if (-not (Test-Path -LiteralPath $VenvPython)) {
    Write-Host 'Creating the local Python environment...' -ForegroundColor Cyan
    & $PythonCommand @PythonArgs -m venv (Join-Path $Root '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the Python virtual environment.' }
}

Write-Host 'Installing/checking API gateway dependencies...' -ForegroundColor Cyan
& $VenvPython -m pip install -r (Join-Path $Root 'server\requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Installing API gateway dependencies failed.' }

if (-not (Test-Path -LiteralPath (Join-Path $Root 'node_modules'))) {
    Write-Host 'Installing frontend dependencies...' -ForegroundColor Cyan
    if (Test-Path -LiteralPath (Join-Path $Root 'package-lock.json')) {
        npm ci
    } else {
        npm install
    }
    if ($LASTEXITCODE -ne 0) { throw 'Installing frontend dependencies failed.' }
}

if (-not (Test-Path -LiteralPath (Join-Path $Root '.env'))) {
    Write-Warning 'No .env file found. The gateway will start, but AI generation needs ELEVENLABS_API_KEY in .env.'
    if (Test-Path -LiteralPath (Join-Path $Root '.env.example')) {
        Write-Host 'Copy .env.example to .env and add your ElevenLabs key when ready.'
    }
}

$GatewayCommand = "Set-Location -LiteralPath '$Root'; & '$VenvPython' -m uvicorn server.ai_gateway:app --reload --host 127.0.0.1 --port 8787"
$GatewayWindow = Start-Process -FilePath 'powershell.exe' -PassThru -ArgumentList @(
    '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', $GatewayCommand
)

Write-Host 'Waiting for the AI gateway at http://127.0.0.1:8787/health ...' -ForegroundColor Cyan
$GatewayReady = $false
for ($Attempt = 0; $Attempt -lt 30; $Attempt++) {
    Start-Sleep -Seconds 1
    try {
        $Health = Invoke-RestMethod -Uri 'http://127.0.0.1:8787/health' -TimeoutSec 2
        if ($Health.status -eq 'ok') { $GatewayReady = $true; break }
    } catch {}
    if ($GatewayWindow.HasExited) { throw 'The API gateway process exited before becoming healthy. Check its terminal window.' }
}
if (-not $GatewayReady) {
    throw 'The API gateway did not become healthy within 30 seconds. Check its terminal window.'
}

$FrontendCommand = "Set-Location -LiteralPath '$Root'; npm run dev"
$FrontendWindow = Start-Process -FilePath 'powershell.exe' -PassThru -ArgumentList @(
    '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', $FrontendCommand
)

Write-Host ''
Write-Host 'Vibe-Wizard startup commands launched.' -ForegroundColor Green
Write-Host 'AI gateway: http://127.0.0.1:8787/health'
Write-Host 'Workbench:   http://localhost:8081 (IWSDK may print/open its session URL)'
Write-Host 'Close the two PowerShell windows to stop the services.'
