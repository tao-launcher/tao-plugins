import { evaluatePadRows } from "./engine.js";

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.fill();
}

function resolveExportPalette(paperTheme, hostTheme) {
  if (paperTheme === "warm-paper") {
    return {
      bg: "#efeadd",
      card: "#f7f3e8",
      title: "#2c261e",
      expr: "#2c261e",
      note: "#756854",
      eq: "#948875",
      res: "#1c1710",
      footer: "#8d816f",
    };
  }
  if (
    paperTheme === "clean-light" ||
    (paperTheme === "tao-glass" && hostTheme === "light")
  ) {
    return {
      bg: "#f3f4f6",
      card: "#ffffff",
      title: "#111827",
      expr: "#1f2937",
      note: "#6b7280",
      eq: "#9ca3af",
      res: "#030712",
      footer: "#9ca3af",
    };
  }
  return {
    bg: "#212121",
    card: "#353535",
    title: "#f3f3f3",
    expr: "#f2f2f2",
    note: "#a8a8a8",
    eq: "#969696",
    res: "#ffffff",
    footer: "#767676",
  };
}

function truncateTextToWidth(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) {
    end--;
  }
  return `${text.slice(0, end)}…`;
}

/**
 * 将当前稿纸渲染为 2x Retina 高清 PNG DataURL
 */
export function renderPadToDataUrl(pad, paperTheme = "classic-dark", hostTheme = "dark") {
  const results = evaluatePadRows(pad.rows);
  const nonEmptyRows = pad.rows
    .map((r, idx) => ({ row: r, res: results[idx], num: idx + 1 }))
    .filter((item) => item.row.expr.trim() !== "" || item.row.note.trim() !== "");

  const items =
    nonEmptyRows.length > 0
      ? nonEmptyRows
      : [
          {
            row: { expr: "（空白稿纸）", note: "" },
            res: { status: "empty" },
            num: 1,
          },
        ];

  const palette = resolveExportPalette(paperTheme, hostTheme);
  const dpr = 2;
  const width = 560;
  const headerH = 58;
  const rowH = 90;
  const footerH = 42;
  const height = headerH + items.length * rowH + footerH;

  const canvas = document.createElement("canvas");
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = palette.title;
  ctx.font =
    '600 16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
  ctx.fillText(truncateTextToWidth(ctx, pad.title, width - 48), 24, 36);

  let y = headerH;
  for (const { row, res, num } of items) {
    ctx.fillStyle = palette.card;
    drawRoundedRect(ctx, 16, y, width - 32, rowH - 7, 8);

    ctx.fillStyle = palette.expr;
    ctx.font =
      '400 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", sans-serif';
    const exprText = truncateTextToWidth(ctx, row.expr, width - 64);
    ctx.fillText(exprText, 32, y + 32);

    const noteClean = (row.note || "").trim();
    if (noteClean) {
      ctx.fillStyle = palette.note;
      ctx.font =
        '500 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText(
        truncateTextToWidth(ctx, `# ${noteClean}`, 240),
        32,
        y + 66,
      );
    } else {
      ctx.fillStyle = palette.footer;
      ctx.font = "400 11px -apple-system, sans-serif";
      ctx.fillText(`#${num}`, 32, y + 66);
    }

    if (res.status === "ok") {
      ctx.textAlign = "right";
      ctx.fillStyle = palette.res;
      ctx.font =
        '500 25px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      const displayVal = truncateTextToWidth(ctx, res.formatted, 260);
      ctx.fillText(displayVal, width - 32, y + 67);
      const resW = ctx.measureText(displayVal).width;
      ctx.fillStyle = palette.eq;
      ctx.font = "600 22px -apple-system, sans-serif";
      ctx.fillText("=", width - 32 - resW - 10, y + 66);
      ctx.textAlign = "left";
    }

    y += rowH;
  }

  ctx.fillStyle = palette.footer;
  ctx.font =
    '400 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.fillText("Tao Launcher · 计算稿纸", 24, height - 15);

  return canvas.toDataURL("image/png");
}

/**
 * 构建可复制分享的纯文本计算清单（同时兼容再次粘贴回计算稿纸自动拆行还原）
 */
export function buildPlainTextSummary(pad) {
  const results = evaluatePadRows(pad.rows);
  const lines = [`【${pad.title}】`];
  pad.rows.forEach((row, idx) => {
    const expr = (row.expr || "").trim();
    const note = (row.note || "").trim();
    if (!expr && !note) return;
    const res = results[idx];
    const notePrefix = note ? `[${note}] ` : "";
    const eqSuffix = res.status === "ok" ? ` = ${res.formatted}` : "";
    lines.push(`${notePrefix}${expr}${eqSuffix}`);
  });
  return lines.join("\n");
}
