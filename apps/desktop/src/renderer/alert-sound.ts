import type { AlertTone } from '../../../../packages/protocol/src/desktop-alerts.ts';

let audio: AudioContext | undefined;
let nextSoundAt = 0;

type Note = { frequency: number; at: number; length: number; level: number };
const step = .16;
/** Reminders ring a rising bell twice. Its notes overlap and ring longer than routine alerts. */
const reminderBell = [784, 1047, 1319];
const reminderRepeat = 1.15;

function notesFor(tone: Exclude<AlertTone, 'none'>): Note[] {
  if (tone === 'reminder') return [0, reminderRepeat].flatMap(offset => reminderBell.map((frequency, index) => ({ frequency, at: offset + index * .14, length: .6, level: .32 })));
  return (tone === 'chime' ? [660, 880] : [440, 440]).map((frequency, index) => ({ frequency, at: index * step, length: .15, level: .18 }));
}

export async function playAlertSound(sound: AlertTone, volume: number) {
  if (sound === 'none' || volume <= 0) return;
  audio ??= new AudioContext();
  await audio.resume();
  const start = audio.currentTime;
  if (start < nextSoundAt) return;
  const notes = notesFor(sound);
  nextSoundAt = start + Math.max(...notes.map(note => note.at + (sound === 'reminder' ? note.length : step)));
  for (const note of notes) {
    const oscillator = audio.createOscillator(), gain = audio.createGain();
    oscillator.type = 'sine'; oscillator.frequency.value = note.frequency;
    const at = start + note.at;
    gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(Math.min(volume, 100) / 100 * note.level, at + .015); gain.gain.exponentialRampToValueAtTime(.0001, at + note.length - .01);
    oscillator.connect(gain); gain.connect(audio.destination); oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); }; oscillator.start(at); oscillator.stop(at + note.length);
  }
}
