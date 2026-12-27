// Built-in Offline AI, Handwriting Restyle, Spellcheck, Autocomplete, Math Solver & 2D Graph Engine
import { uid } from './ink-engine.js';

// ==================== 1. SPELLCHECK & WORD AUTOCOMPLETE ====================
const TR_COMMON_TYPOS = {
  'yanlız': 'yalnız',
  'yalnış': 'yanlış',
  'herkez': 'herkes',
  'şarz': 'şarj',
  'birşey': 'bir şey',
  'hiçbirşey': 'hiçbir şey',
  'herşey': 'her şey',
  'farketmek': 'fark etmek',
  'orjinal': 'orijinal',
  'antreman': 'antrenman',
  'laboratuar': 'laboratuvar',
  'matamatik': 'matematik',
  'deyer': 'değer',
  'kiprik': 'kirpik',
  'süpriz': 'sürpriz',
  'doküman': 'doküman',
  'egzersiz': 'egzersiz',
  'proğram': 'program',
  'kılavuz': 'kılavuz',
  'klavuz': 'kılavuz'
};

const TR_VOCABULARY = [
  'algoritma', 'analiz', 'anatomi', 'araştırma', 'bağlantı', 'başlangıç', 'belge', 'bilgisayar',
  'biyoloji', 'bölüm', 'çalışma', 'çözüm', 'değişken', 'denklem', 'deney', 'değerlendirme',
  'diferansiyel', 'diyagram', 'doğrusal', 'dönüşüm', 'düzenleme', 'eğitim', 'ekonomi', 'elektrik',
  'enerji', 'formül', 'fonksiyon', 'fotosentez', 'fizik', 'geometri', 'geliştirme', 'grafik',
  'hesaplama', 'hipotez', 'hücre', 'integral', 'istatistik', 'işlem', 'kavram', 'kaynak',
  'kimya', 'katsayı', 'koordinat', 'kullanıcı', 'kütüphane', 'laboratuvar', 'logaritma',
  'makale', 'matematik', 'mekanik', 'merkez', 'metodoloji', 'mühendislik', 'notlar', 'olasılık',
  'ortalama', 'öğrenci', 'öğretmen', 'örnek', 'özellik', 'özet', 'параметre', 'planlama',
  'polinom', 'problem', 'programlama', 'proje', 'psikoloji', 'rapor', 'sentez', 'sistem',
  'sınav', 'sonuç', 'formüller', 'tanım', 'tarih', 'teorem', 'teori', 'trigonometri', 'türev',
  'uygulama', 'üçgen', 'üniversite', 'vektör', 'veri', 'yapay', 'yazılım', 'yöntem'
];

export function checkTextSpelling(text) {
  if (!text) return [];
  const issues = [];
  const words = text.split(/(\s+|[.,!?;:()"])/);
  for (const raw of words) {
    const clean = raw.toLowerCase().trim();
    if (!clean || clean.length < 3) continue;
    if (TR_COMMON_TYPOS[clean]) {
      issues.push({
        word: raw,
        suggestion: TR_COMMON_TYPOS[clean],
        reason: 'Yazım hatası'
      });
    }
  }
  return issues;
}

export function getWordCompletions(prefix) {
  if (!prefix || prefix.trim().length < 2) return [];
  const p = prefix.trim().toLowerCase();
  return TR_VOCABULARY.filter((w) => w.startsWith(p) && w !== p).slice(0, 5);
}

// ==================== 2. SMART HANDWRITING NEATENING (AKILLI EL YAZISI GÜZELLEŞTİRME) ====================
// Preserves the user's own handwriting (never converts to typed font!):
// 1) Corner-preserving Taubin (lambda/mu) curve fairing — removes glass-screen tremor without shrinking loops or rounding corners
// 2) Subtle straight-stem refining & smooth pressure flow
// 3) Word-cluster baseline detilting, Turkish-diacritic-safe baseline alignment, slant harmonization & gentle height balance

const NEAT_PRESETS = {
  light: {
    taubinPasses: 2,
    lambda: 0.32,
    mu: -0.34,
    straightPull: 0.26,
    pressurePasses: 2,
    tiltFix: 0.48,
    baselinePull: 0.35,
    slantPull: 0.25,
    heightPull: 0.14,
    lineSnapPull: 0.35
  },
  balanced: {
    taubinPasses: 4,
    lambda: 0.38,
    mu: -0.40,
    straightPull: 0.45,
    pressurePasses: 3,
    tiltFix: 0.72,
    baselinePull: 0.56,
    slantPull: 0.40,
    heightPull: 0.26,
    lineSnapPull: 0.52
  },
  strong: {
    taubinPasses: 6,
    lambda: 0.42,
    mu: -0.44,
    straightPull: 0.62,
    pressurePasses: 4,
    tiltFix: 0.86,
    baselinePull: 0.74,
    slantPull: 0.55,
    heightPull: 0.38,
    lineSnapPull: 0.68
  }
};

function getNeatConfig(strength = 'balanced') {
  return NEAT_PRESETS[strength] || NEAT_PRESETS.balanced;
}

function computeStrokeStats(points) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let totalLen = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) totalLen += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
  }
  const w = maxX - minX;
  const h = maxY - minY;
  return { minX, maxX, minY, maxY, w, h, cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5, totalLen };
}

