import type {SessionRecord} from '../types/stt';

export const locales = {en:'English',kn:'Kannada',hi:'Hindi',bn:'Bengali',ta:'Tamil',te:'Telugu',ml:'Malayalam',mr:'Marathi',gu:'Gujarati',pa:'Punjabi',or:'Odia'};
export type Locale = keyof typeof locales;
export type Source = {id:string; label:string; text:string; audio?:{id:string; second:number; chunk?:number}};
export type DocumentSource = {id:string; name:string; role:string; parts:{label:string; text:string}[]};
export type Review = {key:string; topic:string; source:Source; due:number; interval:number};
export type Bookmark = {id:string; second:number};
export type LearningTask = 'library'|'viva'|'teach'|'exam'|'tutor'|'captions'|'doubt';
export type Answer = {status:'supported'|'insufficient'; sections:{heading:string;text:string;source:string;quote:string}[]; followUp:string; verdict:string; fallback?:boolean; omitted?:number};

function open() {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('echonote-learning',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('data');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function runTransaction<T>(write:boolean, action:(store:IDBObjectStore)=>IDBRequest<T>) {
  const db=await open();
  try {
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('data',write?'readwrite':'readonly');
      const req=action(tx.objectStore('data'));
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(tx.error ?? Error('Local storage was interrupted.'));
    });
  } finally {db.close()}
}
export const loadValue=<T>(key:string)=>runTransaction<T|undefined>(false,store=>store.get(key));
export const saveValue=(key:string,value:unknown)=>runTransaction(true,store=>store.put(value,key));
export const dropValue=(key:string)=>runTransaction(true,store=>store.delete(key));
export async function updateValue<T>(key:string, fallback:T, update:(value:T)=>T) {
  const db=await open();
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('data','readwrite');
      const store=tx.objectStore('data');
      const request=store.get(key);
      let next:T;
      request.onsuccess=()=>{
        try{next=update(request.result??fallback);store.put(next,key)}
        catch(error){reject(error);tx.abort()}
      };
      tx.oncomplete=()=>resolve(next);
      tx.onabort=()=>reject(tx.error??Error('Local storage was interrupted.'));
    });
  }finally{db.close()}
}

export async function removeDocument(id:string) {
  const db=await open();
  try{
    return await new Promise<{documents:DocumentSource[];reviews:Review[]}>((resolve,reject)=>{
      const tx=db.transaction('data','readwrite');
      const store=tx.objectStore('data');
      const docs=store.get('documents');
      const reviews=store.get('reviews');
      let nextDocuments:DocumentSource[]=[];
      let nextReviews:Review[]=[];
      docs.onsuccess=()=>{
        nextDocuments=(docs.result??[]).filter((doc:DocumentSource)=>doc.id!==id);
        store.put(nextDocuments,'documents');
      };
      reviews.onsuccess=()=>{
        nextReviews=(reviews.result??[]).filter((item:Review)=>!item.source.id.startsWith(id+'-'));
        store.put(nextReviews,'reviews');
      };
      tx.oncomplete=()=>resolve({documents:nextDocuments,reviews:nextReviews});
      tx.onabort=()=>reject(tx.error??Error('Could not remove the document.'));
    });
  }finally{db.close()}
}

