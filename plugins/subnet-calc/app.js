import { tao } from "./sdk.js";
import {
  VALID_MASK_MAP,
  calculateSubnet,
  octetsToDotted,
  octetsToHexArray,
  octetsToUint32,
  parseBitsValue,
  parseOctetValue,
  parseSmartIpText,
  planMaskForHosts,
  prefixToMaskUint32,
  uint32ToOctets,
} from "./subnet.js";

const STORAGE_KEY = "subnet_calc_state_v1";
const LOCAL_FALLBACK_KEY = "com.tao.subnet-calc.fallback_v1";

const appEl = document.getElementById("subnet-app");
const ipInputs = Array.from(document.querySelectorAll(".ip-octet"));
const netBitsInput = document.getElementById("net-bits-input");
const netErrorEl = document.getElementById("net-error");
const ipScopeBadgeEl = document.getElementById("ip-scope-badge");
const outUsableEl = document.getElementById("out-usable");
const outSummaryMetaEl = document.getElementById("out-summary-meta");
const outWildcardMetaEl = document.getElementById("out-wildcard-meta");
const binaryBitsViewEl = document.getElementById("binary-bits-view");

const convBitsInput = document.getElementById("conv-bits-input");
const convDecInputs = Array.from(document.querySelectorAll(".conv-dec-octet"));
const convHexInputs = Array.from(
  document.querySelectorAll("#conv-hex-row .sn-input"),
);
const convErrorEl = document.getElementById("conv-error");

const hostNeedInput = document.getElementById("host-need-input");
const hostPlanResultEl = document.getElementById("host-plan-result");
const ipHexValEl = document.getElementById("ip-hex-val");
const ipIntValEl = document.getElementById("ip-int-val");
const btnToggleThemeEl = document.getElementById("btn-toggle-theme");
const toastEl = document.getElementById("toast");

let isHostConnected = false;
let uiTheme = "classic-blue";
let lastCalcResult = null;
let lastRecommendedBits = null;
const applyMaskButton = document.getElementById("btn-apply-host-mask");
const resultButtons = document.querySelectorAll('[data-copy-row], [data-copy-target="cidr"], #btn-copy-all');
const maskButtons = document.querySelectorAll("#btn-copy-conv-dec, #btn-copy-conv-hex");
let saveTimer = null;
let toastTimer = null;

function showToast(msg) {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.classList.add("is-visible");
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("is-visible");
  }, 1800);
}

async function copyText(text, label) {
  if (!text) return;
  try {
    if (isHostConnected) {
      await tao.clipboard.writeText(text);
    } else {
      await navigator.clipboard.writeText(text);
    }
    showToast(label || `已复制 ${text}`);
  } catch {
    showToast("复制失败，请检查剪贴板权限");
  }
}

async function readClipboardText() {
  try {
    if (isHostConnected) {
      return await tao.clipboard.readText();
    }
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

function applyUiTheme(nextTheme) {
  uiTheme = nextTheme === "tao-glass" ? "tao-glass" : "classic-blue";
  appEl.dataset.uiTheme = uiTheme;
  btnToggleThemeEl.textContent =
    uiTheme === "tao-glass" ? "切换经典蓝白" : "切换毛玻璃";
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const payload = {
      version: 1,
      uiTheme,
      ip: ipInputs.map((i) => i.value.trim()),
      netBits: netBitsInput.value.trim(),
      convBits: convBitsInput.value.trim(),
      hostNeed: hostNeedInput.value.trim(),
    };
    if (isHostConnected) {
      void tao.storage.setJSON(STORAGE_KEY, payload).catch(() => {});
    } else {
      try {
        localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(payload));
      } catch {
        // ignore quota errors
      }
    }
  }, 180);
}

function hydrateFromSaved(saved) {
  if (!saved || typeof saved !== "object") return;
  if (saved.uiTheme === "tao-glass" || saved.uiTheme === "classic-blue") {
    applyUiTheme(saved.uiTheme);
  }
  if (Array.isArray(saved.ip) && saved.ip.length === 4) {
    const valid = saved.ip.every((s) => parseOctetValue(s) !== null);
    if (valid) {
      saved.ip.forEach((val, idx) => {
        ipInputs[idx].value = String(val);
      });
    }
  }
  if (parseBitsValue(saved.netBits) !== null) {
    netBitsInput.value = String(parseBitsValue(saved.netBits));
  }
  if (parseBitsValue(saved.convBits) !== null) {
    convBitsInput.value = String(parseBitsValue(saved.convBits));
  }
  if (saved.hostNeed && /^\d+$/.test(String(saved.hostNeed))) {
    hostNeedInput.value = String(saved.hostNeed);
  }
}

