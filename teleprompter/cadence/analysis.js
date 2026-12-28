/* Cadence analysis: turns 20 ms frames (pitch, level) plus what Cue knows about the script into
   rests, word timings, pace, script checks and a plain-language summary. Pure functions, no DOM. */
(function(root){
'use strict';
const DT=0.02,FT0=0.02;            // frame spacing and time of frame 0 (window centre)
const MIN_REST=0.25;                // a silence this long counts as a rest
const MONO_ST=3,MONO_SECS=5;        // flatter than 3 semitones (10th–90th percentile) for 5 s or more
const ft=i=>FT0+i*DT, fi=t=>Math.round((t-FT0)/DT);

function sorted(a){return Array.from(a).filter(Number.isFinite).sort((x,y)=>x-y)}
function q(s,p){if(!s.length)return NaN;const i=(s.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i);return s[lo]+(s[hi]-s[lo])*(i-lo)}
function pct(a,p){return q(sorted(a),p)}
const semi=(f,ref)=>12*Math.log2(f/ref);

/* ---------- pitch clean-up: median of 5, drop blips, fix octave jumps ---------- */
function cleanPitch(f0){
  const n=f0.length,m=new Float32Array(n);
  for(let i=0;i<n;i++){if(!(f0[i]>0))continue;const w=[];for(let k=i-2;k<=i+2;k++)if(k>=0&&k<n&&f0[k]>0)w.push(f0[k]);w.sort((a,b)=>a-b);m[i]=w[w.length>>1]}
  for(let i=0;i<n;){if(!(m[i]>0)){i++;continue}let j=i;while(j<n&&m[j]>0)j++;if(j-i<3)for(let k=i;k<j;k++)m[k]=0;i=j}
  const out=Float32Array.from(m);
  for(let i=0;i<n;i++){if(!(m[i]>0))continue;const w=[];for(let k=Math.max(0,i-25);k<=Math.min(n-1,i+25);k++)if(m[k]>0)w.push(m[k]);
    w.sort((a,b)=>a-b);const med=w[w.length>>1],r=m[i]/med;if(r>1.8)out[i]=m[i]/2;else if(r<.56)out[i]=m[i]*2}
  return out}

/* ---------- speech and rests ---------- */
function speechMask(db,f0){
  const s=sorted(db),floor=q(s,.1),peak=q(s,.97),thr=floor+Math.max(6,.28*(peak-floor));
  const mask=new Uint8Array(db.length);for(let i=0;i<db.length;i++)mask[i]=(db[i]>thr||(f0[i]>0&&db[i]>floor+4))?1:0;
  return {mask,floor,peak,thr}}
/* Speech runs as time intervals. A frame's window is 40 ms, so speech edges are taken at the first and
   last speech frame centres shifted 10 ms inward, which is unbiased for sharp edges. */
function segmentsFrom(mask,minRest=MIN_REST,minSpeech=.06){
  const runs=[];let i=0;const n=mask.length;
  while(i<n){if(!mask[i]){i++;continue}let j=i;while(j<n&&mask[j])j++;runs.push({t0:ft(i)+.01-.01*(i===0?1:0),t1:ft(j-1)-.01+.01*(j===n?1:0)});i=j}
  for(const r of runs)if(r.t1<r.t0)r.t1=r.t0;
  const out=[];for(const r of runs){const p=out[out.length-1];if(p&&r.t0-p.t1<minRest)p.t1=r.t1;else out.push({...r})}
  return out.filter(r=>r.t1-r.t0>=minSpeech)}
function restsFrom(segs){const r=[];for(let k=1;k<segs.length;k++){const a=segs[k-1].t1,b=segs[k].t0;if(b-a>=MIN_REST)r.push({t0:a,t1:b,d:b-a})}return r}

/* ---------- syllables, for spreading words across a phrase ---------- */
function syllables(w){w=String(w).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9']/g,'');if(!w)return 1;
  if(/^\d+$/.test(w))return Math.max(1,Math.round(w.length*1.6));
  w=w.replace(/'/g,'').replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/,'').replace(/^y/,'');
  const m=w.match(/[aeiouy]{1,2}/g);return Math.max(1,m?m.length:1)}

/* ---------- word alignment ----------
   Words are assigned, in order, to the speech runs between rests. Each assignment is scored by how
   well the run's length fits the words' syllables at the take's own rate, by whether the split falls on
   punctuation, and (when Cue was following your voice or scrolling) by how near the run ends to when
   Cue saw that word go by. Cue's breath and pause marks are not rewarded, so checking them stays fair.
   Inside a run, words share the time in proportion to their syllables. */
const BOUND_COST=[1.0,.3,0],SKIP_WORD=1.4,SKIP_SEG=1.6,RATE_W=3,MAXW=70;
function alignOnce(words,segs,pe,sigma){
  const N=words.length,S=segs.length;if(!N||!S)return null;
  const cw=new Float64Array(N+1);for(let k=0;k<N;k++)cw[k+1]=cw[k]+words[k].syl+.35;
  const Dsp=segs.reduce((a,s)=>a+s.t1-s.t0,0),r=Dsp/cw[N];
  // expected words consumed before each run: from the prior where there is one, else by speech time
  const exp=new Float64Array(S+1);let acc=0;
  const havePrior=pe&&pe.some(Number.isFinite);
  for(let s=0;s<=S;s++){
    if(havePrior){const t=s<S?segs[s].t0:Infinity;let c=0;for(let k=0;k<N;k++)if(Number.isFinite(pe[k])&&pe[k]<t)c=k+1;exp[s]=c}
    else exp[s]=N*acc/Dsp;
    if(s<S)acc+=segs[s].t1-segs[s].t0}
  for(let band=havePrior?28:Math.max(30,Math.round(N*.25));;band*=2){
    const W=N+1,dp=new Float64Array((S+1)*W).fill(Infinity),bk=new Int32Array((S+1)*W).fill(-1);dp[0]=0;
    const lo=s=>Math.max(0,Math.floor(exp[s]-band)),hi=s=>Math.min(N,Math.ceil(exp[s]+band));
    for(let s=0;s<=S;s++){const a=s===0?0:lo(s),b=s===S?N:hi(s);
      for(let i=a;i<=b;i++){const c=dp[s*W+i];if(c===Infinity)continue;
        if(i<N){const v=c+SKIP_WORD;if(v<dp[s*W+i+1]){dp[s*W+i+1]=v;bk[s*W+i+1]=s*W+i}}
        if(s===S)continue;
        const sg=segs[s],d=sg.t1-sg.t0;
        {const v=c+SKIP_SEG*(d+.2);if(v<dp[(s+1)*W+i]){dp[(s+1)*W+i]=v;bk[(s+1)*W+i]=s*W+i}}
        for(let j=i+1;j<=Math.min(N,i+MAXW);j++){
          const ratio=d/((cw[j]-cw[i])*r);if(ratio<.25)break;
          const lr=Math.log(ratio);let v=c+RATE_W*lr*lr*Math.min(1.5,d+.3)+(ratio>3||ratio<.33?5:0);
          if(j<N)v+=BOUND_COST[words[j-1].bound||0];
          if(pe&&Number.isFinite(pe[j-1])){const z=(sg.t1-pe[j-1])/sigma;v+=.5*z*z}
          const at=(s+1)*W+j;if(v<dp[at]){dp[at]=v;bk[at]=s*W+i}}}}
    const end=S*W+N;
    if(dp[end]===Infinity){if(band>=N)return null;continue}
    // backtrack
    const t0=new Float64Array(N).fill(NaN),t1=new Float64Array(N).fill(NaN),seg=new Int32Array(N).fill(-1),used=new Uint8Array(S);
    let at=end;
    while(at>0){const p=bk[at];if(p<0)break;const s1=Math.floor(at/W),i1=at%W,s0=Math.floor(p/W),i0=p%W;
      if(s1===s0+1&&i1>i0){const sg=segs[s0],Wt=cw[i1]-cw[i0],d=sg.t1-sg.t0;used[s0]=1;
        for(let k=i0;k<i1;k++){t0[k]=sg.t0+(cw[k]-cw[i0])/Wt*d;t1[k]=k===i1-1?sg.t1:sg.t0+(cw[k+1]-cw[i0])/Wt*d;seg[k]=s0}}
      at=p}
    return {t0,t1,seg,used,cost:dp[end]}}
}
/* prior: {ends:[time each word was seen, or NaN], kind:'voice'|'scroll'}. The lag between saying a word
   and Cue seeing it is unknown, so try a range and keep the best fit. */
function alignWords(words,segs,prior){
  if(!prior||!prior.ends||!prior.ends.some(Number.isFinite)){const a=alignOnce(words,segs,null,1);return a&&{...a,lag:null}}
  const lags=prior.kind==='voice'?[.1,.3,.5,.7,.9,1.1,1.4,1.8]:[-1,-.5,0,.5,1,1.5,2,2.5],sigma=prior.kind==='voice'?.9:2;
  let best=null;
  for(const L of lags){const pe=prior.ends.map(t=>Number.isFinite(t)?t-L:NaN);const a=alignOnce(words,segs,pe,sigma);if(a&&(!best||a.cost<best.cost))best={...a,lag:L}}
  return best}

/* ---------- pace ---------- */
function paceCurve(t0s,lastEnd,step=.25,win=6){
  const on=t0s.filter(Number.isFinite).sort((a,b)=>a-b);if(on.length<3)return [];
  const first=on[0],out=[];
  for(let t=first;t<=lastEnd+1e-9;t+=step){const a=Math.max(first,t-win/2),b=Math.min(lastEnd,t+win/2);if(b-a<2){continue}
    let n=0;for(const x of on)if(x>=a&&x<b)n++;out.push({t,wpm:n/(b-a)*60})}
  return out}
function rateOf(ws){const a=ws.filter(w=>Number.isFinite(w.t0));if(a.length<2)return NaN;const span=a[a.length-1].t1-a[0].t0;return span>0?a.length/span*60:NaN}

/* ---------- per-word measures ---------- */
function wordStats(w,f0,db,ref){
  const i0=Math.max(0,fi(w.t0)),i1=Math.min(f0.length-1,fi(w.t1));const ps=[];let dmax=-Infinity;
  for(let i=i0;i<=i1;i++){if(f0[i]>0)ps.push(semi(f0[i],ref));if(db[i]>dmax)dmax=db[i]}
  const sp=ps.slice().sort((a,b)=>a-b);
  return {st:ps.length?ps.reduce((a,b)=>a+b,0)/ps.length:NaN,stMax:sp.length?q(sp,.9):NaN,db:dmax,hz:ps.length?ref*Math.pow(2,(ps.reduce((a,b)=>a+b,0)/ps.length)/12):NaN}}
function slopeSt(f0,ref,a,b){const pts=[];for(let i=Math.max(0,fi(a));i<=Math.min(f0.length-1,fi(b));i++)if(f0[i]>0)pts.push(semi(f0[i],ref));
  if(pts.length<4)return NaN;const k=Math.max(2,Math.round(pts.length/4));
  const head=pts.slice(0,k).reduce((x,y)=>x+y,0)/k,tail=pts.slice(-k).reduce((x,y)=>x+y,0)/k;return tail-head}

/* ---------- everything a score and summary need ---------- */
function derive(take){
  const f0=cleanPitch(take.f0),db=take.db,dur=take.dur;
  const voiced=sorted(Array.from(f0).filter(v=>v>0)),ref=voiced.length?q(voiced,.5):150;
  const sm=speechMask(db,f0),segs=segmentsFrom(sm.mask),rests=restsFrom(segs);
  const words=take.words.map((w,k)=>({...w,k,t0:take.wt0?take.wt0[k]:NaN,t1:take.wt1?take.wt1[k]:NaN}));
  const placed=words.filter(w=>Number.isFinite(w.t0));
  const sp=sorted(Array.from(db).filter((v,i)=>sm.mask[i]));const dbLo=q(sp,.1),dbHi=q(sp,.95);
  for(const w of placed)Object.assign(w,wordStats(w,f0,db,ref));
  const lastEnd=placed.length?placed[placed.length-1].t1:dur,firstStart=placed.length?placed[0].t0:0;
  const pace=paceCurve(placed.map(w=>w.t0),lastEnd);
  // sentences
  const sents=[];let cur=[];for(const w of words){cur.push(w);if(w.bound===2){sents.push(cur);cur=[]}}if(cur.length)sents.push(cur);
  const sentInfo=sents.map(ws=>{const p=ws.filter(w=>Number.isFinite(w.t0));const r=p.length>=6?rateOf(p):NaN;
    let spread=NaN;if(p.length){const a=p[0].t0,b=p[p.length-1].t1,ps=[];for(let i=fi(a);i<=fi(b)&&i<f0.length;i++)if(i>=0&&f0[i]>0)ps.push(semi(f0[i],ref));if(ps.length>=10){const s=ps.sort((x,y)=>x-y);spread=q(s,.9)-q(s,.1)}}
    return {words:ws,placed:p,wpm:r,spread,t0:p.length?p[0].t0:NaN,t1:p.length?p[p.length-1].t1:NaN}});
  // monotone stretches: windows of at least MONO_SECS of speech whose pitch spread stays under MONO_ST
  const mono=[];
  for(let a=0;a<placed.length;a++){let b=a;while(b<placed.length&&placed[b].t1-placed[a].t0<MONO_SECS)b++;if(b>=placed.length)break;
    const ta=placed[a].t0,tb=placed[b].t1,ps=[];for(let i=Math.max(0,fi(ta));i<=Math.min(f0.length-1,fi(tb));i++)if(f0[i]>0)ps.push(semi(f0[i],ref));
    if(ps.length<(tb-ta)/DT*.25)continue;const s=ps.sort((x,y)=>x-y),spread=q(s,.9)-q(s,.1);
    if(spread<MONO_ST){const last=mono[mono.length-1];if(last&&ta<=last.t1){last.t1=Math.max(last.t1,tb);last.b=Math.max(last.b,b);last.spread=Math.max(last.spread,spread)}else mono.push({a,b,t0:ta,t1:tb,spread})}}
  // longest run without a rest
  let run=null;for(const s of segs){const ws=placed.filter(w=>w.t0>=s.t0-.05&&w.t1<=s.t1+.05);const d=s.t1-s.t0;if(!run||d>run.d)run={t0:s.t0,t1:s.t1,d,words:ws}}
  // script checks
  const checks=[];
  for(const w of placed){if(!w.em)continue;
    const nb=placed.filter(x=>!x.em&&Math.abs(x.k-w.k)<=3&&x.k!==w.k);
    const nst=nb.map(x=>x.st).filter(Number.isFinite),ndb=nb.map(x=>x.db).filter(Number.isFinite);
    const dst=Number.isFinite(w.stMax)&&nst.length?w.stMax-nst.reduce((a,b)=>a+b,0)/nst.length:NaN;
    const ddb=ndb.length?w.db-ndb.reduce((a,b)=>a+b,0)/ndb.length:NaN;
    const ok=(dst>=1.5)||(ddb>=2.5);
    checks.push({kind:'stress',k:w.k,t:w.t0,ok,how:ok?(dst>=1.5?`${dst.toFixed(1)} semitones higher`:`${ddb.toFixed(1)} dB louder`):'no higher or louder than the words around it',dst,ddb})}
  for(const m of take.marks||[]){const w=words[m.after];if(!w||!Number.isFinite(w.t0))continue;
    if(m.kind==='up'||m.kind==='down'){const nx=words.slice(m.after+1).find(x=>Number.isFinite(x.t0));
      const s=slopeSt(f0,ref,w.t0+.4*(w.t1-w.t0),w.t1+Math.max(0,Math.min(.15,(nx?nx.t0:Infinity)-w.t1-.02)));
      if(!Number.isFinite(s)){checks.push({kind:m.kind,k:w.k,t:w.t1,ok:null,how:'not enough voiced sound to tell'});continue}
      const ok=m.kind==='up'?s>=1.5:s<=-1.5;checks.push({kind:m.kind,k:w.k,t:w.t1,ok,slope:s,how:Math.abs(s)<1.5?'stayed level':`${s>0?'rose':'fell'} ${Math.abs(s).toFixed(1)} semitones`})}
    else{const nx=words.slice(m.after+1).find(x=>Number.isFinite(x.t0));const gap=nx?nx.t0-w.t1:NaN;
      const need=m.kind==='breath'?.2:Math.max(.5,.5*(m.secs||1.5));
      const ok=Number.isFinite(gap)?gap>=need:null;
      checks.push({kind:m.kind,k:w.k,t:w.t1,ok,gap,need,how:Number.isFinite(gap)?(gap<.08?'no pause':`${gap.toFixed(1)} s pause`):'end of the take'})}}
  checks.sort((a,b)=>a.t-b.t);
  // fillers: heard by speech recognition, plus short, flat, unexplained sounds between phrases
  const fillers=(take.fillers||[]).map(f=>({...f}));
  if(take.alignUsed){segs.forEach((s,i)=>{const d=s.t1-s.t0;if(take.alignUsed[i]||d<.15||d>1.2)return;
    const ps=[];let n=0;for(let k=fi(s.t0);k<=fi(s.t1)&&k<f0.length;k++){n++;if(f0[k]>0)ps.push(semi(f0[k],ref))}
    if(ps.length<n*.6||ps.length<6)return;const so=ps.sort((a,b)=>a-b);
    if(q(so,.9)-q(so,.1)<1.5&&!fillers.some(f=>Math.abs(f.t-s.t0)<.6))fillers.push({t:s.t0,d,src:'sound'})})}
  fillers.sort((a,b)=>a.t-b.t);
  return {f0,db,ref,segs,rests,words,placed,pace,sents:sentInfo,mono,run,checks,fillers,dbLo,dbHi,dur,firstStart,lastEnd,
    skipped:words.length-placed.length,floor:sm.floor}}

/* ---------- facts for the plain-language summary ---------- */
function facts(take,d){
  const p=d.placed,speak=d.lastEnd-d.firstStart;
  const avg=p.length>1&&speak>0?p.length/speak*60:NaN;
  const rated=d.sents.filter(s=>Number.isFinite(s.wpm));
  const fast=rated.length?rated.reduce((a,b)=>b.wpm>a.wpm?b:a):null,slow=rated.length?rated.reduce((a,b)=>b.wpm<a.wpm?b:a):null;
  const rs=rated.map(s=>s.wpm).sort((a,b)=>a-b);
  const restTotal=d.rests.reduce((a,r)=>a+r.d,0),longest=d.rests.length?d.rests.reduce((a,b)=>b.d>a.d?b:a):null;
  const spreads=d.sents.map(s=>s.spread).filter(Number.isFinite).sort((a,b)=>a-b);
  const mono=d.mono.slice().sort((a,b)=>(b.t1-b.t0)-(a.t1-a.t0));
  const minutes=Math.max(take.runTime||d.dur,1)/60;
  const by=k=>d.checks.filter(c=>c.kind===k||(k==='rest'&&(c.kind==='breath'||c.kind==='pause'))||(k==='tone'&&(c.kind==='up'||c.kind==='down')));
  const tally=arr=>({n:arr.filter(c=>c.ok!==null).length,ok:arr.filter(c=>c.ok).length,miss:arr.filter(c=>c.ok===false)});
  return {avg,min:rs.length?rs[0]:NaN,max:rs.length?rs[rs.length-1]:NaN,fast,slow,restCount:d.rests.length,restTotal,longest,
    run:d.run,ref:d.ref,spreadMed:spreads.length?q(spreads,.5):NaN,mono,fillers:d.fillers.length,fpm:d.fillers.length/minutes,
    runTime:take.runTime||d.dur,target:take.target||0,est:take.est||0,stress:tally(by('stress')),tone:tally(by('tone')),rest:tally(by('rest')),skipped:d.skipped}}

/* ---------- comparison: map another take's times onto this take's by shared words ---------- */
function warpMap(a,b){   // a, b: derived takes of the same script. Returns t_b -> t_a.
  const pts=[];const n=Math.min(a.words.length,b.words.length);
  for(let k=0;k<n;k++){const x=b.words[k],y=a.words[k];if(Number.isFinite(x.t0)&&Number.isFinite(y.t0)&&x.text===y.text){pts.push([x.t0,y.t0]);pts.push([x.t1,y.t1])}}
  pts.sort((u,v)=>u[0]-v[0]);const P=[];for(const p of pts)if(!P.length||(p[0]>P[P.length-1][0]+1e-6&&p[1]>=P[P.length-1][1]))P.push(p);
  if(P.length<2){const s=a.dur/Math.max(b.dur,1e-6);return t=>t*s}
  return t=>{let lo=0,hi=P.length-1;if(t<=P[0][0])return P[0][1]+(t-P[0][0]);if(t>=P[hi][0])return P[hi][1]+(t-P[hi][0]);
    while(hi-lo>1){const m=(lo+hi)>>1;if(P[m][0]<=t)lo=m;else hi=m}const [x0,y0]=P[lo],[x1,y1]=P[hi];return y0+(t-x0)/(x1-x0)*(y1-y0)}}

/* ---------- CSV ---------- */
function csvCell(v){if(v==null||(typeof v==='number'&&!Number.isFinite(v)))return '';const s=typeof v==='number'?String(Math.round(v*1000)/1000):String(v);return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}
function wordsCSV(take,d){
  const rows=[['index','word','start_s','end_s','pause_after_s','pitch_hz','pitch_semitones_from_median','peak_level_dbfs','local_pace_wpm','stressed_in_script','mark_after','check','check_result']];
  const byWord=new Map();for(const c of d.checks){if(!byWord.has(c.k))byWord.set(c.k,[]);byWord.get(c.k).push(c)}
  const markAfter=new Map();for(const m of take.marks||[])markAfter.set(m.after,(markAfter.get(m.after)?markAfter.get(m.after)+' ':'')+m.kind);
  d.words.forEach((w,k)=>{const nx=d.words.slice(k+1).find(x=>Number.isFinite(x.t0));const gap=Number.isFinite(w.t1)&&nx?nx.t0-w.t1:NaN;
    const pc=d.pace.length&&Number.isFinite(w.t0)?d.pace.reduce((a,b)=>Math.abs(b.t-w.t0)<Math.abs(a.t-w.t0)?b:a).wpm:NaN;
    const cs=byWord.get(k)||[];
    rows.push([k+1,w.text,w.t0,w.t1,gap>.05?gap:0,w.hz,w.st,w.db,pc,w.em?'yes':'',markAfter.get(k)||'',cs.map(c=>c.kind).join(' '),cs.map(c=>c.ok===null?'unclear':c.ok?'matched':'missed').join(' ')])});
  return rows.map(r=>r.map(csvCell).join(',')).join('\n')+'\n'}
function framesCSV(d){const rows=['time_s,pitch_hz,level_dbfs,speech'];const sm=speechMask(d.db,d.f0).mask;
  for(let i=0;i<d.f0.length;i++)rows.push([ft(i).toFixed(2),d.f0[i]>0?d.f0[i].toFixed(1):'',d.db[i].toFixed(1),sm[i]].join(','));return rows.join('\n')+'\n'}

/* ---------- live pace while reading, without word timings: syllable nuclei per second ----------
   A syllable is a voiced peak of the 3-frame smoothed level that stands 3 dB above the lowest point
   within 120 ms either side. English speech averages about 1.45 syllables per word. */
function liveRate(f0,db,n,m){m=Math.min(n,m||500);const a=Math.max(0,n-m);if(m<60)return null;
  const sm=new Float32Array(m);for(let i=0;i<m;i++){const j=a+i;sm[i]=(db[Math.max(a,j-1)]+db[j]+db[Math.min(n-1,j+1)])/3}
  let syl=0,voiced=0;for(let i=6;i<m-6;i++){if(!(f0[a+i]>0))continue;voiced++;const v=sm[i];let top=true,lo=v;
    for(let k=-6;k<=6;k++){if(!k)continue;const u=sm[i+k];if(Math.abs(k)<=3&&(u>v||(u===v&&k<0))){top=false;break}if(u<lo)lo=u}
    if(top&&v-lo>=3)syl++}
  if(voiced<40)return null;const secs=m*DT;return {sps:syl/secs,wpm:syl/secs*60/1.45,syl,voiced}}

const api={DT,FT0,MIN_REST,MONO_ST,MONO_SECS,ft,fi,pct,semi,cleanPitch,speechMask,segmentsFrom,restsFrom,syllables,alignOnce,alignWords,paceCurve,rateOf,liveRate,derive,facts,warpMap,wordsCSV,framesCSV};
root.CadenceAnalysis=api;
if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
