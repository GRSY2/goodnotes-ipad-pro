// Goodnotes 5 / 6 (.goodnotes Package, Apple bv41 LZ4, Protobuf Strokes & Backup ZIP) Importer
import { db } from './db.js';
import { uid } from './ink-engine.js';
import { getPageDimensions, normalizeTemplateId } from './templates.js';
import { importPdfBytesToPages } from './pdf-service.js';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

// ==================== 1. ZIP EXTRACTOR (fflate + Pure-JS Fallback) ====================
let fflatePromise = null;
async function getFflate() {
  if (!fflatePromise) {
    fflatePromise = import('../vendor/fflate.js').catch(() => null);
  }
  return fflatePromise;
}

async function inflateRawBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream desteklenmiyor');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const outBuf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(outBuf);
}

async function unzipFallback(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocdOffset = -1;
  const minScan = Math.max(0, u8.length - 65558);
  for (let i = u8.length - 22; i >= minScan; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Geçerli ZIP / .goodnotes arşivi değil');

  const cdCount = dv.getUint16(eocdOffset + 10, true);
  let ptr = dv.getUint32(eocdOffset + 16, true);
  const files = {};

  for (let n = 0; n < cdCount && ptr + 46 <= u8.length; n++) {
    if (dv.getUint32(ptr, true) !== 0x02014b50) break;
    const method = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localOffset = dv.getUint32(ptr + 42, true);

    const fileName = utf8Decoder.decode(u8.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (fileName.endsWith('/') || localOffset + 30 > u8.length) continue;
    if (dv.getUint32(localOffset, true) !== 0x04034b50) continue;

    const lNameLen = dv.getUint16(localOffset + 26, true);
    const lExtraLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compSlice = u8.subarray(dataStart, Math.min(u8.length, dataStart + compSize));

    if (method === 0) {
      files[fileName] = compSlice;
    } else if (method === 8) {
      files[fileName] = await inflateRawBytes(compSlice);
    }
  }
  return files;
}

export async function unzipBytes(u8) {
  const ff = await getFflate();
  if (ff?.unzipSync) {
    try {
      return ff.unzipSync(u8);
    } catch {
      // fall through to native stream fallback
    }
  }
  return unzipFallback(u8);
}

// ==================== 2. APPLE bv41 / bv4- / bv4$ LZ4 DECOMPRESSOR ====================
function decodeLz4RawBlock(src, start, end, expectedOutLen) {
  const out = new Uint8Array(Math.max(expectedOutLen || 0, 1024));
  let si = start;
  let di = 0;

  let dynOut = out;
  const pushByte = (b) => {
    if (di >= dynOut.length) {
      const nextCap = Math.min(8 * 1024 * 1024, Math.max(di + 4096, dynOut.length * 2));
      if (nextCap <= dynOut.length) return false;
      const grown = new Uint8Array(nextCap);
      grown.set(dynOut);
      dynOut = grown;
    }
    dynOut[di++] = b;
    return true;
  };

  while (si < end) {
    const token = src[si++];
    let litLen = token >>> 4;
    if (litLen === 15) {
      while (si < end) {
        const add = src[si++];
        litLen += add;
        if (add !== 255) break;
      }
    }
    const litEnd = Math.min(end, si + litLen);
    while (si < litEnd) {
      if (!pushByte(src[si++])) return dynOut.subarray(0, di);
    }
    if (si >= end) break;
    if (si + 2 > end) break;

    const offset = src[si] | (src[si + 1] << 8);
    si += 2;
    if (offset === 0 || offset > di) break;

    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      while (si < end) {
        const add = src[si++];
        matchLen += add;
        if (add !== 255) break;
      }
    }

    let copyIdx = di - offset;
    for (let m = 0; m < matchLen; m++) {
      if (!pushByte(dynOut[copyIdx++])) return dynOut.subarray(0, di);
    }
  }
  return dynOut.subarray(0, di);
}

function isFourCC(u8, pos, a, b, c, d) {
  return pos + 4 <= u8.length && u8[pos] === a && u8[pos + 1] === b && u8[pos + 2] === c && u8[pos + 3] === d;
}

export function decompressAppleLz4Stream(u8, startOffset = 0) {
  if (!u8 || startOffset + 12 > u8.length) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let pos = startOffset;
  const chunks = [];
  let totalLen = 0;

  while (pos + 4 <= u8.length) {
    // bv4$ (end of stream)
    if (isFourCC(u8, pos, 0x62, 0x76, 0x34, 0x24)) break;

    // bv41 (LZ4 compressed) or bv4- (uncompressed)
    const isComp = isFourCC(u8, pos, 0x62, 0x76, 0x34, 0x31);
    const isRaw = isFourCC(u8, pos, 0x62, 0x76, 0x34, 0x2d);
    if (!isComp && !isRaw) break;
    if (pos + 12 > u8.length) break;

    const decodedSize = dv.getUint32(pos + 4, true);
    const encodedSize = dv.getUint32(pos + 8, true);
    pos += 12;

    if (encodedSize === 0 || encodedSize > 16 * 1024 * 1024 || pos + encodedSize > u8.length) break;
    if (isRaw) {
      const slice = u8.subarray(pos, pos + encodedSize);
      chunks.push(slice);
      totalLen += slice.length;
    } else {
      const dec = decodeLz4RawBlock(u8, pos, pos + encodedSize, Math.min(8 * 1024 * 1024, decodedSize));
      chunks.push(dec);
      totalLen += dec.length;
    }
    pos += encodedSize;
  }

  if (!chunks.length) return null;
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.length;
  }
  return { data: out, endOffset: pos };
}

