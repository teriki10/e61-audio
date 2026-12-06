(() => {
  "use strict";

  const bands = [60, 250, 1000, 4000, 12000];
  const presets = {
    flat: {
      name: "Suora",
      gains: [0, 0, 0, 0, 0],
      description: "Tasainen vertailukohta omille säädöille.",
    },
    fm: {
      name: "FM-kirkkaus",
      gains: [-1, -2, 0, 2, -1],
      description: "Hillitty alabasso ja ripaus selkeyttä lauluun.",
    },
    voice: {
      name: "Puhe",
      gains: [-5, -2, 2, 2, -2],
      description: "Vähemmän jyrinää, enemmän painoa puheäänelle.",
    },
    night: {
      name: "Yöajo",
      gains: [-3, -1, 0, -1, -3],
      description: "Pehmeämmät ääripäät iltakuunteluun.",
    },
    bass: {
      name: "Basso",
      gains: [4, -1, 0, 0, 0],
      description: "Lisää syvyyttä alimpaan bassoon.",
    },
  };

  class CabinAudio {
    constructor(element) {
      this.element = element;
      this.context = null;
      this.gains = presets.flat.gains.slice();
      this.bypassed = false;
      this.spectrum = new Uint8Array(0);
    }

    get sampleRate() {
      return this.context?.sampleRate || 0;
    }

    ensure() {
      if (!this.context) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) throw new Error("Tämä selain ei tue taajuuskorjainta.");
        if (navigator.audioSession) {
          try { navigator.audioSession.type = "playback"; } catch { /* Optional on iPadOS. */ }
        }

        const context = new Context();
        try {
          this.preamp = context.createGain();
          this.filters = bands.map((frequency, index) => {
            const filter = context.createBiquadFilter();
            filter.type = ["lowshelf", "peaking", "peaking", "peaking", "highshelf"][index];
            filter.frequency.value = Math.min(frequency, context.sampleRate * 0.48);
            filter.Q.value = 0.85;
            return filter;
          });
          // A disconnected filter can measure each target response while the
          // audible filters are still gliding from their previous settings.
          this.probe = context.createBiquadFilter();
          const nyquist = context.sampleRate / 2;
          this.frequencies = Float32Array.from({ length: 256 }, (_, i) =>
            i === 0 ? 0 : 10 * (nyquist / 10) ** ((i - 1) / 254));
          this.magnitudes = new Float32Array(this.frequencies.length);
          this.phases = new Float32Array(this.frequencies.length);
          this.combined = new Float32Array(this.frequencies.length);
          this.analyser = context.createAnalyser();
          this.analyser.fftSize = 2048;
          this.analyser.minDecibels = -88;
          this.analyser.maxDecibels = -22;
          this.analyser.smoothingTimeConstant = 0.7;
          this.spectrum = new Uint8Array(this.analyser.frequencyBinCount);
          const source = context.createMediaElementSource(this.element);
          const nodes = [source, this.preamp, ...this.filters, this.analyser, context.destination];
          for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
          this.context = context;
          this.applyGains(true);
        } catch (error) {
          void context.close().catch(() => {});
          throw error;
        }
      }
      return this.context.state === "running" ? Promise.resolve() : this.context.resume();
    }

    async play() {
      // Both calls must start within the tap, before the first asynchronous wait.
      const resumed = this.ensure();
      await Promise.all([resumed, this.element.play()]);
    }

    setPreset(key) {
      if (!Object.prototype.hasOwnProperty.call(presets, key)) return;
      this.gains = presets[key].gains.slice();
      this.applyGains();
    }

    setBand(index, db) {
      if (!Number.isInteger(index) || index < 0 || index >= bands.length || !Number.isFinite(db)) return;
      this.gains[index] = Math.min(8, Math.max(-8, db));
      this.applyGains();
    }

    setBypass(bypassed) {
      this.bypassed = Boolean(bypassed);
      this.applyGains();
    }

    preampTarget() {
      if (!this.gains.some(gain => gain > 0)) return 1;
      this.combined.fill(1);
      this.filters.forEach((filter, index) => {
        this.probe.type = filter.type;
        this.probe.frequency.value = filter.frequency.value;
        this.probe.Q.value = filter.Q.value;
        this.probe.gain.value = this.gains[index];
        this.probe.getFrequencyResponse(this.frequencies, this.magnitudes, this.phases);
        for (let bin = 0; bin < this.combined.length; bin++) {
          this.combined[bin] *= this.magnitudes[bin];
        }
      });
      // Allow 1 dB above the measured peak, including between sampled frequencies.
      return 10 ** (-1 / 20) / Math.max(1, ...this.combined);
    }

    applyGains(initial = false) {
      if (!this.context) return;
      const now = this.context.currentTime;
      const gains = this.bypassed ? presets.flat.gains : this.gains;
      // Bypass leaves the same preamp in place for an A/B comparison.
      const preamp = this.preampTarget();
      const set = (param, value, smoothing) => {
        if (initial) param.setValueAtTime(value, now);
        else param.setTargetAtTime(value, now, smoothing);
      };
      set(this.preamp.gain, preamp, preamp < this.preamp.gain.value ? 0.008 : 0.06);
      this.filters.forEach((filter, index) => set(filter.gain, gains[index], 0.025));
    }

    readSpectrum() {
      if (this.analyser) this.analyser.getByteFrequencyData(this.spectrum);
      return this.spectrum;
    }
  }

  CabinAudio.bands = bands;
  CabinAudio.presets = presets;
  window.CabinAudio = CabinAudio;
})();