function fillRowOctets(rowKey, octets) {
  const inputs = document.querySelectorAll(
    `[data-row-ip="${rowKey}"] .sn-input`,
  );
  inputs.forEach((inp, idx) => {
    inp.value = octets ? String(octets[idx]) : "";
  });
}

function renderBinaryBar(binaryStr, bits) {
  binaryBitsViewEl.innerHTML = "";
  for (let i = 0; i < 32; i++) {
    if (i > 0 && i % 8 === 0) {
      const dot = document.createElement("span");
      dot.className = "bit-dot";
      dot.textContent = ".";
      binaryBitsViewEl.appendChild(dot);
    }
    const span = document.createElement("span");
    span.className = i < bits ? "bit-net" : "bit-host";
    span.textContent = binaryStr[i];
    binaryBitsViewEl.appendChild(span);
  }
}

function syncCidrChips(bits) {
  document.querySelectorAll(".cidr-chip").forEach((chip) => {
    chip.classList.toggle("is-active", Number(chip.dataset.cidr) === bits);
  });
}

function runMainCalculation(persist = true) {
  ipInputs.forEach((el) => el.classList.remove("is-error"));
  netBitsInput.classList.remove("is-error");
  netErrorEl.textContent = "";

  const octets = ipInputs.map((el) => parseOctetValue(el.value));
  const badIdx = octets.findIndex((v) => v === null);
  if (badIdx !== -1) {
    clearMainCalculator();
    ipInputs[badIdx].classList.add("is-error");
    netErrorEl.textContent = `第 ${badIdx + 1} 段 IP 需在 0–255 之间`;
    return;
  }

  const bits = parseBitsValue(netBitsInput.value);
  if (bits === null) {
    clearMainCalculator();
    netBitsInput.classList.add("is-error");
    netErrorEl.textContent = "掩码位需在 0–32 之间";
    return;
  }

  const res = calculateSubnet(octets, bits);
  lastCalcResult = res;
  resultButtons.forEach(btn => { btn.disabled = false; });

  ipScopeBadgeEl.textContent = res.scope;
  outUsableEl.value = res.usableCount.toLocaleString("en-US");

  const cidrText = `${octetsToDotted(res.networkOctets)}/${res.bits}`;
  outSummaryMetaEl.textContent = res.modeNote
    ? `${cidrText} · ${res.modeNote}`
    : `CIDR: ${cidrText} · 共 ${res.totalAddresses.toLocaleString("en-US")} 个地址`;
  outWildcardMetaEl.textContent = `反掩码: ${octetsToDotted(res.wildcardOctets)}`;

  fillRowOctets("mask", res.maskOctets);
  fillRowOctets("network", res.networkOctets);
  fillRowOctets("first", res.firstOctets);
  fillRowOctets("last", res.lastOctets);
  fillRowOctets("broadcast", res.broadcastOctets);

  renderBinaryBar(res.binaryStr, res.bits);
  syncCidrChips(res.bits);

  const hexArr = octetsToHexArray(res.ipOctets);
  ipHexValEl.textContent = `0x${hexArr.join("")} (${hexArr.join(".")})`;
  ipHexValEl.dataset.copy = `0x${hexArr.join("")}`;
  ipIntValEl.textContent = String(res.ipU32);
  ipIntValEl.dataset.copy = String(res.ipU32);

  if (persist) scheduleSave();
}

function clearMainCalculator() {
  lastCalcResult = null;
  resultButtons.forEach(btn => { btn.disabled = true; });
  syncCidrChips(null);
  ipScopeBadgeEl.textContent = "—";
  for (const el of [ipHexValEl, ipIntValEl]) {
    delete el.dataset.copy;
    el.textContent = "—";
  }
  outUsableEl.value = "";
  outSummaryMetaEl.textContent = "";
  outWildcardMetaEl.textContent = "";
  netErrorEl.textContent = "";
  ["mask", "network", "first", "last", "broadcast"].forEach((k) =>
    fillRowOctets(k, null),
  );
  binaryBitsViewEl.innerHTML =
    '<span class="row-meta">输入 IP 与掩码位并点击「计算」查看 32 位网络/主机位分布</span>';
}