// ==================== 3. LENGTH-PREFIXED PROTOBUF & TPL INK DECODERS ====================
function readVarint(u8, pos) {
  let val = 0;
  let shift = 0;
  let i = pos;
  while (i < u8.length && i < pos + 10) {
    const b = u8[i++];
    val += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) return { val, next: i };
    shift += 7;
  }
  return null;
}

// Walks length-prefixed protobuf messages & collects nested bytes, strings, floats, and varints
function scanProtobufFields(u8, start = 0, end = u8.length, depth = 0, out = null) {
  if (!out) out = { bytesBlobs: [], strings: [], fixed32: [], fixed64: [], varints: [] };
  if (depth > 5) return out;
  let pos = start;
  while (pos < end) {
    const tagRes = readVarint(u8, pos);
    if (!tagRes || tagRes.val === 0) break;
    const wire = tagRes.val & 0x07;
    pos = tagRes.next;

    if (wire === 0) {
      const v = readVarint(u8, pos);
      if (!v) break;
      out.varints.push(v.val);
      pos = v.next;
    } else if (wire === 1) {
      if (pos + 8 > end) break;
      const dv = new DataView(u8.buffer, u8.byteOffset + pos, 8);
      out.fixed64.push(dv.getFloat64(0, true));
      pos += 8;
    } else if (wire === 2) {
      const lenRes = readVarint(u8, pos);
      if (!lenRes || lenRes.val < 0 || lenRes.next + lenRes.val > end) break;
      const slice = u8.subarray(lenRes.next, lenRes.next + lenRes.val);
      out.bytesBlobs.push(slice);
      if (slice.length >= 2 && slice.length <= 240) {
        const txt = utf8Decoder.decode(slice);
        if (!/[\x00-\x08\x0e-\x1f\ufffd]/.test(txt) && /[a-zA-Z0-9çğıöşüÇĞİÖŞÜ]/.test(txt)) {
          out.strings.push(txt);
        }
      }
      if (slice.length >= 4 && !isFourCC(slice, 0, 0x62, 0x76, 0x34, 0x31) && !isFourCC(slice, 0, 0x62, 0x76, 0x34, 0x2d)) {
        scanProtobufFields(slice, 0, slice.length, depth + 1, out);
      }
      pos = lenRes.next + lenRes.val;
    } else if (wire === 5) {
      if (pos + 4 > end) break;
      const dv = new DataView(u8.buffer, u8.byteOffset + pos, 4);
      out.fixed32.push({ f32: dv.getFloat32(0, true), u32: dv.getUint32(0, true) });
      pos += 4;
    } else {
      break;
    }
  }
  return out;
}

