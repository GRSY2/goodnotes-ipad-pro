// Goodnotes 6 (iPadOS) Full Application Controller — Apple HIG 4-Layer Architecture
import { db } from './db.js';
import {
  NOTEBOOK_COVERS,
  PAPER_TEMPLATES,
  BUILTIN_STICKERS,
  FOLDER_COLORS,
  FOLDER_ICONS,
  normalizeTemplateId,
  getPageDimensions,
  renderPaperTemplate
} from './templates.js';
import {
  uid,
  drawStroke,
  drawShape,
  drawTape,
  hitTestTape,
  recognizeShape,
  detectScribbleGesture,
  applyScribbleErase,
  pointInPolygon,
  getSelectionBounds,
  splitStrokeByCircle,
  hitTestShape,
  smoothPoint,
  snapPointToRuler
} from './ink-engine.js';
import {
  importPdfFileToPages,
  renderFullPageToCanvas,
  exportNotebookToPdfBlob
} from './pdf-service.js';
import { AudioNoteRecorder, formatDuration } from './audio-recorder.js';
import { beautifySingleStroke, beautifyWordCluster } from './ai-math-engine.js';
import { installWorkspaceExtras } from './workspace-extras.js';
import { ICloudBackupService } from './icloud-backup.js';
import { installProFeatures } from './pro-features.js';
import { importGoodnotesOrArchiveFiles, setupIncomingFileBridge } from './goodnotes-importer.js';

const DOC_TAG_PRESETS = [
  { name: 'Vize', color: '#007AFF' },
  { name: 'Final', color: '#FF3B30' },
  { name: 'Önemli', color: '#FF9500' },
  { name: 'Ödev', color: '#34C759' },
  { name: 'Proje', color: '#AF52DE' },
  { name: 'Özet', color: '#0D9488' }
];

const PALETTE_SWATCHES = [
  '#000000', '#1E3A8A', '#007AFF', '#0EA5E9', '#0D9488', '#34C759',
  '#FF3B30', '#FF9500', '#FFCC00', '#AF52DE', '#FF2D55', '#5856D6',
  '#FACC15', '#4ADE80', '#38BDF8', '#F472B6', '#8E8E93', '#636366'
];

const TAPE_STYLES = [
  { id: 'orange-stripes', color: '#FF9500', pattern: 'stripes', label: 'Turuncu Şerit' },
  { id: 'blue-dots', color: '#007AFF', pattern: 'dots', label: 'Mavi Noktalı' },
  { id: 'green-solid', color: '#34C759', pattern: 'solid', label: 'Yeşil Düz' },
  { id: 'purple-grid', color: '#AF52DE', pattern: 'grid', label: 'Mor Izgara' }
];

const MARKETPLACE_PACKS = [
  {
    id: 'mp-anatomy',
    title: 'Akademik Ders Etiketleri',
    subtitle: 'Sınav, Özet ve Formül Çıkartmaları (4 Öğe)',
    badge: 'Ücretsiz',
    stickers: [
      { emoji: '🧬', text: 'TANIM', bg: '#E0F2FE', border: '#0284C7', color: '#0369A1' },
      { emoji: '⚡', text: 'KRİTİK', bg: '#FEF3C7', border: '#D97706', color: '#92400E' },
      { emoji: '📌', text: 'EZBERLE', bg: '#FCE7F3', border: '#DB2777', color: '#9D174D' },
      { emoji: '🎯', text: 'HEDEF', bg: '#DCFCE7', border: '#16A34A', color: '#166534' }
    ]
  },
  {
    id: 'mp-minimal',
    title: 'Minimalist Planlama Rozetleri',
    subtitle: 'Günlük & Haftalık Takip Etiketleri (4 Öğe)',
    badge: 'Ücretsiz',
    stickers: [
      { emoji: '☀️', text: 'SABAH', bg: '#FEF9C3', border: '#CA8A04', color: '#854D0E' },
      { emoji: '🌙', text: 'AKŞAM', bg: '#EDE9FE', border: '#7C3AED', color: '#5B21B6' },
      { emoji: '📚', text: 'OKUMA', bg: '#DBEAFE', border: '#2563EB', color: '#1E40AF' },
      { emoji: '🏆', text: 'BİTTİ', bg: '#D1FAE5', border: '#059669', color: '#065F46' }
    ]
  }
];

const PULL_THRESHOLD_PX = 115;

class GoodNotesApp {
  constructor() {
    // 1. Library state
    this.activeNav = 'documents'; // documents | search | shared | favorites | marketplace | trash
    this.currentFolderId = null;
    this.sortBy = 'date'; // date | name | type
    this.sortAsc = false;
    this.listViewMode = false;
    this.multiSelectMode = false;
    this.selectedDocIds = new Set();
    this.searchQuery = '';

    this.folders = [];
    this.notebooks = [];
    this.customElements = [];
    this.installedPacks = new Set();
    this.activeTagFilter = null;
    this.cardThumbCache = new Map();
    this.thumbQueue = [];
    this.thumbWorkerRunning = false;
    this.hydrationRaf = null;
    try {
      this.nightPaperMode = localStorage.getItem('grsy_night_paper_v1') === '1';
      this.darkUi = localStorage.getItem('grsy_dark_ui_v1') !== '0';
    } catch {
      this.nightPaperMode = false;
      this.darkUi = true;
    }

    // New Notebook modal picker state
    this.newNbCover = NOTEBOOK_COVERS[0].id;
    this.newNbTemplate = 'squared';
    this.newNbOrientation = 'portrait';

    // 2. Editor Multi-Tab & Vertical Multi-Page state
    this.openTabs = [];
    this.activeNotebook = null;
    this.currentPageIndex = 0;
    this.pageViews = [];
    this.hydratedPageViews = new Set();
    this.zoomLevel = 1.0;
    this.zoomScaleInk = localStorage.getItem('grsy_zoom_scale_ink_v1') === '1'; // Default OFF: fixed paper-scale thickness when zoomed (Goodnotes behavior)
    this.crispZoomTimer = null;
    this.zoomSpringRaf = null;
    this.pinchState = null;
    this.readOnly = false; // Full-screen Reading / Focus Mode

    // 3. Tool & Stylus state
    this.activeTool = 'pen'; // pen | eraser | highlighter | shape | lasso | tape | text | laser
    this.previousTool = 'pen';
    this.penType = 'fountain'; // fountain | ball | brush | pencil
    this.penLineStyle = 'solid'; // solid | dashed | dotted
    this.penTipSharpness = Number(localStorage.getItem('grsy_pen_sharpness_v1') ?? 0.5);
    this.penPressureSensitivity = Number(localStorage.getItem('grsy_pen_pressure_v1') ?? 0.5);
    this.penTipFlatness = Number(localStorage.getItem('grsy_pen_flatness_v1') ?? 0);
    this.penStabilization = Number(localStorage.getItem('grsy_pen_stab_v1') ?? 0);
    this.neatHandwriting = localStorage.getItem('grsy_neat_handwriting_v1') === '1';
    this.neatStrength = localStorage.getItem('grsy_neat_strength_v1') || 'balanced';
    this.neatLineAlign = localStorage.getItem('grsy_neat_line_align_v1') !== '0';
    this.neatWordQueue = { pageIndex: -1, strokeIds: [], bounds: null, lastAt: 0 };
    this.neatWordTimer = null;
    this.unlockedIds = new Set();
    this.scribbleToErase = localStorage.getItem('grsy_scribble_erase_v1') === '1';
    this.holdToShape = true;

    this.eraserType = 'precision'; // precision | standard | stroke
    this.eraseHighlighterOnly = false;
    this.eraserSizes = [10, 20, 36];
    this.activeEraserSizeIdx = 1;

    this.straightHighlighter = false;
    this.shapeFill = false;
    this.shapeArrow = false;
    this.laserMode = 'trail'; // trail | dot

    // Study Tape state
    this.activeTapeStyleIdx = 0;
    this.tapeSizes = [18, 28, 40];
    this.activeTapeSizeIdx = 1;
    this.straightTape = true;

    // Text Tool contextual properties
    this.textFont = '-apple-system, "SF Pro Text", sans-serif';
    this.textSize = 17;
    this.textAlign = 'left';
    this.textColor = '#000000';
    this.focusedTextModel = null;
    this.focusedTextPageIdx = null;

    // Quick color & stroke width slots (Pen & Highlighter) — persisted cleanly in localStorage
    let savedSlots = null;
    try { savedSlots = JSON.parse(localStorage.getItem('grsy_pen_slots_v1') || 'null'); } catch {}
    this.penColors = Array.isArray(savedSlots?.penColors) && savedSlots.penColors.length === 3 ? savedSlots.penColors : ['#000000', '#007AFF', '#FF3B30'];
    this.activePenColorIdx = 0;
    this.hlColors = Array.isArray(savedSlots?.hlColors) && savedSlots.hlColors.length === 3 ? savedSlots.hlColors : ['#FACC15', '#4ADE80', '#F472B6'];
    this.activeHlColorIdx = 0;

    this.penSizes = Array.isArray(savedSlots?.penSizes) && savedSlots.penSizes.length === 3 ? savedSlots.penSizes : [1.7, 3.0, 5.4];
    this.activePenSizeIdx = 0;
    this.hlSizes = Array.isArray(savedSlots?.hlSizes) && savedSlots.hlSizes.length === 3 ? savedSlots.hlSizes : [14, 22, 32];
    this.activeHlSizeIdx = 1;
    this.eraserDidSnapshot = false;

    // Undo / Redo stacks keyed by page.id
    this.undoStacks = new Map();
    this.redoStacks = new Map();

    // Active drawing / pointer tracking
    this.isDrawing = false;
    this.drawingPageIndex = 0;
    this.activePointerId = null;
    this.activePointerType = null;
    this.lastPenEventAt = -Infinity;
    this.pointerDownPos = null;
    this.currentStroke = null;
    this.currentTape = null;
    this.holdTimer = null;
    this.lastMovePt = null;
    this.pdfBgCache = new Map();
    this.pdfSearchCache = new WeakMap();

    // Touch pan / pinch / 2-3 finger tap Undo-Redo
    this.touchPointers = new Map();
    this.gestureStartDist = 0;
    this.gestureStartZoom = 1;
    this.gestureMaxFingers = 0;
    this.gestureMoved = false;
    this.gestureStartTime = 0;

    // Pull-beyond-bottom to create new page + Scroll pill auto-hide
    this.pullDistance = 0;
    this.pullCooldownUntil = 0;
    this.wheelDecayTimer = null;
    this.scrollPillTimer = null;

    // Lasso & Clipboard state
    this.lassoPoints = [];
    this.selection = null;
    this.selectionPageIndex = 0;
    this.lassoDragMode = null;
    this.lassoDragStart = null;
    this.lassoClipboard = null;

    // Laser trails
    this.laserTrails = [];
    this.laserDot = null;
    this.laserPageIndex = 0;
    this.laserAnimFrame = null;

    // Zoom Window
    this.zoomWindowOpen = false;
    this.zoomBox = { x: 48, y: 120, w: 320, h: 90 };
    this.zoomAutoArmed = false;
    this.isZoomDrawing = false;

    // Synced Audio Recorder & iCloud Drive Backup Service
    this.audioRecorder = new AudioNoteRecorder(db);
    this.icloudBackup = new ICloudBackupService(db);
    this.playbackHighlightMs = null;

    this.dirtyNotebookSave = false;
    this.saveDebounce = null;
    this.notebookWrite = Promise.resolve();
    this.notebookOpenRequest = 0;
  }

  async init() {
    await db.init();
    await this.reloadLibraryData();
    this.cacheDom();
    installWorkspaceExtras(this);
    installProFeatures(this);
    this.bindLibraryEvents();
    this.bindEditorEvents();
    this.bindViewportScrollAndPull();
    this.bindZoomWindowEvents();
    this.bindAudioEvents();
    this.renderNewNotebookPickers();
    this.renderContextualRightGroup();
    this.setDarkUi(this.darkUi, false);
    this.setNightPaperMode(this.nightPaperMode, false);
    this.syncDomOverlayInteractivity();
    this.renderLibrary();
    setupIncomingFileBridge(this);
    window.addEventListener('grsy-pencil-tap', ({ detail }) => {
      if (!this.activeNotebook || this.editorView.classList.contains('hidden') || this.readOnly || this.isDrawing || this.isZoomDrawing) return;
      if (detail === 'previous') this.selectToolProgrammatically(this.previousTool);
      if (detail === 'eraser') this.selectToolProgrammatically(this.activeTool === 'eraser' ? this.previousTool : 'eraser');
      if (detail === 'palette') {
        const anchor = document.querySelector('.tb-tool-btn.active[data-tool]');
        if (anchor && ['pen', 'highlighter'].includes(this.activeTool)) {
          const highlighter = this.activeTool === 'highlighter';
          this.openColorPalettePopover(anchor, highlighter ? this.activeHlColorIdx : this.activePenColorIdx, highlighter);
        }
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && this.dirtyNotebookSave) {
        this.saveActiveNotebook().catch(() => {});
      }
    });
    window.addEventListener('pagehide', () => {
      if (this.dirtyNotebookSave) this.saveActiveNotebook().catch(() => {});
    });
  }

  async reloadLibraryData() {
    const data = await db.readBackupStores(['folders', 'notebooks', 'elements']);
    this.folders = data.folders;
    this.notebooks = data.notebooks;
    this.customElements = data.elements;
  }

  cacheDom() {
    this.libView = document.getElementById('library-view');
    this.libSidebar = document.getElementById('lib-sidebar');
    this.libTitleEl = document.getElementById('lib-current-title');
    this.folderUpBtn = document.getElementById('btn-folder-up');
    this.libSortBar = document.getElementById('lib-sort-bar');
    this.libSearchPanel = document.getElementById('lib-search-panel');
    this.libGrid = document.getElementById('library-grid');
    this.multiSelectBar = document.getElementById('multi-select-bar');
    this.emptyTrashBtn = document.getElementById('btn-empty-trash');
    this.libTagBar = document.getElementById('lib-tag-bar');
    this.nightPaperBtn = document.getElementById('btn-night-paper');

    this.editorView = document.getElementById('editor-view');
    this.editorChrome = document.getElementById('editor-chrome');
    this.exitFocusBtn = document.getElementById('btn-exit-focus-mode');
    this.tabsBar = document.getElementById('tabs-bar');
    this.tbRight = document.getElementById('tb-contextual-right');
    this.navBookmarkBtn = document.getElementById('btn-nav-bookmark');
    this.navBookmarkIcon = document.getElementById('icon-nav-bookmark');

    this.viewport = document.getElementById('canvas-viewport');
    this.scrollPagePill = document.getElementById('scroll-page-pill');
    this.pagesStack = document.getElementById('pages-stack');
    this.pullZone = document.getElementById('pull-new-page-zone');
    this.pullLabel = document.getElementById('pull-new-page-label');
    this.pullFill = document.getElementById('pull-progress-fill');
    this.pullGhost = document.getElementById('pull-ghost-page');

    this.lassoPill = document.getElementById('lasso-action-pill');
    this.zoomTargetBox = document.getElementById('zoom-target-box');
    this.zoomDock = document.getElementById('zoom-window-dock');
    this.zoomCanvas = document.getElementById('zoom-canvas');
    this.audioStatusBar = document.getElementById('audio-status-bar');

    this.popover = document.getElementById('tool-popover');
    this.popoverArrow = document.getElementById('popover-arrow');
    this.popoverContent = document.getElementById('popover-content');
  }

  showToast(msg) {
    const t = document.getElementById('gn-toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
  }

  // ==================== ANCHORED ARROW POP-OVER ENGINE (Apple HIG) ====================
  openAnchoredPopover(anchorEl, html, widthPx = 270) {
    this.popoverContent.innerHTML = html;
    this.popover.style.width = `${widthPx}px`;
    this.popover.classList.remove('hidden');

    if (!anchorEl) {
      this.popover.style.left = `${Math.max(12, (window.innerWidth - widthPx) / 2)}px`;
      this.popover.style.top = '96px';
      this.popoverArrow.style.left = '50%';
      return;
    }

    const rect = anchorEl.getBoundingClientRect();
    const anchorCenterX = rect.left + rect.width / 2;
    const popW = this.popover.offsetWidth || widthPx;
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, anchorCenterX - popW / 2));
    const top = Math.min(window.innerHeight - 280, rect.bottom + 10);

    this.popover.style.left = `${Math.round(left)}px`;
    this.popover.style.top = `${Math.round(top)}px`;