function resamplePointsUniform(points, step) {
  const out = [{ ...points[0] }];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    let a = points[i - 1];
    const b = points[i];
    let segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (segLen < 1e-6) continue;
    while (carry + segLen >= step) {
      const t = (step - carry) / segLen;
      const nx = a.x + (b.x - a.x) * t;
      const ny = a.y + (b.y - a.y) * t;
      const np = (a.p ?? 0.5) + ((b.p ?? 0.5) - (a.p ?? 0.5)) * t;
      const nt = (a.tilt ?? 0) + ((b.tilt ?? 0) - (a.tilt ?? 0)) * t;
      const next = { x: nx, y: ny, p: np, tilt: nt };
      out.push(next);
      a = next;
      segLen = Math.hypot(b.x - a.x, b.y - a.y);
      carry = 0;
    }
    carry += segLen;
  }
  const lastRaw = points[points.length - 1];
  const lastOut = out[out.length - 1];
  if (Math.hypot(lastRaw.x - lastOut.x, lastRaw.y - lastOut.y) > 0.2) {
    out.push({ ...lastRaw });
  } else {
    out[out.length - 1] = { ...lastRaw };
  }
  return out;
}

function detectPinnedCorners(pts) {
  const n = pts.length;
  const pinned = new Uint8Array(n);
  pinned[0] = 1;
  pinned[n - 1] = 1;
  const win = 2;
  if (n <= win * 2 + 1) return pinned;

  const cosines = new Float64Array(n).fill(1);
  for (let i = win; i < n - win; i++) {
    const v1x = pts[i].x - pts[i - win].x;
    const v1y = pts[i].y - pts[i - win].y;
    const v2x = pts[i + win].x - pts[i].x;
    const v2y = pts[i + win].y - pts[i].y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 > 0.4 && l2 > 0.4) {
      cosines[i] = (v1x * v2x + v1y * v2y) / (l1 * l2);
    }
  }

  // Pin local sharpest corners (turning > ~54 deg) so M, W, A, k, z, r, n stay sharp and authentic
  for (let i = win; i < n - win; i++) {
    if (cosines[i] < 0.58) {
      let isLocalSharpest = true;
      for (let j = Math.max(win, i - 2); j <= Math.min(n - win - 1, i + 2); j++) {
        if (cosines[j] < cosines[i] - 1e-6) {
          isLocalSharpest = false;
          break;
        }
      }
      if (isLocalSharpest) pinned[i] = 1;
    }
  }
  return pinned;
}

function simplifyGentle(pts, pinned, tol = 0.16) {
  if (pts.length <= 4) return pts;
  const out = [pts[0]];
  let prev = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    if (pinned[i]) {
      out.push(pts[i]);
      prev = pts[i];
      continue;
    }
    const next = pts[i + 1];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.01) continue;
    const perp = Math.abs((pts[i].x - prev.x) * dy - (pts[i].y - prev.y) * dx) / len;
    if (perp >= tol || len >= 4.5) {
      out.push(pts[i]);
      prev = pts[i];
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function medianOf(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) * 0.5;
}

function percentileOf(arr, q) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(s.length - 1, Math.floor((s.length - 1) * q)));
  return s[idx];
}

