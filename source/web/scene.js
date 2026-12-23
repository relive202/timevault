// The desert behind the screens. It only draws: it never sees the wallet, the locks' addresses or anything that moves money.
// The height of the sun is how full the lock is.
//
// Two layers, so the sun can move without redrawing the sand:
//   SKY   a small shader, cheap enough to run on every frame of a movement.
//   LAND  still pictures of the dunes, clear where there is sky. One costs a phone up to a few seconds, so it is never drawn per frame.
// When the light changes, a soft picture of the new land fades in as the sun moves. The sharp one is painted in thin bands afterwards.
// Without WebGL both layers are painted in 2D and move the same way.
window.TVScene = (() => {
'use strict';
const EXTRA = 320; // sand painted below the page, for when the picture is pushed up by a sheet

/* ---------- shaders ---------- */
const HEAD = `precision highp float;
uniform vec2 uRes,uOrg,uSun; uniform float uH,uDpr,uHor,uS,uR,uCam,uCx,uSeed,uDay,uHigh,uCut,uFg,uAA,uGold,uNear,uLate,uBake;
uniform vec3 cTop,cMid,cLow,cLit,cShade,cSun,cHaze,cDeep;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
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
 c=mix(c,cSun,clamp(mix(max(0.,g-.13),gs,.8)*max(uDay,.38)*mix((.42+.26*uHigh)*(1.-.35*uLate),.62,uGold),0.,1.));
 // stars
 float ng=1.-smoothstep(.05,.62,uDay);
 if(ng>.004){
 vec2 sp=px/7.;vec2 id=floor(sp);float r=h1(id+3.7);
 vec2 o=vec2(h1(id+11.),h1(id+29.))*.6+.2;
 float band=exp(-pow((px.x*.55+px.y-uHor*.72)/(uS*.24),2.));
 float st=step(.965-.05*band,r)*smoothstep(.17,.03,length(fract(sp)-o)*(.65+2.*fract(r*77.)));
 c+=st*ng*vec3(.95,.93,.85)*(1.-smoothstep(.6,1.,v))*(.35+.65*fract(r*311.));
 c+=band*ng*vec3(.05,.07,.085)*vn(px/uS*9.)*(1.-smoothstep(.5,1.,v));}
 // the sun
 float w=.1+.75/uDpr;
 c=mix(c,mix(cSun,vec3(1),.35*uHigh),(1.-smoothstep(uR-w,uR+w,length(px-uSun)))*mix(.92,1.,uDay));
 return c;
}
float grain(){return (h1(floor(gl_FragCoord.xy)+.5)-.5)*.028;}
vec2 spot(){return vec2(gl_FragCoord.x,uH-gl_FragCoord.y)/uDpr-uOrg;}
`;
const SKY = HEAD + `void main(){gl_FragColor=vec4(sky(spot())+grain(),1.);}`;
const LAND = HEAD + `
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
 float zc=46.-.75*x+3.*sin(x*.16+uSeed);
 h=max(h,(1.6+5.2*smoothstep(-6.,24.,x)+.7*sin(x*.5))*prof(z-zc,15.,12.));
 zc=88.+.45*x+7.*sin(x*.07+2.+uSeed);
 h=max(h,(6.4+3.8*sin(x*.055+.6+uSeed*2.)+.8*sin(x*.19))*prof(z-zc,22.,18.));
 zc=145.-.35*x+10.*sin(x*.045+uSeed);
 h=max(h,(10.2+4.2*sin(x*.034+2.4-uSeed)+1.1*sin(x*.13+1.))*prof(z-zc,34.,26.));
 zc=230.+.2*x;
 h=max(h,(15.5+4.5*sin(x*.021+.4+uSeed)+1.9*sin(x*.06))*prof(z-zc,50.,40.));
 return h+.14*sin(x*.31+z*.17)*sin(z*.23-x*.11);
}
float gNear,gFlat,gOpen; // how closely the last ray passed the sand it missed; 1 where the near dune is plain shade
// colour and cover of one point: cover 0 is open sky
vec4 shade(vec2 px){
 vec3 ro=vec3(0,uCam,0),rd=normalize(vec3((px.x-uCx)/uS,(uHor-px.y)/uS,1.));
 float t=.6,pt=t;bool hit=false;gNear=1.;gFlat=0.;gOpen=1.;
 if(rd.y<.30){
 for(int i=0;i<200;i++){vec3 p=ro+rd*t;float e=p.y-map(p.xz);
  if(e<.0006*t){hit=true;break;}
  gNear=min(gNear,e/t);
  pt=t;t+=max(e*(t<13.?.4:.62),.0016*t);if(t>330.)break;}
 if(!hit&&t<=330.&&rd.y<0.)hit=true;} // out of steps while skimming a slope: below the horizon it is still sand
 if(!hit)return uBake>.5?vec4(sky(px),1.):vec4(0.);
 gOpen=0.;
 float a=pt,b=t;for(int i=0;i<6;i++){float m=.5*(a+b);vec3 p=ro+rd*m;if(p.y<map(p.xz))b=m;else a=m;}t=b;
 vec3 p=ro+rd*t;
 float s,rip,ra,patch_;
 // wind ripples, kept at the same scale on paper however far the sand is
 vec2 w=normalize(vec2(.55,.83));
 float lv=log2(t*.55),l0=floor(lv),lf=lv-l0;
 vec2 q=p.xz+vec2(vn(p.xz*.34),vn(p.xz*.31+7.))*2.6;q+=.10*vec2(vn(p.xz*1.7),vn(p.xz*1.9+3.));
 s=dot(q,w)*165.;
 float r0=sin(s/exp2(l0)),r1=sin(s/exp2(l0+1.));
 rip=mix(r0,r1,smoothstep(.15,.85,lf));
 patch_=smoothstep(.2,.75,vn(p.xz*vec2(.24,.15)+uSeed*5.));
 float dd=smoothstep(.18,.5,uDay);
 // we stand in the shade of the nearest dune; only its edge is lit
 float nz=p.z-nearZ(p.x);bool near=nz<0.&&p.z<13.;vec3 f2=vec3(0);
 if(near){float k=smoothstep(uFg-uS*.22,uFg+uS*.05,px.y);
  f2=mix(mix(cShade,cLit,.05),cDeep,k);f2=mix(f2,cLit,(.045+.06*(1.-k))*rip*(.4+.6*patch_));
  if(nz<-.3){gFlat=1.;return vec4(f2,1.);}}
 float e=.0016*t+.004;
 vec2 g=vec2(map(p.xz+vec2(e,0))-map(p.xz-vec2(e,0)),map(p.xz+vec2(0,e))-map(p.xz-vec2(0,e)))/(2.*e);
 vec3 n0=normalize(vec3(-g.x,1.,-g.y));
 ra=(.35+.65*patch_)*exp(-t/60.);
 vec3 n=normalize(n0+vec3(w.x,0.,w.y)*rip*ra*.10);
 // light
 float el=mix(.19,.62,uHigh);
 vec3 L=normalize(vec3(.95,el,mix(.40,-.10,uHigh)));
 float sh=1.,tt=.10+.008*t;
 for(int i=0;i<40;i++){vec3 s2=p+L*tt;s2.y+=.015;float k=s2.y-map(s2.xz);sh=min(sh,.5+.5*k/(.03*tt+.012)+smoothstep(2.5,8.,tt));if(sh<0.)break;tt+=max(k*.7,.03*tt+.02);if(tt>8.)break;} // only its own shadows: one thrown from outside the picture looks like a fault
 sh=smoothstep(0.,1.,sh);
 float nl=dot(n,L);
 float sunk=smoothstep(.0,.16,nl)*sh;
 vec3 M=normalize(vec3(-.75,.55,.15));
 float moon=smoothstep(.1,.95,dot(n,M))*.95;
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
 if(near)c=mix(f2,mix(cLit,cSun,.4*dd),smoothstep(-.075,-.02,nz)*mix(.35,.9,dd));
 return vec4(c,1.);
}
void main(){
 vec2 px=spot();
 float x=px.x/uRes.x;
 float cut=uCut+11.*sin(x*4.2+uSeed*4.+.6)+5.*sin(x*9.+uSeed),hide=1.;
 if(uCut>0.){hide=clamp((cut-px.y)*uDpr+.5,0.,1.);if(hide<=0.)discard;}
 vec4 c=shade(px+vec2(.125,.375)/uDpr*step(.5,uAA));
 if(uAA>.5&&gFlat<.5){ // smooth edges: more samples, but none in plain sky or plain shade
  float n1=gNear,o1=gOpen;
  c+=shade(px+vec2(-.125,-.375)/uDpr);
  if((o1*gOpen>.5&&min(n1,gNear)>2.5/(uS*uDpr))||uAA<1.5)c*=.5;
  else c=.25*(c+shade(px+vec2(-.375,.125)/uDpr)+shade(px+vec2(.375,-.125)/uDpr));}
 if(uCut>0.)c.rgb=mix(c.rgb,cDeep*c.a,.75*smoothstep(26.,0.,cut-px.y));
 c.rgb+=grain()*c.a;
 c*=hide;gl_FragColor=vec4(min(c.rgb,vec3(c.a)),c.a);
}`;

/* ---------- small tools ---------- */
const $=(id)=>document.getElementById(id);
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x)), mix=(a,b,t)=>a+(b-a)*t, ss=(a,b,x)=>{x=clamp((x-a)/(b-a),0,1);return x*x*(3-2*x)};
const still=()=>!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
const now=()=>performance.now();
const box=(c,w,h)=>{c.style.width=w+'px';c.style.height=h+'px'};
// A number on its way somewhere. It keeps its speed when it is sent elsewhere, so nothing ever jumps.
//   go(to, ms)    arrives in that time
//   spring(to, w) critically damped: quick, then gentle, no bounce
function Glide(x){this.x=this.to=x;this.v=0;this.busy=false}
Glide.prototype={
 set(x){this.x=this.to=x;this.v=0;this.busy=false;return this},
 go(to,ms){this.x0=this.x;this.v0=this.v;this.to=to;this.D=ms/1000;this.t=0;this.w=0;this.busy=true;return this},
 spring(to,w,eps){this.to=to;this.w=w;this.eps=eps;this.busy=true;return this},
 step(dt){if(!this.busy)return;
  if(this.w){const d=this.x-this.to,k=(this.v+this.w*d)*dt,e=Math.exp(-this.w*dt);this.x=this.to+(d+k)*e;this.v=(this.v-this.w*k)*e;
   if(Math.abs(this.x-this.to)<this.eps&&Math.abs(this.v)<this.eps*8)this.set(this.to);return}
  this.t+=dt;const u=this.t/this.D,D=this.D;if(u>=1)return void this.set(this.to);
  const d=this.to-this.x0;this.x=this.x0+d*u*u*(3-2*u)+this.v0*D*u*(1-u)*(1-u);this.v=6*d*u*(1-u)/D+this.v0*(1-u)*(1-3*u)}};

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
const TONES=['top','mid','low','lit','shade','deep','sun','haze','sheet'];
const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
const css=c=>'rgb('+c.map(v=>Math.round(clamp(v,0,1)*255)).join(',')+')';
const blend=(a,b,t)=>a.map((v,n)=>Math.sqrt(mix(v*v,b[n]*b[n],t)));
function pal(p){let i=0;while(i<DAY.length-2&&p>DAY[i+1][0])i++;const a=DAY[i],b=DAY[i+1],t=clamp((p-a[0])/(b[0]-a[0]),0,1);
 const o={};TONES.forEach((k,j)=>{o[k]=blend(hex(a[j+1]),hex(b[j+1]),t)});return o}
