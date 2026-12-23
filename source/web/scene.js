// The desert behind the screens. It only draws: it never sees the wallet, the locks' addresses or anything that moves money.
// One WebGL shader traces a real dune field and its shadows once, as a still picture. The height of the sun is how full the lock is.
// Without WebGL the same place is painted in 2D.
window.TVScene = (() => {
'use strict';
const FS = `precision highp float;
uniform vec2 uRes,uOrg,uSun; uniform float uH,uDpr,uHor,uS,uR,uCam,uSeed,uDay,uHigh,uCut,uFg,uAA,uGold,uNear,uRip,uLate;
uniform vec3 cTop,cMid,cLow,cLit,cShade,cSun,cHaze,cDeep;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
// a dune's cross-section: straight flanks, a knife edge on top, a swept foot
float prof(float d,float wl,float wr){float a=1.-abs(d)/(d<0.?wl:wr);return .5*(a+sqrt(a*a+.07))*.983;}
float heroX(float z){return 4.6-z*.29+3.0*sin(z*.225+.2+uSeed)+1.15*sin(z*.47-1.1)*smoothstep(9.,14.,z)*(1.-smoothstep(22.,28.,z))+uSeed*1.2;}
float heroH(float z){return z<27.?10.1*pow(smoothstep(1.,33.5,z)*1.1161,.92):10.1/(1.+.085*(z-27.)+.0016*(z-27.)*(z-27.));}
float nearZ(float x){return 6.6+.30*x+.75*sin(x*.62+1.+uSeed);}
float map(vec2 p){
 float x=p.x,z=p.y;
 // the great dune: its crest winds from the foreground up to the summit
 float H=heroH(z);
 float h=H*prof(x-heroX(z),H*1.7+.6,H*1.55+.6);
 // an arm of it, running down to the left
 float b=heroX(27.)-(27.-z)*.72+1.3*sin((27.-z)*.36);
 float B=9.2*smoothstep(9.,27.5,z)*(1.-smoothstep(27.,36.,z));
 h=max(h,B*prof(x-b,B*1.5+.5,B*1.25+.5));
 // the one we are standing behind
 h=max(h,(uNear-.13*x+.18*sin(x*.9+2.))*prof(z-nearZ(x),5.,4.2));
 // low ones on the flat
 float zc=17.+.55*x+1.2*sin(x*.4+uSeed);
 h=max(h,1.5*smoothstep(1.,7.,x)*prof(z-zc,3.6,3.));
 zc=46.-.75*x+3.*sin(x*.16+uSeed);
 h=max(h,(1.6+5.2*smoothstep(-6.,24.,x)+.7*sin(x*.5))*prof(z-zc,15.,12.));
 zc=88.+.45*x+7.*sin(x*.07+2.+uSeed);
 h=max(h,(6.4+3.8*sin(x*.055+.6+uSeed*2.)+.8*sin(x*.19))*prof(z-zc,22.,18.));
 zc=145.-.35*x+10.*sin(x*.045+uSeed);
 h=max(h,(10.2+4.2*sin(x*.034+2.4-uSeed)+1.1*sin(x*.13+1.))*prof(z-zc,34.,26.));
 zc=230.+.2*x;
 h=max(h,(15.5+4.5*sin(x*.021+.4+uSeed)+1.9*sin(x*.06))*prof(z-zc,50.,40.));
 return h+.14*sin(x*.31+z*.17)*sin(z*.23-x*.11);
}
vec3 sky(vec2 px){
 float v=clamp(px.y/uHor,0.,1.05);
 vec3 c=mix(cTop,cMid,smoothstep(.53+.12*uLate,.86+.03*uLate,v));
 c=mix(c,cLow,smoothstep(.74+.06*uLate,1.,v));
 vec2 q=(px-uSun)/uS;
 // long thin cloud, lit from underneath
 float n=vn(vec2(px.x/uS*2.1+uSeed*3.,px.y/uS*17.))*.6+vn(vec2(px.x/uS*5.+9.,px.y/uS*42.))*.4;
 float cl=smoothstep(.60,.66,n)*smoothstep(.54,.8,v)*(1.-smoothstep(.95,1.02,v));
 c=mix(c,mix(cMid*.82,cSun,.25+.6*exp(-length(q)*1.6)),cl*(1.-.6*uLate)*(.12+.5*uDay)*(1.-.4*uGold));
 // printed halo: rings of ink, not blur
 float d=length(q*vec2(1.,1.12));
 float g=exp(-d*mix(3.4+1.8*uLate,1.55,uGold));
 float gs=max(0.,(floor(g*9.)+smoothstep(.92,1.,fract(g*9.)))/9.-.13)*1.1;
 c=mix(c,cSun,clamp(mix(max(0.,g-.13),gs,.8)*uDay*mix((.42+.26*uHigh)*(1.-.35*uLate),.62,uGold),0.,1.));
 // stars
 float ng=1.-smoothstep(.05,.62,uDay);
 vec2 sp=px/7.;vec2 id=floor(sp);float r=h1(id+3.7);
 vec2 o=vec2(h1(id+11.),h1(id+29.))*.6+.2;
 float band=exp(-pow((px.x*.55+px.y-uHor*.72)/(uS*.24),2.));
 float st=step(.965-.05*band,r)*smoothstep(.17,.03,length(fract(sp)-o)*(.65+2.*fract(r*77.)));
 c+=st*ng*vec3(.95,.93,.85)*(1.-smoothstep(.6,1.,v))*(.35+.65*fract(r*311.));
 c+=band*ng*vec3(.05,.07,.085)*vn(px/uS*9.)*(1.-smoothstep(.5,1.,v));
 // the sun
 float R=length(px-uSun);
 c=mix(c,mix(cSun,vec3(1),.35*uHigh),smoothstep(uR+.8,uR-.8,R)*smoothstep(.02,.2,uDay));
 return c;
}
vec3 shade(vec2 px){
 vec3 ro=vec3(0,uCam,0),rd=normalize(vec3((px.x-uRes.x*.5)/uS,(uHor-px.y)/uS,1.));
 float t=.6,pt=t;bool hit=false;
 if(rd.y<.30){
 for(int i=0;i<170;i++){vec3 p=ro+rd*t;float e=p.y-map(p.xz);
  if(e<.0006*t){hit=true;break;}
  pt=t;t+=max(e*.62,.0016*t);if(t>330.)break;}}
 if(!hit)return sky(px);
 float a=pt,b=t;for(int i=0;i<6;i++){float m=.5*(a+b);vec3 p=ro+rd*m;if(p.y<map(p.xz))b=m;else a=m;}t=b;
 vec3 p=ro+rd*t;float e=.0016*t+.004;
 float h0=map(p.xz);
 vec2 g=vec2(map(p.xz+vec2(e,0))-map(p.xz-vec2(e,0)),map(p.xz+vec2(0,e))-map(p.xz-vec2(0,e)))/(2.*e);
 vec3 n0=normalize(vec3(-g.x,1.,-g.y));
 // wind ripples, kept at the same scale on paper however far the sand is
 vec2 w=normalize(vec2(.55,.83));
 float lv=log2(t*.55),l0=floor(lv),lf=lv-l0;
 vec2 q=p.xz+vec2(vn(p.xz*.34),vn(p.xz*.31+7.))*2.6;q+=.10*vec2(vn(p.xz*1.7),vn(p.xz*1.9+3.));
 float s=dot(q,w)*uRip;
 float r0=sin(s/exp2(l0)),r1=sin(s/exp2(l0+1.));
 float rip=mix(r0,r1,smoothstep(.15,.85,lf));
 float patch_=smoothstep(.2,.75,vn(p.xz*vec2(.24,.15)+uSeed*5.));
 float ra=(.35+.65*patch_)*exp(-t/60.);
 vec3 n=normalize(n0+vec3(w.x,0.,w.y)*rip*ra*.10);
 // light
 float el=mix(.19,.62,uHigh);
 vec3 L=normalize(vec3(.95,el,mix(.40,-.10,uHigh)));
 float sh=1.,tt=.10+.008*t;
 for(int i=0;i<40;i++){vec3 s2=p+L*tt;s2.y+=.015;float k=s2.y-map(s2.xz);sh=min(sh,.5+.5*k/(.03*tt+.012));if(sh<0.)break;tt+=max(k*.7,.03*tt+.02);if(tt>70.)break;}
 sh=smoothstep(0.,1.,sh);
 float nl=dot(n,L);
 float sunk=smoothstep(.0,.16,nl)*sh;
 vec3 M=normalize(vec3(-.75,.55,.15));
 float moon=smoothstep(.1,.95,dot(n,M))*.95;
 float dd=smoothstep(.18,.5,uDay);
 float key=mix(moon,sunk,dd);
 // the shadow side keeps its form: sky light above, bounce from the lit sand below
 float up=smoothstep(0.,9.5,p.y);
 vec3 sc=mix(cDeep,cShade,smoothstep(.55,1.,n.y)*.55+.55*up);
 sc=mix(sc,cLit,(.10*dd*(1.-up)+.045+.075*rip*ra)*mix(.8,1.,dd));
 // the lit side: brightest where the slope squares up to the sun and near the crest
 float hot=smoothstep(.10,.92,nl)*.55+.45*up;
 vec3 warm=mix(cLit,cShade,.34);
 vec3 lc=mix(warm,cLit,smoothstep(.05,.5,hot));
 lc=mix(lc,cSun,smoothstep(.48,1.,hot)*.62*dd);
 float line=smoothstep(.15,.95,rip)*ra;
 lc=mix(lc,warm*.94,line*.62);
 lc=mix(lc,cSun,smoothstep(.2,.95,-rip)*ra*.25*dd);
 vec3 c=mix(sc,lc,smoothstep(.0,1.,key));
 // air
 float f=1.-exp(-pow(t/mix(140.,165.,uGold),1.25));
 vec3 hz=mix(cHaze,cSun,exp(-length((px-uSun)/uS)*2.4)*.55*uDay);
 c=mix(c,hz,f*.93);
 // we stand in the shade of the nearest dune; only its edge is lit
 float nz=p.z-nearZ(p.x);
 if(nz<.0&&p.z<13.){float k=smoothstep(uFg-uS*.22,uFg+uS*.05,px.y);
  vec3 f2=mix(mix(cShade,cLit,.05),cDeep,k);f2=mix(f2,cLit,(.045+.06*(1.-k))*rip*(.4+.6*patch_));
  c=mix(f2,mix(cLit,cSun,.4*dd),smoothstep(-.075,-.02,nz)*mix(.35,.9,dd));}
 return c;
}
void main(){
 vec2 px=vec2(gl_FragCoord.x,uH-gl_FragCoord.y)/uDpr-uOrg;
 float x=px.x/uRes.x;
 float cut=uCut+16.*sin(x*4.2+uSeed*4.+.6)+7.*sin(x*9.+uSeed);
 if(uCut>0.&&px.y>cut)discard;
 vec3 c;
 if(uAA>.5)c=.5*(shade(px+vec2(.25,.12)/uDpr)+shade(px-vec2(.25,.12)/uDpr)); else c=shade(px);
 if(uCut>0.)c=mix(c,cDeep,.75*smoothstep(26.,0.,cut-px.y));
 float gr=h1(floor(gl_FragCoord.xy)+.5)-.5;
 c+=gr*.028;
 gl_FragColor=vec4(c,1.);
}`;
const $=(id)=>document.getElementById(id);
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x)), mix=(a,b,t)=>a+(b-a)*t, ss=(a,b,x)=>{x=clamp((x-a)/(b-a),0,1);return x*x*(3-2*x)};
const still=()=>!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);

