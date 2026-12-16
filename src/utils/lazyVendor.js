/* Times Travel CTV — Lazy Vendor Loader (v5.1.0)
 * Loads local same-origin PDF.js and pdf-lib on demand so main app boot adds 0 KB.
 * Uses runtime dynamic URL strings so esbuild --bundle leaves them external & ESLint no-undef stays 100% green.
 */

export const VENDOR_VER = '6.1.0';

let pdfJsPromise = null;
let pdfLibPromise = null;
let domPurifyPromise = null;
let modernScreenshotPromise = null;
let firebaseAuthPromise = null;
let testOverrides = null;

export function setVendorLoadersForTest(overrides) {
  testOverrides = overrides || null;
  pdfJsPromise = null;
  pdfLibPromise = null;
  domPurifyPromise = null;
  modernScreenshotPromise = null;
  firebaseAuthPromise = null;
}

function resolveBaseHref() {
  const loc = globalThis.location;
  if (loc && typeof loc.href === 'string' && /^https?:/i.test(loc.href)) {
    return loc.href;
  }
  return 'https://ctv.timestravel.vn/';
}

export function buildVendorUrl(relPath) {
  const clean = String(relPath || '').replace(/^\/+/, '');
  const u = new URL(`./${clean}`, resolveBaseHref());
  u.searchParams.set('v', VENDOR_VER);
  return u.href;
}

export async function loadPdfJs() {
  if (testOverrides && typeof testOverrides.loadPdfJs === 'function') {
    return testOverrides.loadPdfJs();
  }
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      const modUrl = buildVendorUrl('assets/vendor/pdfjs/pdf.min.mjs');
      const workerUrl = buildVendorUrl('assets/vendor/pdfjs/pdf.worker.min.mjs');
      const lib = await import(modUrl);
      if (lib && lib.GlobalWorkerOptions) {
        lib.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return lib;
    })().catch((err) => {
      pdfJsPromise = null;
      throw err;
    });
  }
  return pdfJsPromise;
}

export async function loadPdfLib() {
  if (testOverrides && typeof testOverrides.loadPdfLib === 'function') {
    return testOverrides.loadPdfLib();
  }
  if (globalThis.PDFLib && typeof globalThis.PDFLib.PDFDocument === 'function') {
    return globalThis.PDFLib;
  }
  if (!pdfLibPromise) {
    pdfLibPromise = new Promise((resolve, reject) => {
      const doc = globalThis.document;
      if (!doc || !doc.head) {
        reject(new Error('DOM unavailable for pdf-lib loader'));
        return;
      }
      const scriptUrl = buildVendorUrl('assets/vendor/pdflib/pdf-lib.min.js');
      const existing = doc.querySelector(`script[data-tt-vendor="pdflib"]`);
      if (existing && globalThis.PDFLib) {
        resolve(globalThis.PDFLib);
        return;
      }
      const sc = doc.createElement('script');
      sc.src = scriptUrl;
      sc.async = true;
      sc.setAttribute('data-tt-vendor', 'pdflib');
      sc.onload = () => {
        if (globalThis.PDFLib) resolve(globalThis.PDFLib);
        else reject(new Error('PDFLib global missing after script load'));
      };
      sc.onerror = () => reject(new Error('Failed to load pdf-lib vendor script'));
      doc.head.appendChild(sc);
    }).catch((err) => {
      pdfLibPromise = null;
      throw err;
    });
  }
  return pdfLibPromise;
}

export async function loadDomPurify() {
  if (testOverrides && typeof testOverrides.loadDomPurify === 'function') {
    return testOverrides.loadDomPurify();
  }
  if (!domPurifyPromise) {
    domPurifyPromise = import(buildVendorUrl('assets/vendor/dompurify.esm.js'))
      .then((mod) => mod?.default || mod)
      .catch((err) => { domPurifyPromise = null; throw err; });
  }
  return domPurifyPromise;
}

export async function loadModernScreenshot() {
  if (testOverrides && typeof testOverrides.loadModernScreenshot === 'function') {
    return testOverrides.loadModernScreenshot();
  }
  if (!modernScreenshotPromise) {
    modernScreenshotPromise = import(buildVendorUrl('assets/vendor/modern-screenshot.esm.js'))
      .catch((err) => { modernScreenshotPromise = null; throw err; });
  }
  return modernScreenshotPromise;
}

export async function loadFirebaseAuth() {
  if (testOverrides && typeof testOverrides.loadFirebaseAuth === 'function') {
    return testOverrides.loadFirebaseAuth();
  }
  if (!firebaseAuthPromise) {
    firebaseAuthPromise = import(buildVendorUrl('assets/vendor/firebase-auth.esm.js'))
      .catch((err) => { firebaseAuthPromise = null; throw err; });
  }
  return firebaseAuthPromise;
}
