import type { SessionRecord, TranscriptSegment } from '../types/stt';

type TimedSegment = TranscriptSegment & { start_seconds: number; end_seconds: number };

export function hasTiming(segment: TranscriptSegment): segment is TimedSegment {
  const { start_seconds: start, end_seconds: end } = segment;
  return typeof start === 'number' && typeof end === 'number' &&
    Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start;
}

const textFormats = ['txt', 'md', 'json'] as const;
const allFormats = [...textFormats, 'srt', 'vtt'] as const;

export function exportFormats(session: SessionRecord) {
  const spoken = session.segments.filter(segment => segment.text?.trim());
  return spoken.length && spoken.every(hasTiming) ? allFormats : textFormats;
}
