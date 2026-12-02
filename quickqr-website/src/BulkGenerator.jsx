import { useEffect, useRef, useState } from 'react';
import {
  createBulkEntry,
  downloadQrAsset,
  generateBulkQrEntries,
  MAX_BULK_CSV_BYTES,
  MAX_BULK_ENTRIES,
  parseBulkCsv,
  validateBulkEntries,
} from './bulkQr.js';
import { generateQrAssets } from './qrAssets.js';

const TYPES = [
  ['text', 'Text'],
  ['website', 'Website URL'],
  ['video', 'Video URL'],
  ['email', 'Email'],
  ['phone', 'Phone'],
  ['wifi', 'Wi-Fi'],
  ['contact', 'Contact'],
];
const CONTENT_LABELS = {
  text: 'Text to encode',
  website: 'Website URL',
  video: 'Video URL',
  email: 'Email address',
  phone: 'Phone number',
  wifi: 'Network name',
  contact: 'Contact name',
};
const DEFAULT_EXTRAS = {
  subject: '',
  message: '',
  security: 'WPA',
  password: '',
  hidden: false,
  organization: '',
  contactPhone: '',
  contactEmail: '',
  contactWebsite: '',
};

function ExtraFields({ type, values, onChange, idPrefix, disabled = false }) {
  const field = (name, label, options = {}) => (
    <label className="bulk-field" htmlFor={`${idPrefix}-${name}`} key={name}>
      <span>{label}</span>
      {options.multiline ? (
        <textarea
          id={`${idPrefix}-${name}`}
          className="form-control"
          rows="2"
          value={values[name] ?? ''}
          disabled={disabled}
          onChange={(event) => onChange(name, event.target.value)}
        />
      ) : (
        <input
          id={`${idPrefix}-${name}`}
          className="form-control"
          type="text"
          value={values[name] ?? ''}
          disabled={disabled}
          onChange={(event) => onChange(name, event.target.value)}
        />
      )}
    </label>
  );

  if (type === 'email') {
    return (
      <div className="bulk-extra-fields">
        {field('subject', 'Email subject (optional)')}
        {field('message', 'Email message (optional)', { multiline: true })}
      </div>
    );
  }
  if (type === 'wifi') {
    return (
      <div className="bulk-extra-fields">
        <label className="bulk-field" htmlFor={`${idPrefix}-security`}>
          <span>Security</span>
          <select
            id={`${idPrefix}-security`}
            className="form-control"
            value={values.security ?? ''}
            disabled={disabled}
            onChange={(event) => onChange('security', event.target.value)}
          >
            {!['WPA', 'WEP', 'nopass'].includes(values.security) && (
              <option value={values.security}>{values.security || 'Choose security'}</option>
            )}
            <option value="WPA">WPA / WPA2</option>
            <option value="WEP">WEP</option>
            <option value="nopass">Open network</option>
          </select>
        </label>
        {(values.security !== 'nopass' || values.password) && field('password', 'Wi-Fi password')}
        <label className="bulk-checkbox">
          <input
            type="checkbox"
            checked={values.hidden === true}
            disabled={disabled}
            onChange={(event) => onChange('hidden', event.target.checked)}
          />
          Hidden network
        </label>
      </div>
    );
  }
  if (type === 'contact') {
    return (
      <div className="bulk-extra-fields">
        {field('organization', 'Organization (optional)')}
        {field('contactPhone', 'Phone (optional)')}
        {field('contactEmail', 'Email (optional)')}
        {field('contactWebsite', 'Website (optional)')}
      </div>
    );
  }
  return null;
}

function typeLabel(type) {
  return TYPES.find(([id]) => id === type)?.[1] ?? type;
}

function safeFilename(entry) {
  const base = (entry.label || entry.content || typeLabel(entry.type))
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'quickqr';
}

