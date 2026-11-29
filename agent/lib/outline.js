import { touchOutline } from './outline-cache.js';
// Canny 风格管线：灰度 -> 可分离高斯 -> Sobel -> 非极大值 -> 滞后 -> 连通块。
export function blurRGBA(rgba, w, h) {
  const n = w * h, gray = new Float32Array(n), temp = new Float32Array(n), out = new Float32Array(n);
  for (let i = 0; i < n; i++) gray[i] = (rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114) * rgba[i * 4 + 3] / 255;
  const kernel = [1, 4, 6, 4, 1];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -2; k <= 2; k++) sum += gray[y * w + Math.max(0, Math.min(w - 1, x + k))] * kernel[k + 2];
    temp[y * w + x] = sum / 16;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -2; k <= 2; k++) sum += temp[Math.max(0, Math.min(h - 1, y + k)) * w + x] * kernel[k + 2];
    out[y * w + x] = sum / 16;
  }
  return out;
}

export function sobel(gray, w, h) {
  const magnitude = new Float32Array(w * h), direction = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = -gray[i - w - 1] + gray[i - w + 1] - 2 * gray[i - 1] + 2 * gray[i + 1] - gray[i + w - 1] + gray[i + w + 1];
    const gy = -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] + gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
    magnitude[i] = Math.sqrt(gx * gx + gy * gy);
    const ax = Math.abs(gx), ay = Math.abs(gy);
    direction[i] = ay <= ax * 0.41421356 ? 0 : (ay >= ax * 2.41421356 ? 2 : (gx * gy >= 0 ? 1 : 3));
  }
  const thin = new Float32Array(w * h), offsets = [1, w + 1, w, w - 1];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, offset = offsets[direction[i]], m = magnitude[i];
    if (m > 0.0001 && m >= magnitude[i - offset] && m > magnitude[i + offset]) thin[i] = m;
  }
  return thin;
}

export function hysteresis(thin, w, h, high, low, minSize) {
  const n = w * h, mask = new Uint8Array(n), queue = new Int32Array(n);
  let tail = 0;
  for (let i = 0; i < n; i++) if (thin[i] > 0 && thin[i] >= high) { mask[i] = 1; queue[tail++] = i; }
  for (let head = 0; head < tail; head++) {
    const p = queue[head], y = Math.floor(p / w), x = p % w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
      const q = p + dy * w + dx;
      if (!mask[q] && thin[q] > 0 && thin[q] >= low) { mask[q] = 1; queue[tail++] = q; }
    }
  }
  const visited = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!mask[i] || visited[i]) continue;
    tail = 1; queue[0] = i; visited[i] = 1;
    for (let head = 0; head < tail; head++) {
      const p = queue[head], y = Math.floor(p / w), x = p % w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
        const q = p + dy * w + dx;
        if (mask[q] && !visited[q]) { visited[q] = 1; queue[tail++] = q; }
      }
    }
    if (tail < minSize) for (let j = 0; j < tail; j++) mask[queue[j]] = 0;
  }
  return mask;
}

export function adaptiveEdges(thin, w, h, minSize) {
  const values = [];
  for (let i = 0; i < thin.length; i++) if (thin[i] > 0) values.push(thin[i]);
  if (!values.length) return new Uint8Array(w * h);
  values.sort((a, b) => a - b);
  let best = null, bestDelta = Infinity, lower = 0, upper = 1, quantile = 0;
  // 先检查边缘最多的最低分位数，再二分；稀疏图像不人为补边。
  for (let k = 0; k < 8; k++) {
    const high = values[Math.floor((values.length - 1) * quantile)];
    const mask = hysteresis(thin, w, h, high, high * 0.4, minSize || 10);
    let count = 0; for (let i = 0; i < mask.length; i++) count += mask[i];
    const ratio = count / mask.length, delta = Math.abs(ratio - 0.065);
    if (delta < bestDelta) { bestDelta = delta; best = mask; }
    if (ratio >= 0.055 && ratio <= 0.075) return mask;
    if (k === 0 && ratio < 0.055) return mask;
    if (ratio > 0.065) lower = quantile;
    else upper = quantile;
    quantile = (lower + upper) / 2;
  }
  return best;
}

