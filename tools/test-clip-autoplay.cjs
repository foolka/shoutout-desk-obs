const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {Store}=require('../core/store.cjs');
const {Badges}=require('../core/badges/service.cjs');
const {Showcase}=require('../core/showcase.cjs');
const clipId=process.argv[2];
if(!/^[a-zA-Z0-9_-]{1,200}$/.test(clipId||''))throw Error('Pass a public Twitch clip ID to opt into live playback; no Twitch sign-in is used.');
const store=new Store(':memory:');store.rememberAccount('123','owner');store.add('friend');
const badges=new Badges({store,account:()=> '123',port:0});
badges.showcaseController=new Showcase({store,badges,account:()=>({id:'123',login:'owner'}),call:async op=>op==='showcase-profile'?{status:'ok',profile:{displayName:'Friend'}}:{status:'ok',clips:[{id:clipId,duration:60,view_count:1}]}});
const output=path.join(__dirname,'../test-output/clip-autoplay');fs.mkdirSync(output,{recursive:true});
let browser;

// Use OBS's autoplay policy, but no cookies, credentials, clicks or player injection.
(async()=>{
	await badges.start();
	browser=await chromium.launch({headless:true,channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']});
	const context=await browser.newContext({viewport:{width:1280,height:720}}),page=await context.newPage();
	const errors=[];page.on('console',message=>{if(/autoplay disabled/i.test(message.text()))errors.push('Autoplay disabled');});
	await page.goto(badges.clipInfo().url);await page.waitForTimeout(500);
	await badges.showcaseController.test('friend');await page.locator('#clip video').waitFor({timeout:20000});
	assert.equal(await page.locator('#stage .shoutout-badge').isVisible(),false);
	assert.equal(await page.locator('#clip iframe, iframe[src*="twitch.tv"]').count(),0);
	await page.waitForFunction(()=>{const video=document.querySelector('#clip video');return video&&!video.paused&&!video.muted&&video.volume>0&&video.currentTime>0&&video.readyState>=3;},{},{timeout:20000});
	const sample=()=>page.evaluate(()=>{const video=document.querySelector('#clip video');return {paused:video.paused,muted:video.muted,controls:video.controls,volume:video.volume,time:video.currentTime,ready:video.readyState,width:video.videoWidth,height:video.videoHeight,audioBytes:video.webkitAudioDecodedByteCount};});
	const first=await sample();await page.waitForTimeout(2500);const second=await sample();
	assert(second.time>first.time+1,'video advances without interaction');
	assert(second.audioBytes>first.audioBytes,'audio packets are decoded while unmuted');
	assert.equal(second.controls,false);assert(second.width>=second.height);
	assert.deepEqual(errors,[]);
	await page.screenshot({path:path.join(output,'playing.png')});
	const result={ok:true,engine:'Native video in Chrome with OBS autoplay policy',liveTwitchPlayback:true,clipOnly:true,noInteraction:true,noTwitchPlayer:true,first,second};
	fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
})().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(async()=>{await browser?.close();badges.close();store.close();});
