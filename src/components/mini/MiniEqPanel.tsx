import type { EqualizerPreset } from '../../types';

export const EQ_PRESET_LIST: { id: EqualizerPreset; label: string }[] = [
  { id: 'flat', label: 'Плоский' },
  { id: 'bass_boost', label: 'Бас ++' },
  { id: 'vocal_boost', label: 'Вокал' },
  { id: 'rock', label: 'Рок' },
  { id: 'electronic', label: 'Электро' },
  { id: 'chill', label: 'Релакс' },
  { id: 'acoustic', label: 'Акустика' },
];
