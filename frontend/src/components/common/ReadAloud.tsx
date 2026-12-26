import { matchVoice, speechLanguage } from '../../utils/speech';
import { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';

const control = 'rounded-lg border border-blue-200 bg-white/90 px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-45 dark:border-blue-800 dark:bg-[#102443] dark:text-blue-100';

export function ReadAloud({ text, language, editor = false }: { text: string; language: string; editor?: boolean }) {
  const [state, setState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [rate, setRate] = useState(1);
  const [error, setError] = useState('');
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const supported = typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined';

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [choice, setChoice] = useState('');
  const target = speechLanguage(text, language, navigator.language);
  const selected = voices.find(v => v.voiceURI === choice);
  const voice = selected ?? matchVoice(voices, target);
  const missing = !voice && voices.length > 0 && !!text.trim();

  useEffect(() => {
    if (!supported) return;
    const synth = window.speechSynthesis;
    const refresh = () => setVoices([...synth.getVoices()]);
    refresh();
    synth.addEventListener('voiceschanged', refresh);
    return () => synth.removeEventListener('voiceschanged', refresh);
  }, [supported]);

  useEffect(() => {
    setState('idle');
    setError('');
    return () => {
      if (current.current) {
        current.current = null;
        window.speechSynthesis.cancel();
      }
    };
  }, [text, language]);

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
    const chunks = (content.match(/.{1,200}(?:\s|$)|.{1,200}/gsu) ?? [content]).filter(part => part.trim());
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
      utterance.lang = voice?.lang.replaceAll('_', '-') || target;
      if (voice) utterance.voice = voice;
      utterance.onend = () => {
        if (current.current === utterance) speakNext();
      };
      utterance.onerror = () => {
        if (current.current !== utterance) return;
        current.current = null;
        setState('idle');
        setError('Playback failed. Choose another voice or check your connection for online voices.');
      };
      current.current = utterance;
      synth.speak(utterance);
    }

    synth.resume();
    speakNext();
  }

  return (
    <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full" role="group" aria-label={editor ? 'Text playback' : 'Transcript playback'}>
      <label className="flex min-w-0 max-w-full items-center gap-2 text-xs text-slate-700 dark:text-blue-100">
        Voice
        <select className={control + (editor ? ' w-56 min-w-0' : ' w-36 min-w-0')} value={selected?.voiceURI ?? ''}
          disabled={!supported || state !== 'idle'} onChange={event => { setChoice(event.target.value); setError(''); }}>
          <option value="">Auto · {voice && !selected ? voice.lang : target}</option>
          {voices.map(v => <option key={v.voiceURI} value={v.voiceURI}>{v.name} · {v.lang}{v.localService ? '' : ' · Online'}</option>)}
        </select>
      </label>
      {state === 'idle' ? (
        <button type="button" className={editor ? 'order-1 inline-flex items-center gap-2 rounded-full bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 sm:ml-auto' : control + ' inline-flex items-center gap-1.5'} onClick={start} disabled={!supported || missing || !text.trim()}>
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
      {missing && <span role="status" className="order-last w-full text-xs">No {new Intl.DisplayNames('en', { type: 'language' }).of(target.split('-')[0]) ?? target} voice available. Add a speech voice in your device settings or choose another browser voice above.</span>}
      {voice && !voice.localService && !editor && <span className="w-full text-xs">Online voice · Your browser may send text to its voice provider.</span>}
      {!supported && <span className="text-xs">Your browser does not support Read aloud.</span>}
      {error && <span role="status" className="text-xs">{error}</span>}
    </div>
  );
}
