import type { RefObject } from 'react';
import { Install } from '../common/Install';
import { Menu, Moon, PanelLeftOpen, Pause, Play, Sun } from 'lucide-react';
import type { NavTabId, PendingAction } from '../../types/stt';

interface NavbarProps {
  activeSessionTitle?: string | null;
  backendOnline: boolean;
  isRecording: boolean;
  pending: PendingAction;
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onOpenMobileMenu: () => void;
  menuTrigger: RefObject<HTMLButtonElement | null>;
  mobileOpen: boolean;
  onSelectTab: (tab: NavTabId) => void;
  ambientEnabled: boolean;
  onToggleAmbient: () => void;
  dark: boolean;
  onThemeChange: (dark: boolean) => void;
}

export function Navbar({
  activeSessionTitle, backendOnline, isRecording, sidebarCollapsed, onExpandSidebar,
  onOpenMobileMenu, menuTrigger, mobileOpen, onSelectTab, ambientEnabled, onToggleAmbient,
  dark, onThemeChange, pending,
}: NavbarProps) {
  let status = isRecording ? 'Recording' : 'Connected';
  if (pending === 'starting') status = 'Starting';
  if (pending === 'stopping') status = 'Finishing';
  if (!backendOnline) status = 'Offline';

  return (
    <header className="studio-header">
      <button ref={menuTrigger} type="button" onClick={onOpenMobileMenu} aria-label="Open navigation menu"
        aria-controls="workspace-navigation" aria-expanded={mobileOpen} className="icon-button menu-open">
        <Menu size={21} />
      </button>
      {sidebarCollapsed && (
        <button type="button" onClick={onExpandSidebar} aria-label="Expand sidebar" className="icon-button rail-expand">
          <PanelLeftOpen size={19} />
        </button>
      )}
      <span className="inline-flex items-center gap-2 font-semibold tracking-tight md:hidden">
        <img src="/signal.svg" width="23" height="23" alt="" /> EchoNote
      </span>
      <button
        type="button"
        className={`connection ${!backendOnline ? 'offline' : isRecording ? 'recording' : ''}`}
        onClick={() => onSelectTab(isRecording ? 'live' : 'settings')}
        title={activeSessionTitle ? `${status} · ${activeSessionTitle}` : `${status} · Settings`}
      >
        <span className={`status-dot ${isRecording ? 'status-dot-pulse' : ''}`} />
        <span className="connection-label">{status}</span>
      </button>
      <button
        type="button"
        className="icon-button motion-control"
        onClick={onToggleAmbient}
        aria-label={ambientEnabled ? 'Pause ambient motion' : 'Resume ambient motion'}
        title={ambientEnabled ? 'Pause animation' : 'Resume animation'}
      >
        {ambientEnabled ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <Install />
      <div role="group" aria-label="Appearance" className="theme-switch">
        <button type="button" aria-pressed={!dark} aria-label="Light mode" title="Light mode"
          onClick={() => onThemeChange(false)}>
          <Sun size={17} />
        </button>
        <button type="button" aria-pressed={dark} aria-label="Dark mode" title="Dark mode"
          onClick={() => onThemeChange(true)}>
          <Moon size={16} />
        </button>
      </div>
    </header>
  );
}
