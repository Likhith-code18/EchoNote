import {useEffect,useMemo,useRef,useState} from 'react';
import {BookOpen,Mic,Play,Upload} from 'lucide-react';
import type {SessionRecord} from '../../types/stt';
import {groqMode} from '../../api/browserMode';
import {VoiceQuestion} from '../common/VoiceQuestion';
import {ReadAloud} from '../common/ReadAloud';
import {addReview,audioKey,chooseSources,formatSeconds,learn,loadValue,locales,removeDocument,sessionSources,splitSource,updateValue} from '../../utils/learningStore';
import type {Answer,Bookmark,DocumentSource,LearningTask,Locale,Review,Source} from '../../utils/learningStore';

const names={library:'Second Brain',viva:'AI Viva',teach:'Teach Me Back',exam:'Exam Prep',tutor:'Personal Tutor',doubt:'Doubt Bookmarks'} as const;
type Mode=keyof typeof names|'review';
const prompts={
  library:'Compare the main ideas across these sources.',
  viva:'Ask the first oral exam question.',
  teach:'Evaluate my explanation using the selected sources.',
  exam:'Create a mock exam with coverage notes, marks and source-backed answers.',
  tutor:'Explain the main idea with an example and check my understanding.',
  doubt:'Explain the bookmarked passage.',
};

export function SourceReplay({source}:{source:Source}) {
  const [clip,setClip]=useState<{url:string;offset:number}|null>(null);
  const [error,setError]=useState('');
  const url=useRef('');
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++;URL.revokeObjectURL(url.current)},[source.id]);
  if(!source.audio)return null;
  const evidence=source.audio;
  async function replay() {
    const current=++generation.current;
    setError('');
    try{
      const original=await loadValue<Blob>(audioKey(evidence.id));
      const slice=evidence.chunk==null?undefined:await loadValue<{blob:Blob;start:number}>(audioKey(evidence.id,evidence.chunk));
      const blob=original??slice?.blob;
      if(!blob)throw Error('Original audio is unavailable in this browser.');
      if(current!==generation.current)return;
      URL.revokeObjectURL(url.current);
      url.current=URL.createObjectURL(blob);
      setClip({url:url.current,offset:Math.max(0,evidence.second-(original?0:slice?.start??0))});
    }catch(e){if(current===generation.current)setError(e instanceof Error?e.message:'Could not open audio.')}
  }
  return <div>
    <button type="button" className="link" onClick={()=>void replay()}><Play size={15}/> Replay at {formatSeconds(evidence.second)}</button>
    {clip&&<audio key={clip.url} className="max-w-full" controls preload="metadata" src={clip.url} onLoadedMetadata={e=>{
      const player=e.currentTarget;player.currentTime=Math.min(clip.offset,player.duration||clip.offset);void player.play().catch(()=>{});
    }} onError={()=>setError('This browser cannot replay the original file.')}/>}
    {error&&<p role="status">{error}</p>}
  </div>;
}

