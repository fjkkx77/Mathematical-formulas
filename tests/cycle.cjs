const assert=require('node:assert/strict')
require('./browser.cjs')(async (p,c)=>{
 const session=await c.newCDPSession(p)
 const sample=async()=>{await session.send('HeapProfiler.collectGarbage');const usage=await session.send('Runtime.getHeapUsage');return {heapMiB:+(usage.usedSize/1048576).toFixed(2),...await session.send('Memory.getDOMCounters')}}
 const doc=await p.evaluate(async()=>{const f=await createFile('回收测试',('# 标题\n\n测试内容 $x^2$\n\n').repeat(36));return f.id})
 const stats=[]
 for(let cycle=0;cycle<4;cycle++){
   await p.evaluate(async id=>{
     for(let i=0;i<10;i++){
       await openDoc(id)
       if(readerContent.querySelectorAll('.katex,mjx-container').length!==36)throw Error('公式缺失')
       if(i%2===0){await switchState('edit');await cancelEdit(true)}
       await switchState('home')
       if(readerContent.childElementCount||editorTextarea.value||editorPreview.childElementCount||attachments.size||currentFile)throw Error('未释放文档')
     }
   },doc)
   await p.waitForTimeout(400);stats.push(await sample())
 }
 console.log(stats)
 assert.ok(stats.at(-1).nodes<stats[0].nodes*2+200)
 const patch=await p.evaluate(async()=>{
   const src='这是持续编辑的一段中文。'.repeat(50)+'\n\n',body=src.repeat(100)+'最后一段。'
   await renderMarkdown(body,editorPreview);const first=editorPreview.querySelector('p')
   await renderMarkdown(body+'增加几个字',editorPreview)
   return [editorPreview.querySelector('p')===first,editorPreview.lastElementChild?.textContent==='最后一段。增加几个字'&&[...editorPreview.querySelectorAll('p')].map(p=>p.textContent).join('\n\n')===body+'增加几个字',editorPreview.querySelectorAll('p').length]
 })
 console.log('局部更新',patch);assert.deepEqual(patch,[true,true,101])
 const cancelled=await p.evaluate(async()=>{
    const run=tempDoc('公式测试','内容 $a+b$\n\n'.repeat(5000))
    for(let i=0;i<180&&!readingTask?.bar.isConnected;i++)await new Promise(requestAnimationFrame)
    readingTask?.bar.querySelector('button').click();await run
    return currentState==='home'&&!readerContent.childElementCount&&!readingTask
 })
 assert.ok(cancelled);console.log('中止排版 OK')
})
