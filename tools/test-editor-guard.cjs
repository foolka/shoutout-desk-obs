const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const {Store}=require('../core/store.cjs'),{Badges}=require('../core/badges/service.cjs'),{Showcase}=require('../core/showcase.cjs');
const store=new Store(':memory:');store.rememberAccount('123','owner');store.add('friend');store.add('second');
const badges=new Badges({store,account:()=> '123',port:0});
badges.showcaseController=new Showcase({store,badges,account:()=>({id:'123',login:'owner'}),call:async()=>{throw Error('Offline test');}});
const output=path.join(__dirname,'../test-output/editor-guard');fs.mkdirSync(output,{recursive:true});let browser;

// Exercise real editor inputs and modal decisions without touching Twitch or live profiles.
(async()=>{
	await badges.start();browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:800}}),errors=[];
	page.on('pageerror',error=>errors.push(error.message));
	await page.addInitScript(()=>{window.hostReplies=[];window.badgeHost={ready(){window.hostReady=true;},close(){window.hostAction({id:'close',type:'close'});},onAction(fn){window.hostAction=fn;},reply(id,accept){window.hostReplies.push({id,accept});}};});
	await page.goto(badges.editor());await page.waitForFunction(()=>window.hostReady);
	const close=()=>page.locator('#editor-close').click(),save=()=>page.locator('#editor-unsaved-save').click();
	await close();assert.deepEqual(await page.evaluate(()=>hostReplies.at(-1)),{id:'close',accept:true});
	await page.locator('#f-fontSize').fill('32');await close();await page.locator('#editor-unsaved[open]').waitFor();
	await page.screenshot({path:path.join(output,'save-dialog.png')});
	await page.locator('#editor-unsaved-stay').click();assert.equal(await page.locator('#f-fontSize').inputValue(),'32');
	assert.equal(await page.evaluate(()=>hostReplies.at(-1).accept),false);
	await close();await save();await page.waitForFunction(()=>hostReplies.at(-1).accept===true);assert.equal(badges.config().style.fontSize,32);
	await page.locator('#scene-clipRadius').fill('70');await close();assert.match(await page.locator('#editor-unsaved-summary').textContent(),/клипов/);
	await save();await page.waitForFunction(()=>document.querySelector('#editor-pending').textContent==='Все изменения сохранены');assert.equal(badges.showcaseController.config().clipRadius,70);
	await page.locator('#f-fontSize').fill('');await close();await save();await page.locator('#editor-unsaved[open]').waitFor({state:'hidden'});
	assert.equal(await page.evaluate(()=>document.activeElement.id),'f-fontSize');assert.equal(await page.locator('#f-fontSize').getAttribute('aria-invalid'),'true');
	assert.equal(await page.evaluate(()=>hostReplies.at(-1).accept),false);await page.locator('#f-fontSize').fill('34');await page.locator('#editor-save-all').click();
	await page.waitForFunction(()=>document.querySelector('#editor-save-all').disabled);
	await page.locator('#scene-command').fill('not a command');await close();await save();assert.equal(await page.evaluate(()=>document.activeElement.id),'scene-command');
	await page.locator('#scene-command').fill('!video');await page.locator('#editor-save-all').click();await page.waitForFunction(()=>document.querySelector('#editor-save-all').disabled);
	await page.locator('#f-fontSize').fill('35');await page.locator('#scene-clipRadius').fill('72');await close();
	for(const width of [1280,760,540,375,320]){
		await page.setViewportSize({width,height:800});assert(await page.locator('#editor-unsaved').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'dialog overflow '+width);
		await page.screenshot({path:path.join(output,'modal-'+width+'.png')});
	}
	await page.locator('#editor-unsaved-discard').click();assert.equal(badges.config().style.fontSize,34);assert.equal(badges.showcaseController.config().clipRadius,70);
	await page.setViewportSize({width:1280,height:800});await page.reload();await page.waitForFunction(()=>window.hostReady);
	await page.locator('#f-fontSize').fill('36');const fresh=badges.view();badges.save({account:'123',baseRevision:fresh.revision,enabled:true,style:{...fresh.config.style,fontSize:40}});
	await close();await save();await page.locator('#editor-unsaved-error:not([hidden])').waitFor();assert.match(await page.locator('#editor-unsaved-error').textContent(),/другом окне/);
	assert.equal(badges.config().style.fontSize,40);assert.equal(await page.locator('#editor-unsaved').evaluate(el=>el.open),true);
	assert.deepEqual(errors,[]);console.log('Editor: clean/dirty close, save/discard/cancel, badge+clip settings, invalid field focus, conflict retention and 320-1280px modal passed.');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();badges.close();store.close();});
