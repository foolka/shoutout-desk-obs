const {test}=require('node:test'),assert=require('node:assert/strict');
const {selection,recentClipWindow,clipQuery,ClipCatalog}=require('../core/clip-selection.cjs');
const {resolveClip,mediaUrl}=require('../core/clip-media.cjs');
const {Store}=require('../core/store.cjs');
const {Badges}=require('../core/badges/service.cjs');
const {Showcase}=require('../core/showcase.cjs');
const {showcaseCall}=require('../core/showcase-twitch.cjs');
const flush=()=>new Promise(setImmediate),now=Date.UTC(2026,10,28,12);

// Mock only the remote request, retaining real selection, queues and HTTP routes.
function fixture(t,options={}){
	const store=new Store(':memory:');store.rememberAccount('123','owner');store.add('friend');
	const badges=new Badges({store,account:()=> '123',port:0}),calls=[];
	const call=async(op,args)=>{calls.push([op,args]);return options.call?options.call(op,args):op==='showcase-profile'?{status:'ok',profile:{displayName:'Friend'}}:op==='showcase-clips'?{status:'ok',catalogVersion:1,clips:[{id:'Clip',duration:20,view_count:10}]}:{status:'ok'};};
	const showcase=new Showcase({store,badges,account:()=>({id:'123',login:'owner'}),call,resolveMedia:options.resolveMedia||(async()=>({url:'https://production.assets.clips.twitchcdn.net/test.mp4'})),random:()=>0});
	badges.showcaseController=showcase;t.after(()=>{badges.close();store.close();});return {store,badges,showcase,calls};
}

test('modifiers distinguish exact all-time and dated ranks from complete random selection',()=>{
	assert.deepEqual(selection(),{mode:'default'});assert.deepEqual(selection('-all'),{mode:'all'});
	assert.deepEqual(selection('-TOP3'),{mode:'top',rank:3,days:0});assert.deepEqual(selection('-top1-30'),{mode:'top',rank:1,days:30});
	for(const value of ['-top0','-top1-0','-top01','-top1-','-top1-30-2','-top1.5','-all-30','-top10001','-top1-36501','-top1 extra'])assert.throws(()=>selection(value));
});

test('default clip window is 60 days while explicit dates and all-time queries remain exact',()=>{
	const window=recentClipWindow(now);assert.deepEqual(window,{start:now-60*86400000,end:now});
	const recent=clipQuery({recent:true});
	assert.equal(Date.parse(recent.get('ended_at'))-Date.parse(recent.get('started_at')),60*86400000);
	const explicit=clipQuery({recent:true,start:now-30*86400000,end:now});
	assert.equal(Date.parse(explicit.get('ended_at'))-Date.parse(explicit.get('started_at')),30*86400000);
	assert.equal(clipQuery({recent:false}).has('started_at'),false);
	assert.deepEqual(selection('-top1-60'),{mode:'top',rank:1,days:60});
});

test('pagination validates boundaries and preserves opaque cursors without URL injection',()=>{
	const query=clipQuery({limit:100,after:'a&first=1',start:now-86400000,end:now});
	assert.equal(query.get('after'),'a&first=1');assert.equal(query.get('first'),'100');assert.equal(query.get('started_at'),new Date(now-86400000).toISOString());
	for(const args of [{limit:0},{limit:101},{limit:1.5},{start:now},{start:now,end:now-1},{start:1,end:now},{after:'x'.repeat(2001)}])assert.throws(()=>clipQuery(args));
});

test('top ranks use descending views across pages, not popularity inside the first ten',async()=>{
	const calls=[],rows=Array.from({length:250},(_,i)=>({id:'clip'+i,view_count:1000-i,duration:20}));
	const catalog=new ClipCatalog({now:()=>now,call:async(op,args)=>{calls.push(args);const offset=Number(args.after||0);return {status:'ok',catalogVersion:1,clips:rows.slice(offset,offset+100),cursor:offset+100<rows.length?String(offset+100):''};}});
	const chosen=await catalog.load('friend','123',selection('-top150-30'),()=>true);
	assert.equal(chosen[149].id,'clip149');assert.equal(calls.length,2);assert.equal(calls[0].end-calls[0].start,30*86400000);
});

test('all splits a capped catalog by date and deduplicates shared interval boundaries',async()=>{
	const rows=Array.from({length:1500},(_,i)=>({id:'clip'+i,created:Date.UTC(2025,0,1)+i*86400000/10,view_count:1500-i,duration:10}));let calls=0;
	const catalog=new ClipCatalog({now:()=>now,call:async(op,args)=>{
		calls++;const window=rows.filter(row=>row.created>=args.start&&row.created<=args.end).slice(0,1000),offset=Number(args.after||0);
		return {status:'ok',catalogVersion:1,clips:window.slice(offset,offset+100),cursor:offset+100<window.length?String(offset+100):''};
	}});
	const result=await catalog.load('friend','123',selection('-all'),()=>true);assert.equal(result.length,1500);assert.equal(new Set(result.map(row=>row.id)).size,1500);
	const before=calls;assert.equal((await catalog.load('friend','123',selection('-all'),()=>true)).length,1500);assert.equal(calls,before);
	catalog.clear();await catalog.load('friend','123',selection('-all'),()=>true);assert.ok(calls>before);
});

