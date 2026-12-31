import { test, expect, type Page } from "@playwright/test";

test("ranking columns stay aligned across live samples and scrollbar changes", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.isTauri = true;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd: string, args: any) => {
        if (cmd === "profiles") return { host: "test-node" };
        if (cmd === "ssh_aliases") return [];
        if (cmd === "history") return [];
        if (cmd !== "connect") return;
        w.sample = (high: boolean) => {
          const users = Array.from({ length: high ? 24 : 4 }, (_, i) => ({
            uid: !high && i === 0 ? 42 : 1000 + i,
            name:
              i === 0
                ? high
                  ? "long-running-training-account"
                  : "_apt"
                : "u" + i,
            process_count: i + 1,
            cpu_cores: high ? 100.1 : 0.01,
            host_pct: high ? 39.1 : 0.01,
            vram_bytes: high ? 123 * 2 ** 30 : 0,
            missing_vram: 0,
            gpus: {
              0: {
                vram_bytes: 0,
                sm_samples_pct: high ? Array(12).fill(100) : [],
              },
            },
          }));
          args.events.onmessage({
            state: "online",
            point: { t: Date.now(), cpu: 1, ram: 1, gpu: 1, vram: 1 },
            frame: {
              users: high
                ? users
                : [
                    ...users,
                    { ...users[0], name: "_rpc", uid: 43 },
                    { ...users[0], name: "<unknown>", uid: null },
                  ],
              cards: [
                {
                  index: 0,
                  uuid: "test",
                  name: "test",
                  errors: [],
                  processes: [],
                },
              ],
              ram: {},
              logical_cpus: 256,
            },
          });
        };
        w.sample(false);
      },
    };
  });
  await page.goto("/");
  const table = page.locator(".ranking table");
  const geometry = () =>
    table.evaluate((t) =>
      Array.from(t.querySelectorAll("th, tbody tr:first-child td"), (cell) => {
        const { x, width, height } = cell.getBoundingClientRect();
        return [x, width, height];
      }),
    );
  await expect(table).toBeVisible();
  for (const full of [false, true]) {
    if (full)
      await page.getByRole("button", { name: "用户排行", exact: true }).click();
    for (const width of [1920, 1460, 1281, 1111, 960]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(table.locator("tbody tr")).toHaveCount(4);
      await expect(table.getByText("other", { exact: true })).toHaveCount(1);
      await expect(table).not.toContainText(/_apt|_rpc|<unknown>/);
      const before = await geometry();
      const panelHeight = await page
        .locator(".ranking")
        .evaluate((e) => e.clientHeight);
      await table.getByRole("button", { name: "CPU 核数" }).click();
      expect(await geometry()).toEqual(before);
      expect(
        await table
          .locator("th button")
          .evaluateAll((buttons) =>
            buttons
              .filter((b) => b.scrollWidth > b.clientWidth)
              .map((b) => b.textContent),
          ),
      ).toEqual([]);
      await page.evaluate(() => (window as any).sample(true));
      await expect(table.locator("tbody tr")).toHaveCount(full ? 10 : 5);
      if (full) {
        const spacing = await page.locator(".rank-list").evaluate((list) => {
          const cells = list.querySelectorAll("tbody tr:first-child td");
          const bounds = list.getBoundingClientRect();
          return {
            right:
              bounds.left +
              list.clientWidth -
              cells[5].getBoundingClientRect().right,
            firstGap: cells[1].getBoundingClientRect().right - bounds.left,
            overflow: list.scrollWidth - list.clientWidth,
          };
        });
        expect(spacing.right).toBeGreaterThanOrEqual(width >= 1460 ? 80 : 15);
        expect(spacing.firstGap).toBeLessThan(320);
        expect(spacing.overflow).toBe(0);
        expect(
          await page.locator(".ranking").evaluate((e) => e.clientHeight),
        ).toBe(panelHeight);
      }
      expect.soft(await geometry()).toEqual(before);
      expect
        .soft(
          await page
            .locator(".ranking")
            .evaluate((el) => el.scrollWidth - el.clientWidth),
        )
        .toBe(0);
      await page.evaluate(() => (window as any).sample(false));
    }
  }
  await page.evaluate(() => (window as any).sample(true));
  const limit = page.getByLabel("显示人数");
  await limit.selectOption("0");
  await expect(table.locator("tbody tr")).toHaveCount(24);
  await limit.selectOption("3");
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await page.getByPlaceholder("搜索用户").fill("u23");
  await expect(table.locator("tbody td")).toHaveText([
    /u23$/,
    "24",
    "100.10",
    "39.10%",
    "1200%",
    "123.00 GiB",
  ]);
  await page.reload();
  await page.getByRole("button", { name: "用户排行", exact: true }).click();
  await expect(limit).toHaveValue("3");
  await expect(table.locator("tbody tr")).toHaveCount(3);
});
test("SSH suggestions refresh while editing and after reopening without reconnecting", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.isTauri = true;
    w.aliases = ["first"];
    w.connects = 0;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd: string) => {
        if (cmd === "profiles") return { host: "active" };
        if (cmd === "history") return [];
        if (cmd === "connect") w.connects++;
        if (cmd === "ssh_aliases") {
          if (!w.aliases) throw Error("temporarily unavailable");
          return w.aliases;
        }
      },
    };
  });
  await page.goto("/");
  const add = page.locator("aside .add");
  const options = page.locator("#aliases option");
  const change = (aliases: string[] | null) =>
    page.evaluate((list) => {
      (window as any).aliases = list;
      window.dispatchEvent(new Event("focus"));
    }, aliases);
  await add.click();
  await expect(options).toHaveAttribute("value", "first");
  await page.getByLabel("SSH 地址").fill("manual");
  await page.getByLabel("显示名称").fill("Lab");
  await page.evaluate(() => {
    (window as any).aliases = ["updated", "cloud"];
  });
  await expect(options).toHaveCount(2);
  await expect(options.first()).toHaveAttribute("value", "updated");
  await change(null);
  await expect(page.getByText(/暂时无法读取/)).toBeVisible();
  await expect(options).toHaveCount(2);
  await change([]);
  await expect(options).toHaveCount(0);
  await expect(page.getByLabel("SSH 地址")).toHaveValue("manual");
  await expect(page.getByLabel("显示名称")).toHaveValue("Lab");
  await page.keyboard.press("Escape");
  await change(["reopened"]);
  await add.click();
  await expect(options).toHaveAttribute("value", "reopened");
  expect(await page.evaluate(() => (window as any).connects)).toBe(1);
});

