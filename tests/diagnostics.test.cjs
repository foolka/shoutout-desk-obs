const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Store}=require('../core/store.cjs');
const {Diagnostics,buildReport,uploadReport,ENDPOINT}=require('../core/diagnostics.cjs');
const {validReport,MAX_EVENTS,MAX_BYTES}=require('../core/diagnostic-schema.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'shoutout-diagnostics-'));
  let now=Date.now();const store=new Store(path.join(root,'shoutouts.sqlite'),()=>now);
  store.rememberAccount('123','test_channel');store.add('private_person');
  t.after(()=>{store.close();fs.rmSync(root,{recursive:true,force:true});});
  const options=()=>({root,product:'obs',version:'0.3.4',hours:24,now});
  return {root,store,options,advance:ms=>now+=ms,now:()=>now};
}
test('report only includes selected channel/period, pseudonyms and allowlisted fields; database unchanged',t=>{
  const f=fixture(t),s=f.store;
  const old=s.enqueue('123','private_person');s.finish(old,'sent','access_token=very_private_secret',f.now()-2*86400000);
  s.db.prepare('UPDATE attempts SET created_at=? WHERE id=?').run(f.now()-2*86400000,old);
  s.observeShoutout('123','another_private_person',f.now()-10000);
  s.add('foreign_person','999');const other=s.enqueue('999','foreign_person');s.finish(other,'failed','secret_foreign');
  s.add('current_person');const current=s.enqueue('123','current_person');s.finish(current,'failed','OAuth token never send this');
  const before=JSON.stringify(s.db.prepare('SELECT * FROM attempts').all());
  const report=buildReport(f.options()),serialized=JSON.stringify(report);
  assert(validReport(report));assert.equal(report.events.length,2);
  for(const secret of ['private_person','current_person','foreign_person','token','OAuth','very_private_secret','secret_foreign'])assert(!serialized.includes(secret));
  assert.equal(before,JSON.stringify(s.db.prepare('SELECT * FROM attempts').all()));
  assert.notEqual(report.events[0].subject,buildReport(f.options()).events[0].subject);
});
test('local capture records state/queue transitions and never stores OAuth or chat text',t=>{
  const f=fixture(t),log=new Diagnostics(f.root,f.now);
  const id=f.store.enqueue('123','private_person');
  const state={prefs:{provider:'direct',enabled:true,cooldownHours:24},auth:{status:'retrying',accessToken:'secret_value'},connected:false,live:false,people:[{}],history:f.store.history('123'),message:'SECRET_CHAT'};
  log.capture('123',state);f.advance(1000);f.store.finish(id,'sent');
  log.capture('123',{...state,connected:true,live:true,history:f.store.history('123')});
  const report=buildReport(f.options());
  assert(report.events.some(e=>e.type==='connection'&&e.status==='connected'));
  assert(report.events.some(e=>e.type==='auth'&&e.status==='retrying'));
  assert(report.events.some(e=>e.type==='attempt'&&e.status==='sent'));
  const files=fs.readdirSync(path.join(f.root,'diagnostics'));
  const text=fs.readFileSync(path.join(f.root,'diagnostics',files[0]),'utf8');
  assert(!text.includes('secret_value'));assert(!text.includes('SECRET_CHAT'));
  assert(!JSON.stringify(report).includes('private_person'));
});
const clip={login:'Private_Person',clipId:'SecretClip-Ab_c',status:'retry',reason:'metadata_http',
  quality:1080,elapsedMs:750,tries:2,http:503};
