const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {Store}=require('../core/store.cjs');
const {sharedKey,sharedFile,fingerprint,createSharedProfile,SharedRuntime}=require('../core/shared-profile.cjs');

// Each fixture owns its isolated directory and both independent legacy profiles.
function fixture(t){
	const root=fs.mkdtempSync(path.join(os.tmpdir(),'shoutout-shared-test-')),primary=path.join(root,'plugin.sqlite'),secondary=path.join(root,'app.sqlite'),destination=path.join(root,'FermionaPlay','ShoutoutDesk');
	const handles=[];t.after(()=>{for(const db of handles.reverse())try{db.close();}catch{}if(path.basename(root).startsWith('shoutout-shared-test-'))fs.rmSync(root,{recursive:true,force:true});});
	const plugin=new Store(primary),app=new Store(secondary);handles.push(plugin,app);
	for(const store of handles)store.rememberAccount('123','owner');
	plugin.add('current');plugin.add('removed');plugin.remove('removed');app.add('obsolete');
	plugin.setMeta('badges:config:123',{style:{customHtml:'<div>Original style</div>'},people:{current:{description:'Original'}}});
	plugin.setMeta('showcase:config:123',{command:'!srs',clipRadius:42});app.setMeta('badges:config:123',{style:{customHtml:'Old'}});
	plugin.setMeta('badges:overlayToken','plugin-token');app.setMeta('badges:overlayToken','app-token');
	plugin.setMeta('availableUpdate',{version:'0.7.0'});app.setMeta('availableUpdate',{version:'0.9.0'});
	plugin.observeShoutout('123','current',Date.now()-5000);
	plugin.db.prepare("INSERT INTO attempts(id,account,login,created_at,status) VALUES('original','123','current',1,'sent')").run();
	app.db.prepare("INSERT INTO attempts(id,account,login,created_at,status) VALUES('old','123','obsolete',1,'sent')").run();
	const migrate=()=>createSharedProfile({destination,primary,secondary});
	const open=scope=>{const store=new Store(path.join(destination,'shoutouts.sqlite'),Date.now,{scope});handles.push(store);return store;};
	return {root,primary,secondary,destination,plugin,app,migrate,open};
}

