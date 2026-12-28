const readEncoding=bytes=>bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8';
let runningJob=null;
const LARGE_BYTES=12*1024*1024;
// 有没有长达 512 KB、中间不断开的一个「词」：那种内容排版和换行会卡死，只能分页看源码。
// 内嵌图片（data:image/…;base64,）不算：图片数据不进排版，6 MB 的图解析只要 0.3 秒。原来文档里贴一张稍大的截图，
// 整篇就变成只读源码、不能看也不能改。
function hasGiantToken(text){
    if(text.length<524288)return false;
    let start=0;
    for(let i=0;i<text.length;i++){
        const code=text.charCodeAt(i);
        if(code===58&&text.startsWith('data:image/',i-4)){
            const comma=text.indexOf(';base64,',i);
            if(comma>0&&comma-i<64){
                i=comma+8;
                for(let c;i<text.length&&((c=text.charCodeAt(i))>=65&&c<=90||c>=97&&c<=122||c>=47&&c<=57||c===43||c===61);)i++;
                start=i--;continue;
            }
        }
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
// 打开来看、来改时用：以前因为内嵌大图存成「只读源码」的文档，现在能正常排版了，读出来就转成文字
async function loadDoc(id){
    const f=await readDoc(id);
    if(f?.content instanceof Blob&&f.content.size<=LARGE_BYTES)try{f.content=await textFrom(f.content)}catch{}
    return f;
}
function tempDoc(title,content){
    currentFile={id:uid(),temporary:true,title:title+'（临时）',content};
    closeDrawer();closeTocMobile();return switchState('read');
}
const byteLength=x=>x instanceof Blob?x.size:new TextEncoder().encode(x).length;
// 逐段比较两份内容是否一字不差。大文件是 Blob，原来 === 比的是对象，同一个大文件每次打开都会问「已有同名文档」。
async function sameContent(a,b){
    if(!(a instanceof Blob)||!(b instanceof Blob))return a===b;
    if(a.size!==b.size)return false;
    for(let p=0;p<a.size;p+=4194304){
        const [x,y]=await Promise.all([a,b].map(async f=>new Uint8Array(await f.slice(p,p+4194304).arrayBuffer())));
        for(let i=0;i<x.length;i++)if(x[i]!==y[i])return false;
    }
    return true;
}
async function findSame(title,content){
    const size=byteLength(content);
    for(const f of getDB().files)if(f.title===title&&f.bytes===size){
        const old=await readDoc(f.id).catch(()=>null);
        if(old&&await sameContent(old.content,content))return f;
    }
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
        const twin=await findSame(title,text);
        if(twin){notify('库里已经有这篇，直接打开');return openDoc(twin.id,{skipConfirm:true,force:true})}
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
    const f=await createFile(uniqueTitle(title,getDB()),text,IMPORT_FAIL,{folderId:shownFolder()},{quiet:true});
    return f?openDoc(f.id,{skipConfirm:true}):fallback();
}
const imageType=/\.(?:png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i;
async function importSet(files,folder=false) {
    if(!files.length)return;
    if(files.length===1&&!folder)return processFileObj(files[0]);
    if(!await confirmLeaveEdit())return;
    if(!await canStoreFile())return showAlert('当前浏览器无法暂存文件','请逐篇打开文字文档，超大文件可临时阅读。原文件仍在设备上。');
    if(runningJob)return notify('已有导入正在进行');
    // 选中的文件夹里面的隐藏目录（.git、.obsidian、.trash）和 node_modules 不是笔记，不收
    const entries=files.map(x=>x.file?x:{file:x,path:x.webkitRelativePath||x.name})
        .filter(x=>(MD_EXT_RE.test(x.path)||imageType.test(x.path))&&!/\/(?:\.[^/]+|node_modules)\//.test(x.path));
    const skipped=files.length-entries.length;
    if(!entries.some(x=>MD_EXT_RE.test(x.path)))return showAlert('没有可导入的文档','支持 Markdown、纯文本和随文图片。');
    const job={id:uid(),entries,cursor:0,skipped,dirs:{},errors:[],folderId:shownFolder()};
    try{await writeOne('jobs',job.id,job)}catch{return showAlert('无法暂存这一批文件','请检查剩余空间。可从更多菜单临时打开单篇。')}
    await runJob(job);
}
async function resumeJob(){
    if(runningJob)return notify('正在导入，可在进度条上暂停');
    const jobs=await readAll('jobs');
    picker('选择未完成的导入',jobs.flatMap(j=>[
        {text:j.entries[0].path+' · '+j.cursor+'/'+j.entries.length,action:async()=>{if(await confirmLeaveEdit())runJob(j)}},
        {text:'清除暂存 · '+j.entries[0].path,action:async()=>{if(await confirmAsk('清除暂存？','已经导入的文档不变。','清除',true)){await writeOne('jobs',j.id);await dropUnusedAssets()}}}
    ]));
}
async function runJob(job){
    if(runningJob)return;
    runningJob=job;
    let stop=false,twins=0;
    // 一次选了好几个文件时，跟单个文件一样跳过库里已有的同名同内容文档。整个文件夹导入不跳：
    // 篇与篇之间的相对链接、图片要在同一组里才接得上。
    const flat=job.entries.every(x=>!x.path.includes('/')&&!imageType.test(x.path));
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
                    const title=file.name.replace(/\.[^.]+$/,'')||file.name;
                    if(flat&&await findSame(title,content)){twins++;continue}
                    docs.push({id:uid(),title,content,path,bundle:job.id,timestamp:Date.now(),folderId:'root'});
                }catch(e){job.errors.push(path)}
                if(stop)break;
            }
            if(stop)break;
            const ok=await mutateDB(db=>{
                // 暂停期间用户可能删掉了已经建好的分类。原来仍指向旧编号，之后每次「继续导入」都报
                // 「编号重复或分类不存在」，这一批再也导不完。不在了就重新建。
                const have=new Set(db.folders.map(f=>f.id));
                const dirs=new Map(Object.entries(job.dirs).filter(([,id])=>have.has(id)));
                const home=have.has(job.folderId)?job.folderId:'root';
                for(const d of docs){
                    let prefix='',parent=null;
                    // 分类最多 32 层（见 folderPaths）；更深的目录并到第 30 层，不能让整批因为一个深目录失败
                    for(const name of d.path.split('/').slice(0,-1).slice(0,30)){
                        prefix+=name+'/';
                        if(!dirs.has(prefix)){
                            const id=uid();dirs.set(prefix,id);
                            db.folders.push({id,name,parent,isOpen:false});
                        }
                        parent=dirs.get(prefix);
                    }
                    d.folderId=parent||home;db.files.push(d);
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
        // 导入可以边跑边看别的文档。人正在读，就别把他拽回首页
        if(currentState==='home'){closeDrawer();if(!queryInput.value)setView('all')}
        const count=all.filter(x=>MD_EXT_RE.test(x.path)).length;
        notify('导入 '+(count-job.errors.length-twins)+' 篇 · 图片 '+(all.length-count)+' 张 · 跳过 '+(job.skipped+job.errors.length+twins)+' 项'+(twins?'（'+twins+' 篇库里已有）':''),5000);
        if(job.errors.length)showAlert('以下文件未能导入',job.errors.join('\n'));
    }finally{endTask();runningJob=null}
}
for(const id of ['file-upload-home','file-upload-drawer','import-folder','temporary-file']){
    const input=el(id);input.multiple=id!=='temporary-file';
    input.onchange=()=>{const files=[...input.files];input.value='';if(id==='temporary-file')processFileObj(files[0],true);else importSet(files,id==='import-folder')};
}
document.addEventListener('dragover',e=>e.preventDefault());
// 拖进来的可能是文件夹：dataTransfer.files 里它只是一个 0 字节的「文件」，原来只会报「不能打开」。
// 用目录接口把里面走一遍（各家浏览器都带 webkit 前缀支持）。目录句柄只在 drop 事件当场有效，必须先取出来再等待。
async function walkEntries(roots){
    const out=[];
    const walk=async entry=>{
        if(entry.isFile)return void out.push({file:await new Promise((ok,no)=>entry.file(ok,no)),path:entry.fullPath.replace(/^\//,'')});
        if(out.length&&/^(?:\..+|node_modules)$/.test(entry.name))return;
        const reader=entry.createReader();
        // readEntries 一次最多给 100 项，要一直读到空
        for(let part;(part=await new Promise((ok,no)=>reader.readEntries(ok,no))).length;)for(const x of part)await walk(x);
    };
    for(const r of roots)await walk(r);
    return out;
}
document.addEventListener('drop',async e=>{
    e.preventDefault();if(dialogOpen||!e.dataTransfer?.files.length)return;
    const files=[...e.dataTransfer.files],roots=[...e.dataTransfer.items].map(i=>i.kind==='file'&&i.webkitGetAsEntry?.()).filter(Boolean);
    if(!roots.some(r=>r.isDirectory))return importSet(files);
    try{
        const found=await walkEntries(roots);
        if(!found.length)return showAlert('文件夹是空的','没有找到可导入的文件。');
        await importSet(found,true);
    }catch(err){showAlert('读取文件夹失败',err.message)}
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
    // 先挂链接（当场做完），再逐张等图片：预览会在等的时候把这些元素搬到页面上，搬走之后就找不到了
    const images=[...root.querySelectorAll('img[data-relative]')];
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
                if(!jumpToAnchor(readerContent,vRead,hash,false))notify('未找到目标章节');
            }
        };
    }
    for(const img of images){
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
}
