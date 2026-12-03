// PDF Import (with Selectable PDF Text & Interactive Form Fields) + Configurable Multi-Format Export
import { getPageDimensions, renderPaperTemplate } from './templates.js';
import { drawStroke, drawShape, drawTape, uid } from './ink-engine.js';

let pdfjsLibPromise = null;

async function getPdfJs() {
  if (pdfjsLibPromise) return pdfjsLibPromise;
  pdfjsLibPromise = (async () => {
    try {
      const mod = await import('../vendor/pdf.min.js');
      mod.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href;
      return mod;
    } catch {
      const cdnBase = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build';
      const mod = await import(`${cdnBase}/pdf.min.mjs`);
      mod.GlobalWorkerOptions.workerSrc = `${cdnBase}/pdf.worker.min.mjs`;
      return mod;
    }
  })();
  return pdfjsLibPromise;
}

export async function importPdfFileToPages(file, onProgress) {
  return importPdfBytesToPages(await file.arrayBuffer(), onProgress);
}

export async function importPdfBytesToPages(dataBuffer, onProgress) {
  const pdfjs = await getPdfJs();
  const bytes = dataBuffer instanceof Uint8Array ? dataBuffer : new Uint8Array(dataBuffer);
  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const total = pdf.numPages;
  const pages = [];

  for (let i = 1; i <= total; i++) {
    if (onProgress) onProgress(i, total);
    const pdfPage = await pdf.getPage(i);
    const rawVp = pdfPage.getViewport({ scale: 1 });
    const isLandscape = rawVp.width > rawVp.height;
    const orientation = isLandscape ? 'landscape' : 'portrait';
    const targetDim = getPageDimensions(orientation);

    const logicalScale = targetDim.width / rawVp.width;
    const renderScale = logicalScale * 2;
    const viewport = pdfPage.getViewport({ scale: renderScale });

    const offCanvas = document.createElement('canvas');
    offCanvas.width = Math.round(viewport.width);
    offCanvas.height = Math.round(viewport.height);
    const ctx = offCanvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, offCanvas.width, offCanvas.height);

    await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    const dataUrl = offCanvas.toDataURL('image/jpeg', 0.88);

    // Extract selectable/searchable PDF text items
    const pdfTextItems = [];
    try {
      const textContent = await pdfPage.getTextContent();
      for (const item of (textContent.items || [])) {
        if (!item.str || !item.str.trim()) continue;
        const tx = item.transform[4] * logicalScale;
        const ty = targetDim.height - item.transform[5] * logicalScale - (item.height || 12) * logicalScale;
        pdfTextItems.push({
          str: item.str,
          x: Math.round(tx),
          y: Math.round(ty),
          w: Math.max(20, Math.round((item.width || 40) * logicalScale)),
          h: Math.max(12, Math.round((item.height || 14) * logicalScale))
        });
      }
    } catch {
      // ignore text extraction errors
    }

    // Extract interactive PDF form annotations (AcroForm text inputs & checkboxes!)
    const pdfFormFields = [];
    try {
      const annotations = await pdfPage.getAnnotations();
      for (const ann of (annotations || [])) {
        if (ann.subtype === 'Widget' && ann.rect) {
          const [x1, y1, x2, y2] = ann.rect;
          const fx = Math.round(x1 * logicalScale);
          const fy = Math.round(targetDim.height - y2 * logicalScale);
          const fw = Math.max(20, Math.round((x2 - x1) * logicalScale));
          const fh = Math.max(18, Math.round((y2 - y1) * logicalScale));
          pdfFormFields.push({
            id: uid('fld'),
            name: ann.fieldName || 'Alan',
            fieldType: ann.checkBox ? 'checkbox' : 'text',
            value: ann.fieldValue || '',
            checked: !!ann.checkBox && !!ann.fieldValue && ann.fieldValue !== 'Off',
            x: fx,
            y: fy,
            w: fw,
            h: fh
          });
        }
      }
    } catch {
      // ignore form extraction errors
    }

    pages.push({
      id: uid('page'),
      template: 'blank',
      paperColor: 'white',
      orientation,
      bookmarked: false,
      outlineTitle: `PDF Sayfa ${i}`,
      outlineLevel: 0,
      pdfBgDataUrl: dataUrl,
      pdfTextItems,
      pdfFormFields,
      layers: [{ id: 'layer-default', name: 'Katman 1', visible: true, locked: false }],
      activeLayerId: 'layer-default',
      strokes: [],
      shapes: [],
      tapes: [],
      texts: [],
      tables: [],
      images: [],
      comments: []
    });
  }

  return pages;
}