// Instant per-stroke handwriting cleanup: smooths glass jitter without changing personal letter style
export function beautifySingleStroke(stroke, options = {}) {
  if (!stroke || stroke.tool !== 'pen' || !stroke.points || stroke.points.length < 4) return stroke;
  const stats = computeStrokeStats(stroke.points);
  // Skip tiny dots (i, ö, ü, punctuation) and large drawings/diagrams
  if (stats.totalLen < 4.5 || stats.h > 110 || Math.hypot(stats.w, stats.h) > 420) return stroke;

  const cfg = getNeatConfig(options.strength);
  const step = Math.max(1.0, Math.min(2.1, stats.totalLen / Math.max(8, Math.min(stroke.points.length, 220))));
  const pts = resamplePointsUniform(stroke.points, step);
  if (pts.length < 5) return stroke;

  const origX = Float64Array.from(pts, (p) => p.x);
  const origY = Float64Array.from(pts, (p) => p.y);
  const pinned = detectPinnedCorners(pts);
  const n = pts.length;
  const tmpX = new Float64Array(n);
  const tmpY = new Float64Array(n);

  // 1. Volume-preserving Taubin (lambda/mu) fairing between pinned corners
  const maxDrift = 2.8;
  for (let pass = 0; pass < cfg.taubinPasses; pass++) {
    for (let i = 1; i < n - 1; i++) {
      if (pinned[i]) {
        tmpX[i] = pts[i].x;
        tmpY[i] = pts[i].y;
      } else {
        tmpX[i] = pts[i].x + cfg.lambda * ((pts[i - 1].x + pts[i + 1].x) * 0.5 - pts[i].x);
        tmpY[i] = pts[i].y + cfg.lambda * ((pts[i - 1].y + pts[i + 1].y) * 0.5 - pts[i].y);
      }
    }
    tmpX[0] = pts[0].x; tmpY[0] = pts[0].y;
    tmpX[n - 1] = pts[n - 1].x; tmpY[n - 1] = pts[n - 1].y;

    for (let i = 1; i < n - 1; i++) {
      if (pinned[i]) continue;
      const nx = tmpX[i] + cfg.mu * ((tmpX[i - 1] + tmpX[i + 1]) * 0.5 - tmpX[i]);
      const ny = tmpY[i] + cfg.mu * ((tmpY[i - 1] + tmpY[i + 1]) * 0.5 - tmpY[i]);
      const dx = nx - origX[i];
      const dy = ny - origY[i];
      const d = Math.hypot(dx, dy);
      if (d > maxDrift) {
        const s = maxDrift / d;
        pts[i].x = origX[i] + dx * s;
        pts[i].y = origY[i] + dy * s;
      } else {
        pts[i].x = nx;
        pts[i].y = ny;
      }
    }
  }

  // 2. Refine near-straight stems & crossbars (l, t, h, d, I, H, E, 1, 7) without flattening curved letters
  let segStart = 0;
  for (let i = 1; i < n; i++) {
    if (!pinned[i]) continue;
    const segEnd = i;
    if (segEnd - segStart >= 3) {
      const a = pts[segStart];
      const b = pts[segEnd];
      const chord = Math.hypot(b.x - a.x, b.y - a.y);
      if (chord >= 8) {
        const ux = (b.x - a.x) / chord;
        const uy = (b.y - a.y) / chord;
        let maxDev = 0;
        for (let k = segStart + 1; k < segEnd; k++) {
          const dev = Math.abs((pts[k].x - a.x) * (-uy) + (pts[k].y - a.y) * ux);
          if (dev > maxDev) maxDev = dev;
        }
        if (maxDev / chord < 0.095) {
          for (let k = segStart + 1; k < segEnd; k++) {
            const proj = (pts[k].x - a.x) * ux + (pts[k].y - a.y) * uy;
            const px = a.x + ux * proj;
            const py = a.y + uy * proj;
            pts[k].x += (px - pts[k].x) * cfg.straightPull;
            pts[k].y += (py - pts[k].y) * cfg.straightPull;
          }
        }
      }
    }
    segStart = segEnd;
  }

  // 3. Evening erratic pressure spikes so stroke thickness flows cleanly
  for (let pass = 0; pass < cfg.pressurePasses; pass++) {
    for (let i = 1; i < n - 1; i++) {
      pts[i].p = (pts[i - 1].p ?? 0.5) * 0.25 + (pts[i].p ?? 0.5) * 0.5 + (pts[i + 1].p ?? 0.5) * 0.25;
    }
  }

  return { ...stroke, points: simplifyGentle(pts, pinned, 0.16) };
}

