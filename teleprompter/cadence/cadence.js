/* =====================================================================
   Cadence: a rehearsal drawn as a score. Part of Cue, loaded only when
   someone turns it on or opens it. Uses Cue's own globals (S, P, V, R,
   G, CAD, cur, parse, toast…) and changes nothing else.
   Capture: an AudioWorklet measures pitch and loudness off the main
   thread; word timings come from voice following (or, without it, from
   the scroll position and your pauses). Nothing leaves the device.
   ===================================================================== */
(function(){
'use strict';
const A=window.CadenceAnalysis,D=window.CadenceDSP,SC=window.CadenceScore;
const BASE=new URL('cadence/',document.baseURI).href;
const DT=D.FRAME_DT,FT0=D.FRAME_T0;
const fmtDate=t=>{const d=new Date(t),n=new Date(),day=864e5,mid=new Date(n.getFullYear(),n.getMonth(),n.getDate()).getTime(),tm=d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
  return t>=mid?`Today, ${tm}`:t>=mid-day?`Yesterday, ${tm}`:d.toLocaleString([], {day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})};
const saveCfg=()=>store.set('cadence',CAD);

/* ---------------- storage: IndexedDB, separate from Cue's takes ---------------- */
let dbp=null;
function db(){if(dbp)return dbp;
  dbp=Promise.race([new Promise((res,rej)=>{if(!window.indexedDB){rej(new Error('no idb'));return}
    const rq=indexedDB.open('cue-cadence',1);
    rq.onupgradeneeded=()=>{const d=rq.result;d.createObjectStore('takes',{keyPath:'id'}).createIndex('script','scriptId');d.createObjectStore('audio')};
    rq.onsuccess=()=>{const d=rq.result;d.onversionchange=d.onclose=()=>{try{d.close()}catch(e){}dbp=null};res(d)};
    rq.onerror=()=>rej(rq.error);rq.onblocked=()=>rej(new Error('blocked'))}),
    new Promise((_,rej)=>setTimeout(()=>rej(new Error('idb timeout')),3000))]);
  dbp.catch(()=>{dbp=null});return dbp}
function tx(stores,mode,fn){return db().then(d=>new Promise((res,rej)=>{let t;try{t=d.transaction(stores,mode)}catch(e){rej(e);return}
  let out;Promise.resolve(fn(t)).then(v=>{out=v});t.oncomplete=()=>res(out);t.onerror=t.onabort=()=>rej(t.error||new Error('tx'))}))}
const rqp=r=>new Promise((res,rej)=>{r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
const putTake=t=>tx('takes','readwrite',x=>x.objectStore('takes').put(t));
const getTake=id=>tx('takes','readonly',x=>rqp(x.objectStore('takes').get(id)));
const listTakes=sid=>tx('takes','readonly',x=>rqp(sid?x.objectStore('takes').index('script').getAll(sid):x.objectStore('takes').getAll())).then(a=>a.sort((p,q)=>q.created-p.created));
const putAudio=(id,b)=>tx('audio','readwrite',x=>x.objectStore('audio').put(b,id));
const getAudio=id=>tx('audio','readonly',x=>rqp(x.objectStore('audio').get(id)));
const delTake=id=>tx(['takes','audio'],'readwrite',x=>{x.objectStore('takes').delete(id);x.objectStore('audio').delete(id)});

/* ---------------- the script as Cadence sees it ---------------- */
function scriptWords(body){
  const doc=parse(body),words=[],marks=[],tokToWord=new Map();let lastB=-1;
  doc.toks.forEach((t,ti)=>{
    if(t.k==='w'&&t.n&&t.n.length){
      if(words.length&&t.b!==lastB)words[words.length-1].bound=2;   // a new paragraph or section ends the last sentence
      lastB=t.b;tokToWord.set(ti,words.length);
      const raw=t.text,bound=/[.!?\u2026]["'\u201d\u2019)\]]*$/.test(raw)?2:/[,;:\u2014\u2013]["'\u201d\u2019)\]]*$|-$/.test(raw)?1:0;
      words.push({text:raw,syl:A.syllables(raw),bound,em:!!t.em,u:t.u})}
    else if(!words.length)return;
    else if(t.k==='t')marks.push({after:words.length-1,kind:t.dir,secs:t.secs||0});
    else if(t.k==='c'&&t.hold)marks.push({after:words.length-1,kind:'pause',secs:t.secs||S.cuePause});
    else if(t.k==='br'&&!words[words.length-1].bound)words[words.length-1].bound=1;
    else if(t.k==='h')words[words.length-1].bound=2});
  if(words.length)words[words.length-1].bound=2;
  const alignWord=ai=>{if(ai>=doc.align.length)return words.length;const w=tokToWord.get(doc.align[ai].ti);return w==null?words.length:w};
  return {words,marks,alignWord}}

/* ---------------- capture ---------------- */
const C={ctx:null,node:null,src:null,sink:null,stream:null,modP:null,micP:null,take:null,poll:0,strip:null,lastId:null,failed:false,mem:new Map()};
function ctxNow(){const c=C.ctx;if(!c)return 0;
  if(c.getOutputTimestamp){const ts=c.getOutputTimestamp();if(ts&&ts.contextTime>0&&ts.performanceTime>0)return ts.contextTime+(performance.now()-ts.performanceTime)/1000}
  return c.currentTime}
const liveMic=()=>!!(C.stream&&C.stream.getAudioTracks().some(t=>t.readyState==='live'));
const liveOf=s=>s&&s.getAudioTracks().some(t=>t.readyState==='live')?s:null;
function fail(e,msg){console.warn('Cadence',e);if(C.failed)return;C.failed=true;
  toast(msg||(e&&/audioWorklet|AudioWorklet/.test(String(e))?'Cadence needs a newer browser to measure your voice. Cue keeps working as usual.':'Cadence couldn\'t use the microphone, so this take won\'t be scored.'))}
/* Called from Cue's start button, inside the tap, so iOS lets the audio start. */
function arm(){
  if(!CAD.on)return;
  try{
    if(!C.ctx||C.ctx.state==='closed'){C.ctx=new (window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});C.modP=null}
    C.ctx.resume().catch(()=>{});
    if(!C.ctx.audioWorklet)throw new Error('no audioWorklet');
    if(!C.modP)C.modP=C.ctx.audioWorklet.addModule(BASE+'dsp.js').then(()=>C.ctx.audioWorklet.addModule(BASE+'worklet.js'));
    if(!liveMic())C.micP=openMic();
    if(C.take&&P.pos<.5&&runTime(C.take)>2)endTake('restart');   // starting again from the top is a new take
    if(!C.take)newTake();
    C.failed=false;
    Promise.all([C.modP,C.micP]).then(connect).catch(e=>{fail(e);C.modP=null});
  }catch(e){fail(e)}}
async function openMic(){
  // share a microphone Cue already has open (one capture at a time is safest on iPhone); a clone is ours to stop
  const share=liveOf(R.audio)||liveOf(G.stream);
  const st=share?new MediaStream(share.getAudioTracks().map(t=>t.clone())):await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  if(C.stream&&C.stream!==st)C.stream.getTracks().forEach(t=>t.stop());
  C.stream=st;st.getAudioTracks().forEach(t=>t.addEventListener('ended',()=>{if(C.take&&P.run&&C.stream===st){C.micP=openMic().then(connect).catch(()=>{})}}));
  if(C.node)connect();
}
function connect(){
  if(!C.take||!C.ctx||!C.stream)return;
  if(!C.node){
    const node=new AudioWorkletNode(C.ctx,'cadence-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
    node.raw={t0:null,f0:[],db:[],pcm:[],pcmN:0};
    node.port.onmessage=e=>collect(node,e.data);
    C.sink=C.sink||C.ctx.createGain();C.sink.gain.value=0;C.sink.connect(C.ctx.destination);
    node.connect(C.sink);C.node=node;C.take.node=node}
  if(!C.src||C.src.mediaStream!==C.stream){try{C.src&&C.src.disconnect()}catch(e){}
    C.src=C.ctx.createMediaStreamSource(C.stream);C.src.connect(C.node)}}
function collect(node,m){
  if(m.done){node.onDone&&node.onDone();return}
  const r=node.raw;if(r.t0==null)r.t0=m.t0;
  for(let i=0;i<m.frames.length;i+=3){r.f0.push(m.frames[i]);r.db.push(m.frames[i+2])}
  if(m.pcm&&m.pcm.length){r.pcm.push(m.pcm);r.pcmN+=m.pcm.length}}
/* The mic for Cue's own recording or level meter: a clone of ours, so only one capture runs. */
function micFor(){return liveMic()?new MediaStream(C.stream.getAudioTracks().map(t=>t.clone())):null}
function stopMic(){if(C.stream)C.stream.getTracks().forEach(t=>t.stop());C.stream=null;C.micP=null;try{C.src&&C.src.disconnect()}catch(e){}C.src=null}

function newTake(){const s=cur();
  C.take={id:uid(),scriptId:s.id,title:s.title||'',body:s.body,target:s.target||0,wpmSet:S.wpm,mode:S.mode,created:Date.now(),iv:[],voice:[],scroll:[],fillers:[],heard:new WeakMap(),recId:null,node:null}}
const runTime=t=>t.iv.reduce((a,[x,y])=>a+((y??ctxNow())-x),0);
function go(){const t=C.take;if(!t)return;const last=t.iv[t.iv.length-1];if(last&&last[1]==null)return;t.iv.push([ctxNow(),null]);startPoll();showStrip()}
function pause(){const t=C.take;if(!t)return;const last=t.iv[t.iv.length-1];if(last&&last[1]==null)last[1]=ctxNow();stopPoll();hideStrip()}
function finish(){if(!C.take)return;pause();endTake('finish')}
function close(){pause();if(C.take)endTake('close');else stopMic()}
function disable(){const t=C.take;C.take=null;stopPoll();hideStrip();if(C.node){try{C.node.port.postMessage('stop');C.node.disconnect()}catch(e){}C.node=null}stopMic();if(t)toast('Cadence is off. That take wasn\'t scored.')}
function heard(e){const t=C.take;if(!t||!P.run)return;const r=e.target||e;let seen=t.heard.get(r);if(!seen){seen=[];t.heard.set(r,seen)}
  for(let i=0;i<e.results.length;i++){const f=normTokens(e.results[i][0].transcript).filter(w=>FILLERS.has(w));
    for(let j=seen[i]||0;j<f.length;j++)t.fillers.push([ctxNow()-.5,f[j]]);if(f.length>(seen[i]||0))seen[i]=f.length}}
function startPoll(){stopPoll();let k=0;
  C.poll=setInterval(()=>{const t=C.take;if(!t)return;if(!P.run){pause();return}const ct=ctxNow();
    if(S.mode==='voice'&&V.on){const l=t.voice[t.voice.length-1];if(!l||l[1]!==V.cur)t.voice.push([ct,V.cur])}
    if(++k%5===0)t.scroll.push([ct,P.pos]);
    if(R.meta&&!t.recId)t.recId=R.meta.id;
    if(C.strip&&k%2===0)drawStrip()},50)}
function stopPoll(){clearInterval(C.poll);C.poll=0}

async function endTake(reason){
  const t=C.take;C.take=null;stopPoll();hideStrip();
  const node=t&&t.node;if(node){if(C.node===node)C.node=null;
    await new Promise(res=>{const to=setTimeout(res,700);node.onDone=()=>{clearTimeout(to);res()};try{node.port.postMessage('stop')}catch(e){res()}});
    try{if(C.src)C.src.disconnect();node.disconnect()}catch(e){}C.src=null}
  if(reason!=='restart'&&!C.take)stopMic();
  if(!t||!node||node.raw.t0==null){if(reason==='finish'&&t)toast('Cadence didn\'t hear that take, so there\'s no score.');return}
  let rec;try{rec=buildRecord(t,node.raw)}catch(e){console.error(e);rec=null}
  if(!rec){if(reason!=='restart')toast('That take was too short for Cadence to score.');return}
  await store_(rec);
  if(rec.take.recId){if(R.meta&&R.meta.id===rec.take.recId)R.meta.cadence=rec.take.id;
    try{tkTx('takes','readwrite',x=>{const s=x.objectStore('takes'),g=s.get(rec.take.recId);g.onsuccess=()=>{const m=g.result;if(m){m.cadence=rec.take.id;s.put(m)}}}).catch(()=>{})}catch(e){}}
  C.lastId=rec.take.id;
  if(reason==='finish'){const b=$('wrapScore');if(b&&P.ended)b.hidden=false}
  else toast(reason==='restart'?'Cadence kept the score of your last run.':'Cadence scored that take.',{label:'See the score',fn:()=>open(rec.take.scriptId,rec.take.id)})}
async function store_(rec){
  try{await putTake(rec.take);await putAudio(rec.take.id,rec.audio)}
  catch(e){C.mem.set(rec.take.id,rec);toast('This browser won\'t store the score, so it lasts until you close Cue.')}}

/* Cut the running parts of the capture out of the continuous stream, measure, align words. */
function buildRecord(t,raw,opts={}){
  const n=raw.f0.length;if(n<50)return null;
  const end=opts.end??ctxNow(),c0=raw.t0;
  const f0=[],db=[],parts=[],map=[],holds=[];let k0=0;
  for(const [a0,b0] of t.iv){const a=Math.max(a0,c0),b=Math.min(b0??end,c0+FT0+n*DT);if(b-a<.1)continue;
    const j0=Math.max(0,Math.ceil((a-c0-FT0)/DT)),j1=Math.min(n,Math.floor((b-c0-FT0)/DT));if(j1-j0<2)continue;
    if(k0)holds.push(k0*DT);map.push({a,b,j0,k0});
    for(let j=j0;j<j1;j++){f0.push(raw.f0[j]);db.push(raw.db[j])}
    parts.push([j0*D.HOP,Math.min(raw.pcmN,j1*D.HOP)]);k0+=j1-j0}
  const dur=f0.length*DT;if(dur<4)return null;
  const tt=ct=>{let m=map[0];for(const x of map){if(ct>=x.a)m=x}if(ct<m.a)return m.k0*DT;return (Math.min(ct,m.b)-c0)-m.j0*DT+m.k0*DT};
  const {words,marks,alignWord}=scriptWords(t.body);if(words.length<3)return null;
  const F0=Float32Array.from(f0),DB=Float32Array.from(db),segs=A.segmentsFrom(A.speechMask(DB,A.cleanPitch(F0)).mask);
  // what Cue saw while you read: the moment each word went by
  let prior=null,timing='approx';
  if(t.voice.length>=5){const ends=new Array(words.length).fill(NaN);let k=0;
    for(const [ct,ai] of t.voice){const w=alignWord(ai);for(;k<w&&k<words.length;k++)ends[k]=tt(ct)}prior={ends,kind:'voice'};timing='voice'}
  else if(t.scroll.length>=8){const ends=new Array(words.length).fill(NaN);let k=0;
    for(const [ct,pos] of t.scroll){while(k<words.length&&pos>=words[k].u+1){ends[k]=tt(ct);k++}}prior={ends,kind:'scroll'};timing='scroll'}
  const al=A.alignWords(words,segs,prior);if(!al)return null;
  const placed=Array.from(al.t0).filter(Number.isFinite).length;if(placed<3)return null;
  const pcm=new Int16Array(parts.reduce((a,[x,y])=>a+Math.max(0,y-x),0));
  {const starts=[];let a=0;for(const [x,y] of parts){starts.push(a);a+=Math.max(0,y-x)}   // where each running part lands in the joined audio
    let off=0;for(const ch of raw.pcm){const e=off+ch.length;parts.forEach(([x,y],pi)=>{const s=Math.max(x,off),z=Math.min(y,e);if(z>s)pcm.set(ch.subarray(s-off,z-off),starts[pi]+(s-x))});off=e}}
  const take={v:1,id:t.id,scriptId:t.scriptId,title:t.title,created:t.created,source:opts.source||'live',name:opts.name||'',
    dur,runTime:dur,f0:F0,db:DB,words:words.map(w=>({text:w.text,syl:w.syl,bound:w.bound,em:w.em})),marks,
    wt0:Float32Array.from(al.t0),wt1:Float32Array.from(al.t1),alignUsed:al.used,timing,lag:al.lag,holds,
    fillers:t.fillers.map(([ct,w])=>({t:tt(ct),w,src:'heard'})).filter(f=>f.t>0&&f.t<dur),
    wpmSet:t.wpmSet,mode:t.mode,target:t.target,est:quickStats(t.body,t.wpmSet).secs,recId:t.recId||null,body:t.body};
  return {take,audio:wavBlob(pcm,D.SR)}}
function wavBlob(pcm,sr){const b=new ArrayBuffer(44),v=new DataView(b),s=(o,x)=>{for(let i=0;i<x.length;i++)v.setUint8(o+i,x.charCodeAt(i))};
  s(0,'RIFF');v.setUint32(4,36+pcm.length*2,true);s(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);s(36,'data');v.setUint32(40,pcm.length*2,true);
  return new Blob([b,pcm.buffer.byteLength===pcm.length*2?pcm:pcm.slice()],{type:'audio/wav'})}

/* ---------------- an audio file as a reference, scored the same way ---------------- */
async function scoreFile(file,scriptId){
  const s=scripts.find(x=>x.id===scriptId)||cur();
  toast(`Scoring "${file.name}"…`);
  try{
    const ac=new (window.AudioContext||window.webkitAudioContext)();
    const ab=await file.arrayBuffer().then(buf=>new Promise((res,rej)=>{const p=ac.decodeAudioData(buf,res,rej);if(p&&p.then)p.then(res,rej)}));ac.close&&ac.close();
    if(ab.duration>30*60){toast('That file is over 30 minutes. Trim it and try again.');return}
    let off;try{off=new OfflineAudioContext(1,Math.ceil(ab.duration*16000),16000)}catch(e){off=new OfflineAudioContext(1,ab.length,ab.sampleRate)}
    await off.audioWorklet.addModule(BASE+'dsp.js');await off.audioWorklet.addModule(BASE+'worklet.js');
    const node=new AudioWorkletNode(off,'cadence-capture');node.raw={t0:null,f0:[],db:[],pcm:[],pcmN:0};node.port.onmessage=e=>collect(node,e.data);
    const src=off.createBufferSource();src.buffer=ab;src.connect(node);node.connect(off.destination);src.start();
    await off.startRendering();
    await new Promise(res=>{const to=setTimeout(res,1500);node.onDone=()=>{clearTimeout(to);res()};node.port.postMessage('stop')});
    const t={id:uid(),scriptId:s.id,title:s.title||'',body:s.body,target:s.target||0,wpmSet:S.wpm,mode:'file',created:Date.now(),iv:[[node.raw.t0??0,(node.raw.t0??0)+ab.duration+1]],voice:[],scroll:[],fillers:[]};
    const rec=buildRecord(t,node.raw,{end:Infinity,source:'file',name:file.name});
    if(!rec){toast('Cadence couldn\'t find enough speech in that file to line it up with this script.');return}
    await store_(rec);toast(`Scored "${file.name}". Word timings are approximate.`);
    if(VW.open&&VW.scriptId===s.id){await loadList(rec.take.id)}
  }catch(e){console.error(e);toast('Cadence couldn\'t read that file. Try an MP3, M4A or WAV.')}}

/* ---------------- live strip: a quiet pitch trace at the top of the prompter ---------------- */
function showStrip(){if(!CAD.strip||C.strip)return;const st=$('stage');if(!st)return;
  const c=document.createElement('canvas');c.className='cad-strip';c.setAttribute('aria-hidden','true');st.appendChild(c);C.strip=c;C.stripRef=0;drawStrip()}
function hideStrip(){if(C.strip){C.strip.remove();C.strip=null}}
function stripChanged(){if(CAD.strip&&C.take&&P.run)showStrip();else hideStrip()}
function drawStrip(){const c=C.strip,t=C.take,node=t&&t.node;if(!c||!node)return;const r=node.raw,n=r.f0.length;
  const dpr=Math.min(2,devicePixelRatio||1),w=c.clientWidth,h=c.clientHeight;if(!w||!h)return;
  if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)}
  const g=c.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
  const ink=getComputedStyle($('stage')).getPropertyValue('--txt').trim()||'#F4F2EC';
  if(n%50<3||!C.stripRef){const v=r.f0.slice(Math.max(0,n-1500)).filter(x=>x>0).sort((a,b)=>a-b);if(v.length>20)C.stripRef=v[v.length>>1]}
  const ref=C.stripRef||150,span=400,x0=w-64,px=x0/span,mid=h/2;
  g.globalAlpha=.25;g.strokeStyle=ink;g.lineWidth=1;g.beginPath();g.moveTo(0,mid+.5);g.lineTo(x0,mid+.5);g.stroke();
  g.globalAlpha=.75;g.lineCap='round';
  for(let i=Math.max(1,n-span);i<n;i++){const a=r.f0[i-1],b=r.f0[i];if(!(a>0&&b>0))continue;
    const ya=mid-Math.max(-9,Math.min(9,12*Math.log2(a/ref)))*(h/22),yb=mid-Math.max(-9,Math.min(9,12*Math.log2(b/ref)))*(h/22);
    g.lineWidth=.8+3*Math.max(0,Math.min(1,(r.db[i]+50)/38));g.beginPath();g.moveTo((i-1-(n-span))*px,ya);g.lineTo((i-(n-span))*px,yb);g.stroke()}
  // pace: words in the last 10 s from voice following, else syllable peaks
  let wpm=null,approx=false;const now_=ctxNow();
  if(S.mode==='voice'&&t.voice.length>1){const rec=t.voice.filter(([ct])=>now_-ct<10);if(rec.length>1){const d=rec[rec.length-1][1]-rec[0][1],dt=Math.max(3,now_-rec[0][0]);wpm=Math.round(d/dt*60)}}
  else{const lr=CadenceAnalysis.liveRate(r.f0,r.db,n,500);if(lr&&lr.syl>3){wpm=Math.round(lr.wpm);approx=true}}
  g.globalAlpha=.8;g.fillStyle=ink;g.font='600 13px "Schibsted Grotesk",system-ui,sans-serif';g.textAlign='right';g.textBaseline='middle';
  g.fillText(wpm!=null&&wpm>0?`${approx?'≈':''}${wpm} wpm`:'',w-4,mid)}

/* =====================================================================
   The score view
   ===================================================================== */
const VW={open:false,el:null,scriptId:null,takes:[],take:null,d:null,cmp:null,L:null,zoom:1,audio:null,url:null,raf:0,tab:'score',scrub:false};
function ensureView(){
  if(VW.el)return VW.el;
  const el=document.createElement('section');el.className='cad';el.id='cad';el.hidden=true;el.setAttribute('aria-label','Cadence');el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.tabIndex=-1;
  el.innerHTML=`
  <header class="cad-bar">
    <button class="sib" id="cadClose" aria-label="Close Cadence">${icon('x')}</button>
    <div class="cad-ttl"><b>Cadence</b><span id="cadScript"></span></div>
    <div class="cad-picks">
      <label class="cad-pick"><span>Take</span><select id="cadTake" aria-label="Take"></select></label>
      <label class="cad-pick"><span>Compare with</span><select id="cadCmp" aria-label="Compare with"></select></label>
    </div>
    <div class="cad-tools">
      <div class="cad-zoom" role="group" aria-label="Zoom"><button class="sib" id="cadOut" aria-label="Zoom out">${icon('minus')}</button><button class="sib" id="cadIn" aria-label="Zoom in">${icon('plus')}</button></div>
      <button class="sib" id="cadExport" aria-label="Export">${icon('export')}</button>
      <button class="sib" id="cadMore" aria-label="More">${icon('more')}</button>
    </div>
  </header>
  <div class="cad-tabs seg" role="group" aria-label="Show"><button data-tab="score" aria-pressed="true">Score</button><button data-tab="sum" aria-pressed="false">Summary</button></div>
  <div class="cad-main">
    <div class="cad-scroll" id="cadScroll"><div class="cad-score" id="cadScore" tabindex="0" role="slider" aria-label="Playback position" aria-valuemin="0" aria-valuenow="0" aria-describedby="cadKeys"></div><div class="cad-empty" id="cadEmpty" hidden></div></div>
    <aside class="cad-side" id="cadSide" aria-label="Summary"></aside>
  </div>
  <footer class="cad-play" id="cadPlay">
    <button class="play" id="cadPlayBtn" aria-label="Play">${icon('play')}</button>
    <div class="cad-time"><span id="cadNow">0:00</span><span class="cad-dur" id="cadDur">0:00</span></div>
    <p class="cad-hint" id="cadKeys">Tap or drag on the score to hear any moment. Space plays and pauses; arrow keys step two seconds.</p>
  </footer>
  <input type="file" id="cadFile" accept="audio/*,.m4a,.mp3,.wav,.aac,.ogg,.flac,.webm,video/mp4" hidden>`;
  document.body.appendChild(el);VW.el=el;
  el.querySelector('#cadClose').onclick=closeView;
  el.querySelector('#cadTake').onchange=e=>selectTake(e.target.value);
  el.querySelector('#cadCmp').onchange=e=>selectCmp(e.target.value);
  el.querySelector('#cadIn').onclick=()=>zoom(1.25);el.querySelector('#cadOut').onclick=()=>zoom(.8);
  const exportItems=()=>[{icon:'export',label:'Export score as PNG',fn:exportPNG},{icon:'export',label:'Export words as CSV',fn:()=>exportCSV('words')},{icon:'export',label:'Export pitch and level frames as CSV',fn:()=>exportCSV('frames')}];
  el.querySelector('#cadExport').onclick=e=>{if(VW.take)popMenu(e.currentTarget,exportItems())};
  el.querySelector('#cadMore').onclick=e=>popMenu(e.currentTarget,[
    ...(VW.take&&getComputedStyle(el.querySelector('#cadExport')).display==='none'?[...exportItems(),'-']:[]),
    {icon:'import',label:'Score an audio file…',fn:()=>el.querySelector('#cadFile').click()},
    {icon:'cadence',label:CAD.on?'Stop scoring takes':'Score my takes',fn:()=>{CAD.on=!CAD.on;saveCfg();if(!CAD.on)disable();window.syncCadenceUI&&syncCadenceUI();toast(CAD.on?'Cadence will score your next take.':'Cadence won\'t score new takes.');if(!VW.takes.length)renderEmpty()}},
    ...(VW.take?['-',{icon:'trash',label:'Delete this score',danger:true,fn:deleteCurrent}]:[])]);
  el.querySelector('#cadFile').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)scoreFile(f,VW.scriptId)};
  el.querySelector('.cad-tabs').addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b)setTab(b.dataset.tab)});
  el.querySelector('#cadPlayBtn').onclick=togglePlay;
  const sc=el.querySelector('#cadScore');
  sc.addEventListener('pointerdown',e=>{if(!VW.L||e.button>0)return;VW.scrub=true;sc.setPointerCapture(e.pointerId);scrubTo(e)});
  sc.addEventListener('pointermove',e=>{if(VW.scrub)scrubTo(e)});
  const up=()=>{VW.scrub=false};sc.addEventListener('pointerup',up);sc.addEventListener('pointercancel',up);
  el.addEventListener('keydown',onKey);
  el.querySelector('#cadSide').addEventListener('click',e=>{const b=e.target.closest('[data-t]');if(!b)return;seek(+b.dataset.t,true);if(matchMedia('(max-width:819px)').matches)setTab('score')});
  new ResizeObserver(()=>{if(VW.open){clearTimeout(VW.rz);VW.rz=setTimeout(renderScore,120)}}).observe(el.querySelector('#cadScroll'));
  return el}
