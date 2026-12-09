import fs from "node:fs";
import path from "node:path";

export const MAX_SINGLE_ASSET_BYTES = 20 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
export const MAX_FILE_COUNT = 5_000;

export const ALLOWED_ASSET_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ico",
  ".woff2",
]);

export const ALLOWED_ICON_EXTENSIONS = new Set([
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ico",
]);

export const ALLOWED_PERMISSIONS = new Set([
  "storage",
  "clipboard",
  "clipboard.read",
  "clipboard.write",
  "openExternal",
  "network",
]);

const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const SEMVER_RE =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const DOMAIN_RE =
  /^(\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function isInsideDir(rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function collectPluginFiles(pluginDir, currentDir = pluginDir, out = []) {
  const entries = fs
    .readdirSync(currentDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (entry.name === ".DS_Store") continue;
    const fullPath = path.join(currentDir, entry.name);
    const stat = fs.lstatSync(fullPath);

    if (stat.isSymbolicLink()) {
      throw new Error(`禁止包含符号链接：${path.relative(pluginDir, fullPath)}`);
    }

    if (stat.isDirectory()) {
      collectPluginFiles(pluginDir, fullPath, out);
      continue;
    }

    if (!stat.isFile()) {
      throw new Error(`不支持的特殊文件：${path.relative(pluginDir, fullPath)}`);
    }

    const relPath = path.relative(pluginDir, fullPath).split(path.sep).join("/");
    const ext = path.extname(entry.name).toLowerCase();
    if (!ALLOWED_ASSET_EXTENSIONS.has(ext)) {
      throw new Error(`不允许的资源扩展名：${relPath}`);
    }
    if (stat.size > MAX_SINGLE_ASSET_BYTES) {
      throw new Error(`单文件超过 20MB 上限：${relPath}`);
    }

    out.push({ relPath, fullPath, size: stat.size });
  }

  return out;
}

export function loadAndValidatePlugin(pluginDir) {
  const slug = path.basename(pluginDir);
  const manifestPath = path.join(pluginDir, "plugin.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`[${slug}] 缺少 plugin.json`);
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(
      `[${slug}] plugin.json 解析失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const errors = [];

  if (manifest.manifestVersion !== 1) {
    errors.push("manifestVersion 必须为 1");
  }
  if (manifest.apiVersion !== 1) {
    errors.push("apiVersion 必须为 1");
  }
  if (typeof manifest.id !== "string" || !ID_RE.test(manifest.id)) {
    errors.push("id 格式无效（仅允许 1–128 位字母、数字与 .-_）");
  }
  if (
    typeof manifest.name !== "string" ||
    manifest.name.trim().length === 0 ||
    manifest.name.length > 60
  ) {
    errors.push("name 不能为空且不超过 60 字符");
  }
  if (typeof manifest.version !== "string" || !SEMVER_RE.test(manifest.version)) {
    errors.push("version 必须符合 SemVer 规范（如 1.0.0）");
  }
  if (
    manifest.description !== undefined &&
    (typeof manifest.description !== "string" || manifest.description.length > 200)
  ) {
    errors.push("description 须为字符串且不超过 200 字符");
  }
  if (manifest.devUrl !== undefined) {
    errors.push("发布插件的 plugin.json 中禁止保留 devUrl 字段");
  }

  if (typeof manifest.entry !== "string" || !manifest.entry.trim()) {
    errors.push("entry 不能为空");
  } else {
    const resolvedEntry = path.resolve(pluginDir, manifest.entry);
    if (!isInsideDir(pluginDir, resolvedEntry) || !fs.existsSync(resolvedEntry)) {
      errors.push(`entry 文件不存在或越界：${manifest.entry}`);
    } else if (path.extname(resolvedEntry).toLowerCase() !== ".html") {
      errors.push(`entry 必须为 .html 文件：${manifest.entry}`);
    }
  }

  let iconRelPath = null;
  if (manifest.icon !== undefined && manifest.icon !== null) {
    if (typeof manifest.icon !== "string" || !manifest.icon.trim()) {
      errors.push("icon 必须为相对路径字符串");
    } else {
      const resolvedIcon = path.resolve(pluginDir, manifest.icon);
      const iconExt = path.extname(resolvedIcon).toLowerCase();
      if (!isInsideDir(pluginDir, resolvedIcon) || !fs.existsSync(resolvedIcon)) {
        errors.push(`icon 文件不存在或越界：${manifest.icon}`);
      } else if (!ALLOWED_ICON_EXTENSIONS.has(iconExt)) {
        errors.push(`不支持的 icon 扩展名：${manifest.icon}`);
      } else {
        iconRelPath = path
          .relative(pluginDir, resolvedIcon)
          .split(path.sep)
          .join("/");
      }
    }
  }

  if (manifest.keywords !== undefined) {
    if (
      !Array.isArray(manifest.keywords) ||
      manifest.keywords.length > 20 ||
      manifest.keywords.some(
        (kw) => typeof kw !== "string" || kw.trim().length === 0 || kw.length > 32,
      )
    ) {
      errors.push("keywords 须为不超过 20 项的非空字符串数组（每项 <= 32 字符）");
    }
  }

  const permissions = Array.isArray(manifest.permissions)
    ? manifest.permissions
    : [];
  for (const cap of permissions) {
    if (typeof cap !== "string" || !ALLOWED_PERMISSIONS.has(cap)) {
      errors.push(`未知权限声明：${String(cap)}`);
    }
  }

  const networkAllow = Array.isArray(manifest.networkAllow)
    ? manifest.networkAllow
    : [];
  for (const domain of networkAllow) {
    if (typeof domain !== "string" || !DOMAIN_RE.test(domain.trim())) {
      errors.push(`无效的 networkAllow 域名：${String(domain)}`);
    }
  }
  if (permissions.includes("network") && networkAllow.length === 0) {
    errors.push("声明 network 权限时必须配置非空 networkAllow 域名白名单");
  }

  if (manifest.ui?.height !== undefined) {
    const h = manifest.ui.height;
    if (typeof h !== "number" || !Number.isFinite(h) || h < 320 || h > 640) {
      errors.push("ui.height 必须在 320–640 之间");
    }
  }

  if (errors.length > 0) {
    throw new Error(`[${slug}] 清单校验失败：\n  - ${errors.join("\n  - ")}`);
  }

  const files = collectPluginFiles(pluginDir);
  if (files.length > MAX_FILE_COUNT) {
    throw new Error(`[${slug}] 文件数超过上限 ${MAX_FILE_COUNT}`);
  }
  const totalUncompressedBytes = files.reduce((sum, f) => sum + f.size, 0);
  if (totalUncompressedBytes > MAX_UNCOMPRESSED_BYTES) {
    throw new Error(`[${slug}] 解压总大小超过 200MB 上限`);
  }

  return {
    slug,
    dir: pluginDir,
    manifest,
    iconRelPath,
    files,
    totalUncompressedBytes,
  };
}

export function discoverAndValidateAll(pluginsRoot) {
  if (!fs.existsSync(pluginsRoot)) {
    throw new Error(`插件根目录不存在：${pluginsRoot}`);
  }

  const dirs = fs
    .readdirSync(pluginsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => path.join(pluginsRoot, entry.name))
    .sort((a, b) => a.localeCompare(b));

  const seenIds = new Map();
  const plugins = [];

  for (const dir of dirs) {
    const validated = loadAndValidatePlugin(dir);
    if (seenIds.has(validated.manifest.id)) {
      throw new Error(
        `重复的插件 ID "${validated.manifest.id}"：${seenIds.get(validated.manifest.id)} 与 ${validated.slug}`,
      );
    }
    seenIds.set(validated.manifest.id, validated.slug);
    plugins.push(validated);
  }

  plugins.sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
  return plugins;
}
