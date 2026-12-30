/* Geometry, DWG/DXF reading and DXF writing. Entities are plain, immutable objects:
   line/pl {v:[{x,y,z,b}],closed,w}  circle {x,y,r}  arc {x,y,r,a0,a1}  text {x,y,h,rot,s,ha,va}
   hatch {loops:[[{x,y}]],solid,pat}  point {x,y}  col: 256 = layer, 0 = block, else ACI; rgb overrides; cl: layer that gives the colour when it is not lay.
   grp {name,kids} or, for a block, grp {name,def:{kids},m}: def is shared by every insert of the block, m puts it in the drawing. Read the parts with kidsOf / kidsIn.
   ln {n,d}: own linetype (name, dash lengths) with scale ls; without it the layer's.
   lw: own lineweight in 1/100 mm; without it the layer's.  hatch with wipe: a mask that hides what was drawn before it.
   img {x,y,du,dv,im}: picture with its lower left corner and its two sides as vectors; im {d,h} is the embedded OLE object, {name} a file outside the drawing; shared.
   text extras: raw = MTEXT with its formatting (s is the plain text), f {n,b,i} font, wf width factor, ww box width, ew/eh size measured by AutoCAD, tw true width,
   ld line spacing [factor, exact], ob slant, mi mirrored, rh the height that absolute heights inside raw belong to. */