function rejectImport() {
  clearMainCalculator();
  netErrorEl.textContent = "IP 或掩码无效";
  showToast("请检查 IPv4 地址和掩码，前缀须为 0–32");
}

function setMaskValid(valid) {
  maskButtons.forEach(btn => { btn.disabled = !valid; });
  if (!valid) convHexInputs.forEach(el => { el.value = ""; });
}

function runMaskConverter(persist = true) {
  convBitsInput.classList.remove("is-error");
  convDecInputs.forEach((i) => i.classList.remove("is-error"));
  convErrorEl.textContent = "";

  const bits = parseBitsValue(convBitsInput.value);
  setMaskValid(bits !== null);
  if (bits === null) {
    convDecInputs.forEach(el => { el.value = ""; });
    convBitsInput.classList.add("is-error");
    convErrorEl.textContent = "掩码位需为 0–32";
    return;
  }

  const maskOctets = uint32ToOctets(prefixToMaskUint32(bits));
  const hexOctets = octetsToHexArray(maskOctets);

  convDecInputs.forEach((inp, idx) => {
    inp.value = String(maskOctets[idx]);
  });
  convHexInputs.forEach((inp, idx) => {
    inp.value = hexOctets[idx];
  });

  if (persist) scheduleSave();
}

function runReverseMaskToBits() {
  setMaskValid(false);
  convBitsInput.value = "";
  convBitsInput.classList.remove("is-error");
  convErrorEl.textContent = "";
  convDecInputs.forEach((i) => i.classList.remove("is-error"));

  const octets = convDecInputs.map((el) => parseOctetValue(el.value));
  const badIdx = octets.findIndex((v) => v === null);
  if (badIdx !== -1) {
    convDecInputs[badIdx].classList.add("is-error");
    convErrorEl.textContent = "掩码各段需在 0–255 之间";
    return;
  }

  const u32 = octetsToUint32(octets);
  const bits = VALID_MASK_MAP.get(u32);
  if (bits === undefined) {
    convDecInputs.forEach((i) => i.classList.add("is-error"));
    convErrorEl.textContent =
      "非法子网掩码（二进制须为连续的 1 后接连续的 0）";
    return;
  }

  setMaskValid(true);
  convBitsInput.value = String(bits);
  const hexOctets = octetsToHexArray(octets);
  convHexInputs.forEach((inp, idx) => {
    inp.value = hexOctets[idx];
  });
  scheduleSave();
  showToast(`对应 CIDR 掩码位为 /${bits}`);
}

function clearMaskConverter() {
  setMaskValid(false);
  convBitsInput.value = "";
  convErrorEl.textContent = "";
  convDecInputs.forEach((inp) => {
    inp.value = "";
    inp.classList.remove("is-error");
  });
  convHexInputs.forEach((inp) => {
    inp.value = "";
  });
}

function updateHostPlan(persist = true) {
  const text = hostNeedInput.value.trim();
  const n = /^\d+$/.test(text) ? Number(text) : NaN;
  const plan = planMaskForHosts(n);
  lastRecommendedBits = plan?.bits ?? null;
  applyMaskButton.disabled = !plan;
  if (!plan) {
    hostPlanResultEl.textContent =
      "请输入有效的主机数量（1 ~ 4,294,967,294）";
    return;
  }
  const ratio = ((n / plan.usable) * 100).toFixed(1);
  hostPlanResultEl.textContent = `推荐掩码: /${plan.bits} (${plan.mask}) · 实际可用 ${plan.usable.toLocaleString("en-US")} 个 IP（利用率 ${ratio}%）`;
  if (persist) scheduleSave();
}

function applyParsedIpAndCalculate(parsed) {
  if (!parsed) return false;
  parsed.octets.forEach((v, i) => {
    ipInputs[i].value = String(v);
  });
  if (parsed.bits !== null) {
    netBitsInput.value = String(parsed.bits);
    convBitsInput.value = String(parsed.bits);
    runMaskConverter(false);
  }
  runMainCalculation(true);
  return true;
}

