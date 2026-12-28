// 2026-12-28 审查的回归测试。每条都在审查前的版本（60af52d）上是红的，修完变绿。
//   node tests/audit.cjs                 测当前代码
//   node tests/audit.cjs <旧版目录>       看旧版上哪些是红的
//   ONLY=正则                             只跑一部分
const ONLY=process.env.ONLY&&new RegExp(process.env.ONLY),sleep=ms=>new Promise(r=>setTimeout(r,ms))
let bad=0,total=0
require('./browser.cjs')(async(p,ctx,url)=>{
  const check=async(name,fn)=>{
    if(ONLY&&!ONLY.test(name))return
    total++;let ok=false,info
    try{const r=await Promise.race([fn(),sleep(20000).then(()=>'超过 20 秒没做完')]);ok=r===true||r?.ok===true;info=r}catch(e){info=e.message.split('\n')[0]}
    if(!ok)bad++
    console.log((ok?'PASS ':'FAIL ')+name+(ok&&!info?.show?'':'  '+JSON.stringify(info).slice(0,300)))
    // 每条之后回到干净的首页，互不影响
    await p.evaluate(async()=>{try{closeFind()}catch{}originalContent=editorTextarea.value;if(currentState!=='home')await switchState('home')}).catch(()=>{})
  }
  const add=docs=>p.evaluate(ds=>mutateDB(db=>{ds.forEach((d,i)=>db.files.push({folderId:'root',timestamp:Date.now()+i,...d}))}).then(Boolean),docs)
  const type=s=>p.evaluate(s=>{editorTextarea.value=s;editorTextarea.dispatchEvent(new Event('input',{bubbles:true}))},s)

  // ---------- 数据 ----------
  await check('4 个标签页同时各写 12 次，一次不丢',async()=>{
    await add([{id:'w0',title:'w0',content:'0'},{id:'w1',title:'w1',content:'0'},{id:'w2',title:'w2',content:'0'},{id:'w3',title:'w3',content:'0'}])
    const tabs=[p];for(let i=0;i<3;i++){const q=await ctx.newPage();await q.goto(url);await q.evaluate(()=>libraryReady);tabs.push(q)}
    const n=(await Promise.all(tabs.map((q,i)=>q.evaluate(async i=>{let ok=0;for(let k=1;k<=12;k++)if(await mutateDB(db=>{const f=db.files.find(x=>x.id==='w'+i);f.content=String(k)}))ok++;return ok},i)))).reduce((a,b)=>a+b)
    for(const q of tabs.slice(1))await q.close()
    return {ok:n===48,saved:n}
  })
  await check('数据库连接被系统掐断后，保存照样成功',()=>p.evaluate(async()=>{
    library.close();const ok=await Promise.race([mutateDB(db=>{db.files.push({id:'re',title:'重连',content:'x',folderId:'root',timestamp:Date.now()})}),new Promise(r=>setTimeout(()=>r('没有完成'),4000))])
    return ok&&ok!=='没有完成'&&(await readDoc('re'))?.content==='x'}))
  if(!await p.evaluate(async()=>{try{await readOne('system','revision');return true}catch{return false}})){await p.reload();await p.evaluate(()=>libraryReady)}
  await check('保存后留在编辑页接着写，草稿仍然在存',async()=>{
    await add([{id:'dr',title:'dr',content:'原文'}]);await p.evaluate(async()=>{await openDoc('dr');await switchState('edit')});
    await type('改一');await p.evaluate(()=>commitEdit());await type('改二，很重要');await sleep(1300)
    return p.evaluate(async()=>(await readAll('drafts')).some(d=>d.content==='改二，很重要'))
  })
  await check('同一篇存 70 次，历史版本有上限，最早那版还在；彻底删除后不留残余',async()=>{
    await add([{id:'hi',title:'hi',content:'第 0 版'}])
    const r=await p.evaluate(async()=>{for(let i=1;i<=70;i++)await mutateDB(db=>{db.files.find(f=>f.id==='hi').content='第 '+i+' 版'});
      const all=(await readAll('history')).filter(h=>(h.id||h.doc)==='hi'||JSON.stringify(h).includes('版')),n=all.length,first=all.some(h=>h.content==='第 0 版');
      if(n>40)return {n,first};
      await mutateDB(db=>{db.files=db.files.filter(f=>f.id!=='hi')});
      const db=library,keys=await new Promise(r=>{db.transaction('trash').objectStore('trash').getAllKeys().onsuccess=e=>r(e.target.result)});
      await purge(keys.filter(k=>k[0]==='hi'));
      const left=await new Promise(r=>{db.transaction('history').objectStore('history').getAllKeys(IDBKeyRange.bound(['hi'],['hi',[]])).onsuccess=e=>r(e.target.result.length)});
      return {n,first,left}})
    return {ok:r.n>=20&&r.n<=40&&r.first&&r.left===0,...r}
  })
  await check('两边备份的分类首尾相接，合并不再作废',async()=>{
    await p.evaluate(()=>mutateDB(db=>{db.folders.push({id:'ca',name:'甲',parent:'cb',modified:1},{id:'cb',name:'乙',parent:null,modified:1})}))
    const done=p.evaluate(()=>restoreData({files:[{id:'cx',title:'cx',content:'c',folderId:'cb',timestamp:1}],folders:[{id:'root',name:'默认文件夹'},{id:'ca',name:'甲',parent:null,modified:9e12},{id:'cb',name:'乙',parent:'ca',modified:9e12}]}).then(()=>1))
    await p.locator('.dlg-overlay.show').getByText('合并',{exact:true}).click();await done
    // 再来一份反过来的
    const again=p.evaluate(()=>{const x=getDB().folders.find(f=>f.id==='ca');return restoreData({files:[{id:'cy',title:'cy',content:'c',folderId:'ca',timestamp:1}],folders:[{id:'root',name:'默认文件夹'},{id:'ca',name:'甲',parent:'cb',modified:9.1e12},{id:'cb',name:'乙',parent:null,modified:1}]}).then(()=>1)})
    await p.locator('.dlg-overlay.show').getByText('合并',{exact:true}).click();await again
    return p.evaluate(()=>{const ok=byId.has('cy')&&paths.has('ca')&&paths.has('cb');closeDialogIfAny();return ok;function closeDialogIfAny(){document.querySelector('.dlg-overlay.show .dlg-btn')?.click()}})
  })
  await check('在选中的分类里新建文档，就归到那个分类',async()=>{
    await p.evaluate(()=>mutateDB(db=>{db.folders.push({id:'sel',name:'选中',parent:null})}));await p.evaluate(()=>setView('folder:sel'))
    await p.click('#new-doc');await p.locator('.dlg-overlay.show input').fill('分类内新建');await p.locator('.dlg-overlay.show').getByText('创建').click();await sleep(300)
    await type('内容');await p.evaluate(()=>saveEdit());
    const r=await p.evaluate(()=>[...byId.values()].find(f=>f.title==='分类内新建')?.folderId);await p.evaluate(()=>{setView('all')});return r==='sel'||r
  })

  // ---------- 排版 ----------
  await check('标题叫 KaTeX、Mermaid、Match count，公式、图表、查找照常',async()=>p.evaluate(async()=>{
    await tempDoc('名','# KaTeX\n\n# Mermaid\n\n# Match count\n\n# Find text\n');
    await tempDoc('名','# KaTeX\n\n# Mermaid\n\n# Match count\n\n# Find text\n\n$a+b$\n\n```mermaid\ngraph LR\nA-->B\n```\n\nabc\n');
    for(let i=0;i<100&&!readerContent.querySelector('.mermaid svg');i++)await new Promise(r=>setTimeout(r,80));
    await findInside('abc');
    return !!readerContent.querySelector('.katex,mjx-container')&&!!readerContent.querySelector('.mermaid svg')&&[...readerContent.querySelectorAll('h1')].map(h=>h.textContent).join()==='KaTeX,Mermaid,Match count,Find text'}))
  await check('刁钻输入不再把页面拖死（每种 < 1.5 秒）',async()=>{
    const r=await p.evaluate(async()=>{const o={};for(const [k,s] of [['*a','*a '.repeat(5000)],['**a','**a '.repeat(5000)],['![a](','![a]('.repeat(4000)],['\\(','\\( '.repeat(15000)]]){const t=performance.now();marked.parse(s);o[k]=Math.round(performance.now()-t);await new Promise(r=>setTimeout(r))}
      const used=new Set(),t=performance.now();for(let i=0;i<8000;i++)slugify('小结',used);o['8000 个同名标题']=Math.round(performance.now()-t);return o})
    return {ok:Object.values(r).every(x=>x<1500),show:true,...r}
  })
  await check('400 KB 没有空行的日志：最长一次卡顿 < 0.8 秒',async()=>{
    const r=await p.evaluate(async()=>{const l=[];const o=new PerformanceObserver(x=>x.getEntries().forEach(e=>l.push(Math.round(e.duration))));o.observe({entryTypes:['longtask']});
      const s=Array.from({length:4200},(_,i)=>'2024-01-01 12:00:00 [INFO] user_id=foo_bar *ptr = x[3] http://a.b/c?x='+i+' message text here').join('\n');await tempDoc('日志',s);await new Promise(r=>setTimeout(r,200));o.disconnect();
      return {longest:Math.max(0,...l),whole:readerContent.textContent.replace(/\s/g,'').length===s.replace(/\s/g,'').length}})
    return {ok:r.longest<800&&r.whole,show:true,...r}
  })
  await check('内嵌 900 KB 图片的文档能正常排版、能编辑',()=>p.evaluate(async()=>{
    const png=document.createElement('canvas').toDataURL();await processFileObj(new File(['# 图文\n\n![图]('+png+'A'.repeat(900000)+')\n\n后文 **粗**'],'图文.md'));
    return typeof currentFile.content==='string'&&!!readerContent.querySelector('strong')&&!!readerContent.querySelector('img')}))
  await check('300 KB 文档改一个字，预览只换改动那一段，图表不重画',async()=>p.evaluate(async()=>{
    const s='# 头\n\n```mermaid\ngraph LR\nA-->B\n```\n\n'+Array.from({length:1500},(_,i)=>'## 节 '+i+'\n\n这是**加粗**与`代码`的段落，编号 '+i+'，补一些文字让段落像真的一样长。\n').join('\n');
    await tempDoc('大',s);await switchState('edit');setEditTab('split',false);previewDirty=true;await flushPreview();
    for(let i=0;i<100&&!editorPreview.querySelector('.mermaid svg');i++)await new Promise(r=>setTimeout(r,80));
    const svg=editorPreview.querySelector('.mermaid svg'),tail=editorPreview.lastElementChild,n=editorPreview.childElementCount;
    editorTextarea.value=s.replace('编号 700，','编号 700 改，');editorTextarea.dispatchEvent(new Event('input',{bubbles:true}));
    for(let i=0;i<200&&!editorPreview.textContent.includes('编号 700 改');i++)await new Promise(r=>setTimeout(r,50));
    return {ok:editorPreview.textContent.includes('编号 700 改')&&!!svg&&editorPreview.contains(svg)&&editorPreview.contains(tail)&&editorPreview.childElementCount===n,svg:editorPreview.contains(svg),tail:editorPreview.contains(tail)}}))
  await check('不认识的语言名不反复请求注定 404 的文件',()=>p.evaluate(async()=>{
    performance.clearResourceTimings();for(let i=0;i<4;i++)await renderMarkdown('```nosuchlang\nx\n```\n'+i,readerContent);
    return performance.getEntriesByType('resource').filter(x=>x.name.includes('nosuchlang')).length===0}))

  // ---------- 只有数学站有的（MathJax） ----------
  if(await p.evaluate(()=>mathSite)){
    await check('带 \\label 的公式反复打开、进编辑预览，不报「重复定义」',()=>p.evaluate(async()=>{
      const s='# 标签\n\n$$\\label{eq:a}\\tag{1} E=mc^2$$\n\n见 $\\eqref{eq:a}$\n';let bad=0;
      for(let i=0;i<3;i++){await tempDoc('标签',s+i);bad+=readerContent.querySelectorAll('mjx-merror').length;if(!readerContent.textContent.includes('(1)'))bad++}
      await switchState('edit');setEditTab('split',false);previewDirty=true;await flushPreview();
      editorTextarea.value=s+'改';previewDirty=true;await flushPreview();
      return bad+editorPreview.querySelectorAll('mjx-merror').length===0&&!!editorPreview.querySelector('mjx-container')}))
    await check('同一个公式，长文档里跟短文档里一样大',()=>p.evaluate(async()=>{
      const w=()=>readerContent.querySelector('mjx-container').getBoundingClientRect().width;
      await tempDoc('短','公式 $E = mc^2$ 尾');const a=w();
      await tempDoc('长','公式 $E = mc^2$ 尾\n\n'+Array.from({length:500},(_,i)=>'第 '+i+' 段，公式 $E = mc^2$ 和文字，补足长度让它分批排版，再长一点。\n\n').join(''));const b=w();
      return {ok:Math.abs(a-b)<1,a,b}}))
    await check('改一个公式，别的公式原样留着不重排；改宏定义，用到它的公式跟着变',()=>p.evaluate(async()=>{
      const s=Array.from({length:120},(_,i)=>'第 '+i+' 段 $x_{'+i+'}$ 文字文字文字文字\n').join('\n');
      const show=async t=>{editorTextarea.value=t;previewDirty=true;await flushPreview()};
      await tempDoc('改',s);await switchState('edit');setEditTab('split',false);await show(s);
      const all=[...editorPreview.querySelectorAll('mjx-container')];await show(s.replace('x_{60}','y_{60}'));
      const now=[...editorPreview.querySelectorAll('mjx-container')],same=now.filter((e,i)=>e===all[i]).length;
      const m='$\\def\\vv{Q}$\n\n'+s+'\n尾 $\\vv$\n',last=()=>editorPreview.lastElementChild.textContent;
      await show(m);const q=last();await show(m.replace('{Q}','{R}'));const r=last();
      return {ok:all.length===120&&same===119&&q!==r,same,q,r}}))
  }

  // ---------- 界面 ----------
  await check('文内查找：div 和折叠标题里的字查得到，命中在折叠块里会展开',()=>p.evaluate(async()=>{
    await tempDoc('找','<div>目标</div>\n\n<details><summary>目标</summary>\n\n里面目标\n\n</details>\n');await findInside('目标');const n=document.getElementById('match-count').textContent;showHit(1);showHit(1);
    return {ok:n==='1/3'&&readerContent.querySelector('details').open,n}}))
  await check('上了色的代码里查一个字母不卡（250 KB < 0.5 秒）',async()=>{
    const ms=await p.evaluate(async()=>{await tempDoc('码','```js\n'+'const value = compute(a, "text", 123); // comment\n'.repeat(5200)+'```\n');const t=performance.now();await findInside('a');return Math.round(performance.now()-t)})
    return {ok:ms<500,show:true,ms}
  })
  await check('手动切深浅色，状态栏颜色跟着变',async()=>{
    const get=()=>p.evaluate(()=>document.querySelector('meta[name=theme-color]').content);await p.evaluate(()=>setTheme(false));await sleep(200);const a=await get();await p.evaluate(()=>setTheme(true));await sleep(300);const b=await get();await p.evaluate(()=>setTheme(false));return {ok:a!==b,a,b}
  })
  await check('打印能印出全文，不带顶栏，深色主题也是黑字',async()=>{
    await p.evaluate(()=>{setTheme(true);return tempDoc('印','# 头\n\n'+'一段文字\n\n'.repeat(300))});await p.emulateMedia({media:'print'});await sleep(300)
    const r=await p.evaluate(()=>({h:document.documentElement.scrollHeight,head:getComputedStyle(document.querySelector('header')).display,color:getComputedStyle(readerContent.querySelector('p')).color}))
    await p.emulateMedia({media:null});await p.evaluate(()=>setTheme(false));return {ok:r.h>5000&&r.head==='none'&&/rgb\((\d+), \1, \1\)|rgb\(3\d, 3\d, 4\d\)/.test(r.color)&&+r.color.match(/\d+/)<80,...r}
  })
  await check('往年的日期带年份，坏日期不显示 NaN',()=>p.evaluate(()=>{const a=fmtTime(new Date('2023-03-05T10:00').getTime()),b=fmtTime(undefined);return {ok:a.includes('2023')&&!b.includes('NaN'),a,b}}))
  await check('页内链接：大小写不同、直接写标题原文、#top 都能跳',async()=>p.evaluate(async()=>{
    await tempDoc('锚','[一](#Install-Guide) [二](#安装 说明) [三](#top)\n\n'.replace('#安装 说明','#%E5%AE%89%E8%A3%85%20%E8%AF%B4%E6%98%8E')+'字\n\n'.repeat(80)+'# install guide\n\n'+'字\n\n'.repeat(80)+'# 安装 说明\n\n'+'字\n\n'.repeat(80));
    const as=readerContent.querySelectorAll('a'),pos=[];for(const a of as){a.click();for(let y=-1,same=0;same<6;){await new Promise(r=>setTimeout(r,60));same=vRead.scrollTop===y?same+1:0;y=vRead.scrollTop}pos.push(Math.round(vRead.scrollTop))}
    return {ok:pos[0]>500&&pos[1]>pos[0]&&pos[2]===0,pos}}))
  await check('批量选择时，没选中的也有空心圈（手机上看得见）',async()=>{
    await add([{id:'b1',title:'b1',content:'x'}]);await p.click('#batch');await sleep(150)
    const r=await p.evaluate(()=>{const i=document.querySelector('.lib-doc>i');return [i.className,getComputedStyle(i).display]});await p.click('#batch');return {ok:/\bfar\b.*circle/.test(r[0])&&r[1]!=='none',r}
  })
  await check('手机上的宽表格不会被压成一个字一行',()=>p.evaluate(async()=>{
    await tempDoc('表','|a|b|c|d|e|f|g|\n|--|--|--|--|--|--|--|\n|'+'这是比较长的单元格内容|'.repeat(7));const w=Math.min(...[...readerContent.querySelectorAll('td')].map(c=>c.offsetWidth)),t=readerContent.querySelector('table');
    return {ok:w>=90&&t.scrollWidth>t.clientWidth&&t.clientWidth<=390,w}}))
  await check('继续阅读卡片左对齐',async()=>{
    await add([{id:'co',title:'继续',content:'# x'}]);await p.evaluate(()=>openDoc('co'));await p.evaluate(()=>switchState('home'))
    const r=await p.evaluate(()=>{const b=document.querySelector('#home-continue .continue-btn').getBoundingClientRect(),l=document.querySelector('#home-continue .cl').getBoundingClientRect();return Math.round(l.left-b.left)});return {ok:r<30,r}
  })
  console.log(`\n${total-bad} / ${total} 通过`)
  if(bad)process.exitCode=1
})
