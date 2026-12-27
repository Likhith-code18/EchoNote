import {useEffect, useMemo, useRef, useState} from 'react';
import {BookOpen, Network, Languages, ListChecks, Clock3, Download, X, GraduationCap, ArrowRight, ChevronRight} from 'lucide-react';
import type {SessionRecord,TranscriptSegment} from '../../types/stt';
import {chapters,clock,jumpTo,prepareTranscript} from '../../utils/workspace';
import {downloadNotes} from '../../utils/notesPdf';
import {ReadAloud} from './ReadAloud';
import {transcriptPractice} from '../../utils/studyPractice';
import type {Flashcard, StudyQuestion} from '../../utils/studyPractice';
import {originalTopics,meetingExcerpts,translationPages} from '../../utils/toolResults';
import {loadValue,saveValue} from '../../utils/learningStore';

type Guide = {
  summary:string;
  topics?:{name:string;detail:string;quote:string}[];
  cards?:Flashcard[];
  quiz?:StudyQuestion[];
  actions?:{task:string;owner:string;deadline:string}[];
  decisions?:string[];
};
type Result = {data:Guide;excerptsOnly:boolean;localPractice?:boolean;sourceOnly?:boolean};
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
  notes:'Choose a target language to translate the transcript in order. The original stays available for comparison.',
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

function Practice({guide,attemptKey}:{guide:Guide;attemptKey:string}){
  const [index,setIndex]=useState(0);
  const [back,setBack]=useState(false);
  const [answers,setAnswers]=useState<Record<number,number>>({});
  const cards=guide.cards??[],quiz=guide.quiz??[];
  const card=cards[index];
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    let active=true;
    void loadValue<Record<number,number>>(attemptKey).then(value=>{
      if(active&&value){
        const valid=Object.fromEntries(Object.entries(value).filter(([index,selection])=>
          Number.isInteger(selection) && selection>=0 && selection<(guide.quiz?.[Number(index)]?.options.length??0)));
        setAnswers(valid);
      }
    }).catch(()=>{}).finally(()=>{if(active)setReady(true)});
    return ()=>{active=false};
  },[attemptKey,guide.quiz]);
  function saveAnswers(next:Record<number,number>) {
    setAnswers(next);
    void saveValue(attemptKey,next).catch(()=>{});
  }
  const count=Object.keys(answers).length;
  const score=quiz.filter((q,i)=>answers[i]===q.correct).length;
  return <>
    {card&&<>
    <h3>Flashcards · {index+1} of {cards.length}</h3>
    <button className="flip" onClick={()=>setBack(!back)}>
      <small>{back?'Answer':'Question'} · Tap to flip</small>
      {back?card.back:card.front}
    </button>
    {back&&card.quote&&<blockquote className="topic">{card.quote}</blockquote>}
    {cards.length>1&&<button className="link" onClick={()=>{setIndex((index+1)%cards.length);setBack(false)}}>Next card <ArrowRight size={15}/></button>}
    </>}
    {quiz.length>0&&<h3>Quiz · {count} of {quiz.length} answered</h3>}
    {quiz.map((q,i)=><fieldset key={i}><legend>{i+1}. {q.question}</legend>
      {q.options.map((option,j)=><button key={j} disabled={!ready||answers[i]!=null}
        className={answers[i]==null?'':j===q.correct?'correct':j===answers[i]?'wrong':''}
        onClick={()=>saveAnswers({...answers,[i]:j})}>{String.fromCharCode(65+j)}. {option}</button>)}
      {answers[i]!=null && <p role="status">{answers[i]===q.correct?'Correct.':'Review the highlighted answer.'} {q.why}{q.quote&&<small>Source · {q.quote}</small>}</p>}
    </fieldset>)}
    {quiz.length>0 && count===quiz.length && <div className="guide-summary"><b>Score · {score} / {quiz.length}</b>
      <button className="link" onClick={()=>saveAnswers({})}>Try again</button></div>}
  </>
}

function MapView({guide}:{guide:Guide}){
  const [active,setActive]=useState(0);
  const topic=guide.topics![active];
  return <div className="idea-map">
    <div className="root-node"><Network size={20}/>{guide.summary}</div>
    <div className="branches">{guide.topics!.map((node,i)=><button key={i} aria-pressed={i===active}
      onClick={()=>setActive(i)}>{node.name}</button>)}</div>
    <div className="guide-summary" aria-live="polite"><b>{topic.name}</b><p>{topic.detail}</p>
      {topic.quote&&<small>Source · “{topic.quote}”</small>}</div>
  </div>
}

