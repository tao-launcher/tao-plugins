import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(rootDir, "dist");
const port = Number(process.env.PORT || 8787);

const MIME_MAP = {
  ".json": "application/json; charset=utf-8",
  ".tao": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

if (!fs.existsSync(path.join(distDir, "registry.json"))) {
  console.error("dist/registry.json 不存在，请先运行 `npm run build`。");
  process.exit(1);
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }

  const reqPath = new URL(req.url || "/", `http://127.0.0.1:${port}`).pathname;
  const cleanRel = reqPath === "/" ? "registry.json" : reqPath.replace(/^\/+/, "");
  const fullPath = path.resolve(distDir, cleanRel);
  const rel = path.relative(distDir, fullPath);

  if (rel.startsWith("..") || path.isAbsolute(rel) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.writeHead(404, { "Access-Control-Allow-Origin": "*" }).end("Not Found");
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_MAP[ext] || "application/octet-stream",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });

  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Tao 插件本地测试源已启动：http://127.0.0.1:${port}/registry.json`);
});
