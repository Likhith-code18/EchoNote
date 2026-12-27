import {VoiceQuestion} from './VoiceQuestion';
import {SourceReplay} from '../views/LearningView';
import {clock,evidenceSegment,jumpTo,prepareTranscript} from '../../utils/workspace';
import { useEffect, useRef, useState } from 'react';
import { ReadAloud } from './ReadAloud';
import { spokenAnswer } from '../../utils/speech';
import { createPortal } from 'react-dom';
import { ArrowUp, BookOpen, Lightbulb, ListChecks, Sparkles, X, RotateCcw } from 'lucide-react';
import type { SessionRecord } from '../../types/stt';

const prompts = [
  ['Summarize', 'Summarize the recording in order and highlight the key takeaways.', ListChecks],
  ['Explain simply', 'Teach me the main idea like a student, step by step, with a simple example.', BookOpen],
  ['Suggest next steps', 'Identify the problem, then suggest practical next steps.', Lightbulb],
  ['Write a story', 'Write a short fictional story inspired by the transcript.', Sparkles],
] as const;

type Turn = {evidence:string[];question:string; answer:string; language:string; note:string};
export function AskAI({session}: {session: SessionRecord | null}) {
  const [open,setOpen] = useState(false);
  const [draft,setDraft] = useState('');
  const [turns,setTurns] = useState<Turn[]>([]);
  const [pending,setPending] = useState('');
  const [error,setError] = useState('');
  const [speaking,setSpeaking] = useState(false);
  const [voiceStatus,setVoiceStatus] = useState('');
  const [voiceDraft,setVoiceDraft] = useState(false);
  const auto = useRef(-1);
  const cancelMic = useRef(0);
  function close(){
    auto.current=-1;
    setSpeaking(false);setVoiceStatus('');
    setOpen(false);
  }
  const seen = useRef(false);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const transcript = session?.transcript.trim() ?? '';

  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    if (session?.status !== 'recording') return;
    setSpeaking(false);
    setVoiceStatus('');
  },[session?.status]);
  useEffect(()=>{
    if (open) { seen.current = true; input.current?.focus(); }
    else if (seen.current) trigger.current?.focus({preventScroll:true});
  },[open]);
  useEffect(()=>{
    const area = log.current;
    if (area) area.scrollTop = area.scrollHeight;
  },[turns,pending,open,error]);

  useEffect(()=>{
    if(open&&voiceDraft&&!speaking) input.current?.focus({preventScroll:true});
  },[open,voiceDraft,speaking]);
  function reset() {
    auto.current=-1;cancelMic.current++;setSpeaking(false);setVoiceStatus('');setVoiceDraft(false);
    request.current?.abort();
    request.current = null;
    setTurns([]); setDraft(''); setPending(''); setError('');
    input.current?.focus();
  }

  async function send(raw:string, byVoice=false) {
    const question = raw.trim();
    if (!question || request.current || speaking) return;
    auto.current=byVoice?turns.length:-1;
    const controller = new AbortController();
    request.current = controller;
    const timeout = AbortSignal.timeout(35000);
    setError(''); setPending(question); setDraft('');setVoiceDraft(false);
    try {
      const history = turns.slice(-2).flatMap(t=>[t.question.slice(0,600),t.answer.slice(0,600)]);
      const response = await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({question,...prepareTranscript(transcript,question),history}),
        signal:AbortSignal.any([controller.signal,timeout])});
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setError(response.status===429 ? 'Free AI limit reached. Please try again later.' :
          response.status===413 ? 'This transcript is too long. Try a shorter recording.' :
          'Ask AI is unavailable right now. Please try again.');
        setDraft(question);setVoiceDraft(byVoice);
        return;
      }
      const result = await response.json();
      if (typeof result.answer !== 'string' || !result.answer.trim()) throw new Error();
      if (!controller.signal.aborted) setTurns(previous=>[...previous,{question,evidence:Array.isArray(result.evidence) ? result.evidence.filter((quote:unknown)=>typeof quote==='string') : [],
        answer:result.answer,language:typeof result.language==='string' ? result.language : '',
        note:[result.excerptsOnly && 'Based on excerpts',result.partial && 'Answer cut short'].filter(Boolean).join(' · ')}]);
    } catch {
      if (!controller.signal.aborted) {
        setError(timeout.aborted ? 'Ask AI timed out. Your question is ready to retry.' : 'Could not reach Ask AI. Check your connection and retry.');
        setDraft(question);setVoiceDraft(byVoice);
      }
    } finally {
      if (request.current === controller) {
        request.current = null; setPending('');
      }
    }
  }

  return createPortal(<div className="echo-assistant">
    {!open ? <button ref={trigger} className="ask-trigger" onClick={()=>setOpen(true)}>
      <Sparkles size={18}/> Ask AI
    </button> : <section role="dialog" aria-label="Ask AI" className="ask-panel"
      onKeyDown={e=>{if(e.key==='Escape')close()}}>
      <header>
        <span className="ask-star"><Sparkles size={20}/></span>
        <div className="min-w-0 flex-1"><strong>Ask AI</strong>
          <p className="truncate" title={session?.title}>{session?.title || 'EchoNote help'}{session?.status==='recording' && ' · Live'}</p>
        </div>
        <button aria-label="Clear conversation" title="Clear conversation" onClick={reset}><RotateCcw size={16}/></button>
        <button aria-label="Close Ask AI" onClick={close}><X size={19}/></button>
      </header>
      <div ref={log} className="ask-log soft-scroll" aria-live="polite">
        {!turns.length && !pending && <>
          <h2>{transcript ? 'What would you like to know?' : 'How can I help?'}</h2>
          <p>{transcript ? 'Ask about the words in this transcript or choose a starting point.' :
            'Ask how to use EchoNote. To discuss a recording, upload a file or start recording in Transcribe.'}</p>
          <div className="ask-options">
            {transcript ? prompts.map(([title,q,Icon])=><button key={title} disabled={speaking} onClick={()=>void send(q)}><Icon size={16}/>{title}</button>) :
            ['How do I transcribe a video?', 'How do I record my voice?'].map(q=><button key={q} disabled={speaking} onClick={()=>void send(q)}>{q}</button>)}
          </div>
        </>}
        {turns.map((turn,i)=><article key={i}>
          <p className="ask-question" dir="auto">{turn.question}</p>
          {turn.note && <small>{turn.note}</small>}
          <div className="whitespace-pre-wrap" dir="auto" lang={turn.language || undefined}>{turn.answer.split(/(\*\*[^*]+\*\*)/g).map((part,k) =>
            k % 2 ? <strong key={k}>{part.slice(2,-2)}</strong> : part)}</div>
          {session && <details className="proof">
            <summary>Proof Mode · {turn.evidence.length} passages</summary>
            {!turn.evidence.length && <small>No matching quote returned. Check the transcript.</small>}
            {turn.evidence.map(quote=>{
              const part=evidenceSegment(session.segments,quote);
              return part?<div key={quote}><button onClick={()=>{close();jumpTo(part.index)}}>
                <b>{clock(part.start_seconds)}</b> “{quote}”
              </button>{part.start_seconds!=null&&<SourceReplay source={{id:session.id+'-'+part.index,label:session.title,text:part.text,
                audio:{id:session.id,second:part.start_seconds,chunk:session.source==='browser'?part.chunk_index:undefined}}}/>}</div>:<blockquote key={quote}>{quote}</blockquote>;
            })}
          </details>}
          <ReadAloud answer autoPlay={auto.current===i} text={spokenAnswer(turn.answer)} language={turn.language} />
        </article>)}
        {pending && <><p className="ask-question" dir="auto">{pending}</p><p role="status">Thinking…</p></>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        <form onSubmit={e=>{e.preventDefault();void send(draft,voiceDraft)}}>
          {session?.status!=='recording' && <VoiceQuestion key={cancelMic.current} disabled={!!pending}
            change={setSpeaking} statusChange={setVoiceStatus} error={setError}
            submit={text=>{setDraft(text);setVoiceDraft(true)}}/>}
          <textarea disabled={speaking} ref={input} dir="auto" rows={2} maxLength={800} value={draft} aria-label="Ask a question"
            placeholder={speaking?'Voice question…':transcript ? 'Ask about this transcript…' : 'Ask about EchoNote…'}
            onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{
              if(e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing){e.preventDefault();void send(draft,voiceDraft)}
            }}/>
          <button aria-label="Send question" disabled={!draft.trim() || !!pending || speaking}><ArrowUp size={19}/></button>
        </form>
        {(voiceStatus||(voiceDraft&&draft.trim()))&&<small role="status">{voiceStatus||'Review what we heard, then send.'}</small>}
        <small>Recording sends audio for transcription. Sending the question shares it and this chat’s context with the AI service.</small>
      </footer>
    </section>}
  </div>,document.body);
}
