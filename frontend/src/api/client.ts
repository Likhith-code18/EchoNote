import type {
  SessionRecord,
  SttConfig,
  SystemStatusResponse,
} from '../types/stt';

import { browserMode, localApi, localExport } from './browserMode';

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.method) headers.set('X-EchoNote', '1');
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { detail?: string };
      if (data.detail) {
        message = typeof data.detail === 'string' ? data.detail : 'Invalid request. Check the input and settings.';
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/transcripts`;
}

export function getExportUrl(session: SessionRecord, format: 'txt' | 'md' | 'json' | 'srt' | 'vtt'): string {
  if (browserMode) return localExport(session, format);
  const sessionId = session.id;
  return `/api/sessions/${encodeURIComponent(sessionId)}/export?format=${format}`;
}

export async function fetchStatus(): Promise<SystemStatusResponse> {
  if (browserMode) return localApi.status();
  return requestJson<SystemStatusResponse>('/api/status');
}

export async function updateConfig(
  patch: Partial<{
    stt_language: string;
    stt_deduplicate_overlaps: boolean;
    local_whisper_model_size: string;
    audio_chunk_duration_seconds: number;
    audio_chunk_overlap_seconds: number;
  }>,
): Promise<SttConfig> {
  if (browserMode) return localApi.update(patch);
  return requestJson<SttConfig>('/api/config', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export async function startSession(
  title: string,
): Promise<SessionRecord> {
  if (browserMode) return localApi.start(title);
  return requestJson<SessionRecord>('/api/session/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, source: 'browser' }),
  });
}

export async function stopSession(id: string, count = 0, incomplete = false): Promise<SessionRecord> {
  if (browserMode) return localApi.stop(id, count, incomplete);
  const query = new URLSearchParams({ session_id: id, chunk_count: String(count), incomplete: String(incomplete) });
  return requestJson<SessionRecord>(`/api/session/stop?${query}`, {
    keepalive: incomplete,
    method: 'POST',
  });
}

export async function uploadAudioChunk(
  id: string,
  wavBlob: Blob,
  chunkIndex: number,
): Promise<{
  text: string;
  raw_text: string;
  latency_ms: number;
  skipped: boolean;
  session: SessionRecord | null;
}> {
  const form = new FormData();
  if (browserMode) return localApi.chunk(id, wavBlob, chunkIndex);
  form.append('file', wavBlob, `chunk_${chunkIndex}.wav`);
  form.append('session_id', id);
  form.append('chunk_index', String(chunkIndex));
  return requestJson('/api/transcribe/chunk', {
    method: 'POST',
    body: form,
  });
}

export async function uploadWavFile(
  file: File,
  title?: string,
): Promise<SessionRecord> {
  if (file.size > 25 * 1024 ** 2) throw new Error('Choose a WAV file up to 25 MiB.');
  if (browserMode) return localApi.file(file, title);
  const form = new FormData();
  form.append('file', file);
  if (title) {
    form.append('title', title);
  }
  return requestJson<SessionRecord>('/api/transcribe/file', {
    method: 'POST',
    body: form,
  });
}

export async function transcribeSample(): Promise<SessionRecord> {
  const response = await fetch('/echonote-sample.wav');
  if (!response.ok) throw new Error('Could not load the sample audio. Try again.');
  const audio = await response.blob();
  return localApi.file(new File([audio], 'echonote-sample.wav', { type: 'audio/wav' }), 'EchoNote sample', 'en');
}

export async function fetchSessions(): Promise<SessionRecord[]> {
  if (browserMode) return localApi.sessions();
  const res = await requestJson<{ sessions: SessionRecord[] }>('/api/sessions');
  return res.sessions;
}

export async function deleteSession(sessionId: string): Promise<void> {
  if (browserMode) return localApi.delete(sessionId);
  await requestJson(`/api/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}
