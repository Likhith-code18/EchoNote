import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import vm from 'node:vm';

const worker = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://echo.example';
const html = version => new Response('<script type="module" src="/assets/' + version + '.js"></script>');
function startWorker() {
  const handlers = new Map(), entries = new Map(), names = new Set(['echonote-shell-2','other']);
  let online = true, version = 'first', missing = '', failWrites = false, status = 200;
  const pathname = key => new URL(typeof key === 'string' ? key : key.url, origin).pathname;
  const fetch = async key => {
    if (!online) throw Error('offline');
    const path = pathname(key);
    if (path === missing) return new Response(null,{status:404});
    if (path === '/' && status !== 200) return new Response(null,{status});
    return path === '/' ? html(version) : new Response(path);
  };
  const cache = {
    match:async key=>entries.get(pathname(key))?.clone(),
    put:async (key,value)=>{if(failWrites) throw Error('full'); entries.set(pathname(key),value.clone())},
    addAll:async paths=>{
      const responses=await Promise.all(paths.map(async p=>fetch(p)));
      if(responses.some(r=>!r.ok)) throw Error('missing');
      await Promise.all(paths.map((p,i)=>cache.put(p,responses[i])));
    },
  };
  vm.runInNewContext(worker,{URL,Response,fetch,
    caches:{open:async name=>{names.add(name);return cache}, keys:async()=>[...names],delete:async name=>names.delete(name)},
    self:{location:{origin},addEventListener:(key,handler)=>handlers.set(key,handler),skipWaiting:async()=>{},clients:{claim:async()=>{}}},
  });
  function event(type, path='/', method='GET', mode='navigate') {
    let done, response;
    handlers.get(type)({request:{url:origin+path,method,mode},waitUntil:p=>{done=p},respondWith:p=>{response=p}});
    return {done,response};
  }
  return {event,entries,names,
    offline:()=>{online=false}, deploy:(v,unavailable='')=>{version=v;missing=unavailable},
    failWrites:()=>{failWrites=true}, status:n=>{status=n}};
}

test('a failed offline refresh preserves the previous complete shell', async () => {
  const app=startWorker();
  await app.event('install').done;
  await app.event('activate').done;
  assert.deepEqual([...app.names].sort(),['echonote-shell-3','other']);
  app.deploy('second','/assets/second.js');
  const online=app.event('fetch');
  assert.match(await (await online.response).text(),/second\.js/);
  await online.done;
  app.offline();
  assert.match(await (await app.event('fetch').response).text(),/first\.js/);
  assert.ok(app.entries.has('/assets/first.js'));
});

test('a complete refresh becomes available offline and during a server outage', async () => {
  const app=startWorker();
  await app.event('install').done;
  app.deploy('second');
  const request=app.event('fetch');
  await request.response;
  await request.done;
  app.status(503);
  assert.match(await (await app.event('fetch').response).text(),/second\.js/);
  app.offline();
  assert.equal(await (await app.event('fetch','/assets/second.js','GET','cors').response).text(),'/assets/second.js');
});

test('cache storage errors do not break live pages or cache API requests', async () => {
  const app=startWorker();
  await app.event('install').done;
  app.failWrites();
  app.deploy('second');
  const visit=app.event('fetch');
  assert.equal((await visit.response).status,200);
  await visit.done;
  const asset=await app.event('fetch','/assets/second.js','GET','cors').response;
  assert.equal(asset.status,200);
  assert.equal(app.event('fetch','/api/ask','POST','cors').response,undefined);
  assert.equal(app.event('fetch','/mithi/model.bin','GET','cors').response,undefined);
});
