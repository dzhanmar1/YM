// Bridge for synchronous <audio> control inside user/MediaSession gestures on iOS/WebKit.
// Allows playerStore to assign pre-resolved stream URLs and call audio.play() before any await,
// and lets LyricsModal sample precise playback time at 60ms without waiting for throttled timeupdate events.

type PlayUrlSyncFn = (url: string) => void;
type SupportsAirPlayFn = () => boolean;
type TriggerAirPlayFn = () => void;
type GetCurrentAudioTimeFn = () => number | null;

interface AudioBridgeHandlers {
  playUrlSync: PlayUrlSyncFn | null;
  supportsAirPlay: SupportsAirPlayFn | null;
  triggerAirPlayPicker: TriggerAirPlayFn | null;
  getCurrentAudioTime: GetCurrentAudioTimeFn | null;
}

const handlers: AudioBridgeHandlers = {
  playUrlSync: null,
  supportsAirPlay: null,
  triggerAirPlayPicker: null,
  getCurrentAudioTime: null,
};

export function registerAudioBridge(next: Partial<AudioBridgeHandlers>): void {
  if (next.playUrlSync !== undefined) handlers.playUrlSync = next.playUrlSync;
  if (next.supportsAirPlay !== undefined) handlers.supportsAirPlay = next.supportsAirPlay;
  if (next.triggerAirPlayPicker !== undefined) handlers.triggerAirPlayPicker = next.triggerAirPlayPicker;
  if (next.getCurrentAudioTime !== undefined) handlers.getCurrentAudioTime = next.getCurrentAudioTime;
}

export function playUrlSync(url: string): void {
  handlers.playUrlSync?.(url);
}

export function supportsAirPlay(): boolean {
  if (handlers.supportsAirPlay) return handlers.supportsAirPlay();
  return typeof HTMLMediaElement !== 'undefined' && 'webkitShowPlaybackTargetPicker' in HTMLMediaElement.prototype;
}

export function triggerAirPlayPicker(): void {
  handlers.triggerAirPlayPicker?.();
}

export function getCurrentAudioTime(): number | null {
  return handlers.getCurrentAudioTime ? handlers.getCurrentAudioTime() : null;
}
