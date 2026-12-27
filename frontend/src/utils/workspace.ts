import {contextFor} from '../../serverless/learning.mjs';
import type { TranscriptSegment } from '../types/stt';

// Reserve space for the question and recent chat before the hosted API body limit.
export function prepareTranscript(transcript:string, question:string) {
  if (transcript.length<15000 || new TextEncoder().encode(JSON.stringify(transcript)).length<100000) {
    return {transcript,excerptsOnly:false};
  }
  return contextFor(transcript,question) as {transcript:string;excerptsOnly:boolean};
}

export function clock(seconds?: number | null) {
  if (seconds == null || !Number.isFinite(seconds) || seconds<0) return 'Untimed';
  const s = Math.floor(seconds);
  return String(Math.floor(s / 60)).padStart(2,'0') + ':' + String(s % 60).padStart(2,'0');
}

export function jumpTo(index: number) {
  window.dispatchEvent(new Event('echo:jump'));
  requestAnimationFrame(()=>{
  const item = document.getElementById('speech-part-' + index);
  if (!item) return;
  item.scrollIntoView({behavior:'instant',block:'center'});
  item.focus({preventScroll:true});
  item.animate([{outline:'3px solid #4185ff'}, {outline:'3px solid transparent'}], 2600);
  });
}

export function evidenceSegment(parts: TranscriptSegment[], quote: string) {
  const at = parts.map(p=>p.text).join(' ').indexOf(quote);
  if (at < 0) return;
  let offset = 0;
  return parts.find(p => {
    offset += p.text.length + 1;
    return at < offset;
  });
}

const filler = new Set('with that have this from here what will these those today about your their then there they when which into each only were also like very going would know some just should been more than them'.split(' '));
function keywords(s: string) {
  return (s.toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? []).filter(w=>!filler.has(w));
}

// Use local topic changes and explicit transitions so opening a transcript
// never spends an AI request or sends more data to the server.
export function chapters(parts: TranscriptSegment[]) {
  const groups: TranscriptSegment[][] = [];
  let group: TranscriptSegment[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (!part.text.trim()) continue;
    const words = keywords(part.text);
    const elapsed = (part.start_seconds ?? 0) - (group[0]?.start_seconds ?? 0);
    const transition = /^(?:now |next |finally |moving on|let us turn|in conclusion|अब |ಈಗ |এবার )/iu.test(part.text);
    const common = words.filter(w=>seen.has(w)).length;
    if (!group.length || transition || elapsed >= 150 || group.length >= 16 ||
      ((elapsed >= 24 || group.length >= 4) && common <= words.length * 0.08)) {
      group = [];
      groups.push(group);
      seen.clear();
    }
    group.push(part);
    words.forEach(w=>seen.add(w));
  }
  // Short recordings often have just one topic. Offer real segment jumps too.
  if (groups.length===1 && groups[0].length>1) {
    const short=groups[0];
    const size=Math.ceil(short.length/5);
    groups.length=0;
    for(let i=0;i<short.length;i+=size) groups.push(short.slice(i,i+size));
  }
  return groups.map(g=>{
    const scores = new Map<string,number>();
    for (const p of g) for (const word of keywords(p.text)) scores.set(word,(scores.get(word) ?? 0)+1);
    const repeated = [...scores].filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]).slice(0,3);
    const title = repeated.length>=2 ? repeated.map(([word])=>word).join(' · ') : g[0].text.split(/[.!?।]/)[0].split(' ').slice(0,8).join(' ');
    return {title:title || 'Opening', first:g[0], count:g.length};
  });
}

// Estimate a voice's pitch over voiced frames with normalized autocorrelation.
// Only a per-session cluster number survives, never raw audio or pitch values.
const profiles = new WeakMap<object, {pitch:number;count:number}[]>();
export function speakerFor(session: object, samples: Float32Array) {
  const pitches:number[] = [];
  const frame = new Float32Array(320);
  for(let at=0;at+640<=samples.length;at+=1280){
    let energy=0;
    for(let j=0;j<320;j++){
      const x=(samples[at+j*2]+samples[at+j*2+1])/2;
      frame[j]=x;
      energy+=x*x;
    }
    if(energy/320<0.00004) continue;
    let best=0.58, period=0;
    for(let lag=23;lag<=106;lag++){
      let corr=0, norm=0;
      for(let k=lag;k<320;k++){
        const a=frame[k], b=frame[k-lag];
        corr+=2*a*b; norm+=a*a+b*b;
      }
      const similarity=corr/norm - lag*0.0009;
      if(similarity>best){best=similarity;period=lag;}
    }
    if(period) pitches.push(Math.log2(8000/period));
  }
  if(pitches.length<3) return;
  pitches.sort((a,b)=>a-b);
  const pitch=pitches[Math.floor(pitches.length/2)];
  const voices=profiles.get(session) ?? [];
  profiles.set(session,voices);
  let nearest=-1, gap=0.46;
  voices.forEach((v,i)=>{
    const distance=Math.abs(v.pitch-pitch);
    if(distance<gap){nearest=i;gap=distance;}
  });
  if(nearest<0) {
    if(voices.length>=6) return;
    return voices.push({pitch,count:1});
  }
  const v=voices[nearest];
  v.pitch+=(pitch-v.pitch)/++v.count;
  return nearest+1;
}
