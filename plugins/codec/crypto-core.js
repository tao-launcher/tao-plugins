/**
 * 零依赖纯 JS 标准编码与加密摘要核心库
 * - 兼容 taoplugin:// 自定义协议与离线环境（不依赖 crypto.subtle）
 * - 支持 UTF-8 Base64 (标准 / URL-Safe / DataURL)、RFC 1321 MD5、
 *   FIPS 180-4 SHA-1 / SHA-256 / SHA-512、RFC 2104 HMAC、
 *   RFC 4122 UUID v4、RFC 9562 UUID v7、NanoID、URL / Unicode / Hex / HTML 及 JWT 解码
 */

const utf8Encoder = new TextEncoder();
const utf8DecoderFatal = new TextDecoder("utf-8", { fatal: true });

export function strToBytes(str) {
  return utf8Encoder.encode(str);
}

export function bytesToHex(bytes, upper = false) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return upper ? out.toUpperCase() : out;
}

export function formatByteSize(str) {
  const bytes = strToBytes(str).byteLength;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/* =========================================================================
 * 1. UTF-8 Base64 双向编解码
 * ========================================================================= */
export function encodeBase64Bytes(bytes, urlSafe = false) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  const b64 = btoa(bin);
  return urlSafe
    ? b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    : b64;
}

export function encodeBase64Text(text, urlSafe = false) {
  return encodeBase64Bytes(strToBytes(text), urlSafe);
}

export function decodeBase64ToBytes(b64Input) {
  let clean = String(b64Input || "").trim();
  let mime = null;
  const dataUrlMatch = clean.match(/^data:([^;]+);base64,(.*)$/s);
  if (dataUrlMatch) {
    mime = dataUrlMatch[1];
    clean = dataUrlMatch[2];
  }
  clean = clean.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!clean) return { bytes: new Uint8Array(0), mime };
  if (clean.length % 4 === 1) {
    throw new Error("Base64 字符串长度不合法");
  }
  const pad = (4 - (clean.length % 4)) % 4;
  const bin = atob(clean + "=".repeat(pad));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return { bytes, mime };
}

export function decodeBase64ToText(b64Input) {
  const { bytes, mime } = decodeBase64ToBytes(b64Input);
  if (mime && mime.startsWith("image/")) {
    return {
      text: `[DataURL 图片资源: ${mime}, ${bytes.byteLength} Bytes]`,
      isImage: true,
      mime,
      byteLength: bytes.byteLength,
    };
  }
  try {
    return {
      text: utf8DecoderFatal.decode(bytes),
      isImage: false,
      mime,
      byteLength: bytes.byteLength,
    };
  } catch {
    return {
      text: `[非 UTF-8 二进制数据 (${bytes.byteLength} B)] Hex:\n${bytesToHex(bytes)}`,
      isImage: false,
      mime,
      byteLength: bytes.byteLength,
    };
  }
}

/* =========================================================================
 * 2. RFC 1321 MD5
 * ========================================================================= */
const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

function rotl32(x, c) {
  return ((x << c) | (x >>> (32 - c))) >>> 0;
}

function rotr32(x, c) {
  return ((x >>> c) | (x << (32 - c))) >>> 0;
}

export function md5Bytes(msg) {
  const len = msg.length;
  const totalBlocks = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(totalBlocks);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const bitLen = len * 8;
  dv.setUint32(totalBlocks - 8, bitLen >>> 0, true);
  dv.setUint32(totalBlocks - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let offset = 0; offset < totalBlocks; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = dv.getUint32(offset + j * 4, true);
    }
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
      const temp = D;
      D = C;
      C = B;
      const sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      B = (B + rotl32(sum, MD5_S[i])) >>> 0;
      A = temp;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, a0, true);
  outDv.setUint32(4, b0, true);
  outDv.setUint32(8, c0, true);
  outDv.setUint32(12, d0, true);
  return out;
}

/* =========================================================================
 * 3. FIPS 180-4 SHA-1 / SHA-256 / SHA-512
 * ========================================================================= */