/* ---------- the day: every colour, by how full the lock is ---------- */
const DAY=[
 //pct  top       mid       low       lit       shade     deep      sun       haze      sheet
 [0,  '#061226','#0B2340','#1C4460','#5F88A0','#12283E','#091728','#F6E3B8','#1B3E58','#8FB1BE'],
 [22, '#08192F','#123450','#3F6172','#5F7F8C','#182C42','#0D1A2C','#FFD9A0','#365668','#9DB8BE'],
 [38, '#0A2541','#1F4D68','#B9715E','#B4745F','#2B2B40','#161D30','#FFB878','#8E6764','#DDA182'],
 [50, '#0C3050','#33677C','#EE8A62','#E8875A','#3C2A3C','#22192B','#FFC07E','#CF8468','#EFA072'],
 [65, '#0E3F60','#427A8A','#FFB377','#F59A5C','#4E2C39','#2C1926','#FFD592','#F0AE82','#F6AE74'],
 [73, '#11496A','#437C8C','#FFC58C','#FBA967','#63342F','#381C24','#FFE0A4','#F6C299','#F8B67E'],
 [80, '#8CC4CE','#BCDDD6','#FFE2B4','#FFB973','#85452F','#4C2420','#FFF0C4','#FADDB8','#FBBE86'],
 [96, '#79BFD2','#B9E0DE','#FFF0CF','#FFC583','#9B5434','#5A2A20','#FFF8DE','#FBE8CB','#FDC68E'],
 [100,'#F59A1C','#FFB836','#FFDE86','#FFC45C','#9A4318','#5A2210','#FFF0B8','#FFD27C','#FFCB73']];
