// 界面上的固定元素在载入时一次认好（这时还没有任何正文）。不能用到时再按 id 找：正文标题的锚点 id 由标题文字生成，
// 一篇有「# Match count」的文档会冒名顶替查找框的计数，查找结果就写进了正文标题里。
const fixed=new Map([...document.querySelectorAll('[id]')].map(n=>[n.id,n]));
const el=id=>fixed.get(id)||document.getElementById(id);
function button(label,action,cls=''){
    const b=document.createElement('button'); b.type='button';b.className=cls;b.textContent=label;b.onclick=action;return b;
}
function icon(name){const i=document.createElement('i');i.className='fas fa-'+name;return i}
function item(text,action,ic='file',danger=false){return {text,action,icon:'fas fa-'+ic,danger}}
const labelRow=text=>({text,isTitle:true});
const sizeText=n=>n>=1073741824?(n/1073741824).toFixed(1)+' GB':n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.ceil(n/1024)+' KB':(n||0)+' B';
function picker(title,items){
    if(!items.length){notify('暂无可选项');return}
    showActionMenu([labelRow(title)]);
    const input=document.createElement('input');input.type='search';input.placeholder='输入名称查找';input.className='dlg-input picker';
    const list=document.createElement('div');
    const draw=()=>{
        const matches=items.filter(x=>foldText(x.text).includes(foldText(input.value)));
        list.replaceChildren();
        let n=0;
        const more=button('显示更多',append,'action-item');
        function append(){
            more.remove();
            for(const x of matches.slice(n,n+50)){
                const b=button(x.text,()=>{closeActionMenu();x.action()},'action-item'+(x.danger?' danger':''));b.prepend(icon(x.ic||'folder'));list.append(b);
            }
            n+=50;if(n<matches.length)list.append(more);
        }
        append();
        if(!matches.length)list.textContent='没有匹配项';
    };
    actionMenuItems.append(input,list);
    if(items.length<8)input.hidden=true;
    input.oninput=draw;draw();
}
function pickFolder(ids,except){
    picker('选择目标文件夹',[...paths].filter(([id])=>id!==except).map(([id,text])=>({text,action:()=>mutateDB(db=>{
        const t=db.folders.find(f=>f.id===id);if(!t)throw Error(changedElsewhere);
        db.files.forEach(f=>{if(ids.has(f.id))f.folderId=id});
        t.isOpen=true;
    }).then(ok=>{if(ok)stopBatch()})})));
}
async function tagsFor(ids) {
    const prev=ids.size===1?byId.get([...ids][0])?.tags||[]:[];
    const answer=await ask({title:ids.size===1?'编辑标签':'为所选文档添加标签',message:'多个标签用逗号分开',input:{value:prev.join('，')},buttons:[{text:'取消',value:0,style:'cancel'},{text:'完成',value:1,bold:true}]});
    if(!answer?.value)return;
    const tags=answer.text.split(/[,，\s]+/).filter(Boolean);
    if(await mutateDB(db=>db.files.forEach(f=>{if(ids.has(f.id))f.tags=[...new Set([...(ids.size>1?f.tags||[]:[]),...tags])]})))stopBatch();
}
let view='all',batchMode=false,chosen=new Set(),resultRows=[],focusRow=-1,serial=0,worker,requestTarget,queryTimer,paintedRows=()=>{};
// 首页正看着哪个分类。新建、打开文件就放进这里；在别的页面时看不见分类，一律放默认文件夹
const shownFolder=()=>currentState==='home'&&view.startsWith('folder:')&&paths.has(view.slice(7))?view.slice(7):'root';
const queryInput=el('global-query'), results=el('results'), filters=el('filter-fields');
function stopBatch(){chosen.clear();batchMode=false;drawHome()}
function setView(id){
    view=id;queryInput.value='';clearFilters();stopBatch();
    if(isMobileWidth())el('collection-name').scrollIntoView({block:'nearest'});
}
function clearFilters(){for(const s of filters.querySelectorAll('select'))s.selectedIndex=0;el('filter-fav').checked=false}
function folderCounts(){
    const counts=new Map(), parents=new Map(getDB().folders.map(f=>[f.id,f.parent]));
    for(const f of getDB().files)for(let id=f.folderId;id;id=parents.get(id))counts.set(id,1+(counts.get(id)||0));
    return counts;
}
// 新建、改名、移动都走同一条规矩：同一层里不能重名。原来只有首页的「新建分类」查，侧边栏新建、改名、移动都能造出重名。
function assertFreeName(db,name,parent,self){
    if(db.folders.some(f=>f.id!==self&&f.id!=='root'&&(f.parent||null)===(parent||null)&&f.name===name))throw Error('同一层已有名为「'+name+'」的分类');
}
async function newCategory(parent=null){
    const name=await promptAsk(parent?'新建子分类':'新建分类','','创建','分类名称');
    if(name)await mutateDB(db=>{
        assertFreeName(db,name,parent);
        db.folders.push({id:uid(),parent,name,isOpen:true});
    });
}
const renameFolder=(id,name)=>mutateDB(db=>{
    const f=db.folders.find(x=>x.id===id);if(!f)return false;
    if(id!=='root')assertFreeName(db,name,f.parent,id);
    f.name=name;
});
const isUnder=(id,ancestor)=>{for(let cur=id;cur;cur=parentsById.get(cur))if(cur===ancestor)return true;return false};
function folderMenu(f){
    const update=fn=>mutateDB(db=>{const x=db.folders.find(x=>x.id===f.id);return x?fn(x,db):false});
    const moveTo=parent=>update((x,db)=>{assertFreeName(db,x.name,parent,x.id);x.parent=parent});
    const list=[labelRow(paths.get(f.id)),item('新建子分类',()=>newCategory(f.id),'folder-plus'),
        item('重命名',async()=>{const name=await promptAsk('重命名文件夹',f.name,'完成');if(name)renameFolder(f.id,name)},'pen'),
        item(f.isPinned?'取消置顶':'置顶分类',()=>update(x=>{x.isPinned=!x.isPinned}),'thumbtack'),
        item('移动分类',()=>picker('移到…',[{text:'顶层',action:()=>moveTo(null)},
            // 自己和自己的下级不能当目的地（会首尾相接），原来照样列出来，点了才报错
            ...getDB().folders.filter(x=>x.id!=='root'&&!isUnder(x.id,f.id)).map(x=>({text:paths.get(x.id),action:()=>moveTo(x.id)}))]),'folder-tree'),
        item('删除分类',async()=>{
            if(!await confirmAsk('删除分类「'+f.name+'」？','文档移至默认文件夹，子分类保留。','删除',true))return;
            await update((x,db)=>{
                db.files.forEach(d=>{if(d.folderId===x.id)d.folderId='root'});
                db.folders=db.folders.filter(d=>d.id!==x.id);
                for(const c of db.folders)if(c.parent===x.id)c.parent=x.parent||null;
            });
        },'trash',true)];
    showActionMenu(list);
}
function drawTree(){
    const counts=folderCounts(),root=el('shelves'),filter=el('filter-folder'),previous=filter.value;
    root.replaceChildren();filter.replaceChildren(new Option('全部分类',''));
    const groups=new Map();
    for(const f of getDB().folders){
        filter.add(new Option(paths.get(f.id),f.id));
        if(f.id==='root')continue;
        const key=f.parent||'';
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(f);
    }
    if(paths.has(previous))filter.value=previous;
    const add=(parent,depth)=>{
        for(const f of (groups.get(parent)||[]).sort((a,b)=>Number(!!b.isPinned)-Number(!!a.isPinned))){
            const row=document.createElement('div');row.className='tree-row';row.style.paddingInlineStart=Math.min(depth,5)*10+'px';
            const b=button('',()=>setView('folder:'+f.id),view==='folder:'+f.id?'selected':'');
            const name=document.createElement('span');name.textContent=f.name;
            b.append(icon(f.isPinned?'thumbtack':'folder'),name,String(counts.get(f.id)||0));b.title=paths.get(f.id);b.dataset.category=f.id;
            const more=button('•••',()=>folderMenu(f));more.setAttribute('aria-label',f.name+' 的操作');row.append(b,more);root.append(row);
            add(f.id,depth+1);
        }
    };
    add('',0);add('root',0);
    if(!root.childElementCount)root.append(button('创建第一个分类',()=>newCategory(),'quiet'));
}
const views=[['all','全部','layer-group'],['recent','最近','clock'],['pin','置顶','thumbtack'],['fav','收藏','star'],['root','未分类','inbox']];
function refreshLibrary(ids){
    if(!library)return;
    if(!worker && window.Worker){
        try{
            worker=new Worker('search.js');
            worker.onmessage=({data})=>{
                if(data.indexed!=null){window.indexedCount=data.indexed;return}
                if(data.error){worker.terminate();worker=null;drawHome();if(drawerOpen)renderDrawer();return}
                if(data.serial===serial)showMatches(data.rows,requestTarget);
            };
            worker.onerror=()=>{worker?.terminate();worker=null;drawHome();if(drawerOpen)renderDrawer()};
        }catch{}
    }
    worker?.postMessage({ids,paths:[...paths]});
    drawTree();drawHome();
    if(drawerOpen&&searchQuery)renderDrawer();
    navigator.storage?.estimate?.().then(s=>{
        el('capacity').textContent='本机存储 · 此域名已用 '+sizeText(s.usage)+' / '+sizeText(s.quota);
    }).catch(()=>{});
}
function filterTest(){
    const category=el('filter-folder').value,days=+el('filter-days').value,size=el('filter-size').value;
    const fav=el('filter-fav').checked,cutoff=Date.now()-days*86400000;
    return f=>{
    if(fav&&!f.favorite || days&&f.modified<cutoff)return false;
    if(size&&(f.bytes<102400?'s':f.bytes<1048576?'m':'l')!==size)return false;
    if(view==='recent'&&!usage.has(f.id)||view==='fav'&&!f.favorite||view==='pin'&&!f.isPinned||view==='root'&&f.folderId!=='root')return false;
    return (!category||isUnder(f.folderId,category))&&(!view.startsWith('folder:')||isUnder(f.folderId,view.slice(7)));
    };
}
function drawHome(){
    if(currentState!=='home')return;
    if(view.startsWith('folder:')&&!paths.has(view.slice(7)))view='all';
    el('views').replaceChildren(...views.map(([id,label,ic])=>{
        const b=button(label,()=>setView(id),view===id?'selected':'');b.prepend(icon(ic));return b;
    }));
    el('shelves').querySelectorAll('.tree-row').forEach(r=>r.firstChild.classList.toggle('selected',r.firstChild.dataset.category===view.slice(7)));
    el('collection-name').textContent=view.startsWith('folder:')?paths.get(view.slice(7)):view==='all'?'全部文档':views.find(v=>v[0]===view)?.[1];
    el('batch').textContent=batchMode?'完成':'选择';
    el('selection').classList.toggle('hidden',!batchMode);
    focusRow=-1;
    const q=queryInput.value.trim();el('results').closest('.library').classList.toggle('searching',!!q);
    if(q)searchLibrary(q,'home');
    else{
        if(requestTarget==='home')serial++;
        showMatches(null,'home');
    }
}
async function searchLibrary(q,target){
    const n=++serial;
    requestTarget=target;
    if(target==='home'){el('total').textContent='搜索中…';resultRows=[];paintedRows=()=>{};results.replaceChildren()}
    if(worker){worker.postMessage({serial:n,q});return}
    // The index worker may be unavailable. Keep page offsets, cancellation
    // and the full search range even on this slower path.
    const matches=[],groups=queryTerms(q).map(alternatives);
    let skipped=0;
    for(const f of getDB().files){
        if(n!==serial)return;
        try{
            const doc=await readDoc(f.id);if(!doc)continue;
            const title=foldText(f.title);
            const meta=foldText([paths.get(f.folderId),f.path,...(f.tags||[])].join(" "));
            const text=typeof doc.content==="string"?packed(doc.content):null;
            let hit="",page,score=0,ok=true;
            const match=(word,s)=>{if(!s.includes(word))return false;hit||=word;return true};
            for(const group of groups){
                if(group.some(w=>title.includes(w))){score+=100;continue}
                if(group.some(w=>meta.includes(w))){score+=32;continue}
                if(text===null){
                    const at=await searchFile(doc.content,group,match,()=>n!==serial);
                    if(at){page??=at;score+=40;continue}
                }else if(group.some(w=>match(w,text))||group.some(w=>match(w,foldText(doc.content)))){score+=40;continue}
                if(looseTitle(title,group[0])){score+=8;continue}
                ok=false;break;
            }
            if(ok)matches.push({id:f.id,score,hit,page});
        }catch{skipped++}
    }
    if(skipped&&n===serial)notify("有 "+skipped+" 篇文档未能读取，搜索结果可能不完整",6000);
    if(n===serial)showMatches(matches,target);
}
function renderSearchResults(){searchLibrary(searchQuery,'drawer')}
function showMatches(rows,target){
    if(target==='drawer'&&(!drawerOpen||!searchQuery))return;
    const data=rows?rows.filter(r=>byId.has(r.id)):getDB().files.map(f=>({id:f.id}));
    const order=el('order').value,home=target==='home';
    const matchesFilters=filterTest();
    const list=home?data.filter(r=>matchesFilters(byId.get(r.id))):data;
    const rank=r=>(r.score||0)+Math.min(7,usage.get(r.id)?.count||0);
    list.sort((a,b)=>{
        const x=byId.get(a.id),y=byId.get(b.id);
        if(rows && rank(a)!==rank(b))return rank(b)-rank(a);
        if(order==='name')return x.title.localeCompare(y.title,'zh');
        if(order==='size')return y.bytes-x.bytes;
        if(view==='recent'||order==='opened')return (usage.get(y.id)?.time||0)-(usage.get(x.id)?.time||0);
        return (y.modified||y.timestamp)-(x.modified||x.timestamp);
    });
    if(home){
        paintedRows=()=>{};resultRows=list;
        if(batchMode&&chosen.size){const visible=new Set(list.map(x=>x.id));for(const id of chosen)if(!visible.has(id))chosen.delete(id)}
        el('total').textContent=(batchMode?'已选 '+chosen.size+' / ':'')+list.length+' 篇';
    }
    const host=home?results:historyList;
    host.replaceChildren();
    if(!list.length){const empty=document.createElement('div');empty.className='search-empty';
        empty.textContent=rows?'没有找到匹配的文档':byId.size?'此处暂无文档':'打开本地文件，或新建第一篇文档';
        host.append(empty);return}
    const rowAt=i=>{
        const hit=list[i],f=byId.get(hit.id);
        if(!f)return document.createElement('div');
        if(!home){const row=buildFileItem(f,hit.snippet||paths.get(f.folderId));row.querySelector('.history-info').onclick=()=>openDoc(f.id,{hit:hit.hit,page:hit.page});return row}
        const row=document.createElement('div');row.className='lib-row'+(focusRow===i?' focused':'');
        const b=button('',()=>{if(!batchMode)return openDoc(f.id,{hit:hit.hit,page:hit.page});
            if(chosen.has(f.id))chosen.delete(f.id);else chosen.add(f.id);
            el('total').textContent='已选 '+chosen.size+' / '+list.length+' 篇';paintedRows(true)},'lib-doc');
        const info=document.createElement('div');
        const title=document.createElement('strong'),desc=document.createElement('span'),meta=document.createElement('small');
        title.textContent=f.title;if(f.isPinned)title.prepend(icon('thumbtack'));if(f.favorite)title.prepend(icon('star'));
        desc.textContent=hit.snippet||f.summary||'空白文档';
        meta.textContent=fmtTime(f.modified||f.timestamp)+' · '+sizeText(f.bytes)+' · '+(hit.section?hit.section+' · ':'')+paths.get(f.folderId)+(f.tags?.length?' · '+f.tags.join(' / '):'');
        info.append(title,desc,meta);b.title=[f.title,meta.textContent].join('\n');
        const mark=icon(batchMode?(chosen.has(f.id)?'check-circle':'circle'):'file-lines');
        if(batchMode){if(!chosen.has(f.id))mark.className='far fa-circle';b.setAttribute('aria-pressed',chosen.has(f.id))}   // 没选中的是空心圈
        b.append(mark,info);
        const more=button('•••',()=>showFileMenu(f.id));more.setAttribute('aria-label',f.title+' 的操作');
        row.append(b,more);
        row.oncontextmenu=e=>{e.preventDefault();showFileMenu(f.id)};
        return row;
    };
    if(home){
        const height=94,wrap=document.createElement('div');wrap.style.height=list.length*height+'px';wrap.style.position='relative';
        host.append(wrap);
        let prev=-1;
        paintedRows=force=>{
            const rect=host.getBoundingClientRect(),first=Math.max(0,Math.floor(-rect.top/height)-4);
            if(first===prev&&!force)return;
            prev=first;
            const frag=document.createDocumentFragment();
            for(let i=first;i<Math.min(list.length,first+Math.ceil(innerHeight/height)+12);i++){
                const row=rowAt(i);row.style.top=i*height+'px';frag.append(row);
            }
            wrap.replaceChildren(frag);
        };
        paintedRows(true);
    }else appendPage(host,list.length,rowAt);
}
function appendPage(host,n,at){
    let i=0;
    const more=button('显示更多',draw,'more-list');
    function draw(){more.remove();const end=Math.min(n,i+40);while(i<end)host.append(at(i++));if(i<n)host.append(more)}
    draw();
}