export function keepAudio() {
  try {return localStorage.getItem('echonote-keep-replay')==='yes'} catch {return false}
}
export function setKeepAudio(value:boolean) {
  try {localStorage.setItem('echonote-keep-replay',value?'yes':'no');return true} catch {return false}
}
export const audioKey=(id:string, chunk?:number)=>'audio/'+id+'/'+(chunk??'source');
export async function dropRecording(id:string) {
  await runTransaction(true,store=>store.delete(IDBKeyRange.bound('audio/'+id+'/', 'audio/'+id+'/\uffff')));
  await dropValue('doubts/'+id);
  await runTransaction(true,store=>store.delete(IDBKeyRange.bound('guide/'+id+'/', 'guide/'+id+'/\uffff')));
  await updateValue<Review[]>('reviews',[],reviews=>reviews.filter(r=>!r.source.id.startsWith(id+'-')));
}
export function addReview(old:Review[], source:Source, topic:string, recalled:boolean, now=Date.now()) {
  const key=source.id+'/'+topic;
  const last=old.find(r=>r.key===key);
  const interval=recalled ? Math.min(60,Math.max(1,(last?.interval??0)*2)) : 1;
  return [...old.filter(r=>r.key!==key),{key,topic,source,due:now+interval*86400000,interval}];
}
export function sessionSources(s:SessionRecord):Source[] {
  if (!s.segments.some(p=>p.text.trim())) return splitSource(s.transcript).map((text,i)=>({id:s.id+'-text-'+i,label:s.title,text}));
  return s.segments.flatMap(part=>splitSource(part.text).map((text,i)=>{
    const start=part.start_seconds;
    const timed=typeof start==='number'&&Number.isFinite(start)&&start>=0;
    return {id:s.id+'-'+part.index+'-'+i,label:s.title+(timed?' · '+formatSeconds(start):''),text,
      audio:!timed?undefined:{id:s.id,second:start,chunk:s.source==='browser'?part.chunk_index:undefined}};
  }));
}
export function formatSeconds(s:number) {
  return Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
}
export const splitSource=(text:string)=>text.trim().match(/.{1,900}(?:\s|$)|.{1,900}/gsu)?.map(s=>s.trim()).filter(Boolean)??[];
export function chooseSources(sources:Source[], question:string) {
  const words=[...new Set(question.toLocaleLowerCase().match(/[\p{L}\p{N}\p{M}]{3,}/gu)??[])].slice(0,40);
  const scored=sources.map((s,i)=>{
    const text=(s.label+' '+s.text).toLocaleLowerCase();
    return {s,i,score:words.filter(word=>text.includes(word)).length};
  }).sort((a,b)=>b.score-a.score);
  // Reserve room for coverage when query and source use different languages.
  const shortlist=new Set(scored.filter(x=>x.score>0).slice(0,8).map(x=>x.i));
  const labels=new Set<string>();
  for (const {s,i} of scored) {
    const name=s.label.split(' · ')[0];
    if (!labels.has(name)) {labels.add(name);shortlist.add(i)}
    if (shortlist.size>=12) break;
  }
  const count=Math.min(16,sources.length);
  for(let i=0;i<count;i++) shortlist.add(Math.round(i*(sources.length-1)/Math.max(1,count-1)));
  let budget=9600;
  return Array.from(shortlist).flatMap(i=>{
    const s=sources[i];
    const text=s.text.slice(0,1000);
    const label=s.label.slice(0,180);
    // Count non-Latin scripts more conservatively without discarding whole languages.
    const cost=text.length + 2*(text.match(/[\u0080-\uffff]/g)?.length??0) + label.length;
    if(cost>budget)return [];
    budget-=cost;
    return [{...s,text,label}];
  }).slice(0,20);
}
export async function learn(task:LearningTask,locale:Locale,question:string,sources:Source[],signal?:AbortSignal,intro=false) {
  if (!sources.length) throw Error('Add a readable source or wait for speech to appear.');
  const timeout=AbortSignal.timeout(28000);
  const requestSignal=signal ? AbortSignal.any([signal,timeout]) : timeout;
  const response=await fetch('/api/ask',{method:'POST',signal:requestSignal,headers:{'Content-Type':'application/json'},
    body:JSON.stringify({task,locale,intro,question:question.slice(0,800),transcript:'',sources:sources.map(({id,label,text})=>({id,label:label.slice(0,180),text}))})});
  if(!response.ok)throw Error(response.status===429?'The shared free AI quota is busy. Try again later.':
    response.status===503?'The AI service is temporarily unavailable.':
    response.status===400?'The selected excerpts could not be processed. Try another source.':
    'The AI service could not complete this request. Try again.');
  const {data}=await response.json();
  if (!data || !['supported','insufficient'].includes(data.status) || !Array.isArray(data.sections) ||
      typeof data.followUp!=='string' || typeof data.verdict!=='string' ||
      data.sections.some((item:Record<string,unknown>)=>!item || ['heading','text','source','quote'].some(field=>typeof item[field]!=='string'))) {
    throw Error('The AI service returned an unreadable response. Try again.');
  }
  return data as Answer;
}