test("multiple servers, ranking, charts, details, saved preferences and removal", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const w = window as any;
    w.isTauri = true;
    const points = Array.from({ length: 140 }, (_, i) => ({
      t: Date.now() - (140 - i) * 2000,
      cpu: 20 + 7 * Math.sin(i * 0.23) + 3 * Math.cos(i * 1.7),
      gpu: 49 + Math.sin(i * 0.16) * 10 + Math.cos(i * 2) * 3,
      ram: 36 + Math.cos(i * 0.1),
      vram: 22 + i / 23,
    }));
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd: string, a: any) => {
        if (cmd === "profiles") return {};
        if (cmd === "ssh_aliases") return ["node-a", "node-b"];
        if (cmd === "history") return points;
        if (cmd === "connect") {
          const gib = 2 ** 30;
          const users = Array.from({ length: 5 }, (_, i) => ({
            uid: 1000 + i,
            name: ["alex", "lin", "rui", "mira", "sam"][i],
            process_count: 10 - i,
            host_pct: i + 1,
            cpu_cores: (i + 1) * 2.56,
            vram_bytes: i === 4 ? gib / 16 : (5 - i) * gib * (i < 3 ? 4 : 2),
            gpus: {},
          }));
          const cards = [0, 45, 76, 2, 98, 61, 90, 85].map((busy_pct, i) => {
            const uid = i % 5;
            const used = (5 - uid) * gib * 2;
            Object.assign(users[uid].gpus, {
              [i]: { vram_bytes: used, sm_samples_pct: [busy_pct] },
            });
            return {
              name: "NVIDIA GeForce RTX 4090",
              uuid: "GPU-" + i,
              index: i,
              errors: [],
              processes: [
                {
                  pid: 100 + i,
                  uid: users[uid].uid,
                  vram_bytes: used,
                  sm_pct: busy_pct,
                },
              ],
              temp_c: 30 + Math.round(busy_pct * 0.4),
              total_bytes: gib * 24,
              used_bytes: used,
              busy_pct,
            };
          });
          Object.assign(users[0].gpus, {
            3: { vram_bytes: gib, sm_samples_pct: [3] },
          });
          cards[3].processes.push({
            pid: 200,
            uid: users[0].uid,
            vram_bytes: gib,
            sm_pct: 3,
          });
          a.events.onmessage({
            state: "online",
            point: {
              cpu: 18.5,
              ram: 36.13,
              gpu: a.host === "node-a" ? 57.125 : null,
              vram: a.host === "node-a" ? 28.125 : null,
              t: Date.now(),
            },
            frame: {
              cards: a.host === "node-a" ? cards : [],
              users,
              logical_cpus: 256,
              ram: { total_bytes: 512 * gib, used_bytes: 185 * gib },
            },
          });
        }
      },
    };
  });
  await page.goto("/");
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const add = async (host: string) => {
    await page.locator("aside .add").click();
    await page.getByLabel("SSH 地址").fill(host);
    await btn("添加并连接").click();
    await expect(page.locator("h1")).toHaveText(host);
  };
  await add("node-a");
  await expect(page.locator(".tile")).toHaveCount(8);
  await expect(btn("查看 GPU 3 详情").locator(".tilefoot")).toContainText(
    "alex",
  );
  await expect(page.locator("canvas")).toBeVisible();
  const smoothing = btn("平滑");
  const strength = page.getByRole("slider", { name: "平滑强度" });
  const minutes = page.getByRole("slider", { name: "显示范围" });
  await expect(minutes).toHaveValue("5");
  await expect(smoothing).toHaveAttribute("aria-pressed", "true");
  await expect(strength).toHaveAttribute("aria-valuetext", "2%");
  await expect(strength).toHaveAttribute("title", /目标窗口 6 秒/);
  if (process.env.CAPTURE_TRENDS)
    await page
      .locator(".trends")
      .screenshot({ path: ".local/trends-smooth.png" });
  const canvas = page.locator(".chart canvas").first();
  const before = await canvas.evaluate((el) =>
    (el as HTMLCanvasElement).toDataURL(),
  );
  for (let i = 0; i < 3; i++) await strength.press("ArrowRight");
  await expect(strength).toHaveAttribute("aria-valuetext", "2.3%");
  await expect
    .poll(() =>
      canvas.evaluate(
        (el, snapshot) => (el as HTMLCanvasElement).toDataURL() !== snapshot,
        before,
      ),
    )
    .toBe(true);
  if (process.env.CAPTURE_TRENDS)
    await page
      .locator(".trends")
      .screenshot({ path: ".local/trends-strength.png" });
  await smoothing.click();
  await expect(smoothing).toHaveAttribute("aria-pressed", "false");
  await expect(strength).toBeDisabled();
  await minutes.press("Home");
  await expect(minutes).toHaveValue("1");
  const track = (await minutes.boundingBox())!;
  await page.mouse.move(track.x + 6, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  const dragged = await minutes.inputValue();
  expect(Number(dragged)).toBeGreaterThanOrEqual(59);
  expect(Number(dragged)).toBeLessThanOrEqual(61);
  await expect(minutes).toHaveAttribute(
    "aria-valuetext",
    Number(dragged) === 59
      ? "59 分钟"
      : Number(dragged) === 60
        ? "1 小时"
        : "1 小时 5 分",
  );
  if (process.env.CAPTURE_TRENDS)
    await page.locator(".trends").screenshot({ path: ".local/trends-raw.png" });
  await smoothing.click();
  await btn("高负载").click();
  await expect(page.locator(".tile")).toHaveCount(3);
  await btn("全部").first().click();
  await btn("查看 GPU 3 详情").click();
  await expect(page.getByRole("dialog")).toContainText("103");
  await page.keyboard.press("Escape");
  await btn("深色").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await add("node-b");
  await expect(page.getByText("未检测到 NVIDIA 显卡")).toBeVisible();
  await btn("node-a").click();
  if (process.env.CAPTURE_PREVIEWS) {
    for (const [button, mode] of [
      ["浅色", "light"],
      ["深色", "dark"],
    ]) {
      await btn(button).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
      await page.screenshot({
        path: "docs/" + mode + ".png",
        animations: "disabled",
      });
    }
  }
  await btn("暂停").click();
  await expect(page.getByText("已暂停", { exact: true })).toBeVisible();
  await btn("继续").click();
  await btn("用户排行").click();
  await expect(page.locator(".ranking th")).toHaveText([
    "用户",
    "进程数",
    "CPU 核数",
    "CPU 占比",
    "GPU 用量",
    "显存用量",
  ]);
  await btn("进程数").click();
  await expect(page.locator("tbody tr").first()).toContainText("alex");
  await btn("GPU 用量").click();
  await expect(page.locator("tbody tr").first()).toContainText("rui");
  await expect(page.locator("tbody tr").first()).toContainText("161%");
  await expect(
    page.locator("tbody tr").filter({ hasText: "sam" }),
  ).toContainText("0.06 GiB");
  await btn("CPU 核数").click();
  await expect(page.locator("tbody tr").first()).toContainText("sam");
  await btn("CPU 核数").click();
  await expect(page.locator("tbody tr").first()).toContainText("alex");
  await expect(page.locator('th[aria-sort="ascending"]')).toHaveText(
    "CPU 核数",
  );
  await btn("CPU 占比").press("Enter");
  await expect(page.locator('th[aria-sort="descending"]')).toHaveText(
    "CPU 占比",
  );
  await expect(page.locator("tbody tr").first()).toContainText("sam");
  await page.getByPlaceholder("搜索用户").fill("mira");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await btn("历史趋势").click();
  await expect(smoothing).toHaveAttribute("aria-pressed", "true");
  await expect(strength).toHaveAttribute("aria-valuetext", "2.3%");
  await expect(minutes).toHaveValue(dragged);
  await strength.press("Home");
  await expect(strength).toHaveAttribute("aria-valuetext", "0.1%");
  await minutes.press("Home");
  await expect(strength).toHaveAttribute("title", /最少 3 点覆盖约 4 秒/);
  await strength.press("End");
  await expect(strength).toHaveAttribute("aria-valuetext", "10%");
  await smoothing.click();
  await minutes.press("End");
  await expect(minutes).toHaveAttribute("aria-valuetext", "24 小时");
  const vramLegend = page
    .locator(".legend")
    .getByRole("button", { name: "显存" });
  await vramLegend.click();
  await expect(vramLegend).toHaveAttribute("aria-pressed", "false");
  await btn("内存").click();
  await btn("用户排行").click();
  await btn("历史趋势").click();
  await expect(btn("内存")).toHaveAttribute("aria-pressed", "false");
  await expect(vramLegend).toHaveAttribute("aria-pressed", "false");
  await btn("监控总览").click();
  await expect(vramLegend).toHaveAttribute("aria-pressed", "false");
  await btn("GPU").click();
  await btn("CPU").click();
  await expect(btn("CPU")).toHaveAttribute("aria-pressed", "true");
  await btn("GPU").click();
  await page.reload();
  await expect(vramLegend).toHaveAttribute("aria-pressed", "false");
  await expect(btn("内存")).toHaveAttribute("aria-pressed", "false");
  await expect(btn("GPU")).toHaveAttribute("aria-pressed", "true");
  await btn("内存").click();
  await vramLegend.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(smoothing).toHaveAttribute("aria-pressed", "false");
  await smoothing.click();
  await expect(strength).toHaveAttribute("aria-valuetext", "10%");
  await expect(minutes).toHaveAttribute("aria-valuetext", "24 小时");
  if (process.env.CAPTURE_TRENDS)
    await page
      .locator(".trends")
      .screenshot({ path: ".local/trends-sliders-dark.png" });
  await expect(page.locator(".server")).toHaveCount(2);
  await btn("管理 node-b").click();
  await btn("移除").click();
  await btn("确认移除").click();
  await expect(page.locator(".server")).toHaveCount(1);
  await btn("浅色").click();
  for (const width of [1460, 1280, 1111, 960]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(strength).toBeVisible();
    expect(
      await page
        .locator(".trend-controls")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    if (process.env.CAPTURE_TRENDS && width === 1111)
      await page
        .locator(".trends")
        .screenshot({ path: ".local/trends-compact.png" });
    expect((await minutes.boundingBox())!.width).toBeGreaterThan(80);
    expect(
      await page
        .locator(".legend")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect(
      await page
        .locator("main")
        .evaluate((m) => m.scrollWidth <= m.clientWidth),
    ).toBe(true);
  }
  expect(errors).toEqual([]);
});

test("fleet compares servers, filters stale devices and edits notification preferences", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.isTauri = true;
    const hosts = ["Lab-East", "Lab-West", "Lab-North"].map((host) => ({
      label: host,
      host,
      interval: 10,
      paused: false,
    }));
    localStorage.setItem(
      "server-monitor.v1",
      JSON.stringify({ hosts, theme: "light", selected: "Lab-East" }),
    );
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd: string, a: any) => {
        if (cmd === "profiles") return { tray: true };
        if (cmd === "ssh_aliases") return [];
        if (cmd === "history") return [];
        if (cmd === "test_notification") {
          w.preview = a.settings;
          return ["toast", "floating", "sound"]
            .filter((k) => a.settings[k])
            .map((name) => ({ name, error: null }));
        }
        if (cmd === "notification_history")
          return w.cleared
            ? []
            : [
                {
                  id: 5,
                  t: Date.now(),
                  host: "Lab-East",
                  messages: ["GPU 7 · 可用 22 GiB · 利用率 1%"],
                  delivery: [
                    { name: "Toast", error: "已禁用" },
                    { name: "提示音", error: null },
                  ],
                },
              ];
        if (cmd === "clear_notifications") w.cleared = a.through;
        if (cmd === "configure") w.saved = a.settings;
        if (cmd === "connect") {
          const east = a.host === "Lab-East";
          const cards = [0, 1, 2, 3].map((index) => {
            const busy_pct = (east ? [0, 86, 62, 0] : [1, 57, 0, 94])[index];
            return {
              index,
              uuid: "gpu" + index,
              name: east
                ? "NVIDIA GeForce RTX 4090"
                : "NVIDIA GeForce RTX 5090",
              temp_c: 32 + Math.round(busy_pct * 0.4),
              total_bytes: (east ? 24 : 32) * 2 ** 30,
              free_bytes:
                (east ? [22, 3, 9, 7] : [30, 8, 24, 5])[index] * 2 ** 30,
              busy_pct,
              avg_busy_pct: busy_pct,
              memory_pct: (east
                ? [8.3, 87.5, 62.5, 70.8]
                : [6.25, 75, 25, 84.4])[index],
              availability:
                index === 0 ? "idle" : !east && index === 2 ? "low" : "busy",
              processes: [],
              errors: [],
            };
          });
          const users = ["alice", "kai", "lin", "sam"].map((name, uid) => ({
            name,
            uid,
            vram_bytes: 0,
            cpu_cores: 0,
            gpus: { [uid]: { vram_bytes: 0, sm_samples_pct: [] } },
          }));
          Object.assign(users[0].gpus, {
            1: { vram_bytes: 50, sm_samples_pct: [30, 20] },
          });
          Object.assign(users[1].gpus, {
            1: { vram_bytes: 100, sm_samples_pct: [45] },
          });
          a.events.onmessage({
            state: "online",
            alerts: ["GPU 0 已空闲"],
            frame: { users, cards, ram: {}, logical_cpus: 16 },
            point: {
              t: Date.now() - (a.host === "Lab-North" ? 60000 : 0),
              cpu: 1,
              ram: 1,
              gpu: 1,
              vram: 1,
            },
          });
        }
      },
    };
  });
  await page.goto("/");
  const click = async (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("GPU 总览");
  const rows = page.locator(".fleet tbody tr");
  await expect(rows).toHaveCount(8);
  await expect(rows.getByTitle("alice, kai", { exact: true })).toHaveText([
    "alice",
    "alice",
  ]);
  await expect(page.getByText("本次运行的空闲提醒")).toHaveCount(0);
  await expect(page.getByText("GPU 0 已空闲")).toHaveCount(0);
  await expect(page.locator(".excluded")).toContainText("采样过期");
  await expect(page.locator(".metric .big").nth(2)).toHaveText("2");
  if (process.env.CAPTURE_PREVIEWS)
    await page.screenshot({ path: "docs/fleet.png", animations: "disabled" });
  await page.getByLabel("设备排序").selectOption("free");
  await expect(rows.first()).toContainText("Lab-West");
  await click("低负载");
  await expect(rows).toHaveCount(1);
  await expect(rows.locator(".state.low")).toHaveAttribute(
    "title",
    /30 秒平均利用率 0.0% · 显存占比 25.0%/,
  );
  await click("空闲");
  await expect(rows).toHaveCount(2);
  await click("Lab-West GPU 0 详情");
  await expect(page.getByRole("dialog")).toContainText("Lab-West");
  await page.keyboard.press("Escape");
  await page.getByLabel("搜索服务器或型号").fill("4090");
  await expect(rows).toHaveCount(1);
  await click("通知与托盘");
  await click("测试通知");
  await expect(page.getByRole("status")).toContainText("已提交");
  for (const name of ["Windows 原生 Toast", "悬浮通知窗口", "通知历史记录"])
    await page.getByRole("switch", { name }).uncheck();
  await click("测试通知");
  await expect(page.getByRole("status")).toHaveText("sound已提交。");
  await page.getByRole("switch", { name: "提示音" }).uncheck();
  await expect(page.getByRole("button", { name: "测试通知" })).toBeDisabled();
  await page.getByRole("switch", { name: "通知历史记录" }).check();
  await page.getByRole("switch", { name: "GPU 空闲通知" }).uncheck();
  await page.getByLabel("空闲利用率上限").fill("40");
  await expect(page.getByRole("alert")).toContainText("不能高于");
  await expect(page.getByRole("button", { name: "保存" })).toBeDisabled();
  await page.getByLabel("空闲利用率上限").fill("12");
  await page.getByLabel("状态平均窗口").fill("45");
  await page.getByLabel("通知平均窗口").fill("10");
  await page.getByLabel("最低可用显存").fill("12");
  await click("保存");
  await expect(page.locator(".criteria")).toContainText(
    "45 秒平均利用率 ≤ 12%",
  );
  await expect(page.locator(".criteria")).toContainText("10 秒平均利用率 ≤ 5%");
  await expect(page.locator(".criteria")).toContainText("12 GiB");
  await expect(
    page.getByRole("button", { name: "空闲通知 · 已关闭" }),
  ).toBeVisible();
  expect(await page.evaluate(() => (window as any).saved)).toEqual({
    enabled: false,
    toast: false,
    floating: false,
    sound: false,
    history: true,
    closeToTray: true,
    statusWindow: 45,
    idleBusy: 12,
    idleMemory: 15,
    lowBusy: 30,
    lowMemory: 30,
    alertWindow: 10,
    maxBusy: 5,
    minFree: 12,
    seconds: 30,
  });
  await click("全部");
  await rows
    .first()
    .getByRole("button", { name: "Lab-East", exact: true })
    .click();
  await expect(page.locator("h1")).toHaveText("Lab-East");
  await click("暂停");
  await click("GPU 总览");
  await expect(rows).toHaveCount(4);
  await expect(page.locator(".excluded")).toContainText("已暂停");
  await click("通知历史");
  await expect(page.locator(".log-entry")).toContainText("Toast · 已禁用");
  await page.setViewportSize({ width: 960, height: 680 });
  expect(
    await page
      .locator(".notification-log")
      .evaluate(
        (e) =>
          e.scrollWidth <= e.clientWidth &&
          parseFloat(getComputedStyle(e).paddingLeft) >= 16,
      ),
  ).toBe(true);
  if (process.env.CAPTURE_NOTIFICATIONS)
    await page.screenshot({
      path: ".local/notification-page.png",
      animations: "disabled",
    });
  await page.getByLabel("搜索通知").fill("GPU 6");
  await expect(page.locator(".empty")).toContainText("没有匹配");
  await page.getByLabel("搜索通知").fill("GPU 7");
  await expect(page.locator(".log-entry")).toContainText("提示音已提交");
  await click("清空历史");
  await click("确认清空");
  await expect(page.locator(".empty")).toContainText("暂无通知记录");
  expect(await page.evaluate(() => (window as any).cleared)).toEqual(5);
  await click("GPU 总览");
  await page.setViewportSize({ width: 960, height: 680 });
  expect(
    await page.locator("main").evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBe(true);
});

