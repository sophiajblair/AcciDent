/* =========================================================
   AcciDent — AI car damage scanner (vanilla JS, no build step)
   Uses TensorFlow.js + Teachable Machine image model.
   ========================================================= */
"use strict";

/* ▼▼▼  YOUR TEACHABLE MACHINE MODEL  ▼▼▼
   Exported files (model.json, weights.bin, metadata.json) live in ./my_model/ next to this file.
   You can also use a hosted link, e.g. "https://teachablemachine.withgoogle.com/models/AbC123/". Keep the trailing slash. */
const MODEL_URL = "my_model/";
/* ▲▲▲ ------------------------------------------------------------------- ▲▲▲ */
/* Everything tweakable lives here. Repair charges are keyed by class name (case-insensitive). */
const CONFIG = {
  currency: "€",
  repairCharges: { Scratch: 150, Dent: 400, Crack: 600 }, // editable price list
  defaultCharge: 300,            // used for any damage class not listed above
  autoCaptureConfidence: 0.85,   // same prediction must stay above this…
  autoCaptureHoldMs: 1500,       // …for this long to auto-capture
  smoothingFrames: 5,            // average the last N predictions
  predictEveryMs: 90,            // throttle for live camera
  zones: ["Front", "Left side", "Rear", "Right side"],
  storageKey: "accident.scans.v1",
};

/* ---------- tiny helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmtDate = (ts) => new Date(ts).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const money = (n) => CONFIG.currency + n.toLocaleString("en", { maximumFractionDigits: 0 });
const normPlate = (p) => p.toUpperCase().replace(/[\s-]/g, "");

class AppError extends Error {
  constructor(kind, title, message, fixes = []) { super(message); this.kind = kind; this.title = title; this.fixes = fixes; }
}

/** Map a class label to a UI kind: bg (background), ok, warn (scratch-like), bad (dent/crack/other damage). */
function kindOf(label) {
  const s = label.toLowerCase();
  if (/background|^none$|empty/.test(s)) return "bg";
  if (/no[\s_-]?damage|undamaged|clean|intact|^ok$|^good$/.test(s)) return "ok";
  if (/scratch|scuff/.test(s)) return "warn";
  return "bad";
}
const isDamage = (label) => { const k = kindOf(label); return k === "warn" || k === "bad"; };
function chargeFor(label) {
  const key = Object.keys(CONFIG.repairCharges).find((k) => k.toLowerCase() === label.toLowerCase());
  return key ? CONFIG.repairCharges[key] : CONFIG.defaultCharge;
}

/* =========================================================
   Storage (localStorage) — scans survive refresh
   ========================================================= */
let scans = [];
function loadScans() {
  try { scans = JSON.parse(localStorage.getItem(CONFIG.storageKey) || "[]"); if (!Array.isArray(scans)) scans = []; }
  catch { scans = []; }
}
function persist() {
  try { localStorage.setItem(CONFIG.storageKey, JSON.stringify(scans)); return true; }
  catch { toast("Browser storage is full — clear old scans in the Fleet dashboard.", "bad"); return false; }
}
function findPickup(plate) {
  const key = normPlate(plate);
  return scans.filter((s) => s.type === "pickup" && normPlate(s.plate) === key).sort((a, b) => b.ts - a.ts)[0] || null;
}

/* =========================================================
   Toasts
   ========================================================= */
