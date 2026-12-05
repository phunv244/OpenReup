/* OpenReup canvas — giao diện C v2.1 nối vào /api/canvas/*. Dữ liệu node nằm trong N/E; trạng thái lấy từ project.json qua polling. */
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
/* Khoá các nút tạo dự án trong lúc đang tạo (tạo mẫu mất vài giây): chống bấm đúp ra nhiều dự án. */
let creatingNow=false;
async function creating(fn){if(creatingNow)return;creatingNow=true;const bs=['#pcreate','#psample','#hSample'].map(q=>document.querySelector(q)).filter(Boolean);bs.forEach(b=>b.disabled=true);try{await fn()}catch(e){fail(e)}finally{creatingNow=false;bs.forEach(b=>{b.disabled=false})}}
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const API='/api/canvas';
const ORDER=['script','tts','assets','render','export'];
const DISABLED=['login','muse','gemini','paid','publish'];
// [id,x,y,w,tiêu đề,icon,kind]
const N=[
 ['script',72,64,268,'Kịch bản','doc','media'],
 ['tts',364,64,224,'Đọc lời · VieNeu','music','chip'],
 ['assets',612,64,240,'Ảnh / nguồn','img','media'],
 ['render',876,64,316,'Dựng video M1 · 16:9','film','media'],
 ['export',1216,64,200,'Xuất MP4','down','chip'],
 ['login',72,520,208,'Đăng nhập','lock','chip'],
 ['muse',304,520,208,'Muse / Flow','lock','chip'],
 ['gemini',536,520,208,'Biến thể Gemini','lock','chip'],
 ['paid',768,520,208,'API trả phí','lock','chip'],
 ['publish',1000,520,208,'Đăng video','lock','chip']];
const E=[['script','tts',''],['tts','assets',''],['assets','render',''],['render','export',''],['login','muse','dis'],['muse','gemini','dis'],['gemini','paid','dis'],['paid','publish','dis']];
const TITLE=Object.fromEntries(N.map(n=>[n[0],n[4]]));
const PILL={wait:['Chờ',''],run:['Chạy','run'],done:['✓','done'],error:['Lỗi','error'],skip:['Bỏ qua',''],lock:['Chưa bật','lock']};
let cur=null,defs={},timer=null,sel=null,z=1,zFit=1,ox=0,oy=0,px=0,py=0,ze=1,busyReq=false;

/* ---------- gọi API ---------- */
async function api(method,url,body){
  let r;try{r=await fetch(API+url,{method,headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined})}catch(e){throw {code:'E_NET',message:'Không nối được server.'}}
  const d=await r.json().catch(()=>({}));if(!r.ok||d.ok===false)throw {code:d.code||('HTTP_'+r.status),message:d.error||d.message||'Lỗi không rõ',details:d.details};return d}
let tt=0;function toast(msg,err){const t=$('#toast');t.textContent=msg;t.className='fl'+(err?' err':'');t.hidden=false;clearTimeout(tt);tt=setTimeout(()=>t.hidden=true,err?7000:2500)}
const fail=e=>{if(e?.code)console.warn(e.code,e.details||'');toast(e?.message||'Lỗi không rõ',true)}; /* mã lỗi chỉ ở console, người dùng chỉ thấy tiếng Việt */
const fileUrl=(rel)=>`${API}/projects/${encodeURIComponent(cur.project.id)}/file/${rel.split('/').map(encodeURIComponent).join('/')}`;

