import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Mic, Square, X } from 'lucide-react';
import { BrowserWavRecorder } from '../../utils/wavRecorder';

const captureLimitMs = 25000;
type Phase = 'idle' | 'permission' | 'recording' | 'transcribing';
const labels:Record<Phase,string> = {
  idle:'Ask by voice', permission:'Opening microphone', recording:'Stop and transcribe', transcribing:'Transcribing voice question',
};
const status:Partial<Record<Phase,string>> = {
  permission:'Allow microphone access to start.',
  recording:'Listening. Tap Stop when you’re done.',
  transcribing:'Turning your voice into text…',
};

function microphoneError(error:unknown) {
  if(error instanceof DOMException){
    if(error.name==='NotAllowedError'||error.name==='SecurityError')return 'Allow microphone access for EchoNote and try again.';
    if(error.name==='NotFoundError')return 'No microphone found. Connect one and try again.';
    if(error.name==='NotReadableError'||error.name==='AbortError')return 'The microphone could not start. Check your input device and try again.';
  }
  return error instanceof Error ? error.message : 'Could not open the microphone.';
}

export function VoiceQuestion({disabled,submit,error,change,statusChange}:{
  disabled:boolean;submit:(text:string)=>void;error:(message:string)=>void;change:(busy:boolean)=>void;
  statusChange?:(message:string)=>void;
}){
  const current=useRef<BrowserWavRecorder|null>(null);
  const timer=useRef<number|undefined>(undefined);
  const upload=useRef<AbortController|null>(null);
  const [phase,setPhase]=useState<Phase>('idle');
  const audio=useRef<Blob|null>(null);

  function update(next:Phase){
    setPhase(next);
    statusChange?.(status[next]??'');
  }

  function cancel(){
    clearTimeout(timer.current);
    const recorder=current.current;
    current.current=null;
    recorder?.discard();
    upload.current?.abort();
    upload.current=null;
    audio.current=null;
    change(false);
    update('idle');
  }

  useEffect(()=>()=>{clearTimeout(timer.current);current.current?.discard();current.current=null;upload.current?.abort()},[]);

  async function finish(){
    const recorder=current.current;
    if(!recorder||upload.current)return;
    clearTimeout(timer.current);
    update('transcribing');
    const controller=new AbortController();
    const timeout=AbortSignal.timeout(35000);
    upload.current=controller;
    try{
      await recorder.stop();
      if(controller.signal.aborted)return;
      if(recorder.error)throw Error('Recording was interrupted. Try again.');
      const wav=audio.current;
      if(!wav||wav.size<9600)throw Error('No usable audio was recorded. Speak clearly, then tap Stop.');
      const response=await fetch('/api/transcribe',{method:'POST',body:wav,headers:{'Content-Type':'audio/wav'},
        signal:AbortSignal.any([controller.signal,timeout])});
      if(!response.ok)throw Error(response.status===429?'Voice transcription is busy. Try again shortly.':
        response.status>=500?'The transcription service is unavailable. Try again or type your question.':
        'The recording could not be processed. Try recording again.');
      const payload=await response.json();
      const text=typeof payload.text==='string'?payload.text.trim():'';
      if(!text)throw Error('No speech was recognized. Check your microphone and try again.');
      if(!controller.signal.aborted)submit(text.slice(0,800));
    }catch(e){
      if(!controller.signal.aborted)error(timeout.aborted?'Voice transcription timed out. Try again or type your question.':
        e instanceof Error&&!(e instanceof TypeError)?e.message:'Could not reach voice transcription. Check your connection and try again.');
    }finally{if(current.current===recorder)cancel();}
  }

  async function begin(){
    if(current.current)return;
    error('');
    window.dispatchEvent(new Event('echonote:play'));
    update('permission');change(true);
    const recorder=new BrowserWavRecorder({chunkDurationSeconds:30,overlapSeconds:0,
      onChunk:async blob=>{if(current.current===recorder&&!audio.current)audio.current=blob},
      onError:()=>{if(current.current===recorder){error('Recording stopped. Check your microphone and try again.');cancel();}}
    });
    current.current=recorder;
    try{
      await recorder.start();
      if(current.current!==recorder)return;
      update('recording');
      timer.current=window.setTimeout(()=>void finish(),captureLimitMs);
    }catch(e){if(current.current===recorder){cancel();error(microphoneError(e));}}
  }

  return <>
    <button type="button" className="voice-ask" aria-label={labels[phase]}
      title={phase==='idle'?'Record a question and review its text before sending.':labels[phase]}
      aria-pressed={phase==='recording'} disabled={disabled||phase==='permission'||phase==='transcribing'}
      onClick={()=>void (phase==='recording'?finish():begin())}>
      {phase==='recording'?<Square size={14} fill="currentColor"/>:
        phase==='permission'||phase==='transcribing'?<LoaderCircle size={17}/>:<Mic size={18}/>}
    </button>
    {!statusChange&&status[phase]&&<small role="status">{status[phase]}</small>}
    {phase!=='idle'&&<button className="voice-ask" type="button" aria-label="Cancel voice question" onClick={cancel}><X size={16}/></button>}
  </>;
}
