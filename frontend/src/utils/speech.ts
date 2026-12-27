const scripts: [RegExp, string][] = [
  [/\p{Script=Kannada}/gu, 'kn'], [/\p{Script=Telugu}/gu, 'te'],
  [/\p{Script=Tamil}/gu, 'ta'], [/\p{Script=Malayalam}/gu, 'ml'],
  [/\p{Script=Bengali}/gu, 'bn'], [/\p{Script=Gujarati}/gu, 'gu'],
  [/\p{Script=Gurmukhi}/gu, 'pa'], [/\p{Script=Oriya}/gu, 'or'],
  [/\p{Script=Devanagari}/gu, 'hi'], [/\p{Script=Hangul}/gu, 'ko'],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/gu, 'ja'], [/\p{Script=Han}/gu, 'zh'],
  [/\p{Script=Arabic}/gu, 'ar'], [/\p{Script=Cyrillic}/gu, 'ru'],
  [/\p{Script=Thai}/gu, 'th'], [/\p{Script=Greek}/gu, 'el'], [/\p{Script=Hebrew}/gu, 'he'],
];

const codes = 'en hi kn te ta ml bn gu mr pa or ur ne kok sa as sd si es fr it de pt nl ru uk pl cs sk ro hu tr ko ja zh ar fa id vi th he el sv da fi no ca ms bg sr hr sl lt lv et sw tl cy is az hy ka kk uz my km lo'.split(' ');
export function speechLanguage(text: string, hint: string, fallback: string) {
  const name = hint.trim().toLowerCase().replaceAll('_', '-');
  let tag = name === 'bengali' ? 'bn' : name === 'od' || name === 'oriya' ? 'or' : name;
  if (!/^[a-z]{2,3}(-[a-z0-9]+)*$/.test(tag) || tag === 'und') {
    const names = new Intl.DisplayNames('en', { type: 'language' });
    tag = name && codes.find(code => names.of(code)?.toLowerCase() === name) || '';
  }
  // Older recordings may have an empty language or the English default.

  const sample = text.slice(0, 2000);
  const dominant = scripts.reduce<{script: string; count: number}>((best, [pattern, code]) => {
    const count = sample.match(pattern)?.length ?? 0;
    return count > best.count ? {script: code, count} : best;
  }, {script:'', count:0});
  const latin = sample.match(/\p{Script=Latin}/gu)?.length ?? 0;
  const script = latin > dominant.count * 2 ? '' : dominant.script;
  // Override stale transcript metadata, preserving languages sharing a script.
  if (script && ['kn','hi','bn','gu','ml','pa','te','ta','or'].includes(script)) {
    const family = tag.split('-')[0];
    if (script === 'hi' && ['ne','mr','kok','sa'].includes(family)) return tag;
    if (script === 'bn' && family === 'as') return tag;
    return script;
  }
  return tag && !/^en(-|$)/.test(tag) ? tag : script || tag || fallback;
}

export function matchVoice<T extends {lang: string; localService: boolean}>(voices: T[], language: string) {
  const normalize = (tag: string) => tag.toLowerCase().replaceAll('_', '-');
  const target = normalize(language);
  const matches = voices.filter(v => normalize(v.lang).split('-')[0] === target.split('-')[0]);
  return matches.find(v => v.localService && normalize(v.lang) === target)
    ?? matches.find(v => v.localService)
    ?? matches.find(v => normalize(v.lang) === target)
    ?? matches[0];
}

// Preserve whitespace, punctuation and combining marks. Break long phrases
// only between words, keeping the first phrase short for quick playback.
export function speechChunks(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  for (const token of text.match(/[^\s।॥!?。！？]+[।॥!?。！？]*\s*|[।॥!?。！？]+\s*|\s+/gu) ?? []) {
    if (current.trim() && current.length + token.length > (parts.length ? 128 : 72)) {
      parts.push(current);
      current = '';
    }
    current += token;
    if (/[.!?।॥。！？]["'”’)]*\s*$/u.test(token) || /\n/u.test(token)) {
      if (current.trim()) {
        parts.push(current);
        current = '';
      }
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

// Keep the displayed answer intact. Avoid reading Markdown decoration and
// link destinations aloud while preserving numbers, operators and Indic marks.
export function spokenAnswer(text: string): string {
  return text
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|[-*•>])\s+/gm, '')
    .replace(/\*\*|__|`+/g, '')
    .replace(/^\s*---+\s*$/gm, '')
    .trim();
}
