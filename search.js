// Same normalization for indexing and visible hits. Preserve raw TeX.
function plainText(text){
    return text.replace(/!\[([^\]\n]*)\]\([^)\n]*\)|\[([^\]\n]*)\]\([^)\n]*\)/g,'$1$2')
        .replace(/(\*\*|__|~~|`+)([^\n]{1,512}?)\1/g,'$2')
        .replace(/(^|[^*])\*([^*\n]+)\*/g,'$1$2')
        .replace(/<\/?(?:b|em|strong|i|u|span|mark|code|br)\b[^>\n]*>/gi,'');
}
const foldText=s=>s.normalize('NFKC').toLowerCase();
const mathAliases={'α':'alpha','β':'beta','γ':'gamma','π':'pi','θ':'theta','λ':'lambda','∑':'sum','∫':'int','∞':'infty','√':'sqrt','≤':'le','≥':'ge','×':'times','→':'to','∂':'partial','Δ':'Delta','σ':'sigma','μ':'mu','≠':'ne'};
function queryTerms(q) {
    const terms=q.trim().match(/"[^"]+"|\S+/gu)||[];
    return terms.map(t=>t.replace(/^"|"$/g,'')).filter(Boolean);
}
function alternatives(term){
    const list=[foldText(term)];
    for(const [sym,word] of Object.entries(mathAliases)){
        if(term.includes(sym))list.push(foldText(term.replaceAll(sym,'\\'+word)));
        if(term.includes('\\'+word))list.push(foldText(term.replaceAll('\\'+word,sym)));
    }
    return list;
}
function looseTitle(title,term) {
    if(term.length<3||term.length>80)return false;
    let i=0;
    for(const c of title)if(term[i]===c)i++;
    if(i===term.length)return true;
    if(Math.abs(title.length-term.length)>1)return false;
    let a=0,b=0,errors=0;
    while(a<title.length && b<term.length){
        if(title[a]===term[b]){a++;b++;continue}
        if(++errors>1)return false;
        if(title.length>=term.length)a++;
        if(title.length<=term.length)b++;
    }
    return errors+title.length-a+term.length-b<=1;
}
const packed=s=>foldText(plainText(s));
async function searchFile(file,group,matchBody,cancelled){
    const header=new Uint8Array(await file.slice(0,8192).arrayBuffer());
    let encoding=header[0]===255&&header[1]===254?'utf-16le':header[0]===254&&header[1]===255?'utf-16be':'utf-8';
    if(encoding==='utf-8')try{new TextDecoder(encoding,{fatal:true}).decode(header,{stream:true})}catch{encoding='gbk'}
    const step=65536;
    for(let p=0;p<file.size;p+=step){
        if(cancelled())return;
        const start=Math.max(p-4096,0);
        const chunk=new TextDecoder(encoding).decode(await file.slice(start,p+step).arrayBuffer());
        const raw=foldText(chunk),plain=packed(chunk);
        if(group.some(w=>matchBody(w,raw)||matchBody(w,plain)))return {start,end:p+step,encoding};
    }
}
if(typeof document==='undefined'){
    let db, newest=0, catalog=new Map(), tree=new Map(), bytes=0, pending=Promise.resolve();
    const request=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
    const get=(n,k)=>request(db.transaction(n).objectStore(n).get(k));
    const limit=24000000;
    // 全是中文、没有大写字母的正文，折叠前后一模一样：共用同一份字符串，别在内存里存两遍
    const foldOnce=s=>{const t=foldText(s);return t===s?s:t};
    // Only use key ranges on full updates. Docs and bodies share a key set.
    // Verify the keys again in the read transaction in case another tab wrote.
    async function indexRange(files){
        const range=IDBKeyRange.bound(files[0].id,files.at(-1).id);
        const tx=db.transaction(['index','body']);
        const saved=await request(tx.objectStore('index').getAll(range,files.length+1));
        const valid=(x,m)=>x?.v===2&&x.id===m.id&&x.rev===m.rev&&typeof x.s==='string'&&x.size===x.s.length;
        const dirty=[];
        let bodies;
        if(!files.every((m,i)=>valid(saved[i],m))){
            const store=tx.objectStore('body');
            const [keys,data]=await Promise.all([request(store.getAllKeys(range,files.length+1)),request(store.getAll(range,files.length+1))]);
            if(keys.length!==files.length||!files.every((m,i)=>m.id===keys[i]))return indexBatch(files);
            bodies=data;
        }
        files.forEach((m,i)=>{
            let s;
            if(valid(saved[i],m))s=saved[i].s;
            else if(typeof bodies[i]==='string'){
                s=plainText(bodies[i]);
                dirty.push({v:2,rev:m.rev,id:m.id,s,size:s.length});
            }
            const item=catalog.get(m.id);
            if(item&&s!=null&&bytes+s.length<=limit){item.text=foldOnce(s);item.display=s;bytes+=s.length}
        });
        if(dirty.length){
            const w=db.transaction('index','readwrite');
            try{for(const row of dirty)w.objectStore('index').put(row,row.id)}
            catch{w.abort();return}
            await new Promise(r=>w.oncomplete=w.onabort=r);
        }
    }
    async function indexBatch(files){
        const tx=db.transaction(['index','body']);
        const dirty=[];
        await Promise.all(files.map(async m=>{
            const saved=await request(tx.objectStore('index').get(m.id));
            let s;
            if(saved?.v===2&&saved?.rev===m.rev&&typeof saved.s==='string'&&saved.size===saved.s.length)s=saved.s;
            else{
                const src=await request(tx.objectStore('body').get(m.id));
                if(src==null)return;
                if(typeof src==='string'){
                    s=plainText(src);
                    dirty.push({v:2,rev:m.rev,id:m.id,s,size:s.length});
                }
            }
            const item=catalog.get(m.id);
            if(item&&s!=null&&bytes+s.length<=limit){item.text=foldOnce(s);item.display=s;bytes+=s.length}
        }));
        if(dirty.length){
            const w=db.transaction('index','readwrite');
            for(const row of dirty)w.objectStore('index').put(row,row.id);
            await new Promise(r=>w.oncomplete=w.onabort=r);
        }
    }
    async function update(ids){
        db ||= await request(indexedDB.open('md-reader-library'));
        const tx=db.transaction('docs').objectStore('docs');
        if(ids?.length>3000)ids=null;
        let docs;
        if(!ids){catalog.clear();bytes=0;docs=await request(tx.getAll())}
        else docs=await Promise.all(ids.map(k=>request(tx.get(k))));
        const needs=[];
        for(let i=0;i<docs.length;i++){
            const m=docs[i],id=m?.id??ids[i],prev=catalog.get(id);
            if(!m){bytes-=prev?.display?.length||0;catalog.delete(id);continue}
            if(prev&&prev.rev===m.rev){prev.meta=m;prev.title=foldText(m.title);continue}
            bytes-=prev?.display?.length||0;
            catalog.set(id,{meta:m,rev:m.rev,title:foldText(m.title)});
            // For a short note the existing preview is the entire normalized body.
            if(m.summaryComplete&&typeof m.summary==='string'&&bytes+m.summary.length<=limit){
                const item=catalog.get(id);item.display=m.summary;item.text=foldOnce(m.summary);bytes+=m.summary.length;
            }else needs.push(m);
        }
        for(let i=0;i<needs.length;){
            let end=i,total=0;
            do{total+=needs[end++].bytes||0}while(end<needs.length&&end-i<800&&total<3e6);
            await (ids||docs.length!==needs.length?indexBatch:indexRange)(needs.slice(i,end));i=end;
        }
        postMessage({indexed:catalog.size});
    }
    async function search({q,serial}){
        if(serial!==newest)return;
        const terms=queryTerms(q), needles=terms.map(alternatives), rows=[];
        let i=0;
        // 内存里放不下的正文（全库超过 2400 万字的部分）从数据库读。一次事务读一批：原来一篇开一次事务，60 MB 的库搜一次 10 秒。
        // 每批读完都看一眼有没有新的搜索词，有就立刻停——原来要等 4096 篇才看一次，接着打字得排队等旧的搜完。
        const cold=[],ready=new Map();
        for(const [id,item] of catalog)if(item.text==null)cold.push(id);
        let next=0;
        const stored=async id=>{
            if(!ready.has(id)){
                while(next<cold.length&&cold[next]!==id)next++;
                const ids=[id];let total=0;next++;
                while(next<cold.length&&ids.length<256&&(total+=catalog.get(cold[next]).meta.bytes||0)<6e6)ids.push(cold[next++]);
                const store=db.transaction('index').objectStore('index');
                const rows=await Promise.all(ids.map(k=>request(store.get(k))));
                ready.clear();ids.forEach((k,n)=>ready.set(k,rows[n]));
            }
            const row=ready.get(id);ready.delete(id);return row;
        };
        for(const [id,item] of catalog){
            if((++i%4096)===0){await new Promise(r=>setTimeout(r));if(serial!==newest)return}
            const m=item.meta,head=item.title;
            const meta=tree.get(m.folderId)+' '+foldText((m.tags||[]).join(' '))+' '+foldText(m.path||'');
            let score=0,hit='',snippet='',section='',s=item.text,offset=0;
            const matchBody=(word,source)=>{
                const pos=source.indexOf(word);
                if(pos<0)return false;
                if(!hit){
                    hit=word;
                    const display=source===item.text?item.display:source;
                    let point=pos;
                    if(display.length!==source.length){
                        let n=0;point=0;
                        while(n<pos&&point<display.length)n+=foldText(display[point++]).length;
                    }
                    snippet=(point>16?'…':'')+display.slice(Math.max(0,point-16),point+word.length+50).replace(/\s+/g,' ');
                    const prior=source.slice(Math.max(0,pos-10000),pos+word.length);
                    section=Array.from(prior.matchAll(/^#{1,6}\s+(.{1,96})/gm)).pop()?.[1]||'';
                    offset=pos;
                }
                return true;
            };
            let source,page;
            for(let j=0;j<needles.length;j++){
                const group=needles[j];
                const title=group.some(w=>head.includes(w));
                const folder=group.some(w=>meta.includes(w));
                let found=s!=null&&group.some(w=>matchBody(w,s));
                if(!title&&!folder&&!found && (s==null||/[\\*_~$`[\]()]/.test(terms[j]))){
                    if(s==null){
                        const data=await stored(id);if(serial!==newest)return;
                        if(data?.v===2&&data?.rev===m.rev&&typeof data.s==='string'&&data.size===data.s.length)s=foldText(data.s);
                        else {source??=await get('body',id);if(serial!==newest)return;if(typeof source==='string')s=packed(source)}
                        found=s!=null&&group.some(w=>matchBody(w,s));
                    }
                    if(!found){
                        source??=await get('body',id);if(serial!==newest)return;
                        if(source instanceof Blob){
                            const at=await searchFile(source,group,matchBody,()=>serial!==newest);
                            if(at){page??=at;found=true}
                        }else if(typeof source==='string')found=group.some(w=>matchBody(w,foldText(source)));
                    }
                }
                if(title)score+=head===group[0]?150:100;
                else if(found)score+=section.includes(group[0])?65:40;
                else if(folder)score+=32;
                else if(looseTitle(head,group[0]))score+=8;
                else {score=-1;break}
            }
            if(score>=0)rows.push({id,score,hit,snippet,section,offset,page});
        }
        if(serial===newest)postMessage({serial,rows});
    }
    onmessage=({data})=>{
        if(data.serial)newest=data.serial;
        pending=pending.then(()=>{
            if(data.serial)return search(data);
            tree=new Map(data.paths.map(([id,path])=>[id,foldText(path)]));
            return update(data.ids);
        }).catch(e=>postMessage({error:e.message,serial:data.serial}));
    };
}
