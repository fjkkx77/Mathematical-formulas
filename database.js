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
const readOne = (store,key) => connected(db=>req(db.transaction(store).objectStore(store).get(key)));
const readAll = (store,range) => connected(db=>req(db.transaction(store).objectStore(store).getAll(range)));
const writeOne = (store,key,value) => connected(db=>{
    const tx=db.transaction(store,'readwrite'), os=tx.objectStore(store);
    if (value===undefined) os.delete(key); else os.put(value,key);
    return complete(tx);
});
// 分批走完一个仓库，内存里同一时间只有一批正文。getAll 整仓读取在几百 MB 的回收站、历史上会直接撑爆标签页。
async function scan(store,visit,range,size=40) {
    let after=range?.lower, open=false;
    for(;;) {
        const part=after===undefined?undefined:range?.upper!==undefined?IDBKeyRange.bound(after,range.upper,open):IDBKeyRange.lowerBound(after,open);
        const [keys,rows]=await connected(db=>{
            const os=db.transaction(store).objectStore(store);
            return Promise.all([req(os.getAllKeys(part,size)),req(os.getAll(part,size))]);
        });
        for(let i=0;i<rows.length;i++)if(visit(rows[i],keys[i])===false)return;
        if(keys.length<size)return;
        after=keys.at(-1);open=true;
    }
}
// Some browsers allow text and typed arrays but reject Blob storage. Probe
// before opening a multi-store transaction so a failed file write cannot
// stall the revision check. Nothing survives the transaction.
let binaryProbe;
function canStoreFile(){
    if(!library)return false;
    return binaryProbe??=(async()=>{
        try{
            await connected(db=>{
                const tx=db.transaction('system','readwrite'),os=tx.objectStore('system');
                const key='binary-test-'+uid();
                os.put(new Blob(['a']),key);os.delete(key);
                return complete(tx);
            });
            return true;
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
    const [m,content]=await connected(db=>{
        const t=db.transaction(['docs','body']);
        return Promise.all(['docs','body'].map(n=>req(t.objectStore(n).get(id))));
    });
    if(!m)return;
    if(content==null)throw Error('文档正文读取失败，请从备份恢复');
    return {...m,content};
}
// 别处改过、这一页的索引和界面还没跟上的文档编号。谁先同步到新版本都记在这里——
// 原来是「保存时顺手同步」把版本号推到最新，随后的变更通知一比较「没变化」就返回，那几篇的搜索索引从此停在旧内容。
const outside=new Set();
const sameMeta=(a,b)=>Object.keys(b).every(k=>a[k]===b[k]||Array.isArray(b[k])&&JSON.stringify(a[k])===JSON.stringify(b[k]));
function adopt(files,folders,v) {
    const old=byId;
    if(revision>=0)for(const f of files){const prev=old.get(f.id);if(!prev||!sameMeta(prev,f))outside.add(f.id)}
    setCache(files,folders,v);
    for(const id of old.keys())if(!byId.has(id))outside.add(id);
}
async function syncDB(force=false) {
    if(!library)return;
    if(!force && await readOne('system','revision')===revision)return;
    const [files,folders,v]=await connected(db=>{
        const tx=db.transaction(['docs','folders','system']);
        return Promise.all([req(tx.objectStore('docs').getAll()),req(tx.objectStore('folders').get('tree')),req(tx.objectStore('system').get('revision'))]);
    });
    if(v!=null)adopt(files,folders,v);
}
// ---------- 连接 ----------
// 系统可以随时掐断 IndexedDB 连接（iPhone 上切后台久了、存储进程重启、磁盘出错）。原来连接一断，
// 之后每次保存都失败，直到整页刷新——而刷新正是会丢掉没存上的修改的那个动作。断了就重开，再做一次。
let retired=false, reopening=null, rebuilding=false;
async function openLibrary() {
    const op=indexedDB.open(DB_NAME,1);
    op.onupgradeneeded=()=>{for(const s of STORE_NAMES)op.result.createObjectStore(s)};
    op.onblocked=()=>notify('请关闭另一个旧版阅读器后重试');
    const db=await req(op);
    db.onversionchange=()=>{retired=true;db.close();showAlert('文档库升级','请刷新页面后再操作')};
    db.onclose=()=>{db.lost=true};
    return db;
}
// 文档编号打头的复合键（草稿、历史、回收站）或附件组：这一组的全部记录
const draftRange=id=>IDBKeyRange.bound([id],[id,[]]);
const connectionLost=(db,e)=>!retired&&(db?.lost||e?.name==='InvalidStateError'||e?.name==='UnknownError'&&/connection|server|lost|clos/i.test(e.message||''));
async function reopen(db) {
    try{
        try{db.close()}catch{}
        const next=await openLibrary();
        // 网站数据被清掉后重开出来的是空库：按第一次使用重新建好，内存里的旧目录作废，不能让它冒充还在的文档
        const r=await req(next.transaction('system').objectStore('system').get('revision'));
        library=next;
        if(r==null){
            rebuilding=true;revision=-1;binaryProbe=undefined;
            await seedLibrary();
            showAlert('本机文档库被清空了','浏览器清除了这个网站的数据。正在编辑或阅读的这一篇还在页面里，请先另存或下载；其余文档请从备份恢复。');
        }
    }finally{rebuilding=false;reopening=null}
}
async function connected(fn) {
    const db=library;
    try{
        if(db.lost&&!retired)throw Error('connection');
        return await fn(db);
    }catch(e){
        if(rebuilding||!connectionLost(db,e))throw e;
        if(library===db||reopening)await (reopening??=reopen(db));
        return fn(library);
    }
}
async function seedLibrary() {
    const raw=lsGet(DB_KEY);
    if(await req(library.transaction('system').objectStore('system').get('revision'))==null) {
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
    return raw;
}
async function initLibrary() {
    library=await openLibrary();
    const raw=await seedLibrary();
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
    ids=[...new Set([...ids,...outside])];outside.clear();paintedRevision=revision;
    refreshLibrary(ids);
}
const changedElsewhere='文档库已变化，请核对最新内容后再试';
// 「核对版本 → 过期就重读 → 计算 → 写入」都在同一个读写事务里。浏览器保证读写事务一个一个来，
// 所以不会再有「读完到写入之间被别的页面插队」。原来分成两个事务，4 个页面同时各写 25 次，100 次里失败 53 次。
// expected：调用方是对着某个版本做的决定（批量删除、替换全部），那个版本过期了就必须停下来让人重看。
async function atomic(expected,plan) {
    return connected(async db=>{
        const tx=db.transaction(STORE_NAMES,'readwrite');
        const done=complete(tx), sys=tx.objectStore('system');
        let fail,result;
        const guard=fn=>e=>{try{fn(e.target.result)}catch(err){fail??=err;tx.abort()}};
        const run=()=>{result=plan(tx);if(result?.write)sys.put(revision+1,'revision')};
        sys.get('revision').onsuccess=guard(v=>{
            if(expected!=null&&v!==expected)throw Error(changedElsewhere);
            if(v===revision)return run();
            if(v==null)throw Error(changedElsewhere);
            let files;
            tx.objectStore('docs').getAll().onsuccess=e=>{files=e.target.result};
            tx.objectStore('folders').get('tree').onsuccess=guard(tree=>{adopt(files,tree,v);run()});
        });
        try{await done}catch(e){throw fail||e}
        return result;
    });
}
// 历史版本原来只增不减：每保存一次就整篇复制一份，1 MB 的文档存 60 次就是 60 MB，永久占着。
// 保留办法照 VS Code 的本地历史（每个文件有上限）加备份软件通用的「越旧越稀」：
// 最近 20 份全留；更早的 30 天内每天留一份，再早每周留一份；最早那份（原稿）永远留着；总数不超过 100。
// 大文件按 64 MB 折算「全留」的份数（至少 5 份）。返回该删掉的键；键的格式是 [文档编号, 时间, 随机串]。
function staleHistory(keys,now,bytes=0) {
    const list=[...keys].sort((a,b)=>a[1]-b[1]), day=86400000;
    const recent=Math.max(5,Math.min(20,Math.floor(67108864/Math.max(1,bytes))));
    const cut=list.length-recent, drop=[], kept=[], buckets=new Set();
    for(let i=0;i<cut;i++) {
        const at=list[i][1], bucket=now-at>30*day?'w'+Math.floor(at/(7*day)):'d'+Math.floor(at/day);
        if(buckets.has(bucket))drop.push(list[i]);
        else {buckets.add(bucket);kept.push(list[i])}
    }
    while(kept.length+recent>100)drop.push(...kept.splice(1,1));
    return drop;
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
            const done=await atomic(options.expected,tx=>{
                const before=getDB(), old=byId, v=revision;
                const db={files:before.files.map(f=>({...f})),folders:before.folders.map(f=>({...f}))};
                if(fn(db)===false)return {value:false};
                const now=Date.now(), changes=[], removed=[], seen=new Set(), entries=[];
                const treeChanged=JSON.stringify(db.folders)!==JSON.stringify(before.folders);
                if(treeChanged&&!options.restore) {
                    // 展开、收起只是看的状态，不算「改过这个分类」。原来也更新修改时间，
                    // 结果点一下展开，合并备份时就盖掉另一台设备上真正的改名、移动。
                    const prev=new Map(before.folders.map(f=>[f.id,f]));
                    const same=(a,b)=>b&&a.name===b.name&&(a.parent||null)===(b.parent||null)&&!!a.isPinned===!!b.isPinned;
                    for(const f of db.folders)if(!same(f,prev.get(f.id)))f.modified=now;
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
                        if(!prev&&!f.timestamp)f.timestamp=now;
                        if(prev&&'content' in f)f.timestamp=Math.max(f.timestamp||now,(prev.timestamp||0)+1);
                        f.modified=Math.max(now,(prev?.modified||0)+1,f.timestamp||0);
                        f.metaAt=metadataChanged?f.modified:(prev.metaAt??prev.modified??prev.timestamp);
                    }
                    changes.push([f,prev,entries.length-1]);
                }
                for(const f of before.files)if(!seen.has(f.id))removed.push(f);
                if(!changes.length&&!removed.length&&!treeChanged&&!options.extra)return {value:before};
                const docs=tx.objectStore('docs'), body=tx.objectStore('body'), history=tx.objectStore('history');
                const archive=(f,store)=>{
                    body.get(f.id).onsuccess=e=>{
                        // 正文已经不在了（浏览器存储损坏）：没有东西可归档，但不能因此连删除、覆盖都做不了
                        if(e.target.result==null)return;
                        tx.objectStore(store).put({...f,content:e.target.result,at:now},[f.id,now,uid()]);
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
                        if(prev)history.getAllKeys(draftRange(f.id)).onsuccess=e=>{
                            for(const key of staleHistory(e.target.result,now,entries[i].bytes))history.delete(key);
                        };
                    }else docs.put(f,f.id);
                }
                options.extra?.(tx);
                return {write:true,entries,folders:db.folders,v,ids:changes.map(x=>x[0].id).concat(removed.map(x=>x.id))};
            });
            if(!done.write)return done.value;
            setCache(done.entries,done.folders,done.v+1);
            publish(done.ids);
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
    if(byId.has(f.id))f.id=uid();
    if(await mutateDB(db=>{db.files.unshift(f)},failMsg,opts))return {...byId.get(f.id),content};
}
