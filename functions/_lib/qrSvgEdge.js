/**
 * Times Travel CTV v6.8.39 — Zero-Dependency Edge ISO/IEC 18004 QR SVG Renderer (V1..V10, ECC-M)
 * File: functions/_lib/qrSvgEdge.js
 * Used by functions/q/[[token]].js to render scannable VietQR SVG directly in SSR HTML (0 external CDN).
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

const QR_M_SPECS = [
  null,
  [1, 16, 10, 1, 16, 0, 0, []],
  [2, 28, 16, 1, 28, 0, 0, [6, 18]],
  [3, 44, 26, 1, 44, 0, 0, [6, 22]],
  [4, 64, 18, 2, 32, 0, 0, [6, 26]],
  [5, 86, 24, 2, 43, 0, 0, [6, 30]],
  [6, 108, 16, 4, 27, 0, 0, [6, 34]],
  [7, 124, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 154, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 182, 22, 3, 36, 2, 37, [6, 26, 46]],
  [10, 216, 26, 4, 43, 1, 44, [6, 28, 50]]
];

const FORMAT_BITS_M = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];
const VERSION_BITS = { 7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3 };

function pickVersion(byteLen) {
  for (let v = 1; v <= 10; v++) {
    const ccBits = v <= 9 ? 8 : 16;
    if (4 + ccBits + byteLen * 8 <= QR_M_SPECS[v][1] * 8) return v;
  }
  return 0;
}

function buildBitStream(bytes, version) {
  const totalData = QR_M_SPECS[version][1];
  const cap = totalData * 8;
  const bits = [];
  const push = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) push(bytes[i], 8);
  push(0, Math.min(4, cap - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const pad = [0xec, 0x11];
  let idx = 0;
  while (bits.length < cap) {
    push(pad[idx & 1], 8);
    idx += 1;
  }
  const cw = new Uint8Array(totalData);
  for (let i = 0; i < totalData; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    cw[i] = b;
  }
  return cw;
}

function createBaseMatrix(version) {
  const size = 17 + version * 4;
  const mod = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const setFn = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mod[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, inOuter && (onBorder || inCore));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, (i & 1) === 0);
    setFn(i, 6, (i & 1) === 0);
  }
  for (const cr of QR_M_SPECS[version][7]) {
    for (const cc of QR_M_SPECS[version][7]) {
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === size - 7) || (cr === size - 7 && cc === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(cr + dr, cc + dc, dist === 0 || dist === 2);
        }
      }
    }
  }
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8][i] = 1;
    isFunc[i][8] = 1;
  }
  setFn(size - 8, 8, true);
  if (version >= 7 && VERSION_BITS[version]) {
    const vBits = VERSION_BITS[version];
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, bit === 1);
      setFn(b, a, bit === 1);
    }
  }
  return { size, mod, isFunc };
}

function applyFormatBits(mod, size, maskId) {
  const bits = FORMAT_BITS_M[maskId];
  const coordsA = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  const coordsB = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
  ];
  for (let i = 0; i < 15; i++) {
    const bit = (bits >>> (14 - i)) & 1;
    mod[coordsA[i][0]][coordsA[i][1]] = bit;
    mod[coordsB[i][0]][coordsB[i][1]] = bit;
  }
}

function maskCond(maskId, r, c) {
  switch (maskId) {
    case 0: return ((r + c) % 2) === 0;
    case 1: return (r % 2) === 0;
    case 2: return (c % 3) === 0;
    case 3: return ((r + c) % 3) === 0;
    case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
    default: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
  }
}

function penaltyScore(mod, size) {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (mod[r][c] === mod[r][c - 1]) {
        run += 1;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (mod[r][c] === mod[r - 1][c]) {
        run += 1;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += mod[r][c];
  score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
  return score;
}

export const OFFICIAL_COMPANY_PAYMENT_ACCOUNT = Object.freeze({
  bankBin: '970422',
  bankName: 'MB Bank – Chi nhánh Việt Trì',
  bankBranch: 'Chi nhánh Việt Trì',
  accountNo: '9991995119999',
  accountNumber: '9991995119999',
  accountName: 'CTY TNHH TIMES TRAVEL VIET NAM',
  accountHolder: 'CTY TNHH TIMES TRAVEL VIET NAM'
});

function tlv(id, value) {
  const s = String(value ?? '');
  return `${id}${String(s.length).padStart(2, '0')}${s}`;
}

function computeCrc16CcittEdge(str) {
  const bytes = new TextEncoder().encode(String(str ?? ''));
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b += 1) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function normalizePurposeAsciiEdge(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .replace(/[^A-Za-z0-9 _-]/g, '')
    .trim()
    .slice(0, 50);
}

/**
 * Build server-authoritative EMVCo VietQR payload strictly locked to OFFICIAL_COMPANY_PAYMENT_ACCOUNT
 * (MB Bank 970422 / 9991995119999 — CÔNG TY TNHH TIMES TRAVEL VIỆT NAM).
 */
