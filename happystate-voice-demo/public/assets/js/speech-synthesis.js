/**
 * 音声合成（Web Speech API：SpeechSynthesis）のラッパー。
 *  - 端末で使用可能な日本語音声から、設定の優先順位→女性音声→その他日本語音声の順で選ぶ。
 *  - 特定の音声がすべての端末にある前提にしない。日本語音声が無い/合成不可の場合は表示のみで継続。
 *  - 一部ブラウザで onend が発火しない問題に備え、文字数に応じたタイムアウトで完了扱いにする。
 */

export function isSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';
}

export function chooseVoice(voices, settings = {}) {
  const ja = voices.filter((v) => /^ja(-|_|$)/i.test(v.lang || ''));
  if (!ja.length) return null;
  for (const name of settings.preferred_voice_names || []) {
    const v = ja.find((x) => (x.name || '').includes(name));
    if (v) return v;
  }
  if (settings.prefer_female) {
    const hints = settings.female_name_hints || [];
    const v = ja.find((x) => hints.some((h) => (x.name || '').includes(h)));
    if (v) return v;
  }
  return ja.find((v) => v.localService) || ja[0];
}

export class SpeechOutput {
  constructor(settings = {}) {
    this.settings = settings;
    this.voice = null;
    this.available = isSynthesisSupported();
    this.hasJapaneseVoice = false;
    this.current = null;
  }

  /** 音声一覧の読み込み（voiceschanged を最大 timeoutMs 待つ） */
  async init(timeoutMs = 1500) {
    if (!this.available) return;
    const synth = window.speechSynthesis;
    let voices = synth.getVoices();
    if (!voices.length) {
      voices = await new Promise((resolve) => {
        const done = () => resolve(synth.getVoices());
        const timer = setTimeout(done, timeoutMs);
        synth.addEventListener?.(
          'voiceschanged',
          () => {
            clearTimeout(timer);
            done();
          },
          { once: true }
        );
      });
    }
    this.voice = chooseVoice(voices, this.settings);
    this.hasJapaneseVoice = !!this.voice;
  }

  get voiceName() {
    return this.voice ? this.voice.name : null;
  }

  /** iOS Safari 等：ユーザー操作の中で一度呼び、以降の読み上げを許可させる */
  prime() {
    if (!this.available) return;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      u.lang = this.settings.lang || 'ja-JP';
      window.speechSynthesis.speak(u);
    } catch {
      /* noop */
    }
  }

  /**
   * 読み上げ。読み上げ終了（またはエラー・タイムアウト）で resolve。
   * @returns {Promise<{spoken:boolean}>}
   */
  speak(text, { onStart } = {}) {
    if (!this.available || !text) return Promise.resolve({ spoken: false });
    const synth = window.speechSynthesis;
    this.cancel();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = this.settings.lang || 'ja-JP';
      if (this.voice) u.voice = this.voice;
      u.rate = clamp(Number(this.settings.rate ?? 1), 0.5, 2);
      u.pitch = clamp(Number(this.settings.pitch ?? 1), 0, 2);
      u.volume = clamp(Number(this.settings.volume ?? 1), 0, 1);
      let finished = false;
      const finish = (spoken) => {
        if (finished) return;
        finished = true;
        clearTimeout(guard);
        if (this.current === u) this.current = null;
        resolve({ spoken });
      };
      // 1文字あたり約 220ms（速度補正）＋余裕。onend が来ない端末対策
      const guard = setTimeout(() => finish(true), (text.length * 220) / u.rate + 4000);
      u.onstart = () => onStart?.();
      u.onend = () => finish(true);
      u.onerror = (e) => finish(e?.error !== 'interrupted' && e?.error !== 'canceled' ? false : true);
      this.current = u;
      try {
        synth.speak(u);
        // Chrome で一時停止状態のまま残る場合の対策
        if (synth.paused) synth.resume();
      } catch {
        finish(false);
      }
    });
  }

  cancel() {
    if (!this.available) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* noop */
    }
    this.current = null;
  }
}

function clamp(v, min, max) {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}
