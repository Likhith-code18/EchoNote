// Preserve source order and avoid dropping the middle of a long translation.
export function translationPages(text:string) {
  const pages:string[]=[];
  let remaining=text.trim();
  while(remaining.length>1800){
    const window=remaining.slice(0,1800);
    const boundary=Math.max(window.lastIndexOf('. '),window.lastIndexOf('। '),window.lastIndexOf('\n'));
    let end=boundary>=800?boundary+1:window.lastIndexOf(' ');
    if(end<800)end=window.length;
    if(/[\uD800-\uDBFF]/.test(window[end-1]))end--;
    pages.push(remaining.slice(0,end));
    remaining=remaining.slice(end);
  }
  if(remaining)pages.push(remaining);
  return pages;
}

export function originalTopics(transcript:string) {
  const text=transcript.trim();
  const phrases=text.split(/(?<=[.!?।])\s+|\n+/u).filter(Boolean);
  const size=Math.ceil(phrases.length/6);
  const topics=[];
  for(let i=0;i<phrases.length;i+=size){
    const detail=phrases.slice(i,i+size).join(' ');
    const name=phrases[i].split(/\s+/u).slice(0,6).join(' ').slice(0,70);
    topics.push({name,detail,quote:''});
  }
  return {summary:text.split(/\s+/u).slice(0,10).join(' ').slice(0,100),topics};
}

export function meetingExcerpts(transcript:string) {
  const sentences=transcript.split(/(?<=[.!?।])\s+|\n+/u).map(x=>x.trim()).filter(Boolean);
  const decisions=sentences.filter(s=>/\b(?:decided|agreed|approved|resolved|confirmed)\b/iu.test(s));
  const actions=sentences.filter(s=>/\b(?:will|shall|please|need to|must|assigned|action item)\b/iu.test(s))
    .map(task=>({task,owner:'',deadline:''}));
  return {summary:sentences.slice(0,2).join(' '),decisions,actions};
}
