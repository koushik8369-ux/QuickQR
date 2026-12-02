import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createBulkEntry,
  downloadQrAsset,
  generateBulkQrEntries,
  MAX_BULK_ENTRIES,
  parseBulkCsv,
  validateBulkEntries,
} from './bulkQr.js';
import { generateQrAssets } from './qrAssets.js';

test('requires a non-empty CSV with the required columns and reports malformed quoting', () => {
  assert.throws(() => parseBulkCsv(''), /CSV file is empty/);
  assert.throws(() => parseBulkCsv('type,content'), /header row and at least one entry/);
  assert.throws(() => parseBulkCsv('content\nHello'), /missing required column: type/);
  assert.throws(() => parseBulkCsv('type,content\ntext,"unfinished'), /Unclosed quoted field/);
  assert.throws(() => parseBulkCsv('type,content\ntext,"quoted"tail'), /Unexpected character after a quoted field/);
  assert.throws(() => parseBulkCsv('type,content\ntext,hello,extra'), /expected 2/);
});

test('parses quoted CSV values and applies shared validation to mixed entries', () => {
  const entries = parseBulkCsv([
    'type,content,label',
    'text,"A, quoted ""hello""",Greeting',
    'website,https://example.com,Website',
    'website,not-a-url,Bad link',
    'phone,123,Short phone',
  ].join('\r\n'));

  assert.equal(entries.length, 4);
  assert.equal(entries[0].payload, 'A, quoted "hello"');
  assert.equal(entries[0].status, 'valid');
  assert.equal(entries[1].status, 'valid');
  assert.equal(entries[2].status, 'invalid');
  assert.equal(entries[3].status, 'invalid');
  assert.ok(entries[2].errors.length > 0);
  assert.ok(entries[2].sourceLine > 0);
});

test('marks later duplicate entries invalid and permits a corrected unique value', () => {
  const duplicates = parseBulkCsv('type,content\ntext,Same value\ntext,Same value');
  assert.equal(duplicates[0].status, 'valid');
  assert.equal(duplicates[1].status, 'invalid');
  assert.match(duplicates[1].errors[0], /duplicates an earlier valid entry/);

  const corrected = validateBulkEntries([
    duplicates[0],
    createBulkEntry({ type: 'text', content: 'Different value' }),
  ]);
  assert.deepEqual(corrected.map(({ status }) => status), ['valid', 'valid']);
});

test('validates extended Wi-Fi and contact CSV fields without dropping values', () => {
  const entries = parseBulkCsv([
    'type,content,security,password,hidden',
    'wifi,Guest,nopass,,true',
  ].join('\n'));
  assert.equal(entries[0].status, 'valid');
  assert.equal(entries[0].payload, 'WIFI:T:nopass;S:Guest;H:true;;');

  const invalidHidden = parseBulkCsv('type,content,hidden\nwifi,Guest,maybe');
  assert.equal(invalidHidden[0].status, 'invalid');
  assert.match(invalidHidden[0].errors.join(' '), /Hidden must be true or false/);
});

test('rejects CSV batches beyond the safe entry limit', () => {
  const csv = `type,content\n${Array.from(
    { length: MAX_BULK_ENTRIES + 1 },
    (_, index) => `text,entry-${index}`,
  ).join('\n')}`;
  assert.throws(() => parseBulkCsv(csv), new RegExp(`at most ${MAX_BULK_ENTRIES} entries`));
});

test('generates valid entries in responsive steps and records individual failures', async () => {
  const entries = validateBulkEntries([
    createBulkEntry({ type: 'text', content: 'one' }),
    createBulkEntry({ type: 'text', content: '' }),
    createBulkEntry({ type: 'text', content: 'two' }),
  ]);
  const settings = { style: 'square' };
  const updates = [];
  const batch = await generateBulkQrEntries(entries, settings, async (payload, _settings, options) => {
    if (payload === 'two') throw new Error('test render failure');
    return {
      pngDataUrl: `data:image/png;base64,${payload}`,
      ...(options.includeSvg ? { svgMarkup: `<svg>${payload}</svg>` } : {}),
    };
  }, { onProgress: (progress) => updates.push(progress.completed) });

  assert.equal(batch.cancelled, false);
  assert.deepEqual(updates, [1, 2]);
  assert.equal(batch.results.length, 2);
  assert.equal(batch.results[0].generationStatus, 'generated');
  assert.equal(batch.results[0].pngDataUrl, 'data:image/png;base64,one');
  assert.equal('svgMarkup' in batch.results[0], false);
  assert.equal(batch.results[0].generationSettings, settings);
  assert.equal(batch.results[1].generationStatus, 'failed');
  assert.equal(batch.results[1].generationError, 'test render failure');
});

