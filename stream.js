// A streamed source viewer for files that would monopolize the DOM.
// Page boundaries are byte offsets. Always start the next page on a
// complete character. Build a sparse heading index off the UI thread.
let sourceSession;
function stopSource(){
    if(sourceSession){sourceSession.worker?.terminate();sourceSession.tools.remove()}
    sourceSession=null;
}
async function sourceViewer(f){
    stopSource();
    const blob=f.content;
    const tools=document.createElement('div');tools.id='source-tools';
    const s=sourceSession={blob,pos:0,seq:0,tools};
    const info=document.createElement('span'),index=document.createElement('select');
    index.setAttribute('aria-label','文件章节');index.add(new Option('章节',''));
    index.onchange=()=>{if(index.value!=='')page(+index.value)};
    const range=document.createElement('input');range.type='range';range.min=0;range.max=blob.size-1;range.value=0;range.setAttribute('aria-label','文件位置');
    range.onchange=()=>page(Math.floor(+range.value/65536)*65536);
    const enc=document.createElement('select');for(const key of ['utf-8','utf-16le','utf-16be','gbk'])enc.add(new Option(key,key));
    enc.setAttribute('aria-label','文件编码');
    const pre=document.createElement('pre');pre.className='source-page';
    const next=button('下页',()=>page(s.end)),prev=button('上页',()=>page(Math.max(0,s.pos-65536),s.pos));
    const cancel=button('关闭',()=>switchState('home'));
    tools.append(info,prev,next,index,enc,cancel,range);
    readerContent.replaceChildren(pre);draftBarSlot.replaceChildren(tools);
    const head=new Uint8Array(await blob.slice(0,8192).arrayBuffer());
    if(sourceSession!==s)return;
    enc.value=readEncoding(head);
    if(enc.value==='utf-8')try{new TextDecoder('utf-8',{fatal:true}).decode(head,{stream:true})}catch{enc.value='gbk'}
    const boundary=async pos=>{
        if(pos<=0||pos>=blob.size)return Math.max(0,Math.min(blob.size,pos));
        if(enc.value.startsWith('utf-16')){
            pos-=pos%2;
            const a=new Uint8Array(await blob.slice(pos,pos+2).arrayBuffer());
            const hi=a[enc.value.endsWith('le')?1:0];
            return hi>=220&&hi<=223?pos-2:pos;
        }
        const bytes=new Uint8Array(await blob.slice(Math.max(0,pos-128),pos+1).arrayBuffer());
        let i=bytes.length-1;
        if(enc.value==='utf-8'){while(i>0&&(bytes[i]&192)===128)i--}
        else{let j=i;while(j>0&&bytes[j-1]>=129)j--;if((i-j)%2)i--}
        return pos-(bytes.length-1-i);
    };
    async function page(start,end){
        const seq=++s.seq,a=await boundary(start),b=end??await boundary(a+65536);
        const raw=new Uint8Array(await blob.slice(a,b).arrayBuffer());
        if(sourceSession!==s||s.seq!==seq)return;
        closeFind();s.pos=a;s.end=b;pre.textContent=new TextDecoder(enc.value,{ignoreBOM:a!==0}).decode(raw);
        range.value=a;prev.disabled=!a;next.disabled=b===blob.size;vRead.scrollTop=0;
        info.textContent='只读源码 · '+sizeText(a)+' – '+sizeText(b)+' / '+sizeText(blob.size);
        if(!f.temporary&&seq>1)lsSet('mdr-source:'+f.id,a);
    }
    s.page=page;
    s.reveal=async hit=>{
        if(enc.value!==hit.encoding){enc.value=hit.encoding;scan()}
        await page(hit.start,await boundary(Math.min(blob.size,hit.end+4)));
    };
    function scan(){
        s.worker?.terminate();index.length=1;
        if(!window.Worker)return;
        const worker=s.worker=new Worker('outline.js');
        worker.onmessage=({data})=>{
            if(sourceSession!==s)return;
            for(const h of data.headings)index.add(new Option(h.text,String(h.pos)));
            index.options[0].text='章节 '+data.percent+'%';
            if(data.percent===100)worker.terminate();
        };
        worker.postMessage({blob,encoding:enc.value});
    }
    enc.onchange=()=>{page(s.pos);scan()};
    const saved=f.temporary?0:Math.max(0,Math.min(+lsGet('mdr-source:'+f.id)||0,blob.size-1));
    await page(0);if(sourceSession!==s)return;
    if(saved>0){
        const resume=button('回到上次位置',()=>{resume.remove();page(saved)});
        tools.insertBefore(resume,range);
    }
    scan();
}
