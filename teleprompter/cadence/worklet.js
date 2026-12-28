/* Cadence capture processor. Loaded after dsp.js into the same AudioWorkletGlobalScope.
   Off the main thread: resamples the microphone to 16 kHz, measures each 20 ms frame, and posts
   batches four times a second (frames plus 16-bit audio for playback). It never outputs sound. */
class CadenceCapture extends AudioWorkletProcessor{
  constructor(){super();
    const D=globalThis.CadenceDSP;this.rs=new D.Resampler(sampleRate);this.an=new D.Analyzer();
    this.on=true;this.t0=-1;this.fr=[];this.pcm=new Int16Array(4096);this.pn=0;this.nf=0;
    this.port.onmessage=e=>{if(e.data==='stop'){this.flush();this.on=false;this.port.postMessage({done:true})}};
  }
  flush(){if(!this.fr.length&&!this.pn)return;
    const frames=Float32Array.from(this.fr),pcm=this.pcm.slice(0,this.pn);
    this.port.postMessage({t0:this.t0,first:this.nf-this.fr.length/3,frames,pcm},[frames.buffer,pcm.buffer]);
    this.fr=[];this.pn=0}
  process(inputs){
    if(!this.on)return false;
    const inp=inputs[0];if(!inp||!inp.length)return true;
    if(this.t0<0)this.t0=currentTime;   // context time of the first sample we see
    let x=inp[0];
    if(inp.length>1){x=new Float32Array(x.length);for(const ch of inp)for(let i=0;i<x.length;i++)x[i]+=ch[i]/inp.length}
    const y=this.rs.process(x);
    for(let i=0;i<y.length;i++){if(this.pn===this.pcm.length){const n=new Int16Array(this.pcm.length*2);n.set(this.pcm);this.pcm=n}
      const v=y[i];this.pcm[this.pn++]=v>1?32767:v<-1?-32768:v*32767}
    this.an.push(y,f=>{this.fr.push(f.f0,f.clarity,f.db);this.nf++});
    if(this.fr.length>=36)this.flush();   // 12 frames = 0.24 s
    return true}
}
registerProcessor('cadence-capture',CadenceCapture);