function toast(msg, tone = "info") {
  const el = document.createElement("div");
  el.className = "toast " + tone;
  el.textContent = msg;
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

/* =========================================================
   Router (hash based, with fade/slide-in transitions)
   ========================================================= */
const VIEWS = ["home", "scan", "report", "dashboard", "business"];
let currentView = "home";
let pendingType = null;      // set by the CTA buttons
let pendingPlate = null;     // plate typed into the hero search pill
let currentScan = null;      // scan shown in the report view

function route() {
  const name = location.hash.replace(/^#\/?/, "") || "home";
  const v = VIEWS.includes(name) ? name : "home";
  showView(v);
}
function navigate(v) {
  if (location.hash === "#/" + v) route(); else location.hash = "#/" + v;
}
function showView(v) {
  if (v === "report" && !currentScan) { navigate("dashboard"); return; }
  const prevName = currentView;
  if (prevName === "scan" && v !== "scan") stopScanning();
  $$(".view").forEach((el) => el.classList.toggle("active", el.id === "view-" + v));
  currentView = v;
  $$("[data-nav]").forEach((a) => (a.dataset.nav === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  $("#mainNav").classList.remove("open"); $("#menuBtn").setAttribute("aria-expanded", "false");
  if (prevName !== v || v === "scan") window.scrollTo({ top: 0, behavior: "auto" });
  if (v === "scan") resetToDetails();
  if (v === "dashboard") renderDashboard();
}

/* =========================================================
   Scan session state
   ========================================================= */
const session = { type: "pickup", plate: "", renter: "", idx: 0, zones: [] };

function setStep(n) {
  $("#step-details").hidden = n !== 1;
  $("#step-scan").hidden = n !== 2;
  $$("#stepper li").forEach((li) => {
    const s = +li.dataset.step;
    li.classList.toggle("active", s === n);
    li.classList.toggle("done", s < n);
    s === n ? li.setAttribute("aria-current", "step") : li.removeAttribute("aria-current");
  });
}

function resetToDetails() {
  stopScanning();
  session.idx = 0; session.zones = [];
  setStep(1);
  if (pendingType) { $(`input[name=scanType][value=${pendingType}]`).checked = true; pendingType = null; }
  if (pendingPlate) { $("#plate").value = pendingPlate; pendingPlate = null; setTimeout(() => $("#renter").focus(), 350); }
  $("#plateErr").textContent = ""; $("#renterErr").textContent = "";
  updatePickupHint();
}

function selectedType() { return $("input[name=scanType]:checked").value; }

function updatePickupHint() {
  const hint = $("#plateHint"); const plate = $("#plate").value.trim();
  hint.className = "hint"; hint.textContent = "";
  if (selectedType() !== "return") return;
  if (plate.length < 2) { hint.textContent = "Enter the plate to look up the matching pick-up scan."; return; }
  const pu = findPickup(plate);
  if (pu) { hint.classList.add("ok"); hint.textContent = "✓ Pick-up scan found from " + fmtDate(pu.ts) + "."; }
  else { hint.classList.add("warn"); hint.textContent = "No pick-up scan on file for this plate. You can scan, but there is nothing to compare against."; }
}

function onDetailsSubmit(e) {
  e.preventDefault();
  const plate = $("#plate").value.trim(); const renter = $("#renter").value.trim();
  let ok = true;
  $("#plateErr").textContent = ""; $("#renterErr").textContent = "";
  $("#plate").removeAttribute("aria-invalid"); $("#renter").removeAttribute("aria-invalid");
  if (plate.length < 2) { $("#plateErr").textContent = "Please enter the car plate."; $("#plate").setAttribute("aria-invalid", "true"); ok = false; }
  if (renter.length < 2) { $("#renterErr").textContent = "Please enter the renter name."; $("#renter").setAttribute("aria-invalid", "true"); ok = false; }
  if (!ok) { (plate.length < 2 ? $("#plate") : $("#renter")).focus(); return; }
  session.type = selectedType(); session.plate = plate.toUpperCase(); session.renter = renter;
  session.idx = 0; session.zones = [];
  setStep(2);
  startScanning();
}

/* =========================================================
   AI model
   ========================================================= */
let model = null, labels = [], modelPromise = null;

function loadModel() {
  if (modelPromise) return modelPromise;
  modelPromise = (async () => {
    if (typeof tf === "undefined" || typeof tmImage === "undefined") {
      throw new AppError("libs", "AI libraries didn’t load", "TensorFlow.js or Teachable Machine could not be downloaded from the CDN.",
        ["Check your internet connection.", "Reload the page (Ctrl/Cmd + Shift + R).", "Make sure an ad-blocker isn’t blocking cdn.jsdelivr.net."]);
    }
    if (/XXXXXXX/.test(MODEL_URL)) {
      throw new AppError("model", "Model URL not set", "MODEL_URL at the top of app.js is still the placeholder.",
        ["Open app.js and paste your Teachable Machine model link into <code>MODEL_URL</code>.", "It looks like <code>https://teachablemachine.withgoogle.com/models/AbC123/</code> and must end with a slash.", "Save and reload."]);
    }
    const base = MODEL_URL.endsWith("/") ? MODEL_URL : MODEL_URL + "/";
    try {
      const m = await tmImage.load(base + "model.json", base + "metadata.json");
      labels = m.getClassLabels();
      model = m;
      return m;
    } catch (err) {
      console.warn("Model load failed", err);
      throw new AppError("model", "Couldn’t load the model", "The model files could not be fetched from " + base,
        ["Make sure the folder <code>my_model/</code> (model.json, weights.bin, metadata.json) sits next to index.html.", "Open the site through Live Server (<code>http://localhost</code>), not by double-clicking the file.", "If you use a hosted link, check <code>MODEL_URL</code> in app.js (trailing slash included) and your internet connection."]);
    }
  })();
  modelPromise.catch(() => { modelPromise = null; }); // allow retry after a failure
  return modelPromise;
}

/* =========================================================
   Camera
   ========================================================= */
const video = $("#video"), photo = $("#photo");
let stream = null, facing = "environment", mode = "camera"; // mode: camera | photo
let mirror = true;   // mirrored (selfie-style) view: default for laptop/front cameras. Teachable Machine trains on a mirrored webcam, so the model sees the same orientation.
let photoURL = null;

async function startCamera() {
  stopCamera();
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new AppError("camera", "Camera not available here", "Browsers only allow camera access on a secure origin.",
      ["Open the site via <code>http://localhost</code> (VS Code Live Server), not <code>file://</code>.", "On a phone, use an <code>https://</code> address.", "Or upload a photo instead."]);
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
    });
  } catch (e) {
    const name = e && e.name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new AppError("camera", "Camera access is blocked", "AcciDent needs permission to use the camera.",
        ["Click the camera / lock icon in the address bar and choose <b>Allow</b>.", "On macOS check System Settings → Privacy → Camera for your browser.", "Then press <b>Try again</b>."]);
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      throw new AppError("camera", "No camera found", "No usable camera was detected on this device.", ["Plug in or enable a webcam.", "Or upload a photo instead."]);
    }
    throw new AppError("camera", "Camera is busy", "The camera couldn’t be started.", ["Close other apps or tabs using the camera.", "Then press <b>Try again</b>."]);
  }
  video.srcObject = stream;
  // Normal "mirror" behaviour: flip laptop/front cameras, leave the phone's back camera as-is.
  const fm = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
  mirror = fm ? fm === "user" : true;
  $("#mirrorToggle").checked = mirror; applyMirror();
  await new Promise((res) => { if (video.readyState >= 1) res(); else video.onloadedmetadata = () => res(); });
  try { await video.play(); } catch { /* autoplay quirks: muted+playsinline normally fine */ }
  // Offer "Flip camera" only if more than one camera exists
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    $("#flipBtn").hidden = devs.filter((d) => d.kind === "videoinput").length < 2;
  } catch { /* ignore */ }
}
function applyMirror() { video.classList.toggle("mirrored", mirror); }
function stopCamera() {
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  video.srcObject = null;
}

