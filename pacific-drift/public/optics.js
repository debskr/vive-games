import * as THREE from 'three';

// Three.js draws linear color into an offscreen target. The GL-only path
// uses its mip levels for glow. WebGPU gets a compact HDR encoding via the
// GL canvas and builds a separate pyramid from bright pixels.
const vertexShader = `
  varying vec2 tc;
  void main() {
    tc = uv;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

const fragmentShader = `
  varying vec2 tc;
  uniform sampler2D frame;
  uniform vec2 pixel;
  uniform bool bridge;
  uniform float exposure, bloom;

  vec3 bright(vec2 uv, float level) {
    vec3 c = clamp(textureLod(frame, uv, level).rgb, 0., 10.);
    return c * smoothstep(.26, 1.08, max(c.r, max(c.g, c.b)));
  }
  vec3 glow(float level) {
    vec2 d = pixel * exp2(level) * .91;
    vec2 a = d * vec2(.38, 1.), b = d * vec2(1., -.38);
    return .25 * (bright(tc+a, level) + bright(tc-a, level)
                + bright(tc+b, level) + bright(tc-b, level));
  }
  void main() {
    vec3 c = clamp(textureLod(frame, tc, 0.).rgb, 0., 19.);
    if (bridge) {
      gl_FragColor = vec4(sqrt(c / (1. + .948*c)), 1.);
      return;
    }
    vec2 x = vec2(pixel.x, 0.), y = vec2(0., pixel.y);
    vec3 mean = .25 * (textureLod(frame, tc+x, 0.).rgb + textureLod(frame, tc-x, 0.).rgb
                      + textureLod(frame, tc+y, 0.).rgb + textureLod(frame, tc-y, 0.).rgb);
    c = mix(c, min(mean, vec3(4.)), .29*smoothstep(.085, .45, length(c-mean)));
    if (bloom > 0.) c += bloom * (.35*glow(1.3) + .43*glow(2.5) + .46*glow(4.25));
    vec2 off = tc - .5;
    vec3 v = max(vec3(0.), c * exposure * (1.-.69*dot(off,off)) - .0035);
    vec3 mapped = (v*(2.51*v+.03)) / (v*(2.43*v+.59)+.14);
    gl_FragColor = vec4(pow(clamp(mapped, 0., 1.), vec3(.454545)), 1.);
  }
`;

// The first downsample selects light sources in linear space. Subsequent
// passes filter the selected light without re-applying the threshold.
const wgsl = `
struct Output { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Output {
  let uv = vec2f(f32((i<<1u)&2u), f32(i&2u));
  return Output(vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),0.,1.), uv);
}
@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var frame: texture_2d<f32>;
@group(0) @binding(2) var bright: texture_2d<f32>;
@group(0) @binding(3) var medium: texture_2d<f32>;
@group(0) @binding(4) var large: texture_2d<f32>;
@group(0) @binding(5) var wide: texture_2d<f32>;
@group(0) @binding(6) var<uniform> params: vec4f; // exposure, speed, time, bloom

