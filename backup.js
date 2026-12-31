const backupMenu=()=>{
    const last=lsGet('mdr-last-export'),count=byId.size;
    showActionMenu([
        labelRow('共 '+count+' 篇 · '+(last?'上次导出 '+fmtTime(+last):'还没导出过')),labelRow(openStatsLine()),
        item('导出全部文档（备份文件）',()=>exportAll(),'file-export'),
        item('从备份文件恢复',()=>fileRestoreInput.click(),'file-import'),
        item('恢复替换前的文档库',async()=>{
            const snap=await readOne('system','snapshot');
            if(!snap)return notify('暂无替换前的副本');
            if(snap.mdrb)await restoreFromFile(snap.mdrb);else await restoreData(snap,true);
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
        full.push(...await connected(db=>{
            const body=db.transaction('body').objectStore('body');
            return Promise.all(chosen.slice(i,i+500).map(async m=>{
                const content=await req(body.get(m.id));
                if(content==null)throw Error('「'+m.title+'」的正文缺失，已停止备份。请先删除这一篇，或从旧备份恢复它。');
                return {...m,content};
            }));
        }));
    }
    const bundles=new Set(chosen.map(f=>f.bundle).filter(Boolean));
    const assets=(await readAll('assets')).filter(a=>bundles.has(a.bundle));
    if(await readOne('system','revision')!==version)throw Error(changedElsewhere);
    return {files:full,folders,assets};
}
const textBytes=files=>files.reduce((n,f)=>n+(f.bytes||0),0), PACK_BYTES=16000000;
function packLibrary(db){
    const parts=[];
    const pack=(entry,field)=>{
        const blob=new Blob([entry[field]]);parts.push(blob);
        return {...entry,[field]:undefined,size:blob.size,stream:entry[field] instanceof Blob,type:entry[field]?.type||''};
    };
    const meta=new Blob([JSON.stringify({folders:db.folders,files:db.files.map(f=>pack(f,'content')),assets:db.assets.map(a=>pack(a,'file'))})]);
    return new Blob([MAGIC,String(meta.size).padStart(12,'0'),meta,...parts],{type:'application/octet-stream'});
}
async function exportAll(ids){
    try{
        const db=await snapshot(ids), base='markdown-reader-备份-'+dateStamp();
        if(db.assets.length||db.files.some(f=>f.content instanceof Blob)||textBytes(db.files)>PACK_BYTES){
            downloadText(base+'.mdrb',packLibrary(db),'application/octet-stream');
        }else downloadText(base+'.json',JSON.stringify({app:'markdown-reader',format:2,exportedAt:new Date().toISOString(),db}),'application/json');
        if(!ids){lsSet('mdr-last-export',String(Date.now()));offerBackup()}
        notify('已生成 '+db.files.length+' 篇文档的备份，请确认文件已保存',3200);
    }catch(e){showAlert('备份没有完成',e.message)}
}
// 首页的备份提醒（2026-12-31）。文档只存在浏览器里，没有云端副本，隔太久没备份就提一句。
// 自带示例不算；上次备份后没有新增、没有改过的不提醒，那份备份还是全的。两站同域名，记录共用，备份一次两边都不再提醒。
const DAY=86400000,BACKUP_DAYS=30,BACKUP_MIN=3;
function backupDue(now=Date.now()){
    if(!library||+lsGet('mdr-backup-later')>now)return null;
    let last=+lsGet('mdr-last-export')||0;
    if(last>now)last=0;   // 设备时间调回来过，记录不可信
    const own=[...byId.values()].filter(f=>f.id!=='sample'&&f.id!=='sample-math');
    if(!last)return own.length<BACKUP_MIN?null:{last,count:own.length};
    const count=now-last>BACKUP_DAYS*DAY?own.filter(f=>Math.max(f.modified||0,f.timestamp||0,f.metaAt||0)>last).length:0;
    return count?{last,count}:null;
}
function offerBackup(){
    el('backup-row')?.remove();
    const due=currentState==='home'&&backupDue();
    if(!due)return;
    const row=document.createElement('div');row.id='backup-row';
    const label=document.createElement('span');label.className='cl';
    label.append(icon('box-archive'),' 该备份了'+(due.last?' · 上次 '+Math.floor((Date.now()-due.last)/DAY)+' 天前':''));
    const text=document.createElement('span');text.className='ct';
    text.textContent=due.count+(due.last?' 篇还没备份，点一下导出':' 篇只存在本机，点一下导出');
    const go=button('',async()=>{go.disabled=true;text.textContent='正在准备…';await exportAll();offerBackup()},'continue-btn');
    go.append(label,text);
    const later=button('稍后',()=>{lsSet('mdr-backup-later',String(Date.now()+7*DAY));offerBackup();notify('7 天内不再提醒')},'later');
    row.append(go,later);
    homeContinue.after(row);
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
// 两份备份里的分类各自都是对的，合起来却可能首尾相接：这边把甲移进乙，那边把乙移进甲。
// 原来整次合并就此作废，而且永远合不成。断开成环的那一环（移到顶层），分类和文档一个不少。
function repairTree(folders){
    const nodes=new Map(folders.map(f=>[f.id,f]));
    for(const f of folders){
        const seen=new Set([f.id]);
        for(let n=f;n.parent;){
            const up=nodes.get(n.parent);
            if(!up||seen.has(up.id)||seen.size>=32){n.parent=null;break}
            seen.add(up.id);n=up;
        }
    }
    return folders;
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
        const v=revision,fresh=!byId.size,conflicts=files.filter(x=>byId.has(x.id)).length;
        const mode=await ask({title:'从备份恢复',message:'有效 '+files.length+' 篇 · 异常 0 · 编号冲突 '+conflicts+' 篇\n'+folders.length+' 个分类，'+assets.length+' 份附件。\n合并时分别保留较新的正文和分类信息。替换会保留一份可恢复的旧库。',buttons:[
            {text:'合并',value:'merge',bold:true},{text:'替换全部',value:'replace',style:'destructive'},{text:'取消',style:'cancel'}]});
        if(!mode||!['merge','replace'].includes(mode))return;
        const replace=mode==='replace';
        if(replace&&!await confirmAsk('确定替换全部？','当前 '+byId.size+' 篇文档会保留在最近一次替换前的副本里。','替换',true))return;
        let old=replace?await snapshot():null;
        // IndexedDB 单条记录上限约 127 MB（Chromium），整库塞成一条对象，库一大「替换全部」就必然失败。
        // 大库改存成备份文件同一种格式的 Blob：Blob 走文件通道，不受这个上限管。
        if(old&&textBytes(old.files)>PACK_BYTES&&await canStoreFile())
            old={mdrb:packLibrary(old),count:old.files.length,bundles:[...new Set(old.assets.map(a=>a.bundle))]};
        const ok=await mutateDB(db=>{
            if(replace){db.folders=folders;db.files=files}
            else{
                const groups=new Map(db.folders.map(f=>[f.id,f]));
                for(const f of folders)if(!groups.has(f.id)||f.modified>(groups.get(f.id).modified||0))groups.set(f.id,f);
                db.folders=repairTree([...groups.values()]);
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
        if(replace||fresh)lsSet('mdr-backup-later',String(Date.now()+BACKUP_DAYS*DAY));   // 整库刚从备份来，手里就有一份
        closeDrawer();notify('文档库已恢复，共 '+byId.size+' 篇');
        if(currentState!=='home'&&currentFile&&byId.has(currentFile.id))await openDoc(currentFile.id,{force:true,skipConfirm:true});
        else await switchState('home');
    }catch(e){showAlert('无法恢复',e.message)}
}
// 彻底删除回收站里的记录，连同它的历史版本、阅读位置和没人再用的随文图片。
// 原来只删回收站这一条，历史里的每一份全文都留在库里，界面上再也够不着，也永远删不掉。
// sweep：清空回收站时顺带清掉以前留下的这种孤儿。
async function purge(keys,sweep=false){
    const gone=await connected(db=>{
        const tx=db.transaction(['docs','trash','history','usage'],'readwrite'),done=complete(tx);
        const trash=tx.objectStore('trash'),history=tx.objectStore('history');
        const live=new Set(),ids=new Set(sweep?[]:keys.map(k=>k[0]));
        for(const k of keys)trash.delete(k);
        tx.objectStore('docs').getAllKeys().onsuccess=e=>{for(const k of e.target.result)live.add(k)};
        trash.getAllKeys().onsuccess=e=>{for(const k of e.target.result)live.add(k[0])};
        history.getAllKeys().onsuccess=e=>{
            if(sweep){for(const k of keys)ids.add(k[0]);for(const k of e.target.result)ids.add(k[0])}
            for(const id of [...ids])if(live.has(id))ids.delete(id);else{history.delete(draftRange(id));tx.objectStore('usage').delete(id)}
        };
        return done.then(()=>ids);
    });
    removeReadPos(...gone);
    for(const id of gone){usage.delete(id);lsRemove('mdr-source:'+id)}
    await dropUnusedAssets();
}
// 随文图片按「一次导入」成组存放。只有文档、回收站、历史、未完成的导入、替换前的副本都不再提到的组才能删。
async function dropUnusedAssets(){
    const groups=new Set((await connected(db=>req(db.transaction('assets').objectStore('assets').getAllKeys()))).map(k=>k[0]));
    const spare=ids=>{for(const id of ids)groups.delete(id);return groups.size};
    if(!groups.size)return;
    if(!spare(await connected(db=>req(db.transaction('jobs').objectStore('jobs').getAllKeys()))))return;
    await syncDB();
    if(!spare(getDB().files.map(f=>f.bundle)))return;
    for(const store of ['trash','history']){
        await scan(store,f=>spare([f.bundle])>0);
        if(!groups.size)return;
    }
    const snap=await readOne('system','snapshot');
    if(snap&&!spare(snap.bundles||(snap.files||[]).map(f=>f.bundle)))return;
    await connected(db=>{
        const tx=db.transaction('assets','readwrite');
        for(const id of groups)tx.objectStore('assets').delete(draftRange(id));
        return complete(tx);
    });
}
async function recovery(store,id){
    if(!library)return;
    // 只留目录在内存里，正文点开哪条再读哪条
    const entries=[];let total=0;
    await scan(store,(f,key)=>{
        const size=f.bytes??(typeof f.content==='string'?f.content.length:f.content?.size||0);
        total+=size;entries.push({key,title:f.title||'未命名文档',at:f.at});
    },id?draftRange(id):undefined);
    entries.sort((x,y)=>y.at-x.at);
    const rows=entries.map(({key,title,at})=>({
        text:fmtTime(at)+' · '+title,ic:'file',action:async()=>{
            const f=await readOne(store,key);
            if(!f)return notify('这条记录已经不在了');
            const selected=await ask({title,message:typeof f.content==='string'?f.content.slice(0,160):sizeText(f.bytes),buttons:[
                {text:'恢复为独立文档',value:'copy',bold:true},{text:'下载',value:'download'},
                {text:'永久删除',value:'remove',style:'destructive'},{text:'取消',style:'cancel'}]});
            if(selected==='download')return downloadDoc(f);
            if(selected==='remove'&&await confirmAsk('永久删除这条记录？',store==='trash'?'它的历史版本也会一起删除，不可恢复。':'删除后不可恢复。','删除',true))
                return store==='trash'?purge([key]):writeOne(store,key);
            if(selected!=='copy'||!await confirmLeaveEdit())return;
            const {id,content,title:name,at:when,owner,rev,fresh,base,...info}=f;
            info.folderId=paths.has(info.folderId)?info.folderId:'root';info.timestamp=Date.now();
            // 从回收站恢复要认回原来的编号，历史版本才接得上；编号已被占用时 createFile 会另给一个
            if(store==='trash')info.id=id;
            const doc=await createFile(uniqueTitle(title,getDB()),content,SAVE_FAIL_EDIT,info);
            if(doc){if(store!=='history')await writeOne(store,key);await openDoc(doc.id,{skipConfirm:true})}
        }
    }));
    if(store==='trash'&&rows.length)rows.unshift({text:'清空回收站（'+rows.length+' 篇 · '+sizeText(total)+'）',ic:'trash-alt',danger:true,action:async()=>{
        if(!await confirmAsk('清空回收站？','这 '+entries.length+' 篇文档和它们的历史版本会永久删除，不可恢复。','清空',true))return;
        try{await purge(entries.map(x=>x.key),true);notify('回收站已清空');refreshLibrary([])}catch(e){showAlert('没有清空',e.message)}
    }});
    picker(({drafts:'草稿箱',trash:'回收站',history:'历史版本'})[store],rows);
}
// 别的页面改了库。它连着改 30 次就来 30 次通知（广播和 storage 事件还各来一份），原来每次都把整库目录重读一遍；
// 现在正在同步时只记一笔，忙完再补一次。藏在后台的页面不跟，切回来时 visibilitychange 会补。
let syncing=null,syncAgain=false,paintedRevision=-1,checkedRevision=-1;
function onExternalDBChange(){
    if(!library||document.hidden)return;
    if(syncing){syncAgain=true;return syncing}
    return syncing=(async()=>{
        try{do{syncAgain=false;await followOutside()}while(syncAgain)}
        catch(e){console.error('同步其他页面的修改失败',e.message)}
        finally{syncing=null}
    })();
}
async function followOutside(){
    await syncDB();
    if(paintedRevision!==revision||outside.size){
        const ids=[...outside];outside.clear();paintedRevision=revision;
        refreshLibrary(ids);if(!folderDragging)renderDrawer();
        if(currentState==='home')renderHomeContinue();
    }
    if(checkedRevision===revision)return;
    checkedRevision=revision;
    const cur=currentFile;
    if(currentState==='home'||!cur||cur.fresh||cur.temporary)return;
    const f=await loadDoc(cur.id);
    if(currentFile!==cur)return;
    if(!f){notify('这篇文档已在另一个页面被删除');return}
    if(currentState==='edit'){
        currentFile.title=f.title;headerUI.headerTitle.textContent='编辑: '+f.title;return;
    }
    currentFile=f;headerUI.headerTitle.textContent=f.title;
    if(f.rev!==cur.rev){
        if(typeof f.content!=='string'||typeof cur.content!=='string')return switchState('read');
        if(await renderMarkdown(f.content,readerContent,{inPlace:{pane:vRead}})){
            generateTOC();updateTocActive();renderDraftBar();refreshFind();notify('已同步另一个页面的修改');
        }
    }
}
window.addEventListener('storage',e=>{
    if(e.key===DB_KEY)notify('检测到旧版的修改，请在备份菜单下载旧库并合并。',6000);
    if(e.key==='md-library-change')onExternalDBChange();
});
window.addEventListener('pageshow',()=>window.libraryReady?.then(onExternalDBChange));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)onExternalDBChange()});
