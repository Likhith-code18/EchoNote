import React from 'react';
import { Mic } from 'lucide-react';

interface LiveOrbProps {
  isRecording: boolean;
  audioLevel: number;
  hasBrowserMeter: boolean;
  backendOnline: boolean;
}

export const LiveOrb: React.FC<LiveOrbProps> = ({
  isRecording,
  audioLevel,
  hasBrowserMeter,
  backendOnline,
}) => {
  const level = Math.max(0, Math.min(1, audioLevel));
  const scale = isRecording && hasBrowserMeter ? 1 + level * 0.28 : 1;

  return (
    <div
      className={`voice-orb-wrap ${isRecording ? 'is-recording' : ''} ${backendOnline ? '' : 'is-offline'}`}
      aria-hidden="true"
    >
      <div className="voice-orb-ring voice-orb-ring-outer" />
      <div className="voice-orb-ring voice-orb-ring-inner" />
      <div
        className="voice-orb-core"
        style={{ transform: `scale(${scale.toFixed(3)})` }}
      >
        <Mic className="h-7 w-7 text-white" strokeWidth={1.9} />
      </div>
    </div>
  );
};

interface WaveformBarsProps {
  audioLevel: number;
  active: boolean;
  hasBrowserMeter: boolean;
  barCount?: number;
}

const BAR_WEIGHTS = [0.45, 0.72, 1, 0.85, 0.62, 0.94, 0.56, 0.8, 0.48, 0.7];

export const WaveformBars: React.FC<WaveformBarsProps> = ({
  audioLevel,
  active,
  hasBrowserMeter,
  barCount = 9,
}) => {
  const level = Math.max(0, Math.min(1, audioLevel));
  const bars = BAR_WEIGHTS.slice(0, barCount);

  return (
    <div
      className={`waveform-bars ${active ? 'is-active' : ''} ${hasBrowserMeter ? 'is-metered' : 'is-indeterminate'}`}
      aria-hidden="true"
    >
      {bars.map((weight, idx) => {
        const heightPct = hasBrowserMeter
          ? Math.round(Math.max(18, Math.min(100, 18 + level * weight * 115)))
          : Math.round(28 + weight * 42);
        return (
          <span
            key={idx}
            className="waveform-bar"
            style={{
              height: hasBrowserMeter ? `${heightPct}%` : undefined,
              animationDelay: `${idx * 0.08}s`,
            }}
          />
        );
      })}
    </div>
  );
};
