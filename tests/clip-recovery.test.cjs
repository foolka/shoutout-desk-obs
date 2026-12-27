const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Store}=require('../core/store.cjs');
const {Badges}=require('../core/badges/service.cjs');
const {Showcase}=require('../core/showcase.cjs');
const {selection}=require('../core/clip-selection.cjs');
const {resolveClip}=require('../core/clip-media.cjs');
const {prepareClip}=require('../core/clip-relay.cjs');

// Real HTTP and queue, deterministic Twitch responses.
async function fixture(t,choice='',options={}){
	const store=new Store(':memory:');store.rememberAccount('123','owner');
	const badges=new Badges({store,account:()=>'123',port:0,clipFetch:options.cdn});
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
		resolveMedia:(id,settings)=>(options.cdn?prepareClip:resolveClip)(id,{...settings,fetchImpl:async(url,init)=>{
			if(!url.startsWith('https://gql.twitch.tv/'))return options.cdn(url,init);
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

test('only the current owner can stream the same clip; stale acknowledgments never notify twice',async t=>{
	const calls=[],body=Buffer.from('0000ftypisom-payload');
	const f=await fixture(t,'[Chosen]',{cdn:async(url,init)=>{
		calls.push([url,init]);
		const start=init.headers.Range==='bytes=12-'?12:0;
		return new Response(body.subarray(start),{status:206,headers:{
			'Content-Type':'video/mp4','Content-Range':'bytes '+start+'-19/20','Set-Cookie':'private=1'
		}});
	}});
	const direct=await f.poll(),first=await (await f.media(direct.id)).json();
	assert.equal(first.probe,'ok');
	await f.ack(direct.id,'error','unsupported');
	const local=await f.poll();
	assert.notEqual(local.id,direct.id);
	assert.equal(local.clip.id,direct.clip.id);
	assert.equal(await f.ack(direct.id,'playing'),409);
	const delivery=await (await f.media(local.id)).json();
	assert(!JSON.stringify([f.traces,local,delivery]).includes('temporary-'));
	const link=new URL(delivery.url,f.badges.origin);
	const wrong=new URL(link);wrong.searchParams.set('client','wrong');
	assert.equal((await fetch(wrong)).status,409);
	assert.equal((await fetch(link,{headers:{Range:'bytes=0-1,4-5'}})).status,416);
	assert.equal(calls.length,1);
	link.searchParams.set('url','https://example.com/other');
	const response=await fetch(link,{headers:{Range:'bytes=12-',Authorization:'Bearer local',Cookie:'foo=1'}});
	assert.equal(response.status,206);assert.equal(response.headers.get('content-range'),'bytes 12-19/20');
	assert(!response.headers.has('set-cookie'));assert.equal(await response.text(),'-payload');
	assert.equal(calls[1][0],first.url);assert.equal(calls[1][1].redirect,'error');
	assert.deepEqual(calls[1][1].headers,{'Accept-Encoding':'identity',Range:'bytes=12-'});
	assert.deepEqual(f.notices,[]);
	await f.ack(local.id,'playing');await f.ack(local.id,'playing');await f.ack(local.id,'ended');
	assert.equal((await fetch(link)).status,409);
	assert.deepEqual(f.notices,['showcase-clip-dispatched']);
	assert.deepEqual(f.traces.map(e=>[e.status,e.transport,e.http]),[['fallback','direct',0],['playing','local',206],['ended','local',206]]);
	assert.deepEqual(f.controller.recentClips('friend'),['First']);
});

test('rate limit stops all retries, other edge errors preserve a working direct route',async t=>{
	for(const status of [429,403]){
		const f=await fixture(t,'',{cdn:async()=>new Response(null,{status})});
		const e=await f.poll(),res=await f.media(e.id);
		assert.equal(res.status,status===429?429:200);
		if(status===429){
			await f.ack(e.id,'error','source_error');assert.equal(await f.poll(),null);
			assert.equal(f.traces[0].reason,'cdn_http');assert.equal(f.traces[0].http,429);
		}else{
			await f.ack(e.id,'playing');await f.ack(e.id,'ended');
			assert.equal(f.traces[0].probeHttp,403);assert.equal(f.traces[0].status,'playing');
		}
	}
});

test('failed local request lowers quality without a relay loop, stopping aborts active reads',async t=>{
	let started;
	const f=await fixture(t,'-top1',{cdn:async(url,{headers,signal})=>{
		if(headers.Range==='bytes=0-4095')return new Response(Buffer.from('0000ftypisom'),{headers:{'Content-Type':'video/mp4'}});
		if(url.includes('1080'))return new Response('denied',{status:403});
		return new Promise((resolve,reject)=>{
			signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
			started(signal);
		});
	}});
	for(const quality of [1080,720]){
		const e=await f.poll();await f.media(e.id);await f.ack(e.id,'error','network');
		const fallback=await f.poll(),local=await (await f.media(fallback.id)).json();
		assert.equal(local.quality,quality);
		const pending=new Promise(resolve=>started=resolve);
		const response=fetch(f.badges.origin+local.url);
		if(quality===1080){
			assert.equal((await response).status,502);
			await f.ack(fallback.id,'error','unsupported');
			assert.equal(f.traces.at(-1).reason,'cdn_http');assert.equal(f.traces.at(-1).http,403);
		}else{
			const signal=await pending;
			f.badges.stopClip();assert.equal(signal.aborted,true);
			assert.equal((await response).status,502);
		}
	}
	assert.deepEqual(f.notices,[]);assert.equal(await f.poll(),null);
});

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
