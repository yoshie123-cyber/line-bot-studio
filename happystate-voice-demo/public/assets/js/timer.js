/**
 * 通話時間タイマーと無言タイマー。
 * 無言タイマーは「ユーザーの発話を待っている間」だけ進め、AIの発話中・API応答待ちは止める。
 */

export function formatTime(sec) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class CallTimer {
  constructor({ limitSeconds, onTick, onLimit, now = () => performance.now() }) {
    this.limit = limitSeconds;
    this.onTick = onTick;
    this.onLimit = onLimit;
    this.now = now;
    this.startedAt = 0;
    this.handle = null;
    this.fired = false;
  }

  start() {
    this.stop();
    this.startedAt = this.now();
    this.fired = false;
    this.tick();
    this.handle = setInterval(() => this.tick(), 250);
  }

  elapsed() {
    return this.startedAt ? (this.now() - this.startedAt) / 1000 : 0;
  }

  tick() {
    const e = this.elapsed();
    this.onTick?.(e, Math.max(0, this.limit - e));
    if (!this.fired && e >= this.limit) {
      this.fired = true;
      this.onLimit?.();
    }
  }

  stop() {
    if (this.handle) clearInterval(this.handle);
    this.handle = null;
  }
}

export class SilenceTimer {
  constructor({ seconds, onTimeout, now = () => performance.now() }) {
    this.ms = seconds * 1000;
    this.onTimeout = onTimeout;
    this.now = now;
    this.accum = 0;
    this.runningSince = null;
    this.handle = null;
  }

  /** 待機開始（累積をリセット） */
  start(seconds) {
    if (seconds) this.ms = seconds * 1000;
    this.stop();
    this.accum = 0;
    this.resume();
  }

  /** 発話検知・処理中などで一時停止（累積は保持） */
  pause() {
    if (this.runningSince !== null) this.accum += this.now() - this.runningSince;
    this.runningSince = null;
    if (this.handle) clearTimeout(this.handle);
    this.handle = null;
  }

  resume() {
    if (this.runningSince !== null) return;
    this.runningSince = this.now();
    const left = Math.max(0, this.ms - this.accum);
    this.handle = setTimeout(() => {
      this.handle = null;
      this.runningSince = null;
      this.onTimeout?.();
    }, left);
  }

  /** キー入力など「無言ではない」操作があったときに累積をリセット */
  reset() {
    const running = this.runningSince !== null;
    this.stop();
    this.accum = 0;
    if (running) this.resume();
  }

  stop() {
    if (this.handle) clearTimeout(this.handle);
    this.handle = null;
    this.runningSince = null;
    this.accum = 0;
  }
}
