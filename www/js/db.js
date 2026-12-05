// IndexedDB Storage Engine for GoodNotes Pro
import { normalizeTemplateId } from './templates.js';

const DB_NAME = 'GoodNotesProDB';
const DB_VERSION = 2;

export class StorageDB {
  constructor() {
    this.db = null;
  }

  async init() {
    if (this.db) return this.db;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('folders')) {
          db.createObjectStore('folders', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('notebooks')) {
          db.createObjectStore('notebooks', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('flashcardSets')) {
          db.createObjectStore('flashcardSets', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('elements')) {
          db.createObjectStore('elements', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('audioRecordings')) {
          const store = db.createObjectStore('audioRecordings', { keyPath: 'id' });
          store.createIndex('notebookId', 'notebookId', { unique: false });
        }
      };
      req.onsuccess = async (e) => {
        this.db = e.target.result;
        await this.migrateAndSeed();
        resolve(this.db);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async getAll(storeName) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async get(storeName, id) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async put(storeName, item) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error);
    });
  }

  async readBackupStores(names) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(names, 'readonly');
      const data = {};
      for (const name of names) {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => { data[name] = request.result; };
      }
      tx.oncomplete = () => resolve(data);
      tx.onabort = () => reject(tx.error);
    });
  }

  async restoreBackupStores(data, overwrite) {
    await this.init();
    return new Promise((resolve, reject) => {
      const names = Object.keys(data);
      const tx = this.db.transaction(names, 'readwrite');
      const counts = Object.fromEntries(names.map((name) => [name, 0]));
      tx.oncomplete = () => resolve(counts);
      tx.onabort = () => reject(tx.error || new Error('Geri yükleme tamamlanamadı'));
      try {
        for (const name of names) {
          const store = tx.objectStore(name);
          for (const record of data[name]) {
            const request = overwrite ? store.put(record) : store.add(record);
            request.onsuccess = () => { counts[name]++; };
            if (!overwrite) request.onerror = (event) => {
              if (request.error?.name === 'ConstraintError') {
                event.preventDefault();
                event.stopPropagation();
              }
            };
          }
        }
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }

  async delete(storeName, id) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAudioForNotebook(notebookId) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('audioRecordings', 'readonly');
      const idx = tx.objectStore('audioRecordings').index('notebookId');
      const req = idx.getAll(notebookId);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async migrateAndSeed() {
    const notebooks = await new Promise((resolve) => {
      const tx = this.db.transaction('notebooks', 'readonly');
      const req = tx.objectStore('notebooks').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });

    let remaining = 0;

    for (const nb of notebooks) {
      let changed = false;
      const planMatch = (nb.title || '').match(/^Günlük Plan\s*[—-]\s*(\d{2})\.(\d{2})\.(\d{4})$/);
      if (planMatch && !nb.plannerDateKey) {
        nb.docType = 'daily-planner';
        nb.plannerDateKey = `${planMatch[3]}-${planMatch[2]}-${planMatch[1]}`;
        changed = true;
      }
      if (nb.docType !== 'daily-planner') remaining++;
      const template = normalizeTemplateId(nb.defaultTemplate);
      if (!nb.defaultPaperColor || nb.defaultTemplate !== template) {
        nb.defaultPaperColor ||= 'white';
        nb.defaultTemplate = template;
        changed = true;
      }
      for (const p of (nb.pages || [])) {
        const pageTemplate = p.pdfBgDataUrl ? 'blank' : normalizeTemplateId(p.template);
        if (!p.paperColor || p.template !== pageTemplate) {
          p.paperColor ||= 'white';
          p.template = pageTemplate;
          changed = true;
        }
      }
      if (changed) await this.put('notebooks', nb);
    }

    if (remaining > 0) return;

    const now = Date.now();
    const squaredNotebook = {
      id: 'nb-starter-squared',
      title: 'Kareli Defter',
      folderId: null,
      coverId: 'ocean-leather',
      defaultTemplate: 'squared',
      defaultPaperColor: 'white',
      defaultOrientation: 'portrait',
      scrollDirection: 'vertical',
      favorite: true,
      trashed: false,
      createdAt: now - 3600000,
      updatedAt: now,
      pages: [
        {
          id: 'page-sq-1',
          template: 'squared',
          paperColor: 'white',
          orientation: 'portrait',
          bookmarked: false,
          outlineTitle: 'Sayfa 1',
          pdfBgDataUrl: null,
          strokes: [],
          shapes: [],
          texts: [],
          images: []
        },
        {
          id: 'page-sq-2',
          template: 'squared',
          paperColor: 'white',
          orientation: 'portrait',
          bookmarked: false,
          outlineTitle: 'Sayfa 2',
          pdfBgDataUrl: null,
          strokes: [],
          shapes: [],
          texts: [],
          images: []
        }
      ]
    };

    const ruledNotebook = {
      id: 'nb-starter-ruled',
      title: 'Çizgili Defter',
      folderId: null,
      coverId: 'slate-pro',
      defaultTemplate: 'ruled',
      defaultPaperColor: 'white',
      defaultOrientation: 'portrait',
      scrollDirection: 'vertical',
      favorite: false,
      trashed: false,
      createdAt: now - 1800000,
      updatedAt: now - 600000,
      pages: [
        {
          id: 'page-rl-1',
          template: 'ruled',
          paperColor: 'white',
          orientation: 'portrait',
          bookmarked: false,
          outlineTitle: 'Sayfa 1',
          pdfBgDataUrl: null,
          strokes: [],
          shapes: [],
          texts: [],
          images: []
        }
      ]
    };

    const blankNotebook = {
      id: 'nb-starter-blank',
      title: 'Düz Beyaz Defter',
      folderId: null,
      coverId: 'botanical-sage',
      defaultTemplate: 'blank',
      defaultPaperColor: 'white',
      defaultOrientation: 'portrait',
      scrollDirection: 'vertical',
      favorite: false,
      trashed: false,
      createdAt: now - 900000,
      updatedAt: now - 300000,
      pages: [
        {
          id: 'page-bl-1',
          template: 'blank',
          paperColor: 'white',
          orientation: 'portrait',
          bookmarked: false,
          outlineTitle: 'Sayfa 1',
          pdfBgDataUrl: null,
          strokes: [],
          shapes: [],
          texts: [],
          images: []
        }
      ]
    };

    await this.put('notebooks', squaredNotebook);
    await this.put('notebooks', ruledNotebook);
    await this.put('notebooks', blankNotebook);
  }
}

export const db = new StorageDB();
