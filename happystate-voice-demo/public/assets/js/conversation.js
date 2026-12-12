/**
 * 通話制御（半二重の会話ループ）。
 *   AIが話す → 話し終えてから音声認識を開始 → 確定発話をサーバー/ルールで処理 → AIが話す …
 *
 * 依存（差し替え可能）：
 *   api        : ApiClient（サーバー）
 *   speechOut  : SpeechOutput（音声合成）
 *   speechIn   : SpeechInput 互換（start/stop/abort と各イベント）
 *   view       : 画面描画（app.js が実装）
 * 将来 Retell AI / LiveKit 等に移行する場合は speechIn/speechOut（または本クラスの
 * 入出力部分）を差し替え、画面（view）と受付情報の扱いはそのまま使う想定。
 */
import { createRuleEngine, normalize } from './rule-engine.js';
import { SpeechInput, isRecognitionSupported } from './speech-recognition.js';
import { CallTimer, SilenceTimer } from './timer.js';

const MODE_NOTES = {
  not_configured: '生成AIが未設定のため、簡易シナリオモードで動作しています。',
  quota: '生成AIの無料利用枠の上限に達したため、簡易シナリオモードで動作しています。',
  timeout: '生成AIの応答が時間内に得られなかったため、簡易シナリオモードに切り替えました。',
  unavailable: '生成AIに接続できなかったため、簡易シナリオモードに切り替えました。',
  invalid: '生成AIの応答を検証できなかったため、簡易シナリオモードに切り替えました。',
  network: 'サーバーとの通信に失敗したため、ブラウザ内の簡易シナリオモードで続行しています。',
};

export const START_ERRORS = {
  daily_session: '本日の体験回数の上限に達しました。明日以降に再度お試しください。',
  daily_ip: 'このネットワークからの本日の体験回数が上限に達しました。明日以降に再度お試しください。',
  busy: '現在ほかの方が体験中のため、開始できませんでした。しばらくしてから再度お試しください。',
  bot_check_failed: '確認が完了しませんでした。ページを再読み込みしてお試しください。',
  too_many_requests: 'アクセスが集中しています。しばらくしてから再度お試しください。',
  csrf: 'ページの有効期限が切れました。ページを再読み込みしてください。',
  network: 'サーバーに接続できませんでした。通信環境をご確認ください。',
};

