// The 3D study: a white massing model under a real sun, with a sun-path diagram drawn over it.
// Scene frame: x = east, y = up, z = south (metres). Analysis frame (e, n, u) maps to (x, y, z) = (e, u, -n).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { boxRing } from './osm.js';

const D = Math.PI / 180;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Sky colours by solar altitude: [altitude, zenith, horizon]
const SKY = [
  [-18, '#101a2b', '#22324a'],
  [-8, '#172440', '#33405e'],
  [-3, '#27324D', '#8A6E77'],
  [0, '#3D5379', '#E8A77A'],
  [4, '#5878A6', '#F4C998'],
  [10, '#6290C6', '#E3E4DC'],
  [25, '#4F86C6', '#CFE0EE'],
  [60, '#3F7BC2', '#C8DDEF'],
];
const hex = c => new THREE.Color(c);
export function skyColours(alt) {
  let i = 0;
  while (i < SKY.length - 2 && alt > SKY[i + 1][0]) i++;
  const [a0, z0, h0] = SKY[i], [a1, z1, h1] = SKY[i + 1];
  const t = clamp((alt - a0) / (a1 - a0), 0, 1);
  return { zenith: hex(z0).lerp(hex(z1), t), horizon: hex(h0).lerp(hex(h1), t) };
}

// Approximate colour of sunlight at the ground, warmer as the sun gets lower.
export function sunWarmth(alt) {
  const k = alt <= 0 ? 1900 : alt < 4 ? lerp(1900, 2800, alt / 4) : alt < 15 ? lerp(2800, 4300, (alt - 4) / 11) : alt < 40 ? lerp(4300, 5600, (alt - 15) / 25) : 5800;
  const t = k / 100;
  let r = 255, g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755), b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  return new THREE.Color(clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255);
}

