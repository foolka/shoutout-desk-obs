const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {Store}=require('../core/store.cjs');
const {Badges}=require('../core/badges/service.cjs');
const {Showcase}=require('../core/showcase.cjs');
const {style,DESIGNS}=require('../core/badges/config.cjs');
const {resolveMedia,installMedia}=require('./clip-test-media.cjs');
let addedAt=Date.UTC(2026,0,12,10);
const store=new Store(':memory:',()=>addedAt??Date.now());
store.rememberAccount('123','owner');
store.add('zulu_team');
addedAt+=5000;
store.add('beta_team');
store.add('alpha_team');
addedAt=null;
store.add('friend');
const badges=new Badges({store,account:()=> '123',port:0,profile:async()=>({displayName:'FermionaPlay',avatarUrl:'https://static-cdn.jtvnw.net/avatar.png'})});
badges.showcaseController=new Showcase({store,badges,resolveMedia,account:()=>({id:'123',login:'owner'}),call:async op=>op==='showcase-profile'?{status:'ok',profile:{displayName:'Friend',game:'Dead by Daylight'}}:op==='showcase-clips'?{status:'ok',clips:[{id:'ManualTestClip',duration:120,view_count:42}]}:assert.fail('Browser previews must not write to chat')});
const output=path.join(__dirname,'../test-output/showcase');fs.mkdirSync(output,{recursive:true});
let browser;

// Reordering is local to the list and must not discard or save an open draft.
async function checkPeopleSort(page){
	const sort=page.locator('#people-sort'),search=page.locator('#search');
	const rows=page.locator('#people .choose');
	const before=store.people('123');
	await rows.first().waitFor();
	assert.deepEqual(await rows.allTextContents(),['friend','alpha_team','beta_team','zulu_team']);
	assert.match(await rows.last().getAttribute('title'),/Добавлен: .*\d{2}:\d{2}:\d{2}/);
	await sort.selectOption('oldest');
	assert.deepEqual(await rows.allTextContents(),['zulu_team','alpha_team','beta_team','friend']);
	assert.ok(await page.locator('#editor-save-all').isDisabled());
	await page.reload();
	await rows.first().waitFor();
	assert.equal(await sort.inputValue(),'oldest');
	await rows.first().click();
	await page.locator('#description').fill('Черновик');
	await search.fill('TEAM');
	assert.deepEqual(await rows.allTextContents(),['zulu_team','alpha_team','beta_team']);
	await sort.selectOption('name');
	await search.fill('');
	assert.deepEqual(await rows.allTextContents(),['alpha_team','beta_team','friend','zulu_team']);
	assert.equal(await page.locator('#people [aria-pressed=true]').textContent(),'zulu_team');
	assert.equal(await page.locator('#description').inputValue(),'Черновик');
	assert.equal(await page.locator('#editor-unsaved').isVisible(),false);
	await search.fill('nomatch');
	assert.ok(await page.locator('#empty').isVisible());
	await search.fill('');
	await sort.selectOption('newest');
	await page.locator('#default-theme').click();
	await page.locator('#editor-unsaved-discard').click();
	assert.equal(badges.rule('zulu_team').description,'');
	assert.deepEqual(store.people('123'),before);
	await page.locator('.people-section').screenshot({path:path.join(output,'people-sort.png')});
}

