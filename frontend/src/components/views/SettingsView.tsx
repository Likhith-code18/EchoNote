import React, { useEffect, useState } from 'react';
import { browserMode, groqMode, largeBrowserModel } from '../../api/browserMode';
import { Save } from 'lucide-react';
import type { SttConfig } from '../../types/stt';

interface SettingsViewProps {
  backendOnline: boolean;
  config: SttConfig;
  isRecording: boolean;
  isBusy: boolean;
  onSave: (
    patch: Partial<{
      stt_language: string;
      stt_deduplicate_overlaps: boolean;
      local_whisper_model_size: string;
      audio_chunk_duration_seconds: number;
      audio_chunk_overlap_seconds: number;
    }>,
  ) => Promise<SttConfig | null>;
}

const fieldLabel = 'mb-2 block text-[13px] font-medium text-[#253f70] dark:text-[#d0e2ff]';
const fieldControl = [
  'w-full min-w-0 rounded-xl border border-[#d8e5fc] bg-[#f6f9ff] px-3.5 py-2.5 text-base text-[#142955] transition-colors sm:text-sm',
  'hover:enabled:border-blue-300 focus:border-[#185aec] focus:bg-white focus:ring-3 focus:ring-blue-100 disabled:opacity-65',
  'dark:border-[#395681] dark:bg-[#122747] dark:text-[#edf5ff] dark:placeholder:text-[#99b1d7]',
  'dark:hover:enabled:border-blue-400 dark:focus:border-blue-400 dark:focus:bg-[#142e54] dark:focus:ring-blue-400/25',
].join(' ');

interface TimingFieldProps {
  id: string;
  label: string;
  value: string;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (value: string) => void;
}

