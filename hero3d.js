/* =========================================================
   AcciDent — interactive 3D hero (Three.js)
   A glossy oak-green Porsche (gloss-black wheels, yellow calipers) in a concrete gallery showroom. Drag to spin.
   Damage "hotspots" track the car in 3D as it rotates.
   Assets (self-hosted so the live demo works offline):
     assets/porsche911.glb "(FREE) Porsche 911 Carrera 4S" by Karol Miklas, CC-BY-SA-4.0 (re-painted)
     assets/defender/      "Defender" by Parth (sketchfab.com/khatriparth), CC-BY-4.0 (re-painted, re-materialed)
   The showroom itself (concrete walls, beams, track lights, polished floor) is built in code below,
   and the car's reflections are rendered from that same room, so the paint and glass mirror the gallery.
   More cars: add them to CARS below; a switcher under the headline flips between them. Body paint is
   auto-detected (a material named paint/body/carpaint, else the biggest non-glass one).
   ========================================================= */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

/* ---- tweakables ---- */
// The cars you can flip between. The first one loads straight away; the others load when picked,
// and only appear in the switcher if their .glb is actually in assets/.
//   length: real length in metres (the model is scaled to it)   front: 1 or -1 to force which end is the nose (0 = detect)
//   plate: custom number-plate text (blank = keep the model's own plate)   paintMaterial: force the body-paint material by name
const CARS = [
  { id: "911", label: "911", url: "assets/porsche911.glb", length: 4.5, style: "porsche", alt: "glossy dark green Porsche 911 in a concrete gallery showroom" },
  { id: "defender", label: "Defender", url: "assets/defender/scene.gltf", length: 5.02, style: "defender", plate: "DEMIRSMELLS", front: 0, paintMaterial: "main_car_color",
    alt: "white Land Rover Defender with the number plate DEMIRSMELLS in a concrete gallery showroom" },
];
const EXPOSURE = 1.0;        // overall brightness
const REFLECTIONS = Math.min(window.innerWidth, window.innerHeight) > 700;   // mirror-floor reflection of the car (skipped on phones for speed)
const PLATFORM_H = 0;        // the car sits straight on the floor (no turntable)
const PAINT = 0x2b5444;      // body colour: deep oak-green metallic
const PAINT_FINISH = "gloss"; // "gloss" (metallic paint under clear coat) or "matte" (satin wrap)
const CALIPERS = 0xf2c000;   // brake calipers: Porsche yellow
const DEFENDER_PAINT = 0xe6eae4; // Defender body: Fuji white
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
  canvas.setAttribute("aria-label", "Interactive 3D model of a glossy dark green sports car in a concrete gallery showroom. Drag to rotate it.");
  stage.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);

  /* ---------- concrete gallery showroom (all procedural) ----------
     Board-formed concrete walls washed with light from a cove at the top and a reveal at the floor,
     a concrete ceiling with a pale central beam and perimeter soffits, black track lights,
     and a polished grey concrete floor that reflects the room and the car. */
  scene.background = new THREE.Color(0x2a2a2a);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const RW = 22, RD = 22, RH = 5.4;                             // room width (x), depth (z), ceiling height
  const room = new THREE.Group(); scene.add(room);

  // seeded random so the concrete looks the same on every load
  const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // paints a concrete texture: cloudy tone, board-form bands and seams, tie holes, rain streaks, grain, baked light
  function concrete(w, h, { base, seed, rows = 0, cols = 0, ties = false, streaks = 0, blotch = 0.1, grain = 16, light = () => 1, seamsU = [] }) {
    const r = rng(seed), c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d");
    g.fillStyle = `rgb(${base})`; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 320; i++) {
      const x = r() * w, y = r() * h, rad = (0.02 + r() * 0.16) * w, col = r() < 0.55 ? "45,42,38" : "225,221,214", a = blotch * r();
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    for (let i = 0; i < rows; i++) { g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${0.03 + r() * 0.05})` : `rgba(255,255,255,${0.02 + r() * 0.04})`; g.fillRect(0, (i * h) / rows, w, h / rows); }
    for (let i = 0; i < streaks; i++) {
      const x = r() * w, y0 = rows ? (Math.floor(r() * rows) * h) / rows : r() * h, len = (0.05 + r() * 0.5) * h, sw = 2 + r() * 14;
      const gr = g.createLinearGradient(0, y0, 0, y0 + len);
      gr.addColorStop(0, `rgba(35,32,28,${0.04 + r() * 0.1})`); gr.addColorStop(1, "rgba(35,32,28,0)");
      g.fillStyle = gr; g.fillRect(x, y0, sw, len);
    }
    const line = (x0, y0, x1, y1, col, lw) => { g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
    for (let i = 1; i < rows; i++) { const y = (i * h) / rows; line(0, y, w, y, "rgba(28,26,23,.32)", 1.4); line(0, y + 2, w, y + 2, "rgba(255,255,255,.07)", 1); }
    for (let i = 1; i < cols; i++) { const x = (i * w) / cols; line(x, 0, x, h, "rgba(28,26,23,.3)", 1.2); }
    seamsU.forEach((u) => line(u * w, 0, u * w, h, "rgba(20,20,20,.6)", 2));
    if (ties) for (let i = 0; i < rows; i++) for (let j = 0; j < cols * 5; j++) {
      if (r() < 0.7) continue;
      g.fillStyle = `rgba(22,20,18,${0.12 + r() * 0.2})`; g.beginPath();
      g.arc(((j + 0.5) * w) / (cols * 5) + (r() - 0.5) * 6, ((i + 0.5) * h) / rows + (r() - 0.5) * 4, 1.4 + r() * 1.4, 0, 7); g.fill();
    }
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4, n = (r() - 0.5) * grain, L = light(x / w, y / h);
      d[k] = (d[k] + n) * L; d[k + 1] = (d[k + 1] + n) * L; d[k + 2] = (d[k + 2] + n) * L;   // Uint8Clamped clamps for us
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
    return t;
  }
  const edgeOf = (u) => Math.abs(u - 0.5) * 2;                    // 0 in the middle → 1 at the sides

  // walls: bright cove wash at the top, a glow grazing up from the floor, darker towards the corners
  const wallTex = concrete(2048, 512, {
    base: "138,134,127", seed: 7, rows: 5, cols: 2, ties: true, streaks: 260, blotch: 0.13,
    light: (u, v) => (0.8 + 0.55 * Math.exp(-v / 0.06) + 0.6 * Math.exp(-(1 - v) / 0.2)) * (1 - 0.32 * edgeOf(u) ** 2.5),
  });
  const wallMat = new THREE.MeshBasicMaterial({ map: wallTex });
  [[0, -RD / 2, 0], [0, RD / 2, Math.PI], [-RW / 2, 0, Math.PI / 2], [RW / 2, 0, -Math.PI / 2]].forEach(([x, z, ry]) => {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(ry % Math.PI ? RD : RW, RH), wallMat);
    w.position.set(x, RH / 2, z); w.rotation.y = ry; room.add(w);
    // dark reveal where the wall meets the floor
    const reveal = new THREE.Mesh(new THREE.PlaneGeometry(ry % Math.PI ? RD : RW, 0.05), new THREE.MeshBasicMaterial({ color: 0x0b0b0b }));
    reveal.position.set(x * 0.998, 0.025, z * 0.998); reveal.rotation.y = ry; room.add(reveal);
  });

  // ceiling: darker board-formed slab, lifted a little by the cove light near the walls
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(RW, RD), new THREE.MeshBasicMaterial({
    map: concrete(1024, 1024, { base: "78,76,72", seed: 21, rows: 6, cols: 3, ties: true, streaks: 60, blotch: 0.12,
      light: (u, v) => 0.75 + 0.6 * Math.max(edgeOf(u), edgeOf(v)) ** 6 }),
  }));
  ceil.rotation.x = Math.PI / 2; ceil.position.y = RH; room.add(ceil);

  // beams: pale undersides, sides fading from shadow at the top to lit at the bottom
  const gc = document.createElement("canvas"); gc.width = 4; gc.height = 128;
  const gg = gc.getContext("2d"), ggr = gg.createLinearGradient(0, 0, 0, 128);
  ggr.addColorStop(0, "#56544f"); ggr.addColorStop(1, "#c9c6c0"); gg.fillStyle = ggr; gg.fillRect(0, 0, 4, 128);
  const sideTex = new THREE.CanvasTexture(gc); sideTex.colorSpace = THREE.SRGBColorSpace;
  const side = new THREE.MeshBasicMaterial({ map: sideTex }), under = new THREE.MeshBasicMaterial({ color: 0xd9d6d0 }), top = new THREE.MeshBasicMaterial({ color: 0x3a3936 });
  const beamMats = [side, side, top, under, side, side];       // box faces: +x −x +y −y +z −z
  const beam = (w, h, d, x, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), beamMats); b.position.set(x, RH - h / 2, z); room.add(b); };
  beam(1.0, 0.85, RD, 0, 0);                                    // central beam running front to back over the car
  beam(1.5, 0.55, RD, -RW / 2 + 0.75, 0); beam(1.5, 0.55, RD, RW / 2 - 0.75, 0);   // perimeter soffits
  beam(RW, 0.55, 1.5, 0, -RD / 2 + 0.75); beam(RW, 0.55, 1.5, 0, RD / 2 - 0.75);
  // thin LED lines along both lower edges of the central beam
  const led = new THREE.MeshBasicMaterial({ color: 0xfff6ea, toneMapped: false });
  [-0.56, 0.56].forEach((x) => { const s = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, RD - 3.2), led); s.position.set(x, RH - 0.84, 0); room.add(s); });

  // black track-light rails with spot cans aimed at the car
  const black = new THREE.MeshStandardMaterial({ color: 0x101010, roughness: 0.45, metalness: 0.6 });
  const lens = new THREE.MeshBasicMaterial({ color: 0xfff4e2, toneMapped: false });
  const canGeo = new THREE.CylinderGeometry(0.075, 0.085, 0.3, 20), lensGeo = new THREE.CircleGeometry(0.06, 20);
  const aim = new THREE.Vector3(0, 0.5, 0);
  [-4.6, 4.6].forEach((x) => {
    const railY = RH - 0.45;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, RD - 4), black); rail.position.set(x, railY, 0); room.add(rail);
    [-7, 0, 7].forEach((z) => { const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.45, 6), black); rod.position.set(x, RH - 0.225, z); room.add(rod); });
    for (let z = -7.5; z <= 7.5; z += 2.5) {
      const can = new THREE.Object3D(); can.position.set(x, railY - 0.2, z); can.lookAt(aim);
      const body = new THREE.Mesh(canGeo, black); body.rotation.x = Math.PI / 2;
      const glass = new THREE.Mesh(lensGeo, lens); glass.position.z = 0.151;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 6), black); stem.position.set(x, railY - 0.1, z);
      can.add(body, glass); room.add(can, stem);
    }
  });

  // the room again upside down under the floor = its reflection in the polished concrete
  const roomMirror = room.clone(true); roomMirror.scale.y = -1; scene.add(roomMirror);

  // polished grey concrete floor with a centre seam and control joints; partly see-through so reflections show
  const floorTex = concrete(1024, 1024, { base: "104,103,100", seed: 3, blotch: 0.09, grain: 10, seamsU: [0.5],
    light: (u, v) => 0.82 + 0.45 * Math.max(edgeOf(u), edgeOf(v)) ** 5 });
  { const g = floorTex.image.getContext("2d"); g.strokeStyle = "rgba(20,20,20,.35)"; g.lineWidth = 1.5;
    [0.22, 0.78].forEach((t) => { g.beginPath(); g.moveTo(0, t * 1024); g.lineTo(1024, t * 1024); g.stroke(); g.beginPath(); g.moveTo(t * 1024, 0); g.lineTo(t * 1024, 1024); g.stroke(); }); }
  const fc = document.createElement("canvas"); fc.width = fc.height = 256;
  const fg = fc.getContext("2d"), fgrad = fg.createRadialGradient(128, 128, 0, 128, 128, 181);
  fgrad.addColorStop(0, "#9a9a9a"); fgrad.addColorStop(0.35, "#c4c4c4"); fgrad.addColorStop(1, "#d8d8d8");   // most reflective under the car
  fg.fillStyle = fgrad; fg.fillRect(0, 0, 256, 256);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(RW, RD),
    new THREE.MeshBasicMaterial({ map: floorTex, transparent: true, alphaMap: new THREE.CanvasTexture(fc), depthWrite: false }));
  floor.rotation.x = -Math.PI / 2; floor.renderOrder = 1; scene.add(floor);

  // reflections: render this gallery (with its lights turned up) into an environment map,
  // so the paint, glass and wheels reflect the room the car is actually standing in
  {
    const envScene = new THREE.Scene(), envRoom = room.clone(true);
    envScene.background = new THREE.Color(0x202020);
    const efloor = new THREE.Mesh(floor.geometry, new THREE.MeshBasicMaterial({ map: floorTex }));
    efloor.rotation.x = -Math.PI / 2; envRoom.add(efloor);
    const bright = (gain) => new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff6ea).multiplyScalar(gain), side: THREE.DoubleSide });
    const strip = (w, d, x, y, z, gain) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), bright(gain)); m.rotation.x = Math.PI / 2; m.position.set(x, y, z); envRoom.add(m); };
    [-0.56, 0.56].forEach((x) => strip(0.22, RD - 3.2, x, RH - 0.86, 0, 9));                // beam LEDs
    strip(0.3, RD - 3, -RW / 2 + 0.25, RH - 0.56, 0, 5); strip(0.3, RD - 3, RW / 2 - 0.25, RH - 0.56, 0, 5);   // wall-washer coves
    strip(RW - 3, 0.3, 0, RH - 0.56, -RD / 2 + 0.25, 5); strip(RW - 3, 0.3, 0, RH - 0.56, RD / 2 - 0.25, 5);
    const spotGeo = new THREE.SphereGeometry(0.09, 12, 8), spotMat = bright(40);
    [-4.6, 4.6].forEach((x) => { for (let z = -7.5; z <= 7.5; z += 2.5) { const b = new THREE.Mesh(spotGeo, spotMat); b.position.set(x, RH - 0.65, z); envRoom.add(b); } });
    envRoom.position.y = -0.9;                                  // capture from roughly door-mirror height
    envScene.add(envRoom);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    scene.environmentIntensity = 1.35;
    pmrem.dispose();
  }

  // lights on the car: a key from the ceiling and two warm-neutral accents from the front
  const key = new THREE.SpotLight(0xffffff, 120, 30, 0.75, 1, 1.6); key.position.set(0, RH - 0.5, 0.5); key.target.position.set(0, 0, 0); scene.add(key, key.target);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.camera.near = 1; key.shadow.camera.far = 8; key.shadow.bias = -0.0004; key.shadow.radius = 6;
  const accentL = new THREE.SpotLight(0xfff0dc, 110, 40, 0.6, 1, 1.6); accentL.position.set(7, 4, 7); accentL.target.position.set(0, 0.6, 0); scene.add(accentL, accentL.target);
  const accentR = new THREE.SpotLight(0xf4f1ec, 90, 40, 0.6, 1, 1.6); accentR.position.set(-7, 3.5, 6); accentR.target.position.set(0, 0.6, 0); scene.add(accentR, accentR.target);

  /* ---------- cars ---------- */
  const draco = new DRACOLoader();
  draco.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.6/");
  const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
  const meshMats = (o) => [].concat(o.material);

  // Per-car paint jobs. Each gets the car's materials and its detected body-paint material.
  const STYLES = {
    // oak-green metallic, gloss-black wheels and trim, yellow calipers (material names are this model's own)
    porsche({ car, mats, paintMat }) {
      const paint = new THREE.MeshPhysicalMaterial({ name: "paint", color: PAINT, metalness: 0.6, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.03 });
      if (PAINT_FINISH === "matte") Object.assign(paint, { metalness: 0.2, roughness: 0.6, clearcoat: 0.2, clearcoatRoughness: 0.4 });
      swapMaterial(car, paintMat, paint);
      tune(mats, {
        plastic: { color: 0x040404, metalness: 0.15, roughness: 0.3 },                                        // wheel spokes, mirror bases, grille → gloss black
        silver: { color: 0x050505, metalness: 0.3, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 },   // rim lips + window surrounds → gloss black
        full_black: { color: 0x060606, metalness: 0, roughness: 0.55 },
        rubber: { color: 0x090909, metalness: 0, roughness: 0.85 },                                           // tyres
        "Material.001": { color: CALIPERS, metalness: 0.1, roughness: 0.35 },                                // brake calipers
      });
    },
    // pale Fuji-white paint under clear coat, gloss-black roof if the model has one, real rubber tyres
    defender({ car, mats, paintMat }) {
      swapMaterial(car, paintMat, new THREE.MeshPhysicalMaterial({ name: "paint", color: DEFENDER_PAINT, metalness: 0.05, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.04 }));
      mats.forEach((m) => { if (m.name === "design" && m.map) { m.map = null; m.needsUpdate = true; } });   // rims: drop the flat 1-px texture
      tune(mats, {                                                                                          // material names are this model's own
        main_black_color: { color: 0x0a0a0a, metalness: 0.1, roughness: 0.35 },                            // roof, cladding, trim → gloss black
        main_tyre: { color: 0x0b0b0b, metalness: 0, roughness: 0.88 },
        design: { color: 0xb9bbbe, metalness: 1, roughness: 0.28 },                                        // silver alloy wheels
        sot_brake: { color: 0x5a5a5a, metalness: 0.8, roughness: 0.45 },                                   // brake discs
        "glass.001": { color: 0x0b1013, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.68, depthWrite: false, envMapIntensity: 2 },   // tinted glass
        MAIN_LIGHT: { color: 0x161616, metalness: 0.2, roughness: 0.5 },                                   // interior, sills, headlamp housings
        red_light: { color: 0x9a0006, metalness: 0, roughness: 0.08, emissive: 0x6a0004 },                 // tail lamps, lit
        MATERIAL: { color: 0x9a9da0, metalness: 1, roughness: 0.15 },                                      // brightwork
      });
    },
  };
  // Steps that need the car at its final size and position (world space: floor at y=0, nose towards d.front on z).
  const AFTER = {
    // This model puts the bonnet, roof, pillars, bumpers and arches all in one "main_black_color" mesh.
    // Split its triangles by position so it reads like the real car: white bonnet and upper body,
    // black roof and pillars (contrast roof), black wheel-arch cladding and lower bumpers.
    defender({ car, d }) {
      const black = []; let paint = null; const wheels = [];
      car.traverse((o) => {
        if (!o.isMesh) return;
        const m = o.material;
        if (m.name === "paint") paint = m;
        if (m.name === "main_black_color") black.push(o);
        if (/tyre|tire|rubber/i.test(m.name)) { const b = new THREE.Box3().setFromObject(o); wheels.push({ c: b.getCenter(new THREE.Vector3()), r: b.getSize(new THREE.Vector3()).y / 2 }); }
      });
      if (!paint) return;
      paint.envMapIntensity = 1.6;                                   // crisp reflections in the gloss white
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      const fromNose = (p) => d.L / 2 - (p.z - d.centre.z) * d.front;
      // 0 = body colour, 1 = gloss black (roof, pillars), 2 = textured black plastic (arch cladding, lower bumpers, sills)
      const zone = (p) => {
        const y = p.y / d.H;
        if (wheels.some((w) => Math.hypot(p.y - w.c.y, p.z - w.c.z) < w.r * 1.42)) return 2;
        if (y < 0.2) return 2;
        if (fromNose(p) < 1.5) return y < 0.66 ? 0 : 1;
        return y < 0.6 ? 0 : 1;
      };
      const centroid = (pos, idx, t, o) => {
        a.fromBufferAttribute(pos, idx[t * 3]); b.fromBufferAttribute(pos, idx[t * 3 + 1]); c.fromBufferAttribute(pos, idx[t * 3 + 2]);
        return a.add(b).add(c).divideScalar(3).applyMatrix4(o.matrixWorld);
      };
      black.forEach((o) => {
        const g = o.geometry, pos = g.attributes.position, orig = o.material;
        if (!g.index) g.setIndex([...Array(pos.count).keys()]);
        const idx = g.index.array, nt = idx.length / 3, out3 = [[], [], []];
        // group triangles into panels (triangles that share vertices), so each panel gets one finish: clean edges
        const parent = new Int32Array(pos.count).map((_, i) => i);
        const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
        for (let t = 0; t < idx.length; t += 3) { const r = find(idx[t]); parent[find(idx[t + 1])] = r; parent[find(idx[t + 2])] = find(r); }
        const panels = new Map();
        for (let t = 0; t < nt; t++) {
          const r = find(idx[t * 3]);
          if (!panels.has(r)) panels.set(r, { tris: [], votes: [0, 0, 0] });
          const pn = panels.get(r); pn.tris.push(t); pn.votes[zone(centroid(pos, idx, t, o))]++;
        }
        panels.forEach((pn) => {
          const big = pn.tris.length > nt * 0.2;                       // a huge merged panel: fall back to per-triangle
          const win = pn.votes.indexOf(Math.max(...pn.votes));         // otherwise: majority vote of its triangles
          pn.tris.forEach((t) => out3[big ? zone(centroid(pos, idx, t, o)) : win].push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]));
        });
        const out = new idx.constructor(idx.length); let off = 0;
        g.clearGroups();
        out3.forEach((list, k) => { out.set(list, off); g.addGroup(off, list.length, k); off += list.length; });
        g.setIndex(new THREE.BufferAttribute(out, 1));
        const gloss = new THREE.MeshPhysicalMaterial({ name: "roof", color: 0x080808, metalness: 0.1, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.03, side: orig.side, envMapIntensity: 1.4 });
        const trim = new THREE.MeshStandardMaterial({ name: "trim", color: 0x121212, metalness: 0, roughness: 0.78, side: orig.side });
        o.material = [paint, gloss, trim];
      });

      // LED headlamps: the model's lamps are flat dark discs, so build the Defender's round lamp on top of each one:
      // a chrome reflector bowl, a projector lens, the signature glowing DRL rings, and a clear glass cover.
      // Position measured from this model's lamps: 0.625 m either side of centre, 1.04 m up, 0.155 m radius,
      // lamp faces 0.25 m behind the front of the grille.
      const chrome = new THREE.MeshStandardMaterial({ color: 0xc8c8c8, metalness: 1, roughness: 0.12 });
      const lensMat = new THREE.MeshPhysicalMaterial({ color: 0x0c0d10, metalness: 0.2, roughness: 0.05, clearcoat: 1 });
      const drl = new THREE.MeshBasicMaterial({ color: 0xf4f8ff, toneMapped: false });
      const coverMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.12, clearcoat: 1, envMapIntensity: 2, depthWrite: false });
      const k = d.L / 5.02, r = 0.138 * k;
      [-1, 1].forEach((side) => {
        const lamp = new THREE.Group();
        lamp.position.set(d.centre.x + side * 0.625 * k, 1.04 * k, d.centre.z + d.front * (d.L / 2 - 0.232 * k));   // just proud of the model's lamp faces
        lamp.rotation.y = (d.front < 0 ? Math.PI : 0) + side * d.front * 0.3;                                     // toe out with the wrap-round nose
        const bowl = new THREE.Mesh(new THREE.CircleGeometry(r * 0.92, 48), chrome);
        const lens = new THREE.Mesh(new THREE.SphereGeometry(r * 0.32, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), lensMat); lens.rotation.x = Math.PI / 2; lens.position.z = 0.004;
        const ringOuter = new THREE.Mesh(new THREE.TorusGeometry(r * 0.8, r * 0.055, 10, 64), drl); ringOuter.position.z = 0.012;
        const ringInner = new THREE.Mesh(new THREE.TorusGeometry(r * 0.5, r * 0.03, 8, 48), drl); ringInner.position.z = 0.01;
        const cover = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 12, 0, Math.PI * 2, 0, Math.PI / 5), coverMat); cover.rotation.x = Math.PI / 2; cover.position.z = -r * Math.cos(Math.PI / 5) + 0.006;
        lamp.add(bowl, lens, ringOuter, ringInner, cover);
        (d.extraParts ||= []).push(lamp);
      });
    },
  };
  function swapMaterial(car, from, to) {
    if (!from) return;
    to.side = from.side;                      // some models' panels face inwards and rely on double-sided materials
    car.traverse((o) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map((m) => (m === from ? to : m)) : o.material === from ? to : o.material; });
  }
  function tune(mats, table) {
    mats.forEach((m) => {
      const f = table[m.name]; if (!f) return;
      Object.entries(f).forEach(([k, v]) => { if (k === "color" || k === "emissive") m[k].set(v); else if (k in m) m[k] = v; });
      m.needsUpdate = true;
    });
  }

  // A UK-style number plate (white at the front, yellow at the back, blue UK band), drawn on a canvas.
  function plateMaterial(text, rear) {
    const c = document.createElement("canvas"); c.width = 1240; c.height = 260;
    const g = c.getContext("2d");
    g.fillStyle = rear ? "#f5c518" : "#f3f3ee"; g.beginPath(); g.roundRect(0, 0, 1240, 260, 22); g.fill();
    g.fillStyle = "#1f4e9e"; g.beginPath(); g.roundRect(0, 0, 120, 260, [22, 0, 0, 22]); g.fill();
    g.fillStyle = "#fff"; g.font = "700 54px Arial, sans-serif"; g.textAlign = "center"; g.fillText("UK", 60, 220);
    g.fillStyle = "#121212"; g.font = '700 200px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; g.textBaseline = "middle";
    const room = 1240 - 120 - 70, w = g.measureText(text).width;
    g.save(); g.translate(120 + (1240 - 120) / 2, 136); g.scale(Math.min(1, room / w), 1); g.fillText(text, 0, 0); g.restore();
    g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 4; g.beginPath(); g.roundRect(2, 2, 1236, 256, 20); g.stroke();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.35, metalness: 0 });
  }
  // Put plates on the front and back: over the model's own plates if it has them, else wherever a ray hits the bumper.
  function addPlates(car, text, d) {
    const plates = new THREE.Group(), ray = new THREE.Raycaster(), PW = 0.62, PH = 0.13;
    const own = []; car.traverse((o) => { if (o.isMesh && (/licen|plate|number/i.test(o.name) || meshMats(o).some((m) => /licen|plate|number/i.test(m.name)))) own.push(o); });
    [d.front, -d.front].forEach((s) => {
      const mine = own.filter((o) => { const z = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).z - d.centre.z; return z * s > d.L * 0.3; });
      const pos = new THREE.Vector3();
      if (mine.length) {
        const b = new THREE.Box3(); mine.forEach((o) => { b.union(new THREE.Box3().setFromObject(o)); o.visible = false; });
        b.getCenter(pos); pos.z = s > 0 ? b.max.z + 0.004 : b.min.z - 0.004;
      } else {
        ray.set(new THREE.Vector3(d.centre.x, d.H * (s === d.front ? 0.27 : 0.4), d.centre.z + s * d.L), new THREE.Vector3(0, 0, -s));
        const hit = ray.intersectObject(car, true)[0];
        if (!hit) return;
        pos.copy(hit.point); pos.z += s * 0.012;
      }
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), plateMaterial(text, s !== d.front));
      plate.position.copy(pos); if (s < 0) plate.rotation.y = Math.PI; plate.castShadow = true;
      plates.add(plate);
    });
    return plates;
  }

  // soft contact shadow + tyre contact patches (shared textures)
  const blob = (inner, mid) => {
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g = c.getContext("2d"), gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    gr.addColorStop(0, `rgba(0,0,0,${inner})`); gr.addColorStop(0.5, `rgba(0,0,0,${mid})`); gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false });
  };
  const softMat = blob(0.95, 0.55), tyreMat = blob(0.9, 0.5);

  // Load a car, restyle it, size it, and build everything that goes with it.
  async function buildCar(def) {
    const car = (await loader.loadAsync(def.url)).scene;
    const tris = new Map();
    car.traverse((o) => {
      if (!o.isMesh) return;
      const n = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      meshMats(o).forEach((m) => tris.set(m, (tris.get(m) || 0) + n));
    });
    const NOT_PAINT = /glass|window|windshield|light|lamp|tyre|tire|rubber|brake|interior|seat|carbon|black|plastic|licen|plate|logo|badge|mirror|grill|exhaust|chrome|wheel|rim/i;
    const mats = [...tris.keys()];
    const paintMat = mats.find((m) => def.paintMaterial && m.name === def.paintMaterial)
      || mats.find((m) => /paint|body|carpaint|car_paint/i.test(m.name) && !m.transparent)
      || mats.filter((m) => !NOT_PAINT.test(m.name) && !m.transparent).sort((a, b) => tris.get(b) - tris.get(a))[0];
    mats.forEach((m) => {
      // Transmission forces a second full render pass (very slow on a detailed car): use plain transparency instead.
      if (m.transmission) { m.transmission = 0; m.transparent = true; }
      ["map", "normalMap", "metalnessMap", "roughnessMap"].forEach((k) => { if (m[k]) m[k].anisotropy = maxAniso; });
    });
    // Some exported models store normals pointing the opposite way to their triangle winding, which makes
    // panels light from the inside (dark, chrome-looking). Flip those normals so lighting matches the surface.
    car.traverse((o) => {
      const g = o.isMesh && o.geometry, nrm = g && g.attributes.normal, pos = g && g.attributes.position;
      if (!nrm) return;
      const ix = g.index ? g.index.array : null, n = ix ? ix.length : pos.count, step = 3 * Math.max(1, Math.floor(n / 3 / 3000));
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3(), vn = new THREE.Vector3();
      let agree = 0, disagree = 0;
      for (let t = 0; t + 2 < n; t += step) {
        const i0 = ix ? ix[t] : t, i1 = ix ? ix[t + 1] : t + 1, i2 = ix ? ix[t + 2] : t + 2;
        a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
        fn.subVectors(c, b).cross(a.sub(b));
        vn.fromBufferAttribute(nrm, i0).add(b.fromBufferAttribute(nrm, i1)).add(c.fromBufferAttribute(nrm, i2));
        fn.dot(vn) >= 0 ? agree++ : disagree++;
      }
      if (disagree > agree * 1.5) { for (let i = 0; i < nrm.array.length; i++) nrm.array[i] = -nrm.array[i]; nrm.needsUpdate = true; }
    });
    STYLES[def.style]?.({ car, mats, paintMat });
    car.traverse((o) => { if (o.isMesh && !meshMats(o).some((m) => m.transparent)) o.castShadow = true; });

    // Normalise: long axis along Z, real-world length, standing on the floor, centred
    let box = new THREE.Box3().setFromObject(car), sz = box.getSize(new THREE.Vector3());
    if (sz.x > sz.z) { car.rotation.y = Math.PI / 2; car.updateMatrixWorld(true); box.setFromObject(car); sz = box.getSize(new THREE.Vector3()); }
    car.scale.multiplyScalar(def.length / sz.z); car.updateMatrixWorld(true);
    box.setFromObject(car);
    const c0 = box.getCenter(new THREE.Vector3());
    car.position.set(car.position.x - c0.x, car.position.y - box.min.y + PLATFORM_H, car.position.z - c0.z);
    car.updateMatrixWorld(true);
    box.setFromObject(car);
    const size = box.getSize(new THREE.Vector3());
    const d = { centre: box.getCenter(new THREE.Vector3()), L: size.z, W: size.x, H: size.y, front: def.front || 1 };
    if (!def.front) {   // which end is the front? The windscreen sits nearer the nose than the rear window.
      const centreOf = (n) => { const o = car.getObjectByName(n); return o ? new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()) : null; };
      const ws = centreOf("windshield"), wr = centreOf("window_rear");
      if (ws && wr) d.front = Math.sign(ws.z - wr.z) || 1;
    }
    d.left = d.front;                         // facing +z, the car's left is +x (and vice-versa)
    AFTER[def.style]?.({ car, d, mats });

    const rig = new THREE.Group(); rig.add(car);
    (d.extraParts || []).forEach((p) => rig.add(p));
    if (def.plate) rig.add(addPlates(car, def.plate, d));
    const mirror = REFLECTIONS ? rig.clone(true) : null;   // mirror image under the glossy floor (shares geometry, so cheap on memory)
    if (mirror) { mirror.scale.y = -1; mirror.traverse((o) => { o.castShadow = false; }); }

    const extras = new THREE.Group();
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(d.W * 1.5, d.L * 1.1), softMat);
    shadow.rotation.x = -Math.PI / 2; shadow.position.set(d.centre.x, PLATFORM_H + 0.004, d.centre.z); shadow.renderOrder = 2;
    extras.add(shadow);
    // tight dark contact patches where each tyre touches the floor
    const q = new Map(), v = new THREE.Vector3();
    car.traverse((o) => {
      if (!o.isMesh || !meshMats(o).some((m) => /rubber|tyre|tire/i.test(m.name))) return;
      const pos = o.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 4000));
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        const k = (v.x > d.centre.x ? 1 : 0) + (v.z > d.centre.z ? 2 : 0);
        if (!q.has(k)) q.set(k, new THREE.Box3());
        q.get(k).expandByPoint(v);
      }
    });
    q.forEach((b) => {
      const s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
      const patch = new THREE.Mesh(new THREE.PlaneGeometry(s.x * 1.5, s.z * 0.75), tyreMat);
      patch.rotation.x = -Math.PI / 2; patch.position.set(c.x, 0.005, c.z); patch.renderOrder = 3; extras.add(patch);
    });
    return { def, rig, mirror, extras, d };
  }

  // the key light's real shadow, caught by an invisible plane on the floor
  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.ShadowMaterial({ opacity: 0.45, depthWrite: false }));
  catcher.rotation.x = -Math.PI / 2; catcher.position.y = 0.002; catcher.receiveShadow = true; catcher.renderOrder = 2;
  scene.add(catcher);

  /* ---------- laser scan plane that sweeps along the car (unit-sized, scaled to each car) ---------- */
  const scan = new THREE.Group();
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  const edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-0.5, -0.5, 0), new THREE.Vector3(0.5, -0.5, 0), new THREE.Vector3(0.5, 0.5, 0), new THREE.Vector3(-0.5, 0.5, 0)]),
    new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.9 }));
  scan.add(plane, edge); scan.visible = false;
  scene.add(scan);

  /* ---------- controls ---------- */
  const target = new THREE.Vector3();
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.06;
  controls.enablePan = false; controls.enableZoom = true;
  controls.zoomSpeed = 0.6;
  controls.minPolarAngle = 0.95; controls.maxPolarAngle = 1.52;   // never go under the floor
  controls.autoRotate = !reduce; controls.autoRotateSpeed = AUTO_ROTATE_SPEED;
  canvas.style.touchAction = "pan-y";                              // phones: vertical swipe still scrolls the page
  controls.enabled = false;

  // the car on show and its dimensions (everything below reads these)
  let current = null, centre = new THREE.Vector3(), L = 4.5, W = 1.8, H = 1.3, front = 1, left = 1;

  // Home camera: front three-quarter view, a bit further away on narrow screens
  const home = new THREE.Vector3();
  function layout() {
    const w = stage.clientWidth || hero.clientWidth, h = stage.clientHeight || hero.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 0.8 ? 52 : camera.aspect < 1.2 ? 40 : 32;
    camera.updateProjectionMatrix();
    const S = Math.max(L, H * 3.1);                                 // frame tall cars (SUVs) by height too
    controls.minDistance = S * 0.85; controls.maxDistance = S * 2.4;
    const dist = S * (camera.aspect < 0.8 ? 1.9 : camera.aspect < 1.2 ? 1.55 : 1.22);
    home.set(centre.x + dist * 0.62 * left, H * 1.05, centre.z + dist * 0.78 * front);
    home.sub(target).setLength(dist).add(target);
  }
  new ResizeObserver(layout).observe(stage);

  /* ---------- damage hotspots (HTML chips pinned to 3D points) ---------- */
  const spots = [
    { kind: "warn", text: "Scratch · 94%", at: () => [centre.x + left * W * 0.5, H * 0.46 * (H > 1.6 ? 0.85 : 1), centre.z + front * L * 0.06], n: () => [left, 0, 0] },
    { kind: "bad", text: "Dent · 91%", at: () => [centre.x - left * W * 0.47, H * 0.5 * (H > 1.6 ? 0.85 : 1), centre.z + front * L * 0.3], n: () => [-left, 0, 0] },
    { kind: "ok", text: "No damage · 98%", at: () => [centre.x, H > 1.6 ? H * 0.58 : H * 0.62, centre.z + front * L * 0.3], n: () => [0, 1, 0] },
  ].map((s) => {
    const el = document.createElement("div");
    el.className = "hotspot"; el.dataset.kind = s.kind;
    el.innerHTML = `<i></i><span>${s.text}</span>`;
    hotspotsEl.appendChild(el);
    return { ...s, el, p: new THREE.Vector3(), nv: new THREE.Vector3(), v: new THREE.Vector3(), d: new THREE.Vector3() };
  });
  function updateSpots(show) {
    const w = stage.clientWidth, h = stage.clientHeight;
    spots.forEach((s) => {
      s.v.copy(s.p).project(camera);
      s.d.copy(camera.position).sub(s.p).normalize();
      const facing = s.nv.dot(s.d);                             // >0 when that side of the car faces the camera
      const a = show ? THREE.MathUtils.smoothstep(facing, 0.08, 0.4) * (s.v.z < 1 ? 1 : 0) : 0;
      s.el.style.opacity = a.toFixed(2);
      s.el.style.transform = `translate(${((s.v.x * 0.5 + 0.5) * w).toFixed(1)}px,${((-s.v.y * 0.5 + 0.5) * h).toFixed(1)}px)`;
    });
  }

  // Put a built car on show: swap the meshes, then re-fit the camera, hotspots, scan and shadow to it.
  function showCar(entry) {
    if (current) scene.remove(current.rig, current.extras, ...(current.mirror ? [current.mirror] : []));
    scene.add(entry.rig, entry.extras, ...(entry.mirror ? [entry.mirror] : []));
    const oldTarget = target.clone(), oldDist = camera.position.distanceTo(controls.target), oldS = Math.max(L, H * 3.1);
    current = entry; ({ centre, L, W, H, front, left } = entry.d);
    target.set(centre.x, H * (H > 1.6 ? 0.82 : 0.95), centre.z);   // aim above the car so it sits low in frame (headline room)
    controls.target.copy(target);
    spots.forEach((s) => { s.p.set(...s.at()); s.nv.set(...s.n()); });
    scan.scale.set(W * 1.35, H * 1.5, 1); scan.position.set(centre.x, H * 0.5, centre.z);
    layout();
    if (introDone) {                                               // keep the viewing angle, scale the distance to the new car
      const off = camera.position.clone().sub(oldTarget).setLength(oldDist * Math.max(L, H * 3.1) / oldS);
      camera.position.copy(target).add(off); controls.update();
    }
    renderer.shadowMap.needsUpdate = true;
  }

  /* ---------- car switcher (only shows cars whose model file is actually there) ---------- */
  const built = new Map();
  const getCar = (def) => { if (!built.has(def.id)) built.set(def.id, buildCar(def).catch((e) => { built.delete(def.id); throw e; })); return built.get(def.id); };
  const switchEl = document.getElementById("carSwitch");
  async function pick(def, btn) {
    if (current?.def === def) return;
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = "Loading…";
    try {
      const entry = await getCar(def);
      canvas.style.transition = "opacity .25s"; canvas.style.opacity = "0";
      await new Promise((r) => setTimeout(r, 260));
      showCar(entry);
      switchEl.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b === btn)));
      canvas.style.opacity = "1";
      canvas.setAttribute("aria-label", `Interactive 3D model of a ${def.alt}. Drag to rotate it.`);
    } catch (e) { console.error("[hero3d] could not load", def.url, e); }
    btn.disabled = false; btn.textContent = label;
  }
  async function buildSwitcher() {
    if (!switchEl) return;
    const ok = await Promise.all(CARS.map((c, i) => i === 0 || c === current.def ? true : fetch(c.url, { method: "HEAD" }).then((r) => r.ok, () => false)));
    const avail = CARS.filter((c, i) => ok[i]);
    if (avail.length < 2) return;
    avail.forEach((def) => {
      const b = document.createElement("button");
      b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(def === current.def)); b.textContent = def.label;
      b.addEventListener("click", () => pick(def, b));
      switchEl.appendChild(b);
    });
    switchEl.hidden = false;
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

  /* ---------- first car, then the render loop (paused when the hero is off-screen) ---------- */
  let introDone = false;
  // ?car=defender in the address opens on that car (falls back to the first if its model can't load)
  const asked = CARS.find((c) => c.id === new URLSearchParams(location.search).get("car"));
  showCar(await (asked ? getCar(asked).catch(() => getCar(CARS[0])) : getCar(CARS[0])));
  buildSwitcher();
  const t0 = performance.now(), INTRO = reduce ? 1 : 3200;
  const startPos = new THREE.Vector3();
  { const off = home.clone().sub(target).applyAxisAngle(new THREE.Vector3(0, 1, 0), -1.5); off.multiplyScalar(1.5); off.y += H * 0.5; startPos.copy(target).add(off); }
  let raf = 0, visible = true;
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
