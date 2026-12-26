import { AudioLines, Clock3, Timer, Languages, Text, ArrowUpRight } from 'lucide-react';
import type { ActivityItem, NavTabId, SessionRecord, SttConfig } from '../../../types/stt';
import { QuickActions } from './QuickActions';
import { RecentActivity } from './RecentActivity';
import { StatCard } from './StatCard';
import { Signal } from './Signal';

function formatDuration(seconds: number) {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

interface DashboardProps {
  backendOnline: boolean;
  config: SttConfig;
  busy: boolean;
  upload: (file: File) => Promise<SessionRecord | null>;
  onNewTranscript: () => void;
  activeSession: SessionRecord | null;
  latestSession: SessionRecord | null;
  activities: ActivityItem[];
  onNavigate: (tab: NavTabId) => void;
}

export function Dashboard({ backendOnline, config, busy, upload, activeSession,
  latestSession, activities, onNavigate, onNewTranscript }: DashboardProps) {
  const current = activeSession ?? latestSession;
  return <div className="desk">
    <section className="studio">
      <Signal compact />
      <div className="intro">
        <span className="eyebrow"><AudioLines size={18}/> Transcription studio</span>
        <h1>{activeSession ? <>Recording <em>in progress.</em></> : <>Turn speech<br/>into <em>text.</em></>}</h1>
        <QuickActions recording={!!activeSession} disabled={!backendOnline || busy}
          upload={upload} start={onNewTranscript} open={() => onNavigate('live')}/>
        {(!backendOnline || busy) && <p role="status">{busy ? 'Processing audio…' : 'Reconnecting…'}</p>}
      </div>
    </section>
    <div className="summary">
      <h2>{activeSession ? 'Live overview' : 'Overview'}</h2>
      <button onClick={() => onNavigate('settings')}>Settings <ArrowUpRight size={16}/></button>
    </div>
    <div className="stats">
      <StatCard title="Duration" value={current?.duration_seconds != null ? formatDuration(current.duration_seconds) : '—'} description={activeSession ? 'This session' : 'Last session'} Icon={Clock3}/>
      <StatCard title="Language" value={backendOnline ? config.stt_language.toUpperCase() || 'Auto' : '\u2014'}
        description={backendOnline ? `${config.audio_chunk_duration_seconds}s windows` : 'Offline'} Icon={Languages}/>
      <StatCard title="Words" value={current?.word_count?.toLocaleString() ?? '\u2014'} description={activeSession ? 'This session' : 'Last session'} Icon={Text}/>
      <StatCard title="Avg. latency" value={current?.chunk_count && current.avg_latency_ms != null ? current.avg_latency_ms + ' ms' : '\u2014'} description="Per speech segment" Icon={Timer}/>
    </div>
    <div className="summary">
      <h2>Recent activity</h2>
      <button onClick={() => onNavigate('history')}>Session history <ArrowUpRight size={16}/></button>
    </div>
    <RecentActivity activities={activities}/>
  </div>;
}
