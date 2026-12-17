// Tao v1 单值上限为 64 KiB。小文档沿用原格式，大文档最后才切换索引。
// 每个 .tao 包独立安装，此文件在使用它的插件中保持一致。
const LIMIT = 64 * 1024;
const CHUNK_SIZE = Math.floor(LIMIT / 3);
const MARK = "\0tao-parts-v1:";
const encoder = new TextEncoder();

function split(value) {
  const parts = [];
  // 一个 UTF-16 码元最多占 3 个 UTF-8 字节，避免从代理对中间截断。
  for (let start = 0; start < value.length;) {
    let end = Math.min(start + CHUNK_SIZE, value.length);
    if (end < value.length && /[\ud800-\udbff]/.test(value[end - 1])) end--;
    parts.push(value.slice(start, end));
    start = end;
  }
  return parts;
}

export async function openDocument(storage, key) {
  const raw = await storage.get(key);
  let value = raw;
  let previous = [];
  if (raw?.startsWith(MARK)) {
    const { id, count, size } = JSON.parse(raw.slice(MARK.length));
    if (typeof id !== "string" || !Number.isSafeInteger(count) || count < 1 ||
        !Number.isSafeInteger(size) || size < 1 || count > Math.ceil(size / (CHUNK_SIZE - 1))) {
      throw new Error("存储索引损坏");
    }
    const parts = [];
    for (let i = 0; i < count; i++) {
      const name = `${key}:${id}:${i}`;
      const part = await storage.get(name);
      if (part == null) throw new Error("缺少存储分块");
      parts.push(part);
      previous.push(name);
    }
    value = parts.join("");
    if (value.length !== size) throw new Error("存储内容不完整");
  }

  async function save(next) {
    const names = [];
    if (next === null) {
      await storage.remove(key);
    } else if (!next.startsWith(MARK) && encoder.encode(next).byteLength <= LIMIT) {
      await storage.set(key, next);
    } else {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
      const parts = split(next);
      try {
        for (const part of parts) {
          const name = `${key}:${id}:${names.length}`;
          await storage.set(name, part);
          names.push(name);
        }
      } catch (err) {
        for (const name of names) await storage.remove(name).catch(() => {});
        throw err;
      }
      // 索引写入超时时结果未知，保留新分块，避免误删已生效的数据。
      await storage.set(key, MARK + JSON.stringify({ id, count: names.length, size: next.length }));
    }
    const stale = previous;
    previous = names;
    for (const name of stale) {
      // 清理旧版本失败不影响新版本。
      await storage.remove(name).catch(() => {});
    }
  }
  return { value, save };
}

// 首次修改立即发出写请求。写入中有新编辑时，串行补写最新快照。
export function createWriter(write, onError) {
  let dirty = false;
  let pending = null;
  async function drain() {
    while (dirty) {
      dirty = false;
      try {
        await write();
      } catch (err) {
        dirty = true;
        onError(err);
        return false;
      }
    }
    return true;
  }
  function flush() {
    if (!pending) {
      pending = drain().finally(() => { pending = null; });
    }
    return pending;
  }
  return {
    schedule() {
      dirty = true;
      return flush();
    },
    flush,
    busy: () => dirty || !!pending,
  };
}

export function flushOnEscape(writer, close) {
  document.addEventListener("keydown", async (event) => {
    if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || !writer.busy()) return;
    event.preventDefault();
    if (!event.repeat && await writer.flush()) await close().catch(() => {});
  });
}
