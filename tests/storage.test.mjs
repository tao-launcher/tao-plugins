import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createWriter, openDocument } from "../plugins/calc-pad/storage.js";

function memoryStore(value = "old") {
  const data = new Map([["draft", value]]);
  return {
    data,
    async get(key) { return data.get(key) ?? null; },
    async set(key, next) {
      assert.ok(Buffer.byteLength(next, "utf8") <= 65536);
      // 模拟宿主 UTF-8 往返，以捕捉代理对截断。
      data.set(key, Buffer.from(next).toString("utf8"));
    },
    async remove(key) { data.delete(key); },
  };
}

test("独立安装包的存储模块保持一致", () => {
  const source = name => readFileSync(new URL(`../plugins/${name}/storage.js`, import.meta.url), "utf8");
  for (const name of ["json-format", "codec", "translate"]) {
    assert.equal(source(name), source("calc-pad"));
  }
});

test("旧存档、64 KiB 边界、多字节分块、重开和清空", async () => {
  const store = memoryStore();
  const doc = await openDocument(store, "draft");
  assert.equal(doc.value, "old");
  await doc.save("a".repeat(65536));
  assert.equal(store.data.size, 1);
  const value = "道".repeat(21844) + "😊" + "文".repeat(23000);
  await doc.save(value);
  assert.ok(store.data.size > 1);
  const reopened = await openDocument(store, "draft");
  assert.equal(reopened.value, value);
  await reopened.save(null);
  assert.equal(store.data.size, 0);
});

test("存储读取异常和缺少分块时拒绝打开，不动旧索引", async () => {
  const store = memoryStore();
  await assert.rejects(openDocument({
    ...store,
    async get() { throw new Error("读取失败"); },
  }, "draft"), /读取失败/);
  assert.equal(store.data.get("draft"), "old");
  const doc = await openDocument(store, "draft");
  await doc.save("文".repeat(23000));
  const index = store.data.get("draft");
  store.data.delete([...store.data.keys()].find(key => key !== "draft"));
  await assert.rejects(openDocument(store, "draft"), /缺少存储分块/);
  assert.equal(store.data.get("draft"), index);
});

test("大稿纸分块写入失败或发布索引失败时，旧稿纸仍可完整读取", async () => {
  const store = memoryStore();
  const doc = await openDocument(store, "draft");
  const original = JSON.stringify({ pads: [{ title: "旧数据", note: "道".repeat(25000) }] });
  await doc.save(original);
  const write = store.set;
  for (const failIndex of [false, true]) {
    let writes = 0;
    store.set = async (key, value) => {
      if (failIndex ? key === "draft" : ++writes === 2) throw new Error("写入失败");
      await write(key, value);
    };
    await assert.rejects(doc.save("新".repeat(40000)), /写入失败/);
    assert.equal((await openDocument(store, "draft")).value, original);
  }
});

test("写入串行，保存中清空内容后退出不会复活旧草稿", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const writes = [];
  let value = "初稿";
  const writer = createWriter(async () => {
    const snapshot = value;
    await gate;
    writes.push(snapshot);
  }, assert.fail);
  writer.schedule();
  value = "修改";
  writer.schedule();
  value = null;
  writer.schedule();
  assert.ok(writer.busy());
  release();
  assert.ok(await writer.flush());
  assert.deepEqual(writes, ["初稿", null]);
  assert.equal(writer.busy(), false);
});

test("宿主拒绝保存时保持未保存状态，手动重试提交最新内容", async () => {
  let attempts = 0;
  let message;
  const writer = createWriter(async () => {
    if (++attempts === 1) throw new Error("写入失败");
  }, error => { message = error.message; });
  assert.equal(await writer.schedule(), false);
  assert.equal(message, "写入失败");
  assert.equal(writer.busy(), true);
  assert.ok(await writer.flush());
  assert.equal(attempts, 2);
  assert.equal(writer.busy(), false);
});
