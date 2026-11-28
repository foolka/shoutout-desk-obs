const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {Store}=require('../core/store.cjs');
const {Badges}=require('../core/badges/service.cjs');
const {Showcase}=require('../core/showcase.cjs');
const {resolveMedia,installMedia}=require('./clip-test-media.cjs');
const store=new Store(':memory:');store.rememberAccount('123','owner');
const badges=new Badges({store,account:()=> '123',port:0});
const notices=[];
badges.showcaseController=new Showcase({store,badges,resolveMedia,account:()=>({id:'123',login:'owner'}),call:async(op,args)=>{
	if(op==='showcase-profile')return {status:'ok',profile:{displayName:'FermionaPlay'}};
	if(op==='showcase-clips')return {status:'ok',clips:[{id:'FirstClip',duration:60}]};
	assert.equal(op,'showcase-clip-dispatched');notices.push(args.login);return {status:'ok'};
}});
let browser;

// Keep the old client heartbeat alive across a real browser-page reload.
(async()=>{
	await badges.start();browser=await chromium.launch({headless:true,channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']});
	const context=await browser.newContext({viewport:{width:1280,height:720},userAgent:'obs-browser/2.26 OBSStudio/33.0.3'});
	await installMedia(context);
	const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
	await page.goto(badges.clipInfo().url);await page.waitForTimeout(450);
	const old=await page.evaluate(()=>client);assert(badges.clients.has(old));
	await page.reload();await page.waitForTimeout(450);
	const fresh=await page.evaluate(()=>client);assert.notEqual(fresh,old);assert(badges.clients.has(old));
	badges.showcaseController.message({id:'single-command',text:'!srs @FermionaPlay  \u034f',user:{id:'123',login:'owner'},broadcaster:{id:'123'}});
	await page.locator('#clip video').waitFor({timeout:5000});await page.waitForFunction(()=>document.querySelector('#clip video')?.currentTime>0.2);
	assert.equal(badges.clipCurrent.clipOwner,fresh);assert.deepEqual(notices,['fermionaplay']);
	assert.equal(await page.locator('#clip-name').evaluate(el=>getComputedStyle(el).fontSize),'80px');
	const duplicate=await context.newPage();await duplicate.goto(badges.clipInfo().url);await duplicate.waitForTimeout(500);
	assert.equal(await duplicate.locator('#clip video').count(),0);assert.deepEqual(notices,['fermionaplay']);
	assert.deepEqual(errors,[]);
	console.log(JSON.stringify({ok:true,realPageReload:true,firstCommandDelivered:true,invisibleMarkerIgnored:true,onlyOnePlayer:true,oneChatNotice:true,nicknamePx:80,liveTwitch:false}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();badges.close();store.close();});