export function createScene(stage, opts = {}) {
  const canvas = stage.querySelector('canvas');
  const labels = stage.querySelector('.labels');
  const small = Math.min(innerWidth, innerHeight) < 600;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xdde6ee, 300, 900);
  const camera = new THREE.PerspectiveCamera(36, 1, 1, 9000);
  camera.position.set(-180, 190, 240);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.maxPolarAngle = 86 * D;
  controls.minDistance = 25;
  controls.screenSpacePanning = false;
  controls.zoomToCursor = true;

  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(small ? 2048 : 4096, small ? 2048 : 4096);
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.35;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xbfd6ee, 0xb7ada0, 0.9);
  scene.add(hemi);

  // Materials. The model is white card; shade falls blue from the sky light.
  const M = {
    ground: new THREE.MeshStandardMaterial({ color: 0xd9dbd3, roughness: 1 }),
    outer: new THREE.MeshStandardMaterial({ color: 0xcfd2cb, roughness: 1 }),
    road: new THREE.MeshStandardMaterial({ color: 0xc4c7c1, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    path: new THREE.MeshStandardMaterial({ color: 0xcdd0c9, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    building: new THREE.MeshStandardMaterial({ color: 0xf1f1ec, roughness: 0.82 }),
    estimate: new THREE.MeshStandardMaterial({ color: 0xe9e8e2, roughness: 0.9 }),
    box: new THREE.MeshStandardMaterial({ color: 0xf4efe2, roughness: 0.85 }),
    tree: new THREE.MeshStandardMaterial({ color: 0xa9b59d, roughness: 1 }),
    edge: new THREE.LineBasicMaterial({ color: 0x3b434c, transparent: true, opacity: 0.32 }),
    edgeDash: new THREE.LineDashedMaterial({ color: 0x3b434c, transparent: true, opacity: 0.55, dashSize: 1.1, gapSize: 0.9 }),
    edgeSel: new THREE.LineBasicMaterial({ color: 0xd88a00 }),
    path0: new THREE.MeshBasicMaterial({ color: 0xf2a818, fog: false }),
    pathFaint: new THREE.LineBasicMaterial({ color: 0x2c3a4a, transparent: true, opacity: 0.38, fog: false }),
    hourDot: new THREE.MeshBasicMaterial({ color: 0xf2a818, fog: false }),
    sunDisk: new THREE.MeshBasicMaterial({ color: 0xfff1c9, fog: false }),
    ring: new THREE.LineBasicMaterial({ color: 0x2c3a4a, transparent: true, opacity: 0.5 }),
    boundary: new THREE.LineDashedMaterial({ color: 0x2c3a4a, transparent: true, opacity: 0.45, dashSize: 3, gapSize: 3 }),
    rayLit: new THREE.LineBasicMaterial({ color: 0xf2a818, fog: false }),
    rayShade: new THREE.LineDashedMaterial({ color: 0x4e6a8f, dashSize: 1.2, gapSize: 1.2, fog: false }),
    spotA: new THREE.MeshBasicMaterial({ color: 0x1e2328 }),
    spotB: new THREE.MeshBasicMaterial({ color: 0x4e6a8f }),
  };

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { zenith: { value: new THREE.Color(0x4f86c6) }, horizon: { value: new THREE.Color(0xcfe0ee) } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; }',
    fragmentShader: 'uniform vec3 zenith; uniform vec3 horizon; varying vec3 vDir; void main(){ float h = clamp(vDir.y, 0.0, 1.0); gl_FragColor = vec4(mix(horizon, zenith, pow(h, 0.55)), 1.0);\n#include <colorspace_fragment>\n}',
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), skyMat);
  skyDome.renderOrder = -1;
  scene.add(skyDome);

  const world = new THREE.Group(), diagram = new THREE.Group(), spotsG = new THREE.Group();
  scene.add(world, diagram, spotsG);
  const pickables = [];
  const meshes = new Map();
  let radius = 200, selectedId = null, ground = null;
  let labelItems = []; // {pos: Vector3, el, cls}
  let needs = true;
  const invalidate = () => { needs = true; };

  function disposeGroup(g) {
    g.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    g.clear();
  }

  function buildingGeometry(outer, holes, h0, h1) {
    const shape = new THREE.Shape(outer.map(([e, n]) => new THREE.Vector2(e, n)));
    for (const h of holes || []) shape.holes.push(new THREE.Path(h.map(([e, n]) => new THREE.Vector2(e, n))));
    const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.3, h1 - h0), bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, h0, 0);
    return g;
  }

  function addSolid(id, geom, mat, dashed, kind) {
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData = { id, kind };
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom, 25), dashed ? M.edgeDash : M.edge);
    if (dashed) edges.computeLineDistances();
    edges.userData.dashed = dashed;
    mesh.add(edges);
    world.add(mesh);
    pickables.push(mesh);
    meshes.set(id, mesh);
    return mesh;
  }

  function roadGeometry(roads, filter) {
    const pos = [], idx = [];
    for (const r of roads) {
      if (!filter(r)) continue;
      const w = r.width / 2;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [e0, n0] = r.pts[i], [e1, n1] = r.pts[i + 1];
        const dx = e1 - e0, dy = n1 - n0, L = Math.hypot(dx, dy) || 1;
        const ox = -dy / L * w, oy = dx / L * w, ex = dx / L * w, ey = dy / L * w;
        const b = pos.length / 3;
        pos.push(e0 + ox - ex, 0, -(n0 + oy - ey), e0 - ox - ex, 0, -(n0 - oy - ey), e1 - ox + ex, 0, -(n1 - oy + ey), e1 + ox + ex, 0, -(n1 + oy + ey));
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // normals may point down depending on winding; force up
    const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    return g;
  }

  function circleLine(r, mat, y = 0.08, seg = 180) {
    const pts = [];
    for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2; pts.push(new THREE.Vector3(Math.sin(a) * r, y, -Math.cos(a) * r)); }
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
    if (mat.isLineDashedMaterial) l.computeLineDistances();
    return l;
  }

  function setArea(area, buildings, boxes) {
    disposeGroup(world);
    pickables.length = 0; meshes.clear();
    radius = area.radius;
    const R = radius * 1.25;
    ground = new THREE.Mesh(new THREE.CircleGeometry(R, 128), M.ground);
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.userData = { kind: 'ground' };
    world.add(ground); pickables.push(ground);
    const outer = new THREE.Mesh(new THREE.RingGeometry(R, R * 5, 128, 1), M.outer);
    outer.rotation.x = -Math.PI / 2; outer.position.y = -0.05; outer.receiveShadow = true;
    world.add(outer);
    const big = r => r.width >= 4;
    const rg = new THREE.Mesh(roadGeometry(area.roads || [], big), M.road); rg.receiveShadow = true; rg.position.y = 0.02;
    const pg = new THREE.Mesh(roadGeometry(area.roads || [], r => !big(r)), M.path); pg.receiveShadow = true; pg.position.y = 0.01;
    world.add(rg, pg);
    world.add(circleLine(radius, M.boundary, 0.12, 240));
    for (const b of buildings) addSolid(b.id, buildingGeometry(b.outer, b.holes, b.minHeight || 0, b.height), b.source === 'estimate' && !b.edited ? M.estimate : M.building, b.source === 'estimate' && !b.edited, 'building');
    for (const x of boxes) addSolid(x.id, buildingGeometry(boxRing(x), [], x.kind === 'tree' ? Math.min(x.trunk ?? 2, x.h - 0.5) : 0, x.h), x.kind === 'tree' ? M.tree : M.box, false, 'box');
    // fit sun shadow camera to the area
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -R; sc.right = sc.top = R; sc.near = 1; sc.far = R * 6;
    sc.updateProjectionMatrix();
    controls.maxDistance = R * 4.5;
    setSelected(selectedId);
    invalidate();
  }

  function setSelected(id) {
    selectedId = id;
    for (const [mid, mesh] of meshes) {
      const edges = mesh.children[0];
      edges.material = mid === id ? M.edgeSel : edges.userData.dashed ? M.edgeDash : M.edge;
    }
    invalidate();
  }

  // Sun: v is the scene-frame unit vector toward the sun.
  let sunV = new THREE.Vector3(0, 1, 0), sunAlt = 45, center = new THREE.Vector3();
  function setSun(v, alt) {
    sunV.set(v.x, v.y, v.z); sunAlt = alt;
    const lit = smooth(-0.6, 3, alt);
    const R = radius * 1.25;
    sun.position.copy(center).addScaledVector(sunV, R * 3);
    sun.target.position.copy(center);
    sun.color.copy(sunWarmth(alt));
    sun.intensity = 2.9 * lit;
    sun.castShadow = lit > 0.01;
    const sky = skyColours(alt);
    const day = smooth(-8, 8, alt);
    hemi.color.copy(sky.zenith).lerp(new THREE.Color(0xbfd6ee), 0.35 * day).lerp(new THREE.Color(0x7d93bd), 1 - day);
    hemi.groundColor.set(0x9e968b).lerp(new THREE.Color(0x3a4252), 1 - day);
    hemi.intensity = lerp(0.75, 1.3, day);
    M.edge.color.set(day > 0.5 ? 0x3b434c : 0xaab6c4); M.edgeDash.color.copy(M.edge.color);
    M.edge.opacity = lerp(0.5, 0.32, day);
    renderer.toneMappingExposure = lerp(0.8, 1.05, day);
    scene.fog.color.copy(sky.horizon);
    skyMat.uniforms.zenith.value.copy(sky.zenith); skyMat.uniforms.horizon.value.copy(sky.horizon);
    stage.style.setProperty('--sky-z', '#' + sky.zenith.getHexString());
    stage.style.setProperty('--sky-h', '#' + sky.horizon.getHexString());
    stage.dataset.night = alt < -3 ? 'true' : 'false';
    sunDisk.visible = alt > -1;
    placeSunDisk();
    invalidate();
  }

  // Sun-path diagram: today's arc, the solstice arcs for reference, hour marks, compass ring.
  let domeR = 120, today = [], sunDisk, rayLine;
  sunDisk = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), M.sunDisk);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffd27a, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
  sunDisk.add(glow); glow.scale.set(9, 9, 1);
  scene.add(sunDisk);

  function glowTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,240,200,.55)'); gr.addColorStop(1, 'rgba(255,220,150,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  function placeSunDisk() {
    sunDisk.position.copy(center).addScaledVector(sunV, domeR);
    sunDisk.scale.setScalar(domeR / 45);
  }

  const toV = (v, r) => new THREE.Vector3(v.x * r, v.y * r, v.z * r).add(center);

  function setDiagram({ path, hours, refs, origin }) {
    disposeGroup(diagram);
    if (origin) center.set(origin.e, 0, -origin.n);
    domeR = clamp(radius * 0.75, 60, 160);
    // compass ring and ticks
    diagram.add(circleLine(domeR, M.ring, 0.15, 240).translateX(center.x).translateZ(center.z));
    const tick = [];
    for (let a = 0; a < 360; a += 15) {
      const s = Math.sin(a * D), c = -Math.cos(a * D), r0 = domeR - (a % 90 ? 3 : 7);
      tick.push(new THREE.Vector3(center.x + s * r0, 0.15, center.z + c * r0), new THREE.Vector3(center.x + s * domeR, 0.15, center.z + c * domeR));
    }
    diagram.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tick), M.ring));
    // reference arcs (solstices)
    for (const r of refs || []) {
      if (r.length < 2) continue;
      diagram.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(r.map(v => toV(v, domeR))), M.pathFaint));
    }
    // today's arc as a thin tube so it reads at any zoom
    today = path || [];
    if (today.length > 1) {
      const curve = new THREE.CatmullRomCurve3(today.map(v => toV(v, domeR)));
      diagram.add(new THREE.Mesh(new THREE.TubeGeometry(curve, Math.min(400, today.length * 2), domeR / 260, 6, false), M.path0));
    }
    const dotG = new THREE.SphereGeometry(domeR / 110, 12, 8);
    labelItems = labelItems.filter(l => { if (l.cls === 'hour' || l.cls === 'compass') { l.el.remove(); return false; } return true; });
    for (const h of hours || []) {
      const p = toV(h.v, domeR);
      const dot = new THREE.Mesh(dotG, M.hourDot); dot.position.copy(p); diagram.add(dot);
      if (h.label) addLabel(p.clone().add(new THREE.Vector3(0, domeR * 0.035, 0)), h.label, 'hour');
    }
    for (const [a, t] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']]) addLabel(new THREE.Vector3(center.x + Math.sin(a * D) * (domeR + 9), 0.2, center.z - Math.cos(a * D) * (domeR + 9)), t, 'compass');
    placeSunDisk();
    invalidate();
  }

  function addLabel(pos, text, cls) {
    const el = document.createElement('span');
    el.className = 'lab ' + cls; el.textContent = text; el.setAttribute('aria-hidden', 'true');
    labels.appendChild(el);
    labelItems.push({ pos, el, cls, text });
  }

  // Spots: a stem and a disc on the surface, lettered.
  function setSpots(spots, rays) {
    disposeGroup(spotsG);
    labelItems = labelItems.filter(l => { if (l.cls.startsWith('mk')) { l.el.remove(); return false; } return true; });
    for (const key of ['A', 'B']) {
      const s = spots[key]; if (!s) continue;
      const p = new THREE.Vector3(s.e, s.h, -s.n);
      const nrm = s.normal ? new THREE.Vector3(s.normal[0], s.normal[2], -s.normal[1]) : new THREE.Vector3(0, 1, 0);
      const mat = key === 'A' ? M.spotA : M.spotB;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1.1, 32), mat);
      disc.position.copy(p).addScaledVector(nrm, 0.08);
      disc.lookAt(disc.position.clone().add(nrm));
      const ringM = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.9, 40), mat);
      ringM.position.copy(disc.position); ringM.quaternion.copy(disc.quaternion);
      const stemEnd = p.clone().addScaledVector(nrm, 4.5).add(new THREE.Vector3(0, s.normal ? 2 : 3, 0));
      const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([disc.position, stemEnd]), key === 'A' ? new THREE.LineBasicMaterial({ color: 0x1e2328 }) : new THREE.LineBasicMaterial({ color: 0x4e6a8f }));
      spotsG.add(disc, ringM, stem);
      addLabel(stemEnd, key, 'mk mk' + key);
      const r = rays && rays[key];
      if (r && r.state !== 'night' && r.state !== 'behind') {
        const from = p.clone().addScaledVector(nrm, 0.3);
        let dist = domeR * 1.4;
        if (r.state === 'blocked') { ray.set(from, sunV); const hit = ray.intersectObjects(pickables.filter(o => o.userData.kind !== 'ground'), false)[0]; dist = hit ? hit.distance : 30; }
        const end = from.clone().addScaledVector(sunV, dist);
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([from, end]), r.state === 'sun' ? M.rayLit : M.rayShade);
        if (r.state !== 'sun') line.computeLineDistances();
        spotsG.add(line);
      }
    }
    invalidate();
  }

  /* ---------- picking ---------- */
  const ray = new THREE.Raycaster();
  function pickNDC(x, y) {
    ray.setFromCamera(new THREE.Vector2(x, y), camera);
    const hit = ray.intersectObjects(pickables, false)[0];
    if (!hit) return null;
    const o = hit.object, p = hit.point;
    let nrm = null;
    if (hit.face && o.userData.kind !== 'ground') {
      nrm = hit.face.normal.clone().transformDirection(o.matrixWorld);
    }
    return { kind: o.userData.kind, id: o.userData.id, e: p.x, n: -p.z, u: p.y, normal: nrm ? [nrm.x, -nrm.z, nrm.y] : null };
  }
  function pickClient(cx, cy) {
    const r = canvas.getBoundingClientRect();
    return pickNDC((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  }
  let down = null;
  canvas.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener('pointerup', e => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved < 6 && performance.now() - down.t < 600 && e.button === 0) opts.onPick && opts.onPick(pickClient(e.clientX, e.clientY));
    down = null;
  });

  /* ---------- keyboard camera ---------- */
  function orbit(dAz, dEl) {
    const off = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(off);
    sph.theta += dAz; sph.phi = clamp(sph.phi + dEl, 0.08, controls.maxPolarAngle);
    off.setFromSpherical(sph); camera.position.copy(controls.target).add(off);
    camera.lookAt(controls.target); invalidate();
  }
  function pan(dx, dz) {
    const fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, camera.up).normalize();
    const k = camera.position.distanceTo(controls.target) * 0.06;
    const m = right.multiplyScalar(dx * k).add(fwd.multiplyScalar(dz * k));
    camera.position.add(m); controls.target.add(m); invalidate();
  }
  function dolly(f) {
    const off = camera.position.clone().sub(controls.target);
    const len = clamp(off.length() * f, controls.minDistance, controls.maxDistance);
    camera.position.copy(controls.target).add(off.setLength(len)); invalidate();
  }
  function view(name) {
    const R = radius * 1.25, t = controls.target;
    const preset = { south: [0, 0.55, 1], north: [0, 0.55, -1], top: [0, 1, 0.02], sun: null }[name];
    if (name === 'sun') {
      const d = sunV.y > 0.02 ? sunV.clone() : new THREE.Vector3(0, 1, 0.02);
      camera.position.copy(t).addScaledVector(d.normalize(), R * 4.2);
    } else {
      camera.position.copy(t).add(new THREE.Vector3(...preset).normalize().multiplyScalar(R * 2.2));
    }
    camera.lookAt(t); invalidate();
  }
  function frame(e, n) {
    const R = radius * 1.25;
    controls.target.set(e || 0, 0, -(n || 0));
    camera.position.set(controls.target.x - R * 0.85, R * 0.62, controls.target.z + R * 1.3);
    camera.lookAt(controls.target); invalidate();
  }

  /* ---------- loop ---------- */
  const v3 = new THREE.Vector3();
  function placeLabels() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    for (const l of labelItems) {
      v3.copy(l.pos).project(camera);
      const vis = v3.z < 1 && v3.x > -1.1 && v3.x < 1.1 && v3.y > -1.1 && v3.y < 1.1;
      l.el.style.visibility = vis ? 'visible' : 'hidden';
      l.sx = (v3.x + 1) / 2 * w; l.sy = (1 - v3.y) / 2 * h; l.vis = vis;
      l.el.style.transform = `translate(${l.sx.toFixed(1)}px,${l.sy.toFixed(1)}px)`;
    }
  }
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix(); invalidate();
  }
  new ResizeObserver(resize).observe(stage);
  controls.addEventListener('change', invalidate);
  function loop() {
    controls.update();
    if (needs) {
      needs = false;
      const dist = camera.position.distanceTo(controls.target);
      scene.fog.near = dist * 1.3 + radius * 0.6; scene.fog.far = dist * 3.4 + radius * 3;
      skyDome.position.copy(camera.position);
      renderer.render(scene, camera); placeLabels(); opts.onRender && opts.onRender(); }
    requestAnimationFrame(loop);
  }
  resize(); requestAnimationFrame(loop);

  // Composite the sky, the model and the labels into one canvas for export.
  function snapshot(scale = 1) {
    skyDome.position.copy(camera.position);
    renderer.render(scene, camera); placeLabels();
    const w = canvas.width, h = canvas.height, k = w / canvas.clientWidth;
    const c = document.createElement('canvas'); c.width = w * scale; c.height = h * scale;
    const g = c.getContext('2d'); g.scale(scale, scale);
    const sky = skyColours(sunAlt), gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#' + sky.zenith.getHexString()); gr.addColorStop(1, '#' + sky.horizon.getHexString());
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.drawImage(canvas, 0, 0);
    const font = getComputedStyle(document.body).fontFamily;
    for (const l of labelItems) {
      if (!l.vis) continue;
      const size = (l.cls.startsWith('mk') ? 15 : l.cls === 'compass' ? 13 : 11) * k;
      g.font = `600 ${size}px ${font}`; g.textAlign = 'center'; g.textBaseline = 'bottom';
      g.fillStyle = l.cls === 'hour' ? '#6b4a00' : '#1e2328';
      if (l.cls.startsWith('mk')) {
        g.fillStyle = l.cls === 'mk mkB' ? '#4e6a8f' : '#1e2328';
        g.beginPath(); g.arc(l.sx * k, l.sy * k - 12 * k, 11 * k, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(l.text, l.sx * k, l.sy * k - 12 * k);
      } else g.fillText(l.text, l.sx * k, l.sy * k - 3 * k);
    }
    return c;
  }

  return {
    setArea, setSelected, setSun, setDiagram, setSpots, frame, view, orbit, pan, dolly,
    pickNDC, snapshot, invalidate, resize,
    get camera() { return camera; },
    get canvas() { return canvas; },
    controlsTarget: () => ({ e: controls.target.x, n: -controls.target.z }),
  };
}
