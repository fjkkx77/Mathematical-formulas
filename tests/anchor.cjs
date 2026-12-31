// 块级规则改成「只看开头」（engine.js 的 onlyAtStart、mayHaveUnderline）以后：
//   ① 跟没打补丁的原版 marked 比，每条规则、整篇分词的结果逐字相同；
//   ② 切块用时随长度线性增长。以前在 Safari 上是平方级，2.5 MB 的文档第一屏之前卡几分钟；Chrome 上看不出来，所以要用 WK 指定 WebKit 再跑一遍。
// SEED=种子 ROUNDS=份数 node tests/anchor.cjs
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const seed=+process.env.SEED||1,rounds=+process.env.ROUNDS||4000
require('./browser.cjs')(async p=>{
 const spec=JSON.parse(fs.readFileSync(path.join(__dirname,'spec.json'),'utf8')).map(x=>x.markdown)
 const r=await p.evaluate(async({seed,rounds,spec})=>{
  const box={exports:{}};new Function('exports','module',await(await fetch('vendor/marked/marked.min.js')).text())(box.exports,box)
  const old=box.exports,out={same:0,bad:[],hits:{},loose:[]}
  if(old.Lexer.rules.block.gfm.hr.sticky)throw Error('对照用的 marked 也被改过了，比不出东西')
  let x=(seed*2654435761)>>>0||1
  const rnd=n=>{x^=x<<13;x>>>=0;x^=x>>>17;x^=x<<5;x>>>=0;return x%n}
  const bits=['字','甲乙 丙','a b',' ','  ','   ','    ','\t','\n','\n','\n','\n\n','\n \n','\n\t\n','\u3000\n','=','===','-','---','- - -','* * *','***','___','_ _ _','- ','* ','+ ','1. ','2) ','10. ','> ','>','# ','###### ','####### ','#','```','~~~','```js\n','|','| a | b |\n','|---|:-:|\n','--|--\n','<div>','</div>','<b>','<a id="t" name="t"></a>','<!--','-->','<?','<![CDATA[','<pre>','</pre>','<hr/>','[a]: /u\n','[a]:','[a]','"t"','**','`','\\','$$','$$\n\n','🙂','&amp;','https://a.cn/b']
  const doc=()=>{let s='';for(let n=1+rnd(24);n--;)s+=bits[rnd(bits.length)];return s}
  const show=m=>m&&[m.index,...m]
  const check=src=>{
   for(const kind of Object.keys(old.Lexer.rules.block))for(const name of Object.keys(old.Lexer.rules.block[kind])){
    const a=show(old.Lexer.rules.block[kind][name].exec(src)),b=show(marked.Lexer.rules.block[kind][name].exec(src))
    if(a)out.hits[name]=(out.hits[name]||0)+1
    if(JSON.stringify(a)!==JSON.stringify(b))out.bad.push({kind,name,src,a,b})
   }
   for(const o of [{gfm:true,breaks:true},{gfm:false},{gfm:false,pedantic:true}]){
    const a=old.lexer(src,{...old.getDefaults(),...o}),b=new marked.Lexer({...marked.getDefaults(),...o}).lex(src)
    if(JSON.stringify([a,a.links])!==JSON.stringify([b,b.links]))out.bad.push({lex:o,src})
   }
   out.same++
  }
  for(const s of spec)check(s)
  for(let i=0;i<rounds&&out.bad.length<3;i++)check(doc())
  // 每条以 ^ 开头的块级规则都要改到，升级 marked 后多出来的也算
  for(const [name,re] of Object.entries(marked.Lexer.rules.block.gfm))if(re instanceof RegExp&&!re.sticky)out.loose.push(name)
  // 用时：内容放大 4 倍，线性就是 4 倍左右，平方级是 16 倍
  const part='<a id="i1" name="i1"></a>\n\n### 标题\n\n'+'一段普通的中文正文，'.repeat(12)+'\n\n- **甲**：说明\n- 乙\n  1. 丙\n\n> 引用\n\n---\n\n'
  const cost=(part,n)=>{let best=1e9;for(let i=0;i<3;i++){const s=part.repeat(n)+i,t=performance.now();blockLex(s);best=Math.min(best,performance.now()-t)}return best}
  // 后两种全文没有真正的空行，往下找空行的写法会每块都扫到文末
  const shapes={普通:[part,500],没有空行:['# 标题\n一段文字，没有空行。$$ 不是公式\n',1500],空白行带制表符:['段落\n$$\n\t\nx_1\n\t\n$$\n\t\n',1500]}
  out.time=Object.entries(shapes).map(([name,[part,n]])=>{cost(part,n>>2);return {name,small:Math.round(cost(part,n)),large:Math.round(cost(part,n*4))}})
  return out
 },{seed,rounds,spec})
 for(const b of r.bad)console.log(JSON.stringify(b).slice(0,900))
 console.log(JSON.stringify({same:r.same,hits:r.hits,time:r.time}))
 assert.equal(r.bad.length,0);assert.deepEqual(r.loose,[])
 for(const name of ['blockquote','code','def','fences','heading','hr','html','lheading','list','newline','paragraph','table','text'])assert.ok(r.hits[name]>20,name+' 没怎么测到')
 for(const t of r.time)assert.ok(t.large<Math.max(40,t.small*8),t.name+'：切块用时不是线性增长 '+JSON.stringify(t))
})
