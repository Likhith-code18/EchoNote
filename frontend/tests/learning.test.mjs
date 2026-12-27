import {test} from 'node:test';
import assert from 'node:assert/strict';
import ask from '../serverless/ask.mjs';
import {cleanLearning,learningPrompts,learningRequest} from '../serverless/learning.mjs';
import {addReview,chooseSources,sessionSources} from '../src/utils/learningStore.ts';

const source={id:'clip-1',label:'Physics · 0:12',text:'Net force equals mass times acceleration.'};
const valid={heading:'Newton’s second law',text:'The net force is mass times acceleration.',source:source.id,quote:source.text};

test('source packets reject duplicate IDs and oversized text',()=>{
  assert.equal(learningRequest({sources:[source,source]}),null);
  assert.equal(learningRequest({sources:[{...source,text:'x'.repeat(1101)}]}),null);
  assert.deepEqual(learningRequest({sources:[{...source,audio:'never forwarded'}]}),[source]);
});

test('discard invented evidence and withhold answers without matching excerpts',()=>{
  const fabricated={...valid,source:'wrong-id'};
  assert.deepEqual(cleanLearning({status:'supported',sections:[fabricated]},[source]).sections,[]);
  const result=cleanLearning({status:'supported',sections:[valid,{...valid,quote:'Force equals velocity.'}]},[source]);
  assert.equal(result.status,'supported');
  assert.equal(result.omitted,1);
  assert.deepEqual(result.sections,[valid]);
});

test('source selection retains matching multilingual content and recording offsets',()=>{
  const sources=sessionSources({id:'audio',title:'Lecture',source:'browser',segments:[
    {index:2,text:'ಗುರುತ್ವಾಕರ್ಷಣೆ',start_seconds:15,chunk_index:2},
    {index:3,text:'Newton’s laws',start_seconds:22,chunk_index:3}
  ]});
  const chosen=chooseSources(sources,'ಗುರುತ್ವಾಕರ್ಷಣೆ ಎಂದರೇನು');
  assert.equal(chosen[0].text,'ಗುರುತ್ವಾಕರ್ಷಣೆ');
  assert.deepEqual(chosen[0].audio,{id:'audio',second:15,chunk:2});
});

test('successful recall increases the interval, missed recall resets it',()=>{
  const now=Date.UTC(2026,0,1);
  const first=addReview([],source,'Physics',true,now);
  const second=addReview(first,source,'Physics',true,now);
  const retry=addReview(second,source,'Physics',false,now);
  assert.equal(first[0].due-now,86400000);
  assert.equal(second[0].due-now,172800000);
  assert.equal(retry[0].due-now,86400000);
  assert.equal(retry.length,1);
});

test('all flagship task prompts run through the same grounded endpoint',async t=>{
  t.mock.method(globalThis,'fetch',async (_url,opts)=>{
    const request=JSON.parse(opts.body);
    const user=JSON.parse(request.messages[1].content);
    assert.deepEqual(user.sources,[source]);
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({
      status:'supported',sections:[valid],followUp:'What if mass doubles?',verdict:'correct'
    })}}]}));
  });
  const previous=process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY='fixture-key';
  try {
    for(const [i,task] of Object.keys(learningPrompts).entries()){
      const response={setHeader(){},status(code){this.code=code;return this},end(){},json(data){this.body=data}};
      await ask({method:'POST',headers:{origin:'https://echonote-vercel.vercel.app','content-type':'application/json'},
        socket:{remoteAddress:'fixture-'+i},body:{question:'Explain.',task,locale:'en',transcript:'',sources:[source]}},response);
      assert.equal(response.body.data.status,'supported',task);
      assert.deepEqual(response.body.data.sections,[valid],task);
    }
  } finally {
    if(previous===undefined)delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY=previous;
  }
});

test('wrong-script text is withheld and initial viva can use a localized starter',()=>{
  const data={status:'supported',sections:[valid],followUp:'What does this mean?'};
  assert.equal(cleanLearning(data,[source],'kn').status,'insufficient');
  const localized=cleanLearning(data,[source],'kn',true);
  assert.equal(localized.fallback,true);
  assert.match(localized.followUp,/\p{Script=Kannada}/u);
  assert.ok(source.text.includes(localized.sections[0].quote));
});
