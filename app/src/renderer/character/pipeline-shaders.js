import { FALL, TONECURVE } from "./room-shader.js";
// Image passes behind the room: ambient occlusion, light in the air, bloom, depth of field, tone curve.
// GLSL only. Colours are linear and unbounded until GRADE.
// Pictures without smaller copies are read without slopes: allowed anywhere, and quick for a driver to build.
const FETCH = "#define T0(map,at) textureLod(map,at,0.)\n";
export const VERTEX = `varying vec2 uv0;void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}`;

const DEPTH = `
uniform highp sampler2D depthMap;uniform vec4 lens;uniform vec2 range; // lens: tan x, tan y, 1/width, 1/height of this target; range: near, far
float viewZ(vec2 uv){float d=T0(depthMap,uv).r;return range.x*range.y/(range.y-d*(range.y-range.x));}
vec3 viewAt(vec2 uv){float z=viewZ(uv);return vec3((uv*2.-1.)*lens.xy*z,-z);}
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
`;

// Ground-truth style ambient occlusion (r) and a short screen-space shadow towards the key light (g).
export const OCCLUSION = FETCH + `
varying vec2 uv0;uniform vec3 keyView;uniform float slices,steps,radius,contactOn;
${DEPTH}
const float PI=3.14159265;
void main(){
    float depth=T0(depthMap,uv0).r;
    if(depth>=1.){gl_FragColor=vec4(1.);return;}
    vec3 p=viewAt(uv0),v=normalize(-p);
    vec2 e=lens.zw;
    vec3 l=viewAt(uv0-vec2(e.x,0.)),r=viewAt(uv0+vec2(e.x,0.)),b=viewAt(uv0-vec2(0.,e.y)),t=viewAt(uv0+vec2(0.,e.y));
    vec3 dx=abs(l.z-p.z)<abs(r.z-p.z)?p-l:r-p,dy=abs(b.z-p.z)<abs(t.z-p.z)?p-b:t-p;
    vec3 cr=cross(dx,dy);float cl=length(cr);if(cl<1e-7){gl_FragColor=vec4(1.);return;}vec3 n=cr/cl;
    // A 4x4 pattern: the blur after this pass is exactly as wide, so nothing of it remains.
    vec2 cell=mod(floor(gl_FragCoord.xy),4.);
    float noise=(mod(cell.x*4.+mod(cell.x+cell.y,2.)*2.+cell.y*6.,16.)+.5)/16.,jitter=(mod(cell.y*4.+cell.x*5.,16.)+.5)/16.;
    float px=min(radius/(-p.z*lens.y)*.5,.22),vis=0.;
    for(float s=0.;s<slices;s++){
        float a=(s+noise)*PI/slices;
        vec2 d=vec2(cos(a),sin(a));
        vec3 sd=vec3(d,0.),axis=normalize(cross(sd,v)),pn=n-axis*dot(n,axis);
        float len=max(1e-4,length(pn));
        vec3 ortho=sd-dot(sd,v)*v;
        float g=sign(dot(ortho,pn))*acos(clamp(dot(pn,v)/len,-1.,1.));
        float h0=-1.,h1=-1.;
        for(float i=0.;i<steps;i++){
            float q=(i+.35+.65*jitter)/steps;q*=q;
            vec2 o=d*px*q*vec2(lens.y/lens.x,1.);
            vec3 f=viewAt(uv0+o)-p,k=viewAt(uv0-o)-p;
            float lf=length(f),lk=length(k);
            h0=max(h0,mix(-1.,dot(f,v)/max(lf,1e-4),1.-smoothstep(radius*.45,radius,lf)));
            h1=max(h1,mix(-1.,dot(k,v)/max(lk,1e-4),1.-smoothstep(radius*.45,radius,lk)));
        }
        float a0=g+clamp(acos(clamp(h0,-1.,1.))-g,-PI*.5,PI*.5),a1=g+clamp(-acos(clamp(h1,-1.,1.))-g,-PI*.5,PI*.5);
        float arc=(cos(g)+2.*a0*sin(g)-cos(2.*a0-g))*.25+(cos(g)+2.*a1*sin(g)-cos(2.*a1-g))*.25;
        vis+=len*arc;
    }
    float contact=1.;
    if(contactOn>.5&&dot(n,keyView)>.02){
        vec3 q=p+n*.006;
        for(int ii=0;ii<9;ii++){float i=float(ii);
            vec3 c=q+keyView*.20*(i+.4+.6*jitter)/9.;
            vec2 uv=c.xy/(-c.z*lens.xy)*.5+.5;
            float gap=-c.z-viewZ(uv);
            if(gap>.008&&gap<.07){contact=min(contact,.25+.75*i/9.);break;}
        }
    }
    gl_FragColor=vec4(clamp(vis/slices*1.10-.02,0.,1.),contact,0.,1.);
}`;

