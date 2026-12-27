import type {DocumentSource} from './learningStore';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import ocrWorker from 'tesseract.js/dist/worker.min.js?url';

const languages:Record<string,string>={en:'eng',kn:'kan',hi:'hin',bn:'ben'};

async function recognize(image:File|HTMLCanvasElement, locale:string) {
  const lang=languages[locale];
  if(!lang)throw Error('For scans and images, choose English, Kannada, Hindi or Bengali.');
  const {createWorker}=await import('tesseract.js');
  let rejectFailure:(error:Error)=>void;
  const failure=new Promise<never>((_,reject)=>{rejectFailure=reject});
  const timeout=setTimeout(()=>rejectFailure(Error('Image recognition timed out. Check your connection and try again.')),60000);
  const opening=createWorker(lang,1,{workerPath:ocrWorker,workerBlobURL:false,
    corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0',
    langPath:'https://cdn.jsdelivr.net/npm/@tesseract.js-data/'+lang+'/4.0.0_best_int',
    errorHandler:()=>rejectFailure(Error('Could not load or run image recognition. Check your connection and try again.'))});
  try{
    const worker=await Promise.race([opening,failure]);
    return (await Promise.race([worker.recognize(image),failure])).data.text.trim();
  }finally{
    clearTimeout(timeout);
    void opening.then(worker=>worker.terminate(),()=>{}).catch(()=>{});
  }
}

function officeText(xml:Document) {
  if(xml.getElementsByTagName('parsererror').length)throw Error('A document section could not be read.');
  const paragraphs=Array.from(xml.getElementsByTagNameNS('*','p')).map(p=>
    Array.from(p.getElementsByTagName('*'),part=>{
      if(part.localName==='t')return part.textContent??'';
      if(part.localName==='tab')return '\t';
      if(part.localName==='br')return '\n';
      return '';
    }).join('').trim()).filter(Boolean);
  return paragraphs.join('\n');
}

async function plainText(file:File) {
  const probe=new Uint8Array(await file.slice(0,2).arrayBuffer());
  const encoding=probe[0]===0xff&&probe[1]===0xfe?'utf-16le':probe[0]===0xfe&&probe[1]===0xff?'utf-16be':'utf-8';
  return new TextDecoder(encoding).decode(await file.arrayBuffer()).slice(0,200000);
}

export async function readDocument(file:File, role:string, locale:string):Promise<DocumentSource> {
  if(file.size>20*1024*1024)throw Error('Choose a document under 20 MiB.');
  const parts:DocumentSource['parts']=[];
  const ext=file.name.split('.').at(-1)?.toLowerCase()??'';
  if(['txt','md','csv','srt','vtt'].includes(ext))parts.push({label:'Text',text:await plainText(file)});
  else if(ext==='pdf'){
    const pdfjs=await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc=pdfWorker;
    const loading=pdfjs.getDocument({data:await file.arrayBuffer(),enableXfa:false});
    try{
      const pdf=await loading.promise;
      if(pdf.numPages>80)throw Error('Split the PDF into files of 80 pages or fewer.');
      let scanned=0;
      for(let i=1;i<=pdf.numPages;i++){
        const page=await pdf.getPage(i);
        const content=await page.getTextContent();
        let text=content.items.map(item=>'str' in item?item.str:'').join(' ').trim();
        if(!text){
          if(++scanned>5)throw Error('Split scanned PDFs into files of five scanned pages or fewer.');
          const canvas=document.createElement('canvas');
          const unit=page.getViewport({scale:1});
          const viewport=page.getViewport({scale:Math.min(2,1800/Math.max(unit.width,unit.height))});
          canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
          await page.render({canvas,viewport}).promise;
          text=await recognize(canvas,locale);
        }
        page.cleanup();
        parts.push({label:'Page '+i,text:text.slice(0,12000)});
      }
    }finally{await loading.destroy()}
  } else if(ext==='pptx'||ext==='docx'){
    const {default:JSZip}=await import('jszip');
    const zip=await JSZip.loadAsync(file);
    const entries=ext==='docx'?['word/document.xml']:Object.keys(zip.files).filter(p=>/^ppt\/slides\/slide\d+\.xml$/.test(p))
      .sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
    if(entries.length>100)throw Error('Split the presentation into files of 100 slides or fewer.');
    for(const [index,name] of entries.entries()){
      const item=zip.file(name);
      if(!item)continue;
      const size=(item as unknown as {_data?:{uncompressedSize?:number}})._data?.uncompressedSize;
      if(typeof size!=='number'||size>3_000_000)throw Error('A document section is too large to read safely.');
      const xml=new DOMParser().parseFromString(await item.async('string'),'application/xml');
      const text=officeText(xml);
      parts.push({label:ext==='docx'?'Document':'Slide '+(index+1),text:text.slice(0,20000)});
    }
  } else if(['png','jpg','jpeg','webp','bmp'].includes(ext))parts.push({label:'Recognized text',text:await recognize(file,locale)});
  else throw Error('Choose PDF, PPTX, DOCX, plain text or an image. Use Transcribe for audio and video.');
  const readable=parts.filter(p=>p.text.trim());
  if(!readable.length)throw Error('No readable text found. Try a clearer image or paste the text.');
  return {id:crypto.randomUUID(),name:file.name,role,parts:readable};
}
