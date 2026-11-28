const fs=require('node:fs'),path=require('node:path');
const url='https://production.assets.clips.twitchcdn.net/isolated-playback.mp4';
const resolveMedia=async()=>({url,quality:180,aspectRatio:16/9});

// Synthetic video and audio stay inside the browser's request interceptor.
async function installMedia(context){
	const bytes=fs.readFileSync(path.join(__dirname,'../tests/fixtures/clip-playback.mp4'));
	await context.route(url,route=>{
		const range=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'');
		const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(bytes.length-1,Number(range[2])):bytes.length-1;
		return route.fulfill({status:range?206:200,contentType:'video/mp4',headers:{'Access-Control-Allow-Origin':'*','Accept-Ranges':'bytes',...(range?{'Content-Range':`bytes ${start}-${end}/${bytes.length}`}:{})},body:bytes.subarray(start,end+1)});
	});
}
module.exports={resolveMedia,installMedia};
