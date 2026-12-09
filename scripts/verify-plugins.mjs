import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverAndValidateAll } from "./lib/manifest.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginsRoot = path.join(rootDir, "plugins");

try {
  const plugins = discoverAndValidateAll(pluginsRoot);
  if (plugins.length === 0) {
    throw new Error("plugins/ 目录下未发现任何插件");
  }

  for (const plugin of plugins) {
    console.log(
      `✓ ${plugin.manifest.id}@${plugin.manifest.version} (${plugin.manifest.name}) — ${plugin.files.length} 个文件, ${plugin.totalUncompressedBytes} B`,
    );
  }
  console.log(`\n共校验通过 ${plugins.length} 个插件。`);
} catch (error) {
  console.error(
    `✗ 插件校验失败：\n${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