test("a smoothed peak still reports its raw reading on hover", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.isTauri = true;
    const start = Date.now() - 8000;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd: string) => {
        if (cmd === "profiles") return { host: "peak-test" };
        if (cmd === "ssh_aliases") return [];
        if (cmd === "history")
          return [0, 0, 100, 0, 0].map((cpu, i) => ({
            t: start + i * 2000,
            cpu,
            ram: null,
            gpu: null,
            vram: null,
          }));
      },
    };
    w.labels = [];
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (args[0].includes("%")) w.labels.push(args[0]);
      draw.apply(this, args);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "历史趋势" }).click();
  await page.getByLabel("平滑强度").press("ArrowRight");
  await expect(page.getByLabel("平滑强度")).toHaveAttribute(
    "aria-valuetext",
    "2.1%",
  );
  const chart = page.locator(".chart canvas").first();
  await expect(chart).toBeVisible();
  // The peak is four seconds before the end of the five-minute window.
  const { width, height } = (await chart.boundingBox())!;
  await chart.hover({
    position: { x: width - 16 - ((width - 56) * 4) / 300, y: height / 2 },
  });
  await expect
    .poll(() => page.evaluate(() => (window as any).labels))
    .toContain("100.00%");
});

test("sidebar drag keeps the selected page, handles cancellation and persists", async ({
  page,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation");
  const button = (name: string) =>
    nav.getByRole("button", { name, exact: true });
  const names = nav.getByRole("button");
  const initial = [
    "GPU 总览",
    "监控总览",
    "GPU 设备",
    "用户排行",
    "历史趋势",
    "通知历史",
  ];
  await expect(names).toHaveText(initial);
  const target = button("通知历史");
  await target.dragTo(button("GPU 总览"));
  const sorted = ["通知历史", ...initial.slice(0, -1)];
  await expect(names).toHaveText(sorted);
  await expect(button("监控总览")).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(names).toHaveText(sorted);
  await button("监控总览").dragTo(button("历史趋势"));
  await expect(names.last()).toHaveText("监控总览");
  await expect(names.last()).toHaveAttribute("aria-current", "page");
  const item = button("GPU 设备");
  await item.press("Alt+ArrowUp");
  await expect(names.nth(1)).toHaveText("GPU 设备");
  const before = await names.allTextContents();
  await item.hover();
  await page.mouse.down();
  await names.last().hover();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(names).toHaveText(before);
  await button("GPU 总览").click();
  await expect(page.locator("h1")).toHaveText("跨服务器 GPU 总览");
});

async function openTrendHistory(
  page: Page,
  seconds: number,
  interrupted = false,
) {
  await page.addInitScript(
    ({ seconds, interrupted }) => {
      const w = window as any;
      w.isTauri = true;
      const end = new Date(2026, 1, 2, 12).getTime();
      function point(i: number) {
        return {
          t: end - 86400000 + i * 1000,
          cpu: 15 + 6 * Math.sin(i / 1000),
          gpu: 60 + 20 * Math.cos(i / 4200),
          ram: 35,
          vram: 90,
        };
      }
      w.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: () => 1,
        invoke: async (cmd: string, args: any) => {
          if (cmd === "profiles") return { host: "test-day" };
          if (cmd === "ssh_aliases") return [];
          if (cmd === "history") {
            const points = Array.from({ length: seconds }, (_, i) =>
              point(86400 - seconds + i),
            );
            if (interrupted) points.splice(1201, 25);
            return points;
          }
          if (cmd === "connect")
            args.events.onmessage({ state: "online", point: point(86400) });
        },
      };
      w.labels = [];
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (...args) {
        if (/^\d\d:\d\d/.test(args[0])) w.labels.push(args[0]);
        draw.apply(this, args);
      };
    },
    { seconds, interrupted },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "历史趋势" }).click();
  return page.getByRole("slider", { name: "显示范围" });
}

