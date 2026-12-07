// Materials of the room under the baked light. GLSL only (no imports), so it can be compiled and looked at outside the app.
export const ROOM_VERTEX = `
varying vec3 P;varying vec3 N;varying vec2 brushUV;attribute vec3 finishCoord;varying vec3 localP;attribute float contactAO;attribute vec3 finishSize;attribute vec4 detail;varying vec3 size;varying vec4 baked;
void main(){size=finishSize*16.;baked=detail*2.;localP=finishCoord;brushUV=uv;P=(modelMatrix*vec4(position,1.)).xyz;N=normalize(mat3(modelMatrix)*normal);
gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;

// Depth of the room as the sun (or moon) sees it, packed into RGBA8.
export const SHADOW_FRAGMENT = `
void main(){vec4 e=fract(vec4(1.,255.,65025.,16581375.)*gl_FragCoord.z*.99999);e-=e.yzww*vec4(1./255.,1./255.,1./255.,0.);gl_FragColor=e;}`;
export const SHADOW_VERTEX = `void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;

// Filmic curve: a toe, a straight middle, a long shoulder. light-model.js (toneCurve) is the same in script.
export const TONECURVE = `
vec3 curve(vec3 x){x=x*x/(x+.028);vec3 s=.42+.56*(1.-exp(-(max(x,vec3(.42))-.42)/.56));return mix(x,s,step(vec3(.42),x));}
vec3 uncurve(vec3 y){y=max(vec3(0.),y);vec3 s=.42-.56*log(max(vec3(1e-3),1.-(max(y,vec3(.42))-.42)/.56));vec3 x=mix(y,s,step(vec3(.42),y));return .5*(x+sqrt(max(vec3(0.),x*x+4.*.028*x)));}
vec3 grade(vec3 c){float l=dot(c,vec3(.2126,.7152,.0722));return clamp(mix(vec3(l),c,1.08),0.,1.);}
vec3 tone(vec3 x){return grade(curve(max(vec3(0.),x)*exposure));}
vec3 untone(vec3 y){return uncurve(y)/exposure;}`;

const SKY = `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*vnoise(p);p=p*2.03+vec2(17.3,9.1);a*=.5;}return s;}
// Towering clouds above the horizon: billows, denser at the foot.
float cumulus(vec2 q){float b=fbm(q*vec2(3.2,6.4)+vec2(clock*.004,0.)),e=1.-abs(2.*fbm(q*vec2(9.,15.)+vec2(clock*.006,3.))-1.);
    float tower=vnoise(vec2(q.x*2.3+clock*.002,5.));
    return .40*cover*(1.-.5*fogIn)+b+.20*e-.50-.95*smoothstep(.06,.15+.42*tower*tower,q.y)*.55+.10*tower;}
vec3 skyColor(vec3 d){
    float y=max(d.y,0.),a=max(0.,dot(d,keyDir));
    vec3 c=mix(skyHorizon,skyZenith,pow(clamp(y*1.55,0.,1.),.52));
    c+=skyHaze*(.34*pow(a,6.)+.30*pow(a,40.))*(1.-.6*smoothstep(0.,.5,y));
    vec2 q=vec2(atan(d.x,-d.z),asin(clamp(d.y,-1.,1.)));
    // stars, the moon and the sun
    if(stars>.01){vec2 g=q*110.,i=floor(g);float h=hash(i);vec2 o=fract(g)-.5-.3*(vec2(hash(i+3.1),hash(i+7.7))-.5);
        c+=stars*step(.93,h)*smoothstep(.12,.0,length(o))*(.35+.65*hash(i+1.7))*(.75+.25*sin(clock*1.7+h*90.))*vec3(.85,.93,1.)*smoothstep(.02,.22,y);}
    vec2 sq=vec2(atan(keyDir.x,-keyDir.z),asin(keyDir.y));float away=length((q-sq)*vec2(cos(sq.y),1.));
    c+=sunDisc*(smoothstep(.045,.036,away)*5.+.9*exp(-away*9.)+.35*exp(-away*3.2));
    c+=moon*vec3(.80,.90,1.)*(smoothstep(.034,.030,away)*(.75+.25*vnoise(q*60.))+.20*exp(-away*9.));
    // clouds: lit towards the light, cool in their own shade
    float k=cumulus(q);
    if(k>-.06){
        vec2 to=normalize(sq-q+1e-4)*.045;
        float shade=clamp(.5+2.6*(k-cumulus(q+to)),0.,1.),body=smoothstep(-.005,.045,k);
        vec3 lightOn=skyHorizon*.60+keyColor*.085+skyHaze*(.35+.9*pow(a,4.)),inShade=mix(skyZenith,skyHorizon,.52)*.92+skyHaze*.06;
        vec3 cl=mix(inShade,lightOn,shade*shade*(3.-2.*shade));
        cl+=sunDisc*(1.-smoothstep(.0,.09,k))*pow(a,10.)*1.1;       // silver lining
        c=mix(c,cl*mix(1.,.62,moon),body*(1.-.55*exp(-max(y,.0)*16.))*(1.-.35*moon));
    }
    float cirrus=fbm(vec2(q.x*2.2+clock*.0022,q.y*13.+q.x*1.6));
    // A closed sky: slow grey billows, darker at the foot.
    if(cover>.01){float o=fbm(q*vec2(1.6,3.4)+vec2(clock*.006,1.));
        c=mix(c,mix(skyZenith,skyHorizon,.45+.4*o)*(.74+.42*o),smoothstep(.15,1.,cover)*.92);}
    c=mix(c,skyHorizon*1.04,fogIn*(1.-.45*smoothstep(0.,.8,y)));
    c+=flash*vec3(.75,.82,1.)*(.35+.65*fbm(q*3.+7.));
    c=mix(c,skyHorizon*.8+keyColor*.05+skyHaze*(.2+.5*pow(a,3.)),smoothstep(.50,.86,cirrus)*.42*smoothstep(.12,.45,y));
    return c;
}`;
// Rain and snow outside, in three depths, seen as a whole picture.
export const FALL = `
vec3 falling(vec3 c,vec2 s){
    if(rain>.01){float a=0.;for(int ii=0;ii<3;ii++){float i=float(ii);float k=1.+i*.9;vec2 p=s*vec2(58.,5.)*k;p.x+=s.y*(1.5+i);p.y+=clock*(9.+i*4.)*.9;vec2 g=floor(p),u=fract(p);float h=hash(g+i*17.);
        a+=step(.55,h)*smoothstep(.22,.0,abs(u.x-.3-.4*hash(g+3.)))*smoothstep(0.,.35,u.y)*smoothstep(1.,.55,u.y)*(.30-.07*i);}
        c=mix(c,skyHorizon*1.25+.05,clamp(a*rain,0.,.28));}
    if(snow>.01){float a=0.;for(int ii=0;ii<4;ii++){float i=float(ii);float k=9.+i*6.;vec2 p=s*k;p.y+=clock*(.9+.25*i);p.x+=sin(clock*.5+i*2.+s.y*3.)*.5;vec2 g=floor(p),u=fract(p)-.5;vec2 o=.6*(vec2(hash(g+i),hash(g+9.+i))-.5);
        a+=step(.35,hash(g+2.*i))*smoothstep(.11,.02,length(u-o))*(.85-.15*i);}
        c=mix(c,skyHorizon*1.35+.22,clamp(a*snow,0.,.9));}
    return c;
}`;