export function LearningView({sessions,onOpen,startWithDoubts,initialSource}:{initialSource:string;sessions:SessionRecord[];onOpen:(id:string)=>void;startWithDoubts:boolean}) {
  const [mode,setMode]=useState<Mode>(startWithDoubts?'doubt':'library');
  const [locale,setLocale]=useState<Locale>('en');
  const [level,setLevel]=useState('Beginner');
  const [docs,setDocs]=useState<DocumentSource[]>([]);
  const [ready,setReady]=useState(false);
  const [reviews,setReviews]=useState<Review[]>([]);
  const [marks,setMarks]=useState<(Bookmark&{session:SessionRecord})[]>([]);
  const [selected,setSelected]=useState<string[]>(initialSource?[initialSource]:[]);
  const [role,setRole]=useState('Reference');
  const [question,setQuestion]=useState('');
  const [viva,setViva]=useState('');
  const [result,setResult]=useState<{answer:Answer;sources:Source[];initialViva:boolean}|null>(null);
  const [cut,setCut]=useState(false);
  const [reveal,setReveal]=useState(false);
  const [busy,setBusy]=useState('');
  const [voice,setVoice]=useState(false);
  const [error,setError]=useState('');
  const [bookmark,setBookmark]=useState('');
  const [examMinutes,setExamMinutes]=useState(20);
  const [examStyle,setExamStyle]=useState('Timed mock');
  const [editing,setEditing]=useState<{doc:string;index:number;text:string}|null>(null);
  const [examEnd,setExamEnd]=useState(0);
  const [examAnswers,setExamAnswers]=useState<Record<number,string>>({});
  const [examFeedback,setExamFeedback]=useState<Record<number,Answer>>({});
  const [now,setNow]=useState(Date.now());
  const request=useRef<AbortController|null>(null);
  const mounted=useRef(false);
  useEffect(()=>{
    mounted.current=true;
    void Promise.all([loadValue<DocumentSource[]>('documents'),loadValue<Review[]>('reviews')])
      .then(([d,r])=>{if(mounted.current){setDocs(d??[]);setReviews(r??[]);setReady(true)}})
      .catch(()=>{if(mounted.current)setError('Browser storage is unavailable.')});
    return ()=>{mounted.current=false;request.current?.abort()};
  },[]);
  useEffect(()=>{
    let active=true;
    void Promise.all(sessions.filter(s=>s.status!=='recording').map(async session=>
      (await loadValue<Bookmark[]>('doubts/'+session.id)??[]).map(mark=>({...mark,session}))))
      .then(all=>{if(active)setMarks(all.flat())}).catch(()=>{});
    return ()=>{active=false};
  },[sessions]);
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),examEnd?1000:30000);
    return ()=>clearInterval(timer);
  },[examEnd]);
  const available=useMemo(()=>[
    ...sessions.filter(s=>s.status!=='recording'&&s.transcript.trim()).map(s=>({id:s.id,name:s.title,role:'Recording',sources:sessionSources(s)})),
    ...docs.map(d=>({...d,sources:d.parts.flatMap((part,i)=>splitSource(part.text).map((text,j)=>({
      id:d.id+'-'+i+'-'+j,label:d.name+' · '+d.role+' · '+part.label,text,
    })))})),
  ],[sessions,docs]);
  const chosen=available.filter(d=>selected.includes(d.id));
  const enabled=selected.length?chosen:available;
  const selectedBookmark=marks.find(mark=>mark.id===bookmark);
  const due=reviews.filter(r=>r.due<=now);
  function select(next:Mode) {
    if(next===mode)return;
    setMode(next);setResult(null);setViva('');setQuestion('');setError('');setReveal(false);setExamEnd(0);setExamAnswers({});setExamFeedback({});
  }
  async function ingest(file:File) {
    setBusy('Reading file…');setError('');
    try{
      const {readDocument}=await import('../../utils/sourceImport');
      const doc=await readDocument(file,role,locale);
      const next=await updateValue<DocumentSource[]>('documents',[],old=>[...old,doc]);
      if(mounted.current)setDocs(next);
    }catch(e){if(mounted.current)setError(e instanceof Error?e.message:'Could not read document.')}
    finally{if(mounted.current)setBusy('')}
  }
  async function remove(id:string) {
    setBusy('Removing source…');setError('');
    try{
      const saved=await removeDocument(id);
      setDocs(saved.documents);setReviews(saved.reviews);
      if(editing?.doc===id)setEditing(null);
      setSelected(old=>old.filter(x=>x!==id));setResult(null);
    }catch{setError('Could not remove the document.')}
    finally{setBusy('')}
  }
  async function run(input=question) {
    if(!groqMode||mode==='review'||request.current)return;
    const mark=selectedBookmark;
    let all=enabled.flatMap(d=>d.sources);
    if(mode==='doubt'){
      all=mark?sessionSources({...mark.session,segments:mark.session.segments.filter(p=>
        (p.end_seconds??0)>Math.max(0,mark.second-45)&&(p.start_seconds??Infinity)<=mark.second),transcript:''}):[];
    }
    const q=input.trim();
    if(mode==='teach'&&!q){setError('Type or record your explanation first.');return}
    const examRequest:Record<string,string>={
      'Timed mock':prompts.exam,
      'Syllabus coverage':'Map the syllabus against these recording and document excerpts. Distinguish covered topics from topics for which evidence is missing.',
      'Past-paper trends':'List repeated topics found in the supplied past-paper excerpts. Cite the paper and marks when explicit. Label counts as counts in these excerpts and never predict future exams.',
      'Marks-based answers':'Draft supported answers at the marks levels requested by the learner. If no level is requested, offer a short and a longer answer.',
      'Revision plan':'Create a revision timetable and a short last-minute review. Use a stated exam date only. Prioritize source-backed knowledge gaps.',
      'Formula and diagram practice':'Extract formulas with variables, units and assumptions. Create diagram-labeling prompts grounded in source descriptions. State when a visual cannot be reconstructed from text.',
    };
    const sourceQuestion=mode==='viva'&&viva?'Examiner question: '+viva.slice(0,300)+'\nStudent response: '+q.slice(0,450):
      (mode==='exam'?(examRequest[examStyle]+(q?'\nFocus: '+q:'')):(q||prompts[mode]))+
      (mode==='tutor'?'\nLearner level: '+level+(due.length?
        '\nTopics due for review: '+due.slice(0,3).map(r=>r.topic.slice(0,60)).join(', '):''):'');
    const sources=chooseSources(all,sourceQuestion);
    const controller=new AbortController();request.current=controller;
    setBusy('Checking sources…');setError('');
    try{
      const answer=await learn(mode as LearningTask,locale,sourceQuestion,sources,controller.signal,mode==='viva'&&!viva);
      if(controller.signal.aborted)return;
      if(mode==='exam' && examStyle==='Timed mock' && !answer.sections.length && result?.answer.sections.length){
        setError('The new mock exam could not be generated. Your current exam is still available.');
        return;
      }
      setReveal(false);setExamAnswers({});setExamFeedback({});
      setResult({answer,sources,initialViva:mode==='viva'&&!viva});setCut(sources.length<all.length);
      if(mode==='viva'&&answer.status==='supported'){
        const next=answer.followUp||(!viva?answer.sections[0]?.heading:'');
        if(next){setViva(next);setQuestion('')}
      }
      if(mode==='exam'&&examStyle==='Timed mock'&&answer.sections.length){const start=Date.now();setNow(start);setExamEnd(start+examMinutes*60000)}
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Could not generate an answer.')}
    finally{if(request.current===controller){request.current=null;if(mounted.current)setBusy('')}}
  }
  async function gradeExam(index:number,source:Source,heading:string) {
    if (!groqMode || request.current || !examAnswers[index]?.trim()) return;
    const controller=new AbortController();request.current=controller;
    setBusy('Reviewing answer…');setError('');
    try{
      const prompt='Review this mock exam answer against the source. Question: '+heading.slice(0,280)+
        '\nStudent answer: '+examAnswers[index].slice(0,440);
      const feedback=await learn('teach',locale,prompt,[source],controller.signal);
      if(!controller.signal.aborted)setExamFeedback(old=>({...old,[index]:feedback}));
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Could not review the answer.')}
    finally{request.current=null;if(mounted.current)setBusy('')}
  }
  async function remember(source:Source,topic:string,recalled:boolean) {
    setBusy('Saving review…');setError('');
    try{
      const time=Date.now();
      const next=await updateValue<Review[]>('reviews',[],current=>{
        const existing=current.find(item=>item.key===source.id+'/'+topic);
        if(mode!=='review'&&existing)return current;
        const scheduled=addReview(current,source,topic,recalled,time);
        if(mode!=='review')scheduled[scheduled.length-1].due=time;
        return scheduled;
      });
      setReviews(next);setNow(time);
    }catch{setError('Could not save this review.')}
    finally{setBusy('')}
  }
  return <section className="learn learning-studio">
    <header><BookOpen size={24}/><h1>Learning Studio</h1>{initialSource&&<p className="guide-summary">Selected recording · {available.find(d=>d.id===initialSource)?.name??"Unavailable"}</p>}<p>Work with your recordings and documents. Select sources to narrow an answer.</p></header>
    <nav className="tools-row" aria-label="Learning tools">
      {(Object.entries(names) as [keyof typeof names,string][]).map(([id,label])=>
        <button key={id} disabled={!!busy||voice} aria-pressed={mode===id} onClick={()=>select(id)}>{label}</button>)}
      <button disabled={!!busy||voice} aria-pressed={mode==='review'} onClick={()=>select('review')}>Daily Review · {due.length}</button>
    </nav>
    {mode!=='review'&&<div className="learning-grid">
      <aside className="topic">
        <h2>Sources</h2>
        <label>Document type <select disabled={!!busy} value={role} onChange={e=>setRole(e.target.value)}>
          {['Reference','Syllabus','Past paper','Handwritten notes'].map(v=><option key={v}>{v}</option>)}
        </select></label>
        <label className="learning-upload"><Upload size={16}/> Import file
          <input type="file" aria-label="Import study document" disabled={!ready||!!busy||voice}
            accept=".pdf,.pptx,.docx,.txt,.md,.csv,.vtt,.srt,.png,.jpg,.jpeg,.webp,.bmp" onChange={e=>{
              const file=e.target.files?.[0];e.target.value='';if(file)void ingest(file);
            }}/>
        </label>
        <small>PDF, PPTX, DOCX, text and images. Transcribe audio or video to add it here. Scans and handwriting may need correction.</small>
        {available.map(d=><div className="learning-source" key={d.id}>
          <label><input type="checkbox" disabled={!!busy||voice} checked={chosen.some(source=>source.id===d.id)}
            onChange={e=>setSelected(old=>e.target.checked?[...old,d.id]:old.filter(id=>id!==d.id))}/> <span>{d.name}<small>{d.role}</small></span></label>
          {d.role==='Recording'?<button onClick={()=>onOpen(d.id)}>Open</button>:
            <div><button disabled={!!busy} onClick={()=>{
              const doc=docs.find(x=>x.id===d.id);
              if(doc)setEditing({doc:doc.id,index:0,text:doc.parts[0].text});
            }}>Review text</button><button disabled={!!busy} aria-label={'Remove '+d.name} onClick={()=>void remove(d.id)}>Remove</button></div>}
        </div>)}
        <small>{selected.length?chosen.length+' selected':'Uses all available sources by default'}</small>
        {editing&&<div className="guide-summary">
          <label>Document section <select value={editing.index} onChange={e=>{
            const index=Number(e.target.value);const doc=docs.find(d=>d.id===editing.doc);
            if(doc)setEditing({doc:doc.id,index,text:doc.parts[index].text});
          }}>{docs.find(d=>d.id===editing.doc)?.parts.map((p,i)=><option key={i} value={i}>{p.label}</option>)}</select></label>
          <label>Extracted text <textarea rows={5} value={editing.text} maxLength={200000}
            onChange={e=>setEditing({...editing,text:e.target.value})}/></label>
          <div className="tools-row"><button disabled={!editing.text.trim()||!!busy} onClick={()=>void (async()=>{
            setBusy('Saving correction…');setError('');
            try{
              const next=await updateValue<DocumentSource[]>('documents',[],old=>
                old.map(d=>d.id!==editing.doc?d:{...d,parts:d.parts.map((p,i)=>i!==editing.index?p:{...p,text:editing.text.trim()})}));
              setDocs(next);setEditing(null);setResult(null);
            }catch{setError('Could not save the correction.')}
            finally{setBusy('')}
          })()}>Save correction</button><button onClick={()=>setEditing(null)}>Close</button></div>
        </div>}
      </aside>
      <div className="topic">
        <h2>{names[mode]}</h2>
        {!groqMode&&<p role="status">AI tools are available in the hosted build. You can still manage documents and use saved reviews here.</p>}
        <label>Answer and scan language <select disabled={!!busy||voice} value={locale} onChange={e=>setLocale(e.target.value as Locale)}>
          {Object.entries(locales).map(([code,name])=><option key={code} value={code}>{name}</option>)}
        </select></label>
        {mode==='tutor'&&<label>Explanation level <select value={level} onChange={e=>setLevel(e.target.value)}>
          {['Beginner','Intermediate','Advanced'].map(v=><option key={v}>{v}</option>)}</select></label>}
        {mode==='doubt'&&<label>Bookmark <select value={bookmark} onChange={e=>setBookmark(e.target.value)}>
          <option value="">Select a saved moment</option>
          {marks.map(m=><option key={m.id} value={m.id}>{m.session.title} · {formatSeconds(m.second)}</option>)}
        </select><small>Save a doubt while recording under Live Classroom.</small></label>}
        {mode==='exam'&&<>
          <label>Exam tool <select disabled={!!busy} value={examStyle} onChange={e=>{
            setExamStyle(e.target.value);setResult(null);setExamEnd(0);
          }}>{['Timed mock','Syllabus coverage','Past-paper trends','Marks-based answers','Revision plan','Formula and diagram practice'].map(tool=><option key={tool}>{tool}</option>)}</select></label>
          {examStyle==='Timed mock'&&<label>Exam time <select value={examMinutes} onChange={e=>setExamMinutes(Number(e.target.value))}>
            {[10,20,30,60].map(m=><option key={m} value={m}>{m} minutes</option>)}</select></label>}
        </>}
        {mode==='viva'&&viva&&<div className="guide-summary"><b>{viva}</b><ReadAloud answer language={locale} text={viva}/></div>}
        {mode!=='doubt'&&<label>{mode==='viva'?'Your answer':mode==='teach'?'Explain it in your own words':'What should EchoNote focus on?'}
          <textarea rows={4} value={question} onChange={e=>setQuestion(e.target.value)} maxLength={mode==='viva'?450:720}
            placeholder={mode==='viva'?'Start the viva to get your first question.':prompts[mode]}/></label>}
        <div className="tools-row">
          <button className="generate" disabled={!groqMode||!!busy||voice||(mode==='doubt'?!selectedBookmark:!enabled.length)||(mode==='viva'&&!!viva&&!question.trim())}
            onClick={()=>void run()}>{mode==='viva'?(viva?'Review my answer':'Start viva'):mode==='exam'?'Generate '+examStyle.toLowerCase():'Ask EchoNote'}</button>
          {groqMode&&(mode==='viva'||mode==='teach'||mode==='tutor')&&<VoiceQuestion disabled={!!busy} submit={text=>setQuestion(text.slice(0,mode==='viva'?450:720))}
            error={setError} change={setVoice}/>}
        </div>
        {groqMode&&<small>{(mode==='viva'||mode==='teach'||mode==='tutor')&&<><Mic size={12}/> Voice input fills the text box for review. </>}Selected text excerpts go to the AI when you submit.</small>}
        {result && <>
          {result.answer.fallback&&<p>Using a standard starter question for this language.</p>}
          {cut&&<p>Based on selected excerpts. Some source material was omitted.</p>}
          {result.answer.status==='insufficient'&&<p role="status">EchoNote couldn’t find enough matching evidence. Try another source or a narrower question.</p>}
          {!!result.answer.omitted&&<p>Some sections were withheld because their evidence could not be matched.</p>}
          {mode==='exam'&&examStyle==='Timed mock'&&result.answer.sections.length>0&&<div className="tools-row">
            <span>{now>=examEnd?'Time is up':formatSeconds(Math.ceil((examEnd-now)/1000))+' remaining'}</span>
            <button aria-pressed={reveal} onClick={()=>setReveal(v=>!v)}>{reveal?'Hide answers':'Reveal answers'}</button>
          </div>}
          {!result.initialViva&&result.answer.sections.map((part,i)=>{
            const source=result.sources.find(s=>s.id===part.source);
            return <article className="guide-summary" key={i}>
              <h3>{part.heading}</h3>
              {mode==='exam'&&examStyle==='Timed mock'&&<>
                <label>Your answer <textarea rows={3} maxLength={440} disabled={!!busy||now>=examEnd}
                  value={examAnswers[i]??''} onChange={e=>{
                    setExamAnswers(old=>({...old,[i]:e.target.value}));
                    setExamFeedback(old=>{const next={...old};delete next[i];return next});
                  }}/></label>
                {source&&<button className="link" disabled={!!busy||!examAnswers[i]?.trim()}
                  onClick={()=>void gradeExam(i,source,part.heading)}>Review this answer</button>}
                {examFeedback[i]&&<aside className="topic">
                  {examFeedback[i].status==='insufficient'?<p>There was insufficient source evidence to assess this answer.</p>:
                    <><b>AI assessment · {examFeedback[i].verdict}</b>
                      {examFeedback[i].sections.map((feedback,j)=><p key={j}>{feedback.text} <cite>{feedback.quote}</cite></p>)}</>}
                </aside>}
              </>}
              {(mode!=='exam'||examStyle!=='Timed mock'||reveal)&&<>
                <p>{part.text}</p>
                <blockquote>{part.quote}<cite>{source?.label}</cite></blockquote>
                {source&&<><SourceReplay source={source}/>
                  <button className="link" disabled={!ready||!!busy} onClick={()=>void remember(source,part.heading,false)}>Add to revision</button></>}
              </>}
            </article>;
          })}
          {mode!=='viva'&&result.answer.followUp&&<p>{result.answer.followUp}</p>}
          {(mode==='viva'||mode==='teach')&&!result.initialViva&&result.answer.status==='supported'&&
            <p>AI assessment · {result.answer.verdict}. Review the quoted source before relying on the feedback.</p>}
        </>}
      </div>
    </div>}
    {mode==='review'&&<div className="topic">
      <h2>Daily Review</h2><p>{due.length} due · {reviews.length} saved. Recall the topic, then check the source.</p>
      {due.map(item=><article className="guide-summary" key={item.key}>
        <h3>{item.topic}</h3><details><summary>Show source</summary><p>{item.source.text}</p><SourceReplay source={item.source}/></details>
        <div className="tools-row">
          <button disabled={!!busy} onClick={()=>void remember(item.source,item.topic,false)}>Review tomorrow</button>
          <button disabled={!!busy} onClick={()=>void remember(item.source,item.topic,true)}>I remembered</button>
          <button disabled={!!busy} onClick={()=>void (async()=>{
            setBusy('Removing review…');
            try {setReviews(await updateValue<Review[]>('reviews',[],old=>old.filter(r=>r.key!==item.key)))}
            finally {setBusy('')}
          })().catch(()=>setError('Could not remove the review.'))}>Remove</button>
        </div>
      </article>)}
      {!due.length&&<p>Add a topic from an answer to start your review queue.</p>}
    </div>}
    {busy&&<p role="status">{busy}</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
