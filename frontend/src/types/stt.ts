export type NavTabId = 'learning' | 'dashboard' | 'live' | 'speech' | 'history' | 'settings' | 'about';

export type CaptureSource = 'browser' | 'microphone' | 'file_upload';

export type PendingAction = 'starting' | 'stopping' | 'uploading' | 'saving' | null;

export interface SttConfig {
  stt_language: string;
  stt_deduplicate_overlaps: boolean;
  local_whisper_model_size: string;
  audio_sample_rate_hz: number;
  audio_chunk_duration_seconds: number;
  audio_chunk_overlap_seconds: number;
}

export interface TranscriptSegment {
  index: number;
  speaker?: number;
  chunk_index?: number;
  text: string;
  raw_text?: string | null;
  is_final: boolean;
  timestamp: string;
  start_seconds?: number | null;
  end_seconds?: number | null;
  latency_ms?: number | null;
}

export interface SessionRecord {
  id: string;
  title: string;
  volatile?: boolean;
  storage_warning?: string;
  stitching_enabled?: boolean | null;
  capture_config?: { rate: number; duration: number; overlap: number };
  status: 'recording' | 'completed' | 'error';
  source: CaptureSource;
  browser_model?: 'groq-large-v3' | 'tiny' | 'large-v3' | 'small' | 'large-v3-turbo' | 'medium';
  language: string;
  detected_language?: string;
  created_at: string;
  ended_at?: string | null;
  duration_seconds: number;
  word_count: number;
  chunk_count: number;
  avg_latency_ms: number;
  error?: string | null;
  segments: TranscriptSegment[];
  transcript: string;
}

export interface ActivityItem {
  id: string;
  title: string;
  timestamp: string;
  kind: 'info' | 'recording' | 'success' | 'error';
}

export interface SystemStatusResponse {
  active_session: SessionRecord | null;
  activities: ActivityItem[];
  config: SttConfig;
}