test('uses the shared QR renderer to create PNG and SVG assets with active style settings', async () => {
  const previousDocument = globalThis.document;
  let canvasCreations = 0;
  const context = {
    fillStyle: '',
    fillRect() {},
    save() {},
    scale() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    closePath() {},
    arc() {},
    fill() {},
  };
  globalThis.document = {
    createElement: () => {
      canvasCreations += 1;
      return {
        width: 0,
        height: 0,
        getContext: () => context,
        toDataURL: () => 'data:image/png;base64,cXVpY2txcg==',
      };
    },
  };
  try {
    const assets = await generateQrAssets('bulk export test', {
      size: 128,
      quietZone: 2,
      qrStyle: 'rounded',
      foreground: '#39FF14',
      background: '#071A12',
      transparentBackground: false,
      logoEnabled: false,
      logoDataUrl: '',
    });
    assert.match(assets.pngDataUrl, /^data:image\/png;base64,/);
    assert.match(assets.svgMarkup, /<svg/);
    assert.match(assets.svgMarkup, /<rect/);
    assert.equal(assets.svgError, '');
    assert.equal(canvasCreations, 1);

    const pngOnly = await generateQrAssets('bulk export test', {
      size: 128,
      quietZone: 2,
      qrStyle: 'rounded',
      foreground: '#39FF14',
      background: '#071A12',
      transparentBackground: false,
      logoEnabled: false,
      logoDataUrl: '',
    }, { includeSvg: false });
    assert.match(pngOnly.pngDataUrl, /^data:image\/png;base64,/);
    assert.equal(pngOnly.svgMarkup, '');
    assert.equal(canvasCreations, 2);

    const svgOnly = await generateQrAssets('bulk export test', {
      size: 128,
      quietZone: 2,
      qrStyle: 'rounded',
      foreground: '#39FF14',
      background: '#071A12',
      transparentBackground: false,
      logoEnabled: false,
      logoDataUrl: '',
    }, { includePng: false });
    assert.equal(svgOnly.pngDataUrl, '');
    assert.match(svgOnly.svgMarkup, /<svg/);
    assert.equal(canvasCreations, 2);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('starts individual PNG and SVG downloads and reports missing assets', () => {
  const downloads = [];
  const scheduled = [];
  const revoked = [];
  const documentRef = {
    body: { appendChild: (anchor) => downloads.push(anchor) },
    createElement: () => ({
      click() { this.clicked = true; },
      remove() { this.removed = true; },
    }),
  };
  const urlApi = {
    createObjectURL: () => 'blob:bulk-test',
    revokeObjectURL: (url) => revoked.push(url),
  };

  downloadQrAsset(
    { pngDataUrl: 'data:image/png;base64,cXVpY2txcg==' },
    'png',
    'single.png',
    { documentRef, urlApi, schedule: (callback) => scheduled.push(callback) },
  );
  downloadQrAsset(
    { svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
    'svg',
    'single.svg',
    { documentRef, urlApi, schedule: (callback) => scheduled.push(callback) },
  );

  assert.equal(downloads[0].href, 'data:image/png;base64,cXVpY2txcg==');
  assert.equal(downloads[0].download, 'single.png');
  assert.equal(downloads[1].href, 'blob:bulk-test');
  assert.equal(downloads[1].download, 'single.svg');
  assert.ok(downloads.every((anchor) => anchor.clicked && anchor.removed));
  assert.throws(
    () => downloadQrAsset({}, 'png', 'missing.png', { documentRef, urlApi }),
    /PNG export is not available/,
  );
  const failingDocument = {
    body: { appendChild() {} },
  };
  let failedAnchor;
  failingDocument.createElement = () => {
    failedAnchor = {
      click() { throw new Error('browser denied download'); },
      remove() { this.removed = true; },
    };
    return failedAnchor;
  };
  assert.throws(
    () => downloadQrAsset(
      { svgMarkup: '<svg></svg>' },
      'svg',
      'blocked.svg',
      { documentRef: failingDocument, urlApi },
    ),
    /browser denied download/,
  );
  assert.equal(failedAnchor.removed, true);
  assert.deepEqual(revoked, ['blob:bulk-test']);
  scheduled.forEach((callback) => callback());
  assert.deepEqual(revoked, ['blob:bulk-test', 'blob:bulk-test']);
});
