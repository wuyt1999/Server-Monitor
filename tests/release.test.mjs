import test from "node:test";
import assert from "node:assert/strict";
import { checkLatest, connectionHint } from "../ui/release.ts";
import { readFileSync } from "node:fs";

test("no requests for missing or invalid destinations", async () => {
  let sent = false;
  for (const repo of [
    "",
    "x/../y",
    "example/test?token=123",
    "https://example.com",
  ]) {
    await assert.rejects(
      checkLatest(repo, "0.4.0", () => {
        sent = true;
      }),
      /未配置/,
    );
  }
  assert.equal(sent, false);
});
test("compare stable releases numerically and omit credentials", async () => {
  for (const [tag, expected] of [
    ["v0.10.0", "0.10.0"],
    ["0.4.1", "0.4.1"],
    ["v0.4.0", null],
    ["0.3.9", null],
  ]) {
    const result = await checkLatest(
      "example/demo",
      "0.4.0",
      async (url, options) => {
        assert.equal(
          url,
          "https://api.github.com/repos/example/demo/releases/latest",
        );
        assert.equal(options.credentials, "omit");
        assert.equal(options.redirect, "error");
        return Response.json({
          tag_name: tag,
          html_url: "https://untrusted.invalid/",
        });
      },
    );
    assert.equal(result, expected);
  }
});
test("invalid, unpublished and rate-limited responses do not report success", async () => {
  for (const response of [
    new Response(null, { status: 404 }),
    new Response(null, { status: 403 }),
    Response.json({ tag_name: "v1.0.0-rc1" }),
    Response.json({ tag_name: "v1.0.0", draft: true }),
  ]) {
    await assert.rejects(
      checkLatest("example/demo", "0.4.0", async () => response),
    );
  }
});
test("SSH guidance", () => {
  for (const [error, hint] of [
    ["Permission denied", /密钥/],
    ["Host key verification failed", /指纹/],
    ["Connection timed out", /超时/],
    ["Could not resolve hostname", /别名/],
    ["Connection refused", /端口/],
  ])
    assert.match(connectionHint(error), hint);
});
test("desktop, CLI and both lockfiles agree on version", () => {
  const read = (name) =>
    readFileSync(new URL("../" + name, import.meta.url), "utf8");
  const version = JSON.parse(read("package.json")).version;
  for (const name of ["package-lock.json", "src-tauri/tauri.conf.json"])
    assert.equal(JSON.parse(read(name)).version, version);
  for (const prefix of ["", "src-tauri/"]) {
    assert.equal(
      read(prefix + "Cargo.toml").match(/^version = "([^"]+)"/m)[1],
      version,
    );
    for (const [, v] of read(prefix + "Cargo.lock").matchAll(
      /name = "server-monitor(?:-desktop)?"\s+version = "([^"]+)"/g,
    ))
      assert.equal(v, version);
  }
});
