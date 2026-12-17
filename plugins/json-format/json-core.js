export function tryParseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

export function isStructuredJson(parsed) {
  return parsed.ok && typeof parsed.value === "object" && parsed.value !== null;
}

// Only change whitespace outside strings after JSON.parse has validated the input.
// Reserializing the parsed object would round long IDs and drop duplicate keys.
export function formatValidJson(text, pretty = false) {
  let depth = 0;
  const newline = () => "\n" + "  ".repeat(depth);
  const tokens = /"(?:[^"\\]|\\.)*"|\{\s*\}|\[\s*\]|\s+|[{}[\],:]/g;
  return text.replace(tokens, (token) => {
    if (token[0] === '"') return token;
    if (token.trim() === "") return "";
    if (token.length > 1) return token[0] + token.at(-1);
    if (!pretty) return token;
    switch (token) {
      case "{":
      case "[":
        depth++;
        return token + newline();
      case "}":
      case "]":
        depth--;
        return newline() + token;
      case ",":
        return "," + newline();
      case ":":
        return ": ";
    }
  });
}

export function escapeOnce(text, compact = true) {
  const source = compact && isStructuredJson(tryParseJson(text))
    ? formatValidJson(text)
    : text;
  return JSON.stringify(source).slice(1, -1);
}

// Match pairs in a single pass so a decoded backslash cannot start a new escape.
// Also accept single quotes and hex escapes found in JS log output.
const escapes = {
  '"': '"', "'": "'", "\\": "\\", "/": "/",
  b: "\b", f: "\f", n: "\n", r: "\r", t: "\t",
};

function decodeRaw(text) {
  return text.replace(/\\(?:["'\\/bfnrt]|u[\da-fA-F]{4}|x[\da-fA-F]{2})/g, (seq) =>
    seq.length === 2
      ? escapes[seq[1]]
      : String.fromCharCode(Number.parseInt(seq.slice(2), 16))
  );
}

export function unescapeOnce(text) {
  const trimmed = text.trim();
  const parsed = tryParseJson(trimmed);
  if (parsed.ok && typeof parsed.value === "string") {
    return { text: parsed.value, changed: true };
  }

  if (isStructuredJson(parsed)) {
    // Decode optional Unicode and slash escapes without breaking quotes or paths.
    const decoded = text.replace(/"(?:[^"\\]|\\.)*"/g, (token) =>
      token.includes("\\") ? JSON.stringify(JSON.parse(token)) : token
    );
    return { text: decoded, changed: decoded !== text };
  }

  // Some logs wrap a payload in single quotes or contain literal line breaks.
  const quote = trimmed[0];
  if (trimmed.length >= 2 && (quote === "'" || quote === '"') && trimmed.endsWith(quote)) {
    const inner = trimmed.slice(1, -1);
    const decoded = isStructuredJson(tryParseJson(inner)) ? inner : decodeRaw(inner);
    if (quote === "'" || tryParseJson(decoded).ok) {
      return { text: decoded, changed: true };
    }
  }

  const decoded = decodeRaw(text);
  return { text: decoded, changed: decoded !== text };
}
