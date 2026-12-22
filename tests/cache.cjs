// Check or rebuild this site's offline manifest. Hash repository-normalized text
// so a Windows checkout does not cause an update on every switch of platform.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path')
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f))
const list=p=>fs.readdirSync(path.join(root,p),{withFileTypes:true}).flatMap(d=>{
  const f=p+d.name
  if(d.isDirectory())return (p||d.name==='vendor')?list(f+'/'):[]
  return d.isFile()&&f!=='sw.js'&&/\.(js|html|css|woff2?|svg|png)$/.test(f)?[f]:[]
})
const files=list('').sort(),hash=crypto.createHash('sha256')
const core=files.filter(p=>!p.includes('/languages/')&&!p.includes('/extensions/')&&!p.includes('/a11y/')&&(!p.includes('/ui/')||p.endsWith('safe.js'))&&!p.includes('/mermaid/'))
for(const f of files){
  const data=read(f)
  hash.update(f).update(/\.(js|css|html|svg)$/.test(f)?data.toString().replace(/\r\n/g,'\n'):data)
}
const sw=read('sw.js').toString().replace(/\r\n/g,'\n')
const base=sw.replace(/const core=\[[\s\S]*?\];/,'const core=MANIFEST;').replace(/const cacheName=prefix\S+;/,"const cacheName=prefix+'VERSION';")
if(!base.includes('VERSION')||!base.includes('MANIFEST'))throw Error('无法识别离线清单')
const id=hash.update(base).digest('hex').slice(0,12)
const result=base.replace('VERSION',id).replace('MANIFEST',JSON.stringify(core,null,2))
if(process.argv.includes('--write'))fs.writeFileSync(path.join(root,'sw.js'),result)
else if(result!==sw)throw Error('离线资源已改变，请先运行 node tests/cache.cjs --write')
console.log({id,offline:core.length,total:files.length})
