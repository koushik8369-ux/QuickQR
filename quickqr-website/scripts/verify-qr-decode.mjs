import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { buildQrContent } from '../src/qrContent.js';
import {
  applyLogoToPng,
  applyLogoToSvg,
  createLogoGeometry,
} from '../src/qrLogo.js';
import {
  createQrMatrix,
  createQrRenderPlan,
  drawQrPlanToCanvas,
  getQrErrorCorrectionLevel,
  QR_STYLE_IDS,
  renderQrPlanToSvg,
} from '../src/qrRenderer.js';
import { QR_COLOR_THEMES } from '../src/qrThemes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const decoderScript = path.join(__dirname, 'DecodeQr.java');
const classPath = [
  path.join(repoRoot, 'lib', 'core-3.5.4.jar'),
  path.join(repoRoot, 'lib', 'javase-3.5.4.jar'),
].join(path.delimiter);

function parseHexColor(hex) {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
    255,
  ];
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcBuffer = Buffer.concat([typeBytes, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcBuffer), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

function encodeRgbaPng(width, height, rgba) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4)
      .copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createSoftwareCanvas(width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  let fillRgba = [0, 0, 0, 255];
  let scaleFactor = 1;
  const stack = [];
  let pathOps = [];
  let currentPoint = { x: 0, y: 0 };

  const setPixel = (px, py, color) => {
    if (px < 0 || py < 0 || px >= width || py >= height) return;
    const idx = (py * width + px) * 4;
    const alpha = color[3] / 255;
    if (alpha >= 1) {
      rgba[idx] = color[0];
      rgba[idx + 1] = color[1];
      rgba[idx + 2] = color[2];
      rgba[idx + 3] = 255;
      return;
    }
    const inv = 1 - alpha;
    rgba[idx] = Math.round(color[0] * alpha + rgba[idx] * inv);
    rgba[idx + 1] = Math.round(color[1] * alpha + rgba[idx + 1] * inv);
    rgba[idx + 2] = Math.round(color[2] * alpha + rgba[idx + 2] * inv);
    rgba[idx + 3] = Math.min(255, Math.round(color[3] + rgba[idx + 3] * inv));
  };

  const fillBox = (x, y, w, h, color) => {
    const x0 = Math.max(0, Math.ceil(x * scaleFactor - 0.5));
    const y0 = Math.max(0, Math.ceil(y * scaleFactor - 0.5));
    const x1 = Math.min(width, Math.ceil((x + w) * scaleFactor - 0.5));
    const y1 = Math.min(height, Math.ceil((y + h) * scaleFactor - 0.5));
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) {
        setPixel(px, py, color);
      }
    }
  };

  const fillCircle = (cx, cy, r, color) => {
    const sx = cx * scaleFactor;
    const sy = cy * scaleFactor;
    const sr = r * scaleFactor;
    const r2 = sr * sr;
    const x0 = Math.max(0, Math.floor(sx - sr));
    const y0 = Math.max(0, Math.floor(sy - sr));
    const x1 = Math.min(width - 1, Math.ceil(sx + sr));
    const y1 = Math.min(height - 1, Math.ceil(sy + sr));
    for (let py = y0; py <= y1; py += 1) {
      const dy = py + 0.5 - sy;
      for (let px = x0; px <= x1; px += 1) {
        const dx = px + 0.5 - sx;
        if (dx * dx + dy * dy <= r2) setPixel(px, py, color);
      }
    }
  };

  const fillPolygon = (points, color) => {
    const scaled = points.map(([px, py]) => [px * scaleFactor, py * scaleFactor]);
    const xs = scaled.map(([px]) => px);
    const ys = scaled.map(([, py]) => py);
    const x0 = Math.max(0, Math.floor(Math.min(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(...xs)));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(...ys)));

    for (let py = y0; py <= y1; py += 1) {
      const cy = py + 0.5;
      for (let px = x0; px <= x1; px += 1) {
        const cx = px + 0.5;
        let inside = false;
        for (let i = 0, j = scaled.length - 1; i < scaled.length; j = i, i += 1) {
          const [xi, yi] = scaled[i];
          const [xj, yj] = scaled[j];
          const intersect = ((yi > cy) !== (yj > cy))
            && (cx < ((xj - xi) * (cy - yi)) / (yj - yi) + xi);
          if (intersect) inside = !inside;
        }
        if (inside) setPixel(px, py, color);
      }
    }
  };

  return {
    width,
    height,
    rgba,
    context: {
      set fillStyle(hex) {
        fillRgba = parseHexColor(hex);
      },
      get fillStyle() {
        return fillRgba;
      },
      save() {
        stack.push(scaleFactor);
      },
      scale(sx) {
        scaleFactor *= sx;
      },
      restore() {
        scaleFactor = stack.pop() ?? 1;
      },
      fillRect(x, y, w, h) {
        fillBox(x, y, w, h, fillRgba);
      },
      beginPath() {
        pathOps = [];
      },
      moveTo(x, y) {
        currentPoint = { x, y };
        pathOps.push({ type: 'point', x, y });
      },
      lineTo(x, y) {
        currentPoint = { x, y };
        pathOps.push({ type: 'point', x, y });
      },
      arcTo(x1, y1, x2, y2, radius) {
        const p0 = currentPoint;
        const v1x = p0.x - x1;
        const v1y = p0.y - y1;
        const v2x = x2 - x1;
        const v2y = y2 - y1;
        const len1 = Math.hypot(v1x, v1y) || 1;
        const len2 = Math.hypot(v2x, v2y) || 1;
        const t1 = { x: x1 + (v1x / len1) * radius, y: y1 + (v1y / len1) * radius };
        const t2 = { x: x1 + (v2x / len2) * radius, y: y1 + (v2y / len2) * radius };
        const steps = 6;
        for (let step = 0; step <= steps; step += 1) {
          const t = step / steps;
          const u = 1 - t;
          const px = u * u * t1.x + 2 * u * t * x1 + t * t * t2.x;
          const py = u * u * t1.y + 2 * u * t * y1 + t * t * t2.y;
          pathOps.push({ type: 'point', x: px, y: py });
        }
        currentPoint = t2;
      },
      arc(cx, cy, r) {
        pathOps = [{ type: 'circle', cx, cy, r }];
      },
      closePath() {},
      fill() {
        if (pathOps.length === 1 && pathOps[0].type === 'circle') {
          fillCircle(pathOps[0].cx, pathOps[0].cy, pathOps[0].r, fillRgba);
          return;
        }
        fillPolygon(pathOps.map((op) => [op.x, op.y]), fillRgba);
      },
      drawImage(source, dx, dy, dw = source.width, dh = source.height) {
        const sxRatio = source.width / dw;
        const syRatio = source.height / dh;
        const x0 = Math.max(0, Math.round(dx));
        const y0 = Math.max(0, Math.round(dy));
        const x1 = Math.min(width, Math.round(dx + dw));
        const y1 = Math.min(height, Math.round(dy + dh));
        for (let py = y0; py < y1; py += 1) {
          const sy = Math.min(source.height - 1, Math.floor((py - dy) * syRatio));
          for (let px = x0; px < x1; px += 1) {
            const sx = Math.min(source.width - 1, Math.floor((px - dx) * sxRatio));
            const sIdx = (sy * source.width + sx) * 4;
            setPixel(px, py, [
              source.rgba[sIdx],
              source.rgba[sIdx + 1],
              source.rgba[sIdx + 2],
              source.rgba[sIdx + 3],
            ]);
          }
        }
      },
    },
  };
}

