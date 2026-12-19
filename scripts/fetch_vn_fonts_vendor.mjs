#!/usr/bin/env node
/* TimesTravelCTV v6.8.0 — Self-Hosted Vietnamese + Latin WOFF2 Font Vendor Fetcher
 * Downloads 8 Vietnamese-ready font families (400 & 700, vietnamese & latin subsets = 32 .woff2 files)
 * directly from Google Fonts CSS2 (with @fontsource jsDelivr fallback), validates wOF2 binary header
 * (0x77 0x4F 0x46 0x32), enforces total <= 750 KB, and writes assets/vendor/fonts/manifest.json.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(REPO_ROOT, 'assets', 'vendor', 'fonts');
const MAX_TOTAL_BYTES = 750 * 1024;
const WOFF2_MAGIC = Buffer.from([0x77, 0x4f, 0x46, 0x32]); // 'wOF2'

// Chrome modern User-Agent so Google Fonts CSS2 serves compact WOFF2 slices.
// Using an older-than-variable or static single-weight request yields compact per-weight static WOFF2s.
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export const FONT_SPECS = [
  { id: 'be_vietnam_pro', slug: 'be-vietnam-pro', googleName: 'Be Vietnam Pro', fontsourcePkg: '@fontsource/be-vietnam-pro' },
  { id: 'playfair_display', slug: 'playfair-display', googleName: 'Playfair Display', fontsourcePkg: '@fontsource/playfair-display' },
  { id: 'inter', slug: 'inter', googleName: 'Inter', fontsourcePkg: '@fontsource/inter' },
  { id: 'lora', slug: 'lora', googleName: 'Lora', fontsourcePkg: '@fontsource/lora' },
  { id: 'montserrat', slug: 'montserrat', googleName: 'Montserrat', fontsourcePkg: '@fontsource/montserrat' },
  { id: 'merriweather', slug: 'merriweather', googleName: 'Merriweather', fontsourcePkg: '@fontsource/merriweather' },
  { id: 'roboto', slug: 'roboto', googleName: 'Roboto', fontsourcePkg: '@fontsource/roboto' },
  { id: 'nunito', slug: 'nunito', googleName: 'Nunito', fontsourcePkg: '@fontsource/nunito' }
];

const WEIGHTS = [400, 700];
const SUBSETS = ['vietnamese', 'latin'];

function parseCss2FontFaces(cssText) {
  const blocks = [];
  const blockRe = /\/\*\s*([a-z0-9-]+)\s*\*\/\s*@font-face\s*\{([\s\S]*?)\}/gi;
  let m;
  while ((m = blockRe.exec(cssText))) {
    const subset = m[1].trim().toLowerCase();
    const body = m[2];
    const weightMatch = body.match(/font-weight:\s*(\d+)/i);
    const styleMatch = body.match(/font-style:\s*([a-z]+)/i);
    const urlMatch = body.match(/src:\s*url\((['"]?)(https:\/\/[^)'"]+\.woff2)\1\)/i);
    const rangeMatch = body.match(/unicode-range:\s*([^;]+);/i);
    if (!urlMatch) continue;
    blocks.push({
      subset,
      weight: weightMatch ? Number(weightMatch[1]) : 400,
      style: styleMatch ? styleMatch[1].toLowerCase() : 'normal',
      url: urlMatch[2],
      unicodeRange: rangeMatch ? rangeMatch[1].trim() : ''
    });
  }
  return blocks;
}

async function fetchBuffer(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': CHROME_UA, Accept: '*/*' }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

function assertValidWoff2(buf, label) {
  if (!Buffer.isBuffer(buf) || buf.length < 48) {
    throw new Error(`Invalid WOFF2 size (${buf?.length || 0} bytes) for ${label}`);
  }
  if (!buf.subarray(0, 4).equals(WOFF2_MAGIC)) {
    throw new Error(`Invalid WOFF2 magic bytes for ${label}: ${buf.subarray(0, 4).toString('hex')}`);
  }
}

