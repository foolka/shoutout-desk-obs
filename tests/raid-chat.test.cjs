const test=require('node:test');
const assert=require('node:assert/strict');
const {Store}=require('../core/store.cjs');
const {Engine}=require('../core/engine.cjs');
const {DirectBridge}=require('../core/twitch-direct.cjs');
const {preferenceKey}=require('../core/shared-profile.cjs');

const flush=()=>new Promise(resolve=>setImmediate(resolve));

// Exercise the real raid handler and Helix adapter, with no credentials or network.
function fixture(t){
	let now=1800000000000;
	const store=new Store(':memory:',()=>now);
	store.rememberAccount('123','owner');
	const posts=[],gets=[],scopes=[];
	const data={game:'Just Chatting',total:297};
	const bridge=new DirectBridge({
		store,target:{id:'123',login:'owner'},auth:{saved:{clientId:'test'}},
		fetchImpl:async (url,options)=>{
			const {pathname,searchParams}=new URL(url);
			if(options.method==='POST'){
				posts.push({pathname,...JSON.parse(options.body)});
				return {ok:true,json:async()=>({data:[{is_sent:true}]})};
			}
			gets.push([pathname,searchParams.get('broadcaster_id')]);
			if(pathname==='/helix/channels')return {ok:true,json:async()=>({data:[{game_name:data.game}]})};
			if(pathname==='/helix/channels/followers')return {ok:!data.denied,status:403,json:async()=>({total:data.total})};
			const rows=data[pathname.slice('/helix/'.length)];
			if(Array.isArray(rows))return {ok:true,json:async()=>({data:rows})};
			throw Error('Unexpected request');
		}
	});
	bridge.ready=true;bridge.actor='123';bridge.api={};
	bridge.provider={getAccessTokenForUser:async(id,permissions)=>{scopes.push([id,...permissions]);return {accessToken:'fake'};}};
	const engine=new Engine(store,bridge);
	engine.live=engine.ready=true;
	t.after(()=>{bridge.close();store.close();});
	const raid=(extra={})=>engine.raid({broadcaster:{id:'123'},raider:{id:'456',login:'Guest'},...extra});
	return {engine,store,bridge,posts,gets,scopes,data,raid,advance:ms=>now+=ms};
}

test('raid chat is opt-in, shared and independent of badges and delayed shoutouts',async t=>{
	const f=fixture(t);
	assert.equal(preferenceKey('desktop','raidChat'),preferenceKey('obs','raidChat'));
	assert.equal(f.store.prefs().raidChat,false);
	assert.throws(()=>f.store.setPrefs({raidChat:'true'}));
	f.raid();await flush();
	assert.equal(f.scopes.length,0);
	f.store.setPrefs({raidChat:true,raidFollowers:true});
	f.raid();f.raid();await flush();
	assert.deepEqual(f.scopes,[['123','user:write:chat']]);
	assert.deepEqual(f.gets,[['/helix/channels','456'],['/helix/channels/followers','456']]);
	assert.deepEqual(f.posts,[{pathname:'/helix/chat/messages',sender_id:'123',broadcaster_id:'123',
		message:'Перед рейдом у @guest была категория «Just Chatting». Фолловеров: 297. До 300 осталось 3!'}]);
	assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM attempts').get().n,0);
	f.advance(121000);f.store.setPrefs({raidShoutouts:true});
	f.raid();await flush();
	assert.equal(f.posts.length,2);
	assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM attempts').get().n,1);
});

test('only gaps of one to nine add follower details, including the first and later hundreds',async t=>{
	const f=fixture(t);
	f.store.setPrefs({raidChat:true,raidFollowers:true});
	const base='Перед рейдом у @guest была категория «Just Chatting».';
	for(const [total,extra] of [[0],[90],[91,'До 100 осталось 9!'],[99,'До 100 остался 1!'],[100],[101],[190],[191,'До 200 осталось 9!'],[290],[291,'До 300 осталось 9!'],[300],[999,'До 1000 остался 1!'],[1298,'До 1300 осталось 2!'],[null],[-1],['299'],[99.5]]){
		f.advance(121000);f.data.total=total;f.raid();await flush();
		assert.equal(f.posts.shift()?.message,extra?base+' Фолловеров: '+total+'. '+extra:base);
	}
	f.advance(121000);f.data.denied=true;f.raid();await flush();
	assert.equal(f.posts.shift()?.message,base);
	f.advance(121000);f.data.game='';f.raid();await flush();
	assert.equal(f.posts.length,0);
});