export function encodeRuns(mask, w, h) {
  const runs = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w;) {
    if (!mask[y * w + x]) { x++; continue; }
    const start = x; while (x < w && mask[y * w + x]) x++;
    runs.push(y, start, x - start);
  }
  return { w, h, runs };
}
export function validOutline(o) {
  if (!o || !Number.isInteger(o.w) || !Number.isInteger(o.h) || o.w < 1 || o.h < 1 || o.w > 480 || o.h > 352 || !Array.isArray(o.runs) || o.runs.length % 3) return false;
  let previousY = -1, previousEnd = -1;
  for (let i = 0; i < o.runs.length; i += 3) {
    const y = o.runs[i], x = o.runs[i + 1], len = o.runs[i + 2];
    if (![y, x, len].every(Number.isInteger) || y < 0 || y >= o.h || x < 0 || len < 1 || x + len > o.w || y < previousY || (y === previousY && x < previousEnd)) return false;
    previousY = y; previousEnd = x + len;
  }
  return true;
}
export function decodeRuns(o) {
  if (!validOutline(o)) throw new Error('轮廓游程格式无效');
  const mask = new Uint8Array(o.w * o.h);
  for (let i = 0; i < o.runs.length; i += 3) mask.fill(1, o.runs[i] * o.w + o.runs[i + 1], o.runs[i] * o.w + o.runs[i + 1] + o.runs[i + 2]);
  return mask;
}
export async function outlineFromRGBA(rgba, w, h, options) {
  options = options || {};
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 480 || h > 352 || !rgba || rgba.length !== w * h * 4) throw new Error('图像像素或尺寸无效');
  const pause = options.pause || (() => new Promise(resolve => setTimeout(resolve, 0)));
  const gray = blurRGBA(rgba, w, h); await pause();
  const thin = sobel(gray, w, h); await pause();
  const edges = adaptiveEdges(thin, w, h, options.minSize); await pause();
  return encodeRuns(edges, w, h);
}
export function flush(ctx) {
  if (typeof ctx.flush === 'function') ctx.flush();
  else if (typeof ctx.draw === 'function') ctx.draw();
}
export function drawOutline(ctx, outline) {
  if (!validOutline(outline)) throw new Error('轮廓格式无效');
  ctx.clearRect(0, 0, 480, 352);
  ctx.fillStyle = '#40ff5e';
  const scale = Math.min(448 / outline.w, 252 / outline.h);
  const left = (480 - outline.w * scale) / 2, top = (284 - outline.h * scale) / 2;
  for (let i = 0; i < outline.runs.length; i += 3) ctx.fillRect(left + outline.runs[i + 1] * scale, top + outline.runs[i] * scale, outline.runs[i + 2] * scale, Math.max(1, scale));
  flush(ctx);
}

export async function loadOutline(spot, options) {
  if (validOutline(spot.outline)) return spot.outline;
  const key = 'seichi.outline.v3.' + spot.id;
  const cached = options.store.get(key, null);
  if (cached && cached.image === spot.image && validOutline(cached.outline)) { touchOutline(options.store, key); console.log('轮廓路径：本地缓存'); return cached.outline; }
  const bitmapAPI = options.createImageBitmap || (typeof createImageBitmap === 'function' ? createImageBitmap : null);
  if (!bitmapAPI) throw new Error('当前环境缺少图像解码能力，请用电脑预制点位包');
  const blob = await options.network.request(spot.image, {}, 'blob', 20000);
  let bitmap;
  try {
    bitmap = await bitmapAPI(blob);
    if (!bitmap.width || !bitmap.height) throw new Error('截图解码尺寸无效');
    const ratio = Math.min(360 / bitmap.width, 352 / bitmap.height, 1);
    const w = Math.max(1, Math.round(bitmap.width * ratio)), h = Math.max(1, Math.round(bitmap.height * ratio));
    const CanvasAPI = options.Canvas === undefined ? (typeof Canvas === 'function' ? Canvas : null) : options.Canvas;
    let ctx = null;
    if (CanvasAPI) {
      try { ctx = new CanvasAPI(w, h).getContext('2d'); console.log('轮廓路径：离屏 Canvas'); }
      catch (e) { console.log('离屏 Canvas 不可用：' + e); }
    }
    if (!ctx && options.pageContext) { ctx = options.pageContext(); console.log('轮廓路径：页面 Canvas 兜底'); }
    if (!ctx || typeof ctx.getImageData !== 'function' || typeof ctx.drawImage !== 'function') throw new Error('当前画布无法读取像素，请用电脑预制点位包');
    ctx.clearRect(0, 0, 480, 352); ctx.drawImage(bitmap, 0, 0, w, h); flush(ctx);
    const pixels = ctx.getImageData(0, 0, w, h);
    const outline = await outlineFromRGBA(pixels.data, w, h, { pause: () => {
      if (options.isActive && !options.isActive()) throw new Error('轮廓处理已取消');
      return new Promise(resolve => setTimeout(resolve, 0));
    } });
    if (options.isActive && !options.isActive()) throw new Error('轮廓处理已取消');
    touchOutline(options.store, key, { image: spot.image, outline });
    return outline;
  } catch (error) {
    console.log('图像处理失败：' + String(error));
    const message = String(error && error.message ? error.message : error);
    throw new Error(/[\u3400-\u9fff]/.test(message) ? message : '截图解码或轮廓处理失败，请用电脑预制点位包');
  } finally { if (bitmap && typeof bitmap.close === 'function') bitmap.close(); }
}
