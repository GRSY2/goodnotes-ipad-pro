// Goodnotes 6 Pure-White Templates (Blank, Squared, Ruled + Dotted, Cornell, Music, Planner, Calendar, Table & Custom)

export const PAPER_THEMES = {
  white: {
    id: 'white',
    name: 'Beyaz',
    bg: '#FFFFFF',
    line: '#D4D4D8',
    accent: '#A1A1AA',
    text: '#71717A'
  }
};

export const FOLDER_COLORS = [
  '#007AFF', '#34C759', '#FF9500', '#FF3B30', '#AF52DE', '#5856D6', '#0D9488', '#64748B'
];

export const FOLDER_ICONS = ['📁', '📚', '🧬', '📐', '💻', '🎨', '⚖️', '🌍', '🎵', '🏆'];

export const NOTEBOOK_COVERS = [
  { id: 'ocean-leather', name: 'Okyanus Mavi', bg: 'linear-gradient(145deg, #1E3A8A, #0284C7)', spine: '#0F2557', textColor: '#FFFFFF' },
  { id: 'slate-pro', name: 'Antrasit', bg: 'linear-gradient(145deg, #334155, #64748B)', spine: '#1E293B', textColor: '#FFFFFF' },
  { id: 'crimson-classic', name: 'Bordo', bg: 'linear-gradient(145deg, #881337, #E11D48)', spine: '#4C0519', textColor: '#FFFFFF' },
  { id: 'botanical-sage', name: 'Yeşil', bg: 'linear-gradient(145deg, #14532D, #10B981)', spine: '#052E16', textColor: '#FFFFFF' },
  { id: 'pastel-lavender', name: 'Lavanta', bg: 'linear-gradient(145deg, #7E22CE, #C084FC)', spine: '#581C87', textColor: '#FFFFFF' },
  { id: 'midnight-gold', name: 'Gece Siyahı', bg: 'linear-gradient(145deg, #0F172A, #1E293B)', spine: '#020617', textColor: '#F8FAFC' }
];

// Top 3 are the primary clean white defaults; followed by all pure-white Goodnotes 6 specialty templates
export const PAPER_TEMPLATES = [
  { id: 'blank', name: 'Düz Beyaz' },
  { id: 'squared', name: 'Kareli Beyaz' },
  { id: 'ruled', name: 'Çizgili Beyaz' },
  { id: 'dotted', name: 'Noktalı Beyaz' },
  { id: 'cornell', name: 'Cornell Beyaz' },
  { id: 'music', name: 'Müzik / Porte' },
  { id: 'planner', name: 'Günlük Planlayıcı' },
  { id: 'weekly', name: 'Haftalık Ajanda' },
  { id: 'calendar', name: 'Aylık Takvim' },
  { id: 'table', name: 'Tablo Şablonu' }
];

export const BUILTIN_STICKERS = [
  { id: 'st-important', name: 'Önemli!', emoji: '⭐', bg: '#FEF3C7', border: '#F59E0B', text: 'ÖNEMLİ', color: '#B45309' },
  { id: 'st-exam', name: 'Sınavda Çıkar', emoji: '🔥', bg: '#FEE2E2', border: '#EF4444', text: 'SINAV SORUSU', color: '#B91C1C' },
  { id: 'st-idea', name: 'İpucu', emoji: '💡', bg: '#E0F2FE', border: '#0EA5E9', text: 'İPUCU', color: '#0369A1' },
  { id: 'st-check', name: 'Tamamlandı', emoji: '✅', bg: '#DCFCE7', border: '#22C55E', text: 'TAMAMLANDI', color: '#15803D' },
  { id: 'st-question', name: 'Tekrar Bak', emoji: '❓', bg: '#F3E8FF', border: '#A855F7', text: 'TEKRAR BAK', color: '#7E22CE' },
  { id: 'st-formula', name: 'Formül', emoji: '📐', bg: '#EEF2FF', border: '#6366F1', text: 'FORMÜL', color: '#4338CA' }
];

