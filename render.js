let readingTask;
function beginReading(total){
    const bar=document.createElement('div'),label=document.createElement('span');
    bar.className='task-box';label.textContent='正在排版…';
    bar.append(label,button('取消',()=>switchState('home')));
    const task=readingTask={total,bar,label,done:0};
    task.timer=setTimeout(()=>document.body.append(bar),430);
    return task;
}
function readingProgress(target,n){
    const t=readingTask;
    if(!t||target!==readerContent)return;
    t.done+=n;
    t.label.textContent='排版 '+Math.min(99,Math.floor(100*t.done/t.total))+'%';
}
function endReading(t=readingTask){
    if(!t)return;
    clearTimeout(t.timer);t.bar.remove();
    if(readingTask===t)readingTask=null;
}
const optionalLoads=new Map();
async function loadModule(url,test) {
    if(test())return true;
    if(!optionalLoads.has(url)){
        const promise=new Promise(resolve=>{
            const s=document.createElement('script');
            const done=ok=>{clearTimeout(timer);if(!ok)s.remove();resolve(ok)};
            const timer=setTimeout(()=>done(false),10000);
            s.src=url;s.onload=()=>done(!!test());s.onerror=()=>done(false);document.head.append(s);
        }).finally(()=>optionalLoads.delete(url));
        optionalLoads.set(url,promise);
    }
    return optionalLoads.get(url);
}
const mathSite=!!window.MathJax;
let mathQueue=Promise.resolve();
function typeset(target,stale){
    if(!mathSite||!target.querySelector('.math-inline,.math-display'))return;
    const typesetting=async()=>{
        if(stale())return;
        if(!await loadModule('vendor/mathjax/es5/tex-chtml.js',()=>window.MathJax?.startup?.promise)){
            notify('公式模块暂不可用，保留源码。重新打开会重试。');return;
        }
        try{
            await MathJax.startup.promise;
            if(stale())return;
            MathJax.typesetClear([target]);
            await MathJax.typesetPromise([target]);
        }catch{notify('部分公式排版失败，已保留源码')}
    };
    mathQueue=mathQueue.then(typesetting,typesetting);
    return mathQueue;
}
function stripFrontMatter(text){
    const m=/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(text.slice(0,65536));
    if(!m||m.index!==0||!m[1].trim()||(text.length>65536&&m[0].length===65536&&!m[0].endsWith('\n')))return text;
    let keys=0;
    for(const line of m[1].split(/\r?\n/)){
        if(!line.trim()||/^#(?:\s|$)/.test(line))continue;
        if(/^[^\s:#-][^:#\n]*:(?:[ \t]|$)/u.test(line)){keys++;continue}
        if(keys&&/^(?:[ \t]+|-\s+)/.test(line))continue;
        return text;
    }
    return keys?text.slice(m[0].length):text;
}
function complexDocument(s){
    if(s.length>=MIN_CHUNKED_CHARS)return true;
    let cost=0;
    for(const m of s.matchAll(/\$|\\[([]|[|]|^ *(?:#{1,6} |[-+*>] |\x60{3})/gm)){
        cost+=m[0]==='|'?1:8;
        if(cost>=512)return true;
    }
    return false;
}
function sourceFallback(target,body,why){
    const pre=document.createElement('pre');pre.className='source-page';pre.textContent=body;
    target.replaceChildren(pre);notify(why+'，当前显示原文',5000);
    return true;
}
// Detaching a previous formula-heavy document can itself consume a full
// time slice. Return control before parsing the next one, even when its
// resources are already loaded. A repeated switch invalidates the pending render.
let afterRelease=null;
function clearSurface(target){
    const start=performance.now();
    target.replaceChildren();
    if(performance.now()-start>=SLICE_MS){
        const task=afterRelease=nextPaint();
        task.then(()=>{if(afterRelease===task)afterRelease=null});
    }
}
function releaseView(target) {
    renderSeqs.set(target,(renderSeqs.get(target)||0)+1);
    if(mathSite)window.MathJax?.typesetClear?.([target]);
    clearSurface(target);markSrc="";
    if(target===readerContent)renderChunked.flushNow=null;
    if(target===editorPreview){previousPreview='';markBlocksOut=[];markSrc=''}
}
let previousPreview='';
function tryParagraphPatch(body,target){
    if(!previousPreview||body.length<32000||body.includes('\r')||/\[\^|^\s*\[[^\]]+\]:|<|^ {0,3}(?:\x60{3}|~~~)/m.test(body))return false;
    let i=0,j=0,old=previousPreview;
    while(i<old.length&&old[i]===body[i])i++;
    if(i===body.length&&i===old.length)return true;
    while(j<old.length-i&&j<body.length-i&&old[old.length-1-j]===body[body.length-1-j])j++;
    if(old.includes('<')||/\[\^|^\s*\[[^\]]+\]:|^ {0,3}(?:\x60{3}|~~~)/m.test(old))return false;
    const start=body.lastIndexOf('\n\n',Math.max(0,i-2))+2;
    const end=body.indexOf('\n\n',body.length-j);
    const stop=end<0?body.length:end;
    if(start===1||start>i||stop-start>65536||old.slice(0,start)!==body.slice(0,start))return false;
    const before=old.slice(start,stop+old.length-body.length),after=body.slice(start,stop);
    if(!before&&start===old.length&&/^[\p{L}\p{N}][^\r\n]*$/u.test(after)&&old.endsWith('\n\n')&&target.lastElementChild?.tagName==='P'){
        const box=document.createElement('div');box.innerHTML=marked.parse(after);
        if(box.children.length!==1||box.firstElementChild.tagName!=='P')return false;
        const line=String((old.match(/\n/g)||[]).length),mark=document.createElement('div');
        mark.className='kb-block-mark';mark.dataset.startLine=line;mark.dataset.endLine=line;
        decorateRendered(box,new Set());target.append(mark,box.firstElementChild);return target.lastElementChild;
    }
    if(![before,after].every(s=>/^[\p{L}\p{N}][^\r\n]*\n?$/u.test(s))||before.endsWith('\n')!==after.endsWith('\n'))return false;
    const line=(body.slice(0,start).match(/\n/g)||[]).length;
    const mark=target.querySelector('.kb-block-mark[data-start-line="'+line+'"]');
    if(!mark||mark.dataset.endLine!==String(line)||mark.nextElementSibling?.tagName!=='P')return false;
    const box=document.createElement('div');box.innerHTML=marked.parse(after);
    if(box.children.length!==1||box.firstElementChild.tagName!=='P')return false;
    const p=mark.nextElementSibling;
    window.MathJax?.typesetClear?.([p]);
    decorateRendered(box,new Set());const node=box.firstElementChild;p.replaceWith(node);return node;
}
// Do the full parse offscreen, but retain the unchanged prefix and suffix.
// Replacing thousands of equal elements forces a full layout. MathJax owns
// its typeset nodes so do not reuse those after clearing its registry.
function installUpdate(target,dest){
    if(mathSite&&(target.querySelector('mjx-container')||dest.querySelector('mjx-container'))){
        const fragment=document.createDocumentFragment();
        while(dest.firstChild)fragment.append(dest.firstChild);
        target.replaceChildren(fragment);return;
    }
    // Batch boundaries may leave different numbers of newline text nodes.
    // Align by element, copying intervening text exactly (even inside a line).
    // Keep unchanged subtrees mounted so a small edit avoids a full layout.
    if(target.childElementCount===dest.childElementCount){
        let old=target.firstChild,fresh=dest.firstChild;
        while(old||fresh){
            if(!old){const next=fresh.nextSibling;target.appendChild(fresh);fresh=next;continue}
            if(!fresh){const next=old.nextSibling;old.remove();old=next;continue}
            const left=old.nextSibling,right=fresh.nextSibling;
            if(old.nodeType===1&&fresh.nodeType!==1){
                target.insertBefore(fresh,old);fresh=right;
            }else if(old.nodeType!==1&&fresh.nodeType===1){
                old.remove();old=left;
            }else{
                if(!old.isEqualNode(fresh))old.replaceWith(fresh);
                old=left;fresh=right;
            }
        }
        return;
    }
    let a=target.firstChild,b=dest.firstChild;
    while(a&&b&&a.isEqualNode(b)){a=a.nextSibling;b=b.nextSibling}
    let end=null,stop=null;
    if(a&&b){
        let last=target.lastChild,other=dest.lastChild;
        while(last&&other&&last.isEqualNode(other)){
            end=last;stop=other;
            if(last===a||other===b)break;
            last=last.previousSibling;other=other.previousSibling;
        }
    }
    const fragment=document.createDocumentFragment();
    while(b!==stop){const next=b.nextSibling;fragment.append(b);b=next}
    while(a!==end){const next=a.nextSibling;a.remove();a=next}
    target.insertBefore(fragment,end);
}
async function renderMarkdown(text,target,opts={}){
    const seq=(renderSeqs.get(target)||0)+1;renderSeqs.set(target,seq);
    const stale=()=>renderSeqs.get(target)!==seq;
    const preview=target===editorPreview;
    if(!opts.inPlace&&target===readerContent&&target.childElementCount>1)clearSurface(target);
    if(afterRelease){await afterRelease;if(stale())return false}
    if(!window.parserReady)return sourceFallback(target,text,'解析组件暂不可用');
    const body=stripFrontMatter(text);
    try{
        await ensureCodeLanguagesLoaded(body);
        if(!mathSite&&/[$]|\\[([]/.test(body)&&!window.katex)await loadModule('vendor/katex/dist/katex.min.js',()=>window.katex);
        if(stale())return false;
        const t0=performance.now();
        const patch=preview&&tryParagraphPatch(body,target);
        if(patch){
            previousPreview=body;markSrc='';
            if(patch!==true){await typeset(patch,stale);if(!stale())await linkResources(patch)}
            return !stale();
        }
        if(preview)previousPreview='';
        window.MathJax?.typesetClear?.([target]);
        const keepTop=opts.inPlace?.pane.scrollTop;
        if(!preview&&complexDocument(body)){
            const dest=opts.inPlace?document.createElement('div'):target;
            let done=await tableChunks(body,dest,stale);
            if(done&&opts.restore)setReadScrollTop(opts.restore.pane,opts.restore.top);
            if(done===null)done=await noteChunks(body,dest,stale,opts.restore);
            if(done===null){
                const parts=splitForChunkedRender(body);
                if(parts)done=await renderChunked(parts,dest,stale,opts.restore,!!opts.inPlace);
            }
            if(stale()||done===false)return false;
            if(done){
                if(opts.inPlace){
                    const top=opts.inPlace.pane.scrollTop;
                    installUpdate(target,dest);setReadScrollTop(opts.inPlace.pane,top);
                    const graphs=[...target.querySelectorAll('.mermaid[data-source]')];
                    if(graphs.length)await runMermaid(graphs,stale);
                }
                await linkResources(target);
                return !stale();
            }
        }
        markBlocks=preview;markBlocksOut=[];
        let html;
        try{html=marked.parse(body)}finally{markBlocks=false}
        target.innerHTML=html;
        if(keepTop!=null)setReadScrollTop(opts.inPlace.pane,keepTop);
        if(preview){tagBlockDetails(target,markBlocksOut,markSrc);previousPreview=body}
        markBlocksOut=[];markSrc='';
        decorateRendered(target,new Set());
        if(preview)lastRenderCost=performance.now()-t0;
        const graphs=convertMermaid(target);
        await typeset(target,stale);
        if(stale())return false;
        if(graphs)await runMermaid([...target.querySelectorAll('.mermaid[data-source]')],stale);
        if(!stale())await linkResources(target);
        if(opts.restore&&!stale())setReadScrollTop(opts.restore.pane,opts.restore.top);
        return !stale();
    }catch(err){
        if(stale())return false;
        previousPreview='';console.error('渲染失败',err.message);
        return sourceFallback(target,text,'排版失败');
    }
}
// Split simple pipe tables at complete rows and reuse one header. Ambiguous
// tables stay with the normal parser to retain the document's global context.
async function tableChunks(body,target,stale){
    if(!body.includes('|')||body.length<4096||/\[\^|<|\$\$|^ *\[[^\]]+\]:/m.test(body))return null;
    const lines=body.trimEnd().split(/\r?\n/);
    const first=lines.findIndex((s,i)=>s.trimStart().startsWith('|')&&/^\s*\|?[\s|:-]*-[\s|:-]*\|?\s*$/.test(lines[i+1]||''));
    if(first<0||first>0&&lines[first-1].trim()||lines.slice(0,first).some(s=>/^\s*(?:\x60|~)/.test(s)))return null;
    let last=first+2;
    while(last<lines.length&&lines[last].trimStart().startsWith('|'))last++;
    if(last-first<300||last<lines.length&&lines[last].trim())return null;
    const head=lines.slice(first,first+2).join('\n')+'\n';
    let dest,template,used=new Set(),batch=64,accum=document.createDocumentFragment(),mounted=0;
    // Only plain rows with the same column count can use the sanitized
    // template. Always insert literal text. Let marked handle any syntax.
    function plainRows(from,to){
        if(!template)return false;
        const values=[];
        for(let i=from;i<to;i++){
            if(!/^ {0,3}\|[\p{L}\p{N} ,，。.%|+-]+\|\s*$/u.test(lines[i])||/www/i.test(lines[i]))return false;
            const cells=lines[i].trim().slice(1,-1).split('|');
            if(cells.length!==template.cells.length)return false;
            values.push(cells);
        }
        for(const cells of values){
            const row=template.cloneNode(true);
            for(let j=0;j<cells.length;j++)row.cells[j].textContent=cells[j].trim();
            accum.append(row,'\n');
        }
        return true;
    }
    const flush=()=>{dest.append(accum);mounted=dest.rows.length};
    for(let i=first+2;i<last;){
        const t=performance.now(),n=Math.min(last,i+batch),box=document.createElement('div');
        if(!plainRows(i,n)){
            box.innerHTML=marked.parse(head+lines.slice(i,n).join('\n')+'\n');
            const rows=box.querySelector('tbody');
            if(!rows||rows.rows.length!==n-i)return null;
            if(!dest){
                if(target===readerContent)renderChunked.firstAt=performance.now();
                target.innerHTML=marked.parse(lines.slice(0,first).join('\n'));
                decorateRendered(target,used);dest=rows;
                template=rows.rows[0].cloneNode(true);
                for(const cell of template.cells)cell.replaceChildren();
                target.append(...box.childNodes);await typeset(target,stale);
            }else{
                await typeset(rows,stale);if(stale())return false;
                while(rows.firstChild)accum.append(rows.firstChild);
            }
        }
        if(i-first>Math.max(1024,mounted*8)||target===readerContent&&vRead.scrollHeight-vRead.scrollTop<vRead.clientHeight*1.5)flush();
        if(stale())return false;
        readingProgress(target,lines.slice(i,n).join('\n').length);
        i=n;batch=Math.max(128,Math.min(768,Math.round(batch*32/Math.max(1,performance.now()-t))));
        await yieldToBrowser();if(stale())return false;
    }
    flush();
    if(last<lines.length){
        const box=document.createElement('div');box.innerHTML=marked.parse(lines.slice(last).join('\n'));decorateRendered(box,used);
        await typeset(box,stale);if(stale())return false;target.append(...box.childNodes);
    }
    if(convertMermaid(target))await runMermaid([...target.querySelectorAll('.mermaid[data-source]')],stale);
    return !stale();
}

// Render a trailing group of footnotes once. Use real plugin output for labels,
// backlinks and numbering. Refuse ambiguous contexts and use the complete parser.
async function noteChunks(body,target,stale,restore){
    const pos=body.search(/^\[\^[^\]\n]+\]:/m);
    if(pos<=0||!body.slice(0,pos).endsWith('\n\n')||/[\x60<\\]|^ {4}|^ {0,3}(?:[-*+>~]|\d+\.)\s/m.test(body))return null;
    const notes=body.slice(pos),text=body.slice(0,pos);
    if(!notes.split('\n').every(s=>!s.trim()||/^\[\^[\w\u4e00-\u9fff-]+\]:[ \t]+.+/.test(s)))return null;
    const refs=[...text.matchAll(/\[\^[\w\u4e00-\u9fff-]+\]/g)].map(x=>x[0]);
    if(!refs.length||refs.length>200||text.replace(/\[\^[\w\u4e00-\u9fff-]+\]/g,'').includes('['))return null;
    const box=document.createElement('div');
    box.innerHTML=marked.parse(refs.join(' ')+'\n\n'+notes);
    const sup=[...box.querySelectorAll('p:first-child > sup')],end=box.querySelector('section.footnotes');
    if(sup.length!==refs.length||!end)return null;
    let i=0;
    const prepared=text.replace(/\[\^[\w\u4e00-\u9fff-]+\]/g,()=>sup[i++].outerHTML);
    const parts=splitForChunkedRender(prepared);if(!parts)return null;
    if(!await renderChunked(parts,target,stale,restore))return false;
    decorateRendered(end,new Set());target.append(end);
    await typeset(end,stale);
    return !stale();
}