function isIOS() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export class CallController {
  /**
   * @param {{api:any, boot:any, view:any, speechOut:any, waveform:any, createSpeechInput?:Function}} deps
   */
  constructor({ api, boot, view, speechOut, waveform, createSpeechInput }) {
    this.api = api;
    this.boot = boot;
    this.view = view;
    this.speechOut = speechOut;
    this.waveform = waveform;
    this.createSpeechInput = createSpeechInput || ((opts) => new SpeechInput(opts));
    this.voiceCfg = boot.voice || {};
    this.limits = boot.limits;
    this.token = 0;
    this.active = false;
    this.phase = 'idle';
  }

  // ------------------------------------------------------------------ 開始
  async start(industryId, { textMode = false, turnstileToken } = {}) {
    if (this.active) return;
    const tk = ++this.token;
    this.active = true;
    this.phase = 'starting';
    this.industry = this.boot.industries[industryId];
    this.engineRules = createRuleEngine(this.industry, this.boot.common);
    this.ruleState = this.engineRules.initialState();
    this.ticket = this.ruleState.ticket;
    this.callId = null;
    this.engine = 'rules';
    this.turnsLeft = this.limits.max_turns_per_call;
    this.muted = false;
    this.netErrors = 0;
    this.recoErrors = 0;
    this.restarts = 0;
    this.lastAiText = '';
    this.micStream = null;
    this.textMode = textMode;

    // iOS Safari 等：ユーザー操作の直後に音声合成を許可させる
    this.speechOut.prime();
    this.view.showCall(this.industry);
    this.view.setState('preparing');
    this.view.renderTicket(this.ticket);

    if (!this.textMode && !isRecognitionSupported()) {
      this.textMode = true;
      this.view.addMessage('system', 'このブラウザは音声認識に対応していないため、テキスト入力で体験いただけます。');
    }
    if (!this.textMode) {
      const ok = await this.requestMic();
      if (tk !== this.token) return;
      if (!ok) {
        this.textMode = true;
        this.view.addMessage('system', 'マイクの利用が許可されなかったため、テキスト入力に切り替えました。');
      }
    }
    this.view.setTextMode(this.textMode);

    let res;
    try {
      res = await this.api.start(industryId, turnstileToken);
    } catch (e) {
      if (tk !== this.token) return;
      this.cleanup();
      this.view.startFailed(START_ERRORS[e.code] || '現在デモを開始できません。時間をおいて再度お試しください。');
      return;
    }
    if (tk !== this.token) return;
    this.callId = res.call_id;
    this.engine = res.engine === 'gemini' ? 'gemini' : 'rules';
    this.turnsLeft = res.max_turns ?? this.turnsLeft;
    this.view.setMode(this.engine, this.engine === 'rules' ? MODE_NOTES[res.reason] || '' : '');
    this.view.setRemainingCalls?.(res.remaining_calls);

    this.callTimer = new CallTimer({
      limitSeconds: this.limits.max_call_seconds,
      onTick: (e, r) => this.view.setTimes(e, r),
      onLimit: () => this.end('time_limit'),
    });
    this.silence = new SilenceTimer({
      seconds: this.limits.silence_seconds,
      onTimeout: () => this.end('silence'),
    });
    this.callTimer.start();

    await this.aiSay(this.engineRules.greeting());
    if (tk !== this.token) return;
    this.listen();
  }

  async requestMic() {
    if (!navigator.mediaDevices?.getUserMedia) return true; // 認識側で権限確認される
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const wf = this.voiceCfg.waveform || {};
      const allowLevel = wf.use_mic_level !== false && !(wf.disable_mic_level_on_ios !== false && isIOS());
      if (allowLevel && this.waveform.attachStream(stream)) {
        this.micStream = stream;
      } else {
        stream.getTracks().forEach((t) => t.stop());
      }
      return true;
    } catch (e) {
      return !(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'NotFoundError'));
    }
  }

  // ------------------------------------------------------------------ AI 発話
  async aiSay(text) {
    const tk = this.token;
    this.phase = 'speaking';
    this.view.setInputEnabled(false);
    this.view.setState('speaking');
    this.view.addMessage('ai', text);
    this.lastAiText = text;
    if (this.speechOut.available) {
      this.view.setWave('speaking');
      await this.speechOut.speak(text);
    } else {
      // 音声合成が使えない端末：テキスト表示のみ（読む時間を少し確保）
      await new Promise((r) => setTimeout(r, Math.min(2500, 400 + text.length * 40)));
    }
    if (tk !== this.token) return;
    this.view.setWave('idle');
    // スピーカーの残響をマイクが拾わないよう少し待ってから認識を開始
    await new Promise((r) => setTimeout(r, this.voiceCfg.recognition?.post_speech_delay_ms ?? 400));
  }

  // ------------------------------------------------------------------ 聞き取り
  listen() {
    if (!this.active || this.phase === 'ending') return;
    this.phase = 'listening';
    this.restarts = 0;
    if (this.textMode) {
      this.view.setState('text');
      this.view.setWave('idle');
      this.view.setInputEnabled(true);
      this.view.focusInput();
      this.silence.start(this.voiceCfg.text_mode?.inactivity_seconds ?? 30);
      return;
    }
    this.view.setInputEnabled(true);
    if (this.muted) {
      this.view.setState('muted');
      this.view.setWave('idle');
      this.silence.stop();
      return;
    }
    this.view.setState('listening');
    this.view.setWave(this.waveform.hasMicLevel ? 'mic' : 'waiting');
    this.silence.start(this.limits.silence_seconds);
    this.startRecognition();
  }

  startRecognition() {
    const tk = this.token;
    this.speechIn?.abort();
    this.speechIn = this.createSpeechInput({
      lang: this.voiceCfg.recognition?.lang || 'ja-JP',
      interimResults: this.voiceCfg.recognition?.interim_results !== false,
      onSpeechStart: () => {
        if (tk !== this.token || this.phase !== 'listening') return;
        this.silence.pause();
        this.view.setState('recognizing');
      },
      onInterim: (t) => {
        if (tk !== this.token || this.phase !== 'listening') return;
        this.silence.pause();
        this.view.setState('recognizing');
        this.view.setInterim(t);
      },
      onFinal: (t) => {
        if (tk !== this.token || this.phase !== 'listening') return;
        this.speechIn?.abort();
        this.view.setInterim('');
        this.handleUserText(t, 'voice');
      },
      onEnd: () => {
        if (tk !== this.token || this.phase !== 'listening' || this.textMode || this.muted) return;
        // 無音で認識が終わった場合は再開（無言タイマーは継続）
        this.view.setInterim('');
        this.view.setState('listening');
        this.silence.resume();
        this.restarts += 1;
        if (this.restarts > 40) return this.switchToText('音声認識を継続できないため、テキスト入力に切り替えました。');
        setTimeout(() => {
          if (tk === this.token && this.phase === 'listening' && !this.textMode && !this.muted) this.startRecognition();
        }, this.voiceCfg.recognition?.restart_delay_ms ?? 250);
      },
      onError: ({ code, fatal }) => {
        if (tk !== this.token) return;
        if (fatal) {
          const msg =
            code === 'not-allowed' || code === 'service-not-allowed'
              ? 'マイクまたは音声認識の利用が許可されなかったため、テキスト入力に切り替えました。'
              : '音声認識を利用できないため、テキスト入力に切り替えました。';
          return this.switchToText(msg);
        }
        if (code === 'network') {
          this.recoErrors += 1;
          if (this.recoErrors >= 3) this.switchToText('音声認識サービスに接続できないため、テキスト入力に切り替えました。');
        }
      },
    });
    this.speechIn.start();
  }

  switchToText(message) {
    if (!this.active) return;
    this.speechIn?.abort();
    this.textMode = true;
    this.view.setTextMode(true);
    if (message) this.view.addMessage('system', message);
    if (this.phase === 'listening') this.listen();
  }

  // ------------------------------------------------------------------ 操作
  toggleTextMode() {
    if (!this.active) return;
    if (this.textMode && !isRecognitionSupported()) {
      this.view.setNote('このブラウザでは音声認識を利用できません。');
      return;
    }
    this.textMode = !this.textMode;
    this.view.setTextMode(this.textMode);
    if (this.phase === 'listening') {
      this.speechIn?.abort();
      this.silence.stop();
      this.listen();
    }
  }

  toggleMute() {
    if (!this.active) return;
    this.muted = !this.muted;
    this.view.setMuted(this.muted);
    this.micStream?.getAudioTracks().forEach((t) => (t.enabled = !this.muted));
    if (this.phase === 'listening' && !this.textMode) {
      this.speechIn?.abort();
      this.listen();
    }
  }

  /** テキスト入力中のキー操作（無言ではないので無言タイマーをリセット） */
  noteTyping() {
    if (this.phase === 'listening' && this.textMode) this.silence.reset();
  }

  submitText(text) {
    if (!this.active || this.phase !== 'listening') return false;
    const t = String(text || '').trim();
    if (!t) return false;
    this.handleUserText(t, 'text');
    return true;
  }

  // ------------------------------------------------------------------ 発話処理
  isEcho(text) {
    const u = normalize(text);
    const a = normalize(this.lastAiText);
    return u.length >= 6 && a.includes(u);
  }

  async handleUserText(rawText, source) {
    if (!this.active || this.phase !== 'listening') return;
    const text = String(rawText).trim().slice(0, this.limits.max_user_text_chars || 200);
    if (!text) return this.listen();
    if (source === 'voice' && this.isEcho(text)) {
      // AI自身の音声を拾った可能性が高い：破棄して聞き直す
      return this.listen();
    }
    const tk = this.token;
    this.phase = 'processing';
    this.silence.stop();
    this.speechIn?.abort();
    this.view.setInputEnabled(false);
    this.view.setState('processing');
    this.view.setWave('idle');
    this.view.addMessage('user', text);

    // 緊急時の表現はモードに関わらずブラウザ側で即時に判定
    if (this.engineRules.isEmergency(text)) {
      const r = this.engineRules.respond(this.ruleState, text);
      this.ruleState = r.state;
      this.ticket = r.ticket;
      this.view.renderTicket(this.ticket);
      await this.aiSay(r.reply);
      if (tk !== this.token) return;
      return this.finalize('completed');
    }

    let reply = null;
    let endCall = false;
    let res = null;
    if (this.callId) {
      try {
        res = await this.api.message(this.callId, text);
        this.netErrors = 0;
      } catch (e) {
        if (tk !== this.token || !this.active) return;
        if (e.code === 'turn_limit') return this.end('turn_limit');
        if (e.code === 'time_limit') return this.end('time_limit');
        if (e.code === 'call_ended' || e.code === 'no_active_call' || e.code === 'csrf') return this.end('error');
        this.netErrors += 1;
        if (this.netErrors >= 3) return this.end('error');
        if (this.engine === 'gemini') this.switchEngine('network', this.ticket);
      }
      if (tk !== this.token || !this.active) return;
      if (res) {
        this.turnsLeft = res.turns_left ?? this.turnsLeft;
        if (res.engine === 'gemini' && this.engine === 'gemini') {
          reply = res.reply;
          this.ticket = res.ticket;
          endCall = !!res.end_call;
        } else if (res.engine === 'rules' && this.engine === 'gemini') {
          this.switchEngine(res.reason || 'unavailable', res.ticket || this.ticket);
        }
      }
    }
    if (reply === null) {
      const r = this.engineRules.respond(this.ruleState, text);
      this.ruleState = r.state;
      this.ticket = r.ticket;
      reply = r.reply;
      endCall = r.end_call;
    }
    this.view.renderTicket(this.ticket);
    await this.aiSay(reply);
    if (tk !== this.token || !this.active) return;
    if (endCall) return this.finalize('completed');
    if (this.turnsLeft <= 0) return this.end('turn_limit');
    this.listen();
  }

  switchEngine(reason, ticket) {
    this.engine = 'rules';
    this.ruleState = this.engineRules.initialState(ticket);
    this.ticket = this.ruleState.ticket;
    this.view.setMode('rules', MODE_NOTES[reason] || MODE_NOTES.unavailable);
    this.view.addMessage('system', MODE_NOTES[reason] || MODE_NOTES.unavailable);
  }

  // ------------------------------------------------------------------ 終了
  /**
   * 終了要求。reason: user | silence | time_limit | turn_limit | error | completed
   */
  async end(reason) {
    if (!this.active) return;
    if (this.phase === 'ending') {
      // 終了案内の読み上げ中に終了ボタン：すぐに終了
      if (reason === 'user') {
        this.speechOut.cancel();
        this.finalize(reason);
      }
      return;
    }
    const tk = this.token;
    this.phase = 'ending';
    this.silence?.stop();
    this.speechIn?.abort();
    this.api.abortAll();
    this.view.setInputEnabled(false);
    const replies = this.boot.common.replies;
    const msg = { silence: replies.silence, time_limit: replies.time_limit, turn_limit: replies.turn_limit, error: replies.error_end }[reason];
    if (msg) {
      this.view.setState('speaking');
      this.view.addMessage('ai', msg);
      if (this.speechOut.available) {
        this.view.setWave('speaking');
        await this.speechOut.speak(msg);
      }
      if (tk !== this.token) return;
    }
    this.finalize(reason);
  }

  async finalize(reason) {
    if (!this.active) return;
    this.active = false;
    const tk = ++this.token; // 以降に届く遅延応答はすべて無視される
    this.phase = 'ended';
    const duration = this.callTimer ? this.callTimer.elapsed() : 0;
    this.cleanup();
    this.view.setState('ended');
    if (this.ticket.status === '受付中') this.ticket = { ...this.ticket, status: '受付未完了' };
    this.view.renderTicket(this.ticket);

    let summary = null;
    let source = 'template';
    if (this.callId) {
      try {
        const res = await this.api.end(this.callId);
        if (res?.summary) {
          summary = res.summary;
          source = res.summary_source;
        }
      } catch {
        /* 要約はテンプレートで代替 */
      }
    }
    if (tk !== this.token) return;
    this.view.showResult({ ticket: this.ticket, durationSec: duration, summary, summarySource: source, reason });
  }

  /** 音声認識・音声合成・マイク・タイマー・通信を確実に停止 */
  cleanup() {
    this.callTimer?.stop();
    this.silence?.stop();
    this.speechIn?.abort();
    this.speechIn = null;
    this.speechOut.cancel();
    this.api.abortAll();
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.waveform.destroy();
    this.active = false;
  }
}
