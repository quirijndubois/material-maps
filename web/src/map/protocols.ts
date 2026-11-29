import { addProtocol } from "maplibre-gl";
import { Loading } from "../loading";
import { contourTile } from "./contours";

/**
 * How an overlay's tiles are asked for: through the app, so it can count what's loading for the
 * indicator on the map, and change some pictures on the way:
 * - `clouds`: the infrared satellite pictures are grey all over, warm ground dark and cold cloud
 *   tops bright; the ground becomes see-through and the clouds white, to go over the map.
 * - `aerial`: aerial photos of the Netherlands are white beyond the border, which becomes
 *   see-through so the satellite photos underneath show there.
 */
export function tracked(label: string, url: string, transform: "raw" | "clouds" | "aerial" = "raw"): string {
  return `mm://${transform}/${encodeURIComponent(label)}/${url}`;
}

let installed = false;

export function installProtocols() {
  if (installed) return;
  installed = true;
  addProtocol("mm", async (params, abort) => {
    const match = /^mm:\/\/([a-z]+)\/([^/]*)\/(.*)$/s.exec(params.url);
    if (!match) throw new Error(`Bad tile URL ${params.url}`);
    const [, transform, label, url] = match;
    const name = decodeURIComponent(label);
    Loading.start(name);
    try {
      const response = await fetch(url, { signal: abort.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = await response.arrayBuffer();
      if (transform === "clouds") return { data: await clouds(bytes) };
      if (transform === "aerial") return { data: (await clearBeyondBorder(bytes)) ?? bytes };
      return { data: bytes };
    } finally {
      Loading.finish(name);
    }
  });
  // Contour lines, traced in the browser from elevation tiles (see contours.ts).
  addProtocol("contours", async (params, abort) => {
    const match = /contours:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!match) throw new Error(`Bad tile URL ${params.url}`);
    Loading.start("Contour lines");
    try {
      return { data: await contourTile(+match[1], +match[2], +match[3], abort.signal) };
    } finally {
      Loading.finish("Contour lines");
    }
  });
}

async function pixels(bytes: ArrayBuffer) {
  const bitmap = await createImageBitmap(new Blob([bytes]));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { canvas, ctx, image: ctx.getImageData(0, 0, canvas.width, canvas.height) };
}

async function clouds(bytes: ArrayBuffer): Promise<ImageBitmap> {
  const { canvas, ctx, image } = await pixels(bytes);
  const p = image.data;
  for (let k = 0; k < p.length; k += 4) {
    if (p[k + 3] === 0) continue;
    const brightness = (p[k] + p[k + 1] + p[k + 2]) / 3;
    // Ground is darker than about 90, the highest cloud tops about 190.
    p[k] = p[k + 1] = p[k + 2] = 255;
    p[k + 3] = Math.min(Math.max(((brightness - 90) * 255) / 90, 0), 230);
  }
  ctx.putImageData(image, 0, 0);
  return canvas.transferToImageBitmap();
}

/**
 * Beyond the border the photos are pure white, which always runs to the tile's edge, so it's
 * filled from pure white edge pixels through near-white ones (the JPEG blurs its border). A
 * bright roof that happens to touch the edge is left alone unless it's a sizable part of it.
 */
async function clearBeyondBorder(bytes: ArrayBuffer): Promise<ImageBitmap | null> {
  const { canvas, ctx, image } = await pixels(bytes);
  const { width: w, height: h } = canvas;
  const p = image.data;
  const white = (k: number) => p[k * 4] === 255 && p[k * 4 + 1] === 255 && p[k * 4 + 2] === 255;
  const nearWhite = (k: number) => Math.min(p[k * 4], p[k * 4 + 1], p[k * 4 + 2]) >= 240;
  const cleared = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0;
  const seed = (k: number) => {
    if (!cleared[k] && white(k)) {
      cleared[k] = 1;
      stack[top++] = k;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  if (top === 0) return null;
  let count = 0;
  while (top > 0) {
    const k = stack[--top];
    count++;
    const x = k % w;
    const y = (k - x) / w;
    for (const n of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1]) {
      if (n >= 0 && !cleared[n] && nearWhite(n)) {
        cleared[n] = 1;
        stack[top++] = n;
      }
    }
  }
  if (count < (w * h) / 100) return null;
  for (let k = 0; k < cleared.length; k++) if (cleared[k]) p[k * 4 + 3] = 0;
  ctx.putImageData(image, 0, 0);
  return canvas.transferToImageBitmap();
}
