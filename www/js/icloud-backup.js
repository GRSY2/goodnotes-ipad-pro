const AUTO_BACKUP_FILENAME = 'GRSY-Notes-Otomatik-Yedek.json';
const AUTO_SLOT_KEY = 'grsy_notes_auto_slot_v1';
const LAST_AUTO_KEY = 'grsy_notes_last_auto_mirror';
const LAST_EXPORT_KEY = 'grsy_notes_last_backup_file_v1';
const STORES = ['folders', 'notebooks', 'flashcardSets', 'elements', 'audioRecordings'];
const PREFS = {
  penPresets: 'grsy_pen_presets_v1',
  studyStats: 'grsy_study_stats_v1',
  pinHash: 'grsy_pin_hash_v1',
  pinHint: 'grsy_pin_hint_v1'
};

function toBase64(bytes) {
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 32768) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
  }
  return btoa(chunks.join(''));
}

const fromBase64 = (text) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

async function backupKey(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

export async function encodeBackup(payload, password) {
  if (!password) return JSON.stringify(payload);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await backupKey(password, salt), bytes);
  return JSON.stringify({
    app: 'GRSY Notes', encrypted: 'aes-gcm-v1',
    salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(encrypted))
  });
}

export async function decodeBackup(json, getPassword) {
  let data = JSON.parse(json);
  if (data?.encrypted) {
    if (data.encrypted !== 'aes-gcm-v1') throw new Error('Bu yedeğin şifreleme sürümü desteklenmiyor');
    const password = await getPassword();
    if (password === null) return null;
    try {
      const salt = fromBase64(data.salt);
      const iv = fromBase64(data.iv);
      if (salt.length !== 16 || iv.length !== 12) throw new Error('Invalid encryption parameters');
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv }, await backupKey(password, salt), fromBase64(data.data)
      );
      data = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      throw new Error('Yedek parolası yanlış veya şifreli dosya hasarlı');
    }
  }
  return data;
}

function validateBackup(data) {
  if (!data || (!Array.isArray(data.notebooks) && !Array.isArray(data.folders))) {
    throw new Error('Geçersiz yedek formatı');
  }
  return Object.fromEntries(STORES.map((name) => {
    const records = data[name] === undefined ? [] : data[name];
    const ids = new Set();
    if (!Array.isArray(records)) throw new Error('Yedekte geçersiz kayıt listesi var');
    for (const record of records) {
      if (typeof record?.id !== 'string' || !record.id || ids.has(record.id)) {
        throw new Error('Yedekte eksik veya yinelenen kayıt kimliği var');
      }
      if ((name === 'notebooks' || name === 'folders') && typeof record.title !== 'string') {
        throw new Error('Yedekte başlığı eksik defter veya klasör var');
      }
      if (name === 'notebooks' && (!Array.isArray(record.pages) || record.pages.some((page) =>
        !page || typeof page.id !== 'string' ||
        ['strokes', 'texts', 'shapes', 'images', 'tables', 'tapes', 'layers', 'pdfTextItems', 'pdfFormFields']
          .some((key) => page[key] != null && !Array.isArray(page[key]))
      ))) throw new Error('Yedekte geçersiz defter sayfası var');
      ids.add(record.id);
    }
    return [name, records];
  }));
}

function requestBackupPassword(exporting) {
  const modal = document.getElementById('backup-password-modal');
  const form = document.getElementById('backup-password-form');
  const password = document.getElementById('backup-password');
  const repeat = document.getElementById('backup-password-repeat');
  const error = document.getElementById('backup-password-error');
  const cancel = document.getElementById('backup-password-cancel');
  document.getElementById('backup-password-title').textContent = exporting ? 'Yedek Parolası (İsteğe Bağlı)' : 'Şifreli Yedeği Aç';
  document.getElementById('backup-password-confirmation').classList.toggle('hidden', !exporting);
  error.textContent = '';
  form.reset();
  const focus = document.activeElement;
  modal.classList.remove('hidden');
  password.focus();
  return new Promise((resolve) => {
    const close = (value) => {
      modal.classList.add('hidden');
      form.reset();
      form.onsubmit = null;
      modal.onkeydown = null;
      cancel.onclick = null;
      focus?.focus();
      resolve(value);
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      if (exporting && password.value && password.value.length < 8) {
        error.textContent = 'Yedek parolası en az 8 karakter olmalı.';
      } else if (exporting && repeat.value !== password.value) {
        error.textContent = 'Parolalar eşleşmedi.';
      } else {
        close(password.value);
      }
    };
    cancel.onclick = () => close(null);
    modal.onkeydown = (event) => { if (event.key === 'Escape') close(null); };
  });
}

export class ICloudBackupService {
  constructor(db) {
    this.db = db;
    this._autoTimer = null;
    this._mirrorWrite = Promise.resolve();
    this._autoError = false;
    globalThis.navigator?.storage?.persist?.().catch(() => {});
  }

  getCapPlugins() {
    return window.Capacitor?.Plugins || {};
  }

  get isAndroid() {
    return window.Capacitor?.getPlatform?.() === 'android';
  }

  get mirrorDirectory() {
    return this.isAndroid ? 'DATA' : 'LIBRARY';
  }

  getLastSyncInfo() {
    const exportTs = Number(localStorage.getItem(LAST_EXPORT_KEY) || 0);
    const autoTs = Number(localStorage.getItem(LAST_AUTO_KEY) || 0);
    const timestamp = (ts) => new Date(ts).toLocaleString('tr-TR');
    return {
      exportText: exportTs ? timestamp(exportTs) : 'Henüz hazırlanmadı',
      autoText: !this.getCapPlugins().Filesystem ? 'Uygulama içinde kullanılabilir'
        : this._autoError ? 'Son yazma başarısız'
        : autoTs ? timestamp(autoTs) : 'Bekleniyor'
    };
  }