// Render an entire page with configurable export options (includeInk, includeTapes, visibleLayersOnly)
export async function renderFullPageToCanvas(page, scale = 2, opts = {}) {
  const {
    includeInk = true,
    includeTapes = true,
    visibleLayersOnly = true
  } = opts;

  const dim = getPageDimensions(page.orientation || 'portrait');
  const canvas = document.createElement('canvas');
  canvas.width = dim.width * scale;
  canvas.height = dim.height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  const visibleLayerIds = page.layers?.length
    ? new Set(page.layers.filter((l) => !visibleLayersOnly || l.visible !== false).map((l) => l.id))
    : null;
  const isLayerAllowed = (layerId) => !visibleLayerIds || !layerId || visibleLayerIds.has(layerId);

  // 1. Paper template, custom template image, or PDF background
  if (page.pdfBgDataUrl || page.customTemplateDataUrl) {
    const img = await loadImage(page.pdfBgDataUrl || page.customTemplateDataUrl);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dim.width, dim.height);
    ctx.drawImage(img, 0, 0, dim.width, dim.height);
  } else {
    renderPaperTemplate(ctx, dim.width, dim.height, page.template || 'squared');
  }

  // 2. Filled PDF Form Fields
  for (const ff of (page.pdfFormFields || [])) {
    ctx.save();
    if (ff.fieldType === 'checkbox' && ff.checked) {
      ctx.strokeStyle = '#007AFF';
      ctx.lineWidth = 2;
      ctx.strokeRect(ff.x, ff.y, ff.w, ff.h);
      ctx.font = '700 14px sans-serif';
      ctx.fillStyle = '#007AFF';
      ctx.fillText('✓', ff.x + 3, ff.y + ff.h - 4);
    } else if (ff.value) {
      ctx.font = '13px -apple-system, sans-serif';
      ctx.fillStyle = '#000000';
      ctx.fillText(ff.value, ff.x + 3, ff.y + ff.h - 5);
    }
    ctx.restore();
  }

  // 3. Images / Stickers (with rotation & mask support)
  for (const item of (page.images || [])) {
    if (!isLayerAllowed(item.layerId)) continue;
    try {
      const img = await loadImage(item.src);
      ctx.save();
      const cx = item.x + item.w / 2;
      const cy = item.y + item.h / 2;
      if (item.rotation) {
        ctx.translate(cx, cy);
        ctx.rotate((item.rotation * Math.PI) / 180);
        ctx.translate(-cx, -cy);
      }
      if (item.mask === 'circle') {
        ctx.beginPath();
        ctx.ellipse(cx, cy, item.w / 2, item.h / 2, 0, 0, Math.PI * 2);
        ctx.clip();
      } else if (item.mask === 'rounded') {
        ctx.beginPath();
        ctx.roundRect(item.x, item.y, item.w, item.h, 24);
        ctx.clip();
      }
      ctx.drawImage(img, item.x, item.y, item.w, item.h);
      ctx.restore();
    } catch {
      // ignore broken image
    }
  }

  if (includeInk) {
    // 4. Under-ink Highlighter strokes
    for (const s of (page.strokes || [])) {
      if (!isLayerAllowed(s.layerId)) continue;
      if (s.tool === 'highlighter' && !s.overInk) drawStroke(ctx, s);
    }

    // 5. Snapped Shapes
    for (const sh of (page.shapes || [])) {
      if (!isLayerAllowed(sh.layerId)) continue;
      drawShape(ctx, sh);
    }

    // 6. Pen Ink strokes
    for (const s of (page.strokes || [])) {
      if (!isLayerAllowed(s.layerId)) continue;
      if (s.tool !== 'highlighter') drawStroke(ctx, s);
    }

    // 7. Over-ink Highlighter strokes
    for (const s of (page.strokes || [])) {
      if (!isLayerAllowed(s.layerId)) continue;
      if (s.tool === 'highlighter' && s.overInk) drawStroke(ctx, s);
    }
  }

  if (includeTapes) {
    for (const tp of (page.tapes || [])) {
      if (!isLayerAllowed(tp.layerId)) continue;
      drawTape(ctx, tp);
    }
  }

  // 8. Rich Text Boxes
  for (const t of (page.texts || [])) {
    if (!isLayerAllowed(t.layerId)) continue;
    ctx.save();
    const boxW = t.width || 240;
    const lines = wrapCanvasText(ctx, t.text || '', boxW - 20, t.fontSize || 16, t.fontFamily, t.fontWeight, t.fontStyle);
    const lineH = (t.fontSize || 16) * 1.42;
    const boxH = Math.max(34, lines.length * lineH + 14);

    if (t.bgColor && t.bgColor !== 'transparent') {
      ctx.fillStyle = t.bgColor;
      ctx.fillRect(t.x, t.y, boxW, boxH);
    }
    if (t.borderColor && t.borderColor !== 'transparent') {
      ctx.strokeStyle = t.borderColor;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(t.x, t.y, boxW, boxH);
    }

    ctx.fillStyle = t.color || '#000000';
    ctx.font = `${t.fontStyle || 'normal'} ${t.fontWeight || '400'} ${t.fontSize || 16}px ${t.fontFamily || '-apple-system, sans-serif'}`;
    ctx.textBaseline = 'top';

    lines.forEach((line, idx) => {
      let tx = t.x + 10;
      if (t.align === 'center') {
        tx = t.x + (boxW - ctx.measureText(line).width) / 2;
      } else if (t.align === 'right') {
        tx = t.x + boxW - 10 - ctx.measureText(line).width;
      }
      ctx.fillText(line, tx, t.y + 7 + idx * lineH);
    });
    ctx.restore();
  }

  // 9. Smart Tables (page.tables)
  for (const tb of (page.tables || [])) {
    if (!isLayerAllowed(tb.layerId)) continue;
    const rows = tb.rows || 0;
    const cols = tb.cols || 0;
    if (!rows || !cols || !tb.cells?.length) continue;

    ctx.save();
    const colW = (tb.w || 420) / cols;
    const rowH = tb.rowH || 34;
    const totalH = rows * rowH;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(tb.x, tb.y, tb.w || 420, totalH);

    if (tb.hasHeader !== false) {
      ctx.fillStyle = tb.headerBg || '#E0F2FE';
      ctx.fillRect(tb.x, tb.y, tb.w || 420, rowH);
    }

    ctx.strokeStyle = tb.borderColor || '#CBD5E1';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(tb.x, tb.y, tb.w || 420, totalH);

    for (let r = 1; r < rows; r++) {
      ctx.beginPath();
      ctx.moveTo(tb.x, tb.y + r * rowH);
      ctx.lineTo(tb.x + (tb.w || 420), tb.y + r * rowH);
      ctx.stroke();
    }
    for (let c = 1; c < cols; c++) {
      ctx.beginPath();
      ctx.moveTo(tb.x + c * colW, tb.y);
      ctx.lineTo(tb.x + c * colW, tb.y + totalH);
      ctx.stroke();
    }

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = tb.cells[r]?.[c];
        if (!cell || !cell.text) continue;
        const isBold = r === 0 && tb.hasHeader !== false;
        ctx.fillStyle = cell.color || '#0F172A';
        ctx.font = `${isBold ? '600' : '400'} 13px -apple-system, sans-serif`;
        ctx.textBaseline = 'middle';
        const lines = wrapCanvasText(ctx, cell.text, colW - 12, 13, '-apple-system, sans-serif', isBold ? '600' : '400', 'normal');
        const firstLine = lines[0] || '';
        let tx = tb.x + c * colW + 6;
        if (cell.align === 'center') {
          tx = tb.x + c * colW + (colW - ctx.measureText(firstLine).width) / 2;
        } else if (cell.align === 'right') {
          tx = tb.x + (c + 1) * colW - 6 - ctx.measureText(firstLine).width;
        }
        ctx.fillText(firstLine, tx, tb.y + r * rowH + rowH / 2);
      }
    }
    ctx.restore();
  }

  return { canvas, width: dim.width, height: dim.height };
}