function splitLengthPrefixedRecords(u8) {
  const records = [];
  let pos = 0;
  while (pos < u8.length) {
    const lenRes = readVarint(u8, pos);
    if (!lenRes || lenRes.val <= 0 || lenRes.next + lenRes.val > u8.length) break;
    records.push(u8.subarray(lenRes.next, lenRes.next + lenRes.val));
    pos = lenRes.next + lenRes.val;
  }
  return records.length ? records : [u8];
}

// Extracts vector stroke (x, y, pressure) point chains from decompressed Goodnotes TPL blobs
function extractPointsFromTplBlob(buf, pageDim) {
  if (!buf || buf.length < 16) return [];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let bestChain = [];
  let bestScore = -Infinity;

  const candidateStrides = [12, 16, 20, 24, 8];
  const maxStart = Math.min(48, Math.max(0, buf.length - 16));

  for (const stride of candidateStrides) {
    for (let baseOffset = 0; baseOffset <= maxStart; baseOffset += 4) {
      const count = Math.floor((buf.length - baseOffset) / stride);
      if (count < 2 || count > 12000) continue;

      const pts = [];
      let prevX = null, prevY = null;
      let valid = true;
      let totalJump = 0;

      for (let i = 0; i < count; i++) {
        const off = baseOffset + i * stride;
        const x = dv.getFloat32(off, true);
        const y = dv.getFloat32(off + 4, true);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < -120 || x > 3200 || y < -120 || y > 4800) {
          if (pts.length >= 3) break;
          valid = false;
          break;
        }
        // Filter NaN / wild jumps common in wrong stride guesses
        if (prevX !== null) {
          const d = Math.hypot(x - prevX, y - prevY);
          if (d > 260) {
            if (pts.length >= 3) break;
            valid = false;
            break;
          }
          totalJump += d;
        }
        let p = 0.5;
        if (stride >= 12) {
          const rawP = dv.getFloat32(off + 8, true);
          if (Number.isFinite(rawP) && rawP >= 0.02 && rawP <= 1.5) {
            p = Math.min(1, Math.max(0.1, rawP));
          }
        }
        pts.push({ x, y, p });
        prevX = x;
        prevY = y;
      }

      if (!valid || pts.length < 2) continue;
      // Compute continuity score (higher point count, realistic coordinates, non-zero path)
      const nonZero = pts.filter((p) => p.x > 0.5 || p.y > 0.5).length;
      if (nonZero < 2) continue;
      const avgStep = totalJump / Math.max(1, pts.length - 1);
      if (avgStep > 95) continue;
      const score = pts.length * 10 - (baseOffset * 0.25) - (avgStep > 60 ? 20 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestChain = pts;
      }
    }
  }

  if (bestChain.length < 2) return [];

  // Normalize coordinate system (Goodnotes standard A4 / iPad widths ~600–850pt or 1200+pt)
  let maxX = 0, maxY = 0;
  for (const p of bestChain) {
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  let scale = 1;
  if (maxX > pageDim.width * 1.15 || maxY > pageDim.height * 1.15) {
    scale = Math.min(pageDim.width / Math.max(maxX, pageDim.width), pageDim.height / Math.max(maxY, pageDim.height));
  }
  if (scale !== 1) {
    return bestChain.map((p) => ({ x: p.x * scale, y: p.y * scale, p: p.p }));
  }
  return bestChain;
}

function guessStrokeStyleFromRecord(fields) {
  let color = '#000000';
  let opacity = 1;
  let size = 2.4;

  for (const f of fields.fixed32) {
    // Check realistic stroke thickness floats
    if (Number.isFinite(f.f32) && f.f32 >= 0.9 && f.f32 <= 38) {
      size = Number(f.f32.toFixed(2));
    }
    // Check packed RGBA / ARGB uint32 colors (alpha >= 0x40)
    const u = f.u32;
    const a = (u >>> 24) & 0xff;
    const r = (u >>> 16) & 0xff;
    const g = (u >>> 8) & 0xff;
    const b = u & 0xff;
    if (a >= 0x45 && a <= 0xff && (r !== g || g !== b || r < 245)) {
      if (f.f32 < 0.01 || f.f32 > 1000 || Number.isNaN(f.f32)) {
        color = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
        opacity = a < 210 ? Number((a / 255).toFixed(2)) : 1;
      }
    }
  }

  const isHl = opacity < 0.78 || size > 11;
  return {
    tool: isHl ? 'highlighter' : 'pen',
    penType: isHl ? 'ball' : 'fountain',
    color,
    size: isHl ? Math.max(12, size) : Math.min(8, Math.max(1.6, size)),
    opacity: isHl ? (opacity < 0.85 ? opacity : 0.36) : 1
  };
}