const INK='#1c1019', skyInk=p=>p>=76.5?INK:'#fff';
// the sky never rests between dark and bright, or between morning and gold, so text on it always reads
const rest=p=>p>=99.95?100:p>96?96:p>=76.5?Math.max(p,80):Math.min(p,73);
const EVENING=38; // the hour after a lock has been paid out
// a look: the colours of an hour and how the light behaves in it
const lookOf=cp=>({p:pal(cp),day:ss(4,66,cp),high:ss(40,96,cp),gold:ss(97,100,cp)});
const toward=(name)=>{const o={};TONES.forEach((k,i)=>{o[k]=hex(name[i])});return o};
// Blue mixed with gold is grey, and gold mixed with night is mud. These two hours are passed through instead.
const CREAM=toward(['#FBE6BC','#FFF0CF','#FFF6DE','#FFD08E','#9B5030','#5A2816','#FFFBEA','#FFEBC6','#FDCC88']);
const DUSK=toward(['#7E3A52','#D8674F','#FFA95C','#DB7446','#4E2434','#2A1324','#FFD48C','#E89264','#E89264']);
function mixLook(a,b,t,via){const p={},m=via?.94*Math.pow(4*t*(1-t),.65):0;for(const k of TONES){p[k]=blend(a.p[k],b.p[k],t);if(m)p[k]=blend(p[k],via[k],m)}
 return {p,day:mix(a.day,b.day,t),high:mix(a.high,b.high,t),gold:mix(a.gold,b.gold,t)}}
const inkOn=(c)=>{const[r,g,b]=c.map(v=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4));return .2126*r+.7152*g+.0722*b>.197?INK:'#fff'};
function theme(p,shade){const P=pal(p),R=document.documentElement.style;R.setProperty('--sky',skyInk(p));R.setProperty('--sun',css(P.sun));R.setProperty('--shade',shade||css(P.deep));R.setProperty('--sheet',css(P.sheet));
 const t=document.querySelector('meta[name=theme-color]');if(t)t.content=css(P.top)}

/* ---------- the layers in the page ---------- */
const DPR=Math.min(2,window.devicePixelRatio||1);
const layer=(tag,z)=>{const e=document.createElement(tag);e.style.cssText='position:absolute;left:0;top:0;display:block;pointer-events:none;z-index:'+z;return e};
const stage=$('stage'),holder=$('pic')||stage,svg=$('path');
// skyStill keeps a copy of the resting sky, so it stays when the phone takes the graphics chip away. It is also the sky without WebGL.
const skyStill=layer('canvas',0),skyLive=layer('canvas',0),plain=layer('div',0),lands=layer('div',0),veil=layer('div',0),air=layer('canvas',0);
veil.style.opacity=0;plain.style.display='none'; // plain: flat sand under the horizon, only until the first dunes are drawn
if(holder)for(const e of[skyStill,skyLive,plain,lands,veil,air])holder.insertBefore(e,svg&&svg.parentNode===holder?svg:null);
const ink2=skyStill.getContext('2d'),breath=air.getContext('2d');

