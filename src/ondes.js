/* global Tone */
import { mtof } from './music.js';
import { snapToScale } from './air.js';

// Ondes Thinker: an ondes Martenot for touch screens. The right hand plays a
// keyboard, or slides along the ribbon under it like the instrument's ring;
// the left hand sets the loudness on the intensity key. The sound comes out of
// one of Martenot's four loudspeakers, the diffuseurs, rebuilt here as effects.

export const ONDES_LOW = 48; // C3, the left end of the keyboard
export const ONDES_HIGH = 84; // C6, the right end
export const DIFFUSEURS = ['principal', 'resonance', 'metallique', 'palme'];

const VIBRATO_CENTS_PER_PX = 1.5; // wiggling a key sideways bends its pitch
const MAX_KEY_VIBRATO = 45; // cents, under half a semitone so the note stays the same
export const DEFAULT_LOUDNESS = 0.7; // when the intensity key is not touched
const TRACE_SECONDS = 6;

// Each diffuseur is a chain from its input gain to the output.
function buildDiffuseur(name, output) {
  const input = new Tone.Gain(0);
  if (name === 'principal') {
    // The plain loudspeaker, in a small room.
    input.chain(new Tone.Reverb({ decay: 1.2, wet: 0.12 }), output);
  } else if (name === 'resonance') {
    // Springs behind the speaker: a long, slightly boingy reverb.
    const springs = new Tone.FeedbackCombFilter({ delayTime: 0.037, resonance: 0.55 });
    input.chain(springs, new Tone.Reverb({ decay: 5, wet: 0.6 }), new Tone.Gain(0.7), output);
    input.chain(new Tone.Gain(0.6), output);
  } else if (name === 'metallique') {
    // A gong instead of a speaker cone: resonances that don't fit the note's
    // harmonics ring on top of it.
    const shimmer = new Tone.Gain(0.5).connect(output);
    for (const delay of [0.00713, 0.01131, 0.01667, 0.02371]) {
      input.chain(new Tone.FeedbackCombFilter({ delayTime: delay, resonance: 0.86 }), shimmer);
    }
    input.chain(new Tone.Filter(2500, 'highpass'), new Tone.Gain(0.25), output);
    input.connect(output);
  } else {
    // Palme: twelve strings tuned to the twelve semitones, set ringing by the
    // notes that match them.
    const strings = new Tone.Gain(0.01).connect(new Tone.Reverb({ decay: 4, wet: 0.45 }).connect(output));
    for (let midi = 48; midi < 60; midi++) {
      input.chain(new Tone.LowpassCombFilter({ delayTime: 1 / mtof(midi), resonance: 0.985, dampening: 3200 }), strings);
    }
    input.connect(output);
  }
  return input;
}

// Like the early instruments' main sound: close to a sine, a little reedy.
function createVoice() {
  const output = new Tone.Limiter(-3).toDestination();
  const gain = new Tone.Gain(0);
  const osc = new Tone.Oscillator({ type: 'custom', partials: [1, 0.18, 0.06, 0.03], frequency: mtof(60) }).connect(gain);
  const vibrato = new Tone.LFO({ frequency: 5.5, min: -15, max: 15 }).connect(osc.detune);
  return { osc, gain, vibrato, output, inputs: {} };
}