function wrapCanvasText(ctx, text, maxW, fontSize, fontFamily = '-apple-system, sans-serif', fontWeight = '400', fontStyle = 'normal') {
  ctx.save();
  ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
  const paragraphs = String(text).split('\n');
  const lines = [];
  for (const para of paragraphs) {
    if (!para) { lines.push(''); continue; }
    const words = para.split(' ');
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxW && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  ctx.restore();
  return lines;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function exportNotebookToPdfBlob(notebook, onProgress, exportOpts = {}) {
  const pageJpegs = [];
  for (let i = 0; i < notebook.pages.length; i++) {
    if (onProgress) onProgress(i + 1, notebook.pages.length);
    const { canvas, width, height } = await renderFullPageToCanvas(notebook.pages[i], 2, exportOpts);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.90);
    const base64 = dataUrl.split(',')[1];
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let j = 0; j < binary.length; j++) bytes[j] = binary.charCodeAt(j);
    pageJpegs.push({
      bytes,
      pixelW: canvas.width,
      pixelH: canvas.height,
      ptW: Math.round(width * 0.75),
      ptH: Math.round(height * 0.75)
    });
  }

  return buildPdfFromJpegs(pageJpegs);
}

function buildPdfFromJpegs(pages) {
  const chunks = [];
  const offsets = [0];
  let byteLength = 0;
  const encoder = new TextEncoder();

  const pushStr = (str) => {
    const arr = encoder.encode(str);
    chunks.push(arr);
    byteLength += arr.length;
  };
  const pushBytes = (arr) => {
    chunks.push(arr);
    byteLength += arr.length;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const pageObjIds = [];
  let nextObjId = 3;

  const pageEntries = pages.map((p) => {
    const pageId = nextObjId++;
    const imgId = nextObjId++;
    const contentId = nextObjId++;
    pageObjIds.push(pageId);
    return { ...p, pageId, imgId, contentId };
  });

  offsets[1] = byteLength;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = byteLength;
  const kidsRef = pageObjIds.map((id) => `${id} 0 R`).join(' ');
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [ ${kidsRef} ] /Count ${pages.length} >>\nendobj\n`);

  for (const entry of pageEntries) {
    const { pageId, imgId, contentId, bytes, pixelW, pixelH, ptW, ptH } = entry;
    const contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;

    offsets[pageId] = byteLength;
    pushStr(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] ` +
      `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );

    offsets[imgId] = byteLength;
    pushStr(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelW} /Height ${pixelH} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`
    );
    pushBytes(bytes);
    pushStr('\nendstream\nendobj\n');

    offsets[contentId] = byteLength;
    pushStr(`${contentId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);
  }

  const xrefOffset = byteLength;
  const totalObjs = nextObjId;
  pushStr(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
  for (let i = 1; i < totalObjs; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  return new Blob(chunks, { type: 'application/pdf' });
}
