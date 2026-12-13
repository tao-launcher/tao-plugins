import { tao } from "./sdk.js";

export const LANG_NAMES = {
  auto: "自动检测",
  en: "英语",
  "zh-CN": "简体中文",
  "zh-TW": "繁体中文",
  zh: "中文",
  ja: "日语",
  ko: "韩语",
  fr: "法语",
  de: "德语",
  es: "西班牙语",
  ru: "俄语",
};

const PLUGIN_WAKE_WORDS = new Set([
  "translate",
  "dict",
  "fanyi",
  "word",
  "翻译",
  "词典",
  "查词",
  "单词",
  "发音",
  "中英",
]);

/* =========================================================================
 * 1. 语种检测、形态分流与唤醒词提取
 * ========================================================================= */
export function detectLocalLangHint(text) {
  if (/[\u3040-\u30ff]/.test(text)) return "ja";
  if (/[\uac00-\ud7af]/.test(text)) return "ko";
  if (/[\u0400-\u04ff]/.test(text)) return "ru";
  const cjkMatches = text.match(/[\u4e00-\u9fff]/g);
  const nonSpaceLen = text.replace(/\s+/g, "").length || 1;
  if (cjkMatches && cjkMatches.length / nonSpaceLen > 0.18) {
    return "zh-CN";
  }
  return "en";
}

export function resolveTargetLanguage(text, srcSetting, tgtSetting) {
  if (tgtSetting !== "auto") return tgtSetting;
  const guessedSrc =
    srcSetting === "auto" ? detectLocalLangHint(text) : srcSetting;
  return guessedSrc.startsWith("zh") ? "en" : "zh-CN";
}

