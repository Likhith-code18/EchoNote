import { useRef } from 'react';
import { Mic, Upload } from 'lucide-react';
import type { SessionRecord } from '../../../types/stt';

export function QuickActions({ recording, disabled, open, start, upload }: {
  recording: boolean;
  disabled: boolean;
  open: () => void;
  start: () => void;
  upload: (file: File) => Promise<SessionRecord | null>;
}) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="actions">
    <button onClick={start}><Mic size={18}/>{recording ? 'Open recording' : 'New recording'}</button>
    <input hidden type="file" accept=".wav,audio/wav" ref={input} onChange={async event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file && await upload(file)) open();
    }}/>
    <button disabled={disabled || recording} onClick={() => input.current?.click()}>
      <Upload size={17}/>Upload WAV
    </button>
  </div>;
}