/* =========================================================
   Scan lifecycle
   ========================================================= */
let running = false, rafId = 0, busy = false, lastTick = 0, scanToken = 0;
let history = [], latest = null;                  // smoothing buffer + newest averaged result
let holdLabel = null, holdStart = 0, cooldownUntil = 0;
let predictErrors = 0;

function currentSource() { return mode === "photo" ? photo : video; }

async function startScanning() {
  const token = ++scanToken;
  mode = "camera"; photo.hidden = true; video.hidden = false;
  resetPredictionState();
  renderZoneUI();
  $("#captureBtn").disabled = true;
  showOverlay("loading", "Loading AI model…");
  try { await loadModel(); } catch (e) { if (token === scanToken) showError(e, false); return; }
  if (token !== scanToken) return;
  buildBars();
  showOverlay("loading", "Starting camera…");
  try { await startCamera(); } catch (e) { if (token === scanToken) showError(e, true); stopCamera(); return; }
  if (token !== scanToken) { stopCamera(); return; }
  hideOverlay();
  beginLoop();
}

function stopScanning() {
  scanToken++; running = false; cancelAnimationFrame(rafId); stopCamera();
  if (photoURL) { URL.revokeObjectURL(photoURL); photoURL = null; }
}

function beginLoop() {
  if (running) return;
  running = true; predictErrors = 0;
  $("#captureBtn").disabled = false;
  rafId = requestAnimationFrame(tick);
}

function resetPredictionState() {
  history = []; latest = null; holdLabel = null; holdStart = 0;
  $("#hold").classList.remove("on"); $("#holdBar").style.width = "0";
  setLive("bg", "Waiting…", "", "Point the camera at the car");
}

async function tick(t) {
  if (!running) return;
  rafId = requestAnimationFrame(tick);
  const gap = mode === "photo" ? 250 : CONFIG.predictEveryMs;
  if (busy || t - lastTick < gap) return;
  const src = currentSource();
  if (mode === "camera" && (video.readyState < 2 || !video.videoWidth)) return;
  if (mode === "photo" && !photo.naturalWidth) return;
  busy = true; lastTick = t;
  try {
    const preds = await model.predict(src, mode === "camera" && mirror);   // flip the frame to match how the model was trained
    if (running) ingest(preds);
    predictErrors = 0;
  } catch (e) {
    console.warn("Prediction error", e);
    if (++predictErrors > 8) { running = false; showError(new AppError("model", "Prediction failed", "The model stopped responding.", ["Reload the page and try again."]), false); }
  } finally { busy = false; }
}

