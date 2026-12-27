import { useEffect, useRef } from 'react';
import {
  AudioLines, Volume2, FileText, History, Info, LayoutDashboard, PanelLeftClose, Plus,
  Settings, X, type LucideIcon,
} from 'lucide-react';
import {BookOpen as LearningIcon} from 'lucide-react';
import type { NavTabId, SessionRecord } from '../../types/stt';

interface SidebarProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  onNewTranscript: () => void;
  onOpenSession: (sessionId: string) => void;
  sessions: SessionRecord[];
  activeSessionId: string | null;
  collapsed: boolean;
  onCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeTab, onSelectTab, onNewTranscript, onOpenSession, sessions,
  activeSessionId, collapsed, onCollapse, mobileOpen, onCloseMobile,
}: SidebarProps) {
  const recent = sessions.slice(0, 8);
  const closeMenu = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (mobileOpen) closeMenu.current?.focus();
  }, [mobileOpen]);

  function navigate(id: NavTabId) {
    onSelectTab(id);
    onCloseMobile();
  }

  function navItem(id: NavTabId, label: string, Icon: LucideIcon) {
    return (
      <button
        type="button"
        className="nav-item"
        aria-label={label}
        title={collapsed ? label : undefined}
        aria-current={activeTab === id ? 'page' : undefined}
        onClick={() => navigate(id)}
      >
        <Icon size={19} />
        <span className="rail-label">{label}</span>
        {id === 'live' && activeSessionId && (
          <span className="status-dot status-dot-pulse ml-auto text-rose-600" aria-label="Recording in progress" />
        )}
      </button>
    );
  }

  return (
    <aside
      id="workspace-navigation"
      aria-label="Workspace navigation"
      role={mobileOpen ? 'dialog' : undefined}
      aria-modal={mobileOpen || undefined}
      onKeyDown={event => {
        if (!mobileOpen || event.key !== 'Tab') return;
        const visible = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
          .filter(button => button.tabIndex >= 0 && button.getClientRects().length);
        const first = visible[0];
        const last = visible.at(-1);
        if (event.shiftKey && event.target === first && last) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && event.target === last && first) {
          event.preventDefault();
          first.focus();
        }
      }}
      className={`rail ${collapsed ? 'rail-compact' : ''} ${mobileOpen ? 'rail-open' : ''}`}
    >
      <div className="rail-brand">
        <button
          type="button"
          onClick={() => navigate('live')}
          className="brand-mark"
          aria-label="EchoNote home"
        >
          <img src="/signal.svg" alt="" width="34" height="34" />
          <span className="rail-label">EchoNote</span>
        </button>
        <button type="button" onClick={onCollapse} aria-label="Collapse sidebar" className="icon-button rail-collapse">
          <PanelLeftClose size={18} />
        </button>
        <button type="button" ref={closeMenu} onClick={onCloseMobile} aria-label="Close navigation menu" className="icon-button rail-close">
          <X size={20} />
        </button>
      </div>

      <button
        type="button"
        className="new-transcript"
        aria-label={activeSessionId ? 'Active session' : 'New transcript'}
        title={activeSessionId ? 'Active session' : 'New transcript'}
        onClick={() => {
          onNewTranscript();
          onCloseMobile();
        }}
      >
        {activeSessionId ? <AudioLines size={19} /> : <Plus size={20} />}
        <span className="rail-label">{activeSessionId ? 'Active session' : 'New transcript'}</span>
      </button>

      <nav aria-label="Workspace" className="rail-nav">
        {navItem('live', 'Transcribe', AudioLines)}
        {navItem('learning', 'Learning Studio', LearningIcon)}
        {navItem('speech', 'Text to Speech', Volume2)}
        {navItem('dashboard', 'Overview', LayoutDashboard)}
        {navItem('history', 'History', History)}
      </nav>

      {recent.length > 0 && (
        <section className="rail-recent soft-scroll" aria-label="Recent transcripts">
          <h2>Recent</h2>
          {recent.map(session => (
            <button
              key={session.id}
              type="button"
              className="nav-item"
              title={session.title}
              onClick={() => {
                onOpenSession(session.id);
                onCloseMobile();
              }}
            >
              {session.id === activeSessionId
                ? <AudioLines size={17} className="text-rose-600" />
                : <FileText size={16} />}
              <span className="truncate">{session.title}</span>
              {session.volatile && <span className="status-dot ml-auto text-amber-500" aria-label="In memory only" />}
            </button>
          ))}
        </section>
      )}

      <div className="rail-bottom">
        {navItem('settings', 'Settings', Settings)}
        {navItem('about', 'About', Info)}
      </div>
    </aside>
  );
}
