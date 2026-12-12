const DB_NAME='materialy-master-pdf-v1', STORE='materials';
const BACKUP_FORMAT='materialy-master-pdf-backup', BACKUP_VERSION=2;
const $=s=>document.querySelector(s);
let dbPromise;
const dbOpen=()=>{
 if(dbPromise)return dbPromise;
 dbPromise=new Promise((resolve,reject)=>{
  if(!('indexedDB' in window)){reject(new Error('В этом браузере недоступно локальное хранилище IndexedDB.'));return}
  const r=indexedDB.open(DB_NAME,1);
  r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE,{keyPath:'id'})};
  r.onsuccess=()=>{const db=r.result;db.onversionchange=()=>{db.close();dbPromise=null};resolve(db)};
  r.onerror=()=>{dbPromise=null;reject(r.error||new Error('Не удалось открыть библиотеку'))};
  r.onblocked=()=>{dbPromise=null;reject(new Error('Библиотека занята другой вкладкой. Закрой другие окна приложения и повтори.'))};
 });
 return dbPromise;
};
function txDone(tx){return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||new Error('Ошибка записи'));tx.onabort=()=>reject(tx.error||new Error('Операция отменена'))})}
async function dbGetAll(){const db=await dbOpen();return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly'),r=tx.objectStore(STORE).getAll();r.onsuccess=()=>resolve(r.result.sort((a,b)=>(b.created||0)-(a.created||0)));r.onerror=()=>reject(r.error)})}
async function dbPut(v){const db=await dbOpen(),tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(v);await txDone(tx)}
async function dbDelete(id){const db=await dbOpen(),tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(id);await txDone(tx)}

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const size=n=>n<1024?`${n} Б`:n<1048576?`${(n/1024).toFixed(1)} КБ`:`${(n/1048576).toFixed(1)} МБ`;
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000)}
function fileKind(x){return x.kind==='note'?'ЗАМЕТКА':x.type==='application/pdf'?'PDF':'ФОТО'}
async function renderLibrary(){
 const all=await dbGetAll(),q=$('#searchInput').value.trim().toLowerCase(),filter=$('#typeFilter').value;
 const filtered=all.filter(x=>{const type=x.kind==='note'?'note':x.type==='application/pdf'?'pdf':'image';return(!q||(x.name+' '+(x.text||'')).toLowerCase().includes(q))&&(filter==='all'||filter===type)});
 $('#itemCount').textContent=`${filtered.length} из ${all.length} материалов`;
 const grid=$('#libraryGrid');
 if(!filtered.length){grid.innerHTML=`<div class="empty-state"><div>▤</div><b>${all.length?'Ничего не найдено':'Библиотека пока пуста'}</b><p>${all.length?'Измени поисковый запрос или фильтр.':'Добавь фотографию, скан или учебник в PDF.'}</p></div>`;return}
 grid.innerHTML=filtered.map(x=>`<article class="file-card"><div class="file-head"><div class="file-icon">${fileKind(x)}</div><div style="min-width:0"><div class="file-name">${esc(x.name)}</div><div class="file-meta">${x.kind==='note'?'Текстовая заметка':size(x.size||0)} · ${new Date(x.created).toLocaleDateString('ru-RU')}</div></div></div><div class="file-actions"><button data-open="${esc(x.id)}">Открыть</button><button class="delete" data-delete="${esc(x.id)}">Удалить</button></div></article>`).join('');
 grid.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openMaterial(b.dataset.open));
 grid.querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{if(confirm('Удалить материал из локальной библиотеки?')){await dbDelete(b.dataset.delete);renderLibrary()}});
}
let current=null, originalUrl=null, sourceImage=null, canvas=null,ctx=null, strokes=[],redoStack=[],tool='pen',drawing=false,currentStroke=null,baseCanvas=null;
const viewer=$('#viewerDialog');
async function openMaterial(id){
 current=(await dbGetAll()).find(x=>x.id===id);if(!current)return;
 $('#viewerTitle').textContent=current.name;$('#viewerContent').innerHTML='';$('#imageTools').hidden=true;$('#noteViewer').hidden=true;
 if(current.kind==='note'){$('#viewerKind').textContent='ЗАМЕТКА';$('#noteViewer').hidden=false;$('#noteViewer').textContent=current.text||''}
 else if(current.type==='application/pdf'){$('#viewerKind').textContent='PDF · ОРИГИНАЛ';const u=URL.createObjectURL(current.blob);originalUrl=u;$('#viewerContent').innerHTML=`<iframe title="Просмотр PDF" src="${u}"></iframe>`}
 else if(current.type?.startsWith('image/')){ $('#viewerKind').textContent='ИЗОБРАЖЕНИЕ · ОРИГИНАЛ';const u=URL.createObjectURL(current.blob);originalUrl=u;sourceImage=new Image();sourceImage.onload=()=>setupImageEditor();sourceImage.src=u;$('#imageTools').hidden=false}
 viewer.showModal();
}
function setupImageEditor(){
 const wrap=$('#viewerContent');wrap.innerHTML='';canvas=document.createElement('canvas');canvas.className='edit-canvas';canvas.style.maxWidth='100%';canvas.style.maxHeight='48vh';canvas.style.objectFit='contain';canvas.style.touchAction='none';wrap.append(canvas);
 const maxW=1800,scale=Math.min(1,maxW/sourceImage.naturalWidth);canvas.width=Math.round(sourceImage.naturalWidth*scale);canvas.height=Math.round(sourceImage.naturalHeight*scale);ctx=canvas.getContext('2d');
 baseCanvas=document.createElement('canvas');baseCanvas.width=canvas.width;baseCanvas.height=canvas.height;baseCanvas.getContext('2d').drawImage(sourceImage,0,0,canvas.width,canvas.height);
 strokes=[];redoStack=[];drawCanvas();wireCanvas();
}
function drawCanvas(){
 if(!ctx)return;ctx.clearRect(0,0,canvas.width,canvas.height);
 if($('#showOriginal').checked)ctx.drawImage(baseCanvas,0,0);
 for(const s of strokes){ctx.save();ctx.globalCompositeOperation='source-over';ctx.strokeStyle=s.color;ctx.lineWidth=s.width;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();if(s.type==='line'){ctx.moveTo(s.points[0].x,s.points[0].y);ctx.lineTo(s.points[1].x,s.points[1].y)}else{s.points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y))}ctx.stroke();ctx.restore()}
 if(currentStroke){ctx.save();ctx.strokeStyle=currentStroke.color;ctx.lineWidth=currentStroke.width;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();currentStroke.points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke();ctx.restore()}
}
function pointFromEvent(e){const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height}}
function wireCanvas(){
 canvas.onpointerdown=e=>{e.preventDefault();canvas.setPointerCapture(e.pointerId);drawing=true;const p=pointFromEvent(e);if(tool==='eraser'){const hit=strokes.findLastIndex(s=>s.points.some(pt=>Math.hypot(pt.x-p.x,pt.y-p.y)<Math.max(12,s.width*3)));if(hit>=0){redoStack=[];redoStack.push(strokes.splice(hit,1)[0]);drawCanvas()}drawing=false;return}currentStroke={type:tool,color:$('#strokeColor').value,width:Number($('#strokeWidth').value),points:[p]};drawCanvas()};
 canvas.onpointermove=e=>{if(!drawing||!currentStroke)return;const p=pointFromEvent(e);if(tool==='line'){currentStroke.points=[currentStroke.points[0],p]}else currentStroke.points.push(p);drawCanvas()};
 const finish=()=>{if(!drawing)return;drawing=false;if(currentStroke){strokes.push(currentStroke);currentStroke=null;redoStack=[];drawCanvas()}};
 canvas.onpointerup=finish;canvas.onpointercancel=finish;canvas.onlostpointercapture=finish;
}
function setTool(t){tool=t;document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===t))}
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));
$('#showOriginal').onchange=drawCanvas;
$('#undoBtn').onclick=()=>{if(strokes.length){redoStack.push(strokes.pop());drawCanvas()}};
$('#redoBtn').onclick=()=>{if(redoStack.length){strokes.push(redoStack.pop());drawCanvas()}};
$('#clearMarksBtn').onclick=()=>{if(strokes.length&&confirm('Убрать все добавленные тобой штрихи с рабочей копии?')){redoStack=strokes.slice();strokes=[];drawCanvas()}};
function exportCanvas(){const out=document.createElement('canvas');out.width=baseCanvas.width;out.height=baseCanvas.height;const c=out.getContext('2d');c.drawImage(baseCanvas,0,0);for(const s of strokes){c.strokeStyle=s.color;c.lineWidth=s.width;c.lineCap='round';c.lineJoin='round';c.beginPath();s.points.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.stroke()}return new Promise(resolve=>out.toBlob(resolve,'image/png'))}
$('#saveCopyBtn').onclick=async()=>{if(!current||!baseCanvas)return;const blob=await exportCanvas();const name=current.name.replace(/\.[^.]+$/,'')+' — рабочая копия.png';await dbPut({id:crypto.randomUUID(),name,type:'image/png',size:blob.size,kind:'file',blob,created:Date.now(),derivedFrom:current.id});alert('Копия сохранена отдельно. Исходный файл не изменён.');renderLibrary()};
$('#downloadCopyBtn').onclick=async()=>{if(!current)return;const blob=await exportCanvas();download(blob,current.name.replace(/\.[^.]+$/,'')+'-copy.png')};
$('#printCopyBtn').onclick=async()=>{const blob=await exportCanvas();const u=URL.createObjectURL(blob),w=window.open('','_blank');if(!w){alert('Разреши всплывающие окна для печати.');URL.revokeObjectURL(u);return}w.document.write(`<html><head><title>Печать</title><style>@page{size:A4;margin:12mm}body{margin:0;display:grid;place-items:center;min-height:95vh}img{max-width:100%;max-height:270mm;object-fit:contain}</style></head><body><img src="${u}" onload="setTimeout(()=>window.print(),300)"></body></html>`);w.document.close();setTimeout(()=>URL.revokeObjectURL(u),60000)};
function closeViewer(){viewer.close();if(originalUrl)URL.revokeObjectURL(originalUrl);originalUrl=null;current=null;sourceImage=null;canvas=null;ctx=null;baseCanvas=null}
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>document.getElementById(b.dataset.close).close());
$('#closeViewerBottom').onclick=closeViewer;viewer.addEventListener('close',()=>{if(originalUrl)URL.revokeObjectURL(originalUrl);originalUrl=null;current=null;sourceImage=null;canvas=null;ctx=null;baseCanvas=null});
$('#createNote').onclick=()=>$('#noteDialog').showModal();
$('#noteForm').onsubmit=async e=>{e.preventDefault();const name=$('#noteName').value.trim();if(!name)return;await dbPut({id:crypto.randomUUID(),name,text:$('#noteBody').value,kind:'note',created:Date.now()});e.target.reset();$('#noteDialog').close();renderLibrary()};
$('#uploadInput').onchange=async e=>{for(const f of e.target.files){const isOk=f.type==='application/pdf'||f.type.startsWith('image/');if(!isOk)continue;await dbPut({id:crypto.randomUUID(),name:f.name,type:f.type,size:f.size,kind:'file',blob:f,created:Date.now()})}e.target.value='';renderLibrary()};
$('#searchInput').oninput=renderLibrary;$('#typeFilter').onchange=renderLibrary;
function blobData(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)})}
function dataUrlBlob(value){
 if(typeof value!=='string'||!/^data:[^;,]+(?:;[^,]*)?,/.test(value))throw new Error('В резервной копии найден некорректный файл.');
 const parts=value.split(','),meta=parts[0],mime=(meta.match(/^data:([^;]+)/)||[])[1]||'application/octet-stream';
 const raw=atob(parts[1]),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 return new Blob([bytes],{type:mime});
}
$('#backupBtn').onclick=async()=>{
 const btn=$('#backupBtn');btn.disabled=true;
 try{
  const items=await dbGetAll(),serial=[];
  for(const x of items){const copy={...x};if(x.blob){copy.blobData=await blobData(x.blob);delete copy.blob}serial.push(copy)}
  const payload={format:BACKUP_FORMAT,backupVersion:BACKUP_VERSION,app:DB_NAME,createdAt:new Date().toISOString(),itemCount:serial.length,items:serial};
  download(new Blob([JSON.stringify(payload)],{type:'application/json'}),`master-pdf-backup-${new Date().toISOString().slice(0,10)}.json`);
  alert(`Резервная копия подготовлена. Материалов: ${serial.length}. Храни файл отдельно от устройства.`);
 }catch(err){alert('Не удалось создать копию: '+err.message)}finally{btn.disabled=false}
};
$('#restoreBtn').onclick=()=>$('#restoreInput').click();
$('#restoreInput').onchange=async e=>{
 const f=e.target.files[0];if(!f)return;
 try{
  if(f.size>1024*1024*1024)throw new Error('Файл резервной копии больше 1 ГБ.');
  const data=JSON.parse(await f.text());
  if(data.app!==DB_NAME||!Array.isArray(data.items)||![1,2].includes(data.version??data.backupVersion))throw new Error('Формат резервной копии не распознан или версия не поддерживается.');
  if(data.items.length>10000)throw new Error('В копии слишком много записей.');
  // Сначала полностью проверяем и подготавливаем данные; библиотека пока не меняется.
  const prepared=data.items.map((raw,i)=>{
   if(!raw||typeof raw!=='object'||typeof raw.id!=='string'||!raw.id||typeof raw.name!=='string')throw new Error(`Некорректная запись №${i+1}.`);
   const x={...raw};
   if(x.blobData){x.blob=dataUrlBlob(x.blobData);delete x.blobData;x.size=x.blob.size}
   if(x.kind!=='note'&&!(x.blob instanceof Blob))throw new Error(`У материала «${x.name}» отсутствует файл.`);
   if(x.kind==='note'&&typeof x.text!=='string')x.text='';
   return x;
  });
  const existing=await dbGetAll(),ids=new Set(existing.map(x=>x.id)),fresh=prepared.filter(x=>!ids.has(x.id));
  if(!confirm(`Проверка пройдена. В резервной копии: ${prepared.length} материалов.\nУже есть в библиотеке: ${prepared.length-fresh.length}.\nБудет добавлено: ${fresh.length}.\n\nСуществующие материалы останутся без изменений. Продолжить?`))return;
  const db=await dbOpen(),tx=db.transaction(STORE,'readwrite');for(const x of fresh)tx.objectStore(STORE).put(x);await txDone(tx);
  alert(`Восстановление завершено. Добавлено: ${fresh.length}. Пропущено совпадающих записей: ${prepared.length-fresh.length}.`);await renderLibrary();
 }catch(err){alert('Восстановление остановлено. Библиотека не должна быть изменена. Причина: '+err.message)}finally{e.target.value=''}
};
async function showStorageStatus(){
 const el=$('#storageStatus');if(!el)return;
 try{
  const estimate=await navigator.storage?.estimate?.();
  const persisted=await navigator.storage?.persisted?.();
  const used=estimate?.usage,quota=estimate?.quota;
  const details=used!=null&&quota?`Занято ${(used/1048576).toFixed(1)} МБ из ${(quota/1048576).toFixed(0)} МБ`:'Объём хранилища не сообщает браузер';
  el.textContent=`${details}. ${persisted?'Защита хранения запрошена браузером.':'Хранение зависит от правил браузера.'}`;
 }catch{el.textContent='Локальное хранилище активно; сведения о его объёме недоступны.'}
}
if(navigator.storage?.persist)navigator.storage.persist().then(showStorageStatus).catch(showStorageStatus);else showStorageStatus();
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
renderLibrary();
