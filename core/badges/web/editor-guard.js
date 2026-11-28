(() => {
	const groups=new Map(),dialog=document.getElementById('editor-unsaved');
	const summary=document.getElementById('editor-unsaved-summary'),error=document.getElementById('editor-unsaved-error');
	const pendingLabel=document.getElementById('editor-pending'),saveAll=document.getElementById('editor-save-all');
	let pending=null,busy=false,previousFocus=null;
	const dirty=only=>[...groups].filter(([id,group])=>(!only||only.includes(id))&&group.dirty());

	// Keep both editors' unsaved state visible without scrolling to their save rows.
	function refresh(){
		const names=dirty().map(([,group])=>group.name);
		pendingLabel.textContent=names.length?'Не сохранено: '+names.join(', '):'Все изменения сохранены';
		saveAll.disabled=busy||!names.length;
	}

	// Focus invalid controls after removing the modal focus trap.
	function invalidField(field,message){
		if(dialog.open)dialog.close();
		pending?.cancel?.();
		pending=null;
		field?.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
		field?.focus({preventScroll:true});
		if(field){field.classList.add('b-editor-invalid');field.setAttribute('aria-invalid','true');field.addEventListener('input',()=>{field.classList.remove('b-editor-invalid');field.removeAttribute('aria-invalid');},{once:true});}
		window.notice?.(message||'Проверьте выделенное поле.',true);
	}

	// Validate every affected section before saving any of them.
	async function save(only){
		if(busy)return false;
		const changed=dirty(only);
		for(const [,group] of changed){const invalid=group.validate?.();if(invalid){invalidField(invalid.field,invalid.message);return false;}}
		busy=true;refresh();document.getElementById('editor-unsaved-save').disabled=true;
		document.getElementById('editor-unsaved-discard').disabled=true;
		try{
			for(const [,group] of changed)await group.save();
			if(dirty(only).length)throw Error('Во время сохранения появились новые изменения. Сохраните их ещё раз.');
			return true;
		}catch(failure){error.textContent=failure.message||'Не удалось сохранить изменения.';error.hidden=false;window.notice?.(error.textContent,true);return false;}
		finally{busy=false;document.getElementById('editor-unsaved-save').disabled=false;document.getElementById('editor-unsaved-discard').disabled=false;refresh();}
	}

	// Resolve only the current requested close or navigation.
	function finish(accept){
		const request=pending;pending=null;
		if(dialog.open)dialog.close();
		if(accept)request?.accept();else{request?.cancel?.();previousFocus?.focus?.({preventScroll:true});}
	}
	function request(accept,{only,cancel,message='Сохранить изменения перед закрытием?'}={}){
		if(pending)return;
		if(!dirty(only).length&&!busy){accept();return;}
		pending={accept,cancel,only};previousFocus=document.activeElement;
		summary.textContent=message+' Изменены: '+dirty(only).map(([,group])=>group.name).join(', ')+'.';
		error.hidden=true;error.textContent='';dialog.showModal();
		document.getElementById('editor-unsaved-stay').focus();
	}
	document.getElementById('editor-unsaved-stay').onclick=()=>{if(!busy)finish(false);};
	document.getElementById('editor-unsaved-discard').onclick=()=>{if(busy)return;for(const [,group] of dirty(pending?.only))group.discard();refresh();finish(true);};
	document.getElementById('editor-unsaved-save').onclick=async()=>{if(await save(pending?.only))finish(true);};
	dialog.addEventListener('cancel',event=>{event.preventDefault();if(!busy)finish(false);});
	saveAll.onclick=()=>void save();
	document.getElementById('editor-close').onclick=()=>{
		if(window.badgeHost){window.badgeHost.close();return;}
		request(()=>{window.close();setTimeout(()=>{const message=document.createElement('div');message.className='b-editor-finished';message.textContent='Редактор закрыт. Эту вкладку можно закрыть.';document.body.replaceChildren(message);},100);});
	};
	window.addEventListener('beforeunload',event=>{if(!window.badgeHost&&(dirty().length||busy)){event.preventDefault();event.returnValue='';}});
	window.badgeHost?.onAction(action=>request(()=>window.badgeHost.reply(action.id,true),{cancel:()=>window.badgeHost.reply(action.id,false),message:action.type==='navigate'?'Сохранить изменения перед переходом?':'Сохранить изменения перед закрытием?'}));
	window.EditorGuard={register(id,group){groups.set(id,group);refresh();},refresh,request,save,invalidField,ready(){window.badgeHost?.ready();}};
})();
