/* Nút "Nạp JSON": nạp kịch bản JSON của Juno vào dự án đang mở (chưa có dự án thì tạo mới). Dùng api/act/cur/toast/fail/openProject của canvas.js. */
(()=>{
const MAX=900000; // khớp bodyLimit 1 MB của POST /projects/:id/import
const pick=document.createElement('input');pick.type='file';pick.accept='.json,application/json';pick.hidden=true;document.body.append(pick);
const btn=document.createElement('button');btn.className='cb';btn.id='juno-import';btn.type='button';btn.textContent='Nạp JSON';btn.title='Nạp kịch bản JSON của Juno (ảnh + ghi công thật)';
$('#ctl').insertBefore(btn,$('#start'));
btn.onclick=()=>{if(!cur?.busy)pick.click();else toast('Đang chạy, chưa nạp JSON được.',true)};
pick.onchange=e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  if(f.size>MAX)return toast('E_JUNO_BIG: tệp JSON quá lớn (tối đa 900 KB).',true);
  const r=new FileReader();
  r.onerror=()=>toast('Không đọc được tệp.',true);
  r.onload=async()=>{
    let json;try{json=JSON.parse(String(r.result))}catch{return toast('E_JUNO_JSON: tệp không phải JSON hợp lệ.',true)}
    try{
      if(!cur){const c=await api('POST','/projects',{name:String(json?.title||'Kịch bản Juno').slice(0,80)});await openProject(c.project.id);if(!cur)return}
      const res=await api('POST',`/projects/${encodeURIComponent(cur.project.id)}/import`,{json});clearTimeout(timer);cur=res;paint(); /* act() bị bỏ qua khi busyReq đang bật nên vẽ trực tiếp */
      toast(`Đã nạp ${json.scenes.length} cảnh từ JSON`);
    }catch(err){fail(err);if(err.details?.length)toast(`${err.code}: ${err.details.slice(0,3).join(' · ')}`,true)}
  };
  r.readAsText(f,'utf-8');
};
})();