/* ---------- WebGL: one small program for the sky, one costly one for the land ---------- */
function Painter(canvas,code,opts,onLost,onBack){
 const me={gl:null,U:{},lost:false};
 const setup=()=>{const gl=me.gl,p=gl.createProgram();
  for(const[t,s]of[[gl.VERTEX_SHADER,'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}'],[gl.FRAGMENT_SHADER,code]]){const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(o)||'shader');gl.attachShader(p,o)}
  gl.bindAttribLocation(p,0,'a');gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('link');
  me.U={};const n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);for(let i=0;i<n;i++){const k=gl.getActiveUniform(p,i).name;me.U[k]=gl.getUniformLocation(p,k)}
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.enable(gl.SCISSOR_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.useProgram(p)};
 try{me.gl=canvas.getContext('webgl',{antialias:false,depth:false,stencil:false,...opts});
  if(me.gl){const pf=me.gl.getShaderPrecisionFormat(me.gl.FRAGMENT_SHADER,me.gl.HIGH_FLOAT);if(!pf||pf.precision<20)me.gl=null;else setup()}}catch(e){me.gl=null}
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();me.lost=true;onLost()});
 canvas.addEventListener('webglcontextrestored',()=>{try{setup();me.lost=false}catch(e){me.gl=null}onBack()});
 me.ok=()=>!!me.gl&&!me.lost;
 // wait for the graphics chip, to know its real speed
 me.sync=()=>me.gl.readPixels(0,0,1,1,me.gl.RGBA,me.gl.UNSIGNED_BYTE,new Uint8Array(4));
 // draws one region at scale k, only rows y0..y1 (pixels from the top), T rows in all
 me.draw=(r,T,k,aa,y0,y1,bake)=>{const gl=me.gl,L=r.look,P=L.p,a=Math.max(y0,Math.floor(r.y*k)),b=Math.min(y1,Math.ceil((r.y+r.h)*k));if(b<=a)return;
  gl.scissor(0,T-b,Math.ceil(r.w*k),b-a);
  const f=(n,...v)=>{if(me.U[n])gl['uniform'+v.length+'f'](me.U[n],...v)};
  f('uRes',r.w,r.h);f('uOrg',0,r.y);f('uH',T);f('uDpr',k);f('uHor',r.hor);f('uS',r.S);f('uSun',r.sx,r.sy);f('uR',r.R);f('uCam',r.cam);f('uCx',r.cx);f('uSeed',r.seed||0);
  f('uDay',L.day);f('uHigh',L.high);f('uGold',L.gold);f('uCut',r.cut||0);f('uFg',r.fg);f('uLate',r.late||0);f('uNear',clamp(r.cam-(r.fg-r.S*.13-r.hor)/r.S*6.9,.3,r.cam-.4));f('uAA',aa);f('uBake',bake?1:0);
  f('cTop',...P.top);f('cMid',...P.mid);f('cLow',...P.low);f('cLit',...P.lit);f('cShade',...P.shade);f('cSun',...P.sun);f('cHaze',...P.haze);f('cDeep',...P.deep);
  gl.drawArrays(gl.TRIANGLES,0,3)};
 return me}
const glc=document.createElement('canvas');
const skyGL=Painter(skyLive,SKY,{alpha:false},()=>{skyLive.style.display='none'},()=>{skyLive.style.display='';if(at)drawSky(!moving())});
// If the land is lost the picture on screen is a plain canvas, so it stays. Painting starts again when the chip is back.
const landGL=Painter(glc,LAND,{alpha:true,premultipliedAlpha:true,preserveDrawingBuffer:true,powerPreference:'low-power'},()=>{job++;busyKey=''},()=>{forget();if(shown)shown.stale=true;queueSharp()});

/* ---------- the same place without WebGL: same light, same colours ---------- */
const mx=(a,b,t)=>css(a.map((v,i)=>mix(v,b[i],t)));
function sky2D(c,r,H){const L=r.look,P=L.p,S=r.S,W=r.w,late=r.late||0;
 let g=c.createLinearGradient(0,0,0,r.hor);for(const v of[0,.5,.62,.72,.8,.86,.93,1]){let q=P.top.map((x,i)=>mix(x,P.mid[i],ss(.53+.12*late,.86+.03*late,v)));q=q.map((x,i)=>mix(x,P.low[i],ss(.74+.06*late,1,v)));g.addColorStop(v,css(q))}c.fillStyle=g;c.fillRect(0,0,W,H);
 const ng=1-ss(.05,.62,L.day);
 if(ng>.01){c.fillStyle='#f3ecd8';for(let i=0;i<150;i++){const a=Math.abs(Math.sin(i*91.7)*4e4)%1,b=Math.abs(Math.sin(i*37.3)*4e4)%1,z=.8+.8*(Math.abs(Math.sin(i*7.1)*9e3)%1);c.globalAlpha=ng*(.25+.6*b)*(1-ss(.6,1,a));c.fillRect(b*W,a*r.hor,z,z)}}
 // printed halo: the same rings as the shader, one flat disc each
 const reach=mix(3.4+1.8*late,1.55,L.gold),amt=Math.max(L.day,.38)*mix((.42+.26*L.high)*(1-.35*late),.62,L.gold);
 let had=0;c.fillStyle=css(P.sun);for(let i=2;i<=9;i++){const want=clamp((i/9-.13)*1.1*amt,0,.95),a=1-(1-want)/(1-had);had=want;c.globalAlpha=a;const d=-Math.log(i/9)/reach*S;if(d>1){c.beginPath();c.ellipse(r.sx,r.sy,d,d/1.12,0,0,7);c.fill()}}
 // long thin clouds
 for(let i=0;i<7;i++){const a=Math.abs(Math.sin(i*12.9+4)*4e4)%1,b=Math.abs(Math.sin(i*78.2+1)*4e4)%1,x=a*W*1.1,y=r.hor*(.62+.31*(i/7)+.02*b),l=S*(.12+.2*b),near=Math.exp(-Math.hypot(x-r.sx,y-r.sy)/S*1.6);
  c.globalAlpha=(1-.6*late)*(.12+.5*L.day)*(1-.4*L.gold);c.fillStyle=mx(P.mid.map(v=>v*.82),P.sun,.25+.6*near);c.beginPath();c.moveTo(x-l,y);c.quadraticCurveTo(x-l*.3,y-S*.013,x+l,y);c.quadraticCurveTo(x+l*.2,y+S*.011,x-l,y);c.fill()}
 c.globalAlpha=mix(.92,1,L.day);c.fillStyle=css(P.sun.map(v=>mix(v,1,.35*L.high)));c.beginPath();c.arc(r.sx,r.sy,r.R,0,7);c.fill();c.globalAlpha=1}
function land2D(c,r){const L=r.look,P=L.p,day=L.day,S=r.S,W=r.w,H=r.h,cx=r.cx,up=r.cut||r.h;
 const far=(y,a,f,ph,t)=>{const g=c.createLinearGradient(0,r.hor-S*.1,0,r.hor+S*.2),k=mx(P.lit,P.haze,t);g.addColorStop(0,k);g.addColorStop(1,mx(P.shade,P.haze,t*.8));c.fillStyle=g;c.beginPath();c.moveTo(-2,H);for(let x=-2;x<=W+4;x+=4)c.lineTo(x,r.hor+y-a*Math.pow(.5+.5*Math.sin(x/S*f+ph),1.4));c.lineTo(W+4,H);c.fill()};
 far(0,S*.052,3.1,-.37,.9);far(S*.05,S*.07,4.1,2,.68);far(S*.1,S*.09,2.6,.3,.4);
 // the great dune: a winding crest from the summit down to us, lit on the right, shade on the left
 const top=[cx-S*.17,r.hor-S*.135],pts=[];for(let i=0;i<=40;i++){const u=i/40;pts.push([mix(top[0],cx+S*.2,u)+Math.sin(u*5.2)*S*.09*u,mix(top[1],r.hor+S*.5,Math.pow(u,1.25))])}
 let g=c.createLinearGradient(top[0],top[1],cx+S*.6,r.hor+S*.4);g.addColorStop(0,mx(P.lit,P.sun,.35*day));g.addColorStop(1,mx(P.lit,P.shade,.25));
 const lit=()=>{c.beginPath();c.moveTo(...top);c.bezierCurveTo(cx+S*.1,r.hor-S*.03,cx+S*.36,r.hor+S*.14,Math.max(W,cx+S*.5)+9,r.hor+S*.24);c.lineTo(W+9,H);c.lineTo(top[0],H);c.closePath()};
 c.fillStyle=g;lit();c.fill();
 c.save();lit();c.clip();c.strokeStyle=mx(P.lit,P.shade,.5);c.lineWidth=.7;for(let i=1;i<34;i++){c.globalAlpha=.22;c.beginPath();const y0=top[1]+S*(.012*i*(1+i*.035));for(let x=top[0];x<=W+6;x+=6){const y=y0+(x-top[0])*.34+Math.sin(x/S*9+i*.7)*S*.006;x>top[0]?c.lineTo(x,y):c.moveTo(x,y)}c.stroke()}c.restore();
 g=c.createLinearGradient(0,top[1],0,r.hor+S*.5);g.addColorStop(0,mx(P.shade,P.lit,.06));g.addColorStop(1,css(P.deep));c.fillStyle=g;
 c.beginPath();c.moveTo(...top);pts.forEach(p=>c.lineTo(...p));c.lineTo(-9,H);c.lineTo(-9,r.hor+S*.1);c.bezierCurveTo(cx-S*.45,r.hor+S*.06,cx-S*.3,r.hor-S*.05,...top);c.fill();
 // the dune we stand behind
 if(r.fg<up+S*.2){const edge=()=>{c.beginPath();c.moveTo(-9,r.fg+S*.02);c.bezierCurveTo(W*.25,r.fg-S*.12,W*.5,r.fg-S*.1,W*.72,r.fg-S*.02);c.quadraticCurveTo(W*.88,r.fg+S*.04,W+9,r.fg+S*.05)};
  g=c.createLinearGradient(0,r.fg-S*.1,0,r.fg+S*.3);g.addColorStop(0,mx(P.shade,P.lit,.05));g.addColorStop(1,css(P.deep));c.fillStyle=g;edge();c.lineTo(W+9,H);c.lineTo(-9,H);c.fill();
  c.strokeStyle=mx(P.lit,P.sun,.4*day);c.globalAlpha=mix(.35,.9,day);c.lineWidth=1.6;edge();c.stroke();c.globalAlpha=1}}