test('migration copies only the selected authority and retains both original databases including WAL records',async t=>{
	const f=fixture(t),before=fingerprint(f.plugin.db),old=fingerprint(f.app.db);
	const result=await f.migrate();assert.equal(result.hash,before.hash);
	const common=f.open('desktop');assert.equal(fingerprint(common.db).hash,before.hash);
	assert.deepEqual(common.people('123').map(row=>row.login),['current']);assert.equal(common.history('123')[0].id,'original');
	assert.equal(fingerprint(f.plugin.db).hash,before.hash);assert.equal(fingerprint(f.app.db).hash,old.hash);
	assert.equal(common.meta('badges:config:123').style.customHtml,'<div>Original style</div>');
});
test('two interfaces share people, history, styles and removals immediately and after restart',async t=>{
	const f=fixture(t);await f.migrate();const app=f.open('desktop'),plugin=f.open('obs');
	app.add('newperson');assert(plugin.people('123').some(row=>row.login==='newperson'));
	plugin.remove('current');assert(!app.people('123').some(row=>row.login==='current'));
	app.setMeta('badges:config:123',{style:{customHtml:'Edited'}});assert.equal(plugin.meta('badges:config:123').style.customHtml,'Edited');
	plugin.setMeta('showcase:config:123',{command:'!clip'});assert.equal(app.meta('showcase:config:123').command,'!clip');
	plugin.observeShoutout('123','newperson',Date.now());assert.deepEqual(app.displayHistory('123'),plugin.displayHistory('123'));
	assert.equal(f.open('desktop').meta('showcase:config:123').command,'!clip');
});
test('source tokens, account selection, release caches and product flags remain separate',async t=>{
	const f=fixture(t);await f.migrate();const app=f.open('desktop'),plugin=f.open('obs');
	assert.equal(app.meta('badges:overlayToken'),'app-token');assert.equal(plugin.meta('badges:overlayToken'),'plugin-token');
	assert.equal(app.meta('availableUpdate').version,'0.9.0');assert.equal(plugin.meta('availableUpdate').version,'0.7.0');
	app.setPrefs({enabled:false,provider:'bot'});assert.equal(plugin.prefs().enabled,true);assert.equal(plugin.prefs().provider,'direct');
	app.setPrefs({cooldownHours:48});assert.equal(plugin.prefs().cooldownHours,48);
	app.rememberAccount('456','other');assert.equal(plugin.lastAccount().id,'123');assert.deepEqual(app.people(),[]);
});
test('second runtime cannot send, take work or cancel the active queue, including on startup and shutdown',async t=>{
	const f=fixture(t);await f.migrate();const a=f.open('obs');a.db.exec('DELETE FROM observed_shoutouts');assert(a.runtime.claim());a.add('waiting');
	const id=a.enqueue('123','waiting');assert(id);
	const b=f.open('desktop');assert.equal(b.runtime.claim(),false);assert.match(b.runtime.status(),/OBS/);
	b.cancelQueue('standby close');assert.equal(a.history('123').find(row=>row.id===id).status,'queued');
	assert.equal(b.take('123'),null);assert.equal(b.enqueue('123','waiting'),null);assert.equal(b.canSend(id),false);
	b.runtime.release();assert(a.runtime.owns());a.runtime.release();assert(b.runtime.claim());assert.equal(b.take('123')?.id,id);
});
test('a dead runtime can be replaced, but a live or unresponsive owner cannot be stolen',async t=>{
	const f=fixture(t);await f.migrate();const a=f.open('desktop'),b=f.open('obs');
	a.runtime=new SharedRuntime(a,'desktop',{pid:101,alive:id=>id===101});b.runtime=new SharedRuntime(b,'obs',{pid:202,alive:id=>id===101||id===202});
	assert(a.runtime.claim());assert.equal(b.runtime.claim(),false);
	b.runtime.alive=id=>id===202;assert(b.runtime.claim());assert.equal(a.runtime.owns(),false);
	a.runtime.release();assert(b.runtime.owns());
});
test('an existing shared destination is never replaced or merged',async t=>{
	const f=fixture(t);await f.migrate();const file=path.join(f.destination,'shoutouts.sqlite'),before=fs.readFileSync(file);
	await assert.rejects(f.migrate(),/перезапись/);assert.deepEqual(fs.readFileSync(file),before);
});
test('shared discovery is explicit and isolated runs never open the real profile',async t=>{
	const f=fixture(t);assert.equal(sharedFile({root:f.root}),null);await f.migrate();
	assert.equal(sharedFile({root:f.root}),path.join(f.destination,'shoutouts.sqlite'));assert.equal(sharedFile({root:f.root,isolated:true}),null);
	fs.renameSync(path.join(f.destination,'shoutouts.sqlite'),path.join(f.destination,'renamed.sqlite'));
	assert.throws(()=>sharedFile({root:f.root}),/не сброшены/);assert.equal(fs.existsSync(path.join(f.destination,'shoutouts.sqlite')),false);
});
test('unsupported source schemas cannot create an apparently usable shared profile',async t=>{
	const f=fixture(t);f.plugin.db.exec('PRAGMA user_version=99');
	await assert.rejects(f.migrate(),/обновите/);assert.equal(fs.existsSync(f.destination),false);
	assert.equal(f.plugin.db.prepare('PRAGMA user_version').get().user_version,99);
});
test('only explicitly selected channel metadata is shared',()=>{
	for(const key of ['badges:config:123','showcase:config:123','showcase:recent-clips:123','cooldownReset:123','twitchCooldown:123:global'])assert(sharedKey(key));
	for(const key of ['badges:overlayToken','lastAccount','clientId','connection','nextUpdateCheck','availableUpdate','obsSession','enabled'])assert.equal(sharedKey(key),false);
});

test('stale badge and clip editors cannot overwrite a newer save from another interface',async t=>{
	const {Badges}=require('../core/badges/service.cjs'),{Showcase}=require('../core/showcase.cjs');
	const f=fixture(t);await f.migrate();const app=f.open('desktop'),plugin=f.open('obs');
	const a=new Badges({store:app,account:()=> '123'}),b=new Badges({store:plugin,account:()=> '123'});
	const first=a.view(),old=b.view();
	a.save({account:'123',baseRevision:first.revision,enabled:true,style:{...first.config.style,fontSize:32}});
	assert.throws(()=>b.save({account:'123',baseRevision:old.revision,enabled:true,style:old.config.style}),/другом окне/);
	assert.equal(b.config().style.fontSize,32);
	const sa=new Showcase({store:app,badges:a,account:()=>({id:'123'})}),sb=new Showcase({store:plugin,badges:b,account:()=>({id:'123'})});
	const before=sb.view();sa.save({account:'123',baseRevision:sa.view().revision,config:{clipRadius:80}});
	assert.throws(()=>sb.save({account:'123',baseRevision:before.revision,config:{clipRadius:10}}),/другом окне/);
	assert.equal(sb.config().clipRadius,80);a.close();b.close();
});

test('switching products does not reset shared cooldowns using an obsolete local session',async t=>{
	const {ObsSession}=require('../core/session.cjs');
	const f=fixture(t);await f.migrate();const a=f.open('obs'),b=f.open('desktop');
	a.runtime.claim();a.setPrefs({resetAfterLongClose:true});b.setPrefs({resetAfterLongClose:true});
	const session=new ObsSession(a);session.close();a.runtime.release();b.runtime.claim();
	b.setMeta('appSession',{account:'123',closedAt:1,resetAfterLongClose:true});b.setMeta('obsSession',{account:'123',closedAt:1,resetAfterLongClose:true});
	const next=new ObsSession(b);assert.equal(next.didReset,false);assert.equal(b.cooldownResetAt('123'),0);
	const value=b.meta('shared:session');session.close();assert.deepEqual(b.meta('shared:session'),value);
});
