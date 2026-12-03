import { Radio, Zap, Sun, Coffee, CloudRain, Car, Headphones, Flame, Sliders, ExternalLink } from 'lucide-react';
import { EQ_PRESET_LIST } from './MiniEqPanel';

interface MiniWavePanelProps {
  meta: {
    waveMode: boolean;
    waveStationId: string;
    waveModeId?: string;
    eqPreset?: string;
  };
  sendAction: (action: string, payload?: unknown) => void;
}

const CHAR_CHIPS = [
  { id: 'favorite', label: 'Любимое' },
  { id: 'discover', label: 'Незнакомое' },
  { id: 'popular', label: 'Популярное' },
];

const MOOD_CHIPS = [
  { id: 'active', label: 'Бодрое', type: 'mood' as const, icon: Zap, color: '#FF6B35' },
  { id: 'fun', label: 'Радостное', type: 'mood' as const, icon: Sun, color: '#F59E0B' },
  { id: 'calm', label: 'Спокойное', type: 'mood' as const, icon: Coffee, color: '#06B6D4' },
  { id: 'sad', label: 'Грустное', type: 'mood' as const, icon: CloudRain, color: '#8B5CF6' },
  { id: 'driving', label: 'Драйв', type: 'activity' as const, icon: Car, color: '#EC4899' },
  { id: 'work-background', label: 'Фокус', type: 'activity' as const, icon: Headphones, color: '#10B981' },
  { id: 'workout', label: 'Спорт', type: 'activity' as const, icon: Flame, color: '#EF4444' },
];

export function MiniWavePanel({ meta, sendAction }: MiniWavePanelProps) {
  const modeId = meta.waveModeId ?? '';

  return (
    <div className="mp-drawer">
      <div className="mp-drawer-scroll mp-nodrag" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Quick Start My Wave */}
        <button
          type="button"
          className={`mp-glass-chip ${meta.waveMode && (!modeId || modeId === 'user:onyourwave') ? 'active' : ''}`}
          style={{ width: '100%', justifyContent: 'center', padding: '8px 12px', fontSize: 12 }}
          onClick={() => sendAction('start_wave')}
        >
          <Radio size={14} />
          <span>Запустить Мою волну</span>
        </button>

        {/* Character */}
        <div>
          <div className="mp-section-label">Характер волны</div>
          <div className="mp-chip-grid">
            {CHAR_CHIPS.map((item) => {
              const isCur = meta.waveMode && modeId.includes(`character:${item.id}`);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`mp-glass-chip ${isCur ? 'active' : ''}`}
                  onClick={() => sendAction('start_custom_wave', { character: item.id })}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Mood & Activity */}
        <div>
          <div className="mp-section-label">Настроение и занятие</div>
          <div className="mp-chip-grid">
            {MOOD_CHIPS.map((item) => {
              const Icon = item.icon;
              const isCur =
                meta.waveMode &&
                (item.type === 'activity'
                  ? modeId === `activity:${item.id}`
                  : modeId.includes(`mood:${item.id}`));

              return (
                <button
                  key={item.id}
                  type="button"
                  className={`mp-glass-chip ${isCur ? 'active' : ''}`}
                  style={
                    isCur
                      ? {
                          background: `${item.color}28`,
                          borderColor: `${item.color}88`,
                          color: '#ffffff',
                        }
                      : undefined
                  }
                  onClick={() =>
                    sendAction(
                      'start_custom_wave',
                      item.type === 'activity' ? { activity: item.id } : { mood: item.id },
                    )
                  }
                >
                  <Icon size={12} style={{ color: item.color }} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Equalizer Presets */}
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <div className="mp-section-label" style={{ marginBottom: 0, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Sliders size={11} />
              <span>Эквалайзер</span>
            </div>
            <button
              type="button"
              className="mp-glass-chip"
              style={{ padding: '3px 8px', fontSize: 10 }}
              onClick={() => sendAction('open_eq_full')}
            >
              <span>10-полосный</span>
              <ExternalLink size={10} />
            </button>
          </div>
          <div className="mp-chip-grid">
            {EQ_PRESET_LIST.map((preset) => {
              const isActive = (meta.eqPreset || 'flat') === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`mp-glass-chip ${isActive ? 'active' : ''}`}
                  onClick={() => sendAction('set_eq_preset', preset.id)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
