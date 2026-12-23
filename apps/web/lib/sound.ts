// Original tones, synthesised so no audio files are shipped.
let ctx: AudioContext | undefined;
const tone = (f: number, at: number, len: number, vol = 0.12, type: OscillatorType = 'sine') => {
  const c = (ctx ??= new AudioContext()), o = c.createOscillator(), g = c.createGain(), s = c.currentTime + at;
  o.type = type; o.frequency.value = f; g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(vol, s + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, s + len);
  o.connect(g).connect(c.destination); o.start(s); o.stop(s + len);
};
export function ping(kind = 'pop') {
  if (kind === 'pop') { tone(620, 0, 0.12); tone(930, 0.07, 0.16); }
  if (kind === 'chime') { tone(784, 0, 0.5); tone(1175, 0.12, 0.6); }
  if (kind === 'bell') { tone(1318, 0, 0.9, 0.1, 'triangle'); tone(1976, 0, 0.5, 0.04); }
}
export function ring(incoming: boolean) {
  const play = () => { if (incoming) { [0, 0.18, 0.36].forEach((d, i) => tone([523, 659, 784][i], d, 0.35, 0.15, 'triangle')); buzz([300, 200, 300]); } else tone(425, 0, 0.9, 0.05); };
  play(); const i = setInterval(play, incoming ? 1800 : 3500); return () => { clearInterval(i); buzz(0); };
}
/** Browsers only allow vibration after the page has been touched. */
export function buzz(p: number | number[]) { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(p); }
