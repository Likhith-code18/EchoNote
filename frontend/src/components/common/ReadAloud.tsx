import { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';

const control = 'rounded-lg border border-blue-200 bg-white/90 px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-45 dark:border-blue-800 dark:bg-[#102443] dark:text-blue-100';

export function ReadAloud({ text, language }: { text: string; language: string }) {
  const [state, setState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [rate, setRate] = useState(1);
  const [error, setError] = useState('');
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const supported = typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined';

  useEffect(() => () => {
    if (current.current) {
      current.current = null;
      window.speechSynthesis.cancel();
    }
  }, []);

  function stop() {
    if (current.current) {
      current.current = null;
      window.speechSynthesis.cancel();
    }
    setState('idle');
  }

  function start() {
    const content = text.trim();
    if (!supported || !content || current.current) return;
    const synth = window.speechSynthesis;
    const chunks = content.match(/.{1,200}(?:\s|$)|.{1,200}/gs) ?? [content];
    let index = 0;
    setError('');
    setState('playing');

    function speakNext() {
      const chunk = chunks[index++];
      if (!chunk) {
        current.current = null;
        setState('idle');
        return;
      }
      const utterance = new SpeechSynthesisUtterance(chunk.trim());
      utterance.rate = rate;
      if (language) utterance.lang = language;
      const prefix = (language || navigator.language).split('-')[0].toLowerCase();
      const localVoice = synth.getVoices().find(voice =>
        voice.localService && voice.lang.split('-')[0].toLowerCase() === prefix);
      if (localVoice) utterance.voice = localVoice;
      utterance.onend = () => {
        if (current.current === utterance) speakNext();
      };
      utterance.onerror = () => {
        if (current.current !== utterance) return;
        current.current = null;
        setState('idle');
        setError('Could not play this transcript. Check whether your browser has a speech voice available.');
      };
      current.current = utterance;
      synth.speak(utterance);
    }

    synth.resume();
    speakNext();
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Transcript playback">
      {state === 'idle' ? (
        <button type="button" className={control + ' inline-flex items-center gap-1.5'} onClick={start} disabled={!supported || !text.trim()}>
          <Volume2 size={15} aria-hidden="true" /> Read aloud
        </button>
      ) : (
        <>
          <button type="button" className={control} onClick={() => {
            if (state === 'paused') window.speechSynthesis.resume();
            else window.speechSynthesis.pause();
            setState(state === 'paused' ? 'playing' : 'paused');
          }}>{state === 'paused' ? 'Resume' : 'Pause'}</button>
          <button type="button" className={control} onClick={stop}>Stop</button>
        </>
      )}
      <label className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-blue-100">
        Speed
        <select className={control} value={rate} disabled={!supported || state !== 'idle'}
          onChange={event => setRate(Number(event.target.value))}>
          {[0.75, 1, 1.25, 1.5, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
        </select>
      </label>
      {!supported && <span className="text-xs">Your browser does not support Read aloud.</span>}
      {error && <span role="status" className="text-xs">{error}</span>}
    </div>
  );
}