function flat2D(c,r){c.save();c.beginPath();c.moveTo(0,r.y);c.lineTo(r.w,r.y);const cut=r.cut||r.h;for(let x=r.w;x>=0;x-=6){const u=x/r.w;c.lineTo(x,r.y+cut+(r.cut?11*Math.sin(u*4.2+r.seed*4+.6)+5*Math.sin(u*9+r.seed):0))}c.closePath();c.clip();c.translate(0,r.y);sky2D(c,r,r.h);land2D(c,r);
 if(r.cut){const g=c.createLinearGradient(0,cut-40,0,cut+10);g.addColorStop(0,css(r.look.p.deep).replace('rgb','rgba').replace(')',',0)'));g.addColorStop(1,css(r.look.p.deep));c.fillStyle=g;c.fillRect(0,cut-40,r.w,80)}c.restore()}

/* ---------- where the sun stands ---------- */
// everything the shape of the land depends on. Whole pixels, so a redraw is not caused by a hair's breadth.
const layout=o=>({W:Math.round(o.W),H:Math.round(o.H),skyB:Math.round(o.skyB),fgT:Math.round(o.fgT),pad:Math.round(o.pad)});
function geom(m,open){ // open: 0 on the way, 1 for the great sun of a goal reached
 const {W,H}=m,wide=W>=800,room=m.fgT-m.skyB,S=Math.min(wide?Math.min(W*.62,H*.95):Math.max(W*1.12,H*.46),room*(wide?2.4:2.6));
 const hor=m.skyB+room*mix(.62,.70,open),k=clamp((370-room)/130,0,1),late=Math.max(wide?.9:0,k*k*(3-2*k));
 const gy=m.skyB+Math.max(26,room*.13),gx=wide?W*.74:W-m.pad-28,x0=wide?W*.62:W*.70,base=hor-S*.06,low=Math.min(gy+44,base-8);
 return {W,H,wide,S,hor,late,gx,gy,x0,base,s99:clamp((base-low)/(base-gy),.3,.98),cam:mix(5,7.2,open)}}
// s: how far along its path the sun is. 0 on the horizon, 1 in the goal ring. At 99% it still rests just under the ring.
const sOf=(p,m)=>{const k=geom(m,0).s99;return p<=99?p/99*k:mix(k,1,p-99)};
const pOf=(s,m)=>{const k=geom(m,0).s99;return clamp(s<=k?s/k*99:99+(s-k)/(1-k),0,100)};
function pathPt(s,m){const g=geom(m,0);return {x:mix(g.x0,g.gx,Math.sin(s*Math.PI/2)),y:mix(g.base,g.gy,s),R:g.wide?26:19,hor:g.hor}}
function goldPt(m){const g=geom(m,1);return {x:g.wide?g.W*.68:g.W*.60,y:g.hor-g.S*.21,R:g.S*.20,hor:g.hor}}
function setPt(m){const p=goldPt(m);p.y=p.hor+p.R*1.12+6;return p}
// kind: 'path' while saving, 'gold' at the goal, 'set' once it is paid out
const ptOf=(kind,s,m)=>kind==='gold'?goldPt(m):kind==='set'?setPt(m):pathPt(s,m);
const hourOf=t=>t.set?EVENING:rest(t.pct);
function landReg(t){const g=geom(t.m,t.kind==='path'?0:1),p=ptOf(t.kind,sOf(t.pct,t.m),t.m);
 return {x:0,y:0,w:g.W,h:g.H+EXTRA,hor:g.hor,S:g.S,cam:g.cam,cx:g.W/2,seed:0,fg:t.m.fgT,late:g.late,sx:p.x,sy:p.y,R:p.R,look:lookOf(hourOf(t))}}
const crest=r=>({peak:r.hor-r.S*(10.1-r.cam)/29,fg:r.fg}); // the two lines of the land that the eye follows

/* ---------- pictures of the land ---------- */
// cost: measured milliseconds per million samples on this phone. The first draw only warms up and is never timed.
let cost=0,warm=false,job=0;
const count={soft:0,sharp:0,sky:0}; // for tests
const kept=new Map(); // the last few finished pictures, so going back to a screen is instant
function room(w,h){if(glc.width<w||glc.height<h){glc.width=Math.max(w,glc.width);glc.height=Math.max(h,glc.height)}}
function picOf(w,h,W,H,key,sharp){const el=layer('canvas',0);el.width=w;el.height=h;box(el,W,H);return {el,W,H,key,sharp,stale:false,at:null,dune:false}}
function lift(w,h,W,H,key,sharp){const p=picOf(w,h,W,H,key,sharp);p.el.getContext('2d').drawImage(glc,0,glc.height-h,w,h,0,0,w,h);return p}
function clearGL(w,T){const gl=landGL.gl;gl.viewport(0,0,w,T);gl.scissor(0,0,w,T);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT)}
function paint2D(regs,W,H,key,flat){const k=Math.min(DPR,1.5),p=picOf(Math.ceil(W*k),Math.ceil(H*k),W,H,key,true),c=p.el.getContext('2d');if(!flat)p.at={peak:regs[0].hor-regs[0].S*.135,fg:regs[0].fg};c.scale(k,k);for(const r of regs)flat?flat2D(c,r):land2D(c,r);if(landGL.gl)p.stale=true;else keep(p);return p}
// a quick, soft picture: shown while the sun moves
function soft(regs,W,H,key,flat,small){
 if(!landGL.ok())return paint2D(regs,W,H,key,flat);
 count.soft++;
 if(!warm){room(64,64);clearGL(64,64);landGL.draw({...regs[0],y:0},64,.1,0,0,64,flat);landGL.sync();warm=true}
 const px=W*H/1e6,k=cost?clamp(Math.sqrt((small?40:80)/(cost*px*1.7)),.35,small?.7:1):.5,w=Math.ceil(W*k),T=Math.ceil(H*k);
 room(w,T);clearGL(w,T);const t=now();for(const r of regs)landGL.draw(r,T,k,1,0,T,flat);
 if(!cost){landGL.sync();cost=Math.max(.01,(now()-t)/(w*T*1.7)*1e6)}
 const p=lift(w,T,W,H,key,false);if(!flat)p.at=crest(regs[0]),p.dune=true;return p}
