const assert=require('node:assert/strict');
require('./browser.cjs')(async(p,c,url)=>{
 const q=s=>p.locator(s), check=(v,s)=>{assert.ok(v,s);console.log('OK',s)};
 const data=await p.evaluate(async()=>{
    await mutateDB(d=>{
        d.files.push({id:'1',title:'旧名猫咪',content:'内容一',folderId:'root',timestamp:1})
        d.files.push({id:'2',title:'书二',content:'只查第二篇',folderId:'root',timestamp:2})
    });
    return (await snapshot()).files.length
 })
 assert.equal(data,2);
 await p.waitForFunction(()=>window.indexedCount===2)
 const search=async(word,count)=>{
    await q('#global-query').fill(word);
    await p.waitForFunction(([query,count])=>queryInput.value===query&&resultRows.length===count&&el('total').textContent.endsWith(count+' 篇'),[word,count])
 }
 await search('旧名猫咪',1)
 await p.evaluate(()=>mutateDB(db=>db.files.find(d=>d.id==='1').title='修订听力材料').then(Boolean))
 await p.waitForFunction(()=>resultRows.length===0&&el('total').textContent==='0 篇')
 await search('修订听力材料',1)
 check(await q('.lib-doc strong').first().textContent()==='修订听力材料','改名后能立即查到新标题，旧标题不再命中')
 await q('#batch').click()
 await q('.lib-doc').first().click()
 check(await p.evaluate(()=>chosen.has('1')),'选择指定文档')
 await search('只查第二篇',1)
 await p.waitForFunction(()=>resultRows[0]?.id==='2')
 check(await p.evaluate(()=>!chosen.size),'切换检索不会带入隐藏的选择')
 await q('#select-all').click()
 await q('#bulk-trash').click()
 await q('.dlg-overlay.show').getByText('删除',{exact:true}).click()
 await p.waitForFunction(()=>byId.size===1)
 check(await p.evaluate(async()=>byId.has('1')&&!byId.has('2')&&(await readAll('trash'))[0].content==='只查第二篇'),'批量删除仅移除可见选项且可恢复')
 await p.evaluate(()=>recovery('trash'))
 await q('#action-menu button.action-item').filter({hasText:'书二'}).first().click()
 await q('.dlg-overlay.show').getByText('恢复为独立文档').click()
 await p.waitForFunction(()=>byId.size===2&&currentState==='read')
 check(await p.evaluate(async()=>currentFile.content==='只查第二篇'&&!(await readAll('trash')).length),'回收站恢复后正文完整')
 await p.evaluate(async()=>{await switchState('edit');editorTextarea.value='新正文';await saveEdit()})
 check(await p.evaluate(async()=>currentFile.content==='新正文'&&(await readAll('history'))[0].content==='只查第二篇'),'实际保存后保留原版')
 await p.evaluate(async()=>{await switchState('edit');const set=IDBObjectStore.prototype.put;try{
    IDBObjectStore.prototype.put=function(...args){if(this.name==='drafts')throw new DOMException('full','QuotaExceededError');return set.apply(this,args)}
    editorTextarea.value='待保存';await saveDraftNow()
 }finally{IDBObjectStore.prototype.put=set}})
 check(await p.evaluate(()=>el('draft-status').classList.contains('failed')&&hasUnsavedEdit()),'草稿写入失败可见，编辑内容仍在')
 await p.evaluate(()=>saveDraftNow())
 check(await p.evaluate(async()=>(await draftsFor(currentFile.id))[0].content==='待保存'),'允许重试')
 await p.evaluate(()=>cancelEdit(true))
 await p.evaluate(()=>switchState('home'))
 check(await p.evaluate(async()=>!(await readAll('drafts')).length),'明确放弃清除自己的草稿')
 await p.reload();await p.evaluate(()=>libraryReady)
 await search('新正文',1)
 check(await p.evaluate(()=>currentState==='home'&&byId.size===2),'刷新后搜索新正文')
})