fn decode(c: vec3f) -> vec3f { return c*c / (vec3f(1.)-.948*c*c); }
fn read(uv: vec2f) -> vec3f { return textureSampleLevel(frame,samp,uv,0.).rgb; }
fn filter5(uv: vec2f, encoded: bool) -> vec3f {
  let d = .81 / vec2f(textureDimensions(frame));
  let a = read(uv+d); let b = read(uv-d);
  let c = read(uv+vec2f(d.x,-d.y)); let e = read(uv+vec2f(-d.x,d.y));
  let k = read(uv);
  if (encoded) {
    let h = (decode(a)+decode(b)+decode(c)+decode(e)+decode(k)*2.)/6.;
    return h * smoothstep(.40,1.35,max(max(h.r,h.g),h.b));
  }
  return (a+b+c+e+k*2.)/6.;
}
@fragment fn prefilter(input: Output) -> @location(0) vec4f {
  return vec4f(filter5(input.uv,true),1.);
}
@fragment fn downsample(input: Output) -> @location(0) vec4f {
  return vec4f(filter5(input.uv,false),1.);
}
fn glow(image: texture_2d<f32>, uv: vec2f) -> vec3f {
  let d = vec2f(1.22,1.11)/vec2f(textureDimensions(image));
  let a = d*vec2f(.4,1.); let b = d*vec2f(1.,-.4);
  return (textureSampleLevel(image,samp,uv+a,0.).rgb + textureSampleLevel(image,samp,uv-a,0.).rgb
        + textureSampleLevel(image,samp,uv+b,0.).rgb + textureSampleLevel(image,samp,uv-b,0.).rgb)*.25;
}
fn luma(c: vec3f) -> f32 { return dot(c,vec3f(.299,.587,.114)); }
fn fxaa(uv: vec2f, px: vec2f) -> vec3f {
  let center = read(uv); let lum = luma(center);
  let nw=luma(read(uv-px*.65)); let ne=luma(read(uv+px*vec2f(.65,-.65)));
  let sw=luma(read(uv+px*vec2f(-.65,.65))); let se=luma(read(uv+px*.65));
  let low = min(min(min(nw,ne),min(sw,se)),lum);
  let high = max(max(max(nw,ne),max(sw,se)),lum);
  if (high-low < max(.025,.12*high)) { return center; }
  let edge = vec2f(-nw-ne+sw+se,nw+sw-ne-se);
  let divisor = min(abs(edge.x),abs(edge.y)) + max(.0078125,(nw+ne+sw+se)*.03125);
  let dir = clamp(edge/divisor,vec2f(-6.),vec2f(6.))*px;
  let a = (read(uv+dir*.1667)+read(uv-dir*.1667))*.5;
  let b = a*.5+(read(uv+dir*.5)+read(uv-dir*.5))*.25;
  return mix(center,select(b,a,luma(b)<low || luma(b)>high),.79);
}
@fragment fn composite(input: Output) -> @location(0) vec4f {
  let uv = input.uv; let off = uv-vec2f(.5); let r2 = dot(off,off);
  var c = fxaa(uv,1./vec2f(textureDimensions(frame)));
  let blur = clamp(params.y*.021,0.,1.) * smoothstep(.026,.45,r2);
  if (blur>.006) {
    var m = vec3f(0.);
    for (var i=0; i<5; i++) { m += read(uv-off*(.007*blur*f32(i))); }
    c = mix(c,m*.2,.68*sqrt(blur));
  }
  let g = glow(bright,uv)*.26+glow(medium,uv)*.245+glow(large,uv)*.33+glow(wide,uv)*.35;
  let v = max(vec3f(0.),(decode(c)+g*params.w)*params.x*(1.-.69*r2)-.0035);
  let mapped = (v*(2.51*v+.03))/(v*(2.43*v+.59)+.14);
  let grain = fract(52.982*fract(dot(input.p.xy+vec2f(params.z*56.31),vec2f(.06711056,.00583715))))-.5;
  return vec4f(pow(clamp(mapped,vec3f(0.),vec3f(1.)),vec3f(.454545))+grain*.010,1.);
}
`;

async function createPresenter(canvas, onFailure) {
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu');
  let closed = false, src, finalGroup;
  const levels = [];
  function clearTargets() {
    src?.destroy();
    for (const { texture } of levels) texture.destroy();
    levels.length = 0;
  }
  function dispose() {
    if (closed) return;
    closed = true;
    clearTargets();
    context?.unconfigure();
    device.destroy();
  }
  function failed(reason) {
    if (closed) return;
    dispose();
    onFailure(reason);
  }
  device.lost.then(info => failed(info.message));
  device.addEventListener('uncapturederror', event => failed(event.error.message));

  try {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: wgsl });
    const pipeline = (entryPoint, target = 'rgba16float') => device.createRenderPipelineAsync({
      layout: 'auto', vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint, targets: [{ format: target }] }
    });
    const [prefilter, down, finish] = await Promise.all([
      pipeline('prefilter'), pipeline('downsample'), pipeline('composite', format)
    ]);
    if (closed) return null;
    context.configure({ device, format, alphaMode: 'opaque' });
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const values = new Float32Array(4);
    function bind(pipe, resources) {
      return device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: resources.map((resource, binding) => ({ binding, resource }))
      });
    }
    function resize(w, h) {
      if (Math.max(w,h) > device.limits.maxTextureDimension2D) throw Error('WebGPU size limit');
      clearTargets();
      canvas.width = w;
      canvas.height = h;
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
      src = device.createTexture({ size: [w,h], format: 'rgba8unorm', usage: usage | GPUTextureUsage.COPY_DST });
      const views = [sampler, src.createView()];
      for (let i=0; i<4; i++) {
        w = Math.ceil(w/2);
        h = Math.ceil(h/2);
        const pipe = i === 0 ? prefilter : down;
        const group = bind(pipe, [sampler, views.at(-1)]);
        const texture = device.createTexture({ size: [w,h], format: 'rgba16float', usage });
        const view = texture.createView();
        levels.push({ pipe, group, texture, view });
        views.push(view);
      }
      finalGroup = bind(finish, [...views, { buffer: uniform }]);
    }
    function render(source, exposure, speed, time, bloom) {
      if (!src || src.width !== source.width || src.height !== source.height) resize(source.width, source.height);
      device.queue.copyExternalImageToTexture({ source }, { texture: src }, [src.width,src.height]);
      values.set([exposure,speed,time,bloom]);
      device.queue.writeBuffer(uniform, 0, values);
      const encoder = device.createCommandEncoder();
      function draw(view, pipe, group) {
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view, loadOp:'clear', storeOp:'store', clearValue:[0,0,0,1] }]
        });
        pass.setPipeline(pipe);
        pass.setBindGroup(0,group);
        pass.draw(3);
        pass.end();
      }
      for (const level of levels) draw(level.view, level.pipe, level.group);
      draw(context.getCurrentTexture().createView(), finish, finalGroup);
      device.queue.submit([encoder.finish()]);
    }
    return { render, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Resize in physical pixels. Give both canvases identical CSS sizing and honor [hidden]. */
export async function createOptics(renderer, gpuCanvas, { forceGL = false } = {}) {
  const source = renderer.domElement;
  const hdr = renderer.extensions.has('EXT_color_buffer_float') ||
              renderer.extensions.has('EXT_color_buffer_half_float');
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType
  });
  const uniforms = {
    frame: { value: target.texture }, pixel: { value: new THREE.Vector2(1,1) },
    bridge: { value: false }, exposure: { value: 1 }, bloom: { value: .25 }
  };
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false
  }));
  quad.frustumCulled = false;
  const screen = new THREE.Scene(), eye = new THREE.Camera();
  screen.add(quad);
  let gpu = null;

  function selectPresenter() {
    source.hidden = !!gpu;
    if (gpuCanvas) gpuCanvas.hidden = !gpu;
    uniforms.bridge.value = !!gpu;
    target.texture.generateMipmaps = !gpu;
    target.texture.minFilter = gpu ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  }
  function fallback(reason) {
    console.warn('Using WebGL 2 postprocessing:', reason);
    gpu?.dispose();
    gpu = null;
    target.dispose(); // Reallocate texture storage with mipmaps on the next GL frame.
    selectPresenter();
  }
  if (hdr && !forceGL && gpuCanvas && navigator.gpu) {
    try { gpu = await createPresenter(gpuCanvas, fallback); }
    catch (error) { fallback(error); }
  }
  selectPresenter();
  renderer.setPixelRatio(1);
  function resize(width, height) {
    const w = Math.max(1, Math.floor(width)), h = Math.max(1, Math.floor(height));
    renderer.setSize(w, h, false);
    target.setSize(w, h);
    uniforms.pixel.value.set(1/w, 1/h);
  }
  function draw(scene, camera) {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(screen, eye);
  }
  function render(scene, camera, { time=0, speed=0, exposure=1, bloom=.25 } = {}) {
    uniforms.exposure.value = exposure;
    uniforms.bloom.value = bloom;
    draw(scene, camera);
    if (!gpu) return;
    try { gpu.render(source, exposure, speed, time, bloom); }
    catch (error) {
      fallback(error);
      draw(scene, camera);
    }
  }
  function dispose() {
    gpu?.dispose();
    gpu = null;
    source.hidden = false;
    if (gpuCanvas) gpuCanvas.hidden = true;
    target.dispose();
    quad.material.dispose();
    quad.geometry.dispose();
  }
  resize(source.width, source.height);
  return {
    resize, render, dispose,
    get mode() { return gpu ? 'WebGPU' : hdr ? 'WebGL2' : 'WebGL2-LDR'; }
  };
}
