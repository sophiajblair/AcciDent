/* =========================================================
   AcciDent — interactive 3D hero (Three.js)
   A dark-green matte Porsche on a turntable in a luxury showroom. Drag to spin.
   Damage "hotspots" track the car in 3D as it rotates.
   Assets (self-hosted so the live demo works offline):
     assets/porsche911.glb "(FREE) Porsche 911 Carrera 4S" by Karol Miklas, CC-BY-SA-4.0 (re-painted)
     assets/studio.hdr     "Studio Small 09", Poly Haven, CC0  (softbox lighting + reflections)
   The showroom itself (walls, light strips, glossy floor, turntable) is built in code below.
   To use a GT3 RS: put its .glb in assets/ and point CAR_URL at it. Body paint is auto-detected
   (a material named paint/body/carpaint, else the biggest non-glass one); set PAINT_MATERIAL to force a name.
   ========================================================= */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";

/* ---- tweakables ---- */
const CAR_URL = "assets/porsche911.glb";
const HDRI_URL = "assets/studio.hdr";
const EXPOSURE = 1.0;        // overall brightness
const REFLECTIONS = Math.min(window.innerWidth, window.innerHeight) > 700;   // mirror-floor reflection of the car (skipped on phones for speed)
const PLATFORM_H = 0.07, PLATFORM_R = 3.5;   // turntable
const PAINT = 0x173a2b;      // body colour: dark racing green
const PAINT_ROUGHNESS = 0.8; // higher = more matte
const PAINT_MATERIAL = "";   // optional: exact name of the body-paint material in your .glb
const AUTO_ROTATE_SPEED = 0.7;

const stage = document.getElementById("heroStage");
const hero = document.getElementById("hero");
const loadingEl = document.getElementById("heroLoading");
const hotspotsEl = document.getElementById("hotspots");
const hintEl = document.getElementById("spinHint");

function fail(msg) {
  console.error("[hero3d]", msg);
  if (loadingEl) loadingEl.textContent = "3D view unavailable on this device";
  setTimeout(() => loadingEl && loadingEl.remove(), 3500);
  if (hintEl) hintEl.hidden = true;
}

function webglOK() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}