// the full picture, in thin bands so the phone never stalls
function sharp(regs,W,H,key,flat,done){
 const id=++job;if(!landGL.ok())return void done(paint2D(regs,W,H,key,flat));
 const px=W*H/1e6;let k=Math.min(DPR,Math.sqrt(5/px)),aa=2; // aa 2: four samples on edges, 1: two, 0: one
 if(!cost)cost=60;
 if(cost*px*k*k*2.6>4500)aa=1;
 if(cost*px*k*k*1.7>5000)k=Math.max(1.5,k*.75),k=Math.min(k,DPR);
 if(cost*px*k*k*1.7>9000)aa=0;
 const w=Math.ceil(W*k),T=Math.ceil(H*k),many=[1,1.7,2.6][aa];room(w,T);count.sharp++;clearGL(w,T);
 let y=0,rows=clamp(Math.round(12/(cost*w*many/1e6)),4,120);
 (function band(){if(id!==job||!landGL.ok())return;
  if(moving()||quietAt+400>now())return void setTimeout(band,80); // never while something slides
  landGL.gl.viewport(0,0,w,T);const t=now(),e=Math.min(T,y+rows);
  for(const r of regs)landGL.draw(r,T,k,aa,y,e,flat);landGL.sync();const ms=now()-t;rows=clamp(Math.round(rows*clamp(12/Math.max(ms,1),.4,2)),4,400);y=e;
  if(y<T)requestAnimationFrame(band);else{const p=lift(w,T,W,H,key,true);if(!flat)p.at=crest(regs[0]),p.dune=true;keep(p);done(p)}})()}
function keep(p){kept.delete(p.key);kept.set(p.key,p);for(const[k,q]of kept){if(kept.size<=4)break;if(!onScreen(q)){kept.delete(k);free(q)}}}
function free(p){p.el.width=p.el.height=0}
function forget(){for(const[k,q]of kept)if(!onScreen(q))free(q);kept.clear()}
function recall(key){const p=kept.get(key);if(!p||p.stale)return null;kept.delete(key);kept.set(key,p);return p}

// What is on screen: shown, then coming (fading in above it), then leaving (fading out above both).
let shown=null,coming=null,leaving=null,cover=null;
const fadeIn=new Glide(0),fadeOut=new Glide(0);
const onScreen=p=>p===shown||p===coming||p===leaving;
function off(p){if(!p)return;p.el.remove();if(kept.get(p.key)!==p)free(p)}
function settleComing(){ // two half-faded pictures become one, so a third can come
 if(!coming)return;const c=coming,f=fadeIn.x;coming=null;c.el.style.transform='';if(shown)shown.el.style.transform='';
 if(!shown||f>.985){const s=shown;shown=c;c.el.style.opacity=1;if(s&&s!==c)off(s)}
 else if(f<.015)off(c);
 else{const a=+shown.el.style.opacity,w=Math.max(shown.el.width,c.el.width),W=c.W,H=Math.max(shown.H,c.H),p=picOf(w,Math.ceil(w*H/W),W,H,'',false),x=p.el.getContext('2d'),k=w/W;
  x.globalAlpha=a;x.drawImage(shown.el,0,0,shown.W*k,shown.H*k);x.globalAlpha=+c.el.style.opacity;x.drawImage(c.el,0,0,c.W*k,c.H*k);p.at=c.at;p.dune=c.dune;
  lands.appendChild(p.el);const s=shown;shown=p;off(s);off(c)}}
// swap: the land has another shape, so the old one must go as well, not only be covered
function bring(p,start,swap){settleComing();if(p===shown)return;if(p===leaving)leaving=null;p.el.style.opacity=0;if(leaving)lands.insertBefore(p.el,leaving.el);else lands.appendChild(p.el);
 if(!shown){shown=p;p.el.style.opacity=1;return}
 coming=p;cover=swap;fadeIn.set(0);start(fadeIn)}
function leave(p,ms,from){if(leaving)off(leaving);leaving=p;lands.appendChild(p.el);fadeOut.set(from===undefined?1:from).go(0,ms);p.el.style.opacity=fadeOut.x}
// both pictures bend to one shape on the way, so a dune changes height instead of showing twice
function reshape(f){const a=shown.at,b=coming.at;if(!a||!b)return;const e=ss(0,1,f),fg=mix(a.fg,b.fg,e),top=mix(a.peak,b.peak,e);
 for(const p of[shown,coming]){const k=(fg-top)/(p.at.fg-p.at.peak);p.el.style.transformOrigin='0 '+p.at.fg+'px';p.el.style.transform='translateY('+(fg-p.at.fg).toFixed(2)+'px) scaleY('+k.toFixed(4)+')'}}
function stepFades(dt){
 if(coming){fadeIn.step(dt);const f=clamp(fadeIn.x,0,1);coming.el.style.opacity=cover?ss(0,.62,f):f;if(cover){shown.el.style.opacity=1-ss(.62,1,f);reshape(f)}
  if(!fadeIn.busy){const s=shown;shown=coming;coming=null;shown.el.style.opacity=1;shown.el.style.transform='';if(s){s.el.style.opacity=1;s.el.style.transform=''}off(s)}}
 if(leaving){fadeOut.step(dt);leaving.el.style.opacity=clamp(fadeOut.x,0,1);if(!fadeOut.busy){const p=leaving;leaving=null;off(p)}}}

/* ---------- the sun and the sky, on every frame of a movement ---------- */
let mode='',at=null,cb=null; // at: the place on screen {key,m,pct,set,kind,id,noPath}
const s=new Glide(0),hour=new Glide(0),old=new Glide(0),ring=new Glide(0),glow=new Glide(0);
const gap={x:new Glide(0),y:new Glide(0),R:new Glide(0),hor:new Glide(0)}; // from where the sun is to where it should be, closing
let oldLook=null,via=null,sun=null,look=null,stageOf=0,held=0,peek=null,told=null,due=null;
const moving=()=>!!at&&mode==='place'&&(s.busy||hour.busy||old.busy||ring.busy||glow.busy||stageOf>0||gap.x.busy||gap.y.busy||gap.R.busy||gap.hor.busy);
function place_(dt){ // works out where the sun is now, and the light
 const p=ptOf(at.kind,s.x,at.m),n={x:p.x+gap.x.x,y:p.y+gap.y.x,R:p.R+gap.R.x,hor:p.hor+gap.hor.x};
 if(sun&&dt>0)for(const k in gap)n['v'+k]=(n[k]-sun[k])/dt;
 sun=n;
 const h=at.kind==='gold'?100:at.kind==='set'?EVENING:hour.x;look=lookOf(h);
 if(old.x>0&&oldLook)look=mixLook(oldLook,look,1-old.x,via)}
const slow=[1,.72,.5];let q=0,skyFast=false,paceN=0,paceT=0;
function drawSky(full){if(!at||!sun)return;const g=geom(at.m,at.kind==='path'?0:1),W=g.W,H=Math.ceil(Math.max(sun.hor,geom(at.m,1).hor)+g.S*.03);
 const r={x:0,y:0,w:W,h:H,hor:sun.hor,S:g.S,cam:g.cam,cx:W/2,seed:0,fg:at.m.fgT,late:g.late,sx:sun.x,sy:sun.y,R:sun.R,look};count.sky++;
 const size=(c,k)=>{const w=Math.ceil(W*k),h=Math.ceil(H*k);if(c.width!==w||c.height!==h){c.width=w;c.height=h}if(c.cssW!==W||c.cssH!==H){c.cssW=W;c.cssH=H;box(c,W,H)}return h};
 if(!skyGL.ok()){const k=q?1:DPR;size(skyStill,full?DPR:k);const kk=full?DPR:k;ink2.setTransform(kk,0,0,kk,0,0);sky2D(ink2,r,H);return}
 const k=full||skyFast&&!q?DPR:Math.max(1,DPR*.6)*slow[q],h=size(skyLive,k);
 skyGL.gl.viewport(0,0,skyLive.width,h);const t=now();skyGL.draw(r,h,k,0,0,h);
 if(full){if(count.sky>3){skyGL.sync();skyFast=now()-t<4}size(skyStill,DPR);ink2.setTransform(1,0,0,1,0,0);ink2.drawImage(skyLive,0,0)}}