/* ---------- dựng node ---------- */
const nodesEl=$('#nodes');
N.forEach(([id,x,y,w,t,ic,kind],i)=>{
  const d=document.createElement('div');const dis=DISABLED.includes(id);
  d.className='node '+kind+(dis?' gy':'');d.id='n-'+id;d.dataset.k=id;d.style.cssText=`left:${x}px;top:${y}px;width:${w}px`;
  const hasIn=E.some(e=>e[1]===id),hasOut=E.some(e=>e[0]===id);
  d.innerHTML=`<div class="nh"><svg class="i"><use href="#i-${ic}"/></svg><span class="nm" title="${esc(t)}">${esc(t)}</span><span class="sp2" data-pill></span>${kind==='chip'?'<svg class="i chev"><use href="#i-chev"/></svg>':''}</div><div class="nb" data-body>${id==='script'?scriptBody():''}</div>`
   +(hasIn?'<i class="port in" style="top:20px"></i>':'')+(hasOut?'<i class="port out" style="top:20px"></i>':'');
  nodesEl.appendChild(d)});
[[72,440,360,'Hàng dưới: chưa bật ở bản chạy thử — không đăng nhập, không gọi API trả phí.'],[464,440,360,'Bản chạy thử: kịch bản → VieNeu đọc lời trên CPU → ghép ảnh → dựng M1 16:9 → xuất MP4.']].forEach(([x,y,w,t])=>{const d=document.createElement('div');d.className='sticky';d.style.cssText=`left:${x}px;top:${y}px;width:${w}px`;d.textContent=t;nodesEl.appendChild(d)});
function scriptBody(){return `<textarea id="stxt" spellcheck="false" placeholder="Dán kịch bản vào đây. Dòng '# Tiêu đề' là tiêu đề; mỗi đoạn cách nhau một dòng trống." aria-label="Kịch bản"></textarea><div class="status" id="smeta">Chưa có dự án</div><div id="serr"></div><div class="tags"><button class="btn" id="pickScript" type="button">Chọn file .txt</button></div>`}

function rp(P,r=12){let d=`M${P[0][0]},${P[0][1]}`;for(let k=1;k<P.length-1;k++){const a=P[k-1],b=P[k],c=P[k+1];const l1=Math.hypot(b[0]-a[0],b[1]-a[1]),l2=Math.hypot(c[0]-b[0],c[1]-b[1]);const rr=Math.min(r,l1/2,l2/2);d+=` L${[b[0]+(a[0]-b[0])/l1*rr,b[1]+(a[1]-b[1])/l1*rr]} Q${b} ${[b[0]+(c[0]-b[0])/l2*rr,b[1]+(c[1]-b[1])/l2*rr]}`}return d+` L${P[P.length-1]}`}
function pt(id,dir){const n=$('#n-'+id),p=n.querySelector('.port.'+dir);return [dir==='in'?n.offsetLeft:n.offsetLeft+n.offsetWidth,n.offsetTop+p.offsetTop+3]}
const nst=id=>DISABLED.includes(id)?'lock':(cur?.project.nodes[id]?.status||'wait');
function draw(){const w=$('#wires');const mk=(id,c)=>`<marker id="${id}" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,1L10,5L0,9z" fill="${c}"/></marker>`;w.innerHTML='<defs>'+mk('ar','#5fd8c4')+mk('ar2','#8b8d99')+'</defs>';
 E.forEach(([a,b,c])=>{const A=pt(a,'out'),B=pt(b,'in');const dx=Math.max(18,Math.abs(B[0]-A[0])*.5);const p=document.createElementNS('http://www.w3.org/2000/svg','path');
  p.setAttribute('d',A[1]===B[1]?`M${A[0]},${A[1]} L${B[0]},${B[1]}`:`M${A[0]},${A[1]} C${A[0]+dx},${A[1]} ${B[0]-dx},${B[1]} ${B[0]},${B[1]}`);
  p.setAttribute('class','w '+c+(nst(a)==='done'?' on':''));p.setAttribute('marker-end',c?'url(#ar2)':'url(#ar)');w.appendChild(p)})}

