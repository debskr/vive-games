import { atmosphereGLSL } from './pacific-sky.js';

// Port of the California coastal wave field. XZ positions are in world metres.
// Texture channels are depth, distance from shore, rockiness and bed elevation.
const shared = /* glsl */ `
uniform sampler2D uBath;
uniform vec4 uBounds;
uniform float uLevel, uAmplitude;
varying vec3 vSurface, vWaveNormal;
varying float vCrest;

float sat(float v){return clamp(v,0.,1.);}
float fade(float a,float b,float x){return 1.-smoothstep(a,b,x);}
float band(float a,float b,float c,float d,float x){return smoothstep(a,b,x)*fade(c,d,x);}

vec4 coast(vec2 p){
  vec2 uv=clamp((p-uBounds.xy)/(uBounds.zw-uBounds.xy),0.,1.);
  vec2 texels=vec2(textureSize(uBath,0));
  vec4 field=textureLod(uBath,(uv*(texels-1.)+.5)/texels,0.);
  float extra=length(p-clamp(p,uBounds.xy,uBounds.zw));
  // Deepen only seaward boundaries. Never manufacture a band of surf on land.
  float ocean=smoothstep(0.,90.,extra)*smoothstep(0.,30.,field.y);
  return vec4(mix(field.x,max(32.,field.x),ocean),field.y+extra*ocean,
              field.z*(1.-ocean),mix(field.w,min(-32.,field.w),ocean));
}
float hashCoast(vec2 p){
  vec2 h=fract(p*vec2(127.1,311.7));
  h+=dot(h,h+34.53);
  return fract(h.x*h.y);
}
float noiseCoast(vec2 p){
  vec2 i=floor(p),f=fract(p);
  vec2 w=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hashCoast(i),hashCoast(i+vec2(1.,0.)),w.x),
             mix(hashCoast(i+vec2(0.,1.)),hashCoast(i+1.),w.x),w.y);
}
float fbm(vec2 p){
  float n=noiseCoast(p);
  p=mat2(1.74,1.13,-1.13,1.74)*p+vec2(19.1,7.3);
  #ifdef PACIFIC_LITE
    return n*.64+noiseCoast(p)*.36;
  #else
    n=.54*n+.30*noiseCoast(p);
    return n+.16*noiseCoast(mat2(1.79,1.06,-1.06,1.79)*p+vec2(5.7,23.4));
  #endif
}
`;

export const vertexShader = shared + /* glsl */ `
uniform float uTime;
const float tau=6.28318530718;

// Add horizontal displacement as well as height. Accumulate tangent vectors
// analytically so waves keep their rolling profile in silhouette and reflection.
void swell(vec2 rawDir,float lengthM,float height,float steep,float rate,float offset,
           float dist,float gain,float shoal,float warp,
           inout vec3 q,inout vec3 dx,inout vec3 dz,inout float crest){
  vec2 d=normalize(rawDir);
  float k=tau/lengthM;
  float a=height*fade(3.8*lengthM,12.5*lengthM,dist);
  float phase=k*dot(d,position.xz)-uTime*sqrt(9.81*k)*rate+offset+warp;
  float s=sin(phase),c=cos(phase);
  float A=a*gain, Q=steep*A*(1.+shoal*.32);
  q+=vec3(d.x*Q*c,A*s,d.y*Q*c);
  vec3 gradient=k*vec3(-Q*d.x*s,A*c,-Q*d.y*s);
  dx+=gradient*d.x;
  dz+=gradient*d.y;
  crest+=max(s,0.)*a;
}
void main(){
  vec2 p=position.xz;
  vec4 bath=coast(p);
  float dist=length(p-cameraPosition.xz), r=bath.y;
  float shoal=band(4.,20.,30.,74.,r)*(1.-bath.z*.45);
  float gain=(.16+.84*smoothstep(-2.,14.,r))*smoothstep(-5.5,4.5,r)
             *fade(320.,1900.,dist)*(1.+.28*shoal)*uAmplitude;
  float warp=(noiseCoast(p*.0085+vec2(1.7,4.3))-.5)*1.785;
  vec3 q=position, dx=vec3(1.,0.,0.), dz=vec3(0.,0.,1.);
  float crest=0.;
  swell(vec2(.92,.39),  97., .68, .24,.95, .4,dist,gain,shoal,warp,q,dx,dz,crest);
  swell(vec2(.985,.17),61.3, .46, .26,1.02,2.1,dist,gain,shoal,warp,q,dx,dz,crest);
  swell(vec2(.98,-.19),37.7, .28, .26,1.08,4.3,dist,gain,shoal,warp,q,dx,dz,crest);
  swell(vec2(.95,.31), 22.9, .19, .28,1.14,1.3,dist,gain,shoal,warp,q,dx,dz,crest);
  swell(vec2(.87,-.49),13.7,.105, .24,1.20,3.7,dist,gain,shoal,warp,q,dx,dz,crest);
  swell(vec2(.94,.34),  8.3,.058, .20,1.28,5.2,dist,gain,shoal,warp,q,dx,dz,crest);
  float zone=band(2.,14.,32.,66.,r)*fade(180.,520.,dist);
  float bend=(fbm(p*.016)-.5)*8.5;
  float ridge=pow(.5+.5*sin((r+bend)*.24+uTime*1.55),2.8);
  float surge=.5+.5*sin(uTime*.88+p.y*.032+bend*.35);
  q.y+=uAmplitude*(ridge*.38*zone+surge*.20*band(-8.,0.,0.,14.,r)*(1.-bath.z*.75));
  q.y=mix(q.y,max(q.y,bath.w+.32),smoothstep(.6,4.5,r))+uLevel;
  vSurface=q;
  vCrest=sat(crest/1.35+ridge*zone*.5);
  vWaveNormal=normalize(cross(dz,dx));
  gl_Position=projectionMatrix*viewMatrix*vec4(q,1.);
}
`;