async function main() {
  if (!stage || !hero) return;
  if (!webglOK()) return fail("WebGL not supported");

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- renderer / scene / camera ---------- */
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Interactive 3D model of a dark green sports car in a luxury showroom. Drag to rotate it.");
  stage.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);

  /* ---------- luxury showroom (all procedural) ---------- */
  const BG = 0x07080a;
  scene.background = new THREE.Color(BG);
  scene.fog = new THREE.Fog(BG, 15, 38);
  const env = await new RGBELoader().loadAsync(HDRI_URL);       // studio softboxes → reflections on the paint and glass
  env.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = env; scene.environmentIntensity = 0.75;

  const glow = (c) => new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
  const WARM = 0xfff0dc, CYAN = 0x00e5ff;
  const room = new THREE.Group(); scene.add(room);
  // round hall: dark satin walls with vertical fins and glowing light strips
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 10, 96, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.5, metalness: 0.5, side: THREE.BackSide }));
  wall.position.set(0, 5, 0); room.add(wall);
  const finMat = new THREE.MeshStandardMaterial({ color: 0x0a0c0f, roughness: 0.35, metalness: 0.8 }), finGeo = new THREE.BoxGeometry(0.55, 9.4, 0.4);
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2, fin = new THREE.Mesh(finGeo, finMat);
    fin.position.set(Math.sin(a) * 17.6, 4.8, Math.cos(a) * 17.6); fin.lookAt(0, 4.8, 0); room.add(fin);
  }
  [1.0, 3.4, 5.8].forEach((y, k) => {
    for (let j = 0; j < 20; j++) {                              // broken ring of light = architectural strip lighting
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(17.45, 17.45, 0.07, 8, 1, true, (j / 20) * Math.PI * 2, (Math.PI * 2 / 20) * 0.78), glow(k === 1 ? CYAN : WARM));
      seg.position.y = y; seg.material.side = THREE.BackSide; room.add(seg);
    }
  });
  // ceiling with two ring lights above the car
  const ceil = new THREE.Mesh(new THREE.CircleGeometry(18, 64), new THREE.MeshStandardMaterial({ color: 0x0c0e11, roughness: 0.7 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.y = 10; room.add(ceil);
  [[3.8, 7.2], [6.8, 7.8]].forEach(([r, y]) => { const t = new THREE.Mesh(new THREE.TorusGeometry(r, 0.07, 12, 160), glow(WARM)); t.rotation.x = Math.PI / 2; t.position.y = y; room.add(t); });
  // turntable
  const plat = new THREE.Mesh(new THREE.CylinderGeometry(PLATFORM_R, PLATFORM_R + 0.06, PLATFORM_H, 128),
    new THREE.MeshStandardMaterial({ color: 0x0d0e11, metalness: 0.9, roughness: 0.22 }));
  plat.position.y = PLATFORM_H / 2; room.add(plat);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(PLATFORM_R + 0.02, 0.022, 8, 192), glow(CYAN));
  rim.rotation.x = Math.PI / 2; rim.position.y = PLATFORM_H + 0.002; room.add(rim);
  // polished black floor: a translucent dark sheet over a mirrored copy of the car (added once the car exists)
  const fc = document.createElement("canvas"); fc.width = fc.height = 512;
  const fg = fc.getContext("2d"), fgrad = fg.createRadialGradient(256, 256, 0, 256, 256, 256);
  fgrad.addColorStop(0, "#6a6a6a"); fgrad.addColorStop(0.3, "#9a9a9a"); fgrad.addColorStop(0.7, "#eaeaea"); fgrad.addColorStop(1, "#ffffff");
  fg.fillStyle = fgrad; fg.fillRect(0, 0, 512, 512);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(18, 96),
    new THREE.MeshBasicMaterial({ color: 0x040506, transparent: true, alphaMap: new THREE.CanvasTexture(fc), depthWrite: false, fog: false }));
  floor.rotation.x = -Math.PI / 2; floor.renderOrder = 1; room.add(floor);
  // lights: one key from above, two accents from the front
  const key = new THREE.SpotLight(0xffffff, 260, 40, 0.5, 1, 1.6); key.position.set(0, 9, 0.5); key.target.position.set(0, 0, 0); scene.add(key, key.target);
  const accentL = new THREE.SpotLight(0xffe2c2, 110, 40, 0.6, 1, 1.6); accentL.position.set(7, 4, 7); accentL.target.position.set(0, 0.6, 0); scene.add(accentL, accentL.target);
  const accentR = new THREE.SpotLight(0xbfd8ff, 90, 40, 0.6, 1, 1.6); accentR.position.set(-7, 3.5, 6); accentR.target.position.set(0, 0.6, 0); scene.add(accentR, accentR.target);

  /* ---------- car ---------- */
  const draco = new DRACOLoader();
  draco.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.6/");
  const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
  const gltf = await loader.loadAsync(CAR_URL);
  const car = gltf.scene;

  // ---- find the body-paint material, then make the whole car matte ----
  const tris = new Map();
  car.traverse((o) => {
    if (!o.isMesh) return;
    const n = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => tris.set(m, (tris.get(m) || 0) + n));
  });
  const NOT_PAINT = /glass|window|windshield|light|lamp|tyre|tire|rubber|brake|interior|seat|carbon|black|plastic|licen|plate|logo|badge|mirror|grill|exhaust/i;
  const mats = [...tris.keys()];
  const paintMat = mats.find((m) => PAINT_MATERIAL && m.name === PAINT_MATERIAL)
    || mats.find((m) => /paint|body|carpaint|car_paint/i.test(m.name))
    || mats.filter((m) => !NOT_PAINT.test(m.name) && !m.transparent).sort((a, b) => tris.get(b) - tris.get(a))[0];
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  mats.forEach((m) => {
    if (m === paintMat) {
      m.color.set(PAINT); m.metalness = 0.05; m.roughness = PAINT_ROUGHNESS; m.envMapIntensity = 0.9;
      if ("clearcoat" in m) m.clearcoat = 0;                       // no glossy lacquer = matte
    } else if (m.metalness >= 0.6 && !m.transparent) {
      m.color.multiplyScalar(0.25); m.metalness = 0.3; m.roughness = Math.max(m.roughness, 0.65);   // no chrome: satin dark metal
      if ("clearcoat" in m) m.clearcoat = 0;
    }
    // Transmission forces a second full render pass (very slow with a 650k-triangle car): use plain transparency instead.
    if (m.transmission) { m.transmission = 0; m.transparent = true; }
    ["map", "normalMap", "metalnessMap", "roughnessMap"].forEach((k) => { if (m[k]) m[k].anisotropy = maxAniso; });
  });

  // Normalise: long axis along Z, 4.5 m long, standing on the floor, centred
  let box = new THREE.Box3().setFromObject(car), sz = box.getSize(new THREE.Vector3());
  if (sz.x > sz.z) { car.rotation.y = Math.PI / 2; car.updateMatrixWorld(true); box.setFromObject(car); sz = box.getSize(new THREE.Vector3()); }
  car.scale.multiplyScalar(4.5 / sz.z); car.updateMatrixWorld(true);
  box.setFromObject(car);
  const c0 = box.getCenter(new THREE.Vector3());
  car.position.set(car.position.x - c0.x, car.position.y - box.min.y + PLATFORM_H, car.position.z - c0.z);
  car.updateMatrixWorld(true);
  scene.add(car);
  box.setFromObject(car);
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  const L = size.z, W = size.x, H = size.y;

  if (REFLECTIONS) {                                   // mirror image under the glossy floor (shares geometry, so cheap on memory)
    const mirror = car.clone(true);
    mirror.scale.y *= -1; mirror.position.y = -car.position.y;
    scene.add(mirror);
  }

  // Which end is the front? The windscreen sits nearer the nose than the rear window.
  const centreOf = (n) => { const o = car.getObjectByName(n); return o ? new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()) : null; };
  const ws = centreOf("windshield"), wr = centreOf("window_rear");
  const front = ws && wr ? Math.sign(ws.z - wr.z) || 1 : 1;
  const left = front;                       // facing +z, the car's left is +x (and vice-versa)

  // soft contact shadow under the car
  const sc = document.createElement("canvas"); sc.width = sc.height = 256;
  const g = sc.getContext("2d"), grad = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grad.addColorStop(0, "rgba(0,0,0,.95)"); grad.addColorStop(.5, "rgba(0,0,0,.55)"); grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.5, L * 1.1),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false, toneMapped: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.set(centre.x, PLATFORM_H + 0.004, centre.z); shadow.renderOrder = 2;
  scene.add(shadow);

  /* ---------- laser scan plane that sweeps along the car ---------- */
  const scan = new THREE.Group();
  const sw = W * 1.35, sh = H * 1.5;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh),
    new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  const edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-sw / 2, -sh / 2, 0), new THREE.Vector3(sw / 2, -sh / 2, 0), new THREE.Vector3(sw / 2, sh / 2, 0), new THREE.Vector3(-sw / 2, sh / 2, 0)]),
    new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.9 }));
  scan.add(plane, edge); scan.position.set(centre.x, H * 0.5, centre.z); scan.visible = false;
  scene.add(scan);

  /* ---------- controls ---------- */
  const target = new THREE.Vector3(centre.x, H * 0.95, centre.z);  // aim above the car so it sits low in frame (headline room)
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enableDamping = true; controls.dampingFactor = 0.06;
  controls.enablePan = false; controls.enableZoom = true;
  controls.zoomSpeed = 0.6;
  controls.minPolarAngle = 0.95; controls.maxPolarAngle = 1.52;   // never go under the floor
  controls.autoRotate = !reduce; controls.autoRotateSpeed = AUTO_ROTATE_SPEED;
  canvas.style.touchAction = "pan-y";                              // phones: vertical swipe still scrolls the page
  controls.enabled = false;

  // Home camera: front three-quarter view, a bit further away on narrow screens
  const home = new THREE.Vector3();
  function layout() {
    const w = stage.clientWidth || hero.clientWidth, h = stage.clientHeight || hero.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 0.8 ? 52 : camera.aspect < 1.2 ? 40 : 32;
    camera.updateProjectionMatrix();
    controls.minDistance = L * 0.85; controls.maxDistance = L * 2.4;
    const dist = L * (camera.aspect < 0.8 ? 1.9 : camera.aspect < 1.2 ? 1.55 : 1.22);
    home.set(centre.x + dist * 0.62 * left, H * 1.05, centre.z + dist * 0.78 * front);
    home.sub(target).setLength(dist).add(target);
  }
  layout();
  new ResizeObserver(layout).observe(stage);

  /* ---------- damage hotspots (HTML chips pinned to 3D points) ---------- */
  const spots = [
    { kind: "warn", text: "Scratch · 94%", p: new THREE.Vector3(centre.x + left * W * 0.5, H * 0.46, centre.z + front * L * 0.06), n: new THREE.Vector3(left, 0, 0) },
    { kind: "bad", text: "Dent · 91%", p: new THREE.Vector3(centre.x - left * W * 0.47, H * 0.5, centre.z + front * L * 0.3), n: new THREE.Vector3(-left, 0, 0) },
    { kind: "ok", text: "No damage · 98%", p: new THREE.Vector3(centre.x, H * 0.62, centre.z + front * L * 0.27), n: new THREE.Vector3(0, 1, 0) },
  ].map((s) => {
    const el = document.createElement("div");
    el.className = "hotspot"; el.dataset.kind = s.kind;
    el.innerHTML = `<i></i><span>${s.text}</span>`;
    hotspotsEl.appendChild(el);
    return { ...s, el, v: new THREE.Vector3(), d: new THREE.Vector3() };
  });
  function updateSpots(show) {
    const w = stage.clientWidth, h = stage.clientHeight;
    spots.forEach((s) => {
      s.v.copy(s.p).project(camera);
      s.d.copy(camera.position).sub(s.p).normalize();
      const facing = s.n.dot(s.d);                              // >0 when that side of the car faces the camera
      const a = show ? THREE.MathUtils.smoothstep(facing, 0.08, 0.4) * (s.v.z < 1 ? 1 : 0) : 0;
      s.el.style.opacity = a.toFixed(2);
      s.el.style.transform = `translate(${((s.v.x * 0.5 + 0.5) * w).toFixed(1)}px,${((-s.v.y * 0.5 + 0.5) * h).toFixed(1)}px)`;
    });
  }

  /* ---------- interaction ---------- */
  let idleTimer = 0;
  controls.addEventListener("start", () => {
    controls.autoRotate = false; clearTimeout(idleTimer);
    hintEl && hintEl.classList.add("gone");
  });
  controls.addEventListener("end", () => {
    clearTimeout(idleTimer);
    if (!reduce) idleTimer = setTimeout(() => { controls.autoRotate = true; }, 4500);
  });
  // keyboard-friendly rotate buttons
  const nudge = (deg) => {
    controls.autoRotate = false;
    const off = camera.position.clone().sub(controls.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(deg));
    camera.position.copy(controls.target).add(off);
    hintEl && hintEl.classList.add("gone");
  };
  document.getElementById("spinLeft")?.addEventListener("click", () => nudge(35));
  document.getElementById("spinRight")?.addEventListener("click", () => nudge(-35));

  /* ---------- render loop (paused when the hero is off-screen) ---------- */
  const t0 = performance.now(), INTRO = reduce ? 1 : 3200;
  const startPos = new THREE.Vector3();
  { const off = home.clone().sub(target).applyAxisAngle(new THREE.Vector3(0, 1, 0), -1.5); off.multiplyScalar(1.5); off.y += H * 0.5; startPos.copy(target).add(off); }
  let raf = 0, visible = true, introDone = false;
  const ease = (t) => 1 - Math.pow(1 - t, 4);

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const k = Math.min(1, (now - t0) / INTRO);
    if (!introDone) {
      camera.position.lerpVectors(startPos, home, ease(k));
      camera.lookAt(target);
      if (k >= 1) { introDone = true; controls.enabled = true; controls.update(); }
    } else controls.update();

    // laser sweep (rear → front), starts after the intro
    if (introDone && !reduce) {
      const ph = ((now - t0 - INTRO) / 1000) % 6.5 / 4.5;       // 4.5 s sweep, 2 s pause
      scan.visible = ph < 1;
      if (scan.visible) {
        scan.position.z = centre.z + front * (-L * 0.62 + ph * L * 1.24);
        const f = Math.sin(Math.PI * ph); plane.material.opacity = 0.18 * f; edge.material.opacity = 0.9 * f;
      }
    }
    updateSpots(introDone);
    renderer.render(scene, camera);
  }

  function start() { if (!raf) raf = requestAnimationFrame(frame); }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  new IntersectionObserver((e) => { visible = e[0].isIntersecting; visible && !document.hidden ? start() : stop(); }, { threshold: 0.02 }).observe(hero);
  document.addEventListener("visibilitychange", () => { document.hidden ? stop() : visible && start(); });

  // ready!
  stage.classList.add("ready");
  loadingEl && loadingEl.remove();
  start();
}

main().catch((e) => fail(e));
