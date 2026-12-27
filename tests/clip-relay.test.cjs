const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {probeClip}=require('../core/clip-relay.cjs');
const {Diagnostics,buildReport}=require('../core/diagnostics.cjs');
const {Store}=require('../core/store.cjs');
const {validReport}=require('../core/diagnostic-schema.cjs');

const url='https://production.assets.clips.twitchcdn.net/clip.mp4?sig=secret';
const mp4=Buffer.from('0000ftypisom');
test('short probe tolerates split headers, stops ignored ranges and classifies errors without leaking data',async()=>{
	let cancelled=false;
	const stream=new ReadableStream({
		start(controller){controller.enqueue(mp4.subarray(0,5));controller.enqueue(mp4.subarray(5));},
		cancel(){cancelled=true;}
	});
	const result=await probeClip(url,{fetchImpl:async(value,options)=>{
		assert.equal(value,url);assert.equal(options.redirect,'error');
		assert.deepEqual(options.headers,{'Accept-Encoding':'identity',Range:'bytes=0-4095'});
		return new Response(stream,{headers:{'Content-Type':'application/octet-stream'}});
	}});
	assert.deepEqual(result,{probe:'ok',probeHttp:200,cdn:'production.assets.clips.twitchcdn.net'});
	assert(cancelled);
	for(const [reply,reason] of [
		[new Response('forbidden',{status:403}),'cdn_http'],
		[new Response('not video'),'cdn_format'],
		[new Response('<html>no</html>',{headers:{'Content-Type':'video/mp4'}}),'cdn_format'],
		[new Response(mp4,{status:206,headers:{'Content-Type':'video/mp4','Content-Range':'bytes 3-14/20'}}),'cdn_range'],
		[null,'cdn_network']
	]){
		const details=await probeClip(url,{fetchImpl:async()=>{if(!reply)throw Error(url);return reply;}});
		assert.equal(details.probe,reason);
		assert(!JSON.stringify(details).includes('secret'));
	}
	await assert.rejects(probeClip('https://localhost/clip'),/Invalid media host/);
	const unknown=await probeClip('https://unlisted.twitchcdn.net/file',{fetchImpl:async()=>new Response(null,{status:404})});
	assert.equal(unknown.cdn,'twitchcdn.net');
});

test('extended clip diagnostics whitelist domain, route and probe; legacy events remain readable',t=>{
	const root=fs.mkdtempSync(path.join(os.tmpdir(),'shoutout-cdn-'));
	const store=new Store(path.join(root,'shoutouts.sqlite'));
	t.after(()=>{store.close();fs.rmSync(root,{recursive:true,force:true});});
	store.rememberAccount('123','test_channel');
	const now=Date.now(),log=new Diagnostics(root,()=>now);
	const old={login:'user_test',clipId:'MyClip',status:'playing',quality:720,elapsedMs:200,tries:1,http:0,reason:'none'};
	const next={...old,status:'fallback',reason:'unsupported',cdn:'d1ndex63qxojbr.cloudfront.net',transport:'direct',probe:'ok',probeHttp:206};
	log.clip('123',old);log.clip('123',{...next,url,message:url});
	log.clip('123',{...next,cdn:url});
	const report=buildReport({root,product:'desktop',version:'0.10.8',hours:1,now});
	assert(validReport(report,now));
	const clips=report.events.filter(e=>e.type==='clip');assert.equal(clips.length,2);
	const extended=clips.find(e=>e.status==='fallback');
	assert.equal(extended.probeHttp,206);assert.equal(extended.cdn,next.cdn);
	for(const patch of [{cdn:url},{cdn:'evil.twitchcdn.net'},{transport:'https'},{probeHttp:900},{probe:'secret'},{url}]){
		assert(!validReport({...report,events:[{...extended,...patch}]},now));
	}
	for(const key of ['cdn','probe','transport','probeHttp']){
		const partial={...extended};delete partial[key];
		assert(!validReport({...report,events:[partial]},now));
	}
	assert(!JSON.stringify(report).includes('secret'));
	const dir=path.join(root,'diagnostics');
	for(const name of fs.readdirSync(dir))assert(!fs.readFileSync(path.join(dir,name),'utf8').includes('secret'));
});