test('incomplete, repeated and legacy pages never silently become the complete catalog',async()=>{
	for(const response of [{status:'ok',clips:[]},{status:'failed',detail:'network'}, {status:'ok',catalogVersion:1,clips:[{id:'same'}],cursor:'repeat'}]){
		const catalog=new ClipCatalog({now:()=>now,call:async()=>response});await assert.rejects(catalog.load('friend','123',selection('-all'),()=>true));
	}
	const catalog=new ClipCatalog({now:()=>now,call:async()=>assert.fail('cancelled request')});await assert.rejects(catalog.load('friend','123',selection('-all'),()=>false),/отменена/);
});

test('chat modifiers select exactly one requested rank and no dated fallback',async t=>{
	const f=fixture(t,{call:async(op,args)=>op==='showcase-profile'?{status:'ok',profile:{}}:op==='showcase-clips'?{status:'ok',catalogVersion:1,clips:[{id:'first',duration:10,view_count:99},{id:'second',duration:10,view_count:50},{id:'third',duration:10,view_count:5}]}:{status:'ok'}});
	f.showcase.message({id:'rank',text:'!srs @friend -top3 \u034f',user:{id:'123',login:'owner'}});await flush();assert.equal(f.badges.clipQueue[0].clip.id,'third');
	await f.showcase.show('friend',{kind:'command',clips:true,choice:selection('-top4-30')});assert.equal(f.badges.clipQueue.length,1);
	assert.deepEqual(f.calls.at(-1),['showcase-no-clips',{login:'friend',account:'123',rank:4,days:30}]);
	assert.equal(f.calls.filter(([op,args])=>op==='showcase-clips'&&args.recent===false).length,0);
});

test('new modifiers keep access, foreign chat, duplicates and cooldown checks',async t=>{
	const f=fixture(t),event={id:'one',text:'!srs @friend -all',user:{id:'123',login:'owner'}};
	for(const bad of [{...event,user:{id:'no',login:'no'}},{...event,broadcaster:{id:'else'}},{...event,isTest:true},{...event,text:'!srs friend -all extra'}])f.showcase.message(bad);
	assert.equal(f.calls.length,0);f.showcase.message(event);await flush();assert.equal(f.badges.clipQueue.length,1);
	f.showcase.message(event);f.showcase.message({...event,id:'two'});await flush();assert.equal(f.badges.clipQueue.length,1);
});

test('Helix advanced queries carry pagination and return protocol version with a cursor',async()=>{
	const requests=[],bridge={actor:'123',target:{id:'123'},auth:{saved:{clientId:'test'}},provider:{getAccessTokenForUser:async()=>({accessToken:'not-real'})},fetchImpl:async(url,options)=>{requests.push([new URL(url),options]);return {ok:true,json:async()=>url.includes('/users?')?{data:[{id:'456'}]}:{data:[],pagination:{cursor:'next'}}};}};
	const result=await showcaseCall(bridge,'showcase-clips',{account:'123',login:'friend',limit:100,after:'page',start:now-86400000,end:now});
	assert.equal(result.cursor,'next');assert.equal(result.catalogVersion,1);assert.equal(requests.at(-1)[0].searchParams.get('after'),'page');assert.equal(requests.at(-1)[0].searchParams.get('first'),'100');
});

const asset=(ratio=16/9)=>({aspectRatio:ratio,videoQualities:[{quality:'720',frameRate:60,sourceURL:'https://production.assets.clips.twitchcdn.net/720.mp4'},{quality:'1080',frameRate:30,sourceURL:'https://d1ndex63qxojbr.cloudfront.net/1080.mp4'}]});
const publicData=(change={})=>[{data:{clip:{slug:'PublicClip',playbackAccessToken:{signature:'test-signature',value:'test-public-playback'},assets:[asset(),asset(9/16)],...change}}}];

test('public resolver obtains only landscape media and does not send broadcaster auth/cookies',async()=>{
	const calls=[];const result=await resolveClip('PublicClip',{fetchImpl:async(url,options)=>{calls.push([url,options]);return {ok:true,json:async()=>publicData()};}});
	assert.equal(result.quality,1080);assert.equal(result.aspectRatio,16/9);const url=new URL(result.url);assert.equal(url.searchParams.get('sig'),'test-signature');
	assert.equal(calls[0][0],'https://gql.twitch.tv/gql');assert.equal(calls[0][1].headers.Authorization,undefined);assert.equal(calls[0][1].headers.Cookie,undefined);assert.equal(calls[0][1].redirect,'error');
	assert.equal(JSON.parse(calls[0][1].body)[0].variables.slug,'PublicClip');
});