function rasterizeSvgToRgba(svg, surfaceHex = null) {
  const widthMatch = svg.match(/\bwidth="(\d+)"/);
  const viewBoxMatch = svg.match(/\bviewBox="([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)"/);
  assert.ok(widthMatch && viewBoxMatch);
  const size = Number(widthMatch[1]);
  const moduleCount = Number(viewBoxMatch[3]);
  const canvas = createSoftwareCanvas(size, size);
  const { context } = canvas;
  if (surfaceHex) {
    context.fillStyle = surfaceHex;
    context.fillRect(0, 0, size, size);
  }
  context.save();
  context.scale(size / moduleCount, size / moduleCount);

  const elements = svg.match(/<(?:rect|circle|polygon|image)\b[^>]*\/?>/g) ?? [];
  for (const element of elements) {
    const attr = (name) => element.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
    if (element.startsWith('<rect')) {
      const x = Number(attr('x') ?? 0);
      const y = Number(attr('y') ?? 0);
      const w = Number(attr('width'));
      const h = Number(attr('height'));
      const rx = Number(attr('rx') ?? 0);
      context.fillStyle = attr('fill');
      if (rx > 0) {
        context.beginPath();
        context.moveTo(x + rx, y);
        context.lineTo(x + w - rx, y);
        context.arcTo(x + w, y, x + w, y + rx, rx);
        context.lineTo(x + w, y + h - rx);
        context.arcTo(x + w, y + h, x + w - rx, y + h, rx);
        context.lineTo(x + rx, y + h);
        context.arcTo(x, y + h, x, y + h - rx, rx);
        context.lineTo(x, y + rx);
        context.arcTo(x, y, x + rx, y, rx);
        context.closePath();
        context.fill();
      } else {
        context.fillRect(x, y, w, h);
      }
    } else if (element.startsWith('<circle')) {
      context.fillStyle = attr('fill');
      context.beginPath();
      context.arc(Number(attr('cx')), Number(attr('cy')), Number(attr('r')), 0, Math.PI * 2);
      context.fill();
    } else if (element.startsWith('<polygon')) {
      const points = attr('points').trim().split(/\s+/).map((pair) => pair.split(',').map(Number));
      context.fillStyle = attr('fill');
      context.beginPath();
      context.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i += 1) {
        context.lineTo(points[i][0], points[i][1]);
      }
      context.closePath();
      context.fill();
    } else if (element.startsWith('<image')) {
      context.fillStyle = '#204080';
      context.fillRect(Number(attr('x')), Number(attr('y')), Number(attr('width')), Number(attr('height')));
    }
  }
  context.restore();
  return canvas;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quickqr-decode-'));