/* ---------- nội dung node theo trạng thái ---------- */
const nd=id=>cur?.project.nodes[id]||{status:'wait'};
/* Hộp lỗi: gộp dòng trùng (×N), cao tối đa ~96px có thanh cuộn (CSS .errbox .eb) để không che hàng node "Chưa bật". */
/* Giờ Việt Nam (UTC+7) cho danh sách dự án; ISO không hợp lệ thì hiện nguyên chuỗi. */
const VNF=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const vnTime=t=>{const d=new Date(t);return t&&!isNaN(d)?VNF.format(d)+' (VN)':String(t||'')};
const errLines=e=>{const m=new Map();for(const t of [e.message,...(Array.isArray(e.details)?e.details:[])]){const k=typeof t==='string'?t.trim():JSON.stringify(t);if(k)m.set(k,(m.get(k)||0)+1)}return [...m].map(([k,n])=>n>1?`${k} (×${n})`:k)};
const errBox=e=>e?`<div class="errbox"><div class="eb" tabindex="0">${errLines(e).map(l=>`<div>${esc(l)}</div>`).join('')}</div></div>`:'';
const mmss=s=>s==null?'':`${Math.floor(s/60)}:${String(Math.round(s%60)).padStart(2,'0')}`;
function bodyOf(id){
  if(!cur)return '<div class="empty">Chưa mở dự án.</div>';
  const n=nd(id),live=cur.live&&cur.live.node===id?cur.live:null;
  const prog=live?`<div class="status">${esc(live.label||'Đang chạy…')}</div><div class="bar"><i style="width:${Math.max(2,live.pct||0)}%"></i></div>`:(n.status==='run'?`<div class="status">${cur.queue_position?`Đang chờ hàng đợi (vị trí ${cur.queue_position})`:'Đang chạy…'}</div>`:'');
  if(id==='tts')return `<div class="fld">${esc(cur.project.settings.voice)}</div>${prog}${n.status==='done'?`<div class="status">Đã đọc ${n.detail?.sentences??'?'} câu</div>`:''}${errBox(n.error)}`;
  if(id==='assets'){const a=cur.assets,lk=cur.source_images||0;return `${a.length?`<div class="thumbs">${a.slice(0,6).map(x=>`<img src="${fileUrl('assets/'+x.name)}" alt="${esc(x.name)}" loading="lazy">`).join('')}</div>`:lk?'':'<div class="empty">Chưa có ảnh. Mở panel để thêm hoặc dùng ảnh mẫu.</div>'}<div class="status">${a.length+lk} ảnh${lk?(a.length?` (${a.length} cục bộ + ${lk} theo link JSON)`:' theo link trong JSON'):' · thư mục assets/ của dự án'}</div>${errBox(n.error)}`}
  if(id==='render'){const o=cur.project.output;const d=n.detail;
    return `${o?`<video controls preload="metadata" src="${fileUrl('output/'+o.file)}"></video>`:'<div class="fld" style="aspect-ratio:16/9;justify-content:center;color:var(--mu)">Xem trước MP4 sẽ hiện ở đây</div>'}${prog}${d?.duration_sec?`<div class="status">${d.width}×${d.height} · ${mmss(d.duration_sec)}${d.warnings?` · ${d.warnings} cảnh báo`:''}</div>`:''}${errBox(n.error)}`}
  if(id==='export'){const o=cur.project.output;return o?`<div class="fld" style="word-break:break-all">${esc(o.path)}</div><a class="lnk" href="${fileUrl('output/'+o.file)}" target="_blank" rel="noopener">Mở / tải MP4</a>${errBox(n.error)}`:`<div class="empty">Chưa xuất MP4.</div>${errBox(n.error)}`}
  if(DISABLED.includes(id))return `<div class="lockrow"><svg class="i"><use href="#i-lock"/></svg><b>Chưa bật</b></div><div class="warn">${esc(defs[id]?.reason||'Chưa bật ở bản chạy thử.')}</div><button class="runbtn" disabled aria-disabled="true">Chưa bật</button>`;
  return '';
}
const sig={};
function paint(){
  const p=cur?.project;
  $$('.node').forEach(n=>{const id=n.dataset.k,s=nst(id),pl=PILL[s]||PILL.wait,el=n.querySelector('[data-pill]');
   let txt=pl[0];if(s==='run'&&cur.live&&cur.live.node===id&&cur.live.pct!=null)txt=`Chạy ${Math.round(cur.live.pct)}%`;
   n.classList.toggle('err',s==='error');if(s==='error'&&n.classList.contains('chip'))n.classList.add('open');el.className='sp2 '+pl[1];el.textContent=txt;el.setAttribute('aria-label',{wait:'Chờ chạy',run:'Đang chạy',done:'Đã xong',error:'Lỗi',lock:'Chưa bật'}[s]||s);
   if(id!=='script'){const h=bodyOf(id);if(sig[id]!==h){sig[id]=h;n.querySelector('[data-body]').innerHTML=h}}});
  // runline + thanh tiến độ
  const doneN=ORDER.filter(i=>nst(i)==='done').length,errId=ORDER.find(i=>nst(i)==='error'),busy=!!cur?.busy;
  const frac=Math.min(1,(doneN+(cur?.live?(cur.live.pct||0)/100:0))/ORDER.length);
  $('#runline').querySelectorAll('.st').forEach((e,i)=>e.className='st '+({wait:'wait',run:'run',done:'done',error:'error'}[nst(ORDER[i])]||'wait'));
  $('#prog').style.transform=`scaleX(${frac})`;
  $('#runcount').textContent=!cur?'Chưa mở dự án':errId?`Lỗi · ${TITLE[errId]}`:busy?`Đang chạy · ${doneN}/${ORDER.length}`:doneN===ORDER.length?`Xong · ${doneN}/${ORDER.length}`:`Sẵn sàng · ${doneN}/${ORDER.length}`;
  const s=$('#start');s.disabled=busy||!cur;s.setAttribute('aria-busy',busy);s.querySelector('.sl').textContent=busy?'Đang chạy…':'Start';$('#stopb').disabled=!busy;
  $('#pname').textContent=p?p.name:'Chưa mở dự án';$('#bcn').innerHTML='&nbsp;'+esc(p?.name||'—')+'&nbsp;';$('#bcn').title=p?.name||'';fitBc();
  // kịch bản
  const ta=$('#stxt');if(ta&&cur){if(cur.source){dirty=false;clearTimeout(st)}if(document.activeElement!==ta&&!dirty&&ta.value!==cur.script)ta.value=cur.script;ta.disabled=busy;ta.readOnly=Boolean(cur.source);$$('#pickScript,[data-a=pickScript]').forEach(b=>{const lk=Boolean(cur.source);b.disabled=lk;b.setAttribute('aria-disabled',String(lk));b.title=lk?'Dự án nạp từ JSON: chữ lấy từ tệp JSON, không chọn file .txt':''});const sc=nd('script');$('#serr').innerHTML=errBox(sc.error);$('#smeta').textContent=sc.error?'Chạy lỗi — sửa kịch bản rồi bấm Start':cur.source?`Chữ lấy từ JSON (chỉ đọc) · ${sc.detail?sc.detail.sentences+' câu':'nạp JSON mới để đổi'}`:sc.detail?`${sc.detail.sentences} câu · ${sc.detail.paragraphs} đoạn · ${sc.detail.chars} ký tự`:(saved||'Chưa chạy')}
  $('#hint').hidden=!!cur;
  $('#qpill').textContent=cur?.busy?(cur.queue_position?`Hàng đợi · vị trí ${cur.queue_position}`:'Đang chạy 1'):'Hàng đợi 0';
  if(sel)fillInsp(sel,true);
  draw()}
