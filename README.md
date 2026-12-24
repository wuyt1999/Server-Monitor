# Server Monitor

[![Windows CI](https://github.com/wuyt1999/Server-Monitor/actions/workflows/windows.yml/badge.svg?branch=main)](https://github.com/wuyt1999/Server-Monitor/actions/workflows/windows.yml) · [自动构建与双平台发布](docs/releases.md)

简体中文 · [English](README_EN.md) · [更新日志](CHANGELOG.md) · [MIT 许可证](LICENSE) · [GitHub](https://github.com/wuyt1999/Server-Monitor) · [Gitee](https://gitee.com/wuyt1999/Server-Monitor)

**在 Windows 上通过 SSH 监控多台 Linux 服务器。** 一屏查看哪些 GPU 还有足够显存、当前由哪些用户占用，以及任务结束后何时可以接手。服务器无需安装常驻服务。

**0.4.0 · 待发布**　Windows 10/11 x64　简体中文界面　[从源码构建](#从源码构建)

![模拟数据演示跨服务器 GPU 总览](docs/fleet.png)

| 想解决的问题 | 在哪里看 |
| --- | --- |
| 哪张卡还能跑任务？ | GPU 总览支持按服务器和型号筛选，可对比剩余显存 |
| 谁在使用服务器？ | 用户排行按 Linux UID 汇总 CPU、GPU 活跃度和显存 |
| 过去一天的负载如何？ | 历史趋势支持查看最近 1 分钟至 24 小时，平滑点数可调 |
| 什么时候有空卡？ | 托盘常驻，满足空闲条件后发送 Toast、悬浮提醒或系统提示音 |

[查看实际采集误差与开销](docs/validation.md) · [浅色界面](docs/light.png) · [深色界面](docs/dark.png)

## 快速开始

1. Windows 端需要 WebView2 和 OpenSSH 客户端。Linux 端需要 Python 3.8+ 和可读的 `/proc`。NVIDIA 指标需要兼容的驱动和 NVML。无 GPU 时仍可查看 CPU。
2. 在 PowerShell 执行 `ssh my-server`，将示例替换为可信 SSH 别名或 `user@host`。向管理员核对主机指纹，再接受并配置密钥或 ssh-agent。端口和跳板机可在 `~/.ssh/config` 设置。
3. 执行 `ssh -o BatchMode=yes my-server python3 --version`，确认无需输入密码即可返回 Python 版本。
4. 当前提供[源码构建方式](#从源码构建)。启动 `Server Monitor.exe`，点击“添加服务器”，填入同一 SSH 地址，建议先使用默认的 2 秒采样间隔。

## 桌面版

点击左上角 **Server Monitor** 查看版本与 MIT 许可。点击“检查更新”将查询 GitHub 上最新的正式版，有更新时可打开下载页。应用不自动安装更新。

也可以从命令行添加并选中一个别名。

```powershell
& ".\release\Server Monitor.exe" --host my-server
```

### 命令行退出和重启

即使主窗口已隐藏到托盘，也可以直接运行以下任一命令。两者都保留托盘、通知和服务器设置。

```powershell
Start-Process ".\release\Server Monitor.exe" -ArgumentList '--quit' -Wait
Start-Process ".\release\Server Monitor.exe" -ArgumentList '--restart'
```

`--quit` 等待旧实例退出，未运行时也返回成功。`--restart` 等旧进程结束后由当前进程接管监控，未运行时直接启动，所以重启时请省略 `-Wait`。两个参数必须单独使用。退出码 1 表示控制失败或超时，2 表示参数冲突。更新脚本应检查退出码后再替换文件。

在项目根目录运行 `.\tools\update-desktop.ps1` 即可编译前端和 Rust 桌面端、退出旧实例、替换发布文件并启动新版。编译失败时，正在运行的监控不受影响。首次从不支持命令行退出的旧版升级时，需要先退出旧版。脚本不会强制终止进程。

### 使用说明

- 左侧六个导航项和服务器列表可以分别排序。按住导航项或服务器名称上下拖动，靠近长列表边缘会自动滚动，按 Esc 可取消。也可聚焦到某项后按 Alt + ↑ 或 Alt + ↓ 移动。松开即自动保存在本机，排序不切换页面或服务器，也不会重新连接 SSH。右键点击服务器可暂停或继续监控、重新连接、编辑或移除。重新连接会恢复已暂停的监控。移除需要确认。右侧省略号仍可打开管理窗口。主窗口与悬浮窗已屏蔽网页右键菜单，保留输入框的编辑菜单和系统托盘菜单。
- 左侧切换服务器不会中断其他主机的采集。每台服务器可独立选择 1、2、5、10 秒间隔。连接失败时每 15 秒重试，点击暂停可停止重连。完全退出后，下次启动恢复未暂停的连接。
- 总览显示 CPU、内存、各卡平均忙碌率和总显存使用率。CPU 使用率通过 /proc/stat 计算，空闲时间包含 iowait。内存使用量用 MemTotal 减 MemAvailable。按 GPU 总显存计算显存使用率。缺少数据时显示破折号。
- GPU 卡片显示占用显存最多的可见用户，点击可查看进程。高负载指 GPU 利用率达到 80%，零负载指当前利用率为 0%，不保证有可用显存。
- 用户排行可按显存、CPU、卡数或最大单进程 SM 排序，支持按用户名搜索。卡数包括图形进程。SM 不跨进程累加。
- 监控总览和历史趋势共用两条滑动条。“显示范围”可调为最近 1 分钟至 24 小时，默认 5 分钟。滑轨前半段每格 1 分钟，随后在 1～3 小时、3～6 小时、6～12 小时、12～24 小时分别每格调整 5、15、30、60 分钟。“平滑”按钮可切换原始折线和加权曲线，右侧滑动条可选 3 至 31 点的奇数，默认 3 点。拖动即时更新，聚焦后也可用方向键微调。采样点越靠近中心，权重越大。点数越多，曲线越平滑，短时峰值也越容易被削弱。曲线两端和缺失处会对称缩小窗口，最新值保留实测读数。悬停可查看原始值，关闭平滑可查看原始折线。这些偏好保存在本机，不影响历史数据或通知判定。
- 历史趋势最多显示最近 24 小时的数据。样本密集时，绘图会保留分段内各项指标的高低点、首尾和缺失边界。平滑仍使用原始相邻采样。横轴按客户端收到数据的时间绘制，未采集时段没有补造样本。SQLite 在本机保存主机标识、时间和四项汇总百分比，启动和采集期间定期清除超过 24 小时的数据。用户与进程明细只在内存显示。地址、显示名、暂停状态、间隔和主题保存在本机 WebView 配置中。移除或更换 SSH 地址会删除旧地址的本地历史。
- 左下角切换浅色、深色或跟随系统。下图使用界面测试的模拟数据。[深色预览](docs/dark.png)

![浅色总览](docs/light.png)

### 多台服务器与后台监控

在左上角打开 **GPU 总览**，可按服务器名或型号搜索，按空闲状态或可用显存排序。点击服务器名可进入单机设备页，点击 GPU 编号或行末箭头可以查看进程。使用驱动报告的可用显存。暂停、掉线、采样超过两倍采样间隔加 2 秒的服务器不参与资源汇总。页首截图使用模拟数据。

**关闭窗口默认收进 Windows 托盘**，采集、历史记录和提醒继续运行。左键点击托盘图标或重新打开程序可恢复窗口，右键选择“退出”可停止监控。已有实例时再次运行只会恢复原窗口。托盘不可用时关闭窗口会退出，避免程序隐藏后无法访问。

左下角 **通知与托盘** 可切换关闭行为、发送测试通知和修改所有服务器的空闲规则。默认开启 Windows 通知，GPU 利用率不超过 5%、可用显存至少 8 GiB，连续满足 30 秒后判为空闲。“确认中”表示已满足当前采样条件，仍在计时。空闲仅代表达到配置的阈值，不能保证设备无人使用或已为你预留。

- 同一连接中，每张卡从占用转为空闲时提醒一次，5 分钟内不重复提醒。首次采样就已空闲的卡只更新状态。缺失数据、采样中断、重新连接或修改阈值会重置判定。不同卡在同一台服务器同一帧达标时合并通知。
- 提醒会显示 SSH 地址或别名、GPU 编号、利用率与可用显存。共享屏幕时可关闭实时提醒，只记录历史。
- **GPU 空闲通知** 是实时总开关。以下四项都可以独立设置，升级会沿用旧版的总开关和阈值。打开“测试通知”会按当前选择预览，不会保存设置或产生应用内历史。点击“保存”后规则生效。

| 选项 | 行为 |
| --- | --- |
| Windows 原生 Toast | 在当前用户的 AppUserModelId 下注册 Server Monitor，向 Windows 发送静音通知。横幅显示受系统设置和勿扰模式影响。 |
| 悬浮通知窗口 | 主屏右上方独立显示 12 秒，支持排队、关闭或点击恢复主窗口。系统勿扰不会自动隐藏此窗口。 |
| 提示音 | 每组实时提醒请求播放一次 Windows 通知音，不依赖 Toast，声音由系统声音方案控制。 |
| 通知历史记录 | 独立于实时总开关，开启后写入本机 SQLite。关闭后停止新增，已存记录仍可查看。 |

左侧 **通知历史** 按时间倒序列出近 30 天最新 500 组事件，支持搜索和确认清空。记录包括时间、服务器、卡号、可用显存、利用率以及各通道的提交结果。已提交表示接口接受了请求，不能保证用户看见横幅或听到声音。清空不会影响监控曲线或 Windows 通知中心。GPU 总览下方保留本次运行最近 20 组记录。

### 从源码构建

Windows 构建需预先安装 Rust MSVC 工具链、Visual Studio C++ 构建工具、WebView2 和 Node.js 24。一键编译、更新并启动发布版可运行以下命令。

```powershell
.\tools\update-desktop.ps1
```

首次缺少 Vite 时，脚本会自动运行 `npm ci`。更新前端依赖锁文件后，请先运行 `npm ci`。脚本优先使用 PATH 中的 Cargo。若使用独立工具链，可将包含 `cargo` 和 `rustup` 两个目录的绝对路径写入 `.local/rust-tools.txt`，该文件不提交到版本库。

单独启动开发模式可运行以下命令。

```powershell
npm ci
npm run tauri -- dev
```

构建独立应用，在 `src-tauri/target/release` 下生成 `server-monitor-desktop.exe`。

```powershell
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --release --features custom-protocol --locked
```

### 桌面版检查

Windows 界面测试使用本机 Edge 和模拟 IPC，不发起 SSH 连接。

```powershell
npm test
npm run test:ui
cargo test --manifest-path src-tauri/Cargo.toml --release --locked
```

## 命令行版

通过一条 OpenSSH 连接定时采集 Linux 服务器的 CPU、NVIDIA GPU 和显存，按有效 UID 汇总。Rust + Tokio 负责 SSH 生命周期、JSON Lines 校验和表格输出。远端代码编译时嵌入客户端，通过标准输入交给 Python 解释器运行。不会在服务器上写入脚本、安装依赖、启动后台服务或开放端口。

### 运行命令行版

客户端需要 Windows OpenSSH，目标主机已在 known_hosts 中验证，且允许非交互式密钥或 ssh-agent 登录。使用本机可信 SSH 配置中的别名。服务器需有 Python 3.8+、可读的 Linux /proc 和 64 位 NVIDIA 驱动库 libnvidia-ml.so.1。没有驱动时继续展示 CPU 并报告 GPU 错误。当前验证环境为 Linux x86_64、Python 3.10、驱动 550。

在 PowerShell 中从项目根目录运行。将示例中的 my-server 换成自己的 SSH 别名。

```powershell
cargo build --release --locked
.\target\release\server-monitor.exe my-server --interval 2 --count 10
```

已有编译产物可直接执行第二行。默认每 2 秒一帧，共 10 帧，支持 1 至 60 秒间隔和 1 至 86400 帧。第一帧前会先取 CPU 基线。按 Ctrl+C 可中止。修改 collectors 下的代码需要重新编译。原型单次连接一个主机，不自动重连。

- CORES 为两次快照之间用户消耗的逻辑核心数。HOST % 为该数值除以整机逻辑 CPU 数后转为百分比。只列有 CPU 计数增量或 GPU 进程的用户。
- GPU4:85% 表示整卡忙碌率。用户行的 4:512.0[82,30] 表示 GPU 4 上该用户占用 512 MiB，两条有采样的进程 SM 指标分别为 82% 和 30%。不同进程可能并行，不把百分比相加。N/A 表示没有可用采样。方括号只列有效值，逐 PID 的缺失值和时间戳见 JSON。
- VRAM MiB 为该用户所有卡的已知进程显存之和，同卡同 PID 的计算和图形上下文只计一次。驱动保留等未归属内存不分摊。partial 提示部分进程显存不可用。
- --json 输出每行一个 JSON 对象，含 users、cards、cost 等。只使用 Linux UID，不推测共享账号背后的自然人。数据中含用户名、PID 和设备 UUID，公开分享前请脱敏。

## 验证和开销

本地统计脚本只用 Python 标准库。建议使用 PowerShell 7。下列两个命令应分别运行。

```powershell
.\target\release\server-monitor.exe my-server --interval 2 --count 15 --verify --json | python tools/compare.py
.\target\release\server-monitor.exe my-server --interval 2 --count 30 --json | python tools/measure.py
```

--verify 需要间隔至少 2 秒，并依赖远端 procps 的 top、ps 和支持 pmon 的 nvidia-smi。取 top 第二帧作为全窗口均值，以 ps 的有效 UID 对照归属，以 pmon 的同卡同 PID 记录核对显存和进程 SM。只输出统计信息，不输出参考工具里的命令行。compare.py 将任一来源平均用量至少 0.1 核且 UID 可确认的用户纳入 CPU 误差摘要，其余也保留在明细中。

普通采样时，measure.py 统计远端 Python 进程 CPU 时间、采集耗时和峰值 RSS，以及 JSON 行的 UTF-8 字节数。CPU 时间包含上帧的序列化和输出，不含初始化、基线和最后一帧的输出。传输量不含 SSH 封装、握手与脚本上传。请检查输出帧数是否符合预期。参考工具会干扰资源消耗，因此基准脚本拒绝混用 --verify。

## 边界

- CPU 计算使用 /proc/PID/stat 的 utime 和 stime 差值，以 PID 和 starttime 配对。新出现或已退出的进程没有完整区间，两次采样之间结束的短任务会漏计。进程退出或权限受限使 UID 无法确认时，保留已测增量并标记 <unknown>。hidepid、容器和 PID 命名空间可能影响可见范围。
- NVML 读取同一进程最近的 SM 采样。整卡、进程和对照工具的时间窗口可能不同。没有新的样本时不会沿用旧值。未验证 MIG、MPS、虚拟化、非 NVIDIA 设备或旧驱动。缺少 v3 进程接口时会报告错误。
- 该工具适合查看实时趋势，不能用作精确的资源计费依据。详见[实测记录](docs/validation.md)。

## 技术架构与贡献

React、TypeScript 和 Apache ECharts 负责展示。Tauri 2 管理 Windows 桌面集成和 SQLite 历史记录。桌面端和 CLI 共用 Rust/Tokio SSH 采集模块，远端通过 Python 标准库与 NVML 获取指标。

[贡献指南](CONTRIBUTING.md) · [安全与隐私](SECURITY.md) · [第三方许可](THIRD_PARTY_NOTICES.md)

本项目采用 [MIT 许可证](LICENSE) · [GitHub](https://github.com/wuyt1999/Server-Monitor) · [Gitee](https://gitee.com/wuyt1999/Server-Monitor)，第三方组件保留各自许可。

## 开发检查

```powershell
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --locked
python -B -m unittest discover -s tests -v
```