// Depth-aware blur of a half-size picture.
export const SMOOTH = FETCH + `
varying vec2 uv0;uniform sampler2D source;uniform vec2 direction;uniform float sharp;
${DEPTH}
void main(){
    float z=viewZ(uv0),w=1.;vec4 c=T0(source,uv0);
    // The slope of the surface is not an edge.
    float slope=(viewZ(uv0+direction)-viewZ(uv0-direction))*.5;
    for(float i=1.;i<5.;i++){
        for(float s=-1.;s<2.;s+=2.){
            vec2 uv=uv0+direction*i*s;float k=exp(-i*i*.07)*exp(-abs(viewZ(uv)-z-clamp(slope*i*s,-.2,.2))*sharp/z);
            c+=T0(source,uv)*k;w+=k;
        }
    }
    gl_FragColor=c/w;
}`;

// Light scattered by the air between the eye and the picture.
export const AIR = FETCH + `
varying vec2 uv0;uniform mat4 cameraWorld,shadowMatrix,keiMatrix;uniform highp sampler2D shadowMap,keiMap;
uniform vec3 keyDir,keyColor,lampPoint,lampColor,ambientAir;uniform float steps,density,keiOn,hasShadow;
${DEPTH}
float lit(vec3 p){
    vec3 s=(shadowMatrix*vec4(p,1.)).xyz*.5+.5;
    if(s.x<0.||s.y<0.||s.x>1.||s.y>1.||s.z>1.)return 0.;
    float l=step(s.z-.001,dot(T0(shadowMap,s.xy),vec4(1.,1./255.,1./65025.,1./16581375.)));
    if(keiOn>.5&&l>0.){vec3 k=(keiMatrix*vec4(p,1.)).xyz*.5+.5;if(k.x>0.&&k.y>0.&&k.x<1.&&k.y<1.&&k.z<1.)l*=step(k.z-.002,T0(keiMap,k.xy).r);}
    return l;
}
void main(){
    vec3 view=viewAt(uv0);float end=min(length(view),16.);
    vec3 eye=cameraWorld[3].xyz,dir=normalize(mat3(cameraWorld)*view);
    float jitter=ign(gl_FragCoord.xy),sum=0.;
    if(hasShadow>.5&&max(keyColor.r,keyColor.b)>.01)for(float i=0.;i<steps;i++)sum+=lit(eye+dir*end*(i+jitter)/steps);
    float c=dot(dir,keyDir),g=.62,phase=(1.-g*g)/pow(1.+g*g-2.*g*c,1.5)*.0796;
    vec3 air=keyColor*(sum/steps)*end*density*phase;
    // The lamp: the integral of 1/d2 along the ray has a closed form.
    vec3 o=lampPoint-eye;float b=dot(o,dir),h=sqrt(max(1e-4,dot(o,o)-b*b));
    air+=lampColor*density*.024*(atan((end-b)/h)+atan(b/h))/max(h,.09);
    air+=ambientAir*end*density;
    gl_FragColor=vec4(air,1.-exp(-end*density*.16));
}`;

// Bloom without a threshold: every picture is spread a little, as by a lens. Soft box pyramid.
export const SHRINK = FETCH + `
varying vec2 uv0;uniform sampler2D source;uniform vec2 texel;uniform float calm;
vec3 at(vec2 o){vec3 c=clamp(T0(source,uv0+o*texel).rgb,vec3(0.),vec3(64.));return c/(1.+calm*max(c.r,max(c.g,c.b)));}
void main(){
    vec3 c=at(vec2(0.))*4.+at(vec2(-1.,-1.))+at(vec2(1.,-1.))+at(vec2(-1.,1.))+at(vec2(1.,1.));
    c/=8.;gl_FragColor=vec4(c/max(1e-3,1.-calm*max(c.r,max(c.g,c.b))),1.);
}`;
export const GROW = FETCH + `
varying vec2 uv0;uniform sampler2D source,fine;uniform vec2 texel;uniform float keep;
void main(){
    vec3 c=T0(source,uv0).rgb*4.;
    c+=(T0(source,uv0+vec2(texel.x,0.)).rgb+T0(source,uv0-vec2(texel.x,0.)).rgb+T0(source,uv0+vec2(0.,texel.y)).rgb+T0(source,uv0-vec2(0.,texel.y)).rgb)*2.;
    c+=T0(source,uv0+texel).rgb+T0(source,uv0-texel).rgb+T0(source,uv0+vec2(texel.x,-texel.y)).rgb+T0(source,uv0+vec2(-texel.x,texel.y)).rgb;
    gl_FragColor=vec4(mix(T0(fine,uv0).rgb,c/16.,keep),1.);
}`;

