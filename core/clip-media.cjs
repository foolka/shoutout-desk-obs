const CDN_HOSTS=new Set(['d1ndex63qxojbr.cloudfront.net','d2nvs31859zcd8.cloudfront.net','d1mhjrowxxagfy.cloudfront.net','clips-media-assets2.twitch.tv']);
const CLIP_ID=/^[a-zA-Z0-9_-]{1,200}$/;

// Only public Twitch media hosts are accepted; never forward OAuth or cookies to a CDN.
function mediaUrl(value){
	try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&(CDN_HOSTS.has(url.hostname)||url.hostname.endsWith('.twitchcdn.net'))?url:null;}catch{return null;}
}

// Anonymous public playback metadata, isolated from the broadcaster's Helix credentials.
async function resolveClip(id,{fetchImpl=fetch}={}){
	if(!CLIP_ID.test(id||''))throw Error('Некорректный клип.');
	let response,data;
	try{
		response=await fetchImpl('https://gql.twitch.tv/gql',{method:'POST',headers:{'Client-ID':'ue6666qo983tsx6so1t0vnawi233wa','Content-Type':'text/plain;charset=UTF-8'},
			body:JSON.stringify([{operationName:'ShareClipRenderStatus',variables:{slug:id},extensions:{persistedQuery:{version:1,sha256Hash:'2db6a3b20eabf510bd3cf465ae2408834b59eb6b8af89ca73ab1486cacecfb63'}}}]),
			redirect:'error',signal:AbortSignal.timeout(12000)});
		if(!response.ok)throw Error('http');
		const reader=response.body?.getReader();
		if(reader){
			let size=0;const chunks=[];
			try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2000000)throw Error('size');chunks.push(value);}}
			finally{await reader.cancel();}
			data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
		}else data=await response.json();
	}catch{throw Error('Не удалось получить публичное видео Twitch. Попробуйте другой клип.');}
	const clip=data?.[0]?.data?.clip;
	if(data?.[0]?.errors?.length||!clip||clip.slug!==id)throw Error('Twitch не предоставил доступ к видео этого клипа.');
	const token=clip.playbackAccessToken;
	if(typeof token?.signature!=='string'||!token.signature||typeof token.value!=='string'||!token.value)throw Error('Twitch не предоставил доступ к видео этого клипа.');
	const candidates=(clip.assets||[]).filter(asset=>Number(asset.aspectRatio)>=1)
		.flatMap(asset=>(asset.videoQualities||[]).map(value=>({...value,aspectRatio:Number(asset.aspectRatio)})))
		.filter(value=>mediaUrl(value.sourceURL)&&Number.isFinite(Number(value.quality))&&Number(value.quality)>0)
		.sort((a,b)=>Number(b.quality)-Number(a.quality)||Number(b.frameRate)-Number(a.frameRate));
	const chosen=candidates.find(value=>Number(value.quality)<=1080)||candidates.at(-1);
	if(!chosen)throw Error('У клипа нет доступного горизонтального видео.');
	const url=mediaUrl(chosen.sourceURL);url.searchParams.set('sig',token.signature);url.searchParams.set('token',token.value);
	return {url:url.href,quality:Number(chosen.quality),aspectRatio:chosen.aspectRatio};
}
module.exports={resolveClip,mediaUrl};
