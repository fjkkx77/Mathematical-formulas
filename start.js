window.libraryReady=(async()=>{
    try{
        if('BroadcastChannel' in window){
            changes=new BroadcastChannel('md-library');changes.onmessage=()=>onExternalDBChange();
        }
        await initLibrary();
    }catch(e){
        console.error('文档库初始化失败',e.message);
        library?.close();library=null;
        // Preserve a read-only view even under a storage quota or blocked upgrade.
        try{
            const legacy=normalizeLibrary(JSON.parse(lsGet(DB_KEY)),true);
            setCache(legacy.files.map(f=>({...describe(f),content:f.content})),legacy.folders,0);
            drawTree();
        }catch{}
        notify('本地文档库不可用。请保留原文件，本次仅临时打开。',9000);
    }
    switchState('home');refreshLibrary();
    if(!window.parserReady)notify('部分排版资源缺失，文档将按源码打开。请联网重新加载。',6000);
    watchUpdates();
    window.libraryLoaded=true;
})();
// 网站更新后，新版先在后台装好。原来要等所有标签页都关掉才会换上，常驻不关的标签页、主屏幕图标可能一直停在旧版。
// 现在首页会出现一行提示，点了才换；正在读、正在编辑时不打扰，也绝不自动刷新。
let swReg;
async function watchUpdates(){
    if(!('serviceWorker' in navigator))return;
    const sw=navigator.serviceWorker;
    let checked=Date.now();
    try{swReg=await sw.register('./sw.js')}catch{}
    if(!swReg)return;
    const follow=w=>w?.addEventListener('statechange',()=>{if(w.state==='installed')offerUpdate()});
    follow(swReg.installing);swReg.addEventListener('updatefound',()=>follow(swReg.installing));
    offerUpdate();
    // 一直开着的页面，切回来时顺便问一次有没有新版，最多一小时一次
    document.addEventListener('visibilitychange',()=>{
        if(document.hidden||Date.now()-checked<3600000)return;
        checked=Date.now();swReg.update().catch(()=>{});
    });
}
function offerUpdate(){
    if(!swReg?.waiting||!navigator.serviceWorker.controller||document.getElementById('update-row'))return;
    const row=document.createElement('button');row.type='button';row.id='update-row';row.className='continue-btn';
    const label=document.createElement('span');label.className='cl';label.append(icon('rotate'),' 有新版本');
    const text=document.createElement('span');text.className='ct';text.textContent='点一下换上，文档不受影响';
    row.append(label,text);
    row.onclick=()=>{
        if(!swReg.waiting)return location.reload();
        navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});
        text.textContent='正在更新…';swReg.waiting.postMessage('update');
    };
    document.getElementById('home-continue').before(row);
}
// 打印时把收起的折叠块展开，印完还原：纸上没法点开
let unfolded=[];
addEventListener('beforeprint',()=>{unfolded=[...document.querySelectorAll('.markdown-body details:not([open])')];unfolded.forEach(d=>d.open=true)});
addEventListener('afterprint',()=>{unfolded.forEach(d=>d.open=false);unfolded=[]});