export function classifyInputKind(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { kind: "empty", queryText: "" };

  // 1. 识别驼峰 / 下划线代码标识符（如 getUserAccountInfo / MAX_RETRY_COUNT）
  const isCamelCase =
    /^[A-Za-z][A-Za-z0-9]*$/.test(trimmed) &&
    /[a-z][A-Z]/.test(trimmed) &&
    trimmed.length >= 4;
  const isSnakeCase =
    /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+$/.test(trimmed);

  if (isCamelCase || isSnakeCase) {
    const splitWords = trimmed
      .replace(/_/g, " ")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .toLowerCase()
      .trim();
    return {
      kind: "code",
      original: trimmed,
      queryText: splitWords,
    };
  }

  // 2. 单个英文单词（允许连字符与撇号，如 serendipity, state-of-the-art）
  if (
    /^[A-Za-z]{1,34}(?:['-][A-Za-z]{1,20}){0,3}$/.test(trimmed) &&
    !/\s/.test(trimmed)
  ) {
    return {
      kind: "word",
      wordLang: "en",
      queryText: trimmed,
    };
  }

  // 3. 单个中文词组（1~4 个汉字，不含标点与空格）
  if (/^[\u4e00-\u9fff]{1,4}$/.test(trimmed)) {
    return {
      kind: "word",
      wordLang: "zh-CN",
      queryText: trimmed,
    };
  }

  // 4. 短语 / 句子 / 多段文档
  return {
    kind: "document",
    queryText: trimmed,
  };
}

export function extractInitialQueryPayload(query) {
  const q = String(query || "").trim();
  if (!q) return "";
  if (PLUGIN_WAKE_WORDS.has(q.toLowerCase())) return "";
  const prefixMatch = q.match(
    /^(?:翻译|词典|查词|单词|translate|fanyi|dict)\s+([\s\S]+)$/i,
  );
  return prefixMatch ? prefixMatch[1].trim() : q;
}

/* =========================================================================
 * 2. 纯 JS MD5 & SHA-256（供百度翻译 / 有道智云 API 官方签名）
 * ========================================================================= */
const utf8Enc = new TextEncoder();

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function rotl32(x, c) {
  return ((x << c) | (x >>> (32 - c))) >>> 0;
}

function rotr32(x, c) {
  return ((x >>> c) | (x << (32 - c))) >>> 0;
}

const MD5_K = Uint32Array.from(
  { length: 64 },
  (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0,
);
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

export function md5Hex(str) {
  const msg = utf8Enc.encode(str);
  const len = msg.length;
  const total = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const bits = len * 8;
  dv.setUint32(total - 8, bits >>> 0, true);
  dv.setUint32(total - 4, Math.floor(bits / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < total; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const tmp = D;
      D = C;
      C = B;
      B = (B + rotl32((A + F + MD5_K[i] + M[g]) >>> 0, MD5_S[i])) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true);
  odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true);
  odv.setUint32(12, d0, true);
  return bytesToHex(out);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(str) {
  const msg = utf8Enc.encode(str);
  const len = msg.length;
  const total = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const bits = len * 8;
  dv.setUint32(total - 8, Math.floor(bits / 0x100000000) >>> 0, false);
  dv.setUint32(total - 4, bits >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const W = new Uint32Array(64);

  for (let off = 0; off < total; off += 64) {
    for (let t = 0; t < 16; t++) W[t] = dv.getUint32(off + t * 4, false);
    for (let t = 16; t < 64; t++) {
      const s0 =
        rotr32(W[t - 15], 7) ^ rotr32(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 =
        rotr32(W[t - 2], 17) ^ rotr32(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[t] + W[t]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) =>
    odv.setUint32(i * 4, v, false),
  );
  return bytesToHex(out);
}

export function buildYoudaoV3Input(q) {
  if (q.length <= 20) return q;
  return `${q.slice(0, 10)}${q.length}${q.slice(q.length - 10)}`;
}

/* =========================================================================
 * 3. 统一 HTTP 请求层（Tao 宿主免跨域桥接优先，独立浏览器 fetch 兜底）
 * ========================================================================= */
async function httpFetchJson(
  url,
  { method = "GET", headers, body, timeoutMs = 4500 } = {},
  useHostFetch = true,
) {
  if (useHostFetch) {
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`请求超时 (${timeoutMs}ms)`)),
        timeoutMs,
      );
    });
    try {
      const res = await Promise.race([
        tao.http.fetch(url, { method, headers, body }),
        timeoutPromise,
      ]);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* =========================================================================
 * 4. 双词典查词适配器（有道免配置词典 + Free Dictionary API）
 * ========================================================================= */
export async function fetchYoudaoFreeDict(word, useHostFetch = true) {
  if (!useHostFetch) return null;
  try {
    const url = `https://dict.youdao.com/jsonapi?xmlVersion=5.1&jsonversion=2&q=${encodeURIComponent(word)}`;
    const data = await httpFetchJson(url, { timeoutMs: 3200 }, true);

    const ecWord = data?.ec?.word?.[0];
    if (ecWord) {
      const ukIpa = ecWord.ukphone ? `/${ecWord.ukphone}/` : "";
      const usIpa = ecWord.usphone ? `/${ecWord.usphone}/` : "";
      const posList = [];
      for (const trItem of ecWord.trs || []) {
        const line = trItem?.tr?.[0]?.l?.i?.[0];
        if (typeof line === "string" && line.trim()) {
          const m = line.trim().match(/^([a-zA-Z]+\.)\s*(.+)$/);
          if (m) {
            posList.push({ pos: m[1], terms: [m[2]] });
          } else {
            posList.push({ pos: "释义", terms: [line.trim()] });
          }
        }
      }
      const wordForms = (ecWord.wfs || [])
        .map((w) => w?.wf)
        .filter((wf) => wf?.name && wf?.value)
        .map((wf) => `${wf.name}: ${wf.value}`);
      const examTags = Array.isArray(data?.ec?.exam_type)
        ? data.ec.exam_type.slice(0, 5)
        : [];

      return {
        ukIpa,
        usIpa,
        posList,
        wordForms,
        examTags,
      };
    }

    const ceWord = data?.ce?.word?.[0];
    if (ceWord) {
      const pinyin = ceWord.phone || "";
      const posList = [];
      for (const trItem of ceWord.trs || []) {
        const text = trItem?.tr?.[0]?.l?.i
          ?.map((seg) => (typeof seg === "string" ? seg : seg?.["#text"] || ""))
          .join("")
          .trim();
        if (text) posList.push({ pos: "英译", terms: [text] });
      }
      return {
        pinyin,
        posList,
        wordForms: [],
        examTags: [],
      };
    }

    return null;
  } catch {
    return null;
  }
}

export async function fetchFreeDictionary(word, useHostFetch = true) {
  try {
    const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(
      word.toLowerCase(),
    )}`;
    const list = await httpFetchJson(url, { timeoutMs: 3600 }, useHostFetch);
    if (!Array.isArray(list) || list.length === 0) return null;

    const entry = list[0];
    const phonetics = Array.isArray(entry.phonetics) ? entry.phonetics : [];
    let ukIpa = "";
    let usIpa = "";
    let ukAudio = "";
    let usAudio = "";
    let fallbackIpa = entry.phonetic || "";

    for (const p of phonetics) {
      const text = p.text || "";
      const audio = p.audio || "";
      if (text && !fallbackIpa) fallbackIpa = text;
      if (/-uk\.mp3/i.test(audio)) {
        ukAudio = audio;
        if (text) ukIpa = text;
      } else if (/-us\.mp3/i.test(audio)) {
        usAudio = audio;
        if (text) usIpa = text;
      } else if (audio && !usAudio) {
        usAudio = audio;
      }
    }

    if (!ukIpa) ukIpa = fallbackIpa;
    if (!usIpa) usIpa = fallbackIpa;

    const enPosList = [];
    const examples = [];
    for (const m of entry.meanings || []) {
      const defs = (m.definitions || []).slice(0, 3);
      if (defs.length > 0) {
        enPosList.push({
          pos: m.partOfSpeech || "def",
          terms: defs.map((d) => d.definition),
        });
      }
      for (const d of m.definitions || []) {
        if (d.example && examples.length < 3) {
          examples.push({ en: d.example, zh: "" });
        }
      }
    }

    return { ukIpa, usIpa, ukAudio, usAudio, enPosList, examples };
  } catch {
    return null;
  }
}

/* =========================================================================
 * 5. 五大翻译引擎适配器（智能聚合 / OpenAI & DeepSeek / 百度 / 有道智云 / DeepL）
 * ========================================================================= */
const POS_SHORT_MAP = {
  noun: "n.",
  verb: "v.",
  adjective: "adj.",
  adverb: "adv.",
  pronoun: "pron.",
  preposition: "prep.",
  conjunction: "conj.",
  interjection: "int.",
  名词: "n.",
  动词: "v.",
  形容词: "adj.",
  副词: "adv.",
  代词: "pron.",
  介词: "prep.",
  连词: "conj.",
  叹词: "int.",
};

async function translateViaGoogleGtx(text, sl, tl, useHostFetch) {
  const params = new URLSearchParams({
    client: "gtx",
    sl: sl || "auto",
    tl,
    dj: "1",
    q: text,
  });
  const url = `https://translate.googleapis.com/translate_a/single?${params.toString()}&dt=t&dt=bd&dt=rm`;
  const data = await httpFetchJson(url, { timeoutMs: 3400 }, useHostFetch);

  const sentences = Array.isArray(data.sentences) ? data.sentences : [];
  const translated = sentences
    .map((s) => s.trans || "")
    .join("")
    .trim();
  const translit = sentences
    .map((s) => s.src_translit || "")
    .filter(Boolean)
    .join(" ");

  const dictPos = Array.isArray(data.dict)
    ? data.dict.map((d) => ({
        pos: POS_SHORT_MAP[d.pos] || d.pos || "释义",
        terms: Array.isArray(d.terms) ? d.terms.slice(0, 6) : [],
      }))
    : [];

  if (!translated) throw new Error("Google 未返回译文");

  return {
    providerName: "Google Translate",
    translated,
    detectedLang: data.src || detectLocalLangHint(text),
    targetLang: tl,
    translit,
    dictPos,
  };
}

async function translateViaMyMemory(text, sl, tl, useHostFetch) {
  const src = sl === "auto" ? detectLocalLangHint(text) : sl;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    text,
  )}&langpair=${encodeURIComponent(`${src}|${tl}`)}`;
  const data = await httpFetchJson(url, { timeoutMs: 5500 }, useHostFetch);
  const translated = data?.responseData?.translatedText || "";
  if (!translated) throw new Error("未获取到有效译文");
  return {
    providerName: "MyMemory",
    translated,
    detectedLang: src,
    targetLang: tl,
    translit: "",
    dictPos: [],
  };
}

async function translateViaOpenAI(text, sl, tl, cfg, useHostFetch) {
  if (!cfg.oaKey) {
    throw new Error("请先在右上角「引擎设置」中填入 API Key");
  }
  const base = (cfg.oaBase || "https://api.deepseek.com").replace(/\/+$/, "");
  const endpoint = base.endsWith("/v1")
    ? `${base}/chat/completions`
    : `${base}/v1/chat/completions`;
  const targetName = LANG_NAMES[tl] || tl;

  const data = await httpFetchJson(
    endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.oaKey}`,
      },
      body: JSON.stringify({
        model: cfg.oaModel || "deepseek-chat",
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content: `You are a professional translator. Translate the user's input accurately into ${targetName}. Output ONLY the translated text without extra quotes or explanations.`,
          },
          { role: "user", content: text },
        ],
      }),
      timeoutMs: 14_000,
    },
    useHostFetch,
  );

  const translated = data?.choices?.[0]?.message?.content?.trim() || "";
  if (!translated) throw new Error("大模型接口未返回有效内容");
  return {
    providerName: cfg.oaModel || "AI LLM",
    translated,
    detectedLang: sl === "auto" ? detectLocalLangHint(text) : sl,
    targetLang: tl,
    translit: "",
    dictPos: [],
  };
}