export function buildCompanyVietQrPayloadEdge({ amount = 0, purpose = '', orderCode = '', memo = '' } = {}) {
  const intAmount = Math.round(Number(amount) || 0);
  if (!Number.isSafeInteger(intAmount) || intAmount <= 0) return '';
  const cleanPurpose = normalizePurposeAsciiEdge(purpose || orderCode || memo || '');
  const beneficiary = tlv('00', OFFICIAL_COMPANY_PAYMENT_ACCOUNT.bankBin)
    + tlv('01', OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber);
  const merchantAcc = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');
  const additionalData = cleanPurpose ? tlv('08', cleanPurpose) : '';
  const body = [
    tlv('00', '01'),
    tlv('01', '12'),
    tlv('38', merchantAcc),
    tlv('53', '704'),
    tlv('54', String(intAmount)),
    tlv('58', 'VN'),
    ...(additionalData ? [tlv('62', additionalData)] : []),
    '6304'
  ].join('');
  return `${body}${computeCrc16CcittEdge(body)}`;
}

export function encodeQrMatrixEdge(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  if (!bytes.length) return null;
  const version = pickVersion(bytes.length);
  if (!version) return null;
  const [, , ecPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw] = QR_M_SPECS[version];
  const dataCw = buildBitStream(bytes, version);
  const dataBlocks = [];
  const eccBlocks = [];
  let offset = 0;
  const addBlock = (len) => {
    const slice = dataCw.subarray(offset, offset + len);
    offset += len;
    dataBlocks.push(slice);
    eccBlocks.push(rsComputeEcc(slice, ecPerBlock));
  };
  for (let i = 0; i < g1Blocks; i++) addBlock(g1DataCw);
  for (let i = 0; i < g2Blocks; i++) addBlock(g2DataCw);
  const maxData = Math.max(g1DataCw, g2DataCw);
  const interleaved = [];
  for (let i = 0; i < maxData; i++) for (const blk of dataBlocks) if (i < blk.length) interleaved.push(blk[i]);
  for (let i = 0; i < ecPerBlock; i++) for (const blk of eccBlocks) interleaved.push(blk[i]);
  const allBits = [];
  for (const cw of interleaved) for (let b = 7; b >= 0; b--) allBits.push((cw >>> b) & 1);
  const { size, mod: baseMod, isFunc } = createBaseMatrix(version);
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? (size - 1 - step) : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!isFunc[r][c]) {
          baseMod[r][c] = bitIdx < allBits.length ? allBits[bitIdx] : 0;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }
  let bestScore = Infinity;
  let bestMod = null;
  for (let m = 0; m < 8; m++) {
    const cand = baseMod.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCond(m, r, c)) cand[r][c] ^= 1;
      }
    }
    applyFormatBits(cand, size, m);
    const sc = penaltyScore(cand, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMod = cand;
    }
  }
  return { version, size, mod: bestMod };
}

