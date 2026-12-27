import { subtitleText } from '../utils/transcript';
import type { ActivityItem, SessionRecord, SttConfig } from '../types/stt';
import {audioKey,keepAudio,saveValue} from '../utils/learningStore';
import { speakerFor } from '../utils/workspace';
import { encodeWav } from '../utils/wavRecorder';

export const groqMode = import.meta.env.MODE === 'groq';

export const largeBrowserModel = import.meta.env.MODE === 'pages-large';
export const browserMode = import.meta.env.MODE === 'pages' || largeBrowserModel || groqMode;
type BrowserModel = 'small' | 'medium';

export function modelLabel(model: NonNullable<SessionRecord['browser_model']>) {
  if (model === 'groq-large-v3') return 'Transcription';
  return model === 'medium' || model === 'large-v3' || model === 'large-v3-turbo' ? 'High Accuracy' : 'Quick Transcribe';
}

function supportedModel(model: unknown): BrowserModel {
  return largeBrowserModel && (model === 'medium' || model === 'large-v3' || model === 'large-v3-turbo') ? 'medium' : 'small';
}
type Format = 'txt' | 'md' | 'json' | 'srt' | 'vtt';

const historyKey = 'echonote-browser-history';
const settingsKey = 'echonote-browser-settings';

function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}

const savedSettings = browserMode
  ? read<Partial<SttConfig> & { browserModel?: BrowserModel }>(settingsKey, {})
  : {};
function validCaptureTiming(duration: unknown, overlap: unknown) {
  return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0.25 && duration <= 30
    && typeof overlap === 'number' && Number.isFinite(overlap) && overlap >= 0 && duration - overlap >= 0.25;
}

const savedTimingIsValid = validCaptureTiming(
  savedSettings.audio_chunk_duration_seconds, savedSettings.audio_chunk_overlap_seconds,
);
let config: SttConfig = {
  stt_language: typeof savedSettings.stt_language === 'string' ? savedSettings.stt_language : '',
  stt_deduplicate_overlaps: savedSettings.stt_deduplicate_overlaps !== false,
  audio_sample_rate_hz: 16000,
  audio_chunk_duration_seconds: savedTimingIsValid ? savedSettings.audio_chunk_duration_seconds! : 8,
  audio_chunk_overlap_seconds: savedTimingIsValid ? savedSettings.audio_chunk_overlap_seconds! : 1,
  local_whisper_model_size: supportedModel(savedSettings.browserModel ?? savedSettings.local_whisper_model_size),
};

const activities: ActivityItem[] = [];
const temporary = new Map<string, SessionRecord>();
let active: SessionRecord | null = null;
let expected = 0;
let pendingChunk: SessionRecord | null = null;
let worker: { model: BrowserModel; engine: Worker } | undefined;

function recognize(samples: Float32Array, language: string, model: BrowserModel): Promise<string> {
  if (worker?.model !== model) {
    worker?.engine.terminate();
    const path = '/engine/whisper-medium-worker.mjs';
    worker = { model, engine: new Worker(path, { type: 'module' }) };
  }
  const { engine } = worker;
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => fail('Transcription timed out. Try a smaller recording.'), model === 'medium' ? 2_700_000 : 900_000);
    function cleanup() {
      clearTimeout(timer);
      window.dispatchEvent(new Event('echonote-model-ready'));
      engine.removeEventListener('message', receive);
      engine.removeEventListener('error', crash);
    }
    function fail(message: string) {
      cleanup();
      engine.terminate();
      if (worker?.engine === engine) worker = undefined;
      reject(new Error(message));
    }
    function crash() { fail('Could not start browser transcription. Reload and try again.'); }
    function receive(event: MessageEvent<{ id: string; text?: string; error?: string; downloading?: boolean }>) {
      if (event.data.id !== id) return;
      if (event.data.downloading) {
        window.dispatchEvent(new Event('echonote-model-download'));
        return;
      }
      if (event.data.error) { fail(event.data.error); return; }
      cleanup();
      resolve(event.data.text ?? '');
    }
    engine.addEventListener('message', receive);
    engine.addEventListener('error', crash);
    // Keep the decoded samples available for timestamps and speaker estimates.
    const input = samples.slice();
    engine.postMessage({ id, samples: input, language, model }, [input.buffer]);
  });
}

