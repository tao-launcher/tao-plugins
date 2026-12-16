/**
 * 零依赖 BigInt 18 位定点十进制高精度表达式求值引擎
 * - 安全词法 / 递归下降语法分析（无 eval / new Function）
 * - 消除 IEEE-754 浮点误差（0.1 + 0.2 = 0.3, (1/3)*3 = 1）
 * - 支持 #行号、#1:#5 区间、ans/上行、中英文备注变量、百分比 %、千分位粘贴、聚合与科学函数
 */

const SCALE_DIGITS = 18;
const DISPLAY_DECIMALS = 10;
const SCALE = 10n ** 18n;
const HALF_SCALE = SCALE / 2n;

export class CalcError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CalcError";
    this.code = code;
  }
}

export const BigDec = {
  zero() {
    return { s: 0n };
  },
  one() {
    return { s: SCALE };
  },
  hundred() {
    return { s: 100n * SCALE };
  },
  fromString(raw) {
    let str = String(raw).replace(/[,_]/g, "").trim();
    if (!str) throw new CalcError("SYNTAX", "数字格式无效");

    let sign = 1n;
    if (str.startsWith("-")) {
      sign = -1n;
      str = str.slice(1);
    } else if (str.startsWith("+")) {
      str = str.slice(1);
    }

    let expShift = 0;
    const eIdx = str.search(/[eE]/);
    if (eIdx !== -1) {
      expShift = parseInt(str.slice(eIdx + 1), 10);
      if (!Number.isFinite(expShift) || Math.abs(expShift) > 60) {
        throw new CalcError("OVERFLOW", "指数超出计算范围");
      }
      str = str.slice(0, eIdx);
    }

    const parts = str.split(".");
    if (parts.length > 2) throw new CalcError("SYNTAX", "小数点格式错误");
    const intRaw = parts[0] || "0";
    const fracRaw = parts[1] || "";
    if (!/^\d+$/.test(intRaw) || (fracRaw && !/^\d+$/.test(fracRaw))) {
      throw new CalcError("SYNTAX", "无效数字");
    }

    const digits = (intRaw + fracRaw).replace(/^0+/, "") || "0";
    const fracLen = fracRaw.length - expShift;

    if (fracLen <= 0) {
      const zeros = "0".repeat(-fracLen);
      return { s: sign * BigInt(digits + zeros) * SCALE };
    }

    if (fracLen <= SCALE_DIGITS) {
      const totalDigits = digits.padStart(fracLen + 1, "0");
      const iPart = totalDigits.slice(0, totalDigits.length - fracLen) || "0";
      const fPart = totalDigits
        .slice(totalDigits.length - fracLen)
        .padEnd(SCALE_DIGITS, "0");
      return { s: sign * (BigInt(iPart) * SCALE + BigInt(fPart)) };
    }

    const padded = digits.padStart(fracLen + 1, "0");
    const cutIndex = padded.length - fracLen + SCALE_DIGITS;
    const kept = padded.slice(0, Math.max(0, cutIndex)) || "0";
    const nextDigit = padded[cutIndex] || "0";
    let val = BigInt(kept);
    if (nextDigit >= "5") val += 1n;
    return { s: sign * val };
  },
  fromNumber(num) {
    if (!Number.isFinite(num)) {
      throw new CalcError("MATH", "结果超出有效实数范围");
    }
    if (Object.is(num, -0) || num === 0) return { s: 0n };
    return this.fromString(num.toPrecision(15));
  },
  toNumber(a) {
    return Number(this.format(a, { grouping: false, maxDecimals: 15 }));
  },
  add(a, b) {
    return { s: a.s + b.s };
  },
  sub(a, b) {
    return { s: a.s - b.s };
  },
  neg(a) {
    return { s: -a.s };
  },
  abs(a) {
    return { s: a.s < 0n ? -a.s : a.s };
  },
  mul(a, b) {
    const prod = a.s * b.s;
    const sign = prod >= 0n ? 1n : -1n;
    const absP = prod >= 0n ? prod : -prod;
    return { s: sign * ((absP + HALF_SCALE) / SCALE) };
  },
  div(a, b) {
    if (b.s === 0n) throw new CalcError("DIV_ZERO", "除数不能为 0");
    const sign = (a.s >= 0n) === (b.s >= 0n) ? 1n : -1n;
    const absA = a.s >= 0n ? a.s : -a.s;
    const absB = b.s >= 0n ? b.s : -b.s;
    const num = absA * SCALE;
    let q = num / absB;
    const rem = num % absB;
    if (rem * 2n >= absB) q += 1n;
    return { s: sign * q };
  },
  mod(a, b) {
    if (b.s === 0n) throw new CalcError("DIV_ZERO", "除数不能为 0");
    return { s: a.s % b.s };
  },
  pow(a, b) {
    const isIntExp = b.s % SCALE === 0n;
    if (isIntExp) {
      const exp = b.s / SCALE;
      const absExp = exp >= 0n ? exp : -exp;
      if (absExp <= 64n) {
        let result = this.one();
        let base = a;
        let n = absExp;
        while (n > 0n) {
          if (n & 1n) result = this.mul(result, base);
          base = this.mul(base, base);
          n >>= 1n;
        }
        return exp >= 0n ? result : this.div(this.one(), result);
      }
    }
    return this.fromNumber(Math.pow(this.toNumber(a), this.toNumber(b)));
  },
  round(a, decimals = 0) {
    const d = Math.max(0, Math.min(SCALE_DIGITS, Math.trunc(decimals)));
    const factor = 10n ** BigInt(SCALE_DIGITS - d);
    const half = factor / 2n;
    const sign = a.s >= 0n ? 1n : -1n;
    const absVal = a.s >= 0n ? a.s : -a.s;
    return { s: sign * (((absVal + half) / factor) * factor) };
  },
  floor(a) {
    const rem = a.s % SCALE;
    if (rem === 0n) return a;
    if (a.s >= 0n) return { s: a.s - rem };
    return { s: a.s - rem - SCALE };
  },
  ceil(a) {
    const rem = a.s % SCALE;
    if (rem === 0n) return a;
    if (a.s >= 0n) return { s: a.s - rem + SCALE };
    return { s: a.s - rem };
  },
  format(a, { grouping = true, maxDecimals = DISPLAY_DECIMALS } = {}) {
    const d = Math.max(0, Math.min(SCALE_DIGITS, maxDecimals));
    const drop = 10n ** BigInt(SCALE_DIGITS - d);
    const half = drop / 2n;
    const isNeg = a.s < 0n;
    const absVal = isNeg ? -a.s : a.s;
    const rounded = (absVal + half) / drop;
    const outScale = 10n ** BigInt(d);
    const intPart = (rounded / outScale).toString();
    const fracPart =
      d > 0
        ? (rounded % outScale)
            .toString()
            .padStart(d, "0")
            .replace(/0+$/, "")
        : "";

    const isZero = intPart === "0" && fracPart === "";
    const signStr = isNeg && !isZero ? "-" : "";
    const intFormatted = grouping
      ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
      : intPart;
    return signStr + intFormatted + (fracPart ? `.${fracPart}` : "");
  },
};

