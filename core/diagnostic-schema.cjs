const HOURS = [1, 24, 168];
const MAX_BYTES = 524288;
const MAX_EVENTS = 1800;
const AUTH = ['unknown','signed_out','restoring','ready','authorizing','retrying','reauth_required'];
const STATUS = ['unknown','queued','sending','sent','failed','uncertain','cancelled','confirmed',
  'connected','disconnected','live','offline','enabled','paused',...AUTH];
const REASONS = ['none','cooldown','expired','removed','restart','paused','offline','connection',
  'already_sent','rate_limit','timeout','other','FILES_MISSING','PROFILE_ACCESS','PROFILE_LOCKED',
  'PROFILE_DATABASE','PROFILE_INVALID','WORKER_CRASH','LAUNCH_FAILED','PROCESS_EXIT','HISTORY_UNAVAILABLE','LOG_LIMIT'];
const CLIP_CDNS = ['d1ndex63qxojbr.cloudfront.net','d2nvs31859zcd8.cloudfront.net','d1mhjrowxxagfy.cloudfront.net',
  'clips-media-assets2.twitch.tv','production.assets.clips.twitchcdn.net','twitchcdn.net'];
const CDN_ERRORS = ['cdn_http','cdn_network','cdn_timeout','cdn_format','cdn_range'];
const CLIP_STATUS = ['retry','replacement','playing','ended','failed','chat_failed','fallback'];
const CLIP_REASONS = ['none','metadata_http','metadata_network','metadata_timeout','unavailable',
  'no_landscape','source_error','startup_timeout','stalled','aborted','network','decode',
  'unsupported','autoplay','player','chat','dimensions','portrait','codec',...CDN_ERRORS];
function exact(value, keys) {
  return value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
}
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const deliveryKeys=['cdn','transport','probe','probeHttp'];
// A mixed journal can contain old clips, but never partial or untrusted delivery details.
function validClipDetails(e) {
  if(deliveryKeys.some(key=>Object.hasOwn(e,key))&&!(
    CLIP_CDNS.includes(e.cdn)&&['direct','local'].includes(e.transport)&&
    (e.probe==='ok'||CDN_ERRORS.includes(e.probe))&&(e.probeHttp===0||integer(e.probeHttp,100,599))
  ))return false;
  return CLIP_STATUS.includes(e.status) && CLIP_REASONS.includes(e.reason) &&
    integer(e.quality,0,10000) && integer(e.elapsedMs,0,900000) && integer(e.tries,1,10) &&
    (e.http===0 || integer(e.http,100,599));
}
// Only clip events use this shape. Legacy codes remain shared across event types.
function validClip(e,from,to) {
  const fields=['at','type','status','subject','clipId','reason','quality','elapsedMs','tries','http'];
  return (exact(e,fields)||exact(e,[...fields,...deliveryKeys])) &&
    integer(e.at,from,to) && typeof e.subject==='string' && /^u_[a-f0-9]{12}$/.test(e.subject) &&
    typeof e.clipId==='string' && /^c_[a-f0-9]{12}$/.test(e.clipId) && validClipDetails(e);
}
// Preserve the original schema-1 rules for every non-clip event.
function validLegacyEvent(e,from,to) {
  return exact(e,['at','type','status','subject','reason','tries','retryAt']) &&
    integer(e.at,from,to) && ['attempt','confirmation','connection','stream','automation','auth','worker','diagnostic'].includes(e.type) &&
    STATUS.includes(e.status) && typeof e.subject==='string' && (e.subject===''||/^u_[a-f0-9]{12}$/.test(e.subject)) && REASONS.includes(e.reason) &&
    integer(e.tries,0,100000) && integer(e.retryAt,0,to+604800000);
}
function validReport(r, now=Date.now()) {
  if(!exact(r,['schema','id','product','version','channel','hours','from','to','availableFrom','truncated','state','events']))return false;
  if(r.schema!==1||typeof r.id!=='string'||!/^\w{8}-\w{4}-4\w{3}-[89ab]\w{3}-\w{12}$/.test(r.id)||!/^[a-z0-9-]+$/.test(r.id))return false;
  if(!['desktop','obs'].includes(r.product)||typeof r.version!=='string'||typeof r.channel!=='string'||!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(r.version)||!/^[a-z0-9_]{1,25}$/.test(r.channel))return false;
  if(!HOURS.includes(r.hours)||!integer(r.to,1577836800000,now+300000)||r.from!==r.to-r.hours*3600000)return false;
  if(!integer(r.availableFrom,r.from,r.to)||typeof r.truncated!=='boolean')return false;
  const s=r.state;
  if(!exact(s,['provider','connected','live','enabled','auth','queue','people','cooldownHours']))return false;
  if(!['direct','bot'].includes(s.provider)||!AUTH.includes(s.auth)||!['connected','live','enabled'].every(k=>typeof s[k]==='boolean'))return false;
  if(!integer(s.queue,0,100000)||!integer(s.people,0,100000)||!integer(s.cooldownHours,1,168))return false;
  if(!Array.isArray(r.events)||r.events.length>MAX_EVENTS)return false;
  for(const e of r.events){
    const validate=e?.type==='clip'?validClip:validLegacyEvent;
    if(!validate(e,r.from,r.to))return false;
  }
  return true;
}
module.exports={HOURS,MAX_BYTES,MAX_EVENTS,AUTH,STATUS,REASONS,CLIP_CDNS,validClipDetails,validReport};
