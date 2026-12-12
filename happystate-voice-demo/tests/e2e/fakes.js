/*
 * E2E テスト用の擬似 Web Speech API（ブラウザに注入）。
 * 実際の音声認識・音声合成ではありません。画面と会話フローの確認用です。
 *   window.__say(text)      : 利用者が話したことにする（確定結果を発火）
 *   window.__sayInterim(t)  : 認識途中の結果を発火
 *   window.__spoken         : 読み上げられた文章の一覧
 *   window.__recStarts      : 音声認識 start() の回数
 *   window.__recActive      : 認識中か
 *   window.__fakeNoSpeech   : true なら start 後 5 秒で no-speech → end を発火
 */
(() => {
  window.__spoken = [];
  window.__recStarts = 0;
  window.__recActive = false;
  window.__speaking = false;
  let current = null;

  class FakeRecognition {
    constructor() {
      this.lang = '';
      this.continuous = false;
      this.interimResults = false;
      this.maxAlternatives = 1;
      this._timer = null;
    }
    start() {
      if (window.__speaking) {
        window.__echoViolation = (window.__echoViolation || 0) + 1; // 半二重違反の検出
      }
      window.__recStarts += 1;
      window.__recActive = true;
      current = this;
      setTimeout(() => this.onstart && this.onstart(), 10);
      if (window.__fakeNoSpeech) {
        this._timer = setTimeout(() => {
          if (current !== this) return;
          this.onerror && this.onerror({ error: 'no-speech' });
          this._end();
        }, 5000);
      }
    }
    _end() {
      window.__recActive = false;
      if (current === this) current = null;
      clearTimeout(this._timer);
      this.onend && this.onend();
    }
    stop() {
      this._end();
    }
    abort() {
      window.__recActive = false;
      if (current === this) current = null;
      clearTimeout(this._timer);
    }
    _emit(text, isFinal) {
      const result = [{ transcript: text, confidence: 0.9 }];
      result.isFinal = isFinal;
      const event = { resultIndex: 0, results: [result] };
      this.onspeechstart && this.onspeechstart();
      this.onresult && this.onresult(event);
      if (isFinal) this._end();
    }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
  window.__say = (text) => {
    if (!current) return false;
    current._emit(text, true);
    return true;
  };
  window.__sayInterim = (text) => {
    if (!current) return false;
    current._emit(text, false);
    return true;
  };

  const voices = [{ name: 'Kyoko', lang: 'ja-JP', localService: true, default: true, voiceURI: 'Kyoko' }];
  const synth = {
    speaking: false,
    paused: false,
    pending: false,
    _queue: null,
    getVoices: () => voices,
    addEventListener() {},
    removeEventListener() {},
    speak(u) {
      if (u.text.trim()) window.__spoken.push(u.text);
      window.__speaking = true;
      this.speaking = true;
      const t1 = setTimeout(() => u.onstart && u.onstart(), 5);
      const t2 = setTimeout(() => {
        window.__speaking = false;
        this.speaking = false;
        u.onend && u.onend();
      }, window.__ttsMs ?? 120);
      this._queue = { u, t1, t2 };
    },
    cancel() {
      if (this._queue) {
        clearTimeout(this._queue.t1);
        clearTimeout(this._queue.t2);
        this._queue = null;
      }
      window.__speaking = false;
      this.speaking = false;
    },
    pause() {},
    resume() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
      this.lang = '';
      this.voice = null;
      this.rate = 1;
      this.pitch = 1;
      this.volume = 1;
    }
  };
})();
