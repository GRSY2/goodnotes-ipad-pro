// GRSY Notes Pro Features Module (100% Offline iPadOS Capable):
// 1. Face ID / PIN Lock  2. 4-Corner Perspective Document Scanner & Shadow Remover
// 3. Textbook Math / LaTeX Formula Typesetter & Editable Smart Tables
// 4. Pomodoro Focus Timer & Study Analytics  5. Favorite Pen Case & Line Styles
// 6. Image & Sticker Background Remover

import { db } from './db.js';
import { uid } from './ink-engine.js';
import { getPageDimensions } from './templates.js';

const PIN_HASH_KEY = 'grsy_pin_hash_v1';
const PIN_HINT_KEY = 'grsy_pin_hint_v1';
const WEBAUTHN_ID_KEY = 'grsy_webauthn_id_v1';
const NATIVE_BIOMETRICS_KEY = 'grsy_native_biometrics_v1';
const PEN_PRESETS_KEY = 'grsy_pen_presets_v1';
const STUDY_STATS_KEY = 'grsy_study_stats_v1';

// ==================== OFFLINE HASH & HELPER UTILITIES ====================
async function hashPin(pin) {
  const salted = `GRSY-NOTES-LOCK:${pin}`;
  try {
    if (window.crypto?.subtle) {
      const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(salted));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // fallback below
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < salted.length; i++) {
    const ch = salted.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function loadImgFromSrc(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function solveLinearSystem8(A, b) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) return null;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const div = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

function computeHomography(dstPts, srcPts) {
  // Maps dst (x, y) -> src (u, v) via 8-DOF homography [h0..h7, 1]
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = dstPts[i];
    const { x: u, y: v } = srcPts[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const sol = solveLinearSystem8(A, b);
  return sol ? [...sol, 1] : null;
}

function todayDateKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatShortDuration(sec) {
  const totalMin = Math.max(0, Math.round((sec || 0) / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return `${h} sa ${m} dk`;
  return `${m} dk`;
}

// ==================== MODULE 3A: OFFLINE LATEX MATH TYPESETTER ====================
const LATEX_SYMBOLS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ',
  lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', phi: 'φ', psi: 'ψ', omega: 'ω',
  Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ',
  Sigma: 'Σ', Phi: 'Φ', Omega: 'Ω',
  infty: '∞', pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈',
  equiv: '≡', to: '→', rightarrow: '→', leftarrow: '←', Leftrightarrow: '⇔',
  partial: '∂', nabla: '∇', forall: '∀', exists: '∃', in: '∈', subset: '⊂',
  cup: '∪', cap: '∩', degree: '°', deg: '°'
};

function tokenizeLatex(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '\\') {
      let j = i + 1;
      if (j < src.length && !/[a-zA-Z]/.test(src[j])) {
        tokens.push({ type: 'cmd', val: src[j] });
        i = j + 1;
      } else {
        while (j < src.length && /[a-zA-Z]/.test(src[j])) j++;
        tokens.push({ type: 'cmd', val: src.slice(i + 1, j) });
        i = j;
      }
      continue;
    }
    if ('{}[]^_()+-=*/.,<>|:!'.includes(ch)) {
      tokens.push({ type: 'sym', val: ch });
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      tokens.push({ type: 'num', val: src.slice(i, j) });
      i = j;
      continue;
    }
    tokens.push({ type: 'var', val: ch });
    i++;
  }
  return tokens;
}

function preprocessSimpleDivision(raw) {
  // Turns clean top-level "a/b" inside simple math into "\frac{a}{b}" when not already \frac
  if (raw.includes('\\frac')) return raw;
  return raw.replace(/\(([^()]+)\)\s*\/\s*\(([^()]+)\)/g, '\\frac{$1}{$2}');
}

function parseLatexSeq(tokens, posRef, stopVal = null) {
  const items = [];
  while (posRef.i < tokens.length) {
    const tk = tokens[posRef.i];
    if (stopVal && tk.type === 'sym' && tk.val === stopVal) {
      posRef.i++;
      break;
    }
    let node = parseLatexAtom(tokens, posRef);
    if (!node) break;
    // Check postfix ^ and _ in any order
    let sup = null;
    let sub = null;
    while (posRef.i < tokens.length && tokens[posRef.i].type === 'sym' && (tokens[posRef.i].val === '^' || tokens[posRef.i].val === '_')) {
      const op = tokens[posRef.i].val;
      posRef.i++;
      const arg = parseLatexAtom(tokens, posRef) || { kind: 'text', text: '' };
      if (op === '^') sup = arg;
      else sub = arg;
    }
    if (sup || sub) {
      node = { kind: 'script', base: node, sup, sub };
    }
    items.push(node);
  }
  return { kind: 'seq', items };
}

function parseLatexAtom(tokens, posRef) {
  if (posRef.i >= tokens.length) return null;
  const tk = tokens[posRef.i++];
  if (tk.type === 'sym' && tk.val === '{') {
    return parseLatexSeq(tokens, posRef, '}');
  }
  if (tk.type === 'sym' && tk.val === '(') {
    const inner = parseLatexSeq(tokens, posRef, ')');
    return { kind: 'paren', inner, open: '(', close: ')' };
  }
  if (tk.type === 'cmd') {
    if (tk.val === 'frac' || tk.val === 'dfrac') {
      const num = parseLatexAtom(tokens, posRef) || { kind: 'text', text: ' ' };
      const den = parseLatexAtom(tokens, posRef) || { kind: 'text', text: ' ' };
      return { kind: 'frac', num, den };
    }
    if (tk.val === 'sqrt') {
      let deg = null;
      if (tokens[posRef.i]?.type === 'sym' && tokens[posRef.i].val === '[') {
        posRef.i++;
        deg = parseLatexSeq(tokens, posRef, ']');
      }
      const rad = parseLatexAtom(tokens, posRef) || { kind: 'text', text: ' ' };
      return { kind: 'sqrt', deg, rad };
    }
    if (tk.val === 'int' || tk.val === 'sum' || tk.val === 'prod' || tk.val === 'lim') {
      const glyphs = { int: '∫', sum: '∑', prod: '∏', lim: 'lim' };
      return { kind: 'bigop', op: tk.val, glyph: glyphs[tk.val] };
    }
    if (LATEX_SYMBOLS[tk.val]) {
      return { kind: 'text', text: LATEX_SYMBOLS[tk.val], isOp: false };
    }
    return { kind: 'text', text: tk.val, upright: true };
  }
  if (tk.type === 'sym') {
    const pretty = tk.val === '-' ? '−' : (tk.val === '*' ? '·' : tk.val);
    const spaced = '+-=<>'.includes(tk.val) ? ` ${pretty} ` : pretty;
    return { kind: 'text', text: spaced, upright: true };
  }
  if (tk.type === 'var') {
    return { kind: 'text', text: tk.val, italic: true };
  }
  return { kind: 'text', text: tk.val, upright: true };
}

function measureMathNode(ctx, node, fontSize) {
  if (!node) return { w: 0, ascent: fontSize * 0.7, descent: fontSize * 0.25 };
  if (node.kind === 'seq') {
    let w = 0, ascent = fontSize * 0.65, descent = fontSize * 0.2;
    const boxes = node.items.map((it) => {
      const b = measureMathNode(ctx, it, fontSize);
      w += b.w;
      if (b.ascent > ascent) ascent = b.ascent;
      if (b.descent > descent) descent = b.descent;
      return b;
    });
    return { w: Math.max(w, 2), ascent, descent, boxes };
  }
  if (node.kind === 'text') {
    ctx.font = `${node.italic ? 'italic ' : ''}${Math.round(fontSize)}px "Georgia", "Times New Roman", serif`;
    const m = ctx.measureText(node.text);
    return { w: m.width, ascent: fontSize * 0.75, descent: fontSize * 0.24 };
  }
  if (node.kind === 'bigop') {
    const opSz = node.op === 'lim' ? fontSize * 0.92 : fontSize * 1.48;
    ctx.font = `${node.op === 'lim' ? '600 ' : ''}${Math.round(opSz)}px "Georgia", "Times New Roman", serif`;
    const m = ctx.measureText(node.glyph);
    return { w: m.width + 6, ascent: opSz * 0.68, descent: opSz * 0.34, opSz };
  }
  if (node.kind === 'paren') {
    const inner = measureMathNode(ctx, node.inner, fontSize);
    const totalH = inner.ascent + inner.descent;
    const pFont = Math.max(fontSize, totalH * 0.92);
    ctx.font = `${Math.round(pFont)}px "Georgia", serif`;
    const pw = ctx.measureText('(').width;
    return { w: inner.w + pw * 2 + 2, ascent: inner.ascent + 2, descent: inner.descent + 2, inner, pw, pFont };
  }
  if (node.kind === 'frac') {
    const subSz = Math.max(12, fontSize * 0.78);
    const num = measureMathNode(ctx, node.num, subSz);
    const den = measureMathNode(ctx, node.den, subSz);
    const padX = Math.max(8, fontSize * 0.25);
    const w = Math.max(num.w, den.w) + padX * 2;
    const barOffset = fontSize * 0.28;
    return {
      w,
      ascent: barOffset + num.ascent + num.descent + 6,
      descent: Math.max(fontSize * 0.25, den.ascent + den.descent - barOffset + 6),
      num,
      den,
      subSz
    };
  }
  if (node.kind === 'sqrt') {
    const rad = measureMathNode(ctx, node.rad, fontSize);
    const degSz = Math.max(10, fontSize * 0.56);
    const deg = node.deg ? measureMathNode(ctx, node.deg, degSz) : { w: 0, ascent: 0, descent: 0 };
    const hookW = Math.max(14, fontSize * 0.45) + (deg.w ? deg.w * 0.7 : 0);
    return {
      w: hookW + rad.w + 8,
      ascent: rad.ascent + Math.max(8, fontSize * 0.26),
      descent: rad.descent + 2,
      rad,
      deg,
      degSz,
      hookW
    };
  }
  if (node.kind === 'script') {
    const base = measureMathNode(ctx, node.base, fontSize);
    const scrSz = Math.max(11, fontSize * 0.64);
    const sup = node.sup ? measureMathNode(ctx, node.sup, scrSz) : null;
    const sub = node.sub ? measureMathNode(ctx, node.sub, scrSz) : null;
    if (node.base.kind === 'bigop' && node.base.op !== 'int') {
      const w = Math.max(base.w, sup?.w || 0, sub?.w || 0) + 6;
      const ascent = base.ascent + (sup ? sup.ascent + sup.descent + 3 : 0);
      const descent = base.descent + (sub ? sub.ascent + sub.descent + 3 : 0);
      return { w, ascent, descent, base, sup, sub, scrSz, centeredLimits: true };
    }
    const w = base.w + Math.max(sup?.w || 0, sub?.w || 0) + 2;
    const supShift = base.ascent * 0.52;
    const subShift = base.descent + scrSz * 0.36;
    const ascent = Math.max(base.ascent, sup ? supShift + sup.ascent : 0);
    const descent = Math.max(base.descent, sub ? subShift + sub.descent : 0);
    return { w, ascent, descent, base, sup, sub, scrSz, supShift, subShift };
  }
  return { w: 10, ascent: fontSize * 0.7, descent: fontSize * 0.2 };
}

function drawMathNode(ctx, node, box, x, baselineY, fontSize, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  if (node.kind === 'seq') {
    let cx = x;
    node.items.forEach((it, idx) => {
      const b = box.boxes[idx];
      drawMathNode(ctx, it, b, cx, baselineY, fontSize, color);
      cx += b.w;
    });
    return;
  }
  if (node.kind === 'text') {
    ctx.font = `${node.italic ? 'italic ' : ''}${Math.round(fontSize)}px "Georgia", "Times New Roman", serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(node.text, x, baselineY);
    return;
  }
  if (node.kind === 'bigop') {
    ctx.font = `${node.op === 'lim' ? '600 ' : ''}${Math.round(box.opSz)}px "Georgia", "Times New Roman", serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(node.glyph, x + 2, baselineY + box.opSz * 0.14);
    return;
  }
  if (node.kind === 'paren') {
    const midY = baselineY - (box.inner.ascent - box.inner.descent) * 0.5;
    ctx.font = `${Math.round(box.pFont)}px "Georgia", serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(node.open, x, midY);
    drawMathNode(ctx, node.inner, box.inner, x + box.pw + 1, baselineY, fontSize, color);
    ctx.font = `${Math.round(box.pFont)}px "Georgia", serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(node.close, x + box.pw + box.inner.w + 1, midY);
    return;
  }
  if (node.kind === 'frac') {
    const barY = baselineY - fontSize * 0.28;
    const numX = x + (box.w - box.num.w) * 0.5;
    const denX = x + (box.w - box.den.w) * 0.5;
    drawMathNode(ctx, node.num, box.num, numX, barY - 5 - box.num.descent, box.subSz, color);
    ctx.lineWidth = Math.max(1.5, fontSize * 0.062);
    ctx.beginPath();
    ctx.moveTo(x + 2, barY);
    ctx.lineTo(x + box.w - 2, barY);
    ctx.stroke();
    drawMathNode(ctx, node.den, box.den, denX, barY + 5 + box.den.ascent, box.subSz, color);
    return;
  }
  if (node.kind === 'sqrt') {
    const topY = baselineY - box.ascent + 2;
    const botY = baselineY + box.descent - 2;
    const rx = x + box.hookW;
    ctx.lineWidth = Math.max(1.6, fontSize * 0.065);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(rx - 14, baselineY - box.rad.ascent * 0.25);
    ctx.lineTo(rx - 9, baselineY - box.rad.ascent * 0.25);
    ctx.lineTo(rx - 4, botY - 1);
    ctx.lineTo(rx + 2, topY);
    ctx.lineTo(x + box.w - 2, topY);
    ctx.stroke();
    if (node.deg) {
      drawMathNode(ctx, node.deg, box.deg, x + 1, baselineY - box.rad.ascent * 0.45, box.degSz, color);
    }
    drawMathNode(ctx, node.rad, box.rad, rx + 5, baselineY, fontSize, color);
    return;
  }
  if (node.kind === 'script') {
    if (box.centeredLimits) {
      const bx = x + (box.w - box.base.w) * 0.5;
      drawMathNode(ctx, node.base, box.base, bx, baselineY, fontSize, color);
      if (node.sup) {
        const sx = x + (box.w - box.sup.w) * 0.5;
        drawMathNode(ctx, node.sup, box.sup, sx, baselineY - box.base.ascent - 3 - box.sup.descent, box.scrSz, color);
      }
      if (node.sub) {
        const sx = x + (box.w - box.sub.w) * 0.5;
        drawMathNode(ctx, node.sub, box.sub, sx, baselineY + box.base.descent + 3 + box.sub.ascent, box.scrSz, color);
      }
      return;
    }
    drawMathNode(ctx, node.base, box.base, x, baselineY, fontSize, color);
    const sx = x + box.base.w + 1;
    if (node.sup) drawMathNode(ctx, node.sup, box.sup, sx, baselineY - box.supShift, box.scrSz, color);
    if (node.sub) drawMathNode(ctx, node.sub, box.sub, sx, baselineY + box.subShift, box.scrSz, color);
  }
}

export function renderMathFormulaToDataUrl(rawLatex, color = '#0F172A') {
  const cleaned = preprocessSimpleDivision(String(rawLatex || 'x^2 + y^2 = r^2').trim());
  const tokens = tokenizeLatex(cleaned);
  const ast = parseLatexSeq(tokens, { i: 0 }, null);

  const fontSize = 34;
  const scale = 2.5;
  const probe = document.createElement('canvas').getContext('2d');
  const box = measureMathNode(probe, ast, fontSize);

  const padX = 18;
  const padY = 14;
  const logicalW = Math.max(60, Math.ceil(box.w + padX * 2));
  const logicalH = Math.max(44, Math.ceil(box.ascent + box.descent + padY * 2));

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(logicalW * scale);
  canvas.height = Math.round(logicalH * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  drawMathNode(ctx, ast, box, padX, padY + box.ascent, fontSize, color);

  return { dataUrl: canvas.toDataURL('image/png'), logicalW, logicalH };
}

// ==================== MAIN INSTALLER FOR ALL 6 PRO FEATURES ====================
export function installProFeatures(app) {
  // --------------------------------------------------------------------------
  // FEATURE 1: FACE ID / PIN PASSCODE FOLDER & NOTEBOOK LOCKING
  // --------------------------------------------------------------------------
  app.unlockedIds = app.unlockedIds || new Set();

  app.hasMasterPin = () => !!localStorage.getItem(PIN_HASH_KEY);

  app.isItemUnlocked = (itemOrId) => {
    const id = typeof itemOrId === 'string' ? itemOrId : itemOrId?.id;
    if (!id) return true;
    return app.unlockedIds.has(id);
  };

  app.lockAllNow = () => {
    app.unlockedIds.clear();
    if (app.activeNotebook?.locked) {
      app.backToLibrary();
    } else {
      app.renderLibrary();
    }
    app.showToast('🔒 Tüm kilitli defter ve klasörler kilitlendi');
  };

  function runPinModal({ mode, title, subtitle, targetName = '', onVerified, allowBiometric = true }) {
    const modal = document.getElementById('pin-lock-modal');
    const titleEl = document.getElementById('pin-modal-title');
    const subEl = document.getElementById('pin-modal-subtitle');
    const dotsWrap = document.getElementById('pin-dots');
    const hintRow = document.getElementById('pin-hint-row');
    const hintInp = document.getElementById('pin-hint-input');
    const forgotBtn = document.getElementById('btn-pin-forgot');
    const bioBtn = document.getElementById('btn-pin-biometric');

    let digits = '';
    let firstDraftPin = '';
    let step = mode; // 'verify' | 'create' | 'confirm'

    const syncDots = () => {
      dotsWrap.querySelectorAll('.pin-dot').forEach((d, idx) => {
        d.classList.toggle('filled', idx < digits.length);
      });
    };

    const shakeError = (msg) => {
      subEl.textContent = msg;
      subEl.style.color = 'var(--hig-red)';
      dotsWrap.classList.remove('shake');
      void dotsWrap.offsetWidth;
      dotsWrap.classList.add('shake');
      digits = '';
      syncDots();
    };

    titleEl.textContent = title;
    subEl.textContent = subtitle;
    subEl.style.color = 'var(--hig-text-secondary)';
    hintRow.classList.toggle('hidden', mode !== 'create');
    hintInp.value = localStorage.getItem(PIN_HINT_KEY) || '';
    forgotBtn.classList.toggle('hidden', mode !== 'verify' || !localStorage.getItem(PIN_HINT_KEY));
    bioBtn.style.opacity = mode === 'verify' ? '1' : '0.35';
    bioBtn.classList.toggle('hidden', !allowBiometric);
    syncDots();
    modal.classList.remove('hidden');

    const tryBiometric = async () => {
      if (mode !== 'verify' || !allowBiometric) return;
      try {
        const native = window.Capacitor?.Plugins?.GRSYBiometrics;
        if (window.Capacitor?.getPlatform?.() === 'ios') {
          if (!native || localStorage.getItem(NATIVE_BIOMETRICS_KEY) !== 'enabled') {
            app.showToast('Face ID / Touch ID için Ayarlar → Kilit ayarlarını kullanın');
            return;
          }
          await native.authenticate();
          modal.classList.add('hidden');
          onVerified?.(targetName);
          return;
        }
        const credIdB64 = localStorage.getItem(WEBAUTHN_ID_KEY);
        if (!window.PublicKeyCredential || !navigator.credentials) {
          app.showToast('Bu ortamda Face ID kullanılamıyor, şifre girin');
          return;
        }
        const avail = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
        if (!avail) {
          app.showToast('Face ID hazır değil, 4 haneli şifre girin');
          return;
        }
        if (credIdB64) {
          const rawId = Uint8Array.from(atob(credIdB64), (c) => c.charCodeAt(0));
          await navigator.credentials.get({
            publicKey: {
              challenge: crypto.getRandomValues(new Uint8Array(32)),
              allowCredentials: [{ id: rawId, type: 'public-key', transports: ['internal'] }],
              userVerification: 'required',
              timeout: 45000
            }
          });
          modal.classList.add('hidden');
          onVerified?.();
        } else {
          app.showToast('Önce Ayarlar → Kilit ayarlarından Face ID kaydedin');
        }
      } catch {
        app.showToast('Face ID doğrulanamadı, şifreyi tuşlayın');
      }
    };

    bioBtn.onclick = tryBiometric;

    forgotBtn.onclick = () => {
      const hint = localStorage.getItem(PIN_HINT_KEY);
      app.showToast(hint ? `İpucu: ${hint}` : 'Kayıtlı ipucu yok');
    };

    const handleComplete = async () => {
      if (step === 'create') {
        firstDraftPin = digits;
        digits = '';
        step = 'confirm';
        subEl.style.color = 'var(--hig-blue)';
        subEl.textContent = 'Doğrulamak için aynı şifreyi tekrar girin';
        hintRow.classList.add('hidden');
        syncDots();
        return;
      }
      if (step === 'confirm') {
        if (digits !== firstDraftPin) {
          shakeError('Şifreler eşleşmedi, yeniden deneyin');
          step = 'create';
          hintRow.classList.remove('hidden');
          return;
        }
        const hashed = await hashPin(digits);
        localStorage.setItem(PIN_HASH_KEY, hashed);
        localStorage.removeItem(NATIVE_BIOMETRICS_KEY);
        const hintVal = hintInp.value.trim();
        if (hintVal) localStorage.setItem(PIN_HINT_KEY, hintVal);
        modal.classList.add('hidden');
        app.showToast('🔒 Şifre kaydedildi');
        onVerified?.();
        return;
      }
      // Verify
      const hashed = await hashPin(digits);
      if (hashed === localStorage.getItem(PIN_HASH_KEY)) {
        modal.classList.add('hidden');
        onVerified?.(targetName);
      } else {
        shakeError('Hatalı şifre! Tekrar deneyin');
      }
    };

    modal.querySelectorAll('[data-pin-key]').forEach((btn) => {
      btn.onclick = () => {
        if (digits.length >= 4) return;
        digits += btn.dataset.pinKey;
        syncDots();
        if (digits.length === 4) setTimeout(handleComplete, 90);
      };
    });

    document.getElementById('btn-pin-backspace').onclick = () => {
      digits = digits.slice(0, -1);
      syncDots();
    };
  }

  app.promptUnlockItem = (item, onUnlocked) => {
    if (!app.hasMasterPin()) {
      app.unlockedIds.add(item.id);
      onUnlocked?.();
      return;
    }
    runPinModal({
      mode: 'verify',
      title: `🔒 ${item.title || 'Kilitli Öğe'}`,
      subtitle: 'Kilidi açmak için 4 haneli şifreyi veya Face ID\'yi kullanın',
      targetName: item.title,
      onVerified: () => {
        app.unlockedIds.add(item.id);
        app.renderLibrary();
        onUnlocked?.();
      }
    });
  };

  app.toggleItemLock = async (item, storeName) => {
    const applyToggle = async () => {
      item.locked = !item.locked;
      if (!item.locked) app.unlockedIds.delete(item.id);
      else app.unlockedIds.add(item.id);
      await db.put(storeName, item);
      await app.reloadLibraryData();
      app.renderLibrary();
      app.icloudBackup?.scheduleAutoMirror();
      app.showToast(item.locked ? `🔒 "${item.title}" kilitlendi` : `🔓 "${item.title}" kilidi kaldırıldı`);
    };

    if (!app.hasMasterPin()) {
      runPinModal({
        mode: 'create',
        title: '🔒 İlk Kilit Şifresini Belirle',
        subtitle: 'Kilitli defter ve klasörleriniz için 4 haneli bir PIN oluşturun',
        onVerified: applyToggle
      });
      return;
    }

    if (item.locked && !app.isItemUnlocked(item.id)) {
      app.promptUnlockItem(item, applyToggle);
    } else {
      await applyToggle();
    }
  };

  app.openSecuritySettingsPopover = (anchorEl) => {
    const hasPin = app.hasMasterPin();
    const ios = window.Capacitor?.getPlatform?.() === 'ios';
    const hasBio = !!localStorage.getItem(ios ? NATIVE_BIOMETRICS_KEY : WEBAUTHN_ID_KEY);
    app.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">🔒 Güvenlik, PIN & Face ID</div>
        <div class="hig-menu-list">
          <button class="hig-menu-item" id="sec-set-pin">
            <span>${hasPin ? '4 Haneli Şifreyi Değiştir' : '4 Haneli Kilit Şifresi Oluştur'}</span>
          </button>
          <button class="hig-menu-item" id="sec-enroll-bio">
            <span>Face ID / Touch ID Bağla</span>
            <span style="color:var(--hig-blue);font-size:12px;font-weight:600;">${hasBio ? 'Aktif' : 'Kur'}</span>
          </button>
          <button class="hig-menu-item" id="sec-lock-all">
            <span>Açık Kilitleri Şimdi Kilitle</span>
          </button>
        </div>
      `,
      280
    );

    document.getElementById('sec-set-pin').onclick = () => {
      app.closePopover();
      const openCreate = () => {
        runPinModal({
          mode: 'create',
          title: '🔐 Yeni 4 Haneli Şifre',
          subtitle: 'Kullanmak istediğiniz yeni 4 haneli şifreyi girin'
        });
      };
      if (hasPin) {
        runPinModal({
          mode: 'verify',
          title: 'Mevcut Şifreyi Doğrula',
          subtitle: 'Değiştirmek için önce mevcut şifrenizi girin',
          allowBiometric: false,
          onVerified: openCreate
        });
      } else {
        openCreate();
      }
    };

    document.getElementById('sec-enroll-bio').onclick = async () => {
      app.closePopover();
      if (ios) {
        const native = window.Capacitor?.Plugins?.GRSYBiometrics;
        if (!native || !hasPin) {
          app.showToast(native ? 'Önce kilit PIN’i oluşturun' : 'Biyometri bu iPad paketinde kullanılamıyor');
          return;
        }
        if (hasBio) {
          localStorage.removeItem(NATIVE_BIOMETRICS_KEY);
          app.showToast('Biyometrik kilit kapatıldı');
          return;
        }
        runPinModal({
          mode: 'verify',
          title: 'Kilit PIN’ini Doğrula',
          subtitle: 'Face ID veya Touch ID’yi bağlamak için PIN’i girin.',
          allowBiometric: false,
          onVerified: async () => {
            try {
              await native.authenticate();
              localStorage.setItem(NATIVE_BIOMETRICS_KEY, 'enabled');
              app.showToast('Biyometrik kilit açıldı');
            } catch {
              app.showToast('Face ID veya Touch ID doğrulanamadı. PIN kullanılabilir.');
            }
          }
        });
        return;
      }
      try {
        if (!window.PublicKeyCredential || !(await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) {
          app.showToast('Face ID/Touch ID bu cihazda veya imzasız kurulumda kısıtlı olabilir');
          return;
        }
        const cred = await navigator.credentials.create({
          publicKey: {
            challenge: crypto.getRandomValues(new Uint8Array(32)),
            rp: { name: 'GRSY Notes' },
            user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'grsy-user', displayName: 'GRSY Notes' },
            pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
            authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
            timeout: 45000
          }
        });
        if (cred?.rawId) {
          const b64 = btoa(String.fromCharCode(...new Uint8Array(cred.rawId)));
          localStorage.setItem(WEBAUTHN_ID_KEY, b64);
          app.showToast('🪪 Face ID / Touch ID kilide bağlandı!');
        }
      } catch {
        app.showToast('Face ID kaydı iptal edildi veya cihaz desteklemiyor');
      }
    };

    document.getElementById('sec-lock-all').onclick = () => {
      app.closePopover();
      app.lockAllNow();
    };
  };

  // --------------------------------------------------------------------------
  // FEATURE 2: SMART 4-CORNER PERSPECTIVE SCANNER & SHADOW REMOVAL
  // --------------------------------------------------------------------------
  const scanState = {
    srcImg: null,
    corners: [], // normalized [0..1]: TL, TR, BR, BL
    filter: 'magic',
    previewMode: false,
    targetMode: 'new-notebook',
    activeDragIdx: -1
  };

  const scanSrcCanvas = document.getElementById('scanner-source-canvas');
  const scanResCanvas = document.getElementById('scanner-result-canvas');

  function autoDetectPaperQuad(img) {
    const pw = 180;
    const ph = Math.max(80, Math.round(pw * (img.height / img.width)));
    const probe = document.createElement('canvas');
    probe.width = pw;
    probe.height = ph;
    const pctx = probe.getContext('2d');
    pctx.drawImage(img, 0, 0, pw, ph);
    const { data } = pctx.getImageData(0, 0, pw, ph);

    // Estimate outer border brightness
    let borderSum = 0, borderCount = 0;
    for (let x = 0; x < pw; x++) {
      for (const y of [2, ph - 3]) {
        const i = (y * pw + x) * 4;
        borderSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        borderCount++;
      }
    }
    const borderLuma = borderSum / Math.max(1, borderCount);
    const thresh = Math.min(220, Math.max(115, borderLuma + 28));

    let tl = { s: Infinity, x: 0.06, y: 0.06 };
    let tr = { s: Infinity, x: 0.94, y: 0.06 };
    let br = { s: -Infinity, x: 0.94, y: 0.94 };
    let bl = { s: Infinity, x: 0.06, y: 0.94 };
    let hits = 0;

    for (let y = 4; y < ph - 4; y++) {
      for (let x = 4; x < pw - 4; x++) {
        const idx = (y * pw + x) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        if (lum >= thresh) {
          hits++;
          const nx = x / pw;
          const ny = y / ph;
          if (nx + ny < tl.s) tl = { s: nx + ny, x: nx, y: ny };
          if ((1 - nx) + ny < tr.s) tr = { s: (1 - nx) + ny, x: nx, y: ny };
          if (nx + ny > br.s) br = { s: nx + ny, x: nx, y: ny };
          if (nx + (1 - ny) < bl.s) bl = { s: nx + (1 - ny), x: nx, y: ny };
        }
      }
    }

    const areaOk = hits > pw * ph * 0.14 && hits < pw * ph * 0.92;
    if (areaOk && (br.x - tl.x) > 0.25 && (bl.y - tl.y) > 0.25) {
      return [
        { x: Math.max(0.02, tl.x), y: Math.max(0.02, tl.y) },
        { x: Math.min(0.98, tr.x), y: Math.max(0.02, tr.y) },
        { x: Math.min(0.98, br.x), y: Math.min(0.98, br.y) },
        { x: Math.max(0.02, bl.x), y: Math.min(0.98, bl.y) }
      ];
    }
    return [{ x: 0.06, y: 0.06 }, { x: 0.94, y: 0.06 }, { x: 0.94, y: 0.94 }, { x: 0.06, y: 0.94 }];
  }

  function drawScannerSourceOverlay() {
    if (!scanState.srcImg) return;
    const img = scanState.srcImg;
    const maxW = 680;
    const maxH = 440;
    const scale = Math.min(1, maxW / img.width, maxH / img.height);
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    scanSrcCanvas.width = w;
    scanSrcCanvas.height = h;
    const ctx = scanSrcCanvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);

    const pts = scanState.corners.map((c) => ({ x: c.x * w, y: c.y * h }));
    // Darken outside quad slightly
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.restore();

    ctx.strokeStyle = '#007AFF';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.stroke();

    pts.forEach((p, idx) => {
      ctx.fillStyle = scanState.activeDragIdx === idx ? '#34C759' : '#007AFF';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    });
  }

  function applyDocumentScanFilter(imageData, mode) {
    if (mode === 'orig') return;
    const { width: W, height: H, data } = imageData;

    if (mode === 'color') {
      for (let i = 0; i < data.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          const v = data[i + c];
          const boosted = Math.max(0, Math.min(255, (v - 128) * 1.18 + 138));
          data[i + c] = boosted;
        }
      }
      return;
    }

    // Build coarse local illumination grid for shadow removal (36x50 blocks)
    const gw = 36;
    const gh = 50;
    const gridMax = new Float32Array(gw * gh * 3);
    const cellW = W / gw;
    const cellH = H / gh;

    for (let gy = 0; gy < gh; gy++) {
      const sy0 = Math.floor(gy * cellH);
      const sy1 = Math.min(H, Math.ceil((gy + 1) * cellH));
      for (let gx = 0; gx < gw; gx++) {
        const sx0 = Math.floor(gx * cellW);
        const sx1 = Math.min(W, Math.ceil((gx + 1) * cellW));
        let maxR = 40, maxG = 40, maxB = 40;
        // Sample grid cell for paper background brightness (90th percentile approximation via max of block step)
        for (let y = sy0; y < sy1; y += 2) {
          for (let x = sx0; x < sx1; x += 2) {
            const p = (y * W + x) * 4;
            if (data[p] > maxR) maxR = data[p];
            if (data[p + 1] > maxG) maxG = data[p + 1];
            if (data[p + 2] > maxB) maxB = data[p + 2];
          }
        }
        const gi = (gy * gw + gx) * 3;
        gridMax[gi] = maxR;
        gridMax[gi + 1] = maxG;
        gridMax[gi + 2] = maxB;
      }
    }

    // 3x3 smooth illumination grid so transitions stay seamless
    const smoothGrid = new Float32Array(gridMax.length);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        let sr = 0, sg = 0, sb = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = Math.max(0, Math.min(gh - 1, gy + dy));
            const nx = Math.max(0, Math.min(gw - 1, gx + dx));
            const gi = (ny * gw + nx) * 3;
            sr += gridMax[gi];
            sg += gridMax[gi + 1];
            sb += gridMax[gi + 2];
            cnt++;
          }
        }
        const di = (gy * gw + gx) * 3;
        smoothGrid[di] = Math.max(60, sr / cnt);
        smoothGrid[di + 1] = Math.max(60, sg / cnt);
        smoothGrid[di + 2] = Math.max(60, sb / cnt);
      }
    }

    for (let y = 0; y < H; y++) {
      const fy = Math.min(gh - 1.001, (y / H) * gh);
      const gy0 = Math.floor(fy);
      const gy1 = Math.min(gh - 1, gy0 + 1);
      const wy = fy - gy0;
      for (let x = 0; x < W; x++) {
        const fx = Math.min(gw - 1.001, (x / W) * gw);
        const gx0 = Math.floor(fx);
        const gx1 = Math.min(gw - 1, gx0 + 1);
        const wx = fx - gx0;

        const i00 = (gy0 * gw + gx0) * 3;
        const i10 = (gy0 * gw + gx1) * 3;
        const i01 = (gy1 * gw + gx0) * 3;
        const i11 = (gy1 * gw + gx1) * 3;

        const p = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) {
          const illum = (smoothGrid[i00 + c] * (1 - wx) + smoothGrid[i10 + c] * wx) * (1 - wy)
            + (smoothGrid[i01 + c] * (1 - wx) + smoothGrid[i11 + c] * wx) * wy;
          let norm = (data[p + c] / illum) * 255;
          if (norm > 218) norm = 255; // Snap whitened paper background to pure #FFFFFF!
          else norm = Math.max(0, norm * 0.88);
          data[p + c] = norm;
        }
        if (mode === 'bw') {
          const luma = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          const bw = luma < 176 ? Math.max(0, luma * 0.45) : 255;
          data[p] = data[p + 1] = data[p + 2] = bw;
        }
      }
    }
  }

  function warpPerspectiveAndFilter(outW = 900) {
    const img = scanState.srcImg;
    const sw = img.width;
    const sh = img.height;
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = sw;
    srcCanvas.height = sh;
    srcCanvas.getContext('2d').drawImage(img, 0, 0);
    const srcData = srcCanvas.getContext('2d').getImageData(0, 0, sw, sh).data;

    const srcPts = scanState.corners.map((c) => ({ x: c.x * sw, y: c.y * sh }));
    const topW = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y);
    const leftH = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y);
    const isLandscape = topW > leftH * 1.12;
    const targetDim = getPageDimensions(isLandscape ? 'landscape' : 'portrait');
    const outH = Math.round(outW * (targetDim.height / targetDim.width));

    const dstPts = [{ x: 0, y: 0 }, { x: outW, y: 0 }, { x: outW, y: outH }, { x: 0, y: outH }];
    const Hmat = computeHomography(dstPts, srcPts);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const octx = outCanvas.getContext('2d');
    const outImgData = octx.createImageData(outW, outH);
    const dst = outImgData.data;

    if (Hmat) {
      const [h0, h1, h2, h3, h4, h5, h6, h7] = Hmat;
      for (let y = 0; y < outH; y++) {
        for (let x = 0; x < outW; x++) {
          const denom = h6 * x + h7 * y + 1;
          const u = (h0 * x + h1 * y + h2) / denom;
          const v = (h3 * x + h4 * y + h5) / denom;
          const di = (y * outW + x) * 4;
          if (u >= 0 && u < sw - 1 && v >= 0 && v < sh - 1) {
            const x0 = Math.floor(u), y0 = Math.floor(v);
            const fx = u - x0, fy = v - y0;
            const i00 = (y0 * sw + x0) * 4;
            const i10 = (y0 * sw + x0 + 1) * 4;
            const i01 = ((y0 + 1) * sw + x0) * 4;
            const i11 = ((y0 + 1) * sw + x0 + 1) * 4;
            for (let c = 0; c < 3; c++) {
              dst[di + c] = (srcData[i00 + c] * (1 - fx) + srcData[i10 + c] * fx) * (1 - fy)
                + (srcData[i01 + c] * (1 - fx) + srcData[i11 + c] * fx) * fy;
            }
            dst[di + 3] = 255;
          } else {
            dst[di] = dst[di + 1] = dst[di + 2] = dst[di + 3] = 255;
          }
        }
      }
    }

    applyDocumentScanFilter(outImgData, scanState.filter);
    octx.putImageData(outImgData, 0, 0);
    return { canvas: outCanvas, orientation: isLandscape ? 'landscape' : 'portrait' };
  }

  function renderScanResultPreview() {
    if (!scanState.previewMode || !scanState.srcImg) return;
    const { canvas } = warpPerspectiveAndFilter(560);
    scanResCanvas.width = canvas.width;
    scanResCanvas.height = canvas.height;
    scanResCanvas.getContext('2d').drawImage(canvas, 0, 0);
  }

  app.openSmartScannerWithDataUrl = async (dataUrl, targetMode = 'new-notebook') => {
    scanState.targetMode = targetMode;
    scanState.previewMode = false;
    scanState.filter = 'magic';
    scanState.srcImg = await loadImgFromSrc(dataUrl);
    scanState.corners = autoDetectPaperQuad(scanState.srcImg);

    scanSrcCanvas.classList.remove('hidden');
    scanResCanvas.classList.add('hidden');
    document.getElementById('btn-scan-preview-toggle').textContent = '👁 Tarama Önizlemesini Göster';
    document.getElementById('btn-scan-add-current').classList.toggle('hidden', !app.activeNotebook);
    document.querySelectorAll('#scanner-filter-group .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.scanFilter === scanState.filter);
    });
    document.getElementById('smart-scanner-modal').classList.remove('hidden');
    drawScannerSourceOverlay();
  };

  app.openSmartScannerWithFile = (file, targetMode = 'new-notebook') => {
    const reader = new FileReader();
    reader.onload = () => app.openSmartScannerWithDataUrl(reader.result, targetMode);
    reader.readAsDataURL(file);
  };

  scanSrcCanvas.addEventListener('pointerdown', (e) => {
    const rect = scanSrcCanvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    let bestIdx = -1, bestDist = 0.11;
    scanState.corners.forEach((c, idx) => {
      const d = Math.hypot(c.x - nx, c.y - ny);
      if (d < bestDist) { bestDist = d; bestIdx = idx; }
    });
    if (bestIdx !== -1) {
      scanState.activeDragIdx = bestIdx;
      scanSrcCanvas.setPointerCapture(e.pointerId);
      drawScannerSourceOverlay();
    }
  });

  scanSrcCanvas.addEventListener('pointermove', (e) => {
    if (scanState.activeDragIdx === -1) return;
    const rect = scanSrcCanvas.getBoundingClientRect();
    scanState.corners[scanState.activeDragIdx] = {
      x: Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / rect.height))
    };
    drawScannerSourceOverlay();
  });

  scanSrcCanvas.addEventListener('pointerup', () => {
    scanState.activeDragIdx = -1;
    drawScannerSourceOverlay();
  });

  document.getElementById('btn-scan-autodetect').onclick = () => {
    if (!scanState.srcImg) return;
    scanState.corners = autoDetectPaperQuad(scanState.srcImg);
    if (scanState.previewMode) renderScanResultPreview();
    else drawScannerSourceOverlay();
    app.showToast('Belge köşeleri otomatik hizalandı');
  };

  document.getElementById('btn-scan-rotate').onclick = async () => {
    if (!scanState.srcImg) return;
    const img = scanState.srcImg;
    const rc = document.createElement('canvas');
    rc.width = img.height;
    rc.height = img.width;
    const rctx = rc.getContext('2d');
    rctx.translate(rc.width / 2, rc.height / 2);
    rctx.rotate(Math.PI / 2);
    rctx.drawImage(img, -img.width / 2, -img.height / 2);
    scanState.srcImg = await loadImgFromSrc(rc.toDataURL('image/jpeg', 0.92));
    scanState.corners = autoDetectPaperQuad(scanState.srcImg);
    if (scanState.previewMode) renderScanResultPreview();
    else drawScannerSourceOverlay();
  };

  document.getElementById('btn-scan-preview-toggle').onclick = (e) => {
    scanState.previewMode = !scanState.previewMode;
    scanSrcCanvas.classList.toggle('hidden', scanState.previewMode);
    scanResCanvas.classList.toggle('hidden', !scanState.previewMode);
    e.currentTarget.textContent = scanState.previewMode ? '📐 Köşeleri Düzenle' : '👁 Tarama Önizlemesini Göster';
    if (scanState.previewMode) renderScanResultPreview();
    else drawScannerSourceOverlay();
  };

  document.querySelectorAll('#scanner-filter-group .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      scanState.filter = btn.dataset.scanFilter;
      document.querySelectorAll('#scanner-filter-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      if (!scanState.previewMode) {
        document.getElementById('btn-scan-preview-toggle').click();
      } else {
        renderScanResultPreview();
      }
    };
  });

  async function saveScannedPage(appendToActive) {
    app.showToast('Belge perspektifi düzeltiliyor...');
    const { canvas, orientation } = warpPerspectiveAndFilter(1120);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const newPage = {
      id: uid('page'),
      template: 'blank',
      paperColor: 'white',
      orientation,
      bookmarked: false,
      outlineTitle: 'Taranan Belge',
      pdfBgDataUrl: dataUrl,
      strokes: [],
      shapes: [],
      tapes: [],
      texts: [],
      tables: [],
      images: []
    };
    document.getElementById('smart-scanner-modal').classList.add('hidden');
    if (appendToActive && app.activeNotebook) {
      const insertIdx = app.currentPageIndex + 1;
      app.activeNotebook.pages.splice(insertIdx, 0, newPage);
      await app.saveActiveNotebook();
      await app.renderAllPages();
      app.scrollToPage(insertIdx, true);
      app.showToast('Taranan sayfa deftere eklendi');
    } else {
      const nb = {
        id: uid('nb'),
        title: `Taranan Belge — ${new Date().toLocaleDateString('tr-TR')}`,
        folderId: app.currentFolderId,
        coverId: 'slate-pro',
        defaultTemplate: 'blank',
        defaultPaperColor: 'white',
        defaultOrientation: orientation,
        scrollDirection: 'vertical',
        favorite: false,
        shared: false,
        trashed: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        pages: [newPage]
      };
      await db.put('notebooks', nb);
      await app.reloadLibraryData();
      app.renderLibrary();
      app.openNotebook(nb.id);
    }
  }

  document.getElementById('btn-scan-add-current').onclick = () => saveScannedPage(true);
  document.getElementById('btn-scan-new-nb').onclick = () => saveScannedPage(scanState.targetMode === 'append-pages');

  // --------------------------------------------------------------------------
  // FEATURE 3A: LASSO HANDWRITING-TO-TEXTBOOK MATH FORMULA (LATEX)
  // --------------------------------------------------------------------------
  function inferMathSeedFromSelection(page) {
    if (!page || !app.selection) return 'x^2 + bx + c = 0';
    const selTxt = page.texts.filter((t) => app.selection.texts.has(t.id)).map((t) => t.text).join(' ').trim();
    if (selTxt) return selTxt;

    const strokes = page.strokes.filter((s) => app.selection.strokes.has(s.id));
    // Heuristic: detect wide horizontal bar with ink above & below -> suggest fraction
    for (const s of strokes) {
      if (s.points.length < 2) continue;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of s.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const w = maxX - minX, h = maxY - minY;
      if (w > 45 && h < 18) {
        const barY = (minY + maxY) * 0.5;
        const hasAbove = strokes.some((o) => o !== s && o.points.some((p) => p.y < barY - 6));
        const hasBelow = strokes.some((o) => o !== s && o.points.some((p) => p.y > barY + 6));
        if (hasAbove && hasBelow) return '\\frac{x^2 + 1}{2x}';
      }
    }
    return '\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}';
  }

  app.openMathFormulaPopover = (anchorEl, existingImgItem = null, fromSelection = false) => {
    const idx = fromSelection ? app.selectionPageIndex : app.currentPageIndex;
    const page = app.getPage(idx);
    if (!page) return;
    const seed = existingImgItem?.mathLatex || (fromSelection ? inferMathSeedFromSelection(page) : '\\int_{0}^{\\pi} \\sin(x) dx = 2');

    app.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">∑ Kitap Kalitesinde Matematik Formülü</div>
        <div style="background:#FFFFFF;border:0.5px solid var(--hig-separator);border-radius:10px;padding:10px;min-height:66px;display:flex;align-items:center;justify-content:center;margin-bottom:8px;">
          <img id="math-preview-img" style="max-width:100%;max-height:90px;object-fit:contain;" />
        </div>
        <input type="text" id="math-latex-inp" class="form-input" value="${app.escapeHtml(seed)}" style="font-family:Menlo,monospace;font-size:13px;margin-bottom:8px;" />
        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:10px;">
          <button class="tb-mini-pill" data-m-snip="\\frac{a}{b}">Kesir</button>
          <button class="tb-mini-pill" data-m-snip="\\sqrt{x}">√ Kök</button>
          <button class="tb-mini-pill" data-m-snip="x^{2}">x²</button>
          <button class="tb-mini-pill" data-m-snip="\\int_{a}^{b}">∫ İntegral</button>
          <button class="tb-mini-pill" data-m-snip="\\sum_{i=1}^{n}">∑ Toplam</button>
          <button class="tb-mini-pill" data-m-snip="\\lim_{x \\to 0}">lim</button>
          <button class="tb-mini-pill" data-m-snip="\\pi">π</button>
          <button class="tb-mini-pill" data-m-snip="\\Delta">Δ</button>
        </div>
        <div style="display:flex;gap:8px;">
          ${fromSelection ? `<button class="hig-btn-secondary" id="math-keep-place" style="flex:1;font-size:12.5px;">Üstüne Ekle</button>` : ''}
          <button class="hig-btn-primary" id="math-apply-btn" style="flex:1;font-size:13px;">${existingImgItem ? 'Güncelle' : (fromSelection ? 'Dönüştür & Yerleştir' : 'Sayfaya Ekle')}</button>
        </div>
      `,
      330
    );

    const inp = document.getElementById('math-latex-inp');
    const prevImg = document.getElementById('math-preview-img');
    const color = app.getActiveColor?.() || '#0F172A';

    const updatePreview = () => {
      const rendered = renderMathFormulaToDataUrl(inp.value, color);
      prevImg.src = rendered.dataUrl;
      return rendered;
    };
    updatePreview();

    inp.oninput = updatePreview;
    setTimeout(() => inp.focus(), 20);

    app.popoverContent.querySelectorAll('[data-m-snip]').forEach((b) => {
      b.onclick = () => {
        const pos = inp.selectionStart ?? inp.value.length;
        const snip = b.dataset.mSnip;
        inp.value = inp.value.slice(0, pos) + snip + inp.value.slice(pos);
        inp.focus();
        updatePreview();
      };
    });

    const commitFormula = (replaceSelection) => {
      const { dataUrl, logicalW, logicalH } = updatePreview();
      app.pushUndoSnapshot(idx);
      const scaleOut = Math.min(1.15, Math.max(0.7, 1.0));
      const w = Math.round(logicalW * scaleOut);
      const h = Math.round(logicalH * scaleOut);

      if (existingImgItem) {
        existingImgItem.src = dataUrl;
        existingImgItem.mathLatex = inp.value;
        existingImgItem.w = w;
        existingImgItem.h = h;
      } else {
        const b = app.selection?.bounds;
        const x = b ? b.x : 140;
        const y = b ? b.y : 180;
        if (replaceSelection && app.selection) {
          page.strokes = page.strokes.filter((s) => !app.selection.strokes.has(s.id));
        }
        page.images.push({
          id: uid('img'),
          src: dataUrl,
          x,
          y,
          w,
          h,
          mathLatex: inp.value,
          layerId: page.activeLayerId || 'layer-default'
        });
      }
      app.clearSelection();
      app.closePopover();
      app.redrawPageInk(idx);
      app.selectToolProgrammatically('lasso');
      app.pageViews.forEach((_, i) => app.renderPageDomOverlays(i));
      app.scheduleSave();
      app.showToast('∑ Formül sayfaya yerleştirildi');
    };

    document.getElementById('math-apply-btn').onclick = () => commitFormula(fromSelection);
    const keepBtn = document.getElementById('math-keep-place');
    if (keepBtn) keepBtn.onclick = () => commitFormula(false);
  };

  // --------------------------------------------------------------------------
  // FEATURE 3B: DRAGGABLE & EDITABLE SMART TABLES
  // --------------------------------------------------------------------------
  const TABLE_THEMES = [
    { headerBg: '#E0F2FE', borderColor: '#7DD3FC', label: 'Mavi' },
    { headerBg: '#DCFCE7', borderColor: '#86EFAC', label: 'Yeşil' },
    { headerBg: '#FEF3C7', borderColor: '#FCD34D', label: 'Amber' },
    { headerBg: '#F1F5F9', borderColor: '#CBD5E1', label: 'Gri' }
  ];

  function createEmptyTableModel(rows, cols, themeIdx = 0) {
    const theme = TABLE_THEMES[themeIdx] || TABLE_THEMES[0];
    const page = app.getPage(app.currentPageIndex);
    const existingCount = (page?.tables?.length || 0) + (page?.texts?.length || 0);
    const offset = Math.min(260, existingCount * 36);
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < cols; c++) {
        row.push({ text: r === 0 ? `Başlık ${c + 1}` : '', align: 'left' });
      }
      cells.push(row);
    }
    return {
      id: uid('tbl'),
      x: 80 + (offset % 120),
      y: 160 + offset,
      w: Math.min(580, Math.max(280, cols * 125)),
      rowH: 34,
      rows,
      cols,
      hasHeader: true,
      themeIdx,
      headerBg: theme.headerBg,
      borderColor: theme.borderColor,
      layerId: page?.activeLayerId || 'layer-default',
      cells
    };
  }

  document.getElementById('btn-insert-table').addEventListener('click', (e) => {
    app.openInsertTablePopover(e.currentTarget);
  });

  app.openInsertTablePopover = (anchorEl) => {
    let rows = 4, cols = 3, themeIdx = 0;
    app.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Akıllı Tablo Ekle</div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:13px;">
          <span>Satır Sayısı:</span>
          <div style="display:flex;gap:6px;align-items:center;">
            <button class="tb-mini-pill" id="tbl-r-dec">−</button>
            <strong id="tbl-r-val">${rows}</strong>
            <button class="tb-mini-pill" id="tbl-r-inc">+</button>
          </div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:13px;">
          <span>Sütun Sayısı:</span>
          <div style="display:flex;gap:6px;align-items:center;">
            <button class="tb-mini-pill" id="tbl-c-dec">−</button>
            <strong id="tbl-c-val">${cols}</strong>
            <button class="tb-mini-pill" id="tbl-c-inc">+</button>
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:center;margin-bottom:12px;">
          ${TABLE_THEMES.map((t, i) => `
            <button data-tbl-th="${i}" style="width:28px;height:22px;border-radius:6px;background:${t.headerBg};border:2px solid ${i === 0 ? '#007AFF' : t.borderColor};" title="${t.label}"></button>
          `).join('')}
        </div>
        <button class="hig-btn-primary" id="btn-tbl-create" style="width:100%;font-size:13.5px;">Sayfaya Tablo Ekle</button>
      `,
      265
    );

    document.getElementById('tbl-r-dec').onclick = () => { rows = Math.max(2, rows - 1); document.getElementById('tbl-r-val').textContent = rows; };
    document.getElementById('tbl-r-inc').onclick = () => { rows = Math.min(10, rows + 1); document.getElementById('tbl-r-val').textContent = rows; };
    document.getElementById('tbl-c-dec').onclick = () => { cols = Math.max(2, cols - 1); document.getElementById('tbl-c-val').textContent = cols; };
    document.getElementById('tbl-c-inc').onclick = () => { cols = Math.min(7, cols + 1); document.getElementById('tbl-c-val').textContent = cols; };
    app.popoverContent.querySelectorAll('[data-tbl-th]').forEach((b) => {
      b.onclick = () => {
        themeIdx = Number(b.dataset.tblTh);
        app.popoverContent.querySelectorAll('[data-tbl-th]').forEach((x, idx) => {
          x.style.borderColor = idx === themeIdx ? '#007AFF' : TABLE_THEMES[idx].borderColor;
        });
      };
    });

    document.getElementById('btn-tbl-create').onclick = () => {
      const idx = app.currentPageIndex;
      const page = app.getPage(idx);
      if (!page) return;
      page.tables = page.tables || [];
      app.pushUndoSnapshot(idx);
      page.tables.push(createEmptyTableModel(rows, cols, themeIdx));
      app.closePopover();
      app.selectToolProgrammatically('text');
      app.pageViews.forEach((_, i) => app.renderPageDomOverlays(i));
      app.scheduleSave();
      app.showToast('Tablo eklendi — hücrelere dokunarak yazabilirsiniz');
    };
  };

  app.renderPageTablesDOM = (pageIndex, innerContainer) => {
    const page = app.getPage(pageIndex);
    if (!page || !page.tables?.length) return;
    const interactive = !app.readOnly && (app.activeTool === 'text' || app.activeTool === 'lasso');

    for (const tb of page.tables) {
      if (app.isItemLayerVisible && !app.isItemLayerVisible(page, tb.layerId)) continue;
      const wrap = document.createElement('div');
      wrap.className = `smart-table-widget ${interactive ? 'interactive' : ''}`;
      wrap.style.left = `${tb.x}px`;
      wrap.style.top = `${tb.y}px`;
      wrap.style.width = `${tb.w || 420}px`;

      if (interactive) {
        const bar = document.createElement('div');
        bar.className = 'smart-table-bar';
        bar.innerHTML = `
          <button data-tb-act="drag" style="cursor:grab;">⠿ Taşı</button>
          <button data-tb-act="add-row">＋Satır</button>
          <button data-tb-act="del-row">－Satır</button>
          <button data-tb-act="add-col">＋Sütun</button>
          <button data-tb-act="del-col">－Sütun</button>
          <button data-tb-act="theme">🎨</button>
          <button data-tb-act="delete" style="color:#FF6961;">✕</button>
        `;
        const dragBtn = bar.querySelector('[data-tb-act="drag"]');
        let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
        dragBtn.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          app.pushUndoSnapshot(pageIndex);
          dragging = true; sx = e.clientX; sy = e.clientY; ox = tb.x; oy = tb.y;
          dragBtn.setPointerCapture(e.pointerId);
        });
        dragBtn.addEventListener('pointermove', (e) => {
          if (!dragging) return;
          tb.x = ox + (e.clientX - sx) / app.zoomLevel;
          tb.y = oy + (e.clientY - sy) / app.zoomLevel;
          wrap.style.left = `${tb.x}px`;
          wrap.style.top = `${tb.y}px`;
        });
        dragBtn.addEventListener('pointerup', () => {
          if (dragging) { dragging = false; app.scheduleSave(); }
        });

        bar.querySelectorAll('button[data-tb-act]').forEach((b) => {
          const act = b.dataset.tbAct;
          if (act === 'drag') return;
          b.addEventListener('pointerdown', (ev) => {
            ev.stopPropagation();
            app.pushUndoSnapshot(pageIndex);
            if (act === 'add-row') {
              tb.rows++;
              tb.cells.push(Array.from({ length: tb.cols }, () => ({ text: '', align: 'left' })));
            } else if (act === 'del-row' && tb.rows > 2) {
              tb.rows--;
              tb.cells.pop();
            } else if (act === 'add-col' && tb.cols < 8) {
              tb.cols++;
              tb.w = Math.min(680, (tb.w || 420) + 90);
              tb.cells.forEach((r, rIdx) => r.push({ text: rIdx === 0 ? `Başlık ${tb.cols}` : '', align: 'left' }));
            } else if (act === 'del-col' && tb.cols > 2) {
              tb.cols--;
              tb.w = Math.max(220, (tb.w || 420) - 85);
              tb.cells.forEach((r) => r.pop());
            } else if (act === 'theme') {
              tb.themeIdx = ((tb.themeIdx || 0) + 1) % TABLE_THEMES.length;
              const th = TABLE_THEMES[tb.themeIdx];
              tb.headerBg = th.headerBg;
              tb.borderColor = th.borderColor;
            } else if (act === 'delete') {
              page.tables = page.tables.filter((t) => t.id !== tb.id);
            }
            app.renderPageDomOverlays(pageIndex);
            app.scheduleSave();
          });
        });
        wrap.appendChild(bar);
      }

      const tableEl = document.createElement('table');
      tableEl.className = 'smart-table-grid';
      for (let r = 0; r < tb.rows; r++) {
        const tr = document.createElement('tr');
        for (let c = 0; c < tb.cols; c++) {
          const cellModel = tb.cells[r]?.[c] || { text: '', align: 'left' };
          const td = document.createElement('td');
          td.className = `smart-table-cell ${r === 0 && tb.hasHeader !== false ? 'header-cell' : ''}`;
          td.style.borderColor = tb.borderColor || '#CBD5E1';
          if (r === 0 && tb.hasHeader !== false) td.style.background = tb.headerBg || '#E0F2FE';
          td.textContent = cellModel.text || '';
          if (interactive) {
            td.contentEditable = 'true';
            td.addEventListener('pointerdown', (ev) => ev.stopPropagation());
            td.addEventListener('input', () => {
              if (!tb.cells[r]) tb.cells[r] = [];
              tb.cells[r][c] = { ...(tb.cells[r][c] || { align: 'left' }), text: td.innerText };
              app.scheduleSave();
            });
          }
          tr.appendChild(td);
        }
        tableEl.appendChild(tr);
      }
      wrap.appendChild(tableEl);
      innerContainer.appendChild(wrap);
    }
  };

  // --------------------------------------------------------------------------
  // FEATURE 4: POMODORO FOCUS TIMER & WEEKLY STUDY STATISTICS
  // --------------------------------------------------------------------------
  const loadStudyStats = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(STUDY_STATS_KEY) || '{}');
      return {
        days: parsed.days || {},
        notebooks: parsed.notebooks || {},
        pomodorosCompleted: Number(parsed.pomodorosCompleted || 0)
      };
    } catch {
      return { days: {}, notebooks: {}, pomodorosCompleted: 0 };
    }
  };

  const saveStudyStats = (stats) => {
    localStorage.setItem(STUDY_STATS_KEY, JSON.stringify(stats));
  };

  const pomo = {
    workMin: 25,
    breakMin: 5,
    phase: 'work', // 'work' | 'break'
    remainingSec: 25 * 60,
    running: false,
    intervalId: null
  };

  let lastActivityMs = Date.now();
  const bumpActivity = () => { lastActivityMs = Date.now(); };
  window.addEventListener('pointerdown', bumpActivity, { passive: true });
  window.addEventListener('keydown', bumpActivity, { passive: true });

  // Active study tracker: counts active seconds when editor is open & user was active recently
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (app.editorView?.classList.contains('hidden') || !app.activeNotebook) return;
    if (Date.now() - lastActivityMs > 180000 && !pomo.running) return;
    const stats = loadStudyStats();
    const dk = todayDateKey();
    stats.days[dk] = (stats.days[dk] || 0) + 5;
    const nbId = app.activeNotebook.id;
    const prev = stats.notebooks[nbId] || { title: app.activeNotebook.title, seconds: 0 };
    stats.notebooks[nbId] = { title: app.activeNotebook.title, seconds: prev.seconds + 5 };
    saveStudyStats(stats);
  }, 5000);

  function playGentleChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      [523.25, 659.25, 783.99].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const start = ctx.currentTime + i * 0.14;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.14, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.7);
      });
    } catch {
      // ignore audio context block
    }
  }

  function updatePomodoroButtonUI() {
    const btn = document.getElementById('btn-pomodoro-timer');
    const lbl = document.getElementById('pomodoro-nav-label');
    if (!btn || !lbl) return;
    btn.classList.toggle('running', pomo.running && pomo.phase === 'work');
    btn.classList.toggle('break-mode', pomo.running && pomo.phase === 'break');
    if (pomo.running || pomo.remainingSec !== pomo.workMin * 60) {
      const m = String(Math.floor(pomo.remainingSec / 60)).padStart(2, '0');
      const s = String(pomo.remainingSec % 60).padStart(2, '0');
      lbl.textContent = pomo.phase === 'break' ? `Mola ${m}:${s}` : `${m}:${s}`;
    } else {
      lbl.textContent = 'Odak';
    }
    const bigDisp = document.getElementById('pomo-pop-clock');
    if (bigDisp) {
      const m = String(Math.floor(pomo.remainingSec / 60)).padStart(2, '0');
      const s = String(pomo.remainingSec % 60).padStart(2, '0');
      bigDisp.textContent = `${m}:${s}`;
    }
  }

  function startOrPausePomodoro() {
    if (pomo.running) {
      clearInterval(pomo.intervalId);
      pomo.running = false;
      updatePomodoroButtonUI();
      return;
    }
    pomo.running = true;
    pomo.intervalId = setInterval(() => {
      pomo.remainingSec--;
      if (pomo.remainingSec <= 0) {
        playGentleChime();
        if (pomo.phase === 'work') {
          const stats = loadStudyStats();
          stats.pomodorosCompleted++;
          saveStudyStats(stats);
          pomo.phase = 'break';
          pomo.remainingSec = pomo.breakMin * 60;
          app.showToast(`🎉 Çalışma bitti! ${pomo.breakMin} dk mola başladı`);
        } else {
          pomo.phase = 'work';
          pomo.remainingSec = pomo.workMin * 60;
          app.showToast('⏱️ Mola tamamlandı — yeni odak oturumuna hazır!');
        }
      }
      updatePomodoroButtonUI();
    }, 1000);
    updatePomodoroButtonUI();
  }

  app.openPomodoroPopover = (anchorEl) => {
    const m = String(Math.floor(pomo.remainingSec / 60)).padStart(2, '0');
    const s = String(pomo.remainingSec % 60).padStart(2, '0');
    app.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">⏱️ Pomodoro Odak Sayacı</div>
        <div style="text-align:center;margin-bottom:10px;">
          <div style="font-size:11.5px;font-weight:600;color:${pomo.phase === 'break' ? 'var(--hig-green)' : 'var(--hig-blue)'};">
            ${pomo.phase === 'break' ? '☕ Mola Süresi' : '📚 Odaklanma Oturumu'}
          </div>
          <div id="pomo-pop-clock" style="font-size:34px;font-weight:700;font-variant-numeric:tabular-nums;margin:2px 0;">${m}:${s}</div>
        </div>
        <div class="option-grid-3" style="margin-bottom:10px;">
          <button class="option-tile ${pomo.workMin === 25 ? 'active' : ''}" data-pomo-preset="25:5">25 / 5 dk</button>
          <button class="option-tile ${pomo.workMin === 50 ? 'active' : ''}" data-pomo-preset="50:10">50 / 10 dk</button>
          <button class="option-tile ${pomo.workMin === 15 ? 'active' : ''}" data-pomo-preset="15:3">15 / 3 dk</button>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:10px;">
          <button class="hig-btn-primary" id="btn-pomo-toggle" style="flex:1;font-size:13px;padding:8px;">${pomo.running ? '⏸ Duraklat' : '▶ Başlat'}</button>
          <button class="hig-btn-secondary" id="btn-pomo-reset" style="font-size:13px;padding:8px 12px;">Sıfırla</button>
        </div>
        <button class="hig-menu-item" id="btn-pomo-open-stats" style="width:100%;justify-content:center;color:var(--hig-blue);font-weight:600;">
          <span>📊 Çalışma İstatistiklerini Gör</span>
        </button>
      `,
      290
    );

    app.popoverContent.querySelectorAll('[data-pomo-preset]').forEach((b) => {
      b.onclick = () => {
        const [w, br] = b.dataset.pomoPreset.split(':').map(Number);
        clearInterval(pomo.intervalId);
        pomo.running = false;
        pomo.workMin = w;
        pomo.breakMin = br;
        pomo.phase = 'work';
        pomo.remainingSec = w * 60;
        updatePomodoroButtonUI();
        app.openPomodoroPopover(anchorEl);
      };
    });

    document.getElementById('btn-pomo-toggle').onclick = () => {
      startOrPausePomodoro();
      app.openPomodoroPopover(anchorEl);
    };

    document.getElementById('btn-pomo-reset').onclick = () => {
      clearInterval(pomo.intervalId);
      pomo.running = false;
      pomo.phase = 'work';
      pomo.remainingSec = pomo.workMin * 60;
      updatePomodoroButtonUI();
      app.openPomodoroPopover(anchorEl);
    };

    document.getElementById('btn-pomo-open-stats').onclick = () => {
      app.closePopover();
      app.openStudyStatsModal();
    };
  };

  app.openStudyStatsModal = () => {
    const stats = loadStudyStats();
    const todaySec = stats.days[todayDateKey()] || 0;
    const daysArr = [];
    let weekSec = 0;
    for (let i = 6; i >= 0; i--) {
      const dt = new Date();
      dt.setDate(dt.getDate() - i);
      const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      const sec = stats.days[k] || 0;
      weekSec += sec;
      daysArr.push({
        label: dt.toLocaleDateString('tr-TR', { weekday: 'short' }),
        sec
      });
    }
    const maxDaySec = Math.max(60, ...daysArr.map((d) => d.sec));
    const topNotebooks = Object.values(stats.notebooks).sort((a, b) => b.seconds - a.seconds).slice(0, 5);
    const maxNbSec = Math.max(60, topNotebooks[0]?.seconds || 60);

    document.getElementById('stats-modal-body').innerHTML = `
      <div class="stats-kpi-grid">
        <div class="stats-kpi-card">
          <div class="stats-kpi-val">${formatShortDuration(todaySec)}</div>
          <div class="stats-kpi-lbl">Bugünkü Çalışma</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-val">${formatShortDuration(weekSec)}</div>
          <div class="stats-kpi-lbl">Son 7 Gün Toplamı</div>
        </div>
        <div class="stats-kpi-card">
          <div class="stats-kpi-val">${stats.pomodorosCompleted}</div>
          <div class="stats-kpi-lbl">Tamamlanan Pomodoro</div>
        </div>
      </div>

      <label class="form-label">Son 7 Günlük Çalışma Grafiği</label>
      <div class="stats-bar-chart">
        ${daysArr.map((d) => `
          <div class="stats-bar-col">
            <span style="font-size:10px;color:var(--hig-text-secondary);">${Math.round(d.sec / 60)}d</span>
            <div class="stats-bar-fill" style="height:${Math.max(4, Math.round((d.sec / maxDaySec) * 76))}px;"></div>
            <span style="font-size:11px;font-weight:600;">${d.label}</span>
          </div>
        `).join('')}
      </div>

      <label class="form-label">En Çok Çalışılan Defterler</label>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${topNotebooks.length === 0
          ? `<div style="font-size:13px;color:var(--hig-text-secondary);padding:8px 0;">Henüz çalışma verisi yok. Bir defter açıp çalışmaya başladığınızda süreler burada görünecektir.</div>`
          : topNotebooks.map((n) => `
            <div>
              <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">
                <strong>${app.escapeHtml(n.title)}</strong>
                <span style="color:var(--hig-blue);font-weight:600;">${formatShortDuration(n.seconds)}</span>
              </div>
              <div style="height:6px;background:var(--hig-surface-secondary);border-radius:999px;overflow:hidden;">
                <div style="height:100%;width:${Math.max(6, Math.round((n.seconds / maxNbSec) * 100))}%;background:var(--hig-blue);border-radius:999px;"></div>
              </div>
            </div>
          `).join('')}
      </div>
    `;
    document.getElementById('study-stats-modal').classList.remove('hidden');
  };

  document.getElementById('btn-pomodoro-timer')?.addEventListener('click', (e) => {
    app.openPomodoroPopover(e.currentTarget);
  });
  document.getElementById('btn-study-stats')?.addEventListener('click', () => {
    app.openStudyStatsModal();
  });

  // --------------------------------------------------------------------------
  // FEATURE 5: FAVORITE PEN CASE (KALEM KUTUSU) & DASHED/DOTTED MODES
  // --------------------------------------------------------------------------
  const DEFAULT_PRESETS = [
    { id: 'pre-fountain-black', name: 'Siyah Dolma', tool: 'pen', penType: 'fountain', lineStyle: 'solid', color: '#000000', size: 1.7 },
    { id: 'pre-ball-blue', name: 'Mavi Tükenmez', tool: 'pen', penType: 'ball', lineStyle: 'solid', color: '#007AFF', size: 1.7 },
    { id: 'pre-dash-red', name: 'Kırmızı Kesikli', tool: 'pen', penType: 'ball', lineStyle: 'dashed', color: '#FF3B30', size: 2.0 },
    { id: 'pre-brush-green', name: 'Yeşil Fırça', tool: 'pen', penType: 'brush', lineStyle: 'solid', color: '#34C759', size: 3.2 }
  ];

  function loadPenPresets() {
    try {
      const p = JSON.parse(localStorage.getItem(PEN_PRESETS_KEY) || 'null');
      return Array.isArray(p) && p.length ? p : DEFAULT_PRESETS;
    } catch {
      return DEFAULT_PRESETS;
    }
  }

  app.penPresets = loadPenPresets();
  app.penCaseOpen = false;

  app.renderPenCase = () => {
    const bar = document.getElementById('favorite-pen-case');
    if (!bar) return;
    bar.classList.toggle('hidden', !app.penCaseOpen);
    if (!app.penCaseOpen) return;

    const lineTag = (ls) => (ls === 'dashed' ? '- - ' : (ls === 'dotted' ? '•• ' : ''));
    bar.innerHTML = `
      ${app.penPresets.map((p) => {
        const isCurrent = app.activeTool === p.tool && app.getActiveColor() === p.color
          && Math.abs(app.getActiveSize() - p.size) < 0.25 && (app.penLineStyle || 'solid') === (p.lineStyle || 'solid');
        return `
          <div class="pen-preset-chip ${isCurrent ? 'active' : ''}" data-use-preset="${p.id}">
            <span class="pen-preset-dot" style="background:${p.color};"></span>
            <span>${lineTag(p.lineStyle)}${app.escapeHtml(p.name)}</span>
            <span class="pen-preset-del" data-del-preset="${p.id}" title="Kaldır">✕</span>
          </div>
        `;
      }).join('')}
      <button class="tb-mini-pill active" id="btn-save-cur-preset" title="Aktif kalem ayarını kalem kutusuna ekle">＋ Kaydet</button>
    `;

    bar.querySelectorAll('[data-use-preset]').forEach((chip) => {
      chip.addEventListener('click', (ev) => {
        if (ev.target.dataset.delPreset) return;
        const p = app.penPresets.find((x) => x.id === chip.dataset.usePreset);
        if (!p) return;
        app.selectToolProgrammatically(p.tool || 'pen');
        if (p.penType) app.penType = p.penType;
        app.penLineStyle = p.lineStyle || 'solid';
        if (p.tool === 'highlighter') {
          app.hlColors[app.activeHlColorIdx] = p.color;
          app.hlSizes[app.activeHlSizeIdx] = p.size;
        } else {
          app.penColors[app.activePenColorIdx] = p.color;
          app.penSizes[app.activePenSizeIdx] = p.size;
        }
        app.renderContextualRightGroup();
        app.renderPenCase();
      });
    });

    bar.querySelectorAll('[data-del-preset]').forEach((del) => {
      del.addEventListener('click', (ev) => {
        ev.stopPropagation();
        app.penPresets = app.penPresets.filter((x) => x.id !== del.dataset.delPreset);
        localStorage.setItem(PEN_PRESETS_KEY, JSON.stringify(app.penPresets));
        app.renderPenCase();
      });
    });

    document.getElementById('btn-save-cur-preset').onclick = () => {
      const penNames = { fountain: 'Dolma', ball: 'Tükenmez', brush: 'Fırça', pencil: 'Kurşun' };
      const toolLabel = app.activeTool === 'highlighter' ? 'Fosforlu' : (penNames[app.penType] || 'Kalem');
      const sz = Number(app.getActiveSize().toFixed(1));
      const newPreset = {
        id: uid('pre'),
        name: `${toolLabel} ${sz}pt`,
        tool: app.activeTool === 'highlighter' ? 'highlighter' : 'pen',
        penType: app.penType,
        lineStyle: app.penLineStyle || 'solid',
        color: app.getActiveColor(),
        size: sz
      };
      app.penPresets.push(newPreset);
      localStorage.setItem(PEN_PRESETS_KEY, JSON.stringify(app.penPresets));
      app.renderPenCase();
      app.showToast('Kalem Kutusu\'na kaydedildi');
    };
  };

  document.getElementById('btn-pen-case')?.addEventListener('click', (e) => {
    app.penCaseOpen = !app.penCaseOpen;
    e.currentTarget.classList.toggle('active', app.penCaseOpen);
    app.renderPenCase();
  });

  // --------------------------------------------------------------------------
  // FEATURE 6: IMAGE & STICKER BACKGROUND REMOVER
  // --------------------------------------------------------------------------
  const bgRemState = {
    srcImg: null,
    mode: 'flood', // 'flood' | 'global'
    tolerance: 28,
    onApply: null
  };

  const bgCanvas = document.getElementById('bg-rem-canvas');

  function renderBgRemoverPreview() {
    if (!bgRemState.srcImg) return;
    const img = bgRemState.srcImg;
    const maxDim = 640;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const W = Math.max(16, Math.round(img.width * scale));
    const H = Math.max(16, Math.round(img.height * scale));
    bgCanvas.width = W;
    bgCanvas.height = H;
    const ctx = bgCanvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(img, 0, 0, W, H);

    const imgData = ctx.getImageData(0, 0, W, H);
    const d = imgData.data;
    const tol = bgRemState.tolerance;

    // Sample corner pixel as key background color for edge flood-fill
    const bgR = d[0], bgG = d[1], bgB = d[2];
    const colorDist = (idx) => Math.max(Math.abs(d[idx] - bgR), Math.abs(d[idx + 1] - bgG), Math.abs(d[idx + 2] - bgB));

    if (bgRemState.mode === 'global') {
      const minBright = Math.max(150, 255 - tol * 1.45);
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
        if (lum > minBright && sat < tol * 1.15) {
          d[i + 3] = 0;
        } else if (lum > minBright - 24 && sat < tol * 1.35) {
          const alphaFrac = Math.max(0, Math.min(1, (minBright - lum) / 24));
          d[i + 3] = Math.round(d[i + 3] * alphaFrac);
        }
      }
    } else {
      // Edge-connected flood fill from all 4 borders via typed queue
      const visited = new Uint8Array(W * H);
      const queue = new Int32Array(W * H);
      let head = 0, tail = 0;

      const enqueue = (x, y) => {
        const pos = y * W + x;
        if (visited[pos]) return;
        const i = pos * 4;
        if (d[i + 3] < 10 || colorDist(i) <= tol * 1.55) {
          visited[pos] = 1;
          queue[tail++] = pos;
        }
      };

      for (let x = 0; x < W; x++) { enqueue(x, 0); enqueue(x, H - 1); }
      for (let y = 0; y < H; y++) { enqueue(0, y); enqueue(W - 1, y); }

      while (head < tail) {
        const pos = queue[head++];
        const i = pos * 4;
        const dist = colorDist(i);
        if (dist <= tol * 1.1) {
          d[i + 3] = 0;
        } else {
          const fade = Math.max(0, Math.min(1, (dist - tol * 1.1) / (tol * 0.5)));
          d[i + 3] = Math.round(d[i + 3] * fade);
        }
        const x = pos % W;
        const y = (pos - x) / W;
        if (x > 0) enqueue(x - 1, y);
        if (x + 1 < W) enqueue(x + 1, y);
        if (y > 0) enqueue(x, y - 1);
        if (y + 1 < H) enqueue(x, y + 1);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  app.openBgRemoverModal = async (dataUrl, onApply) => {
    bgRemState.srcImg = await loadImgFromSrc(dataUrl);
    bgRemState.mode = 'flood';
    bgRemState.tolerance = 28;
    bgRemState.onApply = onApply;
    document.getElementById('bg-rem-tolerance').value = '28';
    document.getElementById('bg-rem-tol-lbl').textContent = '28';
    document.querySelectorAll('#bg-rem-mode-group .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.bgMode === 'flood');
    });
    document.getElementById('bg-remover-modal').classList.remove('hidden');
    renderBgRemoverPreview();
  };

  document.querySelectorAll('#bg-rem-mode-group .seg-btn').forEach((btn) => {
    btn.onclick = () => {
      bgRemState.mode = btn.dataset.bgMode;
      document.querySelectorAll('#bg-rem-mode-group .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderBgRemoverPreview();
    };
  });

  document.getElementById('bg-rem-tolerance').oninput = (e) => {
    bgRemState.tolerance = Number(e.target.value);
    document.getElementById('bg-rem-tol-lbl').textContent = e.target.value;
    renderBgRemoverPreview();
  };

  document.getElementById('btn-bg-apply').onclick = () => {
    const outUrl = bgCanvas.toDataURL('image/png');
    document.getElementById('bg-remover-modal').classList.add('hidden');
    bgRemState.onApply?.(outUrl);
    app.showToast('🪄 Arka plan temizlendi');
  };

  document.getElementById('btn-bg-save-sticker').onclick = async () => {
    const outUrl = bgCanvas.toDataURL('image/png');
    const elItem = { id: uid('el'), createdAt: Date.now(), dataUrl: outUrl };
    await db.put('elements', elItem);
    app.customElements.push(elItem);
    document.getElementById('bg-remover-modal').classList.add('hidden');
    bgRemState.onApply?.(outUrl);
    app.showToast('⭐ Şeffaf çıkartma Öğeler koleksiyonuna kaydedildi');
  };
}
