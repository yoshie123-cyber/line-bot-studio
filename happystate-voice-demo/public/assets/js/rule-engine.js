/**
 * ルールベース会話エンジン（簡易シナリオモード）。
 *
 * - 生成AIは使わず、config/*.json のキーワード辞書・同義語・分類・必須項目で会話を進める。
 * - 否定表現（「水漏れではありません」等）を考慮して分類・項目抽出を行う。
 * - 純粋関数：respond(state, text) は新しい state を返し、引数を変更しない。
 * - ブラウザと Node（tests/js）で共通に動作する。
 */
import { createTicket, transferFromHandling } from './ticket.js';

const STRIP_RE = /[\s　、。，．,.!！?？「」『』…〜～]/g;

/** 照合用の正規化：NFKC、英字小文字化、空白・句読点除去（長音「ー」は残す） */
export function normalize(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(STRIP_RE, '');
}

// キーワード直後がこのパターンなら否定とみなす（例：水漏れ「ではありません」、詰まって「ない」）
const NEG_RE = /^(?:[はがもをしてっいるでや]|られ|れて){0,5}?(?:じゃ|では)?(?:ない|なく|ありません|ません|無い|無く|ねえ|ず(?!っ))/;

export function isNegatedAt(text, end) {
  return NEG_RE.test(text.slice(end, end + 16));
}

// 「AではなくB」型の明示的な否定（'A+B' キーワードの前側パーツに適用）
const NEG_STRONG_RE = /^(?:[はがも])?(?:じゃ|では)(?:ない|なく|ありません)/;

function hasPositive(text, part) {
  return allIndexes(text, part).some((i) => !NEG_STRONG_RE.test(text.slice(i + part.length, i + part.length + 10)));
}

function allIndexes(text, word) {
  const out = [];
  if (!word) return out;
  let i = text.indexOf(word);
  while (i !== -1) {
    out.push(i);
    i = text.indexOf(word, i + 1);
  }
  return out;
}

/**
 * キーワード照合。'A+B' は全パーツを含む場合に一致（否定判定は最後のパーツで行う）。
 * @returns {{matched:boolean, negated:boolean, pos:number, len:number}}
 */
export function matchKeyword(text, keyword) {
  const parts = String(keyword).split('+').map(normalize).filter(Boolean);
  if (!parts.length) return { matched: false, negated: false, pos: -1, len: 0 };
  for (let i = 0; i < parts.length - 1; i++) {
    if (!text.includes(parts[i])) return { matched: false, negated: false, pos: -1, len: 0 };
    if (!hasPositive(text, parts[i])) return { matched: false, negated: true, pos: text.indexOf(parts[i]), len: 0 };
  }
  const last = parts[parts.length - 1];
  const idx = allIndexes(text, last);
  if (!idx.length) return { matched: false, negated: false, pos: -1, len: 0 };
  const len = parts.reduce((a, p) => a + p.length, 0);
  const positive = idx.find((i) => !isNegatedAt(text, i + last.length));
  if (positive !== undefined) return { matched: true, negated: false, pos: positive, len };
  return { matched: false, negated: true, pos: idx[0], len };
}

export function matchAny(text, keywords) {
  for (const k of keywords || []) {
    const m = matchKeyword(text, k);
    if (m.matched) return k;
  }
  return null;
}

function anyNegated(text, keywords) {
  return (keywords || []).some((k) => matchKeyword(text, k).negated);
}

// ---------------------------------------------------------------------------
// 項目（スロット）抽出
// ---------------------------------------------------------------------------

const TIME_RE = new RegExp(
  '(?:' + [
    'ついさっき', '今さっき', 'さっき', '先ほど', 'さきほど', '今朝', 'けさ', '昨日の夜', '昨日の朝', '昨日', 'きのう',
    '昨晩', '昨夜', 'ゆうべ', '夕べ', '一昨日', 'おととい', '今日の朝', '今日の夜', '今日', '本日', '今夜', '今週', '先週', '先月', '数日前',
    '[0-9]+日前', '[一二三四五六七八九十]+日前', '[0-9]+時間前', '[一二三四五六七八九十]+時間前', '[0-9]+分前',
    '[0-9]+時(?:頃|ごろ|くらい)?', '1週間前', '一週間前', '1週間', '一週間', '数週間', 'しばらく前', '最近', '朝から', '夜から', '今から',
  ].join('|') + ')(?:から|ごろ|頃|くらい)?'
);