export const fragmentShader = shared + atmosphereGLSL + /* glsl */ `
uniform vec3 uPalette[9];
uniform vec3 uGain;

float wavelets(vec2 p,float t,float nearWeight){
  vec2 warp=p*.018+vec2(-.045,.018)*t;
  vec2 q=p+11.*(vec2(noiseCoast(warp),noiseCoast(warp+vec2(17.3,9.8)))-.5);
  float h=(noiseCoast(mat2(.072,-.014,.028,.036)*q+vec2(-.42,.11)*t)-.5)*.56;
  h+=(noiseCoast(mat2(.19,.09,-.11,.15)*q-vec2(.78,.29)*t)-.5)*.32;
  float ripples=(noiseCoast(mat2(.54,-.31,.31,.54)*p+vec2(-1.24,.46)*t)-.5)*.18;
  #ifndef PACIFIC_LITE
    ripples+=(noiseCoast(mat2(1.18,.74,-.74,1.18)*p-vec2(1.82,.88)*t)-.5)*.09;
  #endif
  return h+ripples*nearWeight;
}

float lace(vec2 p,float t){
  vec2 a=p*.22+vec2(-.24,.07)*t;
  vec2 q=a+1.85*(vec2(noiseCoast(a*.55+vec2(4.2,1.9)),noiseCoast(a*.55+vec2(9.1,13.7)))-.5);
  float l=1.-abs(noiseCoast(q*1.55)*2.-1.);
  float s=1.-abs(noiseCoast(q*3.35+vec2(-.28*t,3.7))*2.-1.);
  float bubbles=fbm(p*.78-t*vec2(.42,.14));
  return sat((pow(l,3.)*.64+pow(s,3.4)*.36)*(.82+.45*bubbles));
}

float breakup(vec2 p,float t){
  vec2 a=p*.34+vec2(-.35,.09)*t;
  vec2 q=a+1.6*(vec2(noiseCoast(a*.6+vec2(2.7,8.3)),noiseCoast(a*.6+vec2(14.1,1.4)))-.5);
  return sat(fbm(q)*.72+.38*noiseCoast(p*1.15+t*vec2(-.62,.21)));
}

// Two rolling fronts with separate leading edges and cellular wakes, run-up
// over wet sand, collars around rocks and a few scattered offshore whitecaps.
float foam(vec2 p,vec4 bath,float dist,float t,out float swash){
  swash=0.;
  float r=bath.y;
  if(r>75. && (vCrest<.52||dist>650.)) return 0.;
  float web=lace(p,t);
  float cap=smoothstep(.46,.84,smoothstep(.52,.92,vCrest)*web*1.35)
            *smoothstep(26.,75.,r)*fade(160.,650.,dist)*.58;
  if(r>68.) return cap;
  float froth=breakup(p,t);
  float bend=(fbm(p*.013+vec2(0.,t*.012))-.5)*13.5;
  float ripple=(fbm(p*.046+t*vec2(-.04,.02))-.5)*6.2;
  float d=r+bend+ripple;
  #ifndef PACIFIC_LITE
    d+=.86*(noiseCoast(.38*p+vec2(-.34,.15)*t)-.5);
  #endif
  float a=fract((d*.24+t*1.55)/6.2831853);
  float b=fract((d*.165+t*1.12+2.7)/6.2831853);
  float leading=smoothstep(.26,.74,band(.01,.055,.065,.20,a)*(froth*1.25+.18));
  float wake=.76*smoothstep(.32,.74,web*band(.06,.16,.18,.72,a)*1.35);
  float setA=smoothstep(.22,.74,fbm(p.yx*vec2(.015,.014)+t*vec2(.025,-.03)));
  float first=max(leading,wake)*band(2.,9.5,30.,56.,r)*(.32+.68*setA);
  leading=smoothstep(.30,.78,band(.02,.07,.08,.21,b)*(froth*1.25+.12));
  wake=.62*smoothstep(.38,.78,web*band(.07,.18,.20,.65,b)*1.25);
  float setB=smoothstep(.26,.78,fbm(p.yx*vec2(.022,.018)+vec2(-t*.02,5.3)));
  float second=max(leading,wake)*band(6.,18.,38.,68.,r)*(.28+.72*setB);
  swash=sin(t*.88+p.y*.036+bend*.32);
  float lip=fade(.18,1.8,abs(r+ripple*.65-(swash*2.4+1.5)))
            *smoothstep(-3.8,.4,r)*smoothstep(.22,.72,froth*.95+.28);
  float shelf=.78*smoothstep(.34,.76,web*band(-2.,1.4,5.5,16.5,r)*1.32);
  float beach=max(lip,shelf)*(1.-bath.z*.62);
  float pulse=.5+.5*sin(r*.52+t*2.1+ripple*.95);
  float rock=smoothstep(.28,.76,band(-2.2,.2,0.,4.2,r)*(froth*1.25+.22));
  float spray=.85*smoothstep(.32,.76,web*band(-2.8,.4,.5,13.,r)*(pulse*1.25+.35));
  float collar=max(rock,spray)*(.15+.85*bath.z);
  float amount=max(max(first,second),max(max(beach,collar),cap));
  #ifndef PACIFIC_LITE
    float fine=noiseCoast(p*2.7+vec2(-1.4,.15)*t);
    amount*=mix(.67+.33*smoothstep(.15,.83,fine),1.,smoothstep(55.,145.,dist));
  #endif
  return amount;
}

void main(){
  vec2 p=vSurface.xz;
  vec4 bath=coast(p);
  if(bath.y < -6.) discard;
  vec3 eye=cameraPosition-vSurface;
  float dist=max(.001,length(eye));
  vec3 V=eye/dist, L=normalize(uSunDir);
  float nearWeight=1./(1.+dist*.0075);
  float eps=.24+dist*.0018;
  float h=wavelets(p,uTime,nearWeight);
  vec2 grad=vec2(wavelets(p+vec2(eps,0.),uTime,nearWeight),
                 wavelets(p+vec2(0.,eps),uTime,nearWeight))-h;
  grad*=.62*(.25+.75*smoothstep(-1.5,5.,bath.y))/(eps*(1.+dist*.0016));
  vec3 N=normalize(mix(normalize(vWaveNormal),vec3(0.,1.,0.),smoothstep(220.,950.,dist))
                   -vec3(grad.x,0.,grad.y));
  vec3 body=mix(uPalette[0],uPalette[1],smoothstep(0.,3.6,bath.x));
  body=mix(body,uPalette[2],smoothstep(2.4,16.,bath.x));
  body=mix(body,vec3(.36,.48,.39),exp(-1.55*bath.x)*(1.-.85*bath.z)*.34);
  float thin=pow(sat(vCrest),1.45);
  float back=pow(sat(dot(V,normalize(-L+N*.45))),3.);
  vec3 tint=mix(uPalette[3],uPalette[4],.5*pow(thin,2.2));
  body+=tint*thin*(back*.88+sat(.5*dot(N,L)+.5)*.30)*(.65+.35*exp(-.18*bath.x))*uGain.z;
  body*=.66+.4*sat(dot(N,L));
  vec3 R=reflect(-V,N);
  R=normalize(vec3(R.x,max(R.y,.016),R.z));
  vec3 reflection=atmosphere(R);
  float cloud=fbm(R.xz/(R.y+.18)*.55+vec2(.008*uTime,0.));
  vec3 cloudTint=mix(skyCloudShadowColor,skyCloudLitColor,smoothstep(.32,.76,cloud));
  reflection=min(mix(reflection,cloudTint,smoothstep(.48,.78,cloud)*.34),vec3(1.42,1.22,1.02));
  float fresnel=.028+.972*pow(1.-sat(dot(N,V)),4.4);
  vec3 color=mix(body,reflection,fresnel*mix(.54,.78,smoothstep(8.,48.,bath.y)));
  float shine=sat(dot(N,(L+V)/max(length(L+V),.0001)));
  vec3 sun=uPalette[5]*uGain.x*(.24*pow(shine,52.)+.75*pow(shine,165.))
          +uPalette[6]*uGain.y*pow(shine,480.)*(.35+.65*nearWeight);
  sun=min(sun*smoothstep(-.04,.025,L.y),vec3(2.4,2.1,1.7));
  float swash;
  float bubbles=foam(p,bath,dist,uTime,swash);
  vec3 white=mix(uPalette[8],uPalette[7],sat(.55*dot(N,L)+.5));
  color=mix(color+sun*(1.-bubbles*.86),white,bubbles);
  vec3 horizon=atmosphere(normalize(vec3(-V.x,.015,-V.z)));
  float haze=dist*uFogDensity*.90;
  color=mix(color,mix(uFogColor,horizon,smoothstep(320.,1400.,dist)),1.-exp(-haze*haze));
  float thickness=(vSurface.y-uLevel-bath.w)*(1.+bubbles*.55);
  float alpha=max(smoothstep(0.,.28,thickness)*smoothstep(-3.,.9,bath.y+swash*1.8),
                  smoothstep(5.5,16.,bath.y));
  if(alpha<.01) discard;
  gl_FragColor=vec4(color,alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
