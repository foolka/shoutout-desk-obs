const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Store}=require('../core/store.cjs');
const {Badges}=require('../core/badges/service.cjs');
const {Showcase,settings,clipList}=require('../core/showcase.cjs');
const {showcaseCall}=require('../core/showcase-twitch.cjs');
const {exportBundle,importBundle}=require('../core/transfer.cjs');
const {DEFAULT_STYLE}=require('../core/badges/config.cjs');
const flush=()=>new Promise(setImmediate);

function fixture(t,overrides={}) {
	let now=1900000000000,account={id:'123',login:'owner'};
	const store=new Store(':memory:',()=>now);store.rememberAccount('123','owner');store.add('friend');
	const badges=new Badges({store,account:()=>account.id,now:()=>now,port:0});
	const calls=[];
	const call=async(op,args)=>{calls.push([op,args]);return overrides.call?overrides.call(op,args):op==='showcase-profile'?{status:'ok',profile:{displayName:args.login,game:'Game'}}:op==='showcase-clips'?{status:'ok',clips:[{id:'LandscapeClip',duration:20,view_count:50}]}:{status:'ok'};};
	const showcase=new Showcase({store,badges,account:()=>account,now:()=>now,random:()=>0,call});badges.showcaseController=showcase;
	t.after(()=>{badges.close();store.close();});
	const heartbeat=(id='00000000-0000-4000-8000-000000000001',build=badges.build,channel='clip')=>badges.observe(id,build,'obs-browser',channel);
	const claim=(client='00000000-0000-4000-8000-000000000001')=>badges.frame('clip',client);
	return {store,badges,showcase,calls,heartbeat,claim,advance:ms=>now+=ms,change:()=>account={id:'456',login:'other'}};
}

test('scene settings are additive, bounded, account scoped and automatic clips default off',t=>{
	const f=fixture(t),before=f.store.meta('badges:config:123',null);
	assert.equal(f.showcase.config().autoRaid,false);assert.deepEqual(f.showcase.config().allowed,[]);
	f.showcase.save({account:'123',config:{command:'!SRS',allowed:['@Friend'],clipWidth:1920,clipX:100}});
	assert.equal(f.showcase.config().clipX,0);assert.equal(f.showcase.config().command,'!srs');assert.deepEqual(f.showcase.config().allowed,['friend']);
	assert.equal(f.store.meta('badges:config:123',null),before);
	assert.throws(()=>settings({clipWidth:500}));assert.throws(()=>settings({command:'!foo bar'}));assert.throws(()=>settings({autoRaid:1}));
	assert.throws(()=>f.showcase.save({account:'other',config:{}}));f.change();assert.deepEqual(f.showcase.config().allowed,[]);
});

test('badge scale and clip frame are additive, validated and preserved by an older scene editor',t=>{
	const f=fixture(t),legacy={badgeSize:430,badgeX:900,badgeY:400,clipWidth:900,clipX:50,clipY:70};
	f.store.setMeta('showcase:config:123',legacy);
	assert.equal(f.showcase.config().badgeSize,430);assert.equal(f.showcase.config().clipBorderColor,'#80d8c0');
	assert.deepEqual(f.store.meta('showcase:config:123'),legacy);
	f.showcase.save({account:'123',config:{badgeSize:56,clipBorderWidth:0,clipRadius:0,clipBorderColor:'#123ABC'}});
	f.showcase.save({account:'123',config:{command:'!clip'}});
	assert.equal(f.showcase.config().badgeSize,56);assert.equal(f.showcase.config().clipBorderWidth,0);assert.equal(f.showcase.config().clipRadius,0);
	assert.equal(f.showcase.config().clipBorderColor,'#123ABC');assert.equal(f.showcase.config().clipX,50);
	assert.equal(settings({badgeSize:1008,badgeY:500}).badgeY,72);
	for(const invalid of [{badgeSize:55},{badgeSize:1009},{clipRadius:-1},{clipRadius:161},{clipBorderWidth:25},{clipBorderColor:'red'},{clipBorderColor:'#fff;display:none'}])assert.throws(()=>settings(invalid));
});

