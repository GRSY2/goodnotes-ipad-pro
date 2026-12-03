// iCloud Drive Backup, Native iOS Files Sync & Persistent Auto-Mirror Service for GRSY Notes

const AUTO_BACKUP_FILENAME = 'GRSY-Notes-Otomatik-Yedek.json';
const LAST_SYNC_KEY = 'grsy_notes_last_icloud_sync';
const LAST_AUTO_KEY = 'grsy_notes_last_auto_mirror';

export class ICloudBackupService {
  constructor(db) {
    this.db = db;
    this._autoTimer = null;
    this._requestPersistentStorage();
  }

  async _requestPersistentStorage() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        await navigator.storage.persist();
      }
    } catch {
      // ignore
    }
  }

  getCapPlugins() {
    return window.Capacitor?.Plugins || {};
  }

  getLastSyncInfo() {
    const icloudTs = Number(localStorage.getItem(LAST_SYNC_KEY) || 0);
    const autoTs = Number(localStorage.getItem(LAST_AUTO_KEY) || 0);
    return {
      icloudText: icloudTs ? new Date(icloudTs).toLocaleString('tr-TR') : 'Henüz iCloud Drive\'a aktarılmadı',
      autoText: autoTs ? new Date(autoTs).toLocaleString('tr-TR') : 'Bekleniyor'
    };
  }

  async buildFullBackupPayload() {
    const [folders, notebooks, flashcardSets, elements, audioRecordings] = await Promise.all([
      this.db.getAll('folders'),
      this.db.getAll('notebooks'),
      this.db.getAll('flashcardSets'),
      this.db.getAll('elements'),
      this.db.getAll('audioRecordings')
    ]);

    return {
      app: 'GRSY Notes',
      version: 3,
      exportedAt: new Date().toISOString(),
      folders,
      notebooks,
      flashcardSets,
      elements,
      audioRecordings,
      preferences: {
        penPresets: localStorage.getItem('grsy_pen_presets_v1'),
        studyStats: localStorage.getItem('grsy_study_stats_v1'),
        pinHash: localStorage.getItem('grsy_pin_hash_v1'),
        pinHint: localStorage.getItem('grsy_pin_hint_v1')
      }
    };
  }

  // Automatically mirrors all notes into iPadOS Files -> On My iPad -> GRSY Notes (included in iOS iCloud Backup)
  scheduleAutoMirror() {
    clearTimeout(this._autoTimer);
    this._autoTimer = setTimeout(() => this.runAutoMirrorNow(), 4000);
  }

  async runAutoMirrorNow() {
    try {
      const payload = await this.buildFullBackupPayload();
      const jsonStr = JSON.stringify(payload);
      const { Filesystem } = this.getCapPlugins();

      if (Filesystem) {
        await Filesystem.writeFile({
          path: AUTO_BACKUP_FILENAME,
          data: jsonStr,
          directory: 'DOCUMENTS',
          encoding: 'utf8'
        });
      }
      localStorage.setItem(LAST_AUTO_KEY, String(Date.now()));
      return true;
    } catch {
      return false;
    }
  }

  // Opens native iPadOS Share Sheet -> "Save to Files (iCloud Drive)" in one tap!
  async backupToICloudDrive() {
    const payload = await this.buildFullBackupPayload();
    const jsonStr = JSON.stringify(payload);
    const dateTag = new Date().toISOString().slice(0, 10);
    const fileName = `GRSY-Notes-iCloud-Yedek-${dateTag}.json`;

    const { Filesystem, Share } = this.getCapPlugins();

    // 1. Try native Capacitor Filesystem + Share sheet (best on iPadOS .ipa!)
    if (Filesystem && Share) {
      try {
        const writeRes = await Filesystem.writeFile({
          path: fileName,
          data: jsonStr,
          directory: 'CACHE',
          encoding: 'utf8'
        });
        await Share.share({
          title: 'GRSY Notes iCloud Drive Yedeği',
          text: 'Açılan menüden "Dosyalara Kaydet (Save to Files) -> iCloud Drive" seçeneğine dokunun.',
          url: writeRes.uri,
          dialogTitle: 'iCloud Drive\'a Kaydet'
        });
        localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
        await this.runAutoMirrorNow();
        return { method: 'capacitor-share', fileName };
      } catch (err) {
        if (err?.message?.toLowerCase().includes('cancel')) {
          return { method: 'cancelled' };
        }
      }
    }

    // 2. Try Web Share API Level 2 with File object (supported on iPadOS Safari/WKWebView)
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const fileObj = new File([blob], fileName, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [fileObj] })) {
      try {
        await navigator.share({
          files: [fileObj],
          title: 'GRSY Notes iCloud Yedeği'
        });
        localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
        return { method: 'web-share', fileName };
      } catch (err) {
        if (err?.name === 'AbortError') return { method: 'cancelled' };
      }
    }

    // 3. Fallback direct download (Windows PC browser or Safari Downloads -> iCloud Drive)
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
    return { method: 'download', fileName };
  }

  async restoreFromJsonString(jsonStr) {
    const data = JSON.parse(jsonStr);
    if (!data || (!Array.isArray(data.notebooks) && !Array.isArray(data.folders))) {
      throw new Error('Geçersiz yedek formatı');
    }
    for (const f of (data.folders || [])) await this.db.put('folders', f);
    for (const n of (data.notebooks || [])) await this.db.put('notebooks', n);
    for (const fc of (data.flashcardSets || [])) await this.db.put('flashcardSets', fc);
    for (const el of (data.elements || [])) await this.db.put('elements', el);
    for (const ar of (data.audioRecordings || [])) await this.db.put('audioRecordings', ar);
    if (data.preferences) {
      if (typeof data.preferences.penPresets === 'string') localStorage.setItem('grsy_pen_presets_v1', data.preferences.penPresets);
      if (typeof data.preferences.studyStats === 'string') localStorage.setItem('grsy_study_stats_v1', data.preferences.studyStats);
      if (typeof data.preferences.pinHash === 'string') localStorage.setItem('grsy_pin_hash_v1', data.preferences.pinHash);
      if (typeof data.preferences.pinHint === 'string') localStorage.setItem('grsy_pin_hint_v1', data.preferences.pinHint);
    }
    localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
    return {
      notebooks: (data.notebooks || []).length,
      folders: (data.folders || []).length
    };
  }

  async restoreFromDeviceDocumentsMirror() {
    const { Filesystem } = this.getCapPlugins();
    if (!Filesystem) throw new Error('Yerel Dosyalar erişimi yalnızca iPad uygulamasında aktiftir');
    const res = await Filesystem.readFile({
      path: AUTO_BACKUP_FILENAME,
      directory: 'DOCUMENTS',
      encoding: 'utf8'
    });
    return this.restoreFromJsonString(res.data);
  }
}
