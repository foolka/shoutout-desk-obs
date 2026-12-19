const $=id=>document.getElementById(id),view=new BadgeView($('preview'));
const customView=new BadgeView($('custom-preview'));
const fragment=new URLSearchParams(location.hash.slice(1));
const token=fragment.get('key')||sessionStorage.getItem('badge-key')||'';sessionStorage.setItem('badge-key',token);
let selected=fragment.get('login')||'',state,draft,dirty=false,identity=null,profileEpoch=0,toastTimer,saving=false,editRevision=0;
history.replaceState(null,'',location.pathname);
const effectNames={fade:'Растворение',left:'Слева',right:'Справа',up:'Снизу',down:'Сверху',zoom:'Приближение',pop:'Пружина',flip:'Поворот по оси',tilt:'Наклон',blur:'Из размытия'};
const exitNames={fade:'Растворение',left:'Влево',right:'Вправо',up:'Вверх',down:'Вниз',zoom:'Уменьшение',pop:'Пружина',flip:'Поворот по оси',tilt:'Наклон',blur:'В размытие'};
const numeric=[['sizes','paddingX','Отступы по горизонтали',4,48],['sizes','paddingY','Отступы по вертикали',4,32],['sizes','radius','Скругление',0,80],['sizes','borderWidth','Толщина рамки',0,12],['sizes','avatarSize','Размер аватара',32,120],['sizes','gap','Расстояние до текста',4,36],['typography','angle','Угол градиента, °',0,360],['typography','fontSize','Размер ника',16,48],['typography','descriptionSize','Размер описания',12,26],['stamp-fields','stampAngle','Наклон, °',-45,45],['stamp-fields','stampSize','Ширина штампа, px',80,240],['stamp-fields','stampFontSize','Размер текста, px',10,42],['motion','duration','Показ, секунд',2,30]];
function icons(){lucide.createIcons();}
function notice(text,error=false){clearTimeout(toastTimer);$('notice').textContent=text;$('notice').hidden=false;$('notice').classList.toggle('error',error);toastTimer=setTimeout(()=>$('notice').hidden=true,5000);}
async function api(route,body){const response=await fetch('/api/'+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(8000)});const data=await response.json();if(!response.ok)throw Error(data.error||'Ошибка соединения');return data;}
function field(group,key,text,type,options=[]){
  const label=document.createElement('label');label.textContent=text;const input=document.createElement(type==='select'?'select':'input');input.id='f-'+key;input.dataset.key=key;
  if(type==='select'){for(const [value,caption]of options){const option=document.createElement('option');option.value=value;option.textContent=caption;input.append(option);}const wrap=document.createElement('span');wrap.className='select-wrap';const icon=document.createElement('i');icon.dataset.lucide='chevron-down';wrap.append(input,icon);label.append(wrap);}
  else if(type==='checkbox'){input.type=type;label.textContent='';label.className='toggle';const caption=document.createElement('span');caption.textContent=text;label.append(input,caption);}
  else{input.type=type;label.append(input);}
  if(type==='number')input.required=true;
  $(group).append(label);input.oninput=()=>{if(!draft)return;mark();if(type==='number'&&(input.value===''||!input.validity.valid))return;const target=isPaletteKey(key)?draft.style.palettes[draft.style.design]:draft.style;target[key]=type==='checkbox'?input.checked:type==='number'?Number(input.value)/fieldScale(key):input.value;if(key==='stampEnabled')syncStamp();preview();};return input;
}
function fieldScale(key){return key==='descriptionSize'?1.5:1;}
function isPaletteKey(key){return !!state?.paletteDefaults?.air&&Object.hasOwn(state.paletteDefaults.air,key);}
function syncStamp(){$('stamp-options').disabled=!activeStyle().stampEnabled;}
function fillStyle(){
	const theme=activeStyle(),custom=theme.design==='custom';
	for(const input of document.querySelectorAll('[data-key]')){
		const key=input.dataset.key,value=isPaletteKey(key)?(theme.palettes[theme.design]||theme.palettes.air)[key]:theme[key];
		if(input.type==='checkbox')input.checked=value;else input.value=typeof value==='number'?value*fieldScale(key):value;
	}
	for(const button of $('designs').querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.design===theme.design));
	$('palette-heading').textContent='Цвета: '+state.designs.find(item=>item.id===theme.design).name;
	$('f-accentTextColor').closest('label').hidden=theme.design==='sticker';$('f-surfaceColor').closest('label').hidden=theme.design==='sticker';
	for(const group of document.querySelectorAll('[data-builtin]'))group.hidden=custom;
	$('custom-editor').hidden=!custom;$('reset').hidden=custom;$('preview').hidden=custom;
	document.querySelector('.preview-heading').hidden=custom;
	document.querySelector('main').classList.toggle('badge-editor--custom',custom);
	$('custom-html').value=theme.customHtml;$('custom-css').value=theme.customCss;
	customStatus();syncStamp();
}
field('stamp-switch','stampEnabled','Показывать штамп','checkbox');
const stampText=field('stamp-fields','stampText','Текст','text');stampText.maxLength=32;stampText.spellcheck=false;
field('stamp-fields','stampPosition','Позиция','select',[['top-right','Справа сверху'],['top-left','Слева сверху'],['bottom-right','Справа снизу'],['bottom-left','Слева снизу']]);
field('stamp-fields','stampColor','Цвет штампа','color');
numeric.push(
  ['sizes','width','Ширина бейджика, px',320,460],
  ['sizes','avatarBorderScale','Рамка аватара, %',0,200],
  ['sizes','shadowOffset','Смещение тени, px',0,16],
  ['sizes','shadowBlur','Размытие тени, px',0,24],
  ['typography','backgroundOpacity','Непрозрачность фона, %',0,100],
  ['typography','shadowOpacity','Непрозрачность тени, %',0,100],
  ['typography','fontWeight','Жирность ника',400,900],
  ['typography','descriptionWeight','Жирность описания',400,900],
  ['stamp-fields','stampOffsetX','Сдвиг X, px',-60,60],
  ['stamp-fields','stampOffsetY','Сдвиг Y, px',-60,60],
  ['stamp-fields','stampOpacity','Непрозрачность штампа, %',0,100]
);
field('sizes','borderStyle','Стиль рамки','select',[['solid','Сплошная'],['dashed','Штрихи'],['dotted','Точки'],['double','Двойная']]);
field('sizes','avatarShape','Форма аватара','select',[['theme','По оформлению'],['circle','Круг'],['rounded','Скруглённый'],['square','Квадрат']]);
for(const [key,label] of [['showHeader','Верхняя подпись'],['showHandle','Адрес канала'],['showFooter','Нижняя подпись']])field('typography',key,label,'checkbox');
for(const [key,label] of [['headerText','Текст сверху'],['footerText','Текст снизу']]){const input=field('typography',key,label,'text');input.maxLength=48;input.placeholder='По оформлению';}
for(const [group,key,text,min,max]of numeric){const input=field(group,key,text,'number');input.min=min*fieldScale(key);input.max=max*fieldScale(key);input.step=fieldScale(key);}
function mark(){dirty=true;editRevision++;$('save-status').textContent='Есть изменения';EditorGuard.refresh();}
function activeStyle(){return selected&&!draft.custom?state.config.style:draft.style;}
function preview(play=false){if(!draft)return;const login=selected||state.people[0]?.login||'streamer';const data={login,name:identity?.name||login,avatar:identity?.avatar||'',description:selected?draft.description:'Короткое описание стримера',kind:'raid',game:'Dead by Daylight',viewers:42,style:activeStyle()};const custom=data.style.design==='custom',target=custom?customView:view;(custom?view:customView).hide();play?target.play(data,play==='exit'?650+data.style.duration*1000:0):target.render(data);window.updateSceneBadge?.(data);}
async function loadIdentity(){const epoch=++profileEpoch;identity=null;preview();const login=selected||state.people[0]?.login;if(!login)return;try{const data=await api('profile?login='+encodeURIComponent(login));if(epoch===profileEpoch){identity=data;preview();}}catch{} }
const addedDate=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'medium'});
const peopleSort=$('people-sort');
const sortKey='shoutout:badge-people-sort';
// Keep the preview's default identity and the original channel list unchanged.
function people(){
	if(!state)return;
	const q=$('search').value.trim().toLowerCase();
	const visible=state.people.filter(person=>person.login.includes(q));
	const order=peopleSort.value;
	visible.sort((a,b)=>{
		const diff=order==='name'?0:order==='oldest'?a.addedAt-b.addedAt:b.addedAt-a.addedAt;
		return diff||a.login.localeCompare(b.login);
	});
	$('people').replaceChildren();
	$('count').textContent=state.people.length;
	for(const person of visible){
		const row=document.createElement('div');row.className='person'+(person.enabled?'':' disabled');
		const choose=document.createElement('button');choose.className='choose';
		choose.setAttribute('aria-pressed',String(selected===person.login));
		choose.title=person.login;
		if(Number.isFinite(person.addedAt)&&Math.abs(person.addedAt)<=8640000000000000)
			choose.title+=' · Добавлен: '+addedDate.format(person.addedAt);
    const dot=document.createElement('span');dot.className='dot';const name=document.createElement('span');name.textContent=person.login;choose.append(dot,name);choose.onclick=()=>select(person.login);
    const test=document.createElement('button');test.className='icon-button test';test.title='Тест бейджика: '+person.login;test.setAttribute('aria-label',test.title);const icon=document.createElement('i');icon.dataset.lucide='play';test.append(icon);test.onclick=()=>void testUser(person.login,test);
    const clipTest=document.createElement('button');clipTest.className='icon-button test';clipTest.title='Тест клипа: '+person.login;clipTest.setAttribute('aria-label',clipTest.title);const clipIcon=document.createElement('i');clipIcon.dataset.lucide='clapperboard';clipTest.append(clipIcon);clipTest.onclick=()=>void testUser(person.login,clipTest,true);
    row.append(choose,test,clipTest);$('people').append(row);
  }
	$('empty').hidden=visible.length>0;
	$('empty').textContent=state.people.length?'Ничего не найдено':'Список пуст';
	icons();
}
function select(login,force=false){
  if(!force&&dirty)return EditorGuard.request(()=>select(login,true),{only:['badge'],message:'Сохранить изменения перед выбором другого бейджика?'});
  selected=login;const person=state.people.find(p=>p.login===login);if(login&&!person)selected='';
  draft=structuredClone(person||{enabled:state.config.enabled,custom:true,description:'',style:state.config.style});dirty=false;
  $('selected-name').textContent=selected||'Общая тема';$('person-fields').hidden=!selected;$('default-theme').hidden=!selected;$('person-enabled').checked=draft.enabled;$('person-custom').checked=draft.custom;$('description').value=draft.description;
  $('description-count').textContent=draft.description.length+' / 140';$('theme-controls').disabled=!!selected&&!draft.custom;$('reset').disabled=!!selected&&!draft.custom;
  fillStyle();
  $('save-status').textContent='Без изменений';EditorGuard.refresh();people();void loadIdentity();
}
async function save(){
  if(saving)throw Error('Сохранение ещё не завершено.');
  const invalid=validateBadge();if(invalid){EditorGuard.invalidField(invalid.field,invalid.message);throw Error(invalid.message);}
  const revision=editRevision;
  saving=true;$('save').disabled=true;
  try{const body=selected?{account:state.account,login:selected,person:draft}:{account:state.account,enabled:state.config.enabled,style:draft.style};body.baseRevision=state.revision;const result=await api('config',body);state=result;dirty=editRevision!==revision;people();$('save-status').textContent=dirty?'Есть изменения':'Сохранено';EditorGuard.refresh();return result;}
  finally{saving=false;$('save').disabled=false;}
}
async function testUser(login,button,clip=false){
  button.disabled=true;
  try{if(dirty&&(selected===login||!selected))await save();const result=await api(clip?'test-clip':'test',{account:state.account,login});notice(result?.notice||'Тестовая плашка отправлена в источник OBS');}
  catch(error){notice(error.message,true);}finally{button.disabled=false;}
}
$('save').onclick=()=>void save().catch(error=>notice(error.message,true));
// Sorting and filtering are local view preferences, not unsaved edits.
function refreshPeople(){
	people();
	$('people').scrollTop=0;
}
try{
	const savedOrder=localStorage.getItem(sortKey);
	if([...peopleSort.options].some(option=>option.value===savedOrder))peopleSort.value=savedOrder;
}catch{}
peopleSort.onchange=()=>{
	try{localStorage.setItem(sortKey,peopleSort.value);}catch{}
	refreshPeople();
};
$('search').oninput=refreshPeople;
$('default-theme').onclick=()=>select('');$('animate').onclick=()=>preview(true);
$('animate-exit').onclick=()=>preview('exit');
$('person-enabled').onchange=()=>{draft.enabled=$('person-enabled').checked;mark();};
$('person-custom').onchange=()=>{draft.custom=$('person-custom').checked;$('theme-controls').disabled=!draft.custom;$('reset').disabled=!draft.custom;fillStyle();mark();preview();};
$('description').oninput=()=>{draft.description=$('description').value;$('description-count').textContent=draft.description.length+' / 140';mark();preview();};
$('test-selected').onclick=()=>void testUser(selected,$('test-selected'));
$('reset').onclick=()=>{draft.style.palettes[draft.style.design]=structuredClone(state.paletteDefaults[draft.style.design]);fillStyle();mark();preview();};
$('global-enabled').onchange=async()=>{const input=$('global-enabled');input.disabled=true;try{const next=await api('config',{account:state.account,baseRevision:state.revision,enabled:input.checked,style:state.config.style});state=next;notice(input.checked?'Показ включён':'Показ выключен');}catch(error){input.checked=state.config.enabled;notice(error.message,true);}finally{input.disabled=false;}};
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('source-url').value);notice('URL скопирован');}catch{$('source-url').select();document.execCommand('copy');notice('URL выбран для копирования');}};
// Bring validation failures into view instead of silently blocking the close button.
function validateBadge(){const field=$('theme-form').querySelector('input:invalid,select:invalid,textarea:invalid');return field?{field,message:'Проверьте выделенное поле: '+field.validationMessage}:null;}
EditorGuard.register('badge',{get name(){return selected?'бейджик @'+selected:'общая тема бейджиков';},dirty:()=>dirty,validate:validateBadge,save,discard:()=>{dirty=false;}});
// Build controls from the server's supported designs and palettes.
async function init(){
  state=await api('config');
  for(const [key,label]of state.paletteFields)field('colors',key,label,'color');
  for(const design of state.designs){
    const button=document.createElement('button');button.type='button';button.className='design-option';
    button.dataset.design=design.id;button.setAttribute('aria-pressed','false');
    const icon=document.createElement('i');
    icon.dataset.lucide={air:'radio',pass:'contact-round',sticker:'sticker',terminal:'terminal',ticket:'ticket',frame:'image',custom:'code-2'}[design.id];
    const name=document.createElement('span');name.textContent=design.name;button.append(icon,name);
    button.onclick=()=>{draft.style.design=design.id;fillStyle();mark();preview();};
    $('designs').append(button);
  }
  field('typography','font','Шрифт','select',state.fonts.map(f=>[f,f]));
  field('motion','effect','Появление','select',state.effects.map(e=>[e,effectNames[e]]));
  field('motion','exitEffect','Уход','select',state.exitEffects.map(e=>[e,exitNames[e]]));
  $('source-url').value=state.url;$('source-size').textContent='По умолчанию: '+state.width+' × '+state.height;
  window.initSceneEditor?.(state);
  $('global-enabled').checked=state.config.enabled;select(selected,true);icons();EditorGuard.ready();
}
init().catch(error=>{$('save').disabled=true;$('global-enabled').disabled=true;notice(error.message,true);});