/** Take a raw prediction, smooth over the last N frames, update the HUD and handle auto-capture. */
function ingest(preds) {
  history.push(preds.map((p) => p.probability));
  if (history.length > CONFIG.smoothingFrames) history.shift();
  const avg = labels.map((_, i) => history.reduce((s, h) => s + (h[i] || 0), 0) / history.length);
  let top = 0; avg.forEach((v, i) => { if (v > avg[top]) top = i; });
  latest = { avg, top, label: labels[top], conf: avg[top], kind: kindOf(labels[top]) };

  // bars
  $$(".bar-row", $("#bars")).forEach((row, i) => {
    row.querySelector(".bar-fill").style.width = (avg[i] * 100).toFixed(0) + "%";
    row.querySelector("b").textContent = (avg[i] * 100).toFixed(0) + "%";
  });
  // live label
  const pct = (latest.conf * 100).toFixed(0) + "%";
  const hints = { bg: "Point the camera at the car", ok: "Looks good — hold steady", warn: "Damage detected — hold steady", bad: "Damage detected — hold steady" };
  setLive(latest.kind, latest.label, pct, latest.kind === "bg" ? hints.bg : hints[latest.kind]);

  // auto-capture: same non-background label above threshold for N ms
  const now = performance.now();
  const eligible = mode === "camera" && $("#autoToggle").checked && latest.kind !== "bg" && latest.conf >= CONFIG.autoCaptureConfidence && now > cooldownUntil;
  if (eligible && latest.label === holdLabel) {
    const p = Math.min(1, (now - holdStart) / CONFIG.autoCaptureHoldMs);
    $("#hold").classList.add("on"); $("#holdBar").style.width = (p * 100).toFixed(0) + "%";
    if (p >= 1) capture(true);
  } else if (eligible) {
    holdLabel = latest.label; holdStart = now;
    $("#hold").classList.add("on"); $("#holdBar").style.width = "0";
  } else {
    holdLabel = null; $("#hold").classList.remove("on"); $("#holdBar").style.width = "0";
  }
}

function setLive(kind, name, conf, hint) {
  $("#liveLabel").dataset.kind = kind;
  $("#liveName").textContent = name; $("#liveConf").textContent = conf; $("#liveHint").textContent = hint;
}

function buildBars() {
  const wrap = $("#bars"); wrap.innerHTML = "";
  labels.forEach((l) => {
    const row = document.createElement("div");
    row.className = "bar-row"; row.dataset.kind = kindOf(l); row.setAttribute("role", "listitem");
    row.innerHTML = `<div class="bar-top"><span>${esc(l)}</span><b>0%</b></div><div class="bar-track"><span class="bar-fill"></span></div>`;
    wrap.appendChild(row);
  });
}

/* ---------- overlay (loading / errors) ---------- */
function showOverlay(type, text) {
  const o = $("#stageOverlay");
  o.innerHTML = `<div class="overlay-box"><div class="spinner" aria-hidden="true"></div><h3>${esc(text)}</h3><p>This only takes a moment.</p></div>`;
  o.classList.add("show");
}
function hideOverlay() { $("#stageOverlay").classList.remove("show"); }
function showError(err, canUpload) {
  const e = err instanceof AppError ? err : new AppError("camera", "Something went wrong", String(err && err.message || err), ["Reload the page and try again."]);
  const o = $("#stageOverlay");
  o.innerHTML = `<div class="overlay-box" role="alert"><div class="err-icon" aria-hidden="true">⚠️</div><h3>${esc(e.title)}</h3><p>${esc(e.message)}</p>
    <ul>${e.fixes.map((f) => `<li>${f}</li>`).join("")}</ul>
    <button class="btn btn-primary btn-sm" id="retryBtn" type="button">Try again</button>
    ${canUpload ? '<button class="btn btn-ghost btn-sm" id="errUploadBtn" type="button">Upload a photo instead</button>' : ""}</div>`;
  o.classList.add("show");
  $("#retryBtn").onclick = () => startScanning();
  if (canUpload) $("#errUploadBtn").onclick = () => $("#uploadInput").click();
  $("#captureBtn").disabled = true;
}