function bytesToDataUrl(bytes, mime) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}

function detectImageMime(u8) {
  if (u8.length >= 4 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return 'image/png';
  if (u8.length >= 3 && u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'image/jpeg';
  if (u8.length >= 4 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46) return 'image/gif';
  return null;
}

function isPdfBytes(u8) {
  return u8.length >= 4 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46;
}

function isGoodnotesPackageEntries(entryMap) {
  const keys = Object.keys(entryMap);
  return keys.some((k) =>
    /(^|\/)(index\.notes\.pb|index\.attachments\.pb|notes\/|attachments\/)/i.test(k)
  );
}

// ==================== 4. GOODNOTES PACKAGE (.goodnotes) PARSER ====================
export async function parseGoodnotesPackage(rawEntries, rawTitle = 'Goodnotes Defteri', onProgress = null) {
  const keys = Object.keys(rawEntries);
  if (!keys.length) throw new Error('Boş .goodnotes arşivi');

  // Normalize optional single outer wrapper folder
  const firstSegs = new Set(keys.map((k) => k.split('/')[0]));
  const stripRoot = firstSegs.size === 1 && keys.every((k) => k.includes('/'));
  const entries = {};
  for (const k of keys) {
    const clean = stripRoot ? k.split('/').slice(1).join('/') : k;
    if (clean) entries[clean] = rawEntries[k];
  }

  const pdfAttachments = new Map();
  const imgAttachments = new Map();
  let fallbackThumbUrl = null;

  for (const [path, bytes] of Object.entries(entries)) {
    if (!bytes || !bytes.length) continue;
    if (/thumbnail\.(jpg|jpeg|png)$/i.test(path)) {
      const mime = detectImageMime(bytes) || 'image/jpeg';
      fallbackThumbUrl = bytesToDataUrl(bytes, mime);
      continue;
    }
    if (/^attachments\//i.test(path)) {
      const attId = path.replace(/^attachments\//i, '').split('/')[0].toUpperCase();
      if (isPdfBytes(bytes)) {
        try {
          const pdfPages = await importPdfBytesToPages(bytes);
          pdfAttachments.set(attId, pdfPages);
        } catch {
          // ignore broken embedded pdf
        }
      } else {
        const mime = detectImageMime(bytes);
        if (mime) {
          imgAttachments.set(attId, bytesToDataUrl(bytes, mime));
        }
      }
    }
  }

  // Collect all notes/<Page-UUID> files
  const noteFileMap = new Map();
  for (const [path, bytes] of Object.entries(entries)) {
    if (/^notes\//i.test(path)) {
      const noteId = path.replace(/^notes\//i, '').split('/')[0].toUpperCase();
      if (noteId) noteFileMap.set(noteId, bytes);
    }
  }

  // Parse index.notes.pb for canonical page order + template hints
  let orderedPageIds = [];
  let defaultTemplate = 'squared';
  if (entries['index.notes.pb']) {
    const idxText = utf8Decoder.decode(entries['index.notes.pb']);
    const lowerIdx = idxText.toLowerCase();
    if (lowerIdx.includes('cornell')) defaultTemplate = 'cornell';
    else if (lowerIdx.includes('dotted') || lowerIdx.includes('dot')) defaultTemplate = 'dotted';
    else if (lowerIdx.includes('ruled') || lowerIdx.includes('lined')) defaultTemplate = 'ruled';
    else if (lowerIdx.includes('blank') || pdfAttachments.size > 0) defaultTemplate = 'blank';
    else if (lowerIdx.includes('planner')) defaultTemplate = 'planner';

    const seen = new Set();
    const matches = idxText.match(UUID_RE) || [];
    for (const m of matches) {
      const u = m.toUpperCase();
      if (noteFileMap.has(u) && !seen.has(u)) {
        seen.add(u);
        orderedPageIds.push(u);
      }
    }
  }
  for (const id of noteFileMap.keys()) {
    if (!orderedPageIds.includes(id)) orderedPageIds.push(id);
  }

  // Gather primary PDF pages if notebook embeds a PDF document
  const primaryPdfPages = [];
  for (const pdfPgList of pdfAttachments.values()) {
    primaryPdfPages.push(...pdfPgList);
  }

  const totalPages = Math.max(orderedPageIds.length, primaryPdfPages.length, 1);
  const pages = [];

  for (let i = 0; i < totalPages; i++) {
    if (onProgress) onProgress(i + 1, totalPages);
    const basePdfPage = primaryPdfPages[i] || null;
    const orientation = basePdfPage?.orientation || 'portrait';
    const dim = getPageDimensions(orientation);

    const page = {
      id: uid('page'),
      template: basePdfPage ? 'blank' : normalizeTemplateId(defaultTemplate),
      paperColor: 'white',
      orientation,
      bookmarked: false,
      outlineTitle: basePdfPage?.outlineTitle || `Sayfa ${i + 1}`,
      outlineLevel: 0,
      pdfBgDataUrl: basePdfPage?.pdfBgDataUrl || (!orderedPageIds.length && !primaryPdfPages.length ? fallbackThumbUrl : null),
      pdfTextItems: basePdfPage?.pdfTextItems || [],
      pdfFormFields: basePdfPage?.pdfFormFields || [],
      layers: [{ id: 'layer-default', name: 'Katman 1', visible: true, locked: false }],
      activeLayerId: 'layer-default',
      strokes: [],
      shapes: [],
      tapes: [],
      texts: [],
      tables: [],
      images: []
    };

    const noteId = orderedPageIds[i];
    const pageBytes = noteId ? noteFileMap.get(noteId) : null;

    if (pageBytes && pageBytes.length > 0) {
      const records = splitLengthPrefixedRecords(pageBytes);
      const seenImagesOnPage = new Set();
      const seenTextsOnPage = new Set();

      for (const rec of records) {
        try {
          const fields = scanProtobufFields(rec, 0, rec.length, 0);
          const style = guessStrokeStyleFromRecord(fields);

          // 1. Decode embedded bv41 / bv4- compressed TPL ink blocks
          let foundComp = false;
          for (const blob of fields.bytesBlobs) {
            if (isFourCC(blob, 0, 0x62, 0x76, 0x34, 0x31) || isFourCC(blob, 0, 0x62, 0x76, 0x34, 0x2d)) {
              foundComp = true;
              const dec = decompressAppleLz4Stream(blob, 0);
              if (dec?.data?.length) {
                const pts = extractPointsFromTplBlob(dec.data, dim);
                if (pts.length >= 2) {
                  page.strokes.push({
                    id: uid('stk'),
                    layerId: 'layer-default',
                    tool: style.tool,
                    overInk: false,
                    penType: style.penType,
                    lineStyle: 'solid',
                    color: style.color,
                    size: style.size,
                    opacity: style.opacity,
                    points: pts
                  });
                }
              }
            }
          }

          // Fallback scan for raw bv41 headers anywhere inside record
          if (!foundComp) {
            for (let p = 0; p + 12 <= rec.length; p++) {
              if (isFourCC(rec, p, 0x62, 0x76, 0x34, 0x31) || isFourCC(rec, p, 0x62, 0x76, 0x34, 0x2d)) {
                const dec = decompressAppleLz4Stream(rec, p);
                if (dec?.data?.length) {
                  const pts = extractPointsFromTplBlob(dec.data, dim);
                  if (pts.length >= 2) {
                    page.strokes.push({
                      id: uid('stk'),
                      layerId: 'layer-default',
                      tool: style.tool,
                      overInk: false,
                      penType: style.penType,
                      lineStyle: 'solid',
                      color: style.color,
                      size: style.size,
                      opacity: style.opacity,
                      points: pts
                    });
                  }
                  p = Math.max(p, dec.endOffset - 1);
                }
              }
            }
          }

          // 2. Link referenced attachment images & text boxes
          for (const s of fields.strings) {
            const uuids = s.match(UUID_RE);
            if (uuids) {
              for (const u of uuids) {
                const key = u.toUpperCase();
                if (imgAttachments.has(key) && !seenImagesOnPage.has(key)) {
                  seenImagesOnPage.add(key);
                  page.images.push({
                    id: uid('img'),
                    src: imgAttachments.get(key),
                    x: 80 + (seenImagesOnPage.size - 1) * 28,
                    y: 110 + (seenImagesOnPage.size - 1) * 28,
                    w: 280,
                    h: 220,
                    layerId: 'layer-default'
                  });
                }
              }
              continue;
            }
            const trimmed = s.trim();
            if (
              trimmed.length >= 2 &&
              trimmed.length <= 220 &&
              !/^(Helvetica|Arial|Times|Georgia|SanFrancisco|SFPro|AppleColorEmoji|notes|attachments|search)/i.test(trimmed) &&
              !seenTextsOnPage.has(trimmed)
            ) {
              seenTextsOnPage.add(trimmed);
              if (seenTextsOnPage.size <= 24) {
                page.texts.push({
                  id: uid('txt'),
                  x: 64,
                  y: 68 + (seenTextsOnPage.size - 1) * 34,
                  width: 480,
                  text: trimmed,
                  fontSize: 16,
                  fontFamily: '-apple-system, "SF Pro Text", sans-serif',
                  fontWeight: '400',
                  fontStyle: 'normal',
                  align: 'left',
                  color: '#000000',
                  bgColor: 'transparent',
                  borderColor: 'transparent'
                });
              }
            }
          }
        } catch {
          // Skip malformed record cleanly without aborting page import
        }
      }
    }

    pages.push(page);
  }

  return {
    id: uid('nb'),
    title: rawTitle.replace(/\.(goodnotes|zip)$/i, '') || 'Goodnotes Defteri',
    folderId: null,
    coverId: 'ocean-leather',
    defaultTemplate: normalizeTemplateId(pages[0]?.template || defaultTemplate),
    defaultPaperColor: 'white',
    defaultOrientation: pages[0]?.orientation || 'portrait',
    scrollDirection: 'vertical',
    favorite: false,
    shared: false,
    trashed: false,
    importedFrom: 'goodnotes',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pages
  };
}

// ==================== 5. UNIVERSAL MULTI-FILE & FOLDER ARCHIVE IMPORTER ====================
export async function importGoodnotesOrArchiveFiles(fileList, app, options = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const { mode = 'new-notebook' } = options;
  const createdNotebooks = [];
  let createdFolderCount = 0;

  // Ensure nested folder path inside GRSY Notes matches Goodnotes Backup ZIP folders
  const folderCache = new Map();
  const ensureFolderHierarchy = async (dirParts, rootParentId) => {
    let parentId = rootParentId || null;
    let pathKey = '';
    for (const part of dirParts) {
      if (!part || part === '.' || part === '__MACOSX') continue;
      pathKey += `/${part}`;
      if (folderCache.has(pathKey)) {
        parentId = folderCache.get(pathKey);
        continue;
      }
      const existing = app.folders.find((f) => !f.trashed && f.parentId === parentId && f.title === part);
      if (existing) {
        folderCache.set(pathKey, existing.id);
        parentId = existing.id;
        continue;
      }
      const newFolder = {
        id: uid('fld'),
        title: part,
        color: '#007AFF',
        icon: '📁',
        parentId,
        favorite: false,
        shared: false,
        trashed: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      await db.put('folders', newFolder);
      app.folders.push(newFolder);
      createdFolderCount++;
      folderCache.set(pathKey, newFolder.id);
      parentId = newFolder.id;
    }
    return parentId;
  };

  for (const file of files) {
    const lower = file.name.toLowerCase();
    try {
      // A. PDF Document
      if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        app.showToast(`PDF içe aktarılıyor: ${file.name}`);
        const pages = await importPdfBytesToPages(await file.arrayBuffer(), (c, t) => {
          app.showToast(`PDF: ${c} / ${t} sayfa`);
        });
        if (mode === 'append-pages' && app.activeNotebook) {
          app.activeNotebook.pages.splice(app.currentPageIndex + 1, 0, ...pages);
          await app.saveActiveNotebook();
          await app.renderAllPages();
          app.scrollToPage(app.currentPageIndex + 1, true);
          app.showToast(`${pages.length} PDF sayfası eklendi`);
          return;
        }
        const nb = {
          id: uid('nb'),
          title: file.name.replace(/\.pdf$/i, ''),
          folderId: app.currentFolderId,
          coverId: 'crimson-classic',
          defaultTemplate: 'blank',
          defaultPaperColor: 'white',
          defaultOrientation: pages[0]?.orientation || 'portrait',
          scrollDirection: 'vertical',
          favorite: false,
          shared: false,
          trashed: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          pages
        };
        await db.put('notebooks', nb);
        createdNotebooks.push(nb);
        continue;
      }

      // B. .goodnotes or .zip (Either single .goodnotes archive or full Goodnotes Backup ZIP with folders!)
      if (lower.endsWith('.goodnotes') || lower.endsWith('.zip') || file.type === 'application/zip') {
        app.showToast(`Goodnotes paketi açılıyor: ${file.name}`);
        const u8 = new Uint8Array(await file.arrayBuffer());
        const archiveEntries = await unzipBytes(u8);

        if (isGoodnotesPackageEntries(archiveEntries)) {
          const nb = await parseGoodnotesPackage(archiveEntries, file.name, (c, t) => {
            app.showToast(`Goodnotes: Sayfa ${c} / ${t} aktarılıyor`);
          });
          if (mode === 'append-pages' && app.activeNotebook) {
            app.activeNotebook.pages.splice(app.currentPageIndex + 1, 0, ...nb.pages);
            await app.saveActiveNotebook();
            await app.renderAllPages();
            app.scrollToPage(app.currentPageIndex + 1, true);
            app.showToast(`${nb.pages.length} Goodnotes sayfası eklendi`);
            return;
          }
          nb.folderId = app.currentFolderId;
          await db.put('notebooks', nb);
          createdNotebooks.push(nb);
          continue;
        }

        // Full folder/library backup ZIP containing nested .goodnotes and .pdf files
        const nestedEntries = Object.entries(archiveEntries).filter(([path]) =>
          !path.startsWith('__MACOSX') && /\.(goodnotes|pdf|json|grsynotes)$/i.test(path)
        );

        let idx = 0;
        for (const [entryPath, bytes] of nestedEntries) {
          idx++;
          const parts = entryPath.split('/').filter(Boolean);
          const fileName = parts.pop() || 'Defter';
          const targetFolderId = await ensureFolderHierarchy(parts, app.currentFolderId);
          app.showToast(`Goodnotes yedek aktarımı (${idx}/${nestedEntries.length}): ${fileName}`);

          if (/\.goodnotes$/i.test(fileName)) {
            const innerEntries = await unzipBytes(bytes);
            const nb = await parseGoodnotesPackage(innerEntries, fileName);
            nb.folderId = targetFolderId;
            await db.put('notebooks', nb);
            createdNotebooks.push(nb);
          } else if (/\.pdf$/i.test(fileName)) {
            const pages = await importPdfBytesToPages(bytes);
            const nb = {
              id: uid('nb'),
              title: fileName.replace(/\.pdf$/i, ''),
              folderId: targetFolderId,
              coverId: 'crimson-classic',
              defaultTemplate: 'blank',
              defaultPaperColor: 'white',
              defaultOrientation: pages[0]?.orientation || 'portrait',
              scrollDirection: 'vertical',
              favorite: false,
              shared: false,
              trashed: false,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              pages
            };
            await db.put('notebooks', nb);
            createdNotebooks.push(nb);
          } else if (/\.(json|grsynotes)$/i.test(fileName)) {
            const parsed = JSON.parse(utf8Decoder.decode(bytes));
            if (Array.isArray(parsed?.pages)) {
              parsed.id = uid('nb');
              parsed.folderId = targetFolderId;
              await db.put('notebooks', parsed);
              createdNotebooks.push(parsed);
            }
          }
        }
        continue;
      }

      // C. GRSY Notes (.grsynotes / .json) or Backup Archive
      if (lower.endsWith('.json') || lower.endsWith('.grsynotes')) {
        const text = await file.text();
        const data = JSON.parse(text);
        if (Array.isArray(data?.pages)) {
          data.id = uid('nb');
          data.folderId = app.currentFolderId;
          data.updatedAt = Date.now();
          await db.put('notebooks', data);
          createdNotebooks.push(data);
        } else if (app.icloudBackup) {
          const res = await app.icloudBackup.restoreFromJsonString(text);
          if (res.cancelled) return;
          await app.reloadLibraryData();
          app.renderLibrary();
          app.icloudBackup.scheduleAutoMirror();
          app.showToast(`Yedekten ${res.notebooks} defter geri yüklendi`);
          return;
        }
      }
    } catch (err) {
      console.error('Goodnotes import error:', err);
      app.showToast(`"${file.name}" içe aktarılırken hata oluştu`);
    }
  }

  await app.reloadLibraryData();
  app.renderLibrary();
  app.icloudBackup?.scheduleAutoMirror();

  if (createdNotebooks.length === 1 && createdFolderCount === 0) {
    app.showToast(`"${createdNotebooks[0].title}" içe aktarıldı — yazmaya devam edebilirsiniz!`);
    app.openNotebook(createdNotebooks[0].id);
  } else if (createdNotebooks.length > 0 || createdFolderCount > 0) {
    app.showToast(`✅ ${createdNotebooks.length} defter ve ${createdFolderCount} klasör Goodnotes'tan aktarıldı`);
  }
}

function base64ToUint8Array(b64) {
  const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '');
  const bin = atob(clean);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

/**
 * Registers iPadOS "Open in GRSY Notes" / appUrlOpen listeners so .goodnotes,
 * .pdf, .zip, or .grsynotes files opened from Files or Goodnotes import directly.
 */
export function setupIncomingFileBridge(app) {
  const capApp = window.Capacitor?.Plugins?.App;
  if (!capApp) return;

  let lastUrl = '';
  let lastUrlTime = 0;

  async function handleIncomingFileUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    if (rawUrl === lastUrl && Date.now() - lastUrlTime < 3500) return;
    lastUrl = rawUrl;
    lastUrlTime = Date.now();

    const cleanPath = rawUrl.split('?')[0];
    let fileName = 'Belge.goodnotes';
    try {
      fileName = decodeURIComponent(cleanPath.split('/').pop() || 'Belge.goodnotes');
    } catch {
      fileName = cleanPath.split('/').pop() || 'Belge.goodnotes';
    }

    if (!/\.(goodnotes|pdf|zip|grsynotes|json)$/i.test(fileName)) {
      if (rawUrl.toLowerCase().includes('goodnotes')) fileName = `${fileName}.goodnotes`;
      else return;
    }

    const fs = window.Capacitor?.Plugins?.Filesystem;
    if (!fs) return;

    try {
      app.showToast(`📥 "${fileName}" içe aktarılıyor...`);
      const res = await fs.readFile({ path: rawUrl });
      const u8 = base64ToUint8Array(res?.data);
      const file = new File([u8], fileName);
      await importGoodnotesOrArchiveFiles([file], app, { mode: 'new-notebook' });
    } catch (err) {
      console.error('Incoming file bridge error:', err);
      app.showToast(`Dosya açılamadı: ${fileName}`);
    }
  }

  capApp.addListener?.('appUrlOpen', (event) => {
    if (event?.url) handleIncomingFileUrl(event.url);
  });

  capApp.getLaunchUrl?.().then((launch) => {
    if (launch?.url) handleIncomingFileUrl(launch.url);
  }).catch(() => {});
}
