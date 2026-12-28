import * as T from 'three';
import { createPacificSky } from './pacific-sky.js';
import { vertexShader, fragmentShader } from './pacific-water.js';

// All distances in metres. Coastal data are baked once and sampled on the GPU.
// The field is independent of the renderer's colour target and works in LDR too.
function bakeCoast(bounds, query, light) {
  const [x0,z0,x1,z1]=bounds;
  const w=light?192:320, h=light?320:512;
  const data=new Uint16Array(w*h*4);
  const half=T.DataUtils.toHalfFloat, clamp=T.MathUtils.clamp;
  for(let j=0;j<h;j++) for(let i=0;i<w;i++){
    const x=x0+(x1-x0)*i/(w-1), z=z0+(z1-z0)*j/(h-1);
    const {distance,bed,rock=0}=query(x,z);
    if(!Number.isFinite(distance)||!Number.isFinite(bed)||!Number.isFinite(rock))
      throw Error('Invalid shoreline sample at '+x+', '+z);
    const k=(j*w+i)*4;
    data[k]=half(clamp(-bed,0,120));
    data[k+1]=half(clamp(distance,-400,600));
    data[k+2]=half(clamp(rock,0,1));
    data[k+3]=half(clamp(bed,-120,120));
  }
  const map=new T.DataTexture(data,w,h,T.RGBAFormat,T.HalfFloatType);
  map.minFilter=map.magFilter=T.LinearFilter;
  map.generateMipmaps=false;
  map.needsUpdate=true;
  return map;
}

// One continuous indexed grid, fine around the area of play and stretched at the horizon.
function grid([x0,z0,x1,z1],light) {
  const innerX=light?92:176, innerZ=light?144:300, rim=light?20:36;
  const nx=innerX+2*rim, nz=innerZ+2*rim;
  const p=new Float32Array((nx+1)*(nz+1)*3), index=[];
  function axis(i,n,a,b) {
    const t=i-rim;
    if(t<0) return a-3600*(t/rim)**2;
    if(t>n) return b+3600*((t-n)/rim)**2;
    return a+(b-a)*t/n;
  }
  for(let z=0;z<=nz;z++) for(let x=0;x<=nx;x++){
    const a=z*(nx+1)+x, c=a+nx+1;
    p[3*a]=axis(x,innerX,x0,x1);
    p[3*a+2]=axis(z,innerZ,z0,z1);
    if(x<nx&&z<nz) index.push(a,c,a+1,a+1,c,c+1);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(p,3));
  g.setIndex(index);
  return g;
}

// Shallow, mid, deep, subsurface, warm crest, sheen, sparkles, sunlit foam, shaded foam.
const colours={
  golden:  [0x1c6a66,0x0b4052,0x051a32,0x198878,0x76be82,0xffba5e,0xffefc6,0xfff0da,0x5f7f92],
  sunset:  [0x18555a,0x0b3148,0x05132b,0x1a7c70,0xe0985c,0xff8e42,0xffe0a2,0xffd8ba,0x505f7d],
  twilight:[0x123e50,0x08233c,0x030c1f,0x156c7a,0x6d88b4,0xeb866e,0xffc8aa,0xcfc0cc,0x2c405e]
};
const gains={golden:[1.15,3.8,.92],sunset:[1.45,4.8,.85],twilight:[1.25,3.4,.45]};
const offshore=()=>({distance:500,bed:-75,rock:0});

/**
 * query(x,z) returns { distance: signed metres (+ water), bed: height relative
 * to sea level, rock: 0 sand to 1 cliff }. Use the same field for your terrain.
 * Provide a world-space XZ rectangle [minX,minZ,maxX,maxZ] covering the coast.
 */
export function createPacific(scene,{
  preset='golden', bounds=[-230,-360,100,360], query=offshore,
  seaLevel=0, amplitude=1, lightweight=false, sky=true
}={}) {
  const [x0,z0,x1,z1]=bounds;
  if(!(x1>x0&&z1>z0&&bounds.every(Number.isFinite))) throw Error('Invalid Pacific bounds');
  if(!Object.hasOwn(colours,preset)) throw Error('Invalid Pacific preset');
  const bath=bakeCoast(bounds,query,lightweight);
  const dome=createPacificSky({preset,lightweight});
  const uniforms={
    ...dome.uniforms,
    uBath:{value:bath},
    uBounds:{value:new T.Vector4(x0,z0,x1,z1)},
    uAmplitude:{value:T.MathUtils.clamp(amplitude,0,2)},
    uLevel:{value:seaLevel},
    uPalette:{value:colours[preset].map(c=>new T.Color(c))},
    uGain:{value:new T.Vector3(...gains[preset])}
  };
  const geometry=grid(bounds,lightweight);
  const material=new T.ShaderMaterial({
    uniforms,vertexShader,fragmentShader,defines:lightweight?{PACIFIC_LITE:1}:{},
    transparent:true,depthWrite:true
  });
  const mesh=new T.Mesh(geometry,material);
  mesh.name='Pacific surf';
  mesh.frustumCulled=false;
  mesh.renderOrder=1;
  scene.add(mesh);
  if(sky) scene.add(dome.mesh);
  return {
    mesh,sky:dome.mesh,uniforms,
    update(seconds){uniforms.uTime.value=seconds;},
    setPreset(key){
      if(!Object.hasOwn(colours,key)) throw Error('Invalid Pacific preset');
      dome.setPreset(key);
      colours[key].forEach((value,i)=>uniforms.uPalette.value[i].setHex(value));
      uniforms.uGain.value.set(...gains[key]);
    },
    dispose(){
      mesh.removeFromParent();
      dome.mesh.removeFromParent();
      material.dispose();geometry.dispose();bath.dispose();dome.dispose();
    }
  };
}