const VALID_TPLS = new Set(PAPER_TEMPLATES.map((t) => t.id));

export function normalizeTemplateId(templateId) {
  if (VALID_TPLS.has(templateId)) return templateId;
  if (templateId && templateId.startsWith('ruled')) return 'ruled';
  if (templateId === 'music-staff') return 'music';
  if (templateId === 'daily-planner') return 'planner';
  if (templateId === 'weekly-planner') return 'weekly';
  return 'squared';
}

export function getPageDimensions(orientation = 'portrait', pageSize = 'a4') {
  if (orientation === 'whiteboard') {
    return { width: 2400, height: 1800 };
  }
  const base = pageSize === 'letter'
    ? { w: 780, h: 1010 }
    : { w: 764, h: 1080 };
  return orientation === 'landscape'
    ? { width: base.h, height: base.w }
    : { width: base.w, height: base.h };
}

export function renderPaperTemplate(ctx, width, height, templateId = 'squared', opts = {}) {
  const cleanId = normalizeTemplateId(templateId);
  const isThumb = Boolean(opts?.thumbnail);

  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = isThumb ? '#9CA3AF' : '#D4D4D8';
  ctx.fillStyle = '#71717A';
  ctx.lineWidth = isThumb ? 2.1 : 0.72;

  switch (cleanId) {
    case 'blank':
      break;

    case 'squared': {
      // Goodnotes-style crisp 5mm notebook grid (~32 squares across A4 width)
      const step = 24;
      const startX = Math.floor((width % step) / 2);
      const startY = Math.floor((height % step) / 2);
      ctx.beginPath();
      for (let x = startX; x <= width; x += step) {
        if (x <= 0 || x >= width) continue;
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, height);
      }
      for (let y = startY; y <= height; y += step) {
        if (y <= 0 || y >= height) continue;
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(width, y + 0.5);
      }
      ctx.stroke();
      break;
    }

    case 'ruled': {
      const topStart = 52;
      const step = 30;
      ctx.lineWidth = isThumb ? 2.2 : 0.8;
      ctx.beginPath();
      for (let y = topStart; y < height - 28; y += step) {
        ctx.moveTo(24, y + 0.5);
        ctx.lineTo(width - 24, y + 0.5);
      }
      ctx.stroke();
      break;
    }

    case 'dotted': {
      const step = 24;
      const startX = Math.floor((width % step) / 2) || step;
      const startY = Math.floor((height % step) / 2) || step;
      ctx.fillStyle = isThumb ? '#71717A' : '#C4C4CC';
      const dotR = isThumb ? 2.6 : 1.15;
      for (let y = startY; y < height - 8; y += step) {
        for (let x = startX; x < width - 8; x += step) {
          if (x <= 8 || y <= 8) continue;
          ctx.beginPath();
          ctx.arc(x, y, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }

    case 'cornell': {
      const headerY = 92;
      const summaryY = height - 165;
      const cueX = 220;
      ctx.beginPath();
      for (let y = headerY + 34; y < summaryY; y += 34) {
        ctx.moveTo(cueX + 12, y);
        ctx.lineTo(width - 28, y);
      }
      ctx.stroke();

      ctx.strokeStyle = '#B8C4D4';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(28, headerY);
      ctx.lineTo(width - 28, headerY);
      ctx.moveTo(28, summaryY);
      ctx.lineTo(width - 28, summaryY);
      ctx.moveTo(cueX, headerY);
      ctx.lineTo(cueX, summaryY);
      ctx.stroke();

      ctx.font = '600 11px -apple-system, sans-serif';
      ctx.fillText('KONU / BAŞLIK', 32, 32);
      ctx.fillText('ANAHTAR KELİMELER', 32, headerY + 20);
      ctx.fillText('NOTLAR', cueX + 16, headerY + 20);
      ctx.fillText('ÖZET', 32, summaryY + 22);
      break;
    }

    case 'music': {
      const staffSpacing = 9;
      const groupGap = 86;
      for (let baseY = 76; baseY < height - 70; baseY += groupGap) {
        ctx.beginPath();
        for (let l = 0; l < 5; l++) {
          const y = baseY + l * staffSpacing;
          ctx.moveTo(40, y);
          ctx.lineTo(width - 40, y);
        }
        ctx.moveTo(40, baseY);
        ctx.lineTo(40, baseY + 4 * staffSpacing);
        ctx.moveTo(width - 40, baseY);
        ctx.lineTo(width - 40, baseY + 4 * staffSpacing);
        ctx.stroke();
      }
      break;
    }

    case 'planner': {
      const midX = Math.floor(width * 0.52);
      ctx.font = '600 13px -apple-system, sans-serif';
      ctx.fillText('SAATLİK PLAN', 36, 50);
      ctx.fillText('ÖNCELİKLER & GÖREVLER', midX + 16, 50);

      let y = 84;
      for (let hr = 7; hr <= 21; hr++) {
        ctx.font = '500 11px -apple-system, sans-serif';
        ctx.fillText(`${String(hr).padStart(2, '0')}:00`, 36, y - 5);
        ctx.beginPath();
        ctx.moveTo(78, y);
        ctx.lineTo(midX - 16, y);
        ctx.stroke();
        y += 58;
      }

      for (let i = 0; i < 14; i++) {
        const ty = 88 + i * 42;
        ctx.strokeRect(midX + 16, ty - 12, 13, 13);
        ctx.beginPath();
        ctx.moveTo(midX + 38, ty);
        ctx.lineTo(width - 36, ty);
        ctx.stroke();
      }
      break;
    }

    case 'weekly': {
      const days = ['PAZARTESİ', 'SALI', 'ÇARŞAMBA', 'PERŞEMBE', 'CUMA', 'CUMARTESİ', 'PAZAR', 'NOTLAR'];
      const colW = (width - 80) / 2;
      const rowH = (height - 96) / 4;
      days.forEach((d, idx) => {
        const bx = 34 + (idx % 2) * (colW + 12);
        const by = 40 + Math.floor(idx / 2) * rowH;
        ctx.strokeRect(bx, by, colW, rowH - 10);
        ctx.font = '600 11px -apple-system, sans-serif';
        ctx.fillText(d, bx + 10, by + 20);
      });
      break;
    }

    case 'calendar': {
      const days = ['PZT', 'SAL', 'ÇAR', 'PER', 'CUM', 'CMT', 'PAZ'];
      const gridLeft = 32;
      const gridTop = 86;
      const cellW = (width - 64) / 7;
      const cellH = (height - 130) / 6;
      ctx.font = '600 14px -apple-system, sans-serif';
      ctx.fillText('AYLIK TAKVİM', 32, 46);
      days.forEach((d, i) => {
        ctx.font = '600 11px -apple-system, sans-serif';
        ctx.fillText(d, gridLeft + i * cellW + 8, gridTop - 10);
      });
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 7; c++) {
          ctx.strokeRect(gridLeft + c * cellW, gridTop + r * cellH, cellW, cellH);
        }
      }
      break;
    }

    case 'table': {
      const cols = 4;
      const startX = 32;
      const startY = 64;
      const tableW = width - 64;
      const rowH = 36;
      const rows = Math.floor((height - 100) / rowH);
      const colW = tableW / cols;

      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(startX, startY, tableW, rowH);
      for (let r = 0; r <= rows; r++) {
        ctx.beginPath();
        ctx.moveTo(startX, startY + r * rowH);
        ctx.lineTo(startX + tableW, startY + r * rowH);
        ctx.stroke();
      }
      for (let c = 0; c <= cols; c++) {
        ctx.beginPath();
        ctx.moveTo(startX + c * colW, startY);
        ctx.lineTo(startX + c * colW, startY + rows * rowH);
        ctx.stroke();
      }
      break;
    }
  }

  ctx.restore();
}