async function fetchFromGoogleCss2(spec, weight) {
  // Request exact single weight (static slice) for compact size.
  const familyParam = encodeURIComponent(spec.googleName).replace(/%20/g, '+');
  const cssUrl = `https://fonts.googleapis.com/css2?family=${familyParam}:wght@${weight}&display=swap`;
  const res = await fetch(cssUrl, {
    headers: { 'User-Agent': CHROME_UA, Accept: 'text/css,*/*;q=0.1' }
  });
  if (!res.ok) throw new Error(`Google Fonts CSS2 HTTP ${res.status} for ${spec.googleName} ${weight}`);
  const cssText = await res.text();
  const blocks = parseCss2FontFaces(cssText).filter((b) => b.style === 'normal');
  const bySubset = {};
  for (const sub of SUBSETS) {
    const hit = blocks.find((b) => b.subset === sub && b.weight === weight)
      || blocks.find((b) => b.subset === sub);
    if (hit) bySubset[sub] = hit;
  }
  return bySubset;
}

async function fetchFromFontsourceFallback(spec, weight, subset) {
  const urls = [
    `https://cdn.jsdelivr.net/npm/${spec.fontsourcePkg}/files/${spec.slug}-${subset}-${weight}-normal.woff2`,
    `https://unpkg.com/${spec.fontsourcePkg}/files/${spec.slug}-${subset}-${weight}-normal.woff2`
  ];
  let lastErr = null;
  for (const url of urls) {
    try {
      const buf = await fetchBuffer(url);
      assertValidWoff2(buf, `${spec.slug}-${weight}-${subset}`);
      return { buf, sourceUrl: url, unicodeRange: '' };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Fallback failed for ${spec.slug}-${weight}-${subset}`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const manifestEntries = [];
  let totalBytes = 0;

  for (const spec of FONT_SPECS) {
    for (const weight of WEIGHTS) {
      let cssMap = {};
      try {
        cssMap = await fetchFromGoogleCss2(spec, weight);
      } catch (err) {
        console.warn(`[warn] Google Fonts CSS2 failed for ${spec.googleName}@${weight}: ${err.message}`);
      }

      for (const subset of SUBSETS) {
        const fileName = `${spec.slug}-${weight}-${subset}.woff2`;
        const outPath = path.join(OUT_DIR, fileName);
        let buf = null;
        let source = 'google-fonts-css2';
        let unicodeRange = '';

        if (cssMap[subset]?.url) {
          try {
            buf = await fetchBuffer(cssMap[subset].url);
            assertValidWoff2(buf, fileName);
            unicodeRange = cssMap[subset].unicodeRange || '';
          } catch (err) {
            console.warn(`[warn] Google WOFF2 failed for ${fileName}: ${err.message}; trying @fontsource fallback...`);
            buf = null;
          }
        }

        if (!buf) {
          const fb = await fetchFromFontsourceFallback(spec, weight, subset);
          buf = fb.buf;
          source = 'fontsource-cdn';
          unicodeRange = fb.unicodeRange || '';
        }

        fs.writeFileSync(outPath, buf);
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        const bytes = buf.length;
        totalBytes += bytes;

        manifestEntries.push({
          id: spec.id,
          slug: spec.slug,
          family: spec.googleName,
          weight,
          subset,
          file: fileName,
          bytes,
          sha256,
          magic: buf.subarray(0, 4).toString('ascii'),
          unicodeRange,
          source
        });
      }
    }
  }

  if (manifestEntries.length !== 32) {
    throw new Error(`Expected 32 WOFF2 files, got ${manifestEntries.length}`);
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    throw new Error(`Total font vendor size ${totalBytes} bytes exceeds limit ${MAX_TOTAL_BYTES} bytes (750 KB)`);
  }

  const manifest = {
    version: '6.8.0',
    generatedAt: new Date().toISOString(),
    familyCount: FONT_SPECS.length,
    fileCount: manifestEntries.length,
    totalBytes,
    totalKB: Number((totalBytes / 1024).toFixed(2)),
    maxBytes: MAX_TOTAL_BYTES,
    files: manifestEntries
  };

  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log(`[ok] Downloaded & verified ${manifest.fileCount} wOF2 font files (${manifest.totalKB} KB / 750 KB max)`);
  console.log(`[ok] Manifest written to ${manifestPath}`);
}

main().catch((err) => {
  console.error('[error] fetch_vn_fonts_vendor failed:', err);
  process.exit(1);
});
