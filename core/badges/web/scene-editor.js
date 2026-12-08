(() => {
	let initialized=false,config,changed=false,account,revision=0,baseRevision,saving=false;
	const controls=new Map(),viewport=$('scene-viewport'),clipRoot=$('scene-clip');
	const dimensions=[['clipRadius','Скругление клипа, px',0,160],['clipBorderWidth','Толщина рамки клипа, px',0,24]];

	// Preview the frame at the default clip source size, without a shared scene editor.
	function paint() {
		if(!config)return;
		const scale=viewport.clientWidth/1280,border=config.clipBorderWidth;
		const heading=128,footer=64,width=Math.min(1280-border*2,(720-heading-footer-border*2)*16/9),height=width*9/16;
		const left=(1280-width)/2,top=(720-height-heading-footer)/2+heading;
		Object.assign(clipRoot.style,{left:left*scale+'px',top:top*scale+'px',width:width*scale+'px',height:height*scale+'px'});
		Object.assign($('scene-clip-name').style,{left:left*scale+'px',top:(top-heading)*scale+'px',width:width+'px',height:heading-border-8+'px',transform:'scale('+scale+')',transformOrigin:'top left'});
		$('scene-clip-name').style.setProperty('--clip-border-color',config.clipBorderColor);
		Object.assign($('scene-clip-title').style,{left:(left+20)*scale+'px',top:(top+height)*scale+'px',maxWidth:Math.min(800,width-40)+'px',transform:'scale('+scale+') translateY(-50%)',transformOrigin:'top left'});
		clipRoot.style.setProperty('--clip-radius',config.clipRadius*scale+'px');
		clipRoot.style.setProperty('--clip-border-width',border*scale+'px');
		clipRoot.style.setProperty('--clip-border-color',config.clipBorderColor);
		for(const [key,input] of controls)if(document.activeElement!==input&&input.value!==''&&input.validity.valid)input.value=config[key];
	}

	// Keep unsaved frame and command changes visible until explicitly saved.
	function mark(){changed=true;revision++;$('scene-status').textContent='Есть изменения';EditorGuard.refresh();}
	// Examples follow the configured command and remain plain text when copied.
	function commandReference(){
		const command=$('scene-command').value.trim()||'!srs';
		for(const row of document.querySelectorAll('[data-command-suffix]'))row.querySelector('.b-scene-editor__command').textContent=command+(row.hasAttribute('data-command-no-login')?'':' @ник')+row.dataset.commandSuffix;
	}
	window.initSceneEditor=data=>{
		if(initialized||!data.showcase)return;initialized=true;account=data.account;baseRevision=data.showcase.revision;config=structuredClone(data.showcase.config);
		$('clip-source-url').value=data.clips.url;
		$('clip-copy').onclick=()=>void copyCustom(data.clips.url);
		for(const [key,label,min,max] of dimensions){
			const wrapper=document.createElement('label');wrapper.textContent=label;
			const input=document.createElement('input');input.type='number';input.id='scene-'+key;input.min=min;input.max=max;input.step=1;input.value=config[key];input.required=true;
			input.addEventListener('input',()=>{mark();if(input.value===''||!input.validity.valid)return;config[key]=Number(input.value);paint();});
			wrapper.append(input);$('scene-fields').append(wrapper);controls.set(key,input);
		}
		const colorLabel=document.createElement('label');colorLabel.textContent='Цвет рамки клипа';
		const color=document.createElement('input');color.type='color';color.id='scene-clipBorderColor';color.value=config.clipBorderColor;
		color.addEventListener('input',()=>{config.clipBorderColor=color.value;mark();paint();});
		colorLabel.append(color);$('scene-fields').append(colorLabel);controls.set('clipBorderColor',color);
		$('scene-command').value=config.command;$('scene-allowed').value=config.allowed.join(', ');$('scene-auto-raid').checked=config.autoRaid;
		$('scene-blocked-words').value=config.blockedTitleWords.join('\n');
		$('scene-command').addEventListener('input',commandReference);commandReference();
		for(const button of document.querySelectorAll('.js-command-copy'))button.onclick=()=>void copyCustom(button.closest('[data-command-suffix]').querySelector('.b-scene-editor__command').textContent);
		for(const id of ['scene-command','scene-allowed','scene-auto-raid','scene-blocked-words'])$(id).addEventListener('input',mark);
		new ResizeObserver(paint).observe(viewport);paint();
		$('scene-status').textContent=data.showcase.status||'';
		setInterval(async()=>{try{const value=await api('showcase');if(!changed)$('scene-status').textContent=value.status||'';}catch{}},5000);
	};
	// All clip settings participate in the same close confirmation as badge edits.
	function validate(){
		const field=[...controls.values()].find(input=>!input.validity.valid);
		if(field)return {field,message:'Проверьте выделенное поле: '+field.validationMessage};
		if(!/^![\p{L}\p{N}_-]{1,30}$/u.test($('scene-command').value.trim()))return {field:$('scene-command'),message:'Команда: ! и до 30 букв или цифр, без пробелов.'};
		const words=$('scene-blocked-words').value.split(/\r?\n/u).map(word=>word.trim()).filter(Boolean);
		if(words.length>100||words.some(word=>word.length>80))return {field:$('scene-blocked-words'),message:'ЧС названий: до 100 строк, каждая до 80 символов.'};
		return null;
	}
	async function save(){
		if(!config)return;
		if(saving)throw Error('Сохранение клипов ещё не завершено.');
		const invalid=validate();if(invalid){EditorGuard.invalidField(invalid.field,invalid.message);throw Error(invalid.message);}
		const button=$('scene-save'),savedRevision=revision;button.disabled=true;saving=true;
		try{
			const next={clipRadius:config.clipRadius,clipBorderWidth:config.clipBorderWidth,clipBorderColor:config.clipBorderColor,command:$('scene-command').value.trim(),allowed:$('scene-allowed').value.split(/[,;\s]+/).filter(Boolean),autoRaid:$('scene-auto-raid').checked,blockedTitleWords:$('scene-blocked-words').value.split(/\r?\n/u).map(word=>word.trim()).filter(Boolean)};
			const result=await api('showcase',{account,baseRevision,config:next});baseRevision=result.revision;changed=revision!==savedRevision;
			if(!changed){config=result.config;$('scene-command').value=config.command;$('scene-blocked-words').value=config.blockedTitleWords.join('\n');commandReference();paint();}
			$('scene-status').textContent=changed?'Есть изменения':'Сохранено';EditorGuard.refresh();
		}finally{button.disabled=false;saving=false;}
	}
	$('scene-save').onclick=()=>void save().catch(error=>notice(error.message,true));
	EditorGuard.register('clips',{name:'настройки клипов',dirty:()=>changed,validate,save,discard:()=>{changed=false;}});
	$('scene-stop').onclick=async()=>{try{await api('stop-clip',{account});notice('Показ остановлен');}catch(error){notice(error.message,true);}};
	if(typeof state!=='undefined'&&state)window.initSceneEditor(state);
})();
