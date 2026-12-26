const {normalizeLogin}=require('./store.cjs');
const {clipQuery}=require('./clip-selection.cjs');
const {raidText,streamRoute}=require('./raid-categories.cjs');

// All calls use the signed-in broadcaster, never an app token or a viewer identity.
async function showcaseCall(bridge,op,args) {
	if(args.account!==bridge.target.id)throw Error('Выбран другой канал.');
	const login=op==='raid-streams'?null:normalizeLogin(args.login);
	const epoch=bridge.epoch;
	const chatNotice=['raid-chat','showcase-no-clips','showcase-clip-dispatched','showcase-clip-error'].includes(op);
	const scopes=chatNotice?['user:write:chat']:[];
	let token;
	try{token=await bridge.provider.getAccessTokenForUser(bridge.actor,scopes);}catch{throw Error('Для ответов в чат повторите вход через Twitch.');}
	if(!token?.accessToken)throw Error('Не хватает разрешения Twitch. Повторите вход через Twitch.');
	const headers={'Client-Id':bridge.auth.saved.clientId,Authorization:'Bearer '+token.accessToken};
	const request=async(route,body,timeout=10000)=>{
		if(bridge.closed||args.account!==bridge.target.id)throw Error('Подключение или канал изменились.');
		const response=await bridge.fetchImpl('https://api.twitch.tv/helix/'+route,{method:body?'POST':'GET',headers:{...headers,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(timeout)});
		if(!response.ok)throw Object.assign(Error('Twitch: HTTP '+response.status),{http:response.status});
		return response.json();
	};
	if(op==='raid-streams')return request(streamRoute(args.names),null,4000);
	if(op==='raid-chat') {
		const id=args.raiderId;
		if(!/^[1-9]\d*$/.test(id)||id===args.account||bridge.actor!==args.account)return {status:'cancelled'};
		const message=await raidText(route=>request(route,null,3000),{...args,login});
		if(!message||epoch!==bridge.epoch||!bridge.ready||bridge.auth.invalid||!args.canSend())return {status:'cancelled'};
		const result=await request('chat/messages',{broadcaster_id:args.account,sender_id:bridge.actor,message});
		return {status:result.data?.[0]?.is_sent?'ok':'failed'};
	}
	if(chatNotice) {
		const rank=Number.isInteger(args.rank)&&args.rank>0&&args.rank<=10000?args.rank:0;
		const days=Number.isInteger(args.days)&&args.days>0&&args.days<=36500?args.days:0;
		const named=typeof args.title==='string'&&args.title.trim().length>0;
		const message=op==='showcase-clip-dispatched'?'Клип @'+login+' запущен.':op==='showcase-clip-error'?'Не удалось подготовить или воспроизвести клип @'+login+'.':named?'У @'+login+' нет доступного клипа с таким названием.':rank?'У @'+login+' нет доступного клипа №'+rank+(days?' за '+days+' дн.':' за всё время.'):'У @'+login+' нет доступных клипов для показа.';
		const result=await request('chat/messages',{broadcaster_id:bridge.target.id,sender_id:bridge.actor,message});
		if(!result.data?.[0]?.is_sent)throw Error('Twitch не отправил сообщение о клипе.');
		return {status:'ok'};
	}
	const user=(await request('users?'+new URLSearchParams({login}))).data?.[0];
	if(!user)return {status:'failed',detail:'Канал Twitch не найден.'};
	if(op==='showcase-profile') {
		const channel=(await request('channels?'+new URLSearchParams({broadcaster_id:user.id}))).data?.[0];
		return {status:'ok',profile:{displayName:user.display_name,avatarUrl:user.profile_image_url,game:channel?.game_name||''}};
	}
	if(op!=='showcase-clips')throw Error('Неизвестный запрос клипов.');
	const query=clipQuery(args);query.set('broadcaster_id',user.id);
	const result=await request('clips?'+query);
	return {status:'ok',clips:result.data,cursor:result.pagination?.cursor||'',catalogVersion:1};
}
module.exports={showcaseCall};
