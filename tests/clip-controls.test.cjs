const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Store}=require('../core/store.cjs'),{Badges}=require('../core/badges/service.cjs');
const {Showcase}=require('../core/showcase.cjs');
const {selection,titleKey}=require('../core/clip-selection.cjs');
const {showcaseCall}=require('../core/showcase-twitch.cjs');
const client='00000000-0000-4000-8000-000000000001',flush=()=>new Promise(setImmediate);

// Retain the real queue, permission checks, history and parser with mock Twitch pages.
function fixture(t,count=6,file=':memory:',scope=''){
	let now=Date.UTC(2026,10,28,12),account={id:'123',login:'owner'};
	const store=new Store(file,Date.now,{scope});
	if(scope)assert.ok(store.runtime.claim());
	store.rememberAccount('123','owner');
	if(!store.people('123').length)store.add('friend');
	const badges=new Badges({store,account:()=>account.id,now:()=>now,port:0}),calls=[];
	const rows=Array.from({length:count},(_,i)=>({id:'Clip'+i,title:'Full title '+i,duration:20,view_count:100-i}));
	const call=async(op,args)=>{calls.push([op,args]);return op==='showcase-profile'?{status:'ok',profile:{}}:op==='showcase-clips'?{status:'ok',catalogVersion:1,clips:rows}:{status:'ok'};};
	const options={store,badges,account:()=>account,now:()=>now,random:()=>0,call};
	const showcase=badges.showcaseController=new Showcase(options);
	const claim=()=>{badges.observe(client,badges.build,'obs-browser','clip');return badges.frame('clip',client).event;};
	const message=(text,id='msg'+now)=>showcase.message({id,text,user:{id:'123',login:'owner'},broadcaster:{id:'123'}});
	const close=()=>{if(store.db.isOpen){badges.close();store.close();}};
	t.after(close);
	return {store,badges,showcase,options,calls,rows,claim,message,close,advance:()=>now+=6000,change:()=>account={id:'456',login:'another'}};
}

// Only a real OBS playback acknowledgement should advance the durable rotation.
async function play(f,login='friend',choice={mode:'default'}){
	await f.showcase.show(login,{kind:'command',clips:true,choice});
	const event=f.claim();
	assert.ok(event?.clip);
	f.badges.playback(event,'playing');f.badges.playback(event,'ended');await flush();
	return event.clip.id;
}

test('full titles preserve punctuation, brackets and Unicode, with case/space tolerance only',()=>{
	assert.deepEqual(selection('[ A [B] "C" -top3 ]'),{mode:'title',title:'A [B] "C" -top3'});
	assert.equal(titleKey('  Мой\tКЛИП  '),titleKey('мой клип'));
	assert.equal(titleKey('Cafe\u0301'),titleKey('Café'));
	assert.notEqual(titleKey('one!'),titleKey('one'));
	for(const arg of ['[]','[   ]','[oops','[title] extra','['+'a'.repeat(201)+']'])assert.throws(()=>selection(arg));
});

test('authorized stop bypasses play cooldown and skips only the active clip',async t=>{
	const f=fixture(t);f.message('!srs @friend','play');await flush();
	const active=f.claim();await f.showcase.show('friend',{kind:'raid',clips:true});
	const queued=f.badges.clipQueue[0].id,badge=f.badges.queue[0].id,before=f.calls.length;
	f.message('!srs -stop  \u034f','stop');assert.equal(f.badges.clipCurrent,null);
	assert.equal(f.badges.clipQueue[0].id,queued);assert.equal(f.badges.queue[0].id,badge);assert.equal(f.calls.length,before);
	assert.notEqual(f.claim().id,active.id);f.message('!srs -stop','stop');assert.ok(f.badges.clipCurrent,'replayed stop must not skip the next clip');
	f.message('!srs -stop','another-stop');assert.equal(f.badges.clipCurrent,null);
});