// One small program for each kind of surface. A single program for all of them took a graphics driver (Direct3D) so long
// to build that the room never appeared: `what` is fixed when the source is written, never a uniform.
export const roomKind = what => ["surface", "display", "cloth", "leaf", "wood", "shiny"].map(k => Number(what[k] ?? 0)).join("");
export function roomFragment(what = {}) {
    const n = k => Number(what[k] ?? 0), defines = ["surface", "display", "cloth", "leaf", "wood", "shiny"].map(k => `#define ${k.toUpperCase()} ${n(k)}`).join("\n");
    return defines + "\n" + ROOM_BODY;
}
const ROOM_BODY = `
#define T0(map,at) textureLod(map,at,0.)
varying vec3 P;varying vec3 N;varying vec2 brushUV;varying vec3 localP;varying vec3 size;varying vec4 baked;
uniform sampler2D brush,nightBrush,terminalMap,terminalOverlay,skyMask,reflection,shadowMap,floorLight;
uniform highp sampler3D volR,volG,volB;uniform vec3 volTurn;uniform mediump sampler3D grains;uniform sampler2D skyCover;
uniform float brushAmount,isBook,glow,time,night,isPaper,edgeInk,emissionRole,terminalVideo,gloss,rough;
uniform vec3 pigment,lampPoint,lampDirection;
uniform vec3 keyDir,keyColor,skyLight,skyZenith,skyHorizon,skyHaze,sunDisc,lampColor,ceilingColor,monitorColor,balance;
uniform float stars,moon,shafts,exposure,clock,mirrored,hasMirror,shadowTexel,hdr,keiOn,cover,rain,snow,fogIn,flash,bodyOn,hasKeiMirror,part; // part: 0 all, 1 without the key light and the sky, 2 only the key light, 3 where the sky shows, 4 only the sky
uniform mat4 shadowMatrix,keiMatrix;uniform highp sampler2D keiMap;uniform sampler2D keiMirror;uniform vec2 viewSize;uniform vec3 keiAt;uniform vec4 family;uniform vec4 body[15];
float box(vec2 p, vec2 c, vec2 s){vec2 d=abs(p-c)-s;float edge=max(d.x,d.y);return 1.-smoothstep(-.002,max(.004,.65*fwidth(edge)),edge);}
float regionMask(vec2 p,vec2 lo,vec2 hi){vec2 d=min(p-lo,hi-p);float e=min(d.x,d.y);return smoothstep(0.,max(1.,fwidth(e)),e);}
vec3 videoLinear(vec2 uv){vec3 c=T0(terminalOverlay,uv).rgb;return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(vec3(.04045),c));}
const vec3 LO=vec3(-3.9,.06,-8.42),HI=vec3(4.66,3.18,1.48),DIM=vec3(56.,22.,66.);
// Irradiance / pi of everything that arrives indirectly.
vec3 gi(vec3 p,vec3 n){
    vec3 t=clamp((p-LO)/(HI-LO),0.,1.)*(DIM-1.)/DIM+.5/DIM;
    vec4 r=T0(volR,t),g=T0(volG,t),b=T0(volB,t);
    return max(vec3(0.),vec3(r.x,g.x,b.x)+vec3(dot(r.yzw,n),dot(g.yzw,n),dot(b.yzw,n)))*volTurn;
}
float shadowTap(vec2 uv,float z){return step(z,dot(T0(shadowMap,uv),vec4(1.,1./255.,1./65025.,1./16581375.)));}
float depthTap(vec2 uv){return dot(T0(shadowMap,uv),vec4(1.,1./255.,1./65025.,1./16581375.));}
// The sun is half a degree wide: a shadow is sharp where it begins and soft far from what throws it.
float shadowAt(vec3 p,vec3 n){
    vec4 q=shadowMatrix*vec4(p+n*.014,1.);vec3 s=q.xyz*.5+.5;
    if(s.x<0.||s.y<0.||s.x>1.||s.y>1.||s.z>1.)return 0.;
    float z=s.z-.00045,gap=0.,hit=0.;
    float turn=.4;
    for(int ii=0;ii<12;ii++){float i=float(ii);float a=i*2.39996+turn,k=.0040*sqrt((i+.5)/12.);float d=depthTap(s.xy+vec2(cos(a),sin(a))*k);if(d<z){gap+=z-d;hit+=1.;}}
    if(hit<.5)return 1.;
    float o=clamp(gap/hit*.017,shadowTexel*1.1,.0052),r=0.;
    for(int ii=0;ii<40;ii++){float i=float(ii);float a=i*2.39996+turn,k=o*sqrt((i+.5)/40.);r+=shadowTap(s.xy+vec2(cos(a),sin(a))*k,z-k*.12);}
    return r/40.;
}
float keiShadow(vec3 p,vec3 n){
    if(keiOn<.5)return 1.;
    vec3 s=(keiMatrix*vec4(p+n*.012,1.)).xyz*.5+.5;
    if(s.x<.01||s.y<.01||s.x>.99||s.y>.99||s.z>1.)return 1.;
    float gap=0.,hit=0.;
    for(int ii=0;ii<4;ii++){float i=float(ii);float a=i*1.5708+.6;float d=T0(keiMap,s.xy+vec2(cos(a),sin(a))*.006).r;if(d<s.z-.001){gap+=s.z-d;hit+=1.;}}
    float o=mix(.0013,.0085,clamp(hit>0.?gap/hit*7.:0.,0.,1.)),r=0.;
    for(int ii=0;ii<12;ii++){float i=float(ii);float a=i*2.39996+.3,k=sqrt((i+.5)/12.);r+=step(s.z-.0012,T0(keiMap,s.xy+vec2(cos(a),sin(a))*o*k).r);}
    return r/12.;
}
// Her body keeps ambient light from the things beside her: spheres along the limbs.
float bodyShade(vec3 p,vec3 n){
    if(bodyOn<.5)return 1.;
    vec3 c=body[0].xyz-p;if(dot(c,c)>2.4)return 1.;
    float o=1.;
    for(int i=0;i<15;i++){vec3 d=body[i].xyz-p;float r=body[i].w,l2=dot(d,d),l=sqrt(l2),nd=dot(n,d)/max(l,1e-3);
        float h=clamp(r*r/max(l2,r*r),0.,1.);o*=1.-clamp(nd*.85+.15,0.,1.)*h*.80;}
    return o;
}
// Is this point in a beam? Soft edges: this is the air, not a surface.
float through(vec3 p){
    float east=0.,north=0.,f=.10;
    if(keyDir.x>.02){vec3 h=p+keyDir*((4.72-p.x)/keyDir.x);float b=abs(fract((h.z+8.5)/1.7)-.5)*1.7;
        east=smoothstep(.80-f,.80+f,h.y)*(1.-smoothstep(2.88-f,2.88+f,h.y))*step(-8.5,h.z)*(1.-smoothstep(1.4,1.6,h.z))*(1.-.75*smoothstep(.70,.85,b));}
    if(keyDir.z<-.02){vec3 h=p+keyDir*((-8.49-p.z)/keyDir.z);float b=abs(fract((h.x+3.94)/1.25)-.5)*1.25;
        north=smoothstep(.73-f,.73+f,h.y)*(1.-smoothstep(2.66-f,2.66+f,h.y))*step(-3.95,h.x)*step(h.x,4.75)*(1.-.75*smoothstep(.50,.62,b));}
    return max(east,north);
}
#if SURFACE==4
${SKY}
${FALL}
#else
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vnoise(vec2 p){return T0(grains,vec3((floor(p)+(3.-2.*fract(p))*fract(p)*fract(p)+.5)/64.,.5/64.)).r;}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*vnoise(p);p=p*2.03+vec2(17.3,9.1);a*=.5;}return s;}
#endif
// Value noise from a small repeating volume (one fetch; the curve between cells is applied to the place).
float noise3(vec3 p){vec3 i=floor(p),f=p-i;f=f*f*(3.-2.*f);return T0(grains,(i+f+.5)/64.).r;}
// Slope of a height field in world space, for relief without a texture.
vec3 relief(vec3 n,vec3 p,float freq,float depth){vec3 q=p*freq;float h=noise3(q);vec3 g=vec3(noise3(q+vec3(.35,0.,0.)),noise3(q+vec3(0.,.35,0.)),noise3(q+vec3(0.,0.,.35)))-h;g-=n*dot(g,n);return g*depth;}
float ggx(vec3 n,vec3 v,vec3 l,float r){vec3 vl=v+l;vec3 h=vl/max(1e-5,length(vl));float a=r*r,d=max(0.,dot(n,h)),k=d*d*(a*a-1.)+1.;float nl=max(0.,dot(n,l)),g=.25/(max(.05,dot(l,h)*dot(l,h))*(r+.5));return min(2.2,a*a/(3.1416*k*k))*g*nl;}
// What a polished surface sees in direction r: the windows, else the light of the room.
vec3 seen(vec3 p,vec3 r,float soft){
    vec3 c=gi(p+r*.6,r);float w=0.,f=.03+soft*.6;vec3 h;
    if(r.z<-.02){h=p+r*((-8.49-p.z)/r.z);if(p.z>-8.4)w=smoothstep(.73-f,.73+f,h.y)*(1.-smoothstep(2.66-f,2.66+f,h.y))*step(-3.95,h.x)*step(h.x,4.75)*(1.-(1.-soft)*.8*smoothstep(.56,.60,abs(fract((h.x+3.94)/1.25)-.5)*1.25));}
    if(r.x>.02){h=p+r*((4.72-p.x)/r.x);w=max(w,smoothstep(.80-f,.80+f,h.y)*(1.-smoothstep(2.88-f,2.88+f,h.y))*step(-8.5,h.z)*(1.-smoothstep(1.4,1.6,h.z))*(1.-(1.-soft)*.8*smoothstep(.79,.83,abs(fract((h.z+8.5)/1.7)-.5)*1.7)));}
    vec3 out1=mix(skyHorizon,skyZenith,clamp(r.y*1.2+.10,0.,.7))*.8+skyHaze*.2*pow(max(0.,dot(r,keyDir)),5.);
    return mix(c,out1,w*(1.-.45*soft));
}
${TONECURVE}
// Neutral paint: the colours were mixed for a blue picture. Accents keep their hue. (light-tools/geo.py bakes with the same.)
vec3 pigmentOf(vec3 c){float l=dot(c,vec3(.2126,.7152,.0722)),hi=max(c.r,max(c.g,c.b)),s=(hi-min(c.r,min(c.g,c.b)))/max(1e-4,hi);
    return clamp((l+(c-l)*(.30+.60*smoothstep(.15,.60,s)))*vec3(1.035,1.,.95),0.,.86);}
void main(){
#if SURFACE==4
  if(part>3.5){if(T0(skyCover,gl_FragCoord.xy/viewSize).r<.003)discard;}
  else if(part>.5){gl_FragColor=vec4(part>2.5?1.:0.);return;}
#else
  if(part>2.5){gl_FragColor=vec4(0.,0.,0.,1.);return;}
#endif
  if(mirrored>1.5&&P.z<-8.25)discard;   // the window wall is behind this mirror
  vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
  vec3 eye=cameraPosition-P;float dist=length(eye);vec3 v=eye/dist;
#if SURFACE==4
     // Outside: painted towers under the light of the hour, behind them a living sky.
     vec2 skyUV=vec2(brushUV.x,max(.44,brushUV.y));
     vec3 day=texture2D(brush,skyUV).rgb,dark=texture2D(nightBrush,skyUV).rgb;
     float open=brushUV.y>1.?1.:texture2D(skyMask,vec2(fract(skyUV.x),min(skyUV.y,.998))).r;
     vec3 d=normalize(P-vec3(0.,1.1,-3.));
     vec3 sky=skyColor(d);
     vec3 ring=max(vec3(0.),dark-textureLod(nightBrush,skyUV,5.).rgb*1.25);
     sky+=ring*step(brushUV.y,1.)*vec3(.5,1.2,1.5)*(.55+.6*night);
     float l=dot(day,vec3(.2126,.7152,.0722));
     vec3 neutral=mix(vec3(l),day,.62);
     vec3 sunOn=keyColor*(.055+.12*smoothstep(.25,.8,l));
     vec3 city=neutral*(skyLight*.19+sunOn+flash*.5)+dark*mix(0.,1.25,night);
     float haze=(1.-night*.7)*(.22+.34*(1.-smoothstep(.46,.72,skyUV.y)));haze=mix(haze,.93,fogIn);haze=clamp(haze+(1.-haze)*(.18*cover+.22*rain+.25*snow),0.,.96);
     city=mix(city,skyHorizon*.82+skyHaze*.20*pow(max(0.,dot(d,keyDir)),3.),haze);
     vec3 outside=mix(city,sky,open);
     if(hdr<.5||mirrored>.5||part<.5)outside=falling(outside,gl_FragCoord.xy/viewSize.y);
     outside=max(vec3(0.),outside);
     gl_FragColor=hdr>.5?vec4(min((untone(min(outside,vec3(.93)))+max(vec3(0.),outside-.93)*1.6)/balance,vec3(48.)),0.):vec4(clamp(outside,0.,1.),1.);
     #include <colorspace_fragment>
#else
  vec3 face3=abs(n);
  bool up=face3.y>max(face3.x,face3.z),side=face3.x>face3.z;
  vec2 face=up?localP.xz:(side?localP.zy:localP.xy),span=up?size.xz:(side?size.zy:size.xy);
  vec2 rim2=min(face,1.-face)*span;                    // metres to the two nearer edges
  float edgeM=min(rim2.x,rim2.y);
  vec3 base=pigmentOf(mix(pigment,texture2D(brush,brushUV).rgb,brushAmount));
  float r0=rough,spec=gloss,fine=1.-smoothstep(2.2,6.5,dist);
  vec4 rel=baked;
#if SURFACE==1
     // Porcelain tiles: each its own shade, tilt and polish.
     vec2 tile=(P.xz-vec2(-4.,-8.7))/.8,id=floor(tile);
     float h=hash(id+3.7),vein=fbm(P.xz*1.9+id*7.3);
     vec3 ceramic=vec3(.715,.700,.672)*(.955+.075*h)*mix(vec3(1.),vec3(1.012,1.,.982),hash(id+9.1));
     ceramic*=.965+.07*vein;
     ceramic*=1.-.05*smoothstep(.62,.64,noise3(vec3(P.xz*150.,h)))*fine;
     vec2 p=abs(fract(tile)-.5)*.8;
     float edge=min(.397-max(p.x,p.y),(.730-p.x-p.y)*.707107),width=max(.0012,fwidth(edge)*.75);
     float seam=1.-smoothstep(.0028-width*.7,.0028+width*.7,edge),bevel=1.-smoothstep(.004,.013,edge);
     base=mix(ceramic,vec3(.34,.33,.32),seam*.8);
     n=normalize(n+vec3(hash(id+1.3)-.5,0.,hash(id+5.9)-.5)*.007);
     vec2 slope=(fract(tile)-.5);n=normalize(n+vec3(sign(slope.x)*step(abs(slope.y),abs(slope.x)),0.,sign(slope.y)*step(abs(slope.x),abs(slope.y)))*bevel*.10*fine);
     n=normalize(n+relief(n,P,5.,.010));
     r0=.30+.10*vein+.4*seam;
     rel.rgb=texture2D(floorLight,vec2((P.x+4.)/8.8,(P.z+8.7)/10.4)).rgb*2.;rel.a=rel.r;
#elif SURFACE==2
     // Painted plaster: hardly any relief, never quite even.
     base*=.975+.05*fbm(vec2(P.x+P.z,P.y)*.8);
     n=normalize(n+relief(n,P,70.,.05)*fine);r0=.82;
#endif
  float seamLine=0.;
#if CLOTH
     // Boucle: threads in clumps, worn smoother on top, sewn together near the edges.
     float big=noise3(P*26.),fuzz=noise3(P*210.),far=smoothstep(.0,.004,fwidth(P.x)+fwidth(P.y)+fwidth(P.z));
     n=normalize(n+relief(n,P,210.,.55)*fine+relief(n,P,95.,.30)*(1.-.5*far)+relief(n,P,9.,.10));
     base*=(.93+.14*mix(fuzz,.5,far))*(.965+.07*big);
     float wide=step(.14,min(span.x,span.y)),d=abs(edgeM-.016);
     seamLine=wide*(1.-smoothstep(.0012,.0012+max(.0016,fwidth(edgeM)),d));
     float along=rim2.x<rim2.y?face.y*span.y:face.x*span.x;
     base*=1.-.34*seamLine;
     base=mix(base,base*1.18,seamLine*step(.45,fract(along*85.))*fine);
     base*=1.-.16*wide*(1.-smoothstep(.0,.012,edgeM));
     r0=.92;
#endif
#if WOOD
     // Oak: growth rings cut lengthwise, pores, and no two places alike.
     vec3 q=size.x>=max(size.y,size.z)?P.xzy:(size.z>=size.y?P.zxy:P.yxz);
     float warp=fbm(vec2(q.x*.8,q.y*3.+q.z*3.)),ring=fract((q.y*8.5+q.z*5.+warp*1.9+.35*fbm(vec2(q.x*3.,q.y*26.))));
     float grain=smoothstep(0.,.75,ring)*(1.-smoothstep(.82,1.,ring));
     float pore=smoothstep(.66,.9,noise3(vec3(q.x*16.,q.y*420.,q.z*420.)))*fine,ray=noise3(vec3(q.x*5.,q.y*70.,q.z*70.));
     vec3 oak=mix(vec3(.60,.445,.285),vec3(.43,.295,.170),grain*.55+.18*ray);
     base=mix(oak,base*vec3(1.1,.92,.72),.18)*(.92+.16*warp);
     base*=1.-.22*pore;r0=.40+.14*grain+.12*pore;spec=.26;
     n=normalize(n+relief(n,vec3(q.x*.06,q.y,q.z),260.,.05)*fine);
#endif
  if(isBook>.5&&face3.z>.55){
     float label=smoothstep(.13,.20,face.x)*smoothstep(.14,.21,1.-face.x)*smoothstep(.50,.53,face.y)*smoothstep(.29,.32,1.-face.y);
     float band=smoothstep(.003,.012,.022-abs(face.y-.20));
     base=mix(base,vec3(.74,.73,.70),label*.74+band*.30);
  }
  if(isPaper>.5&&abs(n.y)<.6)base*=1.-.045*(.5+.5*sin(P.y*1800.))*(1.-smoothstep(.6,1.8,fwidth(P.y)*900.));
  float thin=0.;
#if LEAF
     if(brushUV.x>-1.){
        float id=floor(brushUV.x),u=fract(brushUV.x),a=abs(brushUV.y-.5)*2.,h=hash(vec2(id,3.));
        float rib=1.-smoothstep(.02,.07,a),vein=(1.-smoothstep(.05,.22,abs(fract(u*11.-a*2.2)-.5)*2.))*smoothstep(.05,.2,a)*(1.-smoothstep(.8,1.,a))*smoothstep(.02,.1,u);
        vec3 green=mix(vec3(.085,.185,.060),vec3(.150,.260,.075),h)*(.85+.3*hash(vec2(id,8.)));
        green=mix(green,vec3(.30,.33,.10),smoothstep(.80,1.,u)*.35*step(.5,hash(vec2(id,1.))));
        base=green*(.9+.2*noise3(vec3(u*9.,a*4.,id)));
        base=mix(base,base*1.5+vec3(.02,.03,.0),rib*.6+vein*.28);
        n=normalize(n+relief(n,P,160.,.10)*fine);
        thin=1.-.55*rib-.2*vein;r0=.34+.14*vein;
     }else{base=mix(vec3(.16,.22,.09),vec3(.20,.17,.10),smoothstep(.9,.45,P.y));r0=.6;}
#endif
  // Powder coat and moulded plastic: a fine orange peel that breaks the highlight.
#if !CLOTH&&!WOOD&&!LEAF&&SURFACE==0
  n=normalize(n+relief(n,P,r0>.45?240.:120.,.045)*fine);
#endif
  vec3 gn=normalize(N)*(gl_FrontFacing?1.:-1.);
  float shade=dot(rel,family)*bodyShade(P,gn);
  vec3 ambient=gi(P+gn*.09,n)*shade;
#if LEAF
  ambient=mix(ambient,(ambient+gi(P-gn*.1,-n)*vec3(.75,1.,.35))*.62,thin);
#endif
  // Key light.
  float nl=dot(n,keyDir),sh=0.;
  if(max(keyColor.r,keyColor.b)>.004&&(nl>-.2||LEAF==1))sh=shadowAt(P,gn)*keiShadow(P,gn);
  float lit=CLOTH==1?clamp((nl+.18)/1.18,0.,1.)*clamp((nl+.18)/1.18,0.,1.)*1.05:max(0.,nl);
  vec3 direct=keyColor*lit*sh*.318;
  direct+=thin*keyColor*vec3(.75,1.,.30)*max(0.,-nl)*sh*.20;
  vec3 lamp=lampPoint-P;float ld=dot(lamp,lamp);
  float cone=smoothstep(.50,.90,dot(normalize(-lamp),lampDirection)),desk=smoothstep(.64,.70,P.y);
  vec3 lampE=lampColor*(.030/(ld+.03))*cone*desk;
  direct+=lampE*max(0.,dot(n,normalize(lamp)))*bodyShade(P,gn);
  if(part>.5&&part<1.5){direct-=keyColor*lit*sh*.318+thin*keyColor*vec3(.75,1.,.30)*max(0.,-nl)*sh*.20;sh=0.;}
  vec3 rgb=base*(ambient+direct);
  float ndv=clamp(dot(n,v),0.,1.),fres=pow(1.-ndv,5.);
#if CLOTH
  rgb+=base*gi(P+gn*.12,normalize(n+v))*shade*pow(1.-ndv,3.)*.55;   // fibres standing off the surface
#endif
#if (SHINY||WOOD)&&SURFACE!=1
  {
     vec3 r=reflect(-v,n);
     float f=.04+.96*fres*(1.-r0)*(1.-.5*r0),k=spec*2.2;
     rgb+=seen(P,r,r0)*f*k*min(1.,shade);
     rgb+=keyColor*sh*ggx(n,v,keyDir,max(.16,r0))*.04*k;
     rgb+=lampE*ggx(n,v,normalize(lamp),max(.25,r0))*.05*k;
  }
#endif
#if SURFACE==1
  {
     vec3 r=reflect(-v,n);
     float f=(.032+.36*pow(1.-clamp(dot(normalize(gn),v),0.,1.),5.))*(1.-.7*smoothstep(.35,.9,r0));
     vec3 env=seen(P,r,.45);
     if(hasMirror>.5&&mirrored<.5){
        vec2 uv=gl_FragCoord.xy/viewSize;uv.y=1.-uv.y;
        uv+=vec2(n.x,-n.z)*.55;
        // Polished, not a mirror: what is further off is more blurred.
        float lod=1.6+1.9*r0+1.2*ndv;vec2 o=vec2(.0030,.0062)*(.5+r0*2.);
        env=textureLod(reflection,uv,lod).rgb*.28;
        for(int ii=0;ii<6;ii++){float i=float(ii);float a=i*2.39996,k=sqrt((i+.5)/6.);env+=textureLod(reflection,uv+vec2(cos(a),sin(a))*o*k*1.6,lod+.5).rgb*.12;}
        if(hasKeiMirror>.5){vec4 m=textureLod(keiMirror,uv,1.2+r0)*.4+textureLod(keiMirror,uv+o*vec2(.5,1.),1.6+r0)*.3+textureLod(keiMirror,uv-o*vec2(.5,1.),1.6+r0)*.3;env=env*(1.-m.a)+m.rgb;}
        else{
           vec2 rd=r.xz,to=keiAt.xy-P.xz;float t=dot(to,rd)/max(1e-4,dot(rd,rd));
           float dk=length(to-rd*t),hk=r.y*t,w=.15+.10*smoothstep(0.,1.2,hk);
           float who=keiAt.z*step(0.,t)*(1.-smoothstep(w-.06,w+.10,dk))*(1.-smoothstep(1.40,1.66,hk));
           env=mix(env,gi(vec3(keiAt.x,max(.1,hk),keiAt.y),vec3(-rd.x,0.,-rd.y))*mix(vec3(.08,.08,.10),vec3(.55,.53,.58),smoothstep(.3,.9,hk)),who*.85);
        }
        env=min(env,vec3(1.6));float el=dot(env,vec3(.2126,.7152,.0722));env=mix(vec3(el),env,.5);
     }
     rgb+=env*f*min(1.,.35+.65*shade);
     rgb+=keyColor*sh*ggx(n,v,keyDir,max(.24,r0))*.05;
  }
#endif
#if SURFACE==5
  {
     vec3 e=emissionRole==1.?ceilingColor*6.+.10*ambient:emissionRole==2.?lampColor*.6+.25*ambient:base*.5;
     rgb=base*e+base*ambient*.5;
  }
#endif
#if DISPLAY==1||DISPLAY==2
  {
    vec2 p=localP.xy;
    vec3 screen=texture2D(terminalMap,clamp(p,vec2(.006),vec2(.994))).rgb;
    if(terminalVideo>.5){
        vec2 q=vec2(p.x,1.-p.y)*vec2(2048.,1152.);
        if(DISPLAY==1){
            float note=regionMask(q,vec2(1498.,776.),vec2(1962.,968.));
            float pointer=regionMask(q,vec2(1054.,610.),vec2(1184.,678.));
            if(note>0.){vec2 a=clamp(q-vec2(1498.,776.),vec2(.5),vec2(463.5,191.5));screen=mix(screen,videoLinear(vec2(a.x/594.,1.-a.y/192.)),note);}
            if(pointer>0.){vec2 a=clamp(q-vec2(1054.,610.),vec2(.5),vec2(129.5,67.5));screen=mix(screen,videoLinear(vec2((a.x+464.)/594.,1.-a.y/192.)),pointer);}
        }else{
            float plot=regionMask(q,vec2(96.,354.),vec2(1324.,728.));
            if(plot>0.){vec2 a=clamp(q-vec2(96.,354.),vec2(.5),vec2(1227.5,373.5));screen=mix(screen,videoLinear(vec2(a.x/1228.,1.-a.y/374.)),plot);}
        }
    }
    float cursor=box(p,vec2(.245,.54),vec2(.001,.009))*step(.5,sin(time*3.));
    screen+=cursor*vec3(.14,.42,.52)*step(.5,glow)*(1.-terminalVideo);
    float sweep=exp(-pow((p.y-fract(time*.045))/.018,2.))*.012*step(.5,glow)*(1.-terminalVideo);
    float on=face3.z>.5?box(p,vec2(.5),vec2(.484,.472)):0.;
    rgb=mix(rgb,untone(min(screen*(.80-.22*night)+sweep,vec3(.90)))/balance+(rgb-base*(ambient+direct))*.35,on);
  }
#endif
  vec2 edgeDist=min(face,1.-face)/max(fwidth(face),vec2(.001));
  float line=1.-smoothstep(.22,1.18,min(edgeDist.x,edgeDist.y));
#if SURFACE==0&&!CLOTH
  rgb=mix(rgb,rgb*vec3(.72,.74,.78),edgeInk*line*.6);
#endif
  if(glow>.01)rgb+=vec3(.06,.36,.48)*(.03+.26*pow(max(0.,1.-abs(dot(n,v))),2.2))*glow/max(1.,exposure)*(DISPLAY==1||DISPLAY==2?.12:1.);
  if(shafts>.01&&mirrored<.5&&hdr<.5){
     vec3 step8=(P-cameraPosition)/9.;float b=0.;
     for(int i=1;i<9;i++)b+=through(cameraPosition+step8*float(i));
     float g=.30+.9*pow(max(0.,dot(-v,keyDir)),3.);
     rgb+=keyColor*(b/8.)*shafts*g*.020*min(1.,dist/6.);
  }
  rgb+=base*gi(P+n*.1,vec3(.4,.2,-.9))*flash*2.5;
  if(part>1.5){
     rgb=base*(keyColor*lit*.318+thin*keyColor*vec3(.75,1.,.30)*max(0.,-nl)*.20)*sh;
#if (SHINY||WOOD)&&SURFACE!=1
     rgb+=keyColor*sh*ggx(n,v,keyDir,max(.16,r0))*.04*spec*2.2;
#endif
#if SURFACE==1
     rgb+=keyColor*sh*ggx(n,v,keyDir,max(.24,r0))*.05;
#endif
#if SURFACE==5||DISPLAY==1||DISPLAY==2
     rgb*=0.;
#endif
  }
  gl_FragColor=hdr>.5?vec4(clamp(rgb,vec3(0.),vec3(48.)),0.):vec4(tone(rgb*balance),1.);
  #include <colorspace_fragment>
#endif
}`;

