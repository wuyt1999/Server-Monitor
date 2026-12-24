# 安全与隐私 / Security and privacy

## 报告问题

本项目尚未公布私人报告渠道。请勿通过公开 Issue、评论或提交记录披露未修复漏洞、访问凭据、主机指纹或真实监控数据。公开仓库启用私密漏洞报告后，请使用该入口提交受影响版本、最小复现步骤、预期与实际结果、影响范围和脱敏证据。

Private reporting is not configured yet. Please do not post sensitive details publicly. Once private reporting is available, include the affected version, impact, reproduction steps and redacted evidence. Never include credentials.

## 信任边界

- 仅连接已获授权的 Linux 主机。服务器端脚本以 SSH 登录账号执行，读取该账号有权访问的系统与进程指标。无需授予 root 权限。
- 只使用自己信任的 OpenSSH 配置、密钥和跳板机。先独立确认主机指纹。如果指纹发生变化，请联系管理员核实原因。不要关闭严格验证。
- 本机 WebView 保存服务器地址、标签与界面偏好。SQLite 保存主机标识、聚合历史、设置及可选通知记录。聚合历史保留 24 小时，通知最多保留 30 天和最近 500 组。过期数据定期清理。请保护 Windows 账号与本地数据目录。
- 桌面通知、悬浮窗和 SSH 错误详情可能显示服务器信息。共享屏幕前请检查通知开关。CLI 的 JSON 输出包含账号、PID 与设备标识。
- 手动检查更新只在配置 GitHub 仓库后可用。它请求 GitHub 公共 API，网络服务会看到常规连接信息。不会附带 SSH 凭据、服务器列表或监控数据。下载页由构建时的项目配置决定，不自动下载或执行文件。
- 发现凭据泄露时优先撤销或轮换相应凭据，再清理日志、备份和提交记录。
