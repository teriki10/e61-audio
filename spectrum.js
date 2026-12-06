(() => {
  "use strict";

  const count = 48;
  const minHz = 32;
  const maxHz = 16000;
  const frameMs = 1000 / 24;
  const ratio = maxHz / minHz;

  class CabinMeter {
    constructor(canvas, engine) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });
      this.engine = engine;
      this.values = new Float32Array(count);
      this.peaks = new Float32Array(count);
      this.peakUntil = new Float64Array(count);
      this.frame = 0;
      this.lastPaint = 0;
      this.tick = this.tick.bind(this);
      this.sync = this.sync.bind(this);
      this.resize = this.resize.bind(this);
      new ResizeObserver(this.resize).observe(canvas);
      window.addEventListener("resize", this.resize);
      document.addEventListener("visibilitychange", this.sync);
      for (const event of ["playing", "pause", "ended"]) {
        engine.element.addEventListener(event, this.sync);
      }
      this.setMode("preview");
      this.resize();
    }

    setMode(mode) {
      if (mode === this.mode || !["preview", "live", "hold", "empty"].includes(mode)) return;
      const previous = this.mode;
      this.mode = mode;
      if (mode === "preview") this.values.set(window.E61Preview);
      if (mode === "empty" || (mode === "live" && previous !== "hold")) this.values.fill(0);
      if (mode !== "hold") {
        this.peaks.set(this.values);
        this.peakUntil.fill(0);
      }
      this.paint();
      this.sync();
    }

    resize() {
      const width = this.canvas.clientWidth;
      const height = this.canvas.clientHeight;
      if (!width || !height) return;
      const scale = window.devicePixelRatio || 1;
      this.canvas.width = Math.round(width * scale);
      this.canvas.height = Math.round(height * scale);
      this.width = width;
      this.height = height;
      this.ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
      this.gradient = this.ctx.createLinearGradient(0, height, 0, 0);
      this.gradient.addColorStop(0, "#db6238");
      this.gradient.addColorStop(0.55, "#ff8650");
      this.gradient.addColorStop(1, "#ffab6c");
      this.paint();
    }

    sync() {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      if (this.mode === "live" && !document.hidden && !this.engine.element.paused) {
        this.lastPaint = 0;
        this.frame = requestAnimationFrame(this.tick);
      }
    }

    tick(time) {
      if (this.mode !== "live" || document.hidden || this.engine.element.paused) return;
      const elapsed = time - this.lastPaint;
      if (elapsed >= frameMs) {
        this.read(time, Math.min(120, elapsed));
        this.paint();
        this.lastPaint = time - elapsed % frameMs;
      }
      this.frame = requestAnimationFrame(this.tick);
    }

    read(time, elapsed) {
      const data = this.engine.readSpectrum();
      const rate = this.engine.sampleRate;
      if (!data.length || !rate) return;
      if (rate !== this.rate || data.length !== this.bins) {
        this.rate = rate;
        this.bins = data.length;
        const perHz = 2 * data.length / rate;
        this.groups = Array.from({ length: count }, (_, i) => {
          const low = minHz * ratio ** (i / count);
          const high = minHz * ratio ** ((i + 1) / count);
          return {
            first: Math.ceil(low * perHz),
            last: Math.min(data.length - 1, Math.ceil(high * perHz) - 1),
            center: Math.sqrt(low * high) * perHz,
          };
        });
      }
      for (let i = 0; i < count; i++) {
        const { first, last, center } = this.groups[i];
        let value = 0;
        if (first <= last) {
          for (let bin = first; bin <= last; bin++) value = Math.max(value, data[bin]);
        } else if (center < data.length - 1) {
          const left = Math.floor(center);
          value = data[left] + (data[left + 1] - data[left]) * (center - left);
        }
        this.values[i] = value;
        if (value >= this.peaks[i]) {
          this.peaks[i] = value;
          this.peakUntil[i] = time + 260;
        } else if (time > this.peakUntil[i]) {
          this.peaks[i] = Math.max(value, this.peaks[i] - elapsed * 0.19);
        }
      }
    }

    paint() {
      if (!this.width) return;
      const ctx = this.ctx;
      const { width, height } = this;
      ctx.fillStyle = "#121514";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#2d322f";
      for (let line = 0; line < 4; line++) {
        ctx.fillRect(0, Math.round((height - 1) * line / 3), width, 1);
      }
      ctx.fillStyle = "#222825";
      for (const hz of [125, 500, 2000, 8000]) {
        const x = Math.round(width * Math.log(hz / minHz) / Math.log(ratio));
        ctx.fillRect(x, 0, 1, height);
      }
      const pitch = width / count;
      const gap = Math.min(3, pitch * 0.28);
      const rows = Math.max(12, Math.round(height / 5));
      const rowHeight = height / rows;
      for (let i = 0; i < count; i++) {
        const x = Math.round(i * pitch + gap / 2);
        const w = Math.max(1, Math.round((i + 1) * pitch - gap / 2) - x);
        const lit = Math.round(this.values[i] * rows / 255);
        ctx.fillStyle = this.gradient;
        for (let row = 1; row <= lit; row++) {
          const y = Math.round(height - row * rowHeight);
          ctx.fillRect(x, y, w, Math.max(1, Math.round(height - (row - 1) * rowHeight) - y - 1));
        }
        const peak = Math.round(this.peaks[i] * rows / 255);
        if (peak > 0) {
          ctx.fillStyle = "#ffb17a";
          ctx.fillRect(x, Math.round(height - peak * rowHeight), w, 1);
        }
      }
    }
  }

  window.CabinMeter = CabinMeter;
})();
