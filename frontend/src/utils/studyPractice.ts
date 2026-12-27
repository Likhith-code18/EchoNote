export type Flashcard = {front:string;back:string;quote?:string};
export type StudyQuestion = {question:string;options:string[];correct:number;why:string;quote?:string};

const words = (text:string) => Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+/gu));
const wordKey = (word:string) => word.normalize('NFC').toLowerCase();

// A cloze exercise copies text from the transcript. Every answer is a word
// from the same transcript, and only the original word fills the quoted gap.
export function transcriptPractice(transcript:string) {
  const sentences = typeof Intl.Segmenter==='function'
    ? Array.from(new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(transcript),({segment})=>segment)
    : transcript.split(/(?<=[.!?।])\s+|\n+/u);
  const vocabulary = new Map<string,string>();
  for (const [word] of words(transcript)) {
    if (word.length>=3) vocabulary.set(wordKey(word),word);
    if (vocabulary.size>=250) break;
  }
  const cards:Flashcard[]=[];
  const quiz:StudyQuestion[]=[];
  const prompts=new Set<string>();
  for (const sentence of sentences) {
    const quote=sentence.trim();
    const candidates=words(quote);
    if (quote.length>320 || candidates.length<2) continue;
    const word=candidates.reduce((best, item)=>item[0].length>=best[0].length?item:best);
    const answer=word[0];
    const front=quote.slice(0,word.index)+' _____ '+quote.slice(word.index+answer.length);
    if (prompts.has(front)) continue;
    prompts.add(front);
    cards.push({front, back:answer, quote});
    const distractors=Array.from(vocabulary).filter(([key])=>key!==wordKey(answer)).slice(0,3).map(([,value])=>value);
    if (distractors.length===3) {
      const correct=quiz.length%4;
      const options=[...distractors];
      options.splice(correct,0,answer);
      quiz.push({question:front,options,correct,why:'This word appears in the original passage.',quote});
    }
    if (cards.length===3) break;
  }
  return {cards,quiz};
}