const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
const css=c=>'rgb('+c.map(v=>Math.round(clamp(v,0,1)*255)).join(',')+')';
function pal(p){let i=0;while(i<DAY.length-2&&p>DAY[i+1][0])i++;const a=DAY[i],b=DAY[i+1],t=clamp((p-a[0])/(b[0]-a[0]),0,1);
 const o={};['top','mid','low','lit','shade','deep','sun','haze','sheet'].forEach((k,j)=>{const x=hex(a[j+1]),y=hex(b[j+1]);o[k]=x.map((v,n)=>Math.sqrt(mix(v*v,y[n]*y[n],t)))});return o}
const INK='#1c1019', skyInk=p=>p>=76.5?INK:'#fff';
// the sky never rests between dark and bright, or between morning and gold, so text on it always reads
const rest=p=>p>=99.95?100:p>96?96:p>=76.5?Math.max(p,80):Math.min(p,73);


/* ---------- the land ---------- */
const land=$('land'), air=$('air'), out=land.getContext('2d'), breath=air.getContext('2d');
const DPR=Math.min(2,window.devicePixelRatio||1);
const glc=document.createElement('canvas');
let gl=null,U={},prog,cost=0; // cost: measured milliseconds per million pixels on this phone
function setupGL(){
 const p=gl.createProgram();
 for(const[t,s]of[[gl.VERTEX_SHADER,'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}'],[gl.FRAGMENT_SHADER,FS]]){const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(o)||'shader');gl.attachShader(p,o)}
 gl.bindAttribLocation(p,0,'a');gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('link');
 prog=p;U={};const n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);for(let i=0;i<n;i++){const k=gl.getActiveUniform(p,i).name;U[k]=gl.getUniformLocation(p,k)}
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
 gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.enable(gl.SCISSOR_TEST);gl.useProgram(p);
}
try{gl=glc.getContext('webgl',{alpha:false,antialias:false,preserveDrawingBuffer:true,powerPreference:'low-power'});
 if(gl){const pf=gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT);if(!pf||pf.precision<20)gl=null}
 if(gl)setupGL()}catch(e){gl=null}