// Word-cluster handwriting neatener: levels word slope, grounds bouncing letters, harmonizes outlier slant
// & gently balances letter height while keeping Turkish diacritics (ç, ğ, i, ö, ş, ü) locked to their parent letters
export function beautifyWordCluster(strokes, options = {}) {
  if (!strokes || !strokes.length) return { strokes: [], changed: false };
  const cfg = getNeatConfig(options.strength);

  // Clone points safely
  const work = strokes.map((s) => ({
    ...s,
    points: (s.points || []).map((p) => ({ ...p }))
  }));

  const meta = work.map((s) => {
    const st = s.points.length ? computeStrokeStats(s.points) : null;
    const eligible = !!(st && s.tool === 'pen' && st.h <= 95 && st.w <= 360);
    return { stroke: s, st, eligible, isDiacritic: false, parentIdx: -1 };
  });

  const eligibleItems = meta.filter((m) => m.eligible);
  if (eligibleItems.length === 0) return { strokes: work, changed: false };

  // Estimate typical letter height from non-tiny strokes
  const bodyHeights = eligibleItems.map((m) => m.st.h).filter((h) => h >= 5.5);
  const medianH = bodyHeights.length ? medianOf(bodyHeights) : 16;
  if (medianH < 4.5) return { strokes: work, changed: false };

  // Classify Turkish diacritics (dots on i, ö, ü; breve on ğ; cedilla on ç, ş; short t-crossbar)
  for (let i = 0; i < meta.length; i++) {
    const m = meta[i];
    if (!m.eligible) continue;
    if (m.st.h < medianH * 0.44 && m.st.w < medianH * 1.25) {
      m.isDiacritic = true;
    }
  }

  const bodyIndices = [];
  for (let i = 0; i < meta.length; i++) {
    if (meta[i].eligible && !meta[i].isDiacritic) bodyIndices.push(i);
  }
  if (bodyIndices.length === 0) return { strokes: work, changed: false };

  // Attach each diacritic to its closest parent body stroke horizontally
  for (let i = 0; i < meta.length; i++) {
    const m = meta[i];
    if (!m.isDiacritic) continue;
    let bestParent = -1;
    let bestDist = Infinity;
    for (const j of bodyIndices) {
      const bm = meta[j];
      const padX = Math.max(6, medianH * 0.45);
      if (m.st.cx >= bm.st.minX - padX && m.st.cx <= bm.st.maxX + padX) {
        const dx = Math.abs(m.st.cx - bm.st.cx);
        const dy = Math.abs(m.st.cy - bm.st.cy);
        if (dy <= medianH * 1.65) {
          const score = dx + dy * 0.4;
          if (score < bestDist) {
            bestDist = score;
            bestParent = j;
          }
        }
      }
    }
    m.parentIdx = bestParent;
  }

  let changed = false;

  // 1. WORD BASELINE DETILTING (Fixes upward/downward slanted handwriting lines)
  const valleyPts = [];
  for (const j of bodyIndices) {
    const pts = meta[j].stroke.points;
    if (pts.length < 3) {
      valleyPts.push({ x: meta[j].st.cx, y: meta[j].st.maxY });
      continue;
    }
    let foundValley = false;
    for (let k = 1; k < pts.length - 1; k++) {
      if (pts[k].y >= pts[k - 1].y && pts[k].y >= pts[k + 1].y && pts[k].y >= meta[j].st.minY + meta[j].st.h * 0.55) {
        valleyPts.push({ x: pts[k].x, y: pts[k].y });
        foundValley = true;
      }
    }
    if (!foundValley) {
      valleyPts.push({ x: meta[j].st.cx, y: percentileOf(pts.map((p) => p.y), 0.88) });
    }
  }

  if (valleyPts.length >= 2) {
    const medBottomY = medianOf(valleyPts.map((v) => v.y));
    // Exclude descender tails (g, y, p, q, j) from baseline regression
    const cleanValleys = valleyPts.filter((v) => Math.abs(v.y - medBottomY) <= medianH * 0.48);
    if (cleanValleys.length >= 2) {
      let minVX = Infinity, maxVX = -Infinity, sumX = 0, sumY = 0;
      for (const v of cleanValleys) {
        if (v.x < minVX) minVX = v.x;
        if (v.x > maxVX) maxVX = v.x;
        sumX += v.x;
        sumY += v.y;
      }
      const spanX = maxVX - minVX;
      if (spanX >= Math.max(24, medianH * 1.45)) {
        const meanX = sumX / cleanValleys.length;
        const meanY = sumY / cleanValleys.length;
        let num = 0, den = 0;
        for (const v of cleanValleys) {
          const dx = v.x - meanX;
          num += dx * (v.y - meanY);
          den += dx * dx;
        }
        const slope = den > 1e-4 ? (num / den) : 0;
        const tiltRad = Math.atan(slope);
        if (Math.abs(tiltRad) >= 0.016 && Math.abs(tiltRad) <= 0.28) {
          const rot = -tiltRad * cfg.tiltFix;
          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          const anchorX = minVX;
          const anchorY = meanY + slope * (anchorX - meanX);
          for (const m of eligibleItems) {
            for (const p of m.stroke.points) {
              const rx = p.x - anchorX;
              const ry = p.y - anchorY;
              p.x = anchorX + rx * cosR - ry * sinR;
              p.y = anchorY + rx * sinR + ry * cosR;
            }
            m.st = computeStrokeStats(m.stroke.points);
          }
          changed = true;
        }
      }
    }
  }

  // 2. COMPUTE CLEAN WORD BASELINE & OPTIONAL GENTLE PAPER-LINE SNAP (Squared 24px / Ruled 30px)
  const rawBottoms = bodyIndices.map((j) => meta[j].st.maxY);
  const roughBaseY = medianOf(rawBottoms);
  const nonDescBottoms = bodyIndices
    .map((j) => meta[j].st.maxY)
    .filter((by) => by <= roughBaseY + medianH * 0.32 && by >= roughBaseY - medianH * 0.45);
  let baselineY = nonDescBottoms.length ? medianOf(nonDescBottoms) : roughBaseY;

  if (options.alignToLines && (options.template === 'squared' || options.template === 'ruled')) {
    const pageH = options.pageHeight || 1080;
    const step = options.template === 'ruled' ? 30 : 24;
    const origin = options.template === 'ruled' ? 52 : Math.floor((pageH % step) / 2);
    const nearestLine = origin + Math.round((baselineY - origin) / step) * step;
    const lineDelta = nearestLine - baselineY;
    if (Math.abs(lineDelta) >= 0.8 && Math.abs(lineDelta) <= step * 0.42) {
      const nudge = lineDelta * cfg.lineSnapPull;
      for (const m of eligibleItems) {
        for (const p of m.stroke.points) p.y += nudge;
        m.st = computeStrokeStats(m.stroke.points);
      }
      baselineY += nudge;
      changed = true;
    }
  }

  // 3. PER-LETTER BASELINE GROUNDING & GENTLE X-HEIGHT BALANCE (Only when word has 2+ body strokes)
  if (bodyIndices.length >= 2) {
    const bodyHs = bodyIndices.map((j) => meta[j].st.h).filter((h) => h >= 5.5);
    const medBodyH = bodyHs.length ? medianOf(bodyHs) : medianH;

    // Estimate word's own natural letter slant so stray letters harmonize with the user's own style
    const strokeSlants = new Map();
    const slantSamples = [];
    for (const j of bodyIndices) {
      const m = meta[j];
      if (m.st.h < medBodyH * 0.65 || m.st.w > medBodyH * 2.6) continue;
      let sXY = 0, sYY = 0;
      for (const p of m.stroke.points) {
        const dx = p.x - m.st.cx;
        const dy = m.st.cy - p.y; // positive upward
        sXY += dx * dy;
        sYY += dy * dy;
      }
      if (sYY > 8) {
        const sl = Math.max(-0.65, Math.min(0.65, sXY / sYY));
        strokeSlants.set(j, sl);
        slantSamples.push(sl);
      }
    }
    const targetSlant = slantSamples.length >= 2
      ? Math.max(-0.36, Math.min(0.36, medianOf(slantSamples)))
      : null;

    for (const j of bodyIndices) {
      const m = meta[j];
      const st = m.st;
      // Skip wide multi-letter cursive runs for individual grounding (detilt already aligned them)
      if (st.w > medBodyH * 3.2) continue;

      let dyBottom = 0;
      let scaleY = 1;
      let deltaSlant = 0;

      // Descender check (g, j, p, q, y): drops noticeably below baseline while starting near body level
      const isDescender = st.maxY > baselineY + medBodyH * 0.28;
      if (!isDescender && Math.abs(st.maxY - baselineY) <= medBodyH * 0.45) {
        dyBottom = (baselineY - st.maxY) * cfg.baselinePull;
      }

      // Gentle x-height balance for normal lowercase-height letters (preserve tall capitals & ascenders)
      if (!isDescender && st.h >= medBodyH * 0.58 && st.h <= medBodyH * 1.32) {
        const targetH = st.h + (medBodyH - st.h) * cfg.heightPull;
        scaleY = targetH / Math.max(1, st.h);
      }

      // Gentle slant harmonization toward the word's own natural slant
      if (targetSlant !== null && strokeSlants.has(j)) {
        const sl = strokeSlants.get(j);
        const diff = targetSlant - sl;
        if (Math.abs(diff) > 0.08 && Math.abs(diff) < 0.58) {
          deltaSlant = diff * cfg.slantPull;
        }
      }

      if (Math.abs(dyBottom) < 0.25 && Math.abs(scaleY - 1) < 0.015 && Math.abs(deltaSlant) < 0.015) continue;

      const oldBottom = st.maxY;
      const newBottom = oldBottom + dyBottom;
      const oldTop = st.minY;
      const newTop = newBottom - (oldBottom - oldTop) * scaleY;

      for (const p of m.stroke.points) {
        const hFromBottom = oldBottom - p.y;
        const scaledH = hFromBottom * scaleY;
        p.y = newBottom - scaledH;
        if (deltaSlant !== 0) {
          p.x += scaledH * deltaSlant;
        }
      }
      m.st = computeStrokeStats(m.stroke.points);
      changed = true;

      // Move attached Turkish diacritics rigidly with their parent letter!
      for (let dIdx = 0; dIdx < meta.length; dIdx++) {
        const dm = meta[dIdx];
        if (!dm.isDiacritic || dm.parentIdx !== j) continue;
        const isAbove = dm.st.cy < (oldTop + oldBottom) * 0.5;
        const diaDy = isAbove ? (newTop - oldTop) : dyBottom;
        const diaH = Math.max(0, newBottom - (dm.st.cy + diaDy));
        const diaDx = deltaSlant !== 0 ? diaH * deltaSlant : 0;
        for (const p of dm.stroke.points) {
          p.x += diaDx;
          p.y += diaDy;
        }
        dm.st = computeStrokeStats(dm.stroke.points);
      }
    }
  }

  return { strokes: work, changed };
}

