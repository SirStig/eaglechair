/**
 * Decide how an admin image upload should be decoded.
 *
 * The browser flattens formats it can read into one JPEG or PNG. Camera RAW,
 * EPS, and anything the decoder cannot read are uploaded as the original so
 * the server can try ImageMagick. JPEG, PNG, WebP, GIF, and SVG are left as-is.
 */

export const UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
export const BROWSER_DECODE_MAX_BYTES = 200 * 1024 * 1024;

export const TOO_LARGE_MESSAGE =
  'This file is too large to convert here and too large to upload. Export a JPEG or PNG from the original app and upload that.';

export const UNSUPPORTED_MESSAGE =
  'File must be an image the site can convert (JPEG, PNG, WebP, GIF, SVG, TIFF, BMP, HEIC, AVIF, PSD, Illustrator, EPS, or camera RAW).';

export const IMAGE_ACCEPT =
  'image/*,.psd,.psb,.tif,.tiff,.bmp,.heic,.heif,.avif,.ai,.eps,.cr2,.nef,.arw,.dng,.raf,.ico,.svg';

const PASSTHROUGH = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg']);
const CANVAS = new Set(['bmp', 'avif', 'ico']);
const TIFF = new Set(['tif', 'tiff']);
const HEIC = new Set(['heic', 'heif']);
const PSD = new Set(['psd', 'psb']);
const SERVER = new Set(['eps', 'cr2', 'nef', 'arw', 'dng', 'raf']);
const KNOWN = new Set([...PASSTHROUGH, ...CANVAS, ...TIFF, ...HEIC, ...PSD, ...SERVER, 'ai']);

const CANVAS_LIMIT = 16000;

export function extensionOf(name = '') {
  const match = /\.([a-z0-9]+)$/i.exec(name);
  return match ? match[1].toLowerCase() : '';
}

function asBytes(header) {
  if (!header) return new Uint8Array();
  return header instanceof Uint8Array ? header : new Uint8Array(header);
}

function startsWith(bytes, text) {
  const probe = asBytes(bytes);
  for (let i = 0; i < text.length; i += 1) {
    if (probe[i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function sniff(header) {
  const bytes = asBytes(header);
  if (bytes.length >= 8 && startsWith(bytes, '\x89PNG')) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (startsWith(bytes, 'GIF87a') || startsWith(bytes, 'GIF89a')) return 'gif';
  if (bytes.length >= 12 && startsWith(bytes, 'RIFF') && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'webp';
  if (startsWith(bytes, '8BPS')) return 'psd';
  if (bytes.length >= 4 && ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00)
    || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))) return 'tiff';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp';
  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return 'ico';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp') {
    const brand = String.fromCharCode(...bytes.slice(8, 12)).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (['heic', 'heix', 'heif', 'mif1', 'msf1'].includes(brand)) return 'heif';
  }
  if (startsWith(bytes, '%PDF')) return 'pdf';
  if (startsWith(bytes, '%!PS') || (bytes[0] === 0xc5 && bytes[1] === 0xd0 && bytes[2] === 0xd3 && bytes[3] === 0xc6)) return 'eps';
  return '';
}

function byExtension(ext) {
  if (PASSTHROUGH.has(ext)) return 'passthrough';
  if (CANVAS.has(ext)) return 'canvas';
  if (TIFF.has(ext)) return 'utif';
  if (HEIC.has(ext)) return 'heic';
  if (PSD.has(ext)) return 'psd';
  if (ext === 'ai' || SERVER.has(ext)) return 'original';
  return 'reject';
}

/**
 * @returns {'passthrough'|'canvas'|'utif'|'heic'|'psd'|'pdfjs'|'original'|'too-large'|'reject'}
 */
export function routeImage({ name = '', size = 0, header = new Uint8Array() } = {}) {
  const ext = extensionOf(name);
  const kind = sniff(header);
  let route = 'reject';

  if (kind === 'png' || kind === 'jpeg' || kind === 'gif' || kind === 'webp') route = 'passthrough';
  else if (kind === 'tiff') route = 'utif';
  else if (kind === 'bmp' || kind === 'ico' || kind === 'avif') route = 'canvas';
  else if (kind === 'heif') route = 'heic';
  else if (kind === 'psd') route = 'psd';
  else if (kind === 'pdf') route = ext === 'ai' ? 'pdfjs' : 'reject';
  else if (kind === 'eps') route = 'original';
  else route = byExtension(ext);

  if (route === 'reject') return 'reject';
  if (route === 'passthrough') return 'passthrough';
  if (route === 'original') return size > UPLOAD_MAX_BYTES ? 'too-large' : 'original';
  if (size > BROWSER_DECODE_MAX_BYTES) return 'too-large';
  return route;
}

export function looksLikeImage(file) {
  if (!file) return false;
  if (KNOWN.has(extensionOf(file.name))) return true;
  return (file.type || '').startsWith('image/');
}

export function likelyNeedsConversion(file) {
  const ext = extensionOf(file?.name);
  if (!ext) return (file?.type || '') === 'image/heic' || (file?.type || '') === 'image/avif';
  return !PASSTHROUGH.has(ext) && !SERVER.has(ext);
}

async function headerOf(file) {
  const slice = file.slice(0, 32);
  return new Uint8Array(await slice.arrayBuffer());
}

export async function routeImageFile(file) {
  return routeImage({ name: file.name, size: file.size, header: await headerOf(file) });
}

function baseName(name = 'image') {
  const stem = (name || 'image').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_') || 'image';
  return stem.slice(0, 80);
}

function canvasHasAlpha(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = width * height;
  const stride = Math.max(1, Math.floor(pixels / 250000));
  for (let pixel = 0; pixel < pixels; pixel += stride) {
    if (data[pixel * 4 + 3] < 255) return true;
  }
  return false;
}

function limitCanvas(source, width, height) {
  const scale = Math.min(1, CANVAS_LIMIT / Math.max(width, height, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function fileFromCanvas(canvas, name) {
  const alpha = canvasHasAlpha(canvas);
  const type = alpha ? 'image/png' : 'image/jpeg';
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('Could not encode image'))), type, 0.92);
  });
  return new File([blob], `${baseName(name)}.${alpha ? 'png' : 'jpg'}`, { type });
}