// Phones drop the graphics context of an app in the background. The picture on screen is a plain canvas, so it stays.
let lost=false;
glc.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;job++;shownKey=''});
glc.addEventListener('webglcontextrestored',()=>{try{setupGL();lost=false}catch(e){gl=null}if(again)again()});
const useGL=()=>gl&&!lost;
function room(w,h){if(glc.width<w||glc.height<h){glc.width=Math.max(w,glc.width);glc.height=Math.max(h,glc.height)}}
// draw regions at scale k, only rows y0..y1 (pixels from the top)
function drawGL(regs,H,k,aa,y0,y1){
 const T=Math.round(H*k);
 for(const r of regs){const P=pal(r.cp),a=Math.max(y0,Math.floor(r.y*k)),b=Math.min(y1,Math.ceil((r.y+r.h)*k));if(b<=a)continue;
  gl.scissor(0,T-b,Math.ceil(r.w*k),b-a);
  const f=(n,...v)=>U[n]&&gl['uniform'+v.length+'f'](U[n],...v);
  f('uRes',r.w,r.h);f('uOrg',0,r.y);f('uH',T);f('uDpr',k);f('uHor',r.hor);f('uS',r.S);f('uSun',r.sx,r.sy);f('uR',r.R);f('uCam',r.cam);f('uSeed',r.seed||0);
  f('uDay',ss(4,66,r.cp));f('uHigh',ss(40,96,r.cp));f('uCut',r.cut||0);f('uFg',r.fg);f('uRip',r.rip||165);f('uLate',r.late||0);f('uNear',clamp(r.cam-(r.fg-r.S*.13-r.hor)/r.S*6.9,.3,r.cam-.4));f('uAA',aa);f('uGold',ss(97,100,r.cp));
  for(const[n,c]of Object.entries({cTop:'top',cMid:'mid',cLow:'low',cLit:'lit',cShade:'shade',cSun:'sun',cHaze:'haze',cDeep:'deep'}))f(n,...P[c]);
  gl.drawArrays(gl.TRIANGLES,0,3)}}