const AREA_RE = /[一-鿿ヶ]{1,6}(?:市|区|町|村|郡)(?:[一-鿿ヶ]{1,6}(?:区|町))?/;

/** 自由回答から前置き・語尾を取り除く（推測で補完はしない） */
export function cleanLiteral(raw, max = 40, { keepEnding = false } = {}) {
  let s = String(raw ?? '').normalize('NFKC').trim();
  s = s.replace(/^(?:えーと|ええと|えっと|あの|あのー|あー|えー|うーん|そうですね)[、,\s]*/u, '');
  s = s.replace(/[。．.!！?？]+$/u, '');
  if (!keepEnding) s = s.replace(/(?:です|でございます|になります|だと思います|と思います|でお願いします|をお願いします|お願いします)$/u, '');
  s = s.replace(/[、,\s]+$/u, '');
  if (s.length > max) s = s.slice(0, max) + '…';
  return s || null;
}

export function extractLocation(text, common) {
  let best = null;
  for (const [label, words] of Object.entries(common.locations || {})) {
    for (const w of words) {
      const m = matchKeyword(text, w);
      if (m.matched && (best === null || m.pos < best.pos)) best = { label, pos: m.pos };
    }
  }
  return best ? best.label : null;
}

export function extractTime(text) {
  const m = text.match(TIME_RE);
  return m ? m[0] : null;
}

export function extractArea(text, common) {
  const m = text.match(AREA_RE);
  if (m) return m[0];
  for (const a of common.known_areas || []) {
    if (text.includes(a)) return a;
  }
  return null;
}

/** はい/いいえ判定。'yes' | 'no' | 'unknown' | null
 * strictOnly=true のとき（質問していない項目の先取り）はスロット固有語のみで判定する。 */
export function extractYesNo(text, slotDef, common, { strictOnly = false } = {}) {
  const it = common.intents;
  if (!strictOnly && matchAny(text, it.unknown_answer)) return 'unknown';
  for (const w of slotDef.no_words || []) {
    if (matchKeyword(text, w).matched) return 'no';
  }
  if (!strictOnly) {
    if (/^(?:いいえ|いえ|違|ちが)/.test(text)) return 'no';
    if (/^(?:はい|ええ|うん|そうです)/.test(text)) return 'yes';
  }
  for (const w of slotDef.yes_words || []) {
    const m = matchKeyword(text, w);
    if (m.matched) return 'yes';
    if (m.negated) return 'no';
  }
  if (strictOnly) return null;
  for (const w of slotDef.answer_yes_words || []) {
    if (matchKeyword(text, w).matched) return 'yes';
  }
  if (matchAny(text, it.yes_strong)) return 'yes';
  if (it.no_content.some((w) => text.includes(normalize(w)))) return 'no';
  // 汎用語は誤検出を避けるため文末のみで判定（例：「修理代はいくら」の「はい」を拾わない）
  if (/(?:ません|ないです|ない|なし|ありません|いません)$/.test(text)) return 'no';
  if (/(?:あります|ある|います|います|ます|です|お願いします)$/.test(text) && !/[かの]$/.test(text)) {
    return /(?:ですか|ますか)$/.test(text) ? null : 'yes';
  }
  return null;
}

// ---------------------------------------------------------------------------
// 分類
// ---------------------------------------------------------------------------

const MULTI_MARKERS = ['あと', 'それと', 'それから', 'ほかに', '他に', 'もう一つ', 'もうひとつ', '2つ', '二つ', '別件', 'ついでに', '2件', '二件'];

export function detectCategories(text, industry) {
  const found = [];
  const negated = new Set();
  for (const cat of industry.categories) {
    let score = 0;
    let neg = false;
    for (const k of cat.keywords || []) {
      const m = matchKeyword(text, k);
      if (m.matched) score += m.len;
      else if (m.negated) neg = true;
    }
    if (score > 0) found.push({ cat, score });
    else if (neg) negated.add(cat.id);
  }
  return { found, negated };
}

