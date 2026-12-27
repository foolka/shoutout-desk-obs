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
	await page.waitForFunction(()=>!document.querySelector('#clip video'));
	for(let i=0;i<60&&notices.length<2;i++)await page.waitForTimeout(50);
	assert.equal(await page.locator('#clip video').count(),0);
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
	// A source left open during an update must reload before claiming the next clip.
	const previous=await page.evaluate(()=>client);
	const attempts=[],steps=[];
	badges.showcaseController.diagnostics={clip:(account,step)=>steps.push(step)};
	badges.showcaseController.resolveMedia=async(id,{maxQuality})=>{
		attempts.push(maxQuality);
		if(maxQuality===1080)return {url:'https://production.assets.clips.twitchcdn.net/broken.mp4',quality:1080,nextQuality:720};
		if(maxQuality===720)return {url:'https://production.assets.clips.twitchcdn.net/stuck.mp4',quality:720,nextQuality:480};
		return resolveMedia();
	};
	await context.route('https://production.assets.clips.twitchcdn.net/broken.mp4',route=>route.fulfill({status:403,body:''}));
	let stalled;
	await context.route('https://production.assets.clips.twitchcdn.net/stuck.mp4',route=>{stalled=route;});
	badges.build='1'.repeat(64);
	await badges.showcaseController.test('friend');
	await page.waitForFunction(old=>typeof client!=='undefined'&&client!==old&&document.querySelector('#clip video')?.currentTime>.1,previous);
	assert.deepEqual(attempts,[1080,720,480]);
	assert.equal(steps[1].reason,'startup_timeout');
	assert.deepEqual(steps.map(e=>e.status),['retry','retry','playing']);
	await stalled.abort().catch(()=>{});
	assert.equal(notices.filter(op=>op==='showcase-clip-error').length,2);
	assert.equal(notices.filter(op=>op==='showcase-clip-dispatched').length,4);
	assert.equal(badges.clipCurrent.clipOwner,await page.evaluate(()=>client));
	// Only the direct browser URL fails. The real resolver, byte probe and local HTTP relay stay active.
	badges.stopClip();
	await page.locator('#clip video').waitFor({state:'detached'});
	const bytes=require('node:fs').readFileSync(require('node:path').join(__dirname,'../tests/fixtures/clip-playback.mp4'));
	const {prepareClip}=require('../core/clip-relay.cjs');
	const edge='https://production.assets.clips.twitchcdn.net/direct-denied.mp4';
	const ranges=[];
	const cdn=async(url,{headers})=>{
		assert.equal(new URL(url).origin+new URL(url).pathname,edge);
		const range=headers.Range,match=/^bytes=(\d+)-(\d*)$/.exec(range||'');
		ranges.push(range);
		const start=match?Number(match[1]):0,end=match?.[2]?Math.min(bytes.length-1,Number(match[2])):bytes.length-1;
		return new Response(bytes.subarray(start,end+1),{status:match?206:200,headers:{
			'Content-Type':'video/mp4','Content-Length':String(end-start+1),
			...(match?{'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length}:{})
		}});
	};
	badges.clipFetch=cdn;
	badges.showcaseController.resolveMedia=(id,options)=>prepareClip(id,{...options,fetchImpl:async(url,init)=>
		url.startsWith('https://gql.twitch.tv/')?Response.json([{data:{clip:{slug:id,
			playbackAccessToken:{signature:'temporary',value:'not-a-real-token'},
			assets:[{aspectRatio:16/9,videoQualities:[{quality:'180',sourceURL:edge}]}]
		}}}]):cdn(url,init)});
	await context.route(edge+'*',route=>route.fulfill({status:403,body:''}));
	const baseline=notices.length;steps.length=0;
	for(let n=1;n<=2;n++){
		await badges.showcaseController.test('friend');
		await page.waitForFunction(()=>{
			const v=document.querySelector('#clip video');
			return v&&v.currentTime>.12&&v.videoWidth>0&&v.currentSrc.startsWith(location.origin+'/api/clip-stream/');
		});
		assert(await page.locator('#clip').isVisible());
		assert.equal(await page.locator('#clip video').evaluate(v=>v.getVideoPlaybackQuality().totalVideoFrames>0),true);
		assert.deepEqual(notices.slice(baseline),Array(n).fill('showcase-clip-dispatched'));
		assert.equal(steps.at(-2).status,'fallback');assert.equal(steps.at(-1).transport,'local');
		assert.equal(steps.at(-2).probeHttp,206);
		await page.locator('#clip video').evaluate(v=>v.currentTime=v.duration-.15);
		await page.locator('#clip video').waitFor({state:'detached'});
		for(let i=0;i<40&&badges.clipCurrent;i++)await page.waitForTimeout(50);
		assert.equal(badges.clipCurrent,null);
	}
	assert.equal(ranges.filter(r=>r==='bytes=0-4095').length,2);
	assert(!JSON.stringify(steps).includes('temporary'));
	console.log('OK: direct 403, local playback, decoded frames and one notice per clip twice');
	assert.deepEqual(errors,[]);
	console.log(JSON.stringify({ok:true,attempts,stalledRecovered:true,delayedLoadSilent:true,endedReleasesQueue:true,failedLoadNotifiesOnce:true,decoderErrorReleasesQueue:true,noFalseStart:true,stopReleasesDecoder:true,captionCleared:true}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{release?.();await browser?.close();badges.close();store.close();});