test('manual clip test validates member/account, bypasses disabled badge and does not notify before OBS delivery',async t=>{
	const f=fixture(t);f.store.setMeta('badges:config:123',{enabled:false});
	const before=f.store.history('123');
	await assert.rejects(f.showcase.test('stranger'));await assert.rejects(f.showcase.test('friend','other'));
	assert.equal(f.calls.length,0);
	const result=await f.showcase.test('@friend');assert.equal(result.ok,true);
	assert.equal(f.badges.clipQueue.length,1);assert.equal(f.badges.clipQueue[0].test,true);assert.equal(f.badges.clipQueue[0].clip.id,'LandscapeClip');
	assert.equal(f.badges.clipQueue[0].clipOnly,true);assert.equal(f.badges.queue.length,0);
	assert.equal(f.calls.some(([op])=>op==='showcase-no-clips'),false);assert.deepEqual(f.store.history('123'),before);
	assert.equal(f.calls.some(([op])=>op==='showcase-clip-dispatched'),false);
	for(let i=0;i<4;i++)await f.showcase.test('friend');await assert.rejects(f.showcase.test('friend'),/тестовых/);
});

test('manual clip test reports missing clips locally and rejects API errors without chat replies',async t=>{
	const f=fixture(t,{call:async op=>op==='showcase-profile'?{status:'ok',profile:{displayName:'friend'}}:{status:'ok',clips:[]}});
	assert.match((await f.showcase.test('friend')).notice,/нет клипов/);assert.equal(f.badges.clipQueue.length,0);
	assert.equal(f.calls.some(([op])=>op==='showcase-no-clips'),false);
	const broken=fixture(t,{call:async()=>{throw Error('Twitch unavailable');}});
	await assert.rejects(broken.showcase.test('friend'),/unavailable/);assert.equal(broken.badges.clipQueue.length,0);
});

test('stopping cancels an in-flight manual test',async t=>{
	let release;const f=fixture(t,{call:()=>new Promise(resolve=>release=resolve)});
	const pending=f.showcase.test('friend');f.showcase.reset();release({status:'ok',profile:{displayName:'friend'}});
	await assert.rejects(pending,/отменён/);assert.equal(f.badges.clipQueue.length,0);
});

test('command accepts broadcaster/allowlist only, whitespace, custom names and ignores foreign/test/replayed chat',async t=>{
	const f=fixture(t),base={id:'message1',text:' !srs @friend   ',user:{id:'123',login:'owner'},broadcaster:{id:'123'}};
	for(const bad of [{...base,user:{id:'x',login:'random'}},{...base,broadcaster:{id:'456'}},{...base,isTest:true},{...base,sharedChatSource:{id:'other'}},{...base,text:'!srs friend extra'}])f.showcase.message(bad);
	assert.equal(f.calls.length,0);f.showcase.message(base);await flush();assert.equal(f.badges.clipQueue.length,1);
	assert.equal(f.badges.clipQueue[0].clipOnly,true);
	f.advance(6000);f.showcase.message(base);await flush();assert.equal(f.badges.clipQueue.length,1);
	f.showcase.save({account:'123',config:{command:'!clip',allowed:['friend']}});
	f.showcase.message({...base,id:'message2',text:'!clip other',user:{id:'friendid',login:'Friend'}});await flush();assert.equal(f.badges.clipQueue.length,2);
});

test('clip commands accept an appended invisible duplicate marker with or without a mention',async t=>{
	const f=fixture(t),base={user:{id:'123',login:'owner'},broadcaster:{id:'123'}};
	const texts=['!srs @FermionaPlay  \u034f','!srs @FermionaPlay','!srs FermionaPlay\u034f',' !SRS\t@FermionaPlay \u034f \u034f\n'];
	for(const [index,text] of texts.entries()){
		f.showcase.message({...base,id:'marker-'+index,text});await flush();
		assert.equal(f.badges.clipQueue.length,index+1,JSON.stringify(text));
		assert.equal(f.badges.clipQueue[index].login,'fermionaplay');f.advance(15000);
	}
	assert.equal(f.badges.queue.length,0);
});