const decodeTargets = [];

const testLogo = createSoftwareCanvas(64, 64);
testLogo.context.fillStyle = '#204080';
testLogo.context.fillRect(0, 0, 64, 64);
const testLogoPng = `data:image/png;base64,${encodeRgbaPng(64, 64, testLogo.rgba).toString('base64')}`;

const payloads = [
  { name: 'text', text: buildQrContent('text', { text: 'QuickQR Step 4.5 verification' }) },
  { name: 'website', text: buildQrContent('website', { website: 'https://quickqr.example/step-4-5?ok=1' }) },
  { name: 'email', text: buildQrContent('email', { email: 'test@example.org', subject: 'Hello', message: 'Body' }) },
  { name: 'phone', text: buildQrContent('phone', { phone: '+1 555 234 5678' }) },
  { name: 'wifi', text: buildQrContent('wifi', { ssid: 'LabNet', security: 'WPA', password: 'password123', hidden: false }) },
  {
    name: 'contact',
    text: buildQrContent('contact', {
      fullName: 'Alex Morgan',
      organization: 'QuickQR',
      contactPhone: '+15551234567',
      contactEmail: 'alex@example.org',
      contactWebsite: 'https://example.org',
    }),
  },
  { name: 'dense', text: 'https://example.com/' + 'qr-segment/'.repeat(55) },
];

const cases = [];
for (const item of payloads) {
  if (item.name === 'dense') {
    for (const size of [320, 512, 1024]) {
      for (const margin of [2, 4, 8]) {
        cases.push({
          label: `payload-dense-sz${size}-m${margin}-classic`,
          payload: item.text,
          style: 'square',
          theme: QR_COLOR_THEMES[1],
          margin,
          size,
          transparentBackground: false,
          logoPosition: null,
          logoSize: 18,
          logoPadding: 16,
        });
      }
    }
    continue;
  }
  cases.push({
    label: `payload-${item.name}-classic`,
    payload: item.text,
    style: 'square',
    theme: QR_COLOR_THEMES[1],
    margin: 2,
    size: 320,
    transparentBackground: false,
    logoPosition: null,
    logoSize: 18,
    logoPadding: 16,
  });
}

for (const style of QR_STYLE_IDS) {
  for (const theme of [QR_COLOR_THEMES[0], QR_COLOR_THEMES[1], QR_COLOR_THEMES[2]]) {
    cases.push({
      label: `style-${style}-${theme.id}`,
      payload: 'https://quickqr.example/style-matrix',
      style,
      theme,
      margin: 4,
      size: 320,
      transparentBackground: false,
      logoPosition: 'center',
      logoSize: 18,
      logoPadding: 16,
    });
  }
}

for (const logoPosition of ['center', 'top', 'bottom']) {
  cases.push({
    label: `logo-${logoPosition}-transparent`,
    payload: 'https://quickqr.example/v3-test',
    style: 'rounded',
    theme: QR_COLOR_THEMES[1],
    margin: 2,
    size: 320,
    transparentBackground: true,
    logoPosition,
    logoSize: 12,
    logoPadding: 8,
  });
}

const originalImage = globalThis.Image;
const originalDocument = globalThis.document;
const pngBuffers = new Map();

globalThis.Image = class {
  set src(value) {
    const canvas = pngBuffers.get(value) ?? testLogo;
    this._canvas = canvas;
    this.naturalWidth = canvas.width;
    this.naturalHeight = canvas.height;
    queueMicrotask(() => this.onload());
  }
};