/* 四段式 IP 输入框人性化键盘流 */
function installOctetGroupUX(
  inputs,
  onChangeCallback,
  allowSmartCidrPaste = false,
) {
  inputs.forEach((inp, idx) => {
    inp.addEventListener("keydown", (e) => {
      if (e.key === "." || e.key === " ") {
        e.preventDefault();
        if (idx < inputs.length - 1 && inp.value.trim() !== "") {
          inputs[idx + 1].focus();
          inputs[idx + 1].select();
        }
        return;
      }
      if (e.key === "Backspace" && inp.value === "" && idx > 0) {
        e.preventDefault();
        inputs[idx - 1].focus();
        return;
      }
      if (
        e.key === "ArrowLeft" &&
        inp.selectionStart === 0 &&
        inp.selectionEnd === 0 &&
        idx > 0
      ) {
        e.preventDefault();
        inputs[idx - 1].focus();
        return;
      }
      if (
        e.key === "ArrowRight" &&
        inp.selectionStart === inp.value.length &&
        idx < inputs.length - 1
      ) {
        e.preventDefault();
        inputs[idx + 1].focus();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        onChangeCallback();
      }
    });

    inp.addEventListener("paste", (e) => {
      const clip = e.clipboardData?.getData("text/plain") || "";
      const parsed = parseSmartIpText(clip);
      if (!parsed && /[./]|^0x/i.test(clip)) {
        e.preventDefault();
        if (allowSmartCidrPaste) rejectImport();
        else {
          clearMaskConverter();
          convErrorEl.textContent = "掩码无效";
        }
        return;
      }
      if (parsed) {
        e.preventDefault();
        parsed.octets.forEach((v, i) => {
          inputs[i].value = String(v);
        });
        if (allowSmartCidrPaste && parsed.bits !== null) {
          netBitsInput.value = String(parsed.bits);
          convBitsInput.value = String(parsed.bits);
          runMaskConverter(false);
        }
        onChangeCallback();
        showToast("已智能解析并填入 IP");
      }
    });

    inp.addEventListener("input", () => {
      if (inp.value.includes(".") || inp.value.includes("/")) {
        const parsed = parseSmartIpText(inp.value);
        if (parsed) {
          parsed.octets.forEach((v, i) => {
            inputs[i].value = String(v);
          });
          if (allowSmartCidrPaste && parsed.bits !== null) {
            netBitsInput.value = String(parsed.bits);
            convBitsInput.value = String(parsed.bits);
            runMaskConverter(false);
          }
          onChangeCallback();
          return;
        }
      }
      inp.value = inp.value.replace(/\D/g, "").slice(0, 3);
      if (inp.value.length === 3 && idx < inputs.length - 1) {
        inputs[idx + 1].focus();
        inputs[idx + 1].select();
      }
      onChangeCallback();
    });
  });
}

installOctetGroupUX(ipInputs, () => runMainCalculation(true), true);
installOctetGroupUX(convDecInputs, runReverseMaskToBits, false);

function bindBitsStepUX(inputEl, callback) {
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const cur = parseBitsValue(inputEl.value) ?? 24;
      const next =
        e.key === "ArrowUp" ? Math.min(32, cur + 1) : Math.max(0, cur - 1);
      inputEl.value = String(next);
      callback();
    } else if (e.key === "Enter") {
      e.preventDefault();
      callback();
    }
  });
  inputEl.addEventListener("input", () => {
    callback();
  });
}

bindBitsStepUX(netBitsInput, () => runMainCalculation(true));
bindBitsStepUX(convBitsInput, () => runMaskConverter(true));

document
  .getElementById("btn-net-calc")
  .addEventListener("click", () => runMainCalculation(true));
document
  .getElementById("btn-net-clear")
  .addEventListener("click", () => {
    for (const el of [...ipInputs, netBitsInput]) {
      el.value = "";
      el.classList.remove("is-error");
    }
    clearMainCalculator();
  });

document
  .getElementById("btn-conv-calc")
  .addEventListener("click", () => runMaskConverter(true));
document
  .getElementById("btn-conv-clear")
  .addEventListener("click", clearMaskConverter);
document
  .getElementById("btn-dec-to-bits")
  .addEventListener("click", runReverseMaskToBits);

document.getElementById("cidr-presets").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-cidr]");
  if (!btn) return;
  netBitsInput.value = btn.dataset.cidr;
  convBitsInput.value = btn.dataset.cidr;
  runMainCalculation(true);
  runMaskConverter(false);
});

document.querySelectorAll("[data-copy-row]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.dataset.copyRow;
    if (!lastCalcResult) return;
    const map = {
      mask: lastCalcResult.maskOctets,
      network: lastCalcResult.networkOctets,
      first: lastCalcResult.firstOctets,
      last: lastCalcResult.lastOctets,
      broadcast: lastCalcResult.broadcastOctets,
    };
    if (map[key]) void copyText(octetsToDotted(map[key]));
  });
});

