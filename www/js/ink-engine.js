// Realistic Pen Physics (Fountain Calligraphy, Ballpoint, Brush Taper, Graphite Pencil) + Scribble-to-Erase + Shape Snap

export function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getLineDashPattern(lineStyle, size = 3) {
  const s = Math.max(1, size || 3);
  if (lineStyle === 'dashed') return [Math.max(4, s * 3.2), Math.max(3, s * 2.3)];
  if (lineStyle === 'dotted') return [Math.max(0.4, s * 0.2), Math.max(3, s * 2.2)];
  return [];
}

// Deterministic pseudo-random [0..1] from coordinates so pencil grain never flickers on redraw
function hash2d(x, y) {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

// Smoothly stamp variable-width circular dabs along quadratic spline so strokes stay razor-sharp even at 6x zoom
function renderVariableWidthSpline(ctx, pts, widthFn, pointCallback = null) {
  const n = pts.length;
  if (n === 1) {
    const r = Math.max(0.12, widthFn(pts[0], pts[0], 0, 1, 0, 0) * 0.5);
    if (pointCallback) {
      pointCallback(ctx, pts[0].x, pts[0].y, r);
    } else {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  // Precompute cumulative arc-length so tip sharpness & taper are speed-independent
  const cumDist = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    cumDist[i] = cumDist[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  const totalDist = cumDist[n - 1];

  let prevMid = pts[0];
  let prevW = widthFn(pts[0], pts[1], 0, n, 0, totalDist);

  for (let i = 1; i < n; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const curMid = i < n - 1
      ? { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 }
      : p1;

    const targetW = widthFn(p0, p1, i, n, cumDist[i], totalDist);
    // Smooth width transitions so thickness never jumps abruptly
    const curW = prevW * 0.64 + targetW * 0.36;

    const chord = Math.hypot(curMid.x - prevMid.x, curMid.y - prevMid.y);
    const stepPx = Math.max(0.08, Math.min(curW, prevW) * 0.16);
    const steps = Math.max(1, Math.ceil(chord / stepPx));

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      // Quadratic Bezier point from prevMid -> control p0 -> curMid
      const x = mt * mt * prevMid.x + 2 * mt * t * p0.x + t * t * curMid.x;
      const y = mt * mt * prevMid.y + 2 * mt * t * p0.y + t * t * curMid.y;
      const w = prevW + (curW - prevW) * t;
      const r = Math.max(0.1, w * 0.5);

      if (pointCallback) {
        pointCallback(ctx, x, y, r);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    prevMid = curMid;
    prevW = curW;
  }
}

// Render a single stroke with authentic Goodnotes-style real-world pen physics
export function drawStroke(ctx, stroke, highlightTimeMs = null) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  ctx.save();

  let playbackFactor = 1;
  if (highlightTimeMs !== null && typeof stroke.audioOffsetMs === 'number') {
    playbackFactor = stroke.audioOffsetMs <= highlightTimeMs ? 1 : 0.22;
  }

  // 1. HIGHLIGHTER: Flat chisel marker stroke
  if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = (stroke.opacity ?? 0.36) * playbackFactor;
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5;
      const my = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const baseSize = stroke.size || 1.7;
  const penType = stroke.penType || 'fountain';

  // 1b. DASHED / DOTTED PEN MODES: Smooth crisp dashed or dotted curve strokes (retaining pencil softness)
  if (stroke.lineStyle === 'dashed' || stroke.lineStyle === 'dotted') {
    ctx.globalAlpha = (penType === 'pencil' ? 0.68 : 0.98) * playbackFactor;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = penType === 'brush' ? baseSize * 1.15 : baseSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(getLineDashPattern(stroke.lineStyle, baseSize));

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, Math.max(0.25, baseSize * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5;
      const my = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 2. BALLPOINT PEN (Tükenmez Kalem): Strictly uniform crisp round stroke, zero pressure variation
  if (penType === 'ball') {
    ctx.globalAlpha = 1.0 * playbackFactor;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = baseSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, baseSize * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5;
      const my = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 3. FOUNTAIN PEN (Dolma Kalem): Goodnotes 6 style — Tip Sharpness (50%), Pressure Sensitivity (50%), Tip Flatness (0% = Round -> 100% = Flat)
  if (penType === 'fountain') {
    ctx.globalAlpha = 1.0 * playbackFactor;
    ctx.fillStyle = stroke.color;
    const tipSharpness = Math.max(0, Math.min(1, stroke.tipSharpness ?? 0.5));
    const pressureSens = Math.max(0, Math.min(1, stroke.pressureSensitivity ?? 0.5));
    const tipFlatness = Math.max(0, Math.min(1, stroke.tipFlatness ?? 0));
    const nibAngle = -0.66; // ~ -38 deg calligraphy angle when tipFlatness > 0

    renderVariableWidthSpline(ctx, pts, (p0, p1, idx, total, distAt, totalDist) => {
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const dist = Math.hypot(dx, dy);

      // Tip Flatness: 0 = completely round (Yuvarlak), 1 = angled flat chisel nib (Düz)
      let nibFactor = 1.0;
      if (tipFlatness > 0.01 && dist > 0.01) {
        const moveAngle = Math.atan2(dy, dx);
        const chisel = 0.36 + 0.88 * Math.abs(Math.sin(moveAngle - nibAngle));
        nibFactor = 1 + (chisel - 1) * tipFlatness;
      }

      // Pressure Sensitivity: centered cleanly around 0.5 normal writing pressure
      const pressure = p1.p ?? 0.5;
      const pressureFactor = Math.max(0.32, 1 + (pressure - 0.5) * (1.2 * pressureSens));

      // Subtle velocity flow scaled by tip sharpness (fast flicks thin cleanly, slow turns hold ink)
      const normDist = dist / Math.max(0.4, baseSize * 0.55);
      const speedDelta = Math.max(-0.18, Math.min(0.08, 0.06 - normDist * 0.016));
      const velocityFactor = 1 + speedDelta * (0.4 + tipSharpness * 0.9);

      // Arc-length entry & exit tip sharpness taper (natural fountain lift-off)
      let taper = 1.0;
      if (tipSharpness > 0.01 && totalDist > baseSize * 1.4) {
        const entryLen = Math.min(totalDist * 0.24, baseSize * (0.9 + tipSharpness * 2.2));
        const exitLen = Math.min(totalDist * 0.34, baseSize * (1.3 + tipSharpness * 3.2));
        if (distAt < entryLen) {
          const u = distAt / entryLen;
          const ease = 1 - (1 - u) * (1 - u);
          const minStart = 1 - tipSharpness * 0.44;
          taper = Math.min(taper, minStart + (1 - minStart) * ease);
        }
        const distFromEnd = totalDist - distAt;
        if (distFromEnd < exitLen) {
          const u = distFromEnd / exitLen;
          const ease = 1 - (1 - u) * (1 - u);
          const minEnd = 1 - tipSharpness * 0.68;
          taper = Math.min(taper, minEnd + (1 - minEnd) * ease);
        }
      }

      return Math.max(0.18, baseSize * nibFactor * pressureFactor * velocityFactor * taper);
    });

    ctx.restore();
    return;
  }

  // 4. BRUSH PEN (Fırça Kalem): Expressive Pressure Swell + Arc-Length Pointed Entry/Exit Taper
  if (penType === 'brush') {
    ctx.globalAlpha = 0.98 * playbackFactor;
    ctx.fillStyle = stroke.color;
    const pressureSens = Math.max(0, Math.min(1, stroke.pressureSensitivity ?? 0.7));

    renderVariableWidthSpline(ctx, pts, (p0, p1, idx, total, distAt, totalDist) => {
      const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const normDist = dist / Math.max(0.4, baseSize * 0.5);
      const pressure = p1.p ?? 0.5;

      const speedSwell = Math.max(0.45, Math.min(1.55, 1.38 - normDist * 0.04));
      const pressureSwell = Math.max(0.28, 0.55 + Math.pow(pressure, 1.15) * (0.9 + pressureSens * 1.15));

      let taper = 1.0;
      if (totalDist > baseSize * 1.5) {
        const entryLen = Math.min(totalDist * 0.25, baseSize * 3.0);
        const exitLen = Math.min(totalDist * 0.35, baseSize * 4.2);
        if (distAt < entryLen) taper = Math.min(taper, 0.32 + 0.68 * (distAt / entryLen));
        const rem = totalDist - distAt;
        if (rem < exitLen) taper = Math.min(taper, 0.14 + 0.86 * (rem / exitLen));
      }

      return Math.max(0.16, baseSize * 1.15 * speedSwell * pressureSwell * taper);
    });

    ctx.restore();
    return;
  }

  // 5. GRAPHITE PENCIL (Kurşun Kalem): Continuous soft graphite core + authentic fine paper-tooth micro-grain (zero beaded discs!)
  if (penType === 'pencil') {
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;

    // 5a. Continuous soft graphite under-layer so thick/fast strokes never look beaded or caterpillar-like
    ctx.save();
    ctx.globalAlpha = 0.34 * playbackFactor;
    ctx.lineWidth = Math.max(0.5, baseSize * 0.9);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, Math.max(0.3, baseSize * 0.45), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) * 0.5;
        const my = (pts[i].y + pts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      ctx.stroke();
    }
    ctx.restore();

    // 5b. Deterministic fine paper-tooth micro-grain speckles across the pencil width
    const grainAlpha = 0.48 * playbackFactor;
    renderVariableWidthSpline(
      ctx,
      pts,
      (p0, p1) => {
        const pressure = p1.p ?? 0.5;
        const tilt = Math.max(0, Math.min(1, p1.tilt || 0));
        return Math.max(0.35, baseSize * (0.76 + pressure * 0.54) * (1 + 1.35 * tilt ** 2));
      },
      (c, x, y, r) => {
        const grains = Math.max(2, Math.min(7, Math.ceil(r * 1.15)));
        const dotR = Math.max(0.32, Math.min(0.95, 0.35 + r * 0.08));
        for (let g = 0; g < grains; g++) {
          const sx = Math.round(x * 3) + g * 17.3;
          const sy = Math.round(y * 3) + g * 31.7;
          const n1 = hash2d(sx, sy);
          if (n1 < 0.22) continue;
          const n2 = hash2d(sy + 7.1, sx + 3.9);
          const angle = n1 * Math.PI * 2;
          const dist = Math.sqrt(n2) * r * 0.92;
          c.globalAlpha = grainAlpha * (0.35 + n1 * 0.65);
          c.beginPath();
          c.arc(x + Math.cos(angle) * dist, y + Math.sin(angle) * dist, dotR, 0, Math.PI * 2);
          c.fill();
        }
      }
    );

    ctx.restore();
    return;
  }

  ctx.restore();
}

// ==================== SCRIBBLE-TO-ERASE (KARALAYINCA SİL) ENGINE ====================

// Detects if a drawn stroke is a deliberate heavy back-and-forth scratch-out / scribble gesture
export function detectScribbleGesture(points, zoomLevel = 1) {
  if (!points || points.length < 24) return null;
  const invZ = 1 / Math.max(1, zoomLevel);
  const minStep = 6.5 * invZ;

  // Resample points scaled by zoom so micro-notes at 3x-5x zoom work identically
  const clean = [points[0]];
  let minX = points[0].x, maxX = points[0].x;
  let minY = points[0].y, maxY = points[0].y;
  let pathLen = 0;

  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const last = clean[clean.length - 1];
    const d = Math.hypot(p.x - last.x, p.y - last.y);
    if (d >= minStep) {
      clean.push(p);
      pathLen += d;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  if (clean.length < 10) return null;
  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  if (diag < 18 * invZ) return null;

  // Count sharp back-and-forth direction reversals (> ~128 degrees turn)
  let reversals = 0;
  let distSinceLastReversal = 999;

  for (let i = 1; i < clean.length - 1; i++) {
    const vx1 = clean[i].x - clean[i - 1].x;
    const vy1 = clean[i].y - clean[i - 1].y;
    const vx2 = clean[i + 1].x - clean[i].x;
    const vy2 = clean[i + 1].y - clean[i].y;

    const len1 = Math.hypot(vx1, vy1);
    const len2 = Math.hypot(vx2, vy2);
    distSinceLastReversal += len1;

    if (len1 > 0 && len2 > 0) {
      const cosAngle = (vx1 * vx2 + vy1 * vy2) / (len1 * len2);
      if (cosAngle < -0.62 && distSinceLastReversal >= 10.5 * invZ) {
        reversals++;
        distSinceLastReversal = 0;
      }
    }
  }

  const density = pathLen / Math.max(diag, 18 * invZ);
  const netDisp = Math.hypot(clean[clean.length - 1].x - clean[0].x, clean[clean.length - 1].y - clean[0].y);
  const overlapRatio = pathLen > 0 ? netDisp / pathLen : 1;
  const pad = 12 * invZ;

  // Require dense overlapping back-and-forth oscillation so fast handwriting never triggers erase
  if (overlapRatio < 0.35 && ((reversals >= 5 && density >= 3.0) || (reversals >= 6 && density >= 2.5))) {
    return {
      cleanPoints: clean,
      invZ,
      bounds: { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad }
    };
  }

  return null;
}

// Erases underlying strokes & shapes covered by a scribble gesture. Returns true if anything was erased.
export function applyScribbleErase(page, scribbleInfo) {
  if (!page || !scribbleInfo) return false;
  const { cleanPoints, bounds, invZ = 1 } = scribbleInfo;
  const hitRadius = 15 * invZ;
  let erasedAny = false;

  const isPointNearScribble = (pt) => {
    if (pt.x < bounds.minX || pt.x > bounds.maxX || pt.y < bounds.minY || pt.y > bounds.maxY) {
      return false;
    }
    for (let i = 0; i < cleanPoints.length - 1; i++) {
      if (distToSegment(pt, cleanPoints[i], cleanPoints[i + 1]) <= hitRadius) {
        return true;
      }
    }
    return false;
  };

  // Check existing strokes
  const survivingStrokes = [];
  for (const s of (page.strokes || [])) {
    if (!s.points || s.points.length === 0) continue;

    let hitCount = 0;
    for (const pt of s.points) {
      if (isPointNearScribble(pt)) hitCount++;
    }

    if (hitCount === 0) {
      survivingStrokes.push(s);
      continue;
    }

    erasedAny = true;
    // Calculate stroke bounding size: if it's a normal letter/word stroke (< 220px) or >= 22% covered, erase whole stroke cleanly!
    let sMinX = Infinity, sMaxX = -Infinity, sMinY = Infinity, sMaxY = -Infinity;
    for (const pt of s.points) {
      if (pt.x < sMinX) sMinX = pt.x;
      if (pt.x > sMaxX) sMaxX = pt.x;
      if (pt.y < sMinY) sMinY = pt.y;
      if (pt.y > sMaxY) sMaxY = pt.y;
    }
    const strokeSpan = Math.hypot(sMaxX - sMinX, sMaxY - sMinY);

    if (strokeSpan < 220 * invZ || hitCount / s.points.length >= 0.22) {
      // Whole letter/word stroke vanishes cleanly
      continue;
    }

    // For very long diagram/border lines, trim only the scribbled section!
    let segment = [];
    for (const pt of s.points) {
      if (isPointNearScribble(pt)) {
        if (segment.length >= 2) {
          survivingStrokes.push({ ...s, id: uid('stk'), points: segment });
        }
        segment = [];
      } else {
        segment.push(pt);
      }
    }
    if (segment.length >= 2) {
      survivingStrokes.push({ ...s, id: uid('stk'), points: segment });
    }
  }

  // Check existing shapes
  const survivingShapes = [];
  for (const sh of (page.shapes || [])) {
    let shapeHit = false;
    for (const sp of cleanPoints) {
      if (hitTestShape(sh, sp.x, sp.y, hitRadius)) {
        shapeHit = true;
        break;
      }
    }
    if (shapeHit) erasedAny = true;
    else survivingShapes.push(sh);
  }

  if (erasedAny) {
    page.strokes = survivingStrokes;
    page.shapes = survivingShapes;
  }

  return erasedAny;
}

// ==================== GEOMETRIC SHAPE RENDERING & AUTO-SNAP ====================
export function drawShape(ctx, shape) {
  ctx.save();
  ctx.strokeStyle = shape.color;
  ctx.lineWidth = shape.size || 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const dash = getLineDashPattern(shape.lineStyle, shape.size || 3);
  if (dash.length) ctx.setLineDash(dash);

  if (shape.rotation) {
    const cx = shape.cx ?? (shape.x + shape.w / 2);
    const cy = shape.cy ?? (shape.y + shape.h / 2);
    ctx.translate(cx, cy);
    ctx.rotate(shape.rotation);
    ctx.translate(-cx, -cy);
  }

  ctx.beginPath();
  if (shape.kind === 'line' || shape.kind === 'arrow') {
    ctx.moveTo(shape.x1, shape.y1);
    ctx.lineTo(shape.x2, shape.y2);
    ctx.stroke();
    if (shape.kind === 'arrow') {
      ctx.setLineDash([]);
      const angle = Math.atan2(shape.y2 - shape.y1, shape.x2 - shape.x1);
      const headLen = Math.max(12, shape.size * 4.2);
      ctx.beginPath();
      ctx.moveTo(shape.x2, shape.y2);
      ctx.lineTo(
        shape.x2 - headLen * Math.cos(angle - Math.PI / 6),
        shape.y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.moveTo(shape.x2, shape.y2);
      ctx.lineTo(
        shape.x2 - headLen * Math.cos(angle + Math.PI / 6),
        shape.y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.stroke();
    }
  } else if (shape.kind === 'rect') {
    ctx.rect(shape.x, shape.y, shape.w, shape.h);
    if (shape.fill) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = shape.color;
      ctx.fill();
      ctx.restore();
    }
    ctx.stroke();
  } else if (shape.kind === 'ellipse') {
    ctx.ellipse(
      shape.x + shape.w / 2,
      shape.y + shape.h / 2,
      Math.abs(shape.w / 2),
      Math.abs(shape.h / 2),
      0,
      0,
      Math.PI * 2
    );
    if (shape.fill) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = shape.color;
      ctx.fill();
      ctx.restore();
    }
    ctx.stroke();
  } else if ((shape.kind === 'triangle' || shape.kind === 'polygon') && shape.vertices?.length >= 3) {
    ctx.moveTo(shape.vertices[0].x, shape.vertices[0].y);
    for (let i = 1; i < shape.vertices.length; i++) {
      ctx.lineTo(shape.vertices[i].x, shape.vertices[i].y);
    }
    ctx.closePath();
    if (shape.fill) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = shape.color;
      ctx.fill();
      ctx.restore();
    }
    ctx.stroke();
  } else if (shape.kind === 'arc') {
    ctx.moveTo(shape.x1, shape.y1);
    ctx.quadraticCurveTo(shape.cx, shape.cy, shape.x2, shape.y2);
    ctx.stroke();
  }

  ctx.restore();
}

export function recognizeShape(points, strokeProps = {}) {
  if (!points || points.length < 6) return null;
  // Never snap a back-and-forth scribble into a geometric shape!
  if (detectScribbleGesture(points)) return null;
  const lineStyle = strokeProps.lineStyle || 'solid';

  const first = points[0];
  const last = points[points.length - 1];

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let pathLen = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      pathLen += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
    }
  }

  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  if (diag < 18) return null;

  const directDist = Math.hypot(last.x - first.x, last.y - first.y);

  if (directDist / pathLen > 0.90) {
    let x2 = last.x;
    let y2 = last.y;
    const angle = Math.abs(Math.atan2(y2 - first.y, x2 - first.x) * (180 / Math.PI));
    if (angle < 6 || angle > 174) y2 = first.y;
    else if (Math.abs(angle - 90) < 6) x2 = first.x;

    return {
      id: uid('shp'),
      kind: strokeProps.arrowMode ? 'arrow' : 'line',
      x1: first.x,
      y1: first.y,
      x2,
      y2,
      color: strokeProps.color || '#1E293B',
      size: strokeProps.size || 3,
      lineStyle,
      fill: false
    };
  }

  const isClosed = directDist < diag * 0.34;
  if (!isClosed) {
    // Open curved stroke -> smooth Arc!
    if (directDist / pathLen > 0.45 && directDist / pathLen <= 0.90) {
      const midPt = points[Math.floor(points.length / 2)];
      // Control point for quadratic Bezier passing through midPt at t = 0.5
      const ctrlX = 2 * midPt.x - 0.5 * (first.x + last.x);
      const ctrlY = 2 * midPt.y - 0.5 * (first.y + last.y);
      return {
        id: uid('shp'),
        kind: 'arc',
        x1: first.x,
        y1: first.y,
        cx: ctrlX,
        cy: ctrlY,
        x2: last.x,
        y2: last.y,
        x: minX,
        y: minY,
        w,
        h,
        color: strokeProps.color || '#1E293B',
        size: strokeProps.size || 3,
        lineStyle,
        fill: false
      };
    }
    if (strokeProps.forceShape) {
      return {
        id: uid('shp'),
        kind: strokeProps.arrowMode ? 'arrow' : 'line',
        x1: first.x,
        y1: first.y,
        x2: last.x,
        y2: last.y,
        color: strokeProps.color || '#1E293B',
        size: strokeProps.size || 3,
        lineStyle,
        fill: false
      };
    }
    return null;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = Math.max(10, w / 2);
  const ry = Math.max(10, h / 2);

  let ellipseErrSum = 0;
  let rectEdgeDistSum = 0;
  for (const p of points) {
    const normR = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry);
    ellipseErrSum += Math.abs(normR - 1);

    const dLeft = Math.abs(p.x - minX);
    const dRight = Math.abs(maxX - p.x);
    const dTop = Math.abs(p.y - minY);
    const dBottom = Math.abs(maxY - p.y);
    rectEdgeDistSum += Math.min(dLeft, dRight, dTop, dBottom) / diag;
  }

  const avgEllipseErr = ellipseErrSum / points.length;
  const avgRectErr = rectEdgeDistSum / points.length;

  const simplified = simplifyRDP(points, diag * 0.075);
  const cornerCount = simplified.length > 2 && Math.hypot(
    simplified[0].x - simplified[simplified.length - 1].x,
    simplified[0].y - simplified[simplified.length - 1].y
  ) < diag * 0.32
    ? simplified.length - 1
    : simplified.length;

  if (cornerCount === 3 && avgEllipseErr > 0.13) {
    return {
      id: uid('shp'),
      kind: 'triangle',
      x: minX,
      y: minY,
      w,
      h,
      vertices: [simplified[0], simplified[1], simplified[2]],
      color: strokeProps.color || '#1E293B',
      size: strokeProps.size || 3,
      lineStyle,
      fill: !!strokeProps.fillShape
    };
  }

  if (avgEllipseErr < 0.16 && avgEllipseErr < avgRectErr * 2.1) {
    let finalW = w;
    let finalH = h;
    if (Math.abs(w - h) / Math.max(w, h) < 0.18) {
      const avg = (w + h) / 2;
      finalW = avg;
      finalH = avg;
    }
    return {
      id: uid('shp'),
      kind: 'ellipse',
      x: cx - finalW / 2,
      y: cy - finalH / 2,
      w: finalW,
      h: finalH,
      color: strokeProps.color || '#1E293B',
      size: strokeProps.size || 3,
      lineStyle,
      fill: !!strokeProps.fillShape
    };
  }

  if (cornerCount >= 5 && cornerCount <= 8 && avgEllipseErr > 0.09) {
    return {
      id: uid('shp'),
      kind: 'polygon',
      x: minX,
      y: minY,
      w,
      h,
      vertices: simplified.slice(0, cornerCount),
      color: strokeProps.color || '#1E293B',
      size: strokeProps.size || 3,
      lineStyle,
      fill: !!strokeProps.fillShape
    };
  }

  if (avgRectErr < 0.085 || cornerCount === 4 || strokeProps.forceShape) {
    return {
      id: uid('shp'),
      kind: 'rect',
      x: minX,
      y: minY,
      w,
      h,
      color: strokeProps.color || '#1E293B',
      size: strokeProps.size || 3,
      lineStyle,
      fill: !!strokeProps.fillShape
    };
  }

  return null;
}

function simplifyRDP(points, epsilon) {
  if (points.length <= 2) return points;
  let dmax = 0;
  let index = 0;
  const end = points.length - 1;

  for (let i = 1; i < end; i++) {
    const d = perpendicularDist(points[i], points[0], points[end]);
    if (d > dmax) {
      index = i;
      dmax = d;
    }
  }

  if (dmax > epsilon) {
    const rec1 = simplifyRDP(points.slice(0, index + 1), epsilon);
    const rec2 = simplifyRDP(points.slice(index), epsilon);
    return rec1.slice(0, -1).concat(rec2);
  }
  return [points[0], points[end]];
}

function perpendicularDist(pt, lineStart, lineEnd) {
  const dx = lineEnd.x - lineStart.x;
  const dy = lineEnd.y - lineStart.y;
  const mag = Math.hypot(dx, dy);
  if (mag === 0) return Math.hypot(pt.x - lineStart.x, pt.y - lineStart.y);
  return Math.abs(dy * pt.x - dx * pt.y + lineEnd.x * lineStart.y - lineEnd.y * lineStart.x) / mag;
}

export function pointInPolygon(pt, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersect = ((yi > pt.y) !== (yj > pt.y)) &&
      (pt.x < ((xj - xi) * (pt.y - yi)) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getSelectionBounds(page, selection) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let count = 0;

  for (const s of page.strokes) {
    if (!selection.strokes.has(s.id)) continue;
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
      count++;
    }
  }

  for (const sh of page.shapes) {
    if (!selection.shapes.has(sh.id)) continue;
    if (sh.kind === 'line' || sh.kind === 'arrow') {
      minX = Math.min(minX, sh.x1, sh.x2);
      minY = Math.min(minY, sh.y1, sh.y2);
      maxX = Math.max(maxX, sh.x1, sh.x2);
      maxY = Math.max(maxY, sh.y1, sh.y2);
    } else if (sh.kind === 'triangle' && sh.vertices) {
      for (const v of sh.vertices) {
        minX = Math.min(minX, v.x);
        minY = Math.min(minY, v.y);
        maxX = Math.max(maxX, v.x);
        maxY = Math.max(maxY, v.y);
      }
    } else {
      minX = Math.min(minX, sh.x);
      minY = Math.min(minY, sh.y);
      maxX = Math.max(maxX, sh.x + sh.w);
      maxY = Math.max(maxY, sh.y + sh.h);
    }
    count++;
  }

  for (const t of page.texts) {
    if (!selection.texts.has(t.id)) continue;
    minX = Math.min(minX, t.x);
    minY = Math.min(minY, t.y);
    maxX = Math.max(maxX, t.x + (t.width || 220));
    maxY = Math.max(maxY, t.y + (t.height || 64));
    count++;
  }

  for (const img of page.images) {
    if (!selection.images.has(img.id)) continue;
    minX = Math.min(minX, img.x);
    minY = Math.min(minY, img.y);
    maxX = Math.max(maxX, img.x + img.w);
    maxY = Math.max(maxY, img.y + img.h);
    count++;
  }

  for (const tp of (page.tapes || [])) {
    if (!selection.tapes?.has(tp.id)) continue;
    for (const p of (tp.points || [])) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
      count++;
    }
  }

  if (count === 0) return null;
  const pad = 12;
  return {
    x: minX - pad,
    y: minY - pad,
    w: Math.max(24, maxX - minX + pad * 2),
    h: Math.max(24, maxY - minY + pad * 2)
  };
}

export function splitStrokeByCircle(stroke, cx, cy, radius) {
  const rSq = radius * radius;
  const segments = [];
  let current = [];

  for (const pt of stroke.points) {
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    if (dx * dx + dy * dy <= rSq) {
      if (current.length >= 2) {
        segments.push({ ...stroke, id: uid('stk'), points: current });
      }
      current = [];
    } else {
      current.push(pt);
    }
  }

  if (current.length >= 2) {
    if (segments.length === 0 && current.length === stroke.points.length) {
      return { hit: false, strokes: [stroke] };
    }
    segments.push({ ...stroke, id: uid('stk'), points: current });
  } else if (current.length < 2 && segments.length === 0) {
    return { hit: true, strokes: [] };
  }

  return { hit: true, strokes: segments };
}

export function hitTestShape(sh, cx, cy, radius) {
  if (sh.kind === 'line' || sh.kind === 'arrow') {
    const d = distToSegment({ x: cx, y: cy }, { x: sh.x1, y: sh.y1 }, { x: sh.x2, y: sh.y2 });
    return d <= radius + (sh.size || 3);
  }
  if (sh.kind === 'triangle' && sh.vertices) {
    const v = sh.vertices;
    return (
      distToSegment({ x: cx, y: cy }, v[0], v[1]) <= radius ||
      distToSegment({ x: cx, y: cy }, v[1], v[2]) <= radius ||
      distToSegment({ x: cx, y: cy }, v[2], v[0]) <= radius
    );
  }
  const inOuter = cx >= sh.x - radius && cx <= sh.x + sh.w + radius &&
    cy >= sh.y - radius && cy <= sh.y + sh.h + radius;
  const inInner = cx >= sh.x + radius && cx <= sh.x + sh.w - radius &&
    cy >= sh.y + radius && cy <= sh.y + sh.h - radius;
  return inOuter && (!inInner || sh.fill);
}

function distToSegment(p, v, w) {
  const l2 = (w.x - v.x) ** 2 + (w.y - v.y) ** 2;
  if (l2 === 0) return Math.hypot(p.x - v.x, p.y - v.y);
  let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (v.x + t * (w.x - v.x)), p.y - (v.y + t * (w.y - v.y)));
}

// ==================== STUDY TAPE (ÇALIŞMA / EZBER BANDI) ENGINE ====================
let tapePatternCache = new Map();

function getTapePattern(ctx, color, patternType = 'stripes') {
  const key = `${color}|${patternType}`;
  if (tapePatternCache.has(key)) return tapePatternCache.get(key);

  const pc = document.createElement('canvas');
  pc.width = 20;
  pc.height = 20;
  const pctx = pc.getContext('2d');

  pctx.fillStyle = color;
  pctx.fillRect(0, 0, 20, 20);

  pctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  pctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  pctx.lineWidth = 2.5;

  if (patternType === 'stripes') {
    pctx.beginPath();
    pctx.moveTo(-5, 20);
    pctx.lineTo(20, -5);
    pctx.moveTo(5, 25);
    pctx.lineTo(25, 5);
    pctx.stroke();
  } else if (patternType === 'dots') {
    pctx.beginPath();
    pctx.arc(5, 5, 2.2, 0, Math.PI * 2);
    pctx.arc(15, 15, 2.2, 0, Math.PI * 2);
    pctx.fill();
  } else if (patternType === 'grid') {
    pctx.lineWidth = 1.4;
    pctx.beginPath();
    pctx.moveTo(10, 0);
    pctx.lineTo(10, 20);
    pctx.moveTo(0, 10);
    pctx.lineTo(20, 10);
    pctx.stroke();
  }

  const pat = ctx.createPattern(pc, 'repeat');
  if (pat) tapePatternCache.set(key, pat);
  return pat || color;
}

export function drawTape(ctx, tape) {
  const pts = tape.points;
  if (!pts || pts.length < 2) return;

  ctx.save();
  const width = tape.size || 24;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;

  // Revealed state: translucent so student can read the answer underneath, tap again to cover!
  ctx.globalAlpha = tape.revealed ? 0.16 : 0.98;
  ctx.strokeStyle = tape.pattern && tape.pattern !== 'solid'
    ? getTapePattern(ctx, tape.color || '#FF9500', tape.pattern)
    : (tape.color || '#FF9500');

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.stroke();

  if (tape.revealed) {
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = tape.color || '#FF9500';
    ctx.stroke();
  }

  ctx.restore();
}

export function hitTestTape(tape, x, y, extraRadius = 0) {
  const pts = tape.points;
  if (!pts || pts.length < 2) return false;
  const r = (tape.size || 24) * 0.5 + 4 + extraRadius;
  for (let i = 0; i < pts.length - 1; i++) {
    if (distToSegment({ x, y }, pts[i], pts[i + 1]) <= r) return true;
  }
  return false;
}

// ==================== VIRTUAL RULER SNAP & STABILIZATION ====================
export function smoothPoint(prevPt, rawPt, stabilization = 0.35) {
  if (!prevPt || stabilization <= 0.01) return rawPt;
  const alpha = Math.max(0.15, 1 - stabilization * 0.78);
  return {
    ...rawPt,
    x: prevPt.x + (rawPt.x - prevPt.x) * alpha,
    y: prevPt.y + (rawPt.y - prevPt.y) * alpha
  };
}

// Transforms a point relative to an on-screen rotatable ruler { cx, cy, angleDeg, lengthPx, heightPx }
export function snapPointToRuler(pt, ruler) {
  if (!ruler || !ruler.visible) return { snapped: false, pt, cmValue: null };

  const rad = (ruler.angleDeg * Math.PI) / 180;
  const cos = Math.cos(-rad);
  const sin = Math.sin(-rad);
  const dx = pt.x - ruler.cx;
  const dy = pt.y - ruler.cy;

  // Coordinates in ruler's local frame
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;

  const halfL = (ruler.lengthPx || 520) / 2;
  const halfH = (ruler.heightPx || 54) / 2;
  const snapMargin = 26;

  if (lx < -halfL - 20 || lx > halfL + 20) {
    return { snapped: false, pt, cmValue: null };
  }

  let targetLy = null;
  if (Math.abs(ly - (-halfH)) <= snapMargin) targetLy = -halfH - 2;
  else if (Math.abs(ly - halfH) <= snapMargin) targetLy = halfH + 2;

  if (targetLy === null) {
    return { snapped: false, pt, cmValue: null };
  }

  const clampedLx = Math.max(-halfL, Math.min(halfL, lx));
  const cosF = Math.cos(rad);
  const sinF = Math.sin(rad);
  const worldX = ruler.cx + clampedLx * cosF - targetLy * sinF;
  const worldY = ruler.cy + clampedLx * sinF + targetLy * cosF;

  // 37.8 logical px ≈ 1 cm
  const cmValue = Number(((clampedLx + halfL) / 37.8).toFixed(1));
  return {
    snapped: true,
    pt: { ...pt, x: worldX, y: worldY },
    cmValue
  };
}
