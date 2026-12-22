const {chromium,webkit}=require(process.env.MDR_PLAYWRIGHT||'playwright')
const fs=require('node:fs'),path=require('node:path'),http=require('node:http')
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'))
const srv=http.createServer((req,res)=>{
 let name;try{name=decodeURIComponent(new URL(req.url,'http://localhost').pathname)}catch{return res.writeHead(400).end()}
 if(name.includes('\0')||name.split('/').some(s=>s.startsWith('.')))return res.writeHead(403).end()
 const f=path.resolve(root,'.'+name+(name.endsWith('/')?'index.html':''))
 if(!f.startsWith(root+path.sep))return res.writeHead(403).end()
 fs.readFile(f,(e,b)=>{if(e)return res.writeHead(404).end()
 res.writeHead(200,{'Content-Type':({js:'application/javascript',css:'text/css',html:'text/html; charset=utf-8',woff2:'font/woff2'})[f.split('.').pop()]||'application/octet-stream'});res.end(b)})
})
async function run(test){
 await new Promise(r=>srv.listen(0,'127.0.0.1',r))
 const type=process.env.WK?webkit:chromium
 const b=await type.launch({executablePath:process.env.WK||undefined,proxy:process.env.HTTPS_PROXY?{server:process.env.HTTPS_PROXY,bypass:'localhost,127.0.0.1'}:undefined})
 try{for(const site of process.argv.slice(3).length?process.argv.slice(3):['']){
 const ctx=await b.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
 const url='http://127.0.0.1:'+srv.address().port+'/'+(site?site+'/':'')
 const p=await ctx.newPage()
 p.setDefaultTimeout(6000);p.on('pageerror',e=>{console.log('ERROR',e.message.slice(0,220));process.exitCode=1})
 p.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),r.url().slice(0,120))})
 await p.goto(url,{timeout:60000})
 await p.evaluate(()=>window.libraryReady)
 console.log(site,url)
 await test(p,ctx,url)
 await ctx.close()
 }}finally{await b.close()}
}
module.exports=test=>run(test).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>srv.close())
if(require.main===module)module.exports(async p=>{
 const results=await p.evaluate(async()=>{
 const r={}
 const src='---\n\n# 第一章\n\n重要内容\n\n---\n\n# 第二章'
 for(const target of [readerContent,editorPreview]){
 await renderMarkdown(src,target); r[target.id]=target.textContent.includes('重要内容')
 }
 await renderMarkdown('[link [foo [bar]]](/uri)',readerContent)
 r.nested=!!readerContent.querySelector('a')
 const f=new File(['# 测试\r\n梯度**下降**法\r\n'],'样本.md')
 await processFileObj(f)
 await switchState('edit')
 r.clean=!hasUnsavedEdit()
 await switchState('home')
 document.querySelector('#btn-hamburger').click()
 searchInput.value='梯度下降法';searchInput.dispatchEvent(new Event('input'))
 await new Promise(r=>setTimeout(r,450))
 r.search=!!historyList.querySelector('.history-item')
 closeDrawer()
 await processFileObj(new File(['# 大文件\n\n'+'a'.repeat(6*1024*1024)],'大文件.md'))
 r.large=currentState==='read' && (currentFile.content.length>6000000 || currentFile.content.size>6000000 && !!sourceSession && readerContent.textContent.startsWith('# 大文件'))
 if(window.libraryLoaded&&currentFile.content instanceof Blob){
    await sourceSession.page(currentFile.content.size-1024)
    r.large=r.large&&readerContent.textContent==='a'.repeat(1024)
 }
 return r
 })
 console.log(results)
 if(Object.values(results).some(x=>!x))process.exitCode=1
})