/* the goal ring, and dots for the way still to go. The sun covers the dots as it climbs; they never move. */
let dots=[],ringEl=null,fillEl=null;
const node=(n,a)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',n);for(const k in a)e.setAttribute(k,a[k]);svg.appendChild(e);return e};
function marks(){if(!svg)return;svg.textContent='';dots=[];ringEl=fillEl=null;if(!at||mode!=='place'||at.noPath||at.kind!=='path'||at.m.fgT-at.m.skyB<130)return;
 svg.style.color='var(--sky)';box(svg,at.m.W,at.m.H);const g=geom(at.m,0);let last=null;
 for(let i=1000;i>=0;i--){const p=pathPt(i/1000,at.m);if(p.y<g.gy+30)continue;if(p.y>g.base-6)break;if(!last||Math.hypot(p.x-last.x,p.y-last.y)>=9){last=p;dots.push({s:i/1000,x:p.x,y:p.y,on:true,el:node('circle',{cx:p.x.toFixed(1),cy:p.y.toFixed(1),r:1.05,fill:'currentColor'})})}}
 fillEl=node('circle',{cx:g.gx,cy:g.gy,r:20,'fill-opacity':0});ringEl=node('circle',{cx:g.gx,cy:g.gy,r:20,fill:'none',stroke:'currentColor','stroke-width':2});stepMarks()}
function stepMarks(){if(!ringEl||!sun)return;
 const from=at.rising?Math.max(s.x,s.to):s.x;
 for(const d of dots){const on=at.kind==='path'&&d.s>from&&Math.hypot(d.x-sun.x,d.y-sun.y)>sun.R+8;if(on!==d.on){d.on=on;d.el.setAttribute('visibility',on?'visible':'hidden')}}
 if(at.goal||at.kind!=='path'){const o=at.kind==='path'?1:clamp(old.x*6-5,0,1);fillEl.style.fill=css(look.p.sun.map(v=>mix(v,1,.35*look.high)));fillEl.setAttribute('fill-opacity',at.kind==='path'?ring.x.toFixed(3):0);ringEl.setAttribute('stroke-width',(2+2*ring.x).toFixed(2));ringEl.setAttribute('opacity',o.toFixed(3))}}
function label(){if(!at||!cb||!cb.label)return;const g=geom(at.m,0);cb.label(g.gx-30,g.gy,at.m.fgT-at.m.skyB<130)}

/* one loop for everything that moves. It stops when nothing does. */
let raf=0,last=0;
function wake(){if(!raf)raf=requestAnimationFrame(tick)}
function tick(t){raf=0;const ms=last?clamp(t-last,0,50):16;last=t;const dt=ms/1000;
 stepFades(dt);
 if(moving()){step(dt);
  // too slow to be smooth: draw a simpler sky rather than skip the movement
  if(++paceN>2){paceT+=t-pace0;if(paceN===8){if(paceT/6>24&&q<2)q++;paceN=2;paceT=0}}pace0=t;
  if(!moving())arrive()}
 else{paceN=0;paceT=0}
 blow(dt);
 if(moving()||coming||leaving||sandLeft>0)wake();else{last=0;paceN=0;paceT=0}
 if(!moving()&&!coming)queueSharp()}
let pace0=0;
let peak=.62; // how strong the light over the picture gets
let hold=0; // 1, 2 (sunrise): waiting for the first land, nothing moves yet
function flatSand(){const g=geom(at.m,at.kind==='path'?0:1),P=look.p,H=at.m.H+EXTRA;box(plain,at.m.W,H);plain.style.display='block';
 plain.style.background='linear-gradient(transparent '+(g.hor-1)+'px,'+css(P.haze)+' '+g.hor+'px,'+css(blend(P.shade,P.lit,.3))+' '+(g.hor+g.S*.16)+'px,'+css(P.shade)+' '+at.m.fgT+'px,'+css(P.deep)+' '+(at.m.fgT+g.S*.3)+'px)'}
function showLand(){hold=0;plain.style.display='none';lands.style.transition='none';lands.style.opacity=1}
function step(dt){if(hold)return;for(const g of[s,hour,old,ring,glow,gap.x,gap.y,gap.R,gap.hor])g.step(dt);
 // the goal moment: close into the ring, hold still, come down as the great gold sun
 if(stageOf===1&&!s.busy){stageOf=2;held=0;ring.go(1,250);nextGold()}
 else if(stageOf===2&&(held+=dt)>=.25){stageOf=0;if(!at.next.pic)nextGold();const p=at.next;oldLook=look;via=CREAM;turn(p.t,1400);if(p.pic)bring(p.pic,g=>g.go(1,1400),true);glow.set(1).go(0,1400)}
 place_(dt);drawSky(false);stepMarks();
 if(glow.busy||+veil.style.opacity)veil.style.opacity=glow.busy?(peak*Math.pow(4*glow.x*(1-glow.x),1.2)).toFixed(3):0;
 if(due!==null&&(inkOn(look.p.top)===skyInk(due)&&(at.kind!=='gold'||old.x<.5))){theme(due);due=null}
 if(at.kind==='gold'&&!at.told&&old.x<.35)tellGold();
 if(peek!==null||told!==null)tellPeek()}
function nextGold(){peak=.62;const t=at.next.t;at.next.pic=recall(t.key)||soft([landReg(t)],t.m.W,t.m.H+EXTRA,t.key);
 const g=goldPt(t.m);box(veil,t.m.W,t.m.H+EXTRA);veil.style.background='radial-gradient(circle at '+g.x+'px '+g.y+'px,#FFF7E0 0,rgba(255,244,214,.9) '+g.R*1.2+'px,rgba(255,232,186,.45) '+g.R*3+'px,rgba(255,226,170,.2) 100%)'}
function tellGold(){at.told=true;if(cb&&cb.gold)cb.gold()}
function tellPeek(){const p=pOf(s.x,at.m),v=peek===null&&!s.busy?null:p;if(cb&&cb.preview&&(v===null?at.pct:v)!==told)cb.preview(v===null?at.pct:v);told=v}
function arrive(){place_(0);drawSky(true);stepMarks();if(at.kind!=='path'&&svg){svg.textContent='';dots=[];ringEl=fillEl=null}at.rising=false;veil.style.opacity=0;if(due!==null){theme(due);due=null}if(at.kind==='gold'&&!at.told)tellGold();sandLeft=8}
// makes t the target, starting from where the sun really is, at the speed it has
function turn(t,ms,keepLook){const v=sun,on=at;at=t;if(on&&on.goal)t.goal=true;const p=ptOf(t.kind,s.x,t.m);
 for(const k in gap){gap[k].set(v[k]-p[k]);gap[k].v=v['v'+k]||0;if(Math.abs(gap[k].x)>.05||Math.abs(gap[k].v)>1)gap[k].go(0,ms);else gap[k].set(0)}
 if(keepLook)return;if(oldLook)old.set(1).go(0,ms);else old.set(0);if(t.kind!=='path')due=hourOf(t)}

