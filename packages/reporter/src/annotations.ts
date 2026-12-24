import { hidePrivate } from "./privacy.js";
import { PNG } from "pngjs";
import { join } from "node:path";
import { readFileSync, writeFileSync, lstatSync } from "node:fs";
import type { Row } from "./scan.js";

function write(dir: string, name: string, png: PNG) {
  writeFileSync(join(dir, name), PNG.sync.write(png), {
    flag: "wx",
    mode: 0o600,
  });
  return name;
}
type Rect = { x: number; y: number; w: number; h: number };
function draw(img: PNG, r: Rect, color: number[], fill = false) {
  const l = Math.max(0, Math.floor(r.x)),
    t = Math.max(0, Math.floor(r.y)),
    b = Math.min(img.height, Math.ceil(r.y + r.h)),
    right = Math.min(img.width, Math.ceil(r.x + r.w));
  for (let y = t; y < b; y++)
    for (let x = l; x < right; x++) {
      const edge = Math.min(x - l, right - 1 - x, y - t, b - 1 - y) < 2;
      if (!edge && !fill) continue;
      const i = (y * img.width + x) * 4;
      color.forEach(
        (v, j) =>
          (img.data[i + j] = edge ? v : Math.round((v + img.data[i + j]) / 2)),
      );
      img.data[i + 3] = 255;
    }
}
type Geometry = NonNullable<Row["geometry"]>;
type Font = { widths: number[]; bitmap: PNG };
const fonts = new WeakMap<import("playwright").Browser, Promise<Font>>();
// Rasterize printable ASCII once in a blank browser context. No screenshot,
// user text or session data ever enters the font renderer.
export function annotationFont(browser: import("playwright").Browser) {
  const cached = fonts.get(browser);
  if (cached) return cached;
  const font = (async () => {
    const page = await browser.newPage();
    try {
      const data = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 95 * 24;
        canvas.height = 24;
        const ctx = canvas.getContext("2d")!;
        ctx.font = "600 16px Arial, sans-serif";
        const widths = Array.from({ length: 95 }, (_, i) => {
          const ch = String.fromCharCode(i + 32);
          ctx.fillText(ch, i * 24 + 2, 17);
          return Math.ceil(ctx.measureText(ch).width);
        });
        return { widths, src: canvas.toDataURL().split(",")[1] };
      });
      return {
        widths: data.widths,
        bitmap: PNG.sync.read(Buffer.from(data.src, "base64")),
      };
    } finally {
      await page.close();
    }
  })();
  fonts.set(browser, font);
  font.catch(() => fonts.delete(browser));
  return font;
}
const glyph = (c: string) => (/^[ -~]$/.test(c) ? c.charCodeAt(0) - 32 : 0);
function measure(font: Font, s: string) {
  return [...s].reduce((w, c) => w + font.widths[glyph(c)], 0);
}
function text(
  img: PNG,
  font: Font,
  s: string,
  x: number,
  y: number,
  color: number[],
) {
  for (const c of s) {
    const i = glyph(c);
    for (let dy = 0; dy < 24; dy++)
      for (let dx = 0; dx < 24; dx++) {
        const a =
          font.bitmap.data[4 * (dy * font.bitmap.width + i * 24 + dx) + 3] /
          255;
        const px = x + dx - 2;
        if (
          !a ||
          px < 0 ||
          px >= img.width ||
          y + dy < 0 ||
          y + dy >= img.height
        )
          continue;
        const offset = 4 * ((y + dy) * img.width + px);
        for (let j = 0; j < 3; j++)
          img.data[offset + j] = Math.round(
            color[j] * a + img.data[offset + j] * (1 - a),
          );
      }
    x += font.widths[i];
  }
}
function badges(img: PNG, geometry: Geometry, font: Font) {
  const used: Rect[] = [];
  geometry.problems.forEach((p, i) => {
    const r = p.rect;
    if (
      !r ||
      r.x >= img.width ||
      r.y >= img.height ||
      r.x + r.w <= 0 ||
      r.y + r.h <= 0
    )
      return;
    const label = "#" + (i + 1);
    const w = measure(font, label) + 14,
      h = 24;
    const candidates = [
      r.y - h - 4,
      r.y + r.h + 4,
      r.y - 2 * h - 8,
      r.y + r.h + h + 8,
    ];
    const positions = candidates.flatMap((top) =>
      [r.x, r.x + r.w - w, r.x - w - 4, r.x + r.w + 4].map((left) => ({
        x: Math.max(0, Math.min(img.width - w, Math.round(left))),
        y: Math.round(top),
      })),
    );
    const position = positions.find(
      ({ x, y }) =>
        w <= img.width &&
        y >= 0 &&
        y + h <= img.height &&
        !used.some(
          (b) =>
            b.x < x + w + 4 &&
            x < b.x + b.w + 4 &&
            b.y < y + h + 4 &&
            y < b.y + b.h + 4,
        ) &&
        !geometry.problems.some(
          ({ rect: b }) =>
            b &&
            b.w * b.h < (img.width * img.height) / 8 &&
            b.x < x + w &&
            x < b.x + b.w &&
            b.y < y + h &&
            y < b.y + b.h,
        ),
    );
    if (!position) return;
    const { x, y } = position;
    used.push({ x, y, w, h });
    for (let dy = 0; dy < h; dy++)
      for (let dx = 0; dx < w; dx++)
        img.data.writeUInt32BE(
          p.receiver ? 0x98213aff : 0x10497aff,
          4 * ((y + dy) * img.width + x + dx),
        );
    text(img, font, label, x + 7, y, [255, 255, 255]);
  });
}
export function caption(img: PNG, g: Geometry, font: Font, only?: number) {
  const width = Math.max(320, img.width);
  const entries = g.problems
    .map((p, i) => ({ p, i }))
    .filter(({ i }) => only === undefined || only === i);

  const white = [237, 243, 255],
    blue = [125, 203, 255],
    red = [255, 151, 160],
    muted = [179, 196, 219];
  let y = img.height + 10;
  const lines: { s: string; x: number; y: number; color: number[] }[] = [];
  function add(value: string, color: number[], x = 16) {
    let s = "";
    // Control names come from page text.
    for (const word of hidePrivate(value).split(" ")) {
      if (s && measure(font, s + " " + word) > width - x - 16) {
        lines.push({ s, x, y, color });
        y += 24;
        s = "";
      }
      s += (s ? " " : "") + word;
    }
    lines.push({ s, x, y, color });
    y += 25;
  }
  add(
    entries.length
      ? "Blue control / Red blocker / Shaded overlap"
      : "No control findings in this view",
    muted,
  );
  if (only === undefined)
    add("Orange layout / Purple constraint / Green cleared", muted);
  const dividers: number[] = [];
  const shown = entries
    .sort(
      (a, b) =>
        Number(b.p.confidence === "high") - Number(a.p.confidence === "high") ||
        Number(!!b.p.rect) - Number(!!a.p.rect) ||
        Number(!!b.p.peer) - Number(!!a.p.peer),
    )
    .slice(0, 6);
  for (const { p, i } of shown) {
    dividers.push(y + 4);
    y += 11;
    const short = (s: string) => s.split(" (")[0];
    const title =
      "#" +
      (i + 1) +
      "  " +
      short(p.name) +
      (p.rowIndex === undefined ? "" : "  /  Row " + p.rowIndex) +
      (p.windowIndex === undefined ? "" : "  /  Window " + p.windowIndex);
    add(title + (p.confidence === "medium" ? " / Advisory" : ""), white);
    if (p.advisory) add(p.advisory, muted, 24);
    if (p.receiver)
      add(
        Math.round(p.geometricCoverage) +
          "% overlap with " +
          short(p.receiver) +
          "  /  " +
          Math.round(p.sampledInterception) +
          "% of sampled hits blocked",
        red,
        24,
      );
    if (!p.receiver || p.visiblePercent < 100)
      add(
        Math.round(p.visiblePercent) +
          "% visible  /  " +
          p.kind.replaceAll("-", " "),
        blue,
        24,
      );
  }
  if (shown.length < entries.length) {
    y += 6;
    add(entries.length - shown.length + " more in report", muted);
  }
  const out = new PNG({ width, height: y + 12 });
  out.data.fill(Buffer.from([12, 22, 39, 255]));
  PNG.bitblt(
    img,
    out,
    0,
    0,
    img.width,
    img.height,
    only === undefined ? 0 : Math.floor((width - img.width) / 2),
    0,
  );
  for (const top of dividers)
    for (let x = 16; x < width - 16; x++)
      out.data.writeUInt32BE(0x2a405aff, 4 * (top * width + x));
  for (const l of lines) text(out, font, l.s, l.x, l.y, l.color);
  return out;
}
export function windowMap(
  width: number,
  height: number,
  g: Geometry,
  font: Font,
) {
  const img = PNG.sync.read(
    controlMap(width, height, Object.values(g.positions)),
  );
  for (const p of g.problems) {
    if (p.blocker) draw(img, p.blocker, [232, 52, 76]);
    if (p.intersection) draw(img, p.intersection, [255, 80, 36], true);
  }
  badges(img, g, font);
  return PNG.sync.write(caption(img, g, font));
}
export function comparisonImage(before: PNG, current: PNG, font: Font) {
  const gutter = 12,
    header = 40;
  const out = new PNG({
    width: before.width + gutter + current.width,
    height: header + Math.max(before.height, current.height),
  });
  out.data.fill(Buffer.from([12, 22, 39, 255]));
  const offset = before.width + gutter;
  draw(
    out,
    { x: before.width, y: 0, w: gutter, h: out.height },
    [45, 65, 87],
    true,
  );
  text(out, font, "Baseline", 12, 8, [187, 205, 225]);
  text(out, font, "Current", offset + 12, 8, [125, 203, 255]);
  PNG.bitblt(before, out, 0, 0, before.width, before.height, 0, header);
  PNG.bitblt(current, out, 0, 0, current.width, current.height, offset, header);
  return out;
}
export function annotate(
  dir: string,
  row: Row,
  font: Font,
  prior: { id: string; rect?: Rect }[] = [],
) {
  if (!row.image) return;
  const img = PNG.sync.read(readFileSync(join(dir, row.image)));
  const hits = row.geometry?.problems.filter((p) => p.rect) ?? [];
  const crops: string[] = [];
  for (const f of row.findings?.slice(0, 5) ?? [])
    if (f.rect) draw(img, f.rect, [255, 152, 32]);
  for (const p of hits) {
    if (p.constraint) draw(img, p.constraint, [172, 88, 255]);
    draw(img, p.rect!, [35, 130, 255]);
    if (p.blocker) draw(img, p.blocker, [232, 52, 76]);
    if (p.intersection) draw(img, p.intersection, [255, 80, 36], true);
  }
  if (row.geometry) badges(img, row.geometry, font);
  for (const [i, p] of hits.slice(0, 8).entries()) {
    const r = p.rect!,
      x = Math.max(0, Math.min(img.width - 160, Math.floor(r.x) - 64)),
      y = Math.max(0, Math.min(img.height - 100, Math.floor(r.y) - 48));
    const w = Math.min(img.width - x, Math.ceil(r.w) + 128),
      h = Math.min(img.height - y, Math.ceil(r.h) + 96);
    const crop = new PNG({ width: w, height: h });
    PNG.bitblt(img, crop, x, y, w, h, 0, 0);
    crops.push(
      write(
        dir,
        row.name + "-issue-" + (i + 1) + "-closeup.png",
        caption(crop, row.geometry!, font, row.geometry!.problems.indexOf(p)),
      ),
    );
  }
  for (const key of row.changes?.cleared ?? []) {
    const position =
      row.geometry?.positions[key.slice(0, key.lastIndexOf(" "))];
    if (position) draw(img, position, [31, 202, 118]);
  }
  row.crops = crops;
  const described = row.geometry ? caption(img, row.geometry, font) : img;
  row.annotated = write(dir, row.name + "-annotated.png", described);
  if (!row.priorImage) return;
  const annotated = join(
    dir,
    row.priorImage.replace(/\.png$/, "-annotated.png"),
  );
  const path = lstatSync(annotated, { throwIfNoEntry: false })?.isFile()
    ? annotated
    : join(dir, row.priorImage);
  try {
    if (!lstatSync(path).isFile()) return;
    const bytes = readFileSync(path);
    if (
      bytes.readUInt32BE(16) < img.width ||
      bytes.readUInt32BE(16) > Math.max(img.width, 320) ||
      bytes.readUInt32BE(20) < img.height ||
      bytes.readUInt32BE(20) > img.height + 2048
    )
      return;
    const before = PNG.sync.read(bytes);
    const combined = comparisonImage(before, described, font);
    row.pair = write(dir, row.name + "-comparison.png", combined);
    row.pairedCrops = [];
    // Center each view independently so reflow cannot move a repaired target out of the crop.
    for (const { id, rect } of prior) {
      const current = row.geometry?.positions[id];
      if (!rect || !current) continue;
      const width = Math.min(
        img.width,
        600,
        Math.ceil(Math.max(rect.w, current.w)) + 128,
      );
      const height = Math.min(
        img.height,
        360,
        Math.ceil(Math.max(rect.h, current.h)) + 96,
      );

      function copy(source: PNG, r: Rect) {
        const x = Math.max(
          0,
          Math.min(img.width - width, Math.round(r.x + (r.w - width) / 2)),
        );
        const y = Math.max(
          0,
          Math.min(img.height - height, Math.round(r.y + (r.h - height) / 2)),
        );
        const crop = new PNG({ width, height });
        PNG.bitblt(source, crop, x, y, width, height, 0, 0);
        return crop;
      }
      const pair = comparisonImage(
        copy(before, rect),
        copy(img, current),
        font,
      );
      row.pairedCrops.push(
        write(
          dir,
          row.name + "-comparison-" + row.pairedCrops.length + ".png",
          pair,
        ),
      );
      if (row.pairedCrops.length === 8) break;
    }
  } catch {
    row.comparison += " · prior image unavailable";
  }
}

// Render outlines from numeric geometry only. No screenshot pixels or page text.
export function controlMap(width: number, height: number, rects: Rect[]) {
  const img = new PNG({ width, height });
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = 15;
    img.data[i + 1] = 26;
    img.data[i + 2] = 43;
    img.data[i + 3] = 255;
  }
  for (const rect of rects) draw(img, rect, [65, 173, 241], true);
  return PNG.sync.write(img);
}
