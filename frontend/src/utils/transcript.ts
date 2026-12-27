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

function cueTime(ms: number, separator: string) {
  const clock = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];
  return clock.map(value => String(value).padStart(2, '0')).join(':') + separator + String(ms % 1000).padStart(3, '0');
}

export function subtitleText(segments: TranscriptSegment[], format: 'srt' | 'vtt') {
  const separator = format === 'srt' ? ',' : '.';
  const cues = segments.filter(segment => segment.text?.trim());
  if (!cues.length || !cues.every(hasTiming)) {
    throw new Error('Subtitle export requires timing for each spoken segment.');
  }
  const blocks = cues.sort((a, b) => a.start_seconds - b.start_seconds).map((segment, index) => {
    const start = Math.round(segment.start_seconds * 1000);
    const end = Math.max(start + 1, Math.round(segment.end_seconds * 1000));
    const lines = segment.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n');
    const text = format === 'vtt' ? lines.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') : lines;
    return [String(index + 1), cueTime(start, separator) + ' --> ' + cueTime(end, separator), text].join('\n');
  });
  return (format === 'vtt' ? 'WEBVTT\n\n' : '') + blocks.join('\n\n') + '\n';
}
