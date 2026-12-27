// Goodnotes 6 Complete Feature Extensions:
// Virtual Ruler, Layers, AI/Math/2D Graph/Mind-Map, Whiteboard, Block Text Docs, Split View, Calendar, Flashcards, Links, Comments & Shortcuts

import { db } from './db.js';
import { uid } from './ink-engine.js';
import { FOLDER_COLORS, FOLDER_ICONS, getPageDimensions } from './templates.js';
import { renderFullPageToCanvas, exportNotebookToPdfBlob } from './pdf-service.js';
import {
  checkTextSpelling,
  getWordCompletions,
  restyleHandwritingStrokes,
  transformTextWithAI,
  solveMathExpression,
  render2DGraphDataUrl,
  buildMindMapOnPage
} from './ai-math-engine.js';

export function installWorkspaceExtras(app) {
  // Additional state
  app.ruler = { visible: false, cx: 380, cy: 360, angleDeg: 0, lengthPx: 520, heightPx: 54 };
  app.hlOverInk = false;
  if (typeof app.penStabilization !== 'number') app.penStabilization = 0;
  app.laserColor = '#FF3B30';
  app.pageLayoutMode = 'vertical'; // vertical | horizontal | two-page
  app.splitViewOpen = false;
  app.flashcardSets = [];
  app.activeFlashcardSet = null;
  app.fcIndex = 0;
  app.fcFlipped = false;

  // Load flashcards too
  db.getAll('flashcardSets').then((sets) => { app.flashcardSets = sets || []; });

  // ==================== 1. VIRTUAL ROTATABLE MILLIMETER RULER ====================
  const rulerEl = document.getElementById('virtual-ruler');
  const rulerCanvas = document.getElementById('ruler-ticks-canvas');
  const rulerBadge = document.getElementById('ruler-angle-badge');
  const rulerKnob = document.getElementById('ruler-rotate-knob');

  app.renderRulerTicks = () => {
    if (!rulerCanvas) return;
    const ctx = rulerCanvas.getContext('2d');
    const W = rulerCanvas.width;
    const H = rulerCanvas.height;
    ctx.clearRect(0, 0, W, H);

    ctx.strokeStyle = '#334155';
    ctx.fillStyle = '#1E293B';
    ctx.font = '600 17px -apple-system, sans-serif';

    // 1040 canvas px = 520 logical px (~13.7 cm)
    const mmStep = (37.8 * 2) / 10;
    let mm = 0;
    for (let x = 24; x <= W - 24; x += mmStep) {
      const isCm = mm % 10 === 0;
      const isHalf = mm % 5 === 0;
      const tickH = isCm ? 24 : (isHalf ? 16 : 9);

      ctx.lineWidth = isCm ? 2 : 1.2;
      ctx.beginPath();
      // Top & bottom millimeter ticks
      ctx.moveTo(x, 0);
      ctx.lineTo(x, tickH);
      ctx.moveTo(x, H);
      ctx.lineTo(x, H - tickH);
      ctx.stroke();

      if (isCm && mm / 10 <= 13) {
        ctx.fillText(String(mm / 10), x - 5, 42);
      }
      mm++;
    }
  };

  app.updateRulerDOM = () => {
    const view = app.getPageView(app.currentPageIndex);
    if (!app.ruler.visible || !view) {
      rulerEl.classList.add('hidden');
      return;
    }
    if (rulerEl.parentElement !== view.wrapper) {
      view.wrapper.appendChild(rulerEl);
    }
    rulerEl.classList.remove('hidden');
    const w = app.ruler.lengthPx * app.zoomLevel;
    const h = app.ruler.heightPx * app.zoomLevel;
    rulerEl.style.width = `${w}px`;
    rulerEl.style.height = `${h}px`;
    rulerEl.style.left = `${app.ruler.cx * app.zoomLevel - w / 2}px`;
    rulerEl.style.top = `${app.ruler.cy * app.zoomLevel - h / 2}px`;
    rulerEl.style.transform = `rotate(${app.ruler.angleDeg}deg)`;
    rulerBadge.textContent = `${Math.round(app.ruler.angleDeg)}°`;
  };

  document.getElementById('btn-ruler-toggle').addEventListener('click', (e) => {
    app.ruler.visible = !app.ruler.visible;
    e.currentTarget.classList.toggle('active', app.ruler.visible);
    app.renderRulerTicks();
    app.updateRulerDOM();
  });

  // Dragging ruler body & rotating via knob or wheel
  let rulerDragging = false, rulerRotating = false, rStartX = 0, rStartY = 0, origCx = 0, origCy = 0;
  rulerEl.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target === rulerKnob) {
      rulerRotating = true;
    } else {
      rulerDragging = true;
      rStartX = e.clientX;
      rStartY = e.clientY;
      origCx = app.ruler.cx;
      origCy = app.ruler.cy;
    }
    rulerEl.setPointerCapture(e.pointerId);
  });

  rulerEl.addEventListener('pointermove', (e) => {
    if (rulerDragging) {
      app.ruler.cx = origCx + (e.clientX - rStartX) / app.zoomLevel;
      app.ruler.cy = origCy + (e.clientY - rStartY) / app.zoomLevel;
      app.updateRulerDOM();
    } else if (rulerRotating) {
      const rect = rulerEl.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      let deg = Math.atan2(e.clientY - centerY, e.clientX - centerX) * (180 / Math.PI);
      // Magnetic snap to 0°, ±30°, ±45°, ±60°, ±90°
      for (const snap of [-90, -60, -45, -30, 0, 30, 45, 60, 90, 180, -180]) {
        if (Math.abs(deg - snap) < 3.2) { deg = snap; break; }
      }
      app.ruler.angleDeg = deg;
      app.updateRulerDOM();
    }
  });

  rulerEl.addEventListener('pointerup', () => {
    rulerDragging = false;
    rulerRotating = false;
  });

  rulerEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();
    app.ruler.angleDeg = ((app.ruler.angleDeg + (e.deltaY > 0 ? 2 : -2) + 180) % 360) - 180;
    app.updateRulerDOM();
  }, { passive: false });

  // ==================== 2. LAYERS (KATMANLAR) SYSTEM ====================
  app.ensurePageLayers = (page) => {
    if (!page.layers || !page.layers.length) {
      page.layers = [{ id: 'layer-default', name: 'Katman 1', visible: true, locked: false }];
      page.activeLayerId = 'layer-default';
    }
    if (!page.activeLayerId || !page.layers.some((l) => l.id === page.activeLayerId)) {
      page.activeLayerId = page.layers[0].id;
    }
    return page.layers;
  };

  app.isActiveLayerLocked = (page) => {
    app.ensurePageLayers(page);
    const active = page.layers.find((l) => l.id === page.activeLayerId);
    return !active || active.locked || active.visible === false;
  };

  app.isItemLayerVisible = (page, layerId) => {
    if (!layerId || !page.layers?.length) return true;
    const l = page.layers.find((x) => x.id === layerId);
    return l ? l.visible !== false : true;
  };

  document.getElementById('btn-layers-popover').addEventListener('click', (e) => {
    app.openLayersPopover(e.currentTarget);
  });

  app.openLayersPopover = (anchorEl) => {
    const idx = app.currentPageIndex;
    const page = app.getPage(idx);
    if (!page) return;
    const layers = app.ensurePageLayers(page);

    app.openAnchoredPopover(
      anchorEl,
      `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span class="popover-title" style="margin:0;">Katmanlar (Sayfa ${idx + 1})</span>
          <button class="tb-mini-pill active" id="btn-add-layer">＋ Katman</button>
        </div>
        <div class="hig-menu-list">
          ${layers.slice().reverse().map((l) => `
            <div class="hig-menu-item" style="padding:7px 6px;background:${l.id === page.activeLayerId ? 'var(--hig-blue-tint)' : 'transparent'};border-radius:8px;">
              <button data-sel-layer="${l.id}" style="flex:1;text-align:left;font-weight:${l.id === page.activeLayerId ? '600' : '400'};color:${l.id === page.activeLayerId ? 'var(--hig-blue)' : 'var(--hig-text)'};">
                ${app.escapeHtml(l.name)}
              </button>
              <div style="display:flex;gap:4px;align-items:center;">
                <button class="tb-mini-pill" data-vis-layer="${l.id}" title="Gizle / Göster">${l.visible !== false ? '👁' : '🚫'}</button>
                <button class="tb-mini-pill" data-lock-layer="${l.id}" title="Kilitle / Aç">${l.locked ? '🔒' : '🔓'}</button>
                ${layers.length > 1 ? `<button class="tb-mini-pill" data-del-layer="${l.id}" style="color:var(--hig-red);">✕</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      `,
      295
    );

    document.getElementById('btn-add-layer').onclick = () => {
      const newLayer = { id: uid('layer'), name: `Katman ${layers.length + 1}`, visible: true, locked: false };
      layers.push(newLayer);
      page.activeLayerId = newLayer.id;
      app.scheduleSave();
      app.openLayersPopover(anchorEl);
    };

    app.popoverContent.querySelectorAll('[data-sel-layer]').forEach((b) => {
      b.onclick = () => {
        page.activeLayerId = b.dataset.selLayer;
        app.openLayersPopover(anchorEl);
      };
    });

    app.popoverContent.querySelectorAll('[data-vis-layer]').forEach((b) => {
      b.onclick = () => {
        const l = layers.find((x) => x.id === b.dataset.visLayer);
        if (l) l.visible = l.visible === false;
        app.redrawPageInk(idx);
        app.renderPageDomOverlays(idx);
        app.scheduleSave();
        app.openLayersPopover(anchorEl);
      };
    });

    app.popoverContent.querySelectorAll('[data-lock-layer]').forEach((b) => {
      b.onclick = () => {
        const l = layers.find((x) => x.id === b.dataset.lockLayer);
        if (l) l.locked = !l.locked;
        app.scheduleSave();
        app.openLayersPopover(anchorEl);
      };
    });

    app.popoverContent.querySelectorAll('[data-del-layer]').forEach((b) => {
      b.onclick = () => {
        const lid = b.dataset.delLayer;
        page.layers = layers.filter((x) => x.id !== lid);
        page.strokes = page.strokes.filter((s) => s.layerId !== lid);
        page.shapes = page.shapes.filter((sh) => sh.layerId !== lid);
        page.activeLayerId = page.layers[0].id;
        app.redrawPageInk(idx);
        app.scheduleSave();
        app.openLayersPopover(anchorEl);
      };
    });
  };

  // ==================== 3. AI, MATH SOLVER, 2D GRAPH & MIND-MAP STUDIO ====================
  document.getElementById('btn-ai-assistant').addEventListener('click', (e) => {
    app.openAiStudioPopover(e.currentTarget, 'math');
  });

  app.openAiStudioPopover = (anchorEl, activeTab = 'math') => {
    app.openAnchoredPopover(
      anchorEl,
      `
        <div class="hig-segmented-control" style="width:100%;margin-bottom:10px;">
          <button class="seg-btn ${activeTab === 'math' ? 'active' : ''}" data-ai-tab="math">Matematik</button>
          <button class="seg-btn ${activeTab === 'text' ? 'active' : ''}" data-ai-tab="text">Metin</button>
          <button class="seg-btn ${activeTab === 'diagram' ? 'active' : ''}" data-ai-tab="diagram">Diyagram</button>
        </div>
        <div id="ai-tab-body"></div>
      `,
      345
    );

    app.popoverContent.querySelectorAll('[data-ai-tab]').forEach((b) => {
      b.onclick = () => app.openAiStudioPopover(anchorEl, b.dataset.aiTab);
    });

    const body = document.getElementById('ai-tab-body');
    const idx = app.currentPageIndex;
    const page = app.getPage(idx);

    if (activeTab === 'math') {
      body.innerHTML = `
        <label class="form-label" for="ai-math-inp">Denklem Çözücü / Fonksiyon (y = f(x))</label>
        <input type="text" id="ai-math-inp" class="form-input" value="x^2 - 5x + 6 = 0" placeholder="Örn: 2x+6=14 veya sin(x), x^2-4" style="margin-bottom:8px;" />
        <div style="display:flex;gap:6px;margin-bottom:10px;">
          <button class="hig-btn-primary" id="btn-solve-eq" style="flex:1;font-size:13px;padding:7px;">Denklemi Çöz</button>
          <button class="hig-btn-secondary" id="btn-plot-2d" style="flex:1;font-size:13px;padding:7px;">2B Grafik Çiz</button>
        </div>
        <div id="ai-math-output" style="font-size:12.5px;background:var(--hig-surface-secondary);padding:10px;border-radius:8px;">
          Denklem adımlarını görmek veya 2B koordinat grafiğini sayfaya eklemek için tıklayın.
        </div>
      `;

      document.getElementById('btn-solve-eq').onclick = () => {
        const expr = document.getElementById('ai-math-inp').value;
        const res = solveMathExpression(expr);
        const out = document.getElementById('ai-math-output');
        out.innerHTML = `
          <div style="font-weight:700;color:var(--hig-blue);margin-bottom:6px;">${app.escapeHtml(res.title)}</div>
          ${res.steps.map((s) => `<div style="margin-bottom:4px;">${app.escapeHtml(s)}</div>`).join('')}
          <button class="tb-mini-pill active" id="btn-insert-math-sol" style="margin-top:8px;">Çözümü Sayfaya Ekle</button>
        `;
        document.getElementById('btn-insert-math-sol').onclick = () => {
          if (!page) return;
          app.pushUndoSnapshot(idx);
          const tableDrop = (page.tables?.length || 0) * 215;
          const textDrop = (page.texts?.length || 0) * 76;
          const spawnY = Math.min(760, 120 + tableDrop + textDrop);
          page.texts.push({
            id: uid('txt'),
            x: 85 + (((page.texts?.length || 0) * 28) % 90),
            y: spawnY,
            width: 340,
            text: `📐 ${expr}\n${res.title}\n${res.steps.join('\n')}`,
            fontSize: 15,
            fontFamily: '-apple-system, sans-serif',
            color: '#0F172A',
            bgColor: '#F8FAFC',
            borderColor: '#CBD5E1'
          });
          app.renderPageDomOverlays(idx);
          app.scheduleSave();
          app.closePopover();
        };
      };

      document.getElementById('btn-plot-2d').onclick = () => {
        if (!page) return;
        let expr = document.getElementById('ai-math-inp').value.trim();
        if (expr.includes('= 0')) expr = expr.replace(/=\s*0$/, '').trim();
        const dataUrl = render2DGraphDataUrl(expr, 8);
        app.pushUndoSnapshot(idx);
        page.images.push({ id: uid('img'), src: dataUrl, x: 110, y: 150, w: 380, h: 254, layerId: page.activeLayerId });
        app.selectToolProgrammatically('lasso');
        app.renderPageDomOverlays(idx);
        app.scheduleSave();
        app.closePopover();
        app.showToast('2B fonksiyon grafiği sayfaya eklendi');
      };
    } else if (activeTab === 'text') {
      const seedText = app.focusedTextModel?.text || (page?.texts?.[0]?.text) || '';
      body.innerHTML = `
        <textarea id="ai-txt-area" class="form-input" rows="4" placeholder="Metni buraya yazın veya sayfadaki bir metin kutusuna tıklayın...">${app.escapeHtml(seedText)}</textarea>
        <div class="option-grid-2" style="margin-bottom:8px;">
          <button class="option-tile" data-ai-mode="summarize">Örnek Cümleleri Çıkar</button>
          <button class="option-tile" data-ai-mode="grammar">Basit Yazımı Düzelt</button>
          <button class="option-tile" data-ai-mode="rewrite">Sözcükleri Değiştir</button>
          <button class="option-tile" data-ai-mode="shorten">İlk Bölümü Al</button>
        </div>
        <button class="hig-btn-primary" id="btn-ai-insert-page" style="width:100%;font-size:13px;">Sayfaya Uygula / Ekle</button>
      `;

      const area = document.getElementById('ai-txt-area');
      body.querySelectorAll('[data-ai-mode]').forEach((b) => {
        b.onclick = () => {
          area.value = transformTextWithAI(area.value, b.dataset.aiMode);
        };
      });

      document.getElementById('btn-ai-insert-page').onclick = () => {
        const val = area.value.trim();
        if (!val || !page) return;
        app.pushUndoSnapshot(idx);
        if (app.focusedTextModel) {
          app.focusedTextModel.text = val;
        } else {
          page.texts.push({
            id: uid('txt'),
            x: 80,
            y: 120,
            width: 380,
            text: val,
            fontSize: app.textSize,
            fontFamily: app.textFont,
            color: app.textColor,
            bgColor: 'transparent',
            borderColor: 'transparent'
          });
        }
        app.renderPageDomOverlays(idx);
        app.scheduleSave();
        app.closePopover();
      };
    } else if (activeTab === 'diagram') {
      body.innerHTML = `
        <label class="form-label">Merkez Konu</label>
        <input type="text" id="mm-center" class="form-input" value="Hücre Bölünmesi" style="margin-bottom:8px;" />
        <label class="form-label">Alt Dallar (Virgülle Ayırın)</label>
        <input type="text" id="mm-branches" class="form-input" value="Profaz, Metafaz, Anafaz, Telofaz" />
        <button class="hig-btn-primary" id="btn-gen-mindmap" style="width:100%;">Otomatik Zihin Haritası Çiz</button>
      `;

      document.getElementById('btn-gen-mindmap').onclick = () => {
        if (!page) return;
        const center = document.getElementById('mm-center').value.trim() || 'Konu';
        const branches = document.getElementById('mm-branches').value.split(',').map((s) => s.trim()).filter(Boolean);
        const { shapes, texts } = buildMindMapOnPage(center, branches, 380, 340);
        app.pushUndoSnapshot(idx);
        page.shapes.push(...shapes);
        page.texts.push(...texts);
        app.redrawPageInk(idx);
        app.renderPageDomOverlays(idx);
        app.scheduleSave();
        app.closePopover();
        app.showToast('Zihin haritası oluşturuldu');
      };
    }
  };

  // ==================== 4. LIVE SPELLCHECK & AUTOCOMPLETE BAR ====================
  const acBar = document.getElementById('word-autocomplete-bar');
  document.addEventListener('keyup', (e) => {
    const target = e.target;
    if (!target.classList?.contains('canvas-text-item') && !target.classList?.contains('doc-block-edit')) {
      acBar?.classList.add('hidden');
      return;
    }
    const text = target.innerText || '';
    const lastWordMatch = text.match(/([a-zA-ZçğıöşüÇĞİÖŞÜ]{2,})$/);
    const typos = checkTextSpelling(text);
    const completions = lastWordMatch ? getWordCompletions(lastWordMatch[1]) : [];

    if (!typos.length && !completions.length) {
      acBar.classList.add('hidden');
      return;
    }

    acBar.classList.remove('hidden');
    acBar.innerHTML = `
      ${typos.map((t) => `<button class="ac-chip typo" data-fix-from="${app.escapeHtml(t.word)}" data-fix-to="${app.escapeHtml(t.suggestion)}">${app.escapeHtml(t.word)} → ${app.escapeHtml(t.suggestion)}</button>`).join('')}
      ${completions.map((w) => `<button class="ac-chip" data-complete-word="${w}">${w}</button>`).join('')}
    `;

    acBar.querySelectorAll('[data-fix-from]').forEach((b) => {
      b.onmousedown = (ev) => {
        ev.preventDefault();
        target.innerText = target.innerText.replace(b.dataset.fixFrom, b.dataset.fixTo);
        target.dispatchEvent(new Event('input'));
        acBar.classList.add('hidden');
      };
    });

    acBar.querySelectorAll('[data-complete-word]').forEach((b) => {
      b.onmousedown = (ev) => {
        ev.preventDefault();
        if (lastWordMatch) {
          target.innerText = target.innerText.slice(0, -lastWordMatch[1].length) + b.dataset.completeWord + ' ';
          target.dispatchEvent(new Event('input'));
          acBar.classList.add('hidden');
        }
      };
    });
  });

  // ==================== 5. SPLIT VIEW (YAN YANA ÇİFT BELGE / SAYFA) ====================
  const splitPane = document.getElementById('split-secondary-pane');
  const splitDocSel = document.getElementById('split-doc-select');
  const splitPageSel = document.getElementById('split-page-select');
  const splitBody = document.getElementById('split-pane-body');

  app.renderSplitSecondaryPane = async () => {
    if (!app.splitViewOpen) return;
    const docs = app.notebooks.filter((n) => !n.trashed && (!n.locked || app.isItemUnlocked?.(n.id)));
    if (!docs.length) return;

    const chosenId = splitDocSel.value && docs.some((d) => d.id === splitDocSel.value)
      ? splitDocSel.value
      : (app.activeNotebook?.id || docs[0].id);

    splitDocSel.innerHTML = docs.map((d) => `<option value="${d.id}" ${d.id === chosenId ? 'selected' : ''}>${app.escapeHtml(d.title)}</option>`).join('');
    const doc = docs.find((d) => d.id === chosenId) || docs[0];

    const chosenPageIdx = Math.min(doc.pages.length - 1, Math.max(0, Number(splitPageSel.value || 0)));
    splitPageSel.innerHTML = doc.pages.map((_, i) => `<option value="${i}" ${i === chosenPageIdx ? 'selected' : ''}>Sayfa ${i + 1}</option>`).join('');

    const { canvas } = await renderFullPageToCanvas(doc.pages[chosenPageIdx], 1.3);
    splitBody.innerHTML = `<img src="${canvas.toDataURL('image/jpeg', 0.88)}" alt="Yan Yana Sayfa" />`;
  };

  const refitAfterSplitToggle = () => {
    requestAnimationFrame(() => {
      if (!app.activeNotebook) return;
      app.clearAllZoomTiles?.();
      app.fitPageZoom();
      app.updateAllPageSizesOnZoom();
      app.scheduleCrispZoomRerender(35);
    });
  };

  document.getElementById('btn-split-view').addEventListener('click', (e) => {
    app.splitViewOpen = !app.splitViewOpen;
    e.currentTarget.classList.toggle('active', app.splitViewOpen);
    splitPane.classList.toggle('hidden', !app.splitViewOpen);
    if (app.splitViewOpen) app.renderSplitSecondaryPane();
    refitAfterSplitToggle();
  });

  document.getElementById('btn-close-split').addEventListener('click', () => {
    app.splitViewOpen = false;
    document.getElementById('btn-split-view').classList.remove('active');
    splitPane.classList.add('hidden');
    refitAfterSplitToggle();
  });

  splitDocSel.addEventListener('change', () => { splitPageSel.value = '0'; app.renderSplitSecondaryPane(); });
  splitPageSel.addEventListener('change', () => app.renderSplitSecondaryPane());

  // ==================== 6. WHITEBOARD & BLOCK-BASED TEXT DOCUMENTS ====================
  app.createWhiteboardDoc = async () => {
    const nb = {
      id: uid('wb'),
      docType: 'whiteboard',
      title: 'Sonsuz Beyaz Tahta',
      folderId: app.currentFolderId,
      coverId: 'ocean-leather',
      defaultTemplate: 'dotted',
      defaultPaperColor: 'white',
      defaultOrientation: 'whiteboard',
      scrollDirection: 'vertical',
      favorite: false,
      shared: false,
      trashed: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pages: [
        {
          id: uid('page'),
          template: 'dotted',
          paperColor: 'white',
          orientation: 'whiteboard',
          bookmarked: false,
          outlineTitle: 'Beyaz Tahta Tuvali',
          strokes: [],
          shapes: [],
          tapes: [],
          texts: [],
          images: []
        }
      ]
    };
    await db.put('notebooks', nb);
    await app.reloadLibraryData();
    app.openNotebook(nb.id);
  };

  app.createTextDocument = async () => {
    const nb = {
      id: uid('tdoc'),
      docType: 'textdoc',
      title: 'Metin Belgesi',
      folderId: app.currentFolderId,
      coverId: 'slate-pro',
      defaultTemplate: 'blank',
      defaultPaperColor: 'white',
      defaultOrientation: 'portrait',
      favorite: false,
      shared: false,
      trashed: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      blocks: [
        { id: uid('blk'), type: 'h1', text: 'Yeni Metin Belgesi' },
        { id: uid('blk'), type: 'p', text: 'Klavyeyle hızlı blok tabanlı notlar alın, madde listeleri ekleyin veya üstteki AI butonlarıyla metni özetleyin.' },
        { id: uid('blk'), type: 'todo', text: 'İlk çalışma görevini tamamla', checked: false }
      ],
      pages: [
        {
          id: uid('page'),
          template: 'blank',
          paperColor: 'white',
          orientation: 'portrait',
          strokes: [],
          shapes: [],
          tapes: [],
          texts: [],
          images: []
        }
      ]
    };
    await db.put('notebooks', nb);
    await app.reloadLibraryData();
    app.openNotebook(nb.id);
  };

  app.renderTextDocumentMode = () => {
    const surface = document.getElementById('text-doc-surface');
    const nb = app.activeNotebook;
    const isTextDoc = nb?.docType === 'textdoc';

    surface.classList.toggle('hidden', !isTextDoc);
    app.pagesStack.classList.toggle('hidden', isTextDoc);
    app.pullZone.classList.toggle('hidden', isTextDoc);
    if (!isTextDoc) return;

    nb.blocks = nb.blocks || [{ id: uid('blk'), type: 'h1', text: nb.title }];

    surface.innerHTML = `
      <div class="text-doc-toolbar">
        <button class="tb-mini-pill" data-add-blk="h1">＋ Başlık 1</button>
        <button class="tb-mini-pill" data-add-blk="h2">＋ Alt Başlık</button>
        <button class="tb-mini-pill" data-add-blk="p">＋ Paragraf</button>
        <button class="tb-mini-pill" data-add-blk="bullet">• Liste</button>
        <button class="tb-mini-pill" data-add-blk="todo">☑ Görev</button>
        <button class="tb-mini-pill" data-add-blk="quote">❝ Alıntı</button>
        <button class="tb-mini-pill active" id="tdoc-ai-sum">✨ AI Özet Ekle</button>
      </div>
      <div id="tdoc-blocks-list"></div>
    `;

    const listEl = document.getElementById('tdoc-blocks-list');
    nb.blocks.forEach((blk, bIdx) => {
      const row = document.createElement('div');
      row.className = 'doc-block-row';

      if (blk.type === 'bullet') {
        const dot = document.createElement('span');
        dot.textContent = '•';
        dot.style.fontWeight = '700';
        dot.style.paddingTop = '4px';
        row.appendChild(dot);
      } else if (blk.type === 'todo') {
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = !!blk.checked;
        chk.style.marginTop = '7px';
        chk.onchange = () => { blk.checked = chk.checked; app.scheduleSave(); };
        row.appendChild(chk);
      }

      const edit = document.createElement('div');
      edit.contentEditable = 'true';
      edit.className = `doc-block-edit ${blk.type === 'h1' ? 'doc-block-h1' : ''} ${blk.type === 'h2' ? 'doc-block-h2' : ''} ${blk.type === 'quote' ? 'doc-block-quote' : ''}`;
      edit.textContent = blk.text || '';
      edit.oninput = () => {
        blk.text = edit.innerText;
        app.scheduleSave();
      };
      edit.onkeydown = (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          nb.blocks.splice(bIdx + 1, 0, { id: uid('blk'), type: blk.type === 'todo' || blk.type === 'bullet' ? blk.type : 'p', text: '' });
          app.scheduleSave();
          app.renderTextDocumentMode();
          setTimeout(() => {
            const edits = listEl.querySelectorAll('.doc-block-edit');
            edits[bIdx + 1]?.focus();
          }, 15);
        }
      };

      const del = document.createElement('button');
      del.className = 'tb-mini-pill';
      del.style.opacity = '0.45';
      del.textContent = '✕';
      del.onclick = () => {
        if (nb.blocks.length <= 1) return;
        nb.blocks.splice(bIdx, 1);
        app.scheduleSave();
        app.renderTextDocumentMode();
      };

      row.append(edit, del);
      listEl.appendChild(row);
    });

    surface.querySelectorAll('[data-add-blk]').forEach((b) => {
      b.onclick = () => {
        nb.blocks.push({ id: uid('blk'), type: b.dataset.addBlk, text: 'Yeni blok...' });
        app.scheduleSave();
        app.renderTextDocumentMode();
      };
    });

    document.getElementById('tdoc-ai-sum').onclick = () => {
      const full = nb.blocks.map((b) => b.text).join('. ');
      const sum = transformTextWithAI(full, 'summarize');
      nb.blocks.push({ id: uid('blk'), type: 'quote', text: sum });
      app.scheduleSave();
      app.renderTextDocumentMode();
    };
  };

  // ==================== 7. CALENDAR & FLASHCARDS STUDY VIEWS ====================
  const calNowInit = new Date();
  app.calYear = calNowInit.getFullYear();
  app.calMonth = calNowInit.getMonth();

  app.isCalendarPlanner = (nb) => !!(
    nb &&
    (nb.docType === 'daily-planner' ||
      nb.plannerDateKey ||
      /^Günlük Plan\s*[—-]\s*\d{2}\.\d{2}\.\d{4}$/.test(nb.title || ''))
  );

  app.getPlannerDateKey = (nb) => {
    if (!nb) return null;
    if (nb.plannerDateKey) return nb.plannerDateKey;
    const m = (nb.title || '').match(/^Günlük Plan\s*[—-]\s*(\d{2})\.(\d{2})\.(\d{4})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  };

  app.hasPlannerContent = (nb) => !!(
    nb?.pages?.some((p) =>
      (p.strokes?.length || 0) > 0 ||
      (p.texts?.length || 0) > 0 ||
      (p.shapes?.length || 0) > 0 ||
      (p.tables?.length || 0) > 0 ||
      (p.images?.length || 0) > 0 ||
      (p.tapes?.length || 0) > 0
    )
  );

  app.renderCalendarView = () => {
    const today = new Date();
    const year = app.calYear ?? today.getFullYear();
    const month = app.calMonth ?? today.getMonth();
    const firstDay = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthTitle = new Date(year, month, 1).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
    const isCurrentMonth = year === today.getFullYear() && month === today.getMonth();

    const wrap = document.createElement('div');
    wrap.style.gridColumn = '1 / -1';
    wrap.innerHTML = `
      <div class="cal-nav-bar">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <h2 style="margin:0;font-size:19px;text-transform:capitalize;">📅 ${monthTitle}</h2>
          <div style="display:flex;gap:4px;align-items:center;">
            <button class="tb-mini-pill" id="cal-prev-month" title="Önceki Ay">◀</button>
            <button class="tb-mini-pill" id="cal-go-today">Bugün</button>
            <button class="tb-mini-pill" id="cal-next-month" title="Sonraki Ay">▶</button>
          </div>
        </div>
        <button class="hig-btn-primary" id="cal-new-daily">＋ Bugünün Planını Aç</button>
      </div>
      <div class="calendar-month-grid" id="cal-grid"></div>
    `;
    app.libGrid.appendChild(wrap);

    const grid = wrap.querySelector('#cal-grid');
    ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'].forEach((d) => {
      const h = document.createElement('div');
      h.style.fontWeight = '600';
      h.style.fontSize = '12px';
      h.style.color = 'var(--hig-text-secondary)';
      h.style.textAlign = 'center';
      h.textContent = d;
      grid.appendChild(h);
    });

    for (let e = 0; e < firstDay; e++) {
      grid.appendChild(document.createElement('div'));
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const cell = document.createElement('div');
      const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const plannerNb = app.notebooks.find((n) => !n.trashed && app.getPlannerDateKey(n) === dateKey);
      const hasPlan = app.hasPlannerContent(plannerNb);
      const isToday = isCurrentMonth && d === today.getDate();

      cell.className = `cal-day-cell ${isToday ? 'today' : ''} ${hasPlan ? 'has-plan' : ''}`;

      let snippetHtml = `<span style="font-size:11px;color:var(--hig-text-secondary);opacity:0.75;">Planla</span>`;
      if (hasPlan) {
        const firstTxt = plannerNb.pages.flatMap((p) => p.texts || []).find((t) => (t.text || '').trim())?.text?.trim();
        const badgeLabel = firstTxt ? `📝 ${firstTxt.slice(0, 26)}` : '✏️ Plan Kayıtlı';
        snippetHtml = `
          <span style="font-size:11px;background:var(--hig-blue-tint);color:var(--hig-blue);padding:3px 6px;border-radius:5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            ${app.escapeHtml(badgeLabel)}
          </span>
        `;
      }

      cell.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:13.5px;">${d}</strong>
          ${hasPlan ? `<span style="width:7px;height:7px;border-radius:50%;background:var(--hig-blue);"></span>` : ''}
        </div>
        ${snippetHtml}
      `;

      cell.onclick = () => app.openOrCreateDailyPlanner(year, month, d);
      grid.appendChild(cell);
    }

    wrap.querySelector('#cal-prev-month').onclick = () => {
      app.calMonth--;
      if (app.calMonth < 0) { app.calMonth = 11; app.calYear--; }
      app.renderLibrary();
    };
    wrap.querySelector('#cal-next-month').onclick = () => {
      app.calMonth++;
      if (app.calMonth > 11) { app.calMonth = 0; app.calYear++; }
      app.renderLibrary();
    };
    wrap.querySelector('#cal-go-today').onclick = () => {
      const now = new Date();
      app.calYear = now.getFullYear();
      app.calMonth = now.getMonth();
      app.renderLibrary();
    };
    wrap.querySelector('#cal-new-daily').onclick = () => {
      const now = new Date();
      app.openOrCreateDailyPlanner(now.getFullYear(), now.getMonth(), now.getDate());
    };
  };

  app.openOrCreateDailyPlanner = async (year, month, day) => {
    const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const existing = app.notebooks.find((n) => !n.trashed && app.getPlannerDateKey(n) === dateKey);
    if (existing) {
      app.openNotebook(existing.id);
      return;
    }

    const dateLabel = `${String(day).padStart(2, '0')}.${String(month + 1).padStart(2, '0')}.${year}`;
    const nb = {
      id: uid('plan'),
      docType: 'daily-planner',
      plannerDateKey: dateKey,
      title: `Günlük Plan — ${dateLabel}`,
      folderId: null,
      coverId: 'botanical-sage',
      defaultTemplate: 'planner',
      defaultPaperColor: 'white',
      defaultOrientation: 'portrait',
      favorite: false,
      shared: false,
      trashed: false,
      createdAt: new Date(year, month, day, 12, 0).getTime(),
      updatedAt: new Date(year, month, day, 12, 0).getTime(),
      pages: [
        {
          id: uid('page'),
          template: 'planner',
          paperColor: 'white',
          orientation: 'portrait',
          strokes: [],
          shapes: [],
          tapes: [],
          texts: [],
          tables: [],
          images: []
        }
      ]
    };
    await db.put('notebooks', nb);
    await app.reloadLibraryData();
    app.openNotebook(nb.id);
  };

  // Flashcards Library & Study Modal
  app.renderFlashcardsLibraryView = async () => {
    app.flashcardSets = await db.getAll('flashcardSets');
    const newCard = document.createElement('div');
    newCard.className = 'new-item-card';
    newCard.innerHTML = `<div class="new-item-plus-icon">＋</div><div class="new-item-label">Yeni Kart Seti</div>`;
    newCard.onclick = async () => {
      const title = prompt('Çalışma Kartı Seti Adı:', 'Sınav Kartları');
      if (!title) return;
      const fc = {
        id: uid('fc'),
        title: title.trim(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        cards: [{ id: uid('card'), frontText: 'Örnek Soru', backText: 'Örnek Cevap', box: 1 }]
      };
      await db.put('flashcardSets', fc);
      app.flashcardSets.push(fc);
      app.renderLibrary();
      app.openFlashcardsModal(fc);
    };
    app.libGrid.appendChild(newCard);

    for (const fc of app.flashcardSets) {
      const el = document.createElement('div');
      el.className = 'doc-card';
      el.innerHTML = `
        <div class="notebook-cover-3d" style="background:linear-gradient(145deg,#5856D6,#007AFF);border-radius:12px;">
          <div class="notebook-label-plate" style="margin-left:14px;">🗂 ${app.escapeHtml(fc.title)}</div>
        </div>
        <div class="doc-meta">
          <div class="doc-title-btn"><span class="doc-title-text">${app.escapeHtml(fc.title)}</span></div>
          <div class="doc-sub-row"><span>${fc.cards?.length || 0} kart</span></div>
        </div>
      `;
      el.onclick = () => app.openFlashcardsModal(fc);
      app.libGrid.appendChild(el);
    }
  };

  app.openFlashcardsModal = (fc) => {
    app.activeFlashcardSet = fc;
    app.fcIndex = 0;
    app.fcFlipped = false;
    document.getElementById('fc-modal-title').textContent = fc.title;
    document.getElementById('flashcards-modal').classList.remove('hidden');

    document.getElementById('btn-fc-shuffle').onclick = () => {
      fc.cards.sort(() => Math.random() - 0.5);
      app.fcIndex = 0;
      app.fcFlipped = false;
      app.renderFlashcardStudyCard();
      app.showToast('Kartlar karıştırıldı');
    };

    document.getElementById('btn-fc-add-card').onclick = async () => {
      const front = prompt('Kart Ön Yüzü (Soru):');
      if (!front) return;
      const back = prompt('Kart Arka Yüzü (Cevap):') || '';
      fc.cards.push({ id: uid('card'), frontText: front.trim(), backText: back.trim(), box: 1 });
      await db.put('flashcardSets', fc);
      app.fcIndex = fc.cards.length - 1;
      app.fcFlipped = false;
      app.renderFlashcardStudyCard();
    };

    app.renderFlashcardStudyCard();
  };

  app.renderFlashcardStudyCard = () => {
    const body = document.getElementById('fc-modal-body');
    const fc = app.activeFlashcardSet;
    if (!fc?.cards?.length) {
      body.innerHTML = `<p style="text-align:center;color:var(--hig-text-secondary);">Kart eklemek için "+ Kart Ekle" butonunu kullanın.</p>`;
      return;
    }
    const card = fc.cards[app.fcIndex % fc.cards.length];
    body.innerHTML = `
      <div style="text-align:center;font-size:13px;color:var(--hig-text-secondary);">
        Kart ${app.fcIndex + 1} / ${fc.cards.length} • Seviye Kutusu: ${card.box || 1} (Çevirmek için karta dokunun)
      </div>
      <div class="study-card-stage" id="fc-stage-flip">
        <div class="study-card-inner">
          <div style="font-size:11px;font-weight:700;color:var(--hig-blue);margin-bottom:10px;">${app.fcFlipped ? 'CEVAP' : 'SORU'}</div>
          <div style="font-size:19px;font-weight:600;">${app.escapeHtml(app.fcFlipped ? card.backText : card.frontText)}</div>
        </div>
      </div>
      <div class="rating-row">
        <button class="hig-btn-secondary" data-fc-rate="1" style="color:var(--hig-red);">Tekrar</button>
        <button class="hig-btn-secondary" data-fc-rate="2">Zor</button>
        <button class="hig-btn-primary" data-fc-rate="3">İyi</button>
        <button class="hig-btn-primary" data-fc-rate="4">Kolay</button>
      </div>
    `;
    document.getElementById('fc-stage-flip').onclick = () => {
      app.fcFlipped = !app.fcFlipped;
      app.renderFlashcardStudyCard();
    };
    body.querySelectorAll('[data-fc-rate]').forEach((b) => {
      b.onclick = async () => {
        const r = Number(b.dataset.fcRate);
        card.box = r === 1 ? 1 : Math.min(5, (card.box || 1) + 1);
        await db.put('flashcardSets', fc);
        app.fcIndex = (app.fcIndex + 1) % fc.cards.length;
        app.fcFlipped = false;
        app.renderFlashcardStudyCard();
      };
    });
  };

  // ==================== 8. LASSO RESTYLE & VERTICAL PAGE SPACE (ARALIK AÇ) ====================
  app.handleExtraLassoActions = (act, anchorBtn) => {
    const idx = app.selectionPageIndex;
    const page = app.getPage(idx);
    if (!page || !app.selection) return false;

    if (act === 'restyle') {
      app.pushUndoSnapshot(idx, true);
      const selectedList = page.strokes.filter((s) => app.selection.strokes.has(s.id));
      const dim = getPageDimensions(page.orientation);
      const restyled = restyleHandwritingStrokes(selectedList, {
        strength: app.neatStrength || 'balanced',
        alignToLines: app.neatLineAlign !== false,
        template: page.template,
        pageHeight: dim.height
      });
      const mapById = new Map(restyled.map((s) => [s.id, s]));
      page.strokes = page.strokes.map((s) => mapById.get(s.id) || s);
      app.redrawPageInk(idx);
      app.scheduleSave();
      app.showToast('✨ El yazısı güzelleştirildi');
      return true;
    }

    if (act === 'space') {
      const splitY = app.selection.bounds.y;
      app.openAnchoredPopover(
        anchorBtn,
        `
          <div class="popover-title">Dikey Aralık Aç / Daralt</div>
          <div style="display:flex;gap:8px;">
            <button class="hig-btn-secondary" id="sp-shrink" style="flex:1;font-size:13px;">↑ 80px Daralt</button>
            <button class="hig-btn-primary" id="sp-expand" style="flex:1;font-size:13px;">↓ 100px Boşluk Aç</button>
          </div>
        `,
        265
      );
      const shiftBelow = (dy) => {
        app.pushUndoSnapshot(idx, true);
        for (const s of page.strokes) {
          if (s.points.every((p) => p.y >= splitY)) s.points.forEach((p) => { p.y += dy; });
        }
        for (const sh of page.shapes) {
          const topY = sh.kind === 'line' || sh.kind === 'arrow' ? Math.min(sh.y1, sh.y2) : sh.y;
          if (topY >= splitY) {
            if (sh.kind === 'line' || sh.kind === 'arrow') { sh.y1 += dy; sh.y2 += dy; }
            else { sh.y += dy; sh.vertices?.forEach((v) => { v.y += dy; }); }
          }
        }
        for (const t of page.texts) if (t.y >= splitY) t.y += dy;
        for (const tb of (page.tables || [])) if (tb.y >= splitY) tb.y += dy;
        for (const im of page.images) if (im.y >= splitY) im.y += dy;
        app.clearSelection();
        app.redrawPageInk(idx);
        app.renderPageDomOverlays(idx);
        app.scheduleSave();
        app.closePopover();
      };
      document.getElementById('sp-shrink').onclick = () => shiftBelow(-80);
      document.getElementById('sp-expand').onclick = () => shiftBelow(100);
      return true;
    }

    return false;
  };

  // ==================== 9. CUSTOM TEMPLATE IMPORT ====================
  document.getElementById('hidden-custom-tpl-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const idx = app.currentPageIndex;
      const page = app.getPage(idx);
      if (!page) return;
      page.customTemplateDataUrl = reader.result;
      await app.renderSinglePageFull(idx);
      app.scheduleSave();
      app.showToast('Özel kağıt şablonu uygulandı');
    };
    reader.readAsDataURL(file);
  });

  // ==================== 10. KEYBOARD SHORTCUTS (ACCESSIBILITY) ====================
  document.addEventListener('keydown', (e) => {
    if (app.editorView.classList.contains('hidden')) return;
    const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      if (!inInput) {
        e.preventDefault();
        if (e.shiftKey) app.redo();
        else app.undo();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !inInput) {
      e.preventDefault();
      app.redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      app.openInDocumentSearchPopover(document.getElementById('btn-doc-search'));
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
      e.preventDefault();
      app.applyFocalZoom(app.zoomLevel * 1.25, undefined, undefined, false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '-') {
      e.preventDefault();
      app.applyFocalZoom(app.zoomLevel / 1.25, undefined, undefined, false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '0') {
      e.preventDefault();
      app.clearAllZoomTiles?.();
      app.fitPageZoom();
      app.updateAllPageSizesOnZoom();
      app.viewport.scrollLeft = 0;
      app.scheduleCrispZoomRerender(25);
      return;
    }
    if (e.key === 'Escape') {
      app.closePopover();
      app.clearSelection();
      if (app.readOnly) app.setReadingFocusMode(false);
      return;
    }
    if (inInput) return;

    const k = e.key.toLowerCase();
    if (k === 'p') app.selectToolProgrammatically('pen');
    else if (k === 'e') app.selectToolProgrammatically('eraser');
    else if (k === 'h') app.selectToolProgrammatically('highlighter');
    else if (k === 's') app.selectToolProgrammatically('shape');
    else if (k === 'l') app.selectToolProgrammatically('lasso');
    else if (k === 't') app.selectToolProgrammatically('text');
    else if (k === 'r') document.getElementById('btn-ruler-toggle').click();
  });
}
