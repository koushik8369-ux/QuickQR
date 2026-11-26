import QRCode from 'qrcode';

export const QR_STYLE_OPTIONS = [
  { id: 'square', label: 'Square', description: 'Classic, crisp modules' },
  { id: 'rounded', label: 'Rounded', description: 'Soft, rounded corners' },
  { id: 'dots', label: 'Dots', description: 'Compact circular modules' },
  { id: 'modern', label: 'Modern', description: 'Geometric chamfered modules' },
];

export const QR_STYLE_IDS = QR_STYLE_OPTIONS.map(({ id }) => id);
export const MIN_QR_QUIET_ZONE_MODULES = 2;
export const MAX_QR_QUIET_ZONE_MODULES = 8;

const QR_STYLE_GEOMETRY = {
  square: { shape: 'square', inset: 0 },
  rounded: { shape: 'rounded', inset: 0.06, radius: 0.22 },
  dots: { shape: 'circle', radius: 0.41 },
  modern: { shape: 'chamfered', inset: 0.025, cut: 0.13 },
};

const HEX_COLOR_PATTERN = /^#[\da-f]{6}$/i;

export function createQrRenderPlan(qrCode, { size, margin = 2, style = 'square' }) {
  if (!QR_STYLE_IDS.includes(style)) throw new Error('Choose a supported QR style.');
  if (!Number.isInteger(size) || size < 1) throw new Error('QR size must be a positive integer.');
  if (
    !Number.isInteger(margin)
    || margin < MIN_QR_QUIET_ZONE_MODULES
    || margin > MAX_QR_QUIET_ZONE_MODULES
  ) {
    throw new Error(`QR quiet zone must be an integer between ${MIN_QR_QUIET_ZONE_MODULES} and ${MAX_QR_QUIET_ZONE_MODULES} modules.`);
  }

  const modules = qrCode?.modules;
  if (
    !modules
    || !Number.isInteger(modules.size)
    || modules.size < 1
    || !modules.data
    || modules.data.length !== modules.size * modules.size
  ) {
    throw new Error('The QR matrix is invalid.');
  }
  // qrcode@1.5.4 does not document isReserved; fail closed if its matrix API changes.
  if (typeof modules.isReserved !== 'function') {
    throw new Error('This QR matrix cannot identify protected finder and function modules.');
  }

  const moduleCount = modules.size + margin * 2;
  const requestedScale = size / moduleCount;
  // Below 4 px/module, snap up to an integer scale (>= 2) so fractional widths do not distort dense grids.
  const scale = requestedScale < 4
    ? Math.max(2, Math.ceil(requestedScale))
    : requestedScale;
  const outputSize = Math.ceil(moduleCount * scale);
  const geometry = QR_STYLE_GEOMETRY[style];
  const darkModules = [];
  const reservedData = new Uint8Array(modules.size * modules.size);
  let reservedModuleCount = 0;

  for (let row = 0; row < modules.size; row += 1) {
    for (let column = 0; column < modules.size; column += 1) {
      const index = row * modules.size + column;
      const reserved = modules.isReserved(row, column);
      if (reserved) {
        reservedModuleCount += 1;
        reservedData[index] = 1;
      }
      if (!modules.data[index]) continue;

      darkModules.push({
        x: column + margin,
        y: row + margin,
        reserved,
        ...((reserved || style === 'square') ? { shape: 'square', inset: 0 } : geometry),
      });
    }
  }

  return {
    style,
    margin,
    moduleSize: modules.size,
    moduleCount,
    outputSize,
    scale: outputSize / moduleCount,
    reservedModuleCount,
    reservedData,
    darkModules,
  };
}

function assertHexColor(color) {
  if (!HEX_COLOR_PATTERN.test(color)) throw new Error('QR colours must be six-digit hexadecimal values.');
}

function getTransparentBackground(options) {
  if (options === undefined) return false;
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('QR transparency settings are invalid.');
  }
  const { transparentBackground = false } = options;
  if (typeof transparentBackground !== 'boolean') {
    throw new Error('QR transparent background setting must be a boolean.');
  }
  return transparentBackground;
}