test('trailing marker cleanup keeps permissions, cooldowns, message IDs and visible arguments strict',async t=>{
	const f=fixture(t),base={user:{id:'123',login:'owner'},broadcaster:{id:'123'}};
	for(const text of ['!srs @friend extra \u034f','!srs @fri\u034fend','!s\u034frs @friend','!srs @friend! \u034f','!srs \u034f']){
		f.showcase.message({...base,id:text,text});
	}
	f.showcase.message({...base,id:'outsider',text:'!srs @friend \u034f',user:{id:'456',login:'outsider'}});
	f.showcase.message({...base,id:'foreign',text:'!srs @friend \u034f',broadcaster:{id:'456'}});
	await flush();assert.equal(f.calls.length,0);
	const accepted={...base,id:'accepted',text:'!srs @friend \u034f'};
	f.showcase.message(accepted);await flush();assert.equal(f.badges.clipQueue.length,1);
	f.showcase.message({...base,id:'too-soon',text:'!srs @friend'});await flush();assert.equal(f.badges.clipQueue.length,1);
	f.advance(15000);f.showcase.message(accepted);await flush();assert.equal(f.badges.clipQueue.length,1);
	f.showcase.message({...base,id:'next',text:'!srs @friend'});await flush();assert.equal(f.badges.clipQueue.length,2);
});

test('configured commands also trim the invisible suffix in Streamer.bot message payloads',async t=>{
	const f=fixture(t);f.showcase.save({account:'123',config:{command:'!клип',allowed:['friend']}});
	f.showcase.message({id:'bot-marker',message:{message:'!КЛИП @FermionaPlay  \u034f',user:{id:'789',login:'friend'}},broadcaster:{id:'123'}});
	await flush();assert.equal(f.badges.clipQueue.length,1);assert.equal(f.badges.clipQueue[0].login,'fermionaplay');
});

test('raid gets category/viewer count for a nonmember without clips until explicitly enabled',async t=>{
	const f=fixture(t);f.showcase.raid({raider:{id:'x',login:'newguest'},broadcaster:{id:'123'},viewers:44});await flush();
	assert.equal(f.badges.queue[0].game,'Game');assert.equal(f.badges.queue[0].viewers,44);assert.equal(f.badges.queue[0].kind,'raid');assert.equal(f.badges.queue[0].clip,null);
	assert.equal(f.badges.queue[0].clipOnly,false);
	assert.equal(f.calls.filter(([op])=>op==='showcase-clips').length,0);
	f.showcase.raid({raider:{id:'x',login:'newguest'},viewers:44});await flush();assert.equal(f.badges.queue.length,1);
	f.showcase.save({account:'123',config:{autoRaid:true}});
	f.showcase.raid({raider:{id:'y',login:'another'},viewers:2});await flush();assert.equal(f.badges.queue[1].clip,null);assert.ok(f.badges.clipQueue[0].clip);
	assert.equal(f.badges.queue[1].clipOnly,false);
});

for(const mode of ['command','raid','test'])test(mode+' sends explicit 60-day dates and includes a 45-day-old clip without all-time fallback',async t=>{
	const end=1900000000000,day=86400000;
	const rows=[{id:'older',duration:20,view_count:1000,created_at:new Date(end-61*day).toISOString()},{id:'included',duration:20,view_count:10,created_at:new Date(end-45*day).toISOString()}];
	const f=fixture(t,{call:async(op,args)=>{
		if(op==='showcase-profile')return {status:'ok',profile:{}};
		assert.equal(op,'showcase-clips');assert.equal(args.recent,true);
		assert.deepEqual({start:args.start,end:args.end},{start:end-60*day,end});
		return {status:'ok',clips:rows.filter(row=>Date.parse(row.created_at)>=args.start&&Date.parse(row.created_at)<=args.end)};
	}});
	if(mode==='test')await f.showcase.test('friend');
	else await f.showcase.show('friend',{kind:mode,clips:true});
	assert.equal(f.badges.clipQueue[0].clip.id,'included');
	assert.equal(f.calls.filter(([op])=>op==='showcase-clips').length,1);
});

