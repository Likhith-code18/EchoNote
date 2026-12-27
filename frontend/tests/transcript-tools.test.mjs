import {test} from 'node:test';
import assert from 'node:assert/strict';
import {translationPages, originalTopics, meetingExcerpts} from '../src/utils/toolResults.ts';
import {chapters} from '../src/utils/workspace.ts';
import {cleanGuide} from '../serverless/ask.mjs';

test('translation includes all text in order even for a long mixed-language lecture',()=>{
  const text=('Lecture one. ವಿಷಯವನ್ನು ವಿವರಿಸಿ. অনুবাদ করুন। Next step. '.repeat(400))+'The last line.';
  const pages=translationPages(text);
  assert.ok(pages.length>1);
  assert.equal(pages.join(''),text.trim());
  assert.ok(pages.every(s=>s.length<=1800));
  assert.equal(cleanGuide({summary:'Short abstract.'},'translate'),null);
  assert.deepEqual(cleanGuide({translation:'ಒಂದು ಪಾಠ.'},'translate'),{translation:'ಒಂದು ಪಾಠ.'});
});

test('short recordings provide distinct jump targets and omit silent segments',()=>{
  const segments=['First idea.', '', 'Second idea.','Final idea.'].map((text,index)=>({index,text,start_seconds:index*4}));
  assert.deepEqual(chapters(segments).map(c=>c.first.index),[0,2,3]);
  assert.deepEqual(chapters([{index:0,text:' '}]),[]);
});

test('map keeps exact evidence with case and spacing adjusted by generation',()=>{
  const transcript='The  Class agreed on Friday.';
  const data=cleanGuide({summary:'Timing',topics:[{name:'Day',detail:'Friday',quote:'the class agreed on Friday'}]},'map',transcript,true);
  assert.equal(data.topics[0].quote,'The  Class agreed on Friday');
  assert.equal(cleanGuide({summary:'Timing',topics:[{name:'Day',detail:'Monday',quote:'the class agreed on Monday'}]},'map',transcript,true),null);
});

test('local map and meeting excerpts use only the original speech',()=>{
  const passage='Today we met. We decided to release on Monday. Ravi will prepare slides.';
  assert.deepEqual(originalTopics(passage).topics.map(t=>t.detail),passage.split(/(?<=\.) /));
  const report=meetingExcerpts(passage);
  assert.deepEqual(report.decisions,['We decided to release on Monday.']);
  assert.deepEqual(report.actions,[{task:'Ravi will prepare slides.',owner:'',deadline:''}]);
  assert.deepEqual(meetingExcerpts('The forest grew quietly.').actions,[]);
});
