import { browserMode, groqMode } from '../../api/browserMode';
import React from 'react';
import { AudioLines, Cpu, Layers, Mic, ShieldCheck } from 'lucide-react';

export const AboutView: React.FC = () => {
  const pillars = [
    {
      title: 'Continuous capture',
      description:
        'Audio is sampled continuously in fixed-duration overlapping windows to reduce clipped words. Stop before closing the recording tab so pending audio can finish.',
      icon: Mic,
    },
    {
      title: 'Where audio goes',
      description:
        groqMode ? 'Audio is processed by an external transcription service. Transcript history stays in this browser.' : browserMode ? 'Audio is transcribed on this device. The site downloads the recognition model on first use.' : 'EchoNote sends audio to the transcription server. Depending on your workspace settings, an external service may process and retain audio and transcripts. Ask your administrator about retention before sharing sensitive material.',
      icon: Layers,
    },
    {
      title: 'Overlap stitching',
      description:
        'Stitching uses a heuristic to trim matching words at chunk boundaries. It can miss duplicates or remove intentional repeats. Turn it off in Settings to keep repeated words.',
      icon: Cpu,
    },
    {
      title: 'Privacy and history',
      description:
        browserMode ? 'History stays in this browser. Export transcripts you want to keep if you clear site data.' : 'By default, the server tries to save transcripts as local plaintext files with no automatic expiry. ' +
        'If saving is disabled or fails, history can be memory-only. Export it before server shutdown. ' +
        'Deleting local history does not remove copies held by external services, exports or optional microphone archives.',
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="@container flex flex-col gap-6 text-[#142955] dark:text-[#edf5ff]">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">
          About EchoNote AI
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#506489] dark:text-[#b1c6e8]">
          {browserMode ? 'Record with permission. Audio and transcripts stay on this device.' : 'Record with permission. Anyone with access to this workspace can read its saved transcripts.'}
        </p>
      </div>

      <div className="rounded-3xl border border-[#d8e5fc] bg-linear-to-br from-white/95 via-blue-50 to-[#dbeaff] p-5 shadow-[0_10px_34px_#1e56be0a] sm:p-6 dark:border-[#315484] dark:from-[#0e1e3b] dark:via-[#122747] dark:to-[#163b74]">
        <h2 className="flex items-center gap-3 text-lg font-semibold tracking-tight">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-linear-to-br from-[#3892ff] to-[#1246c9] text-white shadow-[0_4px_14px_#185aec30] dark:from-[#549dff] dark:to-[#185aec]">
            <AudioLines size={21} aria-hidden="true" />
          </span>
          How transcription works
        </h2>
        <p className="mt-3 text-sm leading-6 text-[#344e78] dark:text-[#d0e2ff]">
          EchoNote splits microphone audio or an uploaded WAV into short clips.
          EchoNote transcribes each clip and combines
          the results into a searchable transcript you can export from History.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
        {pillars.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="rounded-3xl border border-[#d8e5fc] bg-white/85 p-5 shadow-[0_10px_34px_#1e56be0a] backdrop-blur-sm sm:p-6 dark:border-[#294269] dark:bg-[#0e1e3b]/90"
            >
              <h2 className="flex items-center gap-3 text-base font-semibold tracking-tight">
                <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-[#eaf3ff] text-[#185aec] dark:bg-[#193966] dark:text-[#96c4ff]">
                  <Icon size={20} aria-hidden="true" />
                </span>
                {item.title}
              </h2>
              <p className="mt-3 text-sm leading-6 text-[#506489] dark:text-[#b1c6e8]">
                {item.description}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
};