test('top ten clips are selected by views, with all-time fallback only on an empty successful response',async t=>{
	const f=fixture(t,{call:async(op,args)=>op==='showcase-profile'?{status:'ok',profile:{game:'Game'}}:op==='showcase-clips'?{status:'ok',clips:args.recent?[]:Array.from({length:20},(_,i)=>({id:'clip'+i,view_count:i,duration:10}))}:{status:'ok'}});
	await f.showcase.show('friend',{kind:'command',clips:true});assert.equal(f.badges.clipQueue[0].clip.id,'clip19');
	assert.deepEqual(f.calls.filter(([op])=>op==='showcase-clips').map(([,a])=>a.recent),[true,false]);
	const fallback=f.calls.filter(([op])=>op==='showcase-clips')[1][1];
	assert.equal(fallback.start,undefined);assert.equal(fallback.end,undefined);
	assert.equal(clipList([{id:'../unsafe',duration:12},{id:'valid',duration:Infinity}]).length,0);
});

test('API error does not masquerade as no clips; command is silent on screen while raids retain their badge',async t=>{
	const f=fixture(t,{call:async op=>op==='showcase-profile'?{status:'ok',profile:{game:'Game'}}:Promise.reject(Error('Twitch unavailable'))});
	await f.showcase.show('friend',{kind:'command',clips:true});assert.equal(f.badges.queue.length,0);assert.match(f.showcase.status,/unavailable/);assert.equal(f.calls.length,3);
	assert.equal(f.calls.at(-1)[0],'showcase-clip-error');
	await f.showcase.show('friend',{kind:'raid',clips:true});assert.equal(f.badges.queue.length,1);assert.equal(f.badges.queue[0].clipOnly,false);assert.equal(f.badges.queue[0].clip,null);
});

test('no clips sends a single chat notice without substituting a badge for a command',async t=>{
	const f=fixture(t,{call:async op=>op==='showcase-profile'?{status:'ok',profile:{}}:op==='showcase-clips'?{status:'ok',clips:[]}:{status:'ok'}});
	await f.showcase.show('friend',{kind:'command',clips:true});assert.equal(f.calls.filter(([op])=>op==='showcase-no-clips').length,1);assert.equal(f.badges.clipQueue.length,0);
});

test('stop and account changes cancel in-flight preparation without enqueuing or sending messages',async t=>{
	let resolve;const f=fixture(t,{call:()=>new Promise(r=>resolve=r)});
	const task=f.showcase.show('friend',{kind:'command',clips:true});f.showcase.reset();resolve({status:'ok',profile:{}});await task;assert.equal(f.badges.clipQueue.length,0);
	const second=f.showcase.show('friend',{kind:'command',clips:true});f.change();resolve({status:'ok',profile:{}});await second;assert.equal(f.badges.clipQueue.length,0);assert.equal(f.calls.length,2);
});

test('clip-only events wait for a current source and are not replayed on restart',async t=>{
	const f=fixture(t);await f.showcase.show('friend',{kind:'command',clips:true});assert.equal(f.badges.frame('clip').event,null);
	f.heartbeat(undefined,'0'.repeat(64));assert.equal(f.badges.frame('clip').event,null);
	f.heartbeat();const event=f.claim().event;assert.ok(event);assert.ok(event.endsAt-event.startsAt>=23000);assert.equal(event.style.duration,23);
	assert.equal(event.clipOnly,true);
	f.showcase.reset();assert.equal(f.badges.frame('clip').event,null);assert.equal(f.store.history('123').length,0);
});

test('custom badge markup stays byte-identical and scene settings survive export without overwriting destination',t=>{
	const f=fixture(t),custom={...DEFAULT_STYLE,design:'custom',customHtml:'<div>{{name}}</div>',customCss:'.a { color: red; }'};
	f.store.setMeta('badges:config:123',{enabled:true,style:custom,people:{}});const saved=JSON.stringify(f.store.meta('badges:config:123'));
	f.showcase.save({account:'123',config:{badgeX:100,autoRaid:true}});const bundle=exportBundle(f.store,'123');assert.equal(bundle.showcase.badgeX,100);
	assert.equal(f.badges.config().style.customHtml,custom.customHtml);assert.equal(JSON.stringify(f.store.meta('badges:config:123')),saved);
	f.showcase.save({account:'123',config:{badgeX:400}});importBundle(f.store,bundle,'123');assert.equal(f.showcase.config().badgeX,400);
});