const sync=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4)); // wait for the graphics chip, to know its real speed
function show(w,h){out.setTransform(1,0,0,1,0,0);out.imageSmoothingQuality='high';out.drawImage(glc,0,glc.height-h,w,h,0,0,land.width,land.height)}
let job=0,shownKey='',again=null;
const kept=new Map(); // the last few finished pictures, so going back to a screen is instant
function fit(w,h){for(const[c,d]of[[land,DPR],[air,1]]){const x=Math.round(w*d),y=Math.round(h*d);if(c.width!==x||c.height!==y){c.width=x;c.height=y}c.style.width=w+'px';c.style.height=h+'px'}}
function live(regs,h){ // a fast, softer frame: while the sun moves, and until the full picture is ready
 if(!useGL())return draw2D(regs);const k=.62,w=Math.ceil(land.width/DPR*k),H=Math.round(h*k);room(w,H);gl.viewport(0,0,w,H);
 const t=performance.now();drawGL(regs,h,k,0,0,H);if(!cost){sync();cost=Math.max(.01,(performance.now()-t)/(w*H)*1e6)}
 show(w,H)}
function finish(regs,h,key){ // the full picture, painted in thin bands so the phone never stalls
 const id=++job;let done;api.painted=new Promise(r=>done=r);
 if(!useGL()){draw2D(regs);keep(key);return done()}
 const px=land.width*land.height;
 let k=Math.min(DPR,Math.sqrt(5e6/(px/DPR/DPR))),aa=1;
 if(cost*px*2/1e6>4000)aa=0;                // a slow phone gets one sample per pixel,
 if(cost*px/1e6>4000)k=Math.min(k,1.25);    // and a very slow one a softer picture
 const w=Math.ceil(land.width/DPR*k),T=Math.round(h*k);room(w,T);
 let y=0,rows=Math.max(8,Math.min(160,Math.round(24/(cost*w*(1+aa)/1e6))));
 (function band(){if(id!==job||!useGL())return done();gl.viewport(0,0,w,T);const t=performance.now(),e=Math.min(T,y+rows);
  drawGL(regs,h,k,aa,y,e);sync();const ms=performance.now()-t;rows=clamp(Math.round(rows*clamp(24/Math.max(ms,1),.4,2)),8,400);y=e;
  if(y<T)requestAnimationFrame(band);else{show(w,T);keep(key);done()}})()}
function keep(key){shownKey=key;const c=document.createElement('canvas');c.width=land.width;c.height=land.height;c.getContext('2d').drawImage(land,0,0);kept.delete(key);kept.set(key,c);if(kept.size>3)kept.delete(kept.keys().next().value)}
function recall(key){const c=kept.get(key);if(!c||c.width!==land.width||c.height!==land.height)return false;job++;out.setTransform(1,0,0,1,0,0);out.drawImage(c,0,0);shownKey=key;api.painted=Promise.resolve();return true}
function picture(regs,h,key,soft=true){if(recall(key))return;if(soft)live(regs,h);finish(regs,h,key)}