/* ---------- sharpening ---------- */
let busyKey='',sharpT=0,quietOn=false,quietAt=-1e9,flat=null,doneSharp=()=>{};
function promise(){doneSharp();api.painted=new Promise(r=>{doneSharp=r})}
const target=()=>mode==='place'?at&&{key:at.key,regs:[landReg(at)],W:at.m.W,H:at.m.H+EXTRA}:flat;
function queueSharp(){clearTimeout(sharpT);if(hold||moving()||coming)return;const t=target();if(!t||!shown)return;
 if(shown.key===t.key&&shown.sharp&&!shown.stale){busyKey='';return doneSharp()}
 if(busyKey===t.key)return;
 const wait=quietAt+400-now();if(wait>0){sharpT=setTimeout(queueSharp,wait);return}
 const ready=recall(t.key),put=p=>{busyKey='';if(moving()||(target()||{}).key!==t.key)return;bring(p,g=>g.go(1,still()?120:240),shown.H!==p.H||shown.key!==t.key);wake()};
 if(ready)return put(ready);if(shown.stale&&!landGL.ok()&&landGL.gl)return doneSharp();
 busyKey=t.key;sharp(t.regs,t.W,t.H,t.key,mode==='flat',put)}

/* ---------- sand lifting off the crest: a while after a movement or a touch, then nothing runs ---------- */
let sandLeft=0,sandT=0,sandOn=false;
const grains=Array.from({length:54},()=>({z:0,l:1,v:1}));
function calm(){sandLeft=0;if(sandOn){breath.clearRect(0,0,air.width,air.height);sandOn=false}}
function blow(dt){if(!sandLeft)return;if(hold||mode!=='place'||moving()||quietOn||still()||!shown||!shown.dune||q>1)return calm();
 sandLeft=Math.max(0,sandLeft-dt);sandT+=dt;if(sandLeft>0&&sandT<.033)return;const d=Math.min(.06,sandT);sandT=0;
 const c=breath,g0=geom(at.m,at.kind==='path'?0:1),W=g0.W,S=g0.S,H=at.m.fgT;if(air.width!==W||air.height!==H){air.width=W;air.height=H;box(air,W,H)}else c.clearRect(0,0,W,H);
 if(!sandLeft){sandOn=false;return}sandOn=true;const amount=Math.min(1,sandLeft,8.4-sandLeft)*(.10+.32*ss(20,70,hourOf(at)));c.strokeStyle=css(look.p.sun);c.lineCap='round';
 for(const g of grains){g.l+=d*g.v;if(!(g.l<1)){g.l=0;g.v=.35+Math.random()*.5;g.z=15+Math.random()*13;g.dx=.5+Math.random()*1.5;g.dy=.15+Math.random()*.4}
  const z=g.z,x0=4.6-z*.29+3*Math.sin(z*.225+.2)+1.15*Math.sin(z*.47-1.1)*ss(9,14,z)*(1-ss(22,28,z)),h=z<27?10.1*Math.pow(ss(1,33.5,z)*1.1161,.92):10.1/(1+.085*(z-27)),x=x0-g.dx*g.l,y=h+g.dy*g.l*(1-g.l*.9),X=W/2+S*x/z,Y=g0.hor-S*(y-g0.cam)/z;
  if(Y>at.m.fgT-S*.17)continue;c.globalAlpha=amount*Math.sin(Math.PI*g.l);c.lineWidth=11/z;c.beginPath();c.moveTo(X,Y);c.lineTo(X+S*.32/z,Y+1);c.stroke()}
 c.globalAlpha=1}
window.addEventListener('pointerdown',()=>{if(mode==='place'&&at&&!hold&&!quietOn&&!still()){sandLeft=Math.max(sandLeft,sandOn?7.4:8);wake()}},{passive:true});

/* ---------- what the screens ask for ---------- */
function frame(W,Hstage,Hpic){if(stage)stage.style.height=Hstage+'px';if(holder&&holder!==stage)box(holder,W,Hpic)}
function reset(){for(const g of[s,hour,old,ring,glow,gap.x,gap.y,gap.R,gap.hor])g.set(g.to);for(const k in gap)gap[k].set(0);old.set(0);ring.set(0);glow.set(0);oldLook=via=null;stageOf=0;veil.style.opacity=0;peek=told=null}
const hideSky=(h)=>{for(const e of[skyStill,skyLive,air,veil])e.style.visibility=h?'hidden':''};
function snapshot(){ // the resting place as one picture, to fade away from when nothing may travel
 if(!shown||!skyStill.width)return null;const W=at.m.W,H=at.m.H,p=picOf(W,H,W,H,'',false),c=p.el.getContext('2d');c.drawImage(skyStill,0,0,W,skyStill.height*W/skyStill.width);c.drawImage(shown.el,0,0,shown.W,shown.H);return p}
