import {useEffect, useMemo, useRef, useState} from 'react';
import {BookOpen, Network, Languages, ListChecks, Clock3, Download, X, GraduationCap, ArrowRight, ChevronRight} from 'lucide-react';
import type {SessionRecord,TranscriptSegment} from '../../types/stt';
import {chapters,clock,jumpTo} from '../../utils/workspace';
import {downloadNotes} from '../../utils/notesPdf';
import {ReadAloud} from './ReadAloud';

type Guide = {
  summary:string;
  topics?:{name:string;detail:string;quote:string}[];
  cards?:{front:string;back:string}[];
  quiz?:{question:string;options:string[];correct:number;why:string}[];
  actions?:{task:string;owner:string;deadline:string}[];
  decisions?:string[];
};
type Result = {data:Guide;excerptsOnly:boolean};
const locales:Record<string,string>={en:'English',kn:'Kannada',hi:'Hindi',bn:'Bengali',ta:'Tamil',te:'Telugu',ml:'Malayalam',mr:'Marathi',gu:'Gujarati',pa:'Punjabi',or:'Odia'};
const tools = [
  ['study','Study Mode',GraduationCap],['map','Mind map',Network],['notes','Translation',Languages],
  ['meeting','Meeting assistant',ListChecks],['chapters','Chapters',Clock3],
] as const;
type Tool = typeof tools[number][0];
const descriptions = {
  study:'Review key ideas, flip flashcards and test yourself with a quiz.',
  map:'Explore the central idea and select a branch to read its revision note.',
  meeting:'Find decisions, assignments and deadlines mentioned in the recording.',
  notes:'Generate a translated summary and revision notes in the language you choose.',
};

export function Speaker({id,part}:{id:string;part:TranscriptSegment}){
  const key='echo-labels-'+id;
  const read=()=>{try{return JSON.parse(localStorage.getItem(key) || '{}')}catch{return {}}};
  const [label,setLabel]=useState(()=>read()?.[part.index] ?? part.speaker ?? '');
  return <select className="speaker-select" aria-label={'Speaker for segment '+(part.index+1)} title="Estimated by pitch. Correct the label if needed."
    value={label} onChange={e=>{
      const value=e.target.value;
      setLabel(value);
      try{localStorage.setItem(key,JSON.stringify({...read(),[part.index]:value}))}catch{/* tab only */}
    }}>
    <option value="">Unassigned</option>
    {Array.from({length:8},(_,i)=><option value={i+1} key={i}>Speaker {i+1}</option>)}
  </select>
}

function Practice({guide}:{guide:Guide}){
  const [index,setIndex]=useState(0);
  const [back,setBack]=useState(false);
  const [answers,setAnswers]=useState<Record<number,number>>({});
  const cards=guide.cards!,quiz=guide.quiz!;
  const count=Object.keys(answers).length;
  const score=quiz.filter((q,i)=>answers[i]===q.correct).length;
  return <>
    <h3>Flashcards · {index+1} of {cards.length}</h3>
    <button className="flip" onClick={()=>setBack(!back)}>
      <small>{back?'Answer':'Question'} · Tap to flip</small>
      {back?cards[index].back:cards[index].front}
    </button>
    <button className="link" onClick={()=>{setIndex((index+1)%cards.length);setBack(false)}}>Next card <ArrowRight size={15}/></button>
    <h3>Quiz · {count} of {quiz.length} answered</h3>
    {quiz.map((q,i)=><fieldset key={i}><legend>{i+1}. {q.question}</legend>
      {q.options.map((option,j)=><button key={j} disabled={answers[i]!=null}
        className={answers[i]==null?'':j===q.correct?'correct':j===answers[i]?'wrong':''}
        onClick={()=>setAnswers({...answers,[i]:j})}>{String.fromCharCode(65+j)}. {option}</button>)}
      {answers[i]!=null && <p role="status">{answers[i]===q.correct?'Correct.':'Review the highlighted answer.'} {q.why}</p>}
    </fieldset>)}
    {count===quiz.length && <div className="guide-summary"><b>Score · {score} / {quiz.length}</b>
      <button className="link" onClick={()=>setAnswers({})}>Try again</button></div>}
  </>
}

function MapView({guide}:{guide:Guide}){
  const [active,setActive]=useState(0);
  const topic=guide.topics![active];
  return <div className="idea-map">
    <div className="root-node"><Network size={20}/>{guide.summary}</div>
    <div className="branches">{guide.topics!.map((node,i)=><button key={i} aria-pressed={i===active}
      onClick={()=>setActive(i)}>{node.name}</button>)}</div>
    <div className="guide-summary" aria-live="polite"><b>{topic.name}</b><p>{topic.detail}</p></div>
  </div>
}