/* the same place without WebGL: painted dunes, same light, same colours */
function draw2D(regs){const c=out;c.setTransform(DPR,0,0,DPR,0,0);
 for(const r of regs){const P=pal(r.cp),day=ss(4,66,r.cp),S=r.S,W=r.w,mx=(a,b,t)=>css(a.map((v,i)=>mix(v,b[i],t)));
  c.save();c.beginPath();c.moveTo(0,r.y);c.lineTo(W,r.y);const cut=r.cut||r.h;for(let x=W;x>=0;x-=8){const u=x/W;c.lineTo(x,r.y+cut+(r.cut?16*Math.sin(u*4.2+r.seed*4+.6)+7*Math.sin(u*9+r.seed):0))}c.lineTo(0,r.y+cut);c.clip();c.translate(0,r.y);
  let g=c.createLinearGradient(0,0,0,r.hor);g.addColorStop(0,css(P.top));g.addColorStop(.5,css(P.top));g.addColorStop(.8,css(P.mid));g.addColorStop(1,css(P.low));c.fillStyle=g;c.fillRect(0,0,W,r.h);
  for(let i=8;i>0;i--){c.globalAlpha=.045*day;c.fillStyle=css(P.sun);c.beginPath();c.arc(r.sx,r.sy,r.R+i*i*S*.007+i*4,0,7);c.fill()}c.globalAlpha=1;
  if(day<.5){c.fillStyle='#f3ecd8';for(let i=0;i<150;i++){const a=Math.abs(Math.sin(i*91.7)*4e4)%1,b=Math.abs(Math.sin(i*37.3)*4e4)%1;c.globalAlpha=(1-day*2)*(.3+.7*a);c.fillRect(b*W,a*r.hor*.8,1.4,1.4)}c.globalAlpha=1}
  if(day>.03){c.fillStyle=css(P.sun);c.beginPath();c.arc(r.sx,r.sy,r.R,0,7);c.fill()}
  const far=(y,a,f,ph,t)=>{c.fillStyle=mx(P.lit,P.haze,t);c.beginPath();c.moveTo(0,r.h);for(let x=0;x<=W+4;x+=4)c.lineTo(x,r.hor+y-a*Math.pow(Math.abs(Math.sin(x/S*f+ph)),1.5));c.lineTo(W,r.h);c.fill()};
  far(S*.02,S*.07,1.7,.4,.86);far(S*.05,S*.08,2.3,2,.66);far(S*.1,S*.09,1.4,1.1,.42);
  // hero dune: crest from the summit winding down to the foreground
  const cx=W*.5,top=[cx-S*.2,r.hor-S*.13],pts=[];for(let i=0;i<=40;i++){const u=i/40;pts.push([mix(top[0],cx+S*.2,u)+Math.sin(u*5.2)*S*.1*u,mix(top[1],r.hor+S*.5,Math.pow(u,1.25))])}
  g=c.createLinearGradient(top[0],top[1],cx+S*.6,r.hor+S*.4);g.addColorStop(0,mx(P.lit,P.sun,.35*day));g.addColorStop(1,mx(P.lit,P.shade,.25));c.fillStyle=g;
  c.beginPath();c.moveTo(...top);c.bezierCurveTo(cx+S*.12,r.hor-S*.02,cx+S*.4,r.hor+S*.1,W+9,r.hor+S*.12);c.lineTo(W+9,r.h);c.lineTo(0,r.h);c.closePath();c.fill();
  c.strokeStyle=mx(P.lit,P.shade,.5);c.lineWidth=.8;for(let i=1;i<22;i++){c.globalAlpha=.32;c.beginPath();for(let x=0;x<=W;x+=6){const y=r.hor+S*(.1+.018*i*(1+i*.03))+Math.sin(x/S*7+i*.5)*4;x?c.lineTo(x,y):c.moveTo(x,y)}c.stroke()}c.globalAlpha=1;
  g=c.createLinearGradient(0,top[1],0,r.hor+S*.5);g.addColorStop(0,css(P.shade));g.addColorStop(1,css(P.deep));c.fillStyle=g;
  c.beginPath();c.moveTo(...top);pts.forEach(p=>c.lineTo(...p));c.lineTo(-9,r.h);c.lineTo(-9,r.hor+S*.12);c.bezierCurveTo(cx-S*.45,r.hor+S*.08,cx-S*.3,r.hor,...top);c.fill();
  c.fillStyle=g=c.createLinearGradient(0,r.hor+S*.3,0,r.h);g.addColorStop(0,css(P.shade));g.addColorStop(.35,css(P.deep));g.addColorStop(1,css(P.deep));
  c.beginPath();c.moveTo(0,r.fg-S*.02);c.bezierCurveTo(W*.3,r.fg-S*.02,W*.6,r.fg-S*.2,W,r.fg-S*.13);c.lineTo(W,r.h);c.lineTo(0,r.h);c.fill();
  c.restore()}}


