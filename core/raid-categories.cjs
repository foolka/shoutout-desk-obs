// One short history per live stream. Never carry games over to the next stream.
function category(value){
	return typeof value==='string'?value.replace(/\s+/gu,' ').trim().slice(0,140):'';
}

// Batch known channels, rotating through unusually large lists.
async function sampleCategories(engine){
	const {store,account,bridge}=engine;
	const active=()=>{
		if(engine.stopped||!engine.ready||!engine.live||engine.account!==account)return false;
		const prefs=store.prefs();
		return prefs.enabled&&prefs.raidCategories&&store.canAutomate();
	};
	const at=store.now();
	if(engine.sampling||engine.nextSample>at||!active())return;
	engine.nextSample=at+59000;
	engine.sampling=true;
	try{
		const key='shared:raid-streams:'+account;
		const logins=store.db.prepare('SELECT login FROM channel_people WHERE account=? AND active=1 ORDER BY login').all(account).map(row=>row.login);
		const start=(engine.sampleOffset||0)%Math.max(1,logins.length);
		const batch=logins.slice(start,start+300);
		if(start&&batch.length<300)batch.push(...logins.slice(0,300-batch.length));
		engine.sampleOffset=start+batch.length;
		const history=store.meta(key,[]);
		const streams=new Map(history.filter(row=>row.at>=at-600000).map(row=>[row.user,row]));
		for(let i=0;i<batch.length;i+=100){
			if(!active())return;
			const names=batch.slice(i,i+100);
			const result=await bridge.call('raid-streams',{account,names});
			if(!active())return;
			for(const row of result.data||[]){
				if(!names.includes(row.user_login?.toLowerCase())||!row.id||!row.user_id)continue;
				const old=streams.get(row.user_id);
				const games=old?.id===row.id?old.games:[];
				const name=category(row.game_name);
				if(name&&games.at(-1)?.name!==name)games.push({name,at});
				streams.set(row.user_id,{id:row.id,user:row.user_id,at,games:games.slice(-40)});
			}
		}
		if(active()&&(streams.size||history.length))store.setMeta(key,[...streams.values()]);
	}finally{engine.sampling=false;}
}

// Only public archives covering the raid can supply clip categories.
function coversRaid(video,at){
	const start=Date.parse(video.created_at);
	const duration=/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(video.duration||'');
	if(!duration||!video.duration||!(start<=at))return false;
	const seconds=(+duration[1]||0)*3600+(+duration[2]||0)*60+(+duration[3]||0);
	return Math.abs(at-start-seconds*1000)<=120000;
}

// Join by both broadcaster and VOD, then order by in-stream time, not clip creation time.
async function clipGames(get,id,video,at){
	const start=Date.parse(video.created_at);
	if(!video.id||!(start<at)||at-start>7*86400000)return [];
	const params=new URLSearchParams({broadcaster_id:id,first:100,started_at:video.created_at,ended_at:new Date(at).toISOString()});
	const page=await get('clips?'+params);
	const clips=page.data.filter(c=>c.broadcaster_id===id&&c.video_id===video.id&&c.game_id&&Number.isFinite(c.vod_offset)&&c.vod_offset>=0&&start+c.vod_offset*1000<=at);
	if(!clips.length)return [];
	const ids=[...new Set(clips.map(c=>c.game_id))];
	const games=await get('games?'+new URLSearchParams(ids.map(value=>['id',value])));
	const names=new Map(games.data.map(g=>[g.id,category(g.name)]));
	return clips.map(c=>({name:names.get(c.game_id),at:start+c.vod_offset*1000})).filter(row=>row.name);
}

// Twitch has no Helix chapter list. Prefer a live ID; otherwise require recent evidence.
async function streamGames(get,{raiderId:id,at,sample}){
	const [streams,videos]=await Promise.all([
		get('streams?user_id='+id).catch(()=>null),
		get('videos?type=archive&first=3&user_id='+id).catch(()=>null),
	]);
	const live=streams?.data?.find(s=>s.user_id===id&&s.id&&Date.parse(s.started_at)<=at);
	const recent=sample?.user===id&&sample.at<=at&&at-sample.at<=120000?sample:null;
	const video=videos?.data?.find(v=>v.user_id===id&&v.stream_id&&(live?v.stream_id===live.id:coversRaid(v,at)));
	const streamId=live?.id||video?.stream_id||recent?.id;
	const games=video?await clipGames(get,id,video,at).catch(()=>[]):[];
	if(sample?.user===id&&sample.id===streamId)games.push(...sample.games.filter(g=>g.at<=at));
	const last=category(live?.game_name);
	return {last,names:games.sort((a,b)=>a.at-b.at).map(g=>g.name)};
}

// Keep the last category and milestone intact even on a very long variety stream.
function raidMessage(login,game,names,total){
	if(!game&&!names.length)return '';
	let suffix='';
	if(Number.isSafeInteger(total)&&total>0&&total%100>=91){
		const left=100-total%100;
		suffix=' Фолловеров: '+total+'. До '+(total+left)+' '+(left===1?'остался':'осталось')+' '+left+'!';
	}
	const earlier=[...new Set(names)].filter(name=>name!==game);
	if(!earlier.length)return 'Перед рейдом у @'+login+' была категория «'+game+'».'+suffix;
	const tail=(game?' Перед рейдом: «'+game+'».':'')+suffix;
	let prefix='За эфир у @'+login+': ';
	for(const [i,name] of earlier.entries()){
		const next=(i?', ':'')+'«'+name+'»';
		if((prefix+next+tail).length>495)return prefix+'…'+tail;
		prefix+=next;
	}
	return prefix+'.'+tail;
}

// No follower request or standalone follower post without a category mode.
async function raidText(get,args){
	const query='?broadcaster_id='+args.raiderId;
	const [channel,followers,games]=await Promise.all([
		get('channels'+query).catch(()=>null),
		args.followers?get('channels/followers'+query+'&first=1').catch(()=>null):null,
		args.detailed?streamGames(get,args).catch(()=>null):null,
	]);
	const last=games?.last||category(channel?.data?.[0]?.game_name);
	return raidMessage(args.login,last,games?.names||[],followers?.total);
}

// No raw user input is accepted as a route or query key.
function streamRoute(names){
	if(!names.length||names.length>100||names.some(name=>!/^[a-z0-9_]{1,25}$/.test(name)))throw Error('Invalid channel list');
	return 'streams?first=100&'+new URLSearchParams(names.map(name=>['user_login',name]));
}

module.exports={sampleCategories,raidText,streamRoute};