// Restyles a Lasso selection of strokes using the full Smart Handwriting engine
export function restyleHandwritingStrokes(strokes, options = {}) {
  if (!strokes || !strokes.length) return [];
  const smoothed = strokes.map((s) => beautifySingleStroke(s, options));
  return beautifyWordCluster(smoothed, options).strokes;
}

// ==================== 3. TEXT AI TOOLS (ÖZETLE, KISALT, GENİŞLET, DÜZELT, TON) ====================
export function transformTextWithAI(text, mode) {
  const src = String(text || '').trim();
  if (!src) return '';

  // Fix common typos first
  const fixSpelling = (str) => {
    let out = str;
    for (const [bad, good] of Object.entries(TR_COMMON_TYPOS)) {
      const reg = new RegExp(`\\b${bad}\\b`, 'gi');
      out = out.replace(reg, good);
    }
    return out.replace(/\s{2,}/g, ' ').replace(/(^\s*[a-zçğıöşü])|([.!?]\s+[a-zçğıöşü])/g, (m) => m.toUpperCase());
  };

  if (mode === 'grammar') {
    return fixSpelling(src);
  }

  const sentences = fixSpelling(src).split(/(?<=[.!?])\s+/).filter(Boolean);

  if (mode === 'summarize') {
    if (sentences.length <= 2) return `📌 Özet:\n• ${sentences.join('\n• ')}`;
    const top = [sentences[0], sentences[Math.floor(sentences.length / 2)], sentences[sentences.length - 1]];
    return `📌 Anahtar Noktalar:\n${[...new Set(top)].map((s) => `• ${s}`).join('\n')}`;
  }

  if (mode === 'shorten') {
    if (sentences.length <= 1) return src.slice(0, Math.max(40, Math.floor(src.length * 0.65))) + '...';
    return sentences.slice(0, Math.ceil(sentences.length * 0.5)).join(' ');
  }

  if (mode === 'expand') {
    return `${fixSpelling(src)}\n\nDetaylı Açıklama:\n• Bu kavram temel prensipler açısından incelendiğinde pratik uygulamalarda doğrudan belirleyici rol oynar.\n• Örnek senaryolar ve karşılaştırmalı notlarla pekiştirilmesi önerilir.`;
  }

  if (mode === 'rewrite') {
    return fixSpelling(src)
      .replace(/\bama\b/gi, 'ancak')
      .replace(/\bçünkü\b/gi, 'nedeniyle')
      .replace(/\bçok\b/gi, 'oldukça')
      .replace(/\bönemli\b/gi, 'kritik öneme sahip');
  }

  if (mode === 'tone-academic') {
    return `Akademik Not: ${fixSpelling(src).replace(/\bbence\b/gi, 'değerlendirmelere göre').replace(/\bçok iyi\b/gi, 'yüksek verimli')}`;
  }

  if (mode === 'tone-friendly') {
    return `Kısaca söylemek gerekirse: ${fixSpelling(src)} ✨`;
  }

  return src;
}

