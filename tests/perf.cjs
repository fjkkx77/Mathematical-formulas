const assert=require('node:assert/strict')
require('./browser.cjs')(async p=>{
 p.setDefaultTimeout(150000)
 for(const size of [10000,100000]){
   const start=Date.now()
   await p.evaluate(async size=>{
     window.indexedCount=-1
     await mutateDB(db=>{
       if(db.files.length===0)for(let i=1;i<=50;i++)db.folders.push({name:'分类'+i,id:'group'+i,isOpen:false})
       const t=Date.now()
       for(let i=db.files.length;i<size;i++)db.files.push({title:'测试笔记'+i,id:'f'+i,folderId:'group'+(1+i%50),timestamp:t-i,content:'# 第'+i+'章\n\n统一检索内容，梯度**下降**法、贝叶斯条件概率，特征'+i+'。'})
     })
   },size)
   const dur=Date.now()-start
   await p.waitForFunction(n=>window.indexedCount===n,size)
   console.log({size,dur,ready:Date.now()-start})
   for(let j=0;j<3;j++)for(const q of ['特征'+(size-1)+'。','统一检索内容']){
      const data=await p.evaluate(async q=>{
         const t=performance.now()
         queryInput.value=q;el('total').textContent='';queryInput.dispatchEvent(new Event('input'))
         while(!el('total').textContent.endsWith('篇'))await new Promise(requestAnimationFrame)
         return [q,Math.round(performance.now()-t),resultRows.length,document.querySelectorAll('.lib-row').length]
      },q)
      console.log(...data)
      assert.equal(data[2],q.startsWith('特征')?1:size)
      assert.ok(data[3]<40)
   }
 }
})
