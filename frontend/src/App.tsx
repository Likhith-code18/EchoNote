import './App.css';
import {LearningView} from './components/views/LearningView';
import { TextToSpeechView } from './components/views/TextToSpeechView';
import { useEffect, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { AppLayout } from './components/layout/AppLayout';
import { Dashboard } from './components/layout/dashboard/Dashboard';
import { LiveMeetingView } from './components/views/LiveMeetingView';
import { HistoryView } from './components/views/HistoryView';
import { SettingsView } from './components/views/SettingsView';
import { AboutView } from './components/views/AboutView';
import { useEchoNote } from './hooks/useEchoNote';
import type { NavTabId } from './types/stt';

function App() {
  const [activeTab, setActiveTab] = useState<NavTabId>('live');
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [studySource,setStudySource]=useState('');
  function openStudio(id:string) {
    setStudySource(id);
    setOpenDoubts(false);
    setActiveTab('learning');
  }
  const [openDoubts,setOpenDoubts]=useState(false);
  const [draft, setDraft] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(0);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const echo = useEchoNote();
  const activeId = echo.activeSession?.id;
  useEffect(() => {
    if (activeId) setOpenedId(activeId);
  }, [activeId]);

  const openedSession = echo.sessions.find(session => session.id === openedId)
    ?? (echo.latestSession?.id === openedId ? echo.latestSession : null);

  const handleUpload = async (file: File, title?: string) => {
    const result = await echo.uploadWav(file, title);
    if (result) setOpenedId(result.id);
    return result;
  };

  const handleNewTranscript = () => {
    setActiveTab('live');
    if (!echo.activeSession) {
      setOpenedId(null);
      setDraft(previous => previous + 1);
    }
  };

  const handleOpenSession = (sessionId: string) => {
    if (echo.activeSession?.id === sessionId) {
      setActiveTab('live');
      return;
    }
    setSelectedHistoryId(sessionId);
    setHistoryOpen(previous => previous + 1);
    setActiveTab('history');
  };

  const showVolatileBanner =
    (activeTab !== 'live' || (!openedSession && !echo.activeSession)) &&
    activeTab !== 'history' &&
    echo.sessions.some((s) => s.volatile);

  const displayedBannerWrap =
    activeTab === 'live' ? 'mx-auto w-full max-w-4xl px-4 pt-3 md:px-6' : 'mb-4';

  return (
    <AppLayout
      activeTab={activeTab}
      onSelectTab={tab=>{setStudySource('');setOpenDoubts(false);setActiveTab(tab)}}
      onNewTranscript={handleNewTranscript}
      onOpenSession={handleOpenSession}
      sessions={echo.sessions}
      activeSessionId={echo.activeSession?.id ?? null}
      activeSessionTitle={echo.activeSession?.title ?? null}
      backendOnline={echo.backendOnline}
      isRecording={echo.activeSession !== null}
      pending={echo.pending}
    >
      {showVolatileBanner && (
        <p
          role="alert"
          className="mx-auto mb-4 max-w-4xl rounded-2xl border border-amber-200/80 bg-amber-50/90 px-4 py-3 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-[#3c2c1b] dark:text-amber-100"
        >
          Some transcripts are in memory only. Export them from History before server shutdown.
        </p>
      )}

      <AnimatePresence>
        {echo.error && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className={displayedBannerWrap}
          >
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50/95 px-4 py-3 text-sm text-red-800 shadow-xs dark:border-red-400/30 dark:bg-[#381c30] dark:text-red-100"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-300" />
                <span>{echo.error}</span>
              </div>
              <button
                type="button"
                onClick={echo.clearError}
                className="rounded-lg p-1 text-red-600 hover:bg-red-100 dark:text-red-200 dark:hover:bg-red-400/20"
                aria-label="Dismiss error"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {activeTab === 'live' && (
        <LiveMeetingView
          onStudy={openStudio}
          key={draft}
          focusTitle={draft > 0}
          backendOnline={echo.backendOnline}
          config={echo.config}
          activeSession={echo.activeSession}
          openedSession={openedSession}
          onHideSession={() => setOpenedId(null)}
          audioLevel={echo.audioLevel}
          pending={echo.pending}
          hasBrowserMeter={echo.hasBrowserMeter}
          onStart={echo.startMeeting}
          onStop={echo.stopMeeting}
          onUploadWav={handleUpload}
          onReviewDoubts={() => {setOpenDoubts(true);setActiveTab('learning')}}
          onModelChange={model => echo.updateConfig({ local_whisper_model_size: model })}
          onLanguageChange={language => echo.updateConfig({ stt_language: language })}
        />
      )}

      {activeTab === 'learning' && <LearningView initialSource={studySource} startWithDoubts={openDoubts} sessions={echo.sessions} onOpen={handleOpenSession} />}

      {activeTab === 'speech' && <TextToSpeechView />}

      {activeTab === 'dashboard' && (
        <Dashboard
          backendOnline={echo.backendOnline}
          config={echo.config}
          busy={echo.isBusy}
          upload={handleUpload}
          onNewTranscript={handleNewTranscript}
          activeSession={echo.activeSession}
          latestSession={echo.latestSession}
          activities={echo.activities}
          onNavigate={setActiveTab}
        />
      )}

      {activeTab === 'history' && (
        <HistoryView
          onStudy={openStudio}
          key={historyOpen}
          sessions={echo.sessions}
          selectedId={selectedHistoryId}
          onSelectId={setSelectedHistoryId}
          onDelete={echo.deleteSession}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsView
          backendOnline={echo.backendOnline}
          config={echo.config}
          isRecording={echo.activeSession !== null}
          isBusy={echo.isBusy}
          onSave={echo.updateConfig}
        />
      )}

      {activeTab === 'about' && <AboutView />}
    </AppLayout>
  );
}

export default App;
