const assert=require('node:assert/strict')
require('./browser.cjs')(async(p,c,url)=>{
 await p.addInitScript(()=>Object.defineProperty(window,'Worker',{value:undefined}))
 await p.reload()
 await p.evaluate(async()=>{
   await libraryReady
   await processFileObj(new File(['# 标题\n\n','a'.repeat(2*1048576),'\n\n最后模拟命中内容\n'],'分页.md'))
   await switchState('home')
   queryInput.value='模拟命中';drawHome()
 })
 await p.waitForFunction(()=>el('total').textContent.endsWith('篇'))
 const info=await p.evaluate(()=>[!!worker,byId.size,resultRows.length,!!resultRows[0]?.page])
 console.log('后台检索不可用时搜索末页',info)
 assert.deepEqual(info,[false,1,1,true])
 await p.locator('.lib-doc').first().click()
 await p.waitForFunction(()=>el('match-count').textContent==='1/1')
 assert.ok(await p.evaluate(()=>readerContent.textContent.includes('最后模拟命中内容')))
 console.log('打开并高亮末页通过')
})
