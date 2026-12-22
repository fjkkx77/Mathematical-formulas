const assert=require('node:assert/strict')
require('./browser.cjs')(async (p,ctx,url)=>{
 const check=(v,k)=>{console.log(k,v?'OK':'FAIL');if(!v)process.exitCode=1};
 const c=await ctx.browser().newContext({serviceWorkers:'block'})
 try {
 const q=await c.newPage()
 q.on('pageerror',err=>console.log('load',err.message.slice(0,100)))
 const parser=/\/vendor\/marked\//, math=/\/(?:tex-chtml|katex\.min)\.js/
 await q.route(parser,r=>r.abort())
 await q.goto(url)
 check(await q.evaluate(async()=>{await window.libraryReady;if(!window.libraryLoaded)return false;await tempDoc('源码','# 正文');return readerContent.textContent.includes('正文')}),'解析器中断后打开原文')
 await q.unroute(parser)
 await q.route(math,r=>r.abort())
 await q.route(/\/mermaid\//,r=>r.abort())
 await q.reload()
 await q.evaluate(()=>libraryReady)
 check(await q.evaluate(async()=>{await tempDoc('公式','之前 $a+b$ 之后\n\n~~~mermaid\ngraph LR\nA --> B\n~~~');return !readerContent.querySelector('.katex,mjx-container')&&readerContent.textContent.includes('之后')&&readerContent.textContent.includes('a+b')}),'缺少公式与图表仍可阅读')
 await q.unroute(math)
 check(await q.evaluate(async()=>{await tempDoc('重开','之前 $a+b$ 之后');return !!readerContent.querySelector('.katex,mjx-container')}),'公式自动重试')
 await q.evaluate(()=>switchState('home'))
 check(await q.evaluate(()=>!readerContent.childElementCount),'离开释放阅读区')
 await q.evaluate(async()=>{
  await tempDoc('文稿','# 关掉以后\n\n'+'文档\n\n'.repeat(200));await switchState('edit');await switchState('home')
 })
 check(await q.evaluate(()=>editorTextarea.value===''&&!editorPreview.childElementCount),'退出编辑释放文本')
 await q.evaluate(async()=>{
  const files=Array.from({length:252},(_,i)=>new File(['测试'+i],'文件'+i+'.md'))
  const task=importSet(files)
  while(taskBox.classList.contains('hidden'))await new Promise(requestAnimationFrame)
  taskBox.querySelector('button').click();await task
 })
 check(await q.evaluate(async()=>!byId.size&&(await readAll('jobs')).length===1),'暂停导入')
 await q.reload();await q.evaluate(()=>libraryReady)
 check(await q.evaluate(async()=>{await runJob((await readAll('jobs'))[0]);return byId.size===252&&!(await readAll('jobs')).length}),'重新进入后继续导入')
 const big=await q.evaluate(async()=>{
  await processFileObj(new File(['# 文本\n','a'.repeat(13*1048576),'\n\n精准定位大文件尾部\n'],'超大.md'))
  await switchState('home');queryInput.value='精准定位大文件尾部';drawHome()
 })
 await q.waitForFunction(()=>resultRows.length===1&&resultRows[0].hit,null,{timeout:20000})
 await q.locator('.lib-doc').first().click()
 await q.waitForFunction(()=>!!document.querySelector('#source-tools'))
 await q.waitForTimeout(800)
 check(await q.evaluate(()=>readerContent.textContent.includes('精准定位大文件尾部')&&el('match-count').textContent==='1/1'),'跨页搜索定位')
 }finally{await c.close()}
})
