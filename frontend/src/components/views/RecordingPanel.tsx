import { useEffect, useRef, useState } from 'react';
import { AudioLines, ChevronDown, Globe2, LoaderCircle, Mic, PenLine, Square, Upload } from 'lucide-react';
import { groqMode, largeBrowserModel } from '../../api/browserMode';
import { WaveformBars } from '../common/LiveVisualizer';
import type { PendingAction, SessionRecord, SttConfig } from '../../types/stt';

interface RecordingPanelProps {
  activeSession: SessionRecord | null;
  hasTranscript: boolean;
  focusTitle: boolean;
  backendOnline: boolean;
  config: SttConfig;
  audioLevel: number;
  pending: PendingAction;
  hasBrowserMeter: boolean;
  onStart: (title: string, deviceId?: string) => Promise<void>;
  onStop: () => Promise<void>;
  onUploadWav: (file: File, title?: string) => Promise<SessionRecord | null>;
  onModelChange: (model: string) => Promise<SttConfig | null>;
  onLanguageChange: (language: string) => Promise<SttConfig | null>;
}

const languages: Record<string, string> = {
  '': 'Auto-detect',
  en: 'English',
  hi: 'Hindi',
  kn: 'Kannada',
  te: 'Telugu',
  ta: 'Tamil',
  ml: 'Malayalam',
  bn: 'Bengali',
  gu: 'Gujarati',
  mr: 'Marathi',
  pa: 'Punjabi',
  od: 'Odia',
};

export function RecordingPanel({
  activeSession, hasTranscript, focusTitle, backendOnline, config,
  audioLevel, pending, hasBrowserMeter, onStart, onStop, onUploadWav, onModelChange, onLanguageChange,
}: RecordingPanelProps) {
  const [title, setTitle] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const download = () => setDownloading(true);
    const ready = () => setDownloading(false);
    window.addEventListener('echonote-model-download', download);
    window.addEventListener('echonote-model-ready', ready);
    return () => {
      window.removeEventListener('echonote-model-download', download);
      window.removeEventListener('echonote-model-ready', ready);
    };
  }, []);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [selectedMic, setSelectedMic] = useState('');

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let closed = false;
    const refresh = async () => {
      try {
        const devices = await media.enumerateDevices();
        if (closed) return;
        // Until permission is granted browsers can hide labels and device IDs.
        const inputs = devices.filter(input => input.kind === 'audioinput' && input.label &&
          input.deviceId && input.deviceId !== 'default' && input.deviceId !== 'communications');
        setMicrophones(inputs);
        setSelectedMic(previous => inputs.some(input => input.deviceId === previous) ? previous : '');
      } catch {
        if (!closed) {
          setMicrophones([]);
          setSelectedMic('');
        }
      }
    };
    void refresh();
    media.addEventListener?.('devicechange', refresh);
    return () => {
      closed = true;
      media.removeEventListener?.('devicechange', refresh);
    };
  }, [hasBrowserMeter]);
  const filePicker = useRef<HTMLInputElement>(null);
  const isBusy = pending !== null;
  const pendingLabel = {
    starting: 'Starting…',
    uploading: downloading ? 'Downloading model…' : 'Transcribing…',
    saving: 'Saving…',
    stopping: 'Finishing…',
  };
  const locked = !!activeSession || isBusy || !backendOnline;
  const micName = microphones.find(device => device.deviceId === selectedMic)?.label ?? 'Default mic';
  const language = config.stt_language;

  return (
    <div className={hasTranscript ? 'panel-wrap docked' : 'panel-wrap'}>
      <div className="recording-panel">
        <div className="panel-title">
          <label htmlFor="session-title"><PenLine size={18} /><span className="sr-only">Session title</span></label>
          <input
            id="session-title"
            type="text"
            value={activeSession?.title ?? title}
            autoFocus={focusTitle && !hasTranscript}
            disabled={!!activeSession || isBusy}
            onChange={event => setTitle(event.target.value)}
            placeholder="Name your transcript"
          />
          <label className="panel-select language-select">
            <Globe2 size={16} />
            <span>{languages[language] ?? language.toUpperCase()}</span>
            <ChevronDown size={15} />
            <select
              aria-label="Transcription language"
              value={language}
              disabled={locked}
              onChange={event => void onLanguageChange(event.target.value)}
            >
              {languages[language] === undefined && <option value={language}>{language.toUpperCase()}</option>}
              {Object.entries(languages).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
        </div>

        {largeBrowserModel && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 text-sm text-slate-700 dark:text-blue-100">
            <label className="flex flex-wrap items-center gap-2">
              <span className="font-medium">Transcription mode</span>
              <select
                className="rounded-xl border border-blue-200 bg-white/80 px-3 py-1.5 text-sm dark:border-blue-800 dark:bg-[#102340]"
                value={config.local_whisper_model_size === 'medium' ? 'medium' : 'small'}
                disabled={locked}
                aria-describedby="transcription-mode-help"
                onChange={event => void onModelChange(event.target.value)}
              >
                <option value="small">Quick Transcribe</option>
                <option value="medium">High Accuracy</option>
              </select>
            </label>
            <span id="transcription-mode-help" className="text-xs text-slate-600 dark:text-blue-200">
              {config.local_whisper_model_size === 'medium'
                ? 'Whisper Medium · About 680 MB on first use.'
                : 'Whisper Small · About 250 MB on first use.'}
            </span>
          </div>
        )}

        {groqMode && (
          <p className="px-3 text-xs text-slate-600 dark:text-blue-200">
            Audio is processed on a server.
          </p>
        )}
        <div className="panel-actions">
          <div className="input-tools">
            <input
              type="file"
              hidden
              ref={filePicker}
              accept={groqMode ? '.wav,.mp4,.webm,audio/wav,video/mp4,video/webm' : '.wav,audio/wav'}
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void onUploadWav(file, title.trim() || file.name);
              }}
            />
            <button
              type="button"
              className="upload-button"
              title={groqMode ? 'Upload WAV, MP4 or WebM up to 25 MiB' : 'Upload a WAV file up to 25 MiB'}
              disabled={locked}
              onClick={() => filePicker.current?.click()}
            >
              <Upload size={17} /> {groqMode ? 'Upload file' : 'Upload WAV'}
            </button>
            <label className="panel-select source-select" title={microphones.length ? micName : 'Your browser will use the default microphone. Allow microphone access to see available inputs.'}>
              <AudioLines size={18} />
              <span className="max-w-[12ch] truncate">{micName}</span>
              {microphones.length > 0 && <ChevronDown size={15} />}
              <select
                aria-label="Capture input source"
                value={selectedMic}
                disabled={locked || microphones.length === 0}
                onChange={event => setSelectedMic(event.target.value)}
              >
                <option value="">Default mic</option>
                {microphones.map(device => (
                  <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                ))}
              </select>
            </label>
          </div>

          {activeSession ? (
            <button type="button" className="record-button stop" disabled={isBusy} onClick={() => void onStop()}>
              {hasBrowserMeter && <WaveformBars audioLevel={audioLevel} active hasBrowserMeter barCount={5} />}
              <Square size={14} fill="currentColor" /> {pending ? pendingLabel[pending] : 'Stop Session'}
            </button>
          ) : (
            <button
              type="button"
              className="record-button"
              disabled={locked}
              onClick={() => void onStart(title.trim() || 'Live Meeting', selectedMic)}
            >
              {isBusy ? <LoaderCircle className="animate-spin" size={19} /> : <Mic size={19} />}
              {pending ? pendingLabel[pending] : 'Start Recording'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
