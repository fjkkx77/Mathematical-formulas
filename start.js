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
    if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
    window.libraryLoaded=true;
})();
