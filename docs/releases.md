# Windows x64 自动构建与双平台发布

[工作流](../.github/workflows/windows.yml) · [运行记录](https://github.com/wuyt1999/Server-Monitor/actions/workflows/windows.yml) · [GitHub Releases](https://github.com/wuyt1999/Server-Monitor/releases) · [Gitee Releases](https://gitee.com/wuyt1999/Server-Monitor/releases)

## 触发方式

向 main 推送或提交合并请求时，如果改动仅涉及 README、.gitignore、更新日志、贡献指南、安全说明、AGENTS.md 或工作流列出的普通文档和截图，GitHub 会跳过 Windows CI。混有代码、依赖、工作流或随包分发的文件时照常构建。手动运行和版本标签不受影响。

纯文档提交无需重新编译。正式发布时优先复用当前提交的工件，也可以沿主线复用最近一次符合条件的构建。发布说明始终从标签对应的 CHANGELOG.md 生成。

| 事件 | 行为 |
| --- | --- |
| 未被过滤的 main 推送或合并请求 | 测试、构建、打包并保留 14 天的 Actions 工件 |
| 在 main 手动运行，留空 mirror_tag | 仅验证与打包 |
| 推送正式版本标签 | 校验版本与主线历史，复用合格工件或完整构建，发布 GitHub Release 后同步至 Gitee |
| 在 main 手动运行，填写已发布的 mirror_tag | 从 GitHub 下载指定正式版，仅补同步 Gitee |

普通提交不会发布版本。Linux 验证任务会重新下载 Windows 工件，复核目录结构、三个文件的 SHA-256 并在运行摘要预览发布说明。只有主仓库的标签推送可以触发正式发布。测试使用模拟服务器，不需要 SSH 密钥。

## 发布前配置

GitHub 发布任务使用本次运行的 `GITHUB_TOKEN`，仅该任务申请 `contents: write`。发布前检查仓库策略是否允许写入 Release。

在 [Gitee 私人令牌](https://gitee.com/profile/personal_access_tokens) 创建有目标仓库 Release 与附件写权限的令牌，选择满足需求的最小权限。将它保存为 GitHub 仓库的 [Actions Secret](https://github.com/wuyt1999/Server-Monitor/settings/secrets/actions/new)，名称为 `GITEE_TOKEN`。不要放进源码、变量、命令行参数或日志。令牌仅传给同步步骤。缺少令牌时该步骤会失败，已发布的 GitHub 版本仍然保留。

创建版本标签前审查目标提交和工作流，限制仓库与版本标签的写权限。两边的项目路径来自 `project.json`。如有依赖变化先更新许可声明。

## 正式发布操作

先更新两套 Cargo 清单、package.json、Tauri 配置和各锁文件版本。在 CHANGELOG.md 新建以 `## 版本号` 开头的条目，首个空格之后允许添加状态或日期。该节正文将成为两个平台的发布说明。提交到 main 后等待检查通过。

发布电脑只需要 Git、两个平台的 SSH 写权限、PowerShell 和 Python 3.11+。从公开 GitHub 仓库使用 SSH 克隆，保留 origin 或 github 指向该仓库，另加 gitee 指向对应的 Gitee SSH 地址。脚本会拒绝禁用推送或地址不符的远端。换电脑无需复制 Gitee 令牌。

先将同一提交同步到双方 main，等待 CI 通过，在干净的 main 上执行预检。第二条命令仅在确认正式发布后执行。

```powershell
.\tools\publish.ps1 -Version 0.4.0 -DryRun
.\tools\publish.ps1 -Version 0.4.0
```

预检不创建标签。正式执行先推送 Gitee，再推送 GitHub 触发构建。如果仅 Gitee 成功，保留本地附注标签，在相同提交上重试。GitHub 已存在标签时脚本停止，请检查原 Actions 运行。

确保工作区干净，标签指向已审查且位于 main 历史中的提交。两个仓库须有相同标签并指向相同提交。工作流只接受匹配项目版本的稳定标签。GitHub 上传成功后 Gitee 任务重新下载同一批文件，校验 SHA-256，再上传并逐个下载核验。同步时不会删除或覆盖已有附件。

## 获取并校验构建结果

在运行详情的 Artifacts 中下载 `windows-x64`，解压后的版本目录包含以下文件。正式版也可直接从两个平台的 Releases 下载。

- `Server-Monitor-<版本>-x64-setup.exe` 为 NSIS 安装版。
- `Server-Monitor-<版本>-x64-portable.zip` 解压后运行 Server Monitor.exe，设置和历史仍保存在 Windows 用户目录。
- `Server-Monitor-CLI-<版本>-x64.zip` 包含命令行采集器。
- `SHA256SUMS.txt` 包含上述三份文件的校验值。二进制文件未签名，校验值只能用于核对文件内容。

将这四个文件放在同一个空目录中，在源码根目录执行 `python tools/release.py verify 目录路径 v0.4.0`。也可以用 PowerShell 的 `Get-FileHash` 单独核对下载结果。

## Rust 缓存与发布复用

Windows 构建与回归任务各自缓存 Cargo 依赖和编译结果。仅 main 推送写入缓存，常规 CI 仍会运行测试。首次构建、工具链或依赖变化及缓存被清理时，耗时可能增加。

main 的 CI 成功后，[复用演练](../.github/workflows/reuse.yml)自动下载刚验证的工件，校验版本、归档摘要、附件和发布说明。也可在 Actions 中选择 **Verify reusable Windows package → Run workflow**，分支选 main。演练只有读取权限，不创建标签或 Release。

仅复用本仓库 main 推送产生的 windows-x64。原 CI 必须成功，构建、校验和项目要求的回归任务均需通过。按运行 ID 和工件 ID 下载，发布前重新校验。标签、主线历史和双平台提交检查始终保留。

脚本沿第一父提交逐次检查差异，最多回溯 100 次，在最近 100 条成功记录中优先选择最近的合格提交。只有每一步都属于上面的忽略范围，才能跨提交复用。遇到代码、依赖、工作流、许可或打包文件变化就停止回溯，即使改动后来被撤销也一样。运行摘要会显示构建提交、目标提交、跨过的文档提交数和工件摘要。

找不到符合条件的工件、已过 14 天保留期或查询超时时自动走完整构建。下载失败或摘要不符时停止发布，检查原 CI 和日志。需要重新生成时，在 Actions 中重新运行对应 main 推送的构建任务，待验证通过后重跑标签工作流。仅重跑发布任务会继续使用之前选定的工件。

## 附件并行与耗时

Gitee 同步默认最多并发处理 3 个文件。在 GitHub 仓库 Settings → Secrets and variables → Actions → Variables 中设置 GITEE_UPLOAD_WORKERS（整数 1～4）可调整上限，设为 1 即串行。无需改动令牌。先回读所有已存在的同名附件，全部校验通过才开始补传。每个文件独立重试和回读 SHA-256。出现错误时停止调度后续文件，等已开始的请求结束再决定能否恢复。若同一批既有临时错误又有校验冲突，优先停止并报告冲突。

打开 Windows CI and releases 的运行摘要查看 Pipeline。表中按本次尝试列出实际执行的任务和步骤（秒），包括 Rust 缓存、构建测试、验证、发布和同步。总耗时从首个任务开始到最后一个业务任务结束，含任务间等待，不含首次排队及生成报告。并行时间不累加。统计任务失败不阻断发布。

镜像任务另有 Gitee 明细，使用单调时钟记录各请求的开始偏移、尝试次数、耗时、结果和退避等待。Attachments including read-back 包含并行上传及回读校验，不能与各分项相加。Gitee 总时间不含下载 GitHub 源附件，那一步在 Pipeline 中单独列出。

在仓库根目录运行 `python -X utf8 -m tools.benchmark_gitee 目录路径`，目录应包含当前版本的完整发布附件。脚本仅连接本机回环 HTTP 服务，使用虚拟令牌，以每请求 100 ms、每连接上传 2 MiB/s 和下载 8 MiB/s 模拟传输。串行与最多三路并行各测三次，输出中位数。结果受附件大小分布和共享带宽影响，不代表公网速度。

## 失败恢复

Gitee 附件上传的网络超时为 300 秒，同步任务总时限为 60 分钟。遇到超时、断连、HTTP 408、429 或常见服务端临时错误，当前操作最多重试两次，分别等待 5 秒和 15 秒。服务端指定更长的 Retry-After 秒数时按其要求等待。

如果仍失败，脚本等待 60 秒，自动恢复一次。它重新核对双平台标签、发布记录与附件清单，下载校验已有文件，仅补传缺失文件。上传响应丢失时也会先查清单再决定是否重传。认证失败、标签不一致或校验冲突会停止同步。恢复只在当前任务内进行，任务被取消或达到总时限后需手动补同步。

- 编译或测试失败时不会运行发布任务。先查看失败步骤的日志，再修复原因。
- GitHub 发布成功、Gitee 失败时，检查令牌、标签和网络。修复后进入 Actions，选择 **Windows CI and releases → Run workflow**，分支选择 main，输入原标签作为 `mirror_tag`。不需要重打标签或重新编译。
- 若已有附件与 GitHub 校验值冲突，任务会停止。请先核实来源，避免强推、移动标签或覆盖已发布的文件。
- 两个平台不能原子发布，Gitee 创建 Release 后，上传完成前可能只有部分附件。以任务成功和校验结果为准。
