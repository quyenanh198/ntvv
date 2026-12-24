// Bức vẽ trang trại trải trên mặt đất. Camera luôn nhìn một hướng nên nhà và cây trong tranh trông như đang đứng.
export function createPicture({ THREE, scene, time, bounds: [x0, z0, x1, z1], ground, lane }) {
  const w = x1 - x0, d = z1 - z0;
  const plane = (material, y) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
    m.rotation.x = -Math.PI / 2; m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); scene.add(m); return m;
  };
  const picture = plane(new THREE.MeshBasicMaterial({ color: 0xffffff }), 0.012); picture.visible = false;
  new THREE.TextureLoader().load('assets/farm-pack/map.webp', texture => {
    texture.encoding = THREE.sRGBEncoding; texture.anisotropy = 4;
    picture.material.map = texture; picture.material.needsUpdate = true; picture.visible = true;
  });
  picture.material.onBeforeCompile = sh => {
    sh.uniforms.uTime = time; sh.uniforms.uGround = { value: new THREE.Color(ground) }; sh.uniforms.uLane = { value: new THREE.Color(lane.color) }; sh.uniforms.uSize = { value: new THREE.Vector2(w, d) };
    sh.fragmentShader = `uniform float uTime; uniform vec3 uGround, uLane; uniform vec2 uSize;
      // Bicubic (Catmull-Rom) reading in five taps: the picture stays crisp when the camera is close.
      vec3 crisp(sampler2D t, vec2 uv, vec2 size) {
        vec2 p = uv * size, c = floor(p - 0.5) + 0.5, f = p - c;
        vec2 a = f * (-0.5 + f * (1.0 - 0.5 * f)), b = 1.0 + f * f * (-2.5 + 1.5 * f), e = f * (0.5 + f * (2.0 - 1.5 * f)), g = f * f * (-0.5 + 0.5 * f), m = b + e;
        vec2 near = (c - 1.0) / size, mid = (c + e / m) / size, far = (c + 2.0) / size;
        vec4 sum = vec4(texture2D(t, vec2(mid.x, near.y)).rgb, 1.0) * m.x * a.y + vec4(texture2D(t, vec2(near.x, mid.y)).rgb, 1.0) * a.x * m.y
          + vec4(texture2D(t, mid).rgb, 1.0) * m.x * m.y + vec4(texture2D(t, vec2(far.x, mid.y)).rgb, 1.0) * g.x * m.y + vec4(texture2D(t, vec2(mid.x, far.y)).rgb, 1.0) * m.x * g.y;
        return max(sum.rgb / sum.a, 0.0);
      }
    ` + sh.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP
      vec3 seen = texture2D(map, vUv).rgb;
      float water = smoothstep(0.08, 0.2, seen.b - seen.r); // the only blue-green in the picture: let it ripple
      vec2 uv = vUv + water * vec2(sin(uTime * 1.7 + vUv.y * 420.0), cos(uTime * 1.3 + vUv.x * 260.0)) * vec2(0.0011, 0.0009);
      diffuseColor.rgb = crisp(map, uv, vec2(textureSize(map, 0)));
      vec2 rim = min(vUv, 1.0 - vUv) * uSize; // melt into the plain ground around it
      diffuseColor.rgb = mix(mix(uLane, uGround, smoothstep(-0.12, 0.12, abs(vUv.x * uSize.x - ${(lane.x - x0).toFixed(2)}) - ${(lane.w / 2).toFixed(2)})), diffuseColor.rgb, smoothstep(0.0, 1.8, min(rim.x, rim.y)));
    #endif`);
  };
  plane(new THREE.ShadowMaterial({ color: 0x24330c, opacity: 0.3, depthWrite: false }), 0.024).receiveShadow = true;
  return picture;
}
