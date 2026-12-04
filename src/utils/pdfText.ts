// Browser-only: unlocks a PDF with pdf.js and rebuilds its text line by line, entirely on the device.
// pdf.js and its worker load on first use, so the app's first paint never pays for them.

export type PdfPasswordReason = 'NEED_PASSWORD' | 'INCORRECT_PASSWORD';

export class PdfPasswordError extends Error {
  constructor(public reason: PdfPasswordReason) {
    super(reason === 'NEED_PASSWORD' ? 'This PDF is password protected.' : 'Incorrect PDF password.');
    this.name = 'PdfPasswordError';
  }
}

export type PdfReadReason = 'empty' | 'notPdf' | 'invalid' | 'reader' | 'unknown';

/** Any failure that is not about the password, with the reason shown to the user and the raw detail */
export class PdfReadError extends Error {
  constructor(public reason: PdfReadReason, public detail: string) {
    super(`${reason}: ${detail}`);
    this.name = 'PdfReadError';
  }
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

let pdfjsPromise: Promise<{ pdfjs: PdfJs; workerUrl: string }> | null = null;

// The legacy build carries the polyfills older iOS Safari and Android Chrome versions need.
// The unminified worker is used because the minified one embeds raw control characters,
// which the Artifact host refuses to publish.
function loadPdfJs() {
  pdfjsPromise ??= Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.mjs?url'),
  ]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return { pdfjs, workerUrl: worker.default };
  });
  return pdfjsPromise;
}

let preloaded: Promise<void> | null = null;

/**
 * Downloads the PDF reader and its worker now (when the Sync sheet opens), so unlocking a statement
 * needs no network afterwards: it still works with Airplane Mode switched on. The worker module stays
 * in the page's module map, which the main-thread fallback reuses if a Web Worker can't start offline.
 */
export function preloadPdfReader(): Promise<void> {
  preloaded ??= loadPdfJs()
    .then(({ workerUrl }) => import(/* @vite-ignore */ workerUrl))
    .then(() => undefined)
    .catch(() => {
      preloaded = null; // offline or blocked: try again next time
    });
  return preloaded;
}

let mainThreadWorker: Promise<void> | null = null;

// pdf.js runs its parser on the main thread when `globalThis.pdfjsWorker` holds the worker module.
// Used when a Web Worker can't start: Brave Shields, a strict content security policy, a sandboxed frame.
function useMainThreadWorker(workerUrl: string): Promise<void> {
  mainThreadWorker ??= import(/* @vite-ignore */ workerUrl).then((module) => {
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = module;
  });
  return mainThreadWorker;
}

/**
 * Reads a picked file once into bytes. Older iOS Safari has no Blob.arrayBuffer(), so FileReader covers it.
 * Keep these bytes and pass them to extractPdfText for every attempt: each attempt copies them.
 */
export async function readFileBytes(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsArrayBuffer(file);
  });
}

interface PositionedText {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
}

// Items on one baseline become one line; a wide gap between them becomes a tab (a column break)
function buildLines(items: PositionedText[]): string[] {
  const rows: { y: number; size: number; items: PositionedText[] }[] = [];
  for (const item of items) {
    const row = rows.find((r) => Math.abs(r.y - item.y) <= Math.max(2, Math.min(r.size, item.size) * 0.5));
    if (row) row.items.push(item);
    else rows.push({ y: item.y, size: item.size, items: [item] });
  }

  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) => {
      const sorted = row.items.sort((a, b) => a.x - b.x);
      let line = '';
      let end: number | null = null;
      for (const item of sorted) {
        if (end !== null) {
          const gap = item.x - end;
          if (gap > item.size * 1.2) line += '\t';
          else if (gap > item.size * 0.15 && !line.endsWith(' ') && !item.str.startsWith(' ')) line += ' ';
        }
        line += item.str;
        end = item.x + item.width;
      }
      return line.replace(/[  ]+\t|\t[  ]+/g, '\t').trimEnd();
    })
    .filter((line) => line.trim().length > 0);
}

const errorName = (error: unknown) => (error as { name?: string })?.name ?? '';
const errorDetail = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

async function readDocument(pdfjs: PdfJs, bytes: Uint8Array, password?: string) {
  // A fresh copy every time: pdf.js transfers (detaches) the buffer it is given to its worker,
  // so the original must never be handed over or a password retry would read an empty file.
  // Text only: no fonts, canvases or image decoders, which older mobile Safari builds trip over.
  // (pdf.js 6 has no eval-based code paths left, so there is no isEvalSupported switch to turn off.)
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    password: password || undefined,
    disableFontFace: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  });
  let doc: Awaited<typeof loadingTask.promise>;
  try {
    doc = await loadingTask.promise;
  } catch (error) {
    await loadingTask.destroy().catch(() => undefined);
    if (error instanceof pdfjs.PasswordException || errorName(error) === 'PasswordException') {
      const code = (error as { code?: number }).code;
      throw new PdfPasswordError(code === pdfjs.PasswordResponses.INCORRECT_PASSWORD ? 'INCORRECT_PASSWORD' : 'NEED_PASSWORD');
    }
    throw error;
  }

  try {
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const items: PositionedText[] = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [a, b, , , x, y] = item.transform as number[];
        items.push({ str: item.str, x, y, width: item.width, size: Math.hypot(a, b) || item.height || 10 });
      }
      pages.push(buildLines(items).join('\n'));
      page.cleanup();
    }
    return { text: pages.join('\n\n'), pageCount: doc.numPages };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

const isInvalidPdf = (error: unknown) => /InvalidPDFException|MissingPDFException|FormatError/.test(errorName(error));

/**
 * Opens the PDF (with `password` when it is encrypted) and returns its text, one line per row of the
 * page and pages separated by blank lines. Throws PdfPasswordError only when the password is missing
 * or wrong, and PdfReadError with a specific reason for anything else. When the Web Worker fails
 * (blocked or crashed on some mobile browsers), it reads the PDF again on the main thread first.
 */
export async function extractPdfText(bytes: Uint8Array, password?: string): Promise<{ text: string; pageCount: number }> {
  if (bytes.length === 0) throw new PdfReadError('empty', 'The file is 0 bytes.');
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  if (!head.includes('%PDF-')) throw new PdfReadError('notPdf', `The file starts with "${head.slice(0, 16).replace(/[^\x20-\x7E]/g, '.')}".`);

  const { pdfjs, workerUrl } = await loadPdfJs();
  try {
    return await readDocument(pdfjs, bytes, password);
  } catch (error) {
    if (error instanceof PdfPasswordError) throw error;
    if (isInvalidPdf(error)) throw new PdfReadError('invalid', errorDetail(error));
    console.warn('PDF worker failed; reading on the main thread instead', error);
    try {
      await useMainThreadWorker(workerUrl);
    } catch (importError) {
      throw new PdfReadError('reader', `${errorDetail(error)} / main thread: ${errorDetail(importError)}`);
    }
    try {
      return await readDocument(pdfjs, bytes, password);
    } catch (retryError) {
      if (retryError instanceof PdfPasswordError) throw retryError;
      if (isInvalidPdf(retryError)) throw new PdfReadError('invalid', errorDetail(retryError));
      throw new PdfReadError('unknown', `${errorDetail(error)} / main thread: ${errorDetail(retryError)}`);
    }
  }
}
