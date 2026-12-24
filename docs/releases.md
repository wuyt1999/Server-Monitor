# Windows x64 自动构建与双平台发布

[工作流](../.github/workflows/windows.yml) · [运行记录](https://github.com/wuyt1999/Server-Monitor/actions/workflows/windows.yml) · [GitHub Releases](https://github.com/wuyt1999/Server-Monitor/releases) · [Gitee Releases](https://gitee.com/wuyt1999/Server-Monitor/releases)

## 触发方式

| 事件 | 行为 |
| --- | --- |
| 向 main 提交或发起合并请求 | 测试、构建、打包并保留 14 天的 Actions 工件 |
| 在 main 手动运行，留空 mirror_tag | 仅验证与打包 |
| 推送正式版本标签 | 校验版本与主线历史，完整构建后发布 GitHub Release，随后同步至 Gitee |
| 在 main 手动运行，填写已发布的 mirror_tag | 从 GitHub 下载指定正式版，仅补同步 Gitee |

普通提交不会发布版本。Linux 验证任务会重新下载 Windows 工件，复核目录结构、三个文件的 SHA-256 并在运行摘要预览发布说明。只有主仓库的标签推送可以触发正式发布。测试使用模拟服务器，不需要 SSH 密钥。

## 发布前配置

GitHub 发布任务使用本次运行的 `GITHUB_TOKEN`，仅该任务申请 `contents: write`。发布前检查仓库策略是否允许写入 Release。

在 [Gitee 私人令牌](https://gitee.com/profile/personal_access_tokens) 创建有目标仓库 Release 与附件写权限的令牌，选择满足需求的最小权限。将它保存为 GitHub 仓库的 [Actions Secret](https://github.com/wuyt1999/Server-Monitor/settings/secrets/actions/new)，名称为 `GITEE_TOKEN`。不要放进源码、变量、命令行参数或日志。令牌仅传给同步步骤。缺少令牌时该步骤会失败，已发布的 GitHub 版本仍然保留。

创建版本标签前审查目标提交和工作流，限制仓库与版本标签的写权限。两边的项目路径来自 `project.json`。如有依赖变化先更新许可声明。

## 正式发布操作

先更新两套 Cargo 清单、package.json、Tauri 配置和各锁文件版本。在 CHANGELOG.md 新建以 `## 版本号` 开头的条目，首个空格之后允许添加状态或日期。该节正文将成为两个平台的发布说明。提交到 main 后等待检查通过。

下面以 0.4.0 为例。**最后一条命令会触发正式发布**，日常构建请勿创建版本标签。

```powershell
git status --short
git tag -a v0.4.0 -m "Server Monitor 0.4.0"
.\tools\sync.ps1 -Tag v0.4.0 -DryRun
.\tools\sync.ps1 -Tag v0.4.0
```

确保工作区干净，标签指向已审查且位于 main 历史中的提交。两个仓库须有相同标签并指向相同提交。工作流只接受匹配项目版本的稳定标签。GitHub 上传成功后 Gitee 任务重新下载同一批文件，校验 SHA-256，再上传并逐个下载核验。同步时不会删除或覆盖已有附件。

## 获取并校验构建结果

在运行详情的 Artifacts 中下载 `windows-x64`，解压后的版本目录包含以下文件。正式版也可直接从两个平台的 Releases 下载。

- `Server-Monitor-<版本>-x64-setup.exe` 为 NSIS 安装版。
- `Server-Monitor-<版本>-x64-portable.zip` 解压后运行 Server Monitor.exe，设置和历史仍保存在 Windows 用户目录。
- `Server-Monitor-CLI-<版本>-x64.zip` 包含命令行采集器。
- `SHA256SUMS.txt` 包含上述三份文件的校验值。二进制文件未签名，校验值只能用于核对文件内容。

将这四个文件放在同一个空目录中，在源码根目录执行 `python tools/release.py verify 目录路径 v0.4.0`。也可以用 PowerShell 的 `Get-FileHash` 单独核对下载结果。

## 失败恢复

- 编译或测试失败时不会运行发布任务。先查看失败步骤的日志，再修复原因。
- GitHub 发布成功、Gitee 失败时，检查令牌、标签和网络。修复后进入 Actions，选择 **Windows CI and releases → Run workflow**，分支选择 main，输入原标签作为 `mirror_tag`。不需要重打标签或重新编译。
- 若已有附件与 GitHub 校验值冲突，任务会停止。请先核实来源，避免强推、移动标签或覆盖已发布的文件。
- 两个平台不能原子发布，Gitee 创建 Release 后，上传完成前可能只有部分附件。以任务成功和校验结果为准。
