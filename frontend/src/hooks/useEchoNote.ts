import {audioKey,dropRecording,keepAudio,saveValue} from '../utils/learningStore';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteSession,
  fetchSessions,
  fetchStatus,
  getWebSocketUrl,
  startSession,
  stopSession,
  updateConfig,
  uploadAudioChunk,
  uploadWavFile,
} from '../api/client';
import type {
  ActivityItem,
  PendingAction,
  SessionRecord,
  SttConfig,
} from '../types/stt';
import { browserMode } from '../api/browserMode';
import { BrowserWavRecorder } from '../utils/wavRecorder';

const DEFAULT_CONFIG: SttConfig = {
  stt_language: 'en',
  stt_deduplicate_overlaps: true,
  local_whisper_model_size: 'base',
  audio_sample_rate_hz: 16000,
  audio_chunk_duration_seconds: 4.0,
  audio_chunk_overlap_seconds: 1.0,
};

export function useEchoNote() {
  const [backendOnline, setBackendOnline] = useState(false);
  const [config, setConfig] = useState<SttConfig>(DEFAULT_CONFIG);
  const [activeSession, setActiveSession] = useState<SessionRecord | null>(null);
  const [latestSession, setLatestSession] = useState<SessionRecord | null>(null);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [activities, setActivities] = useState<ActivityItem[]>([
    {
      id: 'init-1',
      title: 'Connecting to EchoNote…',
      timestamp: new Date().toISOString(),
      kind: 'info',
    },
  ]);
  const [audioLevel, setAudioLevel] = useState(0);
  const [pending, setPending] = useState<PendingAction>(null);
  const [meterSessionId, setMeterSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<{ id: string; recorder: BrowserWavRecorder } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const lifecycle = useRef(0);
  const revision = useRef(0);
  const refreshAll = useCallback(async () => {
    const ticket = ++revision.current;
    try {
      const [statusData, sessionList] = await Promise.all([
        fetchStatus(),
        fetchSessions(),
      ]);
      if (ticket !== revision.current) return;
      const owner = recorderRef.current;
      if (owner && owner.id !== statusData.active_session?.id) {
        recorderRef.current = null;
        setMeterSessionId(null);
        setAudioLevel(0);
        owner.recorder.discard();
        setError('Recording ended elsewhere. Unsent audio may be missing.');
      }
      setBackendOnline(true);
      setConfig(current => JSON.stringify(current) === JSON.stringify(statusData.config) ? current : statusData.config);
      setActiveSession(statusData.active_session);
      setActivities(statusData.activities);
      setSessions(sessionList);
      if (statusData.active_session) {
        setLatestSession(statusData.active_session);
      } else if (sessionList.length > 0) {
        setLatestSession(sessionList[0]);
      } else setLatestSession(null);
    } catch {
      if (ticket === revision.current) setBackendOnline(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    const interval = window.setInterval(() => {
      void refreshAll();
    }, 5000);
    const warn = (event: BeforeUnloadEvent) => {
      if (recorderRef.current) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    const release = () => {
      lifecycle.current++;
      revision.current++;
      const owner = recorderRef.current;
      recorderRef.current = null;
      if (!owner) return;
      owner.recorder.discard();
      // Best effort only. A later tab can close an abandoned session.
      void stopSession(owner.id, 0, true).catch(() => {
        setError('Recording interrupted. Check Transcribe for an unfinished session.');
      });
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setPending(null);
        setMeterSessionId(null);
        setAudioLevel(0);
        void refreshAll();
      }
    };
    window.addEventListener('pagehide', release);
    window.addEventListener('pageshow', restore);
    window.addEventListener('beforeunload', warn);
    return () => {
      release();
      window.removeEventListener('pagehide', release);
      window.removeEventListener('pageshow', restore);
      window.clearInterval(interval);
      window.removeEventListener('beforeunload', warn);
    };
  }, [refreshAll]);

  useEffect(() => {
    if (browserMode) return;
    let closed = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (closed) return;
      try {
        const ws = new WebSocket(getWebSocketUrl());
        wsRef.current = ws;

        ws.onmessage = (event: MessageEvent<string>) => {
          try {
            const payload = JSON.parse(event.data);
            if (closed || payload.type === 'pong') return;
            if (payload.type === 'session_error') setError(payload.error);
            // A late event must never resurrect a previous session.
            void refreshAll();
          } catch {
            // Ignore malformed WS message
          }
        };

        ws.onclose = () => {
          if (!closed) {
            reconnectTimer = window.setTimeout(connect, 4000);
          }
        };
      } catch {
        // WS unavailable; polling continues
      }
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer !== undefined) {
        window.clearTimeout(reconnectTimer);
      }
      wsRef.current?.close();
    };
  }, [refreshAll]);

  const handleStartMeeting = useCallback(
    async (title: string, deviceId?: string) => {
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Microphone access requires HTTPS or localhost and a supported browser. You can also upload a WAV.');
        return;
      }
      if (Math.round(config.audio_sample_rate_hz * config.audio_chunk_duration_seconds) * 2 + 44 > 4 * 1024 ** 2) {
        setError('The browser audio window exceeds 4 MiB. Shorten the chunk duration in Settings.');
        return;
      }
      setPending('starting');
      const generation = lifecycle.current;
      let started: SessionRecord | undefined;
      try {
        const session = await startSession(title);
        if (generation !== lifecycle.current) {
          await stopSession(session.id, 0, true);
          return;
        }
        started = session;
        revision.current++;
        setActiveSession(session);
        setLatestSession(session);
        const keepReplay = keepAudio();
        const recorder = new BrowserWavRecorder({
          targetSampleRate: session.capture_config?.rate ?? config.audio_sample_rate_hz,
          chunkDurationSeconds: session.capture_config?.duration ?? config.audio_chunk_duration_seconds,
          overlapSeconds: session.capture_config?.overlap ?? config.audio_chunk_overlap_seconds,
          onLevel: setAudioLevel,
          onError: message => {
            if (recorderRef.current?.id !== session.id) return;
            setMeterSessionId(null);
            setError(message + ' Press Stop Session to finish.');
          },
          onChunk: async (wav, index) => {
            if (browserMode && keepReplay) {
              const duration=session.capture_config?.duration ?? config.audio_chunk_duration_seconds;
              const overlap=session.capture_config?.overlap ?? config.audio_chunk_overlap_seconds;
              try {await saveValue(audioKey(session.id,index),{blob:wav,start:index*(duration-overlap)})}
              catch {/* Transcription still works if local media storage is full. */}
            }
            await uploadAudioChunk(session.id, wav, index);
            if (browserMode) await refreshAll();
          },
        });
        recorderRef.current = { id: session.id, recorder };
        await recorder.start(deviceId);
        if (recorderRef.current?.id !== session.id) await recorder.stop();
        else if (!recorder.error) setMeterSessionId(session.id);
      } catch (err) {
        if (generation !== lifecycle.current) return;
        const owner = recorderRef.current;
        if (started && owner?.id === started.id) {
          recorderRef.current = null;
          await owner.recorder.stop();
        }
        let message = err instanceof Error ? err.message : 'Could not start session';
        if (err instanceof DOMException) {
          if (err.name === 'NotAllowedError') message = 'Allow microphone access in your browser and try again.';
          if (err.name === 'NotFoundError') message = 'No microphone found. Connect a microphone or upload a WAV file.';
          if (err.name === 'OverconstrainedError') message = 'That microphone is unavailable. Choose another input.';
          if (err.name === 'NotReadableError') message = 'Could not open this microphone. Check your device and try again.';
        }
        if (started) {
          try { await stopSession(started.id, 0, true); }
          catch { message += ' Could not close the session. Check Transcribe.'; }
        }
        setError(message);
      } finally {
        if (generation === lifecycle.current) {
          await refreshAll();
          setPending(null);
        }
      }
    }, [config, refreshAll],
  );

  const handleStopMeeting = useCallback(async () => {
    if (!activeSession) return;
    const generation = lifecycle.current;
    const id = activeSession.id;
    const owner = recorderRef.current;
    const recorder = owner?.id === id ? owner.recorder : null;
    const abandoned = activeSession.source === 'browser' && !recorder;
    if (abandoned && !window.confirm('Stop from the recording tab to save pending audio. End as incomplete here?')) return;
    setPending('stopping');
    setMeterSessionId(null);
    try {
      await recorder?.stop();
      if (generation !== lifecycle.current) return;
      if (recorderRef.current === owner) recorderRef.current = null;
      const finished = await stopSession(id, recorder?.count, abandoned || !!recorder?.error);
      if (finished.error) setError(finished.error);
      setLatestSession(finished);
    } catch (err) {
      if (generation !== lifecycle.current) return;
      if (recorder && !recorderRef.current) recorderRef.current = { id, recorder };
      setError(err instanceof Error ? err.message : 'Could not stop session');
    } finally {
      if (generation === lifecycle.current) {
        setAudioLevel(0);
        await refreshAll();
        setPending(null);
      }
    }
  }, [activeSession, refreshAll]);

  const handleFileTranscription = useCallback(
    async (transcribe: () => Promise<SessionRecord>): Promise<SessionRecord | null> => {
      setError(null);
      setPending('uploading');
      try {
        const session = await transcribe();
        setLatestSession(session);
        await refreshAll();
        return session;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'WAV transcription failed');
        return null;
      } finally {
        setPending(null);
      }
    },
    [refreshAll],
  );

  const handleUpdateConfig = useCallback(
    async (
      patch: Parameters<typeof updateConfig>[0],
    ): Promise<SttConfig | null> => {
      setError(null);
      setPending('saving');
      try {
        const updated = await updateConfig(patch);
        setConfig(updated);
        await refreshAll();
        return updated;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to update settings');
        return null;
      } finally {
        setPending(null);
      }
    },
    [refreshAll],
  );

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      setError(null);
      try {
        await deleteSession(sessionId);
        if(browserMode) await dropRecording(sessionId).catch(()=>{});
        await refreshAll();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to delete session');
      }
    },
    [refreshAll],
  );

  return {
    backendOnline,
    config,
    activeSession,
    latestSession,
    sessions,
    activities,
    audioLevel,
    isBusy: pending !== null,
    pending,
    hasBrowserMeter: meterSessionId !== null && meterSessionId === activeSession?.id,
    error,
    clearError: () => setError(null),
    refreshAll,
    startMeeting: handleStartMeeting,
    stopMeeting: handleStopMeeting,
    uploadWav: (file: File, title?: string) => handleFileTranscription(() => uploadWavFile(file, title)),
    updateConfig: handleUpdateConfig,
    deleteSession: handleDeleteSession,
  };
}
