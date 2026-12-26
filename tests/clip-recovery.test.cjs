const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Store}=require('../core/store.cjs');
const {Badges}=require('../core/badges/service.cjs');
const {Showcase}=require('../core/showcase.cjs');
const {selection}=require('../core/clip-selection.cjs');
const {resolveClip}=require('../core/clip-media.cjs');

// Real HTTP and queue, deterministic Twitch responses.
async function fixture(t,choice='',options={}){
	const store=new Store(':memory:');store.rememberAccount('123','owner');
	const badges=new Badges({store,account:()=>'123',port:0});
	const traces=[],notices=[],requests=[];
	const controller=new Showcase({store,badges,account:()=>({id:'123',login:'owner'}),random:()=>0,
		diagnostics:{clip:(account,event)=>traces.push({account,...event})},
		call:async op=>{
			if(op==='showcase-profile')return {status:'ok',profile:{}};
			if(op==='showcase-clips')return {status:'ok',catalogVersion:1,clips:[
				{id:'First',title:'Chosen',view_count:5,duration:20},
				{id:'Second',title:'Backup',view_count:2,duration:10}
			]};
			notices.push(op);
			if(options.noChat)throw Object.assign(Error('disabled'),{http:403});
			return {status:'ok'};
		},
		resolveMedia:(id,settings)=>resolveClip(id,{...settings,fetchImpl:async()=>{
			requests.push([id,settings.maxQuality]);
			if(options.http)return new Response(null,{status:options.http});
			const videoQualities=(options.qualities||[1080,720,480,360]).map(quality=>({
				quality,sourceURL:'https://production.assets.clips.twitchcdn.net/'+quality+'.mp4'
			}));
			return Response.json([{data:{clip:{slug:id,assets:[{aspectRatio:16/9,videoQualities}],
				playbackAccessToken:{signature:'temporary-'+requests.length,value:'private'}}}}]);
		}})
	});
	badges.showcaseController=controller;t.after(()=>{badges.close();store.close();});
	await badges.start();await controller.show('friend',{kind:'command',clips:true,choice:selection(choice)});
	const client='00000000-0000-4000-8000-000000000001',build=badges.build;
	const endpoint=name=>badges.origin+'/api/'+name+'/'+badges.overlayToken;
	const poll=async()=> (await (await fetch(endpoint('clips')+'?'+new URLSearchParams({client,build}),{headers:{'User-Agent':'obs-browser'}})).json()).event;
	const media=id=>fetch(endpoint('clip-media')+'?'+new URLSearchParams({client,build,id}));
	const ack=async(id,status='error',reason='network',started=false)=>(await fetch(endpoint('clip-playback'),{
		method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,client,build,status,reason,started})
	})).status;
	return {controller,badges,poll,media,ack,requests,traces,notices,store};
}

test('fresh links, lower qualities and one replacement; stale callbacks cannot acknowledge or cancel the next attempt',async t=>{
	const f=await fixture(t);let prior;
	for(const quality of [1080,720,480]){
		const e=await f.poll();assert.equal(e.clip.id,'First');assert.equal(e.backup,undefined);
		assert.notEqual(prior,e.id);
		const m=await (await f.media(e.id)).json();assert.equal(m.quality,quality);
		assert.equal(new URL(m.url).searchParams.get('sig'),'temporary-'+f.requests.length);
		assert.equal(await f.ack(e.id),200);prior=e.id;
		assert.equal(await f.ack(e.id),409);assert.equal(await f.ack(e.id,'playing'),409);
		assert.equal((await f.media(e.id)).status,409);assert.deepEqual(f.notices,[]);
	}
	const next=await f.poll();assert.equal(next.clip.id,'Second');
	assert.equal((await (await f.media(next.id)).json()).quality,1080);
	await f.ack(next.id,'playing');await f.ack(next.id,'playing');await f.ack(next.id,'ended');
	assert.deepEqual(f.controller.recentClips('friend'),['Second']);
	assert.deepEqual(f.notices,['showcase-clip-dispatched']);
	assert.deepEqual(f.traces.map(e=>e.status),['retry','retry','replacement','playing','ended']);
	assert.deepEqual(f.traces.map(e=>e.quality),[1080,720,480,1080,1080]);
	assert.ok(!JSON.stringify(f.traces).includes('temporary-'));
	assert.equal(await f.poll(),null);
});

for(const modifier of ['-top1','[Chosen]']){
	test('no substitution on '+modifier+'; a rejected chat notice stays separate',async t=>{
		const f=await fixture(t,modifier,{noChat:true,qualities:[720]});
		for(let n=0;n<2;n++){
			const e=await f.poll();assert.equal(e.clip.id,'First');
			await f.media(e.id);await f.ack(e.id,'error','startup_timeout');
		}
		assert.equal(await f.poll(),null);assert.equal(f.requests.length,2);
		assert.deepEqual(f.notices,['showcase-clip-error']);
		assert.deepEqual(f.controller.recentClips('friend'),[]);
		assert.deepEqual(f.traces.map(e=>e.status),['retry','failed','chat_failed']);
		assert.equal(f.traces[1].reason,'startup_timeout');assert.equal(f.traces[2].http,403);
	});
}

test('no retry on rate limit or after playback, including a lost playing acknowledgment',async t=>{
	const f=await fixture(t,'',{http:429});
	const e=await f.poll();assert.equal((await f.media(e.id)).status,502);
	await f.ack(e.id,'error','source_error');assert.equal(await f.poll(),null);
	assert.equal(f.traces[0].reason,'metadata_http');assert.equal(f.traces[0].http,429);
	for(const acked of [true,false]){
		const g=await fixture(t);const clip=await g.poll();await g.media(clip.id);
		if(acked)await g.ack(clip.id,'playing');
		await g.ack(clip.id,'error','decode',true);
		assert.equal(await g.poll(),null);assert.equal(g.requests.length,1);
	}
});

test('stop and changed title exclusions apply to replacement attempts; bounded loading',async t=>{
	const f=await fixture(t,'-all',{qualities:[1080]});
	const first=await f.poll();await f.media(first.id);await f.ack(first.id);
	const retry=await f.poll();assert.ok(retry);
	f.badges.stopClip();assert.equal((await f.media(retry.id)).status,409);
	assert.equal(await f.poll(),null);assert.deepEqual(f.notices,[]);
	for(const limit of ['time','filter']){
		const g=await fixture(t,'',{qualities:[1080]});
		for(let i=0;i<2;i++){
			const e=await g.poll();await g.media(e.id);
			if(i&&limit==='filter')g.store.setMeta('showcase:config:123',{blockedTitleWords:['Backup']});
			if(i&&limit==='time')g.badges.clipCurrent.deadline=Date.now()+500;
			await g.ack(e.id);
		}
		assert.equal(await g.poll(),null);assert.deepEqual(g.notices,['showcase-clip-error']);
	}
});
