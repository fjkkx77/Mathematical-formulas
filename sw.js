// Isolate the cache by Pages subdirectory. No document, attachment or third-party requests.
const base=new URL('./',self.location.href);
const prefix='reader-shell-'+base.pathname+'-';
const cacheName=prefix+'582196ecfcd0';
const core=[
  "backup.js",
  "database.js",
  "edit.js",
  "engine.js",
  "files.js",
  "home.js",
  "index.html",
  "library.css",
  "outline.js",
  "render.js",
  "search.js",
  "start.js",
  "stream.js",
  "vendor/@fortawesome/fontawesome-free/css/all.min.css",
  "vendor/@fortawesome/fontawesome-free/webfonts/fa-brands-400.woff2",
  "vendor/@fortawesome/fontawesome-free/webfonts/fa-regular-400.woff2",
  "vendor/@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2",
  "vendor/@fortawesome/fontawesome-free/webfonts/fa-v4compatibility.woff2",
  "vendor/@highlightjs/cdn-assets/highlight.min.js",
  "vendor/@highlightjs/cdn-assets/styles/github-dark.min.css",
  "vendor/@highlightjs/cdn-assets/styles/github.min.css",
  "vendor/dompurify/dist/purify.min.js",
  "vendor/github-markdown-css/github-markdown-dark.css",
  "vendor/github-markdown-css/github-markdown-light.css",
  "vendor/marked-alert/dist/index.umd.js",
  "vendor/marked-footnote/dist/index.umd.js",
  "vendor/marked-highlight/lib/index.umd.js",
  "vendor/marked/marked.min.js",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_AMS-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Calligraphic-Bold.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Calligraphic-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Fraktur-Bold.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Fraktur-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Main-Bold.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Main-Italic.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Main-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Math-BoldItalic.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Math-Italic.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Math-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_SansSerif-Bold.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_SansSerif-Italic.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_SansSerif-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Script-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Size1-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Size2-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Size3-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Size4-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Typewriter-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Vector-Bold.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Vector-Regular.woff",
  "vendor/mathjax/es5/output/chtml/fonts/woff-v2/MathJax_Zero.woff",
  "vendor/mathjax/es5/tex-chtml.js",
  "vendor/mathjax/es5/ui/safe.js"
];
const local=path=>new URL(path,base).href;
self.addEventListener('install',e=>e.waitUntil((async()=>{
    const store=await caches.open(cacheName);
    await store.addAll(core.map(path=>new Request(local(path),{cache:'reload'})));
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key);
    await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
    const url=new URL(e.request.url);
    if(e.request.method!=='GET'||url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
    const path=url.pathname.slice(base.pathname.length)||'index.html';
    if(!core.includes(path)&&!path.startsWith('vendor/'))return;
    e.respondWith((async()=>{
        const store=await caches.open(cacheName),key=local(path);
        const hit=await store.match(key);
        if(hit)return hit;
        const response=await fetch(e.request);
        if(response.ok)try{await store.put(key,response.clone())}catch{}
        return response;
    })());
});