async function decodeWithCanvas(file) {
  const bitmap = await createImageBitmap(file);
  try {
    return limitCanvas(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close?.();
  }
}

async function decodeTiff(file) {
  const utifModule = await import('utif');
  const UTIF = utifModule.default || utifModule;
  const buffer = await file.arrayBuffer();
  const pages = UTIF.decode(buffer);
  if (!pages.length) throw new Error('TIFF has no pages');
  UTIF.decodeImage(buffer, pages[0]);
  const rgba = UTIF.toRGBA8(pages[0]);
  const width = pages[0].width;
  const height = pages[0].height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const imageData = ctx.createImageData(width, height);
  imageData.data.set(rgba);
  ctx.putImageData(imageData, 0, 0);
  return width > CANVAS_LIMIT || height > CANVAS_LIMIT ? limitCanvas(canvas, width, height) : canvas;
}

async function decodeHeic(file) {
  const heic2any = (await import('heic2any')).default;
  const result = await heic2any({ blob: file, toType: 'image/png' });
  const blob = Array.isArray(result) ? result[0] : result;
  return decodeWithCanvas(new File([blob], 'decoded.png', { type: blob.type || 'image/png' }));
}

function compositePsd(psd) {
  const canvas = document.createElement('canvas');
  canvas.width = psd.width || 1;
  canvas.height = psd.height || 1;
  const ctx = canvas.getContext('2d');
  const walk = (layers) => {
    const list = layers || [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const layer = list[i];
      if (layer.hidden) continue;
      if (layer.children?.length) walk(layer.children);
      else if (layer.canvas) ctx.drawImage(layer.canvas, layer.left || 0, layer.top || 0);
    }
  };
  walk(psd.children);
  return canvas;
}

async function decodePsd(file) {
  const { readPsd } = await import('ag-psd');
  const psd = readPsd(await file.arrayBuffer());
  const source = psd.canvas || compositePsd(psd);
  if (!source.width || !source.height) throw new Error('PSD has no image');
  return limitCanvas(source, source.width, source.height);
}

async function decodeIllustrator(file) {
  const pdfjs = await import('pdfjs-dist');
  if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, CANVAS_LIMIT / Math.max(base.width, base.height, 1));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const renderTask = page.render({ canvasContext: canvas.getContext('2d'), canvas, viewport });
    await renderTask.promise;
    return canvas;
  } finally {
    await doc.destroy();
  }
}

const DECODERS = {
  canvas: decodeWithCanvas,
  utif: decodeTiff,
  heic: decodeHeic,
  psd: decodePsd,
  pdfjs: decodeIllustrator,
};

/**
 * Return the file to upload. Pass-through and server-only files come back
 * unchanged. A failed browser decode returns the original when it fits the
 * upload cap.
 */
export async function prepareImageFile(file) {
  const route = await routeImageFile(file);
  if (route === 'reject') throw new Error(UNSUPPORTED_MESSAGE);
  if (route === 'too-large') throw new Error(TOO_LARGE_MESSAGE);
  if (route === 'passthrough' || route === 'original') return file;
  try {
    const canvas = await DECODERS[route](file);
    return await fileFromCanvas(canvas, file.name);
  } catch (error) {
    if (file.size <= UPLOAD_MAX_BYTES) return file;
    throw new Error(error?.message || TOO_LARGE_MESSAGE);
  }
}
