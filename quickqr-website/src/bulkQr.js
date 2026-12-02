import { buildQrContent, validateForm } from './qrContent.js';

export const MAX_BULK_ENTRIES = 50;
export const MAX_BULK_CSV_BYTES = 1024 * 1024;
export const BULK_CSV_REQUIRED_COLUMNS = ['type', 'content'];

const OPTIONAL_COLUMNS = new Set([
  'label',
  'subject',
  'message',
  'security',
  'password',
  'hidden',
  'organization',
  'contactphone',
  'contactemail',
  'contactwebsite',
]);
const QR_TYPE_CONTENT_FIELDS = {
  text: 'text',
  website: 'website',
  video: 'video',
  email: 'email',
  phone: 'phone',
  wifi: 'ssid',
  contact: 'fullName',
};
const VALID_TYPES = new Set(Object.keys(QR_TYPE_CONTENT_FIELDS));

export const BULK_INITIAL_VALUES = {
  text: '',
  website: '',
  video: '',
  email: '',
  subject: '',
  message: '',
  phone: '',
  ssid: '',
  security: 'WPA',
  password: '',
  hidden: false,
  fullName: '',
  organization: '',
  contactPhone: '',
  contactEmail: '',
  contactWebsite: '',
};

function createId() {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createBulkEntry({ type = 'text', content = '', label = '', extras = {} } = {}) {
  const values = { ...BULK_INITIAL_VALUES, ...extras };
  const contentField = QR_TYPE_CONTENT_FIELDS[type];
  if (contentField) values[contentField] = content;
  return { id: createId(), type, label, values, content, status: 'invalid', errors: [] };
}

function parseCsvRows(csv) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  let afterQuote = false;
  let line = 1;
  let rowLine = 1;
  let rowHasData = false;

  const finishRow = () => {
    if (rowHasData || cell || row.length) rows.push({ cells: [...row, cell], line: rowLine });
    row = [];
    cell = '';
    afterQuote = false;
    rowHasData = false;
    rowLine = line + 1;
  };

  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (inQuotes) {
      if (character === '"') {
        if (csv[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        cell += character;
        if (character === '\n') line += 1;
        else if (character === '\r' && csv[index + 1] !== '\n') line += 1;
      }
      continue;
    }

    if (afterQuote && character !== ',' && character !== '\r' && character !== '\n') {
      throw new Error(`Unexpected character after a quoted field on line ${line}.`);
    }
    if (character === '"') {
      if (cell) throw new Error(`Unexpected quote in an unquoted field on line ${line}.`);
      inQuotes = true;
      rowHasData = true;
    } else if (character === ',') {
      row.push(cell);
      cell = '';
      afterQuote = false;
      rowHasData = true;
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && csv[index + 1] === '\n') index += 1;
      finishRow();
      line += 1;
      rowLine = line;
    } else {
      cell += character;
      if (character.trim()) rowHasData = true;
    }
  }

  if (inQuotes) throw new Error(`Unclosed quoted field starting on line ${rowLine}.`);
  if (rowHasData || cell || row.length) finishRow();
  return rows.filter(({ cells }) => cells.some((value) => value.trim()));
}

function getCsvValue(row, headers, name) {
  const columnIndex = headers.indexOf(name);
  return columnIndex < 0 ? '' : row.cells[columnIndex].trim();
}

function valuesFromCsvRow(row, headers, type, content) {
  const extras = {};
  for (const column of OPTIONAL_COLUMNS) {
    if (column === 'label') continue;
    const value = getCsvValue(row, headers, column);
    if (!value) continue;
    if (column === 'hidden') {
      if (!['true', 'false'].includes(value.toLowerCase())) {
        extras.hidden = value;
      } else {
        extras.hidden = value.toLowerCase() === 'true';
      }
    } else if (column === 'contactphone') extras.contactPhone = value;
    else if (column === 'contactemail') extras.contactEmail = value;
    else if (column === 'contactwebsite') extras.contactWebsite = value;
    else extras[column] = value;
  }
  const entry = createBulkEntry({
    type,
    content,
    label: getCsvValue(row, headers, 'label'),
    extras,
  });
  entry.sourceLine = row.line;
  return entry;
}

export function validateBulkEntries(entries) {
  const seenPayloads = new Set();
  return entries.map((entry) => {
    const errors = [];
    if (!VALID_TYPES.has(entry.type)) {
      errors.push(`Unsupported QR type "${entry.type}". Choose text, website, video, email, phone, wifi, or contact.`);
      return { ...entry, status: 'invalid', errors, payload: '' };
    }

    if (typeof entry.values.hidden !== 'boolean') errors.push('Hidden must be true or false.');
    if (!['WPA', 'WEP', 'nopass'].includes(entry.values.security)) {
      errors.push('Security must be WPA, WEP, or nopass.');
    }
    const validation = validateForm(entry.type, entry.values);
    errors.push(...Object.values(validation.errors));
    const payload = errors.length === 0 ? buildQrContent(entry.type, entry.values) : '';
    if (payload && seenPayloads.has(`${entry.type}\u0000${payload}`)) {
      errors.push('This entry duplicates an earlier valid entry.');
    } else if (payload) {
      seenPayloads.add(`${entry.type}\u0000${payload}`);
    }
    return {
      ...entry,
      status: errors.length ? 'invalid' : 'valid',
      errors,
      payload,
    };
  });
}