export const GRADE = FETCH + `
varying vec2 uv0;uniform sampler2D source,occlusion,air,bloom,blurA,blurB;
uniform float exposure,bloomOn,aoOn,airOn,focus,depthOn,seed,fade;uniform vec3 balance;
${DEPTH}
${TONECURVE}
// Upsampling of a half-size picture that does not bleed over edges.
vec4 join(sampler2D map,float z){
    vec4 c=vec4(0.);float w=1e-4;
    for(float y=-.5;y<1.;y++)for(float x=-.5;x<1.;x++){vec2 uv=uv0+vec2(x,y)*lens.zw*2.;float k=1./(.02+abs(viewZ(uv)-z)/z);c+=T0(map,uv)*k;w+=k;}
    return c/w;
}
void main(){
    vec4 base=T0(source,uv0);vec3 c=base.rgb;float z=viewZ(uv0),kei=clamp(base.a,0.,1.);
    if(depthOn>.01){
        // A long lens at the desk and the sofa; she herself stays sharp.
        float coc=clamp((z-focus)/z*depthOn*1.15-.14,0.,1.)+clamp((focus-.8-z)/z*depthOn*1.6,0.,1.);coc*=1.-kei;
        c=mix(c,mix(T0(blurA,uv0).rgb,T0(blurB,uv0).rgb,clamp(coc*1.3-.45,0.,1.)),smoothstep(.02,.45,coc)*.9*fade);
    }
    if(aoOn>.01){
        vec2 o=join(occlusion,z).rg;
        float lum=dot(c,vec3(.2126,.7152,.0722))*exposure;
        // The room brings its own shade from the bake; here only what she adds, and her own folds.
        float a=mix(1.,o.r,aoOn*fade*mix(.42,.80,kei)*(1.-.6*smoothstep(.5,1.6,lum)));
        c*=vec3(a)+(1.-a)*a*vec3(.16,.04,.02);
        c*=mix(1.,o.g,.55*aoOn*fade);
    }
    if(airOn>.01){vec4 a=join(air,z);c=c*(1.-a.a*airOn*fade)+a.rgb*airOn*fade;}
    if(bloomOn>.001){vec3 b=T0(bloom,uv0).rgb;c=mix(c,b,bloomOn*.35)+max(vec3(0.),b-1.1/exposure)*bloomOn;}
    c=grade(curve(max(vec3(0.),c*balance)*exposure));
    c=mix(c*12.92,1.055*pow(max(c,vec3(1e-6)),vec3(1./2.4))-.055,step(vec3(.0031308),c));
    c+=(ign(gl_FragCoord.xy+seed*vec2(37.,17.))-.5)*1.4/255.;
    gl_FragColor=vec4(c,1.);
}`;