function drawRoundedModule(context, module) {
  const x = module.x + module.inset;
  const y = module.y + module.inset;
  const width = 1 - module.inset * 2;
  const radius = Math.min(module.radius, width / 2);

  context.beginPath();
  context.moveTo(x + radius, y);
  context.lineTo(x + width - radius, y);
  context.arcTo(x + width, y, x + width, y + radius, radius);
  context.lineTo(x + width, y + width - radius);
  context.arcTo(x + width, y + width, x + width - radius, y + width, radius);
  context.lineTo(x + radius, y + width);
  context.arcTo(x, y + width, x, y + width - radius, radius);
  context.lineTo(x, y + radius);
  context.arcTo(x, y, x + radius, y, radius);
  context.closePath();
  context.fill();
}

function getChamferedPoints(module) {
  const x = module.x + module.inset;
  const y = module.y + module.inset;
  const endX = module.x + 1 - module.inset;
  const endY = module.y + 1 - module.inset;
  const cut = module.cut;
  return [
    [x + cut, y],
    [endX - cut, y],
    [endX, y + cut],
    [endX, endY - cut],
    [endX - cut, endY],
    [x + cut, endY],
    [x, endY - cut],
    [x, y + cut],
  ];
}

function drawChamferedModule(context, module) {
  const points = getChamferedPoints(module);
  context.beginPath();
  context.moveTo(points[0][0], points[0][1]);
  for (let index = 1; index < points.length; index += 1) {
    context.lineTo(points[index][0], points[index][1]);
  }
  context.closePath();
  context.fill();
}

export function drawQrPlanToCanvas(context, plan, foreground, background, options) {
  assertHexColor(foreground);
  assertHexColor(background);
  if (!getTransparentBackground(options)) {
    context.fillStyle = background;
    context.fillRect(0, 0, plan.outputSize, plan.outputSize);
  }
  context.save();
  context.scale(plan.scale, plan.scale);
  context.fillStyle = foreground;

  for (const module of plan.darkModules) {
    if (module.shape === 'square') {
      context.fillRect(module.x, module.y, 1, 1);
    } else if (module.shape === 'circle') {
      context.beginPath();
      context.arc(module.x + 0.5, module.y + 0.5, module.radius, 0, Math.PI * 2);
      context.fill();
    } else if (module.shape === 'rounded') {
      drawRoundedModule(context, module);
    } else {
      drawChamferedModule(context, module);
    }
  }

  context.restore();
}

export function renderQrPlanToCanvas(plan, foreground, background, options) {
  const canvas = document.createElement('canvas');
  canvas.width = plan.outputSize;
  canvas.height = plan.outputSize;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The QR preview could not be drawn.');
  drawQrPlanToCanvas(context, plan, foreground, background, options);
  return canvas;
}

function moduleSvg(module, foreground) {
  if (module.shape === 'circle') {
    return `<circle cx="${module.x + 0.5}" cy="${module.y + 0.5}" r="${module.radius}" fill="${foreground}"/>`;
  }
  if (module.shape === 'rounded') {
    const width = 1 - module.inset * 2;
    return `<rect x="${module.x + module.inset}" y="${module.y + module.inset}" width="${width}" height="${width}" rx="${module.radius}" fill="${foreground}"/>`;
  }
  if (module.shape === 'chamfered') {
    const points = getChamferedPoints(module)
      .map(([pointX, pointY]) => `${pointX},${pointY}`)
      .join(' ');
    return `<polygon points="${points}" fill="${foreground}"/>`;
  }
  return `<rect x="${module.x}" y="${module.y}" width="1" height="1" fill="${foreground}"/>`;
}

export function renderQrPlanToSvg(plan, foreground, background, options) {
  assertHexColor(foreground);
  assertHexColor(background);
  const transparentBackground = getTransparentBackground(options);
  const modules = plan.darkModules.map((module) => moduleSvg(module, foreground)).join('');
  const backgroundRect = transparentBackground
    ? ''
    : `<rect width="${plan.moduleCount}" height="${plan.moduleCount}" fill="${background}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.outputSize}" height="${plan.outputSize}" viewBox="0 0 ${plan.moduleCount} ${plan.moduleCount}" shape-rendering="geometricPrecision">${backgroundRect}${modules}</svg>`;
}

export function createQrMatrix(content, errorCorrectionLevel) {
  return QRCode.create(content, { errorCorrectionLevel });
}

export function getQrErrorCorrectionLevel(logoEnabled, hasUploadedLogo) {
  if (typeof logoEnabled !== 'boolean' || typeof hasUploadedLogo !== 'boolean') {
    throw new Error('Logo error-correction settings must be boolean values.');
  }
  return logoEnabled && hasUploadedLogo ? 'H' : 'M';
}
