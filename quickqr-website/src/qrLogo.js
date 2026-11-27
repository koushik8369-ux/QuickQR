export const MAX_LOGO_FILE_SIZE = 2 * 1024 * 1024;
export const MIN_LOGO_SIZE_PERCENT = 12;
export const MAX_LOGO_SIZE_PERCENT = 24;
export const DEFAULT_LOGO_SIZE_PERCENT = 18;
export const LOGO_POSITION_OPTIONS = [
  { id: 'center', label: 'Center', description: 'Center the logo on the QR code.' },
  { id: 'top', label: 'Top', description: 'Place the logo near the top of the QR code.' },
  { id: 'bottom', label: 'Bottom', description: 'Place the logo near the bottom of the QR code.' },
  { id: 'smart', label: 'Smart', description: 'Automatically places the logo in a balanced safe area away from protected QR patterns.' },
];
export const LOGO_POSITION_IDS = LOGO_POSITION_OPTIONS.map(({ id }) => id);
export const DEFAULT_LOGO_POSITION = 'center';
export const MIN_LOGO_PADDING_PERCENT = 8;
export const MAX_LOGO_PADDING_PERCENT = 32;
export const DEFAULT_LOGO_PADDING_PERCENT = 16;

const LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const LOGO_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const LOGO_DATA_URL_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[\da-z+/]+=*$/i;

export function validateLogoFile(file) {
  if (!file || typeof file !== 'object') return 'Choose an image file.';
  if (file.size <= 0) return 'The selected image is empty.';
  if (file.size > MAX_LOGO_FILE_SIZE) return 'Choose an image smaller than 2 MB.';

  const extension = file.name?.match(/\.[^.]+$/)?.[0]?.toLowerCase() ?? '';
  const mimeType = file.type?.toLowerCase() ?? '';
  if (!LOGO_EXTENSIONS.has(extension) || (mimeType && !LOGO_MIMES.has(mimeType))) {
    return 'Choose a PNG, JPG, JPEG, or WEBP image.';
  }
  return '';
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The image could not be opened. Try a different PNG, JPG, JPEG, or WEBP file.'));
    image.src = source;
  });
}

export async function readLogoFile(file) {
  const validationError = validateLogoFile(file);
  if (validationError) throw new Error(validationError);

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('The image could not be read. Try selecting it again.'));
    reader.readAsDataURL(file);
  });

  try {
    const image = await loadImage(dataUrl);
    if (image.naturalWidth * image.naturalHeight > 16_000_000) {
      throw new Error('Choose an image with dimensions no larger than 16 megapixels.');
    }
    const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The image could not be prepared for QR generation.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Choose an image with dimensions')) throw error;
    if (error instanceof Error && error.message.startsWith('The image could not be prepared')) throw error;
    throw new Error('The image could not be opened. Try a different PNG, JPG, JPEG, or WEBP file.');
  }
}

export async function createHistoryLogoDataUrl(dataUrl) {
  if (!LOGO_DATA_URL_PATTERN.test(dataUrl)) throw new Error('The saved logo image is invalid.');
  const image = await loadImage(dataUrl);
  const maxDataUrlLength = 80 * 1024;

  for (const maxDimension of [256, 192, 128, 96]) {
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The logo could not be prepared for history storage.');
    context.drawImage(image, 0, 0, width, height);
    const compactDataUrl = canvas.toDataURL('image/png');
    if (compactDataUrl.length <= maxDataUrlLength) return compactDataUrl;
  }

  throw new Error('The logo could not be compressed enough to save in QR history.');
}

export class LogoFinderOverlapError extends Error {
  constructor(
    message = 'This logo backing would cover a QR finder pattern. Reduce the logo size or padding, or choose another position.',
  ) {
    super(message);
    this.name = 'LogoFinderOverlapError';
  }
}

export function getQrGenerationErrorMessage(error) {
  if (error instanceof LogoFinderOverlapError) return error.message;
  const message = error instanceof Error ? error.message : '';
  if (/too big|amount of data/i.test(message)) {
    return 'This content is too long to encode in a QR code with these settings. Try shortening the content or turning off the logo.';
  }
  if (/^(?:The logo|The image|Choose an image|Logo |No safe logo|The smart logo|The QR )/i.test(message)) {
    return message;
  }
  return 'This QR code could not be generated. Try shortening the content or using a different logo.';
}

export async function prepareSettingsForHistory(settings, compressLogo = createHistoryLogoDataUrl) {
  const logoEnabled = Boolean(settings?.logoEnabled) && Boolean(settings?.logoDataUrl);
  return {
    ...settings,
    logoEnabled,
    logoDataUrl: logoEnabled ? await compressLogo(settings.logoDataUrl) : '',
  };
}

function validateLogoSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('The logo settings are invalid.');
  }
  const logoPosition = settings.logoPosition === undefined
    ? DEFAULT_LOGO_POSITION
    : settings.logoPosition;
  const logoSize = settings.logoSize === undefined ? DEFAULT_LOGO_SIZE_PERCENT : settings.logoSize;
  const logoPadding = settings.logoPadding === undefined
    ? DEFAULT_LOGO_PADDING_PERCENT
    : settings.logoPadding;

  if (!LOGO_POSITION_IDS.includes(logoPosition)) {
    throw new Error('Choose a supported logo position.');
  }
  if (!Number.isInteger(logoSize) || logoSize < MIN_LOGO_SIZE_PERCENT || logoSize > MAX_LOGO_SIZE_PERCENT) {
    throw new Error(`Logo size must be an integer between ${MIN_LOGO_SIZE_PERCENT} and ${MAX_LOGO_SIZE_PERCENT} percent.`);
  }
  if (
    !Number.isInteger(logoPadding)
    || logoPadding < MIN_LOGO_PADDING_PERCENT
    || logoPadding > MAX_LOGO_PADDING_PERCENT
  ) {
    throw new Error(`Logo padding must be an integer between ${MIN_LOGO_PADDING_PERCENT} and ${MAX_LOGO_PADDING_PERCENT} percent.`);
  }
  return { logoPosition, logoSize, logoPadding };
}

function intersects(first, second) {
  return first.x < second.x + second.width
    && first.x + first.width > second.x
    && first.y < second.y + second.height
    && first.y + first.height > second.y;
}

const ALIGNMENT_PATTERN_POSITIONS = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
  [6, 26, 50, 74],
  [6, 30, 54, 78],
  [6, 30, 56, 82],
  [6, 30, 58, 86],
  [6, 34, 62, 90],
  [6, 28, 50, 72, 94],
  [6, 26, 50, 74, 98],
  [6, 30, 54, 78, 102],
  [6, 28, 54, 80, 106],
  [6, 32, 58, 84, 110],
  [6, 30, 58, 86, 114],
  [6, 34, 62, 90, 118],
  [6, 26, 50, 74, 98, 122],
  [6, 30, 54, 78, 102, 126],
  [6, 26, 52, 78, 104, 130],
  [6, 30, 56, 82, 108, 134],
  [6, 34, 60, 86, 112, 138],
  [6, 30, 58, 86, 114, 142],
  [6, 34, 62, 90, 118, 146],
  [6, 30, 54, 78, 102, 126, 150],
  [6, 24, 50, 76, 102, 128, 154],
  [6, 28, 54, 80, 106, 132, 158],
  [6, 32, 58, 84, 110, 136, 162],
  [6, 26, 54, 82, 110, 138, 166],
  [6, 30, 58, 86, 114, 142, 170],
];

function classifyReservedModule(row, column, moduleSize) {
  if (
    (row < 8 && column < 8)
    || (row < 8 && column >= moduleSize - 8)
    || (row >= moduleSize - 8 && column < 8)
  ) {
    return 'finder';
  }
  if (
    (row === 8 && (column <= 8 || column >= moduleSize - 8))
    || (column === 8 && (row <= 8 || row >= moduleSize - 7))
    || (moduleSize >= 45 && (
      (row < 6 && column >= moduleSize - 11 && column < moduleSize - 8)
      || (column < 6 && row >= moduleSize - 11 && row < moduleSize - 8)
    ))
  ) {
    return 'format';
  }
  if (row === 6 || column === 6) {
    return 'timing';
  }
  return 'alignment';
}