export function parseBulkCsv(csv) {
  if (typeof csv !== 'string' || !csv.trim()) {
    throw new Error('The CSV file is empty. Add a header row and at least one entry.');
  }
  if (new TextEncoder().encode(csv).length > MAX_BULK_CSV_BYTES) {
    throw new Error('The CSV file is too large. Keep it under 1 MB.');
  }

  const rows = parseCsvRows(csv.replace(/^\uFEFF/, ''));
  if (rows.length < 2) throw new Error('The CSV needs a header row and at least one entry.');
  const headers = rows[0].cells.map((header) => header.trim().toLowerCase());
  if (headers.some((header) => !header)) throw new Error('Every CSV column must have a header.');
  if (new Set(headers).size !== headers.length) throw new Error('CSV column names must be unique.');

  const missing = BULK_CSV_REQUIRED_COLUMNS.filter((column) => !headers.includes(column));
  if (missing.length) {
    throw new Error(`CSV is missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`);
  }
  const unsupported = headers.filter(
    (header) => !BULK_CSV_REQUIRED_COLUMNS.includes(header) && !OPTIONAL_COLUMNS.has(header),
  );
  if (unsupported.length) throw new Error(`Unsupported CSV column${unsupported.length > 1 ? 's' : ''}: ${unsupported.join(', ')}.`);

  const dataRows = rows.slice(1);
  if (dataRows.length > MAX_BULK_ENTRIES) {
    throw new Error(`A batch can contain at most ${MAX_BULK_ENTRIES} entries.`);
  }

  const entries = dataRows.map((row) => {
    if (row.cells.length !== headers.length) {
      throw new Error(`Line ${row.line} has ${row.cells.length} columns; expected ${headers.length}.`);
    }
    return valuesFromCsvRow(
      row,
      headers,
      getCsvValue(row, headers, 'type').toLowerCase(),
      getCsvValue(row, headers, 'content'),
    );
  });
  return validateBulkEntries(entries);
}

export async function generateBulkQrEntries(
  entries,
  settings,
  generateAssets,
  { onProgress = () => {}, isCancelled = () => false } = {},
) {
  const validEntries = entries.filter((entry) => entry.status === 'valid');
  const results = [];

  for (const entry of validEntries) {
    if (isCancelled()) return { results, cancelled: true };
    let result;
    try {
      const assets = await generateAssets(entry.payload, settings, { includeSvg: false });
      result = {
        ...entry,
        ...assets,
        generationSettings: settings,
        generationStatus: 'generated',
        generationError: '',
      };
    } catch (error) {
      result = {
        ...entry,
        generationStatus: 'failed',
        generationError: error instanceof Error ? error.message : 'This QR code could not be generated.',
      };
    }
    results.push(result);
    onProgress({ completed: results.length, total: validEntries.length, result });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return { results, cancelled: false };
}

export function downloadQrAsset(asset, format, filename, {
  documentRef = document,
  urlApi = URL,
  BlobConstructor = Blob,
  schedule = setTimeout,
} = {}) {
  let downloadUrl;
  let revokeUrl = false;
  if (format === 'png' && typeof asset?.pngDataUrl === 'string' && asset.pngDataUrl.startsWith('data:image/png;base64,')) {
    downloadUrl = asset.pngDataUrl;
  } else if (format === 'svg' && typeof asset?.svgMarkup === 'string' && asset.svgMarkup.includes('<svg')) {
    downloadUrl = urlApi.createObjectURL(new BlobConstructor([asset.svgMarkup], { type: 'image/svg+xml;charset=utf-8' }));
    revokeUrl = true;
  } else {
    throw new Error(`The ${format.toUpperCase()} export is not available for this QR code.`);
  }

  let anchor;
  try {
    anchor = documentRef.createElement('a');
    anchor.href = downloadUrl;
    anchor.download = filename;
    anchor.hidden = true;
    documentRef.body.appendChild(anchor);
    anchor.click();
  } catch (error) {
    if (revokeUrl) urlApi.revokeObjectURL(downloadUrl);
    throw error;
  } finally {
    anchor?.remove();
  }
  if (revokeUrl) schedule(() => urlApi.revokeObjectURL(downloadUrl), 1000);
}
