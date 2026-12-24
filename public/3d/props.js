// Hình vẽ sẵn (nhà, cây, đồ vật) đặt đứng trong cảnh. Camera luôn nhìn một hướng nên tấm phẳng trông như vật thật.
// Every picture lives in one image; the ones that stand still share one mesh, so they cost a single draw call.
const SHEET = [1280, 653];
const FRAMES = {
  mill: [6, 6, 223, 270],
  pine: [235, 6, 213, 262],
  oak: [454, 6, 260, 260],
  apple: [720, 6, 230, 241],
  pear: [956, 6, 226, 239],
  sails: [6, 282, 227, 227],
  cow: [239, 282, 201, 193],
  sheep: [446, 282, 159, 157],
  sunflowers: [611, 282, 167, 154],
  pig: [784, 282, 140, 142],
  hydrangea: [930, 282, 162, 136],
  hen: [1098, 282, 105, 132],
  berrybush: [6, 515, 161, 131],
  wildflowers: [173, 515, 156, 131],
  cart: [335, 515, 144, 123],
  rocks: [485, 515, 161, 118],
  boulder: [652, 515, 158, 118],
  stump: [816, 515, 154, 105],
  duck: [976, 515, 100, 92],
  duckling: [1082, 515, 48, 60],
};
const PITCH = 0.84;                       // camera angle above the ground
const STRETCH = 1 / Math.cos(PITCH);      // an upright picture is seen from above, so it is drawn taller to look right

export function createProps({ THREE, scene, time }) {
  const texture = new THREE.TextureLoader().load('assets/farm-pack/sprites.webp', () => meshes.forEach(m => { m.visible = true; }));
  texture.premultiplyAlpha = true; texture.anisotropy = 4; // colours are decoded in the shader, after the edges are blended
  const material = new THREE.MeshBasicMaterial({ map: texture, alphaToCoverage: true, alphaTest: 0.5 }); // the shadow pass reads alphaTest; the picture itself keeps soft edges below
  material.shadowSide = THREE.DoubleSide; // the sun may stand behind a picture
  material.onBeforeCompile = sh => {
    sh.uniforms.uTime = time;
    sh.vertexShader = 'uniform float uTime;\nattribute float sway;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed.x += sin(uTime * 1.3 + position.x * 0.5 + position.z * 0.35) * sway;`).replace('#include <project_vertex>', `
      // Drawn parallel to the screen, so pictures never lean near the edges, but sorted as if standing upright.
      vec4 upright = modelMatrix * vec4(transformed, 1.0), mvPosition;
      float lift = upright.y * ${Math.cos(PITCH).toFixed(5)};
      mvPosition = viewMatrix * vec4(upright.x, lift * ${Math.cos(PITCH).toFixed(5)}, upright.z - lift * ${Math.sin(PITCH).toFixed(5)}, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      vec4 sorted = projectionMatrix * viewMatrix * upright;
      gl_Position.z = sorted.z / sorted.w * gl_Position.w;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
      vec4 px = texture2D(map, vUv);
      float edge = clamp((px.a - 0.5) / max(fwidth(px.a), 0.0001) + 0.5, 0.0, 1.0);
      if (edge <= 0.0) discard;
      diffuseColor = vec4(pow(px.rgb / max(px.a, 0.001), vec3(2.2)), edge);`).replace('#include <alphatest_fragment>', '');
  };
  const meshes = [], pos = [], uv = [], sway = [], index = [];

  function quad(out, name, x, y, z, w, h, flip, bend) {
    const [fx, fy, fw, fh] = FRAMES[name], u0 = fx / SHEET[0], u1 = (fx + fw) / SHEET[0], v1 = 1 - fy / SHEET[1], v0 = 1 - (fy + fh) / SHEET[1], a = flip ? u1 : u0, b = flip ? u0 : u1, n = out.pos.length / 3;
    out.pos.push(x - w / 2, y, z, x + w / 2, y, z, x + w / 2, y + h, z, x - w / 2, y + h, z);
    out.uv.push(a, v0, b, v0, b, v1, a, v1); out.sway.push(0, 0, bend, bend); out.index.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  function finish(out, parent) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
    geo.setAttribute('sway', new THREE.Float32BufferAttribute(out.sway, 1)); geo.setIndex(out.index);
    const m = new THREE.Mesh(geo, material); m.castShadow = true; m.visible = !!texture.image; meshes.push(m); parent.add(m); return m;
  }
  const empty = () => ({ pos: [], uv: [], sway: [], index: [] });
  const ratio = name => FRAMES[name][3] / FRAMES[name][2];
  return {
    /** Stands a picture on the ground: (x, z) is the middle of its front edge, w its width. */
    add(name, x, z, w, { flip = false, bend = 0 } = {}) { quad({ pos, uv, sway, index }, name, x, 0, z, w, w * ratio(name) * STRETCH, flip, bend); },
    /** The turning sails of the windmill whose body stands at (x, z) with width w; returns the part to rotate. */
    sails(x, z, w) {
      const k = w / FRAMES.mill[2], hubY = FRAMES.mill[3] * 0.604, size = FRAMES.sails[2] * k, frame = new THREE.Group(), hub = new THREE.Group();
      frame.position.set(x, hubY * k * STRETCH, z + 0.06); frame.scale.y = STRETCH; scene.add(frame); frame.add(hub);
      const o = empty(); quad(o, 'sails', 0, -size / 2, 0, size, size, false, 0); finish(o, hub);
      return hub;
    },
    /** A picture that moves on its own, standing on the origin of `parent`. The drawings look to the left. */
    actor(name, w, parent = scene) { const o = empty(); quad(o, name, 0, 0, 0, w, w * ratio(name) * STRETCH, false, 0); return finish(o, parent); },
    build: () => finish({ pos, uv, sway, index }, scene),
  };
}