function buildFallbackReservedData(moduleSize) {
  const version = (moduleSize - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version >= ALIGNMENT_PATTERN_POSITIONS.length) {
    throw new Error('The QR render plan cannot be used to position a logo.');
  }

  const reserved = new Uint8Array(moduleSize * moduleSize);
  const markRect = (rowStart, colStart, height, width) => {
    for (let r = rowStart; r < rowStart + height; r += 1) {
      for (let c = colStart; c < colStart + width; c += 1) {
        if (r >= 0 && r < moduleSize && c >= 0 && c < moduleSize) {
          reserved[r * moduleSize + c] = 1;
        }
      }
    }
  };

  // Three 8x8 finder + separator zones
  markRect(0, 0, 8, 8);
  markRect(0, moduleSize - 8, 8, 8);
  markRect(moduleSize - 8, 0, 8, 8);

  // Format information and fixed dark module
  markRect(8, 0, 1, 9);
  markRect(0, 8, 9, 1);
  markRect(8, moduleSize - 8, 1, 8);
  markRect(moduleSize - 8, 8, 8, 1);

  // Version information (Version 7+)
  if (moduleSize >= 45) {
    markRect(0, moduleSize - 11, 6, 3);
    markRect(moduleSize - 11, 0, 3, 6);
  }

  // Timing patterns
  const timingLength = moduleSize - 16;
  if (timingLength > 0) {
    markRect(6, 8, 1, timingLength);
    markRect(8, 6, timingLength, 1);
  }

  // Alignment patterns
  const coords = ALIGNMENT_PATTERN_POSITIONS[version];
  const last = coords.length - 1;
  for (let r = 0; r < coords.length; r += 1) {
    for (let c = 0; c < coords.length; c += 1) {
      if ((r === 0 && c === 0) || (r === 0 && c === last) || (r === last && c === 0)) continue;
      markRect(coords[r] - 2, coords[c] - 2, 5, 5);
    }
  }

  return reserved;
}

function resolveReservedData(plan) {
  const expectedLength = plan.moduleSize * plan.moduleSize;
  if (plan.reservedData === undefined) {
    return buildFallbackReservedData(plan.moduleSize);
  }
  const { reservedData } = plan;
  if (
    !reservedData
    || (!Array.isArray(reservedData) && !ArrayBuffer.isView(reservedData))
    || reservedData.length !== expectedLength
  ) {
    throw new Error('The QR reserved-module map is invalid.');
  }
  for (let i = 0; i < expectedLength; i += 1) {
    const value = reservedData[i];
    if (value !== 0 && value !== 1 && typeof value !== 'boolean') {
      throw new Error('The QR reserved-module map is invalid.');
    }
  }
  return reservedData;
}

function findSmartBackingPlacement(reservedData, moduleSize, backingSize) {
  if (backingSize > moduleSize) return null;

  const heights = new Int32Array(moduleSize);
  const candidates = [];

  for (let r1 = 0; r1 < moduleSize; r1 += 1) {
    for (let c = 0; c < moduleSize; c += 1) {
      heights[c] = reservedData[r1 * moduleSize + c] ? 0 : heights[c] + 1;
    }

    const stack = [];
    for (let c = 0; c <= moduleSize; c += 1) {
      const height = c < moduleSize ? heights[c] : 0;
      let startColumn = c;
      while (stack.length > 0 && stack[stack.length - 1].height > height) {
        const top = stack.pop();
        startColumn = top.c0;
        const width = c - top.c0;
        if (width >= backingSize && top.height >= backingSize) {
          candidates.push({
            r0: r1 - top.height + 1,
            r1: r1 + 1,
            c0: top.c0,
            c1: c,
          });
        }
      }
      if (stack.length === 0 || stack[stack.length - 1].height < height) {
        stack.push({ c0: startColumn, height });
      }
    }
  }

  const matrixCenter = moduleSize / 2;
  const targetOrigin = (moduleSize - backingSize) / 2;
  let best = null;

  for (const rect of candidates) {
    const bx = Math.min(rect.c1 - backingSize, Math.max(rect.c0, targetOrigin));
    const by = Math.min(rect.r1 - backingSize, Math.max(rect.r0, targetOrigin));
    const dx = Math.abs(bx + backingSize / 2 - matrixCenter);
    const dy = Math.abs(by + backingSize / 2 - matrixCenter);
    const distance = Math.hypot(dx, dy);
    const slack = Math.min(
      bx - rect.c0,
      rect.c1 - (bx + backingSize),
      by - rect.r0,
      rect.r1 - (by + backingSize),
    );
    const epsilon = 1e-9;

    const isBetter = !best
      || distance < best.distance - epsilon
      || (Math.abs(distance - best.distance) <= epsilon && (
        dx < best.dx - epsilon
        || (Math.abs(dx - best.dx) <= epsilon && (
          slack > best.slack + epsilon
          || (Math.abs(slack - best.slack) <= epsilon && (
            by < best.by - epsilon
            || (Math.abs(by - best.by) <= epsilon && bx < best.bx)
          ))
        ))
      ));

    if (isBetter) {
      best = { bx, by, distance, dx, slack };
    }
  }

  return best ? { x: best.bx, y: best.by } : null;
}