const rl=$('#runline');rl.innerHTML='<span class="lb" id="runcount">Chưa mở dự án</span>'+ORDER.map(i=>`<span class="st wait">${esc(TITLE[i])}</span>`).join('')+'<i id="prog"></i>';

/* ---------- polling ---------- */
async function refresh(){clearTimeout(timer);if(!cur)return;
  try{cur=await api('GET','/projects/'+encodeURIComponent(cur.project.id));paint()}catch(e){fail(e)}
  if(cur?.busy)timer=setTimeout(refresh,1000)}
async function openProject(id){try{cur=await api('GET','/projects/'+encodeURIComponent(id));localStorage.setItem('canvas.pid',id);dirty=false;saved='';Object.keys(sig).forEach(k=>delete sig[k]);$('#pmenu').hidden=true;paint();if(cur.busy)timer=setTimeout(refresh,1000)}catch(e){fail(e);if(e.code==='E_PROJECT_NOT_FOUND')localStorage.removeItem('canvas.pid')}}
async function act(fn){if(busyReq)return;busyReq=true;try{const r=await fn();if(r?.project)cur=r;paint();clearTimeout(timer);if(cur?.busy)timer=setTimeout(refresh,800)}catch(e){fail(e);await refresh()}finally{busyReq=false}}
const runFlow=(body={})=>act(async()=>{await flushScript();return api('POST',`/projects/${encodeURIComponent(cur.project.id)}/run`,body)});