function TimingField({ id, label, value, min, max, disabled, onChange }: TimingFieldProps) {
  return (
    <div className="min-w-0">
      <label className={fieldLabel} htmlFor={id}>{label} (seconds)</label>
      <div className="flex items-center gap-3">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={0.25}
          value={value || min}
          disabled={disabled}
          onChange={event => onChange(event.target.value)}
          className="h-10 min-w-0 flex-1 cursor-pointer accent-[#185aec] disabled:cursor-not-allowed dark:accent-[#7aabff]"
        />
        <div className="w-24">
          <input
            aria-label={`Exact ${label.toLowerCase()} in seconds`}
            type="number"
            inputMode="decimal"
            step="any"
            min={min}
            value={value}
            required
            disabled={disabled}
            onChange={event => onChange(event.target.value)}
            className={`${fieldControl} tabular-nums`}
          />
        </div>
      </div>
    </div>
  );
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  backendOnline,
  config,
  isRecording,
  isBusy,
  onSave,
}) => {
  const [language, setLanguage] = useState(config.stt_language);
  const [deduplicate, setDeduplicate] = useState(config.stt_deduplicate_overlaps);
  const [whisperModel, setWhisperModel] = useState(config.local_whisper_model_size);
  const [durationInput, setDurationInput] = useState(String(config.audio_chunk_duration_seconds));
  const [overlapInput, setOverlapInput] = useState(String(config.audio_chunk_overlap_seconds));
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    setLanguage(config.stt_language);
    setDeduplicate(config.stt_deduplicate_overlaps);
    setWhisperModel(config.local_whisper_model_size);
    setDurationInput(String(config.audio_chunk_duration_seconds));
    setOverlapInput(String(config.audio_chunk_overlap_seconds));
  }, [config]);

  const maxDuration = browserMode ? 30 : 60;
  const duration = Number(durationInput);
  const overlap = Number(overlapInput);
  const overlapChanged = overlap !== config.audio_chunk_overlap_seconds;
  const locked = isRecording || isBusy || !backendOnline;
  let timingError = '';
  if (!durationInput || !Number.isFinite(duration) || duration < 0.25 || duration > maxDuration) {
    timingError = `Choose a chunk duration from 0.25 to ${maxDuration} seconds.`;
  } else if (!overlapInput || !Number.isFinite(overlap) || overlap < 0 || (overlapChanged && overlap >= 30)) {
    timingError = 'Choose an overlap of at least 0 and less than 30 seconds.';
  } else if (duration - overlap < 0.25) {
    timingError = 'Leave at least 0.25 seconds between windows.';
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (locked || timingError) return;
    const res = await onSave({
      stt_language: language,
      stt_deduplicate_overlaps: deduplicate,
      local_whisper_model_size: whisperModel,
      audio_chunk_duration_seconds: duration,
      // Startup settings may contain larger overlaps than the update API accepts.
      ...(overlapChanged && { audio_chunk_overlap_seconds: overlap }),
    });
    if (res) {
      setSavedMessage('Settings saved for new transcripts.');
      window.setTimeout(() => setSavedMessage(null), 2500);
    }
  };

  return (
    <div className="@container flex flex-col gap-6 text-[#142955] dark:text-[#edf5ff]">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">
          Settings
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#506489] dark:text-[#b1c6e8]">
          Choose the language and adjust how EchoNote processes each recording.
        </p>
      </div>

      <div className="max-w-4xl">
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="@container/form min-w-0 space-y-5 rounded-3xl border border-[#d8e5fc] bg-white/90 p-5 shadow-[0_10px_34px_#1e56be0a] backdrop-blur-sm sm:p-6 dark:border-[#294269] dark:bg-[#0e1e3b]/95"
        >
          <div className="grid grid-cols-1 gap-4 @lg/form:grid-cols-2">
            <div>
              <label htmlFor="language" className={fieldLabel}>
                Language Code (empty = auto)
              </label>
              <input
                type="text"
                id="language"
                value={language}
                disabled={locked}
                onChange={(e) => setLanguage(e.target.value)}
                placeholder="en, hi, en-IN..."
                className={fieldControl}
              />
            </div>
            <div>
              <label htmlFor="whisperModel" className={fieldLabel}>
                {groqMode ? "Transcription engine" : "Whisper Model Size"}
              </label>
              <select
                id="whisperModel"
                value={groqMode ? "large-v3" : whisperModel}
                disabled={locked || browserMode}
                onChange={(e) => setWhisperModel(e.target.value)}
                className={fieldControl}
              >
                {!['tiny', 'base', 'small', 'medium', 'large-v3'].includes(whisperModel) && (
                  <option value={whisperModel}>{whisperModel}</option>
                )}
                <option value="tiny">tiny</option>
                <option value="base">base</option>
                <option value="small">small</option>
                <option value="medium">medium</option>
                <option value="large-v3">{groqMode ? "EchoNote" : "large-v3"}</option>
              </select>
              <p className="mt-2 text-xs text-slate-600 dark:text-blue-200">{groqMode ? null : browserMode ? (largeBrowserModel
                ? 'Change between Quick Transcribe and High Accuracy in the transcription workspace.'
                : 'This build uses Whisper Small on your device.') : 'Applies when Whisper is active.'}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 border-t border-blue-100/80 pt-5 @lg/form:grid-cols-2 dark:border-[#294269]">
            <TimingField
              id="chunkDuration"
              label="Chunk Duration"
              min={0.25}
              max={maxDuration}
              value={durationInput}
              disabled={locked}
              onChange={setDurationInput}
            />
            <TimingField
              id="chunkOverlap"
              label="Chunk Overlap"
              min={0}
              max={29.75}
              value={overlapInput}
              disabled={locked}
              onChange={setOverlapInput}
            />
          </div>

          {timingError && (
            <p role="alert" className="text-sm font-medium text-red-700 dark:text-rose-200">
              {timingError}
            </p>
          )}

          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#d8e5fc] bg-[#f6f9ff] p-4 text-sm has-disabled:cursor-not-allowed dark:border-[#294269] dark:bg-[#122747]">
            <input
              type="checkbox"
              checked={deduplicate}
              disabled={locked}
              onChange={(e) => setDeduplicate(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 cursor-[inherit] accent-[#185aec] dark:accent-[#7aabff]"
            />
            <span>
              <span className="block font-semibold">
                Overlap Transcript Stitching
              </span>
              <span className="mt-1 block text-[13px] leading-relaxed text-[#506489] dark:text-[#b1c6e8]">
                This heuristic trims matching words at chunk boundaries. It can remove deliberate repeats
                or miss duplicates when wording differs or words lack spaces. Turn off to keep repetitions.
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            {savedMessage ? (
              <span role="status" className="text-xs font-semibold text-[#185aec] dark:text-[#95c3ff]">
                {savedMessage}
              </span>
            ) : (
              <span className="min-w-44 flex-1 text-xs leading-relaxed text-[#506489] dark:text-[#b1c6e8]">
                {!backendOnline
                  ? 'Reconnect to edit settings.'
                  : isRecording
                  ? 'Stop the active session before modifying configuration.'
                  : 'Changes apply immediately to new sessions and file uploads.'}
              </span>
            )}

            <button
              type="submit"
              disabled={locked || !!timingError}
              className="inline-flex items-center gap-2 rounded-full bg-[#185aec] px-5 py-3 text-sm font-semibold text-white shadow-[0_4px_14px_#185aec30] enabled:hover:bg-[#1349cd] enabled:hover:shadow-[0_5px_20px_#185aec44] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#8bb8ff] dark:text-[#071932] dark:enabled:hover:bg-[#adceff]"
            >
              <Save className="h-4 w-4" />
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