    const arrowX = Math.max(18, Math.min(popW - 18, anchorCenterX - left));
    this.popoverArrow.style.left = `${Math.round(arrowX)}px`;
  }

  closePopover() {
    this.popover.classList.add('hidden');
  }

  // ==================== 1. LIBRARY VIEW (GOODNOTES 6) ====================
  bindLibraryEvents() {
    // Sidebar collapse toggle
    document.getElementById('btn-sidebar-toggle').addEventListener('click', () => {
      this.libSidebar.classList.toggle('collapsed');
    });

    // 5 Main Sidebar Navigation Items
    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.closePopover();
        document.querySelectorAll('.nav-item[data-nav]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.activeNav = btn.dataset.nav;
        this.activeTagFilter = null;
        if (this.activeNav !== 'documents') this.currentFolderId = null;
        this.exitMultiSelect();
        this.renderLibrary();
      });
    });

    // Subfolder `<` Back Button
    this.folderUpBtn.addEventListener('click', () => {
      if (this.activeNav === 'trash') {
        this.activeNav = 'documents';
        document.querySelectorAll('.nav-item[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === 'documents'));
      } else if (this.currentFolderId) {
        const cur = this.folders.find((f) => f.id === this.currentFolderId);
        this.currentFolderId = cur?.parentId || null;
      }
      this.renderLibrary();
    });

    // Top-right 4 SF Symbols buttons:
    // 1. Grid / List View Switcher
    document.getElementById('btn-view-mode').addEventListener('click', () => {
      this.listViewMode = !this.listViewMode;
      this.libGrid.classList.toggle('list-mode', this.listViewMode);
      const icon = document.getElementById('icon-view-mode');
      icon.innerHTML = this.listViewMode
        ? `<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>`
        : `<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>`;
    });

    // 2. Multi-Select Checkmark Button
    document.getElementById('btn-multi-select').addEventListener('click', (e) => {
      this.multiSelectMode = !this.multiSelectMode;
      e.currentTarget.classList.toggle('active', this.multiSelectMode);
      this.selectedDocIds.clear();
      this.multiSelectBar.classList.toggle('hidden', !this.multiSelectMode);
      this.updateMultiSelectCount();
      this.renderLibrary();
    });

    document.getElementById('btn-batch-done').addEventListener('click', () => this.exitMultiSelect());

    document.getElementById('btn-batch-fav').addEventListener('click', async () => {
      for (const id of this.selectedDocIds) {
        const nb = this.notebooks.find((n) => n.id === id);
        if (nb) { nb.favorite = true; await db.put('notebooks', nb); }
        const fl = this.folders.find((f) => f.id === id);
        if (fl) { fl.favorite = true; await db.put('folders', fl); }
      }
      this.exitMultiSelect();
      this.showToast('Seçilenler favorilere eklendi');
    });

    document.getElementById('btn-batch-dup').addEventListener('click', async () => {
      for (const id of this.selectedDocIds) {
        const nb = this.notebooks.find((n) => n.id === id);
        if (nb) {
          const clone = structuredClone(nb);
          clone.id = uid('nb');
          clone.title = `${nb.title} Kopyası`;
          clone.updatedAt = Date.now();
          await db.put('notebooks', clone);
        }
      }
      await this.reloadLibraryData();
      this.exitMultiSelect();
      this.showToast('Seçilen belgeler çoğaltıldı');
    });

    document.getElementById('btn-batch-trash').addEventListener('click', async () => {
      for (const id of this.selectedDocIds) {
        const nb = this.notebooks.find((n) => n.id === id);
        if (nb) { nb.trashed = true; await db.put('notebooks', nb); }
        const fl = this.folders.find((f) => f.id === id);
        if (fl) { fl.trashed = true; await db.put('folders', fl); }
      }
      await this.reloadLibraryData();
      this.exitMultiSelect();
      this.showToast('Çöp kutusuna taşındı');
    });

    if (this.emptyTrashBtn) {
      this.emptyTrashBtn.addEventListener('click', async () => {
        const trashedNbs = this.notebooks.filter((n) => n.trashed);
        const trashedFls = this.folders.filter((f) => f.trashed);
        const total = trashedNbs.length + trashedFls.length;
        if (!total) return;
        if (!confirm(`Çöp kutusundaki ${total} öğe kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`)) return;

        const trashedNbIds = new Set(trashedNbs.map((n) => n.id));
        for (const nb of trashedNbs) {
          await db.delete('notebooks', nb.id);
          this.openTabs = this.openTabs.filter((tid) => tid !== nb.id);
        }
        for (const fl of trashedFls) {
          await db.delete('folders', fl.id);
        }
        try {
          const allRecs = await db.getAll('audioRecordings');
          for (const rec of allRecs) {
            if (trashedNbIds.has(rec.notebookId)) await db.delete('audioRecordings', rec.id);
          }
        } catch {}

        await this.reloadLibraryData();
        this.icloudBackup?.scheduleAutoMirror();
        this.renderLibrary();
        this.showToast('Çöp kutusu tamamen boşaltıldı');
      });
    }

    // 3. Notifications Bell Button
    document.getElementById('btn-notifications').addEventListener('click', (e) => {
      this.openAnchoredPopover(
        e.currentTarget,
        `
          <div class="popover-title">Bildirimler</div>
          <div style="padding:14px 8px;text-align:center;font-size:13.5px;color:var(--hig-text-secondary);">
            Yeni bildirim yok.<br/>Paylaşılan belge davetleri ve yedekleme durumları burada görünür.
          </div>
        `,
        270
      );
    });

    // iCloud Drive Backup & Sync Button in Library Header
    const icloudBtn = document.getElementById('btn-icloud-sync');
    if (icloudBtn) {
      icloudBtn.addEventListener('click', (e) => {
        this.openICloudBackupPopover(e.currentTarget);
      });
    }

    // 4. Settings Gear Button (Dark Mode, Trash, Backup Export & Import)
    document.getElementById('btn-lib-settings').addEventListener('click', (e) => {
      this.openSettingsGearPopover(e.currentTarget);
    });

    // Sort Bar: Tarih / İsim / Tür
    document.querySelectorAll('#sort-segmented .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.sort;
        if (this.sortBy === key) {
          this.sortAsc = !this.sortAsc;
        } else {
          this.sortBy = key;
          this.sortAsc = key === 'name';
        }
        document.querySelectorAll('#sort-segmented .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        this.renderLibrary();
      });
    });

    // Global Search input
    const searchInp = document.getElementById('global-search-input');
    const clearSearchBtn = document.getElementById('btn-clear-search');
    searchInp.addEventListener('input', () => {
      this.searchQuery = searchInp.value.trim().toLowerCase();
      clearSearchBtn.classList.toggle('hidden', !this.searchQuery);
      if (this.searchFrame == null) {
        this.searchFrame = requestAnimationFrame(() => {
          this.searchFrame = null;
          if (this.activeNav === 'search') this.renderLibrary();
        });
      }
    });
    clearSearchBtn.addEventListener('click', () => {
      if (this.searchFrame != null) cancelAnimationFrame(this.searchFrame);
      this.searchFrame = null;
      searchInp.value = '';
      this.searchQuery = '';
      clearSearchBtn.classList.add('hidden');
      this.renderLibrary();
    });

    // Hidden file inputs for Goodnotes (.goodnotes/ZIP), PDF, Image, Camera, Scan, Backup
    document.getElementById('hidden-gn-import-input').addEventListener('change', (e) => {
      const files = e.target.files;
      if (files?.length) {
        importGoodnotesOrArchiveFiles(files, this, { mode: e.target.dataset.mode || 'new-notebook' });
      }
    });
    document.getElementById('hidden-pdf-input').addEventListener('change', (e) => this.handlePdfFileSelected(e));
    document.getElementById('hidden-camera-input').addEventListener('change', (e) => this.handleImageDocumentImport(e, 'Fotoğraf Notu'));
    document.getElementById('hidden-scan-input').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.type === 'application/pdf') return this.handlePdfFileSelected(e);
      if (this.openSmartScannerWithFile) {
        this.openSmartScannerWithFile(file, e.target.dataset.mode || 'new-notebook');
      } else {
        this.handleImageDocumentImport(e, 'Taranan Belge');
      }
    });
    document.getElementById('hidden-backup-input').addEventListener('change', (e) => this.handleBackupImport(e));

    // iPad Split View Drag & Drop support (.goodnotes, .zip, .pdf, .grsynotes)
    this.libView.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    });
    this.libView.addEventListener('drop', (e) => {
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        importGoodnotesOrArchiveFiles(e.dataTransfer.files, this, { mode: 'new-notebook' });
      }
    });

    // Close modals
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.closeModal).classList.add('hidden');
      });
    });

    // Confirm New Notebook Modal
    document.getElementById('btn-create-notebook-confirm').addEventListener('click', async () => {
      const title = document.getElementById('nb-title-input').value.trim() || 'Yeni Defter';
      const nb = {
        id: uid('nb'),
        title,
        folderId: this.currentFolderId,
        coverId: this.newNbCover,
        defaultTemplate: this.newNbTemplate,
        defaultPaperColor: 'white',
        defaultOrientation: this.newNbOrientation,
        scrollDirection: 'vertical',
        favorite: false,
        shared: false,
        trashed: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        pages: [
          {
            id: uid('page'),
            template: this.newNbTemplate,
            paperColor: 'white',
            orientation: this.newNbOrientation,
            bookmarked: false,
            outlineTitle: 'Sayfa 1',
            pdfBgDataUrl: null,
            strokes: [],
            shapes: [],
            tapes: [],
            texts: [],
            images: []
          }
        ]
      };
      await db.put('notebooks', nb);
      await this.reloadLibraryData();
      this.icloudBackup.scheduleAutoMirror();
      document.getElementById('new-notebook-modal').classList.add('hidden');
      this.renderLibrary();
      this.openNotebook(nb.id);
    });
  }

  openICloudBackupPopover(anchorEl) {
    const syncInfo = this.icloudBackup.getLastSyncInfo();
    const android = this.icloudBackup.isAndroid;
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">☁️ ${android ? 'Yedekleme ve Geri Yükleme' : 'iCloud Drive Yedekleme'}</div>
        <div style="background:var(--hig-surface-secondary);border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:12px;line-height:1.45;">
          <div style="margin-bottom:4px;"><strong>Son Hazırlanan Yedek Dosyası:</strong><br/><span style="color:var(--hig-blue);font-weight:600;">${this.escapeHtml(syncInfo.exportText)}</span></div>
          <div><strong>Uygulama İçi Otomatik Yedek:</strong> ${this.escapeHtml(syncInfo.autoText)}</div>
        </div>
        <div class="hig-menu-list">
          <button class="hig-menu-item" id="icloud-save-now" style="font-weight:600;color:var(--hig-blue);">
            <span>☁️ Yedek Dosyasını Paylaş</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M17.5 19H7a4.5 4.5 0 0 1-.4-8.98A6 6 0 0 1 18.2 8.2a4.5 4.5 0 0 1-.7 10.8z"/><polyline points="9.5 13.5 12 11 14.5 13.5"/><line x1="12" y1="11" x2="12" y2="16.5"/></svg>
          </button>
          <button class="hig-menu-item" id="icloud-restore-file">
            <span>📥 ${android ? 'Dosyadan Yedek Yükle' : "iCloud Drive'dan Yedek Yükle"}</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>
          <button class="hig-menu-item" id="icloud-import-gn">
            <span>📚 Goodnotes'tan Aktar (.goodnotes / ZIP)</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          </button>
          <button class="hig-menu-item" id="icloud-restore-auto">
            <span>🔄 Otomatik Yedekten Kurtar</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
          </button>
        </div>
        <div style="font-size:11px;color:var(--hig-text-secondary);margin-top:8px;line-height:1.35;">
          ${android ? 'Yedek dosyasını paylaşım menüsünden başka bir uygulamaya gönderebilirsiniz.' : 'Yedeği Apple hesabınıza kaydetmek için “Dosyalara Kaydet → iCloud Drive” seçeneğini kullanın.'}
        </div>
      `,
      310
    );

    document.getElementById('icloud-save-now').addEventListener('click', async () => {
      this.closePopover();
      await this.exportLibraryBackup();
    });

    document.getElementById('icloud-restore-file').addEventListener('click', () => {
      this.closePopover();
      const inp = document.getElementById('hidden-backup-input');
      inp.value = '';
      inp.click();
    });

    document.getElementById('icloud-import-gn').addEventListener('click', () => {
      this.closePopover();
      const inp = document.getElementById('hidden-gn-import-input');
      inp.dataset.mode = 'new-notebook';
      inp.value = '';
      inp.click();
    });

    document.getElementById('icloud-restore-auto').addEventListener('click', async () => {
      this.closePopover();
      try {
        const res = await this.icloudBackup.restoreFromDeviceDocumentsMirror();
        if (res.cancelled) return;
        await this.reloadLibraryData();
        this.renderLibrary();
        this.icloudBackup.scheduleAutoMirror();
        this.showToast(`Otomatik yedekten ${res.notebooks} defter kurtarıldı`);
      } catch (err) {
        this.showToast(err?.message || 'Henüz otomatik yedek bulunamadı');
      }
    });
  }

  async exportLibraryBackup() {
    try {
      if (this.dirtyNotebookSave) await this.saveActiveNotebook();
      const result = await this.icloudBackup.backupToICloudDrive();
      if (result.method !== 'cancelled') this.showToast('Yedek dosyası hazırlandı');
    } catch (error) {
      this.showToast(error?.message || 'Yedek dosyası hazırlanamadı');
    }
  }

  openSettingsGearPopover(anchorEl) {
    const trashCount = this.notebooks.filter((n) => n.trashed).length + this.folders.filter((f) => f.trashed).length;
    const isDark = document.body.classList.contains('dark-ui');
    const isContrast = document.body.classList.contains('high-contrast');
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Ayarlar & Erişilebilirlik</div>
        <div class="hig-menu-list">
          <button class="hig-menu-item" id="gear-toggle-dark">
            <span>Karanlık Görünüm</span>
            <span style="color:var(--hig-blue);font-weight:600;">${isDark ? 'Açık' : 'Kapalı'}</span>
          </button>
          <button class="hig-menu-item" id="gear-toggle-contrast">
            <span>Yüksek Kontrast</span>
            <span style="color:var(--hig-blue);font-weight:600;">${isContrast ? 'Açık' : 'Kapalı'}</span>
          </button>
          <button class="hig-menu-item" id="gear-open-security">
            <span>🔒 Kilit &amp; Face ID Ayarları</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
          </button>
          <button class="hig-menu-item" id="gear-open-stats">
            <span>📊 Çalışma İstatistikleri</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="6" y1="20" x2="6" y2="12"/><line x1="12" y1="20" x2="12" y2="6"/><line x1="18" y1="20" x2="18" y2="10"/></svg>
          </button>
          <button class="hig-menu-item" id="gear-open-trash">
            <span>Çöp Kutusu</span>
            <span style="color:var(--hig-text-secondary);font-size:13px;">${trashCount} öğe</span>
          </button>
          <button class="hig-menu-item" id="gear-open-icloud" style="color:var(--hig-blue);font-weight:600;">
            <span>☁️ ${this.icloudBackup.isAndroid ? 'Yedekleme ve Geri Yükleme' : 'iCloud Drive Yedekleme'}</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M17.5 19H7a4.5 4.5 0 0 1-.4-8.98A6 6 0 0 1 18.2 8.2a4.5 4.5 0 0 1-.7 10.8z"/></svg>
          </button>
          <button class="hig-menu-item" id="gear-import-gn">
            <span>📥 Goodnotes Dosyalarını Aktar (.goodnotes / ZIP)</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          </button>
          <button class="hig-menu-item" id="gear-export-backup">
            <span>Arşiv Yedeği İndir (.json)</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>
          <button class="hig-menu-item" id="gear-import-backup">
            <span>Dosyalardan Geri Yükle</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          </button>
        </div>
      `,
      280
    );

    document.getElementById('gear-toggle-dark').addEventListener('click', () => {
      this.setDarkUi(!this.darkUi, false);
      this.openSettingsGearPopover(anchorEl);
    });
    document.getElementById('gear-toggle-contrast').addEventListener('click', () => {
      document.body.classList.toggle('high-contrast');
      this.openSettingsGearPopover(anchorEl);
    });

    document.getElementById('gear-open-security').addEventListener('click', () => {
      this.openSecuritySettingsPopover(anchorEl);
    });

    document.getElementById('gear-open-stats').addEventListener('click', () => {
      this.closePopover();
      this.openStudyStatsModal();
    });

    document.getElementById('gear-open-trash').addEventListener('click', () => {
      this.closePopover();
      this.activeNav = 'trash';
      document.querySelectorAll('.nav-item[data-nav]').forEach((b) => b.classList.remove('active'));
      this.renderLibrary();
    });

    document.getElementById('gear-open-icloud').addEventListener('click', () => {
      this.openICloudBackupPopover(anchorEl);
    });

    document.getElementById('gear-import-gn').addEventListener('click', () => {
      this.closePopover();
      const inp = document.getElementById('hidden-gn-import-input');
      inp.dataset.mode = 'new-notebook';
      inp.value = '';
      inp.click();
    });

    document.getElementById('gear-export-backup').addEventListener('click', async () => {
      this.closePopover();
      await this.exportLibraryBackup();
    });

    document.getElementById('gear-import-backup').addEventListener('click', () => {
      this.closePopover();
      const inp = document.getElementById('hidden-backup-input');
      inp.value = '';
      inp.click();
    });
  }

  // Exact 7-Option "Yeni..." Pop-over Menu
  openNewItemPopover(anchorEl) {
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="hig-menu-list">
          <button class="hig-menu-item" data-new-opt="notebook">
            <span>Defter</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="folder">
            <span>Klasör</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.5h7.5A2.5 2.5 0 0 1 21 10v7.5A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5V7.5z"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="image">
            <span>Görüntü</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><polyline points="21 15 16 10 6 20"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="camera">
            <span>Fotoğraf Çek</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="scan">
            <span>Belge Tara</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7V4h3M17 4h3v3M4 17v3h3M17 20h3v-3"/><line x1="3" y1="12" x2="21" y2="12"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="import">
            <span>Goodnotes / ZIP / PDF İçe Aktar</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="quick">
            <span>Hızlı Not</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="whiteboard">
            <span>Beyaz Tahta (Sınırsız Tuval)</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2.5" y="4" width="19" height="16" rx="2"/><circle cx="8" cy="10" r="2"/><path d="M12 14l3-3 4 4"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="textdoc">
            <span>Metin Belgesi (Blok Yazı)</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="17" y2="12"/><line x1="4" y1="17" x2="14" y2="17"/></svg>
          </button>
          <button class="hig-menu-item" data-new-opt="flashcards">
            <span>Çalışma Seti (Flashcards)</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="6.5" width="15" height="11.5" rx="2"/><path d="M7 4h13a2 2 0 0 1 2 2v9.5"/></svg>
          </button>
        </div>
      `,
      260
    );

    this.popoverContent.querySelectorAll('[data-new-opt]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const opt = btn.dataset.newOpt;
        this.closePopover();
        if (opt === 'notebook') {
          document.getElementById('nb-title-input').value = 'Yeni Defter';
          document.getElementById('new-notebook-modal').classList.remove('hidden');
        } else if (opt === 'whiteboard') {
          this.createWhiteboardDoc();
        } else if (opt === 'textdoc') {
          this.createTextDocument();
        } else if (opt === 'flashcards') {
          this.activeNav = 'flashcards';
          document.querySelectorAll('.nav-item[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === 'flashcards'));
          this.renderLibrary();
        } else if (opt === 'folder') {
          const title = prompt('Yeni Klasör Adı:', 'Yeni Klasör');
          if (!title) return;
          await db.put('folders', {
            id: uid('fld'),
            title: title.trim(),
            color: '#5AC8FA',
            parentId: this.currentFolderId,
            favorite: false,
            trashed: false,
            createdAt: Date.now(),
            updatedAt: Date.now()
          });
          await this.reloadLibraryData();
          this.renderLibrary();
        } else if (opt === 'image') {
          const inp = document.getElementById('hidden-camera-input');
          inp.removeAttribute('capture');
          inp.value = '';
          inp.click();
        } else if (opt === 'camera') {
          const inp = document.getElementById('hidden-camera-input');
          inp.setAttribute('capture', 'environment');
          inp.value = '';
          inp.click();
        } else if (opt === 'scan') {
          const inp = document.getElementById('hidden-scan-input');
          inp.dataset.mode = 'new-notebook';
          inp.value = '';
          inp.click();
        } else if (opt === 'import') {
          const inp = document.getElementById('hidden-gn-import-input');
          inp.dataset.mode = 'new-notebook';
          inp.value = '';
          inp.click();
        } else if (opt === 'quick') {
          this.createQuickNote();
        }
      });
    });
  }

  async handlePdfFileSelected(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      this.showToast('PDF sayfaları işleniyor...');
      const pages = await importPdfFileToPages(file, (cur, tot) => {
        this.showToast(`PDF aktarılıyor: ${cur} / ${tot}`);
      });
      pages.forEach((p) => { p.tapes = p.tapes || []; });

      if (e.target.dataset.mode === 'append-pages' && this.activeNotebook) {
        this.activeNotebook.pages.splice(this.currentPageIndex + 1, 0, ...pages);
        await this.saveActiveNotebook();
        await this.renderAllPages();
        this.scrollToPage(this.currentPageIndex + 1, true);
        this.showToast(`${pages.length} PDF sayfası eklendi`);
      } else {
        const nb = {
          id: uid('nb'),
          title: file.name.replace(/\.pdf$/i, ''),
          folderId: this.currentFolderId,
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
        await this.reloadLibraryData();
        this.renderLibrary();
        this.openNotebook(nb.id);
      }
    } catch (err) {
      console.error(err);
      this.showToast('PDF okunurken hata oluştu');
    }
  }

  async handleImageDocumentImport(e, defaultPrefix) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type === 'application/pdf') {
      return this.handlePdfFileSelected(e);
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const nb = {
        id: uid('nb'),
        title: `${defaultPrefix} — ${new Date().toLocaleDateString('tr-TR')}`,
        folderId: this.currentFolderId,
        coverId: 'slate-pro',
        defaultTemplate: 'blank',
        defaultPaperColor: 'white',
        defaultOrientation: 'portrait',
        scrollDirection: 'vertical',
        favorite: false,
        shared: false,
        trashed: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        pages: [
          {
            id: uid('page'),
            template: 'blank',
            paperColor: 'white',
            orientation: 'portrait',
            bookmarked: false,
            outlineTitle: 'Sayfa 1',
            pdfBgDataUrl: reader.result,
            strokes: [],
            shapes: [],
            tapes: [],
            texts: [],
            images: []
          }
        ]
      };
      await db.put('notebooks', nb);
      await this.reloadLibraryData();
      this.renderLibrary();
      this.openNotebook(nb.id);
    };
    reader.readAsDataURL(file);
  }

  async handleBackupImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await this.icloudBackup.restoreFromJsonString(await file.text());
      if (res.cancelled) return;
      await this.reloadLibraryData();
      this.renderLibrary();
      this.icloudBackup.scheduleAutoMirror();
      this.showToast(`Yedek yüklendi (${res.notebooks} defter)`);
    } catch (error) {
      this.showToast(error instanceof SyntaxError ? 'Geçersiz yedek dosyası' : (error?.message || 'Yedek yüklenemedi'));
    }
  }

  exitMultiSelect() {
    this.multiSelectMode = false;
    this.selectedDocIds.clear();
    document.getElementById('btn-multi-select').classList.remove('active');
    this.multiSelectBar.classList.add('hidden');
    this.renderLibrary();
  }

  updateMultiSelectCount() {
    document.getElementById('multi-select-count').textContent = `${this.selectedDocIds.size} seçildi`;
  }

  renderNewNotebookPickers() {
    document.querySelectorAll('#nb-orientation-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#nb-orientation-group .seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.newNbOrientation = btn.dataset.orientation;
      });
    });

    const coverRow = document.getElementById('cover-picker-row');
    coverRow.innerHTML = '';
    for (const c of NOTEBOOK_COVERS) {
      const div = document.createElement('div');
      div.className = `cover-pick-item ${c.id === this.newNbCover ? 'selected' : ''}`;
      div.innerHTML = `
        <div class="cover-pick-preview" style="background:${c.bg};">
          <div style="position:absolute;left:0;top:0;bottom:0;width:10px;background:${c.spine};"></div>
          <div style="margin:22px 8px 0 16px;height:20px;background:rgba(255,255,255,0.92);border-radius:4px;"></div>
        </div>
        <div class="pick-caption">${c.name}</div>
      `;
      div.addEventListener('click', () => {
        this.newNbCover = c.id;
        coverRow.querySelectorAll('.cover-pick-item').forEach((el) => el.classList.remove('selected'));
        div.classList.add('selected');
      });
      coverRow.appendChild(div);
    }

    const tplRow = document.getElementById('template-picker-row');
    tplRow.innerHTML = '';
    for (const tpl of PAPER_TEMPLATES) {
      const item = document.createElement('div');
      item.className = `template-pick-item ${tpl.id === this.newNbTemplate ? 'selected' : ''}`;
      item.style.width = '112px';

      const previewWrap = document.createElement('div');
      previewWrap.className = 'template-pick-preview';
      previewWrap.style.width = '100px';
      previewWrap.style.height = '132px';

      const miniCanvas = document.createElement('canvas');
      miniCanvas.width = 200;
      miniCanvas.height = 264;
      miniCanvas.style.width = '100%';
      miniCanvas.style.height = '100%';
      const mctx = miniCanvas.getContext('2d');
      mctx.scale(200 / 764, 264 / 1080);
      renderPaperTemplate(mctx, 764, 1080, tpl.id, { thumbnail: true });
      previewWrap.appendChild(miniCanvas);

      const cap = document.createElement('div');
      cap.className = 'pick-caption';
      cap.textContent = tpl.name;

      item.append(previewWrap, cap);
      item.addEventListener('click', () => {
        this.newNbTemplate = tpl.id;
        tplRow.querySelectorAll('.template-pick-item').forEach((el) => el.classList.remove('selected'));
        item.classList.add('selected');
      });
      tplRow.appendChild(item);
    }
  }

  renderLibrary() {
    const titles = {
      documents: 'Belgeler',
      search: 'Arama',
      shared: 'Paylaşım Listesi',
      favorites: 'Favoriler',
      marketplace: 'Pazar Yeri',
      calendar: 'Takvim ve Planlayıcı',
      flashcards: 'Çalışma Kartları',
      trash: 'Çöp Kutusu'
    };

    if (this.activeNav === 'documents' && this.currentFolderId) {
      const fld = this.folders.find((f) => f.id === this.currentFolderId);
      this.libTitleEl.textContent = fld ? fld.title : 'Belgeler';
      this.folderUpBtn.classList.remove('hidden');
    } else if (this.activeNav === 'trash') {
      this.libTitleEl.textContent = 'Çöp Kutusu';
      this.folderUpBtn.classList.remove('hidden');
    } else {
      this.libTitleEl.textContent = titles[this.activeNav] || 'Belgeler';
      this.folderUpBtn.classList.add('hidden');
    }

    this.libSearchPanel.classList.toggle('hidden', this.activeNav !== 'search');
    this.libSortBar.classList.toggle('hidden', ['marketplace', 'search', 'calendar', 'flashcards'].includes(this.activeNav));
    if (this.emptyTrashBtn) this.emptyTrashBtn.classList.add('hidden');
    if (this.libTagBar) this.libTagBar.classList.add('hidden');

    this.libGrid.innerHTML = '';

    if (this.activeNav === 'calendar') {
      this.renderCalendarView();
      return;
    }

    if (this.activeNav === 'flashcards') {
      this.renderFlashcardsLibraryView();
      return;
    }

    // Marketplace Tab
    if (this.activeNav === 'marketplace') {
      this.renderMarketplaceView();
      return;
    }

    // Search Tab
    if (this.activeNav === 'search') {
      this.renderGlobalSearchView();
      return;
    }

    let visibleFolders = [];
    let visibleNotebooks = [];

    if (this.activeNav === 'documents') {
      visibleFolders = this.folders.filter((f) => !f.trashed && f.parentId === this.currentFolderId);
      visibleNotebooks = this.notebooks.filter((n) => !n.trashed && !this.isCalendarPlanner?.(n) && n.folderId === this.currentFolderId);
    } else if (this.activeNav === 'shared') {
      visibleFolders = this.folders.filter((f) => !f.trashed && f.shared);
      visibleNotebooks = this.notebooks.filter((n) => !n.trashed && n.shared);
      if (visibleFolders.length === 0 && visibleNotebooks.length === 0) {
        this.libGrid.innerHTML = `
          <div style="grid-column:1/-1;text-align:center;padding:64px 20px;color:var(--hig-text-secondary);">
            <div style="font-size:17px;font-weight:600;color:var(--hig-text);margin-bottom:6px;">Paylaşılan Belge Yok</div>
            <div style="font-size:14px;">Herhangi bir defterin altındaki <strong>⌄</strong> menüsünden "Paylaşıma Aç" seçeneğini kullanarak ortak çalışma başlatabilirsiniz.</div>
          </div>
        `;
        return;
      }
    } else if (this.activeNav === 'favorites') {
      visibleFolders = this.folders.filter((f) => !f.trashed && f.favorite);
      visibleNotebooks = this.notebooks.filter((n) => !n.trashed && (!this.isCalendarPlanner?.(n) || n.favorite) && (n.favorite || n.pages.some((p) => p.bookmarked)));
    } else if (this.activeNav === 'trash') {
      visibleFolders = this.folders.filter((f) => f.trashed);
      visibleNotebooks = this.notebooks.filter((n) => n.trashed);
      if (this.emptyTrashBtn) {
        this.emptyTrashBtn.classList.toggle('hidden', this.multiSelectMode || (visibleFolders.length + visibleNotebooks.length) === 0);
      }
    }

    // Dynamic Colored Tag Filter Bar
    if (this.libTagBar && ['documents', 'favorites', 'shared'].includes(this.activeNav)) {
      const tagCounts = new Map();
      for (const it of [...visibleFolders, ...visibleNotebooks]) {
        for (const tg of (it.tags || [])) {
          tagCounts.set(tg, (tagCounts.get(tg) || 0) + 1);
        }
      }
      if (this.activeTagFilter && !tagCounts.has(this.activeTagFilter)) {
        this.activeTagFilter = null;
      }
      if (tagCounts.size > 0) {
        this.libTagBar.classList.remove('hidden');
        this.libTagBar.innerHTML = `
          <button class="tag-filter-chip ${!this.activeTagFilter ? 'active' : ''}" data-tag-filter="">Tümü</button>
          ${Array.from(tagCounts.entries()).map(([tg, cnt]) => {
            const col = this.getTagColor(tg);
            return `<button class="tag-filter-chip ${this.activeTagFilter === tg ? 'active' : ''}" data-tag-filter="${this.escapeHtml(tg)}">
              <span class="tag-dot" style="background:${col};"></span>
              <span>#${this.escapeHtml(tg)}</span>
              <span style="opacity:0.7;">(${cnt})</span>
            </button>`;
          }).join('')}
        `;
        this.libTagBar.querySelectorAll('[data-tag-filter]').forEach((chip) => {
          chip.onclick = () => {
            this.activeTagFilter = chip.dataset.tagFilter || null;
            this.renderLibrary();
          };
        });
      }
    }

    if (this.activeTagFilter) {
      visibleFolders = visibleFolders.filter((f) => (f.tags || []).includes(this.activeTagFilter));
      visibleNotebooks = visibleNotebooks.filter((n) => (n.tags || []).includes(this.activeTagFilter));
    }

    // First Card: Always Fixed Dashed "Yeni..." Card on Belgeler view
    if (this.activeNav === 'documents' && !this.multiSelectMode) {
      const newCard = document.createElement('div');
      newCard.className = 'new-item-card';
      newCard.innerHTML = `
        <div class="new-item-plus-icon">＋</div>
        <div class="new-item-label">Yeni...</div>
      `;
      newCard.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openNewItemPopover(newCard);
      });
      this.libGrid.appendChild(newCard);
    }

    const dir = this.sortAsc ? 1 : -1;
    const sorter = (a, b, kindA, kindB) => {
      if (this.sortBy === 'name') {
        return a.title.localeCompare(b.title, 'tr') * dir;
      }
      if (this.sortBy === 'type') {
        if (kindA !== kindB) return kindA.localeCompare(kindB) * dir;
        return (b.updatedAt - a.updatedAt);
      }
      return (a.updatedAt - b.updatedAt) * dir;
    };

    const combined = [
      ...visibleFolders.map((f) => ({ kind: 'folder', item: f })),
      ...visibleNotebooks.map((n) => ({ kind: 'notebook', item: n }))
    ].sort((x, y) => sorter(x.item, y.item, x.kind, y.kind));

    const cards = document.createDocumentFragment();
    for (const entry of combined) {
      cards.appendChild(entry.kind === 'folder' ? this.buildFolderCard(entry.item) : this.buildNotebookCard(entry.item));
    }
    this.libGrid.appendChild(cards);
  }

  renderGlobalSearchView() {
    const q = this.searchQuery;
    if (!q) {
      this.libGrid.innerHTML = `
        <div style="grid-column:1/-1;text-align:center;padding:56px 20px;color:var(--hig-text-secondary);font-size:14.5px;">
          Belge adlarında, sayfa başlıklarında, metin kutularında ve el yazısı notlarda arama yapın.
        </div>
      `;
      return;
    }

    const tagNeedle = q.replace(/^#/, '');
    const matchedFolders = this.folders.filter((f) =>
      !f.trashed && (
        f.title.toLowerCase().includes(q) ||
        (f.tags || []).some((tg) => tg.toLowerCase().includes(tagNeedle))
      )
    );
    const matchedNotebooks = this.notebooks.filter((n) => {
      if (n.trashed) return false;
      if (n.title.toLowerCase().includes(q)) return true;
      if ((n.tags || []).some((tg) => tg.toLowerCase().includes(tagNeedle))) return true;
      if (n.locked && !this.isItemUnlocked(n.id)) return false;
      return n.pages.some((p) =>
        (p.outlineTitle || '').toLowerCase().includes(q) ||
        (p.texts || []).some((t) => (t.text || '').toLowerCase().includes(q)) ||
        this.getPdfSearchText(p).lowercase.includes(q) ||
        (p.strokes || []).some((s) => (s.ocrText || '').toLowerCase().includes(q))
      );
    });

    if (!matchedFolders.length && !matchedNotebooks.length) {
      this.libGrid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:48px;color:var(--hig-text-secondary);">"${this.escapeHtml(q)}" için sonuç bulunamadı.</div>`;
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const fld of matchedFolders) fragment.appendChild(this.buildFolderCard(fld));
    for (const nb of matchedNotebooks) fragment.appendChild(this.buildNotebookCard(nb));
    this.libGrid.appendChild(fragment);
  }

  getPdfSearchText(page) {
    const items = page.pdfTextItems;
    if (!items?.length) return { text: '', lowercase: '' };
    let entry = this.pdfSearchCache.get(items);
    if (!entry) {
      const text = items.map((item) => item.str).join(' ');
      entry = { text, lowercase: text.toLowerCase() };
      this.pdfSearchCache.set(items, entry);
    }
    return entry;
  }

  renderMarketplaceView() {
    this.libGrid.style.gridTemplateColumns = 'repeat(auto-fill, minmax(280px, 1fr))';
    for (const pack of MARKETPLACE_PACKS) {
      const installed = this.installedPacks.has(pack.id);
      const card = document.createElement('div');
      card.className = 'market-card';
      card.innerHTML = `
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong style="font-size:16px;">${pack.title}</strong>
            <span style="font-size:12px;color:var(--hig-blue);font-weight:600;">${pack.badge}</span>
          </div>
          <div style="font-size:13px;color:var(--hig-text-secondary);margin-bottom:14px;">${pack.subtitle}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${pack.stickers.map((s) => `
              <span style="padding:5px 10px;border-radius:8px;background:${s.bg};border:1px solid ${s.border};color:${s.color};font-size:12px;font-weight:600;">
                ${s.emoji} ${s.text}
              </span>
            `).join('')}
          </div>
        </div>
        <button class="${installed ? 'hig-btn-secondary' : 'hig-btn-primary'}" style="width:100%;">
          ${installed ? '✓ Öğelere Eklendi' : 'Öğelere Ekle'}
        </button>
      `;
      card.querySelector('button').addEventListener('click', async () => {
        if (installed) return;
        for (const st of pack.stickers) {
          const dataUrl = this.renderStickerBadgeDataUrl(st);
          const elItem = { id: uid('el'), createdAt: Date.now(), dataUrl };
          await db.put('elements', elItem);
          this.customElements.push(elItem);
        }
        this.installedPacks.add(pack.id);
        this.renderLibrary();
        this.showToast(`"${pack.title}" Öğeler menüsüne eklendi`);
      });
      this.libGrid.appendChild(card);
    }
    setTimeout(() => { this.libGrid.style.gridTemplateColumns = ''; }, 0);
  }

  getTagColor(tagName) {
    const preset = DOC_TAG_PRESETS.find((t) => t.name.toLowerCase() === String(tagName || '').toLowerCase());
    if (preset) return preset.color;
    const palette = ['#007AFF', '#5856D6', '#0EA5E9', '#10B981', '#F59E0B', '#EC4899'];
    let hash = 0;
    for (const ch of String(tagName || '')) hash = (hash * 31 + ch.charCodeAt(0)) & 0x7fffffff;
    return palette[hash % palette.length];
  }

  renderCardTagsHtml(item, isLockedHidden) {
    if (isLockedHidden || !item.tags?.length) return '';
    return `
      <div class="card-tags-row">
        ${item.tags.slice(0, 3).map((tg) => {
          const col = this.getTagColor(tg);
          return `<span class="card-tag-badge" style="background:${col}18;color:${col};">#${this.escapeHtml(tg)}</span>`;
        }).join('')}
      </div>
    `;
  }

  enqueueCardThumbRender(nb, thumbKey, coverEl) {
    if (!nb?.pages?.[0] || !coverEl) return;
    this.thumbQueue.push({ nb, thumbKey, coverEl });
    if (this.thumbWorkerRunning) return;
    this.thumbWorkerRunning = true;

    const processNext = async () => {
      while (this.thumbQueue.length > 0) {
        const job = this.thumbQueue.shift();
        if (!job?.coverEl?.isConnected) continue;
        try {
          let url = this.cardThumbCache.get(job.thumbKey);
          if (!url) {
            const canvas = await renderFullPageToCanvas(job.nb.pages[0], 0.24);
            url = canvas.toDataURL('image/jpeg', 0.78);
            if (this.cardThumbCache.size > 80) {
              const oldestKey = this.cardThumbCache.keys().next().value;
              this.cardThumbCache.delete(oldestKey);
            }
            this.cardThumbCache.set(job.thumbKey, url);
          }
          if (job.coverEl.isConnected) {
            job.coverEl.classList.add('has-live-thumb');
            const plate = job.coverEl.querySelector('.notebook-label-plate');
            if (plate) plate.remove();
            if (!job.coverEl.querySelector('.notebook-page-thumb')) {
              const img = document.createElement('img');
              img.className = 'notebook-page-thumb';
              img.alt = '';
              img.src = url;
              job.coverEl.appendChild(img);
            }
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 12));
      }
      this.thumbWorkerRunning = false;
    };
    processNext();
  }

  buildFolderCard(fld) {
    const el = document.createElement('div');
    el.className = 'doc-card';
    const dateStr = new Date(fld.updatedAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
    const isChecked = this.selectedDocIds.has(fld.id);

    const isLockedHidden = !!fld.locked && !this.isItemUnlocked(fld.id);
    el.innerHTML = `
      ${this.multiSelectMode ? `<div class="card-select-badge ${isChecked ? 'checked' : ''}">${isChecked ? '✓' : ''}</div>` : ''}
      ${isLockedHidden ? `<div class="card-lock-overlay"><span style="font-size:24px;">🔒</span><span>Kilitli</span></div>` : ''}
      <div class="folder-card-visual" style="background: linear-gradient(150deg, ${fld.color || '#007AFF'}, ${fld.color || '#5AC8FA'});">
        <button class="card-fav-star ${fld.favorite ? 'is-fav' : ''}" title="Favori" aria-label="Favori">★</button>
        <span style="font-size:22px;position:absolute;top:14px;right:14px;">${fld.icon || '📁'}</span>
        <span style="color:#fff;font-size:12px;font-weight:600;">${this.notebooks.filter((n) => !n.trashed && n.folderId === fld.id).length} öğe</span>
      </div>
      <div class="doc-meta">
        <div class="doc-title-btn">
          <span class="doc-title-text">${this.escapeHtml(fld.title)}</span>
        </div>
        <div class="doc-sub-row">
          <span>${dateStr}</span>
          <button class="card-chevron-btn" title="Klasör İşlemleri">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><polyline points="4 6 8 10 12 6"/></svg>
          </button>
        </div>
        ${this.renderCardTagsHtml(fld, isLockedHidden)}
      </div>
    `;

    el.querySelector('.card-fav-star').addEventListener('click', async (e) => {
      e.stopPropagation();
      fld.favorite = !fld.favorite;
      await db.put('folders', fld);
      this.renderLibrary();
    });

    el.querySelector('.card-chevron-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.openCardContextMenu(e.currentTarget, fld, 'folder');
    });

    el.addEventListener('click', () => {
      if (this.multiSelectMode) {
        if (this.selectedDocIds.has(fld.id)) this.selectedDocIds.delete(fld.id);
        else this.selectedDocIds.add(fld.id);
        this.updateMultiSelectCount();
        this.renderLibrary();
        return;
      }
      if (fld.trashed) return;
      const enterFolder = () => {
        this.activeNav = 'documents';
        this.currentFolderId = fld.id;
        this.renderLibrary();
      };
      if (fld.locked && !this.isItemUnlocked(fld.id)) {
        this.promptUnlockItem(fld, enterFolder);
        return;
      }
      enterFolder();
    });

    return el;
  }

  buildNotebookCard(nb) {
    const cover = NOTEBOOK_COVERS.find((c) => c.id === nb.coverId) || NOTEBOOK_COVERS[0];
    const el = document.createElement('div');
    el.className = 'doc-card';
    const dateStr = new Date(nb.updatedAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
    const isChecked = this.selectedDocIds.has(nb.id);

    const isLockedHidden = !!nb.locked && !this.isItemUnlocked(nb.id);
    const p0 = nb.pages?.[0];
    const hasContentForPreview = !isLockedHidden && nb.coverPreview !== false && !!p0 && !!(
      p0.pdfBgDataUrl ||
      p0.customTemplateDataUrl ||
      p0.strokes?.length ||
      p0.shapes?.length ||
      p0.texts?.length ||
      p0.images?.length ||
      p0.tables?.length
    );
    const thumbKey = `${nb.id}:${nb.updatedAt}:${p0?.id || ''}:${p0?.strokes?.length || 0}`;
    const cachedThumb = hasContentForPreview ? this.cardThumbCache.get(thumbKey) : null;

    el.innerHTML = `
      ${this.multiSelectMode ? `<div class="card-select-badge ${isChecked ? 'checked' : ''}">${isChecked ? '✓' : ''}</div>` : ''}
      ${isLockedHidden ? `<div class="card-lock-overlay"><span style="font-size:24px;">🔒</span><span>Kilitli</span></div>` : ''}
      <div class="notebook-cover-3d ${cachedThumb ? 'has-live-thumb' : ''}" style="background: ${cover.bg};">
        <button class="card-fav-star ${nb.favorite ? 'is-fav' : ''}" title="Favori" aria-label="Favori">★</button>
        <div class="notebook-spine" style="background: ${cover.spine};"></div>
        ${cachedThumb
          ? `<img class="notebook-page-thumb" src="${cachedThumb}" alt="" />`
          : `<div class="notebook-label-plate">${this.escapeHtml(isLockedHidden ? 'Kilitli Defter' : nb.title)}</div>`
        }
        <span class="notebook-page-count-pill">${nb.pages?.length || 1} syf</span>
      </div>
      <div class="doc-meta">
        <div class="doc-title-btn">
          <span class="doc-title-text">${this.escapeHtml(nb.title)}</span>
        </div>
        <div class="doc-sub-row">
          <span>${dateStr}</span>
          <button class="card-chevron-btn" title="Belge Menüsü">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><polyline points="4 6 8 10 12 6"/></svg>
          </button>
        </div>
        ${this.renderCardTagsHtml(nb, isLockedHidden)}
      </div>
    `;

    if (hasContentForPreview && !cachedThumb) {
      this.enqueueCardThumbRender(nb, thumbKey, el.querySelector('.notebook-cover-3d'));
    }

    el.querySelector('.card-fav-star').addEventListener('click', async (e) => {
      e.stopPropagation();
      nb.favorite = !nb.favorite;
      await db.put('notebooks', nb);
      this.renderLibrary();
    });

    el.querySelector('.card-chevron-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.openCardContextMenu(e.currentTarget, nb, 'notebook');
    });

    el.addEventListener('click', () => {
      if (this.multiSelectMode) {
        if (this.selectedDocIds.has(nb.id)) this.selectedDocIds.delete(nb.id);
        else this.selectedDocIds.add(nb.id);
        this.updateMultiSelectCount();
        this.renderLibrary();
        return;
      }
      if (nb.trashed) {
        this.showToast('Açmak için önce çöp kutusundan geri yükleyin');
        return;
      }
      this.openNotebook(nb.id);
    });

    return el;
  }

  openCardContextMenu(anchorEl, item, kind) {
    const storeName = kind === 'folder' ? 'folders' : 'notebooks';
    if (item.trashed) {
      this.openAnchoredPopover(
        anchorEl,
        `
          <div class="hig-menu-list">
            <button class="hig-menu-item" id="ctx-restore"><span>Geri Yükle</span></button>
            <button class="hig-menu-item danger" id="ctx-perm-del"><span>Kalıcı Olarak Sil</span></button>
          </div>
        `,
        220
      );
      document.getElementById('ctx-restore').onclick = async () => {
        item.trashed = false;
        await db.put(storeName, item);
        await this.reloadLibraryData();
        this.closePopover();
        this.renderLibrary();
      };
      document.getElementById('ctx-perm-del').onclick = async () => {
        await db.delete(storeName, item.id);
        await this.reloadLibraryData();
        this.closePopover();
        this.renderLibrary();
      };
      return;
    }

    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="hig-menu-list">
          <button class="hig-menu-item" id="ctx-rename"><span>Yeniden Adlandır</span></button>
          ${kind === 'folder' ? `
            <div style="padding:8px 6px;border-bottom:0.5px solid var(--hig-separator);">
              <div style="font-size:11px;color:var(--hig-text-secondary);margin-bottom:5px;">Klasör Rengi & Simge</div>
              <div style="display:flex;gap:5px;margin-bottom:6px;">
                ${FOLDER_COLORS.map((c) => `<button data-fld-col="${c}" aria-label="Klasör rengi ${c}" style="width:20px;height:20px;border-radius:50%;background:${c};border:${item.color === c ? '2px solid var(--hig-text)' : '1px solid rgba(142,142,147,0.35)'};"></button>`).join('')}
              </div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                ${FOLDER_ICONS.map((ic) => `<button data-fld-ico="${ic}" style="font-size:15px;padding:2px 4px;border-radius:5px;background:var(--hig-surface-secondary);">${ic}</button>`).join('')}
              </div>
            </div>
          ` : ''}
          ${kind === 'notebook' ? `<button class="hig-menu-item" id="ctx-dup"><span>Çoğalt</span></button>` : ''}
          ${kind === 'notebook' ? `<button class="hig-menu-item" id="ctx-toggle-cover-preview"><span>${item.coverPreview === false ? '🖼️ Canlı Sayfa Önizlemeyi Aç' : '📕 Klasik Defter Kapağı Göster'}</span></button>` : ''}
          <div style="padding:8px 10px;border-bottom:0.5px solid var(--hig-separator);">
            <div style="font-size:11px;color:var(--hig-text-secondary);margin-bottom:6px;font-weight:600;">🏷️ Renkli Etiketler</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              ${Array.from(new Set([...DOC_TAG_PRESETS.map((t) => t.name), ...(item.tags || [])])).map((tg) => {
                const col = this.getTagColor(tg);
                const selected = (item.tags || []).includes(tg);
                return `<button class="ctx-tag-chip ${selected ? 'selected' : ''}" data-ctx-tag="${this.escapeHtml(tg)}"><span class="tag-dot" style="background:${col};"></span>${this.escapeHtml(tg)}</button>`;
              }).join('')}
              <button class="ctx-tag-chip" id="ctx-add-custom-tag">＋ Özel</button>
            </div>
          </div>
          <button class="hig-menu-item" id="ctx-toggle-lock"><span>${item.locked ? '🔓 Kilidi Kaldır' : '🔒 Şifre / Face ID ile Kilitle'}</span></button>
          <button class="hig-menu-item" id="ctx-move"><span>Taşı...</span></button>
          <button class="hig-menu-item" id="ctx-share"><span>${item.shared ? 'Paylaşım Listesinden Çıkar' : 'Paylaşım Listesine Ekle'}</span></button>
          <button class="hig-menu-item danger" id="ctx-trash"><span>Çöp Kutusuna Taşı</span></button>
        </div>
      `,
      268
    );

    this.popoverContent.querySelectorAll('[data-ctx-tag]').forEach((chip) => {
      chip.onclick = async () => {
        const tg = chip.dataset.ctxTag;
        item.tags = Array.isArray(item.tags) ? [...item.tags] : [];
        if (item.tags.includes(tg)) {
          item.tags = item.tags.filter((x) => x !== tg);
          chip.classList.remove('selected');
        } else {
          item.tags.push(tg);
          chip.classList.add('selected');
        }
        item.updatedAt = Date.now();
        await db.put(storeName, item);
        await this.reloadLibraryData();
        this.renderLibrary();
      };
    });

    const customTagBtn = document.getElementById('ctx-add-custom-tag');
    if (customTagBtn) {
      customTagBtn.onclick = async () => {
        this.closePopover();
        const raw = prompt('Etiket adı girin (örn: Fizik, Ödev1):');
        const cleaned = String(raw || '').replace(/^#+/, '').trim();
        if (!cleaned) return;
        item.tags = Array.isArray(item.tags) ? [...item.tags] : [];
        if (!item.tags.includes(cleaned)) item.tags.push(cleaned);
        item.updatedAt = Date.now();
        await db.put(storeName, item);
        await this.reloadLibraryData();
        this.renderLibrary();
        this.showToast(`#${cleaned} etiketi eklendi`);
      };
    }

    const coverToggleBtn = document.getElementById('ctx-toggle-cover-preview');
    if (coverToggleBtn) {
      coverToggleBtn.onclick = async () => {
        this.closePopover();
        item.coverPreview = item.coverPreview === false ? true : false;
        await db.put('notebooks', item);
        await this.reloadLibraryData();
        this.renderLibrary();
      };
    }

    this.popoverContent.querySelectorAll('[data-fld-col]').forEach((b) => {
      b.onclick = async () => {
        item.color = b.dataset.fldCol;
        await db.put('folders', item);
        this.renderLibrary();
        this.closePopover();
      };
    });
    this.popoverContent.querySelectorAll('[data-fld-ico]').forEach((b) => {
      b.onclick = async () => {
        item.icon = b.dataset.fldIco;
        await db.put('folders', item);
        this.renderLibrary();
        this.closePopover();
      };
    });

    document.getElementById('ctx-rename').onclick = async () => {
      this.closePopover();
      const nv = prompt('Yeni İsim:', item.title);
      if (nv && nv.trim()) {
        item.title = nv.trim();
        item.updatedAt = Date.now();
        await db.put(storeName, item);
        await this.reloadLibraryData();
        this.renderLibrary();
      }
    };

    document.getElementById('ctx-toggle-lock').onclick = async () => {
      this.closePopover();
      await this.toggleItemLock(item, storeName);
    };

    const dupBtn = document.getElementById('ctx-dup');
    if (dupBtn) {
      dupBtn.onclick = async () => {
        this.closePopover();
        const copy = structuredClone(item);
        copy.id = uid('nb');
        copy.title = `${item.title} Kopyası`;
        copy.updatedAt = Date.now();
        await db.put('notebooks', copy);
        await this.reloadLibraryData();
        this.renderLibrary();
      };
    }

    const moveBtn = document.getElementById('ctx-move');
    if (moveBtn) {
      moveBtn.onclick = async () => {
        this.closePopover();
        const folderList = this.folders.filter((f) => !f.trashed);
        const msg = ['0: Belgeler (Ana Dizin)', ...folderList.map((f, i) => `${i + 1}: ${f.title}`)].join('\n');
        const pick = prompt(`Hedef klasör numarası:\n${msg}`, '0');
        if (pick === null) return;
        const idx = Number(pick);
        if (idx === 0) item.folderId = null;
        else if (folderList[idx - 1]) item.folderId = folderList[idx - 1].id;
        await db.put('notebooks', item);
        await this.reloadLibraryData();
        this.renderLibrary();
      };
    }

    document.getElementById('ctx-share').onclick = async () => {
      this.closePopover();
      item.shared = !item.shared;
      await db.put(storeName, item);
      await this.reloadLibraryData();
      this.renderLibrary();
      this.showToast(item.shared ? 'Paylaşım listesine eklendi' : 'Paylaşım listesinden çıkarıldı');
    };

    document.getElementById('ctx-trash').onclick = async () => {
      this.closePopover();
      const moveTrash = async () => {
        item.trashed = true;
        await db.put(storeName, item);
        await this.reloadLibraryData();
        this.renderLibrary();
        this.showToast('Çöp kutusuna taşındı');
      };
      if (item.locked && !this.isItemUnlocked(item.id)) {
        this.promptUnlockItem(item, moveTrash);
      } else {
        await moveTrash();
      }
    };
  }

  async createQuickNote() {
    const nb = {
      id: uid('nb'),
      title: `Hızlı Not — ${new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}`,
      folderId: this.currentFolderId,
      coverId: 'ocean-leather',
      defaultTemplate: 'squared',
      defaultPaperColor: 'white',
      defaultOrientation: 'portrait',
      scrollDirection: 'vertical',
      favorite: false,
      shared: false,
      trashed: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pages: [
        {
          id: uid('page'),
          template: 'squared',
          paperColor: 'white',
          orientation: 'portrait',
          bookmarked: false,
          outlineTitle: 'Sayfa 1',
          pdfBgDataUrl: null,
          strokes: [],
          shapes: [],
          tapes: [],
          texts: [],
          images: []
        }
      ]
    };
    await db.put('notebooks', nb);
    await this.reloadLibraryData();
    this.openNotebook(nb.id);
  }

  // ==================== 2. DOCUMENT EDITOR WORKSPACE (4 LAYERS) ====================
  async openNotebook(notebookId) {
    if (this.isDrawing || this.isZoomDrawing) return;
    const request = ++this.notebookOpenRequest;
    try {
      while (this.dirtyNotebookSave) await this.saveActiveNotebook();
      await this.notebookWrite;
    } catch {
      return;
    }
    const nb = await db.get('notebooks', notebookId);
    if (!nb || request !== this.notebookOpenRequest) return;

    if (nb.locked && !this.isItemUnlocked(nb.id)) {
      this.promptUnlockItem(nb, () => this.openNotebook(notebookId));
      return;
    }

    nb.pages.forEach((p) => { p.tapes = p.tapes || []; p.tables = p.tables || []; });

    if (!this.openTabs.includes(notebookId)) {
      this.openTabs.push(notebookId);
    }
    // An edit can arrive while IndexedDB reads the next notebook.
    try {
      while (this.dirtyNotebookSave) await this.saveActiveNotebook();
    } catch {
      return;
    }
    if (request !== this.notebookOpenRequest) return;
    this.activeNotebook = nb;
    this.currentPageIndex = 0;
    this.clearSelection();

    this.libView.classList.add('hidden');
    this.editorView.classList.remove('hidden');

    this.fitPageZoom();
    this.renderTabsBar();
    await this.renderAllPages();
    this.renderTextDocumentMode?.();
    this.updateRulerDOM?.();
    if (this.splitViewOpen) this.renderSplitSecondaryPane?.();
    this.viewport.scrollTop = 0;
    this.flashScrollPagePill();
  }

  getFitPageZoom(pageIndex = this.currentPageIndex) {
    if (!this.activeNotebook) return 1.0;
    const page = this.activeNotebook.pages[pageIndex] || this.activeNotebook.pages[0];
    const dim = getPageDimensions(page?.orientation || 'portrait');
    const vpW = this.viewport?.clientWidth || window.innerWidth;
    // Reserve 32px so a vertical scrollbar never induces an unwanted horizontal scrollbar at 100% zoom
    const availW = Math.max(280, vpW - 32);
    return Math.min(1.65, Math.max(0.45, availW / dim.width));
  }

  fitPageZoom() {
    if (!this.activeNotebook) return;
    if (this.zoomSpringRaf != null) {
      cancelAnimationFrame(this.zoomSpringRaf);
      this.zoomSpringRaf = null;
    }
    this.zoomLevel = this.getFitPageZoom();
    this.updateZoomBadge();
  }

  updateZoomBadge() {
    const badge = document.getElementById('btn-zoom-badge');
    if (badge) {
      const fitZoom = this.getFitPageZoom();
      const relPct = Math.round((this.zoomLevel / Math.max(0.1, fitZoom)) * 100);
      badge.textContent = `${relPct}%`;
      badge.classList.toggle('active', Math.abs(relPct - 100) > 5);
    }
  }

  getPageCanvasDpr(pageIndex = this.currentPageIndex) {
    const baseDpr = Math.min(window.devicePixelRatio || 2, 2.0);
    // Keep base full-page canvases memory-light; high-zoom vector sharpness is rendered by updateCrispZoomTileForCurrentPage
    return pageIndex === this.currentPageIndex ? baseDpr : Math.min(1.3, baseDpr);
  }

  scheduleCrispZoomRerender(delayMs = 70) {
    clearTimeout(this.crispZoomTimer);
    this.crispZoomTimer = setTimeout(() => {
      if (!this.activeNotebook || !this.pageViews.length) return;
      this.scheduleViewportHydration();
      this.updateCrispZoomTileForCurrentPage();
    }, delayMs);
  }

  applyFocalZoom(nextZoom, focalClientX, focalClientY, immediateCrisp = false, allowElasticUnderflow = false) {
    if (!this.activeNotebook || !this.viewport) return;
    if (this.zoomSpringRaf != null && !immediateCrisp) {
      cancelAnimationFrame(this.zoomSpringRaf);
      this.zoomSpringRaf = null;
    }
    const fitZoom = this.getFitPageZoom();
    const minZoom = allowElasticUnderflow ? fitZoom * 0.72 : fitZoom;
    const maxZoom = Math.max(6.0, fitZoom * 5.5);
    const clamped = Math.min(maxZoom, Math.max(minZoom, nextZoom));
    if (Math.abs(clamped - this.zoomLevel) < 0.0015) return;

    const vp = this.viewport;
    const vpRect = vp.getBoundingClientRect();
    const relX = (typeof focalClientX === 'number') ? (focalClientX - vpRect.left) : (vpRect.width * 0.5);
    const relY = (typeof focalClientY === 'number') ? (focalClientY - vpRect.top) : (vpRect.height * 0.5);
    const targetClientX = vpRect.left + relX;
    const targetClientY = vpRect.top + relY;

    const prevZoom = this.zoomLevel;
    const focusView = this.pageViews[this.currentPageIndex];
    const prevPageRect = focusView ? focusView.wrapper.getBoundingClientRect() : null;
    const pageRelX = prevPageRect ? (targetClientX - prevPageRect.left) / prevZoom : null;
    const pageRelY = prevPageRect ? (targetClientY - prevPageRect.top) / prevZoom : null;

    const ratio = clamped / prevZoom;
    const contentX = vp.scrollLeft + relX;
    const contentY = vp.scrollTop + relY;

    // Hide zoom tiles while actively pinching so scaling stays 120fps with zero clipped edges
    if (!immediateCrisp) this.clearAllZoomTiles();

    this.zoomLevel = clamped;
    this.updateAllPageSizesOnZoom();
    this.updateZoomBadge();

    if (focusView && pageRelX !== null && pageRelY !== null) {
      const nextPageRect = focusView.wrapper.getBoundingClientRect();
      const focalNowX = nextPageRect.left + pageRelX * clamped;
      const focalNowY = nextPageRect.top + pageRelY * clamped;
      vp.scrollLeft = Math.max(0, vp.scrollLeft + (focalNowX - targetClientX));
      vp.scrollTop = Math.max(0, vp.scrollTop + (focalNowY - targetClientY));
    } else {
      vp.scrollLeft = Math.max(0, contentX * ratio - relX);
      vp.scrollTop = Math.max(0, contentY * ratio - relY);
    }

    if (immediateCrisp) {
      clearTimeout(this.crispZoomTimer);
      this.renderSinglePageFull(this.currentPageIndex);
      this.scheduleViewportHydration();
      this.updateCrispZoomTileForCurrentPage();
    } else {
      this.scheduleCrispZoomRerender(65);
    }
  }

  // Smooth Goodnotes-style elastic spring-back when user pinches smaller than fit-width and releases
  animateZoomBackToFit(focalClientX, focalClientY) {
    if (!this.activeNotebook || !this.viewport) return;
    if (this.zoomSpringRaf != null) cancelAnimationFrame(this.zoomSpringRaf);
    const startZoom = this.zoomLevel;
    const targetZoom = this.getFitPageZoom();
    if (Math.abs(targetZoom - startZoom) < 0.004) {
      this.applyFocalZoom(targetZoom, focalClientX, focalClientY, true, false);
      return;
    }
    const startTime = performance.now();
    const duration = 210;
    const step = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const z = startZoom + (targetZoom - startZoom) * ease;
      this.zoomSpringRaf = null;
      this.applyFocalZoom(z, focalClientX, focalClientY, false, true);
      if (t < 1) {
        this.zoomSpringRaf = requestAnimationFrame(step);
      } else {
        this.zoomLevel = targetZoom;
        this.updateAllPageSizesOnZoom();
        this.updateZoomBadge();
        this.viewport.scrollLeft = 0;
        this.scheduleCrispZoomRerender(25);
      }
    };
    this.zoomSpringRaf = requestAnimationFrame(step);
  }

  renderTabsBar() {
    this.tabsBar.innerHTML = '';
    for (const tabId of this.openTabs) {
      const cached = tabId === this.activeNotebook?.id
        ? this.activeNotebook
        : this.notebooks.find((n) => n.id === tabId);
      if (!cached) continue;

      const tab = document.createElement('div');
      tab.className = `gn-tab ${tabId === this.activeNotebook?.id ? 'active' : ''}`;
      tab.innerHTML = `
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
        <span class="gn-tab-title">${this.escapeHtml(cached.title)}</span>
        <button class="gn-tab-close" title="Sekmeyi Kapat">✕</button>
      `;
      tab.addEventListener('click', () => {
        if (tabId !== this.activeNotebook?.id) this.openNotebook(tabId);
      });
      tab.querySelector('.gn-tab-close').addEventListener('click', async (e) => {
        e.stopPropagation();
        await this.saveActiveNotebook();
        this.openTabs = this.openTabs.filter((id) => id !== tabId);
        if (this.openTabs.length === 0) {
          this.backToLibrary();
        } else if (tabId === this.activeNotebook?.id) {
          this.openNotebook(this.openTabs[this.openTabs.length - 1]);
        } else {
          this.renderTabsBar();
        }
      });
      this.tabsBar.appendChild(tab);
    }
  }

  async backToLibrary() {
    this.closePopover();
    this.setReadingFocusMode(false);
    this.audioRecorder.stopPlayback();
    if (this.audioRecorder.isRecording) await this.finishAudioRecording();
    const wasDailyPlanner = !!this.isCalendarPlanner?.(this.activeNotebook);
    const closingId = this.activeNotebook?.id;
    await this.saveActiveNotebook();
    if (wasDailyPlanner && closingId) {
      this.openTabs = this.openTabs.filter((id) => id !== closingId);
      this.activeNav = 'calendar';
      document.querySelectorAll('.nav-item[data-nav]').forEach((b) => {
        b.classList.toggle('active', b.dataset.nav === 'calendar');
      });
    }
    await this.reloadLibraryData();
    this.editorView.classList.add('hidden');
    this.libView.classList.remove('hidden');
    this.renderLibrary();
  }

  getPage(idx = this.currentPageIndex) {
    if (!this.activeNotebook) return null;
    return this.activeNotebook.pages[idx] || this.activeNotebook.pages[0];
  }

  getPageView(idx = this.currentPageIndex) {
    return this.pageViews[idx] || this.pageViews[0] || null;
  }

  updateEditorHeaderState() {
    if (!this.activeNotebook) return;
    document.getElementById('editor-doc-title').textContent = this.activeNotebook.title;
    const page = this.getPage(this.currentPageIndex);
    const isBm = !!page?.bookmarked;
    this.navBookmarkBtn.classList.toggle('active', isBm);
    this.navBookmarkIcon.setAttribute('fill', isBm ? 'currentColor' : 'none');
    this.scrollPagePill.textContent = `${this.currentPageIndex + 1} / ${this.activeNotebook.pages.length}`;
  }

  flashScrollPagePill() {
    if (!this.activeNotebook) return;
    this.scrollPagePill.textContent = `${this.currentPageIndex + 1} / ${this.activeNotebook.pages.length}`;
    this.scrollPagePill.classList.add('visible');
    clearTimeout(this.scrollPillTimer);
    this.scrollPillTimer = setTimeout(() => {
      this.scrollPagePill.classList.remove('visible');
    }, 1100);
  }

  scrollToPage(pageIdx, smooth = true) {
    const view = this.pageViews[pageIdx];
    if (!view) return;
    this.currentPageIndex = pageIdx;
    this.scheduleViewportHydration();
    this.updateEditorHeaderState();
    view.wrapper.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
    this.flashScrollPagePill();
  }

  // ==================== BUILD & RENDER VERTICAL MULTI-PAGE STACK (VIRTUALIZED) ====================
  async renderAllPages() {
    if (!this.activeNotebook) return;

    this.viewport.appendChild(this.zoomTargetBox);
    this.viewport.appendChild(this.lassoPill);
    const vRuler = document.getElementById('virtual-ruler');
    if (vRuler) this.viewport.appendChild(vRuler);

    this.pagesStack.innerHTML = '';
    this.pageViews = [];
    this.hydratedPageViews.clear();
    this.currentPageIndex = Math.min(this.currentPageIndex, Math.max(0, this.activeNotebook.pages.length - 1));

    const fragment = document.createDocumentFragment();
    for (let idx = 0; idx < this.activeNotebook.pages.length; idx++) {
      const page = this.activeNotebook.pages[idx];
      page.tapes = page.tapes || [];
      const view = this.createPageViewDOM(idx, page);
      fragment.appendChild(view.wrapper);
      this.pageViews.push(view);
    }

    this.pagesStack.appendChild(fragment);
    this.renderSinglePageFull(this.currentPageIndex);
    this.scheduleViewportHydration();

    this.updateEditorHeaderState();
    this.attachZoomTargetToCurrentPage();
    this.renderZoomWindowCanvas();
  }

  createPageViewDOM(pageIndex, page) {
    const wrapper = document.createElement('div');
    wrapper.className = 'page-stage-wrapper';
    wrapper.dataset.pageIndex = pageIndex;
    const dim = getPageDimensions(page.orientation);
    wrapper.style.width = `${Math.round(dim.width * this.zoomLevel)}px`;
    wrapper.style.height = `${Math.round(dim.height * this.zoomLevel)}px`;

    const bookmarkCorner = document.createElement('div');
    bookmarkCorner.className = `page-bookmark-corner ${page.bookmarked ? '' : 'hidden'}`;
    bookmarkCorner.innerHTML = `<svg viewBox="0 0 24 36" fill="currentColor"><path d="M0 0h24v36l-12-9-12 9z"/></svg>`;

    const interCanvas = document.createElement('canvas');
    interCanvas.className = 'page-layer interaction-canvas-el';
    interCanvas.width = 1;
    interCanvas.height = 1;
    interCanvas.style.width = '100%';
    interCanvas.style.height = '100%';

    wrapper.append(bookmarkCorner, interCanvas);

    const view = {
      pageIndex,
      pageId: page.id,
      wrapper,
      bookmarkCorner,
      interCanvas,
      hydrated: false,
      renderedDpr: 0
    };

    this.bindSinglePageCanvasEvents(view);
    return view;
  }

  mountPageLayers(view) {
    for (const [name, className] of [
      ['paperCanvas', 'paper-canvas-el'], ['hlCanvas', 'page-layer'], ['inkCanvas', 'page-layer']
    ]) {
      const canvas = document.createElement('canvas');
      canvas.className = className;
      canvas.width = canvas.height = 1;
      canvas.style.width = canvas.style.height = '100%';
      view[name] = canvas;
    }
    const zoomDetailCanvas = document.createElement('canvas');
    zoomDetailCanvas.className = 'page-layer zoom-detail-canvas hidden';
    zoomDetailCanvas.width = zoomDetailCanvas.height = 1;
    view.zoomDetailCanvas = zoomDetailCanvas;

    const zoomInterCanvas = document.createElement('canvas');
    zoomInterCanvas.className = 'page-layer zoom-inter-canvas hidden';
    zoomInterCanvas.width = zoomInterCanvas.height = 1;
    view.zoomInterCanvas = zoomInterCanvas;
    view.zoomTile = null;

    view.domOverlay = document.createElement('div');
    view.domOverlay.className = 'page-layer dom-overlay-layer';
    view.interCanvas.before(view.paperCanvas, view.hlCanvas, view.inkCanvas, view.zoomDetailCanvas, view.zoomInterCanvas);
    view.interCanvas.after(view.domOverlay);
  }

  dehydratePageView(pageIndex) {
    const view = this.pageViews[pageIndex];
    if (!view || !view.hydrated) return;
    if (pageIndex === this.currentPageIndex) return;
    if (this.isDrawing && this.drawingPageIndex === pageIndex) return;
    if (this.selection && this.selectionPageIndex === pageIndex) return;

    for (const c of [view.paperCanvas, view.hlCanvas, view.inkCanvas, view.zoomDetailCanvas, view.zoomInterCanvas, view.interCanvas]) {
      if (c) { c.width = 1; c.height = 1; }
    }
    for (const name of ['paperCanvas', 'hlCanvas', 'inkCanvas', 'zoomDetailCanvas', 'zoomInterCanvas', 'domOverlay']) {
      if (view[name]) {
        view[name].remove();
        view[name] = null;
      }
    }
    view.zoomTile = null;
    view.hydrated = false;
    this.hydratedPageViews.delete(view);
    view.pendingPaperImage = null;
    view.playbackThresholds = null;
    view.renderedDpr = 0;
    view.interDirtyRect = null;
  }

  clearZoomTile(view) {
    if (!view || !view.zoomTile) return;
    view.zoomTile = null;
    view.interDirtyRect = null;
    if (view.zoomDetailCanvas) {
      view.zoomDetailCanvas.classList.add('hidden');
      view.zoomDetailCanvas.width = 1;
      view.zoomDetailCanvas.height = 1;
    }
    if (view.zoomInterCanvas) {
      view.zoomInterCanvas.classList.add('hidden');
      view.zoomInterCanvas.width = 1;
      view.zoomInterCanvas.height = 1;
    }
    if (view.hydrated && view.interCanvas) {
      const page = this.getPage(view.pageIndex);
      const dim = getPageDimensions(page?.orientation || 'portrait');
      const dpr = view.renderedDpr || 2;
      const tw = Math.round(dim.width * dpr);
      const th = Math.round(dim.height * dpr);
      if (view.interCanvas.width !== tw) view.interCanvas.width = tw;
      if (view.interCanvas.height !== th) view.interCanvas.height = th;
    }
  }

  clearAllZoomTiles() {
    for (const view of this.hydratedPageViews) {
      if (view.zoomTile) this.clearZoomTile(view);
    }
  }

  strokeIntersectsRect(stroke, rect) {
    const pts = stroke?.points;
    if (!pts || !pts.length) return false;
    const pad = Math.max(12, (stroke.size || 3) * 3);
    const minX = rect.ox - pad, maxX = rect.ox + rect.tw + pad;
    const minY = rect.oy - pad, maxY = rect.oy + rect.th + pad;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) return true;
    }
    return false;
  }

  // Renders the visible zoomed viewport slice at true native Retina (devicePixelRatio * zoomLevel) sharpness — zero blur even at 6x zoom!
  updateCrispZoomTileForCurrentPage() {
    if (!this.activeNotebook || !this.viewport || this.pinchState || this.isDrawing) return;
    const idx = this.currentPageIndex;
    const view = this.pageViews[idx];
    const page = this.getPage(idx);
    if (!view || !page || !view.hydrated || !view.zoomDetailCanvas || !view.zoomInterCanvas) return;

    // Clear stale tiles on non-current pages so GPU memory stays minimal
    for (const other of this.hydratedPageViews) {
      if (other !== view && other.zoomTile) this.clearZoomTile(other);
    }

    const fitZoom = this.getFitPageZoom(idx);
    const zoomThreshold = Math.max(1.22, fitZoom * 1.15);
    if (this.zoomLevel <= zoomThreshold) {
      this.clearZoomTile(view);
      return;
    }

    const dim = getPageDimensions(page.orientation);
    const vpRect = this.viewport.getBoundingClientRect();
    const wrRect = view.wrapper.getBoundingClientRect();
    if (!wrRect.width || !wrRect.height) return;

    const visL = Math.max(0, (vpRect.left - wrRect.left) / this.zoomLevel);
    const visT = Math.max(0, (vpRect.top - wrRect.top) / this.zoomLevel);
    const visR = Math.min(dim.width, (vpRect.right - wrRect.left) / this.zoomLevel);
    const visB = Math.min(dim.height, (vpRect.bottom - wrRect.top) / this.zoomLevel);
    if (visR - visL < 6 || visB - visT < 6) return;

    // Add 30% pan buffer around visible viewport so gentle scrolling stays crisp immediately
    const padX = (visR - visL) * 0.30;
    const padY = (visB - visT) * 0.30;
    const ox = Math.max(0, Math.floor(visL - padX));
    const oy = Math.max(0, Math.floor(visT - padY));
    const ex = Math.min(dim.width, Math.ceil(visR + padX));
    const ey = Math.min(dim.height, Math.ceil(visB + padY));
    const tw = Math.max(1, ex - ox);
    const th = Math.max(1, ey - oy);

    const deviceDpr = Math.min(window.devicePixelRatio || 2, 2.5);
    const desiredDpr = deviceDpr * this.zoomLevel;
    // Stay safely under iPad WebKit canvas dimension/pixel budget while delivering full Retina sharpness up to 6x zoom
    const maxBySide = 3400 / Math.max(tw, th);
    const maxByArea = Math.sqrt(9500000 / (tw * th));
    const tileDpr = Math.max(view.renderedDpr || 2, Math.min(desiredDpr, maxBySide, maxByArea));

    const prev = view.zoomTile;
    if (
      prev &&
      Math.abs(prev.dpr - tileDpr) < 0.25 &&
      visL >= prev.ox + 4 && visR <= prev.ox + prev.tw - 4 &&
      visT >= prev.oy + 4 && visB <= prev.oy + prev.th - 4
    ) {
      return;
    }

    const pxW = Math.max(1, Math.round(tw * tileDpr));
    const pxH = Math.max(1, Math.round(th * tileDpr));
    const leftPct = `${(ox / dim.width) * 100}%`;
    const topPct = `${(oy / dim.height) * 100}%`;
    const widthPct = `${(tw / dim.width) * 100}%`;
    const heightPct = `${(th / dim.height) * 100}%`;

    for (const c of [view.zoomDetailCanvas, view.zoomInterCanvas]) {
      c.style.left = leftPct;
      c.style.top = topPct;
      c.style.width = widthPct;
      c.style.height = heightPct;
      if (c.width !== pxW) c.width = pxW;
      if (c.height !== pxH) c.height = pxH;
      c.classList.remove('hidden');
    }

    // Release base interCanvas backing memory while crisp zoomInterCanvas handles live drawing
    if (view.interCanvas.width !== 1 || view.interCanvas.height !== 1) {
      view.interCanvas.width = 1;
      view.interCanvas.height = 1;
    }

    view.zoomTile = { ox, oy, tw, th, dpr: tileDpr, zoom: this.zoomLevel };
    view.interDirtyRect = null;
    this.paintZoomDetailTile(idx);
  }

  paintZoomDetailTile(pageIndex) {
    const page = this.getPage(pageIndex);
    const view = this.pageViews[pageIndex];
    const tile = view?.zoomTile;
    if (!page || !view || !tile || !view.zoomDetailCanvas) return;

    const dim = getPageDimensions(page.orientation);
    const ctx = view.zoomDetailCanvas.getContext('2d');
    ctx.setTransform(tile.dpr, 0, 0, tile.dpr, -tile.ox * tile.dpr, -tile.oy * tile.dpr);
    ctx.clearRect(tile.ox, tile.oy, tile.tw, tile.th);

    // 1. Crisp paper template or PDF/custom background
    const source = page.pdfBgDataUrl || page.customTemplateDataUrl;
    if (!source) {
      renderPaperTemplate(ctx, dim.width, dim.height, page.template);
    } else {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(tile.ox, tile.oy, tile.tw, tile.th);
      const image = this.pdfBgCache.get(source);
      if (image && image.complete && image.naturalWidth) {
        ctx.drawImage(image, 0, 0, dim.width, dim.height);
      }
    }

    const canSee = (layerId) => !this.isItemLayerVisible || this.isItemLayerVisible(page, layerId);

    // 2. Under-ink highlighters
    for (const s of (page.strokes || [])) {
      if (s.tool !== 'highlighter' || s.overInk) continue;
      if (!canSee(s.layerId) || !this.strokeIntersectsRect(s, tile)) continue;
      drawStroke(ctx, s, this.playbackHighlightMs);
    }

    // 3. Pen strokes
    for (const s of (page.strokes || [])) {
      if (s.tool === 'highlighter') continue;
      if (!canSee(s.layerId) || !this.strokeIntersectsRect(s, tile)) continue;
      drawStroke(ctx, s, this.playbackHighlightMs);
    }

    // 4. Geometric shapes
    for (const sh of (page.shapes || [])) {
      if (!canSee(sh.layerId)) continue;
      drawShape(ctx, sh);
    }

    // 5. Over-ink highlighters
    for (const s of (page.strokes || [])) {
      if (s.tool !== 'highlighter' || !s.overInk) continue;
      if (!canSee(s.layerId) || !this.strokeIntersectsRect(s, tile)) continue;
      drawStroke(ctx, s, this.playbackHighlightMs);
    }

    // 6. Study tapes
    for (const tp of (page.tapes || [])) {
      if (!canSee(tp.layerId)) continue;
      drawTape(ctx, tp);
    }
  }

  scheduleViewportHydration() {
    if (this.hydrationRaf != null) return;
    this.hydrationRaf = requestAnimationFrame(() => {
      this.hydrationRaf = null;
      if (!this.activeNotebook || !this.pageViews.length) return;
      const center = this.currentPageIndex;
      for (const view of this.hydratedPageViews) {
        if (Math.abs(view.pageIndex - center) > 4) this.dehydratePageView(view.pageIndex);
      }

      const start = performance.now();
      let painted = 0;
      for (const offset of [0, 1, -1, 2, -2, 3, -3]) {
        const index = center + offset;
        const view = this.pageViews[index];
        if (!view || (this.isDrawing && this.drawingPageIndex === index)) continue;
        if (view.hydrated && Math.abs(view.renderedDpr - this.getPageCanvasDpr(index)) <= 0.15) continue;
        if (painted >= 2 || (painted && performance.now() - start > 6)) {
          this.scheduleViewportHydration();
          break;
        }
        this.renderSinglePageFull(index);
        painted++;
      }
    });
  }

  renderSinglePageFull(pageIndex) {
    const page = this.activeNotebook?.pages[pageIndex];
    const view = this.pageViews[pageIndex];
    if (!page || !view || (view.hydrated && this.isDrawing && this.drawingPageIndex === pageIndex)) return;

    const dim = getPageDimensions(page.orientation);
    const dpr = this.getPageCanvasDpr(pageIndex);
    if (!view.hydrated) this.mountPageLayers(view);
    view.renderedDpr = dpr;
    view.hydrated = true;
    this.hydratedPageViews.add(view);

    view.wrapper.style.width = Math.round(dim.width * this.zoomLevel) + 'px';
    view.wrapper.style.height = Math.round(dim.height * this.zoomLevel) + 'px';
    view.bookmarkCorner.classList.toggle('hidden', !page.bookmarked);

    const targetW = Math.round(dim.width * dpr);
    const targetH = Math.round(dim.height * dpr);
    const baseCanvases = view.zoomTile
      ? [view.paperCanvas, view.hlCanvas, view.inkCanvas]
      : [view.paperCanvas, view.hlCanvas, view.inkCanvas, view.interCanvas];
    for (const canvas of baseCanvases) {
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;
    }

    this.renderPagePaper(page, view, dim);
    this.redrawPageInk(pageIndex);
    this.renderPageDomOverlays(pageIndex);
    if (pageIndex === this.currentPageIndex && !this.pinchState) {
      this.updateCrispZoomTileForCurrentPage();
    }
  }

  renderPagePaper(page, view, dim) {
    const ctx = view.paperCanvas.getContext('2d');
    const dpr = view.renderedDpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const source = page.pdfBgDataUrl || page.customTemplateDataUrl;
    if (!source) {
      view.pendingPaperImage = null;
      renderPaperTemplate(ctx, dim.width, dim.height, page.template);
      return;
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dim.width, dim.height);
    let image = this.pdfBgCache.get(source);
    if (!image) {
      image = new Image();
      image.src = source;
    }
    this.pdfBgCache.delete(source);
    this.pdfBgCache.set(source, image);
    if (this.pdfBgCache.size > 8) this.pdfBgCache.delete(this.pdfBgCache.keys().next().value);

    if (image.complete) {
      view.pendingPaperImage = null;
      if (image.naturalWidth) ctx.drawImage(image, 0, 0, dim.width, dim.height);
      return;
    }
    if (view.pendingPaperImage === image) return;
    view.pendingPaperImage = image;
    image.addEventListener('load', () => {
      if (!view.hydrated || view.pendingPaperImage !== image || view !== this.pageViews[view.pageIndex]) return;
      this.renderPagePaper(page, view, getPageDimensions(page.orientation));
      if (view.zoomTile) this.paintZoomDetailTile(view.pageIndex);
      if (this.zoomWindowOpen && view.pageIndex === this.currentPageIndex) this.renderZoomWindowCanvas();
    }, { once: true });
  }

  updateAllPageSizesOnZoom() {
    if (!this.activeNotebook) return;
    for (let i = 0; i < this.pageViews.length; i++) {
      const page = this.activeNotebook.pages[i];
      const view = this.pageViews[i];
      const dim = getPageDimensions(page.orientation);
      view.wrapper.style.width = `${Math.round(dim.width * this.zoomLevel)}px`;
      view.wrapper.style.height = `${Math.round(dim.height * this.zoomLevel)}px`;
      const overlay = view.domOverlay?.firstElementChild;
      if (overlay) overlay.style.transform = `scale(${this.zoomLevel})`;
    }
    this.updateLassoPillPosition();
    this.updateZoomTargetOverlay();
  }

  redrawPageInk(pageIndex, playbackOnly = false) {
    const page = this.getPage(pageIndex);
    const view = this.pageViews[pageIndex];
    if (!page || !view || !view.hydrated) return;
    if (!playbackOnly) view.playbackThresholds = null;
    const dim = getPageDimensions(page.orientation);
    const dpr = view.renderedDpr || (view.inkCanvas.width / dim.width) || 2;

    const hctx = view.hlCanvas.getContext('2d');
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hctx.clearRect(0, 0, dim.width, dim.height);

    const ictx = view.inkCanvas.getContext('2d');
    ictx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ictx.clearRect(0, 0, dim.width, dim.height);

    const canSee = (layerId) => !this.isItemLayerVisible || this.isItemLayerVisible(page, layerId);

    for (const s of (page.strokes || [])) {
      if (!canSee(s.layerId)) continue;
      if (s.tool === 'highlighter' && !s.overInk) drawStroke(hctx, s, this.playbackHighlightMs);
      else if (s.tool !== 'highlighter') drawStroke(ictx, s, this.playbackHighlightMs);
    }

    for (const sh of (page.shapes || [])) {
      if (!canSee(sh.layerId)) continue;
      drawShape(ictx, sh);
    }

    // Over-ink highlighters drawn above pen ink when enabled
    for (const s of (page.strokes || [])) {
      if (!canSee(s.layerId)) continue;
      if (s.tool === 'highlighter' && s.overInk) drawStroke(ictx, s, this.playbackHighlightMs);
    }

    for (const tp of (page.tapes || [])) {
      if (!canSee(tp.layerId)) continue;
      drawTape(ictx, tp);
    }

    if (view.zoomTile) this.paintZoomDetailTile(pageIndex);
    this.redrawPageInteraction(pageIndex);
    if (this.zoomWindowOpen && pageIndex === this.currentPageIndex) {
      this.renderZoomWindowCanvas();
    }
  }

  // O(1) incremental draw on pen/shape lift — updates both full-page canvas and active Retina zoom tile with zero flicker
  commitStrokeIncremental(pageIndex, stroke) {
    const page = this.getPage(pageIndex);
    const view = this.pageViews[pageIndex];
    if (!page || !view || !stroke || !view.hydrated) return;
    view.playbackThresholds = null;
    const canSee = !this.isItemLayerVisible || this.isItemLayerVisible(page, stroke.layerId);
    if (canSee) {
      const dim = getPageDimensions(page.orientation);
      const dpr = view.renderedDpr || (view.inkCanvas.width / dim.width) || 2;
      if (stroke.tool === 'highlighter' && !stroke.overInk) {
        const hctx = view.hlCanvas.getContext('2d');
        hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawStroke(hctx, stroke, this.playbackHighlightMs);
      } else {
        const ictx = view.inkCanvas.getContext('2d');
        ictx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawStroke(ictx, stroke, this.playbackHighlightMs);
        if (page.tapes?.length) {
          for (const tp of page.tapes) {
            if (!this.isItemLayerVisible || this.isItemLayerVisible(page, tp.layerId)) drawTape(ictx, tp);
          }
        }
      }

      if (view.zoomTile && view.zoomDetailCanvas) {
        if (stroke.tool === 'highlighter' && !stroke.overInk) {
          // Under-ink highlighter sits below ink, so repaint the crisp tile cleanly
          this.paintZoomDetailTile(pageIndex);
        } else {
          const tile = view.zoomTile;
          const zctx = view.zoomDetailCanvas.getContext('2d');
          zctx.setTransform(tile.dpr, 0, 0, tile.dpr, -tile.ox * tile.dpr, -tile.oy * tile.dpr);
          drawStroke(zctx, stroke, this.playbackHighlightMs);
          if (page.tapes?.length) {
            for (const tp of page.tapes) {
              if (!this.isItemLayerVisible || this.isItemLayerVisible(page, tp.layerId)) drawTape(zctx, tp);
            }
          }
        }
      }
    }
    this.redrawPageInteraction(pageIndex);
    if (this.zoomWindowOpen && pageIndex === this.currentPageIndex) {
      this.renderZoomWindowCanvas();
    }
  }

  commitShapeIncremental(pageIndex, shape) {
    const page = this.getPage(pageIndex);
    const view = this.pageViews[pageIndex];
    if (!page || !view || !shape || !view.hydrated) return;
    const canSee = !this.isItemLayerVisible || this.isItemLayerVisible(page, shape.layerId);
    if (canSee) {
      const dim = getPageDimensions(page.orientation);
      const dpr = view.renderedDpr || (view.inkCanvas.width / dim.width) || 2;
      const ictx = view.inkCanvas.getContext('2d');
      ictx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawShape(ictx, shape);
      if (page.tapes?.length) {
        for (const tp of page.tapes) {
          if (!this.isItemLayerVisible || this.isItemLayerVisible(page, tp.layerId)) drawTape(ictx, tp);
        }
      }
      if (view.zoomTile && view.zoomDetailCanvas) {
        const tile = view.zoomTile;
        const zctx = view.zoomDetailCanvas.getContext('2d');
        zctx.setTransform(tile.dpr, 0, 0, tile.dpr, -tile.ox * tile.dpr, -tile.oy * tile.dpr);
        drawShape(zctx, shape);
        if (page.tapes?.length) {
          for (const tp of page.tapes) {
            if (!this.isItemLayerVisible || this.isItemLayerVisible(page, tp.layerId)) drawTape(zctx, tp);
          }
        }
      }
    }
    this.redrawPageInteraction(pageIndex);
    if (this.zoomWindowOpen && pageIndex === this.currentPageIndex) {
      this.renderZoomWindowCanvas();
    }
  }

  schedulePageInteraction(pageIndex, refreshZoom = false) {
    const view = this.pageViews[pageIndex];
    if (!view?.hydrated) return;
    view.refreshZoomPreview ||= refreshZoom;
    if (view.interactionFrame != null) return;
    view.interactionFrame = requestAnimationFrame(() => {
      view.interactionFrame = null;
      if (this.pageViews[pageIndex] !== view || !view.hydrated) return;
      const refresh = view.refreshZoomPreview;
      this.redrawPageInteraction(pageIndex);
      if (refresh && pageIndex === this.currentPageIndex) this.renderZoomWindowCanvas();
    });
  }

  redrawPageInteraction(pageIndex) {
    const page = this.getPage(pageIndex);
    const view = this.pageViews[pageIndex];
    if (!page || !view || !view.hydrated) return;
    if (view.interactionFrame != null) cancelAnimationFrame(view.interactionFrame);
    view.interactionFrame = null;
    view.refreshZoomPreview = false;
    const dim = getPageDimensions(page.orientation);
    const tile = view.zoomTile;
    let ctx;
    if (tile && view.zoomInterCanvas) {
      ctx = view.zoomInterCanvas.getContext('2d');
      ctx.setTransform(tile.dpr, 0, 0, tile.dpr, -tile.ox * tile.dpr, -tile.oy * tile.dpr);
    } else {
      const dpr = view.renderedDpr || (view.interCanvas.width / dim.width) || 2;
      ctx = view.interCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const hasOverlay = !!(
      (this.currentTape && this.drawingPageIndex === pageIndex) ||
      (this.lassoPoints.length > 1 && this.selectionPageIndex === pageIndex) ||
      (this.selection?.bounds && this.selectionPageIndex === pageIndex) ||
      this.laserPageIndex === pageIndex
    );

    if (view.interDirtyRect && !hasOverlay) {
      const r = view.interDirtyRect;
      ctx.clearRect(r.x, r.y, r.w, r.h);
    } else if (tile) {
      ctx.clearRect(tile.ox, tile.oy, tile.tw, tile.th);
    } else {
      ctx.clearRect(0, 0, dim.width, dim.height);
    }
    view.interDirtyRect = null;

    if (this.currentStroke && this.drawingPageIndex === pageIndex) {
      drawStroke(ctx, this.currentStroke);
      if (!hasOverlay) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const pt of this.currentStroke.points) {
          if (pt.x < minX) minX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y > maxY) maxY = pt.y;
        }
        const pad = Math.max(18, (this.currentStroke.size || 4) * 3.5);
        view.interDirtyRect = {
          x: Math.max(0, minX - pad),
          y: Math.max(0, minY - pad),
          w: (maxX - minX) + pad * 2,
          h: (maxY - minY) + pad * 2
        };
      }
    }

    if (this.currentTape && this.drawingPageIndex === pageIndex) {
      drawTape(ctx, this.currentTape);
    }

    if (this.lassoPoints.length > 1 && this.selectionPageIndex === pageIndex) {
      ctx.save();
      ctx.strokeStyle = '#007AFF';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(this.lassoPoints[0].x, this.lassoPoints[0].y);
      for (let i = 1; i < this.lassoPoints.length; i++) ctx.lineTo(this.lassoPoints[i].x, this.lassoPoints[i].y);
      ctx.stroke();
      ctx.restore();
    }

    if (this.selection?.bounds && this.selectionPageIndex === pageIndex) {
      const b = this.selection.bounds;
      ctx.save();
      ctx.strokeStyle = '#007AFF';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.setLineDash([]);
      ctx.fillStyle = '#007AFF';
      ctx.beginPath();
      ctx.arc(b.x + b.w, b.y + b.h, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    if (this.laserPageIndex === pageIndex) {
      const lCol = this.laserColor || '#FF3B30';
      const now = performance.now();
      for (const tr of this.laserTrails) {
        const age = tr.releasedAt ? (now - tr.releasedAt) : 0;
        const alpha = tr.releasedAt ? Math.max(0, 1 - age / 1300) : 1;
        if (alpha <= 0 || tr.points.length < 2) continue;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.shadowColor = lCol;
        ctx.shadowBlur = 14;
        ctx.strokeStyle = lCol;
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(tr.points[0].x, tr.points[0].y);
        for (let i = 1; i < tr.points.length; i++) ctx.lineTo(tr.points[i].x, tr.points[i].y);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.restore();
      }

      if (this.laserDot) {
        ctx.save();
        ctx.shadowColor = lCol;
        ctx.shadowBlur = 18;
        ctx.fillStyle = lCol;
        ctx.beginPath();
        ctx.arc(this.laserDot.x, this.laserDot.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(this.laserDot.x, this.laserDot.y, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  renderPageDomOverlays(pageIndex) {
    const page = this.getPage(pageIndex);
    const view = this.pageViews[pageIndex];
    if (!page || !view || !view.hydrated) return;
    const dim = getPageDimensions(page.orientation);

    view.domOverlay.innerHTML = '';
    const inner = document.createElement('div');
    inner.style.width = `${dim.width}px`;
    inner.style.height = `${dim.height}px`;
    inner.style.transform = `scale(${this.zoomLevel})`;
    inner.style.transformOrigin = '0 0';
    inner.style.position = 'relative';
    inner.style.pointerEvents = 'none';

    // Interactive PDF Form Fields & Selectable PDF Text (when in Reading Mode or Lasso/Text)
    for (const ff of (page.pdfFormFields || [])) {
      if (ff.fieldType === 'checkbox') {
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.className = 'pdf-form-input';
        chk.checked = !!ff.checked;
        chk.style.left = `${ff.x}px`;
        chk.style.top = `${ff.y}px`;
        chk.style.width = `${ff.w}px`;
        chk.style.height = `${ff.h}px`;
        chk.onchange = () => { ff.checked = chk.checked; this.scheduleSave(); };
        inner.appendChild(chk);
      } else {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'pdf-form-input';
        inp.value = ff.value || '';
        inp.placeholder = ff.name || '';
        inp.style.left = `${ff.x}px`;
        inp.style.top = `${ff.y}px`;
        inp.style.width = `${ff.w}px`;
        inp.style.height = `${ff.h}px`;
        inp.oninput = () => { ff.value = inp.value; this.scheduleSave(); };
        inner.appendChild(inp);
      }
    }

    if (this.readOnly && page.pdfTextItems?.length) {
      for (const ti of page.pdfTextItems) {
        const sp = document.createElement('span');
        sp.className = 'pdf-selectable-span';
        sp.style.left = `${ti.x}px`;
        sp.style.top = `${ti.y}px`;
        sp.style.fontSize = `${ti.h}px`;
        sp.textContent = ti.str;
        inner.appendChild(sp);
      }
    }

    for (const imgItem of (page.images || [])) {
      if (this.isItemLayerVisible && !this.isItemLayerVisible(page, imgItem.layerId)) continue;
      const wrap = document.createElement('div');
      wrap.className = `canvas-image-item selected${imgItem.mathLatex ? ' math-formula-item' : ''}`;
      wrap.style.left = `${imgItem.x}px`;
      wrap.style.top = `${imgItem.y}px`;
      wrap.style.width = `${imgItem.w}px`;
      wrap.style.height = `${imgItem.h}px`;
      if (imgItem.rotation) wrap.style.transform = `rotate(${imgItem.rotation}deg)`;

      const img = document.createElement('img');
      img.src = imgItem.src;
      if (imgItem.mask === 'circle') img.style.borderRadius = '50%';
      else if (imgItem.mask === 'rounded') img.style.borderRadius = '22px';
      if (imgItem.cropInset) img.style.clipPath = `inset(${imgItem.cropInset})`;
      wrap.appendChild(img);

      if (this.readOnly && imgItem.linkTarget) {
        wrap.style.pointerEvents = 'auto';
        wrap.style.cursor = 'pointer';
        wrap.onclick = () => this.followItemLink(imgItem.linkTarget);
      } else if (!this.readOnly && (this.activeTool === 'lasso' || this.activeTool === 'text')) {
        wrap.style.pointerEvents = 'auto';
        const miniBar = document.createElement('div');
        miniBar.className = 'img-mini-bar';
        miniBar.innerHTML = `
          <button data-im-act="rot" title="Döndür">↻</button>
          <button data-im-act="mask" title="Maskele / Şekil Ver">◯</button>
          <button data-im-act="crop" title="Kırp">✂</button>
          <button data-im-act="rembg" title="Arka Planı Sil (Sticker)">🪄</button>
          <button data-im-act="saveel" title="Öğelere Kaydet">⭐</button>
          ${imgItem.mathLatex ? `<button data-im-act="editmath" title="Formülü Düzenle">∑</button>` : ''}
          <button data-im-act="link" title="Bağlantı Ekle">🔗</button>
        `;
        miniBar.querySelectorAll('button').forEach((mb) => {
          mb.onpointerdown = async (ev) => {
            ev.stopPropagation();
            const a = mb.dataset.imAct;
            if (a === 'rot') {
              imgItem.rotation = ((imgItem.rotation || 0) + 15) % 360;
            } else if (a === 'mask') {
              const modes = ['none', 'rounded', 'circle'];
              imgItem.mask = modes[(modes.indexOf(imgItem.mask || 'none') + 1) % modes.length];
            } else if (a === 'crop') {
              imgItem.cropInset = imgItem.cropInset ? null : '10% 10% 10% 10%';
            } else if (a === 'rembg') {
              this.openBgRemoverModal(imgItem.src, (newUrl) => {
                this.pushUndoSnapshot(pageIndex);
                imgItem.src = newUrl;
                this.renderPageDomOverlays(pageIndex);
                this.scheduleSave();
              });
              return;
            } else if (a === 'saveel') {
              const elItem = { id: uid('el'), createdAt: Date.now(), dataUrl: imgItem.src };
              await db.put('elements', elItem);
              this.customElements.push(elItem);
              this.showToast('⭐ Öğeler (Elements) koleksiyonuna eklendi');
              return;
            } else if (a === 'editmath') {
              this.openMathFormulaPopover(mb, imgItem, false);
              return;
            } else if (a === 'link') {
              const lnk = prompt('Sayfa numarası (örn: 2) veya Web URL girin:', imgItem.linkTarget || 'https://');
              if (lnk !== null) imgItem.linkTarget = lnk.trim();
            }
            this.renderPageDomOverlays(pageIndex);
            this.scheduleSave();
          };
        });
        wrap.appendChild(miniBar);
        const delBtn = document.createElement('button');
        delBtn.className = 'item-delete-handle';
        delBtn.textContent = '✕';
        delBtn.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          this.pushUndoSnapshot(pageIndex);
          page.images = page.images.filter((i) => i.id !== imgItem.id);
          this.renderPageDomOverlays(pageIndex);
          this.scheduleSave();
        });

        const resHandle = document.createElement('div');
        resHandle.className = 'item-resize-handle';
        this.makeResizable(resHandle, imgItem, pageIndex, () => {
          wrap.style.width = `${imgItem.w}px`;
          wrap.style.height = `${imgItem.h}px`;
        });

        wrap.append(delBtn, resHandle);
        this.makeDraggable(wrap, imgItem, pageIndex);
      } else {
        wrap.style.borderColor = 'transparent';
        wrap.style.pointerEvents = 'none';
      }

      inner.appendChild(wrap);
    }

    for (const txtItem of (page.texts || [])) {
      const box = document.createElement('div');
      box.className = 'canvas-text-item';
      box.contentEditable = (!this.readOnly && this.activeTool === 'text') ? 'true' : 'false';
      box.style.left = `${txtItem.x}px`;
      box.style.top = `${txtItem.y}px`;
      box.style.width = `${txtItem.width || 240}px`;
      box.style.fontSize = `${txtItem.fontSize || 17}px`;
      box.style.fontFamily = txtItem.fontFamily || this.textFont;
      box.style.fontWeight = txtItem.fontWeight || '400';
      box.style.fontStyle = txtItem.fontStyle || 'normal';
      box.style.textAlign = txtItem.align || 'left';
      box.style.color = txtItem.color || '#000000';
      box.style.background = txtItem.bgColor || 'transparent';
      box.style.borderColor = txtItem.borderColor || 'transparent';
      box.style.pointerEvents = (!this.readOnly && this.activeTool === 'text') ? 'auto' : 'none';
      box.textContent = txtItem.text || '';

      box.addEventListener('focus', () => {
        this.focusedTextModel = txtItem;
        this.focusedTextPageIdx = pageIndex;
      });

      box.addEventListener('input', () => {
        txtItem.text = box.innerText;
        this.scheduleSave();
      });

      box.addEventListener('blur', () => {
        if (!txtItem.text || !txtItem.text.trim()) {
          page.texts = page.texts.filter((t) => t.id !== txtItem.id);
          this.renderPageDomOverlays(pageIndex);
        }
        this.scheduleSave();
      });

      if (!this.readOnly && this.activeTool === 'text') {
        const del = document.createElement('button');
        del.className = 'item-delete-handle';
        del.contentEditable = 'false';
        del.textContent = '✕';
        del.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          this.pushUndoSnapshot(pageIndex);
          page.texts = page.texts.filter((t) => t.id !== txtItem.id);
          this.renderPageDomOverlays(pageIndex);
          this.scheduleSave();
        });
        box.appendChild(del);
      }

      inner.appendChild(box);
    }

    this.renderPageTablesDOM?.(pageIndex, inner);
    view.domOverlay.appendChild(inner);
  }

  // ==================== SCROLL PILL & PULL-TO-CREATE-PAGE ====================
  isViewportAtBottom() {
    const vp = this.viewport;
    return vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 12;
  }

  updatePullVisual(px) {
    this.pullDistance = Math.max(0, px);
    const pct = Math.min(100, Math.round((this.pullDistance / PULL_THRESHOLD_PX) * 100));
    this.pullFill.style.width = `${pct}%`;

    if (pct >= 100) {
      this.pullZone.classList.add('ready', 'pulling');
      this.pullLabel.textContent = 'Bırakarak Sayfa Ekle';
      if (this.pullGhost) this.pullGhost.style.height = '110px';
    } else if (pct > 5) {
      this.pullZone.classList.remove('ready');
      this.pullZone.classList.add('pulling');
      this.pullLabel.textContent = 'Bırakarak Sayfa Ekle';
      if (this.pullGhost) this.pullGhost.style.height = `${Math.round((pct / 100) * 105)}px`;
    } else {
      this.pullZone.classList.remove('ready', 'pulling');
      this.pullLabel.textContent = 'Yeni sayfa için aşağı çekin';
      if (this.pullGhost) this.pullGhost.style.height = '0px';
    }
  }

  async triggerPulledNewPage() {
    if (!this.activeNotebook || Date.now() < this.pullCooldownUntil) {
      this.updatePullVisual(0);
      return;
    }
    this.pullCooldownUntil = Date.now() + 850;
    this.updatePullVisual(0);

    const lastPage = this.activeNotebook.pages[this.activeNotebook.pages.length - 1];
    const tpl = normalizeTemplateId(lastPage?.template || this.activeNotebook.defaultTemplate || 'squared');
    const newIndex = this.activeNotebook.pages.length;

    const newPage = {
      id: uid('page'),
      template: tpl,
      paperColor: 'white',
      orientation: lastPage?.orientation || this.activeNotebook.defaultOrientation || 'portrait',
      bookmarked: false,
      outlineTitle: `Sayfa ${newIndex + 1}`,
      pdfBgDataUrl: null,
      strokes: [],
      shapes: [],
      tapes: [],
      texts: [],
      images: []
    };

    this.activeNotebook.pages.push(newPage);
    const view = this.createPageViewDOM(newIndex, newPage);
    this.pagesStack.appendChild(view.wrapper);
    this.pageViews.push(view);
    await this.renderSinglePageFull(newIndex);
    this.currentPageIndex = newIndex;
    this.updateEditorHeaderState();
    this.attachZoomTargetToCurrentPage();
    await this.saveActiveNotebook();

    view.wrapper.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.flashScrollPagePill();
  }

  findViewportPage() {
    const horizontal = this.pageLayoutMode === 'horizontal';
    const startEdge = horizontal ? 'left' : 'top';
    const endEdge = horizontal ? 'right' : 'bottom';
    const vp = this.viewport.getBoundingClientRect();
    const anchor = vp[startEdge] + vp[horizontal ? 'width' : 'height'] * 0.42;
    const rectAt = (index) => this.pageViews[index].wrapper.getBoundingClientRect();

    if (this.pageLayoutMode === 'two-page') {
      // A wrapped row can contain pages with different heights.
      let best = this.currentPageIndex;
      let distance = Infinity;
      for (let index = 0; index < this.pageViews.length; index++) {
        const rect = rectAt(index);
        if (anchor >= rect.top && anchor <= rect.bottom) return index;
        const d = Math.min(Math.abs(anchor - rect.top), Math.abs(anchor - rect.bottom));
        if (d < distance) {
          distance = d;
          best = index;
        }
      }
      return best;
    }

    let low = 0;
    let high = this.pageViews.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (rectAt(mid)[endEdge] < anchor) low = mid + 1;
      else high = mid;
    }
    if (low === this.pageViews.length) return low - 1;
    const nextStart = rectAt(low)[startEdge];
    if (low > 0 && anchor < nextStart && anchor - rectAt(low - 1)[endEdge] <= nextStart - anchor) return low - 1;
    return low;
  }

  bindViewportScrollAndPull() {
    this.viewport.addEventListener('scroll', () => {
      if (this.viewportScrollFrame != null) return;
      this.viewportScrollFrame = requestAnimationFrame(() => {
        this.viewportScrollFrame = null;
        if (!this.pageViews.length || this.editorView.classList.contains('hidden')) return;
        const bestIdx = this.findViewportPage();
        if (bestIdx !== this.currentPageIndex) {
          this.currentPageIndex = bestIdx;
          this.scheduleViewportHydration();
          this.updateEditorHeaderState();
          this.attachZoomTargetToCurrentPage();
          if (this.zoomWindowOpen) this.renderZoomWindowCanvas();
        }
        // Recenter high-DPI Retina zoom tile smoothly when user scrolls past its buffered edge
        const activeView = this.pageViews[this.currentPageIndex];
        if (activeView?.zoomTile && !this.pinchState && !this.isDrawing) {
          const vpRect = this.viewport.getBoundingClientRect();
          const wrRect = activeView.wrapper.getBoundingClientRect();
          const visL = Math.max(0, (vpRect.left - wrRect.left) / this.zoomLevel);
          const visT = Math.max(0, (vpRect.top - wrRect.top) / this.zoomLevel);
          const visR = (vpRect.right - wrRect.left) / this.zoomLevel;
          const visB = (vpRect.bottom - wrRect.top) / this.zoomLevel;
          const t = activeView.zoomTile;
          if (visL < t.ox + 6 || visT < t.oy + 6 || visR > t.ox + t.tw - 6 || visB > t.oy + t.th - 6) {
            this.scheduleCrispZoomRerender(80);
          }
        }
        this.flashScrollPagePill();
      });
    }, { passive: true });

    this.viewport.addEventListener('wheel', (e) => {
      if (!this.activeNotebook) return;
      // Trackpad pinch-to-zoom or Ctrl+Wheel zoom
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const zoomFactor = Math.exp(-e.deltaY * 0.0045);
        this.applyFocalZoom(this.zoomLevel * zoomFactor, e.clientX, e.clientY, false);
        return;
      }
      if (this.readOnly) return;
      if (e.deltaY > 0 && this.isViewportAtBottom()) {
        if (Date.now() < this.pullCooldownUntil) return;
        this.updatePullVisual(this.pullDistance + e.deltaY * 0.38);
        clearTimeout(this.wheelDecayTimer);
        if (this.pullDistance >= PULL_THRESHOLD_PX) {
          this.triggerPulledNewPage();
        } else {
          this.wheelDecayTimer = setTimeout(() => this.updatePullVisual(0), 380);
        }
      } else if (e.deltaY < 0 && this.pullDistance > 0) {
        this.updatePullVisual(0);
      }
    }, { passive: false });

    // Native iPadOS Two-Finger Focal Pinch-to-Zoom + Pan anywhere in Viewport
    const preventSafariGesture = (ge) => {
      if (this.activeNotebook) ge.preventDefault();
    };
    this.viewport.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    this.viewport.addEventListener('gesturechange', preventSafariGesture, { passive: false });

    this.viewport.addEventListener('touchstart', (e) => {
      if (!this.activeNotebook) return;
      const touches = Array.from(e.touches);
      const hasStylus = touches.some((t) => t.touchType === 'stylus');
      const penActiveRecently = (this.isDrawing && this.activePointerType === 'pen') || (performance.now() - this.lastPenEventAt < 450);
      if (hasStylus || penActiveRecently) {
        this.pinchState = null;
        return;
      }
      const directTouches = touches.filter((t) => t.touchType !== 'stylus');
      if (directTouches.length >= 2) {
        e.preventDefault();
        // Cancel any single-finger pan or accidental non-pen touch stroke immediately
        this.touchPointers.clear();
        if (this.isDrawing && this.activePointerType !== 'pen' && this.currentStroke && this.currentStroke.points.length < 4) {
          this.currentStroke = null;
          this.isDrawing = false;
          this.redrawPageInteraction(this.drawingPageIndex);
        }
        const t0 = directTouches[0];
        const t1 = directTouches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const midX = (t0.clientX + t1.clientX) * 0.5;
        const midY = (t0.clientY + t1.clientY) * 0.5;
        this.pinchState = {
          lastDist: Math.max(12, dist),
          lastMidX: midX,
          lastMidY: midY,
          moved: false,
          maxFingers: directTouches.length,
          startedAt: Date.now()
        };
      }
    }, { passive: false });

    this.viewport.addEventListener('touchmove', (e) => {
      if (!this.activeNotebook || !this.pinchState) return;
      const touches = Array.from(e.touches);
      if (touches.some((t) => t.touchType === 'stylus') || (this.isDrawing && this.activePointerType === 'pen')) {
        this.pinchState = null;
        return;
      }
      const directTouches = touches.filter((t) => t.touchType !== 'stylus');
      if (directTouches.length >= 2) {
        e.preventDefault();
        const t0 = directTouches[0];
        const t1 = directTouches[1];
        const dist = Math.max(12, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
        const midX = (t0.clientX + t1.clientX) * 0.5;
        const midY = (t0.clientY + t1.clientY) * 0.5;

        const scaleFactor = dist / this.pinchState.lastDist;
        const panDx = midX - this.pinchState.lastMidX;
        const panDy = midY - this.pinchState.lastMidY;

        if (Math.abs(dist - this.pinchState.lastDist) > 2.5 || Math.hypot(panDx, panDy) > 3) {
          this.pinchState.moved = true;
        }

        // First pan with two-finger midpoint delta, then focal-zoom around midpoint with rubber-band damping below fit-width
        this.viewport.scrollLeft -= panDx;
        this.viewport.scrollTop -= panDy;
        const fitZoom = this.getFitPageZoom();
        let nextZoom = this.zoomLevel * scaleFactor;
        if (nextZoom < fitZoom && scaleFactor < 1) {
          const dampedFactor = 1 - (1 - scaleFactor) * 0.45;
          nextZoom = this.zoomLevel * dampedFactor;
        }
        this.applyFocalZoom(nextZoom, midX, midY, false, true);

        this.pinchState.lastDist = dist;
        this.pinchState.lastMidX = midX;
        this.pinchState.lastMidY = midY;
        this.pinchState.maxFingers = Math.max(this.pinchState.maxFingers, directTouches.length);
      }
    }, { passive: false });

    const finishPinch = (e) => {
      if (!this.pinchState) return;
      if (e.touches.length < 2) {
        const st = this.pinchState;
        this.pinchState = null;
        const fitZoom = this.getFitPageZoom();
        if (this.zoomLevel < fitZoom * 0.995) {
          this.animateZoomBackToFit(st.lastMidX, st.lastMidY);
        } else if (st.moved) {
          this.scheduleCrispZoomRerender(55);
        }
      }
    };
    this.viewport.addEventListener('touchend', finishPinch, { passive: false });
    this.viewport.addEventListener('touchcancel', finishPinch, { passive: false });

    let zoneDragging = false, zoneStartY = 0;
    this.pullZone.addEventListener('pointerdown', (e) => {
      if (this.readOnly) return;
      zoneDragging = true;
      zoneStartY = e.clientY;
      this.pullZone.setPointerCapture(e.pointerId);
    });
    this.pullZone.addEventListener('pointermove', (e) => {
      if (!zoneDragging) return;
      this.updatePullVisual(Math.abs(e.clientY - zoneStartY) * 1.3);
    });
    this.pullZone.addEventListener('pointerup', () => {
      if (!zoneDragging) return;
      zoneDragging = false;
      if (this.pullDistance >= PULL_THRESHOLD_PX * 0.85) this.triggerPulledNewPage();
      else this.updatePullVisual(0);
    });
  }

  // ==================== UNDO / REDO & PERSISTENCE ====================
  snapshotPageState(page, deepGeometry = false) {
    const strokes = deepGeometry
      ? (page.strokes || []).map((s) => ({ ...s, points: s.points ? s.points.map((p) => ({ ...p })) : [] }))
      : (page.strokes || []).slice();
    const shapes = deepGeometry
      ? (page.shapes || []).map((sh) => ({ ...sh, vertices: sh.vertices ? sh.vertices.map((v) => ({ ...v })) : undefined }))
      : (page.shapes || []).slice();
    const tapes = (page.tapes || []).map((tp) => (
      deepGeometry && tp.points ? { ...tp, points: tp.points.map((p) => ({ ...p })) } : { ...tp }
    ));
    return {
      strokes,
      shapes,
      tapes,
      texts: (page.texts || []).map((t) => ({ ...t })),
      tables: page.tables?.length ? structuredClone(page.tables) : [],
      images: (page.images || []).map((im) => ({ ...im }))
    };
  }

  pushUndoSnapshot(pageIndex = this.currentPageIndex, deepGeometry = false) {
    const page = this.getPage(pageIndex);
    if (!page) return;
    this.pushPageUndoState(page.id, this.snapshotPageState(page, deepGeometry));
  }

  pushPageUndoState(pageId, state) {
    if (!this.undoStacks.has(pageId)) this.undoStacks.set(pageId, []);
    const stack = this.undoStacks.get(pageId);
    stack.push(state);
    if (stack.length > 35) stack.shift();
    this.redoStacks.set(pageId, []);
  }

  undo() {
    this.cancelNeatWordQueue();
    const idx = this.currentPageIndex;
    const page = this.getPage(idx);
    if (!page) return;
    const stack = this.undoStacks.get(page.id) || [];
    if (!stack.length) {
      this.showToast('Geri alınacak işlem yok');
      return;
    }
    const redo = this.redoStacks.get(page.id) || [];
    redo.push(this.snapshotPageState(page, true));
    this.redoStacks.set(page.id, redo);

    const prev = this.snapshotPageState(stack.pop(), false);
    page.strokes = prev.strokes;
    page.shapes = prev.shapes;
    page.tapes = prev.tapes;
    page.texts = prev.texts;
    page.tables = prev.tables;
    page.images = prev.images;
    this.clearSelection();
    this.redrawPageInk(idx);
    this.renderPageDomOverlays(idx);
    this.scheduleSave();
  }

  redo() {
    this.cancelNeatWordQueue();
    const idx = this.currentPageIndex;
    const page = this.getPage(idx);
    if (!page) return;
    const redo = this.redoStacks.get(page.id) || [];
    if (!redo.length) {
      this.showToast('Yinelenecek işlem yok');
      return;
    }
    const stack = this.undoStacks.get(page.id) || [];
    stack.push(this.snapshotPageState(page, true));
    this.undoStacks.set(page.id, stack);

    const next = this.snapshotPageState(redo.pop(), false);
    page.strokes = next.strokes;
    page.shapes = next.shapes;
    page.tapes = next.tapes;
    page.texts = next.texts;
    page.tables = next.tables;
    page.images = next.images;
    this.clearSelection();
    this.redrawPageInk(idx);
    this.renderPageDomOverlays(idx);
    this.scheduleSave();
  }

  scheduleSave() {
    this.dirtyNotebookSave = true;
    clearTimeout(this.saveDebounce);
    const tryFlush = () => {
      if (this.isDrawing || this.isZoomDrawing || (performance.now() - this.lastPenEventAt < 1400)) {
        this.saveDebounce = setTimeout(tryFlush, 1200);
        return;
      }
      this.saveActiveNotebook().catch(() => {});
    };
    this.saveDebounce = setTimeout(tryFlush, 1800);
  }

  async saveActiveNotebook() {
    clearTimeout(this.saveDebounce);
    const notebook = this.activeNotebook;
    if (!notebook) return;
    this.dirtyNotebookSave = false;
    notebook.updatedAt = Date.now();
    const write = this.notebookWrite.catch(() => {}).then(() => db.put('notebooks', notebook));
    this.notebookWrite = write;
    try {
      await write;
      const idx = this.notebooks.findIndex((n) => n.id === notebook.id);
      if (idx !== -1) this.notebooks[idx] = notebook;
      this.icloudBackup?.scheduleAutoMirror();
    } catch (error) {
      if (this.activeNotebook === notebook) this.dirtyNotebookSave = true;
      this.showToast('Defter kaydedilemedi. Depolamayı kontrol edip yeniden deneyin.');
      throw error;
    }
  }

  makeDraggable(el, model, pageIndex) {
    let startX = 0, startY = 0, origX = 0, origY = 0, dragging = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.classList.contains('item-resize-handle') || e.target.classList.contains('item-delete-handle')) return;
      e.stopPropagation();
      this.pushUndoSnapshot(pageIndex);
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origX = model.x;
      origY = model.y;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      model.x = origX + (e.clientX - startX) / this.zoomLevel;
      model.y = origY + (e.clientY - startY) / this.zoomLevel;
      el.style.left = `${model.x}px`;
      el.style.top = `${model.y}px`;
    });
    el.addEventListener('pointerup', () => {
      if (dragging) { dragging = false; this.scheduleSave(); }
    });
  }

  makeResizable(handle, model, pageIndex, onUpdate) {
    let startX = 0, startY = 0, origW = 0, origH = 0, resizing = false;
    handle.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.pushUndoSnapshot(pageIndex);
      resizing = true;
      startX = e.clientX;
      startY = e.clientY;
      origW = model.w;
      origH = model.h;
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', (e) => {
      if (!resizing) return;
      model.w = Math.max(40, origW + (e.clientX - startX) / this.zoomLevel);
      model.h = Math.max(40, origH + (e.clientY - startY) / this.zoomLevel);
      onUpdate();
    });
    handle.addEventListener('pointerup', () => {
      if (resizing) { resizing = false; this.scheduleSave(); }
    });
  }

  // ==================== LAYER 1, 2, 3 CONTROLS & DYNAMIC RIGHT GROUP ====================
  setReadingFocusMode(enabled) {
    this.readOnly = enabled;
    this.editorChrome.classList.toggle('hidden', enabled);
    this.exitFocusBtn.classList.toggle('hidden', !enabled);
    if (enabled && this.zoomWindowOpen) {
      this.zoomDock.classList.add('hidden');
      this.zoomTargetBox.classList.add('hidden');
    } else if (!enabled && this.zoomWindowOpen) {
      this.zoomDock.classList.remove('hidden');
      this.zoomTargetBox.classList.remove('hidden');
    }
    this.clearSelection();
    this.syncDomOverlayInteractivity();
    this.pageViews.forEach((_, idx) => this.renderPageDomOverlays(idx));
  }

  syncDomOverlayInteractivity() {
    this.viewport?.classList.toggle('dom-interactive', !!(this.readOnly || this.activeTool === 'text'));
  }

  setDarkUi(enabled, announce = false) {
    this.darkUi = !!enabled;
    try {
      localStorage.setItem('grsy_dark_ui_v1', this.darkUi ? '1' : '0');
    } catch {}
    document.body.classList.toggle('dark-ui', this.darkUi);
    if (announce) {
      this.showToast(this.darkUi ? '🌙 Karanlık görünüm açıldı' : '☀️ Açık görünüm açıldı');
    }
  }

  savePenSlots() {
    try {
      localStorage.setItem('grsy_pen_slots_v1', JSON.stringify({
        penColors: this.penColors,
        hlColors: this.hlColors,
        penSizes: this.penSizes,
        hlSizes: this.hlSizes
      }));
    } catch {}
  }

  setNightPaperMode(enabled, announce = true) {
    this.nightPaperMode = !!enabled;
    try {
      localStorage.setItem('grsy_night_paper_v1', this.nightPaperMode ? '1' : '0');
    } catch {}
    this.viewport?.classList.toggle('night-paper-mode', this.nightPaperMode);
    this.zoomDock?.classList.toggle('night-paper-mode', this.nightPaperMode);
    this.nightPaperBtn?.classList.toggle('active', this.nightPaperMode);
    if (announce) {
      this.showToast(
        this.nightPaperMode
          ? '🌙 Gece Göz Koruma açık (PDF çıktısı beyaz kalır)'
          : '☀️ Beyaz kağıt görünümüne dönüldü'
      );
    }
  }

  bindEditorEvents() {
    // Layer 1 Left Zone:
    document.getElementById('btn-back-library').addEventListener('click', () => this.backToLibrary());
    document.getElementById('btn-page-grid').addEventListener('click', () => {
      this.closePopover();
      this.openPagesOverviewModal('thumbs');
    });

    // In-Document Search Popover
    document.getElementById('btn-doc-search').addEventListener('click', (e) => {
      this.openInDocumentSearchPopover(e.currentTarget);
    });

    // Bookmark Toggle in Top Bar
    this.navBookmarkBtn.addEventListener('click', () => {
      const idx = this.currentPageIndex;
      const page = this.getPage(idx);
      const view = this.getPageView(idx);
      if (!page) return;
      page.bookmarked = !page.bookmarked;
      if (view) view.bookmarkCorner.classList.toggle('hidden', !page.bookmarked);
      this.updateEditorHeaderState();
      this.scheduleSave();
      this.showToast(page.bookmarked ? `Sayfa ${idx + 1} yer imlerine eklendi` : 'Yer imi kaldırıldı');
    });

    // Share / Export Popover
    document.getElementById('btn-export-menu').addEventListener('click', (e) => {
      this.openExportPopover(e.currentTarget);
    });

    // Layer 1 Center Zone: Document Title + v chevron Info/Rename Popover
    document.getElementById('btn-doc-title-info').addEventListener('click', (e) => {
      this.openDocumentInfoPopover(e.currentTarget);
    });

    // Layer 1 Right Zone:
    this.nightPaperBtn?.addEventListener('click', () => {
      this.setNightPaperMode(!this.nightPaperMode, true);
    });

    document.getElementById('btn-readonly-toggle').addEventListener('click', () => {
      this.setReadingFocusMode(true);
      this.showToast('Okuma Modu aktif');
    });

    this.exitFocusBtn.addEventListener('click', () => {
      this.setReadingFocusMode(false);
    });

    document.getElementById('btn-add-page').addEventListener('click', (e) => {
      this.openAddPagePopover(e.currentTarget);
    });

    document.getElementById('btn-more-page-menu').addEventListener('click', (e) => {
      this.openMorePagePopover(e.currentTarget);
    });

    // Layer 3 Left Group: Undo / Redo + Zoom Percentage Reset Badge
    document.getElementById('btn-undo').addEventListener('click', () => this.undo());
    document.getElementById('btn-redo').addEventListener('click', () => this.redo());
    const zoomBadgeBtn = document.getElementById('btn-zoom-badge');
    if (zoomBadgeBtn) {
      zoomBadgeBtn.addEventListener('click', () => {
        this.clearAllZoomTiles();
        this.fitPageZoom();
        this.updateAllPageSizesOnZoom();
        this.viewport.scrollLeft = 0;
        this.scheduleCrispZoomRerender(25);
        this.showToast('Sayfa boyutu sıfırlandı (%100)');
      });
    }

    let resizeFitTimer = null;
    window.addEventListener('resize', () => {
      if (!this.activeNotebook || this.editorView.classList.contains('hidden')) return;
      clearTimeout(resizeFitTimer);
      resizeFitTimer = setTimeout(() => {
        if (!this.activeNotebook) return;
        const prevFit = this.getFitPageZoom();
        if (this.zoomLevel < prevFit * 1.04) {
          this.clearAllZoomTiles();
          this.fitPageZoom();
          this.updateAllPageSizesOnZoom();
        }
        this.scheduleCrispZoomRerender(40);
      }, 120);
    }, { passive: true });

    // Layer 3 Center Group: Second-Click Anchored Popover Rule!
    document.querySelectorAll('.tb-tool-btn[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const clickedTool = btn.dataset.tool;
        if (this.activeTool === clickedTool) {
          this.openToolSettingsPopover(clickedTool, btn);
          return;
        }
        this.closePopover();
        this.previousTool = this.activeTool;
        this.activeTool = clickedTool;
        this.clearSelection();
        document.querySelectorAll('.tb-tool-btn[data-tool]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.syncDomOverlayInteractivity();
        this.renderContextualRightGroup();
        this.pageViews.forEach((_, idx) => this.renderPageDomOverlays(idx));
      });
    });

    // Elements & Image Buttons
    document.getElementById('btn-elements-tool').addEventListener('click', (e) => {
      this.openElementsPopover(e.currentTarget);
    });

    document.getElementById('btn-insert-image').addEventListener('click', () => {
      const inp = document.getElementById('hidden-img-input');
      inp.value = '';
      inp.click();
    });

    document.getElementById('hidden-img-input').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const idx = this.currentPageIndex;
        const page = this.getPage(idx);
        if (!page) return;
        this.pushUndoSnapshot(idx);
        page.images.push({ id: uid('img'), src: reader.result, x: 140, y: 160, w: 280, h: 220 });
        this.selectToolProgrammatically('lasso');
        this.pageViews.forEach((_, i) => this.renderPageDomOverlays(i));
        this.scheduleSave();
      };
      reader.readAsDataURL(file);
    });

    document.querySelectorAll('[data-pages-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-pages-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.renderPagesOverviewTab(btn.dataset.pagesTab);
      });
    });

    // Lasso 7-Action Capsule Menu
    this.lassoPill.querySelectorAll('button[data-lasso-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleLassoAction(btn.dataset.lassoAct, btn);
      });
    });

    // Dismiss popover on outside tap
    document.addEventListener('pointerdown', (e) => {
      if (!this.popover.classList.contains('hidden')) {
        if (
          !this.popover.contains(e.target) &&
          !e.target.closest('.gn-layer-toolbar') &&
          !e.target.closest('.gn-layer-nav') &&
          !e.target.closest('.lib-header') &&
          !e.target.closest('.new-item-card') &&
          !e.target.closest('.card-chevron-btn') &&
          !e.target.closest('.lasso-action-pill')
        ) {
          this.closePopover();
        }
      }
    });
  }

  selectToolProgrammatically(toolName) {
    if (toolName !== this.activeTool) this.previousTool = this.activeTool;
    this.activeTool = toolName;
    document.querySelectorAll('.tb-tool-btn[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === toolName);
    });
    this.syncDomOverlayInteractivity();
    this.renderContextualRightGroup();
  }

  // Layer 3 Right Group: Dynamic Contextual Properties per Active Tool
  renderContextualRightGroup() {
    this.tbRight.innerHTML = '';
    const tool = this.activeTool;

    // 1. ERASER: Only 3 Eraser Size Circles (Color Circles Hidden!)
    if (tool === 'eraser') {
      const pxVisuals = [8, 14, 20];
      this.eraserSizes.forEach((_, idx) => {
        const btn = document.createElement('button');
        btn.className = `size-slot ${idx === this.activeEraserSizeIdx ? 'active' : ''}`;
        btn.title = 'Silgi Boyutu';
        const d = pxVisuals[idx];
        btn.innerHTML = `<span class="eraser-circle-preview" style="width:${d}px;height:${d}px;"></span>`;
        btn.addEventListener('click', () => {
          this.activeEraserSizeIdx = idx;
          this.renderContextualRightGroup();
        });
        this.tbRight.appendChild(btn);
      });
      return;
    }

    // 2. TEXT BOX: Font Family, Size (- / pt / +), Alignment, Text Color
    if (tool === 'text') {
      const fontSel = document.createElement('select');
      fontSel.id = 'tb-font-select';
      fontSel.setAttribute('aria-label', 'Yazı Tipi');
      fontSel.className = 'tb-mini-select';
      const fonts = [
        { label: 'SF Pro', val: '-apple-system, "SF Pro Text", sans-serif' },
        { label: 'Georgia', val: 'Georgia, serif' },
        { label: 'Menlo', val: 'Menlo, Consolas, monospace' },
        { label: 'El Yazısı', val: '"Segoe Print", "Bradley Hand", cursive' }
      ];
      fonts.forEach((f) => {
        const opt = document.createElement('option');
        opt.value = f.val;
        opt.textContent = f.label;
        if (this.textFont === f.val) opt.selected = true;
        fontSel.appendChild(opt);
      });
      fontSel.addEventListener('change', () => {
        this.textFont = fontSel.value;
        if (this.focusedTextModel) {
          this.focusedTextModel.fontFamily = this.textFont;
          this.renderPageDomOverlays(this.focusedTextPageIdx);
          this.scheduleSave();
        }
      });

      const minusBtn = document.createElement('button');
      minusBtn.className = 'tb-mini-pill';
      minusBtn.textContent = '−';
      const sizeLbl = document.createElement('span');
      sizeLbl.style.fontSize = '12px';
      sizeLbl.style.fontWeight = '600';
      sizeLbl.textContent = `${this.textSize}pt`;
      const plusBtn = document.createElement('button');
      plusBtn.className = 'tb-mini-pill';
      plusBtn.textContent = '+';

      minusBtn.onclick = () => {
        this.textSize = Math.max(10, this.textSize - 2);
        sizeLbl.textContent = `${this.textSize}pt`;
        if (this.focusedTextModel) {
          this.focusedTextModel.fontSize = this.textSize;
          this.renderPageDomOverlays(this.focusedTextPageIdx);
          this.scheduleSave();
        }
      };
      plusBtn.onclick = () => {
        this.textSize = Math.min(56, this.textSize + 2);
        sizeLbl.textContent = `${this.textSize}pt`;
        if (this.focusedTextModel) {
          this.focusedTextModel.fontSize = this.textSize;
          this.renderPageDomOverlays(this.focusedTextPageIdx);
          this.scheduleSave();
        }
      };

      const alignBtn = document.createElement('button');
      alignBtn.className = 'tb-mini-pill';
      const alignLabels = { left: 'Sol', center: 'Orta', right: 'Sağ' };
      alignBtn.textContent = alignLabels[this.textAlign];
      alignBtn.onclick = () => {
        const order = ['left', 'center', 'right'];
        this.textAlign = order[(order.indexOf(this.textAlign) + 1) % 3];
        alignBtn.textContent = alignLabels[this.textAlign];
        if (this.focusedTextModel) {
          this.focusedTextModel.align = this.textAlign;
          this.renderPageDomOverlays(this.focusedTextPageIdx);
          this.scheduleSave();
        }
      };

      const colorBtn = document.createElement('button');
      colorBtn.className = 'color-slot active';
      colorBtn.innerHTML = `<span class="color-slot-inner" style="background:${this.textColor};"></span>`;
      colorBtn.onclick = () => {
        this.openCustomColorCallbackPopover(colorBtn, this.textColor, (hex) => {
          this.textColor = hex;
          if (this.focusedTextModel) {
            this.focusedTextModel.color = hex;
            this.renderPageDomOverlays(this.focusedTextPageIdx);
            this.scheduleSave();
          }
          this.renderContextualRightGroup();
        });
      };

      this.tbRight.append(fontSel, minusBtn, sizeLbl, plusBtn, alignBtn, colorBtn);
      return;
    }

    // 3. TAPE TOOL: Pattern/Color Swatches + 3 Tape Width Previews
    if (tool === 'tape') {
      TAPE_STYLES.forEach((st, idx) => {
        const sw = document.createElement('button');
        sw.className = `tape-swatch ${idx === this.activeTapeStyleIdx ? 'active' : ''}`;
        sw.title = st.label;
        sw.style.background = st.color;
        sw.onclick = () => {
          this.activeTapeStyleIdx = idx;
          this.renderContextualRightGroup();
        };
        this.tbRight.appendChild(sw);
      });

      this.tapeSizes.forEach((_, idx) => {
        const btn = document.createElement('button');
        btn.className = `size-slot ${idx === this.activeTapeSizeIdx ? 'active' : ''}`;
        const h = 4 + idx * 3;
        btn.innerHTML = `<span class="size-line-preview" style="height:${h}px;"></span>`;
        btn.onclick = () => {
          this.activeTapeSizeIdx = idx;
          this.renderContextualRightGroup();
        };
        this.tbRight.appendChild(btn);
      });
      return;
    }

    // 4. LASSO TOOL: Paste button if clipboard has items
    if (tool === 'lasso') {
      if (this.lassoClipboard) {
        const pasteBtn = document.createElement('button');
        pasteBtn.className = 'tb-mini-pill active';
        pasteBtn.textContent = 'Yapıştır';
        pasteBtn.onclick = () => this.pasteLassoClipboard();
        this.tbRight.appendChild(pasteBtn);
      }
      return;
    }

    // 5. LASER POINTER: Trail / Dot mode pills
    if (tool === 'laser') {
      ['trail', 'dot'].forEach((m) => {
        const b = document.createElement('button');
        b.className = `tb-mini-pill ${this.laserMode === m ? 'active' : ''}`;
        b.textContent = m === 'trail' ? 'İzli Lazer' : 'Nokta Lazer';
        b.onclick = () => {
          this.laserMode = m;
          this.renderContextualRightGroup();
        };
        this.tbRight.appendChild(b);
      });
      return;
    }

    // 6. DEFAULT (PEN, HIGHLIGHTER, SHAPES): 3 Quick Color Circles + 3 Stroke Width Previews
    const isHl = tool === 'highlighter';
    const colors = isHl ? this.hlColors : this.penColors;
    const activeCIdx = isHl ? this.activeHlColorIdx : this.activePenColorIdx;

    colors.forEach((hex, idx) => {
      const btn = document.createElement('button');
      btn.className = `color-slot ${idx === activeCIdx ? 'active' : ''}`;
      btn.title = `Renk ${idx + 1} (${hex})`;
      btn.setAttribute('aria-label', `Renk ${idx + 1}`);
      btn.innerHTML = `<span class="color-slot-inner" style="background:${hex};"></span>`;
      btn.addEventListener('click', () => {
        if ((isHl ? this.activeHlColorIdx : this.activePenColorIdx) === idx) {
          this.openColorPalettePopover(btn, idx, isHl);
        } else {
          if (isHl) this.activeHlColorIdx = idx;
          else this.activePenColorIdx = idx;
          this.renderContextualRightGroup();
        }
      });
      this.tbRight.appendChild(btn);
    });

    const sizes = isHl ? this.hlSizes : this.penSizes;
    const activeSIdx = isHl ? this.activeHlSizeIdx : this.activePenSizeIdx;

    sizes.forEach((szVal, idx) => {
      const btn = document.createElement('button');
      btn.className = `size-slot ${idx === activeSIdx ? 'active' : ''}`;
      const sizeText = isHl ? `${Math.round(szVal)} pt` : `${(szVal / 3.64).toFixed(2)} mm`;
      btn.title = `Kalınlık ${idx + 1}: ${sizeText}`;
      btn.setAttribute('aria-label', `Kalınlık ${idx + 1}: ${sizeText}`);
      const h = isHl
        ? Math.max(4, Math.min(16, 3 + szVal * 0.27))
        : Math.max(1.5, Math.min(14, 1.1 + szVal * 0.85));
      btn.innerHTML = `<span class="size-line-preview" style="height:${h.toFixed(1)}px;"></span>`;
      btn.addEventListener('click', () => {
        if ((isHl ? this.activeHlSizeIdx : this.activePenSizeIdx) === idx) {
          this.openThicknessPopover(btn, idx, isHl);
        } else {
          if (isHl) this.activeHlSizeIdx = idx;
          else this.activePenSizeIdx = idx;
          this.renderContextualRightGroup();
        }
      });
      this.tbRight.appendChild(btn);
    });

    if (tool === 'pen' || tool === 'shape') {
      const labels = { solid: '───', dashed: '- - -', dotted: '• • •' };
      const names = { solid: 'Düz Çizgi', dashed: 'Kesikli Çizgi', dotted: 'Noktalı Çizgi' };
      const lsBtn = document.createElement('button');
      lsBtn.className = `tb-mini-pill ${this.penLineStyle !== 'solid' ? 'active' : ''}`;
      lsBtn.title = `Çizgi Stili: ${names[this.penLineStyle || 'solid']}`;
      lsBtn.textContent = labels[this.penLineStyle || 'solid'];
      lsBtn.onclick = () => {
        const order = ['solid', 'dashed', 'dotted'];
        this.penLineStyle = order[(order.indexOf(this.penLineStyle || 'solid') + 1) % 3];
        this.renderContextualRightGroup();
        this.renderPenCase?.();
      };
      this.tbRight.appendChild(lsBtn);
    }

    if (tool === 'pen') {
      const neatBtn = document.createElement('button');
      neatBtn.className = `tb-mini-pill ${this.neatHandwriting ? 'active' : ''}`;
      neatBtn.title = 'Akıllı El Yazısı: Kendi el yazınızı koruyarak titreme ve satır eğimini yumuşakça düzeltir';
      neatBtn.textContent = '✦ Akıllı Yazı';
      neatBtn.onclick = () => {
        this.neatHandwriting = !this.neatHandwriting;
        localStorage.setItem('grsy_neat_handwriting_v1', this.neatHandwriting ? '1' : '0');
        if (!this.neatHandwriting) this.cancelNeatWordQueue();
        this.renderContextualRightGroup();
        if (!this.popover.classList.contains('hidden') && document.getElementById('chk-neat-hw')) {
          const penBtn = document.querySelector('.tb-tool-btn[data-tool="pen"]');
          if (penBtn) this.openToolSettingsPopover('pen', penBtn);
        }
        this.showToast(this.neatHandwriting
          ? '✦ Akıllı El Yazısı açıldı (el yazınız korunarak düzeltilir)'
          : 'Akıllı El Yazısı kapatıldı');
      };
      this.tbRight.appendChild(neatBtn);
    }
  }

  getActiveColor() {
    return this.activeTool === 'highlighter' ? this.hlColors[this.activeHlColorIdx] : this.penColors[this.activePenColorIdx];
  }

  getActiveSize() {
    return this.activeTool === 'highlighter' ? this.hlSizes[this.activeHlSizeIdx] : this.penSizes[this.activePenSizeIdx];
  }

  // Scales stroke width inversely relative to fit-zoom only when user explicitly enables micro-writing mode
  getEffectiveStrokeSize() {
    const base = this.getActiveSize();
    const relZoom = this.zoomLevel / Math.max(0.1, this.getFitPageZoom());
    if (this.zoomScaleInk && relZoom > 1.04) {
      return base / relZoom;
    }
    return base;
  }

  // ==================== SECOND-CLICK ANCHORED POPOVERS ====================
  openToolSettingsPopover(tool, anchorEl) {
    if (tool === 'pen') {
      const flatnessLabel = (v) => {
        if (v <= 0.05) return 'Yuvarlak';
        if (v >= 0.95) return 'Düz';
        return `%${Math.round(v * 100)}`;
      };
      const isFountain = this.penType === 'fountain';
      const isBrush = this.penType === 'brush';
      const stabVal = this.penStabilization ?? 0;

      const isDarkPrev = document.body.classList.contains('dark-ui');
      this.openAnchoredPopover(
        anchorEl,
        `
          <div class="popover-title">${isFountain ? 'Dolma Kalem' : this.penType === 'ball' ? 'Tükenmez Kalem' : isBrush ? 'Fırça Kalemi' : 'Kurşun Kalem'}</div>
          <canvas id="pen-live-preview" width="520" height="96" style="width:100%;height:48px;background:${isDarkPrev ? '#262629' : '#FFFFFF'};border:0.5px solid var(--hig-separator);border-radius:10px;margin-bottom:8px;display:block;"></canvas>
          <div class="option-grid-2">
            <button class="option-tile ${this.penType === 'fountain' ? 'active' : ''}" data-pt="fountain">Dolma Kalem</button>
            <button class="option-tile ${this.penType === 'ball' ? 'active' : ''}" data-pt="ball">Tükenmez</button>
            <button class="option-tile ${this.penType === 'brush' ? 'active' : ''}" data-pt="brush">Fırça Kalemi</button>
            <button class="option-tile ${this.penType === 'pencil' ? 'active' : ''}" data-pt="pencil">Kurşun Kalem</button>
          </div>
          <div class="option-grid-3" style="margin-bottom:8px;">
            <button class="option-tile ${(this.penLineStyle || 'solid') === 'solid' ? 'active' : ''}" data-ls="solid">─── Düz</button>
            <button class="option-tile ${this.penLineStyle === 'dashed' ? 'active' : ''}" data-ls="dashed">- - Kesikli</button>
            <button class="option-tile ${this.penLineStyle === 'dotted' ? 'active' : ''}" data-ls="dotted">••• Noktalı</button>
          </div>
          ${isFountain ? `
            <label class="toggle-row">
              <span>Uç Keskinliği: <strong id="sharp-lbl">${Math.round((this.penTipSharpness ?? 0.5) * 100)}%</strong></span>
              <input type="range" id="rng-sharp" min="0" max="1" step="0.05" value="${this.penTipSharpness ?? 0.5}" style="width:110px;" />
            </label>
          ` : ''}
          ${(isFountain || isBrush) ? `
            <label class="toggle-row">
              <span>Basım Duyarlılığı: <strong id="press-lbl">${Math.round((this.penPressureSensitivity ?? 0.5) * 100)}%</strong></span>
              <input type="range" id="rng-press" min="0" max="1" step="0.05" value="${this.penPressureSensitivity ?? 0.5}" style="width:110px;" />
            </label>
          ` : ''}
          ${isFountain ? `
            <label class="toggle-row">
              <span>Kalem Ucu Düzlüğü: <strong id="flat-lbl">${flatnessLabel(this.penTipFlatness ?? 0)}</strong></span>
              <input type="range" id="rng-flat" min="0" max="1" step="0.05" value="${this.penTipFlatness ?? 0}" style="width:110px;" />
            </label>
          ` : ''}
          <label class="toggle-row">
            <span>Çizgi Stabilizasyonu: <strong id="stab-lbl">${Math.round(stabVal * 100)}%</strong></span>
            <input type="range" id="rng-stab" min="0" max="1" step="0.05" value="${stabVal}" style="width:110px;" />
          </label>
          <label class="toggle-row">
            <span>✦ Akıllı El Yazısı (Yazımı Güzelleştir)</span>
            <input type="checkbox" id="chk-neat-hw" ${this.neatHandwriting ? 'checked' : ''} />
          </label>
          ${this.neatHandwriting ? `
            <div class="option-grid-3" style="margin:2px 0 6px;">
              <button class="option-tile ${this.neatStrength === 'light' ? 'active' : ''}" data-ns="light">Hafif</button>
              <button class="option-tile ${this.neatStrength === 'balanced' ? 'active' : ''}" data-ns="balanced">Dengeli</button>
              <button class="option-tile ${this.neatStrength === 'strong' ? 'active' : ''}" data-ns="strong">Güçlü</button>
            </div>
            <label class="toggle-row">
              <span>Satır Çizgisine Yumuşak Hizala</span>
              <input type="checkbox" id="chk-neat-line" ${this.neatLineAlign ? 'checked' : ''} />
            </label>
          ` : ''}
          <label class="toggle-row">
            <span>Büyütünce Kalemi İncelt</span>
            <input type="checkbox" id="chk-zoom-scale-ink" ${this.zoomScaleInk ? 'checked' : ''} />
          </label>
          <label class="toggle-row">
            <span>Karalayınca Sil</span>
            <input type="checkbox" id="chk-scribble-erase" ${this.scribbleToErase ? 'checked' : ''} />
          </label>
          <label class="toggle-row">
            <span>Basılı Tutunca Şekle Dönüştür</span>
            <input type="checkbox" id="chk-hold-shape" ${this.holdToShape ? 'checked' : ''} />
          </label>
        `,
        305
      );

      const prevCanvas = document.getElementById('pen-live-preview');
      const pctx = prevCanvas.getContext('2d');
      const samplePts = [];
      for (let i = 0; i <= 40; i++) {
        const t = i / 40;
        samplePts.push({ x: 18 + t * 224, y: 24 + Math.sin(t * Math.PI * 2.1) * 9, p: 0.28 + Math.sin(t * Math.PI) * 0.62 });
      }
      const redrawPreview = () => {
        pctx.setTransform(2, 0, 0, 2, 0, 0);
        pctx.clearRect(0, 0, 260, 48);
        const rawCol = this.getActiveColor();
        const prevCol = (isDarkPrev && (rawCol.toLowerCase() === '#000000' || rawCol.toLowerCase() === '#111111')) ? '#FFFFFF' : rawCol;
        drawStroke(pctx, {
          tool: 'pen',
          penType: this.penType,
          lineStyle: this.penLineStyle || 'solid',
          color: prevCol,
          size: Math.min(10.5, Math.max(2.0, this.getActiveSize() * 1.1)),
          tipSharpness: this.penTipSharpness,
          pressureSensitivity: this.penPressureSensitivity,
          tipFlatness: this.penTipFlatness,
          points: samplePts
        });
      };
      redrawPreview();

      this.popoverContent.querySelectorAll('[data-pt]').forEach((b) => {
        b.onclick = () => { this.penType = b.dataset.pt; this.openToolSettingsPopover('pen', anchorEl); };
      });
      this.popoverContent.querySelectorAll('[data-ls]').forEach((b) => {
        b.onclick = () => {
          this.penLineStyle = b.dataset.ls;
          this.renderContextualRightGroup();
          this.openToolSettingsPopover('pen', anchorEl);
        };
      });
      const sharpInp = document.getElementById('rng-sharp');
      if (sharpInp) {
        sharpInp.oninput = (e) => {
          this.penTipSharpness = Number(e.target.value);
          localStorage.setItem('grsy_pen_sharpness_v1', String(this.penTipSharpness));
          document.getElementById('sharp-lbl').textContent = `${Math.round(this.penTipSharpness * 100)}%`;
          redrawPreview();
        };
      }
      const pressInp = document.getElementById('rng-press');
      if (pressInp) {
        pressInp.oninput = (e) => {
          this.penPressureSensitivity = Number(e.target.value);
          localStorage.setItem('grsy_pen_pressure_v1', String(this.penPressureSensitivity));
          document.getElementById('press-lbl').textContent = `${Math.round(this.penPressureSensitivity * 100)}%`;
          redrawPreview();
        };
      }
      const flatInp = document.getElementById('rng-flat');
      if (flatInp) {
        flatInp.oninput = (e) => {
          this.penTipFlatness = Number(e.target.value);
          localStorage.setItem('grsy_pen_flatness_v1', String(this.penTipFlatness));
          document.getElementById('flat-lbl').textContent = flatnessLabel(this.penTipFlatness);
          redrawPreview();
        };
      }
      document.getElementById('rng-stab').oninput = (e) => {
        this.penStabilization = Number(e.target.value);
        localStorage.setItem('grsy_pen_stab_v1', String(this.penStabilization));
        document.getElementById('stab-lbl').textContent = `${Math.round(this.penStabilization * 100)}%`;
      };
      document.getElementById('chk-neat-hw').onchange = (e) => {
        this.neatHandwriting = e.target.checked;
        localStorage.setItem('grsy_neat_handwriting_v1', this.neatHandwriting ? '1' : '0');
        if (!this.neatHandwriting) this.cancelNeatWordQueue();
        this.renderContextualRightGroup();
        this.openToolSettingsPopover('pen', anchorEl);
      };
      this.popoverContent.querySelectorAll('[data-ns]').forEach((b) => {
        b.onclick = () => {
          this.neatStrength = b.dataset.ns;
          localStorage.setItem('grsy_neat_strength_v1', this.neatStrength);
          this.openToolSettingsPopover('pen', anchorEl);
        };
      });
      const neatLineChk = document.getElementById('chk-neat-line');
      if (neatLineChk) {
        neatLineChk.onchange = (e) => {
          this.neatLineAlign = e.target.checked;
          localStorage.setItem('grsy_neat_line_align_v1', this.neatLineAlign ? '1' : '0');
        };
      }
      document.getElementById('chk-zoom-scale-ink').onchange = (e) => {
        this.zoomScaleInk = e.target.checked;
        localStorage.setItem('grsy_zoom_scale_ink_v1', this.zoomScaleInk ? '1' : '0');
      };
      document.getElementById('chk-scribble-erase').onchange = (e) => {
        this.scribbleToErase = e.target.checked;
        localStorage.setItem('grsy_scribble_erase_v1', this.scribbleToErase ? '1' : '0');
      };
      document.getElementById('chk-hold-shape').onchange = (e) => { this.holdToShape = e.target.checked; };
    } else if (tool === 'eraser') {
      this.openAnchoredPopover(
        anchorEl,
        `
          <div class="popover-title">Silgi Seçenekleri</div>
          <div class="option-grid-3">
            <button class="option-tile ${this.eraserType === 'precision' ? 'active' : ''}" data-et="precision">Hassas</button>
            <button class="option-tile ${this.eraserType === 'standard' ? 'active' : ''}" data-et="standard">Standart</button>
            <button class="option-tile ${this.eraserType === 'stroke' ? 'active' : ''}" data-et="stroke">Vuruş Silgisi</button>
          </div>
          <label class="toggle-row">
            <span>Yalnızca Fosforlu Kalemi Sil</span>
            <input type="checkbox" id="chk-erase-hl" ${this.eraseHighlighterOnly ? 'checked' : ''} />
          </label>
          <button class="hig-menu-item danger" id="btn-clear-page-all" style="width:100%;justify-content:center;margin-top:6px;">
            Bu Sayfayı Temizle
          </button>
        `,
        280
      );
      this.popoverContent.querySelectorAll('[data-et]').forEach((b) => {
        b.onclick = () => { this.eraserType = b.dataset.et; this.openToolSettingsPopover('eraser', anchorEl); };
      });
      document.getElementById('chk-erase-hl').onchange = (e) => { this.eraseHighlighterOnly = e.target.checked; };
      document.getElementById('btn-clear-page-all').onclick = () => {
        const idx = this.currentPageIndex;
        const page = this.getPage(idx);
        if (!page) return;
        this.pushUndoSnapshot(idx);
        page.strokes = [];
        page.shapes = [];
        page.tapes = [];
        this.redrawPageInk(idx);
        this.scheduleSave();
        this.closePopover();
      };
    } else if (tool === 'highlighter') {
      this.openAnchoredPopover(
        anchorEl,
        `
          <div class="popover-title">Fosforlu Kalem</div>
          <label class="toggle-row">
            <span>Düz Çizgide Çiz</span>
            <input type="checkbox" id="chk-hl-straight" ${this.straightHighlighter ? 'checked' : ''} />
          </label>
          <label class="toggle-row">
            <span>Mürekkebin Üstüne Yerleştir</span>
            <input type="checkbox" id="chk-hl-over" ${this.hlOverInk ? 'checked' : ''} />
          </label>
        `,
        260
      );
      document.getElementById('chk-hl-straight').onchange = (e) => { this.straightHighlighter = e.target.checked; };
      document.getElementById('chk-hl-over').onchange = (e) => { this.hlOverInk = e.target.checked; };
    } else if (tool === 'shape') {
      this.openAnchoredPopover(
        anchorEl,
        `
          <div class="popover-title">Şekiller</div>
          <div class="option-grid-3" style="margin-bottom:8px;">
            <button class="option-tile ${(this.penLineStyle || 'solid') === 'solid' ? 'active' : ''}" data-shp-ls="solid">─── Düz</button>
            <button class="option-tile ${this.penLineStyle === 'dashed' ? 'active' : ''}" data-shp-ls="dashed">- - Kesikli</button>
            <button class="option-tile ${this.penLineStyle === 'dotted' ? 'active' : ''}" data-shp-ls="dotted">••• Noktalı</button>
          </div>
          <label class="toggle-row">
            <span>Rengi Doldur</span>
            <input type="checkbox" id="chk-shp-fill" ${this.shapeFill ? 'checked' : ''} />
          </label>
          <label class="toggle-row">
            <span>Çizgi Ucuna Ok Ekle</span>
            <input type="checkbox" id="chk-shp-arrow" ${this.shapeArrow ? 'checked' : ''} />
          </label>
        `,
        265
      );
      this.popoverContent.querySelectorAll('[data-shp-ls]').forEach((b) => {
        b.onclick = () => {
          this.penLineStyle = b.dataset.shpLs;
          this.renderContextualRightGroup();
          this.openToolSettingsPopover('shape', anchorEl);
        };
      });
      document.getElementById('chk-shp-fill').onchange = (e) => { this.shapeFill = e.target.checked; };
      document.getElementById('chk-shp-arrow').onchange = (e) => { this.shapeArrow = e.target.checked; };
    } else if (tool === 'tape') {
      const idx = this.currentPageIndex;
      const page = this.getPage(idx);
      this.openAnchoredPopover(
        anchorEl,
        `
          <div class="popover-title">Bant Aracı (Çalışma Modu)</div>
          <label class="toggle-row">
            <span>Düz Şerit Halinde Çek</span>
            <input type="checkbox" id="chk-tape-straight" ${this.straightTape ? 'checked' : ''} />
          </label>
          <div class="hig-menu-list" style="margin-top:6px;">
            <button class="hig-menu-item" id="btn-reveal-all-tapes"><span>Tüm Bantları Göster</span></button>
            <button class="hig-menu-item" id="btn-cover-all-tapes"><span>Tüm Bantları Kapat</span></button>
          </div>
        `,
        265
      );
      document.getElementById('chk-tape-straight').onchange = (e) => { this.straightTape = e.target.checked; };
      document.getElementById('btn-reveal-all-tapes').onclick = () => {
        (page?.tapes || []).forEach((tp) => { tp.revealed = true; });
        this.redrawPageInk(idx);
        this.scheduleSave();
        this.closePopover();
      };
      document.getElementById('btn-cover-all-tapes').onclick = () => {
        (page?.tapes || []).forEach((tp) => { tp.revealed = false; });
        this.redrawPageInk(idx);
        this.scheduleSave();
        this.closePopover();
      };
    } else if (tool === 'laser') {
      const lColors = ['#FF3B30', '#007AFF', '#34C759', '#AF52DE', '#FF9500'];
      this.openAnchoredPopover(
        anchorEl,
        `
          <div class="popover-title">Lazer İşaretçi Stil & Renk</div>
          <div class="option-grid-2">
            <button class="option-tile ${this.laserMode === 'trail' ? 'active' : ''}" data-lm="trail">İz Bırakan</button>
            <button class="option-tile ${this.laserMode === 'dot' ? 'active' : ''}" data-lm="dot">Nokta</button>
          </div>
          <div style="display:flex;justify-content:center;gap:8px;margin-top:6px;">
            ${lColors.map((c) => `<button data-lcol="${c}" aria-label="Lazer rengi ${c}" style="width:24px;height:24px;border-radius:50%;background:${c};border:${(this.laserColor || '#FF3B30') === c ? '2.5px solid var(--hig-text)' : 'none'};"></button>`).join('')}
          </div>
        `,
        250
      );
      this.popoverContent.querySelectorAll('[data-lm]').forEach((b) => {
        b.onclick = () => {
          this.laserMode = b.dataset.lm;
          this.renderContextualRightGroup();
          this.openToolSettingsPopover('laser', anchorEl);
        };
      });
      this.popoverContent.querySelectorAll('[data-lcol]').forEach((b) => {
        b.onclick = () => {
          this.laserColor = b.dataset.lcol;
          this.openToolSettingsPopover('laser', anchorEl);
        };
      });
    } else {
      this.closePopover();
    }
  }

  openColorPalettePopover(anchorEl, slotIdx, isHl) {
    const cur = isHl ? this.hlColors[slotIdx] : this.penColors[slotIdx];
    this.openCustomColorCallbackPopover(anchorEl, cur, (hex) => {
      if (isHl) this.hlColors[slotIdx] = hex;
      else this.penColors[slotIdx] = hex;
      this.savePenSlots();
      this.renderContextualRightGroup();
    });
  }

  openCustomColorCallbackPopover(anchorEl, initialHex, onPick) {
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Renk Seçici & HEX</div>
        <div class="color-palette-grid">
          ${PALETTE_SWATCHES.map((hex) => `<button class="swatch-btn" data-hex="${hex}" style="background:${hex};"></button>`).join('')}
        </div>
        <div style="display:flex;align-items:center;gap:8px;margin-top:12px;">
          <input type="color" id="custom-color-wheel" value="${initialHex}" style="width:36px;height:32px;border:none;background:none;cursor:pointer;" />
          <input type="text" id="custom-hex-input" class="form-input" value="${initialHex.toUpperCase()}" style="margin:0;font-family:monospace;font-size:13px;" maxlength="7" />
        </div>
      `,
      265
    );

    this.popoverContent.querySelectorAll('.swatch-btn').forEach((b) => {
      b.onclick = () => {
        onPick(b.dataset.hex);
        this.closePopover();
      };
    });

    const wheel = document.getElementById('custom-color-wheel');
    const hexInp = document.getElementById('custom-hex-input');
    wheel.oninput = () => {
      hexInp.value = wheel.value.toUpperCase();
      onPick(wheel.value);
    };
    hexInp.onchange = () => {
      const v = hexInp.value.trim();
      if (/^#[0-9A-Fa-f]{6}$/.test(v)) {
        wheel.value = v;
        onPick(v);
      }
    };
  }

  openThicknessPopover(anchorEl, slotIdx, isHl) {
    const cur = isHl ? this.hlSizes[slotIdx] : this.penSizes[slotIdx];
    const min = isHl ? 8 : 0.6;
    const max = isHl ? 48 : 16;
    const step = isHl ? 1 : 0.1;
    const formatSize = (v) => isHl ? `${Math.round(v)} pt` : `${(v / 3.64).toFixed(2)} mm`;
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title"><label for="sz-slider">Çizgi Kalınlığı: <span id="sz-lbl">${formatSize(cur)}</span></label></div>
        <input type="range" id="sz-slider" aria-label="Çizgi Kalınlığı" min="${min}" max="${max}" step="${step}" value="${cur}" style="width:100%;" />
      `,
      240
    );
    document.getElementById('sz-slider').oninput = (e) => {
      const val = Number(e.target.value);
      document.getElementById('sz-lbl').textContent = formatSize(val);
      if (isHl) this.hlSizes[slotIdx] = val;
      else this.penSizes[slotIdx] = val;
      this.savePenSlots();
      this.renderContextualRightGroup();
    };
  }

  openInDocumentSearchPopover(anchorEl) {
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title"><label for="doc-search-inp">Belge İçi Arama</label></div>
        <input type="text" id="doc-search-inp" aria-label="Belge İçi Arama" class="form-input" placeholder="Metin veya başlık ara..." style="margin-bottom:8px;" />
        <div id="doc-search-results" style="max-height:200px;overflow-y:auto;font-size:13px;color:var(--hig-text-secondary);">
          Aramak istediğiniz kelimeyi yazın.
        </div>
      `,
      290
    );

    const inp = document.getElementById('doc-search-inp');
    const resEl = document.getElementById('doc-search-results');
    setTimeout(() => inp.focus(), 20);

    inp.oninput = () => {
      const q = inp.value.trim().toLowerCase();
      if (!q || !this.activeNotebook) {
        resEl.textContent = 'Aramak istediğiniz kelimeyi yazın.';
        return;
      }
      const hits = [];
      this.activeNotebook.pages.forEach((p, idx) => {
        const titleHit = (p.outlineTitle || '').toLowerCase().includes(q);
        const txtHit = (p.texts || []).find((t) => (t.text || '').toLowerCase().includes(q));
        const { text: pdfText, lowercase } = this.getPdfSearchText(p);
        const pdfIndex = lowercase.indexOf(q);
        if (titleHit || txtHit || pdfIndex >= 0) {
          const snippet = txtHit?.text || (pdfIndex >= 0 ? pdfText.slice(Math.max(0, pdfIndex - 14)) : p.outlineTitle);
          hits.push({ idx, snippet: snippet.slice(0, 72) });
        }
      });

      if (!hits.length) {
        resEl.textContent = 'Eşleşen sonuç bulunamadı.';
        return;
      }

      resEl.innerHTML = `<div class="hig-menu-list">${hits.map((h) => `
        <button class="hig-menu-item" data-jump-hit="${h.idx}">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${this.escapeHtml(h.snippet)}</span>
          <span style="color:var(--hig-blue);font-size:12px;font-weight:600;white-space:nowrap;flex-shrink:0;">Syf ${h.idx + 1}</span>
        </button>
      `).join('')}</div>`;

      resEl.querySelectorAll('[data-jump-hit]').forEach((b) => {
        b.onclick = () => {
          this.scrollToPage(Number(b.dataset.jumpHit), true);
          this.closePopover();
        };
      });
    };
  }

  openDocumentInfoPopover(anchorEl) {
    if (!this.activeNotebook) return;
    const nb = this.activeNotebook;
    const tplObj = PAPER_TEMPLATES.find((t) => t.id === normalizeTemplateId(nb.pages[this.currentPageIndex]?.template));
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Belge Bilgisi</div>
        <label class="form-label">Belge Başlığı</label>
        <input type="text" id="doc-info-title-inp" class="form-input" value="${this.escapeHtml(nb.title)}" style="margin-bottom:10px;" />
        <div style="font-size:12.5px;color:var(--hig-text-secondary);margin-bottom:10px;display:flex;justify-content:space-between;">
          <span>Toplam Sayfa: <strong>${nb.pages.length}</strong></span>
          <span>Kağıt: <strong>${tplObj?.name || 'Beyaz'}</strong></span>
        </div>
        <label class="toggle-row">
          <span>Favorilere Ekle</span>
          <input type="checkbox" id="doc-info-fav" ${nb.favorite ? 'checked' : ''} />
        </label>
        <button class="hig-btn-primary" id="doc-info-save" style="width:100%;margin-top:8px;">Kaydet</button>
      `,
      280
    );

    document.getElementById('doc-info-save').onclick = async () => {
      const nv = document.getElementById('doc-info-title-inp').value.trim();
      if (nv) nb.title = nv;
      nb.favorite = document.getElementById('doc-info-fav').checked;
      this.updateEditorHeaderState();
      this.renderTabsBar();
      await this.saveActiveNotebook();
      this.closePopover();
    };
  }

  renderStickerBadgeDataUrl(st) {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 110;
    const ctx = c.getContext('2d');
    ctx.fillStyle = st.bg;
    ctx.strokeStyle = st.border;
    ctx.lineWidth = 5;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(8, 8, 304, 94, 22);
    else ctx.rect(8, 8, 304, 94);
    ctx.fill();
    ctx.stroke();
    ctx.font = '42px sans-serif';
    ctx.fillText(st.emoji, 26, 69);
    ctx.fillStyle = st.color;
    ctx.font = '700 24px -apple-system, sans-serif';
    ctx.fillText(st.text, 88, 64);
    return c.toDataURL('image/png');
  }

  openElementsPopover(anchorEl) {
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Öğeler (Elements)</div>
        <div class="option-grid-3">
          ${BUILTIN_STICKERS.map((st) => `
            <button class="option-tile" data-builtin-st="${st.id}" style="background:${st.bg};border-color:${st.border};color:${st.color};padding:8px 4px;">
              <div style="font-size:18px;">${st.emoji}</div>
              <div style="font-size:10px;margin-top:3px;">${st.name}</div>
            </button>
          `).join('')}
        </div>
        ${this.customElements.length ? `
          <div class="popover-title" style="margin-top:10px;">Koleksiyonunuz</div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;max-height:140px;overflow-y:auto;">
            ${this.customElements.map((el) => `
              <button class="option-tile" data-custom-el="${el.id}" style="padding:4px;">
                <img src="${el.dataUrl}" style="width:48px;height:48px;object-fit:contain;" />
              </button>
            `).join('')}
          </div>
        ` : ''}
      `,
      300
    );

    this.popoverContent.querySelectorAll('[data-builtin-st]').forEach((btn) => {
      btn.onclick = () => {
        const st = BUILTIN_STICKERS.find((s) => s.id === btn.dataset.builtinSt);
        if (st) {
          const idx = this.currentPageIndex;
          const page = this.getPage(idx);
          this.pushUndoSnapshot(idx);
          page.images.push({ id: uid('img'), src: this.renderStickerBadgeDataUrl(st), x: 200, y: 180, w: 190, h: 66 });
          this.selectToolProgrammatically('lasso');
          this.pageViews.forEach((_, i) => this.renderPageDomOverlays(i));
          this.scheduleSave();
        }
        this.closePopover();
      };
    });

    this.popoverContent.querySelectorAll('[data-custom-el]').forEach((btn) => {
      btn.onclick = () => {
        const el = this.customElements.find((c) => c.id === btn.dataset.customEl);
        if (el) {
          const idx = this.currentPageIndex;
          const page = this.getPage(idx);
          this.pushUndoSnapshot(idx);
          page.images.push({ id: uid('img'), src: el.dataUrl, x: 180, y: 200, w: 180, h: 140 });
          this.selectToolProgrammatically('lasso');
          this.pageViews.forEach((_, i) => this.renderPageDomOverlays(i));
          this.scheduleSave();
        }
        this.closePopover();
      };
    });
  }

  openAddPagePopover(anchorEl) {
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Sayfa Ekle</div>
        <div class="hig-menu-list">
          <button class="hig-menu-item" id="pop-add-same"><span>Mevcut Şablonla Ekle</span></button>
          ${PAPER_TEMPLATES.map((t) => `<button class="hig-menu-item" data-add-tpl="${t.id}"><span>${t.name}</span></button>`).join('')}
          <button class="hig-menu-item" id="pop-add-scan"><span>📷 Belge Tara (Akıllı Tarayıcı)</span></button>
          <button class="hig-menu-item" id="pop-add-pdf"><span>PDF veya .goodnotes Ekle...</span></button>
        </div>
      `,
      260
    );

    document.getElementById('pop-add-same').onclick = () => {
      this.addBlankPageAfterCurrent();
      this.closePopover();
    };
    document.getElementById('pop-add-scan').onclick = () => {
      this.closePopover();
      const inp = document.getElementById('hidden-scan-input');
      inp.dataset.mode = 'append-pages';
      inp.value = '';
      inp.click();
    };
    document.getElementById('pop-add-pdf').onclick = () => {
      this.closePopover();
      const inp = document.getElementById('hidden-gn-import-input');
      inp.dataset.mode = 'append-pages';
      inp.value = '';
      inp.click();
    };
    this.popoverContent.querySelectorAll('[data-add-tpl]').forEach((btn) => {
      btn.onclick = () => {
        this.addBlankPageAfterCurrent(btn.dataset.addTpl);
        this.closePopover();
      };
    });
  }

  async addBlankPageAfterCurrent(overrideTemplate = null) {
    if (!this.activeNotebook) return;
    const cur = this.getPage(this.currentPageIndex);
    const insertIdx = this.currentPageIndex + 1;
    const newPage = {
      id: uid('page'),
      template: normalizeTemplateId(overrideTemplate || cur?.template || this.activeNotebook.defaultTemplate || 'squared'),
      paperColor: 'white',
      orientation: cur?.orientation || this.activeNotebook.defaultOrientation || 'portrait',
      bookmarked: false,
      outlineTitle: `Sayfa ${insertIdx + 1}`,
      pdfBgDataUrl: null,
      strokes: [],
      shapes: [],
      tapes: [],
      texts: [],
      images: []
    };
    this.activeNotebook.pages.splice(insertIdx, 0, newPage);
    await this.saveActiveNotebook();
    await this.renderAllPages();
    this.scrollToPage(insertIdx, true);
  }

  openExportPopover(anchorEl) {
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Dışa Aktarma Seçenekleri</div>
        <label class="toggle-row">
          <span>Mürekkep & Şekilleri Dahil Et</span>
          <input type="checkbox" id="exp-opt-ink" checked />
        </label>
        <label class="toggle-row">
          <span>Yalnızca Görünür Katmanlar</span>
          <input type="checkbox" id="exp-opt-layers" checked />
        </label>
        <label class="toggle-row" style="margin-bottom:6px;">
          <span>Çalışma Bantlarını Dahil Et</span>
          <input type="checkbox" id="exp-opt-tapes" checked />
        </label>
        <div class="hig-menu-list">
          <button class="hig-menu-item" id="exp-full-pdf"><span>PDF Olarak Dışa Aktar</span></button>
          <button class="hig-menu-item" id="exp-cur-png"><span>Görüntü (PNG) Olarak İndir</span></button>
          <button class="hig-menu-item" id="exp-cur-jpg"><span>Görüntü (JPEG) Olarak İndir</span></button>
          <button class="hig-menu-item" id="exp-gn-doc"><span>GRSY Notes Belgesi (.grsynotes)</span></button>
          <button class="hig-menu-item" id="exp-icloud-full" style="color:var(--hig-blue);font-weight:600;"><span>☁️ ${this.icloudBackup.isAndroid ? 'Tüm Kütüphanenin Yedeğini Paylaş' : "Tüm Kütüphaneyi iCloud Drive'a Yedekle"}</span></button>
        </div>
      `,
      290
    );

    const readOpts = () => ({
      includeInk: document.getElementById('exp-opt-ink').checked,
      visibleLayersOnly: document.getElementById('exp-opt-layers').checked,
      includeTapes: document.getElementById('exp-opt-tapes').checked
    });

    document.getElementById('exp-full-pdf').onclick = async () => {
      const opts = readOpts();
      this.closePopover();
      if (!this.activeNotebook) return;
      const notebook = this.activeNotebook;
      this.showToast('PDF hazırlanıyor...');
      try {
        const blob = await exportNotebookToPdfBlob(notebook, (c, t) => {
          this.showToast(`PDF dışa aktarılıyor: ${c} / ${t}`);
        }, opts);
        await this.downloadBlob(blob, `${notebook.title}.pdf`);
      } catch {
        this.showToast('PDF dışa aktarılamadı');
      }
    };

    document.getElementById('exp-cur-png').onclick = async () => {
      const opts = readOpts();
      this.closePopover();
      const page = this.getPage(this.currentPageIndex);
      if (!page) return;
      const { canvas } = await renderFullPageToCanvas(page, 2, opts);
      canvas.toBlob((blob) => {
        if (blob) this.downloadBlob(blob, `${this.activeNotebook.title}-Sayfa-${this.currentPageIndex + 1}.png`);
      }, 'image/png');
    };

    document.getElementById('exp-cur-jpg').onclick = async () => {
      const opts = readOpts();
      this.closePopover();
      const page = this.getPage(this.currentPageIndex);
      if (!page) return;
      const { canvas } = await renderFullPageToCanvas(page, 2, opts);
      canvas.toBlob((blob) => {
        if (blob) this.downloadBlob(blob, `${this.activeNotebook.title}-Sayfa-${this.currentPageIndex + 1}.jpg`);
      }, 'image/jpeg', 0.92);
    };

    document.getElementById('exp-gn-doc').onclick = () => {
      this.closePopover();
      if (!this.activeNotebook) return;
      const blob = new Blob([JSON.stringify(this.activeNotebook)], { type: 'application/json' });
      this.downloadBlob(blob, `${this.activeNotebook.title}.grsynotes.json`);
      this.showToast('GRSY Notes paketi indirildi');
    };

    document.getElementById('exp-icloud-full').onclick = async () => {
      this.closePopover();
      await this.exportLibraryBackup();
    };
  }

  openMorePagePopover(anchorEl) {
    const idx = this.currentPageIndex;
    const page = this.getPage(idx);
    if (!page) return;
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Şablon Değiştir (Sayfa ${idx + 1})</div>
        <div class="option-grid-3">
          ${PAPER_TEMPLATES.map((t) => `
            <button class="option-tile ${normalizeTemplateId(page.template) === t.id ? 'active' : ''}" data-set-tpl="${t.id}">
              ${t.name}
            </button>
          `).join('')}
        </div>
        <div class="popover-title">Görünüm Düzeni</div>
        <div class="option-grid-3">
          <button class="option-tile ${this.pageLayoutMode === 'vertical' ? 'active' : ''}" data-layout-m="vertical">Dikey</button>
          <button class="option-tile ${this.pageLayoutMode === 'horizontal' ? 'active' : ''}" data-layout-m="horizontal">Yatay</button>
          <button class="option-tile ${this.pageLayoutMode === 'two-page' ? 'active' : ''}" data-layout-m="two-page">Çift Sayfa</button>
        </div>
        <div class="hig-menu-list">
          <button class="hig-menu-item" id="btn-editor-toggle-dark">
            <span>Karanlık Görünüm</span>
            <span style="color:var(--hig-blue);font-weight:600;">${this.darkUi ? 'Açık' : 'Kapalı'}</span>
          </button>
          <button class="hig-menu-item" id="btn-custom-tpl-up"><span>Özel Şablon İçe Aktar...</span></button>
          <button class="hig-menu-item" id="btn-add-page-before"><span>Öncesine Sayfa Ekle</span></button>
          <button class="hig-menu-item" id="btn-page-comments"><span>Yorumlar & İş Birliği (${(page.comments || []).length})</span></button>
          <button class="hig-menu-item" id="btn-zoom-100"><span>Yakınlaştırmayı Sıfırla (%100)</span></button>
          <button class="hig-menu-item" id="btn-toggle-orient"><span>Sayfayı Döndür (Dikey/Yatay)</span></button>
          <button class="hig-menu-item" id="btn-set-outline"><span>Çok Düzeyli İçindekilere Ekle</span></button>
          <button class="hig-menu-item" id="btn-open-audio-list"><span>Ses Notları & Transkript</span></button>
          <button class="hig-menu-item" id="btn-dup-page"><span>Sayfayı Çoğalt</span></button>
          <button class="hig-menu-item danger" id="btn-del-page"><span>Sayfayı Sil</span></button>
        </div>
      `,
      295
    );

    this.popoverContent.querySelectorAll('[data-layout-m]').forEach((b) => {
      b.onclick = () => {
        this.pageLayoutMode = b.dataset.layoutM;
        this.pagesStack.classList.toggle('horizontal-mode', this.pageLayoutMode === 'horizontal');
        this.pagesStack.classList.toggle('two-page-mode', this.pageLayoutMode === 'two-page');
        this.openMorePagePopover(anchorEl);
      };
    });

    document.getElementById('btn-editor-toggle-dark').onclick = () => {
      this.setDarkUi(!this.darkUi, false);
      this.openMorePagePopover(anchorEl);
    };

    document.getElementById('btn-custom-tpl-up').onclick = () => {
      this.closePopover();
      const inp = document.getElementById('hidden-custom-tpl-input');
      inp.value = '';
      inp.click();
    };

    document.getElementById('btn-add-page-before').onclick = async () => {
      this.closePopover();
      const newPage = {
        id: uid('page'),
        template: normalizeTemplateId(page.template),
        paperColor: 'white',
        orientation: page.orientation || 'portrait',
        strokes: [],
        shapes: [],
        tapes: [],
        texts: [],
        images: []
      };
      this.activeNotebook.pages.splice(idx, 0, newPage);
      await this.saveActiveNotebook();
      await this.renderAllPages();
      this.scrollToPage(idx, true);
    };

    document.getElementById('btn-page-comments').onclick = () => {
      page.comments = page.comments || [];
      this.openAnchoredPopover(
        anchorEl,
        `
          <div class="popover-title">Sayfa ${idx + 1} Yorumları</div>
          <div style="max-height:150px;overflow-y:auto;margin-bottom:8px;font-size:12.5px;">
            ${page.comments.length === 0 ? '<div style="color:var(--hig-text-secondary);">Henüz yorum yok.</div>' : page.comments.map((c) => `
              <div style="padding:6px;border-bottom:0.5px solid var(--hig-separator);">
                <strong>${this.escapeHtml(c.author)}</strong> • <span style="color:var(--hig-text-secondary);font-size:11px;">${c.time}</span>
                <div>${this.escapeHtml(c.text)}</div>
              </div>
            `).join('')}
          </div>
          <input type="text" id="new-comment-inp" class="form-input" placeholder="Yorum veya değişiklik notu ekle..." style="margin-bottom:6px;" />
          <button class="hig-btn-primary" id="btn-post-comment" style="width:100%;font-size:13px;">Gönder</button>
        `,
        280
      );
      document.getElementById('btn-post-comment').onclick = () => {
        const val = document.getElementById('new-comment-inp').value.trim();
        if (!val) return;
        page.comments.push({ author: 'Siz', text: val, time: new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) });
        this.scheduleSave();
        document.getElementById('btn-page-comments')?.click();
        this.closePopover();
        this.showToast('Yorum kaydedildi');
      };
    };

    this.popoverContent.querySelectorAll('[data-set-tpl]').forEach((btn) => {
      btn.onclick = async () => {
        page.template = btn.dataset.setTpl;
        page.paperColor = 'white';
        page.pdfBgDataUrl = null;
        await this.renderSinglePageFull(idx);
        this.scheduleSave();
        this.openMorePagePopover(anchorEl);
      };
    });

    document.getElementById('btn-zoom-100').onclick = () => {
      this.clearAllZoomTiles();
      this.fitPageZoom();
      this.updateAllPageSizesOnZoom();
      this.viewport.scrollLeft = 0;
      this.scheduleCrispZoomRerender(25);
      this.closePopover();
    };

    document.getElementById('btn-toggle-orient').onclick = async () => {
      page.orientation = page.orientation === 'landscape' ? 'portrait' : 'landscape';
      await this.renderSinglePageFull(idx);
      this.scheduleSave();
      this.closePopover();
    };

    document.getElementById('btn-set-outline').onclick = () => {
      this.closePopover();
      const title = prompt('İçindekiler Başlığı:', page.outlineTitle || `Sayfa ${idx + 1}`);
      if (title !== null) {
        page.outlineTitle = title.trim();
        const lvl = prompt('Başlık Düzeyi (0 = Ana Başlık, 1 = Alt Başlık, 2 = Alt-Alt Başlık):', String(page.outlineLevel || 0));
        page.outlineLevel = Math.max(0, Math.min(2, Number(lvl) || 0));
        this.scheduleSave();
      }
    };

    document.getElementById('btn-open-audio-list').onclick = () => {
      this.openAudioRecordingsPopover(anchorEl);
    };

    document.getElementById('btn-dup-page').onclick = async () => {
      this.closePopover();
      const copy = structuredClone(page);
      copy.id = uid('page');
      this.activeNotebook.pages.splice(idx + 1, 0, copy);
      await this.saveActiveNotebook();
      await this.renderAllPages();
      this.scrollToPage(idx + 1, true);
    };

    document.getElementById('btn-del-page').onclick = async () => {
      this.closePopover();
      if (this.activeNotebook.pages.length <= 1) {
        this.showToast('Belgede en az 1 sayfa olmalıdır');
        return;
      }
      this.activeNotebook.pages.splice(idx, 1);
      this.currentPageIndex = Math.max(0, idx - 1);
      await this.saveActiveNotebook();
      await this.renderAllPages();
      this.scrollToPage(this.currentPageIndex, false);
    };
  }

  // ==================== PAGES OVERVIEW MODAL ====================
  async openPagesOverviewModal(tab = 'thumbs') {
    document.getElementById('pages-overview-modal').classList.remove('hidden');
    document.querySelectorAll('[data-pages-tab]').forEach((b) => b.classList.toggle('active', b.dataset.pagesTab === tab));
    await this.renderPagesOverviewTab(tab);
  }

  async renderPagesOverviewTab(tab) {
    const body = document.getElementById('pages-overview-body');
    if (!this.activeNotebook) return;
    body.innerHTML = '<p style="text-align:center;color:var(--hig-text-secondary);">Yükleniyor...</p>';

    const pages = this.activeNotebook.pages;
    if (tab === 'outlines') {
      body.innerHTML = `
        <div class="hig-menu-list">
          ${pages.map((p, idx) => `
            <button class="hig-menu-item" data-jump-idx="${idx}" style="padding-left:${10 + (p.outlineLevel || 0) * 22}px;">
              <span>${(p.outlineLevel || 0) > 0 ? '↳ ' : '▾ '}${this.escapeHtml(p.outlineTitle || `Sayfa ${idx + 1}`)}</span>
              <span style="color:var(--hig-text-secondary);font-size:13px;">Sayfa ${idx + 1}</span>
            </button>
          `).join('')}
        </div>
      `;
    } else {
      const filtered = tab === 'bookmarks'
        ? pages.map((p, idx) => ({ p, idx })).filter((x) => x.p.bookmarked)
        : pages.map((p, idx) => ({ p, idx }));

      if (!filtered.length) {
        body.innerHTML = `<p style="text-align:center;color:var(--hig-text-secondary);">Yer imli sayfa bulunmuyor.</p>`;
        return;
      }

      const grid = document.createElement('div');
      grid.className = 'thumbnails-grid';
      for (const { p, idx } of filtered) {
        const { canvas } = await renderFullPageToCanvas(p, 0.34);
        const card = document.createElement('div');
        card.className = `thumb-card ${idx === this.currentPageIndex ? 'current' : ''}`;
        card.innerHTML = `
          <img src="${canvas.toDataURL('image/jpeg', 0.8)}" data-jump-idx="${idx}" />
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px;">
            <span data-jump-idx="${idx}" style="font-size:12px;font-weight:600;">${p.bookmarkName || `Sayfa ${idx + 1}`}</span>
            <div style="display:flex;gap:3px;">
              ${idx > 0 ? `<button class="tb-mini-pill" data-move-pg="${idx}:-1" title="Öne Taşı">←</button>` : ''}
              ${idx < pages.length - 1 ? `<button class="tb-mini-pill" data-move-pg="${idx}:1" title="Arkaya Taşı">→</button>` : ''}
            </div>
          </div>
        `;
        grid.appendChild(card);
      }
      body.innerHTML = '';
      body.appendChild(grid);

      body.querySelectorAll('[data-move-pg]').forEach((mb) => {
        mb.onclick = async (ev) => {
          ev.stopPropagation();
          const [fromStr, deltaStr] = mb.dataset.movePg.split(':');
          const from = Number(fromStr), to = from + Number(deltaStr);
          const [moved] = pages.splice(from, 1);
          pages.splice(to, 0, moved);
          this.currentPageIndex = to;
          await this.saveActiveNotebook();
          await this.renderAllPages();
          this.renderPagesOverviewTab(tab);
        };
      });
    }

    body.querySelectorAll('[data-jump-idx]').forEach((el) => {
      el.onclick = () => {
        const target = Number(el.dataset.jumpIdx);
        document.getElementById('pages-overview-modal').classList.add('hidden');
        this.scrollToPage(target, true);
      };
    });
  }

  // ==================== APPLE PENCIL, FINGER PAN, STUDY TAPE & LASSO INTERACTION ====================
  tryToggleTapeAt(pageIndex, x, y) {
    const page = this.getPage(pageIndex);
    if (!page?.tapes?.length) return false;
    for (let i = page.tapes.length - 1; i >= 0; i--) {
      if (hitTestTape(page.tapes[i], x, y)) {
        page.tapes[i].revealed = !page.tapes[i].revealed;
        this.redrawPageInk(pageIndex);
        this.scheduleSave();
        return true;
      }
    }
    return false;
  }

  bindSinglePageCanvasEvents(view) {
    const ic = view.interCanvas;
    let cachedRect = null;
    let cachedDim = null;

    const refreshCachedBounds = () => {
      const page = this.getPage(view.pageIndex);
      cachedDim = getPageDimensions(page?.orientation || 'portrait');
      cachedRect = view.wrapper.getBoundingClientRect();
    };

    const toPageCoords = (clientX, clientY) => {
      if (!cachedRect || !cachedRect.width || !cachedDim) refreshCachedBounds();
      return {
        x: ((clientX - cachedRect.left) / cachedRect.width) * cachedDim.width,
        y: ((clientY - cachedRect.top) / cachedRect.height) * cachedDim.height
      };
    };

    // Prevent WebKit double-tap / long-press callout delay on rapid Apple Pencil strokes
    ic.addEventListener('touchstart', (te) => {
      for (let i = 0; i < te.changedTouches.length; i++) {
        if (te.changedTouches[i].touchType === 'stylus') {
          te.preventDefault();
          break;
        }
      }
    }, { passive: false });

    ic.addEventListener('pointerdown', (e) => {
      if (this.isZoomDrawing && e.pointerType !== 'touch') return;
      if (!this.readOnly && e.pointerType === 'touch' && ((this.isDrawing && this.activePointerType === 'pen') || this.isZoomDrawing || (performance.now() - this.lastPenEventAt < 580))) return;
      if (!this.popover.classList.contains('hidden')) {
        this.closePopover();
        if (e.pointerType !== 'touch') return;
      }
      const pageIndex = view.pageIndex;
      if (this.currentPageIndex !== pageIndex) {
        this.currentPageIndex = pageIndex;
        this.updateEditorHeaderState();
        this.attachZoomTargetToCurrentPage();
      }

      const isPen = e.pointerType === 'pen';
      if (isPen) {
        this.lastPenEventAt = performance.now();
        if (!this.readOnly && this.touchPointers.size) {
          this.touchPointers.clear();
          this.gestureMoved = true;
          if (this.pullDistance > 0) this.updatePullVisual(0);
        }
      }
      refreshCachedBounds();
      const pt = toPageCoords(e.clientX, e.clientY);
      this.pointerDownPos = { clientX: e.clientX, clientY: e.clientY, pt };
      const isTouch = e.pointerType === 'touch';

      // Touch navigates the page, including when the tablet has an active stylus.
      if (this.readOnly || isTouch) {
        if (this.pinchState) return;
        ic.setPointerCapture(e.pointerId);
        this.touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY, prevX: e.clientX, prevY: e.clientY, pt });
        if (this.touchPointers.size === 1) {
          this.gestureStartTime = Date.now();
          this.gestureMoved = false;
          this.gestureMaxFingers = 1;
        } else {
          this.gestureMaxFingers = Math.max(this.gestureMaxFingers, this.touchPointers.size);
          if (this.touchPointers.size === 2) {
            const pts = Array.from(this.touchPointers.values());
            this.gestureStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            this.gestureStartZoom = this.zoomLevel;
          }
        }
        return;
      }

      e.preventDefault();
      if (!view.hydrated) this.renderSinglePageFull(pageIndex);
      // If ultra-fast stroke overlap occurred before previous pointerup finished, flush previous stroke cleanly
      if (this.isDrawing && this.currentStroke) {
        const prevIdx = this.drawingPageIndex;
        const prevPage = this.getPage(prevIdx);
        const strayStroke = this.currentStroke;
        this.currentStroke = null;
        this.isDrawing = false;
        clearTimeout(this.holdTimer);
        if (prevPage) {
          prevPage.strokes.push(strayStroke);
          this.commitStrokeIncremental(prevIdx, strayStroke);
        }
      }
      this.activePointerType = e.pointerType || 'mouse';
      ic.setPointerCapture(e.pointerId);

      // Audio playback stroke timestamp seek
      if (this.audioRecorder.activeRecording && !this.audioRecorder.audioEl.paused) {
        const hitStroke = this.findTimestampedStrokeNear(pageIndex, pt.x, pt.y);
        if (hitStroke && typeof hitStroke.audioOffsetMs === 'number') {
          this.audioRecorder.seekToMs(hitStroke.audioOffsetMs);
          this.showToast(`Ses ${formatDuration(hitStroke.audioOffsetMs)} anına sarıldı`);
          return;
        }
      }

      // Text Box Tool
      if (this.activeTool === 'text') {
        const page = this.getPage(pageIndex);
        if (!page) return;
        this.pushUndoSnapshot(pageIndex);
        page.texts.push({
          id: uid('txt'),
          x: Math.max(20, Math.min(pt.x, 520)),
          y: Math.max(20, pt.y - 12),
          width: 260,
          text: 'Metin',
          fontSize: this.textSize,
          fontFamily: this.textFont,
          fontWeight: '400',
          fontStyle: 'normal',
          align: this.textAlign,
          color: this.textColor,
          bgColor: 'transparent',
          borderColor: 'transparent'
        });
        this.renderPageDomOverlays(pageIndex);
        setTimeout(() => {
          const boxes = view.domOverlay.querySelectorAll('.canvas-text-item');
          const lastBox = boxes[boxes.length - 1];
          if (lastBox) {
            lastBox.focus();
            document.execCommand('selectAll', false, null);
          }
        }, 20);
        return;
      }

      // Lasso Tool
      if (this.activeTool === 'lasso') {
        if (this.selection?.bounds && this.selectionPageIndex === pageIndex) {
          const b = this.selection.bounds;
          if (Math.hypot(pt.x - (b.x + b.w), pt.y - (b.y + b.h)) <= 18) {
            this.pushUndoSnapshot(pageIndex, true);
            this.lassoDragMode = 'resize';
            this.lassoDragStart = { x: pt.x, y: pt.y };
            this.isDrawing = true;
            this.drawingPageIndex = pageIndex;
            this.activePointerId = e.pointerId;
            return;
          }
          if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) {
            // Tapping inside selection toggles/shows the 7-action capsule; dragging moves it!
            this.lassoPill.classList.remove('hidden');
            this.pushUndoSnapshot(pageIndex, true);
            this.lassoDragMode = 'move';
            this.lassoDragStart = { x: pt.x, y: pt.y };
            this.isDrawing = true;
            this.drawingPageIndex = pageIndex;
            this.activePointerId = e.pointerId;
            return;
          }
        }
        this.clearSelection();
        this.selectionPageIndex = pageIndex;
        this.lassoPoints = [pt];
        this.isDrawing = true;
        this.drawingPageIndex = pageIndex;
        this.activePointerId = e.pointerId;
        return;
      }

      // Study Tape Tool
      if (this.activeTool === 'tape') {
        this.isDrawing = true;
        this.drawingPageIndex = pageIndex;
        this.activePointerId = e.pointerId;
        const style = TAPE_STYLES[this.activeTapeStyleIdx] || TAPE_STYLES[0];
        this.currentTape = {
          id: uid('tape'),
          color: style.color,
          pattern: style.pattern,
          size: this.tapeSizes[this.activeTapeSizeIdx],
          revealed: false,
          points: [pt]
        };
        return;
      }

      // Laser Pointer Tool
      if (this.activeTool === 'laser') {
        this.isDrawing = true;
        this.drawingPageIndex = pageIndex;
        this.laserPageIndex = pageIndex;
        this.activePointerId = e.pointerId;
        if (this.laserMode === 'dot') this.laserDot = pt;
        else this.laserTrails.push({ points: [pt], releasedAt: null });
        this.startLaserLoop();
        return;
      }

      // Eraser Tool — defer undo snapshot until first actual hit so empty swipes don't pollute Undo history
      if (this.activeTool === 'eraser') {
        this.eraserDidSnapshot = false;
        this.isDrawing = true;
        this.drawingPageIndex = pageIndex;
        this.activePointerId = e.pointerId;
        this.eraseAtPoint(pageIndex, pt.x, pt.y);
        return;
      }

      // Pen / Highlighter / Shape
      const pageForLayer = this.getPage(pageIndex);
      if (this.isActiveLayerLocked && this.isActiveLayerLocked(pageForLayer)) {
        this.showToast('Aktif katman kilitli veya gizli');
        return;
      }
      const startSnap = snapPointToRuler(pt, this.ruler);
      const startPt = startSnap.pt;
      this.pushUndoSnapshot(pageIndex);
      this.isDrawing = true;
      this.drawingPageIndex = pageIndex;
      this.activePointerId = e.pointerId;
      const pressure = e.pointerType === 'pen' ? e.pressure : 0.5;
      this.currentStroke = {
        id: uid('stk'),
        layerId: pageForLayer?.activeLayerId || 'layer-default',
        tool: this.activeTool === 'highlighter' ? 'highlighter' : 'pen',
        overInk: this.activeTool === 'highlighter' ? !!this.hlOverInk : false,
        penType: this.penType,
        lineStyle: this.activeTool === 'highlighter' ? 'solid' : (this.penLineStyle || 'solid'),
        tipSharpness: this.penTipSharpness,
        pressureSensitivity: this.penPressureSensitivity,
        tipFlatness: this.penTipFlatness,
        color: this.getActiveColor(),
        size: this.getEffectiveStrokeSize(),
        opacity: this.activeTool === 'highlighter' ? 0.36 : 1,
        audioId: this.audioRecorder.isRecording ? this.audioRecorder.recordingId : null,
        audioOffsetMs: this.audioRecorder.getCurrentRecordOffsetMs(),
        points: [{ x: startPt.x, y: startPt.y, p: pressure, tilt: this.getPenTilt(e) }]
      };
      this.lastMovePt = startPt;
      this.redrawPageInteraction(pageIndex);
    });

    ic.addEventListener('pointermove', (e) => {
      const pageIndex = view.pageIndex;

      if (this.touchPointers.has(e.pointerId)) {
        if (this.pinchState) return;
        const rec = this.touchPointers.get(e.pointerId);
        const dx = e.clientX - rec.prevX;
        const dy = e.clientY - rec.prevY;
        if (Math.hypot(e.clientX - rec.x, e.clientY - rec.y) > 8) this.gestureMoved = true;
        rec.prevX = e.clientX;
        rec.prevY = e.clientY;

        if (this.touchPointers.size === 1) {
          this.viewport.scrollLeft -= dx;
          if (!this.readOnly && dy < 0 && this.isViewportAtBottom()) {
            this.updatePullVisual(this.pullDistance + Math.abs(dy) * 0.85);
          } else if (this.pullDistance > 0 && dy > 0) {
            this.updatePullVisual(Math.max(0, this.pullDistance - dy));
          } else {
            this.viewport.scrollTop -= dy;
          }
        } else if (this.touchPointers.size === 2 && this.gestureStartDist > 20) {
          const pts = Array.from(this.touchPointers.values());
          const dist = Math.hypot(pts[0].prevX - pts[1].prevX, pts[0].prevY - pts[1].prevY);
          const midX = (pts[0].prevX + pts[1].prevX) * 0.5;
          const midY = (pts[0].prevY + pts[1].prevY) * 0.5;
          this.applyFocalZoom(this.gestureStartZoom * (dist / this.gestureStartDist), midX, midY, false);
        }
        return;
      }

      if (!this.isDrawing || e.pointerId !== this.activePointerId || this.drawingPageIndex !== pageIndex) return;
      e.preventDefault();
      if (e.pointerType === 'pen') this.lastPenEventAt = performance.now();

      const rawEvents = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      const events = rawEvents.length > 0 ? rawEvents : [e];
      const minDelta = 0.3 / Math.max(1, this.zoomLevel);
      let erased = false;

      for (const ev of events) {
        const pt = toPageCoords(ev.clientX, ev.clientY);

        if (this.activeTool === 'lasso') {
          if (this.lassoDragMode === 'move' && this.lassoDragStart) {
            const dx = pt.x - this.lassoDragStart.x;
            const dy = pt.y - this.lassoDragStart.y;
            this.lassoDragStart = { x: pt.x, y: pt.y };
            this.translateSelection(dx, dy);
          } else if (this.lassoDragMode === 'resize') {
            this.scaleSelectionTo(pt.x, pt.y);
          } else {
            this.lassoPoints.push(pt);
          }
          this.schedulePageInteraction(pageIndex);
          continue;
        }

        if (this.activeTool === 'tape' && this.currentTape) {
          if (this.straightTape) {
            this.currentTape.points = [this.currentTape.points[0], pt];
          } else {
            this.currentTape.points.push(pt);
          }
          this.schedulePageInteraction(pageIndex);
          continue;
        }

        if (this.activeTool === 'laser') {
          if (this.laserMode === 'dot') this.laserDot = pt;
          else {
            const activeTrail = this.laserTrails[this.laserTrails.length - 1];
            if (activeTrail) activeTrail.points.push(pt);
          }
          continue;
        }

        if (this.activeTool === 'eraser') {
          erased = this.eraseAtPoint(pageIndex, pt.x, pt.y, false) || erased;
          continue;
        }

        if (this.currentStroke) {
          const pressure = ev.pointerType === 'pen' ? ev.pressure : 0.5;
          const rulerRes = snapPointToRuler(pt, this.ruler);
          let nextPt = { x: rulerRes.pt.x, y: rulerRes.pt.y, p: pressure, tilt: this.getPenTilt(ev) };
          const prevPt = this.currentStroke.points[this.currentStroke.points.length - 1];
          if (!rulerRes.snapped) {
            nextPt = smoothPoint(prevPt, nextPt, this.penStabilization ?? 0);
          } else {
            this.currentStroke.usedRuler = true;
            const badge = document.getElementById('ruler-angle-badge');
            if (badge && rulerRes.cmValue !== null) badge.textContent = `${Math.round(this.ruler.angleDeg)}° • ${rulerRes.cmValue} cm`;
          }
          if (!prevPt || Math.hypot(nextPt.x - prevPt.x, nextPt.y - prevPt.y) >= minDelta) {
            this.currentStroke.points.push(nextPt);
          }

          if (this.holdToShape && !rulerRes.snapped && this.activeTool !== 'shape') {
            if (!this.lastMovePt || Math.hypot(pt.x - this.lastMovePt.x, pt.y - this.lastMovePt.y) > 3.2) {
              this.lastMovePt = pt;
              clearTimeout(this.holdTimer);
              this.holdTimer = setTimeout(() => this.tryHoldSnapCurrentStroke(pageIndex), 420);
            }
          }
        }
      }

      if (erased) this.redrawPageInk(pageIndex);
      else if (this.currentStroke) this.schedulePageInteraction(pageIndex);
    });

    const finishPointer = (e) => {
      const pageIndex = view.pageIndex;

      if (this.touchPointers.has(e.pointerId)) {
        const rec = this.touchPointers.get(e.pointerId);
        this.touchPointers.delete(e.pointerId);

        if (this.touchPointers.size === 0) {
          if (e.type === 'pointercancel') {
            if (this.pullDistance > 0) this.updatePullVisual(0);
            return;
          }
          if (this.pullDistance >= PULL_THRESHOLD_PX) {
            this.triggerPulledNewPage();
            return;
          }
          if (this.pullDistance > 0) this.updatePullVisual(0);

          if (!this.gestureMoved && (Date.now() - this.gestureStartTime) < 320) {
            if (this.gestureMaxFingers === 1 && rec?.pt) {
              // Single finger tap on Study Tape reveals/hides it!
              this.tryToggleTapeAt(pageIndex, rec.pt.x, rec.pt.y);
            }
          }
        }
        return;
      }

      if (!this.isDrawing || e.pointerId !== this.activePointerId || this.drawingPageIndex !== pageIndex) return;
      clearTimeout(this.holdTimer);
      this.isDrawing = false;
      this.activePointerId = null;
      this.activePointerType = null;
      cachedRect = null;
      if (e.pointerType === 'pen') this.lastPenEventAt = performance.now();
      try {
        if (ic.hasPointerCapture(e.pointerId)) ic.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }

      const page = this.getPage(pageIndex);
      if (!page) return;
      const movedPx = this.pointerDownPos ? Math.hypot(e.clientX - this.pointerDownPos.clientX, e.clientY - this.pointerDownPos.clientY) : 99;

      // Study Tape: quick tap toggles existing tape; drag creates new tape strip!
      if (this.activeTool === 'tape') {
        if (movedPx < 8 && this.pointerDownPos?.pt) {
          this.currentTape = null;
          this.tryToggleTapeAt(pageIndex, this.pointerDownPos.pt.x, this.pointerDownPos.pt.y);
          this.redrawPageInteraction(pageIndex);
          return;
        }
        if (this.currentTape && this.currentTape.points.length >= 2) {
          this.pushUndoSnapshot(pageIndex);
          page.tapes.push(this.currentTape);
          this.currentTape = null;
          this.redrawPageInk(pageIndex);
          this.scheduleSave();
        }
        return;
      }

      // Even with Pen/Highlighter selected, tapping an existing Study Tape without dragging reveals/covers it!
      if (movedPx < 5 && this.pointerDownPos?.pt && this.tryToggleTapeAt(pageIndex, this.pointerDownPos.pt.x, this.pointerDownPos.pt.y)) {
        this.currentStroke = null;
        this.redrawPageInteraction(pageIndex);
        return;
      }

      if (this.activeTool === 'lasso') {
        if (this.lassoDragMode) {
          this.lassoDragMode = null;
          this.lassoDragStart = null;
          this.redrawPageInk(pageIndex);
          this.renderPageDomOverlays(pageIndex);
          this.scheduleSave();
        } else {
          this.finalizeLassoSelection(pageIndex);
        }
        return;
      }

      if (this.activeTool === 'laser') {
        this.laserDot = null;
        const activeTrail = this.laserTrails[this.laserTrails.length - 1];
        if (activeTrail) activeTrail.releasedAt = performance.now();
        return;
      }

      if (this.activeTool === 'eraser') {
        this.scheduleSave();
        return;
      }

      if (this.currentStroke) {
        if (this.tryScribbleErase(pageIndex, page)) return;

        if (this.activeTool === 'highlighter' && this.straightHighlighter && this.currentStroke.points.length >= 2) {
          const p0 = this.currentStroke.points[0];
          const pN = this.currentStroke.points[this.currentStroke.points.length - 1];
          const snapY = Math.abs(pN.y - p0.y) < 24 ? p0.y : pN.y;
          this.currentStroke.points = [p0, { x: pN.x, y: snapY, p: 0.5 }];
        }

        if (this.activeTool === 'shape') {
          const snapped = recognizeShape(this.currentStroke.points, {
            color: this.currentStroke.color,
            size: this.currentStroke.size,
            lineStyle: this.penLineStyle || 'solid',
            fillShape: this.shapeFill,
            arrowMode: this.shapeArrow,
            forceShape: true
          });
          if (snapped) {
            page.shapes.push(snapped);
            this.currentStroke = null;
            this.commitShapeIncremental(pageIndex, snapped);
            this.scheduleSave();
            return;
          }
        }

        let committedStroke = this.currentStroke;
        const canNeat = this.neatHandwriting && this.activeTool === 'pen' && committedStroke.tool === 'pen' && !committedStroke.usedRuler;
        if (canNeat) {
          committedStroke = beautifySingleStroke(committedStroke, { strength: this.neatStrength });
        }
        page.strokes.push(committedStroke);
        this.currentStroke = null;
        this.commitStrokeIncremental(pageIndex, committedStroke);
        if (canNeat) this.queueStrokeForNeatWord(pageIndex, committedStroke);
        this.scheduleSave();
      }
    };

    ic.addEventListener('pointerup', finishPointer);
    ic.addEventListener('pointercancel', finishPointer);
  }

  cancelNeatWordQueue() {
    clearTimeout(this.neatWordTimer);
    this.neatWordTimer = null;
    this.neatWordQueue = { pageIndex: -1, strokeIds: [], bounds: null, lastAt: 0 };
  }

  queueStrokeForNeatWord(pageIndex, stroke) {
    if (!this.neatHandwriting || !stroke?.points?.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of stroke.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const h = maxY - minY;
    const w = maxX - minX;
    // Skip large drawings/diagrams so only handwriting clusters are aligned
    if (h > 95 || w > 360) return;

    const now = Date.now();
    const q = this.neatWordQueue;
    const sameCluster =
      q.pageIndex === pageIndex &&
      q.strokeIds.length > 0 &&
      q.bounds &&
      (now - q.lastAt) < 1900 &&
      minX <= q.bounds.maxX + 54 &&
      maxX >= q.bounds.minX - 54 &&
      Math.abs(((minY + maxY) * 0.5) - ((q.bounds.minY + q.bounds.maxY) * 0.5)) <= 44;

    if (!sameCluster && q.strokeIds.length > 0) {
      this.flushNeatWordCluster();
    }

    const cur = this.neatWordQueue;
    if (cur.strokeIds.length === 0) {
      cur.pageIndex = pageIndex;
      cur.bounds = { minX, maxX, minY, maxY };
    } else {
      cur.bounds.minX = Math.min(cur.bounds.minX, minX);
      cur.bounds.maxX = Math.max(cur.bounds.maxX, maxX);
      cur.bounds.minY = Math.min(cur.bounds.minY, minY);
      cur.bounds.maxY = Math.max(cur.bounds.maxY, maxY);
    }
    cur.strokeIds.push(stroke.id);
    cur.lastAt = now;

    clearTimeout(this.neatWordTimer);
    this.neatWordTimer = setTimeout(() => this.flushNeatWordCluster(), 650);
  }

  flushNeatWordCluster() {
    clearTimeout(this.neatWordTimer);
    this.neatWordTimer = null;
    const q = this.neatWordQueue;
    if (!this.neatHandwriting || q.pageIndex < 0 || q.strokeIds.length === 0) {
      this.neatWordQueue = { pageIndex: -1, strokeIds: [], bounds: null, lastAt: 0 };
      return;
    }
    if (this.isDrawing || this.pinchState) {
      this.neatWordTimer = setTimeout(() => this.flushNeatWordCluster(), 260);
      return;
    }

    const pageIndex = q.pageIndex;
    const idSet = new Set(q.strokeIds);
    this.neatWordQueue = { pageIndex: -1, strokeIds: [], bounds: null, lastAt: 0 };

    const page = this.getPage(pageIndex);
    if (!page || !page.strokes?.length) return;

    const cluster = page.strokes.filter((s) => idSet.has(s.id));
    if (!cluster.length) return;

    const dim = getPageDimensions(page.orientation);
    const res = beautifyWordCluster(cluster, {
      strength: this.neatStrength,
      alignToLines: this.neatLineAlign,
      template: page.template,
      pageHeight: dim.height
    });

    if (!res.changed) return;

    // Push a deep undo snapshot for multi-stroke word alignment so 1 tap of Undo reverts word alignment;
    // for single-stroke words, pointerdown just pushed the snapshot so 1 Undo removes the stroke cleanly.
    if (cluster.length >= 2) this.pushUndoSnapshot(pageIndex, true);
    const byId = new Map(res.strokes.map((s) => [s.id, s]));
    page.strokes = page.strokes.map((s) => byId.get(s.id) || s);
    this.redrawPageInk(pageIndex);
    this.scheduleSave();
  }

  tryScribbleErase(pageIndex, page) {
    if (this.activeTool !== 'pen' || !this.scribbleToErase) return false;
    const stroke = this.currentStroke;
    const scribble = detectScribbleGesture(stroke.points, this.zoomLevel);
    if (!scribble) return false;

    // The pen-down snapshot precedes the stroke. Add the written stroke to
    // the pre-erase state so one undo can recover it along with erased ink.
    const { strokes, shapes } = page;
    if (!applyScribbleErase(page, scribble)) return false;
    const beforeErase = this.snapshotPageState({ ...page, strokes, shapes });
    beforeErase.strokes.push(stroke);
    this.pushPageUndoState(page.id, beforeErase);
    this.currentStroke = null;
    this.redrawPageInk(pageIndex);
    this.scheduleSave();
    this.showToast('Karalanan yazı silindi. Çizgiyi geri getirmek için Geri Al’a dokunun.');
    return true;
  }

  tryHoldSnapCurrentStroke(pageIndex) {
    if (!this.isDrawing || !this.currentStroke || this.currentStroke.points.length < 8) return;
    const snapped = recognizeShape(this.currentStroke.points, {
      color: this.currentStroke.color,
      size: this.currentStroke.size,
      lineStyle: this.penLineStyle || 'solid',
      fillShape: this.shapeFill,
      arrowMode: false,
      forceShape: false
    });
    if (snapped) {
      const page = this.getPage(pageIndex);
      if (!page) return;
      page.shapes.push(snapped);
      this.currentStroke = null;
      this.isDrawing = false;
      this.activePointerId = null;
      this.activePointerType = null;
      this.commitShapeIncremental(pageIndex, snapped);
      this.scheduleSave();
    }
  }

  eraseAtPoint(pageIndex, x, y, repaint = true) {
    const page = this.getPage(pageIndex);
    if (!page) return false;
    let changed = false;
    const baseR = this.eraserSizes[this.activeEraserSizeIdx] || 18;
    const relZoom = this.zoomLevel / Math.max(0.1, this.getFitPageZoom());
    const r = (this.zoomScaleInk && relZoom > 1.04) ? (baseR / relZoom) : baseR;
    const ensureSnapshot = () => {
      if (!this.eraserDidSnapshot) {
        this.eraserDidSnapshot = true;
        this.pushUndoSnapshot(pageIndex);
      }
    };

    if (this.eraserType === 'stroke') {
      const hitAny = page.strokes.some((s) => {
        if (this.eraseHighlighterOnly && s.tool !== 'highlighter') return false;
        return s.points.some((p) => Math.hypot(p.x - x, p.y - y) <= r + (s.size || 3) * 0.5);
      });
      if (hitAny) {
        ensureSnapshot();
        page.strokes = page.strokes.filter((s) => {
          if (this.eraseHighlighterOnly && s.tool !== 'highlighter') return true;
          return !s.points.some((p) => Math.hypot(p.x - x, p.y - y) <= r + (s.size || 3) * 0.5);
        });
        changed = true;
      }
    } else {
      const nextStrokes = [];
      let anyHit = false;
      for (const s of page.strokes) {
        if (this.eraseHighlighterOnly && s.tool !== 'highlighter') {
          nextStrokes.push(s);
          continue;
        }
        const res = splitStrokeByCircle(s, x, y, r);
        if (res.hit) anyHit = true;
        nextStrokes.push(...res.strokes);
      }
      if (anyHit) {
        ensureSnapshot();
        page.strokes = nextStrokes;
        changed = true;
      }
    }

    if (!this.eraseHighlighterOnly) {
      if (page.shapes?.length) {
        const hitShape = page.shapes.some((sh) => hitTestShape(sh, x, y, r));
        if (hitShape) {
          ensureSnapshot();
          page.shapes = page.shapes.filter((sh) => !hitTestShape(sh, x, y, r));
          changed = true;
        }
      }
      if (page.tapes?.length) {
        const hitTape = page.tapes.some((tp) => hitTestTape(tp, x, y, r * 0.6));
        if (hitTape) {
          ensureSnapshot();
          page.tapes = page.tapes.filter((tp) => !hitTestTape(tp, x, y, r * 0.6));
          changed = true;
        }
      }
    }

    if (changed && repaint) this.redrawPageInk(pageIndex);
    return changed;
  }

  startLaserLoop() {
    if (this.laserAnimFrame) return;
    const tick = () => {
      const now = performance.now();
      this.laserTrails = this.laserTrails.filter((t) => !t.releasedAt || (now - t.releasedAt) < 1350);
      this.redrawPageInteraction(this.laserPageIndex);
      if (this.laserTrails.length > 0 || this.laserDot) {
        this.laserAnimFrame = requestAnimationFrame(tick);
      } else {
        this.laserAnimFrame = null;
      }
    };
    this.laserAnimFrame = requestAnimationFrame(tick);
  }

  // ==================== LASSO 7-ACTION CAPSULE MENU ====================
  finalizeLassoSelection(pageIndex) {
    const page = this.getPage(pageIndex);
    if (!page || this.lassoPoints.length < 4) {
      this.lassoPoints = [];
      this.redrawPageInteraction(pageIndex);
      return;
    }

    const poly = this.lassoPoints;
    const sel = { strokes: new Set(), shapes: new Set(), tapes: new Set(), texts: new Set(), images: new Set(), bounds: null };

    for (const s of page.strokes) {
      const insideCount = s.points.filter((p) => pointInPolygon(p, poly)).length;
      if (insideCount >= Math.max(1, Math.floor(s.points.length * 0.4))) sel.strokes.add(s.id);
    }
    for (const sh of page.shapes) {
      const cx = sh.kind === 'line' || sh.kind === 'arrow' ? (sh.x1 + sh.x2) / 2 : sh.x + sh.w / 2;
      const cy = sh.kind === 'line' || sh.kind === 'arrow' ? (sh.y1 + sh.y2) / 2 : sh.y + sh.h / 2;
      if (pointInPolygon({ x: cx, y: cy }, poly)) sel.shapes.add(sh.id);
    }
    for (const tp of (page.tapes || [])) {
      if (tp.points?.some((p) => pointInPolygon(p, poly))) sel.tapes.add(tp.id);
    }
    for (const t of page.texts) {
      if (pointInPolygon({ x: t.x + 40, y: t.y + 15 }, poly)) sel.texts.add(t.id);
    }
    for (const img of page.images) {
      if (pointInPolygon({ x: img.x + img.w / 2, y: img.y + img.h / 2 }, poly)) sel.images.add(img.id);
    }

    this.lassoPoints = [];
    const bounds = getSelectionBounds(page, sel);
    if (!bounds) {
      this.clearSelection();
      return;
    }

    sel.bounds = bounds;
    this.selection = sel;
    this.selectionPageIndex = pageIndex;
    this.updateLassoPillPosition();
    this.redrawPageInteraction(pageIndex);
  }

  updateLassoPillPosition() {
    const view = this.pageViews[this.selectionPageIndex];
    if (!this.selection?.bounds || !view) {
      this.lassoPill.classList.add('hidden');
      return;
    }
    if (this.lassoPill.parentElement !== view.wrapper) {
      view.wrapper.appendChild(this.lassoPill);
    }
    const b = this.selection.bounds;
    this.lassoPill.classList.remove('hidden');
    this.lassoPill.style.left = `${(b.x + b.w / 2) * this.zoomLevel}px`;
    this.lassoPill.style.top = `${Math.max(8, b.y * this.zoomLevel - 42)}px`;
  }

  clearSelection() {
    const prevIdx = this.selectionPageIndex;
    this.selection = null;
    this.lassoPoints = [];
    this.lassoPill?.classList.add('hidden');
    if (this.pageViews[prevIdx]) this.redrawPageInteraction(prevIdx);
  }

  translateSelection(dx, dy) {
    const idx = this.selectionPageIndex;
    const page = this.getPage(idx);
    if (!page || !this.selection) return;

    for (const s of page.strokes) {
      if (this.selection.strokes.has(s.id)) for (const p of s.points) { p.x += dx; p.y += dy; }
    }
    for (const sh of page.shapes) {
      if (!this.selection.shapes.has(sh.id)) continue;
      if (sh.kind === 'line' || sh.kind === 'arrow') { sh.x1 += dx; sh.y1 += dy; sh.x2 += dx; sh.y2 += dy; }
      else if (sh.kind === 'triangle' && sh.vertices) { sh.x += dx; sh.y += dy; for (const v of sh.vertices) { v.x += dx; v.y += dy; } }
      else { sh.x += dx; sh.y += dy; }
    }
    for (const tp of (page.tapes || [])) {
      if (this.selection.tapes?.has(tp.id)) for (const p of tp.points) { p.x += dx; p.y += dy; }
    }
    for (const t of page.texts) { if (this.selection.texts.has(t.id)) { t.x += dx; t.y += dy; } }
    for (const im of page.images) { if (this.selection.images.has(im.id)) { im.x += dx; im.y += dy; } }

    this.selection.bounds.x += dx;
    this.selection.bounds.y += dy;
    this.updateLassoPillPosition();
    this.redrawPageInk(idx);
  }

  scaleSelectionTo(targetX, targetY) {
    const idx = this.selectionPageIndex;
    const page = this.getPage(idx);
    if (!page || !this.selection?.bounds) return;
    const b = this.selection.bounds;
    const newW = Math.max(30, targetX - b.x);
    const newH = Math.max(30, targetY - b.y);
    const sx = newW / b.w;
    const sy = newH / b.h;
    const ox = b.x, oy = b.y;

    for (const s of page.strokes) {
      if (this.selection.strokes.has(s.id)) for (const p of s.points) { p.x = ox + (p.x - ox) * sx; p.y = oy + (p.y - oy) * sy; }
    }
    for (const sh of page.shapes) {
      if (!this.selection.shapes.has(sh.id)) continue;
      if (sh.kind === 'line' || sh.kind === 'arrow') {
        sh.x1 = ox + (sh.x1 - ox) * sx; sh.y1 = oy + (sh.y1 - oy) * sy;
        sh.x2 = ox + (sh.x2 - ox) * sx; sh.y2 = oy + (sh.y2 - oy) * sy;
      } else if (sh.kind === 'triangle' && sh.vertices) {
        for (const v of sh.vertices) { v.x = ox + (v.x - ox) * sx; v.y = oy + (v.y - oy) * sy; }
      } else {
        sh.x = ox + (sh.x - ox) * sx; sh.y = oy + (sh.y - oy) * sy;
        sh.w *= sx; sh.h *= sy;
      }
    }
    for (const tp of (page.tapes || [])) {
      if (this.selection.tapes?.has(tp.id)) for (const p of tp.points) { p.x = ox + (p.x - ox) * sx; p.y = oy + (p.y - oy) * sy; }
    }
    for (const im of page.images) {
      if (this.selection.images.has(im.id)) {
        im.x = ox + (im.x - ox) * sx; im.y = oy + (im.y - oy) * sy;
        im.w *= sx; im.h *= sy;
      }
    }

    b.w = newW;
    b.h = newH;
    this.updateLassoPillPosition();
    this.redrawPageInk(idx);
  }

  captureSelectionClipboard(page) {
    return {
      strokes: structuredClone(page.strokes.filter((s) => this.selection.strokes.has(s.id))),
      shapes: structuredClone(page.shapes.filter((sh) => this.selection.shapes.has(sh.id))),
      tapes: structuredClone((page.tapes || []).filter((tp) => this.selection.tapes?.has(tp.id))),
      texts: structuredClone(page.texts.filter((t) => this.selection.texts.has(t.id))),
      images: structuredClone(page.images.filter((im) => this.selection.images.has(im.id)))
    };
  }

  pasteLassoClipboard() {
    if (!this.lassoClipboard) return;
    const idx = this.currentPageIndex;
    const page = this.getPage(idx);
    if (!page) return;
    this.pushUndoSnapshot(idx);

    const newSel = { strokes: new Set(), shapes: new Set(), tapes: new Set(), texts: new Set(), images: new Set(), bounds: null };
    const offset = 24;

    for (const s of this.lassoClipboard.strokes) {
      const c = structuredClone(s);
      c.id = uid('stk');
      c.points.forEach((p) => { p.x += offset; p.y += offset; });
      page.strokes.push(c);
      newSel.strokes.add(c.id);
    }
    for (const sh of this.lassoClipboard.shapes) {
      const c = structuredClone(sh);
      c.id = uid('shp');
      if (c.kind === 'line' || c.kind === 'arrow') { c.x1 += offset; c.y1 += offset; c.x2 += offset; c.y2 += offset; }
      else if (c.kind === 'triangle' && c.vertices) { c.x += offset; c.y += offset; c.vertices.forEach((v) => { v.x += offset; v.y += offset; }); }
      else { c.x += offset; c.y += offset; }
      page.shapes.push(c);
      newSel.shapes.add(c.id);
    }
    for (const tp of this.lassoClipboard.tapes) {
      const c = structuredClone(tp);
      c.id = uid('tape');
      c.points.forEach((p) => { p.x += offset; p.y += offset; });
      page.tapes.push(c);
      newSel.tapes.add(c.id);
    }
    for (const t of this.lassoClipboard.texts) {
      const c = structuredClone(t);
      c.id = uid('txt');
      c.x += offset; c.y += offset;
      page.texts.push(c);
      newSel.texts.add(c.id);
    }
    for (const im of this.lassoClipboard.images) {
      const c = structuredClone(im);
      c.id = uid('img');
      c.x += offset; c.y += offset;
      page.images.push(c);
      newSel.images.add(c.id);
    }

    newSel.bounds = getSelectionBounds(page, newSel);
    this.selection = newSel;
    this.selectionPageIndex = idx;
    this.redrawPageInk(idx);
    this.renderPageDomOverlays(idx);
    this.updateLassoPillPosition();
    this.scheduleSave();
    this.showToast('Yapıştırıldı');
  }

  async handleLassoAction(act, anchorBtn) {
    if (this.handleExtraLassoActions && this.handleExtraLassoActions(act, anchorBtn)) return;
    const idx = this.selectionPageIndex;
    const page = this.getPage(idx);
    if (!page || !this.selection) return;

    // 1. Kes (Cut)
    if (act === 'cut') {
      this.lassoClipboard = this.captureSelectionClipboard(page);
      this.pushUndoSnapshot(idx);
      page.strokes = page.strokes.filter((s) => !this.selection.strokes.has(s.id));
      page.shapes = page.shapes.filter((sh) => !this.selection.shapes.has(sh.id));
      page.tapes = (page.tapes || []).filter((tp) => !this.selection.tapes?.has(tp.id));
      page.texts = page.texts.filter((t) => !this.selection.texts.has(t.id));
      page.images = page.images.filter((i) => !this.selection.images.has(i.id));
      this.clearSelection();
      this.redrawPageInk(idx);
      this.renderPageDomOverlays(idx);
      this.renderContextualRightGroup();
      this.scheduleSave();
      this.showToast('Kesildi — sağ üstten Yapıştırabilirsiniz');
      return;
    }

    // 2. Kopyala (Copy)
    if (act === 'copy') {
      this.lassoClipboard = this.captureSelectionClipboard(page);
      this.renderContextualRightGroup();
      this.showToast('Panoya kopyalandı — sağ üstten Yapıştırabilirsiniz');
      return;
    }

    // 3. Sil (Delete)
    if (act === 'delete') {
      this.pushUndoSnapshot(idx);
      page.strokes = page.strokes.filter((s) => !this.selection.strokes.has(s.id));
      page.shapes = page.shapes.filter((sh) => !this.selection.shapes.has(sh.id));
      page.tapes = (page.tapes || []).filter((tp) => !this.selection.tapes?.has(tp.id));
      page.texts = page.texts.filter((t) => !this.selection.texts.has(t.id));
      page.images = page.images.filter((i) => !this.selection.images.has(i.id));
      this.clearSelection();
      this.redrawPageInk(idx);
      this.renderPageDomOverlays(idx);
      this.scheduleSave();
      return;
    }

    // 4. Yeniden Boyutlandır & Döndür (Resize & Rotate Popover)
    if (act === 'resize') {
      const b = this.selection.bounds;
      this.openAnchoredPopover(
        anchorBtn,
        `
          <div class="popover-title">Boyutlandır ve Döndür</div>
          <div class="option-grid-3">
            <button class="option-tile" data-scale="0.75">%75 Küçült</button>
            <button class="option-tile" data-scale="1.25">%125 Büyüt</button>
            <button class="option-tile" data-scale="1.5">%150 Büyüt</button>
          </div>
          <div class="option-grid-2">
            <button class="option-tile" data-rot="-15">↺ -15° Döndür</button>
            <button class="option-tile" data-rot="15">↻ +15° Döndür</button>
          </div>
        `,
        270
      );
      this.popoverContent.querySelectorAll('[data-scale]').forEach((btn) => {
        btn.onclick = () => {
          const factor = Number(btn.dataset.scale);
          this.pushUndoSnapshot(idx, true);
          this.scaleSelectionTo(b.x + b.w * factor, b.y + b.h * factor);
          this.renderPageDomOverlays(idx);
          this.scheduleSave();
          this.closePopover();
        };
      });
      this.popoverContent.querySelectorAll('[data-rot]').forEach((btn) => {
        btn.onclick = () => {
          const rad = (Number(btn.dataset.rot) * Math.PI) / 180;
          const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
          const cos = Math.cos(rad), sin = Math.sin(rad);
          this.pushUndoSnapshot(idx, true);
          for (const s of page.strokes) {
            if (!this.selection.strokes.has(s.id)) continue;
            for (const p of s.points) {
              const dx = p.x - cx, dy = p.y - cy;
              p.x = cx + dx * cos - dy * sin;
              p.y = cy + dx * sin + dy * cos;
            }
          }
          for (const im of page.images) {
            if (this.selection.images.has(im.id)) im.rotation = ((im.rotation || 0) + Number(btn.dataset.rot)) % 360;
          }
          this.redrawPageInk(idx);
          this.renderPageDomOverlays(idx);
          this.scheduleSave();
        };
      });
      return;
    }

    // 5. Renk Değiştir (Change Color)
    if (act === 'color') {
      this.openCustomColorCallbackPopover(anchorBtn, this.getActiveColor(), (hex) => {
        this.pushUndoSnapshot(idx, true);
        for (const s of page.strokes) if (this.selection.strokes.has(s.id)) s.color = hex;
        for (const sh of page.shapes) if (this.selection.shapes.has(sh.id)) sh.color = hex;
        for (const t of page.texts) if (this.selection.texts.has(t.id)) t.color = hex;
        this.redrawPageInk(idx);
        this.renderPageDomOverlays(idx);
        this.scheduleSave();
      });
      return;
    }

    // 5b. Matematik Formülüne Dönüştür (LaTeX Typesetter)
    if (act === 'tomath') {
      this.openMathFormulaPopover?.(anchorBtn, null, true);
      return;
    }

    if (act === 'totext') {
      const b = this.selection.bounds;
      const existingTxt = page.texts.filter((t) => this.selection.texts.has(t.id)).map((t) => t.text).join(' ');
      this.openAnchoredPopover(
        anchorBtn,
        `
          <div class="popover-title">Seçime Metin Ekle</div>
          <textarea id="ocr-convert-inp" class="form-input" rows="3" placeholder="Eklenecek metni yazın…">${this.escapeHtml(existingTxt)}</textarea>
          <div style="display:flex;gap:8px;">
            <button class="hig-btn-secondary" id="ocr-copy-only" style="flex:1;font-size:13px;">Kopyala</button>
            <button class="hig-btn-primary" id="ocr-replace-btn" style="flex:1;font-size:13px;">Sayfaya Yerleştir</button>
          </div>
        `,
        285
      );
      const area = document.getElementById('ocr-convert-inp');
      setTimeout(() => { area.focus(); area.select(); }, 20);

      document.getElementById('ocr-copy-only').onclick = async () => {
        try {
          await navigator.clipboard.writeText(area.value);
          this.closePopover();
          this.showToast('Metin panoya kopyalandı');
        } catch {
          area.select();
          this.showToast('Metni kopyalamak için sistem menüsünü kullanın');
        }
      };

      document.getElementById('ocr-replace-btn').onclick = () => {
        const val = area.value.trim();
        if (!val) return;
        this.pushUndoSnapshot(idx);
        page.texts.push({
          id: uid('txt'),
          x: Math.max(20, b.x),
          y: Math.max(20, b.y),
          width: Math.max(200, b.w),
          text: val,
          fontSize: this.textSize,
          fontFamily: this.textFont,
          fontWeight: '400',
          fontStyle: 'normal',
          align: 'left',
          color: this.getActiveColor(),
          bgColor: 'transparent',
          borderColor: 'transparent'
        });
        this.closePopover();
        this.clearSelection();
        this.redrawPageInk(idx);
        this.selectToolProgrammatically('text');
        this.renderPageDomOverlays(idx);
        this.scheduleSave();
      };
      return;
    }

    // 7. Ekran Görüntüsü Al (Take High-Res Region Screenshot + Save Option)
    if (act === 'screenshot') {
      const b = this.selection.bounds;
      const { canvas: fullPageCanvas } = await renderFullPageToCanvas(page, 2);
      const crop = document.createElement('canvas');
      crop.width = Math.max(20, Math.round(b.w * 2));
      crop.height = Math.max(20, Math.round(b.h * 2));
      const cctx = crop.getContext('2d');
      cctx.drawImage(fullPageCanvas, b.x * 2, b.y * 2, b.w * 2, b.h * 2, 0, 0, crop.width, crop.height);

      const dataUrl = crop.toDataURL('image/png');
      this.openAnchoredPopover(
        anchorBtn,
        `
          <div class="popover-title">Ekran Görüntüsü</div>
          <img src="${dataUrl}" style="width:100%;max-height:150px;object-fit:contain;border:0.5px solid var(--hig-separator);border-radius:8px;margin-bottom:10px;background:#fff;" />
          <div class="hig-menu-list">
            <button class="hig-menu-item" id="ss-download"><span>PNG Olarak Kaydet</span></button>
            <button class="hig-menu-item" id="ss-remove-bg"><span>🪄 Arka Planı Silip Sticker Yap</span></button>
            <button class="hig-menu-item" id="ss-add-element"><span>Öğelere (Elements) Ekle</span></button>
          </div>
        `,
        275
      );

      document.getElementById('ss-download').onclick = () => {
        crop.toBlob((blob) => {
          if (blob) this.downloadBlob(blob, `GRSY-Notes-Kesit-${Date.now()}.png`);
        }, 'image/png');
        this.closePopover();
      };

      document.getElementById('ss-remove-bg').onclick = () => {
        this.closePopover();
        this.openBgRemoverModal(dataUrl, (cleanUrl) => {
          this.pushUndoSnapshot(idx);
          page.images.push({ id: uid('img'), src: cleanUrl, x: b.x + 20, y: b.y + 20, w: Math.min(280, b.w), h: Math.min(280, b.h) });
          this.clearSelection();
          this.selectToolProgrammatically('lasso');
          this.pageViews.forEach((_, i) => this.renderPageDomOverlays(i));
          this.scheduleSave();
        });
      };

      document.getElementById('ss-add-element').onclick = async () => {
        const elItem = { id: uid('el'), createdAt: Date.now(), dataUrl };
        await db.put('elements', elItem);
        this.customElements.push(elItem);
        this.closePopover();
        this.showToast('Öğeler koleksiyonuna eklendi');
      };
    }
  }

  // ==================== ZOOM WRITING WINDOW ====================
  attachZoomTargetToCurrentPage() {
    const view = this.getPageView(this.currentPageIndex);
    if (!view) return;
    if (this.zoomTargetBox.parentElement !== view.wrapper) {
      view.wrapper.appendChild(this.zoomTargetBox);
    }
    this.updateZoomTargetOverlay();
  }

  bindZoomWindowEvents() {
    document.getElementById('btn-zoom-window').addEventListener('click', (e) => {
      this.zoomWindowOpen = !this.zoomWindowOpen;
      e.currentTarget.classList.toggle('active', this.zoomWindowOpen);
      this.zoomDock.classList.toggle('hidden', !this.zoomWindowOpen);
      this.zoomTargetBox.classList.toggle('hidden', !this.zoomWindowOpen);
      this.attachZoomTargetToCurrentPage();
      if (this.zoomWindowOpen) this.renderZoomWindowCanvas();
    });

    document.getElementById('zoom-close-btn').addEventListener('click', () => {
      this.zoomWindowOpen = false;
      document.getElementById('btn-zoom-window').classList.remove('active');
      this.zoomDock.classList.add('hidden');
      this.zoomTargetBox.classList.add('hidden');
    });

    document.getElementById('zoom-step-left').addEventListener('click', () => {
      this.zoomBox.x = Math.max(28, this.zoomBox.x - 140);
      this.updateZoomTargetOverlay();
      this.renderZoomWindowCanvas();
    });

    document.getElementById('zoom-step-right').addEventListener('click', () => this.advanceZoomBoxRight());

    document.getElementById('zoom-next-line').addEventListener('click', () => {
      this.zoomBox.x = 48;
      this.zoomBox.y = Math.min(960, this.zoomBox.y + 34);
      this.updateZoomTargetOverlay();
      this.renderZoomWindowCanvas();
    });

    let draggingBox = false, bx0 = 0, by0 = 0, sx0 = 0, sy0 = 0;
    this.zoomTargetBox.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      draggingBox = true;
      sx0 = e.clientX;
      sy0 = e.clientY;
      bx0 = this.zoomBox.x;
      by0 = this.zoomBox.y;
      this.zoomTargetBox.setPointerCapture(e.pointerId);
    });
    this.zoomTargetBox.addEventListener('pointermove', (e) => {
      if (!draggingBox) return;
      this.zoomBox.x = Math.max(10, bx0 + (e.clientX - sx0) / this.zoomLevel);
      this.zoomBox.y = Math.max(10, by0 + (e.clientY - sy0) / this.zoomLevel);
      this.updateZoomTargetOverlay();
      this.renderZoomWindowCanvas();
    });
    this.zoomTargetBox.addEventListener('pointerup', () => { draggingBox = false; });

    const zc = this.zoomCanvas;
    const toZoomPageCoords = (clientX, clientY) => {
      const rect = zc.getBoundingClientRect();
      const rx = (clientX - rect.left) / rect.width;
      const ry = (clientY - rect.top) / rect.height;
      return { rx, x: this.zoomBox.x + rx * this.zoomBox.w, y: this.zoomBox.y + ry * this.zoomBox.h };
    };

    let zoomPointerId = null;
    zc.addEventListener('pointerdown', (e) => {
      if (this.popover && !this.popover.classList.contains('hidden')) {
        this.closePopover();
        return;
      }
      if (this.readOnly || e.pointerType === 'touch' || zoomPointerId !== null || this.isDrawing) return;
      if (e.pointerType === 'pen') this.lastPenEventAt = performance.now();
      e.preventDefault();
      zc.setPointerCapture(e.pointerId);
      zoomPointerId = e.pointerId;
      const pt = toZoomPageCoords(e.clientX, e.clientY);

      if (this.zoomAutoArmed && pt.rx < 0.45) {
        this.zoomAutoArmed = false;
        this.advanceZoomBoxRight();
      }

      const mapped = toZoomPageCoords(e.clientX, e.clientY);
      const pageForLayer = this.getPage(this.currentPageIndex);
      if (this.activeTool !== 'eraser' && this.isActiveLayerLocked && this.isActiveLayerLocked(pageForLayer)) {
        this.showToast('Aktif katman kilitli veya gizli');
        zoomPointerId = null;
        return;
      }
      this.isZoomDrawing = true;
      this.drawingPageIndex = this.currentPageIndex;
      if (this.activeTool === 'eraser') {
        this.eraserDidSnapshot = false;
        if (this.eraseAtPoint(this.drawingPageIndex, mapped.x, mapped.y)) this.scheduleSave();
        return;
      }
      this.pushUndoSnapshot(this.currentPageIndex);
      this.currentStroke = {
        id: uid('stk'),
        layerId: pageForLayer?.activeLayerId || 'layer-default',
        tool: this.activeTool === 'highlighter' ? 'highlighter' : 'pen',
        overInk: this.activeTool === 'highlighter' ? !!this.hlOverInk : false,
        penType: this.penType,
        lineStyle: this.activeTool === 'highlighter' ? 'solid' : (this.penLineStyle || 'solid'),
        tipSharpness: this.penTipSharpness,
        pressureSensitivity: this.penPressureSensitivity,
        tipFlatness: this.penTipFlatness,
        color: this.getActiveColor(),
        size: this.getEffectiveStrokeSize(),
        opacity: this.activeTool === 'highlighter' ? 0.36 : 1,
        audioId: this.audioRecorder.isRecording ? this.audioRecorder.recordingId : null,
        audioOffsetMs: this.audioRecorder.getCurrentRecordOffsetMs(),
        points: [{ x: mapped.x, y: mapped.y, p: e.pointerType === 'pen' ? e.pressure : 0.5, tilt: this.getPenTilt(e) }]
      };
      this.renderZoomWindowCanvas();
    });

    zc.addEventListener('pointermove', (e) => {
      if (e.pointerId !== zoomPointerId || !this.isZoomDrawing) return;
      if (e.pointerType === 'pen') this.lastPenEventAt = performance.now();
      e.preventDefault();
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      let erased = false;
      for (const ev of (events.length ? events : [e])) {
        const pt = toZoomPageCoords(ev.clientX, ev.clientY);
        if (pt.rx > 0.76) this.zoomAutoArmed = true;
        if (this.activeTool === 'eraser') erased = this.eraseAtPoint(this.drawingPageIndex, pt.x, pt.y, false) || erased;
        else this.currentStroke?.points.push({ x: pt.x, y: pt.y, p: ev.pointerType === 'pen' ? ev.pressure : 0.5, tilt: this.getPenTilt(ev) });
      }
      if (erased) {
        this.redrawPageInk(this.drawingPageIndex);
        this.scheduleSave();
      } else if (this.currentStroke) {
        this.schedulePageInteraction(this.drawingPageIndex, true);
      }
    });

    const endZoomStroke = (ev) => {
      if (ev.pointerId !== zoomPointerId) return;
      zoomPointerId = null;
      if (!this.isZoomDrawing) return;
      this.isZoomDrawing = false;
      if (ev.pointerType === 'pen') this.lastPenEventAt = performance.now();
      const idx = this.drawingPageIndex;
      const page = this.getPage(idx);
      if (page && this.currentStroke) {
        if (this.tryScribbleErase(idx, page)) return;
        let committedStroke = this.currentStroke;
        const canNeat = this.neatHandwriting && this.activeTool === 'pen' && committedStroke.tool === 'pen';
        if (canNeat) {
          committedStroke = beautifySingleStroke(committedStroke, { strength: this.neatStrength });
        }
        page.strokes.push(committedStroke);
        this.currentStroke = null;
        this.commitStrokeIncremental(idx, committedStroke);
        if (canNeat) this.queueStrokeForNeatWord(idx, committedStroke);
        this.scheduleSave();
      }
    };
    zc.addEventListener('pointerup', endZoomStroke);
    zc.addEventListener('pointercancel', endZoomStroke);
  }

  getPenTilt(event) {
    if (event.pointerType !== 'pen') return 0;
    if (event.altitudeAngle > 0 && event.altitudeAngle <= Math.PI / 2) {
      return Math.cos(event.altitudeAngle);
    }
    return Math.min(1, Math.hypot(event.tiltX || 0, event.tiltY || 0) / 90);
  }

  advanceZoomBoxRight() {
    const page = this.getPage(this.currentPageIndex);
    const dim = getPageDimensions(page?.orientation || 'portrait');
    const step = Math.round(this.zoomBox.w * 0.62);
    if (this.zoomBox.x + this.zoomBox.w + step > dim.width - 24) {
      this.zoomBox.x = 48;
      this.zoomBox.y = Math.min(dim.height - this.zoomBox.h - 20, this.zoomBox.y + 34);
    } else {
      this.zoomBox.x += step;
    }
    this.updateZoomTargetOverlay();
    this.renderZoomWindowCanvas();
  }

  updateZoomTargetOverlay() {
    if (!this.zoomWindowOpen) return;
    const page = this.getPage(this.currentPageIndex);
    const dim = getPageDimensions(page?.orientation || 'portrait');
    const container = document.getElementById('zoom-canvas-container');
    const cw = container.clientWidth || 760;
    const ch = container.clientHeight || 168;
    this.zoomBox.h = 84;
    this.zoomBox.w = Math.min(dim.width - 40, Math.round(this.zoomBox.h * (cw / ch)));

    this.zoomTargetBox.style.left = `${this.zoomBox.x * this.zoomLevel}px`;
    this.zoomTargetBox.style.top = `${this.zoomBox.y * this.zoomLevel}px`;
    this.zoomTargetBox.style.width = `${this.zoomBox.w * this.zoomLevel}px`;
    this.zoomTargetBox.style.height = `${this.zoomBox.h * this.zoomLevel}px`;
  }

  renderZoomWindowCanvas() {
    if (!this.zoomWindowOpen) return;
    const view = this.getPageView(this.currentPageIndex);
    const page = this.getPage(this.currentPageIndex);
    if (!view?.hydrated || !page) return;

    const container = document.getElementById('zoom-canvas-container');
    const cw = container.clientWidth || 760;
    const ch = container.clientHeight || 168;
    const dpr = Math.min(window.devicePixelRatio || 2, 2.5);

    const width = Math.round(cw * dpr);
    const height = Math.round(ch * dpr);
    if (this.zoomCanvas.width !== width) this.zoomCanvas.width = width;
    if (this.zoomCanvas.height !== height) this.zoomCanvas.height = height;
    const zctx = this.zoomCanvas.getContext('2d');
    zctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    zctx.clearRect(0, 0, cw, ch);

    const dim = getPageDimensions(page.orientation);
    const scaleX = cw / this.zoomBox.w;
    const scaleY = ch / this.zoomBox.h;
    const bx = this.zoomBox.x;
    const by = this.zoomBox.y;
    const boxRect = { ox: bx, oy: by, tw: this.zoomBox.w, th: this.zoomBox.h };

    // Render crisp vector paper, strokes, shapes, tapes & text directly at Retina zoom scale!
    zctx.save();
    zctx.setTransform(dpr * scaleX, 0, 0, dpr * scaleY, -bx * dpr * scaleX, -by * dpr * scaleY);

    const source = page.pdfBgDataUrl || page.customTemplateDataUrl;
    if (!source) {
      renderPaperTemplate(zctx, dim.width, dim.height, page.template);
    } else {
      zctx.fillStyle = '#FFFFFF';
      zctx.fillRect(bx, by, this.zoomBox.w, this.zoomBox.h);
      const image = this.pdfBgCache.get(source);
      if (image && image.complete && image.naturalWidth) {
        zctx.drawImage(image, 0, 0, dim.width, dim.height);
      }
    }

    const canSee = (layerId) => !this.isItemLayerVisible || this.isItemLayerVisible(page, layerId);

    for (const s of (page.strokes || [])) {
      if (s.tool !== 'highlighter' || s.overInk) continue;
      if (!canSee(s.layerId) || !this.strokeIntersectsRect(s, boxRect)) continue;
      drawStroke(zctx, s, this.playbackHighlightMs);
    }
    for (const s of (page.strokes || [])) {
      if (s.tool === 'highlighter') continue;
      if (!canSee(s.layerId) || !this.strokeIntersectsRect(s, boxRect)) continue;
      drawStroke(zctx, s, this.playbackHighlightMs);
    }
    for (const sh of (page.shapes || [])) {
      if (!canSee(sh.layerId)) continue;
      drawShape(zctx, sh);
    }
    for (const s of (page.strokes || [])) {
      if (s.tool !== 'highlighter' || !s.overInk) continue;
      if (!canSee(s.layerId) || !this.strokeIntersectsRect(s, boxRect)) continue;
      drawStroke(zctx, s, this.playbackHighlightMs);
    }
    for (const tp of (page.tapes || [])) {
      if (!canSee(tp.layerId)) continue;
      drawTape(zctx, tp);
    }
    for (const t of (page.texts || [])) {
      if (!canSee(t.layerId)) continue;
      if (t.x > bx + this.zoomBox.w || t.y > by + this.zoomBox.h) continue;
      zctx.save();
      zctx.fillStyle = t.color || '#000000';
      zctx.font = `${t.fontWeight || '400'} ${t.fontSize || 16}px ${t.fontFamily || '-apple-system, sans-serif'}`;
      const lines = String(t.text || '').split('\n');
      const lh = (t.fontSize || 16) * 1.4;
      lines.forEach((line, i) => zctx.fillText(line, t.x + 8, t.y + 5 + (t.fontSize || 16) + i * lh));
      zctx.restore();
    }

    if (this.currentStroke && this.drawingPageIndex === this.currentPageIndex) {
      drawStroke(zctx, this.currentStroke);
    }
    zctx.restore();
  }

  // ==================== SYNCED AUDIO RECORDING ====================
  bindAudioEvents() {
    this.audioRecorder.onPlaybackTick = (ms) => {
      const previous = this.playbackHighlightMs;
      this.playbackHighlightMs = ms;
      if (previous === ms) return;
      // Untimed ink and timed ink on the same side of the playhead keep their existing appearance.
      const before = previous === null ? Infinity : previous;
      const after = ms === null ? Infinity : ms;
      const low = Math.min(before, after);
      const high = Math.max(before, after);
      for (const view of this.hydratedPageViews) {
        if (!view.playbackThresholds) {
          const page = this.activeNotebook?.pages[view.pageIndex];
          view.playbackThresholds = (page?.strokes || []).flatMap((stroke) =>
            Number.isFinite(stroke.audioOffsetMs) ? [stroke.audioOffsetMs] : []
          ).sort((a, b) => a - b);
        }
        const times = view.playbackThresholds;
        let start = 0;
        let end = times.length;
        while (start < end) {
          const mid = (start + end) >>> 1;
          if (times[mid] <= low) start = mid + 1;
          else end = mid;
        }
        if (start < times.length && times[start] <= high) this.redrawPageInk(view.pageIndex, true);
      }
    };

    this.audioRecorder.onStateChange = () => {
      document.getElementById('btn-audio-rec').classList.toggle('recording', this.audioRecorder.isRecording);
      this.renderAudioStatusBar();
    };

    document.getElementById('btn-audio-rec').addEventListener('click', async (e) => {
      if (!this.activeNotebook) return;
      this.closePopover();
      if (this.audioRecorder.isRecording) {
        await this.finishAudioRecording();
        return;
      }
      const recs = await db.getAudioForNotebook(this.activeNotebook.id);
      if (recs.length > 0) {
        this.openAudioRecordingsPopover(e.currentTarget, true);
      } else {
        this.startNewAudioRecording();
      }
    });
  }

  async startNewAudioRecording() {
    try {
      await this.audioRecorder.startRecording(this.activeNotebook.id, this.currentPageIndex);
      this.showToast('Ses kaydı başladı');
    } catch {
      this.showToast('Mikrofon izni alınamadı');
    }
  }

  async finishAudioRecording() {
    try {
      if (await this.audioRecorder.stopRecording()) this.showToast('Ses kaydı kaydedildi');
    } catch {
      this.showToast('Ses kaydı kaydedilemedi. Depolama alanını kontrol edin.');
    }
  }

  followItemLink(target) {
    if (!target) return;
    if (/^\d+$/.test(target)) {
      const pg = Math.max(0, Math.min((this.activeNotebook?.pages.length || 1) - 1, Number(target) - 1));
      this.scrollToPage(pg, true);
    } else if (/^https?:\/\//i.test(target)) {
      window.open(target, '_blank', 'noopener');
    }
  }

  async openAudioRecordingsPopover(anchorEl, includeStartBtn = true) {
    if (!this.activeNotebook) return;
    const recs = await db.getAudioForNotebook(this.activeNotebook.id);
    this.openAnchoredPopover(
      anchorEl,
      `
        <div class="popover-title">Ses Kayıtları, Transkript & Özet (${recs.length})</div>
        ${includeStartBtn ? `<button class="hig-btn-primary" id="pop-start-new-rec" style="width:100%;margin-bottom:8px;">Yeni Ses Kaydı Başlat</button>` : ''}
        ${recs.length > 0 ? `<input type="text" id="rec-tr-search" class="form-input" placeholder="Transkript içinde ara..." style="margin-bottom:8px;font-size:13px;" />` : ''}
        ${recs.length === 0
          ? `<div style="font-size:13px;color:var(--hig-text-secondary);text-align:center;padding:8px;">Kayıtlı ses notu bulunmuyor.</div>`
          : `<div class="hig-menu-list" id="rec-list-wrap" style="max-height:240px;overflow-y:auto;">
              ${recs.map((r, i) => `
                <div style="padding:8px 4px;border-bottom:0.5px solid var(--hig-separator);">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <div>
                      <div style="font-size:13.5px;font-weight:600;">Kayıt ${i + 1} (Sayfa ${(r.pageIndex ?? 0) + 1})</div>
                      <div style="font-size:11.5px;color:var(--hig-text-secondary);">${formatDuration(r.durationMs)}</div>
                    </div>
                    <div style="display:flex;gap:5px;">
                      <button class="tb-mini-pill active" data-play-rec="${r.id}">Dinle</button>
                      <button class="tb-mini-pill" data-del-rec="${r.id}" style="color:var(--hig-red);">Sil</button>
                    </div>
                  </div>
                  ${r.transcript?.length ? `
                    <div class="rec-tr-text" style="font-size:11.5px;color:var(--hig-text-secondary);margin-top:5px;">
                      📝 ${r.transcript.map((seg) => `[${formatDuration(seg.offsetMs)}] ${this.escapeHtml(seg.text)}`).join(' ')}
                    </div>
                  ` : ''}
                  ${r.summary ? `
                    <div style="font-size:11.5px;background:var(--hig-surface-secondary);padding:5px 7px;border-radius:6px;margin-top:4px;">
                      <strong>Özet:</strong><br/>${this.escapeHtml(r.summary)}
                    </div>
                  ` : ''}
                </div>
              `).join('')}
            </div>`
        }
      `,
      315
    );

    const trSearch = document.getElementById('rec-tr-search');
    if (trSearch) {
      trSearch.oninput = () => {
        const q = trSearch.value.trim().toLowerCase();
        this.popoverContent.querySelectorAll('#rec-list-wrap > div').forEach((card) => {
          card.style.display = !q || card.innerText.toLowerCase().includes(q) ? '' : 'none';
        });
      };
    }

    const startBtn = document.getElementById('pop-start-new-rec');
    if (startBtn) {
      startBtn.onclick = () => {
        this.closePopover();
        this.startNewAudioRecording();
      };
    }

    this.popoverContent.querySelectorAll('[data-play-rec]').forEach((btn) => {
      btn.onclick = () => {
        const rec = recs.find((x) => x.id === btn.dataset.playRec);
        if (rec) {
          if (typeof rec.pageIndex === 'number' && rec.pageIndex < this.activeNotebook.pages.length) {
            this.scrollToPage(rec.pageIndex, true);
          }
          this.audioRecorder.playRecording(rec);
          this.closePopover();
        }
      };
    });

    this.popoverContent.querySelectorAll('[data-del-rec]').forEach((btn) => {
      btn.onclick = async () => {
        await db.delete('audioRecordings', btn.dataset.delRec);
        this.openAudioRecordingsPopover(anchorEl, includeStartBtn);
      };
    });
  }

  renderAudioStatusBar() {
    if (this.audioRecorder.isRecording) {
      this.audioStatusBar.classList.remove('hidden');
      const elapsed = Date.now() - this.audioRecorder.startTimeMs;
      this.audioStatusBar.innerHTML = `
        <span class="audio-rec-dot"></span>
        <strong>Kayıt Sürüyor (${formatDuration(elapsed)})</strong>
        <button class="tb-mini-pill" id="bar-stop-rec">Durdur</button>
      `;
      document.getElementById('bar-stop-rec').onclick = () => this.finishAudioRecording();
      clearTimeout(this._recUiTick);
      this._recUiTick = setTimeout(() => this.renderAudioStatusBar(), 500);
    } else if (this.audioRecorder.activeRecording) {
      this.audioStatusBar.classList.remove('hidden');
      const curMs = this.audioRecorder.audioEl.currentTime * 1000;
      const totMs = this.audioRecorder.activeRecording.durationMs || 1;
      const paused = this.audioRecorder.audioEl.paused;
      this.audioStatusBar.innerHTML = `
        <button class="tb-mini-pill active" id="bar-toggle-play">${paused ? 'Oynat' : 'Duraklat'}</button>
        <span style="font-weight:600;">${formatDuration(curMs)} / ${formatDuration(totMs)}</span>
        <button class="tb-mini-pill" id="bar-close-play" style="color:var(--hig-red);">Kapat</button>
      `;
      document.getElementById('bar-toggle-play').onclick = () => this.audioRecorder.togglePause();
      document.getElementById('bar-close-play').onclick = () => this.audioRecorder.stopPlayback();
    } else {
      this.audioStatusBar.classList.add('hidden');
    }
  }

  findTimestampedStrokeNear(pageIndex, x, y) {
    const page = this.getPage(pageIndex);
    if (!page) return null;
    for (const s of page.strokes) {
      if (typeof s.audioOffsetMs !== 'number') continue;
      if (s.points.some((p) => Math.hypot(p.x - x, p.y - y) < 18)) return s;
    }
    return null;
  }

  async downloadBlob(blob, filename) {
    const safeName = String(filename || 'belge').replace(/[\\/:*?"<>|]+/g, '_');

    // Native iPadOS Share Sheet via Capacitor Filesystem + Share
    const cap = window.Capacitor;
    const fs = cap?.Plugins?.Filesystem;
    const share = cap?.Plugins?.Share;
    if (cap?.isNativePlatform?.() && fs && share) {
      try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        const chunk = 32768;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        const b64 = btoa(binary);
        const writeRes = await fs.writeFile({
          path: `exports/${safeName}`,
          data: b64,
          directory: 'CACHE',
          recursive: true
        });
        await share.share({
          title: safeName,
          url: writeRes.uri,
          dialogTitle: safeName
        });
        return;
      } catch (err) {
        const msg = String(err?.message || err || '').toLowerCase();
        if (msg.includes('cancel') || msg.includes('dismiss') || msg.includes('abort')) {
          return;
        }
      }
    }

    // Mobile Safari Web Share Level 2 Fallback
    const isAppleTouch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1 && /iPad|iPhone|Macintosh/i.test(navigator.userAgent || '');
    if (isAppleTouch && navigator.canShare && typeof File !== 'undefined') {
      try {
        const fileObj = new File([blob], safeName, { type: blob.type || 'application/octet-stream' });
        if (navigator.canShare({ files: [fileObj] })) {
          await navigator.share({ files: [fileObj], title: safeName });
          return;
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }

    // Desktop browser download fallback
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new GoodNotesApp();
  app.init();
  window.__goodNotesApp = app;
});
