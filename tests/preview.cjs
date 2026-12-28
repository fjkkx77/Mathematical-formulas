// 编辑预览的分段更新：随机文档、随机修改，每改一次都跟「整篇重新渲染」逐字比较（标签、锚点、行号标记）。
// SEED=种子 ROUNDS=轮数 node tests/preview.cjs
const seed=+process.env.SEED||1,rounds=+process.env.ROUNDS||60
require('./browser.cjs')(async p=>{
  let failed=0
  const r=await p.evaluate(async({seed,rounds})=>{
   let x=(seed*2654435761)>>>0||1
   const r=n=>{x^=x<<13;x>>>=0;x^=x>>>17;x^=x<<5;x>>>=0;return x%n},one=a=>a[r(a.length)]
   const blocks=[()=>'段落'+r(5)+' **粗** 与 `码` $x_'+r(9)+'^2$ [甲][ref'+r(3)+']',()=>'# 标题'+r(3),()=>'## 标题'+r(3)+'\n\n- 甲\n- 甲\n  - 乙\n\n  续',()=>'- 项'+r(3)+'\n- 项\n    1. 内\n    2. 内',()=>'1. 一\n2. 二',
    ()=>'| a | b |\n|---|---|\n| 1 | '+r(9)+' |\n| 1 | 2 |',()=>'```js\nlet a='+r(99)+';\n\n# 不是标题\nf(a)\nb\n```',()=>'~~~\n甲\n~~~',()=>'> 引用'+r(9)+'\n> # 引用里的标题1\n续行',()=>'> [!TIP]\n> 提示',()=>'$$\nx^'+r(9)+'\n$$',()=>'$$\n\na+b\n\n$$',
    ()=>'<details><summary>折叠</summary>\n\n里面 **粗**\n\n</details>',()=>'<!-- 注释 -->',()=>'---',()=>'    缩进代码\n    第二行',()=>'[ref'+r(3)+']: https://a.cn/'+r(3),()=>'文字\n# 紧跟的标题1\n文字',()=>'甲\n乙\n丙',()=>'x',()=>'标题\n===',()=>'<p>裸段落',()=>'![图](a.png) <span style="color:red">红</span>']
   // 没闭合的标签会让后面全部并成一段；一半的轮次不放它们，好让「留着没动的段」真的被用上
   const open=[...blocks,()=>'<div>\n\n没闭合',()=>'</div>',()=>'<b>开头',()=>'<table><tr><td>\n\n甲']
   const bits=['字','a','\n','\n\n','`','```\n','**','$','$$\n','# ','- ','> ','|','<b>','</b>','<div>','</div>','    ','[ref1]','\\','1. ','---\n','<!--','-->']
   const doc=(n,pool)=>{let s='';for(let i=0;i<n;i++)s+=one(pool)()+one(['\n\n','\n\n','\n','\n\n\n'])+(r(4)?'':'长文字，'.repeat(r(900)));return s}
   const strip=el=>{const c=el.cloneNode(true);for(const m of c.querySelectorAll('[data-block]'))m.removeAttribute('data-block');
    const w=document.createTreeWalker(c,NodeFilter.SHOW_COMMENT),all=[];while(w.nextNode())all.push(w.currentNode);all.forEach(n=>n.remove());
    if(mathSite)for(const m of c.querySelectorAll('.math-inline,.math-display'))m.textContent='';   // 公式排成什么样由 MathJax 管，这里只比外面
    return c.innerHTML}
   const full=s=>{const d=document.createElement('div');markBlocks=true;markBlocksOut=[];probeLog=[];let h;try{h=marked.parse(s)}finally{markBlocks=false}
    d.innerHTML=h;tagBlockDetails(d,markBlocksOut,markSrc);markBlocksOut=[];markSrc='';decorateRendered(d,new Set());convertMermaid(d);linkResources(d);return strip(d)}
   if(!mathSite)await loadModule('vendor/katex/dist/katex.min.js',katexReady)
   await tempDoc('随机','x');await switchState('edit')
   const shapes=new Map();   // 公式原文 → 排出来的样子：搬过来用的公式不能张冠李戴
   let checks=0,segmented=0,reused=0,bad=[]
   for(let i=0;i<rounds&&bad.length<3;i++){
    const pool=i%2?open:blocks,typed=i%2?bits:bits.filter(b=>!b.startsWith('<'));
    let s=doc(1+r(i%5?25:120),pool);previewState=null
    for(let k=0;k<14;k++){
     if(k){const at=r(s.length+1),cut=r(3)?0:r(k%5?12:400);s=s.slice(0,at)+(r(5)?one(typed):one(pool)())+s.slice(at+cut)}
     const before=previewState?.segs.slice()
     if(r(6)===0&&k){const p1=renderMarkdown(s.slice(0,r(s.length+1)),editorPreview);const at=r(s.length+1);s=s.slice(0,at)+one(typed)+s.slice(at);const p2=renderMarkdown(s,editorPreview);await Promise.all([p1,p2])}
     else await renderMarkdown(s,editorPreview)
     checks++
     if(previewState){segmented++;if(before?.some(q=>q&&previewState.segs.includes(q)))reused++}
     const raw=mathSite?[...editorPreview.querySelectorAll('.math-inline,.math-display')].filter(e=>!e.querySelector('mjx-container')).length:0
     const wrong=mathSite&&[...editorPreview.querySelectorAll('.math-inline,.math-display')].find(e=>{const key=e.className+e.dataset.equation,now=e.textContent,was=shapes.get(key);if(was===undefined)shapes.set(key,now);return was!==undefined&&was!==now})
     if(wrong){bad.push({i,k,wrong:wrong.dataset.equation,got:wrong.textContent,was:shapes.get(wrong.className+wrong.dataset.equation)});break}
     if(raw){bad.push({i,k,raw:raw+' 个公式没排出来',src:s.length<600?s:s.length});break}
     const body=stripFrontMatter(s),a=strip(editorPreview),b=full(body)
     if(a!==b){let j=0;while(a[j]===b[j])j++;bad.push({i,k,at:j,part:a.slice(Math.max(0,j-120),j+160),want:b.slice(Math.max(0,j-120),j+160),src:s.length<600?s:s.length});break}
    }
   }
   return {checks,segmented,reused,bad}
  },{seed,rounds})
  console.log(JSON.stringify({checks:r.checks,segmented:r.segmented,reused:r.reused,bad:r.bad.length}))
  for(const b of r.bad){failed++;console.log(b)}
  if(r.reused<r.checks/8){failed++;console.log('几乎没有复用已排好的段')}
  if(failed)throw Error('分段预览与整篇渲染不一致，共 '+failed+' 处')
  console.log('分段预览与整篇渲染一致')
})
