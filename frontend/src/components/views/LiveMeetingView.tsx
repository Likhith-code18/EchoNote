import {keepAudio,setKeepAudio} from '../../utils/learningStore';
import {LiveClassroom} from '../common/LiveClassroom';
import { Workspace, Speaker } from '../common/Workspace';
import { AskAI } from '../common/AskAI';
import { groqMode } from '../../api/browserMode';
import { ReadAloud } from '../common/ReadAloud';
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Copy,
  Download,
  FileAudio,
  Search,
  Sparkles,
} from 'lucide-react';
import { getExportUrl } from '../../api/client';
import { modelLabel } from '../../api/browserMode';
import { exportFormats, hasTiming } from '../../utils/transcript';
import { Signal } from '../layout/dashboard/Signal';
import { RecordingPanel } from './RecordingPanel';
import { LiveOrb, WaveformBars } from '../common/LiveVisualizer';
import type {
  CaptureSource,
  PendingAction,
  SessionRecord,
  SttConfig,
} from '../../types/stt';

interface LiveMeetingViewProps {
  onStudy:(id:string)=>void;
  backendOnline: boolean;
  config: SttConfig;
  activeSession: SessionRecord | null;
  openedSession: SessionRecord | null;
  focusTitle: boolean;
  onHideSession: () => void;
  audioLevel: number;
  pending: PendingAction;
  hasBrowserMeter: boolean;
  onStart: (title: string, deviceId?: string) => Promise<void>;
  onReviewDoubts: () => void;
  onStop: () => Promise<void>;
  onUploadWav: (file: File, title?: string) => Promise<SessionRecord | null>;
  onModelChange: (model: string) => Promise<SttConfig | null>;
  onLanguageChange: (language: string) => Promise<SttConfig | null>;
}

function formatOffset(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const minutes = String(Math.floor(ms / 60000)).padStart(2, '0');
  const remainder = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  return `${minutes}:${remainder}.${String(ms % 1000).padStart(3, '0')}`;
}

function sourceLabel(src: CaptureSource): string {
  if (src === 'browser' || src === 'microphone') return 'Microphone';
  return 'File upload';
}