// The still room from the cache, with what changes every picture: her shadow, her shade, her reflection, rain and snow.
export const STAGE = FETCH + `
varying vec2 uv0;uniform sampler2D base,key,baseBefore,keyBefore,keiMirror,skyNow,skyCover;uniform highp sampler2D cachedDepth,keiMap;uniform mat4 cameraWorld,keiMatrix,view;
uniform vec3 keyDir,skyHorizon,balance;uniform float keiOn,bodyOn,hasKeiMirror,rain,snow,clock,exposure,flash,resolution,share;uniform vec4 body[15];uniform vec2 range2;uniform vec4 lens2;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
${FALL}
float depthOf(vec2 uv){return T0(cachedDepth,uv).r;}
vec3 worldAt(vec2 uv,float d){float z=range2.x*range2.y/(range2.y-d*(range2.y-range2.x));return (cameraWorld*vec4(vec3((uv*2.-1.)*lens2.xy*z,-z),1.)).xyz;}
float keiShadow(vec3 p){
    vec3 s=(keiMatrix*vec4(p,1.)).xyz*.5+.5;
    if(s.x<.01||s.y<.01||s.x>.99||s.y>.99||s.z>1.)return 1.;
    float gap=0.,hit=0.;
    for(int ii=0;ii<5;ii++){float i=float(ii);float a=i*1.2566+.6;float d=T0(keiMap,s.xy+vec2(cos(a),sin(a))*.006).r;if(d<s.z-.001){gap+=s.z-d;hit+=1.;}}
    float o=mix(.0013,.0090,clamp(hit>0.?gap/hit*7.:0.,0.,1.)),r=0.;
    for(int ii=0;ii<14;ii++){float i=float(ii);float a=i*2.39996+.3,k=sqrt((i+.5)/14.);r+=step(s.z-.0014,T0(keiMap,s.xy+vec2(cos(a),sin(a))*o*k).r);}
    return r/14.;
}
void main(){
    float d=depthOf(uv0);
    vec3 a=T0(base,uv0).rgb,k=T0(key,uv0).rgb;
    if(share<1.){a=mix(T0(baseBefore,uv0).rgb,a,share);k=mix(T0(keyBefore,uv0).rgb,k,share);}
    float open=T0(skyCover,uv0).r;if(open>.002)a+=T0(skyNow,uv0).rgb*open;
    vec3 p=worldAt(uv0,d);
    if(d<1.&&p.z>-9.&&p.x<5.2){
        if(keiOn>.5&&max(k.r,max(k.g,k.b))>.002)k*=keiShadow(p+keyDir*.02);
        vec3 c=body[0].xyz-p;
        if(bodyOn>.5&&dot(c,c)<2.6){
            vec2 e=lens2.zw;vec3 x0=worldAt(uv0-vec2(e.x,0.),depthOf(uv0-vec2(e.x,0.))),x1=worldAt(uv0+vec2(e.x,0.),depthOf(uv0+vec2(e.x,0.))),y0=worldAt(uv0-vec2(0.,e.y),depthOf(uv0-vec2(0.,e.y))),y1=worldAt(uv0+vec2(0.,e.y),depthOf(uv0+vec2(0.,e.y)));
            vec3 dx=dot(x0-p,x0-p)<dot(x1-p,x1-p)?p-x0:x1-p,dy=dot(y0-p,y0-p)<dot(y1-p,y1-p)?p-y0:y1-p,cr=cross(dx,dy),n=length(cr)>1e-7?normalize(cr):vec3(0.,1.,0.);
            float o=1.;
            for(int i=0;i<15;i++){vec3 q=body[i].xyz-p;float r=body[i].w,l2=dot(q,q),l=sqrt(l2);o*=1.-clamp(dot(n,q)/max(l,1e-3)*.85+.15,0.,1.)*clamp(r*r/max(l2,r*r),0.,1.)*.80;}
            a*=mix(vec3(1.),vec3(o),vec3(.96,1.,1.));
        }
        if(hasKeiMirror>.5&&p.y<.012&&p.y>-.05){
            vec3 v=normalize(cameraWorld[3].xyz-p);float f=.032+.36*pow(max(0.,1.-max(0.,v.y)),5.);
            vec2 uv=vec2(uv0.x,1.-uv0.y);vec4 m=vec4(0.);
            // Sharp at the sole, soft further up.
            for(int ii=0;ii<9;ii++){float i=float(ii);float t=i*2.39996,g=sqrt((i+.5)/9.);m+=textureLod(keiMirror,uv+vec2(cos(t)*.55,sin(t))*g*.013,1.6);}
            m/=9.;a=a*(1.-m.a*min(.45,f*4.))+m.rgb*f*.75;
        }
    }else if(d<1.||d>=1.){
        if(rain>.01||snow>.01){vec3 y=falling(vec3(0.),vec2(uv0.x*resolution,uv0.y)),n=falling(vec3(1.),vec2(uv0.x*resolution,uv0.y));vec3 t=clamp(n-y,0.,1.);a=a*t+y/exposure/balance*1.2;}
    }
    gl_FragColor=vec4(max(vec3(0.),a+k),0.);gl_FragDepth=d;
}`;

// One of the kept pictures of the room, as it is.
export const COPY = FETCH + `
varying vec2 uv0;uniform sampler2D source;
void main(){gl_FragColor=vec4(T0(source,uv0).rgb,1.);}`;
