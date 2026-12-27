const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {resolveClip,mediaUrl}=require('./clip-media.cjs');
const {CLIP_CDNS}=require('./diagnostic-schema.cjs');
const MAX_BYTES=512*1024*1024;
const PREFIX=4096;

// Only one explicit byte interval can reach the CDN. Never forward browser headers.
function validRange(range){
	if(range===undefined)return true;
	const match=/^bytes=(\d{1,15})-(\d{0,15})$/.exec(range);
	return !!match&&(!match[2]||Number(match[2])>=Number(match[1]));
}

// Clip URLs come exclusively from the resolver, not from a browser parameter.
function request(fetchImpl,url,range,signal){
	return fetchImpl(url.href,{redirect:'error',credentials:'omit',signal,
		headers:{'Accept-Encoding':'identity',...(range?{Range:range}:{})}});
}

// Only uncompressed MP4 data and a matching response range may be served locally.
function inspect(response,range){
	const http=response.status,h=response.headers;
	if(http!==200&&http!==206)return 'cdn_http';
	const mime=h.get('content-type')?.split(';')[0].trim().toLowerCase();
	if(!response.body||!['application/octet-stream','video/mp4','binary/octet-stream','application/mp4'].includes(mime)||
		(h.get('content-encoding')||'identity')!=='identity')return 'cdn_format';
	const size=h.get('content-length');
	if(size!==null&&(!/^\d+$/.test(size)||Number(size)<1||Number(size)>MAX_BYTES))return 'cdn_range';
	if(http===200)return !range||range.startsWith('bytes=0-')?'ok':'cdn_range';
	const parts=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(h.get('content-range'));
	if(!range||!parts)return 'cdn_range';
	const [,start,end,total]=parts.map(Number),[first,last]=range.slice(6).split('-');
	return total<=MAX_BYTES&&start===Number(first)&&end>=start&&end<total&&
		(!last||end<=Number(last))&&(size===null||Number(size)===end-start+1)?'ok':'cdn_range';
}

// Inspect the first box, cancelling the body even when the edge ignores Range.
async function isMp4(body){
	const reader=body.getReader(),header=Buffer.alloc(12);
	let offset=0;
	try{
		while(offset<header.length){
			const {value,done}=await reader.read();
			if(done)return false;
			offset+=Buffer.from(value.buffer,value.byteOffset,value.byteLength).copy(header,offset);
		}
		return ['ftyp','moov','mdat','free','wide','styp','moof'].includes(header.toString('ascii',4,8));
	}finally{await reader.cancel().catch(()=>{});}
}

// A short probe is advisory: OBS may have a working path even if the app does not.
async function probeClip(value,{fetchImpl=fetch,signal}={}){
	const url=mediaUrl(value);
	if(!url)throw Error('Invalid media host');
	const cdn=CLIP_CDNS.includes(url.hostname)?url.hostname:'twitchcdn.net';
	const range='bytes=0-'+(PREFIX-1),timeout=AbortSignal.timeout(2200);
	let probeHttp=0,probe;
	try{
		const response=await request(fetchImpl,url,range,signal?AbortSignal.any([signal,timeout]):timeout);
		probeHttp=response.status;
		probe=inspect(response,range);
		if(probe==='ok'){
			if(!await isMp4(response.body))probe='cdn_format';
		}else await response.body?.cancel().catch(()=>{});
	}catch{
		probe=timeout.aborted?'cdn_timeout':'cdn_network';
	}
	return {cdn,probe,probeHttp};
}

// Resolve just before playback. The signed URL stays in memory for this attempt.
async function prepareClip(id,options={}){
	const media=await resolveClip(id,options);
	return {...media,...await probeClip(media.url,options)};
}

// A relay lives only for the owner of one attempt. Seeking cancels redundant reads.
class ClipRelay {
	constructor(value,signal,fetchImpl=fetch){
		this.url=mediaUrl(value);
		this.signal=signal;
		this.fetchImpl=fetchImpl;
		this.active=new Set();
	}
	// Relay bytes with backpressure, no disk cache and no upstream redirects or cookies.
	async serve(req,res,event){
		const range=req.headers.range;
		if(!validRange(range)){res.writeHead(416);res.end();return;}
		if(!this.url||this.signal.aborted||this.active.size>=3){res.writeHead(409);res.end();return;}
		const abort=new AbortController();
		this.active.add(abort);
		const signal=AbortSignal.any([abort.signal,this.signal]);
		let timedOut=false,timer,upstream;
		const refresh=()=>{
			clearTimeout(timer);
			timer=setTimeout(()=>{timedOut=true;abort.abort();},6500);
			timer.unref();
		};
		const disconnect=()=>abort.abort();
		res.on('close',disconnect);
		refresh();
		try{
			upstream=await request(this.fetchImpl,this.url,range,signal);
			signal.throwIfAborted();
			event.http=upstream.status;
			const verdict=inspect(upstream,range);
			if(verdict!=='ok'){
				event.mediaError=verdict;
				await upstream.body?.cancel().catch(()=>{});
				res.writeHead(502);res.end();return;
			}
			event.mediaError=null;
			const headers={'Content-Type':'video/mp4','Cross-Origin-Resource-Policy':'same-origin'};
			if(upstream.status===206){
				headers['Accept-Ranges']='bytes';
				headers['Content-Range']=upstream.headers.get('content-range');
			}
			const length=upstream.headers.get('content-length');
			if(length)headers['Content-Length']=length;
			res.writeHead(upstream.status,headers);
			let received=0;
			const bound=new Transform({
				transform(chunk,encoding,callback){
					received+=chunk.length;refresh();
					if(received>MAX_BYTES){event.mediaError='cdn_range';callback(Error('Oversized media'));return;}
					callback(null,chunk);
				}
			});
			const stream=Readable.fromWeb(upstream.body);
			stream.once('error',()=>{if(!signal.aborted&&!res.destroyed)event.mediaError='cdn_network';});
			await pipeline(stream,bound,res,{signal});
		}catch{
			if(!this.signal.aborted){
				if(timedOut)event.mediaError='cdn_timeout';
				else if(!abort.signal.aborted)event.mediaError||='cdn_network';
			}
			if(!res.headersSent&&!res.destroyed){res.writeHead(502);res.end();}
			else if(!res.destroyed)res.destroy();
		}finally{
			clearTimeout(timer);this.active.delete(abort);res.off('close',disconnect);abort.abort();
		}
	}
}
module.exports={prepareClip,probeClip,ClipRelay};