/* ---------- photo upload fallback ---------- */
async function useUploadedFile(file) {
  if (!file) return;
  try { await loadModel(); } catch (e) { showError(e, false); return; }
  if (!bars_built()) buildBars();
  if (photoURL) URL.revokeObjectURL(photoURL);
  photoURL = URL.createObjectURL(file);
  photo.onload = () => { /* ready — loop will pick it up */ };
  photo.src = photoURL;
  mode = "photo"; photo.hidden = false; video.hidden = true;
  $("#hudLiveText").textContent = "PHOTO";
  resetPredictionState();
  hideOverlay();
  beginLoop();
  $("#uploadBtn span").textContent = "Back to camera";
}
const bars_built = () => $("#bars").children.length > 0;

async function backToCamera() {
  mode = "camera"; photo.hidden = true; video.hidden = false;
  $("#hudLiveText").textContent = "LIVE"; $("#uploadBtn span").textContent = "Upload photo";
  resetPredictionState();
  if (!stream) {
    showOverlay("loading", "Starting camera…");
    try { await startCamera(); hideOverlay(); beginLoop(); } catch (e) { showError(e, true); }
  }
}

/* =========================================================
   Capture
   ========================================================= */
function snapshot(src, maxW = 640) {
  const w0 = src.videoWidth || src.naturalWidth, h0 = src.videoHeight || src.naturalHeight;
  const scale = Math.min(1, maxW / w0);
  const c = document.createElement("canvas");
  c.width = Math.round(w0 * scale); c.height = Math.round(h0 * scale);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.72);
}

function capture(auto = false) {
  if (!running || !latest || session.idx >= CONFIG.zones.length) return;
  if (performance.now() < cooldownUntil) return;
  if (latest.kind === "bg") {
    toast("Point the camera at the car first.", "warn");
    const st = $("#stage"); st.classList.remove("shake"); void st.offsetWidth; st.classList.add("shake");
    return;
  }
  const zone = CONFIG.zones[session.idx];
  session.zones.push({
    zone, label: latest.label, kind: latest.kind, confidence: latest.conf,
    damage: isDamage(latest.label), thumb: snapshot(currentSource()),
  });
  cooldownUntil = performance.now() + 1800; // prevents double capture & gives time to move
  const f = $("#flash"); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go");
  toast(`${zone}: ${latest.label} (${(latest.conf * 100).toFixed(0)}%)${auto ? " · auto-captured" : ""}`, latest.kind === "ok" ? "ok" : "warn");
  session.idx++;
  resetPredictionState();
  if (session.idx >= CONFIG.zones.length) finishScan(); else renderZoneUI();
}

function undoLast() {
  if (!session.zones.length) return;
  session.zones.pop(); session.idx--;
  cooldownUntil = 0; resetPredictionState(); renderZoneUI();
}
function restartScan() {
  session.idx = 0; session.zones = []; cooldownUntil = 0;
  resetPredictionState(); renderZoneUI();
  toast("Scan restarted.", "info");
}

/* ---------- zone UI (diagram, chips, progress, thumbs) ---------- */
function renderZoneUI() {
  const n = CONFIG.zones.length, i = Math.min(session.idx, n - 1);
  $("#scanMeta").textContent = (session.type === "pickup" ? "Pick-up scan" : "Return scan") + " · " + session.plate;
  $("#zoneTitle").textContent = CONFIG.zones[i];
  $("#hudZone").textContent = CONFIG.zones[i].toUpperCase();
  $("#zoneCount").textContent = `Zone ${i + 1} of ${n}`;
  $("#zoneProgressBar").style.width = (session.zones.length / n) * 100 + "%";
  const pb = $("#zoneProgress"); pb.setAttribute("aria-valuenow", session.zones.length); pb.setAttribute("aria-valuemax", n);
  $$("#carDiagram .zone").forEach((z) => {
    const idx = CONFIG.zones.indexOf(z.dataset.zone), done = session.zones[idx];
    z.setAttribute("class", "zone" + (done ? " done-" + done.kind : idx === session.idx ? " active" : ""));
  });
  $("#zoneChips").innerHTML = CONFIG.zones.map((z, k) => {
    const d = session.zones[k];
    return `<li class="${k === session.idx ? "active" : ""}" data-kind="${d ? d.kind : ""}"><span>${esc(z)}</span><span class="st">${d ? esc(d.label) : k === session.idx ? "Scanning…" : "—"}</span></li>`;
  }).join("");
  $("#thumbs").innerHTML = session.zones.map((z) => `<img src="${z.thumb}" alt="${esc(z.zone)} capture">`).join("");
  $("#undoBtn").disabled = !session.zones.length;
}

/* =========================================================
   Finish → build scan record → report
   ========================================================= */
function makeReportId() {
  const r = () => Math.random().toString(36).slice(2, 6).toUpperCase();
  return "AD-" + Date.now().toString(36).slice(-4).toUpperCase() + "-" + r();
}

