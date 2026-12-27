import {transcriptPractice} from '../src/utils/studyPractice.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chapters, clock, evidenceSegment, prepareTranscript, speakerFor} from '../src/utils/workspace.ts';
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
  assert.deepEqual(cleanGuide({...data,quiz:[{...question,correct:6}]},'study').quiz,[]);
  assert.deepEqual(cleanGuide({...data,quiz:[{...question,options:['a','b','c','a']}]},'study').quiz,[]);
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

test('a short transcript keeps grounded flashcards even when no quiz passes validation',()=>{
  const transcript='The team meets on Friday.';
  const result=cleanGuide({summary:transcript,topics:[{name:'Meeting',detail:transcript,quote:transcript}],
    cards:[{front:'When does the team meet?',back:'Friday',quote:transcript}],
    quiz:[{question:'What day?',options:['Monday','Tuesday','Friday','Wednesday'],correct:0,quote:'The team meets on Monday.'}]
  },'study',transcript,true);
  assert.equal(result.cards.length,1);
  assert.equal(result.quiz.length,0);
});

test('mind maps need supported topics without requiring a full study kit',()=>{
  const transcript='Rain feeds the garden.';
  const result=cleanGuide({summary:transcript,topics:[{name:'Rain',detail:transcript,quote:transcript}]},'map',transcript,true);
  assert.deepEqual(result.topics,[{name:'Rain',detail:transcript,quote:transcript}]);
  assert.equal(result.cards,undefined);
});

test('local practice copies original text, even with non-Latin characters',()=>{
  const passage='ಗುರುತ್ವಾಕರ್ಷಣೆ ವಸ್ತುಗಳನ್ನು ಭೂಮಿಯ ಕಡೆಗೆ ಎಳೆಯುತ್ತದೆ.';
  const result=transcriptPractice(passage);
  assert.equal(result.cards.length,1);
  assert.equal(result.cards[0].quote,passage);
  assert.ok(result.cards[0].front.includes('_____'));
  assert.equal(result.quiz[0].options[result.quiz[0].correct],result.cards[0].back);
  assert.equal(new Set(result.quiz[0].options).size,4);
  assert.equal(transcriptPractice('Hello.').cards.length,0);
  assert.equal(transcriptPractice('Hello world.').quiz.length,0);
});

test('large transcript requests retain matching passages and mark omitted context',()=>{
  const large='Opening. '+('Ordinary Hindi lesson. '.repeat(3200))+
    'The distinctive answer is gravity. '+('Later lesson. '.repeat(4800))+'Closing.';
  const prepared=prepareTranscript(large,'What is the distinctive answer?');
  assert.equal(prepared.excerptsOnly,true);
  assert.ok(prepared.transcript.startsWith('Opening.'));
  assert.ok(prepared.transcript.includes('The distinctive answer is gravity.'));
  assert.ok(prepared.transcript.endsWith('Closing.'));
  assert.ok(new TextEncoder().encode(JSON.stringify(prepared)).length<20000);
  assert.deepEqual(prepareTranscript('Short lesson.','What is it?'),{transcript:'Short lesson.',excerptsOnly:false});
});

test('valid evidenced study cards survive missing topics',()=>{
  const transcript='Gravity keeps a moon in orbit.';
  const card={front:'What keeps a moon in orbit?',back:'Gravity',quote:transcript};
  const result=cleanGuide({summary:transcript,topics:[],cards:[card],quiz:[]},'study',transcript,true);
  assert.deepEqual(result.cards,[card]);
  assert.deepEqual(result.topics,[]);
});