export const LiveMeetingView: React.FC<LiveMeetingViewProps> = ({
  onStudy,
  backendOnline,
  config,
  activeSession,
  openedSession,
  focusTitle,
  onHideSession,
  audioLevel,
  pending,
  hasBrowserMeter,
  onStart,
  onStop,
  onReviewDoubts,
  onUploadWav,
  onModelChange,
  onLanguageChange,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [showRawOverlap, setShowRawOverlap] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showExports, setShowExports] = useState(false);

  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const exportMenu = useRef<HTMLDivElement>(null);
  const exportTrigger = useRef<HTMLButtonElement>(null);

  const captureSource = activeSession?.source ?? 'browser';
  const displayedSession = activeSession ?? openedSession;
  const isRecording = activeSession !== null;
  const formats = displayedSession ? exportFormats(displayedSession) : [];
  const awaitingMic = pending === 'starting' && captureSource === 'browser' && !hasBrowserMeter;
  let recordingNotice = 'Listening for speech…';
  if (captureSource === 'browser' && !hasBrowserMeter) recordingNotice = 'Microphone is inactive in this tab.';
  if (pending === 'starting') recordingNotice = awaitingMic ? 'Waiting for microphone access…' : 'Starting recording…';
  if (pending === 'stopping') recordingNotice = 'Finishing transcription…';
  if (!backendOnline) recordingNotice = 'Connection lost. Trying to reconnect…';

  const segments = displayedSession?.segments ?? [];
  useEffect(() => {
    const clear = () => setSearchQuery('');
    window.addEventListener('echo:jump',clear);
    return () => window.removeEventListener('echo:jump',clear);
  }, []);
  const filteredSegments = searchQuery.trim()
    ? segments.filter((seg) =>
        seg.text.toLowerCase().includes(searchQuery.trim().toLowerCase()),
      )
    : segments;

  useEffect(() => {
    setSearchQuery('');
    setShowRawOverlap(false);
    setShowExports(false);
  }, [displayedSession?.id]);

  useEffect(() => {
    if (!showExports) return;
    const close = (event: PointerEvent) => {
      if (!exportMenu.current?.contains(event.target as Node)) setShowExports(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [showExports]);

  // Gently scroll latest segment into view during active recording
  useEffect(() => {
    if (isRecording && segments.length > 0 && !searchQuery.trim()) {
      transcriptEndRef.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'end' });
    }
  }, [isRecording, segments.length, searchQuery]);

  const handleCopy = async () => {
    if (!displayedSession?.transcript) return;
    try {
      await navigator.clipboard.writeText(displayedSession.transcript);
      setCopyFailed(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopyFailed(true);
    }
  };

  const controls = (
    <RecordingPanel
      activeSession={activeSession}
      hasTranscript={!!displayedSession}
      focusTitle={focusTitle}
      backendOnline={backendOnline}
      config={config}
      audioLevel={audioLevel}
      pending={pending}
      hasBrowserMeter={hasBrowserMeter}
      onStart={onStart}
      onStop={onStop}
      onUploadWav={onUploadWav}
      onModelChange={onModelChange}
      onLanguageChange={onLanguageChange}
    />
  );

  return (
    <div className={displayedSession ? 'session-workspace soft-scroll' : 'welcome soft-scroll'}>
      {/* Screen-reader live region */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {searchQuery.trim()
          ? `${filteredSegments.length} matching segments`
          : isRecording && segments.length > 0
            ? segments[segments.length - 1].text
            : isRecording ? recordingNotice : displayedSession ? 'Recording stopped.' : ''}
      </div>

      {/* Compact Session Header & Toolbar (shown when a session is active or visible) */}
      {displayedSession && (
        <div className="relative z-10 shrink-0 border-b border-[#d8e5fc] dark:border-[#294269] bg-white/60 dark:bg-[#0e1e3b]/95 px-4 py-2.5 backdrop-blur-md md:px-6">
          <div className="mx-auto flex max-w-4xl flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 dark:bg-[#1c3964] text-blue-700 dark:text-blue-300">
                  <FileAudio className="h-4 w-4" />
                </span>
                <h1 className="truncate text-sm font-semibold text-slate-900 dark:text-[#edf5ff] md:text-base">
                  {displayedSession.title}
                </h1>
                <span className="rounded-full bg-slate-100 dark:bg-[#213858] px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:text-[#d4e6ff]">
                  {sourceLabel(displayedSession.source)}{displayedSession.browser_model ? ` · ${modelLabel(displayedSession.browser_model)}` : ''}
                </span>
                <span className="hidden rounded-full bg-white dark:bg-[#142b4d] px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-[#b1c6e8] ring-1 ring-slate-200/80 dark:ring-[#36547c] sm:inline-flex">
                  {displayedSession.language?.toUpperCase() || 'Auto'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-[#b1c6e8]">
                <span className="rounded-lg bg-slate-100/90 dark:bg-[#213858] px-2 py-1 tabular-nums">
                  {displayedSession.word_count} {displayedSession.word_count === 1 ? 'word' : 'words'}
                </span>
                <span className="rounded-lg bg-slate-100/90 dark:bg-[#213858] px-2 py-1 tabular-nums">
                  {segments.length} {segments.length === 1 ? 'segment' : 'segments'}
                </span>
                <span className="hidden rounded-lg bg-slate-100/90 dark:bg-[#213858] px-2 py-1 tabular-nums sm:inline">
                  {displayedSession.avg_latency_ms ? `${displayedSession.avg_latency_ms} ms` : '0 ms'}
                </span>
                <span className="rounded-lg bg-slate-100/90 dark:bg-[#213858] px-2 py-1 tabular-nums">
                  {formatOffset(displayedSession.duration_seconds)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-[#9eb8da]"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Filter transcript"
                    placeholder="Filter transcript..."
                    className="w-40 rounded-lg border border-slate-200/90 dark:border-[#36547c] bg-white/90 dark:bg-[#102443]/95 py-1.5 pl-8 pr-2.5 text-xs text-slate-800 dark:text-[#e4eeff] placeholder:text-slate-400 focus:border-blue-600 focus:outline-none sm:w-52"
                  />
                </div>

                <button
                  type="button"
                  aria-pressed={showRawOverlap}
                  aria-label={showRawOverlap ? 'Hide raw diff' : 'Overlap diff'}
                  onClick={() => setShowRawOverlap((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                    showRawOverlap
                      ? 'border-amber-300 dark:border-amber-400/40 bg-amber-50 dark:bg-[#392d20] text-amber-900 dark:text-amber-100'
                      : 'border-slate-200/90 dark:border-[#36547c] bg-white/90 dark:bg-[#102443]/95 text-slate-700 dark:text-[#d4e6ff] hover:bg-slate-50 dark:hover:bg-[#1e3d66]'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {showRawOverlap ? 'Hide raw diff' : 'Overlap diff'}
                  </span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {!activeSession && <ReadAloud key={displayedSession.id} text={displayedSession.transcript} language={displayedSession.language || displayedSession.detected_language || ''} />}
                <button
                  type="button"
                  disabled={!displayedSession.transcript}
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-[#36547c] bg-white/90 dark:bg-[#102443]/95 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-[#d4e6ff] hover:bg-slate-50 dark:hover:bg-[#1e3d66] disabled:opacity-40"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-blue-700 dark:text-blue-300" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copyFailed ? 'Copy failed' : copied ? 'Copied' : 'Copy'}
                </button>

                <div
                  className="relative"
                  ref={exportMenu}
                  onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setShowExports(false);
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      setShowExports(false);
                      exportTrigger.current?.focus();
                    }
                  }}
                >
                  <button
                    ref={exportTrigger}
                    type="button"
                    aria-expanded={showExports}
                    onClick={() => setShowExports((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-[#36547c] bg-white/90 dark:bg-[#102443]/95 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-[#d4e6ff] hover:bg-slate-50 dark:hover:bg-[#1e3d66]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export
                  </button>

                  <AnimatePresence>
                    {showExports && displayedSession.id && (
                      <motion.div
                        initial={{ opacity: 0, y: 6, scale: 0.97 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.97 }}
                        transition={{ duration: 0.16 }}
                        className="absolute right-0 top-full z-30 mt-1.5 flex min-w-[140px] flex-col rounded-xl border border-slate-200 dark:border-[#36547c] bg-white dark:bg-[#142b4d] p-1.5 shadow-lg"
                      >
                        {formats.map((fmt) => (
                          <a
                            key={fmt}
                            href={getExportUrl(displayedSession, fmt)}
                            download={displayedSession.title + '.' + fmt}
                            onClick={() => setShowExports(false)}
                            className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold uppercase text-slate-700 dark:text-[#d4e6ff] hover:bg-blue-50 dark:hover:bg-[#1e3d66] hover:text-blue-800 dark:hover:text-blue-100"
                          >
                            <span>{fmt}</span>
                            <Download className="h-3 w-3 opacity-70" />
                          </a>
                        ))}
                        {formats.length === 3 && (
                          <p className="max-w-36 px-2.5 py-1.5 text-xs text-slate-600 dark:text-blue-200">
                            Subtitle export requires timed speech.
                          </p>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {!isRecording && (
                  <button
                    type="button"
                    onClick={onHideSession}
                    className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-[#b1c6e8] hover:bg-slate-100 dark:hover:bg-[#1e3d66] hover:text-slate-900 dark:hover:text-white"
                  >
                    Clear view
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {groqMode && !isRecording && <label className="replay-setting">
        <input type="checkbox" defaultChecked={keepAudio()}
          onChange={e=>{if(!setKeepAudio(e.target.checked))e.target.checked=false}}/>
        Keep original audio in this browser for replay
      </label>}
      {displayedSession ? (
        <div className="transcript-stream soft-scroll px-4 md:px-6">
          <div className="mx-auto flex min-h-full max-w-4xl flex-col py-6 md:py-8">
            {groqMode && <LiveClassroom key={'classroom:'+displayedSession.id} session={displayedSession} onReview={onReviewDoubts} />}
            {groqMode && <Workspace key={'tools:'+displayedSession.id} session={displayedSession} onStudy={onStudy} />}
            {/* Storage / Error Alerts */}
            {displayedSession?.volatile && (
              <p
                role="alert"
                className="mb-4 rounded-2xl border border-amber-200 dark:border-amber-400/30 bg-amber-50/90 dark:bg-[#392d20] px-4 py-3 text-sm text-amber-900 dark:text-amber-100"
              >
                {displayedSession.storage_warning ??
                  'In memory only. Export before server shutdown.'}
              </p>
            )}
            {displayedSession?.error && (
              <p
                role="alert"
                className="mb-4 rounded-2xl border border-red-200 dark:border-red-300/30 bg-red-50/95 dark:bg-[#3b1d32] px-4 py-3 text-sm text-red-800 dark:text-red-100"
              >
                {displayedSession.error}
              </p>
            )}

            {/* Active Listening Strip */}
            <AnimatePresence>
              {isRecording && (
                <motion.div
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.22 }}
                  className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200/80 dark:border-rose-300/30 bg-white/85 dark:bg-[#241d39] px-4 py-3 shadow-sm backdrop-blur-md"
                >
                  <div className="flex items-center gap-3">
                    <span className="status-dot status-dot-pulse text-rose-600 dark:text-rose-300" />
                    <span className="text-sm font-semibold text-rose-800 dark:text-rose-200">
                      {recordingNotice}
                    </span>
                    <span className="hidden text-xs text-slate-600 dark:text-[#b1c6e8] sm:inline">
                      {sourceLabel(captureSource)} · Overlap stitching{' '}
                      {displayedSession?.stitching_enabled == null
                        ? 'unknown'
                        : displayedSession.stitching_enabled
                          ? 'on'
                          : 'off'}
                    </span>
                  </div>

                  <div
                    role={hasBrowserMeter ? 'meter' : undefined}
                    aria-label={hasBrowserMeter ? 'Input audio level' : undefined}
                    aria-valuenow={hasBrowserMeter ? Math.round(audioLevel * 100) : undefined}
                    aria-valuemin={hasBrowserMeter ? 0 : undefined}
                    aria-valuemax={hasBrowserMeter ? 100 : undefined}
                    className="flex items-center gap-2.5"
                  >
                    {hasBrowserMeter && <WaveformBars audioLevel={audioLevel} active hasBrowserMeter barCount={9} />}
                    {hasBrowserMeter && (
                      <span className="w-8 text-right font-mono text-[11px] font-medium text-slate-600 dark:text-[#b1c6e8] tabular-nums">
                        {Math.round(audioLevel * 100)}%
                      </span>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {filteredSegments.length === 0 ? (
              /* Empty state inside active or loaded session */
              <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-dashed border-slate-300/80 dark:border-[#45638b] bg-white/55 dark:bg-[#102442]/70 px-6 py-16 text-center backdrop-blur-xs">
                <LiveOrb
                  isRecording={isRecording}
                  audioLevel={audioLevel}
                  hasBrowserMeter={hasBrowserMeter}
                  backendOnline={backendOnline}
                />
                <p className="mt-5 text-base font-medium text-slate-800 dark:text-[#e4eeff]">
                  {searchQuery.trim()
                    ? 'No matching segments.'
                    : isRecording
                      ? 'Your transcript will appear here.'
                      : 'No speech detected in this session.'}
                </p>
                <p className="mt-1.5 max-w-md text-xs text-slate-600 dark:text-[#b1c6e8]">
                  {searchQuery.trim()
                    ? 'Try another phrase or clear the filter box above.'
                    : isRecording
                      ? awaitingMic ? 'Allow microphone access in the browser to start.' : 'Speech appears as each audio window finishes.'
                      : 'Try recording again or uploading another WAV file.'}
                </p>
              </div>
            ) : (
              /* Conversation-like Real Transcript Stream */
              <div className="flex flex-col gap-3.5 pb-4">
                {segments.length > 0 && (
                  <p className="text-center text-xs text-slate-500 dark:text-[#a8bfdf]">
                    Overlap stitching{' '}
                    {displayedSession?.stitching_enabled == null
                      ? 'unknown'
                      : displayedSession.stitching_enabled
                        ? 'enabled'
                        : 'off'}{' '}
                    · Caption times estimate overlapping audio windows; individual words are untimed.
                  </p>
                )}

                <AnimatePresence initial={false}>
                  {filteredSegments.map((seg) => (
                    <motion.article
                      key={`${seg.index}-${seg.timestamp}`} id={'speech-part-' + seg.index} tabIndex={-1}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                      className="group rounded-2xl border border-[#d8e5fc] dark:border-[#294269] bg-white/90 dark:bg-[#102443]/95 px-5 py-4 shadow-[0_2px_12px_rgba(25,70,158,0.03)] backdrop-blur-xs transition hover:border-blue-200/90 dark:hover:border-blue-400/60 hover:shadow-[0_6px_22px_rgba(25,70,158,0.06)]"
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-[#a8bfdf]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-slate-200/90 dark:border-[#36547c] bg-slate-50 dark:bg-[#1a3458] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-[#d4e6ff] tabular-nums">
                            {hasTiming(seg) ? `${formatOffset(seg.start_seconds)} – ${formatOffset(seg.end_seconds)}` : 'Timing unavailable'}
                          </span>
                          <span className="text-[11px] font-medium text-slate-500 dark:text-[#a8bfdf]">
                            Chunk #{(seg.chunk_index ?? seg.index) + 1}
                          </span>
                          {seg.raw_text && (
                            <span className="rounded-full bg-blue-50 dark:bg-[#1c3964] px-2 py-0.5 text-[11px] font-medium text-blue-800 dark:text-blue-200 ring-1 ring-blue-200/60 dark:ring-blue-400/40">
                              Overlap trimmed
                            </span>
                          )}
                        </div>

                        {groqMode && <Speaker key={displayedSession.id} id={displayedSession.id} part={seg} />}
                        {seg.latency_ms !== undefined && seg.latency_ms !== null && (
                          <span className="font-mono text-[11px] text-slate-500 dark:text-[#a8bfdf] tabular-nums">
                            {seg.latency_ms} ms
                          </span>
                        )}
                      </div>

                      <p className="text-[15.5px] leading-[1.7] text-slate-900 dark:text-[#edf5ff] wrap-anywhere">
                        {seg.text}
                      </p>

                      {showRawOverlap && seg.raw_text && (
                        <div className="mt-3 rounded-xl border border-amber-200/80 dark:border-amber-400/30 bg-amber-50/85 dark:bg-[#392d20] px-3.5 py-2 text-xs leading-relaxed text-amber-900 dark:text-amber-100">
                          <strong className="font-semibold">
                            Raw chunk before overlap stitch:
                          </strong>{' '}
                          {seg.raw_text}
                        </div>
                      )}
                    </motion.article>
                  ))}
                </AnimatePresence>

                <div ref={transcriptEndRef} />
              </div>
            )}
          </div>
        </div>
      ) : (
        <section className="welcome-intro">
          <Signal />
          <h1>Turn speech <span>into text</span></h1>
          <p>
            {backendOnline
              ? groqMode ? 'Record audio or upload a WAV, MP4 or WebM file.' : 'Record live audio or upload a WAV file to transcribe.'
              : 'Reconnecting to EchoNote…'}
          </p>
        </section>
      )}
      {groqMode && <AskAI key={displayedSession?.id ?? 'help'} session={displayedSession} />}
      {controls}
    </div>
  );
};