/* ---------- kịch bản ---------- */
let dirty=false,saved='',st=0;
async function flushScript(){if(cur?.source)dirty=false;if(!dirty||!cur)return;clearTimeout(st);const t=$('#stxt').value;dirty=false;try{await api('PUT',`/projects/${encodeURIComponent(cur.project.id)}/script`,{text:t});cur.script=t;saved='Đã lưu'}catch(e){dirty=true;throw e}}
document.addEventListener('input',e=>{if(e.target.id!=='stxt'||!cur||cur.source)return;dirty=true;saved='Đang lưu…';$('#smeta').textContent=saved;clearTimeout(st);st=setTimeout(()=>flushScript().then(()=>refresh(),fail),700)});
document.addEventListener('click',e=>{if(e.target.id==='pickScript'&&!cur?.source)$('#fscript').click()});
$('#fscript').onchange=e=>{const f=e.target.files[0];e.target.value='';if(!f||!cur||cur.source)return;if(!/\.txt$/i.test(f.name)||(f.type&&f.type!=='text/plain'))return toast('Chỉ nhận tệp .txt (văn bản thuần).',true);if(f.size>500000)return (console.warn('E_SCRIPT_BIG'),toast('Tệp quá lớn (tối đa 500 KB).',true));
  const r=new FileReader();r.onload=()=>{const t=String(r.result);const t2=t.replace(/^\ufeff/,'');if(t2.includes('\u0000'))return toast('Tệp không phải văn bản thuần (có dữ liệu nhị phân).',true);$('#stxt').value=t2;dirty=true;flushScript().then(()=>refresh(),fail)};r.readAsText(f,'utf-8')};
/* ---------- ảnh ---------- */
$('#fimg').onchange=e=>{const fs=[...e.target.files];e.target.value='';if(!cur||!fs.length)return;
  act(async()=>{let last=null;for(const f of fs){const b64=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=no;r.readAsDataURL(f)});last=await api('POST',`/projects/${encodeURIComponent(cur.project.id)}/assets`,{name:f.name,data_base64:b64})}return last})};

