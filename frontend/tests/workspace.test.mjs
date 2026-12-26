import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chapters, clock, evidenceSegment, speakerFor} from '../src/utils/workspace.ts';
import {cleanGuide,splitEvidence} from '../serverless/ask.mjs';

const parts=[
  {index:0,start_seconds:0,text:'Today we discuss gravity.'},
  {index:1,start_seconds:12,text:'Next we plan a club.'},
  {index:2,start_seconds:20,text:'Priya sends the invitations.'}
];

test('chapters follow transitions and point to actual timestamps',()=>{
  assert.deepEqual(chapters(parts).map(c=>c.first.index),[0,1]);
  assert.equal(clock(72.8),'01:12');
  assert.equal(clock(null),'Untimed');
  assert.deepEqual(chapters([]),[]);
});
test('proof rejects invented quotations and maps real quotes to a segment',()=>{
  const source=parts.map(p=>p.text).join(' ');
  const result=splitEvidence('Priya.\nSOURCE: Priya sends the invitations.\nSOURCE: Maya sends them.',source);
  assert.deepEqual(result,{answer:'Priya.',evidence:['Priya sends the invitations.']});
  assert.equal(evidenceSegment(parts,result.evidence[0]).index,2);
  assert.equal(evidenceSegment(parts,'gravity. Next').index,0);
  assert.equal(evidenceSegment(parts,'Missing'),undefined);
});
test('estimated labels repeat within a session and reset for a new one',()=>{
  const tone=hz=>Float32Array.from({length:16000},(_,i)=>0.4*Math.sin(2*Math.PI*hz*i/16000));
  const session={};
  assert.equal(speakerFor(session,tone(120)),1);
  assert.equal(speakerFor(session,tone(220)),2);
  assert.equal(speakerFor(session,tone(125)),1);
  assert.equal(speakerFor(session,new Float32Array(16000)),undefined);
  assert.equal(speakerFor({},tone(220)),1);
});
test('study kit discards duplicate choices and invalid answer keys',()=>{
  const data={summary:'hello',topics:[{name:'Gravity',detail:'Acceleration'}],cards:[{front:'Q',back:'A'}]};
  const question={question:'Which?',options:['a','b','c','d'],correct:1};
  assert.equal(cleanGuide({...data,quiz:[{...question,correct:6}]},'study'),null);
  assert.equal(cleanGuide({...data,quiz:[{...question,options:['a','b','c','a']}]},'study'),null);
  assert.equal(cleanGuide({...data,quiz:[question]},'study').quiz[0].correct,1);
  assert.deepEqual(cleanGuide({summary:'Talk'},'meeting').actions,[]);
});

test('notes retain only exact quotes and replace invented figures with the source',()=>{
  const source='A ball falls toward Earth.';
  const notes=cleanGuide({summary:'Gravity',topics:[
    {name:'Ball',detail:'Speed 9.8',quote:source},
    {name:'Earth',detail:'A planet',quote:'unrelated'}
  ]},'notes',source);
  assert.equal(notes.topics[0].detail, source);
  assert.equal(notes.topics[1].quote,'');
});