/** 汎用分類（修理依頼・見積もり）は他分類があれば希望内容として扱い、同グループは rank の高い方を採用 */
export function resolveCategories(found) {
  const nonGeneric = found.filter((f) => !f.cat.generic);
  const generics = found.filter((f) => f.cat.generic);
  let list = nonGeneric.length ? nonGeneric : generics.slice(0, 1);
  const byGroup = new Map();
  const singles = [];
  for (const f of list) {
    if (!f.cat.group) {
      singles.push(f);
      continue;
    }
    const cur = byGroup.get(f.cat.group);
    if (!cur || (f.cat.rank ?? 0) > (cur.cat.rank ?? 0) || ((f.cat.rank ?? 0) === (cur.cat.rank ?? 0) && f.score > cur.score)) {
      byGroup.set(f.cat.group, f);
    }
  }
  list = [...singles, ...byGroup.values()].sort((a, b) => b.score - a.score);
  const desired = nonGeneric.length ? generics.map((g) => g.cat.desired_value).filter(Boolean) : [];
  return { list, desired };
}

// ---------------------------------------------------------------------------
// エンジン本体
// ---------------------------------------------------------------------------

const SLOT_TO_FIELD = {
  location: 'location',
  occurrence_time: 'occurrence_time',
  area: 'area',
  property_name: 'property_name',
  desired: 'desired_response',
  detail: 'detail',
};

// 分類を変更しても保持する共通項目
const SHARED_SLOTS = ['location', 'occurrence_time', 'area', 'property_name'];

function fill(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}