/* ---------- where the sun stands ---------- */
function placeReg(pct,m,cp=rest(pct)){ // m: measured layout
 const W=m.W,H=m.H,wide=W>=800, S=Math.min(wide?Math.min(W*.62,H*.95):Math.max(W*1.12,H*.46),(m.fgT-m.skyB)*(wide?2.4:2.6));
 const open=ss(97,100,cp);
 const room=m.fgT-m.skyB, hor=m.skyB+room*mix(.62,.70,open);
 const gy=m.skyB+Math.max(26,room*.13), gx=wide?W*.74:W-m.pad-28, base=hor+S*.10;
 const u=pct/100, y=mix(base,gy,u), x=mix(wide?W*.55:W*.5,gx,Math.sin(u*Math.PI/2));
 return {x:0,y:0,w:W,h:H,hor,S,pct,cp,sx:mix(x,wide?W*.68:W*.60,open),sy:mix(y,hor-S*.21,open),R:mix(wide?26:19,S*.20,open),cam:mix(5,7.2,open),seed:0,fg:m.fgT,gx,gy,base,late:m.late||0}}
function sunAt(pct,m){const r=placeReg(pct,m,90);return[r.sx,r.sy]}


function drawPath(r,m,o){const svg=$('path');if(!r||r.cp>97||o.noPath){svg.innerHTML='';return}
 let d='';for(let p=r.pct;p<=100;p+=1){const[x,y]=sunAt(p,m);if(Math.hypot(x-r.sx,y-r.sy)<r.R+9||Math.hypot(x-r.gx,y-r.gy)<27)continue;d+=(d?'L':'M')+x.toFixed(1)+' '+y.toFixed(1)}
 const col=skyInk(r.cp);let s=o.tight?'':`<path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-dasharray="0 9"/>`;
 if(!o.tight&&Math.hypot(r.sx-r.gx,r.sy-r.gy)>3)s+=`<circle cx="${r.gx}" cy="${r.gy}" r="20" fill="none" stroke="${col}" stroke-width="2"/>`;
 if(o.ghost!=null){const[x,y]=sunAt(o.ghost,m);s+=`<circle cx="${x}" cy="${y}" r="${r.R}" fill="${css(pal(r.cp).sun)}" fill-opacity=".45" stroke="${col}" stroke-width="2"/>`}
 if(r.pct<30)s+=`<circle cx="${r.sx}" cy="${r.sy}" r="5" fill="${css(pal(r.pct).sun)}"/>`;
 svg.innerHTML=s}
function theme(p,shade){const P=pal(p),R=document.documentElement.style;R.setProperty('--sky',skyInk(p));R.setProperty('--sun',css(P.sun));R.setProperty('--shade',shade||css(P.deep));R.setProperty('--sheet',css(P.sheet));
 const t=document.querySelector('meta[name=theme-color]');if(t)t.content=css(P.top)}

/* sand lifting off the crest, and nothing else moves */
let cur=null,last=0;
const grains=Array.from({length:54},()=>({z:0,l:1,v:1}));
function breeze(t){requestAnimationFrame(breeze);if(document.hidden||!cur||still()||t-last<33)return;const dt=Math.min(.06,(t-last)/1000);last=t;
 const c=breath,r=cur;c.clearRect(0,0,air.width,air.height);c.strokeStyle=css(pal(r.cp).sun);c.lineCap='round';
 for(const g of grains){g.l+=dt*g.v;if(!(g.l<1)){g.l=0;g.v=.35+Math.random()*.5;g.z=15+Math.random()*13;g.dx=1.6+Math.random()*2.6;g.dy=.1+Math.random()*.45}
  const z=g.z,x0=4.6-z*.29+3*Math.sin(z*.225+.2)+1.15*Math.sin(z*.47-1.1)*ss(9,14,z)*(1-ss(22,28,z)),h=z<27?10.1*Math.pow(ss(1,33.5,z)*1.1161,.92):10.1/(1+.085*(z-27)),x=x0-g.dx*g.l,y=h+g.dy*g.l*(1-g.l*.9),X=r.w/2+r.S*x/g.z,Y=r.hor-r.S*(y-r.cam)/g.z;
  if(Y>r.fg-r.S*.17)continue;c.globalAlpha=(.10+.32*ss(20,70,r.cp))*Math.sin(Math.PI*g.l);c.lineWidth=11/g.z;c.beginPath();c.moveTo(X,Y);c.lineTo(X+r.S*.6/g.z,Y+1);c.stroke()}
 c.globalAlpha=1}
if(useGL())requestAnimationFrame(breeze);