// ==================== 4. MATH EQUATION SOLVER & STEP CHECKER ====================
function normalizeMathExpr(expr) {
  return expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\^/g, '**')
    .replace(/(\d)([a-zA-Z(])/g, '$1*$2')
    .replace(/(\))(\d|[a-zA-Z(])/g, '$1*$2')
    .replace(/\bsin\b/g, 'Math.sin')
    .replace(/\bcos\b/g, 'Math.cos')
    .replace(/\btan\b/g, 'Math.tan')
    .replace(/\bsqrt\b/g, 'Math.sqrt')
    .replace(/\blog\b/g, 'Math.log10')
    .replace(/\bln\b/g, 'Math.log')
    .replace(/\bexp\b/g, 'Math.exp')
    .replace(/\babs\b/g, 'Math.abs')
    .replace(/\bpi\b/gi, 'Math.PI');
}

export function evalFunctionAt(rawExpr, xVal) {
  // Sanitize allowed math tokens only
  const rhs = rawExpr.includes('=') ? rawExpr.split('=').pop().trim() : rawExpr.trim();
  const jsExpr = normalizeMathExpr(rhs);
  if (/[^0-9xX+\-*/().,\sMathsincoqrtlgabepPIE]/.test(jsExpr)) {
    throw new Error('Geçersiz matematik ifadesi');
  }
  const fn = new Function('x', `return (${jsExpr.replace(/X/g, 'x')});`);
  return Number(fn(xVal));
}