async function recognizeWithGroq(samples: Float32Array, session: SessionRecord) {
  const pcm = Int16Array.from(samples, sample => Math.max(-1, Math.min(1, sample)) * 32767);
  const response = await fetch('/api/transcribe', {
    method: 'POST',
    headers: { 'X-EchoNote-Language': session.language },
    body: encodeWav(pcm, 16000),
    signal: AbortSignal.timeout(35_000),
  });
  if (response.status === 429) throw new Error('The free transcription quota is busy. Try again later.');
  if (!response.ok) throw new Error('Server transcription is temporarily unavailable.');
  const payload: { text: string; language?: string; parts?: {text:string;start:number;end:number}[] } = await response.json();
  if (typeof payload?.text !== 'string') throw new Error('The transcription service returned an invalid response.');
  return payload;
}

async function decode(blob: Blob) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const audio = await context.decodeAudioData(await blob.arrayBuffer());
  const mono = new Float32Array(audio.length);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const data = audio.getChannelData(channel);
    for (let i = 0; i < data.length; i++) mono[i] += data[i] / audio.numberOfChannels;
  }
  return mono;
}

function record(title: string, source: SessionRecord['source'], language = config.stt_language): SessionRecord {
  const rate = 16000;
  return {
    id: crypto.randomUUID(), title, source, status: 'recording', language,
    browser_model: groqMode ? 'groq-large-v3' : supportedModel(config.local_whisper_model_size),
    created_at: new Date().toISOString(), duration_seconds: 0, word_count: 0, chunk_count: 0,
    avg_latency_ms: 0, transcript: '', segments: [], stitching_enabled: config.stt_deduplicate_overlaps,
    capture_config: { rate, duration: config.audio_chunk_duration_seconds, overlap: config.audio_chunk_overlap_seconds },
  };
}

function history() { return read<SessionRecord[]>(historyKey, []); }
function save(session: SessionRecord, error?: string) {
  session.status = error ? 'error' : 'completed';
  session.error = error;
  session.ended_at = new Date().toISOString();
  try { localStorage.setItem(historyKey, JSON.stringify([session, ...history()])); }
  catch {
    session.volatile = true;
    session.storage_warning = 'Browser storage is full or unavailable. Export before closing this tab.';
    temporary.set(session.id, session);
  }
  activities.unshift({ id: session.id, title: 'Saved transcript', timestamp: session.ended_at, kind: 'success' });
  return session;
}

const tokens = (text: string) => text.trim().split(/\s+/u).filter(Boolean);
const normalized = (word: string) => word.normalize('NFC').toLowerCase().replace(/[\p{P}\p{S}]/gu, '');
async function add(session: SessionRecord, audio: Float32Array, index: number, checkActive?: () => void) {
  const settings = session.capture_config!;
  const start = index * (settings.duration - settings.overlap);
  const end = start + audio.length / settings.rate;
  const before = performance.now();
  let peak = 0;
  for (const sample of audio) peak = Math.max(peak, Math.abs(sample));
  const result = peak >= 0.001 && groqMode ? await recognizeWithGroq(audio, session) : null;
  const raw = peak < 0.001 ? '' : result?.text ?? await recognize(audio, session.language, supportedModel(session.browser_model));
  checkActive?.();
  const latency = Math.round(performance.now() - before);
  const words = tokens(raw);
  if (words.length && result?.language && !session.detected_language) session.detected_language = result.language;
  const previous = tokens(session.transcript).slice(-12).map(normalized);
  let skip = 0;
  if (settings.overlap > 0 && session.stitching_enabled && session.segments.at(-1)?.chunk_index === index - 1) {
    for (let count = Math.min(previous.length, words.length); count > 0; count--) {
      if (previous.slice(-count).every((word, i) => word && word === normalized(words[i]))) {
        skip = count;
        break;
      }
    }
  }
  const text = words.slice(skip).join(' ');
  session.duration_seconds = Math.max(session.duration_seconds, end);
  if (text) {
    const parts = result?.parts ?? [];
    const timed = parts.length && tokens(parts.map(p=>p.text).join(' ')).join(' ') === words.join(' ')
      && parts.every(p=>p.start>=0 && p.start<audio.length/settings.rate);
    const windows = timed ? parts : [{text:raw,start:0,end:audio.length/settings.rate}];
    let trim = skip;
    for (const part of windows) {
      const partWords = tokens(part.text);
      const kept = partWords.slice(trim).join(' ');
      const original = trim ? part.text : null;
      trim = Math.max(0,trim-partWords.length);
      if (!kept) continue;
      const from = Math.floor(part.start*settings.rate);
      const to = Math.min(audio.length,Math.ceil(part.end*settings.rate));
      session.segments.push({ index:session.segments.length, chunk_index:index, text:kept, raw_text:original,
        speaker:speakerFor(session,audio.subarray(from,to)), is_final:true, timestamp:new Date().toISOString(),
        start_seconds:start+part.start,end_seconds:start+to/settings.rate,latency_ms:latency });
    }
    session.avg_latency_ms = Math.round((session.avg_latency_ms * session.chunk_count + latency) / (session.chunk_count + 1));
    session.chunk_count++;
    session.transcript = [session.transcript, text].filter(Boolean).join(' ');
    session.word_count += words.length - skip;
  }
  return { text, raw_text: raw, latency_ms: latency, skipped: !text, session: structuredClone(session) };
}