test('stop rejects unauthorized, synthetic, shared and foreign-channel chat or extra arguments',async t=>{
	const f=fixture(t);await f.showcase.show('friend',{kind:'command',clips:true});const active=f.claim();
	const event={text:'!srs -stop',user:{id:'123',login:'owner'},broadcaster:{id:'123'}};
	for(const change of [{user:{id:'999',login:'viewer'}},{isTest:true},{broadcaster:{id:'other'}},{text:'!srs -stop extra'},{text:'!srs friend -stop'}])f.showcase.message({...event,...change});
	assert.equal(f.badges.clipCurrent,active);
	f.showcase.save({account:'123',config:{command:'!clip',allowed:['friend']}});
	f.showcase.message({...event,user:{id:'456',login:'friend'},text:'!clip -STOP'});assert.equal(f.badges.clipCurrent,null);
	f.message('!srs -stop');assert.equal(f.badges.clipCurrent,null);
});

test('stopped clip rejects late media/playback acknowledgments without a failure notice',async t=>{
	const f=fixture(t);await f.showcase.show('friend',{kind:'command',clips:true});const active=f.claim();
	f.message('!srs -stop');assert.equal(f.badges.clipClient(client,f.badges.build,active.id),null);
	await flush();assert.equal(f.calls.some(([op])=>op==='showcase-clip-error'||op==='showcase-clip-dispatched'),false);
});

test('random playback excludes the previous five started clips and persists a bounded history',async t=>{
	const f=fixture(t),shown=[];
	for(let i=0;i<18;i++){
		await f.showcase.show('friend',{kind:'command',clips:true});const event=f.claim();
		assert.ok(!shown.slice(-5).includes(event.clip.id));shown.push(event.clip.id);
		f.badges.playback(event,'playing');f.badges.playback(event,'ended');await flush();
	}
	assert.deepEqual(f.showcase.recentClips('friend'),shown.slice(-5));
	const restarted=new Showcase(f.options);assert.deepEqual(restarted.recentClips('friend'),shown.slice(-5));
	f.change();assert.deepEqual(restarted.recentClips('friend'),[]);
});