export function renderQrSvgEdge(text, { sizePx = 196, quietModules = 4 } = {}) {
  const qr = encodeQrMatrixEdge(text);
  if (!qr) return '';
  const { size, mod: bestMod } = qr;
  const total = size + quietModules * 2;
  const rects = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (bestMod[r][c]) rects.push(`M${c + quietModules},${r + quietModules}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" role="img" aria-label="Mã VietQR thanh toán" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#FFFFFF"/><path d="${rects.join('')}" fill="#111827"/></svg>`;
}

const PNG_CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function pngCrc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = PNG_CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngAdler32(bytes) {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return (((s2 << 16) | s1) >>> 0);
}

function writeUint32Be(arr, offset, val) {
  arr[offset] = (val >>> 24) & 0xff;
  arr[offset + 1] = (val >>> 16) & 0xff;
  arr[offset + 2] = (val >>> 8) & 0xff;
  arr[offset + 3] = val & 0xff;
}

function buildPngChunk(typeAscii, dataBytes) {
  const data = dataBytes instanceof Uint8Array ? dataBytes : new Uint8Array(0);
  const chunk = new Uint8Array(12 + data.length);
  writeUint32Be(chunk, 0, data.length);
  chunk[4] = typeAscii.charCodeAt(0);
  chunk[5] = typeAscii.charCodeAt(1);
  chunk[6] = typeAscii.charCodeAt(2);
  chunk[7] = typeAscii.charCodeAt(3);
  chunk.set(data, 8);
  const crc = pngCrc32(chunk.subarray(4, 8 + data.length));
  writeUint32Be(chunk, 8 + data.length, crc);
  return chunk;
}

function wrapZlibStoredBlocks(raw) {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + blockCount * 5 + raw.length + 4);
  // RFC 1950 zlib header: CMF=0x78 (deflate 32K), FLG=0x01 (check bits valid, no dict)
  out[0] = 0x78;
  out[1] = 0x01;
  let dst = 2;
  let src = 0;
  for (let b = 0; b < blockCount; b += 1) {
    const len = Math.min(maxBlock, raw.length - src);
    const isFinal = (src + len >= raw.length) ? 1 : 0;
    const nlen = (~len) & 0xffff;
    out[dst++] = isFinal; // BFINAL | BTYPE=00 (uncompressed stored block)
    out[dst++] = len & 0xff;
    out[dst++] = (len >>> 8) & 0xff;
    out[dst++] = nlen & 0xff;
    out[dst++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(src, src + len), dst);
      dst += len;
      src += len;
    }
  }
  writeUint32Be(out, dst, pngAdler32(raw));
  return out;
}

/**
 * Pure zero-dependency Edge PNG encoder for QR codes (1-bit Grayscale PNG, RFC 1950/1951 zlib stored blocks).
 * Produces ~6-12 KB valid PNG Uint8Array in < 2 ms CPU, ideal for Gmail MIME CID inline attachments.
 */
export function renderQrPngBytesEdge(qrPayloadText, { moduleSize = 5, quietModules = 4 } = {}) {
  const qr = encodeQrMatrixEdge(qrPayloadText);
  if (!qr) return new Uint8Array(0);
  const { size, mod } = qr;
  const modPx = Math.max(1, Math.min(16, Math.floor(Number(moduleSize) || 5)));
  const quiet = Math.max(0, Math.min(12, Math.floor(Number(quietModules) || 4)));
  const totalModules = size + quiet * 2;
  const width = totalModules * modPx;
  const height = width;
  const rowBytes = Math.ceil(width / 8);
  const stride = 1 + rowBytes;
  const raw = new Uint8Array(height * stride);

  // Build 1-bit grayscale scanlines (bit 1 = white, bit 0 = black; filter byte = 0)
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // PNG Filter type 0 (None)
    raw.fill(0xff, rowOff + 1, rowOff + stride);
    const mr = Math.floor(y / modPx) - quiet;
    if (mr < 0 || mr >= size) continue;
    const modRow = mod[mr];
    for (let x = 0; x < width; x += 1) {
      const mc = Math.floor(x / modPx) - quiet;
      if (mc >= 0 && mc < size && modRow[mc] === 1) {
        raw[rowOff + 1 + (x >> 3)] &= ~(0x80 >> (x & 7));
      }
    }
  }

  const ihdrData = new Uint8Array(13);
  writeUint32Be(ihdrData, 0, width);
  writeUint32Be(ihdrData, 4, height);
  ihdrData[8] = 1; // bitDepth = 1-bit
  ihdrData[9] = 0; // colorType = 0 (Grayscale)
  ihdrData[10] = 0; // compression = deflate
  ihdrData[11] = 0; // filter = adaptive
  ihdrData[12] = 0; // interlace = none

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = buildPngChunk('IHDR', ihdrData);
  const idat = buildPngChunk('IDAT', wrapZlibStoredBlocks(raw));
  const iend = buildPngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + ihdr.length + idat.length + iend.length);
  let p = 0;
  png.set(sig, p); p += sig.length;
  png.set(ihdr, p); p += ihdr.length;
  png.set(idat, p); p += idat.length;
  png.set(iend, p);
  return png;
}
