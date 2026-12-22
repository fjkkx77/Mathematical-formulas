const el=id=>document.getElementById(id);
function button(label,action,cls=''){
    const b=document.createElement('button'); b.type='button';b.className=cls;b.textContent=label;b.onclick=action;return b;
}
function icon(name){const i=document.createElement('i');i.className='fas fa-'+name;return i}
function item(text,action,ic='file',danger=false){return {text,action,icon:'fas fa-'+ic,danger}}
const labelRow=text=>({text,isTitle:true});
const sizeText=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.ceil(n/1024)+' KB':(n||0)+' B';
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
                const b=button(x.text,()=>{closeActionMenu();x.action()},'action-item');b.prepend(icon(x.ic||'folder'));list.append(b);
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
async function newCategory(parent=null){
    const name=await promptAsk(parent?'新建子分类':'新建分类','','创建','分类名称');
    if(name)await mutateDB(db=>{
        if(db.folders.some(f=>(f.parent||null)===parent&&f.name===name))throw Error('已有同名分类');
        db.folders.push({id:uid(),parent,name,isOpen:true});
    });
}
function folderMenu(f){
    const update=fn=>mutateDB(db=>fn(db.folders.find(x=>x.id===f.id),db));
    const list=[labelRow(paths.get(f.id)),item('新建子分类',()=>newCategory(f.id),'folder-plus'),
        item('重命名',async()=>{const name=await promptAsk('重命名文件夹',f.name,'完成');if(name)update(x=>{x.name=name})},'pen'),
        item(f.isPinned?'取消置顶':'置顶分类',()=>update(x=>{x.isPinned=!x.isPinned}),'thumbtack'),
        item('移动分类',()=>picker('移到…',[{text:'顶层',action:()=>update(x=>x.parent=null)},...getDB().folders.filter(x=>x.id!=='root'&&x.id!==f.id).map(x=>({text:paths.get(x.id),action:()=>update(n=>n.parent=x.id)}))]),'folder-tree'),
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
    const under=id=>{for(let cur=f.folderId;cur;cur=parentsById.get(cur))if(cur===id)return true;return false};
    return (!category||under(category))&&(!view.startsWith('folder:')||under(view.slice(7)));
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
        b.append(icon(batchMode?(chosen.has(f.id)?'check-circle':'circle'):'file-lines'),info);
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
        const tx=library.transaction('index','readwrite');tx.objectStore('index').clear();await complete(tx);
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
    if(e.key.toLowerCase()==='f'&&currentState==='read'){e.preventDefault();findInside('');el('find-text').focus()}
});
const findBox=document.createElement('div');
findBox.className='find-box hidden';
findBox.innerHTML='<input type="search" id="find-text" aria-label="文内查找" placeholder="文内查找"><span id="match-count"></span>';
document.body.append(findBox);
let found=[],atHit=0;
function closeFind(){
    findBox.classList.add('hidden');found=[];CSS.highlights?.delete('find-hit');
    readerContent.querySelectorAll('.hit-active').forEach(e=>e.classList.remove('hit-active'));
}
function showHit(step=0){
    const old=found[atHit];old?.node?.classList.remove('hit-active');
    if(found.length)atHit=(atHit+step+found.length)%found.length;
    el('match-count').textContent=(found.length?atHit+1:0)+'/'+found.length;
    const match=found[atHit];if(!match)return;
    if(match.range&&window.Highlight&&CSS.highlights)CSS.highlights.set('find-hit',new Highlight(match.range));
    else match.node.classList.add('hit-active');
    const r=match.range?.getBoundingClientRect()||match.node.getBoundingClientRect();
    setReadScrollTop(vRead,vRead.scrollTop+r.top-vRead.getBoundingClientRect().top-vRead.clientHeight*.36);
}
// NFKC and lowercasing can expand a single visible character (or
// combine several). DOM Range offsets always refer to the original text.
function matchOffsets(text,lower){
    if(text===lower||!/[^\u0000-\u007F]/.test(text))return null;
    if(!Intl.Segmenter)return null;
    const starts=[],ends=[];
    let i=0;
    for(const {segment,index} of new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text)){
        const n=foldText(segment).length;
        for(let j=0;j<n;j++){starts[i]=index;ends[i++]=index+segment.length}
    }
    return i===lower.length?{starts,ends}:null;
}
async function findInside(term){
    closeFind();findBox.classList.remove('hidden');el('find-text').placeholder=sourceSession?'查找当前页':'文内查找';el('find-text').value=term;atHit=0;
    if(!term){showHit();return}
    const needle=foldText(term);
    for(const block of readerContent.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,pre,td,th,.math-display,.katex-display,.source-page')){
        if(block.matches('li')&&block.firstElementChild?.matches('p'))continue;
        const it=document.createTreeWalker(block,NodeFilter.SHOW_TEXT),parts=[];
        let n,s='';
        while((n=it.nextNode())){
            if(n.parentElement.closest('.copy-code-btn,.line-numbers-rows')||block.matches('li')&&n.parentElement.closest('li')!==block)continue;
            parts.push([s.length,n]);s+=n.data;
        }
        let start=0,pos,lower=foldText(s),map;
        while((pos=lower.indexOf(needle,start))!==-1){
            if(map===undefined)map=matchOffsets(s,lower);
            const left=map?map.starts[pos]:pos,right=map?map.ends[pos+needle.length-1]:pos+needle.length;
            const a=parts.findLast(x=>x[0]<=left),b=parts.findLast(x=>x[0]<right);
            if(!a||!b)break;
            const range=new Range();
            range.setStart(a[1],Math.min(a[1].length,left-a[0]));
            range.setEnd(b[1],Math.min(b[1].length,right-b[0]));
            found.push({node:block,range});start=pos+needle.length;
        }
    }
    if(!found.length)for(const m of readerContent.querySelectorAll('[data-equation]'))if(foldText(m.dataset.equation).includes(needle))found.push({node:m});
    if(!found.length&&sourceSession&&packed(readerContent.textContent).includes(needle))found.push({node:readerContent.querySelector('pre')});
    showHit();
}
findBox.append(button('↑',()=>showHit(-1)),button('↓',()=>showHit(1)),button('×',closeFind));
el('find-text').oninput=e=>findInside(e.target.value);
el('find-text').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)showHit(e.shiftKey?-1:1);if(e.key==='Escape')closeFind()};
const findBtn=button('',()=>{findInside('');el('find-text').focus()},'icon-btn hidden');findBtn.append(icon('magnifying-glass'));findBtn.title='文内查找';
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
