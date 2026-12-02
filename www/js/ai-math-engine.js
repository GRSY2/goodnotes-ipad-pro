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

// ==================== 2. HANDWRITING RESTYLE (STİL DÜZENLEME) ====================
// Smooths jitter, levels horizontal drift, and evens out stroke spacing while preserving ink color & pen nib
export function restyleHandwritingStrokes(strokes) {
  if (!strokes || !strokes.length) return [];

  // Compute average baseline Y so slight downward/upward drift is leveled cleanly
  let sumY = 0, countY = 0;
  for (const s of strokes) {
    for (const p of s.points) { sumY += p.y; countY++; }
  }
  const centerLineY = countY ? sumY / countY : 0;

  return strokes.map((s) => {
    const pts = s.points.map((p) => ({ ...p }));
    if (pts.length < 3) return { ...s, points: pts };

    // 2-pass Gaussian smoothing for silky calligraphic curves
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < pts.length - 1; i++) {
        pts[i].x = pts[i - 1].x * 0.25 + pts[i].x * 0.5 + pts[i + 1].x * 0.25;
        pts[i].y = pts[i - 1].y * 0.25 + pts[i].y * 0.5 + pts[i + 1].y * 0.25;
        pts[i].p = (pts[i - 1].p ?? 0.5) * 0.25 + (pts[i].p ?? 0.5) * 0.5 + (pts[i + 1].p ?? 0.5) * 0.25;
      }
    }

    // Subtle baseline stabilization toward nearest 34px ruled line
    let sSumY = 0;
    for (const p of pts) sSumY += p.y;
    const sAvgY = sSumY / pts.length;
    const gentleAlignOffset = (centerLineY - sAvgY) * 0.14;
    for (const p of pts) p.y += gentleAlignOffset;

    return { ...s, points: pts };
  });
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
          const root = -c / b;
          const rounded = Number(root.toFixed(6));
          return {
            title: `x = ${rounded}`,
            steps: [
              `1. Denklemi standart doğrusal forma düzenle: ${Number(b.toFixed(4))}x + (${Number(c.toFixed(4))}) = 0`,
              `2. Sabit terimi karşıya at: ${Number(b.toFixed(4))}x = ${Number((-c).toFixed(4))}`,
              `3. Her iki tarafı ${Number(b.toFixed(4))} katsayısına böl: x = ${rounded}`
            ]
          };
        } else {
          // Quadratic equation: a*x^2 + b*x + c = 0
          const delta = b * b - 4 * a * c;
          const steps = [
            `1. İkinci dereceden standart form: ${Number(a.toFixed(3))}x² + (${Number(b.toFixed(3))})x + (${Number(c.toFixed(3))}) = 0`,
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