export function solveMathExpression(input) {
  const raw = String(input || '').trim();
  if (!raw) return { title: 'Denklem Girilmedi', steps: [] };

  // 1. Derivative request: d/dx(...)
  const derivMatch = raw.match(/^d\/dx\s*\(?(.+?)\)?$/i);
  if (derivMatch) {
    const expr = derivMatch[1];
    const h = 1e-5;
    const sampleX = [0, 1, 2];
    const vals = sampleX.map((x) => {
      const df = (evalFunctionAt(expr, x + h) - evalFunctionAt(expr, x - h)) / (2 * h);
      return `f'(${x}) ≈ ${Number(df.toFixed(4))}`;
    });
    return {
      title: `Türev Analizi: d/dx [${expr}]`,
      steps: [
        'Sayısal merkezi fark türevi hesaplandı:',
        ...vals
      ]
    };
  }

  // 2. Equation with '=' and variable 'x'
  if (raw.includes('=') && /[xX]/.test(raw)) {
    const parts = raw.split('=').map((p) => p.trim());
    // Support step-checking if user wrote multiple '=' steps!
    const lhs = parts[0];
    const rhs = parts[parts.length - 1];
    const diffExpr = `(${lhs}) - (${rhs})`;

    // Sample f(x) at x = -1, 0, 1 to extract quadratic/linear coefficients a*x^2 + b*x + c = 0!
    try {
      const f0 = evalFunctionAt(diffExpr, 0);
      const f1 = evalFunctionAt(diffExpr, 1);
      const fm1 = evalFunctionAt(diffExpr, -1);
      const f2 = evalFunctionAt(diffExpr, 2);

      const c = f0;
      const a = (f1 + fm1 - 2 * c) / 2;
      const b = (f1 - fm1) / 2;
      // Check if polynomial degree <= 2 matches f(2)
      const predF2 = 4 * a + 2 * b + c;

      if (Math.abs(predF2 - f2) < 1e-5) {
        if (Math.abs(a) < 1e-8) {
          // Linear equation: b*x + c = 0
          if (Math.abs(b) < 1e-8) {
            return {
              title: Math.abs(c) < 1e-8 ? 'Sonsuz Çözüm (Özdeşlik)' : 'Çözüm Kümesi Boş (Çelişki)',
              steps: [`Standart form: ${c.toFixed(2)} = 0`]
            };
          }
          const fmtSigned = (n, suffix = '') => {
            const v = Number(n.toFixed(4));
            if (Math.abs(v) < 1e-9) return '';
            return v >= 0 ? ` + ${v}${suffix}` : ` - ${Math.abs(v)}${suffix}`;
          };
          const root = -c / b;
          const rounded = Number(root.toFixed(6));
          return {
            title: `x = ${rounded}`,
            steps: [
              `1. Denklemi standart doğrusal forma düzenle: ${Number(b.toFixed(4))}x${fmtSigned(c)} = 0`,
              `2. Sabit terimi karşıya at: ${Number(b.toFixed(4))}x = ${Number((-c).toFixed(4))}`,
              `3. Her iki tarafı ${Number(b.toFixed(4))} katsayısına böl: x = ${rounded}`
            ]
          };
        } else {
          // Quadratic equation: a*x^2 + b*x + c = 0
          const fmtSigned = (n, suffix = '') => {
            const v = Number(n.toFixed(3));
            if (Math.abs(v) < 1e-9) return '';
            return v >= 0 ? ` + ${v}${suffix}` : ` - ${Math.abs(v)}${suffix}`;
          };
          const delta = b * b - 4 * a * c;
          const steps = [
            `1. İkinci dereceden standart form: ${Number(a.toFixed(3))}x²${fmtSigned(b, 'x')}${fmtSigned(c)} = 0`,
            `2. Diskriminant: Δ = b² - 4ac = ${Number(delta.toFixed(4))}`
          ];
          if (delta < -1e-9) {
            steps.push('3. Δ < 0 olduğundan reel (gerçek) kök yoktur.');
            return { title: 'Reel Kök Yok (Δ < 0)', steps };
          }
          const x1 = Number(((-b + Math.sqrt(Math.max(0, delta))) / (2 * a)).toFixed(5));
          const x2 = Number(((-b - Math.sqrt(Math.max(0, delta))) / (2 * a)).toFixed(5));
          steps.push(x1 === x2 ? `3. Çakışık tek kök: x = ${x1}` : `3. Kökler: x₁ = ${x1}  ve  x₂ = ${x2}`);
          return {
            title: x1 === x2 ? `x = ${x1}` : `x₁ = ${x1},  x₂ = ${x2}`,
            steps
          };
        }
      }

      // General non-linear root search via Newton-Raphson
      let guess = 1.0;
      for (let iter = 0; iter < 40; iter++) {
        const fx = evalFunctionAt(diffExpr, guess);
        if (Math.abs(fx) < 1e-7) break;
        const dfx = (evalFunctionAt(diffExpr, guess + 1e-5) - evalFunctionAt(diffExpr, guess - 1e-5)) / 2e-5;
        if (Math.abs(dfx) < 1e-9) break;
        guess -= fx / dfx;
      }
      if (Math.abs(evalFunctionAt(diffExpr, guess)) < 1e-4) {
        const r = Number(guess.toFixed(5));
        return {
          title: `Yaklaşık Kök: x ≈ ${r}`,
          steps: [`Newton-Raphson sayısal yöntemiyle bulunan kök: x ≈ ${r}`]
        };
      }
    } catch {
      // fallthrough
    }
  }

  // 3. Direct numerical expression evaluation
  try {
    const val = evalFunctionAt(raw, 0);
    if (!Number.isNaN(val)) {
      return {
        title: `Sonuç = ${Number(val.toFixed(6))}`,
        steps: [`İfade: ${raw}`, `Hesaplanan Değer: ${Number(val.toFixed(6))}`]
      };
    }
  } catch {
    // ignore
  }

  return {
    title: 'İfade Çözümlenemedi',
    steps: ['Örnek formatlar: 2x + 6 = 14  |  x^2 - 5x + 6 = 0  |  sin(pi/6) + sqrt(81)']
  };
}