function BulkGenerator({ settings }) {
  const [entries, setEntries] = useState([]);
  const [manualType, setManualType] = useState('text');
  const [manualContent, setManualContent] = useState('');
  const [manualLabel, setManualLabel] = useState('');
  const [manualExtras, setManualExtras] = useState(DEFAULT_EXTRAS);
  const [results, setResults] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const runId = useRef(0);
  const entriesRef = useRef([]);

  useEffect(() => () => { runId.current += 1; }, []);

  const addEntries = (incoming) => {
    const current = entriesRef.current;
    if (current.length + incoming.length > MAX_BULK_ENTRIES) return false;
    const next = validateBulkEntries([...current, ...incoming]);
    entriesRef.current = next;
    setEntries(next);
    setResults([]);
    setSelectedIds([]);
    return true;
  };

  const updateEntry = (id, changes) => {
    const next = validateBulkEntries(entriesRef.current.map((entry) => {
      if (entry.id !== id) return entry;
      const updated = { ...entry, ...changes };
      const rebuilt = createBulkEntry({
        type: updated.type,
        content: updated.content,
        label: updated.label,
        extras: { ...entry.values, ...changes.values },
      });
      return { ...updated, ...rebuilt, id: entry.id, sourceLine: entry.sourceLine };
    }));
    entriesRef.current = next;
    setEntries(next);
    setResults([]);
    setSelectedIds([]);
  };

  const handleAddEntry = (event) => {
    event.preventDefault();
    if (entriesRef.current.length >= MAX_BULK_ENTRIES) {
      setError(`A batch can contain at most ${MAX_BULK_ENTRIES} entries.`);
      return;
    }
    const entry = createBulkEntry({
      type: manualType,
      content: manualContent,
      label: manualLabel,
      extras: manualExtras,
    });
    if (!addEntries([entry])) {
      setError(`A batch can contain at most ${MAX_BULK_ENTRIES} entries.`);
      return;
    }
    setManualContent('');
    setManualLabel('');
    setManualExtras(DEFAULT_EXTRAS);
    setError('');
    setFeedback('Entry added. Review its validation status below.');
  };

  const handleCsvImport = async (event) => {
    const [file] = event.target.files ?? [];
    event.target.value = '';
    if (!file) return;
    setError('');
    setFeedback('');
    try {
      if (file.size > MAX_BULK_CSV_BYTES) {
        throw new Error('This CSV is larger than 1 MB. Choose a smaller file and try again.');
      }
      const imported = parseBulkCsv(await file.text());
      if (entriesRef.current.length + imported.length > MAX_BULK_ENTRIES) {
        throw new Error(`This import would exceed the ${MAX_BULK_ENTRIES}-entry batch limit.`);
      }
      if (!addEntries(imported)) {
        throw new Error(`This import would exceed the ${MAX_BULK_ENTRIES}-entry batch limit.`);
      }
      setFeedback(`Imported ${imported.length} entr${imported.length === 1 ? 'y' : 'ies'}. Review each validation status before generating.`);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'The CSV file could not be imported.');
    }
  };

  const handleRemoveEntry = (id) => {
    const next = validateBulkEntries(entriesRef.current.filter((entry) => entry.id !== id));
    entriesRef.current = next;
    setEntries(next);
    setResults([]);
    setSelectedIds([]);
    setFeedback('Entry removed.');
  };

  const handleGenerate = async () => {
    const validated = validateBulkEntries(entries);
    entriesRef.current = validated;
    setEntries(validated);
    const validCount = validated.filter((entry) => entry.status === 'valid').length;
    if (!validCount) {
      setError('There are no valid entries to generate. Correct at least one entry first.');
      return;
    }

    const currentRun = runId.current + 1;
    runId.current = currentRun;
    setGenerating(true);
    setResults([]);
    setSelectedIds([]);
    setError('');
    setFeedback('');
    setProgress({ completed: 0, total: validCount });

    const { cancelled, results: generatedResults } = await generateBulkQrEntries(
      validated,
      settings,
      generateQrAssets,
      {
        isCancelled: () => runId.current !== currentRun,
        onProgress: ({ completed, total, result }) => {
          if (runId.current !== currentRun) return;
          setProgress({ completed, total });
          setResults((current) => [...current, result]);
        },
      },
    );
    if (runId.current !== currentRun) return;

    setGenerating(false);
    if (cancelled) {
      setFeedback('Generation stopped. Any completed QR codes remain available below.');
      return;
    }
    setFeedback(
      generatedResults.some((result) => result.generationStatus === 'failed')
        ? `Generation finished. Some entries could not be generated; see the error shown on each QR card.`
        : `Generation finished for ${validCount} valid entr${validCount === 1 ? 'y' : 'ies'}.`,
    );
  };

  const handleDownload = async (result, format) => {
    try {
      let exportResult = result;
      if (format === 'svg' && !result.svgMarkup) {
        const svgAssets = await generateQrAssets(
          result.payload,
          result.generationSettings,
          { includePng: false },
        );
        if (svgAssets.svgError) throw new Error(svgAssets.svgError);
        exportResult = { ...result, ...svgAssets };
      }
      downloadQrAsset(exportResult, format, `${safeFilename(result)}.${format}`);
      setFeedback(`Download requested: ${safeFilename(result)}.${format}.`);
      setError('');
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'The download could not be started.');
    }
  };

  const toggleSelection = (id) => {
    setSelectedIds((current) => current.includes(id)
      ? current.filter((selectedId) => selectedId !== id)
      : [...current, id]);
  };

  const toggleAllSelection = () => {
    setSelectedIds((current) => (
      current.length === results.filter((result) => result.pngDataUrl).length
        ? []
        : results.filter((result) => result.pngDataUrl).map((result) => result.id)
    ));
  };

  const handleDownloadSelected = () => {
    const selected = results.filter((result) => result.pngDataUrl && selectedIds.includes(result.id));
    let requested = 0;
    const failures = [];
    selected.forEach((result) => {
      try {
        downloadQrAsset(result, 'png', `${safeFilename(result)}.png`);
        requested += 1;
      } catch (downloadError) {
        failures.push(downloadError instanceof Error ? downloadError.message : 'A download could not be started.');
      }
    });
    if (failures.length) setError(failures.join(' '));
    setFeedback(
      requested
        ? `Submitted ${requested} PNG download request${requested === 1 ? '' : 's'}; allow multiple downloads if your browser asks.`
        : 'No PNG download requests could be started.',
    );
  };

  const validCount = entries.filter((entry) => entry.status === 'valid').length;
  const selectableCount = results.filter((result) => result.pngDataUrl).length;

  return (
    <section className="bulk-card reveal" aria-labelledby="bulk-title">
      <div className="bulk-heading">
        <div>
          <p className="eyebrow">STEP 04.7</p>
          <h2 id="bulk-title">Bulk QR Generator</h2>
          <p className="bulk-intro">
            Add up to {MAX_BULK_ENTRIES} entries manually or import a CSV. Generated codes use the current QR style,
            colours, quiet zone, transparency, and logo settings above.
          </p>
        </div>
        <span className="bulk-count" aria-live="polite">{entries.length} / {MAX_BULK_ENTRIES}</span>
      </div>

      <div className="bulk-import-row">
        <label className="bulk-file-label" htmlFor="bulk-csv">
          Import CSV
          <input
            id="bulk-csv"
            className="form-control bulk-file-input"
            type="file"
            accept=".csv,text/csv"
            disabled={generating || entries.length >= MAX_BULK_ENTRIES}
            onChange={handleCsvImport}
          />
        </label>
        <p className="bulk-csv-help">
          Required columns: <code>type,content</code>. Optional: <code>label,subject,message,security,password,hidden,organization,contactPhone,contactEmail,contactWebsite</code>.
          Types: text, website, video, email, phone, wifi, contact. CSV limit: 1 MB.
        </p>
      </div>

      <details className="bulk-example">
        <summary>CSV format example</summary>
        <code>type,content,label<br />text,Hello world,Welcome<br />website,https://example.com,Website</code>
      </details>

      <form className="bulk-manual-form" onSubmit={handleAddEntry}>
        <h3>Add an entry</h3>
        <div className="bulk-manual-grid">
          <label className="bulk-field" htmlFor="bulk-manual-type">
            <span>QR content type</span>
            <select
              id="bulk-manual-type"
              className="form-control"
              value={manualType}
              disabled={generating || entries.length >= MAX_BULK_ENTRIES}
              onChange={(event) => setManualType(event.target.value)}
            >
              {TYPES.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
            </select>
          </label>
          <label className="bulk-field" htmlFor="bulk-manual-content">
            <span>{CONTENT_LABELS[manualType]}</span>
            <input
              id="bulk-manual-content"
              className="form-control"
              type="text"
              value={manualContent}
              disabled={generating || entries.length >= MAX_BULK_ENTRIES}
              onChange={(event) => setManualContent(event.target.value)}
            />
          </label>
          <label className="bulk-field" htmlFor="bulk-manual-label">
            <span>Label (optional)</span>
            <input
              id="bulk-manual-label"
              className="form-control"
              type="text"
              value={manualLabel}
              disabled={generating || entries.length >= MAX_BULK_ENTRIES}
              onChange={(event) => setManualLabel(event.target.value)}
            />
          </label>
        </div>
        <ExtraFields
          type={manualType}
          values={manualExtras}
          idPrefix="bulk-manual"
          disabled={generating || entries.length >= MAX_BULK_ENTRIES}
          onChange={(name, value) => setManualExtras((current) => ({ ...current, [name]: value }))}
        />
        <button
          className="button button-download"
          type="submit"
          disabled={generating || entries.length >= MAX_BULK_ENTRIES}
        >
          Add entry
        </button>
      </form>

      {entries.length > 0 && (
        <div className="bulk-entry-section">
          <div className="bulk-subheading">
            <h3>Entries</h3>
            <span>{validCount} valid · {entries.length - validCount} need attention</span>
          </div>
          <ol className="bulk-entry-list">
            {entries.map((entry, index) => (
              <li className="bulk-entry" key={entry.id}>
                <div className="bulk-entry-top">
                  <span className="bulk-entry-number">Entry {index + 1}{entry.sourceLine ? ` · CSV line ${entry.sourceLine}` : ''}</span>
                  <span className={`bulk-validation ${entry.status}`} role="status">
                    {entry.status === 'valid' ? 'Valid' : 'Needs attention'}
                  </span>
                </div>
                <div className="bulk-manual-grid bulk-entry-fields">
                  <label className="bulk-field" htmlFor={`bulk-${entry.id}-type`}>
                    <span>QR content type</span>
                    <select
                      id={`bulk-${entry.id}-type`}
                      className="form-control"
                      value={entry.type}
                      disabled={generating}
                      onChange={(event) => {
                        const next = createBulkEntry({
                          type: event.target.value,
                          content: entry.content,
                          label: entry.label,
                          extras: entry.values,
                        });
                        updateEntry(entry.id, { ...next, id: entry.id });
                      }}
                    >
                      {!TYPES.some(([id]) => id === entry.type) && <option value={entry.type}>{entry.type || 'Choose a type'}</option>}
                      {TYPES.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
                    </select>
                  </label>
                  <label className="bulk-field" htmlFor={`bulk-${entry.id}-content`}>
                    <span>{CONTENT_LABELS[entry.type] ?? 'Content'}</span>
                    <input
                      id={`bulk-${entry.id}-content`}
                      className="form-control"
                      type="text"
                      value={entry.content}
                      disabled={generating}
                      onChange={(event) => updateEntry(entry.id, { content: event.target.value })}
                    />
                  </label>
                  <label className="bulk-field" htmlFor={`bulk-${entry.id}-label`}>
                    <span>Label (optional)</span>
                    <input
                      id={`bulk-${entry.id}-label`}
                      className="form-control"
                      type="text"
                      value={entry.label}
                      disabled={generating}
                      onChange={(event) => updateEntry(entry.id, { label: event.target.value })}
                    />
                  </label>
                </div>
                <ExtraFields
                  type={entry.type}
                  values={entry.values}
                  idPrefix={`bulk-${entry.id}`}
                  disabled={generating}
                  onChange={(name, value) => updateEntry(entry.id, {
                    values: { ...entry.values, [name]: value },
                  })}
                />
                {entry.errors.length > 0 && (
                  <ul className="bulk-entry-errors" aria-label={`Validation errors for entry ${index + 1}`}>
                    {entry.errors.map((message) => <li key={message}>{message}</li>)}
                  </ul>
                )}
                <button
                  className="button button-quiet bulk-remove"
                  type="button"
                  disabled={generating}
                  onClick={() => handleRemoveEntry(entry.id)}
                  aria-label={`Remove entry ${index + 1}`}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="bulk-actions">
        <button
          className="button button-primary"
          type="button"
          disabled={generating || validCount === 0}
          onClick={handleGenerate}
        >
          {generating ? `Generating ${progress.completed} of ${progress.total}…` : 'Generate valid QR codes'}
        </button>
        {entries.length > 0 && (
          <button
            className="button button-quiet"
            type="button"
            disabled={generating}
            onClick={() => {
              setEntries([]);
              entriesRef.current = [];
              setResults([]);
              setSelectedIds([]);
              setProgress({ completed: 0, total: 0 });
              setFeedback('Bulk entries and generated results cleared.');
              setError('');
            }}
          >
            Clear batch
          </button>
        )}
      </div>
      <p className="bulk-feedback" aria-live="polite">{feedback}</p>
      {error && <p className="generation-error" role="alert">{error}</p>}
      {generating && (
        <div className="bulk-progress" role="status" aria-live="polite">
          <progress value={progress.completed} max={progress.total} />
          <span>Generating {progress.completed} of {progress.total}. You can continue to use the page.</span>
        </div>
      )}

      {results.length > 0 && (
        <section className="bulk-results" aria-labelledby="bulk-results-title">
          <div className="bulk-subheading">
            <div>
              <p className="eyebrow">BATCH OUTPUT</p>
              <h3 id="bulk-results-title">Generated QR codes</h3>
            </div>
            <div className="bulk-selection-actions">
              <span>{selectedIds.length} selected</span>
              <button className="button button-quiet" type="button" onClick={toggleAllSelection}>
                {selectableCount > 0 && selectedIds.length === selectableCount ? 'Clear selection' : 'Select all'}
              </button>
              <button
                className="button button-download"
                type="button"
                disabled={!selectedIds.length}
                onClick={handleDownloadSelected}
              >
                Download selected PNGs
              </button>
            </div>
          </div>
          <ul className="bulk-results-grid">
            {results.map((result) => (
              <li className={`bulk-result-card${result.generationStatus === 'failed' ? ' failed' : ''}`} key={result.id}>
                <label className="bulk-result-select">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(result.id)}
                    disabled={!result.pngDataUrl}
                    onChange={() => toggleSelection(result.id)}
                    aria-label={`Select ${result.label || result.content} QR code`}
                  />
                  <span>{result.label || result.content || typeLabel(result.type)}</span>
                </label>
                {result.pngDataUrl && (
                  <img
                    className="bulk-result-image"
                    src={result.pngDataUrl}
                    alt={`QR code for ${result.label || result.content}`}
                    loading="lazy"
                    decoding="async"
                  />
                )}
                {result.generationStatus === 'failed' && (
                  <p className="bulk-entry-errors" role="alert">{result.generationError}</p>
                )}
                {result.svgError && <p className="bulk-svg-notice">{result.svgError}</p>}
                <div className="bulk-result-actions">
                  <button
                    className="button button-download"
                    type="button"
                    disabled={!result.pngDataUrl}
                    onClick={() => handleDownload(result, 'png')}
                  >
                    PNG
                  </button>
                  <button
                    className="button button-download"
                    type="button"
                    disabled={!result.pngDataUrl}
                    onClick={() => handleDownload(result, 'svg')}
                  >
                    SVG
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

export default BulkGenerator;
