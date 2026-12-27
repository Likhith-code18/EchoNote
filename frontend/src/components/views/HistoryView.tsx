import { Workspace, Speaker } from '../common/Workspace';
import { AskAI } from '../common/AskAI';
import { groqMode } from '../../api/browserMode';
import { ReadAloud } from '../common/ReadAloud';
import React, { useState } from 'react';
import { Calendar, Clock, Download, FileText, Search, Trash2 } from 'lucide-react';
import { getExportUrl } from '../../api/client';
import type { SessionRecord } from '../../types/stt';
import { exportFormats, hasTiming } from '../../utils/transcript';

interface HistoryViewProps {
  onStudy:(id:string)=>void;
  sessions: SessionRecord[];
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  onDelete: (sessionId: string) => Promise<void>;
}

const durationFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

export const HistoryView: React.FC<HistoryViewProps> = ({
  onStudy,
  sessions,
  selectedId,
  onSelectId,
  onDelete,
}) => {
  const [query, setQuery] = useState('');

  const searchTerm = query.trim().toLowerCase();
  const filtered = searchTerm
    ? sessions.filter(
        (s) =>
          s.title.toLowerCase().includes(searchTerm) ||
          s.transcript.toLowerCase().includes(searchTerm),
      )
    : sessions;

  const selected =
    filtered.find((s) => s.id === selectedId) ?? filtered[0] ?? null;
  const formats = selected ? exportFormats(selected) : [];

  return (
    <div className="@container flex flex-col gap-6 text-[#142955] dark:text-[#edf5ff]">
      {groqMode && <AskAI key={selected?.id ?? 'help'} session={selected} />}
      <div className="flex flex-col justify-between gap-4 @2xl:flex-row @2xl:items-end">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            Session History
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#506489] dark:text-[#b1c6e8]">
            Find a transcript and export it as TXT, Markdown, JSON, SRT, or WebVTT.
          </p>
        </div>

        <div className="w-full @2xl:w-72 @2xl:shrink-0">
          <label htmlFor="history-search" className="mb-2 block text-[13px] font-medium text-[#253f70] dark:text-[#d0e2ff]">
            Search sessions
          </label>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-[#446ba7] dark:text-[#92baff]"
            />
            <input
              id="history-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Title or transcript"
              className="w-full rounded-full border border-[#d8e5fc] bg-white/90 py-3 pl-11 pr-4 text-base shadow-[0_4px_14px_#1e56be0a] placeholder:text-[#617797] hover:border-blue-300 focus:border-[#185aec] focus:bg-white focus:ring-3 focus:ring-blue-100 sm:text-sm dark:border-[#395681] dark:bg-[#0e1e3b] dark:placeholder:text-[#99b1d7] dark:hover:border-blue-400 dark:focus:border-blue-400 dark:focus:bg-[#122747] dark:focus:ring-blue-400/25"
            />
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex min-h-80 flex-col items-center justify-center rounded-3xl border border-[#d8e5fc] bg-white/75 p-6 text-center shadow-[0_10px_34px_#1e56be0a] backdrop-blur-sm dark:border-[#294269] dark:bg-[#0e1e3b]/85">
          <div className="mb-6 grid size-16 place-items-center rounded-[22px] bg-linear-to-br from-sky-100 to-blue-200 text-[#185aec] ring-8 ring-blue-50 dark:from-[#1f4881] dark:to-[#183564] dark:text-[#a6ceff] dark:ring-[#122747]">
            {searchTerm ? <Search size={28} /> : <FileText size={28} />}
          </div>
          <p role="status" className="text-lg font-semibold tracking-tight">
            {searchTerm
              ? 'No matching sessions.'
              : 'No saved transcription sessions yet.'}
          </p>
          <p className="mt-2 text-sm text-[#506489] dark:text-[#b1c6e8]">
            {searchTerm
              ? 'Try another title or phrase, or clear your search.'
              : 'Record a meeting or upload a WAV file to see it here.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 @3xl:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
          {/* Session List */}
          <div className="soft-scroll -m-1.5 max-h-[36dvh] min-w-0 space-y-2.5 overflow-y-auto p-1.5 @3xl:max-h-[68dvh]">
            {filtered.map((session) => {
              const isSelected = selected?.id === session.id;
              return (
                <button
                  key={session.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectId(session.id)}
                  className={`flex w-full flex-col gap-2.5 rounded-[20px] border p-4 text-left transition ${
                    isSelected
                      ? 'border-blue-400 bg-[#e5efff] text-[#104cbe] shadow-[0_4px_12px_#185aec12] dark:border-[#70a5ff] dark:bg-[#153768] dark:text-[#c6e2ff]'
                      : 'border-[#d8e5fc] bg-white/85 hover:border-blue-300 hover:bg-white dark:border-[#294269] dark:bg-[#0e1e3b]/90 dark:hover:border-[#5782c8] dark:hover:bg-[#122747]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold" title={session.title}>
                      {session.title}
                    </span>
                    {Number.isFinite(session.word_count) && (
                      <span className="shrink-0 text-xs font-medium tabular-nums text-[#506489] dark:text-[#b1c6e8]">
                        {session.word_count} {session.word_count === 1 ? 'word' : 'words'}
                      </span>
                    )}
                  </div>
                  <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 text-xs wrap-anywhere text-[#506489] dark:text-[#b1c6e8]">
                    {Number.isFinite(Date.parse(session.created_at)) && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        {new Date(session.created_at).toLocaleDateString()}
                      </span>
                    )}
                    {Number.isFinite(session.duration_seconds) && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {durationFormat.format(session.duration_seconds)}s
                      </span>
                    )}
                    {session.volatile && (
                      <strong className="text-amber-800 dark:text-amber-200">In memory only</strong>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detail Panel */}
          <div className="min-w-0 wrap-anywhere rounded-3xl border border-[#d8e5fc] bg-white/90 p-5 shadow-[0_10px_34px_#1e56be0a] backdrop-blur-sm sm:p-6 dark:border-[#294269] dark:bg-[#0e1e3b]/95">
            {selected && (
              <div key={selected.id} className="flex flex-col gap-4">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-blue-100/80 pb-4 dark:border-[#294269]">
                  <div className="min-w-0">
                    <h2 className="text-xl font-semibold tracking-tight">
                      {selected.title}
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#506489] dark:text-[#b1c6e8]">
                      Language: {selected.language || 'Auto'}
                      {Number.isFinite(selected.avg_latency_ms) && ` · Avg latency: ${selected.avg_latency_ms} ms`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {formats.map((fmt) => (
                      <a
                        key={fmt}
                        href={getExportUrl(selected, fmt)}
                        download={selected.title + '.' + fmt}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#d8e5fc] bg-blue-50/70 px-3 py-2 text-xs font-medium uppercase text-[#185aec] hover:border-blue-300 hover:bg-blue-100 dark:border-[#315484] dark:bg-[#122747] dark:text-[#a5cbff] dark:hover:border-blue-400 dark:hover:bg-[#193966]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {fmt}
                      </a>
                    ))}
                    {selected.status !== 'recording' && (
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm('Delete this transcript?')) {
                            void onDelete(selected.id);
                          }
                        }}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-red-100 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-rose-400/30 dark:bg-rose-400/10 dark:text-rose-200 dark:hover:bg-rose-400/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    )}
                  </div>
                  {!formats.some(format => format === 'srt') && (
                    <p className="text-xs leading-relaxed text-[#506489] dark:text-[#b1c6e8]">
                      SRT and WebVTT require timing for each spoken segment.
                    </p>
                  )}
                </div>

                {selected.volatile && (
                  <p role="alert" className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
                    {selected.storage_warning ?? 'In memory only. Export before server shutdown.'}
                  </p>
                )}
                {selected.error && (
                  <p role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-rose-400/10 dark:text-rose-200">
                    {selected.error}
                  </p>
                )}

                {groqMode && <Workspace session={selected} onStudy={onStudy} />}
                <ReadAloud text={selected.transcript} language={selected.language || selected.detected_language || ''} />
                <div className="whitespace-pre-wrap py-1 text-[15px] leading-7 text-[#23395f] dark:text-[#d5e7ff]">
                  {selected.transcript || 'No speech detected in this session.'}
                </div>

                {selected.segments.length > 0 && (
                  <div className="space-y-2.5 pt-2">
                    <h3 className="text-sm font-semibold">
                      Segments ({selected.segments.length})
                    </h3>
                    <p className="text-xs leading-relaxed text-[#506489] dark:text-[#b1c6e8]">
                      Caption times estimate audio windows. Individual words are untimed.
                    </p>
                    <div className="soft-scroll max-h-72 space-y-2 overflow-y-auto pr-1">
                      {selected.segments.map((seg) => (
                        <div
                          key={seg.index} id={'speech-part-' + seg.index} tabIndex={-1}
                          className="rounded-2xl bg-[#f3f7ff] p-3.5 text-xs dark:bg-[#122747]"
                        >
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[#506489] dark:text-[#b1c6e8]">
                            <span className="font-medium tabular-nums text-[#185aec] dark:text-[#95c3ff]">
                              {hasTiming(seg)
                                ? `${seg.start_seconds.toFixed(3)}s – ${seg.end_seconds.toFixed(3)}s`
                                : 'Timing unavailable'}
                            </span>
                            {groqMode && <Speaker id={selected.id} part={seg} />}
                        {seg.latency_ms !== undefined && seg.latency_ms !== null && (
                              <span>{seg.latency_ms} ms</span>
                            )}
                          </div>
                          <p className="text-sm leading-relaxed text-[#23395f] dark:text-[#d5e7ff]">{seg.text}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
