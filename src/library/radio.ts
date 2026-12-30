// An instrumental station built from swung eighths, brushed drums and electric keys.
// Each bar starts with a bass note followed by a close voicing for the right hand.
const changes = [
  [41, 57, 60, 64, 67], [40, 55, 59, 62, 67], [38, 53, 57, 60, 64], [43, 53, 57, 59, 64],
  [36, 52, 55, 59, 62], [45, 55, 59, 60, 64], [38, 53, 57, 60, 64], [43, 53, 57, 60, 62],
];
const phrases = [[0, 1, 2, 3, 4, 5, 6, 7], [5, 1, 0, 4, 2, 3, 4, 4], [0, 0, 1, 5, 2, 7, 4, 5]];
const beat = 60 / 74;

export function startRadio(volume: number) {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  master.gain.value = 0;
  const level = (v: number) => master.gain.setTargetAtTime(v / 100, ctx.currentTime, 0.035);
  level(volume);
  master.connect(ctx.destination);
  const mix = ctx.createBiquadFilter();
  mix.frequency.value = 3800;
  mix.connect(master);
  const echo = ctx.createDelay();
  echo.delayTime.value = beat * 0.75;
  const wet = ctx.createGain();
  wet.gain.value = 0.17;
  echo.connect(wet).connect(mix);
  wet.connect(echo);

  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

  function envelope(t: number, peak: number, length: number, attack: number) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.00001, t + length);
    g.connect(mix);
    return g;
  }
  function note(t: number, midi: number, gain: number, duration: number, bass = false) {
    const freq = 440 * 2 ** ((midi - 69) / 12);
    for (const partial of bass ? [1, 2] : [1, 2.003, 3.998]) {
      const o = ctx.createOscillator();
      o.frequency.value = freq * partial;
      o.detune.value = Math.random() * 6 - 3;
      const length = duration / partial;
      const g = envelope(t, gain / (partial * partial), length, 0.013);
      if (!bass) g.connect(echo);
      o.connect(g);
      o.start(t);
      o.stop(t + length);
    }
  }
  function brush(t: number, snare: boolean) {
    const hit = ctx.createBufferSource();
    hit.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = snare ? "bandpass" : "highpass";
    filter.frequency.value = snare ? 1450 : 5100;
    const length = snare ? 0.32 : 0.12;
    hit.connect(filter).connect(envelope(t, (snare ? 0.17 : 0.068) * (0.65 + Math.random() * 0.35), length, 0.003));
    hit.start(t, Math.random() * 0.6, length);
  }
  let phrase = phrases[0];
  function bar(t: number, i: number) {
    if (i && i % 8 === 0) phrase = phrases[Math.floor(Math.random() * phrases.length)];
    const [root, ...keys] = changes[phrase[i % 8]];
    const at = (b: number) => t + b * beat;
    note(t, root, 0.19, 3.4, true);
    note(at(2.56), root + (i % 2 ? 7 : 12), 0.116, 1.65, true);
    keys.forEach((key, j) => note(t + 0.03 + j * 0.019, key, 0.083, 5.2));
    if (i % 4 !== 3) keys.slice(1).forEach((key, j) => note(at(1.57) + j * 0.02, key, 0.04, 2.4));
    if (i % 4 !== 2) {
      const motif = i % 2 ? [2, 1, 0] : [1, 3, 2];
      [0.56, 2.03, 3.56].forEach((b, j) => {
        if (Math.random() > 0.32) note(at(b), keys[motif[j]] + 12, 0.054, 2.2);
      });
    }
    if (i % 16 === 15) return;
    for (const b of i % 2 ? [0, 1.55, 2.56] : [0, 2]) {
      const kick = ctx.createOscillator();
      kick.frequency.setValueAtTime(124, at(b));
      kick.frequency.exponentialRampToValueAtTime(47, at(b) + 0.1);
      kick.connect(envelope(at(b), 0.34, 0.52, 0.004));
      kick.start(at(b));
      kick.stop(at(b) + 0.52);
    }
    for (let j = 0; j < 4; j++) {
      brush(at(j + 0.56), false);
      if (j % 2) brush(at(j + 0.029), true);
    }
  }
  let next = ctx.currentTime + 0.05;
  let index = 0;
  function schedule() {
    if (next < ctx.currentTime) next = ctx.currentTime + 0.05;
    while (next < ctx.currentTime + 8) {
      bar(next, index++);
      next += beat * 4;
    }
  }
  schedule();
  const timer = window.setInterval(schedule, 1200);
  return {
    ready: ctx.resume(),
    level,
    stop() {
      window.clearInterval(timer);
      level(0);
      window.setTimeout(() => void ctx.close(), 190);
    },
  };
}
