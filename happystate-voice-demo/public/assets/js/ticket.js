/**
 * 受付情報（チケット）モデル。ブラウザ・Node（テスト）共通の純粋関数のみ。
 * PHP 側 src/ResponseValidator.php の列挙値と一致させること。
 */

export const URGENCY = ['高', '中', '低', '判定保留'];

export const HANDLING = [
  'AI対応完結',
  '担当者への優先連携',
  '担当者確認',
  '折り返し対応の検討',
  '指定窓口への案内',
  '対応不要',
  '判定保留',
];

export const STATUS = ['受付中', '受付完了', '受付未完了', '緊急案内（デモ中断）'];

/** チケットの表示ラベル（未取得は「未確認」と表示する） */
export const FIELD_LABELS = {
  industry_label: '選択業種',
  category: '問い合わせ分類',
  inquiry: '問い合わせ内容',
  location: '発生箇所',
  symptom: '発生状況',
  occurrence_time: '発生時期',
  area: 'エリア',
  property_name: '物件名（架空）',
  desired_response: '希望する対応',
  detail: '補足内容',
  urgency: '緊急度（暫定）',
  recommended_action: '推奨対応',
  handling: '対応方法（本番環境で想定）',
  transfer_required: '担当者連携の必要性',
  status: '受付ステータス',
};

export function createTicket(industry) {
  return {
    industry: industry?.id ?? null,
    industry_label: industry?.label ?? null,
    category: null,
    inquiry: null,
    location: null,
    symptom: null,
    occurrence_time: null,
    area: null,
    property_name: null,
    desired_response: null,
    detail: null,
    other_requests: [],
    urgency: '判定保留',
    recommended_action: null,
    handling: '判定保留',
    transfer_required: null,
    status: '受付中',
    summary: null,
  };
}

/** 対応方法から「担当者連携の必要性」を導く（本番想定。実際の転送はしない） */
export function transferFromHandling(handling) {
  switch (handling) {
    case '担当者への優先連携':
    case '担当者確認':
    case '折り返し対応の検討':
      return true;
    case 'AI対応完結':
    case '対応不要':
    case '指定窓口への案内':
      return false;
    default:
      return null;
  }
}

export function transferLabel(value) {
  if (value === true) return '必要（本番環境で想定）';
  if (value === false) return '不要';
  return '未確認';
}

export function displayValue(ticket, key) {
  const v = ticket?.[key];
  if (key === 'transfer_required') return transferLabel(v);
  if (v === null || v === undefined || v === '') return '未確認';
  if (Array.isArray(v)) return v.length ? v.join('、') : '未確認';
  return String(v);
}

/**
 * 取得済みの受付情報だけから定型の要約を作る（API 不使用時）。
 * 取得できなかった項目は補完せず「未確認」として列挙する。
 */
export function templateSummary(ticket) {
  if (!ticket) return '';
  const parts = [];
  const cat = ticket.category ?? '分類未確定';
  const head = ticket.inquiry
    ? `${ticket.industry_label ?? ''}のAI受付デモにて「${ticket.inquiry}」とのお問い合わせを受け付けました。`
    : `${ticket.industry_label ?? ''}のAI受付デモにて、お問い合わせ内容を十分に確認できませんでした。`;
  parts.push(head);
  const facts = [];
  facts.push(`分類は${cat}`);
  if (ticket.location) facts.push(`発生箇所は${ticket.location}`);
  if (ticket.symptom) facts.push(`状況は「${ticket.symptom}」`);
  if (ticket.occurrence_time) facts.push(`発生時期は${ticket.occurrence_time}`);
  if (ticket.area) facts.push(`エリアは${ticket.area}`);
  if (ticket.property_name) facts.push(`物件名（架空）は${ticket.property_name}`);
  if (ticket.desired_response) facts.push(`希望は「${ticket.desired_response}」`);
  if (ticket.detail) facts.push(`補足は「${ticket.detail}」`);
  parts.push(facts.join('、') + 'です。');
  if (ticket.other_requests?.length) {
    parts.push(`別件として${ticket.other_requests.join('、')}のお申し出もありました。`);
  }
  parts.push(
    `緊急度は${ticket.urgency ?? '判定保留'}（暫定）、本番環境で想定される対応方法は「${ticket.handling ?? '判定保留'}」です。`
  );
  const missing = [];
  if (!ticket.category) missing.push('問い合わせ分類');
  if (!ticket.location && ['水漏れ', '大量の漏水', '配管破裂', '排水詰まり', '蛇口・水栓故障'].includes(ticket.category)) missing.push('発生箇所');
  if (!ticket.occurrence_time) missing.push('発生時期');
  if (missing.length) parts.push(`未確認の項目：${missing.join('、')}。`);
  return parts.join('');
}
