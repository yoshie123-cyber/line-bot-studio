/**
 * テスト用に PHP ビルトインサーバー（アプリ・擬似Gemini）を起動する。
 * 本番では使用しない。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function waitForPort(url, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(500) });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`server did not start: ${url}`);
}

export async function startMockGemini(port = 8799) {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hsv-mock-')), 'requests.log');
  const proc = spawn('php', ['-S', `127.0.0.1:${port}`, path.join(ROOT, 'tests/mock-gemini/router.php')], {
    env: { ...process.env, HS_MOCK_LOG: log, PHP_CLI_SERVER_WORKERS: '4' },
    stdio: 'ignore',
  });
  await waitForPort(`http://127.0.0.1:${port}/`);
  return {
    url: `http://127.0.0.1:${port}/v1beta`,
    log,
    requests: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.path.includes(':generateContent')) : []),
    stop: () => proc.kill(),
  };
}

/**
 * @param {{port:number, gemini?:string|null, env?:Record<string,string>}} opts
 */
export async function startApp({ port, gemini = null, env = {} }) {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'hsv-storage-'));
  const appEnv = {
    ...process.env,
    HS_SETTINGS_FILE: path.join(ROOT, 'tests/fixtures/settings.test.php'),
    STORAGE_DIR: storage,
    GEMINI_API_KEY: gemini ? 'test-key' : '',
    GEMINI_FREE_TIER_ONLY: gemini ? 'yes' : 'no',
    HS_TEST_GEMINI_ENDPOINT: gemini || 'http://127.0.0.1:9/v1beta',
    PHP_CLI_SERVER_WORKERS: '4',
    ...env,
  };
  const proc = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', path.join(ROOT, 'public'), path.join(ROOT, 'tools/dev-router.php')], {
    env: appEnv,
    stdio: 'ignore',
  });
  await waitForPort(`http://127.0.0.1:${port}/`);
  return { url: `http://127.0.0.1:${port}`, storage, stop: () => proc.kill() };
}

/** Cookie を保持する簡易クライアント（ブラウザのセッションを模擬） */
export class Client {
  constructor(base) {
    this.base = base;
    this.cookie = '';
    this.csrf = null;
  }

  async raw(method, pathName, { body, headers = {} } = {}) {
    const res = await fetch(this.base + pathName, {
      method,
      headers: { ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
      body,
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status, json, text, headers: res.headers };
  }

  async init() {
    const r = await this.raw('GET', '/api/chat.php?action=init');
    this.csrf = r.json?.csrf;
    return r;
  }

  post(payload, extraHeaders = {}) {
    return this.raw('POST', '/api/chat.php', {
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf || '', ...extraHeaders },
    });
  }
}
