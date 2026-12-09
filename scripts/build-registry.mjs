import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_ARCHIVE_BYTES,
  discoverAndValidateAll,
} from "./lib/manifest.mjs";
import { createDeterministicZip } from "./lib/zip.mjs";

function parseArgs(argv) {
  const opts = {
    baseUrl: "http://127.0.0.1:8787",
    packagesBaseUrl: "",
    iconsBaseUrl: "",
    outDir: "dist",
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base-url" && argv[i + 1]) {
      opts.baseUrl = argv[++i];
    } else if (arg === "--packages-base-url" && argv[i + 1]) {
      opts.packagesBaseUrl = argv[++i];
    } else if (arg === "--icons-base-url" && argv[i + 1]) {
      opts.iconsBaseUrl = argv[++i];
    } else if (arg === "--out-dir" && argv[i + 1]) {
      opts.outDir = argv[++i];
    }
  }

  const trimSlash = (url) => url.replace(/\/+$/, "");
  const base = trimSlash(opts.baseUrl);
  return {
    packagesBaseUrl: trimSlash(opts.packagesBaseUrl || `${base}/packages`),
    iconsBaseUrl: trimSlash(opts.iconsBaseUrl || `${base}/icons`),
    outDir: opts.outDir,
  };
}

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginsRoot = path.join(rootDir, "plugins");
const options = parseArgs(process.argv.slice(2));

const outDir = path.resolve(rootDir, options.outDir);
const packagesDir = path.join(outDir, "packages");
const iconsDir = path.join(outDir, "icons");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(packagesDir, { recursive: true });
fs.mkdirSync(iconsDir, { recursive: true });

const plugins = discoverAndValidateAll(pluginsRoot);
const registryEntries = [];

for (const plugin of plugins) {
  const { manifest, files, iconRelPath } = plugin;
  const zipEntries = files.map((file) => ({
    name: file.relPath,
    data: fs.readFileSync(file.fullPath),
  }));

  const archiveBuf = createDeterministicZip(zipEntries);
  if (archiveBuf.length > MAX_ARCHIVE_BYTES) {
    throw new Error(
      `[${manifest.id}] 打包后的 .tao 文件超过 50MB 上限（${archiveBuf.length} B）`,
    );
  }

  const archiveFilename = `${manifest.id}-${manifest.version}.tao`;
  const archivePath = path.join(packagesDir, archiveFilename);
  fs.writeFileSync(archivePath, archiveBuf);

  const sha256 = crypto.createHash("sha256").update(archiveBuf).digest("hex");

  let iconUrl = null;
  if (iconRelPath) {
    const iconExt = path.extname(iconRelPath).toLowerCase();
    const iconFilename = `${manifest.id}${iconExt}`;
    fs.copyFileSync(
      path.join(plugin.dir, iconRelPath),
      path.join(iconsDir, iconFilename),
    );
    iconUrl = `${options.iconsBaseUrl}/${iconFilename}`;
  }

  registryEntries.push({
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    apiVersion: manifest.apiVersion,
    minHostVersion: manifest.minHostVersion ?? "0.2.0",
    description: manifest.description ?? "",
    author: manifest.author ?? "",
    category: manifest.category ?? "工具",
    homepage: manifest.homepage ?? null,
    keywords: Array.isArray(manifest.keywords) ? manifest.keywords : [],
    permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
    permissionReasons: manifest.permissionReasons ?? {},
    networkAllow: Array.isArray(manifest.networkAllow)
      ? manifest.networkAllow
      : [],
    iconUrl,
    downloadUrl: `${options.packagesBaseUrl}/${archiveFilename}`,
    sha256,
    sizeBytes: archiveBuf.length,
  });

  console.log(
    `📦 ${archiveFilename} (${archiveBuf.length} B) sha256=${sha256.slice(0, 12)}…`,
  );
}

const registry = {
  schemaVersion: 1,
  updatedAt: new Date().toISOString(),
  plugins: registryEntries,
};

const registryPath = path.join(outDir, "registry.json");
fs.writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
console.log(`\n✓ 已生成索引：${path.relative(rootDir, registryPath)}（共 ${registryEntries.length} 个插件）`);
