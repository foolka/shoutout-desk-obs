const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const {preferenceKey,SharedRuntime}=require('./shared-profile.cjs');

function normalizeLogin(input) {
  let name = String(input || '').trim();
  if (/^https?:\/\//i.test(name)) {
    const url = new URL(name);
    if (!['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'].includes(url.hostname.toLowerCase())) throw Error('Нужен ник или ссылка Twitch.');
    name = url.pathname.replace(/^\//, '').replace(/\/$/, '');
  }
  name = name.replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{1,25}$/.test(name)) throw Error('Ник: до 25 латинских букв, цифр или знаков _.');
  return name;
}

class Store {
  constructor(file, now = Date.now, {resumeQueue=false,scope=''} = {}) {
    this.now = now;
	this.scope=scope;
    this.db = new DatabaseSync(file);
    if(this.db.prepare('PRAGMA user_version').get().user_version>3){this.db.close();throw Error('База создана более новой версией плагина. Обновите плагин или восстановите соответствующую резервную копию.');}
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS people(login TEXT PRIMARY KEY, added_at INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, account TEXT NOT NULL, login TEXT NOT NULL,
        created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, status TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '', retry_at INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS attempts_person ON attempts(account,login,created_at);
      CREATE INDEX IF NOT EXISTS attempts_state ON attempts(status);
      CREATE TABLE IF NOT EXISTS channel_people(account TEXT NOT NULL,login TEXT NOT NULL,added_at INTEGER NOT NULL,active INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(account,login));
      CREATE TABLE IF NOT EXISTS observed_shoutouts(account TEXT NOT NULL,login TEXT NOT NULL,stamp INTEGER NOT NULL,PRIMARY KEY(account,login,stamp));`);
    if(this.db.prepare('PRAGMA user_version').get().user_version<2){
      this.db.prepare('INSERT OR IGNORE INTO channel_people SELECT ?,login,added_at,active FROM people').run(this.lastAccount().id);
      this.db.exec('PRAGMA user_version=2');
    }
    if(this.db.prepare('PRAGMA user_version').get().user_version<3){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec("ALTER TABLE attempts ADD COLUMN trigger TEXT NOT NULL DEFAULT 'chat'; ALTER TABLE attempts ADD COLUMN not_before INTEGER NOT NULL DEFAULT 0; PRAGMA user_version=3; COMMIT");
      }catch(error){this.db.exec('ROLLBACK');throw error;}
    }
    if(!resumeQueue&&!scope)this.db.prepare("UPDATE attempts SET status='cancelled', detail='Перезапуск: ожидаем новое событие' WHERE status='queued'").run();
	if(scope)this.runtime=new SharedRuntime(this,scope);
  }
  checkpoint() { return this.db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get(); }
  close() { this.runtime?.release();this.checkpoint();this.db.close(); }
  lastAccount() {
    return this.meta('lastAccount',{id:'',channel:''});
  }
  rememberAccount(id,channel='') {
    this.claimDraft(String(id));
    this.setMeta('lastAccount',{id:String(id),channel:String(channel)});
  }
  meta(key,fallback=null){const row=this.db.prepare('SELECT value FROM preferences WHERE key=?').get(preferenceKey(this.scope,key));return row?JSON.parse(row.value):fallback;}
  setMeta(key,value){this.db.prepare('INSERT OR REPLACE INTO preferences VALUES (?,?)').run(preferenceKey(this.scope,key),JSON.stringify(value));}
  canAutomate(){return !this.runtime||this.runtime.owns();}
  claimDraft(account){
    if(!account||!this.db.prepare("SELECT 1 FROM channel_people WHERE account='' LIMIT 1").get())return;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.db.prepare("INSERT OR IGNORE INTO channel_people SELECT ?,login,added_at,active FROM channel_people WHERE account=''").run(account);
      this.db.prepare("DELETE FROM channel_people WHERE account=''").run();this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  prefs() {
    const out = { cooldownHours: 24, enabled: true, resetAfterLongClose: false, provider:'direct' };
    for(const key of Object.keys(out))out[key]=this.meta(key,out[key]);
    out.raidShoutouts=this.meta('raidShoutouts',false);
    out.raidCategories=this.meta('raidCategories',false);
    out.raidChat=!out.raidCategories&&this.meta('raidChat',false);
    // The original single switch included milestones.
    out.raidFollowers=(out.raidChat||out.raidCategories)&&this.meta('raidFollowers',out.raidChat);
    out.autoUpdates=this.meta('autoUpdates',true);
    return out;
  }
  setPrefs(patch) {
    for (const [key, value] of Object.entries(patch)) {
      if (['raidShoutouts','raidChat','raidCategories','raidFollowers','autoUpdates'].includes(key)) {
        if(typeof value!=='boolean')throw Error('Некорректное значение настройки.');
      } else if (key === 'cooldownHours') {
        if (!Number.isInteger(value) || value < 1 || value > 168) throw Error('Интервал: от 1 до 168 часов.');
      } else if (key === 'enabled' || key === 'resetAfterLongClose') {
        if (typeof value !== 'boolean') throw Error('Некорректное значение настройки.');
      } else if(key==='provider') {
        if(!['bot','direct'].includes(value))throw Error('Некорректный способ подключения.');
      } else throw Error('Неизвестная настройка.');
    }
    this.db.exec('BEGIN IMMEDIATE');
    try{
      if(['raidChat','raidCategories','raidFollowers'].some(key=>Object.hasOwn(patch,key))){
        if(patch.raidChat&&patch.raidCategories)throw Error('Выберите один режим категорий.');
        const prefs=this.prefs();
        const raidChat=!patch.raidCategories&&(patch.raidChat??prefs.raidChat);
        const raidCategories=!patch.raidChat&&(patch.raidCategories??prefs.raidCategories);
        patch={...patch,raidChat,raidCategories,raidFollowers:(raidChat||raidCategories)&&(patch.raidFollowers??prefs.raidFollowers)};
      }
      for(const [key,value] of Object.entries(patch))this.setMeta(key,value);
      this.db.exec('COMMIT');
    }
    catch(error){this.db.exec('ROLLBACK');throw error;}
    if(patch.raidShoutouts===false&&this.canAutomate())this.db.prepare("UPDATE attempts SET status='cancelled',detail='Автоотметки рейдов выключены' WHERE status='queued' AND trigger='raid'").run();
    return this.prefs();
  }
  add(input,account=this.lastAccount().id) {
    const login = normalizeLogin(input);
    this.db.prepare('INSERT INTO channel_people(account,login,added_at) VALUES (?,?,?) ON CONFLICT(account,login) DO UPDATE SET active=1').run(account,login,this.now());
    return login;
  }
  remove(input,account=this.lastAccount().id) {
    const login = normalizeLogin(input);
    this.db.prepare('UPDATE channel_people SET active=0 WHERE account=? AND login=?').run(account,login);
    this.db.prepare("UPDATE attempts SET status='cancelled',detail='Удалён из списка' WHERE account=? AND login=? AND status='queued'").run(account,login);
  }
  last(account, login) {
    const cutoff=this.cooldownResetAt(account);
    const attempt=this.db.prepare(`SELECT MAX(CASE WHEN status='sent' THEN finished_at ELSE started_at END) AS stamp
      FROM attempts WHERE account=? AND login=? AND status IN ('sent','sending','uncertain')
      AND (CASE WHEN status='sent' THEN finished_at ELSE started_at END)>?`).get(account,login,cutoff).stamp;
    const observed=this.db.prepare('SELECT MAX(stamp) AS stamp FROM observed_shoutouts WHERE account=? AND login=? AND stamp>?').get(account,login,cutoff).stamp;
    return attempt==null?observed:observed==null?attempt:Math.max(attempt,observed);
  }
  cooldownResetAt(account){return this.meta('cooldownReset:'+account,0);}
  resetCooldowns(account=this.lastAccount().id){
    if(!account)return false;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.setMeta('cooldownReset:'+account,Math.max(this.now(),this.cooldownResetAt(account)));
      this.db.prepare("UPDATE attempts SET status='cancelled',detail='Таймауты сброшены: ожидаем новое сообщение' WHERE account=? AND status='queued'").run(account);
      this.db.exec('COMMIT');return true;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  observeShoutout(account,login,stamp,cooldowns={}){
    if(!account||!Number.isFinite(stamp)||stamp<=0||stamp>this.now()+60000)return false;
    login=normalizeLogin(login);
    this.db.prepare('INSERT OR IGNORE INTO observed_shoutouts VALUES (?,?,?)').run(account,login,stamp);
    for(const [name,value] of [['global',cooldowns.global],['target:'+login,cooldowns.target]]){
      if(Number.isFinite(value)&&value>=stamp&&value<=stamp+24*3600000){
        const key='twitchCooldown:'+account+':'+name;
        this.setMeta(key,Math.max(this.meta(key,0),value+5000));
      }
    }
    if(this.nextAt(account,login)>this.now())this.db.prepare("UPDATE attempts SET status='cancelled',detail='Шотаут уже сделан в канале',finished_at=? WHERE account=? AND login=? AND status='queued' AND (trigger!='raid' OR created_at<=?)").run(this.now(),account,login,stamp);
    return true;
  }
  canSend(id){
	if(!this.canAutomate())return false;
    const row=this.db.prepare("SELECT * FROM attempts WHERE id=? AND status='sending'").get(id);
    if(!row||!this.prefs().enabled)return false;
    if(row.trigger==='raid'?!this.prefs().raidShoutouts:!this.db.prepare('SELECT 1 FROM channel_people WHERE account=? AND login=? AND active=1').get(row.account,row.login))return false;
    // Exclude this attempt's own in-flight reservation from the final check.
    if(row.started_at<=this.cooldownResetAt(row.account))return false;
    if(this.targetNext(row.account,row.login,row.id)>this.now())return false;
    const observed=this.db.prepare('SELECT MAX(stamp) AS stamp FROM observed_shoutouts WHERE account=? AND login=? AND stamp>?').get(row.account,row.login,this.cooldownResetAt(row.account)).stamp;
    return row.trigger==='raid'||observed==null||observed+this.prefs().cooldownHours*3600000<=this.now();
  }
  // Twitch limits survive a local reset and include uncertain deliveries.
  targetNext(account,login,excludeId=''){
    const sent=this.db.prepare("SELECT MAX(CASE WHEN status='sent' THEN finished_at ELSE started_at END) AS stamp FROM attempts WHERE account=? AND login=? AND id!=? AND status IN ('sent','sending','uncertain')").get(account,login,excludeId).stamp;
    const observed=this.db.prepare('SELECT MAX(stamp) AS stamp FROM observed_shoutouts WHERE account=? AND login=?').get(account,login).stamp;
    return Math.max(sent==null?0:sent+3605000,observed==null?0:observed+3605000,this.meta('twitchCooldown:'+account+':target:'+login,0));
  }
  // An arriving raid can preempt chat preparation, but never an already sent POST.
  raidAhead(row){
    return row.trigger!=='raid'&&!!this.db.prepare("SELECT 1 FROM attempts WHERE account=? AND status='queued' AND trigger='raid' AND created_at>=? LIMIT 1").get(row.account,this.now()-2*3600000);
  }
  deferForRaid(id){
    this.db.prepare("UPDATE attempts SET status='queued',started_at=NULL,finished_at=NULL,retry_at=0,tries=MAX(0,tries-1),detail='Приоритет входящего рейда' WHERE id=? AND status='sending'").run(id);
  }
  waitForTarget(row){
    if(row.trigger!=='raid'||!this.prefs().enabled||!this.prefs().raidShoutouts)return false;
    const latest=this.db.prepare('SELECT MAX(stamp) AS stamp FROM observed_shoutouts WHERE account=? AND login=?').get(row.account,row.login).stamp;
    const next=this.targetNext(row.account,row.login,row.id);
    if((latest!=null&&latest>=row.created_at)||next<=this.now()||row.started_at<=this.cooldownResetAt(row.account))return false;
    this.db.prepare("UPDATE attempts SET status='queued',started_at=NULL,finished_at=NULL,not_before=?,detail='Ожидание часового лимита Twitch' WHERE id=? AND status='sending'").run(next,row.id);
    return true;
  }
  nextAt(account,login) {
    const stamp = this.last(account,login);
    return stamp == null ? 0 : stamp + this.prefs().cooldownHours * 3600000;
  }
  people(account = '') {
    return this.db.prepare('SELECT login,added_at FROM channel_people WHERE account=? AND active=1 ORDER BY added_at DESC, login').all(account).map(p => ({
      ...p, lastAt:this.last(account,p.login), nextAt:this.nextAt(account,p.login),
      queued:!!this.db.prepare("SELECT 1 FROM attempts WHERE account=? AND login=? AND status IN ('queued','sending')").get(account,p.login)
    }));
  }
  enqueue(account,input,trigger='chat') {
	if(!this.canAutomate())return null;
    const login = normalizeLogin(input);
    if(!['chat','raid'].includes(trigger))throw Error('Unknown event');
    this.claimDraft(account);
    if (!account || !this.prefs().enabled) return null;
    if(trigger==='raid'?!this.prefs().raidShoutouts:!this.db.prepare('SELECT 1 FROM channel_people WHERE account=? AND login=? AND active=1').get(account,login))return null;
    if (trigger!=='raid'&&this.nextAt(account,login) > this.now()) return null;
    const existing=this.db.prepare("SELECT * FROM attempts WHERE account=? AND login=? AND status IN ('queued','sending')").get(account,login);
    if(existing){
      if(trigger==='raid'&&existing.trigger==='chat'&&existing.status==='queued'){
        this.db.prepare("UPDATE attempts SET trigger='raid',created_at=?,not_before=?,retry_at=0 WHERE id=?").run(this.now(),this.now()+20000,existing.id);
        return existing.id;
      }
      return null;
    }
    const id=randomUUID();
    this.db.prepare("INSERT INTO attempts(id,account,login,created_at,status,trigger,not_before) VALUES (?,?,?,?,'queued',?,?)").run(id,account,login,this.now(),trigger,trigger==='raid'?this.now()+20000:0);
    return id;
  }
  globalNext(account) {
    const stamp = this.db.prepare(`SELECT MAX(COALESCE(finished_at,started_at)) AS stamp FROM attempts
      WHERE account=? AND status IN ('sent','sending','uncertain')`).get(account).stamp;
    const block = this.db.prepare("SELECT MAX(retry_at) AS stamp FROM attempts WHERE account=? AND status='queued'").get(account).stamp;
    const observed=this.db.prepare('SELECT MAX(stamp) AS stamp FROM observed_shoutouts WHERE account=?').get(account).stamp;
    return Math.max(stamp == null ? 0 : stamp+125000, block || 0,observed==null?0:observed+125000,this.meta('twitchCooldown:'+account+':global',0));
  }
  queueState(account,settleMs=10000){
    const rows=this.db.prepare("SELECT * FROM attempts WHERE account=? AND status IN ('queued','sending') ORDER BY created_at,rowid").all(account);
    const sending=rows.find(row=>row.status==='sending');
    if(sending)return {count:rows.length,login:sending.login,sending:true,nextAt:0};
    const now=this.now(),global=this.globalNext(account);
    const eligible=rows.filter(row=>row.created_at>=now-(row.trigger==='raid'?2*3600000:30*60000));
    const time=row=>Math.max(global,row.not_before,row.retry_at,row.created_at+settleMs,this.targetNext(account,row.login));
    const ready=eligible.find(row=>time(row)<=now);
    const first=eligible.find(row=>row.trigger==='raid')||ready||eligible.reduce((best,row)=>!best||time(row)<time(best)?row:best,null);
    return {count:rows.length,login:first?.login||'',sending:false,nextAt:first?time(first):0};
  }
  take(account,settleMs=0) {
	if(!this.canAutomate())return null;
    if (this.globalNext(account)>this.now()) return null;
    this.db.prepare("UPDATE attempts SET status='cancelled',detail='Событие устарело' WHERE status='queued' AND ((trigger='raid' AND created_at<?) OR (trigger!='raid' AND created_at<?))").run(this.now()-2*3600000,this.now()-30*60000);
    const raid=this.db.prepare("SELECT * FROM attempts WHERE account=? AND status='queued' AND trigger='raid' ORDER BY created_at,rowid LIMIT 1").get(account);
    const row=raid||this.db.prepare("SELECT * FROM attempts WHERE account=? AND status='queued' AND retry_at<=? AND not_before<=? AND created_at<=? ORDER BY created_at,rowid LIMIT 1").get(account,this.now(),this.now(),this.now()-settleMs);
    if (!row) return null;
    if(Math.max(row.retry_at,row.not_before,row.created_at+settleMs,this.targetNext(account,row.login))>this.now())return null;
    if (row.trigger!=='raid'&&this.nextAt(account,row.login)>this.now()) {
      this.finish(row.id,'cancelled','Действует таймаут'); return null;
    }
    this.db.prepare("UPDATE attempts SET status='sending',started_at=?,tries=tries+1 WHERE id=?").run(this.now(),row.id);
    return this.db.prepare('SELECT * FROM attempts WHERE id=?').get(row.id);
  }
  finish(id,status,detail='',stamp=this.now()) {
    if (!['sent','failed','uncertain','cancelled'].includes(status)) throw Error('Invalid result');
    this.db.prepare('UPDATE attempts SET status=?,detail=?,finished_at=? WHERE id=?').run(status,detail,stamp,id);
  }
  defer(id,detail='Нет ответа Twitch до отправки. Повторяем автоматически.') {
    if(!this.canSend(id)){this.finish(id,'cancelled','Очередь отменена или отметка уже сделана');return;}
    // No POST was attempted, so releasing the reservation cannot duplicate a shoutout.
    this.db.prepare("UPDATE attempts SET status='queued',started_at=NULL,finished_at=NULL,retry_at=0,not_before=?,detail=?,tries=MAX(0,tries-1) WHERE id=?").run(this.now()+15000,detail,id);
  }
  retry(id,delay=125000,detail='Ожидание Twitch') {
    const row=this.db.prepare('SELECT * FROM attempts WHERE id=?').get(id);
    if (!row) return;
    // A rejected HTTP response is definitive; a transport timeout must not use this path.
    this.db.prepare("UPDATE attempts SET status=?,retry_at=?,detail=? WHERE id=?").run(row.tries<(row.trigger==='raid'?60:3)?'queued':'failed',this.now()+delay,detail,id);
  }
  cancelQueue(detail='Ожидаем новое сообщение') {
	if(!this.canAutomate())return;
    this.db.prepare("UPDATE attempts SET status='cancelled',detail=? WHERE status='queued'").run(detail);
  }
  unresolved(account) { return this.db.prepare("SELECT * FROM attempts WHERE account=? AND status='sending'").all(account); }
  history(account='') { return this.db.prepare('SELECT * FROM attempts WHERE account=? ORDER BY created_at DESC LIMIT 1000').all(account); }
  displayHistory(account='') {
    const attempts=this.history(account);
    const observed=this.db.prepare(`SELECT o.* FROM observed_shoutouts o WHERE o.account=? AND NOT EXISTS (
      SELECT 1 FROM attempts a WHERE a.account=o.account AND a.login=o.login AND a.status='sent'
      AND o.stamp BETWEEN COALESCE(a.started_at,a.finished_at)-2000 AND a.finished_at+2000
    ) ORDER BY o.stamp DESC LIMIT 1000`).all(account);
    return [...attempts,...observed.map(row=>({id:'observed:'+row.account+':'+row.login+':'+row.stamp,
      account:row.account,login:row.login,created_at:row.stamp,finished_at:row.stamp,status:'twitchConfirmed',detail:''}))]
      .sort((a,b)=>b.created_at-a.created_at||a.id.localeCompare(b.id)).slice(0,1000);
  }
}
module.exports={Store,normalizeLogin};