function setTab(t){VW.tab=t;VW.el.dataset.tab=t;VW.el.querySelectorAll('.cad-tabs [data-tab]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===t))}
function onKey(e){
  if(e.target&&/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)&&e.key!=='Escape')return;
  if(document.querySelector('dialog[open]'))return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeView();return}
  if(!VW.take)return;
  if(e.key===' '&&!/BUTTON/.test(e.target.tagName)){e.preventDefault();togglePlay();return}
  if(e.target.id!=='cadScore')return;
  const t=VW.audio?VW.audio.currentTime:0;
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();seek(t+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?10:2),true)}
  else if(e.key==='Home'){e.preventDefault();seek(0,true)}else if(e.key==='End'){e.preventDefault();seek(VW.take.dur,true)}}

async function open(scriptId,takeId){
  const el=ensureView();VW.scriptId=scriptId||curId;VW.open=true;el.hidden=false;
  el.dataset.theme=S.theme;setTab(VW.tab);
  const s=scripts.find(x=>x.id===VW.scriptId);el.querySelector('#cadScript').textContent=s?(s.title||'Untitled script'):'';
  document.body.classList.add('cad-open');
  // everything behind is out of reach for keyboard and screen readers; the shared menu and toast stay live
  if(!VW.inerted){VW.back=document.activeElement;VW.inerted=[...document.body.children].filter(e=>e!==el&&e.id!=='menu'&&e.id!=='toast'&&!e.inert&&!/^(SCRIPT|STYLE|LINK)$/.test(e.tagName));VW.inerted.forEach(e=>e.inert=true)}
  el.focus({preventScroll:true});
  await loadList(takeId||null)}