function Report({guide,mode,locale,limited,title}:{guide:Guide;mode:Tool;locale:string;limited:boolean;title:string}){
  const blocks:[string,string][]=[[limited?'Summary · excerpts only':'Summary',guide.summary]];
  for(const topic of guide.topics ?? []) {
    const source=topic.quote ? 'Source · “'+topic.quote+'”' : 'No matching quote returned';
    blocks.push([topic.name,topic.detail+'\n'+source]);
  }
  if(guide.decisions)blocks.push(['Decisions',guide.decisions.join('\n') || 'No explicit decisions found.']);
  for(const a of guide.actions ?? [])blocks.push([a.task,'Owner: '+(a.owner||'Unassigned')+'    Due: '+(a.deadline||'Not stated')]);
  return <>
    <div className="guide-row">
      <span>{locales[locale]} · {limited?'Based on excerpts':'Check against source'}</span>
      <button className="link" onClick={()=>void downloadNotes(title,blocks)}><Download size={15}/> Download PDF</button>
    </div>
    {mode==='map'?<MapView guide={guide}/>:<>
      <div className="guide-summary">{guide.summary}</div>
      <ReadAloud answer language={locale} text={guide.topics ? [guide.summary,...guide.topics.map(t=>t.detail)].join('\n') : blocks.map(b=>b[1]).join('\n')}/>
      {guide.topics?.map((t,i)=><div key={i} className="topic"><b>{t.name}</b><p>{t.detail}</p>
        <small>{t.quote?'Source · “'+t.quote+'”':'No matching quote returned'}</small></div>)}
      {mode==='study' && <Practice guide={guide}/>}
      {mode==='meeting' && <>
        <h3>Decisions</h3>
        {guide.decisions?.length?guide.decisions.map((d,i)=><p key={i}>• {d}</p>):<p>No explicit decisions found.</p>}
        <h3>Action items</h3>
        {guide.actions?.length?guide.actions.map((a,i)=><label className="topic action" key={i}>
          <input type="checkbox"/><span>{a.task}<small>{a.owner||'Unassigned'} · {a.deadline||'No deadline stated'}</small></span>
        </label>):<p>No assignments found.</p>}
      </>}
    </>}
  </>
}

export function Workspace({session}:{session:SessionRecord}){
  const modal=useRef<HTMLDialogElement>(null);
  const [mode,setMode]=useState<Tool>('study');
  const [locale,setLocale]=useState('en');
  const [results,setResults]=useState<Record<string,Result>>({});
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const task=mode==='map'?'study':mode;
  const key=task+locale;
  const result=results[key];
  const timeline=useMemo(()=>session.status==='recording'?[]:chapters(session.segments),[session.status,session.segments]);
  function select(tool:Tool){
    setMode(tool);setError('');
    if(!modal.current?.open)modal.current?.showModal();
    modal.current?.scrollTo(0,0);
  }
  async function generate(){
    if(request.current)return;
    const controller=new AbortController();
    request.current=controller;setBusy(key);setError('');
    try{
      const response=await fetch('/api/ask',{method:'POST',signal:controller.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({task,locale,transcript:session.transcript,question:'Create notes.'})});
      if(!response.ok)throw new Error(response.status===429?'Free AI quota is busy. Try again later.':
        response.status===413?'This recording exceeds the AI request limit. Try a shorter clip.':'Could not create notes. Try again.');
      const value=await response.json();
      if(!value.data)throw new Error('No notes received. Try again.');
      setResults(old=>({...old,[key]:value}));
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Try again.')}
    finally{request.current=null;setBusy('');}
  }
  if(!session.transcript.trim() || session.status==='recording')return null;
  return <div className="learn">
    <div className="tools-row">{tools.map(([id,name,Icon])=><button key={id} onClick={()=>select(id)}>
      <Icon size={16}/>{name}{id==='chapters' && ' · '+timeline.length}</button>)}</div>
    <small>Speaker labels are estimates by pitch. Select a label to correct it.</small>
    <dialog ref={modal} aria-label="Transcript tools" onClose={()=>window.dispatchEvent(new Event('echonote:play'))}>
      <div className="guide-top"><BookOpen size={22}/><strong>{session.title}</strong>
        <button aria-label="Close transcript tools" onClick={()=>modal.current?.close()}><X size={19}/></button></div>
      <div className="tools-row">{tools.map(([id,name,Icon])=><button key={id} aria-pressed={mode===id} onClick={()=>select(id)}>
        <Icon size={15}/>{name}</button>)}</div>
      {mode==='chapters'?<>
        <h2>Chapter timeline</h2><p>Choose a topic to jump to the transcript. Times are approximate.</p>
        {timeline.map(({first,title,count})=><button className="chapter" key={first.index} onClick={()=>{
          modal.current?.close();jumpTo(first.index);
        }}><time>{clock(first.start_seconds)}</time><span>{title}<small>{count} segment{count===1?'':'s'}</small></span><ChevronRight size={17}/></button>)}
      </>:<>
        <div className="guide-row"><h2>{tools.find(([id])=>id===mode)?.[1]}</h2>
          <select aria-label="Notes language" value={locale} onChange={e=>{setLocale(e.target.value);setError('')}}>
            {Object.entries(locales).map(([code,name])=><option key={code} value={code}>{name}</option>)}
          </select>
        </div>
        {result?<Report key={key} title={session.title} guide={result.data} mode={mode} locale={locale} limited={result.excerptsOnly}/>:<>
          <p>{descriptions[mode]}</p>
          <button className="generate" disabled={!!busy} onClick={()=>void generate()}>
            {busy?'Preparing notes…':mode==='meeting'?'Extract meeting notes':mode==='notes'?'Translate notes':mode==='map'?'Build mind map':'Create study kit'} <ArrowRight size={17}/>
          </button>
          <small>Uses your transcript with Groq. Generated notes stay here until you switch transcripts or leave this page.</small>
          {error && <p role="alert">{error}</p>}
        </>}
      </>}
    </dialog>
  </div>
}