// Exercise layout, native video lifecycle and old-source reload on an isolated database.
(async()=>{
	await badges.start();browser=await chromium.launch({headless:true,channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']});
	const context=await browser.newContext({viewport:{width:1440,height:1000}});
	await installMedia(context);
	await context.route('https://static-cdn.jtvnw.net/**',route=>route.fulfill({contentType:'image/png',headers:{'Access-Control-Allow-Origin':'*'},body:fs.readFileSync(path.join(__dirname,'../tests/fixtures/badge-avatar.png'))}));
	const errors=[];context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
	const page=await context.newPage();await page.goto(badges.editor());
	await checkPeopleSort(page);
	await page.locator('#scene-clipRadius').waitFor();assert.equal(await page.locator('#scene-auto-raid').isChecked(),false);
	assert.equal(await page.locator('#scene-blocked-words').inputValue(),'стрик\nсерия');
	assert.equal(await page.locator('#scene-badgeScale').count(),0);assert.equal(await page.locator('#scene-clipWidth').count(),0);
	await page.locator('.b-scene-editor__reference-toggle').click();
	assert.match(await page.locator('.b-scene-editor__example').first().textContent(),/топ-10 по просмотрам за последние 60 дней/);
	assert.equal(await page.locator('.b-scene-editor__example').count(),6);
	assert.equal(await page.locator('.b-scene-editor__command').nth(3).textContent(),'!srs @ник -top1-30');
	assert.equal(await page.locator('.b-scene-editor__command').last().textContent(),'!srs -stop');
	assert.equal(await page.locator('#source-url').inputValue(),badges.info().url);assert.equal(await page.locator('#clip-source-url').inputValue(),badges.clipInfo().url);
	await page.locator('[data-design=mint]').click();await page.locator('#f-stampEnabled').uncheck();
	await page.locator('#f-avatarSize').fill('120');await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#save-status').textContent==='Сохранено');
	await page.locator('#preview .badge-avatar-image').evaluate(img=>img.decode());
	await page.locator('#preview').screenshot({path:path.join(output,'mint-portrait.png')});
	assert.equal(await page.locator('#preview .badge-game').isVisible(),true);
	assert.equal(await page.locator('#preview .badge-avatar').evaluate(el=>getComputedStyle(el,'::before').animationName),'badge-orbit');
	for(const width of [1440,1024,760,540,375,320]){
		await page.setViewportSize({width,height:1000});await page.waitForTimeout(40);
		assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width);
		assert(await page.locator('#people-sort').evaluate(el=>el.offsetWidth===document.querySelector('#search').offsetWidth),'sort width '+width);
		assert(await page.locator('#scene-command-reference').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'command reference overflow '+width);
		await page.locator('#scene-editor').screenshot({path:path.join(output,'scene-'+width+'.png')});
	}
	await page.setViewportSize({width:1440,height:1000});
	await page.locator('#scene-clipRadius').fill('42');await page.locator('#scene-clipBorderWidth').fill('8');await page.locator('#scene-clipBorderColor').fill('#9fefd9');
	await page.locator('#scene-command').fill('!clip');await page.locator('#scene-allowed').fill('friend');await page.locator('#scene-auto-raid').check();
	await page.locator('#scene-blocked-words').fill('СТРИК\nсерия\nспойлер');
	assert.equal(await page.locator('.b-scene-editor__command').last().textContent(),'!clip -stop');
	assert.equal(await page.locator('.b-scene-editor__command').nth(4).textContent(),'!clip @ник [Полное название клипа]');
	await page.locator('#scene-save').click();await page.waitForFunction(()=>document.querySelector('#scene-status').textContent==='Сохранено');
	assert.deepEqual(badges.showcaseController.config().allowed,['friend']);
	assert.deepEqual(badges.showcaseController.config().blockedTitleWords,['стрик','серия','спойлер']);
	await page.reload();await page.locator('#scene-clipRadius').waitFor();assert.equal(await page.locator('#scene-command').inputValue(),'!clip');
	assert.equal(await page.locator('#scene-clipRadius').inputValue(),'42');assert.equal(await page.locator('#scene-clipBorderColor').inputValue(),'#9fefd9');
	assert.equal(await page.locator('#scene-blocked-words').inputValue(),'стрик\nсерия\nспойлер');
	await page.locator('#scene-blocked-words').fill('x'.repeat(81));await page.locator('#scene-save').click();
	assert.equal(await page.locator('#scene-blocked-words').evaluate(el=>el===document.activeElement),true);
	assert.deepEqual(badges.showcaseController.config().blockedTitleWords,['стрик','серия','спойлер']);
	await page.locator('#scene-blocked-words').fill('');await page.locator('#scene-save').click();
	await page.waitForFunction(()=>document.querySelector('#scene-status').textContent==='Сохранено');
	await page.reload();await page.locator('#scene-clipRadius').waitFor();
	assert.equal(await page.locator('#scene-blocked-words').inputValue(),'');
	assert.deepEqual(badges.showcaseController.config().blockedTitleWords,[]);
	await page.getByRole('button',{name:'Тест клипа: friend',exact:true}).click();
	await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Тест клипа отправлен'));
	assert.equal(badges.clipQueue[0].clip.id,'ManualTestClip');assert.equal(badges.clipQueue[0].test,true);assert.equal(badges.queue.length,0);badges.cancelShowcase();
	const saved=JSON.stringify(store.meta('badges:config:123'));
	// Every existing preset adds raid information, but ordinary badges remain unchanged.
	for(const design of DESIGNS.filter(d=>d.id!=='custom').map(d=>d.id)){
		const data={login:'friend',name:'VeryLongStreamerNickname12345',game:'A very long game category with several words',viewers:12345,kind:'raid',description:'Очень длинное описание стримера '.repeat(5).slice(0,140),style:style({design,stampEnabled:false})};
		await page.evaluate(data=>{window.testBadge ||= new BadgeView(document.getElementById('preview'));window.testBadge.render(data);},data);
		assert.equal(await page.locator('#preview .badge-game').isVisible(),true);
		const bounds=await page.locator('#preview .shoutout-badge').evaluate(el=>({height:el.offsetHeight,width:el.offsetWidth,scroll:el.scrollWidth}));
		assert(bounds.height<=492&&bounds.scroll<=bounds.width+1,design+' overflows');
		if(design==='sticker'){
			const layout=await page.locator('#preview .shoutout-badge').evaluate(el=>{
				const name=el.querySelector('.badge-name').getBoundingClientRect(),game=el.querySelector('.badge-game').getBoundingClientRect(),details=el.querySelector('.badge-details');
				return {separated:game.top>=name.bottom,background:getComputedStyle(details).backgroundImage,contained:game.bottom<=details.getBoundingClientRect().bottom};
			});
			assert(layout.separated&&layout.contained&&layout.background.includes('linear-gradient'),'raid details stay on the sticker body, below the nickname');
			await page.locator('#preview').screenshot({path:path.join(output,'sticker-long-raid.png')});
			await page.evaluate(data=>window.testBadge.render({...data,name:'AlbumLepus',game:'Dead by Daylight',viewers:42,description:'Короткое описание стримера',style:{...data.style,stampEnabled:true,stampPosition:'top-left'}}),data);
			await page.locator('#preview').screenshot({path:path.join(output,'sticker-raid.png')});
		}
		await page.evaluate(data=>window.testBadge.render({...data,kind:'command',viewers:0}),data);
		assert.equal(await page.locator('#preview .badge-game').isVisible(),design==='mint');
	}
	assert.equal(JSON.stringify(store.meta('badges:config:123')),saved);
	const badgeSource=await context.newPage();await badgeSource.setViewportSize({width:560,height:560});
	await badgeSource.goto(badges.info().url);
	const overlay=await context.newPage();await overlay.setViewportSize({width:1280,height:720});
	await overlay.goto(badges.clipInfo().url);await overlay.waitForTimeout(400);
	const data={account:'123',kind:'raid',viewers:42,game:'Dead by Daylight',profile:{displayName:'FermionaPlay',avatarUrl:'https://static-cdn.jtvnw.net/avatar.png'},clip:{id:'TestLandscapeClip',title:'Test clip',duration:120}};
	await badges.showcase('friend',data);await overlay.locator('#clip video').waitFor();
	const frameStyle=await overlay.locator('#clip').evaluate(el=>({radius:getComputedStyle(el).borderRadius,shadow:getComputedStyle(el).boxShadow,cover:getComputedStyle(el,'::after').content,ratio:el.clientWidth/el.clientHeight,overflow:getComputedStyle(el).overflow}));
	assert.equal(frameStyle.radius,'42px');assert(frameStyle.shadow.includes('8px')&&frameStyle.shadow.includes('rgb(159, 239, 217)'));assert.equal(frameStyle.cover,'none');assert.equal(frameStyle.overflow,'hidden');assert(Math.abs(frameStyle.ratio-16/9)<.01);
	await overlay.waitForFunction(()=>document.querySelector('#clip video')?.currentTime>.1);
	assert.equal(await overlay.locator('#clip-title').textContent(),'Test clip');
	assert.equal(await overlay.locator('#clip-name').textContent(),'FermionaPlay');
	assert.equal(await overlay.locator('#clip-name').evaluate(el=>getComputedStyle(el).fontSize),'80px');
	for(const size of [{width:1280,height:720},{width:1920,height:1080},{width:640,height:360},{width:320,height:180}]){
		await overlay.setViewportSize(size);await overlay.waitForTimeout(450);
		assert.equal(await overlay.locator('#clip-title').evaluate(el=>getComputedStyle(el).fontSize),size.height>=480?'36px':'28px','clip title uses doubled text size');
		await overlay.evaluate(()=>{document.getElementById('clip-name').textContent='LongStreamerNickname0123456789_ОченьДлинно';fitName();});
		for(const title of ['Название клипа','ОченьДлинноеНазваниеБезПробелов'.repeat(7).slice(0,200),'<img src=x onerror=alert(1)> "Название" & кавычки']){
			await overlay.locator('#clip-title-text').evaluate((el,text)=>el.textContent=text,title);
			const box=await overlay.evaluate(()=>{const label=document.getElementById('clip-title'),a=label.getBoundingClientRect(),b=document.getElementById('clip').getBoundingClientRect();return {half:Math.abs((a.top+a.bottom)/2-b.bottom)<1,contained:a.left>=b.left&&a.right<=b.right+1&&a.bottom<=innerHeight,background:getComputedStyle(label).backgroundColor,html:label.querySelectorAll('img').length};});
			assert(box.half&&box.contained&&box.background==='rgb(255, 255, 255)'&&box.html===0,'caption at '+size.width+': '+JSON.stringify(box));
		}
		await overlay.locator('#clip-title-text').evaluate(el=>el.textContent='Вот это поворот!');
		const nameBounds=await overlay.evaluate(()=>{
			const name=document.getElementById('clip-name'),player=document.querySelector('#clip video'),a=name.getBoundingClientRect(),b=player.getBoundingClientRect();
			return {above:a.bottom<=b.top,contained:a.left>=0&&a.right<=innerWidth,fit:name.scrollWidth<=name.clientWidth+1&&name.scrollHeight<=name.clientHeight+1,neon:getComputedStyle(name).textShadow!=='none',width:name.clientWidth,scroll:name.scrollWidth,font:getComputedStyle(name).fontSize};
		});
		assert(nameBounds.above&&nameBounds.contained&&nameBounds.fit&&nameBounds.neon,'nickname fits outside player: '+size.width+' '+JSON.stringify(nameBounds));
		await overlay.screenshot({path:path.join(output,'clip-name-'+size.width+'.png')});
	}
	await overlay.setViewportSize({width:1280,height:720});await overlay.waitForTimeout(450);
	await overlay.evaluate(()=>{document.getElementById('clip-name').textContent='FermionaPlay';fitName();});
	await badgeSource.locator('#stage .shoutout-badge:not([hidden])').waitFor();
	assert.equal(await badgeSource.locator('#stage').evaluate(el=>el.clientWidth),560);
	assert.equal(await badgeSource.locator('#clip video').count(),0);
	assert.equal(await overlay.locator('#stage .shoutout-badge').isVisible(),false);
	await badgeSource.screenshot({path:path.join(output,'badge-source.png')});
	const videoHandle=await overlay.locator('#clip video').elementHandle();
	badges.showcaseController.save({account:'123',config:{clipBorderWidth:0,clipRadius:0}});
	await overlay.waitForFunction(()=>getComputedStyle(document.getElementById('clip')).boxShadow.endsWith('0px 0px 0px 0px'));
	assert(await videoHandle.evaluate(el=>el.isConnected),'live frame edits do not restart the clip');
	badges.showcaseController.save({account:'123',config:{clipBorderWidth:8,clipRadius:42}});
	await overlay.waitForFunction(()=>getComputedStyle(document.getElementById('clip')).borderRadius==='42px');
	assert.equal(await overlay.locator('#clip iframe, iframe[src*="twitch.tv"]').count(),0);assert.equal(await videoHandle.evaluate(el=>el.controls),false);
	await overlay.screenshot({path:path.join(output,'clip-source.png')});
	badges.cancelShowcase();await overlay.locator('#clip video').waitFor({state:'detached'});
	assert.equal(await overlay.locator('#clip-name').isVisible(),false);
	assert.equal(await overlay.locator('#clip-title').isVisible(),false);
	await badgeSource.locator('#stage .shoutout-badge').waitFor({state:'hidden'});
	for(const mode of ['test','command']){
		if(mode==='test')await badges.showcaseController.test('friend');
		else await badges.showcaseController.show('friend',{kind:'command',clips:true});
		await overlay.locator('#clip video').waitFor();
		assert.equal(await overlay.locator('#stage .shoutout-badge').isVisible(),false,mode+' must show only the clip');assert.equal(await badgeSource.locator('#stage .shoutout-badge').isVisible(),false);
		const playing=await overlay.locator('#clip video').evaluate(el=>({autoplay:el.autoplay,muted:el.muted,controls:el.controls}));
		assert.deepEqual(playing,{autoplay:true,muted:false,controls:false});
		await overlay.screenshot({path:path.join(output,'clip-only-'+mode+'.png')});
		badges.cancelShowcase();await overlay.locator('#clip video').waitFor({state:'detached'});
	}
	badges.build='e'.repeat(64);await badges.showcase('friend',{...data,clip:null});
	await overlay.waitForFunction(()=>document.querySelector('meta[name=badge-build]').content==='e'.repeat(64));
	await badgeSource.locator('#stage .shoutout-badge:not([hidden])').waitFor();
	assert.deepEqual(errors,[]);
	console.log(JSON.stringify({ok:true,presets:7,responsiveWidths:6,separateSources:true,defaults:true,clipFrame:true,nativePlayback:true,titleBubble:true,sixCommandExamples:true,clipOnlyTestAndCommand:true,manualClipTest:true,stickerRaidLayout:true,frameAndCommandPersist:true,nativeVideoLifecycle:true,oldSourceReload:true,savedThemesPreserved:true,liveTwitchPlayback:false}));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();badges.close();store.close();});