function closeView(){if(!VW.open)return;VW.open=false;stopAudio();VW.el.hidden=true;document.body.classList.remove('cad-open');
  if(VW.inerted){VW.inerted.forEach(e=>e.inert=false);VW.inerted=null}
  const back=P.open?$('stage'):VW.back&&VW.back.isConnected?VW.back:null;VW.back=null;if(back)back.focus({preventScroll:true})}
async function loadList(selectId){
  let takes=[];try{takes=await listTakes(VW.scriptId)}catch(e){}
  for(const r of C.mem.values())if(r.take.scriptId===VW.scriptId&&!takes.some(t=>t.id===r.take.id))takes.unshift(r.take);
  VW.takes=takes;
  const sel=VW.el.querySelector('#cadTake'),cmp=VW.el.querySelector('#cadCmp');
  const name=t=>t.source==='file'?`File: ${t.name||'audio'} (${fmtClock(t.dur)})`:`${fmtDate(t.created)} (${fmtClock(t.dur)})`;
  sel.innerHTML=takes.map(t=>`<option value="${esc(t.id)}">${esc(name(t))}</option>`).join('');
  cmp.innerHTML='<option value="">Nothing</option>'+takes.map(t=>`<option value="${esc(t.id)}">${esc(name(t))}</option>`).join('');
  VW.el.classList.toggle('has-takes',takes.length>0);
  if(!takes.length){VW.take=null;VW.d=null;renderEmpty();return}
  const id=selectId&&takes.some(t=>t.id===selectId)?selectId:takes[0].id;sel.value=id;await selectTake(id)}
