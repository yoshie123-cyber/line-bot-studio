/**
 * 音声認識（Web Speech API：SpeechRecognition / webkitSpeechRecognition）のラッパー。
 * 半二重：AI の発話中は start しない（呼び出し側 conversation.js で制御）。
 *
 * 将来 Retell AI / LiveKit 等へ移行する場合は、同じイベント
 * （onInterim / onFinal / onSpeechStart / onError / onEnd）を発火する別実装に差し替える。
 */

export function getRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isRecognitionSupported() {
  return !!getRecognitionCtor();
}

/** 権限・環境起因で音声入力を続けられないエラー */
const FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);

export class SpeechInput {
  /**
   * @param {{lang?:string, interimResults?:boolean, onInterim?:Function, onFinal?:Function,
   *          onSpeechStart?:Function, onError?:Function, onEnd?:Function}} opts
   */
  constructor(opts = {}) {
    this.opts = opts;
    this.rec = null;
    this.running = false;
    this.lastInterim = '';
    this.gotFinal = false;
  }

  start() {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      this.opts.onError?.({ code: 'unsupported', fatal: true });
      return false;
    }
    this.abort();
    const rec = new Ctor();
    rec.lang = this.opts.lang || 'ja-JP';
    rec.continuous = false;
    rec.interimResults = this.opts.interimResults !== false;
    rec.maxAlternatives = 1;
    this.lastInterim = '';
    this.gotFinal = false;

    rec.onstart = () => {
      this.running = true;
    };
    rec.onspeechstart = () => this.opts.onSpeechStart?.();
    rec.onresult = (event) => {
      if (rec !== this.rec) return;
      let interim = '';
      let final = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const r = event.results[i];
        const t = r[0]?.transcript ?? '';
        if (r.isFinal) final += t;
        else interim += t;
      }
      if (interim) {
        this.lastInterim = interim;
        this.opts.onInterim?.(interim);
      }
      if (final.trim()) {
        this.gotFinal = true;
        this.opts.onFinal?.(final.trim());
      }
    };
    rec.onerror = (event) => {
      if (rec !== this.rec) return;
      const code = event.error || 'unknown';
      if (code === 'aborted') return;
      this.opts.onError?.({ code, fatal: FATAL_ERRORS.has(code) });
    };
    rec.onend = () => {
      if (rec !== this.rec) return;
      this.running = false;
      // 確定結果が来ずに終了した端末向け：最後の途中結果を確定扱いにする
      if (!this.gotFinal && this.lastInterim.trim()) {
        const t = this.lastInterim.trim();
        this.lastInterim = '';
        this.gotFinal = true;
        this.opts.onFinal?.(t);
        return;
      }
      this.opts.onEnd?.({ gotFinal: this.gotFinal });
    };

    this.rec = rec;
    try {
      rec.start();
      return true;
    } catch (e) {
      this.rec = null;
      this.opts.onError?.({ code: 'start-failed', fatal: false });
      return false;
    }
  }

  stop() {
    if (this.rec) {
      try {
        this.rec.stop();
      } catch {
        /* noop */
      }
    }
  }

  /** 結果を破棄して即時停止（イベントは以降無視される） */
  abort() {
    const rec = this.rec;
    this.rec = null;
    this.running = false;
    if (rec) {
      rec.onresult = rec.onerror = rec.onend = rec.onstart = rec.onspeechstart = null;
      try {
        rec.abort();
      } catch {
        /* noop */
      }
    }
  }
}
