/* Cadence DSP: pitch (McLeod pitch method), loudness and a resampler.
   Runs in three places with the same code: the AudioWorklet while you read, the page when you load
   an audio file, and the test page. Everything works at 16 kHz in 20 ms frames (40 ms windows). */
(function(root){
'use strict';
const SR=16000,HOP=320,WIN=640,MINF=60,MAXF=500;
const MINLAG=Math.floor(SR/MAXF),MAXLAG=Math.ceil(SR/MINF);   // 32 … 267 samples
const K=0.88,CLARITY=0.78,SILENT_DB=-62;

/* One frame: McLeod's normalised square difference function, first key maximum above K × the highest.
   Returns pitch in Hz (0 when unvoiced), clarity (0–1) and level in dBFS. */
function frame(b,o,nsdf){
  let mean=0;for(let i=0;i<WIN;i++)mean+=b[o+i];mean/=WIN;
  let e=0;for(let i=0;i<WIN;i++){const v=b[o+i]-mean;e+=v*v}
  const rms=Math.sqrt(e/WIN),db=20*Math.log10(rms+1e-9);
  if(db<SILENT_DB)return {f0:0,clarity:0,db};
  // r(τ)=Σ x[j]x[j+τ]; m(τ)=Σ x[j]²+x[j+τ]², updated as τ grows
  let m=2*e;
  for(let tau=1;tau<=MAXLAG;tau++){
    const a=b[o+tau-1]-mean,z=b[o+WIN-tau]-mean;m-=a*a+z*z;
    let r=0;const lim=WIN-tau;for(let j=0;j<lim;j++)r+=(b[o+j]-mean)*(b[o+j+tau]-mean);
    nsdf[tau]=m>1e-12?2*r/m:0}
  // key maxima: the highest point of each positive lobe after the first negative zero crossing
  let tau=1;while(tau<=MAXLAG&&nsdf[tau]>0)tau++;
  const keys=[];let best=-1,bi=-1,highest=0;
  for(;tau<=MAXLAG;tau++){const v=nsdf[tau];
    if(v>0){if(v>best){best=v;bi=tau}}
    else if(bi>0){keys.push(bi);if(best>highest)highest=best;best=-1;bi=-1}}
  if(bi>0&&bi<MAXLAG){keys.push(bi);if(best>highest)highest=best}
  if(!keys.length)return {f0:0,clarity:0,db};
  const th=K*highest;let pick=-1;
  for(const k of keys){if(k>=MINLAG&&nsdf[k]>=th){pick=k;break}}
  if(pick<0)return {f0:0,clarity:0,db};
  // parabolic interpolation around the peak
  const y0=nsdf[pick-1],y1=nsdf[pick],y2=pick<MAXLAG?nsdf[pick+1]:y1,den=y0-2*y1+y2;
  const d=Math.abs(den)>1e-9?.5*(y0-y2)/den:0,lag=pick+d,peak=y1-.25*(y0-y2)*d;
  const f0=SR/lag;
  if(peak<CLARITY||f0<MINF||f0>MAXF)return {f0:0,clarity:peak,db};
  return {f0,clarity:peak,db};
}

/* Streaming analyser: push 16 kHz samples, get a callback per 20 ms frame. Frame j covers
   samples [j·HOP, j·HOP+WIN); its time is the window centre, (j·HOP+WIN/2)/SR. */
function Analyzer(){this.b=new Float32Array(WIN*8);this.n=0;this.total=0;this.nsdf=new Float32Array(MAXLAG+2)}
Analyzer.prototype.push=function(x,cb){
  for(let i=0;i<x.length;i++){
    if(this.n===this.b.length){this.b.copyWithin(0,this.n-WIN,this.n);this.n=WIN}
    this.b[this.n++]=x[i];this.total++;
    if(this.total>=WIN&&(this.total-WIN)%HOP===0)cb(frame(this.b,this.n-WIN,this.nsdf))}};

/* Any rate down to 16 kHz: a 2nd-order low-pass at 7 kHz (twice, so 4th order) then linear interpolation. */
function biquadLP(fs,fc){const w=2*Math.PI*fc/fs,q=Math.SQRT1_2,al=Math.sin(w)/(2*q),c=Math.cos(w),a0=1+al;
  return {b0:(1-c)/2/a0,b1:(1-c)/a0,b2:(1-c)/2/a0,a1:-2*c/a0,a2:(1-al)/a0,x1:0,x2:0,y1:0,y2:0}}
function bq(f,x){const y=f.b0*x+f.b1*f.x1+f.b2*f.x2-f.a1*f.y1-f.a2*f.y2;f.x2=f.x1;f.x1=x;f.y2=f.y1;f.y1=y;return y}
function Resampler(inRate){this.r=inRate/SR;this.pos=0;this.prev=0;this.f1=inRate>SR*1.01?biquadLP(inRate,7000):null;this.f2=this.f1?biquadLP(inRate,7000):null;this.out=new Float32Array(0)}
Resampler.prototype.process=function(x){
  const r=this.r,n=Math.floor((x.length-this.pos)/r)+2;if(this.out.length<n)this.out=new Float32Array(n);
  const o=this.out;let k=0,prev=this.prev,pos=this.pos;
  const y=this.f1?new Float32Array(x.length):x;if(this.f1)for(let i=0;i<x.length;i++)y[i]=bq(this.f2,bq(this.f1,x[i]));
  // pos is the next output position in input samples, relative to this block; -1 is the last sample of the previous block
  const last=y.length-1;
  while(pos<=last){const i=Math.floor(pos),fr=pos-i,a=i<0?prev:y[i];
    o[k++]=fr>0?a+(y[i+1]-a)*fr:a;pos+=r}
  this.pos=pos-y.length;this.prev=y[last];
  return o.subarray(0,k)};

/* Whole buffer at once (files, tests). Returns typed arrays, one entry per frame. */
function analyze(pcm16k){
  const an=new Analyzer(),f0=[],cl=[],db=[];
  an.push(pcm16k,fr=>{f0.push(fr.f0);cl.push(fr.clarity);db.push(fr.db)});
  return {f0:Float32Array.from(f0),clarity:Float32Array.from(cl),db:Float32Array.from(db),hop:HOP/SR,t0:WIN/2/SR}}

const api={SR,HOP,WIN,MINF,MAXF,frame,Analyzer,Resampler,analyze,FRAME_T0:WIN/2/SR,FRAME_DT:HOP/SR};
root.CadenceDSP=api;
if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
