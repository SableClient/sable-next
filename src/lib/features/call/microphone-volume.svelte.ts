import { preferences } from '#lib/settings/preferences.svelte.js';

export function followMicrophoneVolume(apply: (volume: number) => void): () => void {
  apply(preferences.microphoneVolume);
  return $effect.root(() => {
    $effect(() => {
      apply(preferences.microphoneVolume);
    });
  });
}

export function followSetting<T>(read: () => T, apply: (value: T) => void): () => void {
  return $effect.root(() => {
    $effect(() => {
      apply(read());
    });
  });
}

export const nativeAudioProcessing = () => ({
  echoCancellation: preferences.echoCancellation,
  noiseSuppression: preferences.noiseSuppression,
  autoGainControl: preferences.autoGainControl,
  microphoneGain: preferences.microphoneVolume,
});
