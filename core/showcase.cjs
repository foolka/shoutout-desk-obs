const {normalizeLogin}=require('./store.cjs');
const {revision,editShared}=require('./shared-profile.cjs');
const {chatUser}=require('./engine.cjs');
const {selection,titleKey,recentClipWindow,ClipCatalog}=require('./clip-selection.cjs');
const {prepareClip}=require('./clip-relay.cjs');
const {DEFAULT_BLOCKED_WORDS,blockedWords,blockedTitle}=require('./clip-title-filter.cjs');
const DEFAULTS=Object.freeze({command:'!srs',allowed:[],autoRaid:false,blockedTitleWords:DEFAULT_BLOCKED_WORDS,badgeX:60,badgeY:260,badgeSize:560,clipX:660,clipY:220,clipWidth:1120,clipRadius:24,clipBorderWidth:4,clipBorderColor:'#80d8c0'});

// Validate the independent scene settings without rewriting badge themes.
function settings(value={}) {
	const result={...DEFAULTS,...value};
	if(typeof result.command!=='string'||!/^![\p{L}\p{N}_-]{1,30}$/u.test(result.command))throw Error('Команда: ! и до 30 букв или цифр, без пробелов.');
	result.command=result.command.toLowerCase();
	if(!Array.isArray(result.allowed)||result.allowed.length>100)throw Error('До 100 разрешённых ников.');
	result.allowed=[...new Set(result.allowed.map(normalizeLogin))];
	result.blockedTitleWords=blockedWords(result.blockedTitleWords);
	if(typeof result.autoRaid!=='boolean')throw Error('Некорректный переключатель рейдов.');
	if(typeof result.clipBorderColor!=='string'||!/^#[a-f0-9]{6}$/i.test(result.clipBorderColor))throw Error('Некорректный цвет рамки клипа.');
	for(const [key,min,max] of [['badgeSize',56,1008],['clipWidth',534,1920],['clipRadius',0,160],['clipBorderWidth',0,24],['badgeX',0,1920],['badgeY',0,1080],['clipX',0,1920],['clipY',0,1080]]) {
		if(!Number.isInteger(result[key])||result[key]<min||result[key]>max)throw Error('Значение вне диапазона: '+key);
	}
	result.badgeX=Math.min(result.badgeX,1920-result.badgeSize);
	result.badgeY=Math.min(result.badgeY,1080-result.badgeSize);
	result.clipX=Math.min(result.clipX,1920-result.clipWidth);
	result.clipY=Math.min(result.clipY,Math.floor(1080-result.clipWidth*9/16));
	return Object.fromEntries(Object.keys(DEFAULTS).map(key=>[key,result[key]]));
}

// API embed URLs are never trusted or passed to the native player.
function clipList(rows,limit=10,words=[]) {
	if(!Array.isArray(rows))throw Error('Twitch не вернул список клипов.');
	return rows.filter(row=>/^[a-zA-Z0-9_-]{1,200}$/.test(row.id||'')&&Number.isFinite(row.duration)&&row.duration>0&&row.duration<=600&&!blockedTitle(row.title,words))
		.sort((a,b)=>(Number(b.view_count)||0)-(Number(a.view_count)||0)).slice(0,limit)
		.map(row=>({id:row.id,title:String(row.title||'').slice(0,200),duration:row.duration}));
}

const HISTORY_SIZE=5;
const PLAYBACK_ERRORS={
	metadata_http:'Twitch отклонил запрос ссылки',metadata_network:'не удалось получить ссылку Twitch',
	metadata_timeout:'истекло время ожидания ссылки Twitch',unavailable:'Twitch не предоставил видео',
	no_landscape:'нет подходящего горизонтального видео',source_error:'источник OBS не получил ссылку',
	startup_timeout:'источник OBS не подтвердил запуск вовремя',stalled:'воспроизведение остановилось',
	aborted:'загрузка отменена плеером',network:'ошибка сети при загрузке видео',decode:'ошибка декодирования видео',
	unsupported:'плеер не смог открыть видео',autoplay:'автозапуск заблокирован',player:'ошибка плеера',
	dimensions:'не удалось определить размер видео',portrait:'вертикальное видео вместо горизонтального',
	codec:'плеер не поддерживает кодек',cdn_http:'видеосервер Twitch отклонил запрос',
	cdn_network:'нет соединения с видеосервером Twitch',cdn_timeout:'видеосервер Twitch не ответил вовремя',
	cdn_format:'вместо видео получен другой формат',cdn_range:'некорректный фрагмент видео Twitch',
};

// Replaying an explicit request moves it to the end without evicting a different clip.
function lastDistinct(ids){
	return [...new Set(ids.slice().reverse())].slice(0,HISTORY_SIZE).reverse();
}

// Old versions stored only the last few IDs for the whole signed-in channel.
function savedIds(store,key){
	const ids=store.meta(key,[]);
	return Array.isArray(ids)?lastDistinct(ids.filter(id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(id))):[];
}

class Showcase {
	constructor({store,badges,account,call,now=Date.now,random=Math.random,resolveMedia=prepareClip,diagnostics}) {
		Object.assign(this,{store,badges,account,call,now,random,resolveMedia,diagnostics});
		this.epoch=0;this.pending=0;this.seen=new Map();this.lastCommand=0;this.status='';
		this.catalog=new ClipCatalog({call,now});this.mediaJobs=new Map();
	}
	config(){return settings(this.store.meta('showcase:config:'+this.account().id,{}));}
	// Consult shared settings again at queue dispatch, including changes made in the other app.
	clipAllowed(clip){return !blockedTitle(clip?.title,this.config().blockedTitleWords);}
	view(){return {config:this.config(),revision:revision(this.store,'showcase:config:'+this.account().id),status:this.status};}
	save(body){
		if(body.account!==this.account().id)throw Error('Канал изменился. Откройте настройки заново.');
		editShared(this.store,'showcase:config:'+body.account,body.baseRevision,()=>this.store.setMeta('showcase:config:'+body.account,settings({...this.config(),...body.config})));return this.view();
	}
	// Manual tests do not change command cooldowns or shoutout history.
	async test(login,account=this.account().id){
		if(!this.store.canAutomate())throw Error(this.store.runtime.status()+' Запустите тест в активной версии.');
		login=normalizeLogin(login);
		if(account!==this.account().id||!this.badges.member(login,account))throw Error('Выберите стримера из списка.');
		this.badges.frame('clip');
		if(this.pending+this.badges.clipQueue.filter(item=>item.test).length>=5||this.badges.clipQueue.length>=30)throw Error('Дождитесь завершения тестовых показов.');
		const result=await this.show(login,{kind:'test',clips:true,test:true});
		if(!result)throw Error('Тест отменён: канал или список стримеров изменился.');
		return result;
	}
	reset(){this.epoch++;this.status='';this.catalog.clear();this.mediaJobs.clear();this.badges.cancelShowcase();}
	// Both app and plugin use the same owner + streamer key in the shared profile.
	recentClips(login,account=this.account().id){
		return savedIds(this.store,'showcase:recent-clips:'+account+':'+normalizeLogin(login));
	}
	// Legacy IDs can still prevent a repeat, but never copy them into another streamer's record.
	recentWindow(login,account){
		const played=this.recentClips(login,account);
		const legacy=played.length<HISTORY_SIZE?savedIds(this.store,'showcase:recent-clips:'+account):[];
		const scheduled=[this.badges.clipCurrent,...this.badges.clipQueue].filter(event=>
			event?.account===account&&event.login===login&&event.clip&&!event.started);
		return lastDistinct([...legacy,...played,...scheduled.map(event=>event.clip.id)]);
	}
	// Filter before taking the top ten so blocked titles do not crowd out alternatives.
	async topClips(login,account,recent){
		const period=recent?recentClipWindow(this.now()):{};
		const response=await this.call('showcase-clips',{login,account,recent,limit:100,...period});
		if(response?.status!=='ok')throw Error(response?.detail||'Не удалось получить клипы Twitch.');
		return clipList(response.clips,10,this.config().blockedTitleWords);
	}
	// With a small pool reuse the least recent candidate.
	randomClip(candidates,recent){
		const oldest=candidates.reduce((score,item)=>Math.min(score,recent.lastIndexOf(item.id)),Infinity);
		const pool=candidates.filter(item=>recent.lastIndexOf(item.id)===oldest);
		return pool[Math.min(pool.length-1,Math.floor(this.random()*pool.length))];
	}
	// Resolve at playback time, not when a clip joins the queue; signed URLs are temporary.
	media(event,signal){
		if(!this.clipAllowed(event.clip))return Promise.reject(Error('Название клипа исключено фильтром.'));
		if(!this.mediaJobs.has(event.id)){
			this.mediaJobs.clear();
			this.mediaJobs.set(event.id,this.resolveMedia(event.clip.id,{maxQuality:event.maxQuality||1080,signal}));
		}
		return this.mediaJobs.get(event.id);
	}
	// Never persist media URLs or raw player/network errors.
	trace(event,status,reason='none',http=event.http||0){
		this.diagnostics?.clip(event.account,{
			login:event.login,clipId:event.clip.id,status,reason,http,
			...(event.delivery||{}),
			quality:event.quality||0,elapsedMs:Math.max(0,this.now()-event.startsAt),tries:event.tries||1
		});
	}
	// Retry only before playback. An explicit title/rank has no replacement.
	recovery(event,reason){
		if(!event.requested||event.started||event.http===429||reason==='autoplay'||reason==='source_error')return;
		const attempt=event.attempt||1;
		const retry=event.nextQuality||(attempt===1?(event.maxQuality||1080):0);
		if(attempt<3&&retry&&reason!=='no_landscape'){
			return {clip:event.clip,backup:event.backup,attempt:attempt+1,maxQuality:retry};
		}
		const backup=event.backup;
		if(!backup||!this.clipAllowed(backup)||backup.id===event.clip.id)return;
		if(this.badges.clipQueue.some(item=>item.login===event.login&&item.clip.id===backup.id))return;
		return {clip:backup,backup:null,attempt:1,maxQuality:1080};
	}
	// Only surface chat errors belonging to this attempt, not a later clip.
	async playbackNotice(event,op){
		const epoch=this.epoch;
		try{
			const result=await this.call(op,{login:event.login,account:event.account});
			if(result?.status!=='ok')throw Error(result?.detail||'Не удалось отправить сообщение о клипе.');
		}catch(error){
			if(epoch!==this.epoch||event.account!==this.account().id)return;
			this.trace(event,'chat_failed','chat',error.http||0);
			if(this.noticeId===event.id){
				const message=op==='showcase-clip-dispatched'?(error.publicMessage||error.message):'Не удалось отправить уведомление в чат.';
				this.status+=(this.status?' ':'')+message;
			}
		}
	}
	// A real video playing event from the owning OBS client confirms playback.
	async clipDispatched(event){
		if(event.account!==this.account().id||this.badges.clipCurrent?.id!==event.id)return;
		this.noticeId=event.id;this.status='';
		this.trace(event,'playing');
		try{
			const login=normalizeLogin(event.login);
			const ids=lastDistinct([...this.recentClips(login,event.account),event.clip.id]);
			this.store.setMeta('showcase:recent-clips:'+event.account+':'+login,ids);
		}catch{this.status='Не удалось сохранить историю клипов.';}
		await this.playbackNotice(event,'showcase-clip-dispatched');
	}
	// Report a single terminal failure after all permitted attempts.
	async clipFailed(event,reason='player'){
		if(event.account!==this.account().id)return;
		this.noticeId=event.id;
		this.trace(event,'failed',reason,event.http||0);
		const details=[event.quality&&event.quality+'p',event.delivery?.cdn,event.delivery?.transport==='local'&&'через Desk',
			event.http&&'HTTP '+event.http,'попыток: '+(event.tries||1)].filter(Boolean);
		this.status='Клип @'+event.login+': '+(PLAYBACK_ERRORS[reason]||PLAYBACK_ERRORS.player)+' ('+details.join(', ')+').';
		await this.playbackNotice(event,'showcase-clip-error');
	}
	async game(login,account){
		const epoch=this.epoch,result=await this.call('showcase-profile',{login,account});
		return epoch===this.epoch&&account===this.account().id&&result?.status==='ok'?String(result.profile?.game||'').slice(0,140):'';
	}
	valid(data){
		const user=chatUser(data),account=this.account().id;
		return !!account&&!user.synthetic&&!user.shared&&(!user.source||user.source===account)&&(!user.channel||user.channel===account);
	}
	message(data){
		if(!this.valid(data))return;
		const user=chatUser(data),account=this.account(),config=this.config();
		if(user.id!==account.id&&!config.allowed.includes(String(user.login).toLowerCase()))return;
		// Chat extensions may append U+034F to repeated messages; only trim that suffix.
		const text=String(data.text??data.message?.message??data.message?.text??data.message??'').replace(/[\s\u034f]+$/u,'').trim();
		const parts=/^(\S+)\s+(\S+)(?:\s+([\s\S]+))?$/u.exec(text);
		if(!parts||parts[1].toLowerCase()!==config.command)return;
		const stop=parts[2].toLowerCase()==='-stop'&&!parts[3];
		let login,choice;
		if(!stop){try{login=normalizeLogin(parts[2]);choice=selection(parts[3]);}catch(error){this.status=error.message;return;}}
		if(!stop&&this.now()-this.lastCommand<5000)return;
		const id=data.id||data.message?.msgId||data.messageId;
		if(id&&this.seen.has(id))return;
		if(id){this.seen.set(id,this.now());if(this.seen.size>200)this.seen.delete(this.seen.keys().next().value);}
		if(stop){this.status=this.badges.stopClip()?'Клип остановлен.':'Сейчас нет запущенного клипа.';return;}
		this.lastCommand=this.now();void this.show(login,{kind:'command',clips:true,choice});
	}
	raid(data){
		if(!this.valid(data))return;
		const account=this.account();let login;
		try{login=normalizeLogin(data.raider?.login);}catch{return;}
		if(String(data.raider?.id)===account.id||login===account.login)return;
		const stamp=data.createdAt?Date.parse(data.createdAt):this.now();
		if(!Number.isFinite(stamp)||Math.abs(this.now()-stamp)>60000)return;
		const key='showcase:raid:'+account.id+':'+login;
		if(this.now()-this.store.meta(key,0)<120000)return;
		this.store.setMeta(key,this.now());
		const count=Number(data.viewers??data.raider?.viewers??0);
		void this.show(login,{kind:'raid',clips:this.config().autoRaid,viewers:Number.isSafeInteger(count)&&count>0?count:0});
	}
	async show(login,{kind,clips,viewers=0,test=false,choice={mode:'default'}}) {
		if(!this.store.canAutomate())return;
		if(this.pending>=5||(!test&&(!this.badges.config().enabled||!this.badges.rule(login).enabled)))return;
		const clipOnly=test||kind==='command';
		const epoch=this.epoch,account=this.account().id;
		const current=()=>epoch===this.epoch&&account===this.account().id&&(!test||this.badges.member(login,account));
		this.pending++;this.status='';
		try {
			const result=await this.call('showcase-profile',{login,account});
			if(!current())return;
			if(result?.status!=='ok'||!result.profile)throw Error(result?.detail||'Канал Twitch не найден.');
			let clip=null,backup=null;
			if(clips) {
				try {
					if(choice.mode!=='default')this.status='Получаем список клипов @'+login+'…';
					let candidates;
					if(choice.mode!=='default'){
						const rows=await this.catalog.load(login,account,choice.mode==='title'?{mode:'all'}:choice,current);if(!current())return;
						const matched=choice.mode==='title'?rows.filter(row=>titleKey(row.title)===titleKey(choice.title)):rows;
						candidates=clipList(choice.mode==='top'?(rows[choice.rank-1]?[rows[choice.rank-1]]:[]):matched,Infinity,this.config().blockedTitleWords);
					}else{
						candidates=await this.topClips(login,account,true);
						if(!current())return;
						const recent=this.recentWindow(login,account);
						if(candidates.every(clip=>recent.includes(clip.id))){
							try{
								const older=await this.topClips(login,account,false);
								if(!current())return;
								const ids=new Set(candidates.map(clip=>clip.id));
								candidates.push(...older.filter(clip=>!ids.has(clip.id)));
							}catch(error){
								if(!current())return;
								if(!candidates.length)throw error;
							}
						}
					}
					this.status='';this.noticeId=null;
					if(candidates.length){
						if(choice.mode==='top'||choice.mode==='title')clip=candidates[0];
						else{
							const recent=this.recentWindow(login,account);
							clip=this.randomClip(candidates,recent);
							const others=candidates.filter(item=>item.id!==clip.id);
							if(others.length)backup=this.randomClip(others,recent);
						}
					}else if(!test){
						const notice=await this.call('showcase-no-clips',{login,account,...(choice.mode==='top'?{rank:choice.rank,days:choice.days}:choice.mode==='title'?{title:choice.title}:{})});
						if(notice?.status!=='ok')this.status=notice?.detail||'Нет клипов. Для ответа в чат повторите вход через Twitch.';
					}
				}catch(error){if(test)throw error;if(current()){this.status=error.publicMessage||error.message;try{await this.call('showcase-clip-error',{login,account});}catch{}}}
			}
			if(!current())return;
			if(clipOnly&&!clip)return {ok:true,notice:this.status||'У стримера нет клипов для показа.'};
			await this.badges.showcase(login,{account,kind,viewers,test,clipOnly,profile:result.profile,game:String(result.profile.game||'').slice(0,140),clip,backup});
			return {ok:true,notice:clipOnly?'Тест клипа отправлен в OBS.':'Показ отправлен в OBS.'};
		}catch(error){if(current())this.status=error.publicMessage||error.message;if(test)throw error;}
		finally{this.pending--;}
	}
}
module.exports={Showcase,settings,DEFAULTS,clipList};