function getFunctionalOverlapKind(reservedData, moduleSize, margin, backingBounds) {
  const minCol = Math.max(0, Math.floor(backingBounds.x - margin));
  const maxCol = Math.min(moduleSize - 1, Math.ceil(backingBounds.x + backingBounds.width - margin) - 1);
  const minRow = Math.max(0, Math.floor(backingBounds.y - margin));
  const maxRow = Math.min(moduleSize - 1, Math.ceil(backingBounds.y + backingBounds.height - margin) - 1);
  const priority = { finder: 4, format: 3, timing: 2, alignment: 1 };
  let worst = null;

  for (let row = minRow; row <= maxRow; row += 1) {
    for (let column = minCol; column <= maxCol; column += 1) {
      if (!reservedData[row * moduleSize + column]) continue;
      const moduleBounds = { x: margin + column, y: margin + row, width: 1, height: 1 };
      if (!intersects(backingBounds, moduleBounds)) continue;
      const kind = classifyReservedModule(row, column, moduleSize);
      if (!worst || priority[kind] > priority[worst]) worst = kind;
    }
  }
  return worst;
}

const OVERLAP_MESSAGES = {
  finder: 'This logo backing would cover a QR finder pattern. Reduce the logo size or padding, or choose another position.',
  format: 'This logo backing would cover QR format or version information. Reduce the logo size or padding, or choose another position.',
  timing: 'This logo backing would cover a QR timing pattern. Reduce the logo size or padding, or choose another position.',
  alignment: 'This logo backing would cover a QR alignment pattern. Reduce the logo size or padding, or choose another position.',
  smart: 'No safe logo position fits without covering protected QR patterns. Reduce the logo size or padding.',
};

export function createLogoGeometry(plan, settings) {
  const { logoPosition, logoSize, logoPadding } = validateLogoSettings(settings);
  if (
    !plan
    || !Number.isInteger(plan.moduleCount)
    || !Number.isInteger(plan.moduleSize)
    || !Number.isInteger(plan.margin)
    || !Number.isInteger(plan.outputSize)
    || !Number.isFinite(plan.scale)
    || plan.moduleSize < 21
    || plan.margin < 2
    || plan.outputSize < 1
    || plan.scale <= 0
    || plan.moduleCount !== plan.moduleSize + plan.margin * 2
    || Math.abs(plan.moduleCount * plan.scale - plan.outputSize) > 0.000001
  ) {
    throw new Error('The QR render plan cannot be used to position a logo.');
  }

  const reservedData = resolveReservedData(plan);
  const logoBoxSize = plan.moduleCount * (logoSize / 100);
  const padding = Math.max(4 / plan.scale, logoBoxSize * (logoPadding / 100));
  const backingSize = logoBoxSize + padding * 2;
  const centerX = plan.moduleCount / 2;

  let backingX = centerX - backingSize / 2;
  let backingY;
  if (logoPosition === 'smart') {
    const smartOrigin = findSmartBackingPlacement(reservedData, plan.moduleSize, backingSize);
    if (!smartOrigin) {
      throw new LogoFinderOverlapError(OVERLAP_MESSAGES.smart);
    }
    backingX = plan.margin + smartOrigin.x;
    backingY = plan.margin + smartOrigin.y;
  } else if (logoPosition === 'top') {
    backingY = plan.margin;
  } else if (logoPosition === 'bottom') {
    backingY = plan.margin + plan.moduleSize - backingSize;
  } else {
    backingY = (plan.moduleCount - backingSize) / 2;
  }

  const logo = {
    x: backingX + padding,
    y: backingY + padding,
    size: logoBoxSize,
  };
  const backing = {
    x: backingX,
    y: backingY,
    size: backingSize,
  };

  if (
    backing.x < 0
    || backing.y < 0
    || backing.x + backing.size > plan.moduleCount
    || backing.y + backing.size > plan.moduleCount
  ) {
    throw new Error('The logo backing must fit inside the QR image.');
  }

  if (
    logoPosition === 'smart'
    && (
      backing.x < plan.margin
      || backing.y < plan.margin
      || backing.x + backing.size > plan.margin + plan.moduleSize
      || backing.y + backing.size > plan.margin + plan.moduleSize
    )
  ) {
    throw new Error('The smart logo backing must stay inside the QR matrix.');
  }

  const backingBounds = {
    x: backing.x,
    y: backing.y,
    width: backing.size,
    height: backing.size,
  };
  const overlapKind = getFunctionalOverlapKind(reservedData, plan.moduleSize, plan.margin, backingBounds);
  if (overlapKind) {
    throw new LogoFinderOverlapError(OVERLAP_MESSAGES[overlapKind]);
  }

  return {
    moduleCount: plan.moduleCount,
    outputSize: plan.outputSize,
    scale: plan.scale,
    logoPosition,
    logoSize,
    logoPadding,
    logo,
    backing,
  };
}

