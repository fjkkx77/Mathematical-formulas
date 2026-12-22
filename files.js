const readEncoding=bytes=>bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';
let runningJob=null;
const LARGE_BYTES=12*1024*1024;
function hasGiantToken(text){
    if(text.length<524288)return false;
    let start=0;
    for(let i=0;i<text.length;i++){
        const code=text.charCodeAt(i);
        if(code<=32||code>126)start=i+1;
        else if(i-start>=524287)return true;
    }
    return false;
}
const taskBox=document.createElement('div');
taskBox.className='task-box hidden';document.body.append(taskBox);
function taskProgress(message,cancel){
    taskBox.replaceChildren(document.createTextNode(message),button('取消',cancel));
    taskBox.classList.remove('hidden');
}
function endTask(){taskBox.classList.add('hidden');taskBox.replaceChildren()}
async function textFrom(file){
    const bytes=new Uint8Array(await file.slice(0,8192).arrayBuffer());
    if(looksBinary(bytes))throw Error('「'+file.name+'」不是文本文件（含二进制内容）');
    if(file.size>LARGE_BYTES)return file;
    const text=decodeText(new Uint8Array(await file.arrayBuffer()));
    // Bound the cost of parsing and line breaking even below the byte threshold.
    if(hasGiantToken(text))return file;
    return text;
}
function tempDoc(title,content){
    currentFile={id:uid(),temporary:true,title:title+'（临时）',content};
    closeDrawer();closeTocMobile();return switchState('read');
}
async function processFileObj(file,temp=false){
    if(!file)return;
    const extOk=MD_EXT_RE.test(file.name);
    if(!extOk&&/^(image|audio|video|font)\/|^application\/(pdf|zip|x-zip|x-rar|x-7z|msword|vnd\.)/.test(file.type))return showAlert('不能打开这个文件','请选择 Markdown 或纯文本文件。');
    let text;
    try{text=await textFrom(file)}catch(e){return showAlert('不能打开这个文件',e.message)}
    if(!extOk&&!await confirmAsk('这不是 .md 文件','「'+file.name+'」会按纯文本打开，继续吗？','打开'))return;
    if(!await confirmLeaveEdit())return;
    const title=file.name.replace(/\.[^/.]+$/,'')||file.name;
    if(temp||!library)return tempDoc(title,text);
    if(text instanceof Blob&&!await canStoreFile()){
        notify('当前浏览器无法保存文件，已临时打开。请保留原文件。',6500);
        return tempDoc(title,text);
    }
    const same=getDB().files.filter(f=>f.title===title);
    const fallback=()=>{notify('未能写入文档库，已临时打开。请保留原文件。',6000);return tempDoc(title,text)};
    if(same.length){
        for(const f of same)if((await readDoc(f.id))?.content===text){notify('库里已经有这篇，直接打开');return openDoc(f.id,{skipConfirm:true,force:true})}
        const v=await ask({title:'已有同名文档',message:'库里有 '+same.length+' 篇「'+title+'」，内容可能不同。',buttons:[
            {text:'另存一份',value:'copy',bold:true},{text:'覆盖原文档',value:'overwrite',style:'destructive'},{text:'取消',style:'cancel'}]});
        if(v==='overwrite'){
            const replace=async target=>{
                const ok=await mutateDB(db=>{
                    const f=db.files.find(x=>x.id===target.id);
                    if(!f||target.rev!==f.rev)throw Error(changedElsewhere);
                    f.content=text;f.timestamp=Date.now();
                },IMPORT_FAIL);
                if(ok){removeReadPos(target.id);return openDoc(target.id,{force:true,skipConfirm:true})}
            };
            if(same.length===1)return replace(same[0]);
            return picker('选择要覆盖的文档',same.map((x,i)=>({text:paths.get(x.folderId)+' · '+fmtTime(x.modified)+' · '+(i+1)+' '+x.summary,action:()=>replace(x)})));
        }
        if(v!=='copy')return;
    }
    const f=await createFile(uniqueTitle(title,getDB()),text,IMPORT_FAIL,{}, {quiet:true});
    return f?openDoc(f.id,{skipConfirm:true}):fallback();
}
const imageType=/\.(?:png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i;
async function importSet(files,folder=false) {
    if(!files.length)return;
    if(files.length===1&&!folder)return processFileObj(files[0]);
    if(!await confirmLeaveEdit())return;
    if(!await canStoreFile())return showAlert('当前浏览器无法暂存文件','请逐篇打开文字文档，超大文件可临时阅读。原文件仍在设备上。');
    if(runningJob)return notify('已有导入正在进行');
    const entries=files.map(file=>({file,path:file.webkitRelativePath||file.name})).filter(x=>MD_EXT_RE.test(x.path)||imageType.test(x.path));
    const skipped=files.length-entries.length;
    if(!entries.some(x=>MD_EXT_RE.test(x.path)))return showAlert('没有可导入的文档','支持 Markdown、纯文本和随文图片。');
    const job={id:uid(),entries,cursor:0,skipped,dirs:{},errors:[]};
    try{await writeOne('jobs',job.id,job)}catch{return showAlert('无法暂存这一批文件','请检查剩余空间。可从更多菜单临时打开单篇。')}
    await runJob(job);
}
async function resumeJob(){
    const jobs=await readAll('jobs');
    picker('选择未完成的导入',jobs.flatMap(j=>[
        {text:j.entries[0].path+' · '+j.cursor+'/'+j.entries.length,action:async()=>{if(await confirmLeaveEdit())runJob(j)}},
        {text:'清除暂存 · '+j.entries[0].path,action:async()=>{if(await confirmAsk('清除暂存？','已经导入的文档不变。','清除',true))await writeOne('jobs',j.id)}}
    ]));
}
async function runJob(job){
    if(runningJob)return;
    runningJob=job;
    let stop=false;
    try{
        const all=job.entries;
        while(job.cursor<all.length){
            taskProgress('导入 '+job.cursor+' / '+all.length,()=>{stop=true});
            await nextPaint();if(stop)break;
            const docs=[],assets=[],start=job.cursor;
            let size=0;
            while(job.cursor<all.length&&job.cursor-start<250&&size<4194304){
                const {file,path}=all[job.cursor++];size+=file.size;
                if(imageType.test(path)){assets.push({bundle:job.id,path,file});continue}
                try{
                    const content=await textFrom(file);
                    docs.push({id:uid(),title:file.name.replace(/\.[^.]+$/,'')||file.name,content,path,bundle:job.id,timestamp:Date.now(),folderId:'root'});
                }catch(e){job.errors.push(path)}
                if(stop)break;
            }
            if(stop)break;
            const ok=await mutateDB(db=>{
                const dirs=new Map(Object.entries(job.dirs));
                for(const d of docs){
                    let prefix='',parent=null;
                    for(const name of d.path.split('/').slice(0,-1)){
                        prefix+=name+'/';
                        if(!dirs.has(prefix)){
                            const id=uid();dirs.set(prefix,id);
                            db.folders.push({id,name,parent,isOpen:false});
                        }
                        parent=dirs.get(prefix);
                    }
                    d.folderId=parent||'root';db.files.push(d);
                }
                job.dirs=Object.fromEntries(dirs);
            },IMPORT_FAIL,{extra:tx=>{
                const jobs=tx.objectStore('jobs');
                jobs.get(job.id).onsuccess=e=>{if(e.target.result?.cursor!==start)tx.abort()};
                for(const a of assets)tx.objectStore('assets').put(a,[a.bundle,a.path]);
                if(job.cursor===all.length)jobs.delete(job.id);else jobs.put(job,job.id);
            }});
            if(!ok)return;
        }
        if(stop){notify('已暂停，可从更多菜单继续导入');return}
        if(currentState!=='edit'){closeDrawer();await switchState('home');setView('all')}
        const count=all.filter(x=>MD_EXT_RE.test(x.path)).length;
        notify('导入 '+(count-job.errors.length)+' 篇 · 图片 '+(all.length-count)+' 张 · 跳过 '+(job.skipped+job.errors.length)+' 项',5000);
        if(job.errors.length)showAlert('以下文件未能导入',job.errors.join('\n'));
    }finally{endTask();runningJob=null}
}
for(const id of ['file-upload-home','file-upload-drawer','import-folder','temporary-file']){
    const input=el(id);input.multiple=id!=='temporary-file';
    input.onchange=()=>{const files=[...input.files];input.value='';if(id==='temporary-file')processFileObj(files[0],true);else importSet(files,id==='import-folder')};
}
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{
    e.preventDefault();if(!dialogOpen&&e.dataTransfer?.files.length)importSet([...e.dataTransfer.files]);
});
const attachments=new Map();
function releaseFiles(){
    for(const url of attachments.values())URL.revokeObjectURL(url);
    attachments.clear();
}
function resolvePath(doc,ref){
    try{
        const dir=(doc.path||'').split('/').slice(0,-1);
        for(const part of decodeURIComponent(ref.split(/[?#]/)[0]).split('/')){
            if(part==='..'){if(!dir.length)return null;dir.pop()}
            else if(part&&part!=='.')dir.push(part);
        }
        return dir.join('/');
    }catch{return null}
}
async function linkResources(root){
    const doc=currentFile;if(!doc)return;
    for(const img of root.querySelectorAll('img[data-relative]')){
        const path=resolvePath(doc,img.dataset.relative);
        img.loading='lazy';
        let url=attachments.get(path);
        if(!url&&doc.bundle&&path){
            const a=await readOne('assets',[doc.bundle,path]);
            if(currentFile!==doc)return;
            url=attachments.get(path);
            if(a&&!url){url=URL.createObjectURL(a.file);attachments.set(path,url)}
        }
        if(url)img.src=url;
        else {img.alt='图片未关联 · '+(img.alt||path||'路径无效');img.title='请从首页导入整个文件夹';}
    }
    for(const a of root.querySelectorAll('a[href]')){
        const ref=a.getAttribute('href');
        if(/^(?:[a-z][\w.+-]*:|#|\/)/i.test(ref))continue;
        const path=resolvePath(doc,ref);
        a.onclick=async e=>{
            e.preventDefault();
            const dest=getDB().files.find(f=>f.bundle&&f.bundle===doc.bundle&&f.path===path);
            if(!dest)return notify('未找到关联文档，请导入整个文件夹');
            if(await openDoc(dest.id,{force:true})){
                const hash=ref.split('#')[1];if(!hash)return;
                let anchor;
                try{anchor=readerContent.querySelector('#'+CSS.escape(decodeURIComponent(hash)))}catch{}
                if(anchor)scrollToInPane(anchor,vRead,false);else notify('未找到目标章节');
            }
        };
    }
}