async function translateViaBaidu(text, sl, tl, cfg, useHostFetch) {
  if (!cfg.bdAppid || !cfg.bdSecret) {
    throw new Error("请先在引擎设置中填写百度翻译 APP ID 与密钥");
  }
  const langMap = {
    "zh-CN": "zh",
    "zh-TW": "cht",
    ja: "jp",
    ko: "kor",
    fr: "fra",
    es: "spa",
  };
  const from = sl === "auto" ? "auto" : langMap[sl] || sl;
  const to = langMap[tl] || tl;
  const salt = String(Date.now());
  const sign = md5Hex(`${cfg.bdAppid}${text}${salt}${cfg.bdSecret}`);

  const qs = new URLSearchParams({
    q: text,
    from,
    to,
    appid: cfg.bdAppid,
    salt,
    sign,
  });
  const url = `https://fanyi-api.baidu.com/api/trans/vip/translate?${qs.toString()}`;
  const data = await httpFetchJson(url, { timeoutMs: 6500 }, useHostFetch);

  if (data?.error_code) {
    throw new Error(`百度翻译错误 (${data.error_code}): ${data.error_msg}`);
  }
  const translated = (data?.trans_result || []).map((r) => r.dst).join("\n");
  return {
    providerName: "百度翻译",
    translated,
    detectedLang:
      data?.from === "zh" ? "zh-CN" : data?.from || detectLocalLangHint(text),
    targetLang: tl,
    translit: "",
    dictPos: [],
  };
}

