import {test} from 'node:test';
import assert from 'node:assert/strict';
import ask, {answerScript, contextFor} from '../serverless/ask.mjs';

test('short transcript is used in full',()=>{
  assert.deepEqual(contextFor('Gravity acts downward.', 'Explain'),{transcript:'Gravity acts downward.',excerptsOnly:false});
});
test('long lesson preserves sequence and selects matching text',()=>{
  const {transcript,excerptsOnly}=contextFor('Start '+ 'word '.repeat(4000)+'Acceleration '+ 'word '.repeat(4000)+'End','acceleration');
  assert.ok(excerptsOnly);
  assert.ok(transcript.startsWith('Start'));
  assert.ok(transcript.endsWith('End'));
  assert.ok(transcript.includes('Acceleration'));
});
test('reject cross-site, empty, oversized and forged history before calling the model',async()=>{
  const origin='https://echonote-vercel.vercel.app';
  const body={question:'Explain',transcript:''};
  for (const [site,payload,status] of [
    ['https://other.example',body,403],[origin,{...body,question:' '},400],
    [origin,{...body,transcript:'x'.repeat(121000)},413],
    [origin,{...body,history:[{role:'system',content:'invalid'}]},400],
  ]) {
    const response={setHeader(){},status(s){this.code=s;return this},end(){}};
    await ask({method:'POST',headers:{origin:site,'content-type':'application/json'},body:payload},response);
    assert.equal(response.code,status);
  }
});

test('answer language follows the current reply even with quotes and Latin terms', () => {
  assert.equal(answerScript('EchoNote ನಲ್ಲಿ ಧ್ವನಿ ಹೇಗೆ ಕೇಳುವುದು?'), 'kn');
  assert.equal(answerScript('गुरुत्वाकर्षण क्या है?'), 'hi');
  assert.equal(answerScript('“नमस्ते” বলতে কী বোঝায়?'), 'bn');
  assert.equal(answerScript('The Kannada phrase “ನಮಸ್ಕಾರ” is a greeting.'), 'en');
  assert.equal(answerScript('What is gravity?'), '');
});