async function selectTake(id){
  stopAudio();const t=VW.takes.find(x=>x.id===id);if(!t)return;
  VW.take=t;VW.d=A.derive(t);VW.pps=0;VW.el.querySelector('#cadTake').value=id;
  if(VW.cmp&&VW.cmp.take.id===id)VW.cmp=null;
  VW.el.querySelector('#cadCmp').value=VW.cmp?VW.cmp.take.id:'';
  VW.el.querySelector('#cadCmp').querySelectorAll('option').forEach(o=>{o.disabled=o.value===id});
  VW.el.querySelector('#cadEmpty').hidden=true;VW.el.querySelector('#cadScore').hidden=false;
  VW.el.querySelector('#cadDur').textContent=fmtClock(t.dur);VW.el.querySelector('#cadNow').textContent='0:00';
  renderScore();renderSummary();
  let blob=null;try{blob=C.mem.get(id)?C.mem.get(id).audio:await getAudio(id)}catch(e){}
  if(blob){VW.url=URL.createObjectURL(blob);VW.audio=new Audio(VW.url);VW.audio.preload='auto';
    VW.audio.addEventListener('ended',()=>{setPlayIcon(false);cancelAnimationFrame(VW.raf)});VW.audio.addEventListener('pause',()=>setPlayIcon(false));VW.audio.addEventListener('play',()=>setPlayIcon(true))}
  VW.el.querySelector('#cadPlay').classList.toggle('noaudio',!blob);
  VW.el.querySelector('#cadKeys').textContent=blob?'Tap or drag on the score to hear any moment. Space plays and pauses; arrow keys step two seconds.':'This score came from a backup, so it has no audio. Tap the score to move the playhead.'}