export function createOndes() {
  const ondes = {
    pitch: null, // the midi note being played (fractional on the ribbon)
    sounding: false,
    loudness: null, // 0–1 while the intensity key is touched
    source: null, // 'key' | 'ribbon' while a finger plays
    trace: [], // { t, midi }; midi is null while silent
    traceSeconds: TRACE_SECONDS,
    scale: null, // pitch classes (above `key`) the ribbon snaps to
    key: 0,
    diffuseur: 'principal',
  };

  let voice = null;
  let phraseUntil = 0; // while a phrase plays, the fingers stay silent
  let held = []; // fingers on the keys or ribbon: { id, source, midi, bend }

  function ensureVoice() {
    voice ??= createVoice();
    if (voice.osc.state !== 'started') {
      voice.osc.start();
      voice.vibrato.start();
    }
    useDiffuseur(ondes.diffuseur);
  }

  // Chains are built on first use and kept; only the chosen one gets signal.
  function useDiffuseur(name) {
    voice.inputs[name] ??= buildDiffuseur(name, voice.output);
    voice.gain.disconnect();
    voice.gain.connect(voice.inputs[name]);
    for (const [id, input] of Object.entries(voice.inputs)) input.gain.value = id === name ? 1 : 0;
  }

  ondes.setDiffuseur = (name) => {
    ondes.diffuseur = name;
    if (voice) useDiffuseur(name);
  };

  ondes.setVibrato = (depthCents, rate) => {
    ondes.vibratoDepth = depthCents;
    ondes.vibratoRate = rate;
    if (!voice) return;
    voice.vibrato.min = -depthCents;
    voice.vibrato.max = depthCents;
    voice.vibrato.frequency.value = rate;
  };

  // Same contract as Air Thinker's, so the Echo game can use either.
  ondes.playPhrase = (midis, noteSeconds, { glide = false } = {}) => {
    ensureVoice();
    const freq = voice.osc.frequency;
    const gain = voice.gain.gain;
    const t0 = Tone.now() + 0.05;
    const end = t0 + midis.length * noteSeconds;
    freq.cancelScheduledValues(t0);
    gain.cancelScheduledValues(t0);
    freq.setValueAtTime(mtof(midis[0]), t0);
    gain.setValueAtTime(0, t0);
    gain.linearRampToValueAtTime(0.5, t0 + 0.05);
    midis.forEach((midi, i) => {
      if (!i) return;
      const t = t0 + i * noteSeconds;
      if (glide) {
        freq.exponentialRampToValueAtTime(mtof(midi), t);
      } else {
        freq.setValueAtTime(mtof(midi), t);
        gain.setValueAtTime(0.5, t - 0.06);
        gain.linearRampToValueAtTime(0.1, t - 0.01);
        gain.linearRampToValueAtTime(0.5, t + 0.03);
      }
    });
    gain.setValueAtTime(0.5, end - 0.1);
    gain.linearRampToValueAtTime(0, end + 0.1);
    phraseUntil = performance.now() / 1000 + (end - t0) + 0.25;
    ondes.sounding = false;
    return end - t0;
  };

  // Fingers. The ondes plays one note at a time: the latest finger wins, and
  // lifting it falls back to a finger still down, like a legato.
  ondes.press = (id, source, midi) => {
    ensureVoice();
    held = held.filter((f) => f.id !== id);
    held.push({ id, source, midi, bend: 0 });
    update();
  };

  ondes.move = (id, midi, bend = 0) => {
    const finger = held.find((f) => f.id === id);
    if (!finger) return;
    finger.midi = midi;
    finger.bend = bend;
    update();
  };

  ondes.release = (id) => {
    held = held.filter((f) => f.id !== id);
    update();
  };

  ondes.setLoudness = (value) => {
    ondes.loudness = value;
    update();
  };

  ondes.releaseAll = () => {
    held = [];
    ondes.loudness = null;
    update();
  };

  // A key gives its own note, bent by the sideways wiggle; the ribbon glides,
  // or snaps to the scale's notes when one is chosen.
  function update() {
    const finger = held.at(-1);
    ondes.source = finger?.source ?? null;
    if (finger) {
      const ribbon = finger.source === 'ribbon';
      const midi = ribbon && ondes.scale ? snapToScale(finger.midi, ondes.scale, ondes.key) : finger.midi;
      const bend = Math.max(-MAX_KEY_VIBRATO, Math.min(MAX_KEY_VIBRATO, finger.bend * VIBRATO_CENTS_PER_PX));
      ondes.pitch = midi + bend / 100;
    }
    const playing = Boolean(finger) && performance.now() / 1000 >= phraseUntil;
    if (!voice) return;
    if (playing) {
      // A fresh note jumps there; a held one slides, as the ring does.
      voice.osc.frequency.rampTo(mtof(ondes.pitch), ondes.sounding ? 0.03 : 0.005);
    }
    const level = (ondes.loudness ?? DEFAULT_LOUDNESS) ** 1.5;
    if (playing || performance.now() / 1000 >= phraseUntil) {
      voice.gain.gain.rampTo(playing ? 0.6 * level : 0, playing ? 0.04 : 0.1);
    }
    ondes.sounding = playing;
  }

  // Called every frame: records the melody for the trace.
  ondes.tick = (now) => {
    ondes.trace.push({ t: now, midi: ondes.sounding ? ondes.pitch : null });
    while (ondes.trace.length && ondes.trace[0].t < now - TRACE_SECONDS) ondes.trace.shift();
  };

  ondes.start = () => {
    ensureVoice();
    if (ondes.vibratoDepth !== undefined) ondes.setVibrato(ondes.vibratoDepth, ondes.vibratoRate);
  };

  return ondes;
}
