import { useEffect, useRef, useState } from 'react';
import { Mic, Square, X } from 'lucide-react';
import { BrowserWavRecorder } from '../../utils/wavRecorder';

export function VoiceQuestion({disabled,submit,error,change}:{
  disabled:boolean;submit:(text:string)=>void;error:(message:string)=>void;change:(busy:boolean)=>void
}){
  const current=useRef<BrowserWavRecorder|null>(null);
  const timer=useRef<number|undefined>(undefined);
  const upload=useRef<AbortController|null>(null);
  const [phase,setPhase]=useState<'idle'|'permission'|'recording'|'sending'>('idle');
  const audio=useRef<Blob[]>([]);
  function cancel(){
    clearTimeout(timer.current);
    current.current?.discard();
    current.current=null;
    upload.current?.abort();
    upload.current=null;
    audio.current=[];
    change(false);
    setPhase('idle');
  }
  useEffect(()=>()=>{clearTimeout(timer.current);current.current?.discard();current.current=null;upload.current?.abort()},[]);
  async function finish(){
    const recorder=current.current;
    if(!recorder||upload.current)return;
    clearTimeout(timer.current);
    setPhase('sending');
    const controller=new AbortController();
    upload.current=controller;
    try{
      await recorder.stop();
      if(controller.signal.aborted)return;
      const wav=audio.current[0];
      if(!wav || wav.size<8000)throw Error('Speak for at least a second and try again.');
      const response=await fetch('/api/transcribe',{method:'POST',body:wav,
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(35000)])});
      if(!response.ok)throw Error(response.status===429?'Free transcription limit reached. Try later.':'Could not transcribe the question.');
      const text=(await response.json()).text?.trim();
      if(!text || text.length>800)throw Error('Please repeat a short, clear question.');
      if(!controller.signal.aborted)submit(text);
    }catch(e){if(!controller.signal.aborted)error(e instanceof Error?e.message:'Try again.')}
    finally{if(current.current===recorder)cancel();}
  }
  async function begin(){
    if(current.current)return;
    error('');
    window.dispatchEvent(new Event('echonote:play'));
    setPhase('permission');change(true);
    const recorder=new BrowserWavRecorder({chunkDurationSeconds:30,overlapSeconds:0,
      onChunk:async blob=>{if(current.current===recorder)audio.current.push(blob)},
      onError:()=>{if(current.current===recorder){error('Recording stopped. Please try again.');cancel();}}
    });
    current.current=recorder;
    try{
      await recorder.start();
      if(current.current!==recorder)return;
      setPhase('recording');
      timer.current=window.setTimeout(()=>void finish(),25000);
    }catch{if(current.current===recorder){cancel();error('Allow microphone access to ask by voice.')}}
  }
  return <>
    <button type="button" className="voice-ask" aria-label={phase==='recording'?'Send voice question':'Ask by voice'}
      title="Record a question for up to 25 seconds. Stop to send and hear the answer."
      aria-pressed={phase==='recording'} disabled={disabled||phase==='permission'||phase==='sending'}
      onClick={()=>void (phase==='recording'?finish():begin())}>
      {phase==='recording'?<Square size={14} fill="currentColor"/>:<Mic size={18}/>}
    </button>
    {phase!=='idle' && <button className="voice-ask" type="button" aria-label="Cancel voice question" onClick={cancel}><X size={16}/></button>}
  </>
}
