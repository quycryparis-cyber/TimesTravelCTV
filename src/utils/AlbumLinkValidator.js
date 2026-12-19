/* TimesTravelCTV v6.7 | Customer-Safe Hotel Album URL Extractor & Normalizer
 * Strictly blocks internal/NET links (Google Sheets, Apps Script, Drive single files, lh3, portal hosts, localhost, Firebase, APIs)
 * and normalizes Google Drive folders & Google Photos shares for customer-facing Zalo quotes. */

const BLOCKED_HOSTS = Object.freeze([
  'script.google.com',
  'spreadsheets.google.com',
  'lh3.googleusercontent.com',
  'googleusercontent.com',
  'ctv.timestravel.vn',
  'quycryparis-cyber.github.io',
  'github.io',
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  'firebaseio.com',
  'googleapis.com'
]);

const URL_TOKEN_RE = /(?:https?|javascript|data):[^\s<>"'`]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)\]}>'"]+$/;
const DRIVE_FOLDER_PATH_RE = /^\/drive\/(?:mobile\/)?(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]{3,})(?:\/.*)?$/i;
const DRIVE_OLD_FOLDERVIEW_RE = /^\/folderview\/?$/i;
const PHOTOS_SHARE_PATH_RE = /^\/(?:u\/\d+\/)?(share|album)\/([^/?#]+(?:\/[^?#]*)?)$/i;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

function isHostBlocked(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!h) return true;
  if (h === '[::1]' || h === '::1') return true;
  if (IPV4_RE.test(h)) return true;
  if (!h.includes('.')) return true;
  for (const blocked of BLOCKED_HOSTS) {
    if (h === blocked || h.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function classifyAndNormalizeSingleUrl(rawToken) {
  const cleaned = String(rawToken || '').trim().replace(TRAILING_PUNCT_RE, '');
  if (!cleaned) return null;
  if (/^(?:javascript|data):/i.test(cleaned)) return null;

  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (isHostBlocked(host)) return null;

  const pathname = parsed.pathname || '/';
  const lowerPath = pathname.toLowerCase();

  // Block Google Sheets & internal Docs links
  if (host === 'docs.google.com') {
    if (lowerPath.startsWith('/spreadsheets') || lowerPath.includes('/spreadsheets/')) {
      return null;
    }
    return null;
  }

  // Google Drive: ONLY allow folder URLs; block /file/d/, /uc, /open, /thumbnail, etc.
  if (host === 'drive.google.com') {
    if (lowerPath.includes('/file/d/') || /^\/(?:u\/\d+\/)?(?:uc|open|thumbnail)\b/i.test(lowerPath)) {
      return null;
    }
    let folderId = '';
    const mFolder = DRIVE_FOLDER_PATH_RE.exec(pathname);
    if (mFolder) {
      folderId = mFolder[1];
    } else if (DRIVE_OLD_FOLDERVIEW_RE.test(pathname)) {
      const qId = String(parsed.searchParams.get('id') || '').trim();
      if (/^[a-zA-Z0-9_-]{3,}$/.test(qId)) folderId = qId;
    }
    if (!folderId) return null;

    const outParams = new URLSearchParams();
    const resourceKey = parsed.searchParams.get('resourcekey');
    if (resourceKey) outParams.set('resourcekey', resourceKey);
    const usp = parsed.searchParams.get('usp');
    if (usp && usp.toLowerCase() === 'sharing') outParams.set('usp', 'sharing');
    const qs = outParams.toString();
    return {
      url: `https://drive.google.com/drive/folders/${folderId}${qs ? `?${qs}` : ''}`,
      tier: 1
    };
  }

  // Google Photos short links (photos.app.goo.gl/<code>)
  if (host === 'photos.app.goo.gl') {
    if (!pathname || pathname === '/') return null;
    return {
      url: `https://photos.app.goo.gl${pathname.replace(/\/+$/, '')}`,
      tier: 1
    };
  }

  // Google Photos shared album links (photos.google.com/share/...)
  if (host === 'photos.google.com') {
    const mPhoto = PHOTOS_SHARE_PATH_RE.exec(pathname);
    if (!mPhoto) return null;
    const cleanPath = `/${mPhoto[1].toLowerCase()}/${mPhoto[2]}`;
    return {
      url: `https://photos.google.com${cleanPath}${parsed.search || ''}`,
      tier: 1
    };
  }

  // Other valid HTTPS customer album / gallery pages outside blacklist
  const normalizedUrl = parsed.toString();
  return {
    url: normalizedUrl,
    tier: 2
  };
}

/**
 * Extracts and normalizes a single customer-safe album URL from a raw string
 * (which may include Vietnamese labels like "Album ảnh: https://drive.google.com/drive/u/0/folders/...").
 * Returns empty string '' if missing, blocked, non-HTTPS, or ambiguous multi-destination non-album text.
 */
export function normalizeCustomerAlbumUrl(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.trim();
  if (!text) return '';

  const tokens = text.match(URL_TOKEN_RE);
  if (!tokens || !tokens.length) return '';

  const tier1 = [];
  const tier2 = [];
  const seen = new Set();

  for (const tok of tokens) {
    const res = classifyAndNormalizeSingleUrl(tok);
    if (!res || seen.has(res.url)) continue;
    seen.add(res.url);
    if (res.tier === 1) tier1.push(res.url);
    else tier2.push(res.url);
  }

  if (tier1.length === 1) return tier1[0];
  if (tier1.length >= 2) {
    // Multiple distinct album destinations in a single field: reject ambiguous multi-destination strings
    return '';
  }
  if (tier2.length === 1) return tier2[0];
  return '';
}

/**
 * Priority-ordered extraction across candidate album fields
 * (e.g. detail?.albumUrl, hotel?.albumUrl, mediaDoc?.sourceUrl, mediaDoc?.albumUrl).
 */
export function extractSafeCustomerAlbumUrl(...candidates) {
  for (const cand of candidates) {
    if (Array.isArray(cand)) {
      const nested = extractSafeCustomerAlbumUrl(...cand);
      if (nested) return nested;
      continue;
    }
    const safe = normalizeCustomerAlbumUrl(cand);
    if (safe) return safe;
  }
  return '';
}