test('ignore duplicate, test, foreign, stale, self, paused and inactive raids',async t=>{
	const f=fixture(t);
	f.store.setPrefs({raidChat:true});
	for(const event of [{isTest:true},{meta:{internal:true}},{isSharedChat:true},{broadcaster:{id:'other'}},
		{createdAt:new Date(0).toISOString()},{raider:{id:'123',login:'new_name'}},{raider:{id:'456',login:'@bad name'}}])f.raid(event);
	f.engine.live=false;f.raid();f.engine.live=true;
	f.store.setPrefs({enabled:false});f.raid();f.store.setPrefs({enabled:true});
	f.store.canAutomate=()=>false;f.raid();
	await flush();
	assert.equal(f.scopes.length,0);
});

test('never send after disabling the switch, losing the session or changing channels mid-request',async t=>{
	const f=fixture(t);
	f.store.setPrefs({raidChat:true});
	f.raid();f.store.setPrefs({raidChat:false});await flush();
	f.advance(121000);f.store.setPrefs({raidChat:true});
	f.raid();f.bridge.epoch++;await flush();
	f.advance(121000);f.raid();f.engine.account='other';await flush();
	assert.equal(f.posts.length,0);
});

test('legacy setting survives, modes exclude each other and followers cannot stand alone',t=>{
	const {store}=fixture(t);
	for(const key of ['raidFollowers','raidCategories']){
		assert.equal(preferenceKey('desktop',key),preferenceKey('obs',key));
		assert.throws(()=>store.setPrefs({[key]:1}));
	}
	assert.equal(store.setPrefs({raidFollowers:true}).raidFollowers,false);
	assert.throws(()=>store.setPrefs({raidChat:true,raidCategories:true}));
	store.setMeta('raidChat',true);
	assert.equal(store.prefs().raidFollowers,false); // previously saved off
	store.db.prepare("DELETE FROM preferences WHERE key='raidFollowers'").run();
	assert.equal(store.prefs().raidFollowers,true);
	assert.equal(store.setPrefs({raidCategories:true}).raidChat,false);
	assert.equal(store.prefs().raidFollowers,true);
	assert.equal(store.setPrefs({raidChat:true}).raidCategories,false);
	assert.equal(store.setPrefs({raidChat:false}).raidFollowers,false);
	assert.equal(store.setPrefs({raidCategories:true}).raidFollowers,false);
});

test('no follower lookup when unchecked and no stale message on mode change',async t=>{
	const f=fixture(t);
	f.store.setPrefs({raidChat:true});
	f.raid();await flush();
	assert.deepEqual(f.gets,[['/helix/channels','456']]);
	assert.equal(f.posts[0].message,'Перед рейдом у @guest была категория «Just Chatting».');
	f.advance(121000);f.raid();f.store.setPrefs({raidCategories:true});await flush();
	f.advance(121000);f.raid();f.store.setPrefs({raidFollowers:true});await flush();
	assert.equal(f.posts.length,1);
});

