// 离线缓存升级：装好第一版 → 站点改一个文件 → 新版在后台装好、首页提示 → 点了才换。
// 查四件事：只重新下载改过的文件；按需下载过的 Mermaid 不丢；没点之前一直是旧版；换完断网也能用。
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http')
const {execFileSync}=require('node:child_process'),{chromium}=require(process.env.MDR_PLAYWRIGHT||'playwright')
const site=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'mdr-update-'))
for(const f of fs.readdirSync(site))if(f==='vendor'||f==='tests'||/\.(js|html|css|svg|png)$/.test(f))fs.cpSync(path.join(site,f),path.join(dir,f),{recursive:true})
let hits=[]
const srv=http.createServer((q,s)=>{
  const name=decodeURIComponent(new URL(q.url,'http://x').pathname),f=path.join(dir,name==='/'?'index.html':name);hits.push(name)
  fs.readFile(f,(e,b)=>{if(e)return s.writeHead(404).end();s.writeHead(200,{'Content-Type':({js:'application/javascript',css:'text/css',html:'text/html; charset=utf-8',svg:'image/svg+xml',png:'image/png',woff2:'font/woff2'})[f.split('.').pop()]||'application/octet-stream','Cache-Control':'max-age=600'});s.end(b)})
})
;(async()=>{
  await new Promise(r=>srv.listen(0,'127.0.0.1',r))
  const b=await chromium.launch()
  try{
    const ctx=await b.newContext(),p=await ctx.newPage(),url='http://127.0.0.1:'+srv.address().port+'/'
    p.on('pageerror',e=>{console.log('ERROR',e.message);process.exitCode=1})
    await p.goto(url);await p.evaluate(()=>libraryReady)
    await p.waitForFunction(()=>navigator.serviceWorker.controller,null,{timeout:30000})
    await p.reload();await p.evaluate(()=>libraryReady)
    await p.locator('#btn-home-sample').click()
    await p.waitForFunction(()=>readerContent.querySelector('.mermaid svg'),null,{timeout:25000})
    const build=await p.evaluate(()=>APP_BUILD)
    assert.equal(await p.locator('#update-row').count(),0,'没有新版时不提示')
    // 站点更新：只改 engine.js 一个文件
    const f=path.join(dir,'engine.js');fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace(build,'测试新版'))
    execFileSync(process.execPath,[path.join(dir,'tests','cache.cjs'),'--write'])
    hits=[]
    await p.evaluate(async()=>{await switchState('home');await swReg.update()})
    await p.waitForSelector('#update-row',{timeout:20000})
    const fetched=hits.filter(x=>x!=='/sw.js')
    assert.deepEqual(fetched,['/engine.js'],'只该重新下载改过的文件，实际 '+fetched)
    assert.equal(await p.evaluate(()=>APP_BUILD),build,'没点之前还是旧版')
    await Promise.all([p.waitForNavigation(),p.locator('#update-row').click()])
    await p.evaluate(()=>libraryReady)
    assert.equal(await p.evaluate(()=>APP_BUILD),'测试新版','点了就换成新版')
    assert.equal(await p.locator('#update-row').count(),0,'换完不再提示')
    await ctx.setOffline(true);await p.reload();await p.evaluate(()=>libraryReady)
    await p.locator('#btn-home-sample').click()
    await p.waitForFunction(()=>readerContent.querySelector('.mermaid svg'),null,{timeout:18000})
    console.log('升级：只下载',fetched.join(),'；断网后图表照常')
  }finally{await b.close();srv.close();fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1})
