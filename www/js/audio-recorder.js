// Synced Audio Recorder + Live Speech-to-Text Transcription, Search & Summary Engine
import { uid } from './ink-engine.js';

export class AudioNoteRecorder {
  constructor(db) {
    this.db = db;
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.isRecording = false;
    this.isStarting = false;
    this.isStopping = false;
    this.recordingId = null;
    this.startTimeMs = 0;

    // Speech Recognition for live transcript
    this.recognition = null;
    this.transcriptSegments = [];

    this.audioEl = new Audio();
    this.activeRecording = null;
    this.onPlaybackTick = null;
    this.onStateChange = null;
    this._tickTimer = null;

    this.audioEl.addEventListener('ended', () => {
      this._stopTick();
      if (this.onPlaybackTick) this.onPlaybackTick(null);
      if (this.onStateChange) this.onStateChange();
    });
  }

  getCurrentRecordOffsetMs() {
    if (!this.isRecording) return null;
    return Date.now() - this.startTimeMs;
  }

  async startRecording(notebookId, pageIndex) {
    if (this.isRecording || this.isStarting) return;
    this.isStarting = true;
    try {
      return await this.beginRecording(notebookId, pageIndex);
    } catch (error) {
      this.releaseRecording();
      throw error;
    } finally {
      this.isStarting = false;
    }
  }

  async beginRecording(notebookId, pageIndex) {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    const mimeCandidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', ''];
    let chosenMime = '';
    for (const m of mimeCandidates) {
      if (!m || (window.MediaRecorder && MediaRecorder.isTypeSupported(m))) {
        chosenMime = m;
        break;
      }
    }

    this.chunks = [];
    this.transcriptSegments = [];
    this.recordingId = uid('rec');
    this.startTimeMs = Date.now();

    // Start Web Speech API live Turkish transcription if available on device/browser
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRec) {
      try {
        this.recognition = new SpeechRec();
        this.recognition.lang = 'tr-TR';
        this.recognition.continuous = true;
        this.recognition.interimResults = false;
        this.recognition.onresult = (event) => {
          for (let i = event.resultIndex; i < event.results.length; i++) {
            if (event.results[i].isFinal) {
              const text = event.results[i][0].transcript.trim();
              if (text) {
                this.transcriptSegments.push({
                  offsetMs: Date.now() - this.startTimeMs,
                  text
                });
              }
            }
          }
        };
        this.recognition.start();
      } catch {
        this.recognition = null;
      }
    }

    this.mediaRecorder = chosenMime
      ? new MediaRecorder(this.stream, { mimeType: chosenMime })
      : new MediaRecorder(this.stream);

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    const stopPromise = new Promise((resolve, reject) => {
      this.mediaRecorder.onstop = async () => {
        this.isStopping = true;
        const mimeType = this.mediaRecorder.mimeType || 'audio/mp4';
        const durationMs = Date.now() - this.startTimeMs;
        this.releaseRecordingDevices();
        try {
          const dataUrl = await blobToDataUrl(new Blob(this.chunks, { type: mimeType }));
          const fullText = this.transcriptSegments.map((s) => s.text).join('. ');
          const record = {
            id: this.recordingId,
            notebookId,
            pageIndex,
            createdAt: this.startTimeMs,
            durationMs,
            dataUrl,
            transcript: this.transcriptSegments,
            summary: summarizeTranscriptText(fullText)
          };
          await this.db.put('audioRecordings', record);
          resolve(record);
        } catch (error) {
          reject(error);
        } finally {
          this.releaseRecording();
        }
      };
      this.mediaRecorder.onerror = (event) => {
        this.mediaRecorder.onstop = null;
        reject(event.error || new Error('Ses kaydı kesildi'));
        this.releaseRecording();
      };
    });

    // A recorder can stop on its own before the user taps Stop.
    stopPromise.catch(() => {});
    this.stopPromise = stopPromise;
    this.mediaRecorder.start(250);
    this.isRecording = true;
    if (this.onStateChange) this.onStateChange();
    return this.recordingId;
  }

  async stopRecording() {
    if (!this.isRecording || !this.mediaRecorder) return null;
    if (!this.isStopping) {
      this.isStopping = true;
      try {
        if (this.mediaRecorder.state !== 'inactive') this.mediaRecorder.stop();
      } catch (error) {
        this.releaseRecording();
        throw error;
      }
    }
    return this.stopPromise;
  }

  releaseRecordingDevices() {
    if (this.recognition) {
      try { this.recognition.stop(); } catch { /* already stopped */ }
      this.recognition = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  releaseRecording() {
    this.releaseRecordingDevices();
    this.mediaRecorder = null;
    this.chunks = [];
    this.isRecording = false;
    this.isStopping = false;
    this.onStateChange?.();
  }
  playRecording(record) {
    this.stopPlayback();
    this.activeRecording = record;
    this.audioEl.src = record.dataUrl;
    this.audioEl.currentTime = 0;
    this.audioEl.play();
    this._startTick();
    if (this.onStateChange) this.onStateChange();
  }

  togglePause() {
    if (!this.activeRecording) return;
    if (this.audioEl.paused) {
      this.audioEl.play();
      this._startTick();
    } else {
      this.audioEl.pause();
      this._stopTick();
    }
    if (this.onStateChange) this.onStateChange();
  }

  seekToMs(ms) {
    if (!this.activeRecording) return;
    this.audioEl.currentTime = Math.max(0, ms / 1000);
    if (this.onPlaybackTick) this.onPlaybackTick(ms, this.activeRecording.id);
  }

  stopPlayback() {
    this.audioEl.pause();
    this.audioEl.src = '';
    this.activeRecording = null;
    this._stopTick();
    if (this.onPlaybackTick) this.onPlaybackTick(null, null);
    if (this.onStateChange) this.onStateChange();
  }

  _startTick() {
    this._stopTick();
    this._tickTimer = setInterval(() => {
      if (this.activeRecording && this.onPlaybackTick) {
        this.onPlaybackTick(this.audioEl.currentTime * 1000, this.activeRecording.id);
      }
      if (this.onStateChange) this.onStateChange();
    }, 100);
  }

  _stopTick() {
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
  }
}

export function summarizeTranscriptText(text) {
  if (!text || !text.trim()) return '';
  const sentences = text.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length <= 2) return sentences.join('. ');
  const wordFreq = new Map();
  for (const s of sentences) {
    for (const w of s.toLowerCase().split(/\s+/)) {
      if (w.length > 3) wordFreq.set(w, (wordFreq.get(w) || 0) + 1);
    }
  }
  const scored = sentences.map((s, idx) => {
    const score = s.toLowerCase().split(/\s+/).reduce((acc, w) => acc + (wordFreq.get(w) || 0), 0);
    return { s, idx, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 3).sort((a, b) => a.idx - b.idx).map((x) => `• ${x.s}`).join('\n');
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}
