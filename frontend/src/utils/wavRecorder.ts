/**
 * Browser-side 16 kHz mono 16-bit PCM WAV recorder using Web Audio API.
 * Mirrors the backend OverlappingAudioChunker behavior so browser microphone
 * capture produces self-contained overlapping WAV chunks compatible with
 * every backend SpeechProvider.
 */

export interface WavRecorderOptions {
  targetSampleRate?: number;
  chunkDurationSeconds?: number;
  overlapSeconds?: number;
  onChunk: (wavBlob: Blob, chunkIndex: number) => Promise<unknown>;
  onError: (message: string) => void;
  onLevel?: (rmsLevel: number) => void;
}

// Carry the fractional sample position across Web Audio callbacks. Rounding
// each 4096-frame block separately otherwise accumulates drift at 44.1/48 kHz.
class PcmSampler {
  // Integer time units: each input sample spans target ticks, each output
  // spans rate ticks. Split boundary samples between adjacent output bins.
  private ticks = 0;
  private weightedSum = 0;

  private emit(output: number[]) {
    const value = Math.max(-1, Math.min(1, this.weightedSum / this.ticks));
    output.push(Math.trunc(value * (value < 0 ? 0x8000 : 0x7fff)));
    this.ticks = this.weightedSum = 0;
  }

  append(input: Float32Array, rate: number, target: number, output: number[]) {
    for (const sample of input) {
      let remaining = target;
      while (remaining > 0) {
        const weight = Math.min(remaining, rate - this.ticks);
        this.weightedSum += sample * weight;
        this.ticks += weight;
        remaining -= weight;
        if (this.ticks === rate) this.emit(output);
      }
    }
  }

  flush(output: number[]) {
    if (this.ticks > 0) this.emit(output);
  }
}

export function encodeWav(pcm: Int16Array, sampleRate: number): Blob {
  const dataLength = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(offset, pcm[i], true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export class BrowserWavRecorder {
  private readonly targetSampleRate: number;
  private readonly chunkSamples: number;
  private readonly stepSamples: number;
  private readonly onChunk: (wavBlob: Blob, chunkIndex: number) => Promise<unknown>;
  private readonly onLevel?: (rmsLevel: number) => void;

  private audioCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private sampler = new PcmSampler();
  private sampleBuffer: number[] = [];
  private chunkIndex = 0;
  private pending = Promise.resolve();
  private queued = 0;
  private failure = '';
  private uploadFailed = false;
  private started = false;
  private stopping: Promise<void> | null = null;
  private discarded = false;
  private readonly onError: WavRecorderOptions['onError'];

  get count() { return this.chunkIndex; }
  get error() { return this.failure; }

  private fail(error: unknown) {
    if (this.discarded || this.failure) return;
    this.failure = error instanceof Error && error.message ? error.message : 'Chunk upload failed';
    this.onError(this.failure + ' The transcript may be incomplete.');
    this.stream?.getTracks().forEach(track => track.stop());
  }

  private enqueue(wav: Blob) {
    if (this.discarded || this.failure) return;
    if (this.queued >= 16) {
      this.fail(new Error('Transcription fell behind. Capture stopped.'));
      return;
    }
    const index = this.chunkIndex++;
    this.queued++;
    this.pending = this.pending.then(async () => {
      // A capture failure still permits draining accepted audio. Only a
      // failed upload breaks the server's contiguous sequence.
      if (this.discarded || this.uploadFailed) return;
      await this.onChunk(wav, index);
    }).catch(error => {
      this.uploadFailed = true;
      this.fail(error);
    }).finally(() => { this.queued--; });
  }

  constructor(options: WavRecorderOptions) {
    this.targetSampleRate = options.targetSampleRate ?? 16000;
    if (!Number.isInteger(this.targetSampleRate) || this.targetSampleRate < 8000 || this.targetSampleRate > 96000) {
      throw new Error('Use a whole-number WAV rate between 8000 and 96000 Hz.');
    }
    const duration = Math.max(0.25, options.chunkDurationSeconds ?? 4.0);
    const overlap = Math.min(duration - 0.2, Math.max(0, options.overlapSeconds ?? 1.0));
    this.chunkSamples = Math.round(duration * this.targetSampleRate);
    this.stepSamples = Math.max(
      Math.round(0.25 * this.targetSampleRate),
      this.chunkSamples - Math.round(overlap * this.targetSampleRate),
    );
    this.onError = options.onError;
    this.onChunk = options.onChunk;
    this.onLevel = options.onLevel;
  }

  async start(deviceId?: string): Promise<void> {
    if (this.started || this.stopping) throw new Error('Recorder has already started or stopped.');
    this.started = true;
    try {
      await this.connect(deviceId);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  private async connect(deviceId?: string) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access requires HTTPS or localhost and a supported browser.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });

    if (this.stopping) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    this.stream = stream;
    this.stream.getTracks().forEach(track => {
      track.onended = () => this.fail(new Error('Microphone disconnected.'));
    });
    this.audioCtx = new AudioContext();
    const inputRate = this.audioCtx.sampleRate;
    if (!Number.isInteger(inputRate) || inputRate <= 0) throw new Error('Invalid input sample rate.');
    await this.audioCtx.resume();
    if (this.stopping) return;
    this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);
    this.processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
    this.sampleBuffer = [];
    this.chunkIndex = 0;

    this.processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (this.stopping || this.discarded || this.failure) return;
      const input = event.inputBuffer.getChannelData(0);
      if (this.onLevel) {
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          sumSq += input[i] * input[i];
        }
        const rms = Math.sqrt(sumSq / input.length);
        this.onLevel(Math.min(1, rms * 5));
      }

      this.sampler.append(input, inputRate, this.targetSampleRate, this.sampleBuffer);

      while (!this.failure && this.sampleBuffer.length >= this.chunkSamples) {
        const slice = new Int16Array(this.sampleBuffer.slice(0, this.chunkSamples));
        this.sampleBuffer.splice(0, this.stepSamples);
        const wav = encodeWav(slice, this.targetSampleRate);
        this.enqueue(wav);
      }
    };

    this.sourceNode.connect(this.processor);
    this.processor.connect(this.audioCtx.destination);
  }

  // During page teardown we cannot rely on asynchronous audio uploads.
  discard(): void {
    this.discarded = true;
    this.sampleBuffer = [];
    void this.stop();
  }

  stop(): Promise<void> {
    this.stopping ??= this.finish();
    return this.stopping;
  }

  private async finish(): Promise<void> {
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.stream = null;
    }
    if (this.audioCtx) {
      await this.audioCtx.close().catch(error => this.fail(error));
      this.audioCtx = null;
    }

    // Capture is disconnected, so the tail can wait for capacity.
    await this.pending;
    if (this.discarded) return;
    this.sampler.flush(this.sampleBuffer);
    const retained = this.chunkIndex ? this.chunkSamples - this.stepSamples : 0;
    if (this.sampleBuffer.length > retained) {
      const remainder = new Int16Array(this.sampleBuffer);
      this.sampleBuffer = [];
      const wav = encodeWav(remainder, this.targetSampleRate);
      this.enqueue(wav);
    } else {
      this.sampleBuffer = [];
    }
    this.onLevel?.(0);
    await this.pending;
  }
}