export function normalizeFormula(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";

  // 兼容末尾顺手输入 '='
  s = s.replace(/[=＝]\s*$/, "").trim();
  if (!s) return "";

  // 全角数字与常见数学符号归一
  s = s.replace(/[０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
  const charMap = {
    "×": "*",
    "✕": "*",
    "✖": "*",
    "＊": "*",
    "÷": "/",
    "／": "/",
    "＋": "+",
    "−": "-",
    "—": "-",
    "－": "-",
    "（": "(",
    "）": ")",
    "，": ",",
    "、": ",",
    "．": ".",
    "％": "%",
    "＾": "^",
    "＃": "#",
    "：": ":",
  };
  s = s.replace(
    /[×✕✖＊÷／＋−—－（），、．％＾＃：]/g,
    (c) => charMap[c] || c,
  );

  // 展开区间语法 #1:#5 -> #1,#2,#3,#4,#5
  s = s.replace(/#(\d+)\s*:\s*#(\d+)/g, (_, aStr, bStr) => {
    const a = parseInt(aStr, 10);
    const b = parseInt(bStr, 10);
    if (![a, b].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new CalcError("REF", "行号必须是有效的正整数");
    }
    if (Math.abs(b - a) > 300) {
      throw new CalcError("RANGE", "行号区间跨度过大");
    }
    const step = a <= b ? 1 : -1;
    return Array.from({ length: Math.abs(b - a) + 1 }, (_, n) => `#${a + n * step}`).join(",");
  });

  // 行首二元续算符（* / ^）自动续接上一行 ans（保留 -500 作为独立负数）
  if (/^(?:\*\*|[*\/^])/.test(s)) {
    s = `ans ${s}`;
  }
  return s;
}

export function tokenize(input) {
  const tokens = [];
  let i = 0;
  const parenStack = []; // true: 函数参数括号, false: 普通分组括号

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    const inFuncArgs =
      parenStack.length > 0 && parenStack[parenStack.length - 1] === true;

    if (/\d/.test(ch) || (ch === "." && /\d/.test(input[i + 1] || ""))) {
      const slice = input.slice(i);
      let match = null;
      if (!inFuncArgs) {
        match = slice.match(
          /^\d{1,3}(?:,\d{3})+(?:\.\d+)?(?:[eE][+-]?\d+)?(?![0-9])/,
        );
      }
      // 函数参数之间的逗号始终分隔参数，分组数字可用 1_000。
      if (!match) {
        match = slice.match(
          /^(?:\d+(?:_\d+)*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/,
        );
      }
      if (match) {
        tokens.push({ type: "NUM", value: match[0] });
        i += match[0].length;
        continue;
      }
    }

    if (ch === "#") {
      const m = input.slice(i).match(/^#(\d+)/);
      if (!m) throw new CalcError("SYNTAX", "行号引用格式应为 #1、#2");
      tokens.push({ type: "ROW", index: parseInt(m[1], 10) });
      i += m[0].length;
      continue;
    }

    if (ch === "*" && input[i + 1] === "*") {
      tokens.push({ type: "OP", value: "^" });
      i += 2;
      continue;
    }

    if (ch === "(") {
      const prev = tokens[tokens.length - 1];
      parenStack.push(Boolean(prev && prev.type === "IDENT"));
      tokens.push({ type: "LPAREN" });
      i++;
      continue;
    }

    if (ch === ")") {
      parenStack.pop();
      tokens.push({ type: "RPAREN" });
      i++;
      continue;
    }

    if (ch === ",") {
      tokens.push({ type: "COMMA" });
      i++;
      continue;
    }

    if ("+-*/%^".includes(ch)) {
      tokens.push({ type: "OP", value: ch });
      i++;
      continue;
    }

    const idMatch = input
      .slice(i)
      .match(
        /^[A-Za-z_\u03c0\u03a0\u4e00-\u9fa5][A-Za-z0-9_\u03c0\u03a0\u4e00-\u9fa5]*/,
      );
    if (idMatch) {
      const word = idMatch[0];
      if (word.toLowerCase() === "mod") {
        tokens.push({ type: "OP", value: "mod" });
      } else {
        tokens.push({ type: "IDENT", value: word });
      }
      i += word.length;
      continue;
    }

    throw new CalcError("SYNTAX", `无法识别的字符 "${ch}"`);
  }

  return tokens;
}

export function evaluateExpression(rawExpr, context) {
  const normalized = normalizeFormula(rawExpr);
  if (!normalized) return { status: "empty" };

  const tokens = tokenize(normalized);
  if (tokens.length === 0) return { status: "empty" };

  let pos = 0;
  const peek = (offset = 0) => tokens[pos + offset] || null;
  const consume = () => tokens[pos++];

  function canStartOperandAfterPercent(tok) {
    if (!tok) return false;
    return (
      tok.type === "NUM" ||
      tok.type === "IDENT" ||
      tok.type === "ROW" ||
      tok.type === "LPAREN"
    );
  }

  function parseExpr() {
    return parseAdditive();
  }

  function parseAdditive() {
    let left = parseMultiplicative();
    while (
      peek() &&
      peek().type === "OP" &&
      (peek().value === "+" || peek().value === "-")
    ) {
      const op = consume().value;
      const right = parseMultiplicative();
      left = op === "+" ? BigDec.add(left, right) : BigDec.sub(left, right);
    }
    return left;
  }

  function parseMultiplicative() {
    let left = parseUnary();
    while (peek() && peek().type === "OP") {
      const op = peek().value;
      if (op === "*" || op === "/" || op === "mod" || op === "%") {
        consume();
        const right = parseUnary();
        if (op === "*") left = BigDec.mul(left, right);
        else if (op === "/") left = BigDec.div(left, right);
        else left = BigDec.mod(left, right);
      } else {
        break;
      }
    }
    return left;
  }

  function parseUnary() {
    const tok = peek();
    if (tok && tok.type === "OP" && (tok.value === "+" || tok.value === "-")) {
      consume();
      const inner = parseUnary();
      return tok.value === "-" ? BigDec.neg(inner) : inner;
    }
    return parsePower();
  }

  function parsePower() {
    const base = parsePostfix();
    if (peek() && peek().type === "OP" && peek().value === "^") {
      consume();
      const exp = parseUnary();
      return BigDec.pow(base, exp);
    }
    return base;
  }

  function parsePostfix() {
    let val = parsePrimary();
    while (peek() && peek().type === "OP" && peek().value === "%") {
      if (canStartOperandAfterPercent(peek(1))) {
        break;
      }
      consume();
      val = BigDec.div(val, BigDec.hundred());
    }
    return val;
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new CalcError("INCOMPLETE", "算式尚未输入完整");

    if (tok.type === "NUM") {
      consume();
      return BigDec.fromString(tok.value);
    }

    if (tok.type === "ROW") {
      consume();
      return context.resolveRow(tok.index);
    }

    if (tok.type === "LPAREN") {
      consume();
      const inner = parseExpr();
      if (!peek() || peek().type !== "RPAREN") {
        throw new CalcError("INCOMPLETE", "缺少右括号 )");
      }
      consume();
      return inner;
    }

    if (tok.type === "IDENT") {
      consume();
      const name = tok.value;
      if (peek() && peek().type === "LPAREN") {
        consume();
        const args = [];
        if (peek() && peek().type !== "RPAREN") {
          args.push(parseExpr());
          while (peek() && peek().type === "COMMA") {
            consume();
            args.push(parseExpr());
          }
        }
        if (!peek() || peek().type !== "RPAREN") {
          throw new CalcError("INCOMPLETE", "函数缺少右括号 )");
        }
        consume();
        return context.callFunction(name, args);
      }
      return context.resolveVariable(name);
    }

    throw new CalcError("SYNTAX", "算式语法错误");
  }

  const value = parseExpr();
  if (pos < tokens.length) {
    throw new CalcError("SYNTAX", "存在多余的未闭合算式内容");
  }

  return {
    status: "ok",
    decimal: value,
    formatted: BigDec.format(value, {
      maxDecimals: value.s !== 0n && BigDec.abs(value).s < 10n ** BigInt(SCALE_DIGITS - DISPLAY_DECIMALS)
        ? SCALE_DIGITS : DISPLAY_DECIMALS,
    }),
    rawText: BigDec.format(value, { grouping: false, maxDecimals: SCALE_DIGITS }),
  };
}

/**
 * 自顶向下对整张稿纸所有行求值，自动注册备注变量并计算聚合函数
 */
export function evaluatePadRows(rows) {
  const results = [];
  const varMap = new Map();

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const aboveDecimals = results
      .filter((r) => r.status === "ok")
      .map((r) => r.decimal);

    const context = {
      resolveRow(oneBasedIndex) {
        const targetIdx = oneBasedIndex - 1;
        if (targetIdx < 0 || targetIdx >= idx) {
          throw new CalcError("REF", "只能引用上方已计算的行");
        }
        const target = results[targetIdx];
        if (!target || target.status !== "ok") {
          throw new CalcError("REF", `第 #${oneBasedIndex} 行无有效结果`);
        }
        return target.decimal;
      },
      resolveVariable(name) {
        if (varMap.has(name)) {
          return varMap.get(name);
        }
        const lower = name.toLowerCase();
        if (["ans", "prev", "上行", "上一步"].includes(lower)) {
          if (aboveDecimals.length === 0) {
            throw new CalcError("REF", "上方暂无可续算的结果");
          }
          return aboveDecimals[aboveDecimals.length - 1];
        }
        if (lower === "pi" || name === "π") {
          return BigDec.fromNumber(Math.PI);
        }
        if (lower === "e") {
          return BigDec.fromNumber(Math.E);
        }
        throw new CalcError("VAR", `未找到变量 "${name}"`);
      },
      callFunction(fnName, args) {
        const fn = fnName.toLowerCase();
        const pool = args.length > 0 ? args : aboveDecimals;

        if (fn === "sum" || fn === "合计" || fn === "求和") {
          return pool.reduce((acc, item) => BigDec.add(acc, item), BigDec.zero());
        }
        if (fn === "avg" || fn === "mean" || fn === "平均") {
          if (pool.length === 0) return BigDec.zero();
          const total = pool.reduce(
            (acc, item) => BigDec.add(acc, item),
            BigDec.zero(),
          );
          return BigDec.div(total, BigDec.fromNumber(pool.length));
        }
        if (fn === "count" || fn === "计数") {
          return BigDec.fromNumber(pool.length);
        }
        if (fn === "min" || fn === "最小值") {
          if (pool.length === 0) return BigDec.zero();
          return pool.reduce((m, cur) => (cur.s < m.s ? cur : m));
        }
        if (fn === "max" || fn === "最大值") {
          if (pool.length === 0) return BigDec.zero();
          return pool.reduce((m, cur) => (cur.s > m.s ? cur : m));
        }
        if (fn === "abs") {
          if (args.length < 1) throw new CalcError("ARG", "abs 需要 1 个参数");
          return BigDec.abs(args[0]);
        }
        if (fn === "round") {
          if (args.length < 1) throw new CalcError("ARG", "round 需要参数");
          const digits = args[1] ? BigDec.toNumber(args[1]) : 0;
          return BigDec.round(args[0], digits);
        }
        if (fn === "floor") {
          if (args.length < 1) throw new CalcError("ARG", "floor 需要 1 个参数");
          return BigDec.floor(args[0]);
        }
        if (fn === "ceil") {
          if (args.length < 1) throw new CalcError("ARG", "ceil 需要 1 个参数");
          return BigDec.ceil(args[0]);
        }
        if (fn === "sqrt") {
          if (args.length < 1) throw new CalcError("ARG", "sqrt 需要 1 个参数");
          const v = BigDec.toNumber(args[0]);
          if (v < 0) throw new CalcError("MATH", "负数无法开平方");
          return BigDec.fromNumber(Math.sqrt(v));
        }
        if (fn === "pow") {
          if (args.length < 2) throw new CalcError("ARG", "pow 需要 2 个参数");
          return BigDec.pow(args[0], args[1]);
        }
        if (fn === "ln") {
          if (args.length < 1) throw new CalcError("ARG", "ln 需要 1 个参数");
          return BigDec.fromNumber(Math.log(BigDec.toNumber(args[0])));
        }
        if (fn === "log") {
          if (args.length < 1) throw new CalcError("ARG", "log 需要 1 个参数");
          return BigDec.fromNumber(Math.log10(BigDec.toNumber(args[0])));
        }
        if (fn === "sin" || fn === "cos" || fn === "tan") {
          if (args.length < 1) throw new CalcError("ARG", `${fn} 需要 1 个参数`);
          return BigDec.fromNumber(Math[fn](BigDec.toNumber(args[0])));
        }
        throw new CalcError("FN", `未知函数 "${fnName}"`);
      },
    };

    let evalRes;
    try {
      evalRes = evaluateExpression(row.expr, context);
    } catch (err) {
      evalRes = {
        status: "error",
        code: err instanceof CalcError ? err.code : "ERR",
        message: err instanceof Error ? err.message : String(err),
      };
    }

    results.push(evalRes);

    const noteClean = (row.note || "").trim();
    if (noteClean && evalRes.status === "ok") {
      varMap.set(noteClean, evalRes.decimal);
      const firstToken = noteClean.split(/\s+/)[0];
      if (firstToken) varMap.set(firstToken, evalRes.decimal);
    }
  }

  return results;
}

/**
 * 判断来自 Tao 搜索框的 initialQuery 是否为可填入的数学算式（过滤插件唤醒词本身）
 */
export function canUseAsInitialFormula(query) {
  const q = String(query || "").trim();
  if (!q || q.length > 160) return false;
  if (!/[0-9０-９π]|pi/i.test(q)) return false;
  try {
    const res = evaluatePadRows([{ expr: q, note: "" }])[0];
    return res?.status === "ok";
  } catch {
    return false;
  }
}

/**
 * 解析剪贴板多行文本为结构化算式行（支持 `[备注] 算式 = 结果` 与 `备注: 算式` 格式）
 */
export function parseMultilinePaste(clipText) {
  if (typeof clipText !== "string" || !clipText.includes("\n")) return null;
  const rawLines = clipText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^【.*】$/.test(l));

  if (!rawLines.length || (rawLines.length === 1 && !/^【.*】\r?\n/.test(clipText.trim()))) return null;

  return rawLines.map((line) => {
    let note = "";
    let body = line;

    // 匹配导出格式 [备注] 算式 = 结果
    const bracketMatch = body.match(/^\[([^\]]{1,24})\]\s*(.+)$/);
    if (bracketMatch) {
      note = bracketMatch[1].trim();
      body = bracketMatch[2].trim();
    } else {
      // 匹配日常账单格式 房租：4800 或 机票: 1280*2
      const colonMatch = body.match(/^([^\d+\-*/(=:：]{1,20})\s*[:：]\s*(.+)$/);
      if (colonMatch) {
        note = colonMatch[1].trim();
        body = colonMatch[2].trim();
      }
    }

    // 剥离末尾已有的 '= 7,000' 计算结果后缀，保留左侧原始算式
    const eqIdx = body.lastIndexOf("=");
    if (eqIdx > 0) {
      const candidateExpr = body.slice(0, eqIdx).trim();
      if (candidateExpr) body = candidateExpr;
    }

    return { expr: body, note };
  });
}