// Use the same UTC rotation as the journal.
function journal(f){
  return path.join(f.root,'diagnostics',new Date(f.now()).toISOString().slice(0,10)+'.jsonl');
}
test('clips are synchronous, scoped and linked to attempts only within each report',t=>{
  const f=fixture(t),log=new Diagnostics(f.root,f.now);
  log.clip('123',{...clip,status:'failed'});
  f.advance(3600001);
  log.clip('999',{...clip,status:'chat_failed',reason:'chat'});
  const at=f.now();
  const data={...clip,url:'https://private.example/video',text:'PRIVATE_MESSAGE',token:'PRIVATE_TOKEN'};
  assert.equal(log.clip('123',data),undefined);
  const local=fs.readFileSync(journal(f),'utf8');
  const key=JSON.parse(local.trim().split('\n').at(-1)).event;
  f.advance(10);
  log.clip('123',{...clip,status:'playing',reason:'none',http:0});
  log.clip('123',{...clip,clipId:clip.clipId.toLowerCase(),status:'replacement',reason:'stalled'});
  const id=f.store.enqueue('123','private_person');
  log.capture('123',{history:f.store.history('123')});
  f.store.finish(id,'sent');
  log.capture('123',{history:f.store.history('123')});
  const options={...f.options(),hours:1,product:'desktop'};
  const r=buildReport(options),serialized=JSON.stringify(r);
  assert.equal(r.availableFrom,at);
  assert(validReport(r,f.now()));
  const clips=r.events.filter(e=>e.type==='clip'),attempts=r.events.filter(e=>e.type==='attempt');
  assert.deepEqual(clips.map(e=>e.status),['playing','replacement','retry']);
  assert.equal(attempts.length,2);
  assert.match(clips[0].subject,/^u_[a-f0-9]{12}$/);
  assert.match(clips[0].clipId,/^c_[a-f0-9]{12}$/);
  assert([...clips,...attempts].every(e=>e.subject===clips[0].subject));
  assert.notEqual(clips[1].clipId,clips[0].clipId);
  assert.deepEqual(clips[2],{at,type:'clip',status:'retry',subject:clips[0].subject,clipId:clips[0].clipId,
    reason:'metadata_http',quality:1080,elapsedMs:750,tries:2,http:503});
  const another=buildReport({...options,product:'obs'}).events.find(e=>e.type==='clip');
  assert.notEqual(another.subject,clips[0].subject);
  assert.notEqual(another.clipId,clips[0].clipId);
  const journalText=fs.readFileSync(journal(f),'utf8');
  for(const secret of [clip.login,clip.login.toLowerCase(),clip.clipId,data.url,data.text,data.token]){
    assert(!serialized.includes(secret));assert(!journalText.includes(secret));
  }
  assert(!serialized.includes(key.subject));assert(!serialized.includes(key.clipId));
});
test('invalid clip inputs and edited journal entries cannot become attempts or leak extra fields',t=>{
  const f=fixture(t),log=new Diagnostics(f.root,f.now);
  for(const account of ['abc','123x',123,['123']])log.clip(account,clip);
  for(const patch of [{login:'link.test'},{clipId:'https://secret'},{status:'sent'},{reason:'other'},
    {quality:10001},{tries:0},{http:99},{elapsedMs:'200'}])log.clip('123',{...clip,...patch});
  assert(!fs.existsSync(journal(f)));
  log.clip('123',clip);
  const file=journal(f),row=JSON.parse(fs.readFileSync(file,'utf8'));
  const legacy={at:f.now(),type:'attempt',subject:'private_person',status:'queued',reason:'none',tries:0,retryAt:0};
  for(const event of [legacy,{...legacy,type:'untrusted'},{...legacy,status:'playing'},null,
    {...row.event,reason:'SECRET'},{...row.event,clipId:'SECRET'},{...row.event,http:999},
    {...row.event,text:'SECRET',url:'https://secret',status:'ended'}]){
    fs.appendFileSync(file,JSON.stringify({...row,event})+'\n');
  }
  fs.appendFileSync(file,JSON.stringify({...row,at:String(row.at)})+'\n');
  const r=buildReport(f.options());
  assert.deepEqual(r.events.map(e=>e.type),['clip','attempt','clip']);
  assert(r.events.every(e=>e.subject===r.events[0].subject));
  assert(!/private_person|secret/i.test(JSON.stringify(r)));
  for(const patch of [{clipId:clip.clipId},{subject:clip.login},{retryAt:0},{http:600},{tries:11},
    {elapsedMs:900001},{quality:0.5},{status:'queued'},{reason:'timeout'},{type:'attempt'}]){
    assert.equal(validReport({...r,events:[{...r.events[0],...patch}]}),false);
  }
});
test('clips share the daily file, report size and newest-event limits',t=>{
  const f=fixture(t),log=new Diagnostics(f.root,f.now);
  for(let day=0;day<3;day++){
    if(day)f.advance(86400000);
    log.clip('123',{...clip,quality:10000,elapsedMs:900000,tries:10,http:599});
    const file=journal(f),line=fs.readFileSync(file,'utf8');
    const capacity=Math.floor(262144/Buffer.byteLength(line));
    fs.appendFileSync(file,line.repeat(capacity-1));
    log.clip('123',{...clip,quality:10000,elapsedMs:900000,tries:10,http:599});
    assert.equal(fs.statSync(file).size,capacity*Buffer.byteLength(line));
    if(!day)assert(buildReport(f.options()).truncated);
  }
  const r=buildReport({...f.options(),hours:168});
  assert(r.truncated);assert.equal(r.events.length,MAX_EVENTS);
  assert.equal(r.events[0].at,f.now());
  assert(Buffer.byteLength(JSON.stringify(r))<=MAX_BYTES);
});
test('dock and worker describe the same report and keep all confirmation fields',()=>{
  for(const [locale,copy] of Object.entries(require('../core/diagnostic-copy.cjs'))){
    const dock=JSON.parse(fs.readFileSync(path.join(__dirname,'../data/locale',locale+'.json'),'utf8'));
    assert.equal(dock.diagnostic_help,copy.help);
    assert.equal(dock.diagnostic_confirm,copy.confirm);
    assert.deepEqual(copy.confirm.match(/%\d/g),['%1','%2','%3']);
  }
});
test('worker failure logs only contribute safe codes; report works without the worker',t=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.root,'worker-process.log'),JSON.stringify({time:new Date(f.now()).toISOString(),reason:'FILES_MISSING',secret:'DO_NOT_SEND'})+'\n'+JSON.stringify({time:new Date(f.now()).toISOString(),reason:'SECRET_CODE'})+'\n');
  const r=buildReport(f.options());assert(r.events.some(e=>e.reason==='FILES_MISSING'));assert(!JSON.stringify(r).includes('SECRET'));
  const worker={...r.events[0],status:'retrying',reason:'timeout',tries:2,retryAt:f.now()+10000};
  assert(validReport({...r,events:[worker]}));
  assert(!validReport({...r,events:[{...worker,status:'playing'}]}));
  assert(!validReport({...r,events:[{...worker,reason:'metadata_http'}]}));
});
test('invalid period or missing channel cannot send a report',t=>{
  const f=fixture(t);assert.throws(()=>buildReport({...f.options(),hours:2}),/invalid_period/);
  assert.throws(()=>buildReport({...f.options(),account:{id:'999',channel:''}}),/channel_required/);
});
test('strict schema rejects unexpected fields, script content and credentials at every level',t=>{
  const f=fixture(t);f.store.enqueue('123','private_person');const report=buildReport(f.options());
  for(const edit of [r=>r.token='secret',r=>r.state.token='secret',r=>r.events[0].detail='secret',r=>r.channel='<script>',r=>r.channel=['test'],r=>r.events[0].reason='secret']){
    const copy=structuredClone(report);edit(copy);assert.equal(validReport(copy),false);
  }
});
test('upload has fixed HTTPS destination, no credentials, no redirects and stable id',async t=>{
  const f=fixture(t);
  new Diagnostics(f.root,f.now).clip('123',clip);
  const r=buildReport(f.options());let count=0;
  assert.equal(r.events[0].type,'clip');
  const request=async(url,options)=>{count++;assert.equal(url,ENDPOINT);assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert.deepEqual(Object.keys(options.headers),['content-type']);assert.deepEqual(JSON.parse(options.body),r);return new Response(JSON.stringify({id:r.id}));};
  assert.deepEqual(await uploadReport(r,{fetch:request}),{id:r.id});assert.deepEqual(await uploadReport(r,{fetch:request}),{id:r.id});assert.equal(count,2);
  await assert.rejects(uploadReport(r,{fetch:async()=>new Response('{}',{status:429})}),/rate_limited/);
  await assert.rejects(uploadReport(r,{fetch:async()=>new Response('x'.repeat(3000))}),/invalid_response/);
});