test("short reconnects render dashed links on the smoothed trend", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const ctx = CanvasRenderingContext2D.prototype;
    const dash = ctx.setLineDash;
    ctx.setLineDash = function (pattern) {
      if (pattern.join() === "3,3") (window as any).gapRendered = true;
      dash.call(this, pattern);
    };
  });
  const range = await openTrendHistory(page, 7200, true);
  await range.fill("72");
  await expect(range).toHaveAttribute("aria-valuetext", "2 小时");
  await page.getByLabel("平滑强度").press("End");
  await expect
    .poll(() => page.evaluate(() => (window as any).gapRendered))
    .toBe(true);
});

test("short history keeps the selected time span on the axis", async ({
  page,
}) => {
  const range = await openTrendHistory(page, 141);
  await range.fill("106");
  await expect(range).toHaveAttribute("aria-valuetext", "11 小时");
  const ticks = () => page.evaluate(() => (window as any).labels);
  await expect.poll(ticks).toContain("06:00");
  await range.press("End");
  await expect.poll(ticks).toContain("00:00");
  await range.press("Home");
  await expect.poll(ticks).toContain("11:59:30");
});

test("full day chart keeps yesterday after a fresh sample and zooms to minutes", async ({
  page,
}) => {
  const range = await openTrendHistory(page, 86400);
  const strength = page.getByRole("slider", { name: "平滑强度" });
  await range.press("End");
  await expect(strength).toHaveAttribute("title", /目标窗口 28 分 48 秒/);
  await expect(range).toHaveAttribute("aria-valuetext", "24 小时");
  await expect
    .poll(() => page.evaluate(() => (window as any).labels))
    .toContain("00:00");
  if (process.env.CAPTURE_TRENDS)
    await page.locator(".trends").screenshot({ path: ".local/full-day.png" });
  await page.evaluate(() => {
    (window as any).labels = [];
  });
  await range.press("Home");
  await range.press("ArrowRight");
  await expect(range).toHaveAttribute("aria-valuetext", "2 分钟");
  await expect(strength).toHaveAttribute("title", /目标窗口 2.4 秒/);
  // The axis hides its endpoints, leaving the midpoint of 11:58–12:00.
  await expect
    .poll(() => page.evaluate(() => (window as any).labels))
    .toContain("11:59:00");
});

