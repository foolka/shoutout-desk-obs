const MINUTE=60000,DAY=86400000,EARLIEST=Date.UTC(2011,0,1);

// Send the default window explicitly so existing bridges use the same dates.
function recentClipWindow(end=Date.now()){return {start:end-60*DAY,end};}

// A modifier chooses one exact rank, or an unbiased draw from the complete catalog.
function selection(modifier=''){
	if(!modifier)return {mode:'default'};
	const named=/^\[([\s\S]+)\]$/u.exec(modifier);
	if(named){const title=named[1].trim();if(!title||title.length>200)throw Error('Название клипа: от 1 до 200 символов в квадратных скобках.');return {mode:'title',title};}
	if(modifier.toLowerCase()==='-all')return {mode:'all'};
	const match=/^-top([1-9]\d{0,4})(?:-([1-9]\d{0,4}))?$/i.exec(modifier);
	if(!match||Number(match[1])>10000||Number(match[2]||0)>36500)throw Error('Модификатор: -all, -top3 или -top1-30.');
	return {mode:'top',rank:Number(match[1]),days:Number(match[2]||0)};
}

// Compare the complete title without guessing, tolerating only case and whitespace.
function titleKey(value){return String(value||'').normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase();}

// Keep pagination inputs bounded before they reach either Twitch connection.
function clipQuery(args){
	const query=new URLSearchParams({first:String(args.limit??10)});
	if(!Number.isInteger(args.limit??10)||(args.limit??10)<1||(args.limit??10)>100)throw Error('Некорректный размер страницы клипов.');
	if(args.after){if(typeof args.after!=='string'||args.after.length>2000)throw Error('Некорректная страница клипов.');query.set('after',args.after);}
	if(args.start!==undefined||args.end!==undefined){
		if(!Number.isSafeInteger(args.start)||!Number.isSafeInteger(args.end)||args.start<EARLIEST||args.end<=args.start)throw Error('Некорректный период клипов.');
		query.set('started_at',new Date(args.start).toISOString());query.set('ended_at',new Date(args.end).toISOString());
	}else if(args.recent){const {start,end}=recentClipWindow();query.set('started_at',new Date(start).toISOString());query.set('ended_at',new Date(end).toISOString());}
	return query;
}

// Date partitions avoid Twitch's approximately 1000-item cap; partial catalogs never count as all.
class ClipCatalog{
	constructor({call,now=Date.now}){this.call=call;this.now=now;this.cache=new Map();this.generation=0;}
	clear(){this.generation++;this.cache.clear();}
	async load(login,account,choice,current){
		const key=JSON.stringify([account,login,choice]),cached=this.cache.get(key);
		if(cached&&cached.until>this.now())return cached.value;
		const generation=this.generation;
		const job=this.collect(login,account,choice,()=>generation===this.generation&&current());
		this.cache.set(key,{until:this.now()+120000,value:job});
		while(this.cache.size>4)this.cache.delete(this.cache.keys().next().value);
		try{return await job;}catch(error){if(this.cache.get(key)?.value===job)this.cache.delete(key);throw error;}
	}
	async collect(login,account,choice,current){
		const deadline=this.now()+180000,rows=new Map();let requests=0;
		const page=async(args)=>{
			if(!current())throw Error('Подготовка клипа отменена.');
			if(++requests>512||this.now()>deadline)throw Error('Полная выборка клипов слишком велика. Укажите период через -topN-дни.');
			const response=await this.call('showcase-clips',{login,account,limit:100,...args});
			if(!current())throw Error('Подготовка клипа отменена.');
			if(response?.status!=='ok'||!Array.isArray(response.clips))throw Error(response?.detail||'Не удалось получить клипы Twitch.');
			if(response.catalogVersion!==1)throw Error('Обновите связку Streamer.bot кнопкой настройки в приложении.');
			return response;
		};
		const add=list=>{
			for(const clip of list)if(clip&&typeof clip.id==='string')rows.set(clip.id,clip);
			if(rows.size>100000)throw Error('Полная выборка превышает 100000 клипов. Укажите период через -topN-дни.');
		};
		const end=Math.ceil(this.now()/MINUTE)*MINUTE,start=choice.days?Math.max(EARLIEST,end-choice.days*DAY):EARLIEST;
		const range=async(from,to)=>{
			let after='',count=0;const cursors=new Set(),found=[];
			do{
				const result=await page({start:from,end:to,after});found.push(...result.clips);count+=result.clips.length;
				after=result.cursor||'';
				if(count>=900){
					const middle=Math.floor((from+to)/2/MINUTE)*MINUTE;
					if(middle<=from||middle>=to)throw Error('Twitch ограничил выборку в одной минуте; полный список недоступен.');
					await range(from,middle);await range(middle,to);return;
				}
				if(after&&cursors.has(after))throw Error('Twitch повторил страницу клипов.');
				cursors.add(after);
			}while(after);
			add(found);
		};
		if(choice.mode==='top'&&choice.rank<=800){
			let after='';const cursors=new Set();
			do{
				const result=await page({...(choice.days?{start,end}:{}),after});add(result.clips);after=result.cursor||'';
				if(after&&cursors.has(after))throw Error('Twitch повторил страницу клипов.');cursors.add(after);
			}while(after&&rows.size<choice.rank);
		}else await range(start,end);
		return [...rows.values()].sort((a,b)=>(Number(b.view_count)||0)-(Number(a.view_count)||0)||String(a.id).localeCompare(String(b.id)));
	}
}
module.exports={selection,titleKey,recentClipWindow,clipQuery,ClipCatalog};