vHome.addEventListener('scroll',()=>paintedRows(false),{passive:true});
window.addEventListener('resize',()=>paintedRows(true));
el('batch').onclick=()=>batchMode?stopBatch():(batchMode=true,drawHome());
el('select-all').onclick=()=>{chosen=chosen.size===resultRows.length?new Set():new Set(resultRows.map(x=>x.id));drawHome()};
for(const [id,fn] of Object.entries({
    'bulk-move':()=>pickFolder(chosen),'bulk-tag':()=>tagsFor(chosen),'bulk-export':()=>exportAll(chosen),
    'bulk-trash':async()=>{
        const ids=new Set(chosen),expected=revision;
        if(!await confirmAsk('删除 '+ids.size+' 篇文档？','可在回收站恢复。','删除',true))return;
        if(await mutateDB(db=>{db.files=db.files.filter(f=>!ids.has(f.id))},undefined,{expected}))stopBatch();
    }
}))el(id).onclick=()=>chosen.size?fn():notify('请先选择文档');
el('open-doc').onclick=()=>el('file-upload-home').click();
el('new-doc').onclick=()=>el('menu-new').click();
el('backup-link').onclick=()=>el('menu-backup').click();
el('new-category').onclick=()=>newCategory();
el('lib-more').onclick=()=>showActionMenu([
    item('导入文件夹与图片',()=>el('import-folder').click(),'folder-open'),
    item('临时打开，不加入文档库',()=>el('temporary-file').click(),'book-open'),
    item('继续上次导入',resumeJob,'rotate-right'),
    item('草稿箱',()=>recovery('drafts'),'pen'),
    item('回收站',()=>recovery('trash'),'trash-arrow-up'),
    item('备份与恢复',()=>el('menu-backup').click(),'box-archive'),
    item('重建搜索索引',async()=>{
        await connected(db=>{const tx=db.transaction('index','readwrite');tx.objectStore('index').clear();return complete(tx)});
        worker?.terminate();worker=null;refreshLibrary();notify('已开始重建');
    },'rotate')
]);
el('filters').onclick=()=>{const hide=filters.classList.toggle('hidden');el('filters').setAttribute('aria-expanded',!hide)};
el('clear-filter').onclick=()=>{clearFilters();drawHome()};
filters.onchange=()=>{chosen.clear();drawHome()};el('order').onchange=drawHome;
queryInput.oninput=()=>{clearTimeout(queryTimer);focusRow=-1;resultRows=[];chosen.clear();if(requestTarget==='home')serial++;queryTimer=setTimeout(drawHome,38)};
queryInput.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){queryInput.value='';drawHome();return}
    if(!resultRows.length)return;
    if(e.key==='Enter'){const r=resultRows[Math.max(0,focusRow)];if(r)openDoc(r.id,{hit:r.hit,page:r.page});return}
    if(!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();focusRow=Math.max(0,Math.min(resultRows.length-1,focusRow+(e.key==='ArrowDown'?1:-1)));
    vHome.scrollTop+=results.getBoundingClientRect().top+94*focusRow-innerHeight*.45;paintedRows(true);
};
document.addEventListener('keydown',async e=>{
    if(dialogOpen||!(e.ctrlKey||e.metaKey)||e.altKey||e.isComposing)return;
    if(e.key.toLowerCase()==='k'){
        e.preventDefault();if(!await confirmLeaveEdit())return;
        closeDrawer();closeActionMenu();await switchState('home');vHome.scrollTop=0;queryInput.focus();queryInput.select();
    }
    if(e.key.toLowerCase()==='f'&&currentState==='read'){e.preventDefault();openFind()}
});
const findBox=document.createElement('div');
findBox.className='find-box hidden';
findBox.innerHTML='<input type="search" id="find-text" aria-label="文内查找" placeholder="文内查找"><span id="match-count"></span>';
document.body.append(findBox);
for(const n of findBox.querySelectorAll('[id]'))fixed.set(n.id,n);
let found=[],atHit=0,findSeq=0;
function closeFind(){
    findSeq++;findBox.classList.add('hidden');found=[];CSS.highlights?.delete('find-hit');
    readerContent.querySelectorAll('.hit-active').forEach(e=>e.classList.remove('hit-active'));
}
function showHit(step=0,scroll=true){
    found[atHit]?.node.classList.remove('hit-active');
    if(found.length)atHit=(atHit+step+found.length)%found.length;
    el('match-count').textContent=(found.length?atHit+1:0)+'/'+found.length;
    const match=found[atHit];if(!match)return CSS.highlights?.delete('find-hit');
    // 命中在收起的折叠块里：先展开，不然数得到、看不见
    for(let d=match.node.closest('details');d;d=d.parentElement.closest('details'))if(!d.open&&!d.querySelector(':scope>summary')?.contains(match.node))d.open=true;
    let range;
    if(match.from){
        range=new Range();range.setStart(...match.from);range.setEnd(...match.to);
        if(window.Highlight&&CSS.highlights)CSS.highlights.set('find-hit',new Highlight(range));else match.node.classList.add('hit-active');
    }else match.node.classList.add('hit-active');
    if(!scroll)return;
    const where=()=>(range||match.node).getBoundingClientRect(),r=where();
    setReadScrollTop(vRead,vRead.scrollTop+r.top-vRead.getBoundingClientRect().top-vRead.clientHeight*.36);
    // 文档开头几行滚不下去，会正好被查找框盖住：这时把查找框挪到底部
    findBox.classList.remove('low');
    const hit=where(),box=findBox.getBoundingClientRect();
    findBox.classList.toggle('low',hit.top<box.bottom&&hit.bottom>box.top&&hit.left<box.right&&hit.right>box.left);
}
// NFKC and lowercasing can expand a single visible character (or
// combine several). DOM Range offsets always refer to the original text.
function matchOffsets(text,lower){
    if(text===lower||!/[^\u0000-\u007F]/.test(text))return null;
    // 绝大多数文字折叠后一个字还是一个字，逐字核对一遍就行，不用动用分词器
    if(text.length===lower.length){
        let i=0;while(i<text.length&&(text[i]===lower[i]||foldText(text[i])===lower[i]))i++;
        if(i===text.length)return null;
    }
    if(!Intl.Segmenter)return null;
    const starts=[],ends=[];
    let i=0;
    for(const {segment,index} of new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text)){
        const n=foldText(segment).length;
        for(let j=0;j<n;j++){starts[i]=index;ends[i++]=index+segment.length}
    }
    return i===lower.length?{starts,ends}:null;
}
const FIND_BLOCK=/^(?:P|LI|H[1-6]|PRE|T[DH]|D[TDL]|DIV|DETAILS|SUMMARY|BLOCKQUOTE|SECTION|ARTICLE|FIGURE|FIGCAPTION|CAPTION|CENTER|UL|OL|TABLE|TEXT|FOREIGNOBJECT)$/i;
const FIND_SKIP='.copy-code-btn,.line-numbers-rows,.kb-block-mark,style,script';
// 正文从头到尾只走一遍，按最近的块分组，组内的文字拼起来找。
// 原来是「每种块查一遍、每个命中从头翻一遍片段表」：1 MB 的代码查一个字母卡 54 秒；
// 直接写在 <div>、<summary> 里的文字、图里的文字根本不在查找范围；列表项里套段落的会数两遍。
async function findInside(term,{keep=false}={}){
    const at=keep?atHit:0;
    closeFind();findBox.classList.remove('hidden');el('find-text').placeholder=sourceSession?'查找当前页':'文内查找';atHit=0;
    if(el('find-text').value!==term)el('find-text').value=term;
    if(!term){showHit();return}
    const needle=foldText(term),seq=findSeq,hits=[];
    let block=null,parts=[],s='';
    const flush=()=>{
        const text=s,list=parts,node=block;s='';parts=[];
        if(!node||text.length===0)return;
        const whole=foldText(text);
        if(!whole.includes(needle))return;
        const add=(base,line,lower)=>{
            const map=matchOffsets(line,lower);
            for(let start=0,pos;(pos=lower.indexOf(needle,start))!==-1;start=pos+needle.length){
                const left=base+(map?map.starts[pos]:pos),right=base+(map?map.ends[pos+needle.length-1]:pos+needle.length);
                while(first+1<list.length&&list[first+1][0]<=left)first++;
                let last=first;while(last+1<list.length&&list[last+1][0]<right)last++;
                const [p,a]=list[first],[q,b]=list[last];
                hits.push({node,from:[a,Math.min(a.length,left-p)],to:[b,Math.min(b.length,right-q)]});
            }
        };
        let first=0;
        // 长文字按行查：对照表只给有命中的那一行建
        if(text.length>4096&&text.includes('\n')&&!needle.includes('\n')){
            for(let p=0;p<text.length;){
                let end=text.indexOf('\n',p);if(end<0)end=text.length;
                const line=text.slice(p,end),lower=foldText(line);
                if(lower.includes(needle))add(p,line,lower);
                p=end+1;
            }
        }else add(0,text,whole);
    };
    const it=document.createTreeWalker(readerContent,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT,n=>n.nodeType===1&&n.matches(FIND_SKIP)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT);
    let slice=performance.now(),count=0,parent=null,home=null;
    for(let n;(n=it.nextNode());){
        if(n.nodeType===1)continue;
        if(n.parentNode!==parent){
            parent=n.parentNode;home=parent;
            while(home!==readerContent&&!FIND_BLOCK.test(home.tagName))home=home.parentNode;
        }
        if(home!==block){flush();block=home}
        if(home===readerContent&&!n.data.trim())continue;
        parts.push([s.length,n]);s+=n.data;
        // 大文档分段查，打字、滚动不会被一次查找堵住
        if((++count&1023)===0&&performance.now()-slice>40){
            await yieldToBrowser();if(seq!==findSeq)return;slice=performance.now();
        }
    }
    flush();
    if(seq!==findSeq)return;
    if(!hits.length)for(const m of readerContent.querySelectorAll('[data-equation]'))if(foldText(m.dataset.equation).includes(needle))hits.push({node:m});
    if(!hits.length&&sourceSession&&packed(readerContent.textContent).includes(needle))hits.push({node:readerContent.querySelector('pre')});
    found=hits;atHit=Math.min(at,Math.max(0,hits.length-1));
    showHit(0,!keep);
}
// 正文换过了（分块排完、别的页面改了内容）：原来的命中位置指着旧内容，重新数一遍，停在原来那一处，不挪动页面
function refreshFind(){
    if(!findBox.classList.contains('hidden')&&el('find-text').value)return findInside(el('find-text').value,{keep:true});
}
findBox.append(button('↑',()=>showHit(-1)),button('↓',()=>showHit(1)),button('×',closeFind));
['上一处','下一处','关闭查找'].forEach((t,i)=>{const b=findBox.querySelectorAll('button')[i];b.title=t;b.setAttribute('aria-label',t)});
el('find-text').oninput=e=>findInside(e.target.value);
el('find-text').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)showHit(e.shiftKey?-1:1)};
findBox.onkeydown=e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();closeFind()}};
// 已经开着就保留查找词、全选，接着打字就替换掉（浏览器、VS Code 都是这样）
const openFind=()=>{if(findBox.classList.contains('hidden'))findInside('');el('find-text').focus();el('find-text').select()};
const findBtn=button('',openFind,'icon-btn hidden');findBtn.append(icon('magnifying-glass'));findBtn.title='文内查找';
headerUI.btnReadEdit.before(findBtn);
function readingControls(state){
    findBtn.classList.toggle('hidden',state!=='read'||isMobileWidth());
}

function resizePanels(){
    const v=window.visualViewport,style=document.documentElement.style;
    style.setProperty('--visual-y',(v?.offsetTop||0)+'px');
    style.setProperty('--visual-h',(v?.height||innerHeight)+'px');
    style.setProperty('--keyboard',Math.max(0,innerHeight-(v?.height||innerHeight)-(v?.offsetTop||0))+'px');
}
visualViewport?.addEventListener('resize',resizePanels);
visualViewport?.addEventListener('scroll',resizePanels);
resizePanels();
