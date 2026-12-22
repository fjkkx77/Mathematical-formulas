const assert=require('node:assert/strict')
require('./browser.cjs')(async(p,ctx,url)=>{
 const t=Date.now(),raw=JSON.stringify({folders:[{id:'root',name:'默认文件夹'},{id:'class',name:'专业笔记'}],files:[
   {id:'alpha',title:'原名',content:'已更新的正文',timestamp:t,modified:t,folderId:'root'},
   {id:'beta',title:'已改名',content:'较旧的正文',timestamp:t-200,modified:t+100,folderId:'class',favorite:true}
 ]})
 // Use a clean browser context so the first migration sees the old library.
 const clean=await ctx.browser().newContext({serviceWorkers:'block'})
 try{
  const q=await clean.newPage()
  await q.addInitScript(s=>{if(!localStorage.getItem('md-pro-db'))localStorage.setItem('md-pro-db',s)},raw)
  await q.goto(url);await q.evaluate(()=>libraryReady)
  const initial=await q.evaluate(async()=>[byId.size,(await readDoc('alpha')).content,byId.get('alpha').rev,paths.get('class')])
  assert.deepEqual([initial[0],initial[1],initial[3]],[2,'已更新的正文','专业笔记'])
  const data=JSON.parse(raw)
  Object.assign(data.files[0],{title:'重命名甲',content:'旧正文',timestamp:t-100,modified:t+200,folderId:'class',tags:['备考']})
  Object.assign(data.files[1],{title:'旧名',content:'新正文乙',timestamp:t+20,modified:t+20,folderId:'root',favorite:false})
  await q.locator('#file-restore').setInputFiles({name:'合并.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  await q.locator('.dlg-overlay.show').getByText('合并',{exact:true}).click()
  await q.waitForFunction(()=>byId.get('alpha')?.title==='重命名甲')
  await q.reload();await q.evaluate(()=>libraryReady)
  const r=await q.evaluate(async([raw,rev])=>{
    const a=await readDoc('alpha'),b=await readDoc('beta')
    return {legacy:localStorage.getItem('md-pro-db')===raw,body:a.content==='已更新的正文',revision:a.rev===rev,meta:a.folderId==='class'&&a.tags[0]==='备考',newer:b.content==='新正文乙',keep:b.folderId==='class'&&b.favorite&&b.title==='已改名',history:(await readAll('history')).some(x=>x.id==='beta'&&x.content==='较旧的正文')}
  },[raw,initial[2]])
  console.log(r);assert.ok(Object.values(r).every(Boolean))
 }finally{await clean.close()}
})
