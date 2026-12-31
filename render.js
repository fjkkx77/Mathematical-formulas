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
// 大文档分批排版时目录先列出来（2026-12-31）。原来要等整篇排完才有：2.5 MB、1666 个公式的文档等 6 秒，慢设备几十秒，
// 而长文档一打开最需要的就是目录。标题在切分时已经认出来了（splitForChunkedRender 的 heads），直接用。
// 每挂上一段，就把这一段里的条目跟真正的标题元素对上；点到还没排到的，先记着，排到了跳过去，人自己滑走了就算了。
// 排完后 generateTOC 按正文核对，有出入（比如夹在一段文字中间的 <h2>，切分时认不出）就重做。
let earlyToc=null;
// 标题再多就照旧排完才列：目录条目带 content-visibility，浏览器每画一帧都要逐条看一遍在不在屏幕里，
// 2 万条时每帧多 38 ms，总时长 4.5 → 8.8 秒（2026-12-31 量到）；几百条只有一两毫秒
const EARLY_TOC_MAX=1500;
// 一个顶层块里的 1~4 级标题：本身就是标题的、引用和列表里面的、直接写成 <h1 align="center"> 的（README 里常见）
function collectHeads(t,piece,out){
    if(t.type==='heading'){if(t.depth<=4)out.push({piece,depth:t.depth,md:t.text})}
    else if(t.type==='html'){
        if(!/<h[1-4][\s>]/i.test(t.raw))return;
        for(const m of t.raw.replace(/<!--[\s\S]*?(?:-->|$)/g,'').matchAll(/<h([1-4])(?=[\s>])[^<>]*>((?:(?!<\/?h[1-6])[\s\S]){0,1000})<\/h\1\s*>/gi))
            out.push({piece,depth:+m[1],html:m[2]});
    }
    else if(t.type==='list')for(const x of t.items)for(const y of x.tokens)collectHeads(y,piece,out);
    else if(t.type==='blockquote')for(const x of t.tokens)collectHeads(x,piece,out);
}
function startEarlyToc(heads,lexer){
    let next=0,want=null,marked=false;
    const items=heads.map(({piece,depth,md,html})=>{
        const link=document.createElement('a'),item={link,piece,h:null,level:'H'+depth};
        link.href='#';link.className='toc-link toc-h'+depth;
        link.textContent=(html==null?plainInline(lexer.inlineTokens(md)):decodeEntities(html.replace(/<[^<>]*>/g,''))).trim();
        link.onclick=e=>{
            e.preventDefault();want={item,at:performance.now()+400};
            if(!item.h)renderChunked.flushNow?.();
            go(true);
            if(want)notify('还在排版，排到这一节会自动跳过去',2600);
            if(isMobileWidth())closeTocMobile();
        };
        return item;
    });
    const bind=(item,h)=>{
        item.h=h;item.link.href='#'+h.id;if(item.link.textContent!==h.textContent)item.link.textContent=h.textContent;tocLinks.push({h,link:item.link});
    };
    // 这一节下面还不够一屏时先不跳：滚不到位，标题会停在屏幕中间甚至底下。排完了（final）就有多少跳多少
    const go=(smooth,final)=>{
        const h=want?.item.h;
        if(!h)return;
        if(userScrolledReadSince(want.at)){want=null;return}
        if(!final&&readingTask&&vRead.getBoundingClientRect().bottom+h.getBoundingClientRect().top-vRead.getBoundingClientRect().top>readerContent.getBoundingClientRect().bottom)return;
        want=null;scrollToInPane(h,vRead,smooth);
    };
    measureTocRows();tocSidebar.classList.add('listing');tocContent.replaceChildren(...items.map(x=>x.link));tocLinks=[];hasToc=true;updateTocLayout();
    return earlyToc={
        wants:to=>!!want&&want.item.piece<to,
        mounted(found,to){
            const from=next;
            while(next<items.length&&items[next].piece<to)next++;
            const mine=items.slice(from,next);
            // 一一对得上就按顺序配（标题里有公式时，源码和排好的文字不一样，不能比文字），否则按级别和文字找
            if(mine.length===found.length&&mine.every((x,i)=>x.level===found[i].tagName))mine.forEach((x,i)=>bind(x,found[i]));
            else{
                const same=s=>s.replace(/\s+/g,'');
                let k=0;
                for(const h of found){
                    const at=mine.findIndex((x,i)=>i>=k&&x.level===h.tagName&&same(x.link.textContent)===same(h.textContent));
                    if(at>=0){bind(mine[at],h);k=at+1}
                }
            }
            go(false);
            // 第一段一出来就标出「读到哪一节」。留到排完才标的话，目录栏会在那时滚回这一条，正在翻目录的人被弹回顶上
            if(!marked&&tocLinks.length){marked=true;const y=tocSidebar.scrollTop;updateTocActive();tocSidebar.scrollTop=y}
        },
        // 排完了：每一条都对上、正文里也没有多出来的标题，就不用重做
        matches:headings=>tocLinks.length===headings.length&&items.length===headings.length&&headings.every((h,i)=>tocLinks[i].h===h),
        // 排完了还没跳的：靠近文末、下面一直不够一屏的，和途中没对上的。后一种很少见：
        // 它一定在前后两条对上了的中间，从那里面挑同级、文字开头结尾重合最多的（公式的源码和排好的字不一样，不能要求全等）
        settle(){
            if(!want)return;
            const {item}=want;
            if(!item.h){
                const at=items.indexOf(item),index=x=>tocLinks.findIndex(y=>y.h===x.h),text=item.link.textContent.trim();
                let a=at,b=at,best=-1;
                while(a>=0&&!items[a].h)a--;
                while(b<items.length&&!items[b].h)b++;
                for(const {h} of tocLinks.slice(a<0?0:index(items[a])+1,b<items.length?index(items[b]):undefined)){
                    if(h.tagName!==item.level)continue;
                    const s=h.textContent.trim();let p=0,q=0;
                    while(p<s.length&&s[p]===text[p])p++;
                    while(q<s.length-p&&s.at(-1-q)===text.at(-1-q))q++;
                    if(p+q>best){best=p+q;item.h=h}
                }
            }
            go(false,true);want=null;
        }
    };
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
const mathLoaded=()=>!!window.MathJax?.startup?.promise;
const loadMath=()=>loadModule('vendor/mathjax/es5/tex-chtml.js',mathLoaded);
// 这些命令的效果会带到后面的公式里（宏、编号、引用）。有它们的文档，改一处要整篇公式重排才对得上，不能分段。
const MATH_SHARED=/\\(?:(?:re)?new(?:command|environment|tagform)|providecommand|[egx]?def|let|Declare[A-Za-z]+|require|definecolor|mathtoolsset|usetagform|Newextarrow|label|(?:eq)?ref)(?![A-Za-z])/;
// 大文档分批排版时，公式在页面外面就排好了。那里没有字体环境，MathJax 量不到旁边文字的大小，
// 算出来的比例是 NaN，公式只好按原大小显示：同一个公式，长文档里比短文档里小近两成。
// 量不到时改用正文容器里量到的那一份。结果只跟字体、字号和栏宽有关，量过就记着。
function measureOffscreen(){
    const out=MathJax.startup.output;
    if(out.offscreenReady)return;
    out.offscreenReady=true;
    const measure=out.measureMetrics,known=new Map();
    out.measureMetrics=function(node,family){
        if(node.isConnected)return measure.call(this,node,family);
        const home=currentState==='edit'?editorPreview:readerContent,display=node.style.display==='table';
        const key=[home.id,getComputedStyle(home).fontSize,innerWidth,display].join();
        let m=known.get(key);
        if(!m){
            m=this.getMetricsFor(home,display);
            if(m.containerWidth<1e6)known.set(key,m);   // 容器藏着时量到的不算数
        }
        return {...m};
    };
}
// 公式从页面上拿掉以后，MathJax 的清单里还留着它，清单不清，元素就一直占着内存
// （排进队列里做，不跟正在进行的排版抢同一份清单）
function forgetMath(){
    if(mathSite&&mathLoaded())mathQueue=mathQueue.then(sweepMath).catch(()=>{});
}
function sweepMath(){
    const list=MathJax.startup.document.math,gone=[...list].filter(m=>!m.start.node?.isConnected);
    for(let i=0;i<gone.length;i+=5000)list.remove(...gone.slice(i,i+5000));
}
// 公式排版比解析文字慢几十倍。原文一样的公式排出来也一样，所以编辑预览直接把排好的搬过来用：
// 从被换掉的那几段里拿，或者从刚离开的阅读页里拿（mathSpare）。只有新写的、改过的公式才真的去排。
let mathSpare=null;
const MATH_HOST='.math-inline,.math-display',mathKey=el=>el.className+'\n'+el.dataset.equation;
function poolMath(pool,root){
    for(const el of [root,...root.querySelectorAll(MATH_HOST)])if(el.matches(MATH_HOST)&&el.querySelector('mjx-container')){
        const key=mathKey(el),same=pool.get(key);
        if(same)same.push(el);else pool.set(key,[el]);
    }
}
// \label 登记过的名字 MathJax 一直记着。同一篇再排一次就撞上自己，第二次打开、每次刷新预览都变成红字「multiply defined」
function resetLabels(){
    if(mathSite&&mathLoaded())mathQueue=mathQueue.then(()=>MathJax.texReset?.()).catch(()=>{});
}
function typeset(target,stale){
    if(!mathSite||!target.querySelector('.math-inline,.math-display'))return;
    const typesetting=async()=>{
        if(stale())return;
        if(!await loadMath()){
            notify('公式模块暂不可用，保留源码。重新打开会重试。');return;
        }
        try{
            await MathJax.startup.promise;
            if(stale())return;
            measureOffscreen();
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
function releaseView(target,toEdit=false) {
    renderSeqs.set(target,(renderSeqs.get(target)||0)+1);
    mathSpare=null;
    if(mathSite&&toEdit)poolMath(mathSpare=new Map(),target);
    else if(mathSite){
        window.MathJax?.typesetClear?.([target]);
        forgetMath();   // 阅读页留给预览、预览没用上的那些（进了编辑页马上又退出来）
    }
    clearSurface(target);markSrc="";
    if(target===readerContent)renderChunked.flushNow=null;
    blockLexed=null;   // 最近一次分词的结果，离开这一篇就不留
    if(target===editorPreview){previewState=null;previousPreview='';markBlocksOut=[];markSrc=''}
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
        if(!mathSite&&/[$]|\\[([]/.test(body)&&!katexReady())await loadModule('vendor/katex/dist/katex.min.js',katexReady);
        if(stale())return false;
        const t0=performance.now();
        if(preview&&!(mathSite&&MATH_SHARED.test(body))){
            const parts=splitForChunkedRender(body,true),splitCost=performance.now()-t0;
            if(parts)try{
                previousPreview='';
                if(!await renderPreview(parts,target,stale,splitCost))return false;
                const graphs=[...target.querySelectorAll('.mermaid[data-source]:not([data-processed])')].filter(g=>!g.querySelector('.mermaid-error'));
                if(graphs.length&&!stale())await runMermaid(graphs,stale);
                return !stale();
            }catch(err){
                // 分段这条路出了意外，退回整篇渲染，不能因此看不到预览
                if(stale())return false;
                console.error('分段预览失败，改为整篇渲染',err.message);
            }
        }
        if(preview)previewState=null;
        const patch=mathSite&&preview&&tryParagraphPatch(body,target);
        if(patch){
            previousPreview=body;markSrc='';
            if(patch!==true){await typeset(patch,stale);if(!stale())await linkResources(patch)}
            return !stale();
        }
        if(preview)previousPreview='';
        window.MathJax?.typesetClear?.([target]);resetLabels();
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
        markBlocks=preview;markBlocksOut=[];probeLog=[];
        let html;
        try{html=marked.parse(body)}finally{markBlocks=false}
        target.innerHTML=html;
        if(keepTop!=null)setReadScrollTop(opts.inPlace.pane,keepTop);
        if(preview){tagBlockDetails(target,markBlocksOut,markSrc);previousPreview=body;mathSpare=null;forgetMath()}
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
