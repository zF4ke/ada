import type { AlertSound } from '../../../../packages/protocol/src/desktop-alerts.ts';

let audio: AudioContext | undefined;
let nextSoundAt = 0;

export async function playAlertSound(sound: AlertSound, volume: number) {
  if (sound === 'none' || volume <= 0) return;
  audio ??= new AudioContext();
  await audio.resume();
  const start = audio.currentTime;
  if (start < nextSoundAt) return;
  const notes = sound === 'chime' ? [660, 880] : [440, 440];
  nextSoundAt = start + notes.length * .16;
  notes.forEach((frequency, index) => {
    const oscillator = audio!.createOscillator(), gain = audio!.createGain();
    oscillator.type = 'sine'; oscillator.frequency.value = frequency;
    const at = start + index * .16;
    gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(Math.min(volume, 100) / 100 * .18, at + .015); gain.gain.exponentialRampToValueAtTime(.0001, at + .14);
    oscillator.connect(gain); gain.connect(audio!.destination); oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); }; oscillator.start(at); oscillator.stop(at + .15);
  });
}
