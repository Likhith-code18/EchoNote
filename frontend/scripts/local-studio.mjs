// Serve a built hosted-mode client with the same two server-only handlers.
import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import ask from '../serverless/ask.mjs';
import transcribe from '../serverless/transcribe.mjs';

const root=resolve(process.argv[2] || 'dist-groq');
const host='127.0.0.1:4187';
const policy=JSON.parse(await readFile(new URL('../vercel-voices.json',import.meta.url),'utf8'));
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css',
  '.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json','.json':'application/json',
  '.wasm':'application/wasm','.wav':'audio/wav'};
await stat(resolve(root,'index.html'));
http.createServer(async(req,res)=>{
  try{
    if(req.headers.host!==host)return res.writeHead(403).end();
    const path=new URL(req.url,'http://'+host).pathname;
    for(const rule of policy.headers){
      if(new RegExp('^'+rule.source+'$').test(path))for(const h of rule.headers)res.setHeader(h.key,h.value);
    }
    if(path==='/api/ask'||path==='/api/transcribe'){
      if(req.headers.origin!=='http://'+host)return res.writeHead(403).end();
      // Enforce the local origin before adapting the validated request.
      req.headers.origin='https://echonote-vercel.vercel.app';
      delete req.headers['x-vercel-forwarded-for'];
      res.status=code=>{res.statusCode=code;return res};
      res.json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))};
      await (path==='/api/ask'?ask:transcribe)(req,res);
      return;
    }
    if(!['HEAD','GET'].includes(req.method))return res.writeHead(405).end();
    if(!/^\/(?:$|index\.html|sw\.js|manifest\.webmanifest|signal\.svg|icons\.svg|favicon\.svg|echo-\d+\.png|(?:assets|mithi)\/[a-zA-Z0-9_./-]+)$/.test(path))
      return res.writeHead(404).end();
    const file=resolve(root,path==='/'?'index.html':path.slice(1));
    if(!file.startsWith(root+sep)||!(await stat(file)).isFile())return res.writeHead(404).end();
    res.setHeader('Content-Type',types[extname(file)]||'application/octet-stream');
    createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  }catch{if(!res.headersSent)res.writeHead(404);res.end()}
}).listen(4187,'127.0.0.1',()=>console.log('EchoNote local: http://'+host));
