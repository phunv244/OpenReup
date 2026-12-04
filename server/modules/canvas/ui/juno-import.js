/* Nút "Nạp JSON": nạp kịch bản JSON của Juno thành DỰ ÁN MỚI (không ghi đè dự án đang mở, không xoá output cũ). Dùng api/act/cur/toast/fail/openProject của canvas.js. */
(()=>{
const MAX=900000; // khớp bodyLimit 1 MB của POST /projects/:id/import
const pick=document.createElement('input');pick.type='file';pick.accept='.json,application/json';pick.hidden=true;document.body.append(pick);
const btn=document.createElement('button');btn.className='cb';btn.id='juno-import';btn.type='button';btn.textContent='Nạp JSON';btn.title='Nạp kịch bản JSON của Juno (ảnh + ghi công thật)';
$('#ctl').insertBefore(btn,$('#start'));
btn.onclick=()=>pick.click();
pick.onchange=e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  if(f.size>MAX)return toast('E_JUNO_BIG: tệp JSON quá lớn (tối đa 900 KB).',true);
  const r=new FileReader();
  r.onerror=()=>toast('Không đọc được tệp.',true);
  r.onload=async()=>{
    let json;try{json=JSON.parse(String(r.result))}catch{return toast('E_JUNO_JSON: tệp không phải JSON hợp lệ.',true)}
    try{
      const res=await api('POST','/projects/import',{json});
      await openProject(res.project.id); /* mở dự án mới; dự án cũ còn nguyên trong menu Dự án */
      const w=res.warnings||[];
      toast(`Đã tạo dự án mới từ JSON (${json.scenes.length} cảnh)`+(w.length?` · ${w.length} cảnh báo: ${w.slice(0,2).join(' · ')}`:''),false);
    }catch(err){fail(err);if(err.details?.length)toast(`${err.code} (${err.details.length} lỗi): ${err.details.slice(0,4).join(' · ')}${err.details.length>4?' …':''}`,true)}
  };
  r.readAsText(f,'utf-8');
};
})();