export function sha1Bytes(msg) {
  const len = msg.length;
  const totalBlocks = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(totalBlocks);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const bitLen = len * 8;
  dv.setUint32(totalBlocks - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
  dv.setUint32(totalBlocks - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const W = new Uint32Array(80);

  for (let offset = 0; offset < totalBlocks; offset += 64) {
    for (let t = 0; t < 16; t++) {
      W[t] = dv.getUint32(offset + t * 4, false);
    }
    for (let t = 16; t < 80; t++) {
      W[t] = rotl32(W[t - 3] ^ W[t - 8] ^ W[t - 14] ^ W[t - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let t = 0; t < 80; t++) {
      let f;
      let k;
      if (t < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (t < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (t < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl32(a, 5) + f + e + k + W[t]) >>> 0;
      e = d;
      d = c;
      c = rotl32(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, h0, false);
  outDv.setUint32(4, h1, false);
  outDv.setUint32(8, h2, false);
  outDv.setUint32(12, h3, false);
  outDv.setUint32(16, h4, false);
  return out;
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

export function sha256Bytes(msg) {
  const len = msg.length;
  const totalBlocks = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(totalBlocks);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const bitLen = len * 8;
  dv.setUint32(totalBlocks - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
  dv.setUint32(totalBlocks - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const W = new Uint32Array(64);

  for (let offset = 0; offset < totalBlocks; offset += 64) {
    for (let t = 0; t < 16; t++) {
      W[t] = dv.getUint32(offset + t * 4, false);
    }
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
      const temp1 = (h + S1 + ch + SHA256_K[t] + W[t]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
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
  const outDv = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) =>
    outDv.setUint32(idx * 4, val, false),
  );
  return out;
}

const M64 = 0xffffffffffffffffn;
const SHA512_H0 = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];
const SHA512_K = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

function rotr64(x, n) {
  return ((x >> n) | (x << (64n - n))) & M64;
}

export function sha512Bytes(msg) {
  const len = msg.length;
  const rem = (len + 17) % 128;
  const padZeros = rem === 0 ? 0 : 128 - rem;
  const totalLen = len + 17 + padZeros;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  const bitLen = BigInt(len) * 8n;
  dv.setBigUint64(totalLen - 16, bitLen >> 64n, false);
  dv.setBigUint64(totalLen - 8, bitLen & M64, false);

  const H = SHA512_H0.slice();
  const W = new Array(80).fill(0n);

  for (let offset = 0; offset < totalLen; offset += 128) {
    for (let t = 0; t < 16; t++) {
      W[t] = dv.getBigUint64(offset + t * 8, false);
    }
    for (let t = 16; t < 80; t++) {
      const s0 =
        rotr64(W[t - 15], 1n) ^ rotr64(W[t - 15], 8n) ^ (W[t - 15] >> 7n);
      const s1 =
        rotr64(W[t - 2], 19n) ^ rotr64(W[t - 2], 61n) ^ (W[t - 2] >> 6n);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) & M64;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 80; t++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ (~e & M64 & g);
      const temp1 = (h + S1 + ch + SHA512_K[t] + W[t]) & M64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & M64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & M64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & M64;
    }

    H[0] = (H[0] + a) & M64;
    H[1] = (H[1] + b) & M64;
    H[2] = (H[2] + c) & M64;
    H[3] = (H[3] + d) & M64;
    H[4] = (H[4] + e) & M64;
    H[5] = (H[5] + f) & M64;
    H[6] = (H[6] + g) & M64;
    H[7] = (H[7] + h) & M64;
  }

  const out = new Uint8Array(64);
  const outDv = new DataView(out.buffer);
  H.forEach((val, idx) => outDv.setBigUint64(idx * 8, val, false));
  return out;
}

/* =========================================================================
 * 4. RFC 2104 HMAC 与聚合哈希计算
 * ========================================================================= */
export function hmacBytes(hashFn, blockSize, keyBytes, msgBytes) {
  let key = keyBytes;
  if (key.length > blockSize) {
    key = hashFn(key);
  }
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(key);

  const ipad = new Uint8Array(blockSize + msgBytes.length);
  const opad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    ipad[i] = paddedKey[i] ^ 0x36;
    opad[i] = paddedKey[i] ^ 0x5c;
  }
  ipad.set(msgBytes, blockSize);
  const innerHash = hashFn(ipad);

  const outerBuf = new Uint8Array(blockSize + innerHash.length);
  outerBuf.set(opad);
  outerBuf.set(innerHash, blockSize);
  return hashFn(outerBuf);
}

export function computeAllHashes(text, hmacKeyText = "", upper = false) {
  const msg = strToBytes(text);
  const hasKey = hmacKeyText.length > 0;
  const key = hasKey ? strToBytes(hmacKeyText) : null;

  const md5Raw = hasKey ? hmacBytes(md5Bytes, 64, key, msg) : md5Bytes(msg);
  const sha1Raw = hasKey ? hmacBytes(sha1Bytes, 64, key, msg) : sha1Bytes(msg);
  const sha256Raw = hasKey
    ? hmacBytes(sha256Bytes, 64, key, msg)
    : sha256Bytes(msg);
  const sha512Raw = hasKey
    ? hmacBytes(sha512Bytes, 128, key, msg)
    : sha512Bytes(msg);

  const md5Hex = bytesToHex(md5Raw, upper);
  return {
    isHmac: hasKey,
    md5_32: md5Hex,
    md5_16: md5Hex.slice(8, 24),
    sha1: bytesToHex(sha1Raw, upper),
    sha256: bytesToHex(sha256Raw, upper),
    sha512: bytesToHex(sha512Raw, upper),
  };
}

/* =========================================================================
 * 5. UUID v4 / UUID v7 (单调时间有序) / NanoID
 * ========================================================================= */
function randomBytes(n) {
  const arr = new Uint8Array(n);
  if (
    globalThis.crypto &&
    typeof globalThis.crypto.getRandomValues === "function"
  ) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < n; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return arr;
}

function formatUuidBytes(b, hyphens = true, upper = false) {
  const h = bytesToHex(b, upper);
  if (!hyphens) return h;
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function generateUuidV4(hyphens = true, upper = false) {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return formatUuidBytes(b, hyphens, upper);
}

let lastV7Ms = 0;
let v7Seq = 0;
export function generateUuidV7(hyphens = true, upper = false) {
  const now = Date.now();
  const b = randomBytes(16);
  if (now <= lastV7Ms) {
    v7Seq = (v7Seq + 1) & 0x0fff;
    if (v7Seq === 0) lastV7Ms++;
  } else {
    lastV7Ms = now;
    v7Seq = ((b[6] & 0x0f) << 8) | b[7];
  }
  const ts = BigInt(lastV7Ms);
  b[0] = Number((ts >> 40n) & 0xffn);
  b[1] = Number((ts >> 32n) & 0xffn);
  b[2] = Number((ts >> 24n) & 0xffn);
  b[3] = Number((ts >> 16n) & 0xffn);
  b[4] = Number((ts >> 8n) & 0xffn);
  b[5] = Number(ts & 0xffn);
  b[6] = 0x70 | ((v7Seq >>> 8) & 0x0f);
  b[7] = v7Seq & 0xff;
  b[8] = (b[8] & 0x3f) | 0x80;
  return formatUuidBytes(b, hyphens, upper);
}

const NANO_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz-";
export function generateNanoId(size = 21) {
  const b = randomBytes(size);
  let id = "";
  for (let i = 0; i < size; i++) {
    id += NANO_ALPHABET[b[i] & 63];
  }
  return id;
}

/* =========================================================================
 * 6. URL / Unicode / Hex / HTML 实体编解码 & JWT 解析 & 搜索路由
 * ========================================================================= */
export const ExtraCodecs = {
  url: {
    encode: (s) => encodeURIComponent(s),
    decode: (s) => decodeURIComponent(s.replace(/\+/g, "%20")),
  },
  unicode: {
    encode(s) {
      let out = "";
      for (const ch of s) {
        const cp = ch.codePointAt(0);
        if (cp > 0xffff) {
          const hi = Math.floor((cp - 0x10000) / 0x400) + 0xd800;
          const lo = ((cp - 0x10000) % 0x400) + 0xdc00;
          out += `\\u${hi.toString(16).padStart(4, "0")}\\u${lo.toString(16).padStart(4, "0")}`;
        } else if (cp > 127) {
          out += `\\u${cp.toString(16).padStart(4, "0")}`;
        } else {
          out += ch;
        }
      }
      return out;
    },
    decode(s) {
      return s
        .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, hex) =>
          String.fromCodePoint(parseInt(hex, 16)),
        )
        .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
          String.fromCharCode(parseInt(hex, 16)),
        );
    },
  },
  hex: {
    encode(s) {
      return Array.from(strToBytes(s))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(" ");
    },
    decode(s) {
      const invalid = s.search(/[^\da-fA-F\s,:-]/);
      if (invalid !== -1) throw new Error(`第 ${invalid + 1} 个字符不是合法的十六进制字符`);
      const clean = s.replace(/[\s,:-]/g, "");
      if (clean.length % 2 !== 0) throw new Error("Hex 字符长度必须为偶数");
      const bytes = new Uint8Array(clean.length / 2);
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
      }
      return utf8DecoderFatal.decode(bytes);
    },
  },
  html: {
    encode(s) {
      return s.replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      );
    },
    decode(s) {
      return s
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
          String.fromCodePoint(parseInt(hex, 16)),
        )
        .replace(/&#(\d+);/g, (_, dec) =>
          String.fromCodePoint(parseInt(dec, 10)),
        )
        .replace(/&(quot|apos|#39|lt|gt|amp);/g, (m) => {
          const map = {
            "&quot;": '"',
            "&apos;": "'",
            "&#39;": "'",
            "&lt;": "<",
            "&gt;": ">",
            "&amp;": "&",
          };
          return map[m] || m;
        });
    },
  },
};

export function decodeJwtToken(rawToken) {
  const raw = String(rawToken || "").trim();
  const parts = raw.split(".");
  if (parts.length < 2) {
    throw new Error("应包含以 . 分隔的 Header 与 Payload");
  }
  const header = JSON.parse(decodeBase64ToText(parts[0]).text);
  const payload = JSON.parse(decodeBase64ToText(parts[1]).text);
  return {
    header,
    payload,
    hasSignature: parts.length >= 3 && Boolean(parts[2]),
  };
}

/**
 * 根据 Tao 搜索框唤醒词自动路由至对应子面板
 */
export function resolveInitialRoute(query) {
  const q = String(query || "").trim();
  if (!q) return null;

  if (/^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+/.test(q)) {
    return { tab: "jwt", payload: q };
  }

  const lower = q.toLowerCase();
  if (/^(md5|sha1|sha256|sha512|sha|hmac|哈希)(\s+(.+))?$/i.test(q)) {
    const m = q.match(/^(?:md5|sha1|sha256|sha512|sha|hmac|哈希)(?:\s+(.+))?$/i);
    return { tab: "hash", payload: m?.[1] || "" };
  }
  if (/^(uuid|nanoid)\b/i.test(lower)) {
    return {
      tab: "uuid",
      uuidVer: lower.startsWith("nanoid") ? "nanoid" : "v4",
    };
  }
  if (/^jwt(\s+(.+))?$/i.test(q)) {
    const m = q.match(/^jwt(?:\s+(.+))?$/i);
    return { tab: "jwt", payload: m?.[1] || "" };
  }
  if (/^(url|unicode|hex)\b/i.test(lower)) {
    const mode = lower.startsWith("unicode")
      ? "unicode"
      : lower.startsWith("hex")
        ? "hex"
        : "url";
    return { tab: "url", codecMode: mode };
  }
  if (/^base64(\s+(.+))?$/i.test(q)) {
    const m = q.match(/^base64(?:\s+(.+))?$/i);
    return { tab: "base64", payload: m?.[1] || "" };
  }
  return null;
}