function finishScan() {
  const scan = {
    id: "s" + Date.now() + Math.random().toString(36).slice(2, 6), reportId: makeReportId(),
    type: session.type, plate: session.plate, renter: session.renter, ts: Date.now(),
    zones: session.zones.map(({ zone, label, kind, confidence, damage, thumb }) => ({ zone, label, kind, confidence, damage, thumb })),
    comparison: null, pickupRef: null, newDamages: 0, charge: 0,
  };
  if (scan.type === "return") {
    const pu = findPickup(scan.plate);
    if (pu) {
      scan.pickupRef = { id: pu.id, reportId: pu.reportId, ts: pu.ts };
      scan.comparison = scan.zones.map((after) => {
        const before = pu.zones.find((z) => z.zone === after.zone) || null;
        let status = "clear", charge = 0;
        if (after.damage && before && !before.damage) { status = "new"; charge = chargeFor(after.label); }
        else if (after.damage && before && before.damage) status = "existing";
        else if (after.damage && !before) { status = "new"; charge = chargeFor(after.label); }
        return { zone: after.zone, before, after, status, charge };
      });
      scan.newDamages = scan.comparison.filter((c) => c.status === "new").length;
      scan.charge = scan.comparison.reduce((s, c) => s + c.charge, 0);
    }
  }
  scans.push(scan); persist();
  currentScan = scan;
  stopScanning();
  setStep(3);
  renderReport(scan);
  navigate("report");
}

/* =========================================================
   Report rendering
   ========================================================= */
const ICON = { ok: "✓", warn: "!", bad: "✕" };
function chip(z, withPct = true) {
  const kind = z.kind || kindOf(z.label);
  return `<span class="chip chip-${kind}">${ICON[kind] || ""} ${esc(z.label)}${withPct ? " · " + (z.confidence * 100).toFixed(0) + "%" : ""}</span>`;
}

function verdictFor(scan) {
  const dmg = scan.zones.filter((z) => z.damage).length;
  if (scan.type === "pickup") {
    return dmg === 0
      ? { tone: "ok", icon: "✓", title: "No damage detected at pick-up", sub: "Vehicle recorded in clean condition on all four sides.", amount: "" }
      : { tone: "warn", icon: "!", title: `${dmg} existing damage${dmg > 1 ? "s" : ""} recorded at pick-up`, sub: "These will not be charged to the renter at return.", amount: "" };
  }
  if (!scan.comparison) {
    return { tone: "warn", icon: "?", title: "No pick-up scan found for this plate", sub: `Nothing to compare against. ${scan.zones.filter((z) => z.damage).length} damaged zone(s) seen at return.`, amount: "" };
  }
  if (scan.newDamages === 0) {
    const ex = scan.comparison.filter((c) => c.status === "existing").length;
    return { tone: "ok", icon: "✓", title: "Car returned in same condition ✓", sub: ex ? `${ex} pre-existing damage${ex > 1 ? "s" : ""} unchanged.` : "No new damage on any side.", amount: "" };
  }
  return { tone: "bad", icon: "✕", title: `${scan.newDamages} new damage${scan.newDamages > 1 ? "s" : ""} detected – ${money(scan.charge)}`, sub: "Estimated repair charge based on the configured price list.", amount: money(scan.charge) };
}

