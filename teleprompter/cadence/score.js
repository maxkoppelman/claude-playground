/* Cadence score: engraves a delivery as systems of time-proportional notation.
   Each system, top to bottom: marks from the script (accent, rise, fall, breath, fermata), a five-line
   pitch staff centred on the speaker's median (3 semitones per space) with the pitch drawn as a ribbon
   whose width is loudness, rests in the silences, the words where they were said, then a pace band.
   Layout produces plain primitives so the same picture renders to SVG (screen) and canvas (PNG). */
(function(root){
'use strict';
const A=root.CadenceAnalysis;
const G=10,ST=34,MID=ST+2*G,PXST=G/3,CLAMP=9,MARK_Y=13,WB1=ST+4*G+30,WB2=WB1+18,FILLER_Y=ST+4*G+13,PB0=WB2+12,PBH=22,SYS_H=PB0+PBH+4,SYS_GAP=26;
const LM=48,RM=30,TOP=10;
const WPM_LO=60,WPM_HI=240;
const r1=v=>Math.round(v*10)/10;
const yst=s=>MID-Math.max(-CLAMP,Math.min(CLAMP,s))*PXST;
function fmtT(s){s=Math.max(0,s);const m=Math.floor(s/60),x=Math.floor(s%60);return m+':'+String(x).padStart(2,'0')}

/* choose where systems break: prefer the longest rest late in the line, then a word start */
function breaks(d,start,end,span){
  const sys=[];let s0=start;
  while(s0<end-1e-6){
    if(end-s0<=span){sys.push([s0,end]);break}
    const lo=s0+span*.74,hi=s0+span;
    const rs=d.rests.filter(r=>{const m=Math.min(r.t1-.06,hi);return m>=lo&&m>r.t0});
    let b;
    if(rs.length){const r=rs.reduce((a,x)=>x.d>a.d?x:a);b=Math.min(r.t1-.06,hi)}
    else{const ws=d.placed.filter(w=>w.t0>lo&&w.t0<=hi);b=ws.length?ws[ws.length-1].t0-.03:hi}
    if(b<=s0+.5)b=hi;sys.push([s0,b]);s0=b}
  return sys}

/* opts: {width, pps, measure(text,{bold,italic,size,fam}), cmp:{d, warp, label}, take} */
function layout(take,d,opts){
  const W=Math.max(260,opts.width),pps=opts.pps,span=(W-LM-RM)/pps;
  const start=Math.max(0,(d.placed.length?d.placed[0].t0:(d.segs[0]?d.segs[0].t0:0))-.45);
  const endT=Math.max(start+1,Math.min(d.dur,(d.placed.length?d.placed[d.placed.length-1].t1:(d.segs.length?d.segs[d.segs.length-1].t1:d.dur))+.6));
  const P=[],systems=[],wordBoxes=[];
  const sysT=breaks(d,start,endT,span);
  const dbw=db=>{const u=(db-d.dbLo)/Math.max(1,d.dbHi-d.dbLo);return .7+4.3*Math.max(0,Math.min(1,u))};
  const meas=(s,o)=>opts.measure?opts.measure(s,o):s.length*(o.size||15)*.52;
  const checkAt=new Map();for(const c of d.checks){const k=c.k+':'+c.kind;checkAt.set(k,c)}
  sysT.forEach(([s0,s1],si)=>{
    const y0=TOP+si*(SYS_H+SYS_GAP),x=t=>LM+(t-s0)*pps,xr=x(s1),Y=v=>y0+v;
    systems.push({y0,s0,s1,x0:LM,x1:xr,top:y0+ST-16,bottom:y0+PB0+PBH});
    // time at the head of the system, like a bar number
    P.push({k:'text',x:LM-12,y:Y(MID+4),s:fmtT(s0),size:11,fam:'ui',c:'mute',anchor:'end',tab:true});
    // staff
    for(let i=0;i<5;i++)P.push({k:'line',x1:LM,y1:Y(ST+i*G),x2:xr,y2:Y(ST+i*G),c:'ink',op:.2,sw:1});
    P.push({k:'line',x1:LM,y1:Y(ST),x2:LM,y2:Y(ST+4*G),c:'ink',op:.45,sw:1});
    const last=si===sysT.length-1;
    if(last){P.push({k:'line',x1:xr-5,y1:Y(ST),x2:xr-5,y2:Y(ST+4*G),c:'ink',op:.6,sw:1});P.push({k:'rect',x:xr-2.5,y:Y(ST),w:2.5,h:4*G,c:'ink',op:.8})}
    else P.push({k:'line',x1:xr,y1:Y(ST),x2:xr,y2:Y(ST+4*G),c:'ink',op:.3,sw:1});
    // where a paused take resumed: a dashed double bar
    for(const h of take.holds||[])if(h>s0&&h<s1)for(const dx of [-1.5,1.5])P.push({k:'line',x1:x(h)+dx,y1:Y(ST-4),x2:x(h)+dx,y2:Y(ST+4*G+4),c:'ink',op:.5,sw:1,dash:'3 2'});
    // pitch ribbon: width follows loudness, like a broad nib
    {const f=d.f0;let run=[];
      const flush=()=>{if(run.length>=3){const top=run.map(p=>[p[0],p[1]-p[2]/2]),bot=run.map(p=>[p[0],p[1]+p[2]/2]).reverse();
          const a=run[0],z=run[run.length-1];
          P.push({k:'path',d:'M'+top.map(p=>r1(p[0])+' '+r1(p[1])).join('L')+`Q${r1(z[0]+z[2]*.6)} ${r1(z[1])} `+bot.map(p=>r1(p[0])+' '+r1(p[1])).join('L')+`Q${r1(a[0]-a[2]*.6)} ${r1(a[1])} ${r1(top[0][0])} ${r1(top[0][1])}Z`,fill:'ink',op:1})}run=[]};
      const i0=Math.max(0,A.fi(s0)),i1=Math.min(f.length-1,A.fi(s1));
      for(let i=i0;i<=i1;i++){if(!(f[i]>0)){flush();continue}run.push([x(A.ft(i)),Y(yst(A.semi(f[i],d.ref))),dbw(d.db[i])])}flush()}
    // the comparison take's pitch, warped onto this take's words: a thin dashed line over the ribbon, with a halo of paper so it reads where the two cross
    if(opts.cmp){const c=opts.cmp,f=c.d.f0;let pts=[];
      const flush=()=>{if(pts.length>2){const dd='M'+pts.map(p=>p.join(' ')).join('L');P.push({k:'path',d:dd,stroke:'bg',sw:3,op:.75,fill:null});P.push({k:'path',d:dd,stroke:'cmp',sw:1.6,op:1,dash:'4 3',fill:null})}pts=[]};
      for(let i=0;i<f.length;i++){if(!(f[i]>0)){flush();continue}const t=c.warp(A.ft(i));if(t<s0||t>s1){flush();continue}
        pts.push([r1(x(t)),r1(Y(yst(A.semi(f[i],c.d.ref))))])}flush()}
    // rests
    for(const r of d.rests){const a=Math.max(r.t0,s0),b=Math.min(r.t1,s1);if(b-a<.04)continue;
      const mid=(r.t0+r.t1)/2,owns=mid>=s0&&mid<s1;   // short rests and the length label go once, on the system holding the middle of the rest
      if(r.d<1.5&&!owns)continue;
      const c=(x(a)+x(b))/2,m=Y(MID);
      if(r.d>=1.5){const xa=Math.min(x(a)+8,c-8),xb=Math.max(x(b)-8,c+8);P.push({k:'rect',x:xa,y:m-3.5,w:xb-xa,h:7,c:'ink',op:.92});
        P.push({k:'line',x1:xa,y1:m-G,x2:xa,y2:m+G,c:'ink',op:.92,sw:1.3});P.push({k:'line',x1:xb,y1:m-G,x2:xb,y2:m+G,c:'ink',op:.92,sw:1.3})}
      else if(r.d>=.6)P.push({k:'rect',x:c-5,y:m-4.5,w:10,h:4.5,c:'ink',op:.92});
      else{P.push({k:'path',d:`M${r1(c-4.9)} ${r1(m-5)}a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0Z`,fill:'ink',op:.92});
        P.push({k:'path',d:`M${r1(c-2.2)} ${r1(m-3)}Q${r1(c+1)} ${r1(m-3.2)} ${r1(c+3.6)} ${r1(m-7.6)}L${r1(c-.4)} ${r1(m+9)}`,stroke:'ink',sw:1.4,op:.92,fill:null})}
      if(r.d>=.4&&owns)P.push({k:'text',x:c,y:Y(ST-6),s:(r.d<10?r.d.toFixed(1):Math.round(r.d))+' s',size:10.5,fam:'ui',c:'mute',anchor:'middle',tab:true})}
    // level-pitch stretches: a hairline bracket under the staff
    for(const mo of d.mono){const a=Math.max(mo.t0,s0),b=Math.min(mo.t1,s1);if(b-a<.3)continue;const yy=Y(ST+4*G+6);
      P.push({k:'path',d:`M${r1(x(a))} ${r1(yy-3)}V${r1(yy)}H${r1(x(b))}V${r1(yy-3)}`,stroke:'mute',sw:1,op:.9,fill:null});
      if(b-a>1.2&&mo.t0>=s0)P.push({k:'text',x:x(a)+4,y:yy+10,s:'level pitch',size:10.5,fam:'ui',c:'mute',it:true})}
    // fillers
    for(const fl of d.fillers){if(fl.t<s0||fl.t>=s1)continue;const cx=x(fl.t),cy=Y(MID);
      P.push({k:'path',d:`M${r1(cx-3.6)} ${r1(cy-3.6)}L${r1(cx+3.6)} ${r1(cy+3.6)}M${r1(cx+3.6)} ${r1(cy-3.6)}L${r1(cx-3.6)} ${r1(cy+3.6)}`,stroke:'ink',sw:1.6,op:1,fill:null});
      P.push({k:'text',x:cx,y:Y(FILLER_Y),s:fl.src==='sound'?'um?':(fl.w||'um'),size:11,fam:'rd',c:'mute',anchor:'middle',it:true})}
    // words, in two rows when they crowd
    const ends=[-1e9,-1e9],pl=[];
    for(const w of d.placed){if(w.t0<s0-1e-6||w.t0>=s1)continue;
      const tx=x(w.t0),ww=meas(w.text,{bold:w.em,size:15,fam:'rd'});
      // first row if it's clear, else the second; when both are taken the word slides right just enough (its tick keeps the true moment)
      const row=tx>=ends[0]+6?0:tx>=ends[1]+6?1:(ends[0]<=ends[1]?0:1),wx=Math.max(tx,ends[row]+6);ends[row]=wx+ww;pl.push({w,tx,ww,row,wx})}
    // nothing may run past the end of the system: walk each row back from the right edge, pulling words left
    for(const row of [0,1]){let lim=W-4;for(let i=pl.length-1;i>=0;i--){const q=pl[i];if(q.row!==row)continue;if(q.wx+q.ww>lim)q.wx=lim-q.ww;lim=q.wx-6}}
    for(const {w,tx,ww,row,wx} of pl){
      P.push({k:'text',x:wx,y:Y(row?WB2:WB1),s:w.text,size:15,fam:'rd',c:'ink',w:w.em?700:400});
      wordBoxes.push({k:w.k,x:wx,w:ww,y:Y(row?WB2:WB1),t0:w.t0,t1:w.t1,si});
      // tick from the word up to the staff so the eye can find its moment
      P.push({k:'line',x1:tx,y1:Y(ST+4*G+2),x2:tx,y2:Y(ST+4*G+6),c:'ink',op:.28,sw:1});
      // marks from the script: solid where delivered, dotted where not
      const st=checkAt.get(w.k+':stress');
      if(w.em){const cx=wx+ww/2,cy=Y(MARK_Y),ok=st?st.ok:null;
        P.push({k:'path',d:`M${r1(cx-5.5)} ${r1(cy-3.8)}L${r1(cx+5.5)} ${r1(cy)}L${r1(cx-5.5)} ${r1(cy+3.8)}`,stroke:'cue',sw:1.7,op:ok===null?.5:1,dash:ok===false?'1.6 2.2':null,fill:null,title:st?`Stress: ${st.ok?'delivered':'not delivered'}, ${st.how}`:'Stress'})}
      for(const m of (take.marks||[]).filter(m=>m.after===w.k)){const c=checkAt.get(w.k+':'+m.kind),ok=c?c.ok:null,dash=ok===false?'1.6 2.2':null,op=ok===null?.5:1;
        const nx=d.placed.find(z=>z.k>w.k),gapX=nx&&nx.t0<s1?(x(w.t1)+x(nx.t0))/2:Math.min(xr-6,x(w.t1)+8),cy=Y(MARK_Y);
        const title=c?`${{up:'Rise',down:'Fall',breath:'Breath',pause:'Pause'}[m.kind]}: ${c.ok===null?'unclear':c.ok?'delivered':'not delivered'}, ${c.how}`:'';
        if(m.kind==='up'||m.kind==='down'){const ax=Math.min(xr-6,x(w.t1)),s=m.kind==='up'?-1:1;
          P.push({k:'path',d:`M${r1(ax-4.5)} ${r1(cy-s*4.5)}L${r1(ax+4.5)} ${r1(cy+s*4.5)}M${r1(ax+.2)} ${r1(cy+s*4.5)}H${r1(ax+4.5)}V${r1(cy+s*.2)}`,stroke:m.kind==='up'?'rise':'fall',sw:1.7,op,dash,fill:null,title})}
        else if(m.kind==='breath'){const p=`M${r1(gapX-2.2)} ${r1(cy-3.2)}a2.2 2.2 0 1 1 4.4 0q0 4.2 -4 6.6q2.2 -2.6 1.4 -4.5a2.2 2.2 0 0 1 -1.8 -2.1Z`;
          P.push(ok===false?{k:'path',d:p,stroke:'cue',sw:1.1,dash,fill:null,op:1,title}:{k:'path',d:p,fill:'cue',op,title})}
        else{P.push({k:'path',d:`M${r1(gapX-6.5)} ${r1(cy+3.5)}A6.5 6.5 0 0 1 ${r1(gapX+6.5)} ${r1(cy+3.5)}`,stroke:'cue',sw:1.6,op,dash,fill:null,title});
          P.push({k:'circle',cx:gapX,cy:cy+2.3,r:1.5,c:'cue',op})}}}
    // pace band
    {const pts=d.pace.filter(p=>p.t>=s0&&p.t<=s1);const yb=Y(PB0+PBH),yw=w=>Y(PB0+PBH)-(Math.max(WPM_LO,Math.min(WPM_HI,w))-WPM_LO)/(WPM_HI-WPM_LO)*PBH;
      P.push({k:'line',x1:LM,y1:yb,x2:xr,y2:yb,c:'ink',op:.18,sw:1});
      if(pts.length>1){P.push({k:'path',d:`M${r1(x(pts[0].t))} ${r1(yb)}`+pts.map(p=>`L${r1(x(p.t))} ${r1(yw(p.wpm))}`).join('')+`L${r1(x(pts[pts.length-1].t))} ${r1(yb)}Z`,fill:'ink',op:.13});
        P.push({k:'path',d:'M'+pts.map(p=>`${r1(x(p.t))} ${r1(yw(p.wpm))}`).join('L'),stroke:'ink',sw:1.1,op:.6,fill:null})
        // this line's own pace, as a figure at the end of the band
        const ws=d.placed.filter(w=>w.t0>=s0&&w.t0<s1);if(ws.length>3){const sp=ws[ws.length-1].t1-ws[0].t0;if(sp>1)P.push({k:'text',x:xr+4,y:yb-1,s:String(Math.round(ws.length/sp*60)),size:10,fam:'ui',c:'ink',op:.85,tab:true,w:600,title:'Pace on this line, words per minute'})}}
      if(take.wpmSet){const ty=yw(take.wpmSet);P.push({k:'line',x1:LM,y1:ty,x2:xr,y2:ty,c:'mute',op:.8,sw:1,dash:'2 3'});
        P.push({k:'text',x:LM-12,y:ty+3.5,s:si===0?take.wpmSet+' wpm':String(take.wpmSet),size:10,fam:'ui',c:'mute',anchor:'end',tab:true})}}
  });
  const height=TOP+sysT.length*(SYS_H+SYS_GAP);
  return {prims:P,systems,wordBoxes,width:W,height,pps}}

/* time at a point, and the point for a time */
function timeAt(L,px,py){let s=L.systems.find(s=>py>=s.y0-SYS_GAP/2&&py<s.y0+SYS_H+SYS_GAP/2);if(!s)s=py<L.systems[0].y0?L.systems[0]:L.systems[L.systems.length-1];
  return Math.max(s.s0,Math.min(s.s1,s.s0+(px-s.x0)/L.pps))}
function pointAt(L,t){let s=L.systems.find(s=>t>=s.s0&&t<s.s1)||(t<L.systems[0].s0?L.systems[0]:L.systems[L.systems.length-1]);
  return {x:s.x0+(Math.max(s.s0,Math.min(s.s1,t))-s.s0)*L.pps,y0:s.top,y1:s.bottom,sys:s}}

/* ---------- renderers ---------- */
const FAM={rd:'"Atkinson Hyperlegible Next","Atkinson Hyperlegible",system-ui,sans-serif',ui:'"Schibsted Grotesk",system-ui,sans-serif'};
const ea=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cv=k=>`var(--cad-${k})`;
function toSVG(L,label){
  const out=[`<svg xmlns="http://www.w3.org/2000/svg" class="cad-svg" width="${L.width}" height="${Math.ceil(L.height)}" viewBox="0 0 ${L.width} ${Math.ceil(L.height)}" role="img" aria-label="${ea(label||'Score of the take')}">`];
  for(const p of L.prims){const op=p.op!=null&&p.op!==1?` opacity="${p.op}"`:'',ttl=p.title?`<title>${ea(p.title)}</title>`:'';
    if(p.k==='line')out.push(`<line x1="${r1(p.x1)}" y1="${r1(p.y1)}" x2="${r1(p.x2)}" y2="${r1(p.y2)}" style="stroke:${cv(p.c)}" stroke-width="${p.sw}"${p.dash?` stroke-dasharray="${p.dash}"`:''}${op}/>`);
    else if(p.k==='rect')out.push(`<rect x="${r1(p.x)}" y="${r1(p.y)}" width="${r1(p.w)}" height="${r1(p.h)}" style="fill:${cv(p.c)}"${op}/>`);
    else if(p.k==='circle')out.push(`<circle cx="${r1(p.cx)}" cy="${r1(p.cy)}" r="${p.r}" style="fill:${cv(p.c)}"${op}/>`);
    else if(p.k==='path')out.push(`<path d="${p.d}" style="fill:${p.fill?cv(p.fill):'none'};${p.stroke?`stroke:${cv(p.stroke)}`:''}"${p.stroke?` stroke-width="${p.sw}" stroke-linecap="round" stroke-linejoin="round"`:''}${p.dash?` stroke-dasharray="${p.dash}"`:''}${op}>${ttl}</path>`);
    else if(p.k==='text')out.push(`<text x="${r1(p.x)}" y="${r1(p.y)}" font-family='${FAM[p.fam]}' font-size="${p.size}"${p.w?` font-weight="${p.w}"`:''}${p.it?' font-style="italic"':''}${p.anchor?` text-anchor="${p.anchor}"`:''}${p.tab?' style="font-variant-numeric:tabular-nums;fill:'+cv(p.c)+'"':` style="fill:${cv(p.c)}"`}${op}>${ea(p.s)}</text>`)}
  out.push('</svg>');return out.join('')}
function toCanvas(ctx,L,colors,ox=0,oy=0){
  const col=k=>colors[k]||'#888';
  for(const p of L.prims){ctx.save();ctx.globalAlpha=p.op!=null?p.op:1;ctx.setLineDash(p.dash?p.dash.split(' ').map(Number):[]);ctx.lineCap='round';ctx.lineJoin='round';
    if(p.k==='line'){ctx.strokeStyle=col(p.c);ctx.lineWidth=p.sw;ctx.lineCap='butt';ctx.beginPath();ctx.moveTo(ox+p.x1,oy+p.y1);ctx.lineTo(ox+p.x2,oy+p.y2);ctx.stroke()}
    else if(p.k==='rect'){ctx.fillStyle=col(p.c);ctx.fillRect(ox+p.x,oy+p.y,p.w,p.h)}
    else if(p.k==='circle'){ctx.fillStyle=col(p.c);ctx.beginPath();ctx.arc(ox+p.cx,oy+p.cy,p.r,0,7);ctx.fill()}
    else if(p.k==='path'){ctx.translate(ox,oy);const path=new Path2D(p.d);if(p.fill){ctx.fillStyle=col(p.fill);ctx.fill(path)}if(p.stroke){ctx.strokeStyle=col(p.stroke);ctx.lineWidth=p.sw;ctx.stroke(path)}}
    else if(p.k==='text'){ctx.fillStyle=col(p.c);ctx.font=`${p.it?'italic ':''}${p.w||400} ${p.size}px ${FAM[p.fam]}`;ctx.textAlign=p.anchor==='end'?'right':p.anchor==='middle'?'center':'left';ctx.fillText(p.s,ox+p.x,oy+p.y)}
    ctx.restore()}}

const api={layout,timeAt,pointAt,toSVG,toCanvas,breaks,FAM,geom:{G,ST,MID,SYS_H,SYS_GAP,LM,RM,TOP,PB0,PBH,WB1,WB2,MARK_Y}};
root.CadenceScore=api;
if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