// Finish of each paint: polish, cloth fibres, leaves the sun shines through.
export const FINISH = {
    metal: { gloss: .34, rough: .38 }, ceramic: { gloss: .36, rough: .16 }, laminate: { gloss: .16, rough: .42 }, key: { gloss: .2, rough: .5 }, matte: { gloss: .05, rough: .7 }, display: { gloss: .30, rough: .12 },
    fabric: { cloth: 1, rough: .9 }, foliage: { leaf: 1, gloss: .14, rough: .4 }, wall: { gloss: .03, rough: .82 }, floor: { gloss: .5, rough: .2 }, paper: { rough: .9 }, binder: { gloss: .12, rough: .45 },
};

// Window panes: the room mirrored in them once it is dark outside, the sky at a grazing angle, rain drops.
export const GLASS_VERTEX = `varying vec3 P;varying vec3 N;void main(){P=(modelMatrix*vec4(position,1.)).xyz;N=normalize(mat3(modelMatrix)*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
export const GLASS_FRAGMENT = `
varying vec3 P;varying vec3 N;uniform vec3 pigment,skyHorizon,skyZenith,keyDir,keyColor;uniform float part,on,hasPane,rain,clock,night,mirrored,hdr,exposure,flash;uniform sampler2D pane;uniform vec2 viewSize;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
void main(){
    if(on<.5){gl_FragColor=vec4(pigment,.045);
        #include <colorspace_fragment>
        return;}
    vec3 n=normalize(N),v=normalize(cameraPosition-P);n*=sign(dot(n,v)+1e-5);
    float f=.04+.80*pow(1.-clamp(dot(n,v),0.,1.),5.);
    vec3 c=mix(skyHorizon,skyZenith,.4)*.35;
    if(hasPane>.5&&mirrored<.5&&P.z<-8.3&&abs(n.z)>.5){vec2 uv=gl_FragCoord.xy/viewSize;uv.x=1.-uv.x;c=texture2D(pane,uv).rgb;f=max(f,.055);}
    float a=f;
    if(rain>.01&&(P.z<-8.3||P.x>4.7)){
        vec2 s=abs(n.z)>.5?P.xy:P.zy;float d=0.,hi=0.;
        for(int ii=0;ii<2;ii++){float i=float(ii);vec2 q=s*(26.+22.*i);vec2 g=floor(q),u=fract(q)-.5,o=.5*(vec2(hash(g),hash(g+5.))-.5);float h=hash(g+11.+floor(clock*.12+h0(g)));float r=.10+.20*hash(g+2.);
            float m=step(.74,h)*smoothstep(r,r*.6,length(u-o));d=max(d,m);hi=max(hi,m*smoothstep(.1,-.2,(u-o).y/r+.1));}
        // a few run down
        vec2 q=vec2(s.x*7.,s.y*1.3);float col=floor(q.x),sp=.25+.5*hash(vec2(col,3.));float y=fract(q.y+clock*sp*.35+hash(vec2(col,9.)));
        float w=abs(fract(q.x)-.5-.25*sin(s.y*9.+col));float run=step(.55,hash(vec2(col,1.)))*smoothstep(.05,.01,w)*smoothstep(0.,.05,y)*smoothstep(.5,.06,y);
        d=max(d,run*.8);hi=max(hi,run*smoothstep(.12,.03,y));
        c=mix(c,mix(skyZenith*.6,skyHorizon*1.5+.04,hi),d*rain);a=max(a,d*rain*.42);
    }
    c+=flash*.3;
    if(part>2.5){gl_FragColor=vec4(0.,0.,0.,a);return;}
    gl_FragColor=vec4(hdr>.5?c:clamp(c,0.,1.),a);
    #include <colorspace_fragment>
}`.replace("hash(g+11.+floor(clock*.12+h0(g)))", "hash(g+11.)");
