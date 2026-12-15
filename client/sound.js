// Web Audio basics every game's sounds build on: the on/off switch (off until the player turns
// it on, remembered per game), unlocking audio on a tap (phones require one), and a few
// primitives. Nothing to download, and sounds start instantly.
//
//   import { initSound, ready, audio, clack, thud, tone } from './core/sound.js';
//   initSound('liars-dice-sound');
//   export function rollSound() { if (!ready()) return; const t = audio().currentTime; clack(t, 1, .3); }

let KEY = 'party-sound';
let ctx = null, noise = null, waking = false, on = false;

export function initSound(key) {
  KEY = key;
  try { const v = localStorage.getItem(KEY); if (v) on = v === 'on'; } catch {}
}
export const soundOn = () => on;
export function setSound(v) {
  on = v;
  try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch {}
  if (v) unlock();
}

// iPhones mute web audio when the ring/silent switch is on, unless the page asks to be "playback".
try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}

// A finger's pointerdown doesn't count as the unlocking tap (only its pointerup/touchend/click
// do), so listen to all of them; resume() is a no-op once the context is running.
function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.05, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
  }
  if (ctx.state !== 'running') {
    waking = true;
    ctx.resume().catch(() => {}).finally(() => { waking = false; });
    // older iOS only wakes up once something actually plays inside the tap
    const s = ctx.createBufferSource();
    s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    s.connect(ctx.destination); s.start(0);
  }
}
for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'])
  addEventListener(ev, unlock, { passive: true, capture: true });

// while a tap is waking the context, sounds are queued and play the moment it starts
export const ready = () => on && ctx && (ctx.state === 'running' || waking);
export const audio = () => ctx;

// One die hitting something: a short, filtered click of noise.
export function clack(at, pitch, vol, freq = 1800) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = pitch;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = freq * pitch; f.Q.value = 1.2;
  const g = ctx.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(at);
}

// A low knock: a cup on the table, a slam.
export function thud(at, vol) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(150, at);
  o.frequency.exponentialRampToValueAtTime(45, at + 0.25);
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
  o.connect(g).connect(ctx.destination);
  o.start(at); o.stop(at + 0.35);
}

// One note: type 'sine' | 'triangle' | 'sawtooth', optional lowpass and pitch glide.
export function tone(at, hz, len, { type = 'triangle', vol = 0.2, lowpass = 0, glideTo = 0 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(hz, at);
  if (glideTo) o.frequency.linearRampToValueAtTime(glideTo, at + len);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  let node = o;
  if (lowpass) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lowpass; node = o.connect(f); }
  node.connect(g).connect(ctx.destination);
  o.start(at); o.stop(at + len + 0.05);
}
