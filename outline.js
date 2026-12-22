onmessage=async({data:{blob,encoding}})=>{
    const wide=encoding.startsWith('utf-16'),le=encoding.endsWith('le');
    const d=new TextDecoder(encoding);
    let start=0,line=[],count=0,last=-1,headings=[];
    for(let pos=0;pos<blob.size;pos+=524288){
        const a=new Uint8Array(await blob.slice(pos,pos+524288).arrayBuffer());
        for(let i=0;i<a.length;i+=wide?2:1){
            const newline=wide?(a[i]===(le?10:0)&&a[i+1]===(le?0:10)):a[i]===10;
            if(!newline){if(line.length<320){line.push(a[i]);if(wide)line.push(a[i+1])}}
            if(newline||pos+i+(wide?2:1)>=blob.size){
                if(count<10000&&line.includes(35)){
                    const m=/^ {0,3}#{1,6}\s+(.+)/.exec(d.decode(new Uint8Array(line)));
                    if(m){headings.push({pos:start,text:m[1].slice(0,80)});count++}
                }
                start=pos+i+(wide?2:1);line.length=0;
            }
        }
        const percent=Math.floor((pos+a.length)*100/blob.size);
        if(percent!==last||headings.length>=500){postMessage({percent,headings});headings=[];last=percent}
    }
};