// Keep code editing local until the existing explicit save action is used.
function customStatus(){
	const text=$('custom-html').value,css=$('custom-css').value;
	const known=new Set(BadgeTemplate.variables.map(([key])=>key));
	const unknown=[...text.matchAll(/\{\{([a-zA-Z0-9_]+)\}\}/g)].map(match=>match[1]).filter(key=>!known.has(key));
	$('custom-status').textContent=unknown.length?'Неизвестные переменные: '+[...new Set(unknown)].map(key=>'{{'+key+'}}').join(', '):`HTML ${text.length} / 32768 · CSS ${css.length} / 32768`;
}

// Update the exact same renderer used by the OBS browser source.
function editCustom(){
	if(!draft||$('theme-controls').disabled)return;
	draft.style.customHtml=$('custom-html').value;draft.style.customCss=$('custom-css').value;
	customStatus();mark();preview();
}

// Copy with a visible fallback when clipboard permission is unavailable.
async function copyCustom(text){
	try{await navigator.clipboard.writeText(text);notice('Скопировано');}
	catch{$('custom-prompt').focus();$('custom-prompt').select();notice('Автокопирование недоступно. Выдели нужный текст и нажми Ctrl+C.');}
}

for(const [key,title,help] of BadgeTemplate.variables){
	const item=document.createElement('li');item.className='b-custom-editor__variable';
	const copy=document.createElement('div');copy.className='b-custom-editor__variable-copy';copy.textContent=title;
	const code=document.createElement('code');code.className='b-custom-editor__token';code.textContent='{{'+key+'}}';
	const description=document.createElement('div');description.className='b-custom-editor__hint';description.textContent=help;
	copy.append(code,description);
	const button=document.createElement('button');button.type='button';button.className='icon-button b-custom-editor__action';button.title='Скопировать '+code.textContent;button.setAttribute('aria-label',button.title);
	const icon=document.createElement('i');icon.dataset.lucide='copy';button.append(icon);button.onclick=()=>void copyCustom(code.textContent);
	item.append(copy,button);$('custom-variables').append(item);
}
for(const id of ['custom-html','custom-css'])$(id).addEventListener('input',editCustom);
$('custom-animate').onclick=()=>preview(true);
$('custom-example').onclick=()=>{
	if(!confirm('Заменить текущие HTML и CSS готовым примером? Изменения сохранятся только после нажатия «Сохранить».'))return;
	$('custom-html').value=BadgeTemplate.html;$('custom-css').value=BadgeTemplate.css;editCustom();
};
$('custom-brief').oninput=()=>{$('custom-prompt').value=BadgeTemplate.prompt($('custom-brief').value);};
$('custom-prompt').value=BadgeTemplate.prompt();
$('custom-copy-prompt').onclick=()=>void copyCustom($('custom-prompt').value);
for(const button of $('custom-editor').querySelectorAll('button'))button.classList.add('b-custom-editor__action');
