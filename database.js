// Both readers share one origin. Keep the old JSON intact as a rollback copy.
// Metadata lives in memory. Body reads are lazy. The revision check is inside
// the same read/write transaction as every affected record, including history.
const DB_NAME = 'md-reader-library', STORE_NAMES = ['system','docs','body','folders','drafts','index','history','trash','assets','jobs','usage'];
let parentsById=new Map();
let library, revision = -1, libraryCache = cloneDefaultDB(), byId = new Map(), paths = new Map(), usage = new Map();
const uid = () => crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
const req = r => new Promise((resolve,reject) => { r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
const complete = tx => new Promise((resolve,reject) => {
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error || Error('操作已取消'));
});
const readOne = (store,key) => req(library.transaction(store).objectStore(store).get(key));
const readAll = (store,range) => req(library.transaction(store).objectStore(store).getAll(range));
async function writeOne(store,key,value) {
    const tx=library.transaction(store,'readwrite'), os=tx.objectStore(store);
    if (value===undefined) os.delete(key); else os.put(value,key);
    await complete(tx);
}
// Some browsers allow text and typed arrays but reject Blob storage. Probe
// before opening a multi-store transaction so a failed file write cannot
// stall the revision check. Nothing survives the transaction.
let binaryProbe;
function canStoreFile(){
    if(!library)return false;
    return binaryProbe??=(async()=>{
        try{
            const tx=library.transaction('system','readwrite'),os=tx.objectStore('system');
            const key='binary-test-'+uid();
            os.put(new Blob(['a']),key);os.delete(key);
            await complete(tx);return true;
        }catch{return false}
    })();
}
function getDB(){return libraryCache;}
const cleanID = x => typeof x==='string' && x.trim() && x.length<=512 && !/[\0-\x1f]/.test(x);
const dateValue = x => Number.isFinite(+x) && +x>=0 && +x<=8640000000000000 ? +x : 0;
function folderPaths(folders) {
    const nodes = new Map(), result = new Map();
    for(const f of folders) {
        if(!f || !cleanID(f.id) || !f.name?.trim() || nodes.has(f.id) || f.id==='root' && f.parent) throw Error('文件夹编号、名称或层级异常');
        nodes.set(f.id,f);
    }
    if(!nodes.has('root'))throw Error('缺少默认文件夹');
    for(const f of folders) {
        const seen=new Set(), names=[];
        let node=f;
        while(node) {
            if(seen.has(node.id) || seen.size>=32)throw Error('文件夹包含循环或层级超过 32 层');
            seen.add(node.id); names.unshift(node.name);
            if(!node.parent)break;
            node=nodes.get(node.parent);
            if(!node)throw Error('找不到父文件夹');
        }
        result.set(f.id,names.join(' / '));
    }
    return result;
}
function normalizeLibrary(src, migration=false) {
    if(Array.isArray(src))src={files:src,folders:[]};
    if(!Array.isArray(src?.files) || (src.folders!=null&&!Array.isArray(src.folders)))throw Error('没有找到有效的文档列表');
    const folders=[], files=[], ids=new Set(), errors=[];
    for(const f of src.folders||[]) {
        if(!f || !cleanID(f.id) || typeof f.name!=='string'|| !f.name.trim() || (f.parent!=null&&!cleanID(f.parent))){
            errors.push('文件夹字段缺失');continue;
        }
        folders.push({id:f.id,name:f.name,parent:f.parent||null,isPinned:!!f.isPinned,isOpen:f.isOpen!==false,modified:dateValue(f.modified)});
    }
    if(!folders.some(f=>f.id==='root'))folders.unshift(cloneDefaultDB().folders[0]);
    const valid=folderPaths(folders);
    for(const f of src.files) {
        const id=typeof f?.id==='number'?String(f.id):f?.id, folderId=f?.folderId??'root';
        const error=!cleanID(id)?'编号缺失':ids.has(id)?'重复编号':typeof f.content!=='string'?'缺少正文':!valid.has(folderId)?'分类不存在':
            (f.tags!=null&&(!Array.isArray(f.tags)||f.tags.some(s=>typeof s!=='string')))?'标签异常':
            (f.path!=null&&typeof f.path!=='string'||f.bundle!=null&&f.bundle!==''&&!cleanID(f.bundle))?'附件关联异常':null;
        if(error){errors.push(error);continue;}
        ids.add(id);
        files.push({id,title:typeof f.title==='string'&&f.title.trim()?f.title:'未命名文档',content:f.content,folderId,
            timestamp:dateValue(f.timestamp),modified:dateValue(f.modified)||dateValue(f.timestamp),
            metaAt:dateValue(f.metaAt??f.modified??f.timestamp),isPinned:!!f.isPinned,
            favorite:!!f.favorite,tags:f.tags||[],path:f.path||'',bundle:f.bundle||''});
    }
    if(errors.length && !migration)throw Error('有效 '+files.length+' 篇，异常 '+errors.length+' 项（'+[...new Set(errors)].join('、')+'）。未更改文档库。');
    return {folders,files,errors};
}
function describe(f,old) {
    const {content,...meta}=f;
    const bytes=typeof content==='string'?new TextEncoder().encode(content).length:content.size;
    return {...meta,summaryComplete:typeof content==='string'&&content.length<=140,modified:f.modified || f.timestamp || 0,rev:uid(),bytes,
        summary:typeof content==='string'?plainText(content.slice(0,360)).slice(0,140):'大文件 · 分页阅读'};
}
function putDoc(tx,doc) {
    const meta=describe(doc);
    tx.objectStore('docs').put(meta,doc.id);
    tx.objectStore('body').put(doc.content,doc.id);
    // Cached index records carry a revision. The worker lazily replaces stale records.
    return meta;
}
function setCache(files,folders,v) {
    if(v<revision)return;
    parentsById=new Map(folders.map(f=>[f.id,f.parent]));
    paths=folderPaths(folders); revision=v; libraryCache={files,folders};
    byId=new Map(files.map(f=>[f.id,f]));
}
async function readDoc(id) {
    if(!library)return libraryCache.files.find(f=>f.id===id);
    const t=library.transaction(['docs','body']);
    const [m,content]=await Promise.all(['docs','body'].map(n=>req(t.objectStore(n).get(id))));
    if(!m)return;
    if(content==null)throw Error('文档正文读取失败，请从备份恢复');
    return {...m,content};
}
async function syncDB(force=false) {
    if(!library)return;
    if(!force && await readOne('system','revision')===revision)return;
    const tx=library.transaction(['docs','folders','system']);
    const [files,folders,v]=await Promise.all([req(tx.objectStore('docs').getAll()),req(tx.objectStore('folders').get('tree')),req(tx.objectStore('system').get('revision'))]);
    if(v!=null)setCache(files,folders,v);
}
async function initLibrary() {
    const op=indexedDB.open(DB_NAME,1);
    op.onupgradeneeded=()=>{for(const s of STORE_NAMES)op.result.createObjectStore(s)};
    op.onblocked=()=>notify('请关闭另一个旧版阅读器后重试');
    library=await req(op);
    library.onversionchange=()=>{library.close();showAlert('文档库升级','请刷新页面后再操作')};
    const raw=lsGet(DB_KEY);
    if(await readOne('system','revision')==null) {
        let source;
        try {source=normalizeLibrary(raw?JSON.parse(raw):cloneDefaultDB(),true)}
        catch(e){legacyDB();if(!corruptRaw)throw e;source={...cloneDefaultDB(),errors:['无法解析旧库']}}
        const tx=library.transaction(STORE_NAMES,'readwrite'),done=complete(tx),sys=tx.objectStore('system');
        let problem;
        sys.get('revision').onsuccess=e=>{
            if(e.target.result!=null)return;
            try{
                const verify=(r,expected)=>{r.onsuccess=()=>{if(JSON.stringify(r.result)!==JSON.stringify(expected)){problem=Error('迁移核对失败');tx.abort()}}};
                tx.objectStore('folders').put(source.folders,'tree');
                verify(tx.objectStore('folders').get('tree'),source.folders);
                for(const f of source.files) {
                    const meta=putDoc(tx,f);
                    verify(tx.objectStore('docs').get(f.id),meta);
                    verify(tx.objectStore('body').get(f.id),f.content);
                }
                verify(tx.objectStore('docs').count(),source.files.length);
                sys.put(raw,'legacy'); sys.put(1,'revision');
                if(source.errors.length)sys.put(source.errors.length,'quarantine');
            }catch(e){problem=e;tx.abort()}
        };
        try{await done}catch(e){throw problem||e}
    }
    await syncDB(true);
    usage=new Map((await readAll('usage')).map(x=>[x.id,x]));
    if((await readOne('system','quarantine')) && !corruptRaw)notify('旧库有异常记录，已隔离。请从备份菜单导出旧库核对。',8000);
    if(raw && raw!==await readOne('system','legacy'))notify('旧版阅读器另有修改，请从备份菜单检查并合并旧库。',8000);
    return true;
}
let changes;
function publish(ids) {
    changes?.postMessage({revision});
    lsSet('md-library-change',String(revision));
    if(currentState==='home')renderHomeContinue();
    if(!folderDragging)renderDrawer();
    refreshLibrary(ids);
}
const changedElsewhere='文档库已变化，请核对最新内容后再试';
async function atomic(expected,stores,apply) {
    const tx=library.transaction([...new Set(['system',...stores])],'readwrite');
    const done=complete(tx), sys=tx.objectStore('system');
    let fail;
    sys.get('revision').onsuccess=e=>{
        try{
            if(expected!==e.target.result)throw Error(changedElsewhere);
            apply(tx);
            sys.put(expected+1,'revision');
        }catch(err){fail=err;tx.abort()}
    };
    try{await done}catch(e){throw fail||e}
}
let writeQueue=Promise.resolve();
function queued(fn) {
    const next=writeQueue.then(fn);
    writeQueue=next.catch(()=>{});
    return next;
}
// Only records with changed metadata or body are written. Body revisions
// survive renames and moves. Do not let a stale tab overwrite newer content.
function mutateDB(fn,failMsg,options={}) {
    return queued(async()=>{
        try{
            await window.libraryReady;
            if(dbCorruptUnbacked){warnCorrupt(false);return false}
            if(!library)throw Error('当前只能临时阅读，请先下载原数据或恢复存储权限。');
            await syncDB();
            const v=revision, before=getDB(), old=byId;
            if(options.expected!=null && v!==options.expected)throw Error(changedElsewhere);
            const db={files:before.files.map(f=>({...f})),folders:before.folders.map(f=>({...f}))};
            if(fn(db)===false)return false;
            const now=Date.now(), changes=[], removed=[], seen=new Set(), entries=[];
            const treeChanged=JSON.stringify(db.folders)!==JSON.stringify(before.folders);
            if(treeChanged&&!options.restore) {
                const prev=new Map(before.folders.map(f=>[f.id,f]));
                for(const f of db.folders)if(JSON.stringify(f)!==JSON.stringify(prev.get(f.id)))f.modified=now;
            }
            const valid=treeChanged?folderPaths(db.folders):paths;
            for(let f of db.files) {

                if(!cleanID(f.id)||seen.has(f.id)||!valid.has(f.folderId))throw Error('编号重复或分类不存在');
                seen.add(f.id);
                const prev=old.get(f.id);
                entries.push(f);
                if(prev===f||prev && !('content' in f) && Object.keys(f).every(k=>prev[k]===f[k])){entries[entries.length-1]=prev;continue}
                if(!prev && f.content==null)throw Error('缺少正文');
                if(!options.restore){
                    // Body edits and organizational changes can come from different backup copies.
                    const metadataChanged=!prev||['title','folderId','isPinned','favorite','tags'].some(k=>f[k]!==prev[k]);
                    if(prev&&'content' in f)f.timestamp=Math.max(f.timestamp||now,(prev.timestamp||0)+1);
                    f.modified=Math.max(now,(prev?.modified||0)+1,f.timestamp||0);
                    f.metaAt=metadataChanged?f.modified:(prev.metaAt??prev.modified??prev.timestamp);
                }
                changes.push([f,prev,entries.length-1]);
            }
            for(const f of before.files)if(!seen.has(f.id))removed.push(f);
            if(!changes.length&&!removed.length&&!treeChanged&&!options.extra)return before;
            await atomic(v,STORE_NAMES,tx=>{
                const docs=tx.objectStore('docs'), body=tx.objectStore('body');
                const archive=(f,store)=>{
                    const r=body.get(f.id);
                    r.onsuccess=()=>{
                        if(r.result==null){tx.abort();return}
                        tx.objectStore(store).put({...f,content:r.result,at:now},[f.id,now,uid()]);
                    };
                };
                if(treeChanged)tx.objectStore('folders').put(db.folders,'tree');
                for(const f of removed) {
                    archive(f,'trash');
                    docs.delete(f.id);body.delete(f.id);tx.objectStore('index').delete(f.id);
                }
                for(const [f,prev,i] of changes) {
                    if('content' in f){
                        if(prev)archive(prev,'history');
                        entries[i]=putDoc(tx,f);
                    }else docs.put(f,f.id);
                }
                options.extra?.(tx);
            });
            setCache(entries,db.folders,v+1);
            publish(changes.map(x=>x[0].id).concat(removed.map(x=>x.id)));
            maybeRequestPersist();
            return libraryCache;
        }catch(e){
            if(e.message===changedElsewhere)await syncDB();
            if(!options.quiet)showAlert('保存失败',e.name==='QuotaExceededError'?(failMsg||SAVE_FAIL_GENERIC):e.message);
            return false;
        }
    });
}
async function createFile(title,content,failMsg,info={},opts={}) {
    const f={id:uid(),title,content,timestamp:Date.now(),folderId:'root',isPinned:false,...info};
    if(await mutateDB(db=>{db.files.unshift(f)},failMsg,opts))return {...byId.get(f.id),content};
}
