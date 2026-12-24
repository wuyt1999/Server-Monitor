import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Button, Modal } from "./Modal";
import { checkLatest } from "./release";
import { version } from "../package.json";
import project from "../project.json";
import logo from "../logo.svg";
import license from "../LICENSE?raw";

export function About({ close }: { close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [latest, setLatest] = useState<string | null>(null);
  const [status, setStatus] = useState(
    project.github
      ? "仅在手动检查时访问 GitHub，不上传监控数据。"
      : "此构建尚未配置发布仓库，检查更新暂不可用。",
  );
  async function check() {
    setBusy(true);
    setLatest(null);
    setStatus("正在检查…");
    try {
      const tag = await checkLatest(project.github, version);
      setLatest(tag);
      setStatus(tag ? "发现新版本 v" + tag : "未发现更新的正式版本。");
    } catch (e) {
      setStatus(
        e instanceof TypeError
          ? "无法访问 GitHub，请检查网络。"
          : e instanceof DOMException
            ? "请求超时，请稍后再试。"
            : String(e).replace(/^Error: /, ""),
      );
    } finally {
      setBusy(false);
    }
  }
  function open(site: string) {
    void invoke("open_project", { site }).catch((e) => setStatus(String(e)));
  }
  return (
    <Modal close={close} title="关于 Server Monitor">
      <div className="about-intro">
        <img src={logo} width={52} alt="" />
        <div>
          <strong>Server Monitor · v{version}</strong>
          <p>Server Monitor contributors · MIT</p>
        </div>
      </div>
      <p className="help">
        通过 SSH 查看 Linux 服务器上的
        CPU、显卡与用户资源占用。监控历史保存在本机。
      </p>
      <div className="flex flex-wrap gap-2 my-4">
        {project.github && (
          <Button onClick={() => open("github")}>
            GitHub <ExternalLink size={14} />
          </Button>
        )}
        {project.gitee && (
          <Button onClick={() => open("gitee")}>
            Gitee <ExternalLink size={14} />
          </Button>
        )}
        <Button
          variant="primary"
          disabled={busy || !project.github}
          onClick={check}
        >
          <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
          检查更新
        </Button>
        {latest && (
          <Button onClick={() => open("release")}>
            前往下载 <ExternalLink size={14} />
          </Button>
        )}
      </div>
      <p className="help" role="status">
        {status}
      </p>
      <details className="license">
        <summary>MIT 开源许可</summary>
        <pre>{license}</pre>
      </details>
    </Modal>
  );
}

export function SetupSteps() {
  return (
    <ol className="setup-steps">
      <li>
        <strong>验证主机指纹</strong>
        <p>
          在 PowerShell 运行 <code>ssh user@host</code>
          ，用实际账号和地址替换示例，向管理员核对指纹后再接受。
        </p>
      </li>
      <li>
        <strong>确认无需交互即可登录</strong>
        <p>
          配置 SSH 密钥或 ssh-agent，运行{" "}
          <code>ssh -o BatchMode=yes user@host python3 --version</code>，确认
          Python 版本至少为 3.8。
        </p>
      </li>
      <li>
        <strong>添加 SSH 地址</strong>
        <p>
          填写同一个地址或本机 SSH 别名。端口和跳板机可在{" "}
          <code>~/.ssh/config</code> 设置。
        </p>
      </li>
    </ol>
  );
}
