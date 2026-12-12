/**
 * バックエンド API（public/api/chat.php）との通信。
 * APIキーはサーバー側のみ。ここから送るのは業種ID・通話ID・認識テキストのみ。
 */

export class ApiError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export class ApiClient {
  constructor(endpoint, { timeoutMs = 15000 } = {}) {
    this.endpoint = endpoint;
    this.csrf = null;
    this.timeoutMs = timeoutMs;
    this.controllers = new Set();
  }

  async init() {
    const data = await this.request('GET', `${this.endpoint}?action=init`);
    this.csrf = data.csrf;
    return data;
  }

  start(industry, turnstileToken) {
    return this.post({ action: 'start', industry, turnstile_token: turnstileToken || undefined });
  }

  message(callId, text) {
    return this.post({ action: 'message', call_id: callId, text });
  }

  end(callId) {
    return this.post({ action: 'end', call_id: callId });
  }

  post(body) {
    return this.request('POST', this.endpoint, body);
  }

  /** 進行中の通信をすべて中断（通話終了時） */
  abortAll() {
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
  }

  async request(method, url, body) {
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: body
          ? { 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf || '' }
          : { Accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (!res.ok) throw new ApiError(data?.error || 'http_error', res.status);
      return data;
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(e?.name === 'AbortError' ? 'aborted' : 'network', 0);
    } finally {
      clearTimeout(timer);
      this.controllers.delete(ctrl);
    }
  }
}
