# Server Monitor

Monitor multiple Linux servers over SSH from Windows. Find a free GPU, see who is using CPU and GPU memory, and get notified when a card becomes idle. No server agent required.

**[Download on GitHub](https://github.com/wuyt1999/Server-Monitor/releases/latest) · [Download on Gitee](https://gitee.com/wuyt1999/Server-Monitor/releases)** · Windows 10/11 x64 · Chinese UI · [简体中文](README.md)

![GPU overview across servers with simulated data](docs/fleet.png)

## Features

- **GPU overview** — Filter by server or model and compare utilization and available VRAM.
- **User rankings** — Inspect CPU use, GPU activity, VRAM and processes by Linux user.
- **History** — Explore up to 24 hours of data with adjustable time ranges and smoothing.
- **Idle alerts** — Run in the system tray with Windows notifications, pop-ups and sounds.

[Light theme](docs/light.png) · [Dark theme](docs/dark.png) · [CLI and benchmarks](docs/validation.md)

## Get started

Download the **installer** (`setup.exe`) or **portable app** (`portable.zip`). Verify the host fingerprint and configure non-interactive SSH access. Open the app, select **添加服务器** (Add server) and enter an SSH alias or `user@host`.

Windows requires OpenSSH and WebView2. Linux requires Python 3.8+ and readable `/proc`. NVIDIA GPU monitoring also requires the driver and NVML.

[Changelog](CHANGELOG.md) · [Development and builds](CONTRIBUTING.md) · [Security and privacy](SECURITY.md) · [MIT License](LICENSE)