test('game variable also resolves for ordinary custom badges without inserting it into their markup',async t=>{
	const f=fixture(t),customHtml='<div>{{game}}</div>';
	f.store.setMeta('badges:config:123',{enabled:true,style:{...DEFAULT_STYLE,design:'custom',customHtml},people:{}});
	f.badges.confirm({account:'123',login:'friend'});await f.badges.pending;
	assert.equal(f.badges.queue[0].game,'Game');assert.equal(f.badges.queue[0].style.customHtml,customHtml);
});

test('raw Twitch requests use broadcaster token, exact 60-day window and never download another channel clips',async()=>{
	const requests=[],tokens=[];
	const bridge={actor:'owner',target:{id:'owner'},auth:{saved:{clientId:'client'}},provider:{getAccessTokenForUser:async(id,scope)=>{tokens.push([id,scope]);return {accessToken:'secret'};}},fetchImpl:async(url,options)=>{requests.push([new URL(url),options]);return {ok:true,json:async()=>({data:url.includes('/users?')?[{id:'guest',display_name:'Guest'}]:url.includes('/chat/messages')?[{is_sent:true}]:[]})};}};
	await showcaseCall(bridge,'showcase-clips',{account:'owner',login:'guest',recent:true});
	const [url,options]=requests[1];assert.equal(url.pathname,'/helix/clips');assert.equal(url.searchParams.get('first'),'10');assert.equal(url.searchParams.get('broadcaster_id'),'guest');
	assert.equal(Date.parse(url.searchParams.get('ended_at'))-Date.parse(url.searchParams.get('started_at')),60*86400000);assert.equal(options.headers.Authorization,'Bearer secret');assert.equal(tokens[0][0],'owner');
	await showcaseCall(bridge,'showcase-no-clips',{account:'owner',login:'guest'});assert.deepEqual(tokens.at(-1),['owner',['user:write:chat']]);
	assert.match(JSON.parse(requests.at(-1)[1].body).message,/@guest/);
	await showcaseCall(bridge,'showcase-clip-dispatched',{account:'owner',login:'guest'});
	assert.deepEqual(tokens.at(-1),['owner',['user:write:chat']]);
	assert.equal(JSON.parse(requests.at(-1)[1].body).message,'Клип @guest запущен.');
	await assert.rejects(showcaseCall(bridge,'showcase-profile',{account:'other',login:'guest'}));
});

test('clip delivery posts once to chat for tests and commands, not for stale clients or badge polling',async t=>{
	const f=fixture(t);await f.badges.start();
	const one='00000000-0000-4000-8000-000000000001',two='00000000-0000-4000-8000-000000000002';
	const get=async(client=one,build=f.badges.build,channel='clips')=>{
		const response=await fetch(f.badges.origin+'/api/'+channel+'/'+f.badges.overlayToken+'?'+new URLSearchParams({client,build}),{headers:{'User-Agent':'obs-browser'}});
		const result=await response.json();await flush();return result;
	};
	const notices=()=>f.calls.filter(([op])=>op==='showcase-clip-dispatched');
	await f.showcase.test('friend');assert.equal(notices().length,0);
	await get(one,f.badges.build,'view');await get(one,'0'.repeat(64));assert.equal(notices().length,0);
	assert.ok((await get()).event.clip);assert.equal(notices().length,0);
	const ack=async(client=one,build=f.badges.build,id=f.badges.clipCurrent.id)=>{
		const response=await fetch(f.badges.origin+'/api/clip-playback/'+f.badges.overlayToken,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client,build,id,status:'playing'})});await flush();return response.status;
	};
	assert.equal(await ack(two),409);assert.equal(await ack(one,'0'.repeat(64)),409);assert.equal(notices().length,0);
	assert.equal(await ack(),200);assert.equal(await ack(),200);assert.equal(notices().length,1);
	await get();await get(two);assert.equal(notices().length,1);
	f.showcase.reset();await get();assert.equal(notices().length,1);
	await f.showcase.show('friend',{kind:'command',clips:true});await get();await ack();assert.equal(notices().length,2);
	assert.deepEqual(notices()[1][1],{account:'123',login:'friend'});
	assert.equal(f.store.history('123').length,0);
});

