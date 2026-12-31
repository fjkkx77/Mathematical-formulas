// 大文档排版途中的目录（render.js 的 startEarlyToc）：一开始就列全、点了能跳、排完不重做、跟正文始终一致。
// SEED=种子 ROUNDS=随机文档份数 node tests/toc.cjs
const assert=require('node:assert/strict')
const seed=+process.env.SEED||1,rounds=+process.env.ROUNDS||40
require('./browser.cjs')(async(p,c)=>{
 const ok=(v,s)=>{assert.ok(v,s);console.log('OK',s)}
 const cdp=await c.newCDPSession(p),slow=rate=>cdp.send('Emulation.setCPUThrottlingRate',{rate})
 await p.evaluate(()=>{
  const para='一段普通的中文正文，用来把每一章撑长一些。'.repeat(14)+'\n\n'
  window.T={
   para,
   big:(n,head=i=>`## 第 ${i} 章 标题`)=>{let s='# 总标题\n\n';for(let i=1;i<=n;i++)s+=head(i)+'\n\n'+para.repeat(3)+(i%5?'':`### 小节 ${i}\n\n${para}`);return s},
   // 正文里真正的标题，就是目录该有的样子
   real:()=>[...readerContent.querySelectorAll('h1,h2,h3,h4')].filter(h=>!h.closest('.footnotes')).map(h=>h.tagName+' '+h.textContent),
   list:()=>[...tocContent.querySelectorAll('.toc-link')].map(a=>'H'+a.className.match(/toc-h(\d)/)[1]+' '+a.textContent),
   until:async(f,ms=30000)=>{for(const t=performance.now();!f();await new Promise(r=>setTimeout(r,4)))if(performance.now()-t>ms)throw Error('等不到 '+f)},
   open:async(name,text)=>{const f=await createFile(name,text);T.done=false;T.toc=new Promise(r=>T.listed=r);T.job=Promise.resolve(openDoc(f.id)).then(()=>T.until(()=>!readingTask&&!earlyToc)).then(()=>{T.done=true});return f.id},
   top:h=>Math.round(h.getBoundingClientRect().top-vRead.getBoundingClientRect().top)
  }
 })
 // 跳转那一刻排到哪了。不能用计时器轮询：排版的任务优先，计时器要等它排完才轮得上
 await p.evaluate(()=>{const jump=scrollToInPane;T.jumps=[];window.scrollToInPane=(h,...rest)=>{T.jumps.push({text:h.textContent,during:!!readingTask,mounted:tocLinks.length});return jump(h,...rest)}
  // T.toc：目录刚列出来的那一刻。每挂上一段就核对一遍：目录里已经对上的条目，得指着页面上真有的那个标题。同样不能靠计时器轮询
  const start=startEarlyToc;T.checks=0;T.wrong=[]
  window.startEarlyToc=(...a)=>{const toc=start(...a),mounted=toc.mounted;toc.mounted=(...b)=>{mounted(...b);T.checks++;for(const {h,link} of tocLinks)if(!h.isConnected||link.textContent!==h.textContent||h.tagName.toLowerCase()!==link.className.match(/toc-(h\d)/)[1])T.wrong.push(link.textContent)};T.listed?.();return toc}
 })
 await slow(4)
 let r=await p.evaluate(async()=>{
  const text=T.big(900);await T.open('大文档',text)
  await T.toc;
  const out={early:!T.done,mounted:readerContent.querySelectorAll('h1,h2,h3').length,count:T.list().length,button:!btnFabToc.classList.contains('hidden')}
  const early=T.list(),first=tocContent.firstChild
  tocSidebar.classList.add('mobile-open');tocSidebar.scrollTop=3000;const at=tocSidebar.scrollTop
  await T.job
  out.same=JSON.stringify(early)===JSON.stringify(T.real())&&JSON.stringify(T.list())===JSON.stringify(T.real())
  out.kept=first===tocContent.firstChild&&at>1000&&tocSidebar.scrollTop===at;tocSidebar.classList.remove('mobile-open')
  out.links=tocLinks.length;return out
 })
 ok(r.early&&r.count===1081&&r.mounted<r.count&&r.button,'还没排完目录就列全了 '+JSON.stringify(r))
 ok(r.same&&r.links===1081,'排完后跟正文一致');ok(r.kept,'排完时目录不重做，也不弹回顶上')

 r=await p.evaluate(async()=>{
  await switchState('home');await T.open('大文档二',T.big(900));await T.toc
  const pick=s=>[...tocContent.children].find(a=>a.textContent===s),link=pick('第 450 章 标题')
  const ready=()=>[...readerContent.querySelectorAll('h2')].find(h=>h.textContent==='第 450 章 标题')
  const out={before:!ready()};T.jumps=[];link.click();out.toast=toastEl.textContent
  await T.job;out.jumps=T.jumps;out.after=T.top(ready());out.dirty=posDirty;return out
 })
 ok(r.before&&/排到这一节/.test(r.toast),'点还没排到的章节有提示');ok(r.jumps.length===1&&r.jumps[0].during&&r.jumps[0].mounted<800&&Math.abs(r.after-12)<3,'排到了就跳过去，不等整篇，之后位置不动 '+JSON.stringify(r))
 ok(r.dirty,'跳过去之后照常记下读到哪')

 r=await p.evaluate(async()=>{
  await switchState('home');await T.open('大文档三',T.big(900));await T.toc
  const last=[...tocContent.children].at(-1);last.click();[...tocContent.children][0].click()
  await T.job;const back=vRead.scrollTop
  await switchState('home');await T.open('大文档四',T.big(900));await T.toc
  ;[...tocContent.children].at(-1).click();await new Promise(r=>setTimeout(r,520));vRead.scrollTop=200;await T.job
  const mine=vRead.scrollTop
  await switchState('home');await T.open('大文档五',T.big(900));await T.toc;[...tocContent.children].at(-1).click();await T.job
  return {back,mine,end:Math.round(vRead.scrollHeight-vRead.clientHeight-vRead.scrollTop)}
 })
 ok(r.end<3,'点最后一节，排完停在文末');ok(r.back<60,'改点已经排好的一节，前一次点的作废');ok(r.mine<260,'点完自己滑走了，就不再替人跳 '+JSON.stringify(r))

 // 点的那一节刚好是刚挂上的最后一点内容：下面不够一屏时滚不到位，要等够了再跳。一节接一节地点，每次跳完当场量。
 // 批的下限调成 1：默认一批好几屏，碰不到这种情况
 r=await p.evaluate(async()=>{
  const min=MIN_BATCH_CHARS;MIN_BATCH_CHARS=1
  await switchState('home');await T.open('接着点',T.big(300));await T.toc
  const links=[...tocContent.children],jump=scrollToInPane,tops=[];let k=40;T.jumps=[]
  window.scrollToInPane=(h,...rest)=>{jump(h,...rest);if(readingTask)tops.push(T.top(h));if((k+=13)<340)links[k].click()}
  links[k].click();await T.job;window.scrollToInPane=jump;MIN_BATCH_CHARS=min;return tops
 })
 ok(r.length>5&&r.every(x=>Math.abs(x-12)<3),'途中每次跳都停在标题上 '+JSON.stringify(r))

 // 引用、列表里的和直接写的 HTML 标题一开始就在；夹在段落中间的 <h2> 认不出，排完补上，跟它同一段的公式标题仍然跳得到
 r=await p.evaluate(async()=>{
  await switchState('home');let s=T.big(300,i=>i%3?`## 公式 $x_{${i}}^2$ 第 ${i} 节 **粗** \`a<b\` &amp; [链接](u)`:`## 重名`)
  const put=(n,x)=>{const at=s.indexOf('## 公式 $x_{'+n+'}');s=s.slice(0,at)+x+s.slice(at)}
  put(151,'> ## 引用里的\n\n<h2 align="center">\n  直接<b>写</b>的 &amp; 甲\n</h2>\n\n- 项\n  - ## 列表里的\n\n<!-- <h2>注释不是</h2> -->\n\n<details><summary>折</summary>\n\n## 折叠里的\n\n</details>\n\n```\n## 代码不是标题\n```\n\n下划线标题\n---\n\n')
  put(200,'一段文字 <h2>夹在段落里</h2> 后面\n\n')
  await T.open('各种标题',s);await T.toc
  const all=T.list(),has=x=>all.includes('H2 '+x),out={plain:all.find(x=>/第 200 节/.test(x)),early:['引用里的','直接写的 & 甲','列表里的','折叠里的','下划线标题'].every(has),none:!all.some(x=>/不是|夹在/.test(x))}
  const link=[...tocContent.children].find(a=>/第 200 节/.test(a.textContent));out.waiting=!tocLinks.some(x=>x.link===link);T.wrong=[];link.click()
  await T.job;const h=[...readerContent.querySelectorAll('h2')].find(h=>/第 200 节/.test(h.textContent))
  return {...out,wrong:T.wrong.length,same:JSON.stringify(T.list())===JSON.stringify(T.real()),added:T.list().includes('H2 夹在段落里'),top:T.top(h)}
 })
 ok(r.plain==='H2 公式 x_{200}^2 第 200 节 粗 a<b & 链接','标题文字是干净的 '+r.plain)
 ok(r.early&&r.none,'引用、列表、折叠块、HTML 标题一开始就在，代码和注释里的不在')
 ok(r.waiting&&Math.abs(r.top-12)<3&&!r.wrong,'公式标题对得上、跳得准 '+JSON.stringify(r));ok(r.same&&r.added,'认不出的那一条排完后补上了')

 // 半路离开、换成小文档、回到首页都不留尾巴
 r=await p.evaluate(async()=>{
  await switchState('home');await T.open('半路走',T.big(900));await T.toc;[...tocContent.children].at(-1).click()
  await switchState('home');const left=tocContent.childElementCount
  const f=await createFile('小文档','# 甲\n\n正文\n\n## 乙\n\n正文');await openDoc(f.id);await new Promise(r=>setTimeout(r,500))
  const small=T.list(),top=vRead.scrollTop;await switchState('home')
  const g=await createFile('没标题',T.para.repeat(400));await openDoc(g.id);await T.until(()=>!readingTask);await new Promise(r=>setTimeout(r,60))
  return {left,small,top,none:tocContent.textContent,early:earlyToc}
 })
 assert.deepEqual(r,{left:0,small:['H1 甲','H2 乙'],top:0,none:'暂无目录',early:null});console.log('OK 半路离开、换小文档、没有标题的文档')

 // 手机上目录关着时条目不参与排版（.listing），打开就显示、停在正读的那一节；电脑上一直看得见
 r=await p.evaluate(async()=>{
  const shown=()=>getComputedStyle(tocContent).display!=='none',out={}
  await switchState('home');await T.open('途中打开',T.big(900));await T.toc;out.closed=shown()
  const link=[...tocContent.children].find(a=>a.textContent==='第 300 章 标题');T.jumps=[];link.click()
  const jump=scrollToInPane;window.scrollToInPane=(...a)=>{jump(...a);queueMicrotask(()=>{updateTocActive();btnFabToc.click();out.during=!!readingTask;out.open=shown();const s=tocSidebar.getBoundingClientRect(),l=link.getBoundingClientRect();out.seen=l.height>0&&l.top>=s.top&&l.bottom<=s.bottom;out.active=activeTocLink===link})}
  await T.job;window.scrollToInPane=jump;closeTocMobile();await new Promise(r=>setTimeout(r,60));out.after=shown()&&!tocSidebar.classList.contains('listing');return out
 })
 assert.deepEqual(r,{closed:false,during:true,open:true,seen:true,active:true,after:true});console.log('OK 途中打开目录，停在正读的那一节')
 const size=p.viewportSize();await p.setViewportSize({width:1280,height:800})
 r=await p.evaluate(async()=>{await switchState('home');await T.open('电脑上',T.big(900));await T.toc;await new Promise(r=>setTimeout(r,0));const s=tocSidebar.getBoundingClientRect();return [s.width>200,tocContent.getBoundingClientRect().height>5000,await T.job.then(()=>JSON.stringify(T.list())===JSON.stringify(T.real()))]})
 assert.deepEqual(r,[true,true,true]);console.log('OK 电脑上目录栏途中就列着');await p.setViewportSize(size)

 // 标题多到不值得提前列的，排完照样有
 r=await p.evaluate(async()=>{await switchState('home');T.checks=0;await T.open('标题太多','### 条\n\n一句话\n\n'.repeat(EARLY_TOC_MAX+1));await T.job;return [T.checks,tocLinks.length-EARLY_TOC_MAX]})
 assert.deepEqual(r,[0,1]);console.log('OK 标题超过上限的照旧排完再列')

 // 随机文档：途中每一条对上的都对得准，排完跟正文一致
 await slow(1)
 r=await p.evaluate(async({seed,rounds})=>{
  let x=(seed*2654435761)>>>0||1;const rnd=n=>{x^=x<<13;x>>>=0;x^=x>>>17;x^=x<<5;x>>>=0;return x%n}
  const bits=[()=>`## 标题 ${rnd(9)}\n\n`,()=>`# 大 $a_${rnd(9)}$\n`,()=>'### \n\n',()=>`#### 四级 <b>粗</b> ${rnd(9)}\n`,()=>'##### 五级\n\n',()=>'> ## 引用\n\n',()=>'- # 列表\n\n',()=>'<h3>直接</h3>\n\n',()=>'文字 <h2>夹着</h2> $b$\n\n',()=>'<h1 align=center>\n甲 $c$ &lt;\n</h1>\n',()=>'<h2>没关\n\n',()=>'<details>\n\n',()=>'</details>\n\n',()=>'<b>\n\n',()=>'</b>\n\n','```\n# 码\n','```\n\n','甲\n===\n\n','乙\n---\n','$$\nx\n$$\n\n','<!-- ','-->\n\n','<table><tr><td>\n\n','</td></tr></table>\n\n','| a | b |\n|---|---|\n| 1 | 2 |\n\n','[a]: /u\n\n','## [a] 引用链接\n\n','<select>\n\n','</select>\n\n']
  const out={docs:0,early:0,bad:[]}
  for(let i=0;i<rounds;i++){
   let s='';while(s.length<60000){s+=T.para.slice(0,100+rnd(180))+'\n\n';for(let n=rnd(4);n--;){const b=bits[rnd(bits.length)];s+=typeof b==='string'?b:b()}}
   T.checks=0;T.wrong=[];await T.open('随机'+i,s);await T.job;const wrong=T.wrong.length;out.docs++;if(T.checks>1)out.early++
   if(wrong||JSON.stringify(T.list())!==JSON.stringify(T.real()))out.bad.push({i,wrong,list:T.list().length,real:T.real().length})
   await switchState('home')
  }
  return out
 },{seed,rounds})
 console.log(JSON.stringify(r));assert.deepEqual(r.bad,[]);assert.ok(r.early>rounds/4,'随机文档大多没走到提前列目录')
})
