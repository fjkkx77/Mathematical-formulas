const assert=require('node:assert/strict')
require('./browser.cjs')(async(p,c,url)=>{
 const site=url.split('/').at(-2)
 const q=s=>p.locator(s)
 const yes=s=>p.locator('.dlg-overlay.show button').getByText(s,{exact:true}).click()
 const check=(v,s)=>{assert.ok(v,s);console.log('OK',s)}
 const db=await p.evaluate(async()=>{
    const f=await createFile('测试','# 原始\n你好');
    const id=f.id;
    await mutateDB(d=>{const x=d.files.find(x=>x.id===id);x.title='更名';x.favorite=true});
    const snapshotBefore=await snapshot();
    return {f,snapshotBefore}
 })
 const id=db.f.id
 check(db.snapshotBefore.files[0].content==='# 原始\n你好'&&db.snapshotBefore.files[0].favorite,'保存和重命名')
 const restore=async(data,mode)=>{
    await q('#file-restore').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
    await p.getByText(mode,{exact:true}).last().click()
    if(mode==='替换全部')await p.locator('.dlg-overlay.show').getByText('替换',{exact:true}).click()
    await p.waitForTimeout(350)
 }
 for(const row of [{...db.f},{id:'x',folderId:'missing',content:'2'},{id:'x'}]){
   await q('#file-restore').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({files:[db.f,row]}))})
   await q('.dlg-overlay.show .dlg-btn').first().click()
   check(await p.evaluate(()=>byId.size===1&&byId.values().next().value.favorite),'异常备份被隔离')
 }
 await p.evaluate(id=>openDoc(id),id)
 await p.evaluate(()=>switchState('edit'))
 await q('#editor-textarea').fill('未完成的草稿')
 await p.waitForTimeout(750)
 check(await p.evaluate(async()=> (await draftsFor(currentFile.id))[0]?.content==='未完成的草稿'),'草稿落库')
 await p.reload();await p.evaluate(()=>libraryReady)
 await restore({files:[{...db.f,content:'备份新版',timestamp:Date.now()+60000}]},'替换全部')
 await p.evaluate(id=>openDoc(id),id)
 await q('.draft-bar button').first().click()
 await q('.dlg-overlay.show').getByText('另存为新文档',{exact:true}).click()
 await p.waitForTimeout(500)
 check(await p.evaluate(async id=>(await readDoc(id)).content==='备份新版'&&currentFile.content==='未完成的草稿',id),'旧草稿只能另存')
 await p.evaluate(()=>switchState('home'))
 await p.evaluate(()=>backupMenu())
 await q('#action-menu').getByText('恢复替换前的文档库').click()
 await q('.dlg-overlay.show').getByText('替换全部').click()
 await q('.dlg-overlay.show').getByText('替换',{exact:true}).click()
 await p.waitForTimeout(400)
 check(await p.evaluate(async id=>byId.size===1&&(await readDoc(id)).content==='# 原始\n你好',id),'替换前快照可恢复')
 const other=await c.newPage();other.on('pageerror',e=>{console.log('ERROR',e.message.slice(0,140));process.exitCode=1})
 const sibling=({md:'math',math:'md','markdown-reader':'Mathematical-formulas','Mathematical-formulas':'markdown-reader'})[site];
 await other.goto(sibling?new URL('../'+sibling+'/',url).href:url);console.log('第二窗口',sibling||'同站')
 await other.evaluate(()=>libraryReady)
 await other.evaluate(async id=>{await openDoc(id);await switchState('edit')},id)
 await p.evaluate(async id=>{await openDoc(id);await switchState('edit')},id)
 await q('#editor-textarea').fill('甲的草稿')
 await p.waitForTimeout(800)
 await other.evaluate(async id=>{editorTextarea.value='乙已保存';await saveEdit()},id)
 check(await p.evaluate(async id=>(await draftsFor(id)).length===1,id),'另一窗口保存不清甲的草稿')
 await q('#bar-edit-save').click()
 await q('.dlg-overlay.show').getByText('取消').click()
 await q('#bar-edit-cancel').click()
 await p.waitForTimeout(300)
 check(await p.evaluate(()=>readerContent.innerText.includes('乙已保存')&&currentState==='read'),'冲突放弃后读取最新正文')
 await other.close()
 await p.evaluate(()=>switchState('home'))
 await p.evaluate(async()=>{
   const paths=['folder/第一章.md','folder/第二章.md','folder/img/p.png']
   const text=['# 开头\n\n![图](./img/p.png)\n\n[关联](第二章.md#第二章)','## 第二章\n\n内容',Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='),c=>c.charCodeAt(0))]
   await importSet(paths.map((path,i)=>Object.defineProperty(new File([text[i]],path.split('/').pop(),{type:i===2?'image/png':'text/plain'}),'webkitRelativePath',{value:path})),true)
   await openDoc(getDB().files.find(f=>f.title==='第一章').id)
 })
 await p.waitForTimeout(250)
 check(await p.evaluate(()=>readerContent.querySelector('img')?.naturalWidth===1),'文件夹相对图片')
 await q('#reader-content a').click()
 await p.waitForTimeout(250)
 check(await p.evaluate(()=>currentFile.title==='第二章'),'关联文档跳转')
 await p.evaluate(async()=>{
   const create=URL.createObjectURL
   URL.createObjectURL=b=>{window.backupBlob=b;return create(b)}
   await exportAll()
   URL.createObjectURL=create
   await switchState('home')
   await mutateDB(db=>{db.files=[]},{},{extra:tx=>tx.objectStore('assets').clear()})
   restoreFromFile(backupBlob)
 })
 await q('.dlg-overlay.show').getByText('合并',{exact:true}).click()
 await p.waitForTimeout(600)
 check(await p.evaluate(async()=>byId.size===3&&(await readAll('assets')).length===1),'带附件备份完整恢复')
 await p.evaluate(async()=>{
   const f=await createFile('大草稿','文'.repeat(1900000))
   await openDoc(f.id);await switchState('edit');editorTextarea.value+='末尾';await saveDraftNow()
 })
 check(await p.evaluate(async()=> (await draftsFor(currentFile.id))[0].content.endsWith('末尾')),'大草稿自动保存')
 await p.evaluate(()=>cancelEdit(true))
 await p.evaluate(async()=>{
    const part=new Blob(['x'.repeat(1024*1024)])
    await processFileObj(new File(['# 开头\n',...Array(128).fill(part),'\n# 最后章节\n终点'],'128.md'))
 })
 await p.waitForFunction(()=>document.querySelector('#source-tools select')?.options.length===3,null,{timeout:30000})
 await q('#source-tools select').first().selectOption({index:2})
 await p.waitForTimeout(200)
 check(await p.evaluate(()=>readerContent.textContent.includes('终点')&&readerContent.textContent.length<66000),'128 MiB 文件扫描和末尾章节')
 await q('#source-tools button').last().click()
 await p.waitForTimeout(250)
 check(await p.evaluate(()=>!sourceSession&&currentState==='home'),'结束流式阅读')
})
