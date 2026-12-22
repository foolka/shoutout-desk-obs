const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync,backup}=require('node:sqlite');
const {randomUUID,createHash}=require('node:crypto');

// Only channel data is common; OAuth, source URLs and product preferences stay scoped.
function sharedKey(key){return ['cooldownHours','raidChat','raidCategories','raidFollowers'].includes(key)||/^(badges:config:|badges:last:|showcase:config:|showcase:recent-clips:|cooldownReset:|twitchCooldown:|shared:)/.test(key);}
function preferenceKey(scope,key){return scope&&!sharedKey(key)?'__local:'+scope+':'+key:key;}

// Compare and write under the same SQLite lock, including writes from the other product.
function revision(store,key){return createHash('sha256').update(JSON.stringify(store.meta(key,null))).digest('hex');}
function editShared(store,key,expected,change){
	store.db.exec('BEGIN IMMEDIATE');
	try{
		if(expected!==undefined&&expected!==revision(store,key))throw Error('Эти настройки уже изменены в другом окне. Ваш черновик сохранён на экране. Закройте редактор без сохранения и откройте актуальные настройки заново.');
		change();store.db.exec('COMMIT');
	}catch(error){store.db.exec('ROLLBACK');throw error;}
}

// A missing or broken opted-in database must never silently become an empty profile.
function sharedFile({isolated=false,root=process.env.LOCALAPPDATA}={}){
	if(isolated||!root)return null;
	const dir=path.join(root,'FermionaPlay','ShoutoutDesk'),manifest=path.join(dir,'shared.json');
	if(!fs.existsSync(manifest))return null;
	const value=JSON.parse(fs.readFileSync(manifest,'utf8')),file=path.join(dir,'shoutouts.sqlite');
	if(value.version!==1||!fs.existsSync(file)||!fs.statSync(file).size)throw Error('Общий профиль Shoutout недоступен. Базы не сброшены; восстановите доступ к '+dir);
	return file;
}

// Compare logical records, including committed WAL data, without exposing their contents.
function fingerprint(db){
	const hash=createHash('sha256'),counts={};
	for(const [table,order] of [['channel_people','account,login'],['attempts','id'],['observed_shoutouts','account,login,stamp']]){
		const rows=db.prepare('SELECT * FROM '+table+' ORDER BY '+order).all();counts[table]=rows.length;hash.update(table+JSON.stringify(rows));
	}
	const styles=db.prepare('SELECT key,value FROM preferences ORDER BY key').all().filter(row=>sharedKey(row.key)&&!row.key.startsWith('shared:'));
	hash.update(JSON.stringify(styles));return {hash:hash.digest('hex'),counts};
}

// Create a new shared profile from one chosen authority; never merge history or replace originals.
async function createSharedProfile({destination,primary,secondary,primaryScope='obs'}){
	if(!path.isAbsolute(destination)||!path.isAbsolute(primary)||!path.isAbsolute(secondary))throw Error('Absolute profile paths required');
	if(fs.existsSync(destination))throw Error('Общая папка уже существует; автоматическая перезапись запрещена.');
	const parent=path.dirname(destination),temporary=destination+'.pending-'+randomUUID();
	if(path.dirname(temporary)!==parent||path.resolve(primary).startsWith(path.resolve(destination)+path.sep)||path.resolve(secondary).startsWith(path.resolve(destination)+path.sep))throw Error('Invalid migration paths');
	fs.mkdirSync(parent,{recursive:true});fs.mkdirSync(temporary);
	const source=new DatabaseSync(primary,{readOnly:true});let copied;
	try{
		if(source.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('Исходная база повреждена.');
		if(source.prepare('PRAGMA user_version').get().user_version!==3)throw Error('Сначала обновите исходный профиль.');
		copied=fingerprint(source);await backup(source,path.join(temporary,'shoutouts.sqlite'));
	}finally{source.close();}
	const common=new DatabaseSync(path.join(temporary,'shoutouts.sqlite'));
	try{
		if(fingerprint(common).hash!==copied.hash)throw Error('Копия общего профиля не совпала с оригиналом.');
		for(const [scope,file] of [[primaryScope,primary],[primaryScope==='obs'?'desktop':'obs',secondary]]){
			const local=new DatabaseSync(file,{readOnly:true});
			try{
				for(const row of local.prepare('SELECT key,value FROM preferences').all())if(!sharedKey(row.key)&&!row.key.startsWith('__local:'))common.prepare('INSERT INTO preferences(key,value) VALUES(?,?)').run(preferenceKey(scope,row.key),row.value);
			}finally{local.close();}
		}
		if(fingerprint(common).hash!==copied.hash)throw Error('Данные основного профиля изменились при подготовке.');
		common.exec('PRAGMA wal_checkpoint(TRUNCATE)');
	}finally{common.close();}
	fs.writeFileSync(path.join(temporary,'shared.json'),JSON.stringify({version:1,primaryScope,createdAt:new Date().toISOString(),sourceFingerprint:copied},null,2),{flag:'wx'});
	fs.renameSync(temporary,destination);
	return {...copied,destination};
}

// A live owner keeps the lease even when busy; a second process cannot duplicate effects.
class SharedRuntime {
	constructor(store,scope,{pid=process.pid,alive=id=>{try{process.kill(id,0);return true;}catch(error){return error.code!=='ESRCH';}}}={}){Object.assign(this,{store,scope,pid,alive});this.id=randomUUID();}
	owner(){const owner=this.store.meta('shared:runtime');return owner&&Number.isSafeInteger(owner.pid)&&owner.pid>0&&typeof owner.id==='string'&&this.alive(owner.pid)?owner:null;}
	owns(){return this.owner()?.id===this.id;}
	claim(){
		this.store.db.exec('BEGIN IMMEDIATE');
		try{const owner=this.owner();if(owner&&owner.id!==this.id)return false;this.store.setMeta('shared:runtime',{id:this.id,pid:this.pid,scope:this.scope});return true;}
		finally{this.store.db.exec('COMMIT');}
	}
	release(){
		this.store.db.exec('BEGIN IMMEDIATE');
		try{if(this.store.meta('shared:runtime')?.id===this.id)this.store.db.prepare('DELETE FROM preferences WHERE key=?').run('shared:runtime');}
		finally{this.store.db.exec('COMMIT');}
	}
	status(){const owner=this.owner();return owner&&owner.id!==this.id?'Общие данные. Автообработку ведёт '+(owner.scope==='obs'?'OBS-плагин':'Shoutout Desk')+'.':'';}
}
module.exports={sharedKey,preferenceKey,sharedFile,fingerprint,createSharedProfile,SharedRuntime,revision,editShared};
