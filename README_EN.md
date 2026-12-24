# Server Monitor

[![Windows CI](https://github.com/wuyt1999/Server-Monitor/actions/workflows/windows.yml/badge.svg?branch=main)](https://github.com/wuyt1999/Server-Monitor/actions/workflows/windows.yml) · [CI and releases](docs/releases.md)

[简体中文](README.md) · English · [Changelog](CHANGELOG.md) · [MIT](LICENSE) · [GitHub](https://github.com/wuyt1999/Server-Monitor) · [Gitee](https://gitee.com/wuyt1999/Server-Monitor)

Monitor CPU, memory, NVIDIA GPUs and per-user activity across Linux servers from Windows. Find a free GPU, see who is using it and get a notification when a running job releases it. The collector runs over SSH without installing a remote service.

**0.4.0 · Pre-release** · Windows 10/11 x64 · Chinese interface · Build from source

![Cross-server GPU overview with simulated data](docs/fleet.png)

## Quick start

1. Install WebView2 Runtime and the Windows OpenSSH client. The Linux host needs Python 3.8+ and readable `/proc`. NVIDIA metrics require a compatible 64-bit driver and NVML. CPU monitoring works without NVIDIA hardware.
2. Replace `my-server` with a trusted SSH alias or `user@host`. Run `ssh my-server` and verify the host fingerprint with your administrator before accepting it. Configure a key or SSH agent and check `ssh -o BatchMode=yes my-server python3 --version`. Set jump hosts and ports in `~/.ssh/config`.
3. Build on Windows with Node.js 24, Rust MSVC and Visual Studio C++ Build Tools. From the project root, run the following commands in PowerShell.

```powershell
npm ci
.\tools\update-desktop.ps1
```

The script builds the frontend and Rust desktop app, stops the existing instance after a successful build, replaces the executable and starts it. It copies the license and notices into `release\`. To build without restarting, run `npm run build` and then `cargo build --manifest-path src-tauri/Cargo.toml --release --features custom-protocol --locked`.

4. Click **添加服务器** (Add server), enter the same SSH destination and select **添加并连接**. Try the default two-second interval first. Right-click a server to pause, reconnect, edit or remove it. Drag servers and navigation items to reorder them.

## Desktop capabilities

| View | Purpose |
| --- | --- |
| GPU 总览 | Filter all connected GPUs by server or model and compare free memory. |
| 监控总览 / GPU 设备 | Inspect host and card metrics and process ownership. |
| 用户排行 | Rank Linux accounts by CPU, GPU activity and known VRAM. |
| 历史趋势 | Explore up to 24 hours of local history with optional smoothing. |
| 通知与托盘 / 通知历史 | Choose idle thresholds, tray behavior, Toast, floating alerts, Windows sounds and local history independently. |

![Light overview](docs/light.png)

[Dark theme](docs/dark.png) · [Validation results in Chinese](docs/validation.md)

Click the product name for version and license details. A manual check requests the latest stable release from GitHub. It sends no SSH credentials or monitoring data and never installs updates automatically.

### Desktop commands

```powershell
& ".\release\Server Monitor.exe" --host my-server
Start-Process ".\release\Server Monitor.exe" -ArgumentList '--quit' -Wait
Start-Process ".\release\Server Monitor.exe" -ArgumentList '--restart'
```

Use each command separately. Restart takes over as the new GUI process. Quit succeeds even if the app is already closed. Exit code 1 indicates a control failure and 2 indicates conflicting control arguments.

### Command-line collector

```powershell
cargo build --release --locked
.\target\release\server-monitor.exe my-server --interval 2 --count 10
```

Add `--json` for newline-delimited JSON. Redact user names, PIDs, device UUIDs and addresses before sharing. The Rust/Tokio SSH client embeds the Python collector at compile time. The React/TypeScript desktop uses Tauri 2, Apache ECharts and SQLite.

## Privacy and limits

The app uses strict host-key verification and non-interactive authentication. It stores addresses and preferences locally. SQLite retains aggregate samples for up to 24 hours and, if enabled, the latest 500 notification groups for up to 30 days. User and process detail views use in-memory data. Notifications may reveal server details on screen. See [security notes](SECURITY.md).

Users are identified by Linux UID. CPU measurements can miss short-lived processes. Per-process SM samples can overlap, and not all VRAM is attributable to a PID. Missing data does not mean zero use. These values are intended for monitoring, not billing. MIG, MPS, virtualization and older drivers have not been validated.

## Contributing

[Build and test guide](CONTRIBUTING.md) · [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Server Monitor is available under the [MIT License](LICENSE).