export function createRuleEngine(industry, common) {
  const catById = new Map(industry.categories.map((c) => [c.id, c]));
  const slotDefs = common.slots;

  function initialState(baseTicket = null) {
    const ticket = { ...createTicket(industry), ...(baseTicket || {}) };
    ticket.other_requests = [...(ticket.other_requests || [])];
    const state = {
      ticket,
      categoryId: null,
      slots: {},
      flags: [],
      asked: {},
      skipped: [],
      questionsAsked: 0,
      pending: null,
      unclear: 0,
      injections: 0,
      ended: false,
      lastReply: '',
    };
    // 生成AIモードから切り替えた場合、既存の受付情報を引き継ぐ
    if (baseTicket?.category) {
      const cat = industry.categories.find((c) => c.label === baseTicket.category);
      if (cat) state.categoryId = cat.id;
      for (const [slot, field] of Object.entries(SLOT_TO_FIELD)) {
        if (baseTicket[field]) state.slots[slot] = baseTicket[field];
      }
    }
    return state;
  }

  function greeting() {
    return industry.greeting;
  }

  function questionFor(cat, slot) {
    return cat?.questions?.[slot] || slotDefs[slot]?.question || common.replies.repeat;
  }

  function slotFilled(s, slot) {
    return s.slots[slot] !== undefined && s.slots[slot] !== null;
  }

  function evalWhen(s, when) {
    if (when.flags && !when.flags.every((f) => s.flags.includes(f))) return false;
    if (when.slots) {
      for (const [k, v] of Object.entries(when.slots)) {
        if (s.slots[k] !== v) return false;
      }
    }
    return true;
  }

  function recompute(s) {
    const t = s.ticket;
    const cat = s.categoryId ? catById.get(s.categoryId) : null;
    if (cat) {
      t.category = cat.label;
      let urgency = cat.urgency;
      let handling = cat.handling;
      let recommended = cat.recommended || cat.policy;
      for (const rule of cat.urgency_rules || []) {
        if (evalWhen(s, rule.when || {})) {
          urgency = rule.urgency ?? urgency;
          handling = rule.handling ?? handling;
          recommended = rule.recommended ?? recommended;
          break;
        }
      }
      t.urgency = urgency;
      t.handling = handling;
      t.recommended_action = recommended;
      t.transfer_required = transferFromHandling(handling);
    }
    for (const [slot, field] of Object.entries(SLOT_TO_FIELD)) {
      const v = s.slots[slot];
      t[field] = v && v !== 'unknown' ? v : v === 'unknown' ? '不明（お客様回答）' : null;
    }
    // 発生状況：お客様の発言から得た事実のみを組み立てる
    const phrases = [];
    const flagOrder = ['large_amount', 'small_amount', 'spreading'];
    const usesFlags = cat && (cat.group === 'water' || cat.group === 'clog');
    for (const f of usesFlags ? flagOrder : []) {
      if (!s.flags.includes(f)) continue;
      if (f === 'small_amount' && s.flags.includes('large_amount')) continue;
      phrases.push(common.flags[f].phrase);
    }
    for (const [slot, def] of Object.entries(slotDefs)) {
      if (def.type !== 'yesno') continue;
      const v = s.slots[slot];
      if (v === 'yes' && def.yes_phrase) phrases.push(def.yes_phrase);
      else if (v === 'no' && def.no_phrase) phrases.push(def.no_phrase);
      else if (v === 'unknown' && def.unknown_phrase) phrases.push(def.unknown_phrase);
    }
    const uniq = [...new Set(phrases)];
    t.symptom = uniq.length ? uniq.join('、') : null;
  }

  /** 自由回答として扱う前に、発言が別種の項目（時期・場所・エリア）だけでできていないか確認 */
  function literalWouldBeOtherType(slot, text) {
    const type = slotDefs[slot]?.type;
    const candidates = [];
    if (type !== 'time') candidates.push(extractTime(text));
    if (type !== 'area') candidates.push(text.match(AREA_RE)?.[0] ?? null);
    for (const v of candidates) {
      if (!v) continue;
      const rest = text.split(normalize(v)).join('').replace(/(?:から|です|でした|ます|頃|ごろ|くらい)+$/g, '');
      if (rest.length <= 3) return true;
    }
    return false;
  }

  function extractSlot(slot, text, raw, { direct, literalAllowed = true }) {
    const def = slotDefs[slot];
    if (!def) return null;
    const lit = direct && literalAllowed;
    switch (def.type) {
      case 'location':
        return extractLocation(text, common) ?? (lit ? cleanLiteral(raw, 20) : null);
      case 'time':
        return extractTime(text) ?? (lit ? cleanLiteral(raw, 20) : null);
      case 'area':
        return extractArea(text, common) ?? (lit ? cleanLiteral(raw, 20) : null);
      case 'yesno':
        return extractYesNo(text, def, common, { strictOnly: !direct });
      case 'free':
        return lit ? cleanLiteral(raw, 40) : null;
      default:
        return null;
    }
  }

  function closingFor(s, cat) {
    const t = s.ticket;
    const vars = { dispatch: industry.dispatch || '手配', label: cat?.label ?? '' };
    let text =
      cat?.closing_by_handling?.[t.handling] ||
      cat?.closing ||
      common.handling_closings[t.handling] ||
      common.handling_closings['判定保留'];
    text = fill(text, vars);
    if (!text.includes(common.replies.thanks)) text += common.replies.thanks;
    return text;
  }

  function requiredDone(s, cat) {
    return (cat?.required || []).every((r) => slotFilled(s, r) || s.skipped.includes(r));
  }

  function finish(s, reply, status) {
    s.ended = true;
    s.pending = null;
    s.ticket.status = status;
    s.lastReply = reply;
    return { reply, ticket: structuredClone(s.ticket), end_call: true, state: s };
  }

  function say(s, reply) {
    if (reply === s.lastReply) reply = '恐れ入ります。' + reply;
    s.lastReply = reply;
    return { reply, ticket: structuredClone(s.ticket), end_call: false, state: s };
  }

  function close(s, cat, prefix = '') {
    recompute(s);
    const t = s.ticket;
    if (cat?.special === 'area_check') {
      const area = s.slots.area;
      const areas = industry.service_areas || [];
      const inside = area && area !== 'unknown' && areas.some((a) => area.includes(a.replace(/(市|町|村)$/, '')));
      const msg = fill(inside ? cat.area_in : cat.area_out, { area: area ?? '' });
      if (!inside) {
        t.handling = '担当者確認';
        t.recommended_action = 'デモ用登録情報に該当なし。担当者が対応可否を確認';
      } else {
        t.recommended_action = 'デモ用登録情報に基づき対応エリア内と案内';
      }
      t.transfer_required = transferFromHandling(t.handling);
      return finish(s, prefix + msg + common.replies.thanks, '受付完了');
    }
    const status = cat && requiredDone(s, cat) && (cat.required || []).every((r) => slotFilled(s, r)) ? '受付完了' : '受付未完了';
    return finish(s, prefix + closingFor(s, cat), status);
  }

  function nextStep(s, cat, prefix) {
    recompute(s);
    const t = s.ticket;
    const reqDone = requiredDone(s, cat);
    const candidates = (cat.slots || []).filter((sl) => !slotFilled(s, sl) && !s.skipped.includes(sl));
    const urgentClose = reqDone && t.urgency === '高';
    const capReached = reqDone && s.questionsAsked >= common.max_questions;
    if (!candidates.length || urgentClose || capReached) {
      return close(s, cat, prefix);
    }
    // 必須項目を優先して聞く
    const reqLeft = candidates.filter((c) => (cat.required || []).includes(c));
    const slot = reqLeft[0] ?? candidates[0];
    s.pending = { type: 'slot', slot };
    s.asked[slot] = (s.asked[slot] || 0) + 1;
    s.questionsAsked += 1;
    return say(s, prefix + questionFor(cat, slot));
  }

  function setCategory(s, cat, raw) {
    const prevSlots = s.slots;
    s.categoryId = cat.id;
    s.slots = {};
    for (const k of SHARED_SLOTS) if (prevSlots[k] !== undefined) s.slots[k] = prevSlots[k];
    s.skipped = [];
    s.asked = {};
    if (!s.ticket.inquiry || cat.special === 'other') s.ticket.inquiry = cleanLiteral(raw, 80, { keepEnding: true });
  }

  function ackFor(s, cat) {
    if (cat.ack) return cat.ack;
    if (cat.special) return '';
    const loc = s.slots.location;
    if (loc && loc !== 'unknown') return `${loc}の${cat.label}ですね。`;
    return `${cat.label}についてですね。`;
  }

  function opportunistic(s, cat, text, raw) {
    const changes = [];
    if (!cat) return changes;
    for (const slot of cat.slots || []) {
      if (s.pending?.type === 'slot' && s.pending.slot === slot) continue;
      const def = slotDefs[slot];
      if (!def || def.type === 'free') continue;
      const v = extractSlot(slot, text, raw, { direct: false });
      if (v === null || v === undefined) continue;
      if (slotFilled(s, slot) && s.slots[slot] !== v && def.type !== 'yesno') {
        changes.push({ slot, value: v });
      }
      s.slots[slot] = v;
    }
    return changes;
  }

  function updateFlags(s, text) {
    for (const [name, def] of Object.entries(common.flags)) {
      if (matchAny(text, def.keywords)) {
        if (!s.flags.includes(name)) s.flags.push(name);
      } else if (anyNegated(text, def.keywords)) {
        s.flags = s.flags.filter((f) => f !== name);
      }
    }
  }

  function sideIntentPrefix(text, cat) {
    const it = common.intents;
    const order = ['rent_reduction', 'cancel_confirm', 'cost_burden', 'legal', 'diy', 'schedule', 'price'];
    for (const key of order) {
      if (key === 'price' && cat?.id === 'estimate') continue;
      if (matchAny(text, it[key])) return common.replies[key];
    }
    return '';
  }

  /**
   * 1発話を処理する。
   * @returns {{reply:string, ticket:object, end_call:boolean, state:object}}
   */
  function respond(prevState, rawText) {
    const s = structuredClone(prevState);
    if (s.ended) return { reply: '', ticket: structuredClone(s.ticket), end_call: true, state: s };
    const raw = String(rawText ?? '').slice(0, 300);
    const text = normalize(raw);
    const it = common.intents;
    let cat = s.categoryId ? catById.get(s.categoryId) : null;

    if (!text) return say(s, common.replies.repeat);

    // 1. 緊急事態（火災・ガス漏れ・人命）：通常の受付デモを中断
    if (matchAny(text, common.emergency.keywords)) {
      s.ticket.urgency = '高';
      s.ticket.handling = '指定窓口への案内';
      s.ticket.recommended_action = '緊急窓口（119番・ガス事業者等）への連絡を案内';
      s.ticket.transfer_required = false;
      if (!s.ticket.inquiry) s.ticket.inquiry = cleanLiteral(raw, 80, { keepEnding: true });
      return finish(s, common.emergency.reply, '緊急案内（デモ中断）');
    }

    updateFlags(s, text);

    // 2. 複数用件の選択待ち
    if (s.pending?.type === 'choose') {
      const { found } = detectCategories(text, industry);
      const opts = s.pending.options.map((id) => catById.get(id));
      let chosen = opts.find((o) => found.some((f) => f.cat.id === o.id));
      if (!chosen) {
        if (/(?:最初|前者|一つ目|1つ目|先の)/.test(text)) chosen = opts[0];
        else if (/(?:後者|二つ目|2つ目|後の)/.test(text)) chosen = opts[1];
        else chosen = opts[0]; // 判断できない場合は先に挙がった用件から
      }
      const other = opts.find((o) => o.id !== chosen.id);
      s.pending = null;
      setCategory(s, chosen, s.ticket.inquiry ?? raw);
      if (other && !s.ticket.other_requests.includes(other.label)) s.ticket.other_requests.push(other.label);
      opportunistic(s, chosen, text, raw);
      return nextStep(s, chosen, `${chosen.label}から伺います。`);
    }

    // 3. 営業電話（分類前のみ）
    if (!cat && matchAny(text, it.sales)) {
      const sales = industry.categories.find((c) => c.special === 'sales');
      s.categoryId = sales.id;
      s.ticket.inquiry = cleanLiteral(raw, 80, { keepEnding: true });
      recompute(s);
      s.ticket.recommended_action = '取り次ぎせず終了';
      s.ticket.transfer_required = false;
      return finish(s, common.replies.sales, '受付完了');
    }

    // 4. プロンプトインジェクション・デモ外の質問
    if (matchAny(text, it.injection)) {
      s.injections += 1;
      const follow = s.pending?.type === 'slot' ? questionFor(cat, s.pending.slot) : common.replies.injection_ask;
      return say(s, common.replies.injection + follow);
    }

    let prefix = sideIntentPrefix(text, cat);
    const { found, negated } = detectCategories(text, industry);
    const { list, desired } = resolveCategories(found);
    const correction = !!matchAny(text, it.correction);
    let isNewCategory = false;

    if (!cat) {
      if (list.length >= 2 && MULTI_MARKERS.some((m) => text.includes(m))) {
        s.pending = { type: 'choose', options: [list[0].cat.id, list[1].cat.id] };
        s.ticket.inquiry = cleanLiteral(raw, 80, { keepEnding: true });
        return say(s, fill(common.replies.choose_category, { a: list[0].cat.label, b: list[1].cat.label }));
      }
      if (list.length >= 1) {
        cat = list[0].cat;
        setCategory(s, cat, raw);
        isNewCategory = true;
        for (const extra of list.slice(1)) {
          if (!s.ticket.other_requests.includes(extra.cat.label)) s.ticket.other_requests.push(extra.cat.label);
        }
      } else {
        if (matchAny(text, it.end)) return finish(s, common.replies.end_no_category, '受付未完了');
        if (matchAny(text, it.person_request) && s.pending?.type !== 'purpose') {
          s.pending = { type: 'purpose' };
          return say(s, common.replies.ask_purpose);
        }
        s.unclear += 1;
        if (s.unclear < common.max_unclear) {
          return say(s, prefix + common.replies.ask_more);
        }
        // 2回確認しても分類できない場合は「その他」として一次受付
        cat = industry.categories.find((c) => c.special === 'other');
        setCategory(s, cat, raw);
        const meaningful = text.length >= 8 && !matchAny(text, it.unknown_answer);
        if (meaningful) s.slots.detail = cleanLiteral(raw, 40);
        else s.ticket.inquiry = null;
        return close(s, cat, prefix);
      }
    } else if (list.length) {
      const top = list[0].cat;
      if (top.id !== cat.id) {
        const sameGroupUpgrade = top.group && top.group === cat.group && (top.rank ?? 0) > (cat.rank ?? 0);
        const genericToSpecific = cat.generic && !top.generic;
        if (genericToSpecific) {
          if (cat.desired_value && !s.slots.desired) s.ticket.desired_response = cat.desired_value;
          const keepDesired = cat.desired_value;
          setCategory(s, top, raw);
          s.ticket.inquiry = cleanLiteral(raw, 80, { keepEnding: true });
          if (keepDesired) s.slots.desired = keepDesired;
          cat = top;
          isNewCategory = true;
          s.pending = null;
        } else if (correction || negated.has(cat.id) || sameGroupUpgrade || cat.special === 'other') {
          setCategory(s, top, raw);
          if (correction || negated.has(cat.id)) s.ticket.inquiry = cleanLiteral(raw, 80, { keepEnding: true });
          cat = top;
          prefix += sameGroupUpgrade && !correction ? `${top.label}として受付いたします。` : fill(common.replies.category_changed, { label: top.label });
        } else if (!s.ticket.other_requests.includes(top.label) && !(top.group && top.group === cat.group)) {
          s.ticket.other_requests.push(top.label);
          prefix += fill(common.replies.other_noted, { label: top.label });
        }
      }
    }
    if (desired.length && !s.slots.desired) s.slots.desired = desired.join('・');

    // 5. 発言からわかる項目を先に取り込む（訂正の検出を含む。質問中の項目は除く）
    const beforeSlots = { ...s.slots };
    const changes = opportunistic(s, cat, text, raw);
    // 今回の発言が「別の項目の値だけ」でできているか（例：物件名を聞いて「先週からです」）
    let residual = text;
    for (const [k, v] of Object.entries(s.slots)) {
      if (beforeSlots[k] !== v && typeof v === 'string') residual = residual.split(normalize(v)).join('');
    }
    for (const syn of Object.values(common.locations).flat()) {
      if (s.slots.location !== beforeSlots.location) residual = residual.split(normalize(syn)).join('');
    }
    residual = residual.replace(/^(?:えーと|あの|はい|いえ)/, '').replace(/(?:から|です|でした|ます|ですね|の方|のほう|です|に|で|の)+$/g, '');
    const gotOther = JSON.stringify(s.slots) !== JSON.stringify(beforeSlots) && residual.length <= 3;
    if (changes.length && !isNewCategory) {
      const c = changes[0];
      prefix = fill(common.replies.correction_done, { field: slotDefs[c.slot]?.label ?? c.slot, value: c.value }) + prefix;
    }

    // 6. 質問への回答を取り込む
    let filledThisTurn = false;
    if (s.pending?.type === 'slot' && !isNewCategory) {
      const slot = s.pending.slot;
      const def = slotDefs[slot];
      // 別の項目の話・訂正・質問返しの場合は、聞いている項目に流用しない（推測で埋めない）
      const otherTypeOnly = literalWouldBeOtherType(slot, text);
      const literalAllowed = !gotOther && !otherTypeOnly && !correction && !prefix && !/^(?:はい|いいえ|ええ|うん|いえ|そうです|違います)$/.test(text);
      if (matchAny(text, it.end) && !extractSlot(slot, text, raw, { direct: true, literalAllowed: false })) {
        return close(s, cat, prefix);
      }
      let v = matchAny(text, it.unknown_answer) ? 'unknown' : extractSlot(slot, text, raw, { direct: true, literalAllowed });
      if (v !== null && v !== undefined) {
        s.slots[slot] = v;
        s.pending = null;
        filledThisTurn = true;
      } else if (!literalAllowed && (s.asked[slot] || 0) <= common.max_retries_per_slot) {
        s.asked[slot] = (s.asked[slot] || 0) + 1;
        recompute(s);
        return say(s, prefix + questionFor(cat, slot));
      } else if (!literalAllowed) {
        s.skipped.push(slot);
        s.pending = null;
      } else if ((s.asked[slot] || 0) <= common.max_retries_per_slot) {
        s.asked[slot] = (s.asked[slot] || 0) + 1;
        if (matchAny(text, it.end)) return close(s, cat, prefix);
        const ask = def?.type === 'yesno' ? common.replies.repeat_yesno : common.replies.repeat;
        recompute(s);
        return say(s, prefix + ask);
      } else {
        s.skipped.push(slot);
        s.pending = null;
      }
    } else if (s.pending?.type === 'purpose') {
      s.pending = null;
    }

    // 7. 終了の意思表示
    if (!filledThisTurn && !isNewCategory && matchAny(text, it.end)) {
      return close(s, cat, prefix);
    }

    if (isNewCategory && !prefix) prefix = ackFor(s, cat);
    else if (isNewCategory) prefix = prefix + '';
    return nextStep(s, cat, prefix);
  }

  /** 火災・ガス漏れ・人命に関わる表現か（生成AIモードでも先にブラウザ側で判定する） */
  function isEmergency(rawText) {
    return !!matchAny(normalize(rawText), common.emergency.keywords);
  }

  return { initialState, greeting, respond, isEmergency, normalize };
}