async function translateViaYoudaoCloud(text, sl, tl, cfg, useHostFetch) {
  if (!cfg.ydKey || !cfg.ydSecret) {
    throw new Error("请先在引擎设置中填写有道智云应用 ID 与应用密钥");
  }
  const langMap = { "zh-CN": "zh-CHS", "zh-TW": "zh-CHT" };
  const from = sl === "auto" ? "auto" : langMap[sl] || sl;
  const to = langMap[tl] || tl;
  const salt = `${Date.now()}${Math.random().toString(16).slice(2, 8)}`;
  const curtime = String(Math.round(Date.now() / 1000));
  const input = buildYoudaoV3Input(text);
  const sign = sha256Hex(`${cfg.ydKey}${input}${salt}${curtime}${cfg.ydSecret}`);

  const form = new URLSearchParams({
    q: text,
    from,
    to,
    appKey: cfg.ydKey,
    salt,
    sign,
    signType: "v3",
    curtime,
  });

  const data = await httpFetchJson(
    "https://openapi.youdao.com/api",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      timeoutMs: 7000,
    },
    useHostFetch,
  );

  if (data?.errorCode && data.errorCode !== "0") {
    throw new Error(`有道智云错误码: ${data.errorCode}`);
  }
  const translated = Array.isArray(data?.translation)
    ? data.translation.join("\n")
    : "";
  const pairParts = String(data?.l || "").split("2");
  const rawFrom = pairParts[0] === "zh-CHS" ? "zh-CN" : pairParts[0];

  return {
    providerName: "有道智云",
    translated,
    detectedLang: rawFrom || detectLocalLangHint(text),
    targetLang: tl,
    translit: data?.basic?.phonetic || "",
    dictPos: Array.isArray(data?.basic?.explains)
      ? [{ pos: "释义", terms: data.basic.explains }]
      : [],
  };
}