function assertLogoGeometry(geometry) {
  const rectangles = [geometry?.logo, geometry?.backing];
  if (
    !geometry
    || !Number.isInteger(geometry.moduleCount)
    || !Number.isInteger(geometry.outputSize)
    || !Number.isFinite(geometry.scale)
    || geometry.scale <= 0
    || Math.abs(geometry.moduleCount * geometry.scale - geometry.outputSize) > 0.000001
    || rectangles.some((rectangle) => (
      !rectangle
      || !Number.isFinite(rectangle.x)
      || !Number.isFinite(rectangle.y)
      || !Number.isFinite(rectangle.size)
      || rectangle.size <= 0
    ))
    || geometry.backing.x < 0
    || geometry.backing.y < 0
    || geometry.backing.x + geometry.backing.size > geometry.moduleCount
    || geometry.backing.y + geometry.backing.size > geometry.moduleCount
    || geometry.logo.x < geometry.backing.x
    || geometry.logo.y < geometry.backing.y
    || geometry.logo.x + geometry.logo.size > geometry.backing.x + geometry.backing.size
    || geometry.logo.y + geometry.logo.size > geometry.backing.y + geometry.backing.size
  ) {
    throw new Error('The calculated logo geometry is invalid.');
  }
}

export async function applyLogoToPng(qrDataUrl, logoDataUrl, geometry) {
  if (!LOGO_DATA_URL_PATTERN.test(logoDataUrl)) throw new Error('The logo image is invalid.');
  assertLogoGeometry(geometry);
  const [qrImage, logoImage] = await Promise.all([loadImage(qrDataUrl), loadImage(logoDataUrl)]);
  if (qrImage.naturalWidth !== geometry.outputSize || qrImage.naturalHeight !== geometry.outputSize) {
    throw new Error('The QR image dimensions do not match the calculated logo placement.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = qrImage.naturalWidth;
  canvas.height = qrImage.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The logo could not be drawn on the QR code.');

  context.drawImage(qrImage, 0, 0);
  context.fillStyle = '#ffffff';
  context.fillRect(
    geometry.backing.x * geometry.scale,
    geometry.backing.y * geometry.scale,
    geometry.backing.size * geometry.scale,
    geometry.backing.size * geometry.scale,
  );

  const logoBoxPixels = geometry.logo.size * geometry.scale;
  const imageScale = Math.min(logoBoxPixels / logoImage.naturalWidth, logoBoxPixels / logoImage.naturalHeight);
  const width = logoImage.naturalWidth * imageScale;
  const height = logoImage.naturalHeight * imageScale;
  context.drawImage(
    logoImage,
    geometry.logo.x * geometry.scale + (logoBoxPixels - width) / 2,
    geometry.logo.y * geometry.scale + (logoBoxPixels - height) / 2,
    width,
    height,
  );
  return canvas.toDataURL('image/png');
}

export function applyLogoToSvg(svg, logoDataUrl, geometry) {
  if (!LOGO_DATA_URL_PATTERN.test(logoDataUrl)) throw new Error('The logo image is invalid.');
  assertLogoGeometry(geometry);
  if (typeof svg !== 'string') throw new Error('The generated SVG markup is invalid.');
  const viewBox = svg.match(/\bviewBox="([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)"/);
  if (!viewBox) throw new Error('The generated SVG has no usable viewBox.');

  const [, minX, minY, viewWidth, viewHeight] = viewBox.map(Number);
  if (viewWidth !== geometry.moduleCount || viewHeight !== geometry.moduleCount) {
    throw new Error('The SVG dimensions do not match the calculated logo placement.');
  }
  if (!/<svg\b/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) {
    throw new Error('The generated SVG is missing its closing </svg> tag.');
  }
  const logoMarkup = `<g data-quickqr-logo="true"><rect x="${minX + geometry.backing.x}" y="${minY + geometry.backing.y}" width="${geometry.backing.size}" height="${geometry.backing.size}" fill="#ffffff"/><image x="${minX + geometry.logo.x}" y="${minY + geometry.logo.y}" width="${geometry.logo.size}" height="${geometry.logo.size}" href="${logoDataUrl}" preserveAspectRatio="xMidYMid meet"/></g>`;

  return svg.replace(/<\/svg>\s*$/i, `${logoMarkup}</svg>`);
}
