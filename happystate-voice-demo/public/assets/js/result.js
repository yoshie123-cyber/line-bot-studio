/**
 * 通話終了後の結果画面。
 * 取得できなかった項目は「未確認」と表示し、補完しない。
 */
import { displayValue, templateSummary } from './ticket.js';
import { el, urgencyBadge } from './ui.js';
import { formatTime } from './timer.js';

export function renderResult(root, { ticket, durationSec, summary, summarySource }) {
  const cards = root.querySelector('#result-cards');
  const items = [
    ['業種', displayValue(ticket, 'industry_label')],
    ['問い合わせ分類', displayValue(ticket, 'category')],
    ['通話時間', formatTime(durationSec)],
    ['問い合わせ内容', displayValue(ticket, 'inquiry'), 'wide'],
    ['発生箇所', displayValue(ticket, 'location')],
    ['発生状況', displayValue(ticket, 'symptom')],
    ['発生時期', displayValue(ticket, 'occurrence_time')],
    ['緊急度（暫定）', 'urgency'],
    ['推奨対応', displayValue(ticket, 'recommended_action')],
    ['担当者への連携の必要性', displayValue(ticket, 'transfer_required')],
    ['対応方法（本番環境で想定）', displayValue(ticket, 'handling'), 'wide'],
  ];
  for (const [k, label] of [
    ['area', 'エリア'],
    ['property_name', '物件名（架空）'],
    ['desired_response', '希望する対応'],
    ['detail', '補足内容'],
  ]) {
    if (ticket[k]) items.push([label, displayValue(ticket, k)]);
  }
  if (ticket.other_requests?.length) items.push(['別件の用件', ticket.other_requests.join('、')]);

  const frag = document.createDocumentFragment();
  for (const [label, value, wide] of items) {
    const card = el('div', `hsv-card hsv-rcard${wide ? ' hsv-rcard--wide' : ''}`);
    card.append(el('span', 'hsv-rcard__label', label));
    if (value === 'urgency') {
      const wrap = el('span', 'hsv-rcard__value');
      wrap.append(urgencyBadge(ticket.urgency));
      card.append(wrap);
    } else {
      const v = el('span', 'hsv-rcard__value', value);
      if (value === '未確認') v.classList.add('is-empty');
      card.append(v);
    }
    frag.append(card);
  }
  cards.replaceChildren(frag);

  const status = root.querySelector('#result-status');
  const pill = el('span', 'hsv-status-pill', ticket.status);
  pill.dataset.status = ticket.status;
  status.replaceChildren(pill);

  const text = summary || templateSummary(ticket);
  root.querySelector('#summary-text').textContent = text;
  root.querySelector('#summary-source').textContent =
    summary && summarySource === 'gemini'
      ? '生成AI（Gemini）が実際の会話内容から作成した要約です。'
      : '取得済みの受付情報から定型形式で作成した要約です（生成AIは使用していません）。';
}