globalThis.document = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    let canvas;
    return {
      _width: 0,
      _height: 0,
      set width(v) { this._width = v; },
      get width() { return this._width; },
      set height(v) { this._height = v; },
      get height() { return this._height; },
      getContext() {
        canvas = createSoftwareCanvas(this._width, this._height);
        return {
          ...canvas.context,
          drawImage(img, ...args) {
            canvas.context.drawImage(img._canvas, ...args);
          },
        };
      },
      toDataURL() {
        const uri = `data:image/png;base64,${encodeRgbaPng(canvas.width, canvas.height, canvas.rgba).toString('base64')}`;
        pngBuffers.set(uri, canvas);
        return uri;
      },
    };
  },
};

try {
  for (const testCase of cases) {
    const hasLogo = Boolean(testCase.logoPosition);
    const ecc = getQrErrorCorrectionLevel(hasLogo, hasLogo);
    const matrix = createQrMatrix(testCase.payload, ecc);
    const plan = createQrRenderPlan(matrix, {
      size: testCase.size,
      margin: testCase.margin,
      style: testCase.style,
    });
    const geometry = hasLogo
      ? createLogoGeometry(plan, {
        logoPosition: testCase.logoPosition,
        logoSize: testCase.logoSize,
        logoPadding: testCase.logoPadding,
      })
      : null;

    const canvas = createSoftwareCanvas(plan.outputSize, plan.outputSize);
    if (testCase.transparentBackground) {
      canvas.context.fillStyle = testCase.theme.background;
      canvas.context.fillRect(0, 0, plan.outputSize, plan.outputSize);
    }
    drawQrPlanToCanvas(
      canvas.context,
      plan,
      testCase.theme.foreground,
      testCase.theme.background,
      { transparentBackground: testCase.transparentBackground },
    );

    const baseDataUrl = `data:image/png;base64,${encodeRgbaPng(canvas.width, canvas.height, canvas.rgba).toString('base64')}`;
    pngBuffers.set(baseDataUrl, canvas);
    const finalPngUrl = hasLogo
      ? await applyLogoToPng(baseDataUrl, testLogoPng, geometry)
      : baseDataUrl;
    const finalCanvas = pngBuffers.get(finalPngUrl);

    const pngPath = path.join(tempDir, `${testCase.label}-png.png`);
    fs.writeFileSync(pngPath, encodeRgbaPng(finalCanvas.width, finalCanvas.height, finalCanvas.rgba));
    decodeTargets.push({ file: pngPath, expected: testCase.payload, label: `${testCase.label} (PNG)` });

    const baseSvg = renderQrPlanToSvg(
      plan,
      testCase.theme.foreground,
      testCase.theme.background,
      { transparentBackground: testCase.transparentBackground },
    );
    const finalSvg = hasLogo ? applyLogoToSvg(baseSvg, testLogoPng, geometry) : baseSvg;
    const svgCanvas = rasterizeSvgToRgba(
      finalSvg,
      testCase.transparentBackground ? testCase.theme.background : null,
    );
    const svgPngPath = path.join(tempDir, `${testCase.label}-svg.png`);
    fs.writeFileSync(svgPngPath, encodeRgbaPng(svgCanvas.width, svgCanvas.height, svgCanvas.rgba));
    decodeTargets.push({ file: svgPngPath, expected: testCase.payload, label: `${testCase.label} (SVG)` });
  }

  const output = execFileSync(
    'java',
    ['-cp', classPath, decoderScript, ...decodeTargets.map((t) => t.file)],
    { encoding: 'utf8' },
  );

  const lines = output.trim().split(/\r?\n/);
  assert.equal(lines.length, decodeTargets.length);
  for (let i = 0; i < lines.length; i += 1) {
    const [status, mode, filePath, base64Text] = lines[i].split('\t');
    assert.equal(status, 'OK', `Decode failed for ${decodeTargets[i].label}: ${lines[i]}`);
    const decoded = Buffer.from(base64Text, 'base64').toString('utf8');
    assert.equal(decoded, decodeTargets[i].expected, `Payload mismatch for ${decodeTargets[i].label} (${mode}, ${filePath})`);
  }

  console.log(`Software QR decode verified via ZXing 3.5.4: ${decodeTargets.length}/${decodeTargets.length} PNG & SVG exports decoded with exact payload match.`);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (originalImage === undefined) delete globalThis.Image;
  else globalThis.Image = originalImage;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
}

