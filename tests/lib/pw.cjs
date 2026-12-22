// Run the existing browser checks with Playwright's isolated Chromium profile.
const fs=require('node:fs'),pw=require(process.env.MDR_PLAYWRIGHT||'playwright');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const RUN_PREFIX='mdr-pw-'+process.pid;
async function open(w,h,scale){
 const browser=await pw.chromium.launch({proxy:process.env.HTTPS_PROXY?{server:process.env.HTTPS_PROXY,bypass:'127.0.0.1,localhost'}:undefined});
 const p=await browser.newPage({viewport:{width:w,height:h},deviceScaleFactor:scale||2,isMobile:w<900,hasTouch:true,serviceWorkers:'block'});
 const session=await p.context().newCDPSession(p),send=(name,params={})=>session.send(name,params);
 const errors=[],beforeunloads=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.on('dialog',async d=>{beforeunloads.push(d.type());await d.accept()});
 await send('Page.enable');await send('Runtime.enable');
 const ev=async expression=>{
    const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw Error('EVAL '+r.exceptionDetails.exception?.description);
    return r.result.value;
 };
 const goto=async url=>{await p.goto(url);await p.evaluate(()=>window.libraryReady);await sleep(120)};
 const close=()=>browser.close();
 const shot=path=>p.screenshot({path,fullPage:true}),vshot=path=>p.screenshot({path});
 return {ev,goto,send,errors,beforeunloads,close,shot,vshot};
}
module.exports={open,sleep,RUN_PREFIX};
