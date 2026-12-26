// Render with the browser's text shaping so Indic ligatures survive PDF export.
export async function downloadNotes(title:string, blocks:[string,string][]) {
  await document.fonts.ready;
  const canvas=document.createElement('canvas');
  canvas.width=1240; canvas.height=1754;
  const ctx=canvas.getContext('2d')!;
  const pages:Uint8Array[]=[];
  let y=0;
  function start(){
    ctx.fillStyle='white';ctx.fillRect(0,0,1240,1754);
    ctx.fillStyle='#2456dc';ctx.fillRect(0,0,1240,16);
    ctx.font='bold 25px sans-serif';ctx.fillText('EchoNote    /    '+title,84,92,1060);
    ctx.fillStyle='#6781a6';ctx.font='22px sans-serif';ctx.fillText('EchoNote     •     '+(pages.length+1),84,1686);
    y=174;
  }
  function finish(){
    pages.push(Uint8Array.from(atob(canvas.toDataURL('image/jpeg',0.93).split(',')[1]),c=>c.charCodeAt(0)));
  }
  start();
  for(const [heading,body] of blocks){
    if(y>1460){finish();start();}
    ctx.fillStyle='#2352bd';ctx.font='bold 33px sans-serif';ctx.fillText(heading,84,y,1060);y+=56;
    for(const paragraph of body.split('\n')){
      let line='';
      function write(){
        if(y>1600){finish();start();}
        ctx.font='29px sans-serif';ctx.fillStyle='#182e53';ctx.fillText(line,84,y,1060);y+=48;
      }
      ctx.font='29px sans-serif';
      for(const word of paragraph.split(/\s+/u)){
        if(line && ctx.measureText(line+' '+word).width>1060){write();line='';}
        line+=(line?' ':'')+word;
      }
      write();
    }
    y+=44;
  }
  finish();
  const bytes:BlobPart[]=[];
  const offsets=[0];
  let length=0;
  function add(value:string|Uint8Array){
    const data=typeof value==='string'?new TextEncoder().encode(value):value;
    bytes.push(data.slice());length+=data.length;
  }
  function object(body:string,stream?:Uint8Array){
    const id=offsets.length;
    offsets.push(length);
    add(id+' 0 obj\n<< '+body+(stream?' /Length '+stream.length:'')+' >>\n');
    if(stream){add('stream\n');add(stream);add('\nendstream\n');}
    add('endobj\n');
  }
  add('%PDF-1.4\n');
  object('/Type /Catalog /Pages 2 0 R');
  object('/Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+']');
  pages.forEach((page,i)=>{
    const id=3+i*3;
    object('/Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Pic '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R');
    object('/Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',page);
    object('',new TextEncoder().encode('q 595 0 0 842 0 0 cm /Pic Do Q'));
  });
  const xref=length;
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for(const offset of offsets.slice(1)) add(String(offset).padStart(10,'0')+' 00000 n \n');
  add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(bytes,{type:'application/pdf'}));
  a.download=title.slice(0,100)+' - notes.pdf';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
