/**
 * エントリーポイント：画面の初期化とイベントの結び付け。
 * 将来の WordPress ショートコード化では、ルート要素 .hs-voice-demo と
 * data-industry（real_estate / plumbing）、data-endpoint（API URL）を差し替えて利用する想定。
 */
import { ApiClient } from './api-client.js';
import { CallController } from './conversation.js';
import { isRecognitionSupported } from './speech-recognition.js';
import { SpeechOutput, isSynthesisSupported } from './speech-synthesis.js';
import { Waveform } from './waveform.js';
import { formatTime } from './timer.js';
import { STATE_TEXT, TranscriptView, TicketView } from './ui.js';
import { renderResult } from './result.js';

const WAVE_LABELS = {
  mic: 'マイク入力レベル（実測）',
  waiting: '音声入力を待っています（波形は演出です。実際の音声レベルではありません）',
  speaking: 'AIが話しています（波形は演出です。実際の音声レベルではありません）',
  idle: '',
};

async function main() {
  const root = document.getElementById('hs-voice-demo');
  if (!root) return;
  const $ = (sel) => root.querySelector(sel);
  const endpoint = root.dataset.endpoint || 'api/chat.php';
  const api = new ApiClient(endpoint);

  const screens = { start: $('#screen-start'), call: $('#screen-call'), result: $('#screen-result') };
  const show = (name) => {
    for (const [k, elx] of Object.entries(screens)) elx.hidden = k !== name;
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const envStatus = $('#env-status');
  const startError = $('#start-error');
  const btnCall = $('#btn-call');
  const btnTextStart = $('#btn-text-start');
  const launch = $('#launch');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  let boot;
  try {
    boot = await api.init();
  } catch (e) {
    startError.hidden = false;
    startError.textContent =
      e.code === 'too_many_requests'
        ? 'アクセスが集中しています。しばらくしてから再度お試しください。'
        : '現在デモを利用できません。時間をおいて再度お試しください。';
    for (const input of root.querySelectorAll('.hsv-industry__input')) input.disabled = true;
    return;
  }

  // 生成AI未設定時は、Gemini への送信に関する注意を「利用時のみ」と明示
  if (!boot.gemini_available) {
    $('#note-gemini').textContent =
      '現在は簡易シナリオモード（生成AI不使用）で動作しています。生成AI会話モードが有効な場合は、認識されたテキストが Google の Gemini API に送信されます。';
  }
  root.querySelectorAll('[data-bind="max-minutes"]').forEach((n) => {
    n.textContent = String(Math.round(boot.limits.max_call_seconds / 60));
  });
  $('#btn-contact').href = boot.contact_url;

  const speechOut = new SpeechOutput(boot.voice?.voice || {});
  await speechOut.init();
  const waveform = new Waveform($('#wave'), { reducedMotion });

  // ---- 対応状況の表示（実測した機能の有無のみを表示）
  const recOk = isRecognitionSupported();
  const synOk = isSynthesisSupported();
  const secure = window.isSecureContext;
  const notes = [];
  if (!secure) notes.push('このページは HTTPS ではないため、マイクを利用できない場合があります。');
  if (!recOk) notes.push('このブラウザは音声認識に対応していないため、テキスト入力で体験いただけます。');
  if (!synOk) notes.push('このブラウザは音声合成に対応していないため、AIの回答は文字で表示されます。');
  else if (!speechOut.hasJapaneseVoice) notes.push('この端末で日本語の読み上げ音声が見つからないため、読み上げが不自然になる場合があります。');
  envStatus.textContent = notes.join(' ');

  // ---- 画面描画（CallController から呼ばれる）
  const transcript = new TranscriptView($('#log'), $('#interim'));
  const ticketView = new TicketView($('#ticket-fields'), $('#ticket-status'));
  const stateEl = $('#call-state');
  const stateText = $('#call-state-text');
  const textForm = $('#text-form');
  const textInput = $('#text-input');
  const textSend = $('#text-send');
  const btnMute = $('#btn-mute');
  const btnText = $('#btn-text');
  const elapsedEl = $('#time-elapsed');
  const remainEl = $('#time-remaining');
  const modeBadge = $('#mode-badge');
  const callNote = $('#call-note');
  let remainingCalls = boot.remaining_calls;

  const view = {
    showCall(industry) {
      startError.hidden = true;
      transcript.clear();
      ticketView.reset();
      callNote.textContent = '';
      $('#call-who').textContent = `${industry.label} AI受付`;
      elapsedEl.textContent = '0:00';
      remainEl.textContent = formatTime(boot.limits.max_call_seconds);
      remainEl.classList.remove('is-warning');
      btnMute.setAttribute('aria-pressed', 'false');
      $('#btn-mute-text').textContent = 'ミュート';
      modeBadge.textContent = '';
      show('call');
      $('#btn-end').focus();
    },
    startFailed(message) {
      show('start');
      startError.hidden = false;
      startError.textContent = message;
      startError.focus?.();
    },
    setState(key) {
      stateEl.dataset.state = key;
      stateText.textContent = STATE_TEXT[key] || key;
    },
    setMode(engine, note) {
      modeBadge.dataset.mode = engine;
      modeBadge.textContent = engine === 'gemini' ? '生成AI会話モード（Gemini）' : '簡易シナリオモード（生成AIは使用していません）';
      if (note) callNote.textContent = note;
    },
    setNote(text) {
      callNote.textContent = text;
    },
    addMessage(role, text) {
      transcript.add(role, text);
    },
    setInterim(text) {
      transcript.setInterim(text);
    },
    renderTicket(ticket) {
      ticketView.render(ticket);
    },
    setTimes(elapsed, remaining) {
      elapsedEl.textContent = formatTime(elapsed);
      remainEl.textContent = formatTime(remaining);
      remainEl.classList.toggle('is-warning', remaining <= 20);
    },
    setWave(mode) {
      waveform.setMode(mode);
      $('#wave-label').textContent = WAVE_LABELS[mode] ?? '';
    },
    setTextMode(on) {
      textForm.hidden = !on;
      btnText.setAttribute('aria-pressed', String(on));
      $('#btn-text-text').textContent = on ? '音声入力' : 'テキスト入力';
      btnMute.disabled = on;
    },
    setMuted(on) {
      btnMute.setAttribute('aria-pressed', String(on));
      $('#btn-mute-text').textContent = on ? 'ミュート解除' : 'ミュート';
    },
    setInputEnabled(on) {
      textInput.disabled = !on;
      textSend.disabled = !on;
    },
    focusInput() {
      if (!textForm.hidden) textInput.focus();
    },
    setRemainingCalls(n) {
      if (typeof n === 'number') remainingCalls = n;
    },
    showResult(data) {
      renderResult(root, data);
      $('#remaining-note').textContent =
        typeof remainingCalls === 'number' ? `本日の残り体験回数：${remainingCalls}回` : '';
      $('#btn-again').disabled = remainingCalls === 0;
      show('result');
      $('#result-title').focus();
    },
  };

  const controller = new CallController({ api, boot, view, speechOut, waveform });

  // ---- 業種選択
  let industry = null;
  const cards = root.querySelectorAll('.hsv-industry');
  const selectIndustry = (id) => {
    industry = id;
    root.dataset.industry = id;
    cards.forEach((c) => c.classList.toggle('is-selected', c.dataset.industry === id));
    const input = root.querySelector(`.hsv-industry__input[value="${id}"]`);
    if (input) input.checked = true;
    launch.hidden = false;
    $('#launch-label').textContent = `${boot.industries[id].label}のAI受付に電話する`;
  };
  root.querySelectorAll('.hsv-industry__input').forEach((input) => {
    input.addEventListener('change', () => selectIndustry(input.value));
  });
  // 埋め込み時に業種が指定されている場合（例：data-industry="plumbing"）
  const preset = root.dataset.presetIndustry;
  if (preset && boot.industries[preset]) selectIndustry(preset);

  // ---- Cloudflare Turnstile（有効時のみ読み込み）
  let turnstileToken = null;
  if (boot.turnstile?.enabled && boot.turnstile.site_key) {
    const box = $('#turnstile-box');
    box.hidden = false;
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => {
      window.turnstile?.render(box, {
        sitekey: boot.turnstile.site_key,
        callback: (t) => (turnstileToken = t),
        'expired-callback': () => (turnstileToken = null),
      });
    };
    document.head.append(s);
  }

  const begin = (textMode) => {
    if (!industry) return;
    if (boot.turnstile?.enabled && !turnstileToken) {
      startError.hidden = false;
      startError.textContent = '確認の完了をお待ちください。';
      return;
    }
    const token = turnstileToken;
    turnstileToken = null;
    if (boot.turnstile?.enabled) window.turnstile?.reset?.();
    controller.start(industry, { textMode, turnstileToken: token });
  };
  btnCall.addEventListener('click', () => begin(false));
  btnTextStart.addEventListener('click', () => begin(true));

  // ---- 通話中の操作
  $('#btn-end').addEventListener('click', () => controller.end('user'));
  btnMute.addEventListener('click', () => controller.toggleMute());
  btnText.addEventListener('click', () => controller.toggleTextMode());
  textInput.addEventListener('input', () => controller.noteTyping());
  textForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (controller.submitText(textInput.value)) textInput.value = '';
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && controller.active) controller.end('user');
  });
  // ページ離脱時にマイク・読み上げを停止
  window.addEventListener('pagehide', () => {
    if (controller.active) controller.cleanup();
  });

  // ---- 結果画面
  $('#btn-again').addEventListener('click', () => {
    show('start');
    selectIndustry(industry);
    btnCall.focus();
  });
  $('#btn-switch').addEventListener('click', () => {
    const other = industry === 'plumbing' ? 'real_estate' : 'plumbing';
    show('start');
    selectIndustry(other);
    root.querySelector(`.hsv-industry__input[value="${other}"]`)?.focus();
  });
}

main();
