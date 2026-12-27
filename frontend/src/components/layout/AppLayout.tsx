import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Sidebar } from './Sidebar';
import { Navbar } from './Navbar';
import { AmbientBackdrop } from '../common/AmbientBackdrop';
import { SceneSettings } from '../common/useScene';
import type { NavTabId, PendingAction, SessionRecord } from '../../types/stt';

interface AppLayoutProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  onNewTranscript: () => void;
  onOpenSession: (sessionId: string) => void;
  sessions: SessionRecord[];
  activeSessionId: string | null;
  activeSessionTitle?: string | null;
  backendOnline: boolean;
  isRecording: boolean;
  pending: PendingAction;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  activeTab,
  onSelectTab,
  onNewTranscript,
  onOpenSession,
  sessions,
  activeSessionId,
  activeSessionTitle,
  backendOnline,
  isRecording,
  pending,
  children,
}) => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [ambientEnabled, setAmbientEnabled] = useState(true);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [dark]);

  useEffect(() => {
    const syncTheme = (event: StorageEvent) => {
      if (event.key === 'echonote-theme' || event.key === null) setDark(event.newValue === 'dark');
    };
    window.addEventListener('storage', syncTheme);
    return () => window.removeEventListener('storage', syncTheme);
  }, []);

  function chooseTheme(useDark: boolean) {
    setDark(useDark);
    try {
      localStorage.setItem('echonote-theme', useDark ? 'dark' : 'light');
    } catch {
      // Retain the in-memory choice when storage is unavailable.
    }
  }

  const mainRef = useRef<HTMLElement>(null);
  const previousTab = useRef(activeTab);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menuWasOpen = useRef(false);

  useLayoutEffect(() => {
    if (!mobileOpen && menuWasOpen.current) {
      if (menuTrigger.current?.getClientRects().length) menuTrigger.current.focus({preventScroll:true});
      else mainRef.current?.focus({preventScroll:true});
    }
    menuWasOpen.current = mobileOpen;
  }, [mobileOpen]);

  useEffect(() => {
    if (activeTab !== previousTab.current) {
      mainRef.current?.scrollTo(0, 0);
      mainRef.current?.focus({ preventScroll: true });
      previousTab.current = activeTab;
    }
  }, [activeTab]);

  useEffect(() => {
    if (!mobileOpen) return;
    const desktop = window.matchMedia('(min-width: 768px)');
    const close = () => setMobileOpen(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKeyDown);
    desktop.addEventListener('change', close);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      desktop.removeEventListener('change', close);
    };
  }, [mobileOpen]);

  const isTranscribe = activeTab === 'live';

  return (
    <MotionConfig reducedMotion="user">
      <a className="skip" href="#workspace" inert={mobileOpen}>
        Skip to content
      </a>

      <SceneSettings.Provider value={{ enabled: ambientEnabled, dark }}>
        <div className={ambientEnabled ? 'workspace-shell' : 'workspace-shell motion-paused'}>
          {/* Mobile Backdrop */}
          <AnimatePresence>
            {mobileOpen && (
              <motion.button
                type="button"
                aria-label="Close navigation overlay"
                tabIndex={-1}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                onClick={() => setMobileOpen(false)}
                className="fixed inset-0 z-30 bg-slate-900/25 backdrop-blur-[2px] md:hidden"
              />
            )}
          </AnimatePresence>

          <Sidebar
            activeTab={activeTab}
            onSelectTab={onSelectTab}
            onNewTranscript={onNewTranscript}
            onOpenSession={onOpenSession}
            sessions={sessions}
            activeSessionId={activeSessionId}
            collapsed={sidebarCollapsed}
            onCollapse={() => setSidebarCollapsed(true)}
            mobileOpen={mobileOpen}
            onCloseMobile={() => setMobileOpen(false)}
          />

          <div className="studio-sky" inert={mobileOpen}>
            <AmbientBackdrop />
            <Navbar
              pending={pending}
              dark={dark}
              onThemeChange={chooseTheme}
              ambientEnabled={ambientEnabled}
              onToggleAmbient={() => setAmbientEnabled(enabled => !enabled)}
              activeSessionTitle={activeSessionTitle}
              backendOnline={backendOnline}
              isRecording={isRecording}
              sidebarCollapsed={sidebarCollapsed}
              onExpandSidebar={() => setSidebarCollapsed(false)}
              onOpenMobileMenu={() => setMobileOpen(true)}
              menuTrigger={menuTrigger}
              mobileOpen={mobileOpen}
              onSelectTab={onSelectTab}
            />

            <main
              id="workspace"
              ref={mainRef}
              tabIndex={-1}
              aria-label={activeTab}
              className={
                isTranscribe
                  ? 'relative flex min-h-0 flex-1 flex-col overflow-hidden outline-none'
                  : 'soft-scroll relative min-h-0 flex-1 overflow-y-auto px-4 py-6 outline-none md:px-8 md:py-8'
              }
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className={
                    isTranscribe
                      ? 'flex h-full min-h-0 flex-1 flex-col'
                      : 'mx-auto w-full max-w-5xl pb-10'
                  }
                >
                  {children}
                </motion.div>
              </AnimatePresence>
            </main>
          </div>
        </div>
      </SceneSettings.Provider>
    </MotionConfig>
  );
};
