const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {Store}=require('../core/store.cjs');
const {Badges}=require('../core/badges/service.cjs');
const {Showcase}=require('../core/showcase.cjs');
const {resolveMedia,installMedia}=require('./clip-test-media.cjs');
const store=new Store(':memory:');store.rememberAccount('123','owner');store.add('friend');
const badges=new Badges({store,account:()=> '123',port:0}),notices=[];let browser,unavailable=false,release;
badges.showcaseController=new Showcase({store,badges,account:()=>({id:'123',login:'owner'}),resolveMedia:async()=>{
	if(unavailable)throw Error('Unavailable');if(release===null)await new Promise(resolve=>release=resolve);return resolveMedia();
},call:async op=>{
	if(op==='showcase-profile')return {status:'ok',profile:{displayName:'Friend'}};
	if(op==='showcase-clips')return {status:'ok',clips:[{id:'LifecycleClip',title:'Название тестового клипа',duration:120}]};
	notices.push(op);return {status:'ok'};
}});

// Verify the native decoder lifecycle without a live account or chat messages.
(async()=>{
	await badges.start();browser=await chromium.launch({headless:true,channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']});
	const context=await browser.newContext({viewport:{width:1280,height:720},userAgent:'obs-browser/2.26 OBSStudio/33.0.3'});
	await installMedia(context);const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
	await page.goto(badges.clipInfo().url);await page.waitForTimeout(450);
	release=null;await badges.showcaseController.test('friend');
	await page.waitForFunction(()=>sessionStorage.getItem('clip-played'));
	while(!release)await new Promise(resolve=>setTimeout(resolve,10));
	assert.deepEqual(notices,[]);assert.equal(await page.locator('#clip').isVisible(),false);
	release();release=undefined;
	await page.waitForFunction(()=>document.querySelector('#clip video')?.currentTime>.1);
	assert.deepEqual(notices,['showcase-clip-dispatched']);
	await page.locator('#clip video').evaluate(video=>video.currentTime=video.duration-.1);
	await page.locator('#clip video').waitFor({state:'detached'});assert.equal(badges.clipCurrent,null);
	unavailable=true;await badges.showcaseController.test('friend');
	await page.waitForTimeout(1000);assert.equal(await page.locator('#clip video').count(),0);
	assert.deepEqual(notices,['showcase-clip-dispatched','showcase-clip-error']);assert.equal(badges.clipCurrent,null);
	unavailable=false;await badges.showcaseController.test('friend');
	await page.waitForFunction(()=>document.querySelector('#clip video')?.currentTime>.1);
	await page.locator('#clip video').evaluate(video=>video.dispatchEvent(new Event('error')));
	await page.locator('#clip video').waitFor({state:'detached'});await page.waitForTimeout(100);
	assert.deepEqual(notices,['showcase-clip-dispatched','showcase-clip-error','showcase-clip-dispatched','showcase-clip-error']);
	await badges.showcaseController.test('friend');await page.waitForFunction(()=>document.querySelector('#clip video')?.currentTime>.1);
	assert.equal(await page.locator('#clip-title').isVisible(),true);
	const stoppedVideo=await page.locator('#clip video').elementHandle();badges.showcaseController.lastCommand=Date.now();
	badges.showcaseController.message({id:'stop-current',text:'!srs -stop',user:{id:'123',login:'owner'}});
	await page.locator('#clip video').waitFor({state:'detached'});
	assert.equal(await stoppedVideo.evaluate(video=>video.paused&&!video.hasAttribute('src')),true);
	assert.equal(await page.locator('#clip-title').isVisible(),false);assert.equal(await page.locator('#clip-name').isVisible(),false);
	assert.equal(notices.filter(op=>op==='showcase-clip-error').length,2,'stop is not a playback error');
	assert.deepEqual(errors,[]);
	console.log(JSON.stringify({ok:true,delayedLoadSilent:true,endedReleasesQueue:true,failedLoadNotifiesOnce:true,decoderErrorReleasesQueue:true,noFalseStart:true,stopReleasesDecoder:true,captionCleared:true}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{release?.();await browser?.close();badges.close();store.close();});