function renderReport(scan) {
  const v = verdictFor(scan), isReturn = scan.type === "return";
  let body = "";
  if (!isReturn || !scan.comparison) {
    body = `<div class="zone-grid">${scan.zones.map((z) => `
      <figure class="zone-card"><img src="${z.thumb}" alt="${esc(z.zone)} photo"><figcaption><b>${esc(z.zone)}</b>${chip(z)}</figcaption></figure>`).join("")}</div>`;
  } else {
    body = `<div class="cmp">${scan.comparison.map((c) => {
      const head = c.status === "new" ? `<span class="badge-new">NEW DAMAGE</span>` : c.status === "existing" ? `<span class="badge-existing">Pre-existing</span>` : "";
      return `<div class="cmp-row ${c.status === "new" ? "is-new" : ""}">
        <div class="cmp-head"><h3>${esc(c.zone)} ${head}</h3>${c.charge ? `<span class="cmp-charge">+ ${money(c.charge)}</span>` : ""}</div>
        <div class="cmp-pair">
          <figure><span>Pick-up</span>${c.before ? `<img src="${c.before.thumb}" alt="${esc(c.zone)} at pick-up">${chip(c.before)}` : "<em class='muted'>No data</em>"}</figure>
          <figure><span>Return</span><img src="${c.after.thumb}" alt="${esc(c.zone)} at return">${chip(c.after)}</figure>
        </div></div>`;
    }).join("")}</div>`;
    if (scan.newDamages) {
      body += `<table class="charges"><thead><tr><th>Estimated repair charges</th><th>Amount</th></tr></thead><tbody>${
        scan.comparison.filter((c) => c.charge).map((c) => `<tr><td>${esc(c.zone)} — ${esc(c.after.label)}</td><td>${money(c.charge)}</td></tr>`).join("")
      }</tbody><tfoot><tr><td>Total</td><td>${money(scan.charge)}</td></tr></tfoot></table>`;
    }
  }
  $("#reportRoot").innerHTML = `
  <article class="cert">
    <header class="cert-head">
      <div>
        <div class="brand" aria-hidden="true"><svg class="brand-mark"><use href="#logo-mark"/></svg><span class="brand-word">Acci<b>Dent</b></span></div>
        <h2>${isReturn ? "Return inspection report" : "Vehicle condition certificate"}</h2>
      </div>
      <div class="rid"><small>Report ID</small><b>${esc(scan.reportId)}</b></div>
    </header>
    <dl class="cert-meta">
      <div><dt>Plate</dt><dd>${esc(scan.plate)}</dd></div>
      <div><dt>Renter</dt><dd>${esc(scan.renter)}</dd></div>
      <div><dt>Type</dt><dd>${isReturn ? "Return" : "Pick-up"}</dd></div>
      <div><dt>Timestamp</dt><dd>${esc(fmtDate(scan.ts))}</dd></div>
    </dl>
    <section class="verdict verdict-${v.tone}" aria-label="Verdict">
      <div class="verdict-icon" aria-hidden="true">${v.icon}</div>
      <div class="verdict-text"><p class="verdict-title">${esc(v.title)}</p><p class="verdict-sub">${esc(v.sub)}</p></div>
      ${v.amount ? `<div class="verdict-amount">${esc(v.amount)}</div>` : ""}
    </section>
    ${body}
    <p class="cert-foot">${isReturn && scan.pickupRef ? `Compared with pick-up report ${esc(scan.pickupRef.reportId)} (${esc(fmtDate(scan.pickupRef.ts))}). ` : ""}Automated AI assessment; charges are estimates and should be confirmed by the agency. Generated by AcciDent.</p>
  </article>`;
}

/* =========================================================
   Fleet dashboard
   ========================================================= */
function statusOf(s) {
  if (s.type === "pickup") { const n = s.zones.filter((z) => z.damage).length; return n ? { tone: "warn", label: `${n} pre-existing` } : { tone: "ok", label: "Clean" }; }
  if (!s.comparison) return { tone: "warn", label: "No pick-up match" };
  return s.newDamages ? { tone: "bad", label: `${s.newDamages} new damage` } : { tone: "ok", label: "Same condition" };
}

function renderDashboard() {
  const list = [...scans].sort((a, b) => b.ts - a.ts);
  const total = list.reduce((s, x) => s + (x.charge || 0), 0);
  $("#dashStats").innerHTML = `
    <div class="dash-stat glass"><small>Total scans</small><b>${list.length}</b></div>
    <div class="dash-stat glass"><small>Pick-ups</small><b>${list.filter((s) => s.type === "pickup").length}</b></div>
    <div class="dash-stat glass"><small>Returns with new damage</small><b>${list.filter((s) => s.newDamages > 0).length}</b></div>
    <div class="dash-stat glass gold"><small>Estimated charges</small><b>${money(total)}</b></div>`;
  $("#dashEmpty").hidden = list.length > 0;
  $("#dashBody").innerHTML = list.map((s) => {
    const st = statusOf(s);
    return `<tr>
      <td><span class="plate-tag">${esc(s.plate)}</span></td><td>${esc(s.renter)}</td>
      <td>${s.type === "pickup" ? "Pick-up" : "Return"}</td><td>${esc(fmtDate(s.ts))}</td>
      <td><span class="chip chip-${st.tone}">${esc(st.label)}</span></td>
      <td class="num">${s.type === "return" && s.comparison ? money(s.charge) : "—"}</td>
      <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-open="${esc(s.id)}" type="button">View</button><button class="btn btn-danger-ghost btn-sm" data-del="${esc(s.id)}" type="button" aria-label="Delete scan ${esc(s.plate)}">✕</button></div></td></tr>`;
  }).join("");
  const btn = $("#clearAllBtn"); btn.hidden = !list.length; resetClearBtn();
}

