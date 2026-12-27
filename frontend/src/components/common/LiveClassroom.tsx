import {useEffect,useRef,useState} from 'react';
import type {SessionRecord} from '../../types/stt';
import {chooseSources,formatSeconds,learn,loadValue,locales,sessionSources,updateValue} from '../../utils/learningStore';
import type {Answer,Bookmark,Locale} from '../../utils/learningStore';

export function LiveClassroom({session,onReview}:{session:SessionRecord;onReview:()=>void}) {
  const [locale,setLocale]=useState<Locale>('kn');
  const [enabled,setEnabled]=useState(false);
  const [lines,setLines]=useState<Answer['sections']>([]);
  const [explanation,setExplanation]=useState('');
  const [marks,setMarks]=useState<Bookmark[]>([]);
  const [message,setMessage]=useState('');
  const [saving,setSaving]=useState(false);
  const last=useRef(-1);
  const snapshot=useRef(session);
  useEffect(()=>{snapshot.current=session},[session]);
  useEffect(()=>{
    let active=true;
    void loadValue<Bookmark[]>('doubts/'+session.id).then(value=>{if(active)setMarks(value??[])})
      .catch(()=>{if(active)setMessage('Bookmarks are unavailable in this browser.')});
    return ()=>{active=false};
  },[session.id]);
  useEffect(()=>{
    if(!enabled||session.status!=='recording')return;
    let busy=false;
    const controller=new AbortController();
    async function update(){
      if(busy||controller.signal.aborted)return;
      const current=snapshot.current;
      const next=current.segments.filter(s=>s.is_final&&s.index>last.current&&s.text.trim()).slice(0,4);
      if(!next.length)return;
      busy=true;
      try{
        const sources=chooseSources(sessionSources({...current,segments:next,transcript:''}),'');
        const answer=await learn('captions',locale,'Translate these consecutive caption segments.',sources,controller.signal);
        if(controller.signal.aborted)return;
        last.current=next.at(-1)!.index;
        const translated=sources.flatMap(source=>{
          const caption=answer.sections.find(section=>section.source===source.id);
          if(!caption)return [];
          return [{...caption,heading:source.audio?formatSeconds(source.audio.second):''}];
        });
        setLines(old=>[...old,...translated].slice(-15));
        setExplanation(answer.followUp);
        setMessage(translated.length<sources.length?'Some captions could not be translated. The original transcript is still available.':'');
      }catch(e){
        if(!controller.signal.aborted){setEnabled(false);setMessage(e instanceof Error?e.message:'Live translation paused.')}
      }finally{busy=false}
    }
    void update();
    const timer=window.setInterval(()=>void update(),30000);
    return ()=>{clearInterval(timer);controller.abort()};
  },[enabled,locale,session.status]);

  async function bookmark() {
    setSaving(true);setMessage('');
    try{
      const second=Math.max(0,(Date.now()-Date.parse(session.created_at))/1000);
      const key='doubts/'+session.id;
      const mark={id:crypto.randomUUID(),second:Number.isFinite(second)?second:session.duration_seconds};
      const next=await updateValue<Bookmark[]>(key,[],old=>[...old,mark]);
      setMarks(next);
      setMessage('Saved the preceding 45 seconds for review.');
    }catch{setMessage('Could not save the bookmark.')}
    finally{setSaving(false)}
  }

  if(session.status!=='recording'&&!marks.length&&!lines.length)return null;
  return <section className="learn classroom topic">
    <h3>Live Classroom</h3>
    <div className="tools-row">
      {session.status==='recording'?<>
        <select aria-label="Caption language" value={locale} onChange={e=>{
          setEnabled(false);setLines([]);setExplanation('');last.current=-1;setLocale(e.target.value as Locale);
        }}>{Object.entries(locales).map(([code,name])=><option key={code} value={code}>{name}</option>)}</select>
        <button aria-pressed={enabled} onClick={()=>setEnabled(v=>!v)}>{enabled?'Pause translated captions':'Start translated captions'}</button>
        <button disabled={saving} onClick={()=>void bookmark()}>I didn’t understand this</button>
      </>:<button onClick={onReview}>Review doubt bookmarks</button>}
    </div>
    {session.status==='recording'&&<small>Translation sends finished transcript excerpts in batches about every 30 seconds. Availability depends on the shared free quota.</small>}
    {!!marks.length&&<p>Saved moments · {marks.map(m=>formatSeconds(m.second)).join(', ')}</p>}
    <div aria-live="polite">{lines.slice(-4).map((line,i)=><p key={line.source+'-'+i}><b>{line.heading}</b> {line.text}</p>)}</div>
    {explanation&&<p>{explanation}</p>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
