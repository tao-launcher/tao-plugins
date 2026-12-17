/**
 * 零依赖 IPv4 / CIDR 子网计算与掩码转换核心模块
 * - 全程使用无符号 32 位整数运算（>>> 0），规避 JS 有符号位运算负数溢出
 * - 完整覆盖 /0、/31 (RFC 3021 点对点链路)、/32 (单主机路由) 等边界
 */

export const VALID_MASK_MAP = new Map();

export function prefixToMaskUint32(bits) {
  if (bits <= 0) return 0;
  if (bits >= 32) return 0xffffffff >>> 0;
  return (0xffffffff << (32 - bits)) >>> 0;
}

for (let b = 0; b <= 32; b++) {
  VALID_MASK_MAP.set(prefixToMaskUint32(b), b);
}

export function octetsToUint32(octets) {
  return (
    (((octets[0] & 0xff) << 24) |
      ((octets[1] & 0xff) << 16) |
      ((octets[2] & 0xff) << 8) |
      (octets[3] & 0xff)) >>>
    0
  );
}

export function uint32ToOctets(u32) {
  const v = u32 >>> 0;
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

export function octetsToDotted(octets) {
  return octets.join(".");
}

export function octetsToHexArray(octets) {
  return octets.map((n) => n.toString(16).toUpperCase().padStart(2, "0"));
}

export function uint32ToBinaryBits(u32) {
  return (u32 >>> 0).toString(2).padStart(32, "0");
}

export function parseOctetValue(str) {
  const s = String(str ?? "").trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= 255 ? n : null;
}

export function parseBitsValue(str) {
  const s = String(str ?? "")
    .trim()
    .replace(/^\//, "");
  if (!/^\d{1,2}$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= 32 ? n : null;
}

export function classifyIpScope(octets) {
  const [a, b] = octets;
  if (a === 10) return "A类私网 (RFC 1918)";
  if (a === 172 && b >= 16 && b <= 31) return "B类私网 (RFC 1918)";
  if (a === 192 && b === 168) return "C类私网 (RFC 1918)";
  if (a === 127) return "本地回环 (Loopback)";
  if (a === 169 && b === 254) return "链路本地 (APIPA)";
  if (a === 100 && b >= 64 && b <= 127) return "运营商级 NAT (CGNAT)";
  if (a >= 224 && a <= 239) return "D类组播地址";
  if (a >= 240) return "E类保留地址";
  if (a === 0) return "保留本网络地址";
  if (a >= 1 && a <= 126) return "A类公网单播";
  if (a >= 128 && a <= 191) return "B类公网单播";
  return "C类公网单播";
}

export function calculateSubnet(ipOctets, bits) {
  const ipU32 = octetsToUint32(ipOctets);
  const maskU32 = prefixToMaskUint32(bits);
  const wildcardU32 = (~maskU32) >>> 0;
  const networkU32 = (ipU32 & maskU32) >>> 0;
  const broadcastU32 = (networkU32 | wildcardU32) >>> 0;
  const totalAddresses = 2 ** (32 - bits);

  let usableCount;
  let firstU32;
  let lastU32;
  let modeNote = "";

  if (bits === 32) {
    usableCount = 1;
    firstU32 = networkU32;
    lastU32 = networkU32;
    modeNote = "单机主机路由 (/32)";
  } else if (bits === 31) {
    usableCount = 2;
    firstU32 = networkU32;
    lastU32 = broadcastU32;
    modeNote = "点对点链路 (RFC 3021，2 个地址均可用)";
  } else {
    usableCount = totalAddresses - 2;
    firstU32 = (networkU32 + 1) >>> 0;
    lastU32 = (broadcastU32 - 1) >>> 0;
  }

  return {
    ipOctets,
    ipU32,
    bits,
    totalAddresses,
    usableCount,
    modeNote,
    scope: classifyIpScope(ipOctets),
    maskOctets: uint32ToOctets(maskU32),
    wildcardOctets: uint32ToOctets(wildcardU32),
    networkOctets: uint32ToOctets(networkU32),
    firstOctets: uint32ToOctets(firstU32),
    lastOctets: uint32ToOctets(lastU32),
    broadcastOctets: uint32ToOctets(broadcastU32),
    binaryStr: uint32ToBinaryBits(ipU32),
  };
}

export function planMaskForHosts(requiredHosts) {
  if (!Number.isInteger(requiredHosts) || requiredHosts <= 0) return null;
  if (requiredHosts > 4294967294) return null;
  if (requiredHosts === 1) {
    return { bits: 32, usable: 1, mask: "255.255.255.255" };
  }
  for (let hostBits = 2; hostBits <= 32; hostBits++) {
    const usable = 2 ** hostBits - 2;
    if (usable >= requiredHosts) {
      const bits = 32 - hostBits;
      const mask = octetsToDotted(uint32ToOctets(prefixToMaskUint32(bits)));
      return { bits, usable, mask };
    }
  }
  return null;
}

/**
 * 智能从文本中解析 `192.168.1.10/24`、`10.0.0.1 255.255.252.0`、`0xC0A80001` 或纯 IPv4
 */
export function parseSmartIpText(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;

  const hex = text.match(/^0x([\da-f]{8})(?=\s|\/|$)/i);
  const ip = hex || text.match(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/);
  if (!ip) return null;
  const octets = hex
    ? uint32ToOctets(parseInt(hex[1], 16))
    : ip[0].split(".").map(parseOctetValue);
  if (octets.includes(null)) return null;

  const suffix = text.slice(ip.index + ip[0].length).trimStart();
  let bits = null;
  if (suffix.startsWith("/")) {
    const prefix = suffix.match(/^\/\s*(\d+)(?=$|[\s,;，；)\]])/);
    if (!prefix) return null;
    bits = parseBitsValue(prefix[1]);
    if (bits === null) return null;
  } else if (/^\d+\./.test(suffix)) {
    const mask = suffix.split(/\s/)[0].split(".").map(parseOctetValue);
    if (mask.length !== 4 || mask.includes(null)) return null;
    bits = VALID_MASK_MAP.get(octetsToUint32(mask));
    if (bits === undefined) return null;
  }
  return { octets, bits };
}