export const localApi = {
  status: () => ({ active_session: structuredClone(active), config: { ...config }, activities: activities.slice(0, 30) }),
  sessions: () => [...temporary.values(), ...history()].sort((a, b) => b.created_at.localeCompare(a.created_at)),
  update(patch: Partial<SttConfig>) {
    const next = { ...config, ...patch, audio_sample_rate_hz: 16000 };
    next.local_whisper_model_size = supportedModel(next.local_whisper_model_size);
    if (!validCaptureTiming(next.audio_chunk_duration_seconds, next.audio_chunk_overlap_seconds)) {
      throw new Error('Choose a window up to 30 seconds and a step of at least 0.25 seconds.');
    }
    config = next;
    try { localStorage.setItem(settingsKey, JSON.stringify({ ...next, browserModel: next.local_whisper_model_size })); } catch { /* current tab only */ }
    return config;
  },
  start(title: string) {
    if (active) throw new Error('A recording is already running in this tab.');
    active = record(title, 'browser');
    expected = 0;
    return structuredClone(active);
  },
  async chunk(id: string, blob: Blob, index: number) {
    const session = active;
    if (!session || session.id !== id || index !== expected || pendingChunk === session) {
      throw new Error('Recording session changed.');
    }
    const checkActive = () => {
      if (active !== session) throw new Error('Recording closed.');
    };
    pendingChunk = session;
    try {
      const audio = await decode(blob);
      checkActive();
      const result = await add(session, audio, index, checkActive);
      checkActive();
      expected++;
      return result;
    } finally {
      if (pendingChunk === session) pendingChunk = null;
    }
  },
  stop(id: string, count: number, incomplete: boolean) {
    if (!active || active.id !== id || (!incomplete && (count !== expected || pendingChunk === active))) {
      throw new Error('Recording session changed.');
    }
    const session = active;
    active = null;
    return save(session, incomplete ? 'Recording interrupted. Some audio may be missing.' : undefined);
  },
  async file(file: File, title?: string, language?: string) {
    const session = record(title || file.name, 'file_upload', language);
    const samples = await decode(file).catch(() => {
      throw new Error('Could not read this audio track. Try another browser or upload a WAV file.');
    });
    if(groqMode) session.capture_config={...session.capture_config!,duration:30};
    const { rate, duration, overlap } = session.capture_config!;
    const window = Math.round(rate * duration);
    const step = window - Math.round(rate * overlap);
    let error: string | undefined;
    for (let offset = 0, index = 0; offset < samples.length; offset += step, index++) {
      const end = Math.min(offset + window, samples.length);
      try { await add(session, samples.slice(offset, end), index); }
      catch (cause) {
        if (!session.transcript.trim()) throw cause;
        error = (cause instanceof Error ? cause.message : 'Transcription was interrupted.') +
          ' The completed portion is saved below.';
        break;
      }
      if (end === samples.length) break;
    }
    const result=save(session,error);
    if(keepAudio()) {
      try {await saveValue(audioKey(session.id),file)} catch {/* Transcript stays available. */}
    }
    return result;
  },
  delete(id: string) {
    if (!temporary.delete(id)) {
      localStorage.setItem(historyKey, JSON.stringify(history().filter(item => item.id !== id)));
    }
    try { localStorage.removeItem('echo-labels-'+id); } catch { /* Speaker labels are optional. */ }
  },
};

export function localExport(session: SessionRecord, format: Format) {
  let text = session.transcript + '\n';
  if (format === 'json') text = JSON.stringify(session, null, 2);
  if (format === 'md') text = '# ' + session.title + '\n\n' + text;
  if (format === 'vtt' || format === 'srt') text = subtitleText(session.segments, format);
  return 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
}