function selectCmp(id){if(!id){VW.cmp=null}else{const t=VW.takes.find(x=>x.id===id);if(!t)return;const d=A.derive(t);VW.cmp={take:t,d,warp:A.warpMap(VW.d,d)}}renderScore();renderSummary()}
function zoom(f){VW.zoom=clamp(VW.zoom*f,.45,3.2);const sc=VW.el.querySelector('#cadScroll'),frac=sc.scrollTop/Math.max(1,sc.scrollHeight);renderScore();sc.scrollTop=frac*sc.scrollHeight}

let mctx=null;const mcache=new Map();
function measure(s,o){if(!mctx)mctx=document.createElement('canvas').getContext('2d');const k=(o.bold?'b':'')+(o.size||15)+s;let v=mcache.get(k);
  if(v==null){mctx.font=`${o.italic?'italic ':''}${o.bold?700:400} ${o.size||15}px ${SC.FAM[o.fam||'rd']}`;v=mctx.measureText(s).width;mcache.set(k,v)}return v}
/* pixels per second: enough that most neighbouring words clear each other (two rows of words help) */
function basePps(){const p=VW.d.placed,need=[];for(let i=0;i+2<p.length;i++){const dt=p[i+2].t0-p[i].t0;if(dt>.05)need.push((measure(p[i].text,{size:15,bold:p[i].em})+8)/dt)}
  need.sort((a,b)=>a-b);return clamp(need.length?need[Math.floor(need.length*.9)]:110,80,260)}