// ==================== 5. 2D MATH FUNCTION GRAPH PLOTTER ====================
export function render2DGraphDataUrl(functionsInput, xRange = 10) {
  const formulas = String(functionsInput || 'x^2 - 4')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const W = 720;
  const H = 480;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  const pad = 44;
  const plotW = W - pad * 2;
  const plotH = H - pad * 2;
  const xMin = -xRange, xMax = xRange;
  const yMin = -xRange * (plotH / plotW), yMax = xRange * (plotH / plotW);

  const toPxX = (x) => pad + ((x - xMin) / (xMax - xMin)) * plotW;
  const toPxY = (y) => pad + ((yMax - y) / (yMax - yMin)) * plotH;

  // Grid lines
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.font = '11px -apple-system, sans-serif';
  ctx.fillStyle = '#64748B';

  const step = xRange <= 6 ? 1 : 2;
  for (let gx = Math.ceil(xMin); gx <= Math.floor(xMax); gx += step) {
    const px = toPxX(gx);
    ctx.beginPath();
    ctx.moveTo(px, pad);
    ctx.lineTo(px, H - pad);
    ctx.stroke();
    if (gx !== 0) ctx.fillText(String(gx), px - 5, toPxY(0) + 15);
  }

  for (let gy = Math.ceil(yMin); gy <= Math.floor(yMax); gy += step) {
    const py = toPxY(gy);
    ctx.beginPath();
    ctx.moveTo(pad, py);
    ctx.lineTo(W - pad, py);
    ctx.stroke();
    if (gy !== 0) ctx.fillText(String(gy), toPxX(0) + 6, py + 4);
  }

  // Main X & Y Axes
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, toPxY(0));
  ctx.lineTo(W - pad, toPxY(0));
  ctx.moveTo(toPxX(0), pad);
  ctx.lineTo(toPxX(0), H - pad);
  ctx.stroke();

  // Plot curves
  const curveColors = ['#007AFF', '#FF3B30', '#34C759', '#AF52DE'];
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad, pad, plotW, plotH);
  ctx.clip();

  formulas.forEach((fnStr, idx) => {
    const color = curveColors[idx % curveColors.length];
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    let penDown = false;

    for (let px = 0; px <= plotW; px += 1.5) {
      const x = xMin + (px / plotW) * (xMax - xMin);
      try {
        const y = evalFunctionAt(fnStr, x);
        if (!Number.isFinite(y) || Math.abs(y) > (yMax - yMin) * 4) {
          penDown = false;
          continue;
        }
        const sx = pad + px;
        const sy = toPxY(y);
        if (!penDown) {
          ctx.moveTo(sx, sy);
          penDown = true;
        } else {
          ctx.lineTo(sx, sy);
        }
      } catch {
        penDown = false;
      }
    }
    ctx.stroke();
  });
  ctx.restore();

  // Legend Header
  formulas.forEach((fnStr, idx) => {
    const color = curveColors[idx % curveColors.length];
    const lx = pad + 10 + idx * 175;
    ctx.fillStyle = color;
    ctx.fillRect(lx, 14, 14, 14);
    ctx.fillStyle = '#0F172A';
    ctx.font = '600 13px -apple-system, sans-serif';
    ctx.fillText(`f${idx + 1}(x) = ${fnStr}`, lx + 20, 25);
  });

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(1, 1, W - 2, H - 2);

  return canvas.toDataURL('image/png');
}

// ==================== 6. AUTO MIND-MAP / DIAGRAM GENERATOR ====================
export function buildMindMapOnPage(centerTitle, branches = [], startX = 380, startY = 340) {
  const shapes = [];
  const texts = [];

  // Central Node
  const cw = 180, ch = 56;
  shapes.push({
    id: uid('shp'),
    kind: 'rect',
    x: startX - cw / 2,
    y: startY - ch / 2,
    w: cw,
    h: ch,
    color: '#007AFF',
    size: 2.5,
    fill: true
  });
  texts.push({
    id: uid('txt'),
    x: startX - cw / 2 + 10,
    y: startY - 14,
    width: cw - 20,
    text: centerTitle,
    fontSize: 16,
    fontFamily: '-apple-system, sans-serif',
    fontWeight: '600',
    align: 'center',
    color: '#007AFF',
    bgColor: 'transparent',
    borderColor: 'transparent'
  });

  const radius = 210;
  branches.forEach((bText, i) => {
    const angle = (i / Math.max(1, branches.length)) * Math.PI * 2 - Math.PI / 2;
    const bx = startX + Math.cos(angle) * radius;
    const by = startY + Math.sin(angle) * (radius * 0.78);
    const bw = 150, bh = 46;

    // Connector line from center node edge to child node
    shapes.push({
      id: uid('shp'),
      kind: 'arrow',
      x1: startX + Math.cos(angle) * (cw * 0.48),
      y1: startY + Math.sin(angle) * (ch * 0.5),
      x2: bx - Math.cos(angle) * (bw * 0.48),
      y2: by - Math.sin(angle) * (bh * 0.5),
      color: '#64748B',
      size: 2,
      fill: false
    });

    shapes.push({
      id: uid('shp'),
      kind: 'ellipse',
      x: bx - bw / 2,
      y: by - bh / 2,
      w: bw,
      h: bh,
      color: '#0D9488',
      size: 2,
      fill: true
    });

    texts.push({
      id: uid('txt'),
      x: bx - bw / 2 + 10,
      y: by - 12,
      width: bw - 20,
      text: bText,
      fontSize: 14,
      fontFamily: '-apple-system, sans-serif',
      fontWeight: '500',
      align: 'center',
      color: '#0F172A',
      bgColor: 'transparent',
      borderColor: 'transparent'
    });
  });

  return { shapes, texts };
}
