const {sampleCategories}=require('./raid-categories.cjs');
const CHAT_SETTLE_MS=10000;
function chatUser(data) {
  const user=data.user || data.message?.user || {};
  return {
    login:user.login || user.userLogin || data.userLogin || data.message?.username || data.message?.userName || '',
    id:String(user.id || user.userId || data.userId || data.message?.userId || ''),
    channel:String(data.broadcaster?.id || data.broadcaster?.userId || data.broadcasterUserId || data.message?.channelId || ''),
    source:String(data.sharedChatSource?.id || ''),
    shared:!!(data.isFromSharedChatGuest || data.isSharedChat || data.isSharedChatMessage || data.message?.isSharedChat || data.sharedChat?.isSharedChat),
    synthetic:!!(data.isTest || data.meta?.isTest || data.meta?.internal || data.message?.isTest),
  };
}
class Engine {
  constructor(store,bridge,onChange=()=>{},onShoutout=()=>{}) {
    this.store=store;this.bridge=bridge;this.onChange=onChange;this.onShoutout=onShoutout;
    const last=store.lastAccount();this.account=last.id;this.channel=last.channel;
    this.live=false;this.ready=false;this.busy=false;this.stopped=false;this.connectionEpoch=0;this.streamId=store.meta('queueStreamId:'+last.id,'');
  }
  async connect() {
    const epoch=++this.connectionEpoch;
    this.ready=false;this.live=false;
    const state=await this.bridge.call('status');
    if(this.stopped||epoch!==this.connectionEpoch)return;
    if (state.status!=='ok' || !state.account) throw Error(state.detail || 'Не удалось подтвердить подключение Twitch.');
    if (this.account && this.account!==state.account) this.store.cancelQueue('Аккаунт Twitch изменён');
    this.account=state.account;this.channel=state.channel;this.live=state.live;
    if(!state.live||(this.streamId&&state.streamId&&this.streamId!==state.streamId))this.store.cancelQueue('Трансляция завершена или начат новый эфир');
    this.streamId=state.streamId||'';
    if(state.streamId)this.store.setMeta('queueStreamId:'+this.account,state.streamId);
    this.store.rememberAccount(this.account,this.channel);
    for (const row of this.store.unresolved(this.account)) {
      const result=await this.bridge.call('probe',{operationId:row.id});
      if(this.stopped||epoch!==this.connectionEpoch)return;
      this.apply(row,result);
    }
    this.ready=true; this.onChange();
    void sampleCategories(this).catch(()=>{}); // History is optional, never block auto-shoutouts.
  }
  disconnect() { this.connectionEpoch++;this.ready=false;this.live=false;this.onChange(); }
  stop(){this.connectionEpoch++;this.stopped=true;this.ready=false;this.live=false;}
  async refresh() {
    const epoch=this.connectionEpoch;
    const state=await this.bridge.call('status');
    if(this.stopped||epoch!==this.connectionEpoch)return;
    if(state.status!=='ok') throw Error(state.detail || 'Twitch недоступен');
    if(state.account!==this.account) { this.store.cancelQueue('Аккаунт изменён'); await this.connect(); return; }
    this.live=state.live;
    if(this.streamId&&state.streamId&&this.streamId!==state.streamId)this.store.cancelQueue('Начат новый эфир');
    this.streamId=state.streamId||this.streamId;
    if(state.streamId)this.store.setMeta('queueStreamId:'+this.account,state.streamId);
    if (!this.live) this.store.cancelQueue('Трансляция завершена');
    else void sampleCategories(this).catch(()=>{});
    this.onChange();
  }
  message(data) {
    if(!this.ready || !this.live || !this.store.prefs().enabled) return;
    const user=chatUser(data);
    if(!user.login || user.shared || user.synthetic || (user.source && user.source!==this.account) || (user.channel && user.channel!==this.account) || user.id===this.account) return;
    try { if(this.store.enqueue(this.account,user.login)) this.onChange(); } catch { /* Invalid chat usernames are ignored. */ }
  }
  raid(data){
    if(this.stopped||!this.ready||!this.live)return;
    const prefs=this.store.prefs(),event=chatUser(data);
    const chat=prefs.raidChat||prefs.raidCategories;
    if(!prefs.enabled||(!prefs.raidShoutouts&&!chat)||event.synthetic||event.shared||(event.source&&event.source!==this.account)||(event.channel&&event.channel!==this.account))return;
    const raider=data.raider;
    if(typeof raider?.login!=='string'||!raider.login||String(raider.id||'')===this.account||raider.login.toLowerCase()===this.channel.toLowerCase())return;
    if(data.createdAt){
      const stamp=Date.parse(data.createdAt);
      if(!Number.isFinite(stamp)||stamp<this.store.now()-60000||stamp>this.store.now()+60000)return;
    }
    if(prefs.raidShoutouts){
      try{if(this.store.enqueue(this.account,raider.login,'raid'))this.onChange();}catch{ /* Ignore malformed raids. */ }
    }
    if(chat&&/^[a-z0-9_]{1,25}$/i.test(raider.login))void this.raidNotice(raider,prefs,Date.parse(data.createdAt)||this.store.now());
  }
  // A chat notice belongs to the raid, never to a queued shoutout or its retries.
  async raidNotice(raider,{raidCategories:detailed,raidFollowers:followers},raidAt){
    const account=this.account,login=raider.login.toLowerCase(),at=this.store.now();
    const key='shared:raid-chat:'+account+':'+login;
    const canSend=()=>{
      if(this.stopped||!this.ready||!this.live||this.account!==account||this.store.now()-at>60000||!this.store.canAutomate())return false;
      const prefs=this.store.prefs();
      return prefs.enabled&&(detailed?prefs.raidCategories:prefs.raidChat)&&prefs.raidFollowers===followers;
    };
    try{
      const last=this.store.meta(key);
      if(!canSend()||(last!==null&&at-last<120000))return;
      this.store.setMeta(key,at);
      const raiderId=String(raider.id||'');
      const sample=detailed?this.store.meta('shared:raid-streams:'+account,[]).find(row=>row.user===raiderId):null;
      const result=await this.bridge.call('raid-chat',{account,login,raiderId,canSend,detailed,followers,at:raidAt,sample});
      if(result?.status!=='failed')return;
    }catch{
      // Never retry a chat POST after a lost response.
    }
    if(!this.stopped&&this.live&&this.account===account)this.bridge.emit?.('status','Не удалось отправить сообщение о рейде. Проверьте подключение к чату.');
  }
  shoutout(data){
    if(this.stopped||data.isTest||data.meta?.isTest||data.isFromSharedChatGuest)return;
    const account=String(data.broadcaster?.id||'');
    if(!account||account!==this.account)return;
    const stamp=Date.parse(data.startedAt||data.createdAt||'');
    try{if(this.store.observeShoutout(account,data.user?.login,stamp))this.onChange();this.announce({account,login:data.user?.login,stamp});}catch{ /* Ignore malformed event identities. */ }
  }
  announce(data){try{this.onShoutout(data);}catch{ /* Visuals do not control shoutout delivery. */ }}
  apply(row,result) {
    if(result.status==='sent') {const stamp=Number(result.sentAt)||this.store.now();this.store.finish(row.id,'sent','',stamp);this.announce({account:row.account,login:row.login,stamp,profile:result.profile,trigger:row.trigger});}
    else if(result.status==='deferred') this.store.defer(row.id,result.detail);
    else if(result.status==='offline') { this.store.finish(row.id,'cancelled','Канал не в эфире'); this.live=false;this.store.cancelQueue('Канал не в эфире'); }
    else if(result.status==='cancelled'&&this.store.raidAhead(row)&&this.store.canSend(row.id)) this.store.deferForRaid(row.id);
    else if(['cancelled','rate_limited'].includes(result.status)&&this.store.waitForTarget(row)) { /* A delayed event revealed an earlier Twitch cooldown. */ }
    else if(result.status==='cancelled'||(result.status==='rate_limited'&&!this.store.canSend(row.id))) this.store.finish(row.id,'cancelled',result.detail||'Шотаут уже сделан в канале или очередь отменена');
    else if(result.status==='rate_limited') this.store.retry(row.id,125000,'Лимит Twitch: повтор через 2 минуты');
    else if(result.status==='failed') this.store.finish(row.id,'failed',result.detail || 'Twitch отклонил шотаут');
    else this.store.finish(row.id,'uncertain','Нет подтверждения. Повтор заблокирован на время таймаута.');
  }
  async tick() {
    if(this.busy || !this.ready || !this.live || !this.store.prefs().enabled) return;
    const row=this.store.take(this.account,CHAT_SETTLE_MS); if(!row) return;
    this.busy=true;this.onChange();
    try {
      const canSend=()=>!this.stopped&&this.ready&&this.live&&this.account===row.account&&this.store.canSend(row.id)&&!this.store.raidAhead(row);
      const result=await this.bridge.call('send',{operationId:row.id,login:row.login,account:this.account,canSend});
      if(this.stopped)return;
      this.apply(row,result);
    } catch {
      // Leave 'sending' durable: reconnect probes the bridge ledger without re-sending.
      if(!this.stopped){this.ready=false;this.bridge.reset?.();}
    } finally { this.busy=false;if(!this.stopped)this.onChange(); }
  }
}
module.exports={Engine,chatUser,CHAT_SETTLE_MS};