let clearTimer = 0;
function resetClearBtn() { const b = $("#clearAllBtn"); b.textContent = "Clear all"; b.dataset.armed = ""; clearTimeout(clearTimer); }
function onClearAll() {
  const b = $("#clearAllBtn");
  if (!b.dataset.armed) { b.textContent = "Click again to confirm"; b.dataset.armed = "1"; clearTimer = setTimeout(resetClearBtn, 3500); return; }
  scans = []; currentScan = null; persist(); renderDashboard(); toast("All scans cleared.", "info");
}

/* =========================================================
   Hero: scene generation, parallax, responsive fit, scroll reveal
   ========================================================= */
function setupHero() {
  // The 3D car lives in hero3d.js (ES module). Here: the plate search pill → scan flow.
  $("#heroForm").addEventListener("submit", (e) => {
    e.preventDefault();
    pendingType = "pickup"; pendingPlate = $("#heroPlate").value.trim().toUpperCase() || null; navigate("scan");
  });
}
function setupReveal() {
  const els = $$(".stat,.grid-3>*,.grid-2>*,.steps-3>li,.section-head,.dash-stats,.table-card");
  if (!("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (!en.isIntersecting) return;
    en.target.classList.add("in"); io.unobserve(en.target);
    setTimeout(() => { en.target.style.transitionDelay = ""; }, 1100); // don't delay later hover effects
  }), { threshold: 0.12 });
  els.forEach((el) => {
    el.classList.add("reveal");
    el.style.transitionDelay = ([...el.parentElement.children].indexOf(el) % 4) * 90 + "ms";
    io.observe(el);
  });
}

/* =========================================================
   Wire up events
   ========================================================= */
function init() {
  loadScans();
  setupHero(); setupReveal();
  $("#detailsForm").addEventListener("submit", onDetailsSubmit);
  $("#plate").addEventListener("input", updatePickupHint);
  $$("input[name=scanType]").forEach((r) => r.addEventListener("change", updatePickupHint));

  $("#mirrorToggle").addEventListener("change", (e) => { mirror = e.target.checked; applyMirror(); resetPredictionState(); });
  $("#captureBtn").addEventListener("click", () => capture(false));
  $("#undoBtn").addEventListener("click", undoLast);
  $("#restartBtn").addEventListener("click", restartScan);
  $("#flipBtn").addEventListener("click", () => { facing = facing === "environment" ? "user" : "environment"; startScanning(); });
  $("#uploadBtn").addEventListener("click", () => { if (mode === "photo") backToCamera(); else $("#uploadInput").click(); });
  $("#uploadInput").addEventListener("change", (e) => { useUploadedFile(e.target.files[0]); e.target.value = ""; });

  $("#printBtn").addEventListener("click", () => window.print());
  $("#newScanBtn").addEventListener("click", () => { pendingType = "pickup"; navigate("scan"); });
  $("#clearAllBtn").addEventListener("click", onClearAll);
  $("#menuBtn").addEventListener("click", () => {
    const nav = $("#mainNav"); const open = nav.classList.toggle("open"); $("#menuBtn").setAttribute("aria-expanded", String(open));
  });

  // Delegated clicks: CTA buttons, dashboard row actions
  document.addEventListener("click", (e) => {
    const start = e.target.closest("[data-start]");
    if (start) { e.preventDefault(); pendingType = start.dataset.start; navigate("scan"); return; }
    const open = e.target.closest("[data-open]");
    if (open) { currentScan = scans.find((s) => s.id === open.dataset.open) || null; if (currentScan) { renderReport(currentScan); navigate("report"); } return; }
    const del = e.target.closest("[data-del]");
    if (del) { scans = scans.filter((s) => s.id !== del.dataset.del); if (currentScan && currentScan.id === del.dataset.del) currentScan = null; persist(); renderDashboard(); }
  });

  // Stage shortcuts: Space = capture, R = restart, D = dashboard
  const typing = (t) => t && (t.tagName === "INPUT" && t.type !== "checkbox" && t.type !== "radio" || t.tagName === "TEXTAREA" || t.isContentEditable);
  const inScan = () => currentView === "scan" && !$("#step-scan").hidden;
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    const k = e.key.toLowerCase();
    if (e.key === " " && inScan()) { e.preventDefault(); capture(false); }
    else if (k === "r") { if (inScan()) restartScan(); else { pendingType = null; navigate("scan"); } }
    else if (k === "d") navigate("dashboard");
  });
  document.addEventListener("keyup", (e) => { if (e.key === " " && inScan() && !typing(e.target)) e.preventDefault(); });

  window.addEventListener("hashchange", route);
  window.addEventListener("pagehide", stopScanning);
  route();

  // Warm up the model in the background so the live demo starts instantly
  if (!/XXXXXXX/.test(MODEL_URL)) setTimeout(() => loadModel().catch(() => {}), 600);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