test('preview clients, late responses, cancelled events and changed accounts do not post clip notices',async t=>{
	const f=fixture(t),one='00000000-0000-4000-8000-000000000001';
	await f.showcase.test('friend');f.badges.observe(one,f.badges.build,'Chrome','clip');
	let event=f.claim().event;f.badges.deliveredClip(event,one);await flush();assert.equal(f.calls.length,2);
	f.heartbeat(one);f.advance(20001);f.badges.deliveredClip(event,one);await flush();assert.equal(f.calls.length,2);
	f.showcase.reset();f.badges.deliveredClip(event,one);await flush();assert.equal(f.calls.length,2);
	await f.showcase.test('friend');event=f.claim().event;f.change();f.badges.deliveredClip(event,one);await flush();assert.equal(f.calls.length,4);
});

test('a failed chat notice leaves the clip intact and is never retried on polling',async t=>{
	const f=fixture(t,{call:async op=>{
		if(op==='showcase-profile')return {status:'ok',profile:{}};
		if(op==='showcase-clips')return {status:'ok',clips:[{id:'Clip',duration:10}]};
		throw Error('Chat unavailable');
	}});
	f.heartbeat();await f.showcase.test('friend');const event=f.claim().event;
	f.badges.deliveredClip(event,event.clipOwner);await flush();f.badges.deliveredClip(event,event.clipOwner);await flush();
	assert.equal(f.badges.clipCurrent.id,event.id);assert.match(f.showcase.status,/Chat unavailable/);
	assert.equal(f.calls.filter(([op])=>op==='showcase-clip-dispatched').length,1);
});

test('chat delivery rejects Twitch drops and rechecks the account after waiting for authorization',async()=>{
	let requests=0,release;
	const bridge={actor:'owner',target:{id:'owner'},auth:{saved:{clientId:'client'}},provider:{getAccessTokenForUser:async()=>({accessToken:'secret'})},fetchImpl:async()=>{requests++;return {ok:true,json:async()=>({data:[{is_sent:false}]})};}};
	await assert.rejects(showcaseCall(bridge,'showcase-clip-dispatched',{account:'owner',login:'guest'}),/не отправил/);
	bridge.provider.getAccessTokenForUser=()=>new Promise(resolve=>release=resolve);
	const pending=showcaseCall(bridge,'showcase-clip-dispatched',{account:'owner',login:'guest'});
	bridge.target.id='other';release({accessToken:'secret'});
	await assert.rejects(pending,/канал изменились/);assert.equal(requests,1);
});

test('separate URLs expose independent sources, old builds receive no event and only one client receives clip audio',async t=>{
	const f=fixture(t);await f.badges.start();const original=f.badges.info().url;await f.showcase.show('friend',{kind:'command',clips:true});
	const get=async(client,build)=> (await fetch(f.badges.origin+'/api/clips/'+f.badges.overlayToken+'?'+new URLSearchParams({client,build}),{headers:{'User-Agent':'obs-browser'}})).json();
	const one='00000000-0000-4000-8000-000000000001',two='00000000-0000-4000-8000-000000000002';
	assert.equal((await get(one,'0'.repeat(64))).event,null);assert.equal(f.badges.clipQueue.length,1);
	assert.ok((await get(one,f.badges.build)).event.clip);assert.equal((await get(two,f.badges.build)).event.clip,null);
	assert.equal(f.badges.info().url,original);assert.equal(f.badges.info().width,560);assert.equal(f.badges.info().height,560);assert.equal(f.badges.clipInfo().width,1280);assert.equal(f.badges.clipInfo().height,720);
	assert.ok(!(await fetch(original)).headers.get('Content-Security-Policy').includes("frame-src *"));
});

test('badge and clip sources consume only their own independent queue',async t=>{
	const f=fixture(t);
	await f.showcase.show('friend',{kind:'command',clips:true});
	await f.badges.test('friend');
	f.heartbeat(undefined,f.badges.build,'badge');
	assert.ok(f.badges.frame().event);
	assert.equal(f.badges.frame('clip').event,null);
	assert.equal(f.badges.clipQueue.length,1);
	f.heartbeat('00000000-0000-4000-8000-000000000002',f.badges.build,'clip');
	assert.ok(f.claim('00000000-0000-4000-8000-000000000002').event.clip);
	assert.equal(f.badges.frame().event.clip,undefined);
	assert.equal(f.badges.info().obsClients,1);assert.equal(f.badges.clipInfo().obsClients,1);
});

