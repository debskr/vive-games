import * as T from 'three';

// Each palette is ordered golden, sunset, twilight. Convert sRGB only once in
// setPreset. Atmosphere, cloud lighting and the ocean operate in linear light.
const sunlight = {
  golden: [-.71, .156, -.686],
  sunset: [-.74, .056, -.67],
  twilight: [-.75, -.012, -.66]
};
const colors = {
  skyDisk:             [0xfff5d8, 0xffe4ad, 0xff9a68],
  skyCorona:           [0xffb45c, 0xff7634, 0xe86a5e],
  skyMie:              [0xf7954a, 0xff5f32, 0xd65a62],
  skyHorizon:          [0xf2a25a, 0xff723c, 0xd46b62],
  skyMid:              [0xd88256, 0xc74b5f, 0x644076],
  skyUpper:            [0x4270a8, 0x38346a, 0x1d2754],
  skyZenith:           [0x183a6e, 0x111a40, 0x080d22],
  skyOpposite:         [0xd69a72, 0xa65d62, 0x4b3c64],
  skyCloudLitColor:    [0xffda96, 0xffa256, 0xf4886c],
  skyCloudRimColor:    [0xff984c, 0xff5538, 0xffaa78],
  skyCloudShadowColor: [0x5a4868, 0x382144, 0x1a1732],
  uFogColor:           [0xd89c6b, 0xbf6852, 0x524060]
};
const strengths = {
  skyDiskBoost: [5.8, 6.8, 2.4],
  skyCoronaStrength: [.78, 1.05, .96],
  skyMieStrength: [.44, .72, .84],
  skyOpacity: [.88, .92, .80],
  skyCoverage: [.45, .49, .42],
  skyStars: [0, .16, .96],
  uFogDensity: [.00058, .00078, .00084]
};

// Include this in the water fragment shader as well. The solar disk and full
// cloud field are drawn only on the sky, keeping specular highlights separate.
export const atmosphereGLSL = /* glsl */ `
  uniform vec3 uSunDir, uFogColor;
  uniform float uTime, uFogDensity;
  uniform vec3 skyHorizon, skyOpposite, skyMid, skyUpper, skyZenith;
  uniform vec3 skyCloudLitColor, skyCloudShadowColor, skyMie, skyCorona;
  uniform float skyMieStrength, skyCoronaStrength;

  vec2 skyAzimuth(vec3 dir) {
    return dir.xz / max(length(dir.xz), 1e-5);
  }
  float skyAlignment(vec3 dir) {
    return clamp(dot(skyAzimuth(dir), skyAzimuth(uSunDir))*.5 + .5, 0., 1.);
  }
  vec3 atmosphere(vec3 unitDir) {
    float y = max(unitDir.y, 0.);
    float facing = skyAlignment(unitDir);
    float focus = pow(facing, 2.2);
    vec3 horizon = mix(skyOpposite, skyHorizon, focus);
    vec3 hue = mix(horizon, skyMid, smoothstep(0., .16, y));
    hue = mix(hue, skyUpper, smoothstep(.10, .42, y));
    hue = mix(hue, skyZenith, smoothstep(.30, .86, y));
    hue += horizon * exp(-6.8*y) * .30 * (.75*focus + .25);
    float lower = exp(-2.3*y) * pow(facing, 3.);
    float sun = clamp(dot(unitDir, uSunDir), 0., 1.);
    float broad = .32*pow(sun, 8.) + .48*pow(sun, 32.);
    float halo = .75*pow(sun, 160.) + 1.65*pow(sun, 540.);
    float visibility = smoothstep(-.07, .025, unitDir.y);
    hue += skyMie * skyMieStrength * (.24*lower + broad*visibility);
    return hue + skyCorona * skyCoronaStrength * halo * visibility;
  }
`;

