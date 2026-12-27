const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {randomBytes,randomUUID,timingSafeEqual,createHash}=require('node:crypto');
const {normalizeLogin}=require('../store.cjs');
const {revision,editShared}=require('../shared-profile.cjs');
const {DEFAULT_STYLE,DEFAULT_PERSON,EFFECTS,FONTS,DESIGNS,PALETTES,PALETTE_FIELDS,style,person}=require('./config.cjs');
const WIDTH=560,HEIGHT=560,CLIP_WIDTH=1280,CLIP_HEIGHT=720;
const PURIFY=require.resolve('dompurify/dist/purify.js');
const {ClipRelay}=require('../clip-relay.cjs');
const RELAY_REASONS=new Set(['startup_timeout','network','aborted','decode','unsupported','player']);
const PLAYER_REASONS=new Set([...RELAY_REASONS,'stalled','dimensions','portrait','codec','autoplay','source_error']);
const LOAD_BUDGET=42000;
const same=(a,b)=>typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
function avatar(url){try{const u=new URL(url);return u.protocol==='https:'&&u.hostname==='static-cdn.jtvnw.net'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
class Badges {
  constructor({store,account,profile=async()=>null,port=18771,now=Date.now,onChange=()=>{},clipFetch=fetch}){
    Object.assign(this,{store,account,profile,port,now,onChange});
    this.clipFetch=clipFetch;
    this.adminToken=randomBytes(32).toString('hex');
    this.overlayToken=store.meta('badges:overlayToken','');
    if(!/^[a-f0-9]{64}$/.test(this.overlayToken)){this.overlayToken=randomBytes(32).toString('hex');store.setMeta('badges:overlayToken',this.overlayToken);}
    this.cache=new Map();this.queue=[];this.current=null;this.pending=Promise.resolve();this.closed=false;
    this.clients=new Map();this.clipQueue=[];this.clipCurrent=null;
    const hash=createHash('sha256');
    for(const file of ['overlay.html','overlay.js','scene.css','render.js','custom-render.js','custom-template.js','badge.css','stamp-ink.png'])hash.update(fs.readFileSync(path.join(__dirname,'web',file)));
    hash.update(fs.readFileSync(PURIFY));
    this.build=hash.digest('hex');
  }
  config(account=this.account()){
    const value=this.store.meta('badges:config:'+account,{});
    return {enabled:value.enabled!==false,style:style(value.style),people:Object.assign(Object.create(null),value.people||{})};
  }
  member(login,account=this.account()){return !!this.store.db.prepare('SELECT 1 FROM channel_people WHERE account=? AND login=? AND active=1').get(account,login);}
  rule(login,account=this.account()){const config=this.config(account),saved=config.people[login];return {...DEFAULT_PERSON,...saved,style:saved?.style?style(saved.style):config.style};}
  save(body){
    if(String(body.account)!==this.account())throw Error('Канал изменился. Откройте настройки заново.');
    editShared(this.store,'badges:config:'+this.account(),body.baseRevision,()=>{
    const config=this.config();
    if(body.login){const login=normalizeLogin(body.login);if(!this.member(login))throw Error('Стример больше не в списке.');config.people[login]=person(body.person,config.people[login]?.style||config.style);}
    else {if(typeof body.enabled!=='boolean')throw Error('Некорректный переключатель.');config.enabled=body.enabled;config.style=style(body.style,config.style);}
    this.store.setMeta('badges:config:'+this.account(),config);
    });this.onChange();return this.view();
  }
  health(channel='badge'){
    for(const [id,client] of this.clients)if(this.now()-client.seen>=12000)this.clients.delete(id);
    const clients=[...this.clients.values()].filter(client=>client.channel===channel);
    return {clients:clients.filter(c=>c.build===this.build).length,obsClients:clients.filter(c=>c.obs&&c.build===this.build).length,outdated:clients.some(c=>c.obs&&c.build!==this.build)};
  }
  observe(client,build,userAgent,channel='badge'){
    this.health();
    if(!/^[a-f0-9-]{36}$/.test(client||'')||typeof build!=='string'||build.length!==64)return;
    if(this.clients.size>=32&&!this.clients.has(client))return;
    this.clients.set(client,{seen:this.now(),build,channel,obs:/obs-browser|OBS(?:Studio)?\//i.test(userAgent||'')});
  }
  info(){return {ready:!!this.server?.listening,error:this.error||'',width:WIDTH,height:HEIGHT,url:this.server?.listening?this.origin+'/overlay/'+this.overlayToken:'',...this.health(),queued:this.queue.length,clips:this.clipInfo()};}
  clipInfo(){return {ready:!!this.server?.listening,error:this.error||'',width:CLIP_WIDTH,height:CLIP_HEIGHT,url:this.server?.listening?this.origin+'/clips/'+this.overlayToken:'',...this.health('clip'),queued:this.clipQueue.length};}
  playing(channel='badge'){return this.health(channel).obsClients>0&&(channel==='clip'?this.clipCurrent:this.current)?.endsAt>this.now();}
  editor(login=''){if(!this.server?.listening)throw Error(this.error||'Источник ещё запускается.');return this.origin+'/editor#'+new URLSearchParams({key:this.adminToken,login}).toString();}
	// Addition time belongs to the channel list, not the editable badge style.
	view(){
		const account=this.account();
		return {
			...this.info(),account,revision:revision(this.store,'badges:config:'+account),
			config:this.config(account),showcase:this.showcaseController?.view(),
			people:this.store.people(account).map(p=>({login:p.login,...this.rule(p.login,account),addedAt:p.added_at})),
			effects:EFFECTS,exitEffects:EFFECTS,fonts:FONTS,designs:DESIGNS,
			paletteDefaults:PALETTES,paletteFields:PALETTE_FIELDS,defaults:DEFAULT_STYLE,
		};
	}
  async identity(login){
    const key=this.account()+':'+login,cached=this.cache.get(key);
    if(cached&&cached.until>this.now())return cached.value;
    let timer,value;
    try{value=await Promise.race([this.profile(login),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500);timer.unref?.();})]);}catch{}finally{clearTimeout(timer);}
    const result={login,name:String(value?.displayName||login).slice(0,40),avatar:avatar(value?.avatarUrl)};
    this.cache.set(key,{until:this.now()+(result.avatar?6*3600000:60000),value:result});return result;
  }
  confirm({account,login,stamp=this.now(),profile,trigger}){
	if(!this.store.canAutomate())return;
    if(this.closed||account!==this.account()||!Number.isFinite(stamp)||stamp<this.now()-60000||stamp>this.now()+5000)return;
    try{login=normalizeLogin(login);if(!this.member(login,account)||!this.config(account).enabled||!this.rule(login,account).enabled)return;
      const raid=this.store.meta('showcase:raid:'+account+':'+login,0);
      if(raid&&stamp-raid<(trigger==='raid'?7200000:120000))return;
      const key='badges:last:'+account+':'+login,last=this.store.meta(key,0);
      if(stamp<=last+30000)return;
      this.store.setMeta(key,stamp);
      if(profile)this.cache.set(account+':'+login,{until:this.now()+6*3600000,value:{login,name:String(profile.displayName||login).slice(0,40),avatar:avatar(profile.avatarUrl)}});
      this.pending=this.pending.then(()=>this.enqueue(login,false,account)).catch(()=>{});
    }catch{ /* A visual failure must never change the shoutout queue. */ }
  }
  async test(login,account=this.account()){
	if(!this.store.canAutomate())throw Error(this.store.runtime.status()+' Запустите тест в активной версии.');
    login=normalizeLogin(login);if(account!==this.account()||!this.member(login))throw Error('Выберите стримера из списка.');
    this.frame();
    if(this.queue.filter(x=>x.test).length>=5)throw Error('Дождитесь завершения тестовых плашек.');
    await this.enqueue(login,true,account);return {ok:true};
  }
  async enqueue(login,test,account){
    const identity=await this.identity(login);
    if(this.closed||account!==this.account()||!this.member(login,account))return;
    const config=this.config(account),rule=this.rule(login,account);
    if(!test&&(!config.enabled||!rule.enabled))return;
    const theme=rule.custom?rule.style:config.style;let game='';
    if(!test&&(theme.design==='mint'||(theme.design==='custom'&&theme.customHtml.includes('{{game}}')))){
      try{game=await this.showcaseController?.game(login,account)||'';}catch{}
      if(this.closed||account!==this.account()||!this.member(login,account))return;
    }
    this.frame();
    if(this.queue.length>=30)return;
    this.queue.push({...identity,account,test,game,description:rule.description,style:theme,id:randomUUID(),queuedAt:this.now()});this.frame();
  }
  async showcase(login,data){
    if(this.closed||data.account!==this.account())return;
    const rule=this.rule(login,data.account),config=this.config(data.account);
    if((!data.test&&(!config.enabled||!rule.enabled))||(!data.clipOnly&&this.queue.length>=30)||(data.clip&&this.clipQueue.length>=30))return;
    const profile=data.profile||{};
    const event={login,name:String(profile.displayName||login).slice(0,40),avatar:avatar(profile.avatarUrl),...data,profile:undefined,description:rule.description,style:rule.custom?rule.style:config.style,queuedAt:this.now()};
    if(!data.clipOnly)this.queue.push({...event,clip:null,backup:null,id:randomUUID()});
    if(data.clip)this.clipQueue.push({...event,clipOnly:true,id:randomUUID()});
    this.frame();this.frame('clip');
  }
  get clipCurrent(){return this.activeClip;}
  // One lifetime for the URL, probe and all reads, including stop, skip and account changes.
  set clipCurrent(next){
    if(this.activeClip===next)return;
    if(this.activeClip)this.showcaseController?.mediaJobs?.delete(this.activeClip.id);
    this.mediaAbort?.abort();
    this.mediaAbort=next?new AbortController():null;
    this.relay=null;this.directUrl=null;
    this.activeClip=next;
  }
  cancelShowcase(){this.queue=this.queue.filter(item=>!item.kind);if(this.current?.kind)this.current=null;this.clipQueue=[];this.clipCurrent=null;}
  // Skip only the active clip; badges and later queued clips are left untouched.
  stopClip(){const active=!!this.clipCurrent;this.clipCurrent=null;return active;}
  // Only an explicit playing acknowledgment may send a chat notification.
  deliveredClip(event,client){
    const current=this.clipCurrent,viewer=this.clients.get(client);
    if(!current||current.id!==event?.id||current.notified||!current.clip||!this.allowed(current)||this.now()-current.startsAt>20000)return;
    if(current.clipOwner!==client||!viewer?.obs||viewer.channel!=='clip'||viewer.build!==this.build)return;
    current.notified=true;
    void this.showcaseController?.clipDispatched(current);
  }
  // The source URL alone cannot acknowledge another browser's playback.
  clipClient(client,build,id){
    const current=this.clipCurrent,viewer=this.clients.get(client);
    return build===this.build&&viewer?.build===this.build&&viewer.channel==='clip'&&current?.clipOwner===client&&current.id===id&&this.allowed(current)?current:null;
  }
  // A new attempt has a new ID so stale callbacks cannot stop or confirm it.
  playback(current,status,reason='player',started=false){
    if(current!==this.clipCurrent)return;
    if(status==='playing'){
      if(!current.started){current.started=true;current.endsAt=this.now()+current.clip.duration*1000+1000;this.deliveredClip(current,current.clipOwner);}
    }else{
      const owner=this.clients.get(current.clipOwner);
      const controller=this.showcaseController;
      if(owner?.obs&&controller&&status==='error'){
        reason=current.mediaError||reason;
        const now=this.now(),deadline=current.deadline||current.loadDeadline;
        // A separate playback ID makes a late direct callback harmless. Keep the same quality and budget.
        if(!started&&!current.started&&deadline-now>=3000&&current.delivery?.transport==='direct'&&
          current.delivery.probe==='ok'&&this.directUrl&&RELAY_REASONS.has(reason)){
          const value=this.directUrl;
          controller.trace(current,'fallback',reason);
          this.clipCurrent={...current,id:randomUUID(),startsAt:now,requested:false,
            delivery:{...current.delivery,transport:'local'},loadDeadline:Math.min(deadline,now+14000)};
          this.relay=new ClipRelay(value,this.mediaAbort.signal,this.clipFetch);
          return;
        }
        if(reason==='unsupported'&&current.delivery?.transport==='direct'&&current.delivery.probe!=='ok'){
          reason=current.delivery.probe;current.http=current.delivery.probeHttp;
        }
        const next=!started&&deadline-now>=3000&&controller.recovery(current,reason);
        if(next){
          controller.trace(current,next.clip.id===current.clip.id?'retry':'replacement',reason,current.http||0);
          this.clipCurrent={
            ...current,...next,id:randomUUID(),tries:(current.tries||1)+1,startsAt:now,
            requested:false,quality:0,nextQuality:0,http:0,mediaError:null,delivery:undefined,
            loadDeadline:Math.min(deadline,now+20000),endsAt:now+next.clip.duration*1000+3950
          };
          return;
        }
        void controller.clipFailed(current,reason);
      }else if(owner?.obs&&current.started&&status==='ended')controller?.trace(current,'ended');
      this.clipCurrent=null;
    }
  }
  allowed(item){return item.account===this.account()&&(item.kind||this.member(item.login,item.account))&&(item.test||(this.config().enabled&&this.rule(item.login).enabled))&&(!item.clip||!this.showcaseController||this.showcaseController.clipAllowed(item.clip));}
  frame(channel='badge',client=''){
    const now=this.now();
    const queue=channel==='clip'?'clipQueue':'queue',current=channel==='clip'?'clipCurrent':'current';
    this[queue]=this[queue].filter(item=>now-item.queuedAt<=120000&&this.allowed(item));
    if(this[current]){
      const expired=now>=(channel==='clip'&&!this[current].started?this[current].loadDeadline:this[current].endsAt);
      if(!this.allowed(this[current]))this[current]=null;
      else if(expired){
        if(channel==='clip'&&!this[current].started&&this.clients.get(this[current].clipOwner)?.obs)void this.showcaseController?.clipFailed(this[current],this[current].mediaError||'startup_timeout');
        this[current]=null;
      }
    }
    const health=this.health(channel),viewer=this.clients.get(client);
    // Clip playback starts only on a live poll, never from a remembered heartbeat.
    const canStart=channel!=='clip'||(viewer?.channel==='clip'&&viewer.build===this.build&&(viewer.obs||!health.obsClients));
    if(!this[current]&&health.clients>0&&canStart){
      let next;while((next=this[queue].shift())){if(!this.allowed(next)||now-next.queuedAt>120000)continue;
        const owner=channel==='clip'?client:[...this.clients.entries()].filter(([,c])=>c.channel===channel&&c.build===this.build).sort((a,b)=>Number(b[1].obs)-Number(a[1].obs))[0]?.[0];
        const duration=next.clip?next.clip.duration+3:next.style.duration;
        this[current]={...next,style:{...next.style,duration},clipOwner:owner,startsAt:now,loadDeadline:now+20000,deadline:now+LOAD_BUDGET,endsAt:now+duration*1000+950};break;}
    }
    return {now,event:this[current],build:this.build,layout:this.showcaseController?.config()};
  }
  async start(){
    this.server=http.createServer((req,res)=>void this.handle(req,res).catch(()=>{if(!res.headersSent)this.json(res,500,{error:'Ошибка источника.'});else res.destroy();}));
    this.server.requestTimeout=5000;this.server.headersTimeout=5000;this.server.maxConnections=32;
    try{await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(this.port,'127.0.0.1',resolve);});}
    catch{this.error='Не удалось запустить бейджики: порт '+this.port+' занят или недоступен. Закройте вторую копию приложения.';throw Error(this.error);}
    this.server.on('error',()=>{this.error='Ошибка локального источника бейджиков.';});
    this.origin='http://127.0.0.1:'+this.server.address().port;
    this.timer=setInterval(()=>{this.frame();this.frame('clip');},200);this.timer.unref();return this.info();
  }
  json(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));}
  async body(req){let size=0;const chunks=[];for await(const part of req){size+=part.length;if(size>524288)throw Error('Запрос слишком большой.');chunks.push(part);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
  async handle(req,res){
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://static-cdn.jtvnw.net; connect-src 'self' https://static-cdn.jtvnw.net; media-src 'self' https://*.twitchcdn.net https://d1ndex63qxojbr.cloudfront.net https://d2nvs31859zcd8.cloudfront.net https://d1mhjrowxxagfy.cloudfront.net https://clips-media-assets2.twitch.tv; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
    if(req.headers.host!==this.origin?.slice(7))return this.json(res,403,{error:'Неверный адрес.'});
    const url=new URL(req.url,this.origin),route=url.pathname;
    if(req.headers.origin&&req.headers.origin!==this.origin)return this.json(res,403,{error:'Чужой источник запроса.'});
    if((route==='/api/view/'+this.overlayToken||route==='/api/clips/'+this.overlayToken)&&req.method==='GET'){
      const channel=route.startsWith('/api/clips/')?'clip':'badge';
      this.observe(url.searchParams.get('client'),url.searchParams.get('build'),req.headers['user-agent'],channel);
      const client=url.searchParams.get('client');
      if(url.searchParams.get('build')!==this.build)return this.json(res,200,{now:this.now(),event:null,build:this.build});
      const frame=this.frame(channel,client);
      if(frame.event)frame.event={...frame.event,clip:frame.event.clipOwner===client?frame.event.clip:null,backup:undefined,clipOwner:undefined,notified:undefined};
      return this.json(res,200,frame);
    }
    if(route==='/api/clip-stream/'+this.overlayToken&&req.method==='GET'){
      const current=this.clipClient(url.searchParams.get('client'),url.searchParams.get('build'),url.searchParams.get('id'));
      if(!current?.requested||!this.relay||current.delivery?.transport!=='local')return this.json(res,409,{error:'Показ отменён.'});
      return this.relay.serve(req,res,current);
    }
    if(route==='/api/clip-media/'+this.overlayToken&&req.method==='GET'){
      const current=this.clipClient(url.searchParams.get('client'),url.searchParams.get('build'),url.searchParams.get('id'));
      if(!current)return this.json(res,409,{error:'Показ отменён.'});
      try{
        current.requested=true;
        if(this.relay){
          const params=new URLSearchParams({client:current.clipOwner,build:this.build,id:current.id});
          return this.json(res,200,{url:'/api/clip-stream/'+this.overlayToken+'?'+params,quality:current.quality});
        }
        const media=await this.showcaseController.media(current,this.mediaAbort.signal);
        if(this.clipCurrent!==current||!this.allowed(current))return this.json(res,409,{error:'Показ отменён.'});
        current.quality=media.quality||0;current.nextQuality=media.nextQuality||0;
        if(media.cdn){
          current.delivery={cdn:media.cdn,transport:'direct',probe:media.probe,probeHttp:media.probeHttp};
          if(media.probeHttp===429){
            current.mediaError='cdn_http';current.http=429;
            return this.json(res,429,{error:'Лимит запросов Twitch.'});
          }
          this.directUrl=media.url;
        }
        return this.json(res,200,media);
      }catch(error){
        if(this.clipCurrent!==current)return this.json(res,409,{error:'Показ отменён.'});
        current.mediaError=error.reason||'metadata_network';current.http=error.http||0;
        return this.json(res,502,{error:'Видео Twitch недоступно.'});
      }
    }
    if(route==='/api/clip-playback/'+this.overlayToken&&req.method==='POST'){
      if(!req.headers['content-type']?.startsWith('application/json'))return this.json(res,415,{error:'JSON required'});
      const body=await this.body(req),current=this.clipClient(body.client,body.build,body.id);
      if(!current||!['playing','ended','error'].includes(body.status))return this.json(res,409,{error:'Показ отменён.'});
      this.playback(current,body.status,PLAYER_REASONS.has(body.reason)?body.reason:'player',body.started===true);
      return this.json(res,200,{ok:true});
    }
    if(route.startsWith('/api/')){
      if(!same(req.headers.authorization,'Bearer '+this.adminToken))return this.json(res,401,{error:'Откройте «Бейджики» из приложения.'});
      try{
        if(route==='/api/config'&&req.method==='GET')return this.json(res,200,this.view());
        if(route==='/api/showcase'&&req.method==='GET')return this.json(res,200,this.showcaseController?.view()||{});
        if(route==='/api/showcase'&&req.method==='POST')return this.json(res,200,this.showcaseController.save(await this.body(req)));
        if(route==='/api/stop-clip'&&req.method==='POST'){const body=await this.body(req);if(body.account!==this.account())throw Error('Канал изменился.');this.showcaseController?.reset();return this.json(res,200,{ok:true});}
        if(route==='/api/profile'&&req.method==='GET'){const login=normalizeLogin(url.searchParams.get('login'));if(!this.member(login))throw Error('Стример не найден.');return this.json(res,200,await this.identity(login));}
        if(route==='/api/config'&&req.method==='POST')return this.json(res,200,this.save(await this.body(req)));
        if(route==='/api/test'&&req.method==='POST'){const body=await this.body(req);if(typeof body.account!=='string')throw Error('Канал не указан.');return this.json(res,200,await this.test(body.login,body.account));}
        if(route==='/api/test-clip'&&req.method==='POST'){const body=await this.body(req);if(typeof body.account!=='string')throw Error('Канал не указан.');return this.json(res,200,await this.showcaseController.test(body.login,body.account));}
      }catch(error){return this.json(res,400,{error:error.message});}
      return this.json(res,404,{error:'Не найдено.'});
    }
    if(route==='/purify.js'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return res.end(fs.readFileSync(PURIFY));}
    const files={'/editor-guard.js':'editor-guard.js','/editor-guard.css':'editor-guard.css','/scene.css':'scene.css','/scene-editor.js':'scene-editor.js','/editor':'editor.html','/editor.js':'editor.js','/editor.css':'editor.css','/custom-editor.css':'custom-editor.css','/custom-render.js':'custom-render.js','/custom-template.js':'custom-template.js','/render.js':'render.js','/badge.css':'badge.css','/stamp-ink.png':'stamp-ink.png','/overlay.js':'overlay.js','/icons.js':'icons.js'};
    if(route==='/overlay/'+this.overlayToken)files[route]='overlay.html';
    if(route==='/clips/'+this.overlayToken)files[route]='overlay.html';
    if(!files[route]||req.method!=='GET')return this.json(res,404,{error:'Не найдено.'});
    const file=files[route],type=file.endsWith('.png')?'image/png':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript';
    res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});
    const bytes=fs.readFileSync(path.join(__dirname,'web',file));
    res.end(file==='overlay.html'?bytes.toString('utf8').replace('SHOUTOUT_BADGE_BUILD',this.build):bytes);
  }
  close(){this.closed=true;clearInterval(this.timer);this.queue=[];this.current=null;this.clipQueue=[];this.clipCurrent=null;this.clients.clear();this.server?.closeAllConnections();this.server?.close();}
}
module.exports={Badges,WIDTH,HEIGHT,CLIP_WIDTH,CLIP_HEIGHT};