const CAD=(()=>{
const TAU=Math.PI*2,rad=d=>d*Math.PI/180,norm=a=>((a%TAU)+TAU)%TAU;
let uid=1;const nid=()=>uid++;const setUid=n=>{uid=Math.max(uid,n)};

/* ---- colours ---- */
const ACI=(()=>{const t=['#000','#ff0000','#ffff00','#00ff00','#00ffff','#0000ff','#ff00ff','#ffffff','#808080','#c0c0c0'],V=[1,.65,.5,.3,.15];
 for(let i=10;i<250;i++){const h=(Math.floor(i/10)-1)*15,v=V[(i%10)>>1],s=i%2?.5:1,f=n=>{const k=(n+h/60)%6;return Math.round(255*v*(1-s*Math.max(0,Math.min(k,4-k,1))))};t[i]='#'+[f(5),f(3),f(1)].map(x=>x.toString(16).padStart(2,'0')).join('')}
 [51,80,105,130,190,255].forEach((g,i)=>t[250+i]='#'+g.toString(16).padStart(2,'0').repeat(3));return t})();
const hexRgb=h=>{h=h.length===4?'#'+[...h.slice(1)].map(c=>c+c).join(''):h;return[1,3,5].map(i=>parseInt(h.slice(i,i+2),16))};
const near=hex=>{const a=hexRgb(hex);let b=7,m=1e9;for(let i=1;i<256;i++){const c=hexRgb(ACI[i]),d=(a[0]-c[0])**2+(a[1]-c[1])**2+(a[2]-c[2])**2;if(d<m){m=d;b=i}}return b};
const int2hex=n=>'#'+(n&0xffffff).toString(16).padStart(6,'0');

/* ---- geometry ---- */
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function bulgeArc(p,q,b){const th=4*Math.atan(b),d=dist(p,q),r=d/2/Math.sin(Math.abs(th)/2),h=r*Math.cos(th/2)*Math.sign(b),ux=(q.x-p.x)/d,uy=(q.y-p.y)/d;
 const x=(p.x+q.x)/2-uy*h,y=(p.y+q.y)/2+ux*h;return{x,y,r,a0:Math.atan2(p.y-y,p.x-x),th}}
function flatV(v,closed){const o=[];const n=v.length,m=closed?n:n-1;for(let i=0;i<n;i++){const p=v[i];o.push(p.x,p.y);if(i<m&&p.b){const q=v[(i+1)%n];if(dist(p,q)<1e-12)continue;const c=bulgeArc(p,q,p.b),k=Math.max(2,Math.ceil(Math.abs(c.th)/.09));for(let j=1;j<k;j++){const a=c.a0+c.th*j/k;o.push(c.x+c.r*Math.cos(a),c.y+c.r*Math.sin(a))}}}return o}
function flatArc(x,y,r,a0,sw){const k=Math.max(2,Math.ceil(Math.abs(sw)/.09)),o=[];for(let j=0;j<=k;j++){const a=a0+sw*j/k;o.push(x+r*Math.cos(a),y+r*Math.sin(a))}return o}
const sweep=e=>{const s=norm(e.a1-e.a0);return s<1e-9?TAU:s};
const G=new WeakMap(),B=new WeakMap();
/* text coordinates (baseline direction, up) -> drawing. The page replaces hook.box by the size of the text as it is really drawn */
const hook={box:null},textM=e=>{const c=Math.cos(e.rot||0),s=Math.sin(e.rot||0),k=e.mi?-1:1;return[c,s,-s*k,c*k,e.x,e.y]};
function roughBox(e){const L=e.s.split('\n'),w=e.ew||e.tw||Math.min(e.ww||1e99,Math.max(...L.map(s=>s.length))*e.h*.8*(e.wf||1)),H=e.eh||e.h*(1+(L.length-1)*5/3),x0=-w*e.ha/2,y0=e.va===3?-H:e.va===2?-H/2:0;return[x0,y0,x0+w,y0+H]}
/* geo: list of {p:[x,y,x,y...],c:closed} used for picking, box selection and containment */
function geo(e){let g=G.get(e);if(g)return g;
 switch(e.t){case'line':case'pl':g=[{p:flatV(e.v,e.closed),c:!!e.closed}];break;
 case'circle':g=[{p:flatArc(e.x,e.y,e.r,0,TAU),c:true}];break;
 case'arc':g=[{p:flatArc(e.x,e.y,e.r,e.a0,sweep(e)),c:false}];break;
 case'hatch':g=e.loops.map(l=>({p:l.flatMap(q=>[q.x,q.y]),c:true}));break;
 case'text':{const[x0,y0,x1,y1]=hook.box?hook.box(e):roughBox(e),m=textM(e),o=[];
  for(const[a,b]of[[x0,y0],[x1,y0],[x1,y1],[x0,y1]])o.push(m[0]*a+m[2]*b+m[4],m[1]*a+m[3]*b+m[5]);g=[{p:o,c:true}];break}
 case'point':g=[{p:[e.x,e.y],c:false}];break;
 case'img':g=[{p:[e.x,e.y,e.x+e.du[0],e.y+e.du[1],e.x+e.du[0]+e.dv[0],e.y+e.du[1]+e.dv[1],e.x+e.dv[0],e.y+e.dv[1]],c:true}];break;
 default:g=[]}
 G.set(e,g);return g}
function bb(e){let b=B.get(e);if(b)return b;b=[1/0,1/0,-1/0,-1/0];
 if(e.def){const m=e.m;if(!m[1]&&!m[2]||!m[0]&&!m[3]){const d=boxOf(e.def);if(d[0]<=d[2])for(const[x,y]of[[d[0],d[1]],[d[2],d[3]]]){const X=m[0]*x+m[2]*y+m[4],Y=m[1]*x+m[3]*y+m[5];grow(b,[X,Y,X,Y])}}else reach(e.def,m,b)}
 else if(e.kids)for(const k of e.kids)grow(b,bb(k));else for(const{p}of geo(e))for(let i=0;i<p.length;i+=2){const x=p[i],y=p[i+1];if(x<b[0])b[0]=x;if(y<b[1])b[1]=y;if(x>b[2])b[2]=x;if(y>b[3])b[3]=y}
 B.set(e,b);return b}
/* ---- blocks: one shared definition, placed by a matrix ---- */
const DB=new WeakMap(),KC=new WeakMap();
/* boxes of all parts, 4 numbers each, for quick searching */
function boxes(def){let r=DB.get(def);if(!r){const n=def.kids.length;r={a:new Float64Array(n*4),b:[1/0,1/0,-1/0,-1/0]};DB.set(def,r);for(let i=0;i<n;i++){const q=bb(def.kids[i]);r.a.set(q,i*4);grow(r.b,q)}}return r}
const boxOf=def=>boxes(def).b;
function reach(def,m,b){for(const k of def.kids){if(k.def)reach(k.def,M.mul(m,k.m),b);else if(k.kids)reach(k,m,b);else for(const{p}of geo(k))for(let i=0;i<p.length;i+=2){const x=m[0]*p[i]+m[2]*p[i+1]+m[4],y=m[1]*p[i]+m[3]*p[i+1]+m[5];if(x<b[0])b[0]=x;if(y<b[1])b[1]=y;if(x>b[2])b[2]=x;if(y>b[3])b[3]=y}}}
/* the parts of a block as they lie in the drawing; each part is made once and kept, so it can be compared */
function kidAt(e,i){let c=KC.get(e);if(!c)KC.set(e,c=new Map());let k=c.get(i);if(!k)c.set(i,k=xf(e.def.kids[i],e.m));return k}
const kidsOf=e=>e.kids||e.def.kids.map((k,i)=>kidAt(e,i));
const boxTo=(b,m)=>{const r=[1/0,1/0,-1/0,-1/0];for(const x of[b[0],b[2]])for(const y of[b[1],b[3]]){const X=m[0]*x+m[2]*y+m[4],Y=m[1]*x+m[3]*y+m[5];grow(r,[X,Y,X,Y])}return r};
function kidsIn(e,b){if(e.kids)return e.kids;const v=minv(e.m);if(!v||b.some(x=>!isFinite(x)))return kidsOf(e);const q=boxTo(b,v),t=1e-9*(Math.abs(q[0])+Math.abs(q[1])+Math.abs(q[2])+Math.abs(q[3])),{a}=boxes(e.def),o=[];for(let i=0,j=0;j<a.length;i++,j+=4)if(a[j]<=q[2]+t&&a[j+2]>=q[0]-t&&a[j+1]<=q[3]+t&&a[j+3]>=q[1]-t)o.push(kidAt(e,i));return o}
const LC=new WeakMap(),laysIn=o=>{let s=LC.get(o);if(!s){s=new Set;LC.set(o,s);for(const k of o.kids){s.add(k.lay);if(k.cl)s.add(k.cl);if(k.t==='grp')for(const l of laysIn(k.def||k))s.add(l)}}return s};
const laysOf=e=>e.t==='grp'?laysIn(e.def||e):new Set(e.cl?[e.lay,e.cl]:[e.lay]);
/* every single object of a block, nested blocks opened */
const leaves=(e,o=[])=>{if(e.t!=='grp')o.push(e);else for(const k of kidsOf(e))leaves(k,o);return o};
function grow(b,c){b[0]=Math.min(b[0],c[0]);b[1]=Math.min(b[1],c[1]);b[2]=Math.max(b[2],c[2]);b[3]=Math.max(b[3],c[3])}
function extents(ents){const b=[1/0,1/0,-1/0,-1/0];for(const e of ents)grow(b,bb(e));return b[0]<=b[2]?b:null}
/* small leftovers lying far away from the drawing: groups of objects that hold next to nothing of it, are small beside it,
   and make the whole at least twice as large. The drawing itself, however many plans it has, is never left out. */
const NC=new WeakMap(),count=e=>{if(e.t!=='grp')return 1;const o=e.def||e;let n=NC.get(o);if(n==null){n=0;for(const k of o.kids)n+=count(k);NC.set(o,n)}return n};
function strays(ents){let L=[];for(const e of ents){const b=bb(e);if(isFinite(b[0])&&isFinite(b[2]))L.push({e,b,n:count(e)})}const out=[],span=l=>{const b=[1/0,1/0,-1/0,-1/0];for(const q of l)grow(b,q.b);return Math.hypot(b[2]-b[0],b[3]-b[1])};
 while(L.length>1){const all=span(L),gap=all*.02,G=[],todo=[[L,0,0]];
  while(todo.length){const[l,a,same]=todo.pop();l.sort((p,q)=>p.b[a]-q.b[a]);const o=[];let c=[],m=-1/0;for(const q of l){if(c.length&&q.b[a]>m+gap){o.push(c);c=[]}c.push(q);m=Math.max(m,q.b[a+2])}o.push(c);if(o.length>1)for(const x of o)todo.push([x,1-a,0]);else if(same)G.push(l);else todo.push([l,1-a,1])}
  if(G.length<2)break;let sum=0,main=null,mw=-1;const W=G.map(l=>{const w=l.reduce((s,q)=>s+q.n,0);sum+=w;if(w>mw){mw=w;main=l}return w}),D=span(main),far=G.filter((l,i)=>l!==main&&W[i]<sum*.02&&span(l)<D*.1);if(!far.length)break;
  const f=new Set(far),rest=G.filter(l=>!f.has(l)).flat();if(span(rest)*2>all)break;for(const l of far)for(const q of l)out.push(q.e);L=rest}
 return out}
function ring(v,n){let a=0;const o=v[0];for(let i=1;i<n-1;i++)a+=(v[i].x-o.x)*(v[i+1].y-o.y)-(v[i+1].x-o.x)*(v[i].y-o.y);return a/2}
/* signed area including arc segments; an open polyline is closed with a straight line, as AutoCAD does */
function areaV(v,closed){const n=v.length;if(n<2)return 0;let a=ring(v,n);const m=closed?n:n-1;for(let i=0;i<m;i++)if(v[i].b){const d=dist(v[i],v[(i+1)%n]);if(d<1e-12)continue;const th=4*Math.atan(v[i].b),r=d/2/Math.sin(th/2);a+=r*r*(th-Math.sin(th))/2}return a}
const segLen=(p,q)=>{const d=dist(p,q);if(!p.b||d<1e-12)return d;const th=4*Math.atan(Math.abs(p.b));return d/2/Math.sin(th/2)*th};
const lenV=(v,closed)=>{let s=0;const n=v.length;for(let i=0;i<(closed?n:n-1);i++)s+=segLen(v[i],v[(i+1)%n]);return s};
function inside(p,x,y){let c=false;for(let i=0,j=p.length-2;i<p.length;j=i,i+=2)if((p[i+1]>y)!==(p[j+1]>y)&&x<(p[j]-p[i])*(y-p[i+1])/(p[j+1]-p[i+1])+p[i])c=!c;return c}
const areaOf=e=>{switch(e.t){case'pl':return e.v.length>2||e.v.some(q=>q.b)?Math.abs(areaV(e.v,e.closed)):0;case'circle':return Math.PI*e.r**2;
 case'hatch':return e.wipe?0:Math.abs(e.loops.reduce((s,l,i)=>{const a=Math.abs(ring(l,l.length)),d=geo(e).filter((g,j)=>j!==i&&inside(g.p,l[0].x,l[0].y)).length;return s+(d%2?-a:a)},0));default:return 0}};
const lenOf=e=>e.v?lenV(e.v,e.closed):e.t==='circle'?TAU*e.r:e.t==='arc'?e.r*sweep(e):0;
/* drawn back to its start point without the closed flag: counts as closed (gap up to 0.1% of the length) */
const ringed=e=>{if(e.t!=='pl'||e.closed||e.v.length<3)return false;const l=lenV(e.v,false);return l>0&&dist(e.v[0],e.v[e.v.length-1])<=l*1e-3};
const isRegion=e=>(e.t==='pl'&&(e.closed||ringed(e)))||e.t==='circle'||e.t==='hatch'&&!e.wipe;
function centroid(e){const p=geo(e)[0].p;let a=0,x=0,y=0;const ox=p[0],oy=p[1];for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){const X=p[j]-ox,Y=p[j+1]-oy,U=p[i]-ox,V=p[i+1]-oy,c=X*V-U*Y;a+=c;x+=(X+U)*c;y+=(Y+V)*c}return Math.abs(a)<1e-12?{x:ox,y:oy}:{x:ox+x/3/a,y:oy+y/3/a}}

/* ---- affine transforms: [a,b,c,d,e,f] ---- */
const M={move:(x,y)=>[1,0,0,1,x,y],scale:(p,k)=>[k,0,0,k,p.x*(1-k),p.y*(1-k)],rot:(p,t)=>{const c=Math.cos(t),s=Math.sin(t);return[c,s,-s,c,p.x-c*p.x+s*p.y,p.y-s*p.x-c*p.y]},
 mul:(m,n)=>[m[0]*n[0]+m[2]*n[1],m[1]*n[0]+m[3]*n[1],m[0]*n[2]+m[2]*n[3],m[1]*n[2]+m[3]*n[3],m[0]*n[4]+m[2]*n[5]+m[4],m[1]*n[4]+m[3]*n[5]+m[5]]};
const toPl=(e,p,closed)=>{const v=[];for(let i=0;i<p.length;i+=2)v.push({x:p[i],y:p[i+1],z:e.z||0,b:0});if(closed&&v.length>2&&dist(v[0],v[v.length-1])<1e-9*(1+Math.abs(v[0].x)))v.pop();const{x,y,r,a0,a1,...rest}=e;return{...rest,t:'pl',v,closed,w:0}};
function xf(e,m){const[a,b,c,d,tx,ty]=m,P=q=>({...q,x:a*q.x+c*q.y+tx,y:b*q.x+d*q.y+ty}),s=Math.hypot(a,b),s2=Math.hypot(c,d),mir=a*d-b*c<0,uni=Math.abs(s-s2)<1e-6*(s+s2)&&Math.abs(a*c+b*d)<1e-6*s*s2,ro=Math.atan2(b,a);
 switch(e.t){
 case'line':return{...e,v:e.v.map(P)};
 case'pl':if(!uni&&e.v.some(q=>q.b))return xf(toPl(e,flatV(e.v,e.closed),e.closed),m);return{...e,v:e.v.map(q=>{const r=P(q);if(mir&&r.b)r.b=-r.b;return r}),w:(e.w||0)*s};
 case'circle':return uni?{...P(e),r:e.r*s}:xf(toPl(e,geo(e)[0].p,true),m);
 case'arc':if(!uni)return xf(toPl(e,geo(e)[0].p,false),m);return{...P(e),r:e.r*s,a0:mir?ro-e.a1:e.a0+ro,a1:mir?ro-e.a0:e.a1+ro};
 case'text':{const X=Math.cos(e.rot),Y=Math.sin(e.rot),dx=a*X+c*Y,dy=b*X+d*Y,w=Math.hypot(dx,dy),h=w?Math.abs(a*d-b*c)/w:0,r={...P(e),h:e.h*h,rot:Math.atan2(dy,dx)};for(const n of['ww','ew','tw'])if(e[n])r[n]=e[n]*w;for(const n of['eh','rh'])if(e[n])r[n]=e[n]*h;
  if(h&&Math.abs(w/h-1)>1e-6)r.wf=(e.wf||1)*w/h;if(mir)r.mi=!e.mi;
  /* a tilted up direction becomes a slant */
  if(!uni||e.ob){const k=e.mi?-1:1,t=Math.tan(e.ob||0),p=X*t-Y*k,q=Y*t+X*k,o=h?((a*p+c*q)*dx+(b*p+d*q)*dy)/w/h:0;if(Math.abs(o)>1e-6)r.ob=Math.atan(o);else delete r.ob}return r}
 case'point':return P(e);
 case'img':{const V=q=>[a*q[0]+c*q[1],b*q[0]+d*q[1]];return{...P(e),du:V(e.du),dv:V(e.dv)}}
 case'hatch':return{...e,loops:e.loops.map(l=>l.map(P)),pat:e.pat&&{...e.pat,ang:e.pat.ang+ro,scale:e.pat.scale*s,lines:e.pat.lines.map(l=>{const q=P({x:l.bx,y:l.by}),X=Math.cos(l.a),Y=Math.sin(l.a);return{a:Math.atan2(b*X+d*Y,a*X+c*Y),bx:q.x,by:q.y,ox:a*l.ox+c*l.oy,oy:b*l.ox+d*l.oy,d:l.d.map(t=>t*s)}})}};
 case'grp':return e.def?{...e,m:M.mul(m,e.m)}:{...e,kids:e.kids.map(k=>xf(k,m))}}
 return e}
const FD=new WeakMap(),ZD=new WeakMap();
const flatDef=d=>{let r=FD.get(d);if(!r)FD.set(d,r=zDef(d).some(z=>z)?{kids:d.kids.map(flatZ)}:d);return r};
const flatZ=e=>e.def?{...e,def:flatDef(e.def)}:e.kids?{...e,kids:e.kids.map(flatZ)}:{...e,z:0,...(e.v&&{v:e.v.map(q=>({...q,z:0}))})};
const zDef=d=>{let r=ZD.get(d);if(!r){r=[1/0,-1/0];for(const k of d.kids){const q=zRange(k);r[0]=Math.min(r[0],q[0]);r[1]=Math.max(r[1],q[1])}ZD.set(d,r)}return r};
const zRange=e=>{if(e.t==='grp')return zDef(e.def||e);let a=1/0,b=-1/0;for(const q of e.v||[e]){const z=q.z||0;if(z<a)a=z;if(z>b)b=z}return[a,b]};

/* ---- join lines, arcs and open polylines into polylines ---- */
function join(list){const ps=[],tol=Math.max(1e-9,(()=>{const b=extents(list);return Math.hypot(b[2]-b[0],b[3]-b[1])*1e-5})());
 for(const e of list){if(e.v)ps.push({v:e.v.map(q=>({...q})),e});else{const A=a=>({x:e.x+e.r*Math.cos(a),y:e.y+e.r*Math.sin(a),z:e.z||0,b:0}),v=[A(e.a0),A(e.a1)];v[0].b=Math.tan(sweep(e)/4);ps.push({v,e})}}
 const rev=v=>{const r=[...v].reverse().map(q=>({...q}));for(let i=0;i<r.length-1;i++)r[i].b=-(v[v.length-2-i].b||0);r[r.length-1].b=0;return r},out=[];
 while(ps.length){const c=ps.shift();let go=true,n=1;while(go){go=false;for(let i=0;i<ps.length;i++){const a=c.v[0],z=c.v[c.v.length-1],o=ps[i].v,s=o[0],t=o[o.length-1];let nv;
   if(dist(z,s)<=tol)nv=[...c.v.slice(0,-1),...o];else if(dist(z,t)<=tol)nv=[...c.v.slice(0,-1),...rev(o)];else if(dist(a,t)<=tol)nv=[...o.slice(0,-1),...c.v];else if(dist(a,s)<=tol)nv=[...rev(o).slice(0,-1),...c.v];
   if(nv){c.v=nv;ps.splice(i,1);go=true;n++;break}}}
  const closed=c.v.length>2&&dist(c.v[0],c.v[c.v.length-1])<=tol;if(closed)c.v.pop();
  if(n===1&&!closed){out.push(c.e);continue}
  const e=c.e;out.push({t:'pl',id:nid(),lay:e.lay,col:e.col,rgb:e.rgb,w:e.w||0,closed,v:c.v})}
 return out}
/* one level, as AutoCAD does; a block that also carries attributes is one level too */
function explode(e){if(e.t==='grp')return kidsOf(e).flatMap(k=>e.kids&&k.def&&k.name===e.name?kidsOf(k):[k]).map(k=>({...k,id:nid()}));
 if(e.t!=='pl')return[e];const n=e.v.length,o=[],base={lay:e.lay,col:e.col,rgb:e.rgb};for(let i=0;i<(e.closed?n:n-1);i++){const p=e.v[i],q=e.v[(i+1)%n];if(dist(p,q)<1e-12)continue;
  if(p.b){const c=bulgeArc(p,q,p.b),z=c.a0+c.th;o.push({...base,id:nid(),t:'arc',x:c.x,y:c.y,r:c.r,a0:c.th>0?c.a0:z,a1:c.th>0?z:c.a0,z:p.z})}else o.push({...base,id:nid(),t:'line',v:[{...p,b:0},{...q,b:0}]})}return o}

/* ---- trim, extend, boundary search ----
   A curve is a list of pieces {a,b} (straight) or {a,b,x,y,r,a0,th} (arc); a place on it is u = piece index + 0..1. */
const curve=e=>{if(e.v){const n=e.v.length,o=[];for(let i=0;i<(e.closed?n:n-1);i++){const a=e.v[i],b=e.v[(i+1)%n];o.push(a.b&&dist(a,b)>1e-12?{a,b,...bulgeArc(a,b,a.b)}:{a,b})}return o}
 const at=t=>({x:e.x+e.r*Math.cos(t),y:e.y+e.r*Math.sin(t)}),P=(a0,th)=>({a:at(a0),b:at(a0+th),x:e.x,y:e.y,r:e.r,a0,th});return e.t==='circle'?[P(0,Math.PI),P(Math.PI,Math.PI)]:e.t==='arc'?[P(e.a0,sweep(e))]:[]};
const ptAt=(c,u)=>{const i=Math.min(c.length-1,Math.max(0,Math.floor(u))),k=c[i],t=u-i;return k.r?{x:k.x+k.r*Math.cos(k.a0+k.th*t),y:k.y+k.r*Math.sin(k.a0+k.th*t)}:{x:k.a.x+(k.b.x-k.a.x)*t,y:k.a.y+(k.b.y-k.a.y)*t}};
/* where on piece k the point lies (0..1), or NaN; free: also beyond the ends */
function tOn(k,q,eps,free){if(k.r){if(Math.abs(Math.hypot(q.x-k.x,q.y-k.y)-k.r)>eps)return NaN;const e=eps/k.r;let d=norm((Math.atan2(q.y-k.y,q.x-k.x)-k.a0)*Math.sign(k.th));if(d>TAU-e)d=0;const s=Math.abs(k.th);return free||d<=s+e?d/s:NaN}
 const dx=k.b.x-k.a.x,dy=k.b.y-k.a.y,l=Math.hypot(dx,dy);if(!l)return NaN;const t=((q.x-k.a.x)*dx+(q.y-k.a.y)*dy)/l/l,o=Math.abs((q.x-k.a.x)*dy-(q.y-k.a.y)*dx)/l;return o<=eps&&(free||t>=-eps/l&&t<=1+eps/l)?t:NaN}
/* common points of the full line/circle that each piece lies on */
function meet(p,q){if(p.r&&!q.r)return meet(q,p);const dx=p.b.x-p.a.x,dy=p.b.y-p.a.y;
 if(!p.r&&!q.r){const ex=q.b.x-q.a.x,ey=q.b.y-q.a.y,d=dx*ey-dy*ex;if(Math.abs(d)<1e-12*Math.hypot(dx,dy)*Math.hypot(ex,ey))return[];const t=((q.a.x-p.a.x)*ey-(q.a.y-p.a.y)*ex)/d;return[{x:p.a.x+t*dx,y:p.a.y+t*dy}]}
 if(!p.r){const l=dx*dx+dy*dy;if(!l)return[];const t=((q.x-p.a.x)*dx+(q.y-p.a.y)*dy)/l,fx=p.a.x+t*dx,fy=p.a.y+t*dy,h=q.r*q.r-(fx-q.x)**2-(fy-q.y)**2;if(h<-1e-9*q.r*q.r)return[];const k=Math.sqrt(Math.max(0,h)/l);return[{x:fx+k*dx,y:fy+k*dy},{x:fx-k*dx,y:fy-k*dy}]}
 const X=q.x-p.x,Y=q.y-p.y,D=Math.hypot(X,Y);if(D<1e-12||D>(p.r+q.r)*(1+1e-9)||D<Math.abs(p.r-q.r)*(1-1e-9))return[];const a=(D*D+p.r*p.r-q.r*q.r)/2/D,h=Math.sqrt(Math.max(0,p.r*p.r-a*a)),mx=p.x+a*X/D,my=p.y+a*Y/D;return[{x:mx-h*Y/D,y:my+h*X/D},{x:mx+h*Y/D,y:my-h*X/D}]}
const epsOf=e=>{const b=bb(e);return Math.max(1e-9,(Math.hypot(b[2]-b[0],b[3]-b[1])+Math.max(Math.abs(b[0]),Math.abs(b[1]))*1e-3)*1e-7)};
function nearU(c,p){let m=1/0,u=0;c.forEach((k,i)=>{let t;if(k.r){const s=Math.abs(k.th),d=norm((Math.atan2(p.y-k.y,p.x-k.x)-k.a0)*Math.sign(k.th));t=d<=s?d/s:d-s<TAU-d?1:0}else{const dx=k.b.x-k.a.x,dy=k.b.y-k.a.y,l=dx*dx+dy*dy;t=l?Math.max(0,Math.min(1,((p.x-k.a.x)*dx+(p.y-k.a.y)*dy)/l)):0}const d=dist(ptAt([k],t),p);if(d<m){m=d;u=i+t}});return u}
/* the stretch u0..u1 of e as a new object; on a closed curve u1 may pass n */
function part(e,c,u0,u1){const n=c.length;if(e.t==='circle')return{...e,id:nid(),t:'arc',a0:norm(u0*Math.PI),a1:norm(u1*Math.PI)};if(e.t==='arc'){const s=sweep(e);return{...e,id:nid(),a0:norm(e.a0+s*u0),a1:norm(e.a0+s*u1)}}
 const v=[],z=u=>{const i=Math.floor(u)%n,k=c[i],t=u-Math.floor(u);return(k.a.z||0)+((k.b.z||0)-(k.a.z||0))*t};let u=u0;while(u<u1-1e-9){const i=Math.floor(u+1e-9),w=Math.min(i+1,u1),k=c[i%n],f=w-Math.max(u,i),q=ptAt([k],Math.max(0,u-i));v.push({x:q.x,y:q.y,z:z(Math.max(u,i)),b:k.r?Math.tan(k.th*f/4):0});u=w}
 const i=Math.ceil(u1-1e-9)-1,q=ptAt([c[i%n]],u1-i),kz=c[i%n];v.push({x:q.x,y:q.y,z:(kz.a.z||0)+((kz.b.z||0)-(kz.a.z||0))*(u1-i),b:0});return{...e,id:nid(),v,...(e.t==='pl'?{closed:false}:{})}}
const meets=(a,b,t)=>a[0]<=b[2]+t&&a[2]>=b[0]-t&&a[1]<=b[3]+t&&a[3]>=b[1]-t;
const pbox=k=>k.r?[k.x-k.r,k.y-k.r,k.x+k.r,k.y+k.r]:[Math.min(k.a.x,k.b.x),Math.min(k.a.y,k.b.y),Math.max(k.a.x,k.b.x),Math.max(k.a.y,k.b.y)];
/* trim: removes the stretch around p between the nearest crossings. {keep,cut} or a reason string */
function trimAt(e,edges,p){const c=curve(e),n=c.length;if(!n)return'type';const cl=e.closed||e.t==='circle',eps=epsOf(e),B=bb(e),U=[],cb=c.map(pbox);
 for(const g of edges){if(g===e||g.id===e.id||!meets(bb(g),B,eps))continue;for(const q of curve(g)){const qb=pbox(q);for(let i=0;i<n;i++){if(!meets(cb[i],qb,eps))continue;const L=meet(c[i],q);if(!q.r&&!c[i].r&&!L.length)L.push(q.a,q.b);for(const m of L){if(isNaN(tOn(q,m,eps)))continue;const t=tOn(c[i],m,eps);if(!isNaN(t))U.push(i+Math.max(0,Math.min(1,t)))}}}}
 const u=nearU(c,p),len=lenOf(e)/n||1,d=Math.min(1e-3,eps*4/len);U.sort((a,b)=>a-b);
 if(cl){const V=U.filter((x,i)=>!i||x-U[i-1]>d);if(V.length>1&&V[0]+n-V[V.length-1]<d)V.pop();if(V.length<2)return'cut';let j=V.findIndex(x=>x>u);const hi=j<0?V[0]+n:V[j],lo=j<0?V[V.length-1]:j?V[j-1]:V[V.length-1]-n,a=lo<0?lo+n:lo,b=lo<0?hi+n:hi;return{cut:part(e,c,a,b),keep:[part(e,c,b>=n?b-n:b,b>=n?a:a+n)]}}
 const V=U.filter(x=>x>d&&x<n-d);if(!V.length)return'cut';const lo=Math.max(0,...V.filter(x=>x<=u)),hi=Math.min(n,...V.filter(x=>x>u)),keep=[];if(lo>0)keep.push(part(e,c,0,lo));if(hi<n)keep.push(part(e,c,hi,n));return{cut:part(e,c,lo,hi),keep}}
/* extend: the end nearer to p grows along its own line or arc to the first edge it meets. {e,add} or a reason */
function extendAt(e,edges,p){if(e.closed||e.t==='circle'||!(e.v||e.t==='arc'))return'type';const c=curve(e),n=c.length;if(!n)return'type';const u=nearU(c,p),c0=c.map((k,i)=>k.r?Math.abs(k.th)*k.r:dist(k.a,k.b)),L=c0.reduce((a,b)=>a+b,0);let s=0;for(let i=0;i<Math.floor(u)&&i<n;i++)s+=c0[i];s+=(u-Math.floor(u))*(c0[Math.floor(u)]||0);
 const end=s>L/2,k0=c[end?n-1:0],k=end?k0:k0.r?{...k0,a:k0.b,b:k0.a,a0:k0.a0+k0.th,th:-k0.th}:{a:k0.b,b:k0.a},eps=epsOf(e),sz=k.r?Math.abs(k.th)*k.r:dist(k.a,k.b),lim=k.r?TAU/Math.abs(k.th):1/0;if(!sz)return'type';let best=lim-1e-6;
 for(const g of edges){if(g===e||g.id===e.id)continue;for(const q of curve(g))for(const m of meet(k,q)){const ge=Math.max(eps,epsOf(g));if(isNaN(tOn(q,m,ge)))continue;const t=tOn(k,m,Math.max(ge,dist(m,k.b)*1e-9),true);if(t>1+eps*4/sz&&t<best)best=t}}
 if(!(best<lim-1e-6))return'cut';
 if(e.t==='arc'){const w=Math.abs(k.th)*best,x=w-Math.abs(k.th);return end?{e:{...e,a1:norm(e.a0+w)},add:{...e,id:nid(),a0:e.a1,a1:norm(e.a0+w)}}:{e:{...e,a0:norm(e.a1-w)},add:{...e,id:nid(),a0:norm(e.a1-w),a1:e.a0}}}
 const q=k.r?{x:k.x+k.r*Math.cos(k.a0+k.th*best),y:k.y+k.r*Math.sin(k.a0+k.th*best)}:{x:k.a.x+(k.b.x-k.a.x)*best,y:k.a.y+(k.b.y-k.a.y)*best},v=e.v.map(w=>({...w})),i=end?v.length-1:0,o=v[i];v[i]={...o,...q};if(k.r)v[end?i-1:0].b=Math.tan((end?1:-1)*k.th*best/4);
 const ab=k.r?Math.tan(k.th*(best-1)/4):0;return{e:{...e,v},add:{...e,id:nid(),t:'pl',closed:false,w:0,v:[{...o,b:ab},{...o,...q,b:0}]}}}
/* boundary around p, walked along the pieces of all given curves, so separate lines work too. [{x,y}] or null */
function enclose(list,p){const G=[];let X=0;for(const e of list)for(const{p:a,c}of geo(e)){const n=a.length;for(let i=0;i<(c?n:n-2);i+=2){const j=(i+2)%n,dx=a[j]-a[i],dy=a[j+1]-a[i+1],l=Math.hypot(dx,dy);if(l>1e-12){G.push([a[i],a[i+1],a[j],a[j+1],dx/l,dy/l,l]);X=Math.max(X,Math.abs(a[i]-p.x),Math.abs(a[i+1]-p.y))}}}
 if(!G.length||G.length>3e5)return null;const E=Math.max(1e-9,X*1e-7),hits=[];for(const g of G){const y0=g[1]>p.y,y1=g[3]>p.y;if(y0===y1)continue;const x=g[0]+(p.y-g[1])*(g[2]-g[0])/(g[3]-g[1]);if(x>p.x)hits.push([x,g])}hits.sort((a,b)=>a[0]-b[0]);
 const seen=new Set();for(const[x,g0]of hits.slice(0,60)){if(seen.has(g0))continue;const s0=g0[5]>0?1:-1;let g=g0,s=s0,P={x,y:p.y},v=[],first=null,done=false;
  for(let step=0;step<4000;step++){seen.add(g);const ux=g[4]*s,uy=g[5]*s,rem=s>0?(g[2]-P.x)*ux+(g[3]-P.y)*uy:(g[0]-P.x)*ux+(g[1]-P.y)*uy;let t=rem;const ax=Math.min(P.x,P.x+ux*rem)-E,bx=Math.max(P.x,P.x+ux*rem)+E,ay=Math.min(P.y,P.y+uy*rem)-E,by=Math.max(P.y,P.y+uy*rem)+E,N=[];
   for(const q of G){if(q===g||(q[0]<ax&&q[2]<ax)||(q[0]>bx&&q[2]>bx)||(q[1]<ay&&q[3]<ay)||(q[1]>by&&q[3]>by))continue;N.push(q);
    const d1=(q[0]-P.x)*uy-(q[1]-P.y)*ux,d2=(q[2]-P.x)*uy-(q[3]-P.y)*ux;for(const[d,a,b]of[[d1,q[0],q[1]],[d2,q[2],q[3]]])if(Math.abs(d)<=E){const k=(a-P.x)*ux+(b-P.y)*uy;if(k>E*2&&k<t)t=k}
    if(d1>E!==d2>E&&Math.abs(d1)>E&&Math.abs(d2)>E){const f=d1/(d1-d2),k=(q[0]+f*(q[2]-q[0])-P.x)*ux+(q[1]+f*(q[3]-q[1])-P.y)*uy;if(k>E*2&&k<t)t=k}}
   P={x:P.x+ux*t,y:P.y+uy*t};if(first&&g===first.g&&s===first.s&&dist(P,first.P)<E*4){done=true;break}if(!first)first={g,s,P};v.push(P);
   /* next edge: the first one clockwise from where we came */
   const back=Math.atan2(-uy,-ux);let bd=1/0,bg=null,bs=1;for(const q of[g,...N]){const a=(P.x-q[0])*q[4]+(P.y-q[1])*q[5],o=Math.abs((P.x-q[0])*q[5]-(P.y-q[1])*q[4]);if(o>E*2||a<-E*2||a>q[6]+E*2)continue;for(const z of[1,-1]){if((z>0?q[6]-a:a)<=E*2)continue;let d=norm(back-Math.atan2(q[5]*z,q[4]*z));if(d<1e-7||d>TAU-1e-7)d=TAU;if(d<bd){bd=d;bg=q;bs=z}}}
   if(!bg)break;g=bg;s=bs}
  if(done&&v.length>2&&ring(v,v.length)>0&&inside(v.flatMap(q=>[q.x,q.y]),p.x,p.y))return v.filter((q,i)=>dist(q,v[(i+v.length-1)%v.length])>E)}
 return null}
/* ---- hatch patterns (acadiso.pat, millimetres): angle, base x,y, offset along and across, dashes ---- */
const PAT={ANSI31:[[45,0,0,0,3.175]],ANSI37:[[45,0,0,0,3.175],[135,0,0,0,3.175]],LINE:[[0,0,0,0,3.175]],NET:[[0,0,0,0,3.175],[90,0,0,0,3.175]],BRICK:[[0,0,0,0,6.35],[90,0,0,0,12.7,6.35,-6.35],[90,6.35,0,0,12.7,-6.35,6.35]],DOTS:[[0,0,0,.79375,1.5875,0,-1.5875]]};
const mkPat=(name,ang,k)=>({name,ang,scale:k,lines:PAT[name].map(([a,x,y,u,w,...d])=>{const t=rad(a)+ang,c=Math.cos(t),s=Math.sin(t),C=Math.cos(ang),S=Math.sin(ang);return{a:t,bx:(x*C-y*S)*k,by:(x*S+y*C)*k,ox:(u*c-w*s)*k,oy:(u*s+w*c)*k,d:d.map(q=>q*k)}})});
const turnPat=(p,ang,k)=>{const r=ang-p.ang,f=k/p.scale,C=Math.cos(r)*f,S=Math.sin(r)*f;return{...p,ang,scale:k,lines:p.lines.map(l=>({a:l.a+r,bx:l.bx*C-l.by*S,by:l.bx*S+l.by*C,ox:l.ox*C-l.oy*S,oy:l.ox*S+l.oy*C,d:l.d.map(q=>q*f)}))}};

/* ---- XCLIP: cut the parts of a block at its clipping boundary ---- */
const convex=p=>{let s=0;const n=p.length;for(let i=0;i<n;i++){const a=p[i],b=p[(i+1)%n],c=p[(i+2)%n],k=(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);if(Math.abs(k)<1e-9*(dist(a,b)*dist(b,c)+1e-30))continue;if(s&&Math.sign(k)!==s)return false;s=Math.sign(k)}return s!==0};
function cutPoly(sub,cl){const ccw=ring(cl,cl.length)>0?1:-1;let o=sub;for(let i=0;i<cl.length&&o.length;i++){const a=cl[i],b=cl[(i+1)%cl.length],S=q=>ccw*((b.x-a.x)*(q.y-a.y)-(b.y-a.y)*(q.x-a.x)),n=[];o.forEach((q,j)=>{const p=o[(j+o.length-1)%o.length],s=S(p),t=S(q);if((s>=0)!==(t>=0)){const k=s/(s-t);n.push({x:p.x+(q.x-p.x)*k,y:p.y+(q.y-p.y)*k})}if(t>=0)n.push(q)});o=n}return o}
function clip(kids,R){const F=R.flatMap(q=>[q.x,q.y]),n=F.length,B0=[1/0,1/0,-1/0,-1/0],out=[],cvx=convex(R);for(const q of R)grow(B0,[q.x,q.y,q.x,q.y]);
 const cuts=(ax,ay,bx,by)=>{const t=[];for(let i=0,j=n-2;i<n;j=i,i+=2){const dx=F[i]-F[j],dy=F[i+1]-F[j+1],q=(bx-ax)*dy-(by-ay)*dx;if(Math.abs(q)<1e-14)continue;const s=((F[j]-ax)*dy-(F[j+1]-ay)*dx)/q,u=((F[j]-ax)*(by-ay)-(F[j+1]-ay)*(bx-ax))/q;if(s>1e-9&&s<1-1e-9&&u>=0&&u<=1)t.push(s)}return t.sort((a,b)=>a-b)};
 for(const e of kids){const b=bb(e);if(b[2]<B0[0]||b[0]>B0[2]||b[3]<B0[1]||b[1]>B0[3])continue;
  if(e.t==='grp'){if(inside(F,b[0],b[1])&&![[0,1,2,1],[2,1,2,3],[2,3,0,3],[0,3,0,1]].some(q=>cuts(...q.map(i=>b[i])).length)){out.push(e);continue}const k=clip(kidsIn(e,B0),R);if(k.length)out.push({t:'grp',id:nid(),lay:e.lay,col:e.col,rgb:e.rgb,z:e.z,name:e.name,kids:k});continue}
  if(e.t==='text'||e.t==='point'||e.t==='img'){if(inside(F,(b[0]+b[2])/2,(b[1]+b[3])/2))out.push(e);continue}
  if(e.t==='hatch'){let hit=false,inn=false;for(const{p}of geo(e)){inn=inn||inside(F,p[0],p[1]);for(let i=0;i<p.length&&!hit;i+=2){const j=(i+2)%p.length;hit=cuts(p[i],p[i+1],p[j],p[j+1]).length>0}}
   if(!hit&&inn){out.push(e);continue}
   if(cvx){const l=e.loops.map(q=>cutPoly(q,R)).filter(q=>q.length>2);if(l.length)out.push({...e,loops:l});continue}
   if(e.loops.length===1&&convex(e.loops[0])){const l=cutPoly(R,e.loops[0]);if(l.length>2)out.push({...e,loops:[l]});continue}
   if(hit)out.push(e);continue}
  const{p,c}=geo(e)[0],m=p.length;let any=false,cur=null;const parts=[];const lim=c&&(p[0]!==p[m-2]||p[1]!==p[m-1])?m:m-2;
  for(let i=0;i<lim;i+=2){const j=(i+2)%m,ax=p[i],ay=p[i+1],bx=p[j],by=p[j+1],t=[0,...cuts(ax,ay,bx,by),1];if(t.length>2)any=true;for(let k=0;k<t.length-1;k++){const u=(t[k]+t[k+1])/2;if(inside(F,ax+(bx-ax)*u,ay+(by-ay)*u)){const q=[ax+(bx-ax)*t[k+1],ay+(by-ay)*t[k+1]];if(cur)cur.push(...q);else parts.push(cur=[ax+(bx-ax)*t[k],ay+(by-ay)*t[k],...q])}else{cur=null;any=true}}}
  if(!any){out.push(e);continue}
  const z=e.v?e.v[0].z||0:e.z||0;for(const q of parts){const r=toPl({...e,z},q,false);r.w=e.w||0;r.id=nid();if(r.v.length===2&&!r.w)r.t='line';out.push(r)}}
 return out}
const mat=v=>v&&v.length>=12?[v[0],v[4],v[1],v[5],v[3],v[7]]:null,minv=m=>{const d=m[0]*m[3]-m[1]*m[2];if(!d||!isFinite(d))return null;return[m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d]};
/* boundary in block coordinates; the first reading of the two matrices that meets the block content wins */
function clipRing(f,ext){let v=f.vertices.map(q=>({x:q.x,y:q.y}));if(v.length===2){const[a,b]=v;v=[a,{x:b.x,y:a.y},b,{x:a.x,y:b.y}]}if(v.length>3&&dist(v[0],v[v.length-1])<1e-9)v.pop();if(v.length<3||!ext)return null;
 const I=mat(f.invertBlockMatrix),T=mat(f.matrix),Ti=T&&minv(T);for(const m of[I&&Ti&&M.mul(I,Ti),I,Ti,[1,0,0,1,0,0]]){if(!m||m.some(q=>!isFinite(q)))continue;const r=v.map(q=>({x:m[0]*q.x+m[2]*q.y+m[4],y:m[1]*q.x+m[3]*q.y+m[5]})),b=[1/0,1/0,-1/0,-1/0];for(const q of r)grow(b,[q.x,q.y,q.x,q.y]);if(b[0]<ext[2]&&b[2]>ext[0]&&b[1]<ext[3]&&b[3]>ext[1])return r}return[]}

/* ---- text cleanup ---- */
const uni=s=>s.replace(/\\U\+([0-9a-f]{4})/gi,(_,h)=>String.fromCharCode(parseInt(h,16)));
const pct=s=>uni(s||'').replace(/%%([cdpuo%])/gi,(_,c)=>({c:'Ø',d:'°',p:'±',u:'',o:'','%':'%'})[c.toLowerCase()]);
/* where each plain character of an MTEXT lies in its source (t: {s,a,b}) and which codes stand between them (c: {k,a,b}) */
function scan(raw){const t=[],c=[],n=raw.length;for(let i=0;i<n;){const a=i,ch=raw[i++],T=(s,b)=>{t.push({s,a,b});i=b},K=(k,b)=>{c.push({k,a,b});i=b};
  if(ch==='{'||ch==='}'){K(ch,i);continue}if(ch==='\r'){K('r',i);continue}
  if(ch==='^'&&i<n){const d=raw[i],m={J:'\n',I:'\t',' ':'^'}[d];if(m)T(m,i+1);else if(d==='M')K('r',i+1);else T('^',i);continue}
  if(ch==='%'&&raw[i]==='%'&&/[cdpuo%]/i.test(raw[i+1]||'')){const p=pct(raw.slice(a,a+3));p?T(p,a+3):K('%',a+3);continue}
  if(ch!=='\\'||i>=n){T(ch,i);continue}const d=raw[i++];
  if('\\{}'.includes(d))T(d,i);else if(d==='~')T(' ',i);else if(d==='P'||d==='X'||d==='N')T('\n',i);
  else if(d==='U'&&raw[i]==='+')T(String.fromCharCode(parseInt(raw.slice(i+1,i+5),16)||63),Math.min(n,i+5));else if(d==='M'&&raw[i]==='+')T('?',Math.min(n,i+6));
  else if('LlOoKk'.includes(d))K(d,i);
  else if('fFHWCcTQApS'.includes(d)){let e=i;while(e<n&&(raw[e]!==';'||d==='S'&&raw[e-1]==='\\'))e++;if(d==='S'){const m=/^((?:\\.|[^\\^#\/])*)[\^#\/]([\s\S]*)$/.exec(raw.slice(i,e)),un=s=>s.replace(/\\(.)/g,'$1').trim(),x=m?un(m[1])+'/'+un(m[2]):un(raw.slice(i,e));x?T(x,Math.min(n,e+1)):K('S',Math.min(n,e+1))}else K(d,Math.min(n,e+1))}
  else T(d,i)}
 return{t,c}}
const mtx=raw=>scan(uni(raw||'')).t.map(q=>q.s).join('');

/* fonts by file name; a line font (.shx) has no counterpart in a browser and is drawn with the page's own font (null) */
const FF={arial:'Arial',arialbd:'Arial|b',ariali:'Arial|i',arialbi:'Arial|bi',arialn:'Arial Narrow',arialnb:'Arial Narrow|b',ariblk:'Arial Black',calibri:'Calibri',calibrib:'Calibri|b',calibrii:'Calibri|i',calibril:'Calibri Light',cambria:'Cambria',times:'Times New Roman',timesbd:'Times New Roman|b',timesi:'Times New Roman|i',tahoma:'Tahoma',tahomabd:'Tahoma|b',verdana:'Verdana',verdanab:'Verdana|b',segoeui:'Segoe UI',segoeuib:'Segoe UI|b',segoeuil:'Segoe UI Light',seguisb:'Segoe UI Semibold',comic:'Comic Sans MS',comicbd:'Comic Sans MS|b',cour:'Courier New',courbd:'Courier New|b',consola:'Consolas',trebuc:'Trebuchet MS',georgia:'Georgia',gothic:'Century Gothic',malgun:'Malgun Gothic',micross:'Microsoft Sans Serif',swiss:'Swis721 BT',isocpeur:'ISOCPEUR',isocteur:'ISOCTEUR'};
const fontOf=file=>{const m=/([^\\/]+?)(\.[a-z]{3})?$/i.exec(String(file||'').trim());if(!m||!/^\.(tt[fc]|otf)$/i.test(m[2]||''))return null;const[n,o='']=(FF[m[1].toLowerCase()]||m[1]).split('|');return{n,b:o.includes('b')?1:0,i:o.includes('i')?1:0}};
/* MTEXT with its formatting -> paragraphs {al,il,ir,i1,runs:[{s,h,w,col,rgb,f,u,o,k,ob,tr,st}]}. h is relative to the text height; al null = follows the attachment point */
function mparse(raw,H=1){const P=[];let st={h:1,w:1,tr:1},ps={al:null,il:0,ir:0,i1:0},buf='';const stack=[];let p;const np=()=>P.push(p={...ps,runs:[]}),flush=x=>{if(buf||x){p.runs.push({...st,s:buf,...x});buf=''}},set=o=>{flush();st={...st,...o}};np();
 const n=raw.length;for(let i=0;i<n;i++){const c=raw[i];
  if(c==='{'){flush();stack.push(st);continue}if(c==='}'){flush();st=stack.pop()||st;continue}
  if(c==='\n'){flush();np();continue}if(c==='\r')continue;
  if(c==='^'&&i+1<n){const d=raw[++i];if(d==='J'){flush();np()}else if(d==='I')buf+='\t';else if(d===' ')buf+='^';else if(d!=='M')buf+='^'+d;continue}
  if(c==='%'&&raw[i+1]==='%'&&/[cdpuo%]/i.test(raw[i+2]||'')){buf+=pct(raw.slice(i,i+3));i+=2;continue}
  if(c!=='\\'||i+1>=n){buf+=c;continue}
  const d=raw[++i];
  if('\\{}'.includes(d)){buf+=d;continue}if(d==='~'){buf+='\u00a0';continue}
  if(d==='P'||d==='X'||d==='N'){flush();np();continue}
  if(d==='U'&&raw[i+1]==='+'){buf+=String.fromCharCode(parseInt(raw.slice(i+2,i+6),16)||63);i+=5;continue}
  if(d==='M'&&raw[i+1]==='+'){buf+='?';i+=6;continue}
  if('LlOoKk'.includes(d)){set({[{l:'u',o:'o',k:'k'}[d.toLowerCase()]]:d<'a'?1:0});continue}
  if('fFHWCcTQApS'.includes(d)){let j=i+1;while(j<n&&(raw[j]!==';'||d==='S'&&raw[j-1]==='\\'))j++;const a=raw.slice(i+1,j),v=parseFloat(a),x=/x\s*$/i.test(a);i=j;
   if(d==='S'){const m=/^((?:\\.|[^\\^#\/])*)([\^#\/])([\s\S]*)$/.exec(a),un=s=>s.replace(/\\(.)/g,'$1').trim();flush(m?{st:[un(m[1]),un(m[3]),m[2]]}:{s:un(a)});continue}
   if(d==='f'){const[n,...o]=a.split('|');set({f:{n:n.trim(),b:o.includes('b1')?1:0,i:o.includes('i1')?1:0}})}else if(d==='F')set({f:fontOf(a.split('|')[0])});
   else if(d==='H'){if(v>0)set({h:x?st.h*v:v/H})}else if(d==='W'){if(v>0)set({w:x?st.w*v:v})}else if(d==='C')set(v>0&&v<256?{col:v,rgb:null}:{col:null,rgb:null});
   else if(d==='c')set({rgb:isNaN(v)?null:'#'+[v&255,v>>8&255,v>>16&255].map(q=>q.toString(16).padStart(2,'0')).join('')});else if(d==='T'){if(v>0)set({tr:x?st.tr*v:v})}else if(d==='Q')set({ob:rad(v||0)});else if(d==='A')set({va:v||0});
   else if(d==='p'){for(let q of a.split(',')){q=q.trim().replace(/^x(?=.)/,'');const k=q[0],w=parseFloat(q.slice(1));if(k==='q')ps.al={l:0,c:1,r:2,j:3,d:3}[q[1]]??null;else if(k==='i')ps.i1=w||0;else if(k==='l')ps.il=w||0;else if(k==='r')ps.ir=w||0;else if(k==='*')ps={al:null,il:0,ir:0,i1:0}}if(!p.runs.length&&!buf)Object.assign(p,ps)}
   continue}
  buf+=d}
 flush();return P}
const mesc=s=>s.replace(/\\/g,'\\\\').replace(/([{}])/g,'\\$1').replace(/\n/g,'\\P');
/* new wording: only the changed stretch is replaced, so every other letter keeps its font, colour and size */
function reraw(raw,s){const{t}=scan(raw);if(!t.length)return raw+mesc(s);const old=t.map(q=>q.s).join(''),n=old.length,m=s.length;let p=0,q=0;while(p<n&&p<m&&old[p]===s[p])p++;while(q<n-p&&q<m-p&&old[n-1-q]===s[m-1-q])q++;
 /* whole pieces only: a fraction counts as one piece */
 let k=0,i=0;while(i<t.length&&k+t[i].s.length<=p)k+=t[i++].s.length;p=k;let j=t.length;k=n;while(j>i&&n-(k-t[j-1].s.length)<=q)k-=t[--j].s.length;q=n-k;
 let o=raw.slice(0,i?t[i-1].b:t[0].a)+mesc(s.slice(p,m-q)),at=i?t[i-1].b:t[0].a;for(let x=i;x<j;x++){o+=raw.slice(at,t[x].a);at=t[x].b}return o+raw.slice(at)}
function retext(e,s){const{ew,eh,tw,fit,...r}=e;if(r.raw)r.raw=reraw(r.raw,s);if(fit)r.ha=0;
 /* a one-line text that gets more lines grows downwards */
 if(!e.mt&&!e.va&&s.includes('\n')&&!e.s.includes('\n')){const m=textM(e);r.x=e.x+m[2]*e.h;r.y=e.y+m[3]*e.h;r.va=3;r.mt=true}else if(s.includes('\n'))r.mt=true;return{...r,s}}
const drop=(raw,f)=>{let o='',at=0;for(const c of scan(raw).c){const x=f(c,raw.slice(c.a,c.b));if(x==null)continue;o+=raw.slice(at,c.a)+x;at=c.b}return o+raw.slice(at)};
/* one font for the whole text */
function refont(e,f){const{ew,eh,tw,fit,...r}=e;if(r.raw)r.raw=drop(r.raw,c=>/^f$/i.test(c.k)?'':null);if(f)r.f=f;else delete r.f;return r}
/* alignment left 0, centre 1, right 2; the box of the text stays where it is. w: its width */
function realign(e,ha,w){if(ha===e.ha&&!(e.raw&&/\\p[^;]*q/.test(e.raw)))return e;const c=Math.cos(e.rot),s=Math.sin(e.rot),d=(e.ww||w)*(ha-e.ha)/2,{fit,...r}=e;if(r.raw)r.raw=drop(r.raw,(c,x)=>{if(c.k!=='p')return null;const l=x.slice(2,-1).replace(/^x(?=.)/,'').split(',').filter(q=>q&&!/^x?q/.test(q.trim()));return l.length?'\\px'+l.join(',')+';':''});return{...r,ha,x:e.x+c*d,y:e.y+s*d}}
/* alignment as it is seen: that of the first paragraph */
const alignOf=e=>{const a=e.raw?mparse(e.raw)[0].al:null;return a==null?e.ha:a===3?0:a},fontIn=e=>{const r=e.raw&&mparse(e.raw)[0].runs.find(q=>q.s);return r&&r.f||e.f||null};

/* ---- splines and ellipses ---- */
function spline(e){const c=e.controlPoints||[],p=Math.max(1,e.degree||3),k=e.knots||[],w=e.weights&&e.weights.length===c.length?e.weights:null,o=[];
 if(c.length>p&&k.length>=c.length+p+1){const n=c.length,u0=k[p],u1=k[n],N=Math.min(600,Math.max(24,(n-p)*12));
  for(let s=0;s<=N;s++){const u=u0+(u1-u0)*s/N;let i=p;while(i<n-1&&u>=k[i+1])i++;const d=[];for(let j=0;j<=p;j++){const q=c[i-p+j],W=w?w[i-p+j]:1;d.push([q.x*W,q.y*W,W])}
   for(let r=1;r<=p;r++)for(let j=p;j>=r;j--){const a=k[i-p+j],z=k[i+1+j-r],t=z===a?0:(u-a)/(z-a);d[j]=d[j].map((x,y)=>(1-t)*d[j-1][y]+t*x)}
   o.push(d[p][0]/d[p][2],d[p][1]/d[p][2])}return o}
 const f=(e.fitPoints&&e.fitPoints.length?e.fitPoints:c);const n=f.length;for(let i=0;i<n-1;i++){const a=f[Math.max(0,i-1)],b=f[i],d=f[i+1],g=f[Math.min(n-1,i+2)];for(let s=0;s<12;s++){const t=s/12,C=q=>.5*(2*b[q]+(d[q]-a[q])*t+(2*a[q]-5*b[q]+4*d[q]-g[q])*t*t+(3*b[q]-a[q]-3*d[q]+g[q])*t**3);o.push(C('x'),C('y'))}}
 if(n)o.push(f[n-1].x,f[n-1].y);return o}
function ellipse(c,mx,my,ratio,a0,sw,sgn=1){const k=Math.max(8,Math.ceil(Math.abs(sw)/.07)),o=[];for(let j=0;j<=k;j++){const t=a0+sw*j/k,C=Math.cos(t),S=Math.sin(t)*ratio*sgn;o.push(c.x+mx*C-my*S,c.y+my*C+mx*S)}return o}

/* ---- OLE objects: a compound file; pictures lie in one of its streams ---- */
function streams(c){const D=new DataView(c.buffer,c.byteOffset,c.length),E=0xFFFFFFFA;if(c.length<1024||D.getUint32(0)!==0xD0CF11E0)return[];const ss=1<<D.getUint16(30,true),ms=1<<D.getUint16(32,true),at=n=>(n+1)*ss,fat=[],dif=[];if(ss<512||ss>4096)return[];
 for(let i=76;i<512;i+=4)dif.push(D.getUint32(i,true));for(let n=D.getUint32(68,true),k=0;n<E&&at(n+1)<=c.length&&k++<1e4;n=D.getUint32(at(n+1)-4,true))for(let i=0;i<ss-4;i+=4)dif.push(D.getUint32(at(n)+i,true));
 for(const n of dif)if(n<E&&at(n+1)<=c.length)for(let i=0;i<ss;i+=4)fat.push(D.getUint32(at(n)+i,true));
 const chain=n=>{const l=[];while(n<E&&l.length<=fat.length&&at(n)<c.length){l.push(c.subarray(at(n),at(n+1)));n=fat[n]}const o=new Uint8Array(l.reduce((a,b)=>a+b.length,0));let k=0;for(const x of l){o.set(x,k);k+=x.length}return o},view=u=>new DataView(u.buffer,u.byteOffset,u.length);
 const dr=chain(D.getUint32(48,true)),V=view(dr),mf=view(chain(D.getUint32(60,true)));let mini=new Uint8Array(0);const out=[];
 for(let i=0;i+128<=dr.length;i+=128){const t=dr[i+66],st=V.getUint32(i+116,true),sz=V.getUint32(i+120,true);if(t===5)mini=chain(st);else if(t===2){let nm='';for(let k=0;k<V.getUint16(i+64,true)-2&&k<62;k+=2)nm+=String.fromCharCode(V.getUint16(i+k,true));let u;if(sz<4096){u=new Uint8Array(sz);for(let n=st,k=0;n<E&&k<sz;n=n*4+4<=mf.byteLength?mf.getUint32(n*4,true):E,k+=ms)u.set(mini.subarray(n*ms,Math.min((n+1)*ms,n*ms+sz-k)),k)}else u=chain(st).subarray(0,sz);out.push([nm,u])}}
 return out}
/* the picture inside an OLE object as a file a browser can read, or null */
function oleImage(d){const L=streams(d),rank=n=>/Ole10Native/.test(n)?0:/CONTENTS|Package/.test(n)?1:2;L.sort((a,b)=>rank(a[0])-rank(b[0]));
 for(const[,u]of L){const v=new DataView(u.buffer,u.byteOffset,u.length),n=u.length;for(let i=0;i<Math.min(n-60,4096);i++){
  if(u[i]===0x89&&v.getUint32(i)===0x89504E47)return{type:'image/png',d:u.subarray(i)};if(u[i]===0xFF&&u[i+1]===0xD8&&u[i+2]===0xFF)return{type:'image/jpeg',d:u.subarray(i)};
  const dib=o=>o+40<n&&v.getUint32(o,true)===40&&v.getUint16(o+12,true)===1&&[1,4,8,16,24,32].includes(v.getUint16(o+14,true))&&v.getInt32(o+4,true)>0&&v.getInt32(o+4,true)<4e4&&Math.abs(v.getInt32(o+8,true))<4e4;
  if(u[i]===66&&u[i+1]===77&&dib(i+14))return{type:'image/bmp',d:u.subarray(i)};
  if(u[i]===40&&dib(i)){const b=v.getUint16(i+14,true),c=v.getUint32(i+32,true)||(b<=8?1<<b:0),o=new Uint8Array(14+n-i),w=new DataView(o.buffer);o.set(u.subarray(i),14);o[0]=66;o[1]=77;w.setUint32(2,o.length,true);w.setUint32(10,54+c*4+(v.getUint32(i+16,true)===3?12:0),true);return{type:'image/bmp',d:o}}}}
 return null}
const unhex=s=>{const o=new Uint8Array(s.length>>1);for(let i=0;i<o.length;i++)o[i]=parseInt(s.substr(i*2,2),16);return o};
const LW=[0,5,9,13,15,18,20,25,30,35,40,50,53,60,70,80,90,100,106,120,140,158,200,211];
/* draw order tables, read from the library while the file is still open: owner -> {object: handle that gives its place} */
function sortsOf(L,p){const out={};try{const n=L.dwg_get_num_objects(p);for(let i=0;i<n;i++){const x=L.dwg_get_object(p,i);if(L.dwg_object_get_fixedtype(x)!==715)continue;const t=L.dwg_object_to_object_tio(x),V=f=>L.dwg_dynapi_entity_data(t,f),k=V('num_ents');if(!(k>0))continue;const a=L.dwg_ptr_to_object_ref_ptr_array(V('ents'),k),b=L.dwg_ptr_to_object_ref_ptr_array(V('sort_ents'),k),m={};a.forEach((q,j)=>{m[L.dwg_ref_get_id(q)]=L.dwg_ref_get_id(b[j])});out[L.dwg_ref_get_id(V('block_owner'))]=m}}catch{}return out}

/* ---- library/DXF database -> document ---- */
function fromDb(db,isDwg){
 const layers={'0':{col:7}},blocks={},byHandle={},skip={};
 /* linetypes: undefined = by layer, 0 = by block, else a shared {n,d} */
 const SOLID={n:'Continuous',d:[]},lts={};for(const t of db.tables.LTYPE?db.tables.LTYPE.entries:[]){const d=(t.pattern||[]).map(p=>+p.elementLength||0);lts[(t.name||'').toUpperCase()]=d.some(x=>x<0)&&d.some(x=>x>=0)?{n:t.name,d}:SOLID}
 /* lineweight: -1 by layer, -2 by block, -3 the usual one; the library gives the place in a list, a DXF the value itself */
 const lwOf=n=>n==null?-1:isDwg?n===29?-1:n===30?-2:n<24?LW[n]:-3:n;
 const placed=b=>{const m=db.sort&&db.sort[b.handle];if(!m)return b.entities;const k=e=>parseInt(m[e.handle]||e.handle,16)||0;return b.entities.map(e=>[k(e),e]).sort((x,y)=>x[0]-y[0]).map(x=>x[1])},pics=new Map(),missing=new Set;
 const ltOf=n=>{n=(n||'').toUpperCase();return!n||n==='BYLAYER'?undefined:n==='BYBLOCK'?0:lts[n]||SOLID};
 for(const l of db.tables.LAYER.entries){const o={col:Math.abs(l.colorIndex)||7};if(l.color!=null&&l.color!==0xffffff)o.rgb=int2hex(l.color);if(l.off||l.colorIndex<0)o.off=true;if(l.frozen)o.frz=true;if(o.off||o.frz)o.org=true;if(l.locked)o.lock=true;const t=ltOf(l.lineType);if(t&&t!==SOLID)o.ln=t;const w=lwOf(l.lineweight);if(w>=0)o.lw=w;layers[l.name]=o}
 const styles={};for(const s of db.tables.STYLE?db.tables.STYLE.entries:[])styles[(s.name||'').toUpperCase()]=s;
 let ms=null;for(const b of db.tables.BLOCK_RECORD.entries){blocks[b.name.toUpperCase()]=b;if(b.handle)byHandle[b.handle]=b;if(/^\*model_space$/i.test(b.name))ms=b}
 const O=db.objects||{},dict={},filt={},clips={};for(const d of O.DICTIONARY||[])dict[d.handle]=d;for(const f of O.SPATIAL_FILTER||[]){filt[f.handle]=f;const a=dict[f.ownerHandle],b=a&&dict[a.ownerHandle];if(b)clips[b.ownerHandle]=f}
 const clipOf=e=>{const a=dict[e.ownerDictionaryHardId],b=a&&a.entries&&dict[a.entries.ACAD_FILTER],f=(b&&b.entries&&filt[b.entries.SPATIAL])||clips[e.handle];return f&&f.clipBoundaryVisible!==false&&f.vertices&&f.vertices.length>1?f:null};
 let total=0,nclip=0;const LIM=1500000,FLAT=400000;
 /* an object drawn on another plane keeps its own coordinate system (OCS), set by its normal. Null: the ordinary plan view */
 const axes=n=>{if(!n)return null;const l=Math.hypot(n.x,n.y,n.z);if(!(l>1e-9))return null;const N={x:n.x/l,y:n.y/l,z:n.z/l};if(N.z>0&&Math.abs(N.x)<1e-13&&Math.abs(N.y)<1e-13)return null;
  let X=Math.abs(N.x)<1/64&&Math.abs(N.y)<1/64?{x:N.z,y:0,z:-N.x}:{x:-N.y,y:N.x,z:0};const k=Math.hypot(X.x,X.y,X.z);X={x:X.x/k,y:X.y/k,z:X.z/k};return{X,N,Y:{x:N.y*X.z-N.z*X.y,y:N.z*X.x-N.x*X.z,z:N.x*X.y-N.y*X.x}}};
 /* from that system to the plan, height included: on a tilted plane the height shifts x and y too */
 const toPlan=(e,A,up=0)=>{const{X,Y,N}=A,W=(q,z)=>({...q,x:X.x*q.x+Y.x*q.y+N.x*z,y:X.y*q.x+Y.y*q.y+N.y*z,z:X.z*q.x+Y.z*q.y+N.z*z});if(e.kids)return{...e,kids:e.kids.map(k=>toPlan(k,A,up))};
  if(e.v){const flat=Math.abs(N.z)>1-1e-12;if(!flat&&e.v.some(q=>q.b)){const z=e.v[0].z||0;e={...e,v:toPl({...e,z},flatV(e.v,e.closed),e.closed).v}}return{...e,v:e.v.map(q=>{const r=W(q,(q.z||0)+up);if(r.b&&N.z<0)r.b=-r.b;return r})}}
  const z=(e.z||0)+up,r=xf(e,[X.x,X.y,Y.x,Y.y,N.x*z,N.y*z]);if(r.v)return{...r,v:r.v.map((q,i)=>({...q,z:N.z*z}))};if(r.x!=null)r.z=X.z*e.x+Y.z*e.y+N.z*z;return r};
 const tiltEl=(e,N,s)=>{const M1=e.majorAxisEndPoint,z=M1.z||0,k=e.axisRatio,mx=(N.y*z-N.z*M1.y)*k,my=(N.z*M1.x-N.x*z)*k,n=Math.max(8,Math.ceil(s/TAU*96)),o=[];for(let i=0;i<=n;i++){const t=e.startAngle+s*i/n,c=Math.cos(t),q=Math.sin(t);o.push(e.center.x+c*M1.x+q*mx,e.center.y+c*M1.y+q*my)}return o};
 const scaleZ=(k,s)=>s==null||s===1||!s?k:k.v?{...k,v:k.v.map(q=>({...q,z:(q.z||0)*s}))}:{...k,z:(k.z||0)*s};
 const edgeOn=e=>e.t==='text'&&!(e.h>1e-9);
 /* a block is read once and shared by its inserts. When parts lie on layer 0 or are ByBlock they take the properties of the insert (inh): then once per such set */
 const needs=new Map(),defs=new Map(),none=()=>({kids:[]});let flat=0;
 const dep=b=>{let r=needs.get(b);if(r==null)needs.set(b,r=b.entities.some(e=>(e.layer||'0')==='0'||e.colorIndex===0||/^byblock$/i.test(e.lineType||'')||lwOf(e.lineweight)===-2));return r};
 function defOf(b,inh,depth){if(depth>16)return none();let m=defs.get(b);if(!m)defs.set(b,m=new Map());const key=dep(b)?[inh.lay,inh.col,inh.rgb||'',inh.cl||'',inh.ln?inh.ln.n:inh.ln,inh.lw].join('|'):'';let d=m.get(key);if(d)return d;m.set(key,d=none());for(const e of placed(b)){if(total>LIM)break;try{conv(e,d.kids,depth+1,inh)}catch(x){skip[e.type]=(skip[e.type]||0)+1}}return d}
 const mk=(base,name,def,m)=>({...base,t:'grp',name,def,m});
 const cssOf=(st,raw)=>{const s=styles[(st||'STANDARD').toUpperCase()];return{f:s?fontOf(s.font):null,wf:s&&s.widthFactor||1,ob:s&&s.obliqueAngle||0}};
 function mtext(base,q){const st=cssOf(q.style),r={...base,t:'text',mt:true,ww:q.ww||0,x:q.p.x,y:q.p.y,z:q.p.z||0,h:q.h||1,rot:q.rot||0,s:mtx(q.text),ha:q.at%3,va:3-Math.floor(q.at/3)};if(!r.s.trim())return null;
  if(/[\\{}^]|%%/.test(q.text.replace(/\\P/g,'')))r.raw=q.text;if(/\\H[\d.]+;/.test(q.text))r.rh=r.h;if(st.f)r.f=st.f;if(Math.abs(st.wf-1)>1e-9)r.wf=st.wf;if(st.ob)r.ob=st.ob;if(q.ew>0&&q.eh>0){r.ew=q.ew;r.eh=q.eh}if(q.ls>0&&(Math.abs(q.ls-1)>1e-9||q.lx===2))r.ld=[q.ls,q.lx===2?1:0];return r}
 function conv(e,out,depth,inh){
  if(e.isVisible===false)return;const base={id:nid(),lay:e.layer||'0',col:e.colorIndex==null?256:e.colorIndex,z:0};if(e.color!=null)base.rgb=int2hex(e.color);const lt=ltOf(e.lineType);if(lt)base.ln=lt;if(e.lineTypeScale>0&&e.lineTypeScale!==1)base.ls=e.lineTypeScale;const lw=lwOf(e.lineweight);if(lw>=0)base.lw=lw;else if(lw===-3)base.lw=25;
  if(!layers[base.lay])layers[base.lay]={col:7};
  if(inh){if(++total>LIM)return;if(base.col===0){base.col=inh.col;if(inh.rgb)base.rgb=inh.rgb;else delete base.rgb;if(inh.col===256&&!inh.rgb&&base.lay!=='0'&&base.lay!==(inh.cl||inh.lay))base.cl=inh.cl||inh.lay}if(lt===0&&inh.ln)base.ln=inh.ln;if(lw===-2&&inh.lw!=null)base.lw=inh.lw;if(base.lay==='0'){base.lay=inh.lay;if(inh.cl&&base.col===256&&!base.rgb)base.cl=inh.cl}}
  let f=axes(e.extrusionDirection||e.type==='ATTRIB'&&e.text&&e.text.extrusionDirection),r=null;const V=(a,b=0,z=0)=>({x:a.x,y:a.y,z:a.z||z||0,b:b||0});
  switch(e.type){
  case'LINE':r={...base,t:'line',v:[V(e.startPoint),V(e.endPoint)]};f=null;break;
  case'LWPOLYLINE':{const w=e.constantWidth||(e.vertices[0]&&e.vertices[0].startWidth)||0;r={...base,t:'pl',closed:!!(e.flag&(isDwg?512:1)),w,v:e.vertices.map(q=>V(q,q.bulge,e.elevation))};break}
  case'POLYLINE2D':if(e.flag&(16|64)){skip['3B yüzey']=(skip['3B yüzey']||0)+1;return}r={...base,t:'pl',closed:!!(e.flag&1),w:e.startWidth||0,v:e.vertices.filter(q=>!(q.flag&16)).map(q=>({...V(q,q.bulge),z:e.elevation||q.z||0}))};break;
  case'POLYLINE3D':r={...base,t:'pl',closed:!!(e.flag&1),w:0,v:e.vertices.filter(q=>!(q.flag&16)).map(q=>V(q))};f=null;break;
  case'CIRCLE':r={...base,t:'circle',x:e.center.x,y:e.center.y,z:e.center.z||0,r:e.radius};break;
  case'ARC':r={...base,t:'arc',x:e.center.x,y:e.center.y,z:e.center.z||0,r:e.radius,a0:e.startAngle,a1:e.endAngle};break;
  case'ELLIPSE':{let s=norm(e.endAngle-e.startAngle);if(s<1e-6)s=TAU;const full=s>TAU-1e-6;r=toPl({...base,z:e.center.z||0,nm:'Elips'},f&&Math.abs(f.N.z)<1-1e-12?tiltEl(e,f.N,s):ellipse(e.center,e.majorAxisEndPoint.x,e.majorAxisEndPoint.y,e.axisRatio,e.startAngle,s,f?-1:1),full);f=null;break}
  case'SPLINE':{const p=spline(e);if(p.length<4)return;const n=p.length;r=toPl({...base,nm:'Spline'},p,n>6&&Math.hypot(p[0]-p[n-2],p[1]-p[n-1])<1e-6*(1+Math.abs(p[0])));f=null;break}
  case'LEADER':r={...base,t:'pl',closed:false,w:0,v:e.vertices.map(q=>V(q))};f=null;break;
  case'MLINE':r={...base,t:'pl',closed:!!(e.flags&2),w:0,nm:'Çoklu çizgi',v:e.vertices.map(q=>V(q.vertex))};f=null;break;
  case'POINT':r={...base,t:'point',x:e.position.x,y:e.position.y,z:e.position.z||0};break;
  case'SOLID':case'TRACE':case'3DFACE':{const c=[e.corner1,e.corner2,e.corner4||e.corner3,e.corner3].filter(Boolean).map(q=>({x:q.x,y:q.y})),q=e.type==='3DFACE'?[e.corner1,e.corner2,e.corner3,e.corner4||e.corner3].map(q=>({x:q.x,y:q.y})):c;r=e.type==='3DFACE'?{...base,t:'pl',closed:true,w:0,v:q.map(p=>V(p))}:{...base,z:e.corner1.z||0,t:'hatch',solid:true,loops:[q]};break}
  case'TEXT':case'ATTRIB':{const t=e.type==='ATTRIB'?e.text:e;if(e.type==='ATTRIB'&&(e.flags&1))return;const s=pct(t.text);if(!s.trim())return;const H=t.halign||0,fit=H===3||H===5,al=H||t.valign,has=t.endPoint&&(t.endPoint.x||t.endPoint.y),q=al&&has&&!fit?t.endPoint:t.startPoint,g=t.generationFlag||0,st=cssOf(t.styleName);
   r={...base,t:'text',x:q.x,y:q.y,z:t.elevation||0,h:t.textHeight||1,rot:t.rotation||0,wf:t.xScale||1,s,ha:H===2?2:H===1||H===4?1:0,va:H===4?2:fit?0:t.valign||0};if(st.f)r.f=st.f;const ob=t.obliqueAngle||0;if(ob)r.ob=ob;
   /* AutoCAD stores where the text starts and the point it is aligned to: together they give its true width */
   if(al&&has){const dx=t.endPoint.x-t.startPoint.x,dy=t.endPoint.y-t.startPoint.y,w=dx*Math.cos(r.rot)+dy*Math.sin(r.rot);if(fit){r.tw=Math.hypot(dx,dy);r.fit=H;if(r.tw>0)r.rot=Math.atan2(dy,dx)}else if(r.ha&&w>0&&(t.startPoint.x||t.startPoint.y))r.tw=w*2/r.ha}
   if(g&4)r.mi=true;if(g&2){r.mi=!r.mi;r.rot+=Math.PI}break}
  case'MTEXT':{const d=e.direction;r=mtext(base,{text:e.text||'',p:e.insertionPoint,at:(e.attachmentPoint||1)-1,rot:d&&(d.x||d.y)?Math.atan2(d.y,d.x):e.rotation||0,h:e.textHeight,ww:e.rectWidth,ew:e.extentsWidth,eh:e.extentsHeight,ls:e.lineSpacing,lx:e.lineSpacingStyle,style:e.styleName});if(!r)return;if(f&&f.N.z<0)r.mi=true;f=null;break}
  case'MULTILEADER':{const kids=[],P=(v)=>({x:v.x,y:v.y,z:0,b:0}),A=e.arrowheadSize||0;for(const L of e.leaderSections||[]){const z=L.lastLeaderLinePoint,g=L.doglegVector,n=L.doglegLength||0,end=z&&g&&e.doglegEnabled!==false&&n?{x:z.x+g.x*n,y:z.y+g.y*n}:null;for(const l of L.leaderLines||[]){const v=[...(l.vertices||[]),...(z?[z]:[]),...(end?[end]:[])].map(P);if(v.length<2||!e.leaderLineType)continue;
     const a=v[0],b=v[1],d=dist(a,b);if(A>0&&d>A){const ux=(b.x-a.x)/d,uy=(b.y-a.y)/d,q={x:a.x+ux*A,y:a.y+uy*A},w=A/6;kids.push({...base,id:nid(),t:'hatch',solid:true,loops:[[{x:a.x,y:a.y},{x:q.x-uy*w,y:q.y+ux*w},{x:q.x+uy*w,y:q.y-ux*w}]]});v[0]=P(q)}kids.push({...base,id:nid(),t:'pl',closed:false,w:0,v})}}
   if(e.textContent&&e.textAnchor){const d=e.textDirection,t=mtext({...base,id:nid()},{text:e.textContent,p:e.textAnchor,at:Math.max(0,Math.min(2,(e.textAttachmentPoint||1)-1)),rot:d&&(d.x||d.y)?Math.atan2(d.y,d.x):0,h:e.textHeight,ww:e.textWidth,ls:e.textLineSpacingFactor,lx:e.textLineSpacingStyle});if(t)kids.push(t)}
   if(!kids.length){skip[e.type]=(skip[e.type]||0)+1;return}r={...base,t:'grp',name:'Not oku',kids};f=null;break}
  case'HATCH':{const loops=[];for(const p of e.boundaryPaths||[]){let l=[];if(p.vertices){const c=flatV(p.vertices.map(q=>({x:q.x,y:q.y,b:q.bulge||0})),true);for(let i=0;i<c.length;i+=2)l.push({x:c[i],y:c[i+1]})}
    else for(const g of p.edges||[]){let q=[];if(g.type===1)q=[g.start.x,g.start.y,g.end.x,g.end.y];else if(g.type===4)q=spline({...g,fitPoints:g.fitDatum});else{let s=norm(g.endAngle-g.startAngle);if(s<1e-6)s=TAU;const cw=g.isCCW===false||g.isCCW===0?-1:1;q=g.type===2?flatArc(g.center.x,g.center.y,g.radius,g.startAngle*cw,s*cw):ellipse(g.center,g.end.x,g.end.y,g.lengthOfMinorAxis,g.startAngle*cw,s*cw)}
     const pts=[];for(let i=0;i<q.length;i+=2)pts.push({x:q[i],y:q[i+1]});if(l.length&&pts.length>1){const z=l[l.length-1];if(dist(z,pts[pts.length-1])<dist(z,pts[0]))pts.reverse()}l.push(...pts)}
    if(l.length>2)loops.push(l)}
   if(!loops.length)return;r={...base,z:e.elevationPoint&&e.elevationPoint.z||0,t:'hatch',solid:!!e.solidFill,loops};if(!e.solidFill)r.pat={name:e.patternName||'USER',ang:e.patternAngle||0,scale:e.patternScale||1,lines:(e.definitionLines||[]).map(l=>({a:l.angle,bx:l.base.x,by:l.base.y,ox:l.offset.x,oy:l.offset.y,d:[...(l.dashLengths||[])]}))};break}
  case'INSERT':{const b=blocks[(e.name||'').toUpperCase()];if(!b||!b.entities.length){if(!(e.attribs||[]).length)return}const kids=[],p=e.insertionPoint,o=b&&b.basePoint||{x:0,y:0},c=Math.cos(e.rotation||0),s=Math.sin(e.rotation||0),sx=e.xScale||1,sy=e.yScale||1;
   let d=b&&defOf(b,base,depth);if(d&&d.kids.length){const cf=clipOf(e),cr=cf&&clipRing(cf,boxOf(d));if(cr){nclip++;d={kids:cr.length?clip(d.kids,cr):[]}}}
   if(d&&d.kids.length)for(let i=0;i<Math.max(1,e.columnCount||1);i++)for(let j=0;j<Math.max(1,e.rowCount||1);j++){const dx=i*(e.columnSpacing||0),dy=j*(e.rowSpacing||0),m=M.mul([c,s,-s,c,p.x,p.y],M.mul([1,0,0,1,dx,dy],[sx,0,0,sy,-o.x*sx,-o.y*sy])),g=mk({...base,id:nid()},e.name,d,m);
    if(!f){kids.push(g);continue}
    if(f.N.z<0&&Math.abs(f.N.x)<1e-9&&Math.abs(f.N.y)<1e-9&&!zDef(d).some(z=>z)){g.m=M.mul([f.X.x,f.X.y,f.Y.x,f.Y.y,0,0],m);kids.push(g);continue}
    for(const k of leaves(g)){if(++flat>FLAT)break;const q=toPlan(scaleZ(k,e.zScale),f,p.z||0);if(!edgeOn(q))kids.push(q)}}
   for(const a of e.attribs||[])conv({...a,layer:a.layer||base.lay},kids,depth,inh&&base);
   if(!kids.length)return;f=null;r=kids.length===1&&kids[0].def?{...kids[0],id:base.id}:{...base,t:'grp',name:e.name,kids};break}
  case'DIMENSION':case'ACAD_TABLE':{const b=e.type==='DIMENSION'?blocks[(e.name||'').toUpperCase()]:byHandle[e.blockRecordHandle]||blocks[(e.name||'').toUpperCase()],sp=e.type==='ACAD_TABLE'&&(e.startPoint||e.insertionPoint),d=b&&defOf(b,base,depth);if(!d||!d.kids.length){skip[e.type]=(skip[e.type]||0)+1;return}r=mk(base,e.type==='DIMENSION'?'Ölçü':'Tablo',d,sp?M.move(sp.x,sp.y):[1,0,0,1,0,0]);f=null;break}
  case'WIPEOUT':case'IMAGE':{const o=e.position,U=e.uPixel,W=e.vPixel,z=e.imageSize||{x:1,y:1};if(!o||!U||!W)return;f=null;
   if(e.type==='IMAGE'){const q=(O.IMAGEDEF||[]).find(q=>q.handle===e.imageDefHandle),n=String(q&&q.fileName||'resim').split(/[\\/]/).pop();missing.add(n);if(!pics.has(n))pics.set(n,{name:n});r={...base,t:'img',x:o.x,y:o.y,z:o.z||0,du:[U.x*z.x,U.y*z.x],dv:[W.x*z.y,W.y*z.y],im:pics.get(n)};break}
   let c=(e.clippingBoundaryPath||[]).map(q=>({x:q.x,y:q.y}));if(c.length===2)c=[c[0],{x:c[1].x,y:c[0].y},c[1],{x:c[0].x,y:c[1].y}];if(c.length>3&&dist(c[0],c[c.length-1])<1e-12)c.pop();if(c.length<3)c=[{x:-.5,y:-.5},{x:z.x-.5,y:-.5},{x:z.x-.5,y:z.y-.5},{x:-.5,y:z.y-.5}];
   r={...base,t:'hatch',solid:true,wipe:true,nm:'Maske',loops:[c.map(q=>{const u=q.x+.5,w=z.y-q.y-.5;return{x:o.x+U.x*u+W.x*w,y:o.y+U.y*u+W.y*w}})]};break}
  case'OLE2FRAME':{const a=e.leftUpPoint,b=e.rightDownPoint;if(!a||!b||a.x===b.x||a.y===b.y)return;let h=null,d=null,C4=[a.x,a.y,b.x,a.y,b.x,b.y,a.x,b.y];if(e.binaryData&&e.binaryData.length>1300){d=unhex(e.binaryData);const k=e.binaryData.toUpperCase().indexOf('D0CF11E0A1B11AE1');if(k>=0&&k<2000&&k%2===0){h=d.slice(0,k/2);d=d.slice(k/2);if(h.length>=98){const v=new DataView(h.buffer),q=[2,26,50,74].flatMap(i=>[v.getFloat64(i,true),v.getFloat64(i+8,true)]),t=1e-6*(Math.abs(a.x)+Math.abs(a.y)+Math.abs(b.x-a.x));if(q.every(isFinite)&&Math.hypot(q[0]-a.x,q[1]-a.y)<=t)C4=q}}else d=null}
   let im;if(d){let g=2166136261;for(const[,u]of streams(d))for(let i=0;i<u.length;i++)g=Math.imul(g^u[i],16777619);const key='ole'+d.length+'/'+g;im=pics.get(key);if(!im)pics.set(key,im={d,h})}else{im={name:'Gömülü nesne'}}
   r={...base,t:'img',nm:'Gömülü resim',x:C4[6],y:C4[7],du:[C4[4]-C4[6],C4[5]-C4[7]],dv:[C4[0]-C4[6],C4[1]-C4[7]],im};f=null;break}
  case'ATTDEF':case'VIEWPORT':case'SEQEND':return;
  default:skip[e.type]=(skip[e.type]||0)+1;return}
  if(f){r=toPlan(r,f);if(edgeOn(r))return}
  if(r.v&&(!r.v.length||r.v.some(q=>!isFinite(q.x+q.y))))return;
  out.push(r)}
 const src=ms&&ms.entities.length&&isDwg?placed(ms):placed({handle:ms&&ms.handle,entities:db.entities.filter(e=>!e.isInPaperSpace)}),ents=[];
 for(const e of src){try{conv(e,ents,0,null)}catch(x){skip[e.type]=(skip[e.type]||0)+1}}
 const iu=db.header&&(db.header.INSUNITS??db.header.$INSUNITS)||0;
 const ls=db.header&&(db.header.LTSCALE??db.header.$LTSCALE);return{doc:{ents,layers,unit:({4:'mm',5:'cm',6:'m'})[iu]||'',...(ls>0&&ls!==1&&{lts:ls}),...(db.header&&(db.header.LWDISPLAY??db.header.$LWDISPLAY)&&{lwd:true})},skip,cut:total>LIM||flat>FLAT,nclip,missing:[...missing]}}

/* ---- DXF text -> same database shape ---- */
function decode(buf){const u=new Uint8Array(buf),head=new TextDecoder('latin1').decode(u.subarray(0,6000)),ver=(/\$ACADVER\s+1\s+(AC\d+)/.exec(head)||[])[1]||'',cp=(/\$DWGCODEPAGE\s+3\s+ANSI_(\d+)/i.exec(head)||[])[1];
 if(ver<'AC1021'&&ver){try{return new TextDecoder('windows-'+(cp||1254)).decode(u)}catch{}}
 try{return new TextDecoder('utf-8',{fatal:true}).decode(u)}catch{return new TextDecoder('windows-1254').decode(u)}}
function parseDxf(txt){const L=txt.split(/\r\n|\n|\r/),n=L.length;let i=0;const next=()=>{const c=+L[i],v=L[i+1];i+=2;return[c,v]};
 const db={sort:{},objects:{DICTIONARY:[],SPATIAL_FILTER:[],IMAGEDEF:[]},header:{},entities:[],tables:{LAYER:{entries:[]},BLOCK_RECORD:{entries:[]},LTYPE:{entries:[]},STYLE:{entries:[]}}};let sec='',tab='',blk=null,poly=null,lastIns=null,ok=false;
 while(i<n-1&&L[i].trim()==='')i++;
 const recs=function*(){let r=null;while(i<n-1){if(L[i].trim()==='999'){i+=2;continue}const[c,v]=next();if(c===0){if(r)yield r;r={T:v.trim(),g:[]}}else if(r)r.g.push([c,v])}if(r)yield r};
 for(const r of recs()){
  if(r.T==='SECTION'){sec=(r.g.find(g=>g[0]===2)||[])[1]?.trim();ok=true;if(sec==='HEADER'){for(let k=0;k<r.g.length-1;k++)if(r.g[k][0]===9&&r.g[k][1].trim()==='$INSUNITS')db.header.INSUNITS=+r.g[k+1][1];else if(r.g[k][0]===9&&r.g[k][1].trim()==='$LTSCALE')db.header.LTSCALE=+r.g[k+1][1];else if(r.g[k][0]===9&&r.g[k][1].trim()==='$LWDISPLAY')db.header.LWDISPLAY=+r.g[k+1][1]}continue}
  if(r.T==='ENDSEC'){sec='';continue}
  const f=(c,d)=>{const x=r.g.find(g=>g[0]===c);return x?(typeof d==='string'?x[1].trim():parseFloat(x[1])):d};
  if(sec==='TABLES'){if(r.T==='LAYER')db.tables.LAYER.entries.push({name:uni(f(2,'0')),colorIndex:f(62,7),color:f(420,undefined),frozen:!!(f(70,0)&1),locked:!!(f(70,0)&4),lineType:uni(f(6,'')),lineweight:f(370,-3)});
   else if(r.T==='LTYPE')db.tables.LTYPE.entries.push({name:uni(f(2,'')),pattern:r.g.filter(g=>g[0]===49).map(g=>({elementLength:+g[1]}))});
   else if(r.T==='STYLE')db.tables.STYLE.entries.push({name:uni(f(2,'')),font:uni(f(3,'')),widthFactor:f(41,1),obliqueAngle:rad(f(50,0))});continue}
  if(sec==='OBJECTS'&&r.T==='IMAGEDEF'){db.objects.IMAGEDEF.push({handle:f(5,''),fileName:uni(f(1,''))});continue}
  if(sec==='OBJECTS'&&r.T==='SORTENTSTABLE'){const i=r.g.findIndex(g=>g[0]===100),m={};let own='',a='';for(const[c,v]of r.g.slice(i+1)){if(c===330)own=v.trim();else if(c===331)a=v.trim();else if(c===5&&a){m[a]=v.trim();a=''}}if(own)db.sort[own]=m;continue}
  if(sec==='OBJECTS'&&(r.T==='DICTIONARY'||r.T==='SPATIAL_FILTER')){let own='',grp=0;for(const[c,v]of r.g){if(c===102)grp=v.trim()[0]==='{'?1:0;else if(c===330&&!grp&&!own)own=v.trim()}const o={handle:f(5,''),ownerHandle:own};
   if(r.T==='DICTIONARY'){o.entries={};let k;for(const[c,v]of r.g){if(c===3)k=v.trim();else if((c===350||c===360)&&k){o.entries[k]=v.trim();k=null}}db.objects.DICTIONARY.push(o)}
   else{o.vertices=[];const n=[];let q;for(const[c,v]of r.g){if(c===10)o.vertices.push(q={x:+v,y:0});else if(c===20&&q)q.y=+v;else if(c===40)n.push(+v)}o.clipBoundaryVisible=f(71,1)!==0;o.invertBlockMatrix=n.slice(-24,-12);o.matrix=n.slice(-12);db.objects.SPATIAL_FILTER.push(o)}continue}
  if(sec!=='BLOCKS'&&sec!=='ENTITIES')continue;
  if(r.T==='BLOCK'){blk={name:uni(f(2,'')),handle:f(330,''),basePoint:{x:f(10,0),y:f(20,0)},entities:[]};db.tables.BLOCK_RECORD.entries.push(blk);continue}
  if(r.T==='ENDBLK'){blk=null;poly=null;continue}
  const dest=blk?blk.entities:db.entities,P=(c,z=true)=>({x:f(c,0),y:f(c+10,0),z:z?f(c+20,0):0}),A=c=>rad(f(c,0));
  const xd=r.g.findIndex(g=>g[0]===102&&g[1].includes('ACAD_XDICTIONARY')),e={type:r.T,handle:f(5,''),ownerDictionaryHardId:xd>=0&&r.g[xd+1]?r.g[xd+1][1].trim():'',layer:uni(f(8,'0')),colorIndex:f(62,256),color:f(420,undefined),lineType:uni(f(6,'')),lineTypeScale:f(48,1),lineweight:f(370,-1),isVisible:f(60,0)!==1,isInPaperSpace:f(67,0)===1,extrusionDirection:{x:f(210,0),y:f(220,0),z:f(230,1)}};
  switch(r.T){
  case'LINE':e.startPoint=P(10);e.endPoint=P(11);break;
  case'LWPOLYLINE':{e.flag=f(70,0);e.constantWidth=f(43,0);e.elevation=f(38,0);e.vertices=[];let q;for(const[c,v]of r.g){if(c===10)e.vertices.push(q={x:+v,y:0,bulge:0});else if(q){if(c===20)q.y=+v;else if(c===42)q.bulge=+v;else if(c===40)q.startWidth=+v}}break}
  case'POLYLINE':e.flag=f(70,0);e.type=e.flag&8?'POLYLINE3D':'POLYLINE2D';e.elevation=f(30,0);e.startWidth=f(40,0);e.vertices=[];poly=e;break;
  case'VERTEX':if(poly)poly.vertices.push({...P(10),bulge:f(42,0),flag:f(70,0)});continue;
  case'SEQEND':poly=null;lastIns=null;continue;
  case'CIRCLE':e.center=P(10);e.radius=f(40,0);break;
  case'ARC':e.center=P(10);e.radius=f(40,0);e.startAngle=A(50);e.endAngle=A(51);break;
  case'ELLIPSE':e.center=P(10);e.majorAxisEndPoint=P(11);e.axisRatio=f(40,1);e.startAngle=f(41,0);e.endAngle=f(42,TAU);break;
  case'SPLINE':{e.flag=f(70,0);e.degree=f(71,3);e.knots=[];e.weights=[];e.controlPoints=[];e.fitPoints=[];let q;for(const[c,v]of r.g){if(c===40)e.knots.push(+v);else if(c===41)e.weights.push(+v);else if(c===10)e.controlPoints.push(q={x:+v,y:0});else if(c===11)e.fitPoints.push(q={x:+v,y:0});else if((c===20||c===21)&&q)q.y=+v}break}
  case'LEADER':{e.vertices=[];let q;for(const[c,v]of r.g){if(c===10)e.vertices.push(q={x:+v,y:0,z:0});else if(c===20&&q)q.y=+v}break}
  case'MLINE':{e.flags=f(71,0);e.vertices=[];let q;for(const[c,v]of r.g){if(c===11)e.vertices.push({vertex:q={x:+v,y:0,z:0}});else if(c===21&&q)q.y=+v}break}
  case'POINT':e.position=P(10);break;
  case'SOLID':case'TRACE':case'3DFACE':[10,11,12,13].forEach((c,k)=>e['corner'+(k+1)]=r.g.some(g=>g[0]===c)?P(c):null);break;
  case'TEXT':case'ATTRIB':{const t={text:f(1,''),startPoint:P(10),endPoint:P(11),textHeight:f(40,1),rotation:A(50),xScale:f(41,1),halign:f(72,0),valign:f(r.T==='TEXT'?73:74,0),elevation:f(30,0),styleName:uni(f(7,'')),obliqueAngle:A(51),generationFlag:f(71,0)};if(r.T==='TEXT')Object.assign(e,t);else{e.text=t;e.flags=f(70,0);if(lastIns){lastIns.attribs.push(e);continue}}break}
  case'MTEXT':e.text=r.g.filter(g=>g[0]===3).map(g=>g[1]).join('')+(r.g.find(g=>g[0]===1)||[0,''])[1];e.insertionPoint=P(10);e.textHeight=f(40,1);e.rectWidth=f(41,0);e.attachmentPoint=f(71,1);e.direction=r.g.some(g=>g[0]===11)?P(11):null;e.rotation=A(50);e.styleName=uni(f(7,''));e.extentsWidth=f(42,0);e.extentsHeight=f(43,0);e.lineSpacingStyle=f(73,1);e.lineSpacing=f(44,1);break;
  case'INSERT':e.name=uni(f(2,''));e.insertionPoint=P(10);e.xScale=f(41,1);e.yScale=f(42,1);e.zScale=f(43,1);e.rotation=A(50);e.columnCount=f(70,1);e.rowCount=f(71,1);e.columnSpacing=f(44,0);e.rowSpacing=f(45,0);e.attribs=[];lastIns=f(66,0)?e:null;break;
  case'IMAGE':case'WIPEOUT':{e.position=P(10);e.uPixel=P(11);e.vPixel=P(12);e.imageSize={x:f(13,1),y:f(23,1)};e.imageDefHandle=f(340,'');e.clippingBoundaryPath=[];let q;for(const[c,v]of r.g){if(c===14)e.clippingBoundaryPath.push(q={x:+v,y:0});else if(c===24&&q)q.y=+v}break}
  case'OLE2FRAME':e.leftUpPoint=P(10);e.rightDownPoint=P(11);e.binaryData=r.g.filter(g=>g[0]===310).map(g=>g[1].trim()).join('');break;
  case'DIMENSION':case'ACAD_TABLE':e.name=uni(f(2,''));e.startPoint=P(10);break;
  case'HATCH':hatch(e,r.g);break}
  if(r.T!=='INSERT'&&r.T!=='ATTRIB')lastIns=null;
  dest.push(e)}
 if(!ok)throw Error('DXF değil');return db}
function hatch(e,g){let i=g.findIndex(x=>x[0]===91);const v=c=>{const x=g.slice(0,i).find(q=>q[0]===c);return x&&x[1]};e.patternName=(v(2)||'').trim();e.solidFill=+v(70)||0;e.boundaryPaths=[];if(i<0)return;let np=+g[i++][1];
 const t=(c,d=0)=>g[i]&&g[i][0]===c?+g[i++][1]:d,pt=c=>({x:t(c),y:t(c+10)});
 while(np-->0&&g[i]){while(g[i]&&g[i][0]!==92)i++;if(!g[i])break;const fl=t(92),p={};
  if(fl&2){t(72);t(73);let n=t(93);p.vertices=[];while(n-->0){const q=pt(10);q.bulge=t(42);p.vertices.push(q)}}
  else{let n=t(93);p.edges=[];while(n-->0){const ty=t(72),q={type:ty};if(ty===1){q.start=pt(10);q.end=pt(11)}else if(ty===2){q.center=pt(10);q.radius=t(40);q.startAngle=rad(t(50));q.endAngle=rad(t(51));q.isCCW=t(73,1)}else if(ty===3){q.center=pt(10);q.end=pt(11);q.lengthOfMinorAxis=t(40);q.startAngle=rad(t(50));q.endAngle=rad(t(51));q.isCCW=t(73,1)}else if(ty===4){q.degree=t(94);t(73);t(74);let k=t(95),c=t(96);q.knots=[];q.controlPoints=[];q.weights=[];while(k-->0)q.knots.push(t(40));while(c-->0){q.controlPoints.push(pt(10));if(g[i]&&g[i][0]===42)q.weights.push(t(42))}let m=t(97);q.fitDatum=[];while(m-->0)q.fitDatum.push(pt(11));if(g[i]&&g[i][0]===12)pt(12);if(g[i]&&g[i][0]===13)pt(13)}else break;p.edges.push(q)}}
  e.boundaryPaths.push(p)}
 const R=g.slice(i),F=c=>{const x=R.find(q=>q[0]===c);return x?+x[1]:undefined};e.patternAngle=rad(F(52)||0);e.patternScale=F(41)||1;e.definitionLines=[];let l;for(const[c,x]of R){if(c===53)e.definitionLines.push(l={angle:rad(+x),base:{x:0,y:0},offset:{x:0,y:0},dashLengths:[]});else if(l){if(c===43)l.base.x=+x;else if(c===44)l.base.y=+x;else if(c===45)l.offset.x=+x;else if(c===46)l.offset.y=+x;else if(c===49)l.dashLengths.push(+x)}}}

/* ---- document -> DXF (AutoCAD 2000) ---- */
function writeDxf(doc,tpl){let h=0x1000;const H=()=>(h++).toString(16).toUpperCase(),deg=a=>norm(a)*180/Math.PI,N=n=>{const s=String(+(+n).toPrecision(16));return/e/.test(s)?(+n).toFixed(12):s};
 const esc=s=>String(s).replace(/[^\x20-\x7e]/g,c=>'\\U+'+c.charCodeAt(0).toString(16).toUpperCase().padStart(4,'0')),lay=s=>esc(String(s).replace(/[<>\/\\":;?*|=`]/g,'_'))||'0';
 const MS='17',brec=[],blks=[],LT=new Map(),ST=new Map(),named=new Map();
 const ltn=t=>{if(!t.d.length)return'Continuous';let n=LT.get(t);if(!n){n=lay(t.n);const used=new Set([...LT.values()].map(x=>x.toUpperCase()));let k=1,b=n;for(const[q,x]of LT)if(q.n===t.n&&String(q.d)===String(t.d)){LT.set(t,x);return x}while(used.has(n.toUpperCase())||/^(continuous|bylayer|byblock)$/i.test(n))n=b+'_'+k++;LT.set(t,n)}return n};
 const sty=(f,ob=0)=>{if(!f)return'Standard';const k=f.n+'|'+f.b+f.i;let q=ST.get(k);if(!q){const file=Object.keys(FF).find(x=>FF[x]===f.n+(f.b||f.i?'|'+(f.b?'b':'')+(f.i?'i':''):''))||f.n;ST.set(k,q={n:lay(f.n+(f.b?' Kalin':'')+(f.i?' Italik':'')),file:esc(file)+'.ttf'})}return q.n};
 /* one BLOCK for all inserts of the same definition; the blocks it contains are written before it */
 const HX=[...Array(256)].map((_,i)=>i.toString(16).toUpperCase().padStart(2,'0')),hexLE=n=>[0,8,16,24].map(s=>HX[n>>>s&255]).join(''),pics=new Map();let raw=false,wiped=false;
 {const seen=new Set,f=e=>{if(e.t==='img'&&e.im.d){let L=pics.get(e.im);if(!L)pics.set(e.im,L=[]);const q=L.find(q=>Math.hypot(q.du[0]-e.du[0],q.du[1]-e.du[1],q.dv[0]-e.dv[0],q.dv[1]-e.dv[1])<1e-9*Math.hypot(...e.du));q?q.n++:L.push({du:e.du,dv:e.dv,n:1})}else if(e.t==='grp'){const o=e.def||e;if(!seen.has(o)){seen.add(o);o.kids.forEach(f)}}};doc.ents.forEach(f)}
 const block=(name,o,pic)=>{let nm=named.get(o);if(nm)return nm;const br=H();nm=lay(name||'GRUP').replace(/[^A-Za-z0-9_$-]/g,'_').slice(0,60)+'_'+br;named.set(o,nm);const b=[];raw=!!pic;for(const k of o.kids)one(k,br,b);raw=false;brec.push(0,'BLOCK_RECORD',5,br,330,'9',100,'AcDbSymbolTableRecord',100,'AcDbBlockTableRecord',2,nm,340,'0');
  blks.push(0,'BLOCK',5,H(),330,br,100,'AcDbEntity',8,'0',100,'AcDbBlockBegin',2,nm,70,0,10,'0.0',20,'0.0',30,'0.0',3,nm,1,'');for(const x of b)blks.push(x);blks.push(0,'ENDBLK',5,H(),330,br,100,'AcDbEntity',8,'0',100,'AcDbBlockEnd');return nm};
 function one(e,own,o){const id=H(),p=(...a)=>{for(let i=0;i<a.length;i+=2)o.push(a[i],typeof a[i+1]==='number'&&(a[i]<60||(a[i]>=210&&a[i]<=230))?N(a[i+1]):a[i+1])},hd=t=>{p(0,t,5,id,330,own,100,'AcDbEntity',8,lay(e.lay));if(e.ln)p(6,ltn(e.ln));let c=e.rgb?near(e.rgb):e.col;if(c===256&&e.cl){const l=doc.layers[e.cl];if(l)c=l.rgb?near(l.rgb):l.col}if(c!==256&&c!=null)p(62,c);if(e.ls)p(48,e.ls);if(e.lw!=null)p(370,e.lw)};
  switch(e.t){
  case'line':hd('LINE');p(100,'AcDbLine',10,e.v[0].x,20,e.v[0].y,30,e.v[0].z||0,11,e.v[1].x,21,e.v[1].y,31,e.v[1].z||0);break;
  case'pl':{const[a,b]=zRange(e);if(b-a>1e-9){hd('POLYLINE');p(100,'AcDb3dPolyline',66,1,10,0,20,0,30,0,70,e.closed?9:8);for(const q of e.v)p(0,'VERTEX',5,H(),330,id,100,'AcDbEntity',8,lay(e.lay),100,'AcDbVertex',100,'AcDb3dPolylineVertex',10,q.x,20,q.y,30,q.z||0,70,32);p(0,'SEQEND',5,H(),330,id,100,'AcDbEntity',8,lay(e.lay));break}
   hd('LWPOLYLINE');p(100,'AcDbPolyline',90,e.v.length,70,e.closed?1:0,43,e.w||0);if(a)p(38,a);for(const q of e.v){p(10,q.x,20,q.y);if(q.b)p(42,q.b)}break}
  case'circle':hd('CIRCLE');p(100,'AcDbCircle',10,e.x,20,e.y,30,e.z||0,40,e.r);break;
  case'arc':hd('ARC');p(100,'AcDbCircle',10,e.x,20,e.y,30,e.z||0,40,e.r,100,'AcDbArc',50,deg(e.a0),51,deg(e.a1));break;
  case'point':hd('POINT');p(100,'AcDbPoint',10,e.x,20,e.y,30,e.z||0);break;
  case'text':if(e.mt||e.raw||e.s.includes('\n')){hd('MTEXT');p(100,'AcDbMText',10,e.x,20,e.y,30,e.z||0,40,e.h,41,e.ww||0,71,(3-(e.va||1))*3+e.ha+1,72,5);let s=e.raw||mesc(e.s);if(e.raw&&e.rh&&Math.abs(e.rh/e.h-1)>1e-9)s=s.replace(/\\H([\d.]+);/g,(_,x)=>`\\H${+(x*e.h/e.rh).toPrecision(8)};`);if(e.wf&&Math.abs(e.wf-1)>1e-6)s=`\\W${+e.wf.toFixed(6)};`+s;s=esc(s.replace(/\r?\n/g,'\\P').replace(/\t/g,'^I'));
    while(s.length>250){let k=250;const j=s.lastIndexOf('\\',249);if(j>235)k=j;p(3,s.slice(0,k));s=s.slice(k)}p(1,s,7,sty(e.f),11,Math.cos(e.rot),21,Math.sin(e.rot),31,0);if(e.ew)p(42,e.ew,43,e.eh);p(73,e.ld&&e.ld[1]?2:1,44,e.ld?e.ld[0]:1);if(e.mi)p(210,0,220,0,230,-1)}
   else{const L=e.mi?e.rot+Math.PI:e.rot,g=e.mi?2:0,c=Math.cos(e.rot),s=Math.sin(e.rot),fit=e.fit&&e.tw;hd('TEXT');const w=e.tw||0,sx=e.ha&&w?e.x-c*w*e.ha/2:e.x,sy=e.ha&&w?e.y-s*w*e.ha/2:e.y;p(100,'AcDbText',10,sx,20,sy,30,e.z||0,40,e.h,1,esc(e.s.replace(/Ø/g,'%%c').replace(/°/g,'%%d').replace(/±/g,'%%p')),50,deg(L),41,e.wf||1);if(e.ob)p(51,deg(e.ob));p(7,sty(e.f));if(g)p(71,g);
    if(fit)p(72,e.fit,11,e.x+c*w,21,e.y+s*w,31,e.z||0);else if(e.ha||e.va)p(72,e.ha,11,e.x,21,e.y,31,e.z||0);p(100,'AcDbText');if(e.va&&!fit)p(73,e.va)}break;
  case'img':{if(!e.im.d)break;const L=pics.get(e.im)||[],q=L.find(q=>Math.hypot(q.du[0]-e.du[0],q.du[1]-e.du[1],q.dv[0]-e.dv[0],q.dv[1]-e.dv[1])<1e-9*Math.hypot(...e.du));
   /* the same picture again and again (a title block on every sheet): one block, many inserts */
   if(q&&q.n>1&&!raw){if(!q.def)q.def={kids:[{...e,lay:'0',x:0,y:0}]};const n=block('RESIM',q.def,true);hd('INSERT');p(100,'AcDbBlockReference',2,n,10,e.x,20,e.y,30,e.z||0);break}
   const x=e.x,y=e.y,[a,b]=e.du,[c,d]=e.dv,hx=(e.im.h&&e.im.h.length>=98?e.im.h:unhex('8055'+'0'.repeat(192)+'000000000000010000000001000000000000000100000000'.padEnd(52,'0')+hexLE(e.im.d.length))).slice(),v=new DataView(hx.buffer);[[x+c,y+d],[x+a+c,y+b+d],[x+a,y+b],[x,y]].forEach(([X,Y],i)=>{v.setFloat64(2+i*24,X,true);v.setFloat64(10+i*24,Y,true);v.setFloat64(18+i*24,0,true)});
   hd('OLE2FRAME');p(100,'AcDbOle2Frame',70,2,3,'OLE',10,x+c,20,y+d,30,0,11,x+a,21,y+b,31,0,71,2,72,1,90,String(hx.length+e.im.d.length));const all=new Uint8Array(hx.length+e.im.d.length);all.set(hx);all.set(e.im.d,hx.length);for(let i=0;i<all.length;i+=127){let t='';for(let j=i;j<Math.min(all.length,i+127);j++)t+=HX[all[j]];o.push(310,t)}o.push(1,'OLE');break}
  case'hatch':{if(e.wipe){const l=e.loops[0],b=bb(e),w=b[2]-b[0]||1,k=b[3]-b[1]||1;hd('WIPEOUT');p(100,'AcDbWipeout',90,0,10,b[0],20,b[1],30,e.z||0,11,w,21,0,31,0,12,0,22,k,32,0,13,1,23,1,340,'0',70,7,280,1,281,50,282,50,283,0,360,'0',71,2,91,l.length+1);for(const q of[...l,l[0]])p(14,(q.x-b[0])/w-.5,24,.5-(q.y-b[1])/k);wiped=true;break}
   const pt=e.solid||!e.pat||!e.pat.lines.length?null:e.pat;hd('HATCH');p(100,'AcDbHatch',10,0,20,0,30,0,210,0,220,0,230,1,2,pt?lay(pt.name):'SOLID',70,pt?0:1,71,0,91,e.loops.length);e.loops.forEach((l,i)=>{p(92,i?2:3,72,0,73,1,93,l.length);for(const q of l)p(10,q.x,20,q.y);p(97,0)});p(75,0,76,1);if(pt){p(52,deg(pt.ang),41,pt.scale||1,77,0,78,pt.lines.length);for(const l of pt.lines){p(53,deg(l.a),43,l.bx,44,l.by,45,l.ox,46,l.oy,79,l.d.length);for(const d of l.d)p(49,d)}}p(98,0);break}
  case'grp':{if(!e.def){const n=block(e.name,e);hd('INSERT');p(100,'AcDbBlockReference',2,n,10,0,20,0,30,0);break}
   const m=e.m,a=Math.hypot(m[0],m[1]),t=m[0]*m[3]-m[1]*m[2];if(!a||Math.abs(m[0]*m[2]+m[1]*m[3])>1e-7*a*Math.hypot(m[2],m[3])){one({...e,def:undefined,m:undefined,kids:kidsOf(e)},own,o);break}
   const n=block(e.name,e.def);hd('INSERT');p(100,'AcDbBlockReference',2,n,10,m[4],20,m[5],30,0,41,a,42,t/a,43,1,50,deg(Math.atan2(m[1],m[0])))}}}
 const ents=[],lays=[];for(const e of doc.ents)one(e,MS,ents);
 for(const[n,l]of Object.entries(doc.layers)){if(n==='0'||/^defpoints$/i.test(n))continue;const c=l.rgb?near(l.rgb):l.col||7;lays.push(0,'LAYER',5,H(),330,'1',100,'AcDbSymbolTableRecord',100,'AcDbLayerTableRecord',2,lay(n),70,(l.lock?4:0)|(l.frz?1:0),62,l.off?-c:c,6,l.ln?ltn(l.ln):'Continuous',370,l.lw??-3,390,'13')}
 const S=a=>{const o=[];for(let i=0;i<a.length;i+=2)o.push(a[i]+'\n'+a[i+1]);return o.length?o.join('\n')+'\n':''};
 let t=tpl.trim()+'\n';const l0=doc.layers['0'];if(l0)t=t.replace(/(AcDbLayerTableRecord\n\s*2\n0\n\s*70\n0\n\s*62\n)7/,(_,a)=>a+(l0.off?-1:1)*(l0.rgb?near(l0.rgb):l0.col||7));
 const into=(tb,a)=>{if(a.length)t=t.replace(new RegExp('(TABLE\\n\\s*2\\n'+tb+'\\n[\\s\\S]*?)(\\n[ \\t]*0\\nENDTAB)'),(_,x,y)=>x+'\n'+S(a).slice(0,-1)+y)};
 into('LTYPE',[...new Set(LT.values())].flatMap(n=>{const d=[...LT].find(q=>q[1]===n)[0].d;return[0,'LTYPE',5,H(),330,'2',100,'AcDbSymbolTableRecord',100,'AcDbLinetypeTableRecord',2,n,70,0,3,'',72,65,73,d.length,40,N(d.reduce((a,b)=>a+Math.abs(b),0)),...d.flatMap(x=>[49,N(x),74,0])]}));
 into('STYLE',[...ST.values()].flatMap(q=>[0,'STYLE',5,H(),330,'5',100,'AcDbSymbolTableRecord',100,'AcDbTextStyleTableRecord',2,q.n,70,0,40,'0.0',41,'1.0',50,'0.0',71,0,42,'2.5',3,q.file,4,'']));
 if(doc.lts)t=t.replace(/(\$LTSCALE\n\s*40\n)[^\n]*/,(_,a)=>a+N(doc.lts));
 if(doc.lwd)t=t.replace(/(\$LWDISPLAY\n\s*290\n)[^\n]*/,(_,a)=>a+1);if(wiped)t=t.replace(/(\n\s*2\nCLASSES\n)/,(_,a)=>a+S([0,'CLASS',1,'WIPEOUT',2,'AcDbWipeout',3,'WipeOut',90,127,280,0,281,1]));
 const put=(k,v)=>{t=t.replace(k+'\n',()=>v)};put('@@LAYER',S(lays));put('@@BLOCK_RECORD',S(brec));put('@@BLOCKS',S(blks));put('@@ENTITIES',S(ents));put('@@HANDSEED',H()+'\n');put('@@INSUNITS',(({mm:4,cm:5,m:6})[doc.unit]||0)+'\n');return t.replace(/\n/g,'\r\n')}

/* ---- single-file zip, stored ---- */
function zip(name,data){const T=[...Array(256)].map((_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0});let c=-1;for(const b of data)c=T[(c^b)&255]^(c>>>8);c=(c^-1)>>>0;const nm=new TextEncoder().encode(name),d=new Date(),tm=d.getHours()<<11|d.getMinutes()<<5|d.getSeconds()>>1,dt=(d.getFullYear()-1980)<<9|(d.getMonth()+1)<<5|d.getDate();
 const hd=(sig,ex)=>{const a=new DataView(new ArrayBuffer(ex?46:30));let o=0;const w=(v,n)=>{n===4?a.setUint32(o,v,true):a.setUint16(o,v,true);o+=n};w(sig,4);if(ex)w(20,2);w(20,2);w(0x800,2);w(0,2);w(tm,2);w(dt,2);w(c,4);w(data.length,4);w(data.length,4);w(nm.length,2);w(0,2);return new Uint8Array(a.buffer)};
 const a=hd(0x04034b50),z=hd(0x02014b50,1),e=new DataView(new ArrayBuffer(22));e.setUint32(0,0x06054b50,true);e.setUint16(8,1,true);e.setUint16(10,1,true);e.setUint32(12,46+nm.length,true);e.setUint32(16,30+nm.length+data.length,true);return new Blob([a,nm,data,z,nm,e.buffer],{type:'application/zip'})}

return{sortsOf,oleImage,hook,textM,mparse,retext,refont,realign,alignOf,fontIn,kidsOf,kidsIn,laysOf,leaves,boxes,boxTo,minv,TAU,ACI,near,dist,geo,bb,grow,extents,strays,areaV,areaOf,lenOf,lenV,flatV,segLen,sweep,inside,isRegion,ringed,centroid,bulgeArc,M,xf,flatZ,zRange,join,explode,curve,meet,tOn,trimAt,extendAt,enclose,PAT,mkPat,turnPat,fromDb,parseDxf,decode,writeDxf,zip,nid,setUid,norm}})();
if(typeof module!=='undefined')module.exports=CAD;