test('resolver refuses deleted, inaccessible, portrait-only, mismatched and unsafe media',async()=>{
	for(const data of [[{data:{clip:null}}],publicData({slug:'Other'}),publicData({assets:[asset(9/16)]}),publicData({playbackAccessToken:null}),publicData({assets:[{...asset(),videoQualities:[{quality:'1080',sourceURL:'http://127.0.0.1/private'}]}]})]){
		await assert.rejects(resolveClip('PublicClip',{fetchImpl:async()=>({ok:true,json:async()=>data})}));
	}
	for(const url of ['http://production.assets.clips.twitchcdn.net/a','https://twitchcdn.net.evil.test/a','https://user:pass@d1ndex63qxojbr.cloudfront.net/a','https://127.0.0.1/a','https://d1ndex63qxojbr.cloudfront.net:999/a'])assert.equal(mediaUrl(url),null);
	await assert.rejects(resolveClip('../bad'),/Некорректный/);
});

test('public resolver limits metadata size and returns only safe errors',async()=>{
	let cancelled=false;
	await assert.rejects(resolveClip('PublicClip',{fetchImpl:async()=>({ok:true,body:{getReader:()=>({read:async()=>({done:false,value:new Uint8Array(2000001)}),cancel:async()=>{cancelled=true;}})}})}),/Не удалось/);
	assert.equal(cancelled,true);
	await assert.rejects(resolveClip('PublicClip',{fetchImpl:async()=>{throw Error('secret signed URL');}}),error=>!error.message.includes('secret'));
});

test('media is resolved just in time for one source owner; polls alone never send started notices',async t=>{
	let resolutions=0;const f=fixture(t,{resolveMedia:async()=>{resolutions++;return {url:'https://production.assets.clips.twitchcdn.net/public.mp4'};}});
	await f.badges.start();await f.showcase.test('friend');assert.equal(resolutions,0);
	const one='00000000-0000-4000-8000-000000000001',two='00000000-0000-4000-8000-000000000002',build=f.badges.build;
	const poll=client=>fetch(f.badges.origin+'/api/clips/'+f.badges.overlayToken+'?'+new URLSearchParams({client,build}),{headers:{'User-Agent':'obs-browser'}}).then(r=>r.json());
	const event=(await poll(one)).event;await poll(two);assert.equal(f.calls.some(([op])=>op==='showcase-clip-dispatched'),false);
	const media=client=>fetch(f.badges.origin+'/api/clip-media/'+f.badges.overlayToken+'?'+new URLSearchParams({client,build,id:event.id}));
	assert.equal((await media(two)).status,409);assert.equal((await media(one)).status,200);assert.equal((await media(one)).status,200);assert.equal(resolutions,1);
	const ack=(status,client=one)=>fetch(f.badges.origin+'/api/clip-playback/'+f.badges.overlayToken,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client,build,id:event.id,status})});
	assert.equal((await ack('playing',two)).status,409);await ack('playing');await ack('playing');await flush();assert.equal(f.calls.filter(([op])=>op==='showcase-clip-dispatched').length,1);
	await ack('ended');assert.equal(f.badges.clipCurrent,null);assert.equal((await media(one)).status,409);assert.equal((await ack('error')).status,409);
});

test('late media resolution after cancellation cannot return a signed URL',async t=>{
	let release;const f=fixture(t,{resolveMedia:()=>new Promise(resolve=>release=resolve)});await f.badges.start();await f.showcase.test('friend');
	const client='00000000-0000-4000-8000-000000000001',build=f.badges.build;f.badges.observe(client,build,'obs-browser','clip');const event=f.badges.frame('clip',client).event;
	const pending=fetch(f.badges.origin+'/api/clip-media/'+f.badges.overlayToken+'?'+new URLSearchParams({client,build,id:event.id}));
	while(!release)await flush();f.showcase.reset();release({url:'secret temporary url'});
	const response=await pending;assert.equal(response.status,409);assert.ok(!(await response.text()).includes('secret'));
});

test('playback error releases the queue and sends one failure, never a false started notice',async t=>{
	const f=fixture(t),client='00000000-0000-4000-8000-000000000001';f.badges.observe(client,f.badges.build,'obs-browser','clip');await f.showcase.test('friend');const current=f.badges.frame('clip',client).event;
	f.badges.playback(current,'error');await flush();assert.equal(f.badges.clipCurrent,null);assert.equal(f.calls.filter(([op])=>op==='showcase-clip-error').length,1);assert.equal(f.calls.filter(([op])=>op==='showcase-clip-dispatched').length,0);
});
