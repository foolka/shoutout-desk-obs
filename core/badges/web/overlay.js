const stage=document.getElementById('stage'),scene=document.getElementById('scene'),clip=document.getElementById('clip');
const badge=new BadgeView(stage),key=location.pathname.split('/').pop();
const client=crypto.randomUUID(),build=document.querySelector('meta[name="badge-build"]').content;
const clipSource=location.pathname.startsWith('/clips/');
const clipName=document.getElementById('clip-name');
const clipTitle=document.getElementById('clip-title'),clipTitleText=document.getElementById('clip-title-text');
let last='',clipTimer,clipController,clipRun=0,failures=0;

// Each source fits its own OBS browser canvas; scene transforms belong to OBS.
function layout(value={}) {
	const size=Math.min(innerWidth,innerHeight),border=value.clipBorderWidth??4;
	const heading=Math.max(innerHeight>=480?128:40,border+40),footer=innerHeight>=480?64:50;
	const width=Math.max(0,Math.min(innerWidth-border*2,(innerHeight-heading-footer-border*2)*16/9)),height=width*9/16;
	const left=(innerWidth-width)/2,top=(innerHeight-height-heading-footer)/2+heading,inset=Math.min(20,width/16);
	Object.assign(stage.style,{left:(innerWidth-size)/2+'px',top:(innerHeight-size)/2+'px',width:size+'px',height:size+'px'});
	Object.assign(clip.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
	Object.assign(clipName.style,{left:left+'px',top:top-heading+'px',width:width+'px',height:heading-border-8+'px'});
	Object.assign(clipTitle.style,{left:left+inset+'px',top:top+height+'px',maxWidth:Math.max(0,Math.min(800,width-inset*2))+'px'});
	clip.style.setProperty('--clip-radius',(value.clipRadius??24)+'px');
	clip.style.setProperty('--clip-border-width',(value.clipBorderWidth??4)+'px');
	clip.style.setProperty('--clip-border-color',value.clipBorderColor??'#80d8c0');
	clipName.style.setProperty('--clip-border-color',value.clipBorderColor??'#80d8c0');
	fitName();
}

// Fit long display names above the video.
function fitName(){
	clipName.style.fontSize='80px';clipName.style.whiteSpace='nowrap';
	if(clipName.hidden)return;
	const available=Math.max(1,clipName.clientWidth-32),needed=clipName.scrollWidth-32;
	let size=Math.min(80,80*available/Math.max(1,needed),(clipName.clientHeight-4)/1.2);
	if(size<12){
		clipName.style.whiteSpace='normal';
		size=Math.min(12,160*available/Math.max(1,needed),(clipName.clientHeight-4)/2.4);
	}
	clipName.style.fontSize=Math.max(6,size)+'px';
}

// Release the decoder and network request on cancellation, reload or connection loss.
function stopClip(){
	clipRun++;clearTimeout(clipTimer);clipController?.abort();clipController=null;
	const video=clip.querySelector('video');if(video){video.pause();video.removeAttribute('src');video.load();}
	clip.replaceChildren();clip.hidden=true;clipName.hidden=true;clipName.textContent='';clipTitle.hidden=true;clipTitleText.textContent='';
}

// Acknowledgments are scoped to the live source owner and are idempotent on the server.
async function report(event,status,reason,started){
	for(let attempt=0;attempt<2;attempt++){
		try{await fetch('/api/clip-playback/'+key,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client,build,id:event.id,status,reason,started}),signal:AbortSignal.timeout(3000)});return;}catch{}
	}
}

// MediaError distinguishes network and decoding failures without sending browser text.
function playerReason(video,error){
	if(error?.name==='NotAllowedError')return 'autoplay';
	// Classify explicit codec failures only; the browser's raw message may contain a URL.
	if(/unsupported (?:video |audio )?codec|codec (?:is )?not supported/i.test(video.error?.message||''))return 'codec';
	return ['player','aborted','network','decode','unsupported'][video.error?.code]||'player';
}

// Reattempts arrive on the ordinary source poll, with a separate playback ID.
async function playClip(event,elapsed) {
	stopClip();
	if(!clipSource||!event.clip||elapsed>5000||sessionStorage.getItem('clip-played')===event.id)return;
	const run=clipRun,controller=clipController=new AbortController();
	const active=()=>run===clipRun;
	let started=false,lastTime=-1,video;
	const fail=reason=>{if(active()){void report(event,'error',reason,started);stopClip();}};
	const deadline=performance.now()+Math.min(19000,event.loadDeadline-event.startsAt-400)-elapsed;
	const watchdog=()=>{clearTimeout(clipTimer);clipTimer=setTimeout(()=>fail('stalled'),15000);};
	sessionStorage.setItem('clip-played',event.id);
	clipTimer=setTimeout(()=>fail('source_error'),Math.max(1,deadline-performance.now()));
	try{
		const response=await fetch('/api/clip-media/'+key+'?'+new URLSearchParams({client,build,id:event.id}),{cache:'no-store',signal:controller.signal});
		if(!active())return;if(!response.ok)throw Error('Video unavailable');const media=await response.json();if(!active())return;
		clearTimeout(clipTimer);
		clipTimer=setTimeout(()=>fail('startup_timeout'),Math.max(1,Math.min(8500,deadline-performance.now())));
		video=document.createElement('video');video.className='b-scene__player';video.title=event.clip.title||'Клип Twitch';
		video.autoplay=true;video.playsInline=true;video.controls=false;video.muted=false;video.volume=1;video.preload='auto';
		video.disablePictureInPicture=true;video.disableRemotePlayback=true;video.setAttribute('controlslist','nodownload nofullscreen noremoteplayback');
		video.addEventListener('contextmenu',event=>event.preventDefault());
		video.addEventListener('loadedmetadata',()=>{
			if(!active())return;
			if(!video.videoWidth||!video.videoHeight)fail('dimensions');
			else if(video.videoWidth<video.videoHeight)fail('portrait');
		});
		video.addEventListener('playing',()=>{
			if(!active()||started)return;started=true;clearTimeout(clipTimer);
			clip.hidden=false;clipName.textContent=event.name||event.login;clipName.hidden=false;fitName();void report(event,'playing');
			clipTitleText.textContent=String(event.clip.title||'').trim();clipTitle.hidden=!clipTitleText.textContent;
			watchdog();
		});
		video.addEventListener('timeupdate',()=>{
			if(active()&&started&&video.currentTime>lastTime){lastTime=video.currentTime;watchdog();}
		});
		video.addEventListener('ended',()=>{if(active()){void report(event,'ended');stopClip();}});
		video.addEventListener('error',()=>fail(playerReason(video)));clip.append(video);video.src=media.url;await video.play();
	}catch(error){if(active())fail(video?playerReason(video,error):'source_error');}
}

async function poll(){
  try{
    const response=await fetch((clipSource?'/api/clips/':'/api/view/')+key+'?'+new URLSearchParams({client,build}),{cache:'no-store',signal:AbortSignal.timeout(3000)});
    if(!response.ok)throw Error('Unavailable');const data=await response.json(),event=data.event;failures=0;
    if(data.build&&data.build!==build){stopClip();location.reload();return;}
    layout(data.layout);
    if(!event){badge.hide();stopClip();last='';}
    else if(event.id!==last){last=event.id;const elapsed=Math.max(0,data.now-event.startsAt);clipSource?badge.hide():badge.play(event,elapsed);playClip(event,elapsed);}
  }catch{if(++failures>=2){badge.hide();stopClip();last='';}}
  setTimeout(poll,350);
}
addEventListener('pagehide',stopClip);
poll();