/* ---------- inspector ---------- */
const INSP_W=340,INSP_GAP=24;
function kv(k,v){return `<div class="kv"><div class="lab">${esc(k)}</div><div class="fld" style="overflow-wrap:anywhere;word-break:normal">${esc(v)}</div></div>`}
function inspHtml(id){
  const n=nd(id),dis=DISABLED.includes(id),busy=!!cur?.busy;let h=`<div style="display:flex;align-items:center"><h3>${esc(TITLE[id])}</h3><button class="close" aria-label="Đóng">×</button></div><div class="lab">${esc(id)} · ${dis?'chưa bật':({script:'trong server',tts:'VieNeu · hàng đợi',assets:'trong server',render:'M1 · hàng đợi',export:'trong server'}[id])}</div>`;
  if(!cur)return h+'<div class="empty">Mở hoặc tạo dự án trước.</div>';
  if(dis)return h+kv('Trạng thái','Chưa bật')+kv('Lý do',defs[id]?.reason||'')+`<div style="display:flex;gap:8px;margin-top:auto"><button class="btn" style="flex:1" disabled>Chạy node này</button></div>`;
  h+=kv('Trạng thái',({wait:'Chờ',run:'Đang chạy',done:'Xong',error:'Lỗi'})[n.status]||n.status);
  if(n.started_at&&n.ended_at)h+=kv('Thời gian',((Date.parse(n.ended_at)-Date.parse(n.started_at))/1000).toFixed(1)+' giây');
  if(n.error)h+=errBox(n.error);
  if(id==='script'){h+=kv('Kịch bản',n.detail?`${n.detail.title||'(không tiêu đề)'} — ${n.detail.sentences} câu`:'Chưa chạy')+`<button class="btn" data-a="pickScript">Chọn file .txt</button>`}
  if(id==='tts'){h+=`<div class="kv"><div class="lab">Giọng (vieneu:&lt;tên&gt;)</div><input type="text" id="ivoice" value="${esc(cur.project.settings.voice)}" ${busy?'disabled':''}></div><button class="btn" data-a="saveVoice" ${busy?'disabled':''}>Lưu giọng</button>`+(n.detail?kv('Đã đọc',`${n.detail.sentences} câu (${n.detail.synthesized} câu mới)`):'')}
  if(id==='assets'){h+=`<div style="display:flex;gap:8px"><button class="btn" style="flex:1" data-a="addImg" ${busy?'disabled':''}>Thêm ảnh</button><button class="btn" style="flex:1" data-a="sample" ${busy?'disabled':''}>Dùng ảnh mẫu</button></div>`+(cur.assets.length?`<div class="thumbs">${cur.assets.map(x=>`<div style="position:relative"><img src="${fileUrl('assets/'+x.name)}" alt="${esc(x.name)}" title="${esc(x.name)}"><button data-del="${esc(x.name)}" aria-label="Xoá ${esc(x.name)}" style="position:absolute;right:4px;top:4px;width:20px;height:20px;border-radius:50%;background:#000b;color:#fff" ${busy?'disabled':''}>×</button></div>`).join('')}</div>`:'<div class="empty">Chưa có ảnh.</div>')+kv('Ảnh được ghép','mỗi ảnh một cảnh, theo thứ tự tên tệp')}
  if(id==='render'&&n.detail?.mp4)h+=kv('Tệp M1',n.detail.mp4)+kv('Kích thước',`${n.detail.width}×${n.detail.height} · ${mmss(n.detail.duration_sec)}`);
  if(id==='export'&&cur.project.output)h+=kv('Đường dẫn',cur.project.output.path)+`<a class="lnk" href="${fileUrl('output/'+cur.project.output.file)}" target="_blank" rel="noopener">Mở / tải MP4</a>`;
  h+=`<div style="display:flex;gap:8px;margin-top:auto"><button class="btn" style="flex:1" data-a="runOne" ${busy?'disabled':''}>Chạy node này</button><button class="btn" style="flex:1" data-a="runFrom" ${busy?'disabled':''}>Chạy lại từ đây</button></div>`;return h}
