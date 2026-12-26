const origin = 'https://echonote-vercel.vercel.app';
const maxBytes = 960_044;

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'POST') return response.status(405).end();
  if (request.headers.origin !== origin) return response.status(403).end();
  const type = request.headers['content-type'] ?? '';
  if (!/^audio\/wav(?:;|$)/i.test(type)) return response.status(415).end();
  if (Number(request.headers['content-length']) > maxBytes) return response.status(413).end();

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) return response.status(413).end();
    chunks.push(chunk);
  }
  const wav = Buffer.concat(chunks);
  if (wav.length <= 44 || wav.toString('ascii', 0, 4) !== 'RIFF' ||
      wav.toString('ascii', 8, 16) !== 'WAVEfmt ' || wav.readUInt32LE(16) !== 16 ||
      wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 ||
      wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(34) !== 16 ||
      wav.toString('ascii', 36, 40) !== 'data' || wav.readUInt32LE(40) !== wav.length - 44) {
    return response.status(400).end();
  }

  const key = process.env.GROQ_API_KEY;
  if (!key) return response.status(503).end();
  const form = new FormData();
  form.set('response_format', 'verbose_json');
  form.set('model', 'whisper-large-v3');
  form.set('file', new Blob([wav], { type: 'audio/wav' }), 'chunk.wav');
  const language = request.headers['x-echonote-language'];
  if (typeof language === 'string' && /^[a-z]{2}(?:-[a-z]{2})?$/i.test(language)) {
    form.set('language', language.slice(0, 2).toLowerCase());
  }
  try {
    const signal = AbortSignal.timeout(28000);
    let result;
    // A stale connection can be reset on the first upload. Retry once
    // within the same time budget. Never retry quota or authentication errors.
    for (let attempt=0;attempt<2;attempt++) {
      try {
        result = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + key },
          body: form, signal,
        });
        if (![502,503,504].includes(result.status) || attempt) break;
        await result.body?.cancel();
      } catch(error) {
        if (signal.aborted || attempt) throw error;
      }
    }
    if (result.status === 429) return response.status(429).end();
    if (!result.ok) return response.status(502).end();
    const { text, language: detected, segments } = await result.json();
    if (typeof text !== 'string') return response.status(502).end();
    const parts = Array.isArray(segments) ? segments.filter(s=>typeof s.text==='string' && Number.isFinite(s.start) && Number.isFinite(s.end) && s.end>s.start)
      .map(({text,start,end})=>({text,start,end})) : [];
    return response.json({ text, parts, language: typeof detected === 'string' ? detected : '' });
  } catch {
    return response.status(502).end();
  }
}
