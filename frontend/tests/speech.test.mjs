import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speechLanguage, matchVoice, spokenAnswer } from '../src/utils/speech.ts';

test('auto transcripts, script hints and explicit languages', () => {
  assert.equal(speechLanguage('Hola', 'spanish', 'en-US'), 'es');
  assert.equal(speechLanguage('नमस्ते', '', 'en-US'), 'hi');
  assert.equal(speechLanguage('नमस्कार', 'marathi', 'en-US'), 'mr');
  assert.equal(speechLanguage('ನಮಸ್ಕಾರ', 'en', 'en-US'), 'kn');
  assert.equal(speechLanguage('こんにちは', '', 'en-US'), 'ja');
  assert.equal(speechLanguage('Hello', '', 'en-US'), 'en-US');
});

test('prefer local, allow an online match, never substitute unrelated English', () => {
  const english = {lang:'en-US', localService:true};
  const online = {lang:'hi-IN', localService:false};
  const local = {lang:'hi_IN', localService:true};
  assert.equal(matchVoice([english, online], 'hi'), online);
  assert.equal(matchVoice([english, online, local], 'hi-IN'), local);
  assert.equal(matchVoice([english], 'kn'), undefined);
});

import { indianVoices } from '../src/utils/indianVoice.ts';

test('automatic Indian voice selection with no device voice', () => {
  for (const [language, text] of Object.entries({
    kn: 'ನಮಸ್ಕಾರ', hi: 'नमस्ते', te: 'నమస్కారం', ta: 'வணக்கம்', ml: 'നമസ്കാരം',
    bn: 'নমস্কার', gu: 'નમસ્તે', pa: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ', or: 'ନମସ୍କାର',
  })) {
    const tag = speechLanguage(text, '', 'en-US');
    assert.equal(tag, language);
    assert.ok(indianVoices[tag]);
  }
  for (const [tag, name] of Object.entries(indianVoices)) {
    assert.equal(speechLanguage('', name, 'en-US'), tag);
  }
});

test('Indian scripts override stale hints while shared scripts retain language', () => {
  assert.equal(speechLanguage('नमस्ते', 'kn', 'en-US'), 'hi');
  assert.equal(speechLanguage('নমস্কার', 'hi', 'en-US'), 'bn');
  assert.equal(speechLanguage('ನಮಸ್ಕಾರ', 'bn', 'en-US'), 'kn');
  assert.equal(speechLanguage('নমস্কাৰ', 'as', 'en-US'), 'as');
  assert.equal(speechLanguage('नमस्कार', 'mr', 'en-US'), 'mr');
});

import { speechChunks } from '../src/utils/speech.ts';

test('preserves Indian words and combining marks across the old 200-character boundary', () => {
  for (const word of ['ಕನ್ನಡದಲ್ಲಿ', 'नमस्कार', 'বাংলাদেশ']) {
    const text = (word + ' ').repeat(83) + word;
    const pieces = speechChunks(text);
    assert.ok(pieces.length > 2);
    assert.equal(pieces.join(''), text);
    for (const part of pieces) assert.ok(part.trim().split(' ').every(w => w === word));
  }
});

test('keeps punctuation and complete phrases even with no space after a danda', () => {
  const text = 'नमस्ते।आज मौसम अच्छा है!\nಹೇಗಿದ್ದೀರಿ? ঠিক আছে।';
  assert.deepEqual(speechChunks(text), ['नमस्ते।','आज मौसम अच्छा है!\n','ಹೇಗಿದ್ದೀರಿ? ','ঠিক আছে।']);
  assert.deepEqual(speechChunks('ಕಾ'.repeat(160)), ['ಕಾ'.repeat(160)]);
});

test('spoken AI answer preserves words, punctuation and units without markup', () => {
  assert.equal(spokenAnswer('**ಗುರಿ**\n- ವೇಗ 9.8 m/s²'), 'ಗುರಿ\nವೇಗ 9.8 m/s²');
  assert.equal(spokenAnswer('## উত্তর\n[পড়ুন](https://example.com)'), 'উত্তর\nপড়ুন');
  assert.equal(spokenAnswer('**गुरुत्वाकर्षण** पृथ्वी की ओर खींचता है।'), 'गुरुत्वाकर्षण पृथ्वी की ओर खींचता है।');
});

test('one quoted word does not pick the wrong voice for a longer answer', () => {
  assert.equal(speechLanguage('ಕನ್ನಡ में इस विषय का मतलब क्या है?', '', 'en-US'), 'hi');
  assert.equal(speechLanguage('The word ನಮಸ್ಕಾರ is a polite greeting in Kannada.', 'en', 'en-US'), 'en');
  assert.equal(speechLanguage('EchoNote ನಲ್ಲಿ ಧ್ವನಿಯನ್ನು ಹೇಗೆ ಕೇಳುವುದು?', 'en', 'en-US'), 'kn');
});
