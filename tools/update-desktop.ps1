# Build first so a compiler failure never interrupts monitoring.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$build = Join-Path $root 'src-tauri\target\release\server-monitor-desktop.exe'
$release = Join-Path $root 'release'
$target = Join-Path $release 'Server Monitor.exe'
$stage = Join-Path $release "Server Monitor.$PID.tmp"
$tools = $null
$localRust = Join-Path $root '.local\rust-tools.txt'
$previousFlags = $env:CARGO_ENCODED_RUSTFLAGS
$savedPath, $savedCargo, $savedRustup = $env:Path, $env:CARGO_HOME, $env:RUSTUP_HOME
Push-Location -LiteralPath $root
try {
    if (!(Get-Command cargo.exe -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $localRust)) {
        $tools = (Get-Content -Raw -LiteralPath $localRust).Trim()
        $env:CARGO_HOME = Join-Path $tools 'cargo'
        $env:RUSTUP_HOME = Join-Path $tools 'rustup'
        $env:Path = "$env:CARGO_HOME\bin;$env:Path"
    }
    $cargo = (Get-Command cargo.exe).Source
    if (!(Test-Path -LiteralPath 'node_modules\.bin\vite.cmd')) {
        npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed ($LASTEXITCODE)." }
    }
    Write-Host '[1/5] Building frontend...'
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed ($LASTEXITCODE)." }

    Write-Host '[2/5] Building desktop release...'
    # Cargo accepts unit-separated flags, including paths containing spaces.
    $flags = @()
    if ($previousFlags) { $flags += $previousFlags }
    elseif ($env:RUSTFLAGS) { $flags += $env:RUSTFLAGS -split '\s+' }
    foreach ($path in @($env:USERPROFILE, $tools, $env:CARGO_HOME, $env:RUSTUP_HOME, $root)) {
        if ($path) {
            $flags += "--remap-path-prefix=$path=/src"
            $flags += "--remap-path-prefix=$($path.Replace('\','/'))=/src"
        }
    }
    $env:CARGO_ENCODED_RUSTFLAGS = $flags -join [char]31
    & $cargo build --manifest-path src-tauri/Cargo.toml --target-dir src-tauri/target --release --features custom-protocol --locked
    if ($LASTEXITCODE -ne 0) { throw "Desktop build failed ($LASTEXITCODE)." }
} finally {
    $env:Path, $env:CARGO_HOME, $env:RUSTUP_HOME = $savedPath, $savedCargo, $savedRustup
    $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags
    Pop-Location
}

Write-Host '[3/5] Stopping Server Monitor and installing the new build...'
[void][IO.Directory]::CreateDirectory($release)
try {
    Copy-Item -LiteralPath $build -Destination $stage
    foreach ($notice in 'LICENSE', 'THIRD_PARTY_NOTICES.md') {
        Copy-Item -LiteralPath (Join-Path $root $notice) -Destination $release
    }
    $quit = Start-Process -FilePath $build -ArgumentList '--quit' -Wait -PassThru -WindowStyle Hidden
    if ($quit.ExitCode -ne 0) {
        throw "Shutdown failed ($($quit.ExitCode)). Installed executable left unchanged."
    }
    if (Test-Path -LiteralPath $target) {
        [IO.File]::Replace($stage, $target, [System.Management.Automation.Language.NullString]::Value)
    } else {
        [IO.File]::Move($stage, $target)
    }
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage }
}
Write-Host '[4/5] Starting Server Monitor...'
$app = Start-Process -FilePath $target -WorkingDirectory $release -PassThru
if ($app.WaitForExit(2000)) { throw "Server Monitor exited during startup ($($app.ExitCode))." }
Write-Host "Server Monitor started (PID $($app.Id))."

Write-Host '[5/5] Updating the current user Start menu shortcut...'
$programs = [Environment]::GetFolderPath('Programs', 'Create')
$linkPath = Join-Path $programs 'Server Monitor (Dev).lnk'
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($linkPath)
$link.TargetPath = $target
$link.Arguments = ''
$link.WorkingDirectory = $release
$link.IconLocation = "$target,0"
$link.Save()
$saved = $shell.CreateShortcut($linkPath)
if ($saved.TargetPath -ne $target -or $saved.WorkingDirectory -ne $release -or $saved.Arguments) {
    throw "Could not verify Start menu shortcut: $linkPath"
}
Write-Host "Updated $linkPath"
