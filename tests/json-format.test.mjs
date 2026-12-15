import assert from "node:assert/strict";
import test from "node:test";
import {
  escapeOnce,
  formatValidJson,
  unescapeOnce,
} from "../plugins/json-format/json-core.js";

test("增加转义压缩 JSON，不加外层引号，保留字符串中的空白", () => {
  const raw = ' {\n  "key": [ "a  b", { "name": "道" } ]\n} ';
  const escaped = String.raw`{\"key\":[\"a  b\",{\"name\":\"道\"}]}`;
  assert.equal(escapeOnce(raw), escaped);
  assert.equal(unescapeOnce(escaped).text, '{"key":["a  b",{"name":"道"}]}');
});

test("带引号和不带引号的转义 JSON 都能还原", () => {
  const raw = String.raw`{"msg":"a\"b","path":"C:\\new\\test","line":"a\nb"}`;
  const escaped = escapeOnce(raw);
  for (const input of [escaped, JSON.stringify(raw), "'" + escaped + "'", "'" + raw + "'"]) {
    assert.deepEqual(unescapeOnce(input), { text: raw, changed: true });
  }
  assert.deepEqual(unescapeOnce(raw), { text: raw, changed: false });
});

test("连续增加和去除转义每次只处理一层", () => {
  const raw = String.raw`[{"s":"\\n","q":"\""}]`;
  const once = escapeOnce(raw);
  const twice = escapeOnce(once);
  assert.equal(unescapeOnce(twice).text, once);
  assert.equal(unescapeOnce(once).text, raw);
  assert.equal(unescapeOnce(JSON.stringify(JSON.stringify(raw))).text, JSON.stringify(raw));
});

test("处理纯文本中的控制字符、反斜杠、引号和首尾空格", () => {
  const text = '  "道"\n\t\\\r\b\f\u0000😀  ';
  const escaped = String.raw`  \"道\"\n\t\\\r\b\f\u0000😀  `;
  assert.equal(escapeOnce(text), escaped);
  assert.equal(unescapeOnce(escaped).text, text);
  assert.equal(unescapeOnce(String.raw`\u9053\ud83d\ude00\/\x41`).text, "道😀/A");
});

test("去除 Unicode 和斜杠转义时保留有效 JSON 所需的转义", () => {
  const input = String.raw`{"msg":"\u9053\ud83d\ude00\/\u0022","text":"\\u9053","line":"\n"}`;
  const expected = String.raw`{"msg":"道😀/\"","text":"\\u9053","line":"\n"}`;
  assert.equal(unescapeOnce(input).text, expected);
  assert.equal(unescapeOnce(expected).changed, false);
});

test("转义和后续排版保留长整数、数字原文、重复字段及键顺序", () => {
  const raw = '{"id":9223372036854775807,"2":1.00,"id":1e+30,"1":-0}';
  const restored = unescapeOnce(escapeOnce(raw)).text;
  assert.equal(restored, raw);
  assert.equal(formatValidJson(formatValidJson(restored, true)), raw);
});

test("格式化保持双空格缩进，字符串内的括号与分隔符不会影响排版", () => {
  const value = { a: [{}, [], "a{ }[:],", 'b"\\', { b: true }], c: null };
  const raw = JSON.stringify(value).replace("{}", "{  }").replace("[]", "[\n]");
  assert.equal(formatValidJson(raw, true), JSON.stringify(value, null, 2));
  assert.equal(formatValidJson(raw), JSON.stringify(value));
});

test("保留未知或残缺的转义序列", () => {
  for (const text of [String.raw`\q\u123\xFG`, "end\\", "", "普通文本"]) {
    assert.deepEqual(unescapeOnce(text), { text, changed: false });
  }
});
