/* Nút "Nạp JSON": nạp kịch bản JSON của Juno thành DỰ ÁN MỚI (không ghi đè dự án đang mở, không xoá output cũ). Dùng api/act/cur/toast/fail/openProject của canvas.js. */
(()=>{
const MAX=900000; // khớp bodyLimit 1 MB của POST /projects/import
const pick=document.createElement('input');pick.type='file';pick.accept='.json,application/json';pick.hidden=true;document.body.append(pick);
const btn=document.createElement('button');btn.className='cb';btn.id='juno-import';btn.type='button';btn.textContent='Nạp JSON';btn.title='Nạp kịch bản JSON của Juno (ảnh + ghi công thật)';
$('#ctl').insertBefore(btn,$('#start'));
/* Báo lỗi JSON bằng tiếng Việt, luôn kèm dòng/cột (cùng thuật toán describeJsonError ở server/modules/canvas/juno-import.mjs). V8 có lúc không nêu vị trí
   ("Unexpected end of JSON input" khi tệp cụt, "Unexpected token…" khi có ký tự lạ) nên dò bằng tiền tố ngắn nhất không còn là "chưa kết thúc". */
const INC=/end of JSON input|Unterminated string/;
function jsonErrPos(raw,ex){
  const msg=String(ex?.message||'');
  if(INC.test(msg))return{pos:raw.length,cut:true};
  let m=/position (\d+)/.exec(msg);
  if(m){const pos=Math.min(+m[1],raw.length);return{pos,cut:pos>=raw.trimEnd().length}}
  m=/line (\d+) column (\d+)/.exec(msg);
  if(m){const ls=raw.split('\n');return{pos:ls.slice(0,m[1]-1).reduce((a,x)=>a+x.length+1,0)+(+m[2]-1),cut:false}}
  const bad=n=>{try{JSON.parse(raw.slice(0,n));return false}catch(e){const em=String(e?.message),q=/position (\d+)/.exec(em);return !INC.test(em)&&!(q&&+q[1]>=n)}};
  let lo=1,hi=raw.length;while(lo<hi){const mid=(lo+hi)>>1;if(bad(mid))hi=mid;else lo=mid+1}
  return{pos:Math.max(0,lo-1),cut:false}}
function jsonErr(raw,ex){
  console.warn('E_JUNO_JSON',ex.message);
  const{pos,cut}=jsonErrPos(raw,ex),pre=raw.slice(0,pos),line=pre.split('\n').length,col=pos-pre.lastIndexOf('\n');
  if(cut)return `Tệp JSON bị cụt: hết tệp ở dòng ${line}, cột ${col} mà còn thiếu dấu đóng ngoặc hoặc dấu nháy kép.`;
  const ctx=raw.slice(Math.max(0,pos-20),pos+20).replace(/\s+/g,' ');
  return `Tệp không phải JSON hợp lệ. Lỗi ở dòng ${line}, cột ${col}. Gần: "${ctx}". Kiểm tra dấu phẩy, ngoặc, dấu nháy kép.`}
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
