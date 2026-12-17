import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { tao } from "../plugins/json-format/sdk.js";

class Control extends EventTarget {
  value = "";
  classList = { toggle() {}, add() {}, remove() {} };
  focus() {}
  select() {}
  setSelectionRange() {}
  click() { this.dispatchEvent(new Event("click")); }
}

test("JSON 编辑器保留 CRLF，读取期间清空并按 Esc 时先删除旧稿再关闭", async t => {
  const controls = new Map();
  const get = id => {
    if (!controls.has(id)) controls.set(id, new Control());
    return controls.get(id);
  };
  globalThis.window = Object.assign(new EventTarget(), { parent: {} });
  globalThis.document = Object.assign(new EventTarget(), {
    getElementById: get, hasFocus: () => false,
  });
  globalThis.requestAnimationFrame = callback => callback();
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.requestAnimationFrame;
  });
  const calls = [];
  let restore;
  let pasted;
  const reading = new Promise(resolve => { restore = resolve; });
  // iframe 退出时宿主会同时清除延迟的尺寸测量任务。
  const resizeTimer = t.mock.method(globalThis, "setTimeout");
  t.after(() => {
    for (const call of resizeTimer.mock.calls) clearTimeout(call.result);
  });
  t.mock.method(tao, "ready", async () => ({}));
  t.mock.method(tao.storage, "get", async () => reading);
  t.mock.method(tao.storage, "set", async () => { calls.push("save"); });
  t.mock.method(tao.storage, "remove", async key => { calls.push("delete " + key); });
  t.mock.method(tao.ui, "setHeight", async () => {});
  t.mock.method(tao.ui, "toast", async () => {});
  t.mock.method(tao.ui, "close", async () => { calls.push("close"); });
  t.mock.method(tao.clipboard, "writeText", async value => { pasted = value; });

  await import("../plugins/json-format/app.js");
  const editor = get("input");
  editor.value = "a\\r\\nb";
  editor.dispatchEvent(new Event("input"));
  get("btn-unescape").click();
  assert.equal(editor.value, "a\nb");
  get("btn-copy").click();
  assert.equal(pasted, "a\r\nb");
  get("btn-escape").click();
  assert.equal(editor.value, "a\\r\\nb");
  get("btn-clear").click();
  const escape = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
  document.dispatchEvent(escape);
  assert.ok(escape.defaultPrevented);
  assert.deepEqual(calls, []);
  restore("旧稿");
  await setImmediate();
  assert.equal(editor.value, "");
  assert.equal(calls.at(-2), "delete draft");
  assert.equal(calls.at(-1), "close");
});