let inspSig='';
function fillInsp(id,soft){const i=$('#insp');if(soft&&i.contains(document.activeElement)&&document.activeElement.matches('input'))return;
  const h=inspHtml(id);if(soft&&h===inspSig)return;inspSig=h;i.innerHTML=h;
  i.querySelector('.close').onclick=()=>select(id);
  i.querySelectorAll('[data-a]').forEach(b=>b.onclick=()=>({
    pickScript:()=>{if(!cur?.source)$('#fscript').click()},addImg:()=>$('#fimg').click(),
    sample:()=>act(()=>api('POST',`/projects/${encodeURIComponent(cur.project.id)}/assets/sample`)),
    saveVoice:()=>act(()=>api('PUT',`/projects/${encodeURIComponent(cur.project.id)}/settings`,{voice:$('#ivoice').value.trim()})).then(()=>toast('Đã lưu giọng')),
    runOne:()=>runFlow({from:id,to:id}),runFrom:()=>runFlow({from:id})}[b.dataset.a])());
  i.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>act(()=>api('DELETE',`/projects/${encodeURIComponent(cur.project.id)}/assets/${encodeURIComponent(b.dataset.del)}`)))}
function select(id,foc){$$('.node').forEach(n=>n.classList.remove('sel'));const n=$('#n-'+id),i=$('#insp');
  if(!n||sel===id){sel=null;i.classList.remove('open');$('#view').classList.remove('insp-open');layout();return}
  sel=id;n.classList.add('sel');inspSig='';fillInsp(id);i.classList.add('open');$('#view').classList.add('insp-open');layout();if(foc)i.querySelector('.close').focus()}
function toggle(n,force){const o=force!==undefined?force:!n.classList.contains('open');n.classList.toggle('open',o);n.setAttribute('aria-expanded',o);layout()}
$$('.node').forEach(n=>{const h=n.querySelector('.nh'),id=n.dataset.k;h.tabIndex=0;h.setAttribute('role','button');
  const chip=n.classList.contains('chip');
  h.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(id,true)}});
  n.addEventListener('click',e=>{if(moved)return;if(e.target.closest('textarea,input,button,video,a,img'))return;if(chip&&!(sel&&sel!==id))toggle(n);select(id)})});
$('#view').addEventListener('click',e=>{if(moved)return;if(['view','stage','nodes','wires'].includes(e.target.id)){if(sel)select(sel);$$('.node.chip.open').forEach(n=>toggle(n,false))}});

/* ---------- bố cục, pan, zoom (mượt như mockup: chỉ đổi transform) ---------- */
function layout(){const v=$('#view');ze=z;px=0;py=0;const W=1416-72;
  if(sel){const lim=innerWidth-INSP_W-INSP_GAP,l0=76;ze=Math.max(.5,Math.min(z,(lim-l0)/W));px=l0-72*ze;const sn=$('#n-'+sel),sl=sn.offsetLeft*ze,sr=sl+sn.offsetWidth*ze;if(px+sr>lim)px=lim-sr;if(px+sl<l0)px=l0-sl;
    const cb=$('#ctl').getBoundingClientRect().bottom+8;py=Math.max(0,cb-(v.getBoundingClientRect().top+64*ze))}
  px+=ox;py+=oy;$('#view').classList.toggle('panned',px<0);applyT()}