test('separate streamer histories survive interleaved channels, database close and OBS/desktop handoffs',async t=>{
	const root=fs.mkdtempSync(path.join(os.tmpdir(),'shoutout-rotation-'));
	const file=path.join(root,'shared.sqlite');
	try{
		for(let i=0;i<7;i++){
			const f=fixture(t,6,file,i%2?'obs':'desktop');
			try{
				assert.equal(await play(f,'friend',i%2?selection('-all'):selection()),'Clip'+i%6);
				for(let j=0;j<6;j++){
					f.rows[0].id='Other'+j+'_'+i;
					assert.equal(await play(f,'other'+j),f.rows[0].id);
				}
				assert.equal(f.showcase.recentClips('@FRIEND').at(-1),'Clip'+i%6);
			}finally{f.close();}
		}
	}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('previous global IDs still protect the first draw; unrelated queues cannot evict this streamer',async t=>{
	const f=fixture(t);
	f.store.setMeta('showcase:recent-clips:123',['Unknown','Clip0']);
	assert.equal(await play(f),'Clip1');
	assert.deepEqual(f.showcase.recentClips('friend'),['Clip1']);
	for(let i=0;i<6;i++){
		f.rows[0].id='Other'+i;
		await f.showcase.show('other',{kind:'command',clips:true});
	}
	f.rows[0].id='Clip0';
	await f.showcase.show('friend',{kind:'raid',clips:true});
	assert.equal(f.badges.clipQueue.at(-1).clip.id,'Clip2');
	f.showcase.reset();
	assert.deepEqual(f.showcase.recentClips('friend'),['Clip1']);
});

test('exhausted recent results use older eligible clips, never a blocked title or a duplicate',async t=>{
	const f=fixture(t,4);
	f.showcase.call=async(op,args)=>op!=='showcase-clips'?f.options.call(op,args):{
		status:'ok',clips:args.recent?f.rows.slice(0,1):[...f.rows,{id:'Blocked',duration:10,title:'Стрик'}]
	};
	for(let i=0;i<9;i++)assert.equal(await play(f),'Clip'+i%4);
});

test('failure of the optional archive lookup still rotates recent clips; failed playback is not saved',async t=>{
	const f=fixture(t,2);
	f.showcase.call=async(op,args)=>{
		if(op==='showcase-clips'&&!args.recent)throw Error('Archive unavailable');
		return f.options.call(op,args);
	};
	await f.showcase.show('friend',{kind:'command',clips:true});
	f.badges.playback(f.claim(),'error');await flush();
	assert.deepEqual(f.showcase.recentClips('friend'),[]);
	for(let i=0;i<4;i++)assert.equal(await play(f),'Clip'+i%2);
});

test('explicit replays remain exact and do not displace other distinct clips',async t=>{
	const f=fixture(t);
	for(let i=0;i<5;i++)assert.equal(await play(f),'Clip'+i);
	assert.equal(await play(f,'friend',selection('-top1')),'Clip0');
	assert.equal(await play(f,'friend',selection('[Full title 0]')),'Clip0');
	assert.deepEqual(f.showcase.recentClips('friend'),['Clip1','Clip2','Clip3','Clip4','Clip0']);
	assert.equal(await play(f),'Clip5');
});

test('small pools cycle through the least recently shown clip rather than repeating the latest',async t=>{
	for(const size of [1,2,3,4,5]){
		const f=fixture(t,size),shown=[];
		for(let i=0;i<size*3;i++){
			await f.showcase.show('friend',{kind:'command',clips:true});const event=f.claim();shown.push(event.clip.id);
			f.badges.playback(event,'playing');f.badges.playback(event,'ended');await flush();
		}
		assert.deepEqual(shown,Array.from({length:size*3},(_,i)=>'Clip'+i%size));
	}
});

test('queued clips reserve the recent window but cancelled preparations do not persist as played',async t=>{
	const f=fixture(t),ids=[];
	for(let i=0;i<18;i++){
		await f.showcase.show('friend',{kind:'command',clips:true});const id=f.badges.clipQueue.at(-1).clip.id;
		assert.ok(!ids.slice(-5).includes(id));ids.push(id);
	}
	assert.deepEqual(f.showcase.recentClips('friend'),[]);f.showcase.reset();assert.deepEqual(f.showcase.recentClips('friend'),[]);
});

test('exact title searches all-time catalog and chooses the most-viewed full match',async t=>{
	const f=fixture(t);f.rows[2].title='Мой [лучший] клип!';f.rows[3].title='МОЙ [лучший] КЛИП!';
	f.message('!srs @friend [ мой [лучший]   клип! ]  \u034f');await flush();
	assert.equal(f.badges.clipQueue[0].clip.id,'Clip2');assert.ok(f.calls.find(([op,args])=>op==='showcase-clips'&&args.start&&args.limit===100));
	f.advance();f.message('!srs friend [мой [лучший] клип!]');await flush();assert.equal(f.badges.clipQueue[1].clip.id,'Clip2');
	f.advance();f.message('!srs friend -top3');await flush();assert.equal(f.badges.clipQueue[2].clip.id,'Clip2');
});

test('a missing exact title sends one specific notice and never falls back to random',async t=>{
	const f=fixture(t);f.message('!srs friend [Full title]');await flush();
	assert.equal(f.badges.clipQueue.length,0);assert.equal(f.calls.filter(([op])=>op==='showcase-no-clips').length,1);
	assert.equal(f.calls.at(-1)[1].title,'Full title');
	f.advance();f.message('!srs friend [Full title 1] -all');await flush();assert.equal(f.badges.clipQueue.length,0);
});

test('missing-title chat notice never reflects arbitrary viewer title text',async()=>{
	let sent;
	const bridge={actor:'123',target:{id:'123'},auth:{saved:{clientId:'test'}},provider:{getAccessTokenForUser:async()=>({accessToken:'test'})},fetchImpl:async(url,args)=>{sent=JSON.parse(args.body);return {ok:true,json:async()=>({data:[{is_sent:true}]})};}};
	await showcaseCall(bridge,'showcase-no-clips',{account:'123',login:'friend',title:'<img> @everyone'});
	assert.equal(sent.message,'У @friend нет доступного клипа с таким названием.');
});