test('raid clip never extends or blocks its badge and both stop on account change',async t=>{
	const f=fixture(t);
	f.heartbeat(undefined,f.badges.build,'badge');
	f.heartbeat('00000000-0000-4000-8000-000000000002');
	await f.showcase.show('friend',{kind:'raid',clips:true,viewers:42});
	const badge=f.badges.frame().event,clip=f.claim('00000000-0000-4000-8000-000000000002').event;
	assert.equal(badge.clip,null);assert.equal(badge.style.duration,DEFAULT_STYLE.duration);
	assert.equal(clip.style.duration,23);assert.notEqual(badge.id,clip.id);
	f.change();assert.equal(f.badges.frame().event,null);assert.equal(f.badges.frame('clip').event,null);
});

test('both stable source URLs survive a server restart without touching themes',async t=>{
	const f=fixture(t);await f.badges.start();
	const before=f.badges.info(),config=JSON.stringify(f.badges.config());
	const restarted=new Badges({store:f.store,account:()=> '123',port:0});
	t.after(()=>restarted.close());await restarted.start();
	assert.equal(new URL(restarted.info().url).pathname,new URL(before.url).pathname);
	assert.equal(new URL(restarted.clipInfo().url).pathname,new URL(before.clips.url).pathname);
	assert.equal(JSON.stringify(f.badges.config()),config);
	assert.equal((await fetch(before.clips.url)).status,200);
	assert.equal((await fetch(before.clips.url+'wrong')).status,404);
});

test('a remembered closed OBS page cannot consume the first clip before its replacement polls',async t=>{
	const f=fixture(t),fresh='00000000-0000-4000-8000-000000000002';
	f.heartbeat();await f.showcase.show('friend',{kind:'command',clips:true});
	assert.equal(f.badges.clipCurrent,null);assert.equal(f.badges.clipQueue.length,1);
	f.advance(6000);assert.equal(f.badges.frame('clip').event,null);
	f.heartbeat(fresh);const event=f.claim(fresh).event;
	assert.equal(event.clipOwner,fresh);assert.equal(event.startsAt,f.badges.now());assert.equal(event.clip.id,'LandscapeClip');
	assert.equal(f.badges.clipQueue.length,0);
});

test('HTTP clip polling chooses the requesting OBS page, retains FIFO and sends each notice once',async t=>{
	const f=fixture(t),old='00000000-0000-4000-8000-000000000001',fresh='00000000-0000-4000-8000-000000000002';
	await f.badges.start();f.heartbeat(old);
	await f.showcase.show('first',{kind:'command',clips:true});await f.showcase.show('second',{kind:'command',clips:true});
	assert.equal(f.badges.clipCurrent,null);
	const get=async(client,build=f.badges.build)=>{
		const response=await fetch(f.badges.origin+'/api/clips/'+f.badges.overlayToken+'?'+new URLSearchParams({client,build}),{headers:{'User-Agent':'obs-browser'}});
		const data=await response.json();await flush();return data;
	};
	assert.equal((await get(fresh,'0'.repeat(64))).event,null);assert.equal(f.badges.clipQueue.length,2);
	assert.equal((await get('invalid-client')).event,null);assert.equal(f.badges.clipQueue.length,2);
	assert.equal((await get(fresh)).event.login,'first');assert.equal(f.badges.clipCurrent.clipOwner,fresh);
	f.badges.playback(f.badges.clipCurrent,'playing');await flush();
	assert.equal((await get(old)).event.clip,null);
	f.advance(24000);assert.equal(f.badges.frame('clip').event,null);assert.equal(f.badges.clipQueue.length,1);
	assert.equal((await get(fresh)).event.login,'second');await get(fresh);
	f.badges.playback(f.badges.clipCurrent,'playing');await flush();
	assert.deepEqual(f.calls.filter(([op])=>op==='showcase-clip-dispatched').map(([,args])=>args.login),['first','second']);
});

test('browser previews cannot take clips from a connected OBS source',async t=>{
	const f=fixture(t),preview='00000000-0000-4000-8000-000000000002';
	f.heartbeat();f.badges.observe(preview,f.badges.build,'Chrome','clip');
	await f.showcase.test('friend');assert.equal(f.claim(preview).event,null);
	assert.equal(f.badges.clipQueue.length,1);assert.ok(f.claim().event.clip);
});