const applyT=()=>{$('#stage').style.transform=`translate(${px}px,${py}px) scale(${ze})`};
const setZ=v=>{z=Math.min(1.5,Math.max(.4,v));layout()};
$('#zi').onclick=()=>setZ(z+.1);$('#zo').onclick=()=>setZ(z-.1);$('#zf').onclick=()=>{ox=oy=0;z=zFit;layout()};
$('#view').addEventListener('wheel',e=>{if(e.target.closest('#insp,#pmenu,textarea,video'))return;e.preventDefault();const r=$('#view').getBoundingClientRect(),cx=e.clientX-r.left,cy=e.clientY-r.top,sx=(cx-px)/ze,sy=(cy-py)/ze;setZ(z*(e.deltaY<0?1.08:.93));ox+=cx-(px+sx*ze);oy+=cy-(py+sy*ze);layout()},{passive:false});
let drag=null,moved=false;
$('#view').addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('.node,.fl'))return;drag={x:e.clientX,y:e.clientY,ox,oy};moved=false;$('#view').classList.add('dragging');$('#view').setPointerCapture(e.pointerId)});
$('#view').addEventListener('pointermove',e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>4)moved=true;if(moved){ox=drag.ox+dx;oy=drag.oy+dy;layout()}});
const endDrag=()=>{drag=null;$('#view').classList.remove('dragging');setTimeout(()=>moved=false,0)};$('#view').addEventListener('pointerup',endDrag);$('#view').addEventListener('pointercancel',endDrag);
/* Nhãn "Dự án: <tên>" không bao giờ chồng lên thanh #ctl: bề rộng tối đa = mép trái #ctl − mép trái nhãn − 16px; tên dài thì cắt bằng "…" (title giữ tên đầy đủ). */
function fitBc(){const bc=$('#bc'),ctl=$('#ctl');if(!bc||!ctl)return;bc.style.maxWidth='';const room=Math.floor(ctl.getBoundingClientRect().left-bc.getBoundingClientRect().left-16);bc.style.maxWidth=Math.max(0,room)+'px'}
addEventListener('resize',()=>{layout();fitBc()});
new ResizeObserver(fitBc).observe($('#ctl'));fitBc();

/* ---------- menu dự án ---------- */
async function renderMenu(){const m=$('#pmenu');let list=[];try{list=(await api('GET','/projects')).projects}catch(e){fail(e)}
  m.innerHTML=`<div class="lab">Dự án (mỗi dự án một thư mục data/projects/…)</div>`+(list.length?list.map(p=>`<div class="li" data-id="${esc(p.id)}" tabindex="0" role="button"><b>${esc(p.name)}</b><small>${esc(vnTime(p.updated_at||p.created_at))}</small></div>`).join(''):'<div class="empty">Chưa có dự án nào.</div>')+
   `<div class="lab" style="margin-top:8px">Tạo dự án mới</div><input type="text" id="pnew" placeholder="Tên dự án" aria-label="Tên dự án mới"><div class="row"><button class="btn" style="flex:1" id="pcreate">Tạo trống</button><button class="btn" style="flex:1" id="psample">Tạo từ mẫu</button></div>`;
  m.querySelectorAll('[data-id]').forEach(el=>{const go=()=>openProject(el.dataset.id);el.onclick=go;el.onkeydown=e=>{if(e.key==='Enter')go()}});
  const mk=sample=>async()=>{const name=$('#pnew').value.trim()||(sample?'Demo xưởng in':'Dự án mới');await creating(async()=>{const r=await api('POST','/projects',{name,sample});await openProject(r.project.id)})};
  $('#pcreate').onclick=mk(false);$('#psample').onclick=mk(true)}
$('#pbtn').onclick=async()=>{const m=$('#pmenu'),o=m.hidden;if(o)await renderMenu();m.hidden=!o;$('#pbtn').setAttribute('aria-expanded',o)};
$('#start').onclick=()=>{if(cur&&!cur.busy)runFlow({})};
$('#stopb').onclick=()=>act(()=>api('POST',`/projects/${encodeURIComponent(cur.project.id)}/stop`));
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(!$('#pmenu').hidden){$('#pmenu').hidden=true;$('#pbtn').focus()}else if(sel)select(sel)}});

/* ---------- khởi động ---------- */
(async()=>{zFit=Math.min(1,Math.max(.5,(innerWidth-16)/1440));z=zFit;
  try{defs=Object.fromEntries((await api('GET','/nodes')).nodes.map(n=>[n.id,n]))}catch(e){fail(e)}
  layout();paint();
  const pid=localStorage.getItem('canvas.pid');if(pid)await openProject(pid);paint()})();

$('#hOpen').onclick=()=>$('#pbtn').click();
$('#hSample').onclick=()=>creating(async()=>{const r=await api('POST','/projects',{name:'Demo xưởng in',sample:true});await openProject(r.project.id)});
