import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exportFormats,subtitleText} from '../src/utils/transcript.ts';

test('subtitle exports skip silence, keep chronological order and escape WebVTT text', () => {
  const segments=[
    {text:'Later <term> & example',start_seconds:3,end_seconds:5},
    {text:'  ',start_seconds:null,end_seconds:null},
    {text:'First\n\nline',start_seconds:0,end_seconds:0.0002},
  ];
  assert.ok(exportFormats({segments}).includes('srt'));
  assert.equal(subtitleText(segments,'srt'),'1\n00:00:00,000 --> 00:00:00,001\nFirst\nline\n\n2\n00:00:03,000 --> 00:00:05,000\nLater <term> & example\n');
  assert.equal(subtitleText(segments,'vtt'),'WEBVTT\n\n1\n00:00:00.000 --> 00:00:00.001\nFirst\nline\n\n2\n00:00:03.000 --> 00:00:05.000\nLater &lt;term&gt; &amp; example\n');
  assert.equal(segments[0].start_seconds,3);
});
test('do not export partial subtitles when a spoken segment has no timing', () => {
  const segments=[{text:'Untimed speech',start_seconds:null,end_seconds:null}];
  assert.deepEqual(exportFormats({segments}),['txt','md','json']);
  assert.throws(()=>subtitleText(segments,'srt'),/requires timing/);
});
