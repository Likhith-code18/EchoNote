import {useEffect,useRef,useState} from 'react';
import {Download,X} from 'lucide-react';

type InstallEvent=Event & {prompt:()=>Promise<void>};
export function Install(){
  const [prompt,setPrompt]=useState<InstallEvent|null>(null);
  const [installed,setInstalled]=useState(()=>matchMedia('(display-mode: standalone)').matches);
  const help=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const show=(event:Event)=>{event.preventDefault();setPrompt(event as InstallEvent)};
    const done=()=>setInstalled(true);
    window.addEventListener('beforeinstallprompt',show);
    window.addEventListener('appinstalled',done);
    return ()=>{
      window.removeEventListener('beforeinstallprompt',show);
      window.removeEventListener('appinstalled',done);
    };
  },[]);
  if(installed)return null;
  return <>
    <button className="icon-button" aria-label="Install EchoNote" title="Install EchoNote" onClick={()=>{
      if(!prompt){help.current?.showModal();return}
      setPrompt(null);void prompt.prompt().catch(()=>help.current?.showModal());
    }}><Download size={18}/></button>
    <dialog ref={help} className="m-auto max-w-sm rounded-3xl bg-white p-6 text-slate-800 dark:bg-[#102443] dark:text-blue-100">
      <button className="float-right" aria-label="Close install help" onClick={()=>help.current?.close()}><X size={18}/></button>
      <h2 className="mb-3 text-lg font-semibold">Install EchoNote</h2>
      <p>In Chrome or Edge, open the browser menu and choose Install app or Add to Home screen. On iPhone or iPad, open Safari, tap Share and choose Add to Home Screen.</p>
      <p className="mt-3 text-sm">History works offline on this device. Transcription and AI need internet access.</p>
    </dialog>
  </>
}
