const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
require('./browser.cjs')(async p=>{
 const cases=JSON.parse(fs.readFileSync(path.join(__dirname,'spec.json'),'utf8'))
 const stats=await p.evaluate(async cases=>{
   const normalize=html=>{
     const div=document.createElement('div');div.innerHTML=html;
     for(const a of div.querySelectorAll('a')){a.removeAttribute('rel');a.removeAttribute('target')}
     for(const br of div.querySelectorAll('br'))br.replaceWith(' ')
     for(const e of div.querySelectorAll('pre code')){e.textContent=e.textContent;e.className=e.className.replace(/\bhljs\s*/,'').trim();if(!e.className||e.className==='language-')e.removeAttribute('class')}
     return div.innerHTML.replace(/\s+/g,' ').trim()
   };
   const different=[];let count=0;
   for(const test of cases){
     if(/[<>]|!\[/.test(test.markdown)||/javascript:|<img/i.test(test.html))continue;
     count++;
     const body=stripFrontMatter(test.markdown);
     if(normalize(marked.parse(body))!==normalize(test.html))different.push(test.example)
   }
   return {count,different}
 },cases)
 console.log(JSON.stringify(stats))
 if(await p.evaluate(()=>!!window.libraryLoaded)){
   assert.equal(stats.count,464);assert.ok(!stats.different.includes(96)&&!stats.different.includes(512))
   // Same comparison, same exclusions, on the two pre-migration releases.
   const known=new Set([2,4,5,7,9,32,33,56,61,82,84,85,89,100,108,109,114,115,126,130,140,141,144,196,211,212,222,224,225,226,255,256,258,262,264,270,271,272,273,274,275,276,277,278,280,294,296,298,299,300,306,307,311,313,314,315,316,317,318,319,323,324,325,326,503,518,519,528,532,533,540,611,612,645])
   assert.deepEqual(stats.different.filter(x=>!known.has(x)),[])
 }
 const metrics=await p.evaluate(async()=>{
   const row='这是中文段落的性能对照内容。'.repeat(14)+'\n\n'
   const plain=row.repeat(4300),formula='公式 $x^2+y^2=z^2$。\n\n'.repeat(1200);
   const cases=[['plain',plain],['note',plain+'引用[^x]\n\n[^x]: 注释'],['table','| 甲 | 乙 | 丙 |\n|---|---|---|\n'+'| 1 | 2 | 3 |\n'.repeat(12000)],['math32767',formula.padEnd(32767,' ')],['math32768',formula.padEnd(32767,' ')+'\n']]
   const out=[];
   const startDoc=async(title,content)=>{
    if(window.tempDoc)return tempDoc(title,content);
    currentFile={id:'fixture',title,content};return switchState('read')
   };
   await startDoc('预热','$x$')
   for(let i=0;i<1;i++)for(const [name,src] of cases){
      const t=performance.now();let last=t,peak=0,first=0,frame;
      readerContent.replaceChildren()
      const tick=()=>{const now=performance.now();peak=Math.max(peak,now-last);last=now;
        if(!first&&readerContent.querySelector('p,table'))first=Math.round(now-t)
        frame=requestAnimationFrame(tick)}
      tick()
      await startDoc(name,src)
      await new Promise(requestAnimationFrame);cancelAnimationFrame(frame)
      const count=readerContent.querySelectorAll(name.startsWith('math')?'.katex,mjx-container':name==='table'?'tbody tr':name==='note'?'.footnotes':'p').length
      out.push({name,first,total:Math.round(performance.now()-t),peak:Math.round(peak),count})
      await switchState('home');await new Promise(requestAnimationFrame)
   }
   return out
 })
 console.log(JSON.stringify(metrics))
 for(const m of metrics)assert.equal(m.count,m.name.startsWith('math')?1200:m.name==='plain'?4300:m.name==='table'?12000:1)
})
