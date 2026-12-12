/**
 * 音声波形表示。
 *  mode 'mic'      : getUserMedia + AnalyserNode による実際のマイク入力レベル（実測）
 *  mode 'speaking' : AI 発話中の演出（SpeechSynthesis の出力は測定できないため、実測値ではない）
 *  mode 'waiting'  : 実測できない環境での入力待ちの演出（実測値ではない）
 *  mode 'idle'     : 静止
 * 実測でない表示は、ラベルで「演出」であることを明示する（呼び出し側で表示）。
 */

const BARS = 40;

export class Waveform {
  constructor(canvas, { reducedMotion = false } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mode = 'idle';
    this.reducedMotion = reducedMotion;
    this.analyser = null;
    this.data = null;
    this.audioCtx = null;
    this.stream = null;
    this.source = null;
    this.raf = null;
    this.t = 0;
    this.levels = new Array(BARS).fill(0.04);
    this.resize();
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || 560;
    const h = this.canvas.clientHeight || 72;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  /** マイクストリームを接続（実測モードを使えるようにする） */
  attachStream(stream) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      this.audioCtx = new Ctx();
      this.source = this.audioCtx.createMediaStreamSource(stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.6;
      this.source.connect(this.analyser);
      this.data = new Uint8Array(this.analyser.fftSize);
      this.stream = stream;
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume().catch(() => {});
      return true;
    } catch {
      this.analyser = null;
      return false;
    }
  }

  get hasMicLevel() {
    return !!this.analyser;
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'idle') {
      this.stopLoop();
      this.levels.fill(0.04);
      this.draw();
      return;
    }
    this.startLoop();
  }

  startLoop() {
    if (this.raf) return;
    const step = () => {
      this.update();
      this.draw();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  update() {
    this.t += 1;
    if (this.mode === 'mic' && this.analyser) {
      this.analyser.getByteTimeDomainData(this.data);
      let sum = 0;
      for (let i = 0; i < this.data.length; i++) {
        const v = (this.data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / this.data.length);
      const level = Math.min(1, rms * 4.5);
      this.levels.shift();
      this.levels.push(Math.max(0.04, level));
      return;
    }
    if (this.reducedMotion) {
      this.levels = this.levels.map((_, i) => (this.mode === 'speaking' ? 0.25 + 0.15 * Math.sin(i / 3) : 0.08));
      return;
    }
    if (this.mode === 'speaking') {
      this.levels = this.levels.map((_, i) => {
        const base = 0.25 + 0.35 * Math.abs(Math.sin((i + this.t * 0.35) / 4.2));
        return base * (0.75 + 0.25 * Math.sin(this.t / 6 + i));
      });
    } else if (this.mode === 'waiting') {
      this.levels = this.levels.map((_, i) => 0.06 + 0.05 * (1 + Math.sin(this.t / 14 + i / 2.5)));
    }
  }

  draw() {
    const { ctx } = this;
    const w = this.canvas.clientWidth || 560;
    const h = this.canvas.clientHeight || 72;
    ctx.clearRect(0, 0, w, h);
    const gap = 4;
    const bw = Math.max(2, (w - gap * (BARS - 1)) / BARS);
    const color = this.mode === 'speaking' ? '#72D8C7' : this.mode === 'mic' ? '#9BE5D8' : '#4C6A85';
    ctx.fillStyle = color;
    for (let i = 0; i < BARS; i++) {
      const bh = Math.max(3, this.levels[i] * h);
      const x = i * (bw + gap);
      const y = (h - bh) / 2;
      roundRect(ctx, x, y, bw, bh, Math.min(bw / 2, 3));
    }
  }

  /** マイク・AudioContext を確実に停止（キャンバスは再利用可能） */
  destroy() {
    this.stopLoop();
    try {
      this.source?.disconnect();
    } catch {
      /* noop */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.audioCtx?.close?.().catch(() => {});
    this.stream = null;
    this.audioCtx = null;
    this.analyser = null;
    this.source = null;
    this.levels.fill(0.04);
    this.mode = 'idle';
    this.draw();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
}