  async buildFullBackupPayload() {
    const records = await this.db.readBackupStores(STORES);
    return {
      app: 'GRSY Notes',
      version: 3,
      exportedAt: new Date().toISOString(),
      ...records,
      preferences: Object.fromEntries(Object.entries(PREFS).map(([key, storeKey]) => [key, localStorage.getItem(storeKey)]))
    };
  }

  scheduleAutoMirror() {
    if (!this.getCapPlugins().Filesystem) return;
    clearTimeout(this._autoTimer);
    this._autoTimer = setTimeout(() => this.runAutoMirrorNow(), 12000);
  }

  runAutoMirrorNow() {
    const { Filesystem } = this.getCapPlugins();
    if (!Filesystem) return Promise.resolve(false);
    this._mirrorWrite = this._mirrorWrite.then(async () => {
      try {
        const slot = localStorage.getItem(AUTO_SLOT_KEY) === 'a' ? 'b' : 'a';
        await Filesystem.writeFile({
          path: `${slot}-${AUTO_BACKUP_FILENAME}`,
          data: JSON.stringify(await this.buildFullBackupPayload()),
          directory: this.mirrorDirectory,
          encoding: 'utf8'
        });
        localStorage.setItem(AUTO_SLOT_KEY, slot);
        localStorage.setItem(LAST_AUTO_KEY, String(Date.now()));
        this._autoError = false;
        return true;
      } catch {
        this._autoError = true;
        return false;
      }
    });
    return this._mirrorWrite;
  }

  async backupToICloudDrive() {
    const password = await requestBackupPassword(true);
    if (password === null) return { method: 'cancelled' };

    const payload = await this.buildFullBackupPayload();
    if (!password && [...payload.notebooks, ...payload.folders].some((item) => item.locked)) {
      if (!confirm('Şifresiz yedeğe kilitli defterlerin içeriği de dahil edilir. Devam edilsin mi?')) return { method: 'cancelled' };
    }
    const data = await encodeBackup(payload, password);
    const dateTag = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `GRSY-Notes-${password ? 'Sifreli-' : ''}Yedek-${dateTag}.json`;
    const { Filesystem, Share } = this.getCapPlugins();
    if (Filesystem && Share) {
      const file = await Filesystem.writeFile({ path: fileName, data, directory: 'CACHE', encoding: 'utf8' });
      try {
        await Share.share({ title: 'GRSY Notes Yedeği', url: file.uri, dialogTitle: 'Yedek Dosyasını Paylaş' });
      } catch (error) {
        if (/cancel|dismiss/i.test(error?.message || '')) return { method: 'cancelled' };
        throw error;
      }
    } else {
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    localStorage.setItem(LAST_EXPORT_KEY, String(Date.now()));
    return { method: Filesystem && Share ? 'share' : 'download', fileName };
  }

  async restoreFromJsonString(json) {
    const data = await decodeBackup(json, () => requestBackupPassword(false));
    if (data === null) return { cancelled: true };
    const records = validateBackup(data);
    const current = await this.db.readBackupStores(STORES);
    const collisions = STORES.some((name) => {
      const existing = new Set(current[name].map((record) => record.id));
      return records[name].some(({ id }) => existing.has(id));
    });
    let overwrite = false;
    if (collisions) {
      const choice = prompt('Çakışan kayıtlar var. Mevcut kayıtları korumak için 1, yedekteki kayıtlarla değiştirmek için 2 yazın.', '1');
      if (choice === null) return { cancelled: true };
      if (choice !== '1' && choice !== '2') throw new Error('Geri yükleme için 1 veya 2 seçin');
      overwrite = choice === '2';
    }
    const counts = await this.db.restoreBackupStores(records, overwrite);
    const restorePin = !localStorage.getItem(PREFS.pinHash) || overwrite;
    if (restorePin && typeof data.preferences?.pinHash === 'string' && data.preferences.pinHash !== localStorage.getItem(PREFS.pinHash)) {
      localStorage.removeItem('grsy_native_biometrics_v1');
      localStorage.removeItem('grsy_webauthn_id_v1');
    }
    for (const [key, storeKey] of Object.entries(PREFS)) {
      const value = data.preferences?.[key];
      const isLockSetting = key === 'pinHash' || key === 'pinHint';
      if (typeof value === 'string' && (!isLockSetting || restorePin)) {
        localStorage.setItem(storeKey, value);
      }
    }
    return counts;
  }

  async restoreFromDeviceDocumentsMirror() {
    const { Filesystem } = this.getCapPlugins();
    if (!Filesystem) throw new Error('Otomatik yedek uygulama içinde kullanılabilir');
    const slot = localStorage.getItem(AUTO_SLOT_KEY) === 'b' ? 'b' : 'a';
    const candidates = [
      [`${slot}-${AUTO_BACKUP_FILENAME}`, this.mirrorDirectory],
      [`${slot === 'a' ? 'b' : 'a'}-${AUTO_BACKUP_FILENAME}`, this.mirrorDirectory],
      [AUTO_BACKUP_FILENAME, this.isAndroid ? 'DATA' : 'DOCUMENTS']
    ];
    for (const [path, directory] of candidates) {
      let data;
      try {
        ({ data } = await Filesystem.readFile({ path, directory, encoding: 'utf8' }));
        validateBackup(JSON.parse(data));
      } catch {
        continue;
      }
      return this.restoreFromJsonString(data);
    }
    throw new Error('Geçerli bir otomatik yedek bulunamadı');
  }
}