document
  .querySelector('[data-copy-target="cidr"]')
  .addEventListener("click", () => {
    if (!lastCalcResult) return;
    const cidr = `${octetsToDotted(lastCalcResult.networkOctets)}/${lastCalcResult.bits}`;
    void copyText(cidr);
  });

document.getElementById("btn-copy-conv-dec").addEventListener("click", () => {
  const vals = convDecInputs.map((i) => i.value.trim());
  if (vals.every(Boolean)) void copyText(vals.join("."));
});

document.getElementById("btn-copy-conv-hex").addEventListener("click", () => {
  const vals = convHexInputs.map((i) => i.value.trim());
  if (vals.every(Boolean)) void copyText(`0x${vals.join("")}`);
});

document.getElementById("btn-copy-all").addEventListener("click", () => {
  if (!lastCalcResult) {
    showToast("请先输入有效 IP 进行计算");
    return;
  }
  const r = lastCalcResult;
  const report = [
    `IP / 掩码位: ${octetsToDotted(r.ipOctets)}/${r.bits} (${r.scope})`,
    `网络地址:   ${octetsToDotted(r.networkOctets)}/${r.bits}`,
    `子网掩码:   ${octetsToDotted(r.maskOctets)} (反掩码 ${octetsToDotted(r.wildcardOctets)})`,
    `可用范围:   ${octetsToDotted(r.firstOctets)} ~ ${octetsToDotted(r.lastOctets)}`,
    `广播地址:   ${octetsToDotted(r.broadcastOctets)}`,
    `可用主机数: ${r.usableCount} (总地址数 ${r.totalAddresses})`,
  ].join("\n");
  void copyText(report, "已复制完整子网报告");
});

async function importCidrFromClipboard() {
  const clip = await readClipboardText();
  if (!clip || !clip.trim()) {
    showToast("剪贴板中没有可用文本");
    return;
  }
  const parsed = parseSmartIpText(clip);
  if (!parsed) {
    rejectImport();
    return;
  }
  applyParsedIpAndCalculate(parsed);
  showToast("已从剪贴板导入计算");
}

document
  .getElementById("btn-paste-cidr")
  .addEventListener("click", () => void importCidrFromClipboard());

btnToggleThemeEl.addEventListener("click", () => {
  applyUiTheme(uiTheme === "classic-blue" ? "tao-glass" : "classic-blue");
  scheduleSave();
});

hostNeedInput.addEventListener("input", () => updateHostPlan(true));

applyMaskButton.addEventListener("click", () => {
  if (lastRecommendedBits === null) return;
  netBitsInput.value = String(lastRecommendedBits);
  convBitsInput.value = String(lastRecommendedBits);
  runMainCalculation(true);
  runMaskConverter(false);
  showToast(`已应用 /${lastRecommendedBits} 掩码位`);
});

[ipHexValEl, ipIntValEl].forEach((el) => {
  el.addEventListener("click", () => {
    if (el.dataset.copy) void copyText(el.dataset.copy);
  });
});

window.addEventListener("keydown", (e) => {
  if (
    (e.metaKey || e.ctrlKey) &&
    e.shiftKey &&
    e.key.toLowerCase() === "v"
  ) {
    e.preventDefault();
    void importCidrFromClipboard();
  }
});

/* 初始化默认计算与 Tao 宿主状态恢复 */
try {
  const localRaw = localStorage.getItem(LOCAL_FALLBACK_KEY);
  if (localRaw) hydrateFromSaved(JSON.parse(localRaw));
} catch {
  // ignore
}

runMainCalculation(false);
runMaskConverter(false);
updateHostPlan(false);

void (async () => {
  const ctx = await tao.ready();
  isHostConnected = true;

  try {
    const saved = await tao.storage.getJSON(STORAGE_KEY);
    if (saved) {
      hydrateFromSaved(saved);
    }
  } catch {
    // ignore
  }

  const fromQuery = parseSmartIpText(ctx.initialQuery);
  if (fromQuery) {
    applyParsedIpAndCalculate(fromQuery);
  } else if (/\d+\.\d+\.\d+\.\d+|0x[\da-f]{8}/i.test(ctx.initialQuery)) {
    rejectImport();
  } else {
    runMainCalculation(false);
    runMaskConverter(false);
    updateHostPlan(false);
  }
})();
