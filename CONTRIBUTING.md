# 参与开发

欢迎提交可复现的问题和小范围改进。界面文案目前使用简体中文，主要功能变化请同步更新两份 README 和 CHANGELOG。

## 本地开发

Windows 10/11 x64 需要 Node.js 24、Rust MSVC、Visual Studio C++ 构建工具、WebView2 和 OpenSSH。采集器测试需要 Python 3.8+。在项目根目录执行以下命令。

```powershell
npm ci
npm run tauri -- dev
```

桌面端使用单实例机制。若已有发布版在运行，请先正常退出。只调样式可使用 `npm run dev`，浏览器中没有真实的 SSH 连接能力。

- `ui/` 包含 React 界面、状态和数据处理。
- `src-tauri/` 管理窗口、托盘、通知、任务与 SQLite。
- `src/` 是 CLI 与桌面端共用的 SSH 会话实现。
- `collectors/linux/` 是随 Rust 一起编译的 Python 脚本。改动后请重编译。

## 本地构建

安装依赖后运行 `.\tools\update-desktop.ps1`，可编译桌面版并重启本地实例。启动成功后，脚本会在当前用户的开始菜单创建或更新 `Server Monitor (Dev)` 快捷方式，指向项目内的 `release\Server Monitor.exe`。只构建不重启时使用以下命令。

```powershell
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --release --features custom-protocol --locked
```

桌面版支持 `--host my-server`、`--quit` 和 `--restart`，三个参数分别使用。命令行采集器的构建、运行和指标说明见[采集验证](docs/validation.md)。

## 验证

```powershell
npm test
npm run build
python -B -m unittest discover -s tests -v
cargo fmt --check
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --locked
cargo test --manifest-path src-tauri/Cargo.toml --release --locked --features custom-protocol
cargo clippy --all-targets --locked -- -D warnings
cargo clippy --manifest-path src-tauri/Cargo.toml --release --features custom-protocol --all-targets --locked -- -D warnings
```

界面回归可运行 `npm run test:ui`，需要本机 Edge，使用模拟 IPC。涉及真实服务器的操作需单独取得授权。不要上传真实 SSH 配置、采样结果、未脱敏截图或日志。

## 版本维护

- 保持 package.json、两个 Cargo.toml、Tauri 配置与三个锁文件中的项目版本一致。直接依赖和传递依赖变化后检查许可及 NOTICE，并同步更新 THIRD_PARTY_NOTICES.md。
- `project.json` 的 github 和 gitee 各自使用 `owner/repository`，未知时留空。配置后须重新构建。GitHub 用于正式版本检查，Gitee 用于项目入口。仅接受稳定标签，例如 `v0.4.0`。
- 在干净目录验证源码构建。检查所有文档截图、生成二进制和调试信息中的本机路径。发布包随附 LICENSE、THIRD_PARTY_NOTICES.md。不要上传目标目录、私有配置或整个工作目录。
- 提交前确认 Git 署名和邮箱可公开。说明改动目的、验证结果和已知限制。安全问题按 [SECURITY.md](SECURITY.md) 处理。

## 维护者双平台同步

本项目以 GitHub 的 `main` 为主线。以下命令供具备两个仓库写权限的维护者在新的 GitHub SSH 克隆中执行一次。先用 `git remote -v` 检查已有配置，不要在个人 Fork 中照搬。

```powershell
git remote add gitee git@gitee.com:wuyt1999/Server-Monitor.git
git remote set-url --add --push origin git@github.com:wuyt1999/Server-Monitor.git
git remote set-url --add --push origin git@gitee.com:wuyt1999/Server-Monitor.git
git branch --set-upstream-to=origin/main main
```

日常在 `main` 上通过 `git pull --ff-only` 获取主仓库更新。提交后运行 `.\tools\sync.ps1`，预检两个目标、推送本地 main 并逐一核对远程提交。可加 `-DryRun` 只预检。发布时可用 `-Tag v0.4.0` 同步一个已存在且指向 main 历史的版本标签。脚本不会自行创建标签。推送正式标签将触发 GitHub Actions 自动发布，详见[发布指南](docs/releases.md)。

普通 `git push` 也会推到两边，但不会执行脚本的预检和核验。直接在网站上合并的改动需要先拉到本地再同步。两个平台无法一次性原子更新，出现部分成功时，先检查两边的提交，整合分叉后重试，避免强推。
