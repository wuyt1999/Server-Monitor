# Server Monitor

在 Windows 上通过 SSH 监控多台 Linux 服务器。快速找到空闲 GPU，查看每个用户的 CPU 和显存占用，显卡空闲时自动提醒。服务器无需安装常驻服务。

**[GitHub 下载](https://github.com/wuyt1999/Server-Monitor/releases/latest) · [Gitee 下载](https://gitee.com/wuyt1999/Server-Monitor/releases)**　Windows 10/11 x64 · 简体中文 · [English](README_EN.md)

![跨服务器 GPU 总览（模拟数据）](docs/fleet.png)

## 主要功能

- **多机总览**　按服务器和型号筛选 GPU，对比利用率和剩余显存。
- **用户排行**　按 Linux 用户查看 CPU、GPU 活跃度和显存占用，支持查看进程。
- **历史趋势**　回看最近 24 小时的负载，自由调整时间范围和曲线平滑度。
- **空闲提醒**　支持托盘常驻、Windows 通知、悬浮窗和提示音。

[浅色界面](docs/light.png) · [深色界面](docs/dark.png) · [命令行与采集实测](docs/validation.md)

## 开始使用

下载 **安装版**（`setup.exe`）或**便携版**（`portable.zip`）。确认主机指纹并配置好 SSH 免交互登录后，打开应用，点击 **添加服务器**，输入 SSH 别名或 `user@host` 即可。

Windows 需要 OpenSSH 和 WebView2，Linux 需要 Python 3.8+ 和可读的 `/proc`。监控 NVIDIA GPU 还需要驱动和 NVML。

[更新日志](CHANGELOG.md) · [开发与构建](CONTRIBUTING.md) · [安全与隐私](SECURITY.md) · [MIT 许可](LICENSE)
