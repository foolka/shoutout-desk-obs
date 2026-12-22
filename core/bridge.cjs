const {EventEmitter}=require('node:events');
const {raidText,streamRoute}=require('./raid-categories.cjs');
const {randomUUID,createHash}=require('node:crypto');
const ACTION_ID='2d917fc2-2ed3-44b1-a9fc-2d7f6b1a9a82';
function authHash(password,{salt,challenge}) {
  const secret=createHash('sha256').update(password+salt).digest('base64');
  return createHash('sha256').update(secret+challenge).digest('base64');
}
class Bridge extends EventEmitter {
  constructor(config,WebSocketImpl=WebSocket) { super();this.config=config;this.WebSocketImpl=WebSocketImpl;this.pending=new Map();this.results=new Map();this.closed=false; }
  connect() {
    if(this.closed) return;
    this.lastError='';
    const ws=this.ws=new this.WebSocketImpl(this.config.url);
    const helloTimer=setTimeout(()=>ws.close(),12000);
    ws.addEventListener('message',async e=>{
      let msg;try{msg=JSON.parse(String(e.data));}catch{return;}
      if(this.closed||this.ws!==ws)return;
      if(msg.request==='Hello') {
        clearTimeout(helloTimer);
        try {
          if(msg.authentication) await this.request('Authenticate',{authentication:authHash(this.config.password||'',msg.authentication)});
          const actions=await this.request('GetActions');
          if(!actions.actions?.some(a=>a.id===ACTION_ID && a.enabled)) throw Error('Нажмите «Настроить Streamer.bot»: связка не установлена.');
          await this.request('Subscribe',{events:{Twitch:['ChatMessage','StreamOnline','StreamOffline','ShoutoutCreated','Raid'],General:['Custom']}});
          if(!this.closed&&this.ws===ws)this.emit('ready');
        } catch(error) {this.lastError=error.message;this.emit('status',error.message);ws.close();}
      }
      if(msg.id && this.pending.has(msg.id)) {
        const task=this.pending.get(msg.id);this.pending.delete(msg.id);clearTimeout(task.timer);
        msg.status==='error'?task.reject(Error(msg.error||'Streamer.bot отклонил запрос')):task.resolve(msg);
      }
      const data=msg.data;
      if(data?.app==='ShoutoutDesk' && data.version===1 && this.results.has(data.requestId)) {
        const task=this.results.get(data.requestId);this.results.delete(data.requestId);clearTimeout(task.timer);task.resolve(data);
      }
      if(msg.event?.source==='Twitch') this.emit('event',msg.event.type,data||{});
    });
    ws.addEventListener('error',()=>this.emit('status',this.lastError || 'Ожидание Streamer.bot'));
    ws.addEventListener('close',()=>{
      clearTimeout(helloTimer);
      for(const map of [this.pending,this.results]) {for(const task of map.values()){clearTimeout(task.timer);task.reject(Error('Связь потеряна'));}map.clear();}
      this.emit('offline',this.lastError);
      if(!this.closed) this.reconnect=setTimeout(()=>this.connect(),5000);
    });
  }
  request(request,fields={}) {
    return new Promise((resolve,reject)=>{
      if(this.ws?.readyState!==1) return reject(Error('Streamer.bot не подключён'));
      const id=randomUUID();const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('Нет ответа Streamer.bot'));},12000);
      this.pending.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({request,id,...fields}));
    });
  }
  // Use the same category matching and message rules for both connection types.
  async raidCall(op,args){
    const {account,login}=args,ws=this.ws;
    const get=async route=>{
      if(this.closed||this.ws!==ws||args.canSend&&!args.canSend())throw Error('Связь потеряна');
      const reply=await this.call('raid-read',{account,route});
      if(reply.status!=='ok')throw Error('Обновите связку Streamer.bot.');
      return reply;
    };
    if(op==='raid-streams')return get(streamRoute(args.names));
    if(!/^[a-z0-9_]{1,25}$/.test(login))return {status:'cancelled'};
    const raiderId=(await get('users?login='+login)).data?.[0]?.id;
    if(!/^[1-9]\d*$/.test(raiderId)||raiderId===account)return {status:'cancelled'};
    const message=await raidText(get,{...args,raiderId});
    if(!message||this.closed||this.ws!==ws||!args.canSend())return {status:'cancelled'};
    return this.call('raid-post',{account,login,message});
  }
  call(op,args={}) {
    if(op==='raid-streams'||op==='raid-chat')return this.raidCall(op,args);
    if(op==='send'&&args.canSend&&!args.canSend())return Promise.resolve({status:'cancelled',detail:'Шотаут уже сделан в канале или очередь отменена'});
    return new Promise((resolve,reject)=>{
      const requestId=randomUUID();
      const timer=setTimeout(()=>{this.results.delete(requestId);reject(Error('Нет ответа от связки'));},25000);
      this.results.set(requestId,{resolve,reject,timer});
      this.request('DoAction',{action:{id:ACTION_ID},args:{sd_op:op,sd_request:requestId,sd_key:this.config.secret,sd_operation:args.operationId||'',sd_login:args.login||'',sd_account:args.account||'',sd_recent:args.recent===true,
        sd_route:args.route||'',sd_message:args.message||'',sd_limit:args.limit??10,sd_after:args.after||'',sd_start:args.start??0,sd_end:args.end??0,sd_rank:args.rank??0,sd_days:args.days??0,sd_title:args.title||''}}).catch(error=>{
        clearTimeout(timer);this.results.delete(requestId);reject(error);
      });
    });
  }
  reset(reason='') {this.lastError=reason;this.ws?.close();}
  close() {this.closed=true;clearTimeout(this.reconnect);this.ws?.close();}
}
module.exports={Bridge,authHash,ACTION_ID};
