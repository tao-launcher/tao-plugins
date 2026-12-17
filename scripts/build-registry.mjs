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
    } else if (arg === "--out-dir" && argv[i + 1]?.trim()) {
      opts.outDir = argv[++i];
    } else {
      throw new Error(`无效的构建参数或缺少参数值：${arg}`);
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

const plugins = discoverAndValidateAll(pluginsRoot);

function resolveOutput(dir) {
  if (fs.existsSync(dir)) return fs.realpathSync(dir);
  return path.join(resolveOutput(path.dirname(dir)), path.basename(dir));
}

const outDir = resolveOutput(path.resolve(rootDir, options.outDir));
const inDir = (dir, file) => file === dir || file.startsWith(dir + path.sep);
if (outDir === path.parse(outDir).root || inDir(outDir, rootDir) ||
    ["plugins", "scripts", "tests", ".git", ".github"].some(name => inDir(path.join(rootDir, name), outDir))) {
  throw new Error("请使用独立的构建输出目录，不能写入项目源目录或上级目录");
}

fs.mkdirSync(outDir, { recursive: true });
for (const name of ["icons", "packages"]) {
  const entry = fs.lstatSync(path.join(outDir, name), { throwIfNoEntry: false });
  if (entry && !entry.isDirectory()) throw new Error(`输出路径不是普通目录：${name}`);
}
const registryPath = path.join(outDir, "registry.json");
const oldIndex = fs.lstatSync(registryPath, { throwIfNoEntry: false });
if (oldIndex) {
  if (!oldIndex.isFile()) throw new Error("registry.json 不是普通文件");
  const previous = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  if (previous.schemaVersion !== 1 || !Array.isArray(previous.plugins)) {
    throw new Error("拒绝覆盖已有的非插件索引文件");
  }
}

// 仅清理本次创建的临时目录。全部打包成功后逐个替换产物，最后发布索引。
const stage = fs.mkdtempSync(path.join(outDir, ".tao-build-"));
try {
  build(stage);
  for (const name of ["icons", "packages"]) {
    const target = path.join(outDir, name);
    fs.mkdirSync(target, { recursive: true });
    for (const file of fs.readdirSync(path.join(stage, name))) {
      fs.renameSync(path.join(stage, name, file), path.join(target, file));
    }
  }
  fs.renameSync(path.join(stage, "registry.json"), registryPath);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

function build(stage) {
  const packagesDir = path.join(stage, "packages");
  const iconsDir = path.join(stage, "icons");
  fs.mkdirSync(packagesDir);
  fs.mkdirSync(iconsDir);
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

  fs.writeFileSync(path.join(stage, "registry.json"), `${JSON.stringify(registry, null, 2)}\n`, "utf8");
}
console.log(`\n✓ 已生成索引：${path.relative(rootDir, registryPath)}（共 ${plugins.length} 个插件）`);
