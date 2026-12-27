param(
    # Optional: also start the local Python gateway for AI generation and stem tools.
    [switch]$WithAI
)

# Browser-only Vibe-Wizard startup by default.
# Run from any directory: .\start-vibe-wizard.ps1
# Optional AI backend: .\start-vibe-wizard.ps1 -WithAI

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
Set-Location -LiteralPath $Root

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw 'Node.js/npm was not found. Install a supported Node.js version (see README.md).'
}

if (-not (Test-Path -LiteralPath (Join-Path $Root 'node_modules'))) {
    Write-Host 'Installing frontend dependencies...' -ForegroundColor Cyan
    if (Test-Path -LiteralPath (Join-Path $Root 'package-lock.json')) {
        npm ci
    } else {
        npm install
    }
    if ($LASTEXITCODE -ne 0) { throw 'Installing frontend dependencies failed.' }
}

$GatewayWindow = $null
if ($WithAI) {
    $PythonCommand = $null
    $PythonArgs = @()
    $PreviousErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if (Get-Command py -ErrorAction SilentlyContinue) {
            $null = & py -3.11 --version 2>&1
            if ($LASTEXITCODE -eq 0) {
                $PythonCommand = 'py'
                $PythonArgs = @('-3.11')
            }
        }
        if (-not $PythonCommand -and (Get-Command python -ErrorAction SilentlyContinue)) {
            $PythonOutput = & python --version 2>&1
            if ($LASTEXITCODE -eq 0 -and ($PythonOutput -match 'Python (\d+)\.(\d+)')) {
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
        throw 'Python 3.11 or newer was not found. Omit -WithAI for browser-only mode, or install Python.'
    }

    $VenvPython = Join-Path $Root '.venv\Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $VenvPython)) {
        Write-Host 'Creating the local Python environment...' -ForegroundColor Cyan
        & $PythonCommand @PythonArgs -m venv (Join-Path $Root '.venv')
        if ($LASTEXITCODE -ne 0) { throw 'Could not create the Python virtual environment.' }
    }

    Write-Host 'Installing/checking AI gateway dependencies...' -ForegroundColor Cyan
    & $VenvPython -m pip install -r (Join-Path $Root 'server\requirements.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Installing AI gateway dependencies failed.' }

    if (-not (Test-Path -LiteralPath (Join-Path $Root '.env'))) {
        Write-Warning 'No .env file found. AI generation needs ELEVENLABS_API_KEY in .env.'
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
        if ($GatewayWindow.HasExited) { throw 'The AI gateway exited before becoming healthy. Check its terminal window.' }
    }
    if (-not $GatewayReady) {
        throw 'The AI gateway did not become healthy within 30 seconds. Check its terminal window.'
    }
}

# Start Vite directly: this deliberately bypasses the IWSDK managed runtime
# and opens only the normal browser workbench.
$FrontendCommand = "Set-Location -LiteralPath '$Root'; `$env:VIBE_WIZARD_BROWSER_ONLY='1'; npm run dev:runtime"
$FrontendWindow = Start-Process -FilePath 'powershell.exe' -PassThru -ArgumentList @(
    '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', $FrontendCommand
)

Start-Sleep -Seconds 2
Start-Process 'https://localhost:8081/'

Write-Host ''
Write-Host 'Vibe-Wizard browser startup launched.' -ForegroundColor Green
Write-Host 'Workbench: https://localhost:8081/'
if ($WithAI) {
    Write-Host 'AI gateway: http://127.0.0.1:8787/health'
} else {
    Write-Host 'Browser-only mode: the Python AI gateway was not started.'
    Write-Host 'For AI features later, run: .\start-vibe-wizard.ps1 -WithAI'
}
Write-Host 'Close the Vite PowerShell window to stop the frontend.'
if ($GatewayWindow) { Write-Host 'Close the AI gateway PowerShell window to stop the backend.' }