function Report({guide,mode,locale,limited,title,attemptKey}:{guide:Guide;mode:Tool;locale:string;limited:boolean;title:string;attemptKey:string}){
  const [pdfError,setPdfError]=useState('');
  const blocks:[string,string][]=mode==='notes'?[]:[[limited?'Summary · excerpts only':'Summary',guide.summary]];
  for(const topic of guide.topics ?? []) {
    if(mode==='notes'){blocks.push([topic.name,topic.detail]);continue}
    const source=topic.quote ? 'Source · “'+topic.quote+'”' : 'No matching quote returned';
    blocks.push([topic.name,topic.detail+'\n'+source]);
  }
  if(guide.decisions)blocks.push(['Decisions',guide.decisions.join('\n') || 'No explicit decisions found.']);
  for(const a of guide.actions ?? [])blocks.push([a.task,'Owner: '+(a.owner||'Unassigned')+'    Due: '+(a.deadline||'Not stated')]);
  return <>
    <div className="guide-row">
      <span>{locales[locale]} · {limited?'Based on excerpts':'Check against source'}</span>
      <button className="link" onClick={()=>{
        setPdfError('');void downloadNotes(title,blocks).catch(()=>setPdfError('Could not download the PDF. Try again.'));
      }}><Download size={15}/> Download PDF</button>
    </div>
    {pdfError&&<p role="alert">{pdfError}</p>}
    {mode==='map'?<MapView guide={guide}/>:mode==='notes'?<>
      <ReadAloud answer language={locale} text={guide.topics!.map(topic=>topic.detail).join('\n')}/>
      {guide.topics!.map((topic,i)=><article className="topic" key={i}>
        <b>{topic.name}</b><p lang={locale} dir="auto" className="whitespace-pre-wrap">{topic.detail}</p>
        <details><summary>Original transcript</summary><p dir="auto">{topic.quote}</p></details>
      </article>)}
    </>:<>
      <div className="guide-summary">{guide.summary}</div>
      <ReadAloud answer language={locale} text={guide.topics ? [guide.summary,...guide.topics.map(t=>t.detail)].join('\n') : blocks.map(b=>b[1]).join('\n')}/>
      {guide.topics?.map((t,i)=><div key={i} className="topic"><b>{t.name}</b><p>{t.detail}</p>
        <small>{t.quote?'Source · “'+t.quote+'”':'No matching quote returned'}</small></div>)}
      {mode==='study' && (!guide.cards?.length||!guide.quiz?.length) && <small>Only exercises with usable transcript evidence are shown.</small>}
      {mode==='study' && <Practice guide={guide} attemptKey={attemptKey}/>}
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

export function Workspace({session,onStudy}:{session:SessionRecord;onStudy:(id:string)=>void}){
  const modal=useRef<HTMLDialogElement>(null);
  const [mode,setMode]=useState<Tool>('study');
  const [locale,setLocale]=useState('en');
  const [results,setResults]=useState<Record<string,Result>>({});
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [target,setTarget]=useState('');
  const request=useRef<AbortController|null>(null);
  const pendingPages=useRef(new Map<string,NonNullable<Guide['topics']>>());
  useEffect(()=>()=>request.current?.abort(),[]);
  const lang=mode==='notes'?target:locale;
  const key=(mode==='notes'?'translate':mode)+lang;
  const prefix='guide/'+session.id+'/';
  const storageKey=prefix+key;
  const result=results[key];
  const timeline=useMemo(()=>chapters(session.segments),[session.segments]);
  const pages=useMemo(()=>translationPages(session.transcript),[session.transcript]);
  const canJump=session.segments.some(segment=>segment.text.trim());

  function cancel(){
    request.current?.abort();
    request.current=null;
    setBusy('');
    setError('');
  }
  function select(tool:Tool){
    if(!modal.current?.open)modal.current?.showModal();
    else if(tool===mode)return;
    cancel();
    setMode(tool);
    modal.current?.scrollTo(0,0);
    if(tool==='map'||tool==='meeting')void generate(tool,locale);
    if(tool==='notes'&&target&&!results['translate'+target])void generate(tool,target);
  }
  async function generate(task:Exclude<Tool,'chapters'>,language:string,refresh=false){
    if(request.current||!language)return;
    const id=(task==='notes'?'translate':task)+language;
    const cache=prefix+id;
    const controller=new AbortController();
    request.current=controller;
    setBusy('Preparing '+tools.find(([code])=>code===task)?.[1]+'…');
    setError('');
    async function ask(input:ReturnType<typeof prepareTranscript>){
      const timeout=window.setTimeout(()=>controller.abort('timeout'),30000);
      try{
        const response=await fetch('/api/ask',{method:'POST',signal:controller.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({task:task==='notes'?'translate':task,locale:language,...input,question:descriptions[task]})});
      if(!response.ok)throw new Error(response.status===429?'The free service is busy. Wait a minute and retry.':
        response.status===413?'The request is too large. Try a shorter recording.':
        response.status===422?'Could not confirm the result against the recording.':
        response.status===503?'The AI service is temporarily unavailable.':'The request failed. Please try again.');
      return await response.json();
      }finally{clearTimeout(timeout)}
    }
    try{
      let value:Result|undefined=results[id];
      if(!refresh&&!value) value=await loadValue<Result>(cache).catch(()=>undefined);
      if(controller.signal.aborted)return;
      if(!refresh&&value?.data?.summary&&
        (task!=='notes'||value.data.topics?.map(t=>t.quote).join('')===session.transcript.trim())&&
        (task!=='map'||value.data.topics?.length)&&
        (task!=='study'||value.data.cards?.length||value.data.quiz?.length)){
        setResults(old=>({...old,[id]:value!}));
        return;
      }
      if(task==='notes'){
        const translated=pendingPages.current.get(id)??[];
        pendingPages.current.set(id,translated);
        while(translated.length<pages.length){
          const page=pages[translated.length];
          setBusy('Translating part '+(translated.length+1)+' of '+pages.length+'…');
          const response=await ask({transcript:page,excerptsOnly:false});
          if(controller.signal.aborted)return;
          const detail=response.data?.translation;
          if(typeof detail!=='string'||!detail.trim()||response.excerptsOnly)throw Error('Incomplete translation. Retry this part.');
          translated.push({name:locales[language]+' · '+(translated.length+1)+' / '+pages.length,detail,quote:page});
        }
        value={data:{summary:locales[language],topics:translated},excerptsOnly:false};
        pendingPages.current.delete(id);
      }else{
        value=await ask(prepareTranscript(session.transcript,'')) as Result;
        if(controller.signal.aborted)return;
        if(!value.data?.summary || (task==='map' && !value.data.topics?.length))throw Error('No usable notes received.');
        if(task==='study'&&!value.data.cards?.length&&!value.data.quiz?.length)throw Error('No usable exercises received.');
      }
      const result=value;
      setResults(old=>({...old,[id]:result}));
      void saveValue(cache,result).catch(()=>{});
    }catch(e){
      if(controller.signal.aborted&&controller.signal.reason!=='timeout')return;
      const message=e instanceof Error?e.message:'Please try again.';
      const fallback=(data:Guide)=>setResults(old=>({...old,[id]:{data,excerptsOnly:false,sourceOnly:true}}));
      if(task==='map')fallback(originalTopics(session.transcript));
      if(task==='meeting')fallback(meetingExcerpts(session.transcript));
      if(task==='study'){
        const excerpts=session.segments.map(part=>part.text).filter(Boolean).join('\n');
        const practice=transcriptPractice(excerpts||session.transcript);
        if(practice.cards.length){
          setResults(old=>({...old,[id]:{
            data:{summary:'Fill in the missing words using the original transcript.',...practice},
            excerptsOnly:false,localPractice:true,
          }}));
          return;
        }
      }
      setError(controller.signal.reason==='timeout'?'The request timed out. Try again.':message);
    }
    finally{if(request.current===controller){request.current=null;setBusy('')}}
  }
  useEffect(()=>{
    if(mode!=='study')return;
    let active=true;
    void loadValue<Result>(storageKey).then(value=>{
      if(active&&value&&!request.current)setResults(old=>({...old,[key]:old[key]??value}));
    }).catch(()=>{});
    return ()=>{active=false};
  },[storageKey,key,mode]);
  function closeTools(){
    cancel();
    window.dispatchEvent(new Event('echonote:play'));
  }
  if(!session.transcript.trim() || session.status==='recording')return null;
  return <div className="learn">
    <button type="button" className="transcript-tools-button" aria-haspopup="dialog" onClick={()=>select('study')}>
      <BookOpen size={16}/> Transcript tools <ChevronRight size={15}/>
    </button>
    <button type="button" className="studio-entry" onClick={()=>onStudy(session.id)}>
      <GraduationCap size={17}/> Learning Studio
    </button>
    <dialog ref={modal} aria-label="Transcript tools" onClose={closeTools}>
      <div className="guide-top"><BookOpen size={22}/><strong>{session.title}</strong>
        <button aria-label="Close transcript tools" onClick={()=>modal.current?.close()}><X size={19}/></button></div>
      <div className="tools-row" role="group" aria-label="Choose a transcript tool">{tools.map(([id,name,Icon])=><button key={id} aria-pressed={mode===id} onClick={()=>select(id)}>
        <Icon size={15}/>{name}</button>)}</div>
      {mode==='chapters'?<>
        <h2>Chapter timeline</h2>
        {!canJump?<div className="guide-summary"><p>This recording has no segment timestamps. Here's the saved text.</p>
          <blockquote>{session.transcript}</blockquote></div>:<p>Tap a timestamp to open that passage. Short clips use segment markers.</p>}
        {timeline.map(({first,title,count})=><button className="chapter" key={first.index} onClick={()=>{
          modal.current?.close();jumpTo(first.index);
        }}><time>{clock(first.start_seconds)}</time><span>{title}<small>{count} segment{count===1?'':'s'}</small></span><ChevronRight size={17}/></button>)}
      </>:<>
        <div className="guide-row"><h2>{tools.find(([id])=>id===mode)?.[1]}</h2>
          <select aria-label={mode==='notes'?'Translate into':'Notes language'} value={lang} onChange={e=>{
            const next=e.target.value;
            cancel();
            if(mode==='notes')setTarget(next);
            else setLocale(next);
            if(mode!=='study'&&next)void generate(mode,next);
          }}>
            {mode==='notes'&&<option value="">Translate into…</option>}
            {Object.entries(locales).map(([code,name])=><option key={code} value={code}>{name}</option>)}
          </select>
        </div>
        {busy&&<div className="guide-summary" role="status">{busy}
          <button className="link" type="button" onClick={cancel}>Cancel</button></div>}
        {error&&<p role="alert">{error}</p>}
        {result?.sourceOnly&&<p role="status">Showing original transcript excerpts in the recording language.
          {mode==='meeting'&&' Check the highlighted passages for possible commitments.'}</p>}
        {result?.localPractice?<div>
          <p className="guide-summary" role="status">AI study kit unavailable. These fill-in-the-blank exercises use the original transcript and its language.</p>
          <Practice guide={result.data} attemptKey={storageKey+'/local-attempt'}/>
          <button className="link" type="button" disabled={!!busy} onClick={()=>{
            setResults(old=>{const next={...old};delete next[key];return next});
            void generate('study',lang,true);
          }}>Retry AI study kit</button>
        </div>:result?<Report key={key} title={session.title} guide={result.data} mode={mode} locale={result.sourceOnly?'en':lang} limited={result.excerptsOnly} attemptKey={storageKey+'/attempt'}/>:<>
          {!busy&&<>
          <p>{descriptions[mode]}</p>
          {lang&&<button className="generate" onClick={()=>void generate(mode,lang)}>
            {mode==='meeting'?'Extract meeting notes':mode==='notes'?'Translate transcript':mode==='map'?'Build mind map':'Create study kit'} <ArrowRight size={17}/>
          </button>}
          </>}
        </>}
        {result?.sourceOnly&&<button className="link" disabled={!!busy} onClick={()=>void generate(mode,lang,true)}>Retry AI generation</button>}
      </>}
      <button className="link studio-cta" type="button" onClick={()=>{modal.current?.close();onStudy(session.id)}}>
        <GraduationCap size={17}/> Open Learning Studio for AI Viva, Exam Prep and tutoring <ArrowRight size={15}/>
      </button>
    </dialog>
  </div>
}