function layoutFor(width){if(!VW.pps)VW.pps=basePps();return SC.layout(VW.take,VW.d,{width,pps:VW.pps*VW.zoom,measure,cmp:VW.cmp})}
function renderScore(){if(!VW.take||!VW.open)return;
  const sc=VW.el.querySelector('#cadScroll'),box=VW.el.querySelector('#cadScore');const w=Math.max(280,sc.clientWidth-(innerWidth<560?20:44));
  mcache.clear();VW.L=layoutFor(w);
  const f=A.facts(VW.take,VW.d);
  box.innerHTML=SC.toSVG(VW.L,`Score of the take: ${fmtClock(VW.take.dur)}, about ${Math.round(f.avg)||0} words per minute, ${f.restCount} pauses. The summary describes it in words.`)+'<div class="cad-ph" id="cadPh" aria-hidden="true"><i></i></div>';
  box.style.width=VW.L.width+'px';
  placePlayhead(VW.audio?VW.audio.currentTime:VW.lastT||0)}
function placePlayhead(t,follow){if(!VW.L)return;VW.lastT=t;const p=SC.pointAt(VW.L,t),ph=VW.el.querySelector('#cadPh');if(!ph)return;
  ph.style.transform=`translate(${p.x}px,${p.y0}px)`;ph.style.height=(p.y1-p.y0)+'px';
  VW.el.querySelector('#cadNow').textContent=fmtClock(t);
  {const sc=VW.el.querySelector('#cadScore');sc.setAttribute('aria-valuetext',`${fmtClock(t)} of ${fmtClock(VW.take?VW.take.dur:0)}`);sc.setAttribute('aria-valuenow',t.toFixed(1));if(VW.take)sc.setAttribute('aria-valuemax',VW.take.dur.toFixed(1))}
  if(follow){const sc=VW.el.querySelector('#cadScroll'),top=p.y0-40,bot=p.y1+30;if(top<sc.scrollTop||bot>sc.scrollTop+sc.clientHeight)sc.scrollTo({top:Math.max(0,top-sc.clientHeight*.2),behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'})}}
function scrubTo(e){const r=VW.el.querySelector('#cadScore').getBoundingClientRect();seek(SC.timeAt(VW.L,e.clientX-r.left,e.clientY-r.top),false)}
function seek(t,follow){if(!VW.take)return;t=clamp(t,0,VW.take.dur);if(VW.audio){try{VW.audio.currentTime=t}catch(e){}}placePlayhead(t,follow)}
function setPlayIcon(on){const b=VW.el.querySelector('#cadPlayBtn');b.innerHTML=icon(on?'pause':'play');b.setAttribute('aria-label',on?'Pause':'Play');b.classList.toggle('on',on)}
function togglePlay(){const a=VW.audio;if(!a){toast('This score has no audio to play.');return}
  if(a.paused){if(a.currentTime>=VW.take.dur-.05)a.currentTime=0;a.play().catch(()=>toast('Couldn\'t play the audio.'));const tick=()=>{if(a.paused)return;placePlayhead(a.currentTime,true);VW.raf=requestAnimationFrame(tick)};tick()}
  else a.pause()}
function stopAudio(){cancelAnimationFrame(VW.raf);if(VW.audio){VW.audio.pause();VW.audio.removeAttribute('src');VW.audio=null}if(VW.url){URL.revokeObjectURL(VW.url);VW.url=null}if(VW.el)setPlayIcon(false)}

function renderEmpty(){const e=VW.el.querySelector('#cadEmpty');e.hidden=false;VW.el.querySelector('#cadScore').hidden=true;VW.el.querySelector('#cadSide').innerHTML='';
  VW.el.querySelector('#cadScore').innerHTML='';
  e.innerHTML=`<div class="cad-intro">
    ${introStaff()}
    <h2>Your delivery, written out like music</h2>
    <p>Read this script in the prompter and Cadence writes down how you said it: your pitch above the words, a rest wherever you paused, how fast you went, and where you matched the stresses, rises, falls and breaths you marked.</p>
    <p class="meta">It listens on this device. Nothing is uploaded.</p>
    <label class="sw"><span>Score my takes<small>Turn it off any time in the prompter's settings.</small></span><input type="checkbox" id="cadOn" ${CAD.on?'checked':''}></label>
    <div class="cad-introacts"><button class="btn go" id="cadStart">${icon('play')}Read it in the prompter</button><button class="btn" id="cadFileBtn">${icon('import')}Score an audio file</button></div>
  </div>`;
  e.querySelector('#cadOn').onchange=ev=>{CAD.on=ev.target.checked;saveCfg();if(!CAD.on)disable();window.syncCadenceUI&&syncCadenceUI()};
  e.querySelector('#cadStart').onclick=()=>{if(!CAD.on){CAD.on=true;saveCfg();window.syncCadenceUI&&syncCadenceUI()}closeView();if(!P.open){if(curId!==VW.scriptId)openScript(VW.scriptId);startPrompter()}};
  e.querySelector('#cadFileBtn').onclick=()=>VW.el.querySelector('#cadFile').click()}
function introStaff(){return `<svg class="cad-introsvg" viewBox="0 0 320 70" aria-hidden="true">${[0,1,2,3,4].map(i=>`<line x1="0" x2="320" y1="${12+i*10}" y2="${12+i*10}" style="stroke:var(--cad-ink)" opacity=".2"/>`).join('')}
  <path d="M8 34 C30 30 44 22 62 26 S90 40 104 33 L108 33 C120 30 126 42 140 39" style="fill:none;stroke:var(--cad-ink)" stroke-width="3" stroke-linecap="round"/>
  <path d="M156 32a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0Z M158.8 34 Q162 33.8 164.6 29.4 L160.6 46" style="fill:var(--cad-ink);stroke:var(--cad-ink)" stroke-width="1.4"/>
  <path d="M180 36 C196 28 210 26 226 30 S256 44 270 38 L312 22" style="fill:none;stroke:var(--cad-ink)" stroke-width="2" stroke-linecap="round"/>
  <path d="M60 4 L70 7.5 L60 11" style="fill:none;stroke:var(--cad-cue)" stroke-width="1.7" stroke-linecap="round"/>
  <path d="M302 9 l8 -8 m-4 0 h4 v4" style="fill:none;stroke:var(--cad-rise)" stroke-width="1.7" stroke-linecap="round"/></svg>`}

/* ---------------- summary in plain sentences ---------------- */
function quote(ws,n=5){const a=ws.slice(0,n).map(w=>w.text).join(' ').replace(/[,;:]$/,'');return `“${esc(a)}${ws.length>n?'…':''}”`}
const at=(t,html)=>`<button class="cad-at" data-t="${t.toFixed(2)}">${html}</button>`;
const r0=v=>Math.round(v);
function renderSummary(){const t=VW.take,d=VW.d,f=A.facts(t,d),side=VW.el.querySelector('#cadSide');
  const P_=[];const sec=(h,ps)=>{if(ps.length)P_.push(`<section><h3>${h}</h3>${ps.map(p=>`<p>${p}</p>`).join('')}</section>`)};
  // pace
  const pace=[];
  if(Number.isFinite(f.avg)){pace.push(`You averaged <b>${r0(f.avg)} words per minute</b> counting the pauses${t.source==='file'?'':`, against ${t.wpmSet} in your pace setting`}.`+(Number.isFinite(f.min)&&f.max-f.min>=8?` Within sentences you ran from ${r0(f.min)} to ${r0(f.max)}.`:''))
    if(f.fast&&f.slow&&f.fast!==f.slow)pace.push(`Fastest: ${at(f.fast.t0,quote(f.fast.placed))} at ${r0(f.fast.wpm)}. Slowest: ${at(f.slow.t0,quote(f.slow.placed))} at ${r0(f.slow.wpm)}.`)}
  sec('Pace',pace);
  // pauses
  const pz=[];
  if(f.restCount){const lw=f.longest&&d.placed.find(w=>w.t0>=f.longest.t1-.05);
    pz.push(`You paused ${f.restCount===1?'once':f.restCount+' times'} for a quarter second or more, ${f.restTotal.toFixed(1)} s in all. The longest was ${at(f.longest.t0,f.longest.d.toFixed(1)+' s')}${lw?` before ${quote([lw,...d.placed.filter(x=>x.k>lw.k).slice(0,3)],4)}`:''}.`)}
  else pz.push('You didn\'t pause for a quarter second or more anywhere.');
  if(f.run&&f.run.words.length)pz.push(`Your longest run without a pause was ${at(f.run.t0,f.run.d.toFixed(1)+' s')}, ${f.run.words.length} words from ${quote(f.run.words,4)}.`);
  sec('Pauses',pz);
  // pitch
  const pi=[];
  pi.push(`Your voice centred on ${r0(f.ref)} Hz`+(Number.isFinite(f.spreadMed)?` and moved across about ${f.spreadMed.toFixed(0)} semitones in a typical sentence.`:'.'));
  if(f.mono.length){const m=f.mono[0],ws=d.placed.slice(m.a,m.b+1);
    pi.push(`It stayed within ${Math.max(1,Math.round(m.spread))} semitone${Math.round(m.spread)===1?'':'s'} for ${(m.t1-m.t0).toFixed(0)} s from ${at(m.t0,quote(ws,4))}, ${f.mono.length>1?`the flattest of ${f.mono.length} level stretches`:'the one level stretch'}. It's marked under the staff.`)}
  else pi.push(`No stretch of ${A.MONO_SECS} seconds or more stayed level.`);
  sec('Pitch',pi);
  // fillers
  const fl=[];
  if(f.fillers){const heardN=d.fillers.filter(x=>x.src==='heard').length,soundN=f.fillers-heardN;
    fl.push(`${f.fillers===1?'One filler':f.fillers+' fillers'}, about ${f.fpm.toFixed(1)} a minute${soundN&&heardN?`: ${heardN} heard as words and ${soundN} that sound like “um”`:soundN?', judged by sound (a short, flat “um” between phrases)':''}. First at ${at(d.fillers[0].t,fmtClock(d.fillers[0].t))}.`)}
  else fl.push(`No fillers detected.${t.mode==='voice'?' Speech recognition often leaves out “um”, so treat a zero as a good sign, not proof.':''}`);
  sec('Fillers',fl);
  // length
  const ln=[];const tg=t.target||0,ref=tg||t.est;
  if(ref){const diff=f.runTime-ref;ln.push(`The take ran ${fmtLong(f.runTime)}, ${Math.abs(diff)<5?'right on':fmtLong(Math.abs(diff))+(diff>0?' over':' under')} ${tg?`your ${fmtClock(tg)} target`:`Cue's estimate of ${fmtClock(t.est)} for this script at ${t.wpmSet} wpm`}.`)}
  else ln.push(`The take ran ${fmtLong(f.runTime)}.`);
  sec('Length',ln);
  // against the script
  const sc=[];const line=(x,noun,verb)=>x.n?`${x.ok} of ${x.n} ${noun} ${verb}.`:'';
  const s1=[line(f.stress,'stressed words','stood out'),line(f.tone,'rises and falls','went the way they\'re marked'),line(f.rest,'breath and pause marks','had a pause')].filter(Boolean);
  if(s1.length){sc.push(s1.join(' '));const miss=[...f.stress.miss,...f.tone.miss,...f.rest.miss].sort((a,b)=>a.t-b.t);
    if(miss.length)sc.push('Not delivered: '+miss.slice(0,8).map(c=>at(c.t,`${esc(d.words[c.k].text)} <span class="cad-k">(${{stress:'stress',up:'rise',down:'fall',breath:'breath',pause:'pause'}[c.kind]}: ${esc(c.how)})</span>`)).join(', ')+(miss.length>8?`, and ${miss.length-8} more.`:'.'))}
  else sc.push('This script has no stress, rise, fall, breath or pause marks to check against. Add them in the editor and the next take is checked.');
  sec('Against the script',sc);
  // comparison
  if(VW.cmp){const g=A.facts(VW.cmp.take,VW.cmp.d),c=[];const nm=VW.cmp.take.source==='file'?`the file`:`the take from ${fmtDate(VW.cmp.take.created)}`;
    if(Number.isFinite(f.avg)&&Number.isFinite(g.avg))c.push(`Against ${nm}: ${Math.abs(f.avg-g.avg)<3?'about the same pace':`${r0(Math.abs(f.avg-g.avg))} words per minute ${f.avg>g.avg?'faster':'slower'}`}, ${f.restCount} pauses to ${g.restCount}, and ${Math.abs(f.runTime-g.runTime)<2?'the same length':fmtLong(Math.abs(f.runTime-g.runTime))+(f.runTime>g.runTime?' longer':' shorter')}.`);
    c.push(`Its pitch is the dashed line, lined up word by word with this take${VW.cmp.take.timing==='approx'||t.timing==='approx'?' (approximately)':''}. Both are drawn around each voice's own centre.`);
    sec('Compared',c)}
  // where the timings came from
  const note=t.timing==='voice'?'Word timings come from voice following, lined up with your pauses.':t.timing==='scroll'?'Voice following was off, so word timings are approximate: placed from the scroll position and your pauses.':'Word timings are approximate: the words are spread over the speech in proportion to their syllables, split at the pauses.';
  const skipped=d.skipped?` ${d.skipped===1?'One word wasn\'t':d.skipped+' words weren\'t'} heard and ${d.skipped===1?'is':'are'} left out.`:'';
  // keep a jump link and the punctuation after it together, so a comma never starts a line
  side.innerHTML=P_.join('').replace(/(<button class="cad-at"[^>]*>[\s\S]*?<\/button>[,.;:!?”)]+)/g,'<span class="cad-nw">$1</span>')+`<p class="cad-note">${note}${skipped} Line weight shows loudness relative to the rest of the take; the microphone evens out slow changes.</p>`+legend()}
function legend(){const row=(svg,txt)=>`<li><svg viewBox="0 0 40 20" aria-hidden="true">${svg}</svg><span>${txt}</span></li>`;
  return `<section class="cad-legend"><h3>Reading the score</h3><ul>
  ${row('<line x1="0" x2="40" y1="6" y2="6" style="stroke:var(--cad-ink)" opacity=".2"/><line x1="0" x2="40" y1="14" y2="14" style="stroke:var(--cad-ink)" opacity=".2"/><path d="M2 12 C10 12 14 5 22 7 S34 12 38 9 L38 11 C34 14 26 11 22 10 S10 15 2 13Z" style="fill:var(--cad-ink)"/>','Pitch: higher on the staff is higher, three semitones a space. Thicker is louder.')}
  ${row('<path d="M14.1 6a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0Z" style="fill:var(--cad-ink)"/><path d="M16.8 8 Q20 7.8 22.6 3.4 L18.6 18" style="fill:none;stroke:var(--cad-ink)" stroke-width="1.4"/><rect x="28" y="6" width="10" height="4.5" style="fill:var(--cad-ink)"/>','Rests: a pause of a quarter second or more, longer rests drawn wider, with the length above.')}
  ${row('<path d="M0 18 L0 12 C8 9 14 6 20 8 S32 13 40 10 L40 18Z" style="fill:var(--cad-ink)" opacity=".13"/><path d="M0 12 C8 9 14 6 20 8 S32 13 40 10" style="fill:none;stroke:var(--cad-ink)" stroke-width="1.1" opacity=".6"/><line x1="0" x2="40" y1="11" y2="11" style="stroke:var(--cad-mute)" stroke-dasharray="2 3"/>','Pace band: words per minute. The dotted line is your pace setting.')}
  ${row('<path d="M6 6.2 L17 10 L6 13.8" style="fill:none;stroke:var(--cad-cue)" stroke-width="1.7" stroke-linecap="round"/><path d="M24 6.2 L35 10 L24 13.8" style="fill:none;stroke:var(--cad-cue)" stroke-width="1.7" stroke-dasharray="1.6 2.2" stroke-linecap="round"/>','Marks from your script. Solid: delivered. Dotted: not delivered.')}
  ${row('<path d="M8 6 L14 12 M14 6 L8 12" style="stroke:var(--cad-ink)" stroke-width="1.6" stroke-linecap="round"/><text x="22" y="14" font-size="11" font-style="italic" style="fill:var(--cad-mute)">um</text>','A filler.')}
  ${row('<path d="M0 12 C10 4 20 4 40 10" style="fill:none;stroke:var(--cad-cmp)" stroke-width="1.4" stroke-dasharray="4 3"/>','The take you compare with.')}
  </ul></section>`}

/* ---------------- export ---------------- */
function fileBase(){const t=VW.take;return `${(t.title||'take').replace(/[^\w\- ]+/g,'').trim()||'take'} cadence ${new Date(t.created).toISOString().slice(0,10)}`}
function share(name,blob){const file=new File([blob],name,{type:blob.type});
  if((isIOS||coarse)&&navigator.canShare&&navigator.canShare({files:[file]})){navigator.share({files:[file]}).catch(e=>{if(e.name!=='AbortError')download(name,blob)});return}
  download(name,blob)}
function exportCSV(kind){const csv=kind==='words'?A.wordsCSV(VW.take,VW.d):A.framesCSV(VW.d);share(`${fileBase()} ${kind}.csv`,new Blob([csv],{type:'text/csv'}));toast(kind==='words'?'Exported the words as CSV':'Exported the frames as CSV')}
async function exportPNG(){
  if(document.fonts)await document.fonts.ready;
  const L=layoutFor(1400),cs=getComputedStyle(VW.el),get=k=>cs.getPropertyValue('--cad-'+k).trim();
  const colors={ink:get('ink'),mute:get('mute'),cue:get('cue'),tone:get('tone'),rise:get('rise'),fall:get('fall'),cmp:get('cmp'),bg:get('bg')};
  const head=84,pad=36,scale=2,W=L.width+pad*2,H=L.height+head+pad;
  const c=document.createElement('canvas');c.width=W*scale;c.height=H*scale;const g=c.getContext('2d');g.scale(scale,scale);
  g.fillStyle=colors.bg;g.fillRect(0,0,W,H);
  const t=VW.take,f=A.facts(t,VW.d);
  g.fillStyle=colors.ink;g.font=`700 24px ${SC.FAM.ui}`;g.fillText(t.title||'Untitled script',pad,pad+16);
  g.fillStyle=colors.mute;g.font=`400 14px ${SC.FAM.ui}`;
  g.fillText(`${t.source==='file'?'Audio file '+(t.name||''):'Take of '+new Date(t.created).toLocaleString([], {dateStyle:'medium',timeStyle:'short'})}. ${fmtLong(t.dur)}, about ${Math.round(f.avg)||0} words per minute, ${f.restCount} pauses.`,pad,pad+40);
  SC.toCanvas(g,L,colors,pad,head);
  c.toBlob(b=>{if(!b){toast('Couldn\'t make the image.');return}share(`${fileBase()}.png`,b);toast('Exported the score as PNG')},'image/png')}

async function deleteCurrent(){const t=VW.take;if(!t)return;if(!confirm('Delete this score and its audio? This can\'t be undone.'))return;
  try{await delTake(t.id)}catch(e){}C.mem.delete(t.id);if(VW.cmp&&VW.cmp.take.id===t.id)VW.cmp=null;toast('Score deleted');await loadList(null)}

/* ---------------- backup: measurements only (audio stays out, it's large) ---------------- */
function b64(u8){let s='';for(let i=0;i<u8.length;i+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));return btoa(s)}
function unb64(s){const b=atob(s),u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u}
const packF=(a,mul)=>b64(new Uint8Array(Int16Array.from(a,v=>Number.isFinite(v)?Math.max(-32767,Math.min(32767,Math.round(v*mul))):-32768).buffer));
const unpackF=(s,mul)=>Float32Array.from(new Int16Array(unb64(s).buffer),v=>v===-32768?NaN:v/mul);
async function exportBackup(){let all=[];try{all=await listTakes(null)}catch(e){return null}
  return {v:1,takes:all.map(t=>({...t,f0:packF(t.f0,10),db:packF(t.db,100),wt0:packF(t.wt0,100),wt1:packF(t.wt1,100),alignUsed:t.alignUsed?Array.from(t.alignUsed):null,packed:1}))}}
async function importBackup(c){if(!c||!Array.isArray(c.takes))return 0;let n=0;
  for(const p of c.takes){try{if(!p||typeof p.id!=='string'||!p.packed)continue;if(await getTake(p.id))continue;
    const t={...p,f0:unpackF(p.f0,10).map(v=>v>0?v:0),db:unpackF(p.db,100),wt0:unpackF(p.wt0,100),wt1:unpackF(p.wt1,100),alignUsed:p.alignUsed?Uint8Array.from(p.alignUsed):null};delete t.packed;
    await putTake(t);n++}catch(e){}}
  return n}

window.Cadence={arm,go,pause,finish,close,disable,heard,micFor,open,closeView,stripChanged,exportBackup,importBackup,
  isOpen:()=>VW.open,lastId:()=>C.lastId,capturing:()=>!!C.take,_test:{buildRecord,scriptWords,C,VW,store_}};
})();
