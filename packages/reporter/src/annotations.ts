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
// Five rows of three bits per glyph. Numeric badges never copy application labels.
const glyphs: Record<string, number[]> = {
  "0": [7, 5, 5, 5, 7],
  "1": [2, 6, 2, 2, 7],
  "2": [7, 1, 7, 4, 7],
  "3": [7, 1, 7, 1, 7],
  "4": [5, 5, 7, 1, 1],
  "5": [7, 4, 7, 1, 7],
  "6": [7, 4, 7, 5, 7],
  "7": [7, 1, 2, 2, 2],
  "8": [7, 5, 7, 5, 7],
  "9": [7, 5, 7, 1, 7],
  "%": [5, 1, 2, 4, 5],
  "#": [5, 7, 5, 7, 5],
  " ": [0, 0, 0, 0, 0],
};
type Geometry = NonNullable<Row["geometry"]>;
function badges(img: PNG, geometry: Geometry) {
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
    const text =
      "#" +
      (i + 1) +
      " " +
      Math.round(p.receiver ? p.geometricCoverage : p.visiblePercent) +
      "%";
    const w = 8 * text.length + 6,
      h = 16;
    const x = Math.max(0, Math.min(img.width - w, Math.round(r.x)));
    const y = [r.y - h - 2, r.y + r.h + 2, r.y, r.y - h * 2 - 2]
      .map((v) => Math.round(v))
      .find(
        (v) =>
          v >= 0 &&
          v + h <= img.height &&
          !used.some(
            (b) => b.x < x + w && x < b.x + b.w && b.y < v + h && v < b.y + b.h,
          ),
      );
    if (y === undefined) return;
    used.push({ x, y, w, h });
    for (let dy = 0; dy < h; dy++)
      for (let dx = 0; dx < w; dx++) {
        const px = dx - 4,
          py = dy - 3;
        const lit =
          px >= 0 &&
          py >= 0 &&
          py < 10 &&
          px < text.length * 8 &&
          glyphs[text[Math.floor(px / 8)]][Math.floor(py / 2)] &
            (4 >> Math.floor((px % 8) / 2));
        const offset = ((dy + y) * img.width + x + dx) * 4;
        img.data.writeUInt32BE(
          lit ? 0xffffffff : p.receiver ? 0x98213aff : 0x10497aff,
          offset,
        );
      }
  });
}
export function windowMap(width: number, height: number, g: Geometry) {
  const img = PNG.sync.read(
    controlMap(width, height, Object.values(g.positions)),
  );
  for (const p of g.problems) {
    if (p.blocker) draw(img, p.blocker, [232, 52, 76]);
    if (p.intersection) draw(img, p.intersection, [255, 80, 36], true);
  }
  badges(img, g);
  return PNG.sync.write(img);
}
export function annotate(
  dir: string,
  row: Row,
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
  if (row.geometry) badges(img, row.geometry);
  for (const [i, p] of hits.slice(0, 8).entries()) {
    const r = p.rect!,
      x = Math.max(0, Math.min(img.width - 160, Math.floor(r.x) - 64)),
      y = Math.max(0, Math.min(img.height - 100, Math.floor(r.y) - 48));
    const w = Math.min(img.width - x, Math.ceil(r.w) + 128),
      h = Math.min(img.height - y, Math.ceil(r.h) + 96);
    const crop = new PNG({ width: w, height: h });
    PNG.bitblt(img, crop, x, y, w, h, 0, 0);
    crops.push(
      write(dir, row.name + "-issue-" + (i + 1) + "-closeup.png", crop),
    );
  }
  for (const key of row.changes?.cleared ?? []) {
    const position =
      row.geometry?.positions[key.slice(0, key.lastIndexOf(" "))];
    if (position) draw(img, position, [31, 202, 118]);
  }
  row.crops = crops;
  row.annotated = write(dir, row.name + "-annotated.png", img);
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
      bytes.readUInt32BE(16) !== img.width ||
      bytes.readUInt32BE(20) !== img.height
    )
      return;
    const before = PNG.sync.read(bytes);
    const combined = new PNG({ width: img.width * 2, height: img.height });
    PNG.bitblt(before, combined, 0, 0, img.width, img.height, 0, 0);
    PNG.bitblt(img, combined, 0, 0, img.width, img.height, img.width, 0);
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
      const pair = new PNG({ width: width * 2, height });
      function copy(source: PNG, r: Rect, offset: number) {
        const x = Math.max(
          0,
          Math.min(source.width - width, Math.round(r.x + (r.w - width) / 2)),
        );
        const y = Math.max(
          0,
          Math.min(
            source.height - height,
            Math.round(r.y + (r.h - height) / 2),
          ),
        );
        PNG.bitblt(source, pair, x, y, width, height, offset, 0);
      }
      copy(before, rect, 0);
      copy(img, current, width);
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
