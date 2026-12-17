import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { tao } from "../plugins/translate/sdk.js";

// 使用同一套输入事件和 SDK 调用，仅替换宿主和文档模式所需的 DOM。
class Element extends EventTarget {
  value = "";
  classList = { add() {}, remove() {} };
  focus() {}
  appendChild() {}
  replaceChildren() { this.innerHTML = ""; }
  click() { this.dispatchEvent(new Event("click")); }
}

test("恢复翻译草稿不会自动发送，清空或编辑后忽略上一次响应", async t => {
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  globalThis.document = Object.assign(new EventTarget(), {
    body: el("body"), getElementById: el, createElement: () => new Element(),
  });
  globalThis.window = { parent: {} };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const storage = new Map([
    ["translate_state_v1", JSON.stringify({
      config: { provider: "free" }, draft: "previous draft",
      sourceLang: "auto", targetLang: "zh-CN", history: [],
    })],
  ]);
  t.mock.method(tao, "ready", async () => ({ initialQuery: "" }));
  t.mock.method(tao.storage, "get", async key => storage.get(key) ?? null);
  t.mock.method(tao.storage, "set", async (key, value) => { storage.set(key, value); });
  const requests = [];
  t.mock.method(tao.http, "fetch", () => new Promise(resolve => {
    requests.push(text => resolve({
      ok: true, json: () => ({ sentences: [{ trans: text }], src: "en" }),
    }));
  }));
  await import("../plugins/translate/app.js");
  await setImmediate();
  const state = () => JSON.parse(storage.get("translate_state_v1"));
  assert.equal(el("source-input").value, "previous draft");
  assert.equal(requests.length, 0);
  assert.equal(state().config, undefined);
  assert.equal(JSON.parse(storage.get("translate_config_v1")).provider, "free");

  el("btn-translate").click();
  assert.equal(requests.length, 1);
  el("btn-clear").click();
  requests.shift()("不应写入的旧译文");
  await setImmediate();
  assert.deepEqual(state().history, []);
  assert.equal(state().draft, "");
  assert.ok(el("btn-copy-dst").disabled);

  el("source-input").value = "second input";
  el("btn-translate").click();
  el("source-input").value = "third input";
  el("source-input").dispatchEvent(new Event("input"));
  requests.shift()("第二条");
  await setImmediate();
  assert.deepEqual(state().history, []);
  assert.ok(el("btn-speak-dst").disabled);
  el("btn-translate").click();
  requests.shift()("第三条");
  await setImmediate();
  assert.equal(state().history[0].dst, "第三条");
  assert.equal(el("btn-copy-dst").disabled, false);
});
