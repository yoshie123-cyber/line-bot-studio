/**
 * 画面描画（文字起こし・受付情報・通話状態）。
 * AI・利用者の文章は必ず textContent で挿入し、HTMLとして解釈させない（XSS対策）。
 */
import { displayValue, FIELD_LABELS } from './ticket.js';

export const STATE_TEXT = {
  preparing: '接続準備中',
  speaking: 'AIが話しています',
  listening: 'お話しください',
  recognizing: '音声認識中',
  processing: 'AIが回答を処理しています',
  muted: 'マイクをミュート中',
  text: 'テキストを入力してください',
  ended: '通話終了',
  error: 'エラー発生',
};

const URGENCY_CLASS = { 高: 'high', 中: 'mid', 低: 'low', 判定保留: 'hold' };
const URGENCY_ICON = {
  高: '<path fill="currentColor" d="M12 2 1 21h22z"/><path d="M12 9v5m0 3h.01" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  中: '<circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 7v6m0 3h.01" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  低: '<circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7 12.5l3.5 3.5L17 9" fill="none" stroke="#fff" stroke-width="2.2"/>',
  判定保留: '<circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 12h8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
};

export function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}

/** 緊急度：色だけでなくアイコンと文字で識別できる表示 */
export function urgencyBadge(value) {
  const v = URGENCY_CLASS[value] ? value : '判定保留';
  const span = el('span', `hsv-urgency hsv-urgency--${URGENCY_CLASS[v]}`);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  // 固定のアイコン定義のみ（利用者・AIの文字列は含まない）
  svg.innerHTML = URGENCY_ICON[v];
  span.append(svg, document.createTextNode(v === '判定保留' ? '判定保留' : `${v}（暫定）`));
  return span;
}

export class TranscriptView {
  constructor(listEl, interimEl) {
    this.list = listEl;
    this.interim = interimEl;
  }

  clear() {
    this.list.replaceChildren();
    this.setInterim('');
  }

  add(role, text) {
    const li = el('li', `hsv-msg hsv-msg--${role}`);
    const icon = el('span', 'hsv-msg__icon', role === 'ai' ? 'AI' : role === 'system' ? 'i' : '');
    icon.setAttribute('aria-hidden', 'true');
    if (role === 'user') {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '18');
      svg.setAttribute('height', '18');
      svg.innerHTML = '<circle cx="12" cy="8" r="4" fill="currentColor"/><path d="M4 21a8 8 0 0 1 16 0" fill="currentColor"/>';
      icon.append(svg);
    }
    const body = el('div', 'hsv-msg__body');
    const who = el('span', 'hsv-msg__who', role === 'ai' ? 'AI受付' : role === 'user' ? 'あなた' : 'お知らせ');
    const t = el('span', 'hsv-msg__text', text);
    body.append(who, t);
    li.append(icon, body);
    this.list.append(li);
    this.scroll();
  }

  /** 認識途中の文字（確定前）は別枠で表示し、確定発話と区別する */
  setInterim(text) {
    if (!text) {
      this.interim.hidden = true;
      this.interim.textContent = '';
      return;
    }
    this.interim.hidden = false;
    this.interim.textContent = text;
    this.scroll();
  }

  scroll() {
    this.list.scrollTop = this.list.scrollHeight;
  }
}

const PANEL_FIELDS = [
  'industry_label',
  'category',
  'inquiry',
  'location',
  'symptom',
  'occurrence_time',
  'urgency',
  'recommended_action',
  'handling',
  'transfer_required',
];
const OPTIONAL_FIELDS = ['area', 'property_name', 'desired_response', 'detail', 'other_requests'];

export class TicketView {
  constructor(dlEl, statusEl) {
    this.dl = dlEl;
    this.statusEl = statusEl;
    this.prev = {};
  }

  render(ticket) {
    const frag = document.createDocumentFragment();
    const keys = [...PANEL_FIELDS];
    // 追加項目は値がある場合のみ表示
    for (const k of OPTIONAL_FIELDS) {
      const v = ticket[k];
      if (v && (!Array.isArray(v) || v.length)) keys.splice(keys.indexOf('urgency'), 0, k);
    }
    for (const key of keys) {
      const label = key === 'other_requests' ? '別件の用件' : FIELD_LABELS[key];
      const dt = el('dt', '', label);
      const dd = el('dd');
      const shown = displayValue(ticket, key);
      if (key === 'urgency') dd.append(urgencyBadge(ticket.urgency));
      else dd.textContent = shown;
      if (shown === '未確認') dd.classList.add('is-empty');
      const sig = JSON.stringify(ticket[key]);
      if (this.prev[key] !== undefined && this.prev[key] !== sig) {
        dd.classList.add('is-updated');
        setTimeout(() => dd.classList.remove('is-updated'), 1600);
      }
      this.prev[key] = sig;
      frag.append(dt, dd);
    }
    this.dl.replaceChildren(frag);
    this.statusEl.textContent = ticket.status;
    this.statusEl.dataset.status = ticket.status;
  }

  reset() {
    this.prev = {};
  }
}
