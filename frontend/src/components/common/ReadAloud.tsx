import { neuralLanguages, speakers, neuralPlayer, prepareVoice } from '../../utils/neuralVoice';
import { indianVoices, playIndianVoice } from '../../utils/indianVoice';
import { matchVoice, speechLanguage, speechChunks } from '../../utils/speech';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';

const control = 'rounded-lg border border-blue-200 bg-white/90 px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-45 dark:border-blue-800 dark:bg-[#102443] dark:text-blue-100';

export function ReadAloud({ text, language, editor = false, answer = false, autoPlay = false }: { autoPlay?: boolean; text: string; language: string; editor?: boolean; answer?: boolean }) {
  const [state, setState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [rate, setRate] = useState(1);
  const [error, setError] = useState('');
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const player = useRef<ReturnType<typeof playIndianVoice> | null>(null);
  const native = typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined';

  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [choice, setChoice] = useState('');
  const target = useMemo(() => speechLanguage(text, language, navigator.language), [text, language]);
  const selected = voices.find(v => v.voiceURI === choice);
  const manual = choice.startsWith('built-in:') ? choice.slice(9) : '';
  const [progress, setProgress] = useState('');
  const [model, requested] = choice.split(':');
  const detected = target.split('-')[0].toLowerCase();
  const paired = answer && neuralLanguages.includes(detected) && detected !== 'en';
  const chosenSpeaker = speakers.find(id => id === model);
  const matchingSystemVoice = matchVoice(voices, target);
  const useNeuralByDefault = !choice && neuralLanguages.includes(detected) &&
    (detected !== 'en' || !native || (voices.length > 0 && !matchingSystemVoice));
  const speaker = chosenSpeaker ?? (paired || useNeuralByDefault ? 'satvik' : undefined);
  const neural = speaker ? (paired ? detected : requested || detected) : '';
  const voice = manual || speaker ? undefined : selected ?? matchingSystemVoice;
  const code = manual || target.split('-')[0].toLowerCase();
  const builtIn = !speaker && !voice && Object.hasOwn(indianVoices, code) ? code : '';
  const supported = native || !!builtIn || !!speaker;
  const missing = !speaker && !builtIn && !voice && voices.length > 0 && !!text.trim();

  useEffect(() => {
    if (!editor && !speaker) return;
    const network = (navigator as Navigator & {connection?: {saveData?: boolean}}).connection;
    if (network?.saveData) return;
    const timer = window.setTimeout(prepareVoice, 100);
    return () => clearTimeout(timer);
  }, [editor, speaker]);

  useEffect(() => {
    if (paired || !native) return;
    const synth = window.speechSynthesis;
    const refresh = () => setVoices([...synth.getVoices()]);
    refresh();
    synth.addEventListener('voiceschanged', refresh);
    return () => synth.removeEventListener('voiceschanged', refresh);
  }, [paired, native]);

  useEffect(() => {
    setState('idle');
    setError('');
    // All readers share the same worker and browser speech queue.
    const interrupt = () => {
      if (player.current || current.current) stop();
    };
    window.addEventListener('echonote:play', interrupt);
    return () => {
      window.removeEventListener('echonote:play', interrupt);
      player.current?.stop();
      player.current = null;
      if (current.current) {
        current.current = null;
        window.speechSynthesis.cancel();
      }
    };
  }, [text, language]);

  function stop() {
    player.current?.stop();
    player.current = null;
    if (current.current) {
      current.current = null;
      window.speechSynthesis.cancel();
    }
    setState('idle');
  }

  function start() {
    const content = text.trim();
    if (!supported || !content || current.current || player.current) return;
    window.dispatchEvent(new Event('echonote:play'));
    const synth = window.speechSynthesis;
    const chunks = speechChunks(content);
    let index = 0;
    let nativeStarted = false;
    setProgress('');
    setError('');
    setState('playing');

    function basic(lang: string) {
      player.current = playIndianVoice(lang, chunks, rate, message => {
        player.current = null;
        setState('idle');
        setError(message ?? '');
      });
    }

    function playNeural(lang: string, voiceId: typeof speakers[number]) {
      player.current = neuralPlayer(lang, voiceId, chunks, rate, (message, scheduled) => {
        player.current = null;
        if (message && !scheduled && !choice && !paired && indianVoices[lang]) {
          try {
            setProgress('Using basic voice');
            basic(lang);
            return;
          } catch {
            // Report the original error if a second audio context cannot open.
          }
        }
        setState('idle');
        setError(message ?? '');
      }, setProgress);
    }
    if (speaker || builtIn) {
      try {
        if (speaker) playNeural(neural, speaker);
        else basic(builtIn);
      } catch {
        setState('idle');
        setError('Built-in voices need a browser with Web Audio support.');
      }
      return;
    }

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
      utterance.onstart = () => {
        if (current.current === utterance) nativeStarted = true;
      };
      utterance.onend = () => {
        if (current.current === utterance) speakNext();
      };
      function nativeFailure() {
        if (current.current !== utterance) return;
        current.current = null;
        if (!choice && !nativeStarted && index === 1) {
          try {
            if (indianVoices[code]) {
              basic(code);
              return;
            }
            if (neuralLanguages.includes(code)) {
              playNeural(code, 'satvik');
              return;
            }
          } catch {
            // Keep the control available for a manual retry.
          }
        }
        setState('idle');
        setError('Playback failed. Choose another voice or check your connection for online voices.');
      }
      utterance.onerror = nativeFailure;
      current.current = utterance;
      try { synth.speak(utterance); }
      catch { nativeFailure(); }
    }

    synth.resume();
    speakNext();
  }

  const launch = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!autoPlay) return;
    const timer = window.setTimeout(()=>launch.current?.click(), 120);
    return () => clearTimeout(timer);
  }, [autoPlay]);

  return (
    <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full" role="group" aria-label={answer ? 'Answer playback' : editor ? 'Text playback' : 'Transcript playback'}>
      {paired ? (
        <label className="flex items-center gap-1.5 text-xs">
          <span className="sr-only">Voice</span>
          <select className={control} value={(speaker ?? 'satvik') + ':' + detected} disabled={state !== 'idle'}
            onChange={event => { setChoice(event.target.value); setError(''); }}>
            <option value={'satvik:' + detected}>Satvik</option>
            <option value={'charvi:' + detected}>Charvi</option>
          </select>
        </label>
      ) : (
        <label className="flex min-w-0 max-w-full items-center gap-2 text-xs text-slate-700 dark:text-blue-100">
          Voice
          <select className={control + (editor ? ' w-56 min-w-0' : ' w-36 min-w-0')} value={choice}
            disabled={state !== 'idle'} onChange={event => { setChoice(event.target.value); setError(''); }}>
            <option value="">Auto · {indianVoices[detected] ?? target}</option>
            {speakers.map(id => (
              <optgroup key={id} label={id === 'satvik' ? 'Satvik · Male' : 'Charvi · Female'}>
                {neuralLanguages.map(lang => (
                  <option key={lang} value={id + ':' + lang}>
                    {id === 'satvik' ? 'Satvik' : 'Charvi'} · {indianVoices[lang] ?? 'Indian English'}
                  </option>
                ))}
              </optgroup>
            ))}
            <optgroup label="Basic · on device">
              {Object.entries(indianVoices).map(([id, name]) =>
                <option key={id} value={'built-in:' + id}>{name} · Basic</option>)}
            </optgroup>
            {voices.map(v => <option key={v.voiceURI} value={v.voiceURI}>{v.name} · {v.lang}{v.localService ? '' : ' · Online'}</option>)}
          </select>
        </label>
      )}
      {state === 'idle' ? (
        <button ref={launch} type="button" className={editor ? 'order-1 inline-flex items-center gap-2 rounded-full bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 sm:ml-auto' : control + ' inline-flex items-center gap-1.5'} onClick={start} disabled={!supported || missing || !text.trim()}>
          <Volume2 size={15} aria-hidden="true" /> Read aloud
        </button>
      ) : (
        <>
          <button type="button" className={control} onClick={() => {
            if (player.current) {
              if (state === 'paused') player.current.resume();
              else player.current.pause();
            } else if (state === 'paused') window.speechSynthesis.resume();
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
      {paired && <span role="status" className="order-last text-xs">
        {indianVoices[detected]}{state !== 'idle' && ' · ' + (state === 'paused' ? 'Paused' : progress)}
      </span>}
      {!paired && speaker && <span role="status" className="order-last w-full text-xs">
        {speaker === 'satvik' ? 'Satvik' : 'Charvi'} · {indianVoices[neural] ?? 'Indian English'} · {state === 'idle' ? 'Voice files are cached after loading. Text stays on your device.' : state === 'paused' ? 'Paused' : progress}
      </span>}
      {builtIn && <span role="status" className="order-last w-full text-xs">Built-in {indianVoices[builtIn]} · {state === 'idle' ? 'First play loads voice files (up to 19 MB). Text stays on this device.' : state === 'paused' ? 'Paused' : 'Preparing or playing audio…'}</span>}
      {missing && <span role="status" className="order-last w-full text-xs">No {new Intl.DisplayNames('en', { type: 'language' }).of(target.split('-')[0]) ?? target} voice available. Add a speech voice in your device settings or choose another browser voice above.</span>}
      {voice && !voice.localService && !editor && <span className="w-full text-xs">Online voice · Your browser may send text to its voice provider.</span>}
      {!supported && <span className="text-xs">Choose a built-in voice to use Read aloud.</span>}
      {error && <span role="status" className="text-xs">{error}</span>}
    </div>
  );
}