const api={painted:Promise.resolve(),pal,css,skyInk,rest,still,EXTRA,count,where:()=>sun&&{...sun}, // count and where are only for tests
 place(o,on){
  const m=layout(o),pct=clamp(+o.pct||0,0,100),set=!!o.set,kind=set?'set':pct>=99.95?'gold':'path';
  const t={key:JSON.stringify([m,pct,set]),m,pct,set,kind,id:o.id,noPath:!!o.noPath};cb=on||{};
  const from=mode==='place'&&!hold?at:null,intro=o.intro||hold===2,goingTo=from&&from.next?from.next.t:from;
  if(goingTo&&goingTo.key===t.key){goingTo.id=t.id;if(goingTo.noPath!==t.noPath||from.noPath!==t.noPath){goingTo.noPath=from.noPath=t.noPath;marks()}label();if(kind!=='gold'||at.told){if(kind==='gold'&&cb.gold)cb.gold()}return}
  const same=from&&from.id===t.id,quiet=still(),jump=!from||quiet||from.m.W!==m.W;
  promise();job++;busyKey='';clearTimeout(sharpT);calm();frame(m.W,m.H,m.H+EXTRA);hideSky(false);
  const H=m.H+EXTRA,paint=(small,tt)=>recall((tt||t).key)||soft([landReg(tt||t)],m.W,H,(tt||t).key,false,small);
  if(jump){
   // the first picture, back from another screen, or nothing may travel
   const back=from&&quiet&&from.m.W===m.W&&!moving()?snapshot():null;
   settleComing();if(shown){const p=shown;shown=null;mode==='flat'?leave(p,quiet?120:200):off(p)}
   mode='place';at=t;flat=null;reset();if(back)leave(back,120);
   s.set(sOf(kind==='path'?pct:0,m));hour.set(hourOf(t));sun=null;due=null;let dawn=null;
   if(!quiet&&kind==='path'&&intro){ // sunrise: the light comes up with the sun
    t.rising=true;const S1=s.x,c1=hour.x,c0=c1>76?46:Math.min(c1,Math.max(0,c1-34));if(c1-c0>6)dawn={...t,pct:c0,key:'dawn'+t.key};
    s.set(-.22);s.v=1.2*(S1+.22)/1.6;s.go(S1,1600);hour.set(c0);hour.v=.6*(c1-c0)/1.6;if(c0!==c1)hour.go(c1,1600)}
   if(!quiet&&kind==='gold'){const g=goldPt(m);gap.y.set(g.R*2.1);gap.y.v=-g.R*2.6;gap.y.go(0,900)}
   place_(0);theme(dawn?rest(dawn.pct):hourOf(t));if(dawn)due=hourOf(t);
   const land=()=>{bring(dawn?soft([landReg(dawn)],m.W,H,'dawn',false,true):paint(),()=>{});if(dawn)bring(paint(),g=>{g.v=.5/1.6;g.go(1,1600)});if(!moving())arrive();wake()};
   marks();label();if(moving())drawSky(false);
   // The very first draw also builds the shader, which can take a phone a moment. Let the words and the sky show before it.
   if(!warm&&landGL.ok()&&!shown&&!leaving){if(!moving())drawSky(true);hold=intro?2:1;flatSand();lands.style.transition='none';lands.style.opacity=0;
    const mine=job;return void requestAnimationFrame(()=>requestAnimationFrame(()=>{if(mine!==job||!hold)return;hold=0;land();lands.style.transition='opacity .25s';lands.style.opacity=1;setTimeout(()=>{if(!hold)plain.style.display='none'},400)}))}
   showLand();land();return}
  // on from where the sun is
  const near=pct===from.pct&&set===from.set,size=Math.max(Math.abs(m.H-from.m.H),Math.abs(m.skyB-from.m.skyB),Math.abs(m.fgT-from.m.fgT)),was=rest(from.pct),p0=pOf(s.x,from.m);
  const left=Math.max(300,...Object.values(gap).map(g=>g.busy?(g.D-g.t)*1000:0)),scale=()=>{if(s.x>0){const k=sOf(p0,m)/s.x;s.x*=k;s.v*=k}};
  peek=null;t.told=from.told&&kind==='gold';
  if(stageOf&&kind==='gold'&&same){ // the words changed during the goal moment: carry on with it
   t.told=false;scale();turn({...from,m,next:{t}},left,true);if(stageOf===1)s.go(1,Math.max(200,(s.D-s.t)*1000))}
  else if(near&&!stageOf){ // only the words moved: glide there, and keep the land until the sharp one is ready
   scale();if(kind==='path'){const to=sOf(pct,m);if(s.busy)s.w?s.to=to:s.go(to,Math.max(300,(s.D-s.t)*1000));else s.set(to)}
   t.rising=from.rising;turn(t,left,true);if(size>60)bring(paint(),g=>g.go(1,300),true)}
  else{stageOf=0;ring.set(0);glow.set(0);oldLook=via=null;
  if(kind==='path'){
   const to=sOf(pct,m),c=hourOf(t);
   if(from.kind==='path'){ // along the path
    scale();if(old.x>.02)oldLook=look;turn(t,old.x>.02?700:300);due=c;s.spring(to,4.6,.0012);if(Math.abs(c-hour.x)>.01)hour.spring(c,4.6,.06);else hour.set(c)
   }else{oldLook=look;via=from.kind==='gold'?(c>76?CREAM:DUSK):null;s.set(to);hour.set(c);turn(t,1100);due=c}
   if(Math.abs(c-was)>4||from.kind!=='path'||size>60)bring(paint(),g=>from.kind==='path'?g.spring(1,4.6,.004):g.go(1,1100),from.kind!=='path'||size>60)}
  else if(kind==='gold'&&same&&from.kind==='path'){ // the goal moment, in three parts
   const near1={...from,key:'near'+t.key,m,pct:99,goal:true,next:{t}};t.told=false;scale();if(old.x>.02)oldLook=look;turn(near1,400);due=96;stageOf=1;
   const T=s.x>.97?300:1250;if(s.x>.8)s.v=0;s.go(1,T);if(Math.abs(96-hour.x)>.01)hour.go(96,T);if(Math.abs(96-was)>12)bring(paint(false,near1),g=>g.go(1,T),size>60)}
  else{oldLook=look;via=kind==='set'?(from.kind==='gold'||look.gold>.3?DUSK:null):inkOn(look.p.top)===INK?CREAM:DUSK;
   const ms=kind==='set'?1500:900;s.set(0);hour.set(hourOf(t));turn(t,ms);bring(paint(),g=>g.go(1,ms),from.kind==='path')}}
  marks();label();wake()},
 // while an amount is typed: the sun glides to where it would be, over the same land. null brings it back.
 preview(pct){
  if(mode!=='place'||!at||at.kind!=='path'||stageOf)return;const to=pct===null||pct===undefined?null:clamp(+pct||0,0,100);if(to===peek)return;
  peek=to;const p=to===null?at.pct:to,g=sOf(p,at.m),c0=rest(at.pct),lo=c0>76?80:0,hi=c0>76?96:73,c=clamp(c0+clamp(p-at.pct,-5,5),Math.min(lo,c0),Math.max(hi,c0));
  at.rising=false;if(told===null)told=pOf(s.x,at.m);
  if(still()){s.set(g);hour.set(c);place_(0);drawSky(true);stepMarks();tellPeek();return}
  s.go(g,350);if(Math.abs(c-hour.x)>.01||hour.busy)hour.go(c,350);calm();wake()},
 // money arrived: the sun glows once
 pulse(){if(mode!=='place'||!at||at.kind!=='path'||stageOf||hold||still()||!sun)return;const p=ptOf('path',sOf(at.pct,at.m),at.m);peak=.5;box(veil,at.m.W,at.m.H+EXTRA);
  veil.style.background='radial-gradient(circle at '+p.x+'px '+p.y+'px,rgba(255,244,214,.95) 0,rgba(255,236,196,.55) '+p.R*2.2+'px,rgba(255,226,170,0) '+p.R*8+'px)';glow.set(1).go(0,1300);wake()},
 // strips: [{pct, h, open}] from top to bottom. foot: the height kept for the buttons at the bottom of the last one.
 list(W,strips,foot){
  const H=strips.reduce((t,x)=>t+x.h,0),wide=W>=800;let y=0;theme(100,css(lookOf(rest(strips[strips.length-1].pct)).p.deep));
  const regs=strips.map((st,i)=>{const h=st.h,end=i===strips.length-1,first=i?0:34,u=h-first-(end?foot:0),text=first+(first?118:125);
   // the summit stands on the right and starts below the words
   let S=wide?W*.40:Math.min(W*.86,u*1.36),hor=Math.max(first+u*.72+(i?14:0),text+S*(st.open?.10:.13));const floor=h-(end?foot:0)-(end?6:-4);if(hor>floor-S*.06){S*=.86;hor=Math.max(first+u*.72+(i?10:0),text+S*(st.open?.10:.13))}
   const gx=wide?W*.72:W-62,k=st.pct/100,cp=rest(st.pct),top=first+(i?52:44)+16;
   const r={x:0,y,w:W,h:h+(end?0:40),hor,S,cx:W*(wide?.62:.70),pct:st.pct,look:lookOf(cp),sx:st.open?W*(wide?.72:.80):mix(W*.90,gx,k),sy:st.open?hor-S*.12:mix(hor-S*.05,Math.min(top,hor-S*.2),k),R:st.open?S*.155:wide?20:14,cam:st.open?7:6.2,seed:[0,.9,-.55][i%3],cut:end?0:h+17,fg:end?h-foot+6:h+70,late:st.open?0:1};
   y+=h;return r}).reverse();
  flatten({key:JSON.stringify(['list',W,strips,foot]),regs,W,H})},
 // the strip of night above the forms
 head(W){const H=300,wide=W>=800;theme(8,'#2C1926');document.documentElement.style.setProperty('--sun','#FFD59A');document.documentElement.style.setProperty('--sheet','#F8BC82');
  flatten({key:JSON.stringify(['head',W]),W,H,regs:[{x:0,y:0,w:W,h:H,hor:172,S:wide?W*.4:W*.8,cx:W*(wide?.5:.62),look:lookOf(8),sx:W*(wide?.7:.9),sy:166,R:14,cam:5.5,seed:.9,fg:400}]})},
 // true while a sheet is open: the sand rests, and nothing heavy starts while it slides
 quiet(b){b=!!b;if(b===quietOn)return;quietOn=b;quietAt=now();if(b)calm();queueSharp()},
};
function flatten(f){if(mode==='flat'&&flat.key===f.key)return;
 promise();job++;busyKey='';clearTimeout(sharpT);calm();if(svg)svg.textContent='';settleComing();due=null;frame(f.W,f.H,f.H);
 showLand();mode='flat';flat=f;at=null;reset();
 bring(recall(f.key)||soft(f.regs,f.W,f.H,f.key,true),g=>g.go(1,still()?120:200),false);wake()}
return api;
})();
