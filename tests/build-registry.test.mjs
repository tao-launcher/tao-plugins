import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "tao-registry-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["scripts", "plugins/json-format"]) {
    cpSync(new URL(`../${dir}`, import.meta.url), join(root, dir), { recursive: true });
  }
  const build = out => spawnSync(process.execPath, ["scripts/build-registry.mjs", "--out-dir", out], {
    cwd: root, encoding: "utf8",
  });
  return { root, build };
}

test("构建只替换包、图标和索引，保留输出目录的其他文件", t => {
  const { root, build } = fixture(t);
  const preview = join(root, "out", "preview.png");
  mkdirSync(join(root, "out"));
  writeFileSync(preview, "keep");
  for (let i = 0; i < 2; i++) {
    const result = build("out");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(preview, "utf8"), "keep");
    const index = JSON.parse(readFileSync(join(root, "out", "registry.json"), "utf8"));
    assert.equal(index.plugins[0].id, "com.tao.json-format");
  }
});

test("在临时项目中拒绝向源码目录构建，校验失败保留上次索引", t => {
  const { root, build } = fixture(t);
  for (const dir of [".", "plugins/json-format", "scripts"]) {
    const result = build(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /独立的构建输出目录/);
  }
  assert.equal(build("out").status, 0);
  const index = join(root, "out", "registry.json");
  const before = readFileSync(index, "utf8");
  writeFileSync(join(root, "plugins/json-format/plugin.json"), "{}");
  assert.notEqual(build("out").status, 0);
  assert.equal(readFileSync(index, "utf8"), before);
});
