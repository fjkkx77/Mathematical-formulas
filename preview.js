// ================= 编辑预览：只重新排版改到的那几段 =================
// 原来改一个字，整篇重新解析、净化、换掉整棵元素树：1 MB 的文档每停顿一次卡 4.6 秒，Mermaid 图每次都闪一下重画。
// 做法跟阅读页的分块渲染同一个原理（见 engine.js）：全文切成一段段可以各自解析的片，每段的显示结果只取决于
// 这一段的原文和用到的链接定义。所以改动之后比一下新旧原文，开头结尾没变的段原样留在页面上，只排中间变了的。
//   · 一段 = 一个隐形的注释节点 + 它后面的元素，到下一个注释为止。注释不影响样式选择器，也不影响「下一个元素」的查找；
//   · 能不能在某处切开，仍由浏览器自己的解析器核对（BATCH_PROBE），不干净就跟后面的段合并重排，直到干净；
//   · 每段照样走完整的 marked.parse，DOMPurify 照常净化；
//   · 结果跟整篇一次渲染逐字相同——tests/preview.cjs 用随机文档加随机修改逐次核对。
//   · 数学站的公式在页面外排好再换上去，不会先露出源码再跳成公式。
// 有脚注（编号全文统一）、切不开的短文，以及公式里有宏定义或编号引用的（见 MATH_SHARED），仍走原来的整篇渲染。
let previewState=null;
const PREVIEW_BATCH_CHARS=8192;
const sameDefs=(a,b)=>a.size===b.size&&[...a].every(([k,v])=>b.get(k)===v);
const newlinesIn=s=>{let n=0;for(let i=s.indexOf('\n');i!==-1;i=s.indexOf('\n',i+1))n++;return n};
function dropSegment(seg){
    let n=seg.start;
    do{const next=n.nextSibling;n.remove();n=next}while(n&&!n.previewSegment);
}
// 前面多了、少了几行：后面留着没动的段，行号标记一起平移（光标定位靠它）
function moveLines(seg,line){
    const by=line-seg.line;seg.line=line;
    if(!by)return;
    const shift=e=>{
        e.dataset.startLine=+e.dataset.startLine+by;
        if(e.dataset.endLine!==undefined)e.dataset.endLine=+e.dataset.endLine+by;
    };
    for(let n=seg.start.nextSibling;n&&!n.previewSegment;n=n.nextSibling)if(n.nodeType===1){
        if(n.dataset.startLine!==undefined)shift(n);
        else n.querySelectorAll('[data-start-line]').forEach(shift);
    }
}
async function renderPreview({pieces,defs,glue},target,stale,splitCost=0){
    const src=pieces.join('');
    // 每个切口的位置 → 它是第几片的开头
    const cuts=new Map();
    let total=0;pieces.forEach((p,k)=>{cuts.set(total,k);total+=p.length});cuts.set(total,pieces.length);
    let state=previewState;
    if(!state||!sameDefs(state.defs,defs)||state.segs.some(s=>s&&s.start.parentNode!==target)){
        target.replaceChildren();
        state=previewState={segs:[],heads:false};
    }
    state.defs=defs;
    // segs 里的 null 表示这里还缺一截：上一次排到一半就被新的修改打断了，已经排好的照样能用
    const segs=state.segs,headsReady=state.heads;
    let left=0,pos=0;
    for(;left<segs.length;left++){
        const s=segs[left],end=s&&pos+s.text.length;
        if(!s||s.last||!cuts.has(end)||glue.has(cuts.get(pos))!==s.glued||glue.has(cuts.get(end))!==s.open||!src.startsWith(s.text,pos))break;
        pos=end;
    }
    let right=segs.length,end=total;
    while(right>left){
        const s=segs[right-1],at=s&&end-s.text.length;
        if(!s||at<pos||!cuts.has(at)||(at===0)!==s.first||glue.has(cuts.get(at))!==s.glued||glue.has(cuts.get(end))!==s.open||!src.startsWith(s.text,at))break;
        end=at;right--;
    }
    const kept=segs.slice(0,left);
    let doomed=segs.slice(left,right).filter(Boolean),after=segs.slice(right),fresh=[];
    const gone=[];
    // 换掉的段里排好的公式，留给新段用（见 render.js 的 poolMath）
    const pool=new Map();let moved=[];
    const poolSegment=seg=>{
        if(mathSite)for(let n=seg.start.nextSibling;n&&!n.previewSegment;n=n.nextSibling)if(n.nodeType===1)poolMath(pool,n);
    };
    doomed.forEach(poolSegment);
    const update=left+after.length>0;
    let line=newlinesIn(src.slice(0,pos)),slice=performance.now(),worked=splitCost,slowest=0;
    // 排好的段先攒在页面外，攒够已挂内容的一半再挂：每挂一次浏览器就要重排一遍已有内容（同 renderChunked）
    let waiting=document.createDocumentFragment(),held=0,mounted=0,ready=[];
    let msPerChar=state.msPerChar||BATCH_MS/4096;
    const mount=()=>{
        for(const [el,old] of moved)el.replaceChildren(...old.childNodes);
        moved=[];
        for(const s of doomed){gone.push(s);dropSegment(s)}
        doomed=[];state.heads=false;
        target.insertBefore(waiting,after[0]?.start||null);
        fresh.push(...ready);ready=[];mounted+=held;held=0;
        state.segs=[...kept,...fresh,...(pos<end?[null]:[]),...after];
    };
    if(pos>=end)mount();
    while(pos<end){
        const t0=performance.now(),first=pos===0,i=cuts.get(pos);let loading=0;
        const want=Math.max(1,BATCH_MS/msPerChar,Math.min(PREVIEW_BATCH_CHARS,MAX_BATCH_MS/msPerChar));
        // 图表自成一段：改旁边的字时图留在页面上，不重画、不闪
        const chart=k=>/^[ \t]*(?:`{3,}|~{3,})[ \t]*mermaid\b/i.test(pieces[k]);
        let k=i,text=pieces[k++];
        if(!chart(i))while(cuts.get(end)>k&&!chart(k)&&text.length+pieces[k].length<=want)text+=pieces[k++];
        let box,tried=false;
        for(;;){
            const last=pos+text.length===total;
            const head=(first?'':BATCH_SENTINEL)+defsHeadFor(text,defs);
            const body=first?text:text.replace(/^(?:[ \t]*\n)+/,'');
            const md=head+body+(last?'':BATCH_PROBE);
            box=document.createElement('div');
            markBlocks=true;markBlocksOut=[];probeLog=[];
            markFrom=head.length;markTo=head.length+body.length;
            markShift=line+newlinesIn(text.slice(0,text.length-body.length))-newlinesIn(head);
            let blocks,marked_src;
            try{box.innerHTML=marked.parse(md)}
            finally{blocks=markBlocksOut;marked_src=markSrc;markBlocks=false;markBlocksOut=[];markSrc='';markFrom=0;markTo=Infinity}
            if(!first)dropBatchSentinel(box);
            const clean=last||takeBatchProbe(box);
            if(clean){tagBlockDetails(box,blocks,marked_src,markShift);markShift=0;break}
            markShift=0;
            // 切口落在没闭合的标签里：先试近处的结束标签，不行就翻倍，跟阅读页一样。
            // 中间这截用完了还不干净，说明改动影响到了后面留着的段，把它们也拿来重排。
            let goal=pos+text.length*2;
            if(!tried){
                tried=true;
                for(let j=k,at=pos+text.length;j<Math.min(k+12,pieces.length);j++){
                    at+=pieces[j].length;
                    if(/<\/[a-z][\w:-]*>[ \r\n\t]*$/i.test(pieces[j])){goal=at;break}
                }
            }
            while(k<pieces.length&&pos+text.length<goal)text+=pieces[k++];
            while(pos+text.length>end&&after.length&&after[0]){
                const s=after.shift();end+=s.text.length;doomed.push(s);poolSegment(s);
            }
            if(performance.now()-slice>=SLICE_MS){
                worked+=performance.now()-slice;await yieldToBrowser();if(stale())return false;slice=performance.now();
            }
        }
        // 半路吃掉了留着的段、但只用到它的一部分：剩下的部分接着排（pos<end 的循环会处理）
        decorateRendered(box,new Set());convertMermaid(box);linkResources(box);
        let todo=0;
        if(mathSite)for(const el of box.querySelectorAll(MATH_HOST)){
            const key=mathKey(el),old=pool.get(key)?.pop()||mathSpare?.get(key)?.pop();
            if(old){el.textContent='';moved.push([el,old])}else todo++;
        }
        if(todo){
            // 第一次用要先下载公式模块，那段时间不算进这一段的用时
            const w=performance.now();if(!mathLoaded())await loadMath();loading+=performance.now()-w;
            await typeset(box,stale);if(stale())return false;
        }
        const seg={text,line,first,last:pos+text.length===total,glued:glue.has(i),open:glue.has(k),start:document.createComment(''),
            heads:[...box.querySelectorAll('h1,h2,h3,h4,h5,h6')]};
        seg.start.previewSegment=true;
        if(seg.glued)box.firstElementChild?.nextElementSibling?.classList.add('para-cont');
        if(seg.open)box.lastElementChild?.classList.add('para-open');
        waiting.append(seg.start,...box.childNodes);
        line+=newlinesIn(text);pos+=text.length;held+=text.length;ready.push(seg);
        slowest=Math.max(slowest,performance.now()-t0-loading);
        if(pos>=end||held>=Math.min(mounted/2,MAX_FLUSH_CHARS))mount();
        msPerChar=state.msPerChar=.7*msPerChar+.3*(performance.now()-t0-loading)/text.length;
        if(pos<end&&performance.now()-slice>=SLICE_MS){
            worked+=performance.now()-slice;await yieldToBrowser();if(stale())return false;slice=performance.now();
        }
    }
    for(const s of after){moveLines(s,line);line+=newlinesIn(s.text)}
    // 标题锚点全文不重名。换掉的和新排的标题文字一样，就把原来的锚点搬过来；不一样才全文重新编一遍
    const was=gone.flatMap(s=>s.heads),now=fresh.flatMap(s=>s.heads);
    if(!headsReady||was.length!==now.length||was.some((h,i)=>h.textContent!==now[i].textContent)){
        const used=new Set();
        for(const s of state.segs)for(const h of s.heads){const id=slugify(h.textContent,used);if(h.id!==id)h.id=id}
    }else now.forEach((h,i)=>{h.id=was[i].id});
    state.heads=true;
    mathSpare=null;forgetMath();
    // 决定下次停顿多久再更新。整篇第一次排版花的时间不算数：之后改一个字只重排一小段
    lastRenderCost=update?worked+performance.now()-slice:splitCost+slowest;
    return !stale();
}
