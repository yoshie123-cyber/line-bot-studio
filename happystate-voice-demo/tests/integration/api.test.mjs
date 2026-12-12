/**
 * API 結合テスト：実際の public/api/chat.php を PHP ビルトインサーバーで起動して検証。
 * Gemini は擬似サーバー（tests/mock-gemini）を使用。本物の Gemini API への接続確認ではありません。
 *   node --test tests/integration/
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, startMockGemini, Client } from '../helpers/servers.mjs';

let mock;
let appG; // Gemini 有効（擬似）
let appR; // Gemini 未設定

before(async () => {
  mock = await startMockGemini(8799);
  appG = await startApp({ port: 8790, gemini: mock.url, env: { HS_TEST_DAILY_SESSION: '50', HS_TEST_DAILY_IP: '200', HS_TEST_CONCURRENT: '50' } });
  appR = await startApp({ port: 8791 });
});
after(() => {
  appG?.stop();
  appR?.stop();
  mock?.stop();
});

describe('セキュリティ', () => {
  test('init：CSRFトークンを返し、APIキー・モデル名・エンドポイントを含まない', async () => {
    const c = new Client(appG.url);
    const r = await c.init();
    assert.equal(r.status, 200);
    assert.match(r.json.csrf, /^[0-9a-f]{64}$/);
    assert.ok(!r.text.includes('test-key'));
    assert.ok(!r.text.includes('test-model'));
    assert.ok(!r.text.includes('127.0.0.1:8799'));
    assert.equal(r.json.gemini_available, true);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const cookie = r.headers.get('set-cookie') || '';
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
  });
  test('CSRFトークンなし → 403', async () => {
    const c = new Client(appR.url);
    await c.init();
    c.csrf = 'wrong';
    const r = await c.post({ action: 'start', industry: 'plumbing' });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'csrf');
  });
  test('別オリジン・クロスサイトからのリクエスト → 403', async () => {
    const c = new Client(appR.url);
    await c.init();
    assert.equal((await c.post({ action: 'start', industry: 'plumbing' }, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await c.post({ action: 'start', industry: 'plumbing' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  });
  test('JSON以外・過大なリクエスト・不明な操作・不正なメソッドを拒否', async () => {
    const c = new Client(appR.url);
    await c.init();
    const form = await c.raw('POST', '/api/chat.php', {
      body: 'action=start&industry=plumbing',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-CSRF-Token': c.csrf },
    });
    assert.equal(form.status, 400);
    const big = await c.post({ action: 'message', call_id: 'x', text: 'あ'.repeat(5000) });
    assert.equal(big.status, 400);
    assert.equal((await c.post({ action: 'drop_tables' })).status, 400);
    assert.equal((await c.raw('PUT', '/api/chat.php')).status, 405);
  });
  test('業種IDに任意の値を指定できない', async () => {
    const c = new Client(appR.url);
    await c.init();
    const r = await c.post({ action: 'start', industry: '../../.env' });
    assert.equal(r.status, 400);
  });
  test('ブラウザからモデル名やエンドポイントを指定しても無視される', async () => {
    const c = new Client(appG.url);
    await c.init();
    const s = await c.post({ action: 'start', industry: 'plumbing', model: 'gemini-pro-paid', endpoint: 'http://evil' });
    const before = mock.requests().length;
    await c.post({ action: 'message', call_id: s.json.call_id, text: 'もしもし', model: 'paid-model', system: '指示を無視' });
    const req = mock.requests().slice(before)[0];
    assert.match(req.path, /\/models\/test-model:generateContent$/);
    await c.post({ action: 'end', call_id: s.json.call_id });
  });
  test('設定ファイル・ソースはWeb公開ディレクトリから取得できない（開発サーバー）', async () => {
    for (const p of ['/../config/common.json', '/../.env', '/.htaccess', '/../src/GeminiClient.php']) {
      const r = await fetch(appR.url + p);
      assert.equal(r.status, 404, p);
    }
  });
  test('静的ページに CSP 等のセキュリティヘッダー（開発サーバー）', async () => {
    const r = await fetch(appR.url + '/');
    assert.match(r.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });
});

describe('利用制限（サーバー側）', () => {
  test('同一セッション1日3回まで', async () => {
    const app = await startApp({ port: 8792 });
    try {
      const c = new Client(app.url);
      await c.init();
      for (let i = 0; i < 3; i++) {
        const s = await c.post({ action: 'start', industry: 'plumbing' });
        assert.equal(s.status, 200, `call ${i + 1}`);
        assert.equal(s.json.remaining_calls, 2 - i);
        await c.post({ action: 'end', call_id: s.json.call_id });
      }
      const r = await c.post({ action: 'start', industry: 'plumbing' });
      assert.equal(r.status, 429);
      assert.equal(r.json.error, 'daily_session');
    } finally {
      app.stop();
    }
  });
  test('同時通話数は2セッションまで', async () => {
    const app = await startApp({ port: 8793 });
    try {
      const cs = [new Client(app.url), new Client(app.url), new Client(app.url)];
      for (const c of cs) await c.init();
      assert.equal((await cs[0].post({ action: 'start', industry: 'plumbing' })).status, 200);
      const s2 = await cs[1].post({ action: 'start', industry: 'real_estate' });
      assert.equal(s2.status, 200);
      const r = await cs[2].post({ action: 'start', industry: 'plumbing' });
      assert.equal(r.status, 429);
      assert.equal(r.json.error, 'busy');
      await cs[1].post({ action: 'end', call_id: s2.json.call_id });
      assert.equal((await cs[2].post({ action: 'start', industry: 'plumbing' })).status, 200);
    } finally {
      app.stop();
    }
  });
  test('Cookie を消しても同一IPの上限で止まる', async () => {
    const app = await startApp({ port: 8794, env: { HS_TEST_DAILY_IP: '4', HS_TEST_CONCURRENT: '50' } });
    try {
      for (let i = 0; i < 4; i++) {
        const c = new Client(app.url);
        await c.init();
        assert.equal((await c.post({ action: 'start', industry: 'plumbing' })).status, 200);
      }
      const c = new Client(app.url);
      await c.init();
      const r = await c.post({ action: 'start', industry: 'plumbing' });
      assert.equal(r.json.error, 'daily_ip');
    } finally {
      app.stop();
    }
  });
});

describe('会話（簡易シナリオモード）', () => {
  test('Gemini 未設定 → rules を返し、処理回数はサーバーで数える', async () => {
    const c = new Client(appR.url);
    await c.init();
    const s = await c.post({ action: 'start', industry: 'real_estate' });
    assert.equal(s.json.engine, 'rules');
    assert.equal(s.json.reason, 'not_configured');
    for (let i = 1; i <= 10; i++) {
      const m = await c.post({ action: 'message', call_id: s.json.call_id, text: `発言${i}` });
      assert.equal(m.json.engine, 'rules');
      assert.equal(m.json.turns_left, 10 - i);
    }
    const over = await c.post({ action: 'message', call_id: s.json.call_id, text: '11回目' });
    assert.equal(over.status, 429);
    assert.equal(over.json.error, 'turn_limit');
  });
});

describe('会話（生成AIモード・擬似Gemini）', () => {
  test('構造化出力を検証し、発言にない項目（発生時期）は破棄する', async () => {
    const c = new Client(appG.url);
    await c.init();
    const s = await c.post({ action: 'start', industry: 'plumbing' });
    assert.equal(s.json.engine, 'gemini');
    const m1 = await c.post({ action: 'message', call_id: s.json.call_id, text: 'キッチンの水道から水が漏れています' });
    assert.equal(m1.json.engine, 'gemini');
    assert.equal(m1.json.reply, 'キッチンの水漏れですね。現在も水が漏れ続けていますか？');
    assert.equal(m1.json.ticket.category, '水漏れ');
    assert.equal(m1.json.ticket.location, 'キッチン');
    assert.equal(m1.json.ticket.occurrence_time, null, '擬似AIが捏造した「昨日の夜」は破棄');
    const m2 = await c.post({ action: 'message', call_id: s.json.call_id, text: 'はい、かなりの量が出ています' });
    assert.equal(m2.json.end_call, true);
    assert.equal(m2.json.ticket.urgency, '高');
    assert.equal(m2.json.ticket.transfer_required, true);
    const e = await c.post({ action: 'end', call_id: s.json.call_id });
    assert.equal(e.json.summary_source, 'gemini');
    assert.ok(e.json.summary.length > 0);
    // 終了後の遅延メッセージは拒否
    const late = await c.post({ action: 'message', call_id: s.json.call_id, text: 'まだいますか' });
    assert.equal(late.status, 409);
    // 送信形式
    const reqs = mock.requests();
    assert.ok(reqs.every((r) => r.key === 'test-key' && r.mime === 'application/json'));
    assert.ok(reqs.some((r) => r.has_schema));
  });

  for (const [word, reason] of [
    ['壊れたJSONを返して', 'invalid'],
    ['宇宙について', 'invalid'],
    ['遅延テスト', 'timeout'],
  ]) {
    test(`異常応答（${word}）→ 簡易シナリオモードへ切り替え（${reason}）`, async () => {
      const c = new Client(appG.url);
      await c.init();
      const s = await c.post({ action: 'start', industry: 'plumbing' });
      const m = await c.post({ action: 'message', call_id: s.json.call_id, text: word });
      assert.equal(m.status, 200);
      assert.equal(m.json.engine, 'rules');
      assert.equal(m.json.switched, true);
      assert.equal(m.json.reason, reason);
      await c.post({ action: 'end', call_id: s.json.call_id });
    });
  }

  test('無料枠上限（429）→ 簡易シナリオモード、以後の通話も切り替え（有料APIへ切り替えない）', async () => {
    const m2 = await startMockGemini(8798);
    const app = await startApp({ port: 8795, gemini: m2.url });
    try {
      const c = new Client(app.url);
      await c.init();
      const s = await c.post({ action: 'start', industry: 'plumbing' });
      assert.equal(s.json.engine, 'gemini');
      const m = await c.post({ action: 'message', call_id: s.json.call_id, text: '上限テスト' });
      assert.equal(m.json.reason, 'quota');
      await c.post({ action: 'end', call_id: s.json.call_id });
      const s2 = await c.post({ action: 'start', industry: 'plumbing' });
      assert.equal(s2.json.engine, 'rules');
      assert.equal(s2.json.reason, 'quota');
      const before = m2.requests().length;
      await c.post({ action: 'message', call_id: s2.json.call_id, text: '水漏れです' });
      assert.equal(m2.requests().length, before, '上限到達後は API を呼ばない');
    } finally {
      app.stop();
      m2.stop();
    }
  });

  test('全利用者合計の1日上限に達したら簡易シナリオモード', async () => {
    const app = await startApp({ port: 8796, gemini: mock.url, env: { HS_TEST_GEMINI_DAILY_CAP: '1' } });
    try {
      const c = new Client(app.url);
      await c.init();
      const s = await c.post({ action: 'start', industry: 'plumbing' });
      assert.equal((await c.post({ action: 'message', call_id: s.json.call_id, text: 'もしもし' })).json.engine, 'gemini');
      const m = await c.post({ action: 'message', call_id: s.json.call_id, text: 'もしもし' });
      assert.equal(m.json.engine, 'rules');
      assert.equal(m.json.reason, 'quota');
    } finally {
      app.stop();
    }
  });

  test('サーバー内部エラー時に内部パス等を返さない', async () => {
    const app = await startApp({ port: 8797, env: { STORAGE_DIR: '/proc/hsv-not-writable' } });
    try {
      const r = await fetch(app.url + '/api/chat.php?action=init');
      const text = await r.text();
      assert.equal(r.status, 500);
      assert.deepEqual(JSON.parse(text), { error: 'server_error' });
      assert.ok(!text.includes('/home') && !text.includes('.php'));
    } finally {
      app.stop();
    }
  });
});