test('detailed raid matches one archive, orders by offset, deduplicates and keeps last category',async t=>{
	const f=fixture(t);
	f.store.setPrefs({raidCategories:true,raidFollowers:true});
	const created_at=new Date(f.store.now()-3600000).toISOString();
	const archive={id:'700',stream_id:'50',user_id:'456',created_at,duration:'1h'};
	const clip={video_id:'700',broadcaster_id:'456',game_id:'11',vod_offset:1200};
	Object.assign(f.data,{
		streams:[],videos:[{...archive,id:'old',stream_id:'49',duration:'45m'},archive],
		clips:[clip,{...clip,game_id:'12',vod_offset:60},{...clip,game_id:'13',video_id:'old'},
			{...clip,game_id:'13',broadcaster_id:'999'},{...clip,game_id:'13',vod_offset:null},clip],
		games:[{id:'11',name:'Beat Saber'},{id:'12',name:'Art'},{id:'13',name:'Wrong'}]
	});
	f.raid();await flush();
	assert.equal(f.posts[0].message,'За эфир у @guest: «Art», «Beat Saber». Перед рейдом: «Just Chatting». Фолловеров: 297. До 300 осталось 3!');
	f.advance(121000);f.data.videos=[{...archive,duration:'15m'}];f.raid();await flush();
	assert.match(f.posts[1].message,/^Перед рейдом/);
	assert.equal(f.gets.filter(([p])=>p.endsWith('/clips')).length,1);
	f.advance(121000);f.data.game='';f.raid();await flush();
	assert.equal(f.posts.length,2);
});

test('a category seen only in a clip cannot be claimed as the last game',async t=>{
	const f=fixture(t);
	f.store.setPrefs({raidCategories:true,raidFollowers:true});
	const created_at=new Date(f.store.now()-3600000).toISOString();
	Object.assign(f.data,{
		game:'',streams:[],videos:[{id:'700',stream_id:'50',user_id:'456',created_at,duration:'1h'}],
		clips:[{video_id:'700',broadcaster_id:'456',game_id:'11',vod_offset:600}],
		games:[{id:'11',name:'Beat Saber'}]
	});
	f.raid();await flush();
	assert.equal(f.posts[0].message,'За эфир у @guest: «Beat Saber». Фолловеров: 297. До 300 осталось 3!');
});

test('sample only when detailed and live, rotate channels, reset games on new stream even without clips',async t=>{
	const f=fixture(t);
	const {sampleCategories}=require('../core/raid-categories.cjs');
	for(let i=0;i<100;i++)f.store.add('user'+i);
	f.store.add('guest');
	const row={id:'101',user_id:'456',user_login:'guest',game_name:'Old'};
	f.data.streams=[row];
	await sampleCategories(f.engine);
	f.store.setPrefs({raidCategories:true});f.engine.live=false;
	await sampleCategories(f.engine);assert.equal(f.gets.length,0);
	f.engine.live=true;
	await sampleCategories(f.engine);await sampleCategories(f.engine);
	assert.equal(f.gets.length,2);
	row.id='102';row.game_name='Music';f.advance(60000);
	await sampleCategories(f.engine);
	row.game_name='Art';f.advance(60000);
	await sampleCategories(f.engine);
	f.data.streams=[];f.raid();await flush();
	assert.equal(f.posts[0].message,'За эфир у @guest: «Music», «Art». Перед рейдом: «Just Chatting».');
	f.advance(121000);f.raid();await flush();
	assert.equal(f.posts[1].message,'Перед рейдом у @guest была категория «Just Chatting».');
});

test('bot bridge uses same summary, respects max length, never falls back to old raid-chat op',async()=>{
	const {Bridge}=require('../core/bridge.cjs');
	const bridge=new Bridge({}),sent=[];
	const call=bridge.call.bind(bridge);
	bridge.call=async(op,args)=>{
		if(op==='raid-post'){sent.push(args.message);return {status:'ok'};}
		assert.equal(op,'raid-read');
		const data=args.route.startsWith('users?')?[{id:'456'}]:args.route.startsWith('channels?')?[{game_name:'Last'}]:[];
		return {status:'ok',data,total:199};
	};
	const games=Array.from({length:10},(_,i)=>({name:'Game '+i+'x'.repeat(120),at:i}));
	const args={account:'123',login:'guest',canSend:()=>true,at:15000,detailed:true,followers:true,sample:{user:'456',id:'stream',at:10000,games}};
	await call('raid-chat',args);
	assert.equal(sent.length,1);assert.ok(sent[0].length<=500);
	assert.match(sent[0],/^За эфир у @guest: «Game 0/);
	assert.match(sent[0],/Перед рейдом: «Last». Фолловеров: 199\. До 200 остался 1!$/);
});