test("server order persists without switching hosts or changing sessions", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    if (!localStorage.getItem("server-monitor.v1")) {
      localStorage.setItem(
        "server-monitor.v1",
        JSON.stringify({
          theme: "light",
          selected: "alpha",
          hosts: ["alpha", "beta", "gamma"].map((host, i) => ({
            host,
            label: host,
            interval: 2,
            paused: i === 1,
          })),
        }),
      );
    }
    w.actions = [];
    w.isTauri = true;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd: string, args: any) => {
        if (cmd === "profiles") return {};
        if (cmd === "ssh_aliases") return [];
        if (cmd === "history") return [];
        if (cmd === "connect" || cmd === "disconnect")
          w.actions.push(cmd + args.host);
      },
    };
  });
  await page.goto("/");
  const rows = page.locator(".servers .host");
  const host = (s: string) =>
    page.getByRole("button", { name: s, exact: true });
  await expect(rows).toHaveText(["alpha", "beta", "gamma"]);
  await expect
    .poll(() => page.evaluate(() => (window as any).actions.length))
    .toBe(3);
  await host("gamma").dragTo(host("alpha"));
  await expect(rows).toHaveText(["gamma", "alpha", "beta"]);
  await expect(page.locator(".server.selected .host")).toHaveText("alpha");
  await expect(page.locator(".server").last().locator(".dot")).toHaveClass(
    /paused/,
  );
  await host("beta").hover();
  await page.mouse.down();
  await host("gamma").hover();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(rows).toHaveText(["gamma", "alpha", "beta"]);
  expect(await page.evaluate(() => (window as any).actions.length)).toBe(3);
  await page.reload();
  await expect(rows).toHaveText(["gamma", "alpha", "beta"]);
  await host("beta").press("Alt+ArrowUp");
  await expect(rows).toHaveText(["gamma", "beta", "alpha"]);
  await page.getByRole("button", { name: "管理 beta" }).click();
  await expect(page.getByLabel("SSH 地址")).toHaveValue("beta");
  await page.keyboard.press("Escape");
  await host("gamma").click();
  await expect(page.locator(".server.selected .host")).toHaveText("gamma");
});

