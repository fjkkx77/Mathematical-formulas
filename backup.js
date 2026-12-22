const backupMenu=()=>{
    const last=lsGet('mdr-last-export'),count=byId.size;
    showActionMenu([
        labelRow('共 '+count+' 篇 · '+(last?'上次导出 '+fmtTime(+last):'还没导出过')),labelRow(openStatsLine()),
        item('导出全部文档（备份文件）',()=>exportAll(),'file-export'),
        item('从备份文件恢复',()=>fileRestoreInput.click(),'file-import'),
        item('恢复替换前的文档库',async()=>{
            const snap=await readOne('system','snapshot');
            if(!snap)return notify('暂无替换前的副本');
            await restoreData(snap,true);
        },'clock-rotate-left'),
        ...(lsGet(DB_KEY)?[item('下载旧版原始文档库',()=>downloadText('旧版文档库.json',lsGet(DB_KEY),'application/json'),'download')]:[]),
        item('为什么要备份',()=>showAlert('为什么要备份','文档只保存在此浏览器。清除网站数据、更换设备或系统回收空间时，文档、草稿和历史都可能丢失。请定期把备份下载到其他位置。'),'circle-info')
    ]);
};
el('menu-backup').onclick=backupMenu;
const MAGIC='MDRB02\n';
async function snapshot(ids){
    const version=revision, {folders,files}=getDB();
    const chosen=ids?files.filter(f=>ids.has(f.id)):files;
    const full=[];
    for(let i=0;i<chosen.length;i+=500){
        const tx=library.transaction('body');
        full.push(...await Promise.all(chosen.slice(i,i+500).map(async m=>{
            const content=await req(tx.objectStore('body').get(m.id));
            if(content==null)throw Error('正文缺失，已停止备份');
            return {...m,content};
        })));
    }
    const bundles=new Set(chosen.map(f=>f.bundle).filter(Boolean));
    const assets=(await readAll('assets')).filter(a=>bundles.has(a.bundle));
    if(await readOne('system','revision')!==version)throw Error(changedElsewhere);
    return {files:full,folders,assets};
}
async function exportAll(ids){
    try{
        const db=await snapshot(ids), base='markdown-reader-备份-'+dateStamp();
        if(db.assets.length||db.files.some(f=>f.content instanceof Blob)||db.files.reduce((n,f)=>n+f.bytes,0)>16000000){
            const parts=[];
            const pack=(entry,field)=>{
                const blob=new Blob([entry[field]]);parts.push(blob);
                return {...entry,[field]:undefined,size:blob.size,stream:entry[field] instanceof Blob,type:entry[field]?.type||''};
            };
            const meta=new Blob([JSON.stringify({folders:db.folders,files:db.files.map(f=>pack(f,'content')),assets:db.assets.map(a=>pack(a,'file'))})]);
            downloadText(base+'.mdrb',new Blob([MAGIC,String(meta.size).padStart(12,'0'),meta,...parts]),'application/octet-stream');
        }else downloadText(base+'.json',JSON.stringify({app:'markdown-reader',format:2,exportedAt:new Date().toISOString(),db}),'application/json');
        if(!ids)lsSet('mdr-last-export',String(Date.now()));
        notify('已生成 '+db.files.length+' 篇文档的备份');
    }catch(e){showAlert('备份没有完成',e.message)}
}
fileRestoreInput.onchange=e=>{
    const file=e.target.files[0];e.target.value='';if(file)restoreFromFile(file);
};
async function restoreFromFile(file) {
    try{
        const head=await file.slice(0,19).text();
        if(!head.startsWith(MAGIC)){
            const raw=JSON.parse(await file.text());
            if(raw.format && ![1,2].includes(raw.format))throw Error('不支持的备份版本');
            return await restoreData(raw.db||raw);
        }
        const size=Number(head.slice(7));
        if(!Number.isSafeInteger(size)||size<1||size>file.size-19)throw Error('目录长度异常');
        const data=JSON.parse(await file.slice(19,19+size).text());
        let cursor=19+size;
        function take(f){
            if(!Number.isSafeInteger(f.size)||f.size<0||cursor+f.size>file.size)throw Error('文件不完整');
            const part=file.slice(cursor,cursor+f.size,f.type);
            cursor+=f.size;return part;
        }
        for(const f of data.files){
            const part=take(f);f.content=f.stream?part:await new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(await part.arrayBuffer());
        }
        for(const a of data.assets)a.file=take(a);
        if(cursor!==file.size)throw Error('附件长度不符');
        await restoreData(data,true);
    }catch(e){showAlert('不是有效的备份文件',e.message)}
}
async function restoreData(data,packed=false) {
    try{
        const blobs=new Map();
        if(packed)for(const f of data.files)if(f.content instanceof Blob){blobs.set(f.id,f.content);f.content=''}
        const {files,folders}=normalizeLibrary(data);
        for(const f of files)if(blobs.has(f.id))f.content=blobs.get(f.id);
        const assets=data.assets||[],seen=new Set();
        for(const a of assets){
            const key=JSON.stringify([a.bundle,a.path]);
            if(!packed||!cleanID(a.bundle)||typeof a.path!=='string'||!imageType.test(a.path)||seen.has(key)||!(a.file instanceof Blob))throw Error('附件无效或重复');
            seen.add(key);
        }
        if((blobs.size||assets.length)&&!await canStoreFile())throw Error('当前浏览器无法保存二进制文件，请使用允许本地文件存储的浏览器恢复。原库未改动。');
        if(!files.length&&!packed)return showAlert('备份是空的','没有可恢复的文档。');
        if(!await confirmLeaveEdit())return;
        await syncDB();
        const v=revision,conflicts=files.filter(x=>byId.has(x.id)).length;
        const mode=await ask({title:'从备份恢复',message:'有效 '+files.length+' 篇 · 异常 0 · 编号冲突 '+conflicts+' 篇\n'+folders.length+' 个分类，'+assets.length+' 份附件。\n合并时分别保留较新的正文和分类信息。替换会保留一份可恢复的旧库。',buttons:[
            {text:'合并',value:'merge',bold:true},{text:'替换全部',value:'replace',style:'destructive'},{text:'取消',style:'cancel'}]});
        if(!mode||!['merge','replace'].includes(mode))return;
        const replace=mode==='replace';
        if(replace&&!await confirmAsk('确定替换全部？','当前 '+byId.size+' 篇文档会保留在最近一次替换前的副本里。','替换',true))return;
        const old=replace?await snapshot():null;
        const ok=await mutateDB(db=>{
            if(replace){db.folders=folders;db.files=files}
            else{
                const groups=new Map(db.folders.map(f=>[f.id,f]));
                for(const f of folders)if(!groups.has(f.id)||f.modified>(groups.get(f.id).modified||0))groups.set(f.id,f);
                db.folders=[...groups.values()];
                const map=new Map(db.files.map(d=>[d.id,d]));
                for(const f of files){
                    const prev=map.get(f.id);
                    if(!prev){map.set(f.id,f);continue}
                    // A later rename is not permission to roll back the text.
                    // Keep local data on ties. The attachment bundle follows the body.
                    const bodyNewer=f.timestamp>(prev.timestamp||0);
                    const localMeta=prev.metaAt??prev.modified??prev.timestamp??0;
                    if(f.metaAt>localMeta){
                        for(const key of ['title','folderId','isPinned','favorite','tags','metaAt'])prev[key]=f[key];
                    }else if(bodyNewer)prev.metaAt=localMeta;
                    else continue;
                    if(bodyNewer)for(const key of ['timestamp','content','path','bundle'])prev[key]=f[key];
                    prev.modified=Math.max(prev.modified||0,prev.timestamp||0,prev.metaAt||0);
                }
                db.files=[...map.values()];
            }
        },'恢复失败，原库未更改。请检查可用空间。',{restore:true,expected:v,extra:tx=>{
            if(old)tx.objectStore('system').put(old,'snapshot');
            for(const a of assets)tx.objectStore('assets').put(a,[a.bundle,a.path]);
            for(const f of files){
                const check=tx.objectStore('body').get(f.id);
                check.onsuccess=()=>{
                    const body=check.result;
                    if(body==null||replace&&(typeof body==='string'?body!==f.content:body.size!==f.content.size))tx.abort();
                };
            }
        }});
        if(!ok)return;
        closeDrawer();notify('文档库已恢复，共 '+byId.size+' 篇');
        if(currentState!=='home'&&currentFile&&byId.has(currentFile.id))await openDoc(currentFile.id,{force:true,skipConfirm:true});
        else await switchState('home');
    }catch(e){showAlert('无法恢复',e.message)}
}
async function recovery(store,id){
    if(!library)return;
    const t=library.transaction(store).objectStore(store),range=id?draftRange(id):undefined;
    const [keys,docs]=await Promise.all([req(t.getAllKeys(range)),req(t.getAll(range))]);
    const entries=docs.map((f,i)=>({f,key:keys[i]})).sort((x,y)=>y.f.at-x.f.at);
    picker(({drafts:'草稿箱',trash:'回收站',history:'历史版本'})[store],entries.map(({f,key})=>({
        text:fmtTime(f.at)+' · '+f.title,ic:'file',action:async()=>{
            const selected=await ask({title:f.title,message:typeof f.content==='string'?f.content.slice(0,160):sizeText(f.bytes),buttons:[
                {text:'恢复为独立文档',value:'copy',bold:true},{text:'下载',value:'download'},
                {text:'永久删除',value:'remove',style:'destructive'},{text:'取消',style:'cancel'}]});
            if(selected==='download')return downloadDoc(f);
            if(selected==='remove'&&await confirmAsk('永久删除这条记录？','删除后不可恢复。','删除',true))return writeOne(store,key);
            if(selected!=='copy'||!await confirmLeaveEdit())return;
            const {id,content,title,at,owner,rev,fresh,...info}=f;
            info.folderId=paths.has(info.folderId)?info.folderId:'root';info.timestamp=Date.now();
            const doc=await createFile(uniqueTitle(title,getDB()),content,SAVE_FAIL_EDIT,info);
            if(doc){if(store==='trash')await writeOne(store,key);await openDoc(doc.id,{skipConfirm:true})}
        }
    })));
}
async function onExternalDBChange(){
    if(!library)return;
    const before=revision;
    await syncDB();
    if(revision===before)return;
    refreshLibrary();if(!folderDragging)renderDrawer();
    if(currentState==='home'){renderHomeContinue();return}
    const cur=currentFile;
    if(!cur||cur.fresh||cur.temporary)return;
    const f=await readDoc(cur.id);
    if(currentFile!==cur)return;
    if(!f){notify('这篇文档已在另一个页面被删除');return}
    if(currentState==='edit'){
        currentFile.title=f.title;headerUI.headerTitle.textContent='编辑: '+f.title;return;
    }
    currentFile=f;headerUI.headerTitle.textContent=f.title;
    if(f.rev!==cur.rev){
        if(typeof f.content!=='string'||typeof cur.content!=='string')return switchState('read');
        if(await renderMarkdown(f.content,readerContent,{inPlace:{pane:vRead}})){
            generateTOC();updateTocActive();renderDraftBar();notify('已同步另一个页面的修改');
        }
    }
}
window.addEventListener('storage',e=>{
    if(e.key===DB_KEY)notify('检测到旧版的修改，请在备份菜单下载旧库并合并。',6000);
    if(e.key==='md-library-change')onExternalDBChange();
});
window.addEventListener('pageshow',()=>window.libraryReady?.then(onExternalDBChange));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)onExternalDBChange()});
