/* Nút "Nạp JSON": nạp kịch bản JSON của Juno thành DỰ ÁN MỚI (không ghi đè dự án đang mở, không xoá output cũ). Dùng api/act/cur/toast/fail/openProject của canvas.js. */
(()=>{
const MAX=900000; // khớp bodyLimit 1 MB của POST /projects/import
const pick=document.createElement('input');pick.type='file';pick.accept='.json,application/json';pick.hidden=true;document.body.append(pick);
const btn=document.createElement('button');btn.className='cb';btn.id='juno-import';btn.type='button';btn.textContent='Nạp JSON';btn.title='Nạp kịch bản JSON của Juno (ảnh + ghi công thật)';
$('#ctl').insertBefore(btn,$('#start'));
/* Báo lỗi JSON bằng tiếng Việt, kèm dòng/cột nếu tính được (không hiện "Unexpected token" thô). */
function jsonErr(raw,ex){
  let pos=NaN;const m=/position (\d+)/.exec(ex.message||'');if(m)pos=+m[1];
  else{const l=/line (\d+) column (\d+)/.exec(ex.message||'');if(l){const ls=raw.split('\n');pos=ls.slice(0,l[1]-1).reduce((a,x)=>a+x.length+1,0)+(+l[2]-1)}}
  console.warn('E_JUNO_JSON',ex.message);let msg='Tệp không phải JSON hợp lệ.';
  if(Number.isFinite(pos)){const pre=raw.slice(0,pos),line=pre.split('\n').length,col=pos-pre.lastIndexOf('\n');msg+=` Lỗi ở dòng ${line}, cột ${col}.`;const ctx=raw.slice(Math.max(0,pos-20),pos+20).replace(/\s+/g,' ');msg+=` Gần: "${ctx}". Kiểm tra dấu phẩy, ngoặc, dấu nháy kép.`}
  else msg+=' Kiểm tra dấu phẩy, ngoặc và dấu nháy kép.';
  return msg}
btn.onclick=()=>pick.click();
pick.onchange=e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  if(f.size>MAX)return (console.warn('E_JUNO_BIG'),toast('Tệp JSON quá lớn (tối đa 900 KB).',true));
  const r=new FileReader();
  r.onerror=()=>toast('Không đọc được tệp.',true);
  r.onload=async()=>{
    const raw=String(r.result).replace(/^\ufeff/,'');
    if(!raw.trim())return toast('Tệp JSON trống. Hãy chọn tệp kịch bản Juno.',true);
    let json;try{json=JSON.parse(raw)}catch(ex){return toast(jsonErr(raw,ex),true)}
    try{
      const res=await api('POST','/projects/import',{json});
      await openProject(res.project.id); /* mở dự án mới; dự án cũ còn nguyên trong menu Dự án */
      const w=res.warnings||[];
      toast(`Đã tạo dự án mới từ JSON (${json.scenes.length} cảnh)`+(w.length?` · ${w.length} cảnh báo: ${w.slice(0,2).join(' · ')}`:''),false);
    }catch(err){console.warn(err.code,err.details||'');
      toast(err.details?.length?`Kịch bản có ${err.details.length} lỗi: ${err.details.slice(0,4).join(' · ')}${err.details.length>4?' …':''}`:err.message,true)}
  };
  r.readAsText(f,'utf-8');
};
})();
