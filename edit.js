let opening=0, editingId=null, editBusy=false, draftTimer, pendingDraftRestore, editSession=null;
const normalized=s=>s.replace(/\r\n?/g,'\n');
const hasUnsavedEdit=()=>currentState==='edit' && editorTextarea.value!==originalContent;
function editedText(){
    const s=editorTextarea.value;
    if(s===originalContent)return currentFile.content;
    return /\r\n/.test(currentFile.content)&&!/(^|[^\r])\n/.test(currentFile.content)?s.replace(/\n/g,'\r\n'):s;
}
async function openDoc(id,opts={}) {
    if(!opts.jump&&!opts.force&&!opts.hit&&currentState==='read'&&currentFile?.id===id){closeDrawer();return}
    if(!opts.skipConfirm&&!await confirmLeaveEdit())return;
    const ticket=++opening;
    let f;
    try{f=await loadDoc(id)}catch(e){showAlert('打开失败',e.message);return}
    if(ticket!==opening)return;
    if(!f){notify('这篇文档已经不在了');return}
    if(currentState==='read')saveReadPos();
    currentFile=f;
    closeDrawer();closeTocMobile();
    if(library){
        const u={id,count:(usage.get(id)?.count||0)+1,time:Date.now()};
        usage.set(id,u);writeOne('usage',id,u).catch(()=>{});
    }
    await switchState('read');
    if(currentState!=='read'||currentFile?.id!==id)return;
    if(opts.hit){
        hideResumePill();
        if(opts.page&&sourceSession)await sourceSession.reveal(opts.page);
        if(currentFile===f)await findInside(opts.hit);
    }
    else if(opts.jump){
        const pos=getReadPos(id);
        if(sourceSession){const saved=+lsGet('mdr-source:'+id);if(saved>0&&saved<sourceSession.blob.size)await sourceSession.page(saved)}
        else if(pos){hideResumePill();restoreReadPos(pos)}
    }
    return true;
}
async function confirmLeaveEdit() {
    if(editBusy)return false;
    if(!hasUnsavedEdit())return true;
    const v=await ask({title:'有未保存的修改',message:'「'+currentFile.title+'」的修改还没保存。',buttons:[
        {text:'保存',value:'save',bold:true},{text:'不保存',value:'discard',style:'destructive'},{text:'取消',value:'cancel',style:'cancel'}]});
    if(v==='save')return commitEdit();
    return v==='discard';
}
function draftStatus(msg,error=false) {
    const el=document.getElementById('draft-status');
    el.textContent=msg;
    el.classList.toggle('failed',error);
}
async function draftsFor(id){
    const list=library?await readAll('drafts',draftRange(id)):[];
    try{
        const raw=lsGet('mdr-draft:'+id);
        if(raw){const d=JSON.parse(raw);if(typeof d.content==='string')list.push({...d,id,raw})}
    }catch{}
    return list.sort((a,b)=>b.at-a.at);
}
async function dropDraft(d){
    if(!d)return;
    if(d.raw){if(lsGet('mdr-draft:'+d.id)===d.raw)lsRemove('mdr-draft:'+d.id);return}
    await connected(db=>{
        const tx=db.transaction('drafts','readwrite'),store=tx.objectStore('drafts'),key=[d.id,d.owner];
        store.get(key).onsuccess=e=>{if(e.target.result?.at===d.at)store.delete(key)};
        return complete(tx);
    });
}
function clearOwnDraft(){
    clearTimeout(draftTimer);
    const s=editSession;
    if(!s)return;
    editSession=null;
    Promise.all([dropDraft(s.last),dropDraft(s.adopted)]).catch(()=>notify('旧草稿未清除，可在草稿箱检查'));
    draftStatus('');
}
function scheduleDraftSave(){
    clearTimeout(draftTimer);
    draftStatus(hasUnsavedEdit()?'正在编辑…':'');
    draftTimer=setTimeout(saveDraftNow,550);
}
async function saveDraftNow(){
    clearTimeout(draftTimer);
    const s=editSession;
    if(!s||currentState!=='edit'||editBusy)return;
    if(!hasUnsavedEdit()){
        if(s.last)await dropDraft(s.last).catch(()=>notify('草稿清理失败'));
        return;
    }
    const d={owner:s.owner,id:s.id,rev:s.rev,content:editorTextarea.value,title:currentFile.title,at:Date.now(),fresh:currentFile.fresh,folderId:currentFile.folderId};
    s.last=d;
    try{
        await writeOne('drafts',[d.id,d.owner],d);
        if(s===editSession && s.last===d && editorTextarea.value===d.content)draftStatus('草稿已保存');
    }catch(e){if(s===editSession)draftStatus('草稿保存失败，请手动保存或下载',true)}
}
async function restoreDraftIfAny() {
    const f=currentFile;
    const s=editSession={id:f.id,owner:uid(),rev:f.rev};
    draftStatus('');
    const requested=pendingDraftRestore;pendingDraftRestore=null;
    const d=requested?.id===f.id?requested:(await draftsFor(f.id))[0];
    if(editSession!==s||!d||d.content===originalContent||hasUnsavedEdit())return;
    const stale=d.fresh?!f.fresh:d.rev?d.rev!==f.rev:d.base!==f.content;
    const v=stale||!requested?await ask({title:stale?'旧草稿与当前版本不同':'有未保存的草稿',
        message:stale?'正文已更新，旧草稿只能另存一份。当前正文将保留。':fmtTime(d.at)+' 有未保存的修改。',
        buttons:[{text:stale?'另存为新文档':'恢复草稿',value:'restore',bold:true},{text:'丢弃',value:'discard',style:'destructive'},{text:'取消',value:'cancel',style:'cancel'}]}):'restore';
    if(editSession!==s)return;
    if(v==='discard'){await dropDraft(d);return}
    if(v!=='restore')return;
    if(stale){
        const copy=await createFile(f.title+'（旧草稿）',d.content,SAVE_FAIL_EDIT);
        if(copy){await dropDraft(d);await openDoc(copy.id,{skipConfirm:true})}
        return;
    }
    editorTextarea.value=d.content;s.adopted=d;draftStatus('已恢复草稿');
}
// 新建之后还没保存过的文档只存在于草稿里，文档库里没有它。页面被系统关掉再打开，原来首页什么都不提，
// 只有想得起来去「草稿箱」翻的人才找得回来。这里把最近的一份找出来，首页直接给入口。
async function orphanDrafts(){
    const keys=await connected(db=>req(db.transaction('drafts').objectStore('drafts').getAllKeys()));
    const rows=await Promise.all(keys.filter(k=>!byId.has(k[0])).slice(0,200).map(k=>readOne('drafts',k)));
    return rows.filter(d=>d?.fresh&&typeof d.content==='string').sort((a,b)=>b.at-a.at);
}
async function resumeFreshDraft(d){
    if(!await confirmLeaveEdit())return;
    pendingDraftRestore=d;
    currentFile={id:d.id,title:d.title,content:'# '+d.title+'\n\n',folderId:paths.has(d.folderId)?d.folderId:'root',fresh:true};
    closeDrawer();await switchState('edit');
}
async function renderDraftBar(){
    draftBarSlot.replaceChildren();
    const f=currentFile;
    if(!f||f.temporary||f.content instanceof Blob)return;
    const d=(await draftsFor(f.id)).find(d=>d.content!==normalized(f.content));
    if(!d||f!==currentFile||currentState!=='read')return;
    const bar=document.createElement('div');bar.className='draft-bar';
    const label=document.createElement('span');label.className='dt';label.textContent=fmtTime(d.at)+' 有未保存的草稿';
    const go=button('继续编辑',()=>{pendingDraftRestore=d;switchState('edit')});
    const drop=button('丢弃',async()=>{if(await confirmAsk('丢弃这份草稿？','不影响已保存的正文。','丢弃',true)){await dropDraft(d);renderDraftBar()}});
    drop.className='danger';bar.append(label,go,drop);draftBarSlot.replaceChildren(bar);
}
async function commitEdit() {
    if(editBusy||currentState!=='edit')return false;
    editBusy=true;editorTextarea.readOnly=true;
    try{
        const f=currentFile,content=editedText(),stored=await loadDoc(f.id);
        let copy=!!f.temporary;
        if(!f.fresh&&!copy&&(!stored||stored.rev!==f.rev&&stored.content!==content)){
            const v=await ask({title:'这篇文档在别处被改过',message:stored?'另一页已保存更新，覆盖前会保留历史版本。':'原文档已移入回收站或替换。建议另存。',
                buttons:[{text:'另存为新文档',value:'copy',bold:true},...(stored?[{text:'覆盖保存',value:'overwrite',style:'destructive'}]:[]),{text:'取消',value:'cancel',style:'cancel'}]});
            if(!['copy','overwrite'].includes(v))return false;
            copy=v==='copy';
        }
        let next;
        if(copy||f.fresh)next=await createFile(f.title+(copy&&!f.temporary?'（我的版本）':''),content,SAVE_FAIL_EDIT,{folderId:paths.has(f.folderId)?f.folderId:'root',...(f.fresh?{id:f.id}:{})});
        else if(stored.content===content)next=stored;
        else {
            const ok=await mutateDB(db=>{
                const file=db.files.find(x=>x.id===f.id);
                if(!file||file.rev!==stored.rev)throw Error(changedElsewhere);
                file.content=content;file.timestamp=Date.now();
            },SAVE_FAIL_EDIT);
            if(ok)next={...byId.get(f.id),content};
        }
        if(!next)return false;
        currentFile=next;originalContent=normalized(content);clearOwnDraft();
        // 保存之后不一定离开编辑页（保存完在下一步点了取消）。接着写的字还得有草稿兜底，
        // 所以马上开一个新的草稿会话，并认准保存后的这一篇（另存、新文档会换编号）。
        editingId=next.id;editSession={id:next.id,owner:uid(),rev:next.rev};
        return true;
    }catch(e){showAlert('保存失败',e.message);return false}
    finally{editBusy=false;editorTextarea.readOnly=false}
}
async function saveEdit(){if(await commitEdit())await switchState('read')}
async function cancelEdit(explicit=false){
    if(editBusy||currentState!=='edit')return;
    if(!explicit && hasUnsavedEdit() && !await confirmAsk('放弃修改？','本次编辑不会保存。','放弃',true))return;
    const f=currentFile;
    if(!f.fresh&&!f.temporary)currentFile=await loadDoc(f.id);
    await switchState(f.fresh||!currentFile?'home':'read');
}
async function resetEdit(){
    if(!await confirmAsk('恢复到未修改前？','编辑框会回到进入时的内容。','恢复',true))return;
    editorTextarea.value=originalContent;
    clearOwnDraft();editSession={id:currentFile.id,owner:uid(),rev:currentFile.rev};
    tocPending=null;if(editTocVisible())generateEditTOC(true);schedulePreview(true);
}
window.addEventListener('beforeunload',e=>{if(hasUnsavedEdit()){saveDraftNow();e.preventDefault();e.returnValue=''}});
