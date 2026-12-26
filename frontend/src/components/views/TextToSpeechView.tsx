import { useState } from 'react';
import { AudioLines } from 'lucide-react';
import { ReadAloud } from '../common/ReadAloud';

export function TextToSpeechView() {
  const [text, setText] = useState('');
  return (
    <section className="mx-auto w-full max-w-3xl py-6 text-[#122851] dark:text-blue-50 md:py-12">
      <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight">
        <AudioLines size={32} className="text-blue-500" /> Text to Speech
      </h1>
      <p className="mt-3 mb-6 text-sm text-slate-600 dark:text-blue-200">Type or paste text, then choose a voice and speed.</p>
      <div className="rounded-3xl border border-blue-200 bg-white/90 p-5 shadow-xl shadow-blue-900/5 dark:border-blue-900 dark:bg-[#0d1f3c] md:p-7">
        <div className="mb-3 flex items-center justify-between text-sm font-medium">
          <label htmlFor="speech-text">Your text</label>
          <button type="button" className="text-blue-600 disabled:opacity-40 dark:text-blue-300" disabled={!text} onClick={() => setText('')}>Clear</button>
        </div>
        <textarea id="speech-text" dir="auto" value={text} onChange={event => setText(event.target.value)}
          placeholder="Start typing or paste your text here…"
          className="block min-h-60 w-full resize-y rounded-2xl border border-blue-200 bg-blue-50/50 p-4 text-base leading-7 focus:outline-2 focus:outline-blue-500 dark:border-blue-800 dark:bg-[#102443]" />
        <div className="my-3 text-right text-xs text-slate-500 dark:text-blue-200">{text.length.toLocaleString()} characters</div>
        <ReadAloud text={text} language="" editor />
      </div>
      <p className="mt-4 text-sm text-slate-600 dark:text-blue-200">Choose a browser voice or a built-in Indian language voice. Online voices may send text to their provider.</p>
    </section>
  );
}