const fragmentShader = /* glsl */ `
  ${atmosphereGLSL}
  varying vec3 skyRay;
  uniform vec3 skyCloudRimColor, skyDisk;
  uniform float skyDiskBoost, skyCoverage, skyOpacity, skyStars;

  float skyHash(vec2 p) {
    vec2 h = fract(p*vec2(123.34,456.21));
    h += dot(h,h+45.32);
    return fract(h.x*h.y);
  }
  float skyNoise(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    vec2 u = f*f*f*(f*(f*6.-15.)+10.);
    return mix(mix(skyHash(cell), skyHash(cell+vec2(1.,0.)), u.x),
               mix(skyHash(cell+vec2(0.,1.)), skyHash(cell+1.), u.x), u.y);
  }
  float skyBillow(float h, float amount) {
    return mix(h, 1.-abs(2.*h-1.), amount);
  }
  float skyCloudField(vec2 p) {
    float n = .46*skyNoise(p);
    p = mat2(1.66,1.20,-1.20,1.66)*p + vec2(17.3,9.2);
    n += .24*skyNoise(p);
    p = mat2(1.70,1.16,-1.16,1.70)*p + vec2(31.7,14.1);
    n += .135*skyBillow(skyNoise(p),.35);
    p = mat2(1.76,1.10,-1.10,1.76)*p + vec2(7.1,27.9);
    n += .082*skyBillow(skyNoise(p),.45);
    #ifdef SKY_LIGHTWEIGHT
      return n + .0415; // mean of the two omitted octaves
    #else
      p = mat2(1.82,1.02,-1.02,1.82)*p + vec2(13.5,41.2);
      n += .05*skyNoise(p);
      p = mat2(1.88,.95,-.95,1.88)*p + vec2(29.4,18.6);
      return n + .033*skyNoise(p);
    #endif
  }

  vec3 skyClouds(vec3 base, vec3 dir, float sun) {
    vec2 uv = dir.xz*(.56/(dir.y+.145)) + uTime*vec2(.0062,.0025);
    vec2 warp = vec2(skyNoise(.78*uv+vec2(3.1,7.4)),skyNoise(.78*uv+vec2(11.7,2.3))) - .5;
    vec2 p = uv + .32*warp;
    float carve = .09*(skyNoise(p*3.8+vec2(.012*uTime,5.1))-.5);
    float edge = 1.-skyCoverage;
    float density = smoothstep(edge-.035,edge+.175,skyCloudField(p)+carve);
    vec2 light = skyAzimuth(uSunDir);
    float nearby = smoothstep(edge-.035,edge+.175,skyCloudField(p+.065*light));
    #ifdef SKY_LIGHTWEIGHT
      float depth = nearby;
      float wisps = 0.;
    #else
      float distant = smoothstep(edge-.035,edge+.175,skyCloudField(p+.165*light));
      float depth = mix(nearby,distant,.38);
      vec2 cirrus = uv*vec2(2.35,.55) + vec2(.004*uTime,0.) + warp.yx*vec2(.45,.28);
      float wisps = .46*smoothstep(.56,.78,skyCloudField(cirrus));
    #endif
    float transmittance = exp(-2.1*depth);
    float relief = clamp((density-nearby)*2.8+.35,0.,1.);
    float lit = clamp(.62*transmittance+.52*relief,0.,1.);
    float forwardLight = .85*pow(sun,6.)+1.15*pow(sun,28.);
    vec3 clouds = mix(skyCloudShadowColor,skyCloudLitColor,lit);
    clouds += skyCloudRimColor * forwardLight * (1.35-.75*density) * (.7*transmittance+.3);
    clouds += skyCloudLitColor * (.28*pow(relief,2.2));
    float total = min(1.,density+wisps*(1.-density*.65));
    float fade = smoothstep(.018,.14,dir.y)*(1.-.78*smoothstep(.9965,.9994,sun));
    return mix(base, clouds, total*skyOpacity*fade);
  }
  void main() {
    vec3 dir = normalize(skyRay);
    float sun = clamp(dot(dir,uSunDir),0.,1.);
    vec3 color = atmosphere(dir);
    float disk = smoothstep(.99920,.99958,sun)*smoothstep(-.008,.012,dir.y);
    disk *= smoothstep(-.024,.010,uSunDir.y);
    vec3 diskColor = mix(skyCorona,skyDisk,.25+.75*smoothstep(.99952,.99985,sun));
    color += diskColor*skyDiskBoost*disk;

    if (skyStars>0. && dir.y>.18) {
      vec2 grid = dir.xz*(92./dir.y);
      float r = skyHash(floor(grid));
      vec2 f = fract(grid)-.5;
      float star = (1.-smoothstep(.002,.032,dot(f,f)))*smoothstep(.985,.999,r);
      star *= (.75+.25*sin(1.8*uTime+r*62.8))*smoothstep(.18,.65,dir.y);
      color += vec3(.92,.95,1.)*star*skyStars*1.35;
    }
    if (dir.y>.018) color = skyClouds(color,dir,sun);
    float align = skyAlignment(dir);
    vec3 mist = mix(skyOpposite,skyHorizon,align*align);
    color = mix(color,mist*1.04,.34*exp(-28.*abs(dir.y)));
    color = mix(mist*.82,color,smoothstep(-.06,0.,dir.y));
    gl_FragColor = vec4(color,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Add mesh to your scene and set uniforms.uTime.value to simulation seconds. */
export function createPacificSky({preset='golden',lightweight=false}={}) {
  const uniforms = {uSunDir:{value:new T.Vector3()},uTime:{value:0}};
  for (const key of Object.keys(colors)) uniforms[key] = {value:new T.Color()};
  for (const key of Object.keys(strengths)) uniforms[key] = {value:0};

  function setPreset(name) {
    const index = Object.keys(sunlight).indexOf(name);
    if (index < 0) throw new RangeError('Unknown Pacific sky preset: ' + name);
    uniforms.uSunDir.value.fromArray(sunlight[name]).normalize();
    for (const [key, values] of Object.entries(colors)) uniforms[key].value.setHex(values[index]);
    for (const [key, values] of Object.entries(strengths)) uniforms[key].value = values[index];
  }
  setPreset(preset);

  const material = new T.ShaderMaterial({
    name:'PacificSky', uniforms, fragmentShader, side:T.BackSide, depthWrite:false,
    defines: lightweight ? {SKY_LIGHTWEIGHT:1} : {},
    vertexShader: /* glsl */ `
      varying vec3 skyRay;
      void main() {
        skyRay = position;
        // Drop camera translation and place all faces at the far clip plane.
        gl_Position = (projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
      }
    `
  });
  const mesh = new T.Mesh(new T.BoxGeometry(2,2,2),material);
  mesh.name = 'PacificSky';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000; // let opaque geometry mask the cloud shader
  function dispose() {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    material.dispose();
  }
  return {mesh,uniforms,setPreset,dispose};
}
