function versionParts(tag: string) {
  if (!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag))
    throw Error("无法识别发布版本号");
  const parts = tag.replace(/^v/, "").split(".").map(Number);
  if (!parts.every(Number.isSafeInteger)) throw Error("版本号超出范围");
  return parts;
}

export async function checkLatest(
  repo: string,
  local: string,
  request = fetch,
) {
  if (!/^[a-z0-9_-][a-z0-9_.-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(repo))
    throw Error("尚未配置发布仓库");
  const response = await request(
    "https://api.github.com/repos/" + repo + "/releases/latest",
    {
      signal: AbortSignal.timeout(10000),
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    },
  );
  if (response.status === 404)
    throw Error("暂无公开的正式版本，或仓库不可访问");
  if (!response.ok)
    throw Error("检查失败（HTTP " + response.status + "），请稍后重试");
  const data = await response.json();
  if (typeof data?.tag_name !== "string" || data.draft || data.prerelease)
    throw Error("未获取到正式版本号");
  const current = versionParts(local);
  const latest = versionParts(data.tag_name);
  const i = latest.findIndex((n, j) => n !== current[j]);
  return i >= 0 && latest[i] > current[i] ? latest.join(".") : null;
}

export function connectionHint(error: string) {
  if (
    /host key verification|host identification has changed|host key is known/i.test(
      error,
    )
  )
    return "请向管理员核对主机指纹，确认无误后再在终端连接。";
  if (/permission denied|authentication failed/i.test(error))
    return "认证失败，请检查用户名、密钥和 ssh-agent。";
  if (/timed out|deadline has elapsed/i.test(error))
    return "连接或采样超时，请检查网络、VPN 和 SSH 端口。";
  if (/could not resolve hostname/i.test(error))
    return "无法解析主机，请检查 SSH 别名或 DNS。";
  if (/connection refused/i.test(error))
    return "连接被拒绝，请检查 SSH 服务和端口。";
  if (/python3.*not found/i.test(error))
    return "请在服务器上安装 Python 3.8 或更高版本。";
  return "请先在终端验证 SSH 连接。";
}