test("WebView page menus are suppressed and editable fields keep text actions", async ({
  page,
}) => {
  await page.goto("/");
  const blocked = () =>
    page.evaluate(
      () =>
        !document.body.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        ),
    );
  expect(await blocked()).toBe(true);
  await page.getByRole("button", { name: "新建服务器" }).click();
  expect(
    await page
      .getByLabel("SSH 地址")
      .evaluate((el) =>
        el.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        ),
      ),
  ).toBe(true);
  await page.addInitScript(() => {
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async () => ({ title: "test", body: "test" }),
    };
  });
  await page.goto("/index.html#popup");
  await expect(page.locator(".popup")).toBeVisible();
  expect(await blocked()).toBe(true);
});

test("server context menu acts on the clicked server and confirms removal", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.isTauri = true;
    w.calls = [];
    localStorage.setItem(
      "server-monitor.v1",
      JSON.stringify({
        hosts: ["alpha", "beta"].map((host) => ({
          host,
          label: host,
          paused: false,
          interval: 2,
        })),
        selected: "alpha",
        theme: "dark",
      }),
    );
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd: string, args: any) => {
        if (cmd === "profiles") return {};
        if (cmd === "ssh_aliases") return ["alpha", "beta"];
        if (cmd === "history") return [];
        if (cmd === "connect" || cmd === "disconnect")
          w.calls.push([cmd, args.host, args.forget ?? false]);
      },
    };
  });
  await page.goto("/");
  const right = () =>
    page.locator(".server .host").nth(1).click({ button: "right" });
  const menu = page.getByRole("menu");
  const item = (name: string) => page.getByRole("menuitem", { name });
  const actions = () => page.evaluate(() => (window as any).calls);
  await expect.poll(async () => (await actions()).length).toBe(2);
  await right();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "暂停监控",
    "重新连接",
    "编辑服务器",
    "移除服务器",
  ]);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await right();
  await page.locator("main").click({ position: { x: 10, y: 10 } });
  await expect(menu).toBeHidden();
  await right();
  await item("暂停监控").click();
  await expect
    .poll(async () => (await actions()).at(-1))
    .toEqual(["disconnect", "beta", false]);
  await right();
  await item("继续监控").click();
  await expect
    .poll(async () => (await actions()).at(-1))
    .toEqual(["connect", "beta", false]);
  await right();
  await item("重新连接").click();
  expect((await actions()).slice(3)).toEqual([
    ["connect", "beta", false],
    ["connect", "beta", false],
  ]);
  await right();
  await item("编辑服务器").click();
  await expect(page.locator("#aliases option")).toHaveCount(2);
  await expect(page.getByLabel("SSH 地址")).toHaveValue("beta");
  await page.getByLabel("显示名称").fill("Beta Lab");
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.locator(".selected .host")).toHaveText("alpha");
  await right();
  await item("移除服务器").click();
  await expect(page.getByRole("dialog")).toContainText("Beta Lab");
  await page.getByRole("button", { name: "取消" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect((await actions()).length).toBe(5);
  await right();
  await item("移除服务器").click();
  await page.getByRole("button", { name: "确认移除" }).click();
  await expect(page.locator(".server .host")).toHaveText(["alpha"]);
  expect((await actions()).at(-1)).toEqual(["disconnect", "beta", true]);
});
