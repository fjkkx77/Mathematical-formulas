// Isolate the cache by Pages subdirectory. No document, attachment or third-party requests.
const base=new URL('./',self.location.href);
const prefix='reader-shell-'+base.pathname+'-';
const cacheName=prefix+'65328858bf5a';
const core={
 "backup.js": "3072291bfb",
 "database.js": "75fdad2c95",
 "edit.js": "af9c379366",
 "engine.js": "de99d0d978",
 "files.js": "7a041b54d5",
 "home.js": "f7cc10f9e6",
 "index.html": "5698c2d099",
 "library.css": "e06a3882b2",
 "outline.js": "11bb1c6f30",
 "preview.js": "bd63c65f1b",
 "render.js": "0f7074cf5b",
 "search.js": "7d57872870",
 "start.js": "1c836a84f4",
 "stream.js": "3d5b829ff3",
 "vendor/@fortawesome/fontawesome-free/css/all.min.css": "9f71a0d80c",
 "vendor/@fortawesome/fontawesome-free/webfonts/fa-brands-400.woff2": "f64a0a7500",
 "vendor/@fortawesome/fontawesome-free/webfonts/fa-regular-400.woff2": "8d626513b6",
 "vendor/@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2": "b3fbc9f99b",
 "vendor/@fortawesome/fontawesome-free/webfonts/fa-v4compatibility.woff2": "2e65899d2e",
 "vendor/@highlightjs/cdn-assets/highlight.min.js": "a952f5e95b",
 "vendor/@highlightjs/cdn-assets/styles/github-dark.min.css": "5161e1f533",
 "vendor/@highlightjs/cdn-assets/styles/github.min.css": "f8bd8a8444",
 "vendor/dompurify/dist/purify.min.js": "bbfebc8a19",
 "vendor/github-markdown-css/github-markdown-dark.css": "2b97c51332",
 "vendor/github-markdown-css/github-markdown-light.css": "4c8584462d",
 "vendor/marked-alert/dist/index.umd.js": "8be65fa860",
 "vendor/marked-footnote/dist/index.umd.js": "0ca0c89cae",
 "vendor/marked-highlight/lib/index.umd.js": "388da5a38b",
 "vendor/marked/marked.min.js": "65110c83ab",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_AMS-Regular.woff": "f44c877370",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Calligraphic-Bold.woff": "21580753b3",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Calligraphic-Regular.woff": "db21149416",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Fraktur-Bold.woff": "44cfa57f00",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Fraktur-Regular.woff": "cc324509b4",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Main-Bold.woff": "e7fec8cfb1",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Main-Italic.woff": "a5fee30baf",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Main-Regular.woff": "1660eec42f",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Math-BoldItalic.woff": "6c3cf7dc2d",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Math-Italic.woff": "5e6744acd7",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Math-Regular.woff": "5e4c8cc55b",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_SansSerif-Bold.woff": "80524a17d5",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_SansSerif-Italic.woff": "8e6dfae797",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_SansSerif-Regular.woff": "cd0ab67163",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Script-Regular.woff": "586edaa4a5",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Size1-Regular.woff": "97b73a3324",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Size2-Regular.woff": "6553943134",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Size3-Regular.woff": "240852bd00",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Size4-Regular.woff": "d6717e3336",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Typewriter-Regular.woff": "65039ad101",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Vector-Bold.woff": "97356ab3ba",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Vector-Regular.woff": "6162746427",
 "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Zero.woff": "77051ef0aa",
 "vendor/mathjax/es5/tex-chtml.js": "f8e0a503e9",
 "vendor/mathjax/es5/ui/safe.js": "6089b7419b"
};
const lazy='371c17351b';
const local=path=>new URL(path,base).href;
// 缓存里另存一份「每个文件的指纹」。升级时跟上一版比，指纹没变的直接从旧缓存搬过来，
// 只下载真正改了的那几个：原来改一行字，每个人都要把几 MB 的公式字体、解析库重新下一遍。
// lazy 是按需加载的那批（Mermaid、代码语言包）合在一起的指纹：没变就把用过的一起搬过来，
// 不然每次升级之后，断网时图表就画不出来了，得先联网再打开一次。
const listKey=local('__files');
self.addEventListener('install',e=>e.waitUntil((async()=>{
    const store=await caches.open(cacheName),old=[];
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName){
        const cache=await caches.open(key),list=await cache.match(listKey);
        if(list)old.push([cache,await list.json()]);
    }
    await Promise.all(Object.entries(core).map(async([path,hash])=>{
        for(const [cache,list] of old)if(list.core[path]===hash){
            const hit=await cache.match(local(path));
            if(hit)return store.put(local(path),hit);
        }
        const response=await fetch(new Request(local(path),{cache:'reload'}));
        if(!response.ok)throw Error(path+' '+response.status);
        await store.put(local(path),response);
    }));
    for(const [cache,list] of old)if(list.lazy===lazy)for(const request of await cache.keys()){
        const path=request.url.slice(base.href.length);
        if(path.startsWith('vendor/')&&!core[path]&&!await store.match(request))await store.put(request,await cache.match(request));
    }
    await store.put(listKey,new Response(JSON.stringify({core,lazy})));
})()));
// 新版装好后先候着，等人点了「更新」（或者所有页面都关掉）才接手，不会在编辑到一半时换掉正在用的版本
self.addEventListener('message',e=>{if(e.data==='update')self.skipWaiting()});
self.addEventListener('activate',e=>e.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key);
    await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
    const url=new URL(e.request.url);
    if(e.request.method!=='GET'||url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
    const path=url.pathname.slice(base.pathname.length)||'index.html';
    if(!core[path]&&!path.startsWith('vendor/'))return;
    e.respondWith((async()=>{
        const store=await caches.open(cacheName),key=local(path);
        const hit=await store.match(key);
        if(hit)return hit;
        const response=await fetch(e.request);
        if(response.ok)try{await store.put(key,response.clone())}catch{}
        return response;
    })());
});
