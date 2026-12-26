import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speechLanguage, matchVoice } from '../src/utils/speech.ts';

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
