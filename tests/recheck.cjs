const assert=require('node:assert/strict')
require('./browser.cjs')(async p=>{
 const r=await p.evaluate(async()=>{
    const src='# 导言\n\n'+'内容 **段落**\n\n'.repeat(3200)+'## 小结\n\n页尾';
    await tempDoc('换入',src)
    const old=readerContent.lastElementChild;vRead.scrollTop=5000
    const before=vRead.scrollTop
    await renderMarkdown(src.replace('导言','新导言'),readerContent,{inPlace:{pane:vRead}})
    const reuse=readerContent.lastElementChild===old&&before===vRead.scrollTop&&readerContent.firstElementChild.textContent==='新导言'
    await renderMarkdown(src.replace('页尾','新页尾'),readerContent,{inPlace:{pane:vRead}})
    const tail=readerContent.lastElementChild.textContent==='新页尾'&&readerContent.firstElementChild.textContent==='导言'
    const check=async s=>{
       await renderMarkdown(s,readerContent)
       const whole=document.createElement('div');whole.innerHTML=marked.parse(s);decorateRendered(whole,new Set())
       return readerContent.innerHTML.replace(/>\s+</g,'><')===whole.innerHTML.replace(/>\s+</g,'><')
    }
    const head='|章节|行|结论|\n|:--|:-:|--:|\n'
    const rows=Array.from({length:600},(_,i)=>'| 标题 '+i+' | '+i+' | 中文 3.14 |\n').join('')
    const table=await check(head+rows)
    const mixed=await check(head+rows+'| 空 | **加粗** | 一\\|二 |\n| 缺列 | \n\n## 文末\n')
    const fold=await check(('文字<details><summary>标题</summary>\n\n里面\n\n- 列表\n\n</details>\n\n外面\n\n').repeat(900))
    await renderMarkdown('正文\n\nﬃ命中位置',readerContent);await findInside('命中位置')
    const exact=found.length===1&&[...CSS.highlights.get('find-hit')][0].toString()==='命中位置'
    await switchState('home')
    const a=document.createElement('div'),b=document.createElement('div')
    a.innerHTML='<h1>旧</h1>\n<p>不变</p>\n\n<div>段</div><span>行内</span>后文'
    b.innerHTML='<h1>新</h1><p>不变</p>\n\n\n<div>段</div> <span>行内</span>尾文'
    const raw=b.innerHTML,kept=a.querySelector('p'),inline=a.querySelector('span')
    installUpdate(a,b)
    const separators=a.innerHTML===raw&&a.querySelector('p')===kept&&a.querySelector('span')===inline
    return {separators,reuse,tail,table,mixed,fold,exact}
 })
 console.log(r)
 assert.ok(Object.values(r).every(Boolean))
})