/* ---------- what the screens ask for ---------- */
let anim=0,was=null; // was: the last place shown, so the sun moves from there
function start(w,h){cancelAnimationFrame(anim);job++;cur=null;breath.clearRect(0,0,air.width,air.height);fit(w,h);$('stage').style.height=h+'px';$('path').innerHTML=''}
const keyOf=(...a)=>JSON.stringify(a);
const api={painted:Promise.resolve(),pal,css,skyInk,rest,still,
 // o: {W,H,skyB,fgT,pad,late, pct, id, ghost, noPath, move}. onSun(x, y, hidden) places the goal label.
 place(o,onSun){
  const m={W:o.W,H:o.H,skyB:o.skyB,fgT:o.fgT,pad:o.pad,late:o.late},to=o.pct,key=keyOf('place',m,to),tight=m.fgT-m.skyB<130;
  const put=(p,mm,cp=rest(p))=>{const r=placeReg(p,mm,cp);theme(cp);drawPath(r,mm,{noPath:o.noPath,ghost:o.ghost,tight});onSun(r.gx,r.gy,tight);return r};
  const before=was&&was.id===o.id&&was.m.W===m.W?was:null;was={id:o.id,pct:to,m};
  if(shownKey===key&&cur){put(to,m);return} // same picture: only the outline of the next sun can have changed
  again=()=>{kept.clear();shownKey='';cur=null;api.place(o,onSun)};
  start(o.W,o.H);
  const p0=before?before.pct:Math.max(0,to-(to>99?30:22)),m0=before?before.m:m;
  if(!o.move||still()||(before&&p0===to&&keyOf(m0)===keyOf(m))){const r=put(to,m);picture([r],m.H,key);cur=r;return}
  const t0=performance.now(),D=p0===to?600:to>99?2400:1700;let n=0;
  (function f(){const u=clamp((performance.now()-t0)/D,0,1),e=1-Math.pow(1-u,3),mm={...m,late:mix(m0.late,m.late,e),skyB:mix(m0.skyB,m.skyB,e),fgT:mix(m0.fgT,m.fgT,e)};n++;
   const slow=(n>1&&cost*m.W*m.H*.385/1e6>70)||(n>6&&(performance.now()-t0)/n>55); // too slow to be smooth: go straight to the finished picture
   if(u<1&&!slow){live([put(mix(p0,to,e),mm,mix(rest(p0),rest(to),e))],m.H);anim=requestAnimationFrame(f)}else{const r=put(to,m);picture([r],m.H,key);cur=r}})()},
 // strips: [{pct, h, open}] from top to bottom. foot: the height kept for the buttons at the bottom of the last one.
 list(W,strips,foot){
  const H=strips.reduce((t,s)=>t+s.h,0),key=keyOf('list',W,strips,foot),wide=W>=800;theme(100);if(shownKey===key)return;again=()=>{kept.clear();shownKey='';api.list(W,strips,foot)};
  start(W,H);was=null;let y=0;
  const regs=strips.map((s,i)=>{const h=s.h,end=i===strips.length-1,top=i?0:34,off=i?14:0,u=h-top-(end?foot:0),hor=top+u*.72,S=wide?W*.40:Math.min(W*.86,u*1.36)*(W<350?.8:1);
   const gx=wide?W*.72:W-62,k=s.pct/100;
   const r={x:0,y,w:W,h:h+(end?0:46),hor:hor+off,S,pct:s.pct,cp:rest(s.pct),sx:s.open?W*(wide?.7:.76):mix(W*.62,gx,k),sy:s.open?hor-S*.10:mix(hor+S*.08,(i?0:44)+u*.27+off,k),R:s.open?S*.155:wide?20:14,cam:s.open?7:6.2,seed:[0,.9,-.55][i%3],cut:end?0:h+14,fg:end?h-foot+6:h+60,late:s.open?0:1};
   y+=h;return r}).reverse();
  picture(regs,H,key)},
 // the strip of night above the forms
 head(W){const H=300,wide=W>=800,key=keyOf('head',W);theme(8,'#3B1A22');document.documentElement.style.setProperty('--sun','#FFD59A');document.documentElement.style.setProperty('--sheet','#F8BC82');if(shownKey===key)return;again=()=>{kept.clear();shownKey='';api.head(W)};start(W,H);was=null;
  picture([{x:0,y:0,w:W,h:H,hor:172,S:wide?W*.4:W*.8,pct:8,cp:8,sx:W*.7,sy:202,R:14,cam:5.5,seed:.9,fg:400}],H,key)},
};
return api;
})();