async function translateViaDeepL(text, sl, tl, cfg, useHostFetch) {
  if (!cfg.dlKey) {
    throw new Error("请先在引擎设置中填写 DeepL Auth Key");
  }
  const isFree = cfg.dlKey.trim().endsWith(":fx");
  const endpoint = isFree
    ? "https://api-free.deepl.com/v2/translate"
    : "https://api.deepl.com/v2/translate";
  const targetMap = {
    "zh-CN": "ZH-HANS",
    "zh-TW": "ZH-HANT",
    en: "EN-US",
    ja: "JA",
    ko: "KO",
    fr: "FR",
    de: "DE",
    es: "ES",
    ru: "RU",
  };

  const payload = {
    text: [text],
    target_lang: targetMap[tl] || tl.toUpperCase(),
  };
  if (sl !== "auto") {
    payload.source_lang = sl.split("-")[0].toUpperCase();
  }

  const data = await httpFetchJson(
    endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `DeepL-Auth-Key ${cfg.dlKey.trim()}`,
      },
      body: JSON.stringify(payload),
      timeoutMs: 8000,
    },
    useHostFetch,
  );

  const item = data?.translations?.[0];
  if (!item?.text) throw new Error("DeepL 未返回有效译文");
  const det = String(item.detected_source_language || "").toLowerCase();

  return {
    providerName: "DeepL",
    translated: item.text,
    detectedLang: det === "zh" ? "zh-CN" : det || detectLocalLangHint(text),
    targetLang: tl,
    translit: "",
    dictPos: [],
  };
}

export async function runTranslationPipeline(
  classified,
  sl,
  tl,
  cfg,
  useHostFetch = true,
) {
  const queryText = classified.queryText;

  const translatePromise = (async () => {
    if (cfg.provider === "openai") {
      return translateViaOpenAI(queryText, sl, tl, cfg, useHostFetch);
    }
    if (cfg.provider === "baidu") {
      return translateViaBaidu(queryText, sl, tl, cfg, useHostFetch);
    }
    if (cfg.provider === "youdao") {
      return translateViaYoudaoCloud(queryText, sl, tl, cfg, useHostFetch);
    }
    if (cfg.provider === "deepl") {
      return translateViaDeepL(queryText, sl, tl, cfg, useHostFetch);
    }

    try {
      return await translateViaGoogleGtx(queryText, sl, tl, useHostFetch);
    } catch {
      return await translateViaMyMemory(queryText, sl, tl, useHostFetch);
    }
  })();

  const youdaoDictPromise =
    classified.kind === "word"
      ? fetchYoudaoFreeDict(queryText, useHostFetch)
      : Promise.resolve(null);

  const freeDictPromise =
    classified.kind === "word" && classified.wordLang === "en"
      ? fetchFreeDictionary(queryText, useHostFetch)
      : Promise.resolve(null);

  const [transRes, youdaoDict, freeDict] = await Promise.all([
    translatePromise,
    youdaoDictPromise,
    freeDictPromise,
  ]);

  let targetEnWord = "";
  let targetEnDict = null;
  if (
    classified.kind === "word" &&
    classified.wordLang === "zh-CN" &&
    /^[A-Za-z-]+$/.test(transRes.translated.trim())
  ) {
    targetEnWord = transRes.translated.trim();
    targetEnDict = await fetchFreeDictionary(targetEnWord, useHostFetch);
  }

  return {
    transRes,
    youdaoDict,
    freeDict,
    targetEnWord,
    targetEnDict,
  };
}
