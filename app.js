// SControll in the browser: the Android app's pages over Web Bluetooth / Web Serial, so it
// also runs on an iPhone (in the Bluefy browser - Safari has no Bluetooth). Same protocol,
// same config files, same recordings as the Android app and RobotConfig.
import * as P from "./protocol.js";
import { fightLabel, resetLabel, resetBad } from "./telemetry.js";
import { Model } from "./model.js";
import { downloadText } from "./util.js";
import { BleLink, SerialLink, hasBluetooth, hasSerial } from "./link.js";
import { Capture, AXES, peaks } from "./noise.js";
import { parseLog, indexAt, MOVES } from "./replay.js";

const M = new Model();
window.M = M;                                // (for poking at it from the console / tests)
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- tiny DOM kit
function h(tag, a, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(a || {})) {
    if (k === "class") e.className = v;
    else if (k === "style") e.style.cssText = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
let CUR = [];                                // the open page's update functions
const live = (fn) => { CUR.push(fn); return fn; };
const header = (t, first) => h("div", { class: "hdr" + (first ? " first" : "") }, t);
function note(t, color) {
  const e = h("div", { class: "note" });
  if (typeof t === "function") live(() => { const v = t(); const [s, c] = Array.isArray(v) ? v : [v, color]; e.textContent = s || ""; e.style.color = c || ""; e.hidden = !s; })();
  else { e.textContent = t; if (color) e.style.color = color; }
  return e;
}
const card = (...k) => h("div", { class: "card" }, ...k);
const subh = (t) => h("div", { class: "subh" }, t);
function srow(label, help, control) {
  const l = h("div", { class: "lbl" }, label, help ? h("span", { class: "i" }, " ⓘ") : null, help ? h("div", { class: "help" }, help) : null);
  if (help) l.onclick = () => l.classList.toggle("open");
  return h("div", { class: "srow" }, l, control);
}
function numberBox(get, set, o = {}) {
  const { suffix = "", zero = null, scale = 1, enabled = () => true } = o;
  const lo = () => o.min ?? 0, hi = () => o.max ?? 65535;                 // (read each time: may be getters)
  const show = (v) => v === null || v === undefined ? "" : v === 0 && zero ? zero : scale === 1000 ? (v / 1000).toFixed(3) : String(v);
  const inp = h("input", { type: "text", inputmode: scale === 1000 ? "decimal" : "numeric", enterkeyhint: "done" });
  const commit = () => {
    const t = inp.value.trim(), cur = get();
    let v = zero && t.toLowerCase() === zero ? 0 : scale === 1000 ? Math.round(parseFloat(t.replace(",", ".")) * 1000) : parseInt(t, 10);
    if (isNaN(v)) { inp.value = show(cur); return; }
    v = Math.max(lo(), Math.min(hi(), v));
    inp.value = show(v);
    if (v !== cur) set(v);
  };
  inp.addEventListener("change", commit);
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { commit(); inp.blur(); } });
  const bump = (d) => () => { const v = get(); if (v !== null && v !== undefined) set(Math.max(lo(), Math.min(hi(), v + d * (o.step ?? 1)))); };
  const minus = h("button", { onclick: bump(-1) }, "−"), plus = h("button", { onclick: bump(1) }, "+");
  live(() => {
    const v = get(), en = enabled() && v !== null && v !== undefined;
    if (document.activeElement !== inp) inp.value = show(v);
    minus.disabled = plus.disabled = !en; inp.disabled = !enabled();
  })();
  return h("div", { class: "num" }, minus, inp, plus, suffix ? h("span", { class: "suf" }, suffix) : null);
}
const numberRow = (label, help, get, set, o) => srow(label, help, numberBox(get, set, o));
function toggle(get, set, enabled = () => true) {
  const inp = h("input", { type: "checkbox", onchange: () => set(inp.checked) });
  live(() => { const v = get(); inp.checked = !!v; inp.disabled = v === null || v === undefined || !enabled(); })();
  return h("label", { class: "sw" }, inp, h("span"));
}
const toggleRow = (label, help, get, set, en) => srow(label, help, toggle(get, set, en));
function choice(get, options, set, enabled = () => true) {
  const s = h("select", { onchange: () => set(+s.value) }, ...options.map((o, i) => h("option", { value: i }, o)));
  live(() => { const v = get(); if (document.activeElement !== s) s.value = v ?? ""; s.disabled = v === null || v === undefined || !enabled(); })();
  return s;
}
const choiceRow = (label, help, get, options, set, en) => srow(label, help, choice(get, options, set, en));
function statRow(label, get) {
  const v = h("span", { class: "val" });
  live(() => { const r = get(); const [t, c] = Array.isArray(r) ? r : [r, null]; v.textContent = t ?? "—"; v.style.color = c || ""; })();
  return h("div", { class: "srow" }, h("div", { class: "lbl", style: "color:var(--lo)" }, label), v);
}
function btn(label, onclick, cls = "", enabled) {
  const b = h("button", { class: "btn " + cls, onclick }, label);
  if (enabled) live(() => { b.disabled = !enabled(); })();
  return b;
}
const brow = (...k) => h("div", { class: "brow" }, ...k);
function chips(items) {   // [[label, selected(), onClick]]
  const els = items.map(([l, sel, click]) => { const c = h("button", { class: "chip", onclick: click }, l); live(() => c.classList.toggle("sel", !!sel()))(); return c; });
  return h("div", { class: "chips" }, ...els);
}
function bannerEl() {
  const e = h("div", { class: "banner" });
  live(() => {
    const c = M.connected, d = M.dump, r = P.ROBOTS[M.shownRobot].label;
    const t = c && !M.consoleUp ? "This firmware has no BLE console: settings need USB (or a USB flash once)."
      : c && !d ? "Reading the robot's settings…" : !c && !d ? `Connect ${r} once - then its settings show here, also offline.`
      : !c ? `Not connected: ${r}'s last settings. Changes are kept and sent when it connects${M.offline.length ? ` (${M.offline.length} waiting)` : ""}.` : null;
    e.textContent = t || ""; e.hidden = !t;
  })();
  return e;
}
const saveBtn = () => btn(M.shownRobot === "minisumo" ? "Save → EEPROM" : "Save settings → robot", () => M.cfgCmd("save"));
const esp = () => M.shownRobot === "espdev";
const es = (k) => M.dump?.ES?.[k];
const st = (k) => M.dump?.ST?.[k];
function confirmBox(title, text, ok, okLabel = "Yes") {
  const d = $("dlg");
  d.replaceChildren(h("h3", { style: "margin-top:0" }, title), h("p", { style: "color:var(--lo)" }, text),
    brow(h("button", { class: "btn", onclick: () => d.close() }, "Cancel"), h("button", { class: "btn warn", onclick: () => { d.close(); ok(); } }, okLabel)));
  d.showModal();
}
function pickFile(accept, cb, binary = false) {
  const i = h("input", { type: "file", accept, style: "display:none" });
  i.onchange = () => { const f = i.files[0]; if (!f) return; const r = new FileReader();
    r.onload = () => cb(f.name, r.result); if (binary) r.readAsArrayBuffer(f); else r.readAsText(f); i.remove(); };
  document.body.append(i); i.click();
}

// ---------------------------------------------------------------- pages
const PAGES = [
  ["stats", "Stats", "Live", true, true], ["drive", "Drive", "Live", true, false], ["imu", "IMU", "Live", true, false],
  ["oled", "OLED mirror", "Live", true, false], ["tof", "ToF sensors", "Settings", true, true], ["toferr", "ToF errors", "Settings", true, true],
  ["line", "Line sensors", "Settings", true, true], ["driving", "Driving / motors", "Settings", true, true],
  ["strategy", "Strategy", "Settings", true, true], ["servo", "Servo / flag", "Settings", true, true],
  ["case", "Case test", "Tools", true, true], ["configs", "Configs", "Tools", true, true], ["replay", "Replay", "Tools", true, true],
  ["noise", "IMU noise", "Tools", true, false], ["sd", "SD card", "Tools", true, false], ["firmware", "Firmware upload", "Tools", true, false],
  ["console", "Console", "Tools", true, true]];
const BUILD = {};
let page = localStorage.getItem("page") || "stats", pageRobot = null, leave = null;

function showPage(id) {
  const def = PAGES.find((p) => p[0] === id && (esp() ? p[3] : p[4])) || PAGES[0];
  page = def[0];
  localStorage.setItem("page", page);
  leave?.(); leave = null;
  CUR = [];
  pageRobot = M.shownRobot;
  const el = h("div", { class: "page" });
  const r = BUILD[page](el);
  if (typeof r === "function") leave = r;
  $("main").replaceChildren(el);
  $("main").scrollTop = 0;
  $("pageLbl").textContent = def[1];
  $("bar").hidden = ["drive", "console", "replay"].includes(page);
  buildNav();
}

// -- Stats
BUILD.stats = (el) => {
  const L = () => M.live, S = () => M.sys, c = () => M.connected;
  el.append(header("Stats", true), board3d(140, () => L()?.quat),
    h("div", { style: "height:12px" }),
    card(statRow("Robot", () => M.robot ? P.ROBOTS[M.robot].label : "—"),
      statRow("Link", () => c() ? M.transport : "—"),
      statRow("Fight", () => !c() ? "—" : M.running ? "RUNNING" : fightLabel(L()) + (L()?.armed && !L()?.run ? "  · armed" : "")),
      statRow("Battery", () => c() && L() ? [(L().batt / 1000).toFixed(2) + " V", "var(--accent)"] : "—"),
      statRow("Temperature", () => c() && S() ? S().temp.toFixed(1) + " °C" : "—"),
      statRow("CPU (fight / aux)", () => c() && S() ? `${S().cpu1}% / ${S().cpu0}%` : "—"),
      statRow("Firmware build", () => c() ? M.build || "…" : "—"),
      statRow("Uptime", () => c() && S() ? fmtUp(S().uptime) : "—"),
      statRow("Last reset", () => c() && S() ? [resetLabel(S().reset), resetBad(S().reset) ? "var(--danger)" : null] : "—"),
      statRow("Heap free / min", () => c() && S() ? `${S().heapFree >> 10} / ${S().heapMin >> 10} KB` : "—"),
      statRow("Sensor case", () => L() && L().fightCase >= 0 ? `${L().fightCase}  ${P.caseNames(L().fightCase)}` : "—"),
      statRow("Frames / s (live / sys)", () => c() ? `${M.liveHz.toFixed(0)} / ${M.sysHz.toFixed(1)}` : "—"),
      statRow("Frames lost", () => c() ? [String(M.dropped), M.dropped ? "var(--warn)" : null] : "—")),
    note(() => c() && M.robot === "espdev" && M.liveHz > 0 && !S() ? ["No SYS frames: this link's packets are too small for them (often on iPhone) - temperature, CPU and SD card info can't come.", "var(--warn)"] : ""),
    note(() => M.firmwareTooOld ? ["This firmware sends no extended telemetry - flash a newer one.", "var(--warn)"] : ""));
  if (esp()) el.append(header("Robot"), bannerEl(), card(
    numberRow("Low-battery warning", null, () => es(P.ES.LOWBATT), (v) => M.setEs("lowbatt", P.ES.LOWBATT, v), { min: 3000, max: 13000, step: 50, suffix: "mV" }),
    toggleRow("BLE radio", "Applies at once. Off over BLE ends this link (USB brings it back).", () => es(P.ES.RADIO) === undefined ? null : !!es(P.ES.RADIO),
      (on) => M.setEs("radio", P.ES.RADIO, on ? 1 : 0)),
    choiceRow("OLED brightness", "The robot's screen (SETTINGS 'Screen').", () => es(P.ES.SCREEN), ["medium", "high (daylight)", "low"],
      (i) => M.setEs("screen", P.ES.SCREEN, i))),
    note(() => { const t = M.timing, s = S();
      return t ? `Sensor timing: pass ${t[0]} / ${t[1]} us, ${t[2]} readings/s, edge read every ≤ ${t[3]} us, line read ${t[4]} us, CPU ${t[5]}% / ${t[6]}%`
        : s ? `Sensor timing: pass ${s.passAvg} / ${s.passMax} us, ${s.reads} readings/s, edge read every ≤ ${s.lineGap} us, line read ${s.lineRead} us` : "Sensor timing: —"; }));
  el.append(header("Recording"), card(srow("Rate", null, h("div", { class: "chips", style: "margin:0" },
    ...[10, 25, 50].map((hz) => { const b = h("button", { class: "chip", onclick: () => M.setRate(hz) }, hz + " Hz"); live(() => b.classList.toggle("sel", M.rateHz === hz))(); return b; }))),
    statRow("Rows", () => M.rec.on ? String(M.rec.count) : "—")));
  const rb = h("button", { class: "btn", onclick: () => M.rec.on ? M.stopRecording() : M.startRecording() });
  live(() => { rb.textContent = M.rec.on ? `Stop recording (${M.rec.count} rows) - saves the CSV` : "Start recording"; rb.className = "btn" + (M.rec.on ? " danger" : ""); rb.disabled = !M.rec.on && !c(); })();
  el.append(rb, note("Saves every LIVE frame with all robot data as a CSV download - the Android app's format; the Replay page and RobotConfig's Telemetry tab play it."));
  if (esp()) el.append(header("Actions"), btn("Calibrate IMU (robot flat + still)", () => M.imuCalibrate(), "", c),
    note(() => M.imuCal ? [M.imuCal[0], M.imuCal[1] ? "var(--accent)" : "var(--danger)"] : ""));
};
const fmtUp = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

// -- Drive: two vertical sticks, one per side
BUILD.drive = (el) => {
  const DEAD = 0.08, val = [0, 0];
  let max = 200;
  const speed = (v) => Math.abs(v) < DEAD ? 0 : Math.round(Math.sign(v) * (Math.abs(v) - DEAD) / (1 - DEAD) * max);
  const can = () => M.connected && M.robot === "espdev";
  let sent = [0, 0];
  const push = () => {
    const lr = [speed(val[0]), speed(val[1])];
    if (lr[0] !== sent[0] || lr[1] !== sent[1]) { sent = lr; if (can()) M.link.drive(lr[0], lr[1]); }
  };
  const stick = (k, name) => {
    const cv = h("canvas"), lab = h("div", { class: "lab" });
    let id = null;
    const at = (e) => { const r = cv.getBoundingClientRect(); return Math.max(-1, Math.min(1, ((r.top + r.height / 2) - e.clientY) / (r.height / 2 - 40))); };
    cv.addEventListener("pointerdown", (e) => { if (!can() || id !== null) return; id = e.pointerId; cv.setPointerCapture(id); val[k] = at(e); push(); e.preventDefault(); });
    cv.addEventListener("pointermove", (e) => { if (e.pointerId !== id) return; val[k] = at(e); push(); });
    const up = (e) => { if (e.pointerId !== id) return; id = null; val[k] = 0; push(); };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
    live(() => {
      const out = speed(val[k]);
      lab.textContent = `${name}  ${out > 0 ? "+" : ""}${out}`; lab.style.color = out ? "var(--accent)" : "";
      const w = cv.clientWidth, hh = cv.clientHeight, dpr = devicePixelRatio || 1;
      if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = hh * dpr; }
      const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
      const cx = w / 2, mid = hh / 2, travel = hh / 2 - 40, y = mid - val[k] * travel;
      g.fillStyle = "#2a2d32"; g.fillRect(cx - 6, 30, 12, hh - 60);
      g.strokeStyle = "#2e3136"; g.beginPath(); g.moveTo(14, mid); g.lineTo(w - 14, mid); g.stroke();
      g.fillStyle = val[k] > 0 ? "#37c87160" : "#e5484d60"; g.fillRect(cx - 6, Math.min(y, mid), 12, Math.abs(y - mid));
      g.fillStyle = val[k] ? "#37c871" : "#555a61"; g.beginPath(); g.arc(cx, y, Math.min(w * 0.32, 60), 0, 7); g.fill();
    });
    return h("div", { class: "stick" }, lab, cv);
  };
  const slider = h("input", { type: "range", min: 60, max: 255, value: max, oninput: () => { max = +slider.value; push(); } });
  const maxLbl = h("span", { style: "width:70px" });
  live(() => { maxLbl.textContent = "max " + max; });
  el.append(h("div", { class: "brow", style: "align-items:center" }, h("div", { class: "hdr first", style: "flex:none" }, "Drive"),
    note(() => M.live && M.connected ? `motors ${M.live.applied[0]} / ${M.live.applied[1]}` : "")),
    note(() => !M.connected ? "Connect the robot to drive it." : M.robot !== "espdev" ? ["shutDown's firmware has no drive command (only the 0.6 s motor test on the Driving page).", "var(--warn)"]
      : M.live?.run ? ["A fight is on: the robot ignores manual driving.", "var(--warn)"] : "Left stick = left wheels, right stick = right wheels. Let go = stop."),
    h("div", { class: "brow", style: "align-items:center;margin:6px 0" }, maxLbl, slider),
    h("div", { class: "sticks" }, stick(0, "LEFT"),
      h("div", { style: "flex:none;width:64px;display:flex;align-items:center" }, h("button", { class: "btn danger", onclick: () => { val[0] = val[1] = 0; push(); M.fightStop(); } }, "STOP")),
      stick(1, "RIGHT")));
  let wake = null;
  try { navigator.wakeLock?.request("screen").then((w) => (wake = w)).catch(() => {}); } catch (e) {}
  return () => { val[0] = val[1] = 0; push(); M.link?.stopMotors?.(); wake?.release?.(); };
};

// -- IMU
BUILD.imu = (el) => {
  let h0 = 0;
  const ei = () => M.snap?.EI;
  const q = () => M.live?.quat || (ei() ? [ei()[6] / 1e4, ei()[7] / 1e4, ei()[8] / 1e4, ei()[9] / 1e4] : null);
  const ang = () => q() ? robotAngles(q()) : null;
  M.useSnaps(true);
  const acc = () => M.live?.accel || (ei() ? ei().slice(0, 3) : null), gyr = () => M.live?.gyro || (ei() ? ei().slice(3, 6).map((v) => v / 10) : null);
  el.append(header("IMU", true), board3d(240, () => q() && unturn(q(), h0)),
    brow(btn("Zero heading", () => { h0 = ang()?.[2] || 0; }), btn("Reset view", () => { h0 = 0; })),
    card(statRow("Tilt", () => { const e = ei(); if (!e) return "—"; const t = e[10];
        return [(t / 10).toFixed(1) + "°" + (t >= 10 ? "  " + ({ 1: "left side up", "-1": "right side up" }[e[11]] || "side not learned") : ""), t >= 45 ? "var(--warn)" : null]; }),
      statRow("Attitude", () => !M.connected ? "—" : M.live?.tipped ? ["TIPPED", "var(--warn)"] : ei() && ei()[10] >= 45 ?
        [es(P.ES.IMU) === 0 ? "LIFTED (IMU off: no back-off)" : "LIFTED: backs off", "var(--warn)"] : ["Upright", "var(--accent)"]),
      statRow("Roll / pitch", () => ang() ? `${ang()[0].toFixed(1)}° / ${ang()[1].toFixed(1)}°` : "—"),
      statRow("Heading", () => ang() ? `${wrap180(ang()[2] - h0).toFixed(0)}°` : "—"),
      statRow("G-force", () => acc() ? (Math.hypot(...acc()) / 1000).toFixed(2) + " g" : "—"),
      statRow("Accel x/y/z", () => acc() ? acc().join(" / ") + " mg" : "—"),
      statRow("Rotation x/y/z", () => gyr() ? gyr().map((v) => v.toFixed(0)).join(" / ") + " °/s" : "—")),
    note("Roll: left side up = +. Pitch: front up = +. Heading: turned since 'Zero heading' (gyro only, drifts). The fight backs off from 4.5° (TILT BACK-OFF)."),
    header("Robot IMU"), note("Put the robot on a flat table, hands off, then calibrate: the way it sits becomes level and the gyro is re-zeroed (~1 s), then saved."),
    btn("Calibrate level (robot flat)", () => M.imuCalibrate(), "", () => M.connected),
    brow(btn("Learn: left side up", () => M.send("tiltleft"), "", () => M.connected), btn("Learn: right side up", () => M.send("tiltright"), "", () => M.connected)),
    note("Hold that side up 4°+, still, then tap. Do both: together they cancel the tip forward / back lifting a side gives."),
    note(() => M.imuCal ? [M.imuCal[0], M.imuCal[1] ? "var(--accent)" : "var(--danger)"] : ""),
    card(toggleRow("Tilt back-off in fights", "OLED SETTINGS > IMU: lifted on a side, the fight backs off.", () => es(P.ES.IMU) === undefined ? null : !!es(P.ES.IMU),
      (on) => M.setEs("imu", P.ES.IMU, on ? 1 : 0))));
  return () => M.useSnaps(false);
};
const wrap180 = (a) => ((a + 180) % 360 + 360) % 360 - 180;
function robotAngles(q) {
  let [w, x, y, z] = q; const n = Math.hypot(w, x, y, z) || 1; w /= n; x /= n; y /= n; z /= n;
  const d = 180 / Math.PI;
  return [Math.asin(Math.max(-1, Math.min(1, 2 * (x * z - w * y)))) * d, Math.asin(Math.max(-1, Math.min(1, 2 * (y * z + w * x)))) * d,
    Math.atan2(1 - 2 * (x * x + z * z), 2 * (x * y - w * z)) * d];
}
function unturn(q, h0) {
  if (!h0) return q;
  const a = -h0 * Math.PI / 360, zw = Math.cos(a), zz = Math.sin(a);
  return [zw * q[0] - zz * q[3], zw * q[1] - zz * q[2], zw * q[2] + zz * q[1], zw * q[3] + zz * q[0]];
}
/** The robot as a box turned by the IMU quaternion, seen from behind-above (chip: left +x, front +y, up -z). */
function board3d(height, getQ) {
  const cv = h("canvas", { style: `height:${height}px;background:var(--panel);border-radius:10px` });
  live(() => {
    const w = cv.clientWidth, hh = height, dpr = devicePixelRatio || 1;
    if (!w) return;
    if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = hh * dpr; }
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
    const q = getQ();
    if (!q) { g.fillStyle = "#8a9199"; g.font = "13px sans-serif"; g.textAlign = "center"; g.fillText(M.connected ? "waiting for the IMU…" : "Connect to view", w / 2, hh / 2); return; }
    let [qw, qx, qy, qz] = q; const n = Math.hypot(qw, qx, qy, qz) || 1; qw /= n; qx /= n; qy /= n; qz /= n;
    const R = [[1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz), 2 * (qx * qz + qw * qy)],
      [2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx)],
      [2 * (qx * qz - qw * qy), 2 * (qy * qz + qw * qx), 1 - 2 * (qx * qx + qy * qy)]];
    const a = 0.45, ca = Math.cos(a), sa = Math.sin(a), s = Math.min(w, hh) / 190, F = 420;
    const proj = ([rx, ry, rz]) => {                    // robot (left, front, up) -> screen
      const c = [rx, ry, -rz];
      const X = R[0][0] * c[0] + R[0][1] * c[1] + R[0][2] * c[2], Y = R[1][0] * c[0] + R[1][1] * c[1] + R[1][2] * c[2], Z = R[2][0] * c[0] + R[2][1] * c[1] + R[2][2] * c[2];
      const sx = -X, sy0 = Z, d0 = Y, sy = sy0 * ca - d0 * sa, d = d0 * ca + sy0 * sa, k = F / (F + d + 140);
      return [w / 2 + sx * s * k * 1.6, hh / 2 + 10 + sy * s * k * 1.6, d];
    };
    const B = 49, Hh = 40, v = (x, y, z) => [x, y, z];
    const faces = [
      [[v(-B, -B, Hh), v(B, -B, Hh), v(B, B, Hh), v(-B, B, Hh)], "#4a4f57"],           // top
      [[v(-B, B, 0), v(B, B, 0), v(B, B, Hh), v(-B, B, Hh)], "#37c871"],                 // front
      [[v(-B, -B, 0), v(B, -B, 0), v(B, -B, Hh), v(-B, -B, Hh)], "#33373d"],             // back
      [[v(B, -B, 0), v(B, B, 0), v(B, B, Hh), v(B, -B, Hh)], "#3b4047"],                 // left
      [[v(-B, -B, 0), v(-B, B, 0), v(-B, B, Hh), v(-B, -B, Hh)], "#3b4047"],             // right
      [[v(-B, -B, 0), v(B, -B, 0), v(B, B, 0), v(-B, B, 0)], "#222428"]];                // bottom
    const pf = faces.map(([pts, col]) => { const pp = pts.map(proj); return [pp, col, pp.reduce((a2, p) => a2 + p[2], 0) / 4]; }).sort((x, y) => y[2] - x[2]);
    for (const [pp, col] of pf) { g.fillStyle = col; g.strokeStyle = "#17181a"; g.beginPath(); pp.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); g.fill(); g.stroke(); }
    const arrow = [v(0, B + 25, Hh / 2), v(0, B, Hh / 2)].map(proj);   // the front
    g.strokeStyle = "#37c871"; g.lineWidth = 3; g.beginPath(); g.moveTo(arrow[1][0], arrow[1][1]); g.lineTo(arrow[0][0], arrow[0][1]); g.stroke(); g.lineWidth = 1;
  });
  return cv;
}

// -- OLED mirror
BUILD.oled = (el) => {
  const cv = h("canvas", { width: 128, height: 64, style: "width:100%;aspect-ratio:2/1" });
  let last = null;
  live(() => {
    const fb = M.screen;
    if (!fb || fb === last) return;
    last = fb;
    const g = cv.getContext("2d"), img = g.createImageData(128, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
      const on = fb[(y >> 3) * 128 + x] & (1 << (y & 7)), o = (y * 128 + x) * 4;
      img.data[o] = on ? 0x37 : 0x0a; img.data[o + 1] = on ? 0xc8 : 0x14; img.data[o + 2] = on ? 0x71 : 0x0e; img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
  el.append(header("OLED mirror", true), h("div", { class: "oled" }, cv),
    note(() => !M.connected ? "Connect to mirror the screen." : M.screen ? "Live copy of the robot's 128x64 display (~2.5 fps)." : "waiting for frames…"));
  M.link?.screenMirror?.(true);
  return () => M.link?.screenMirror?.(false);
};

// -- ToF sensors
BUILD.tof = (el) => {
  const r = M.shownRobot;
  let open = -1, slot = -1, fside = 0;
  const rows = [...Array(P.NTOF)].map((_, i) => {
    const cb = h("input", { type: "checkbox", checked: true, onclick: (e) => { e.stopPropagation(); M.showSensor[i] = cb.checked; } });
    const nm = h("b"), sub = h("small"), dist = h("span", { class: "val", style: "width:70px;text-align:right" }), det = h("span", { class: "tag" }, "DET"), dok = h("span", { class: "tag info" }, "DIST");
    const bar = h("div"), more = h("div", { class: "mono", style: "padding:4px 2px" });
    const row = h("div", { class: "tof", onclick: () => { open = open === i ? -1 : i; } }, h("div", { class: "r1" }, cb, h("div", { class: "nm" }, nm, sub), dist, det, dok),
      h("div", { class: "bar", style: "margin:4px 0" }, bar), more);
    live(() => {
      const t = M.tofNow()[i], side = M.flagSide(), flagged = side >= 0 && i === P.flagSensors(r)[side];
      nm.textContent = P.sensorName(r, i) + (flagged ? " ⚑" : "");
      sub.textContent = t && t.online ? P.statusText(t.status) : "offline";
      dist.textContent = t && t.online ? `${t.dist} mm` : "—";
      det.classList.toggle("on", !!(t && t.online && t.detect)); dok.classList.toggle("on", !!(t && t.online && t.distOk));
      bar.style.width = (t && t.online && t.detect ? Math.max(0, 100 - t.dist / 4) : 0) + "%";
      bar.style.background = t?.distOk ? "var(--accent)" : "var(--warn)";
      more.hidden = open !== i || !t;
      if (open === i && t) more.textContent = `sigma ${t.sigma} mm   spad ${t.spad}\nsignal ${P.mcps(t.signal)}   ambient ${P.mcps(t.ambient)} MCPS\nsig/sp ${P.mcps(t.sigsp)}   amb/sp ${P.mcps(t.ambsp)} MCPS` +
        (t.detect ? "\nWhy DETECT: " + P.whyDetect(M.dump, M.flagSlot(i), t) : "");
    })();
    return row;
  });
  el.append(header("ToF sensors - live", true),
    chips([[ "⏸ Pause / ▶ Resume", () => M.paused, () => M.setPaused(!M.paused)],
      ["⏸ on next detect", () => M.armDetect, () => { if (!M.armDetect && !M.showSensor.some(Boolean)) return M.addLog("tick a sensor to watch"); M.armDetect = !M.armDetect; if (M.armDetect && M.paused) M.setPaused(false); }]]),
    card(...rows), note(() => M.tofNow().every((t) => !t) ? (M.connected ? "Waiting for readings…" : "Connect to see the live readings.") : ""),
    header("Settings"), bannerEl());
  if (r === "espdev") el.append(card(...[...Array(7)].map((_, i) => toggleRow(P.sensorName(r, i),
    i ? null : "Off: a faulty sensor - never read or reconnected, held in shutdown, seeing nothing. (The robot's SENSORS pane.) Needs Save.",
    () => es(P.ES.TOFOFF) === undefined ? null : !((es(P.ES.TOFOFF) >> i) & 1),
    (on) => { const m = es(P.ES.TOFOFF) || 0; M.setEs("tofoff", P.ES.TOFOFF, on ? m & ~(1 << i) : m | (1 << i)); }))), h("div", { style: "height:10px" }));
  if (r === "minisumo") el.append(card(
    toggleRow("INT LED = detect", "Each sensor's GPIO1 LED lights when a target is in its [dist ≥, dist ≤] band.", () => M.dump?.IN === undefined ? null : !!M.dump.IN,
      (on) => M.set(`intr ${on ? 1 : 0}`, (d) => { d.IN = on ? 1 : 0; })),
    numberRow("Timing budget", "Ranging budget per sensor: lower = faster, higher = cleaner / longer range.", () => M.dump?.TB, (v) => M.set(`tb ${v}`, (d) => { d.TB = v; }),
      { min: 10, max: 200, suffix: "ms" })), h("div", { style: "height:10px" }));
  const gval = (name) => { const d = M.dump; if (!d) return null; if (slot >= 0) return P.gateOf(d, slot, name);
    const vs = [...Array(P.NTOF)].map((_, i) => P.gateOf(d, i, name)); return vs.every((v) => v === vs[0]) ? vs[0] : null; };
  const gateRow = (getSlot, name, getVal) => {
    const [, label, kind] = P.GATE[name];
    if (kind === "bool") return toggleRow(label, P.GATE_HELP[name], () => { const v = getVal(name); return v === null || v === undefined ? null : !!v; }, (on) => M.setGate(getSlot(), name, on ? 1 : 0));
    return numberRow(label, P.GATE_HELP[name], () => getVal(name), (v) => M.setGate(getSlot(), name, v),
      kind === "mcps" ? { scale: 1000, step: 100 } : { step: name.startsWith("dist") || name === "cap" ? 10 : 1 });
  };
  el.append(chips([["ALL", () => slot === -1, () => { slot = -1; }], ...[...Array(P.NTOF)].map((_, i) => [P.sensorShort(r, i), () => slot === i, () => { slot = i; }])]),
    note(() => slot < 0 ? "ALL: sets every sensor at once (\"—\" = they differ)." : P.sensorName(r, slot)),
    card(subh("Threshold / presence - does it SEE something (DETECT)"), ...P.THRESH_GATES.map((n) => gateRow(() => slot, n, gval)),
      subh("Distance quality - is the distance trusted (DIST?)"), ...P.DIST_GATES.map((n) => gateRow(() => slot, n, gval))));
  // flag profiles (gate slots 7 / 8)
  const fslot = () => P.NTOF + fside, fval = (n) => P.gateOf(M.dump, fslot(), n);
  const mask = (field) => { const box = h("div", { class: "chips", style: "padding:4px 12px" });
    const bs = P.TOF_STATUS.map((s, k) => { const b = h("button", { class: "chip", onclick: () => { const m = fval(field); if (m !== undefined) M.setGate(fslot(), field, m ^ (1 << k)); } }, `${k} ${s[0]}`);
      live(() => b.classList.toggle("sel", !!((fval(field) >> k) & 1)))(); return b; });
    box.append(...bs); return box; };
  const fsec = h("div");
  live(() => { fsec.hidden = !!M.dump && !M.dump.G?.[P.NTOF]; })();
  fsec.append(header("Flag in view"),
    note(() => { const s = M.flagSide(); return s < 0 ? "Flag now: not down on a side - every sensor uses its normal gates."
      : [`Flag now: down ${s ? "RIGHT" : "LEFT"} - ${P.sensorName(r, P.flagSensors(r)[s])} uses the flag-${s ? "right" : "left"} gates.`, "var(--warn)"]; }),
    note("While the flag servo is at its left position, SHARP_L has the flag in view and uses the flag-left gates below instead of its own; at the right position SHARP_R uses flag right. Save keeps them."),
    chips([0, 1].map((s) => [`${P.sensorShort(r, P.flagSensors(r)[s])} · flag ${s ? "right" : "left"}`, () => fside === s, () => { fside = s; }])),
    card(...[...P.THRESH_GATES, ...P.DIST_GATES, "sigmahigh"].map((n) => gateRow(fslot, n, fval)),
      subh("Accepted statuses (with valid status on)"), mask("okmask"), subh("Statuses that detect"), mask("detmask")),
    btn("Copy the sensor's own gates → this flag profile", () => {
      const src = P.flagSensors(r)[fside], g = M.dump?.G?.[src]; if (!g) return;
      P.GATES.forEach(([n], k) => { if (k < g.length) M.setGate(fslot(), n, g[k]); });
      M.addLog(`flag ${fside ? "right" : "left"} gates: copied from ${P.sensorName(r, src)} (Save to keep them)`);
    }));
  el.append(fsec);
  if (r === "minisumo") {
    let mm = 100, n = 10;
    el.append(header("Crosstalk (cover-glass) calibration"),
      note("Put a matte target (17% grey) squarely in front of ONE sensor at the distance below, hold it still, then Calibrate (~1 s, robot stopped). Save keeps it. 0 = off."),
      card(numberRow("Target distance", null, () => mm, (v) => { mm = v; }, { min: 50, max: 5000, step: 10, suffix: "mm" }),
        numberRow("Samples", "More = more accurate but slower (ST: 10 or more).", () => n, (v) => { n = v; }, { min: 5, max: 255 }),
        ...[...Array(P.NTOF)].map((_, i) => h("div", {}, numberRow(`S${i}`, null, () => M.dump?.XT?.[i], (v) => M.set(`xtalk ${i} set ${v}`, (d) => { d.XT[i] = v; }), { step: 10 }),
          h("div", { class: "brow", style: "padding:0 14px 6px" }, btn(`Calibrate S${i}`, () => M.xtalkCal(i, mm, n)), btn("Clear", () => M.cfgCmd(`xtalk ${i} off`), "danger"))))),
      note(() => M.xtalkMsg ? [M.xtalkMsg, "var(--warn)"] : ""));
  }
  el.append(saveBtn(), note("DETECT = it sees something (presence gates), DIST? = its distance is trusted (distance gates). 0 = gate off; rates are MCPS (kcps / 1000)."));
};

// -- ToF errors
BUILD.toferr = (el) => {
  const r = M.shownRobot;
  let info = null;
  const infoNote = note(() => info !== null ? [`${info} ${P.TOF_STATUS[info][0]}: ${P.TOF_STATUS[info][1]}`, "var(--info)"] : "");
  const grid = (field) => {
    const tb = h("table"), head = h("tr", {}, h("td"), ...P.TOF_STATUS.map((_, k) => h("td", {}, k)));
    tb.append(head);
    for (let row = -1; row < P.NTOF; row++) {
      const tr = h("tr", {}, h("td", { class: "n", style: row < 0 ? "color:var(--accent)" : "" }, row < 0 ? "ALL" : P.sensorShort(r, row)));
      for (let k = 0; k < P.TOF_STATUS.length; k++) {
        const on = () => { const m = (i) => P.gateOf(M.dump, i, field); return row < 0 ? [...Array(P.NTOF)].every((_, i) => (m(i) >> k) & 1) : !!((m(row) >> k) & 1); };
        const b = h("button", { class: "cb", onclick: () => {
          if (!M.dump) return;
          if (row < 0) { const was = on(); for (let i = 0; i < P.NTOF; i++) { const m = P.gateOf(M.dump, i, field); const nm = was ? m & ~(1 << k) : m | (1 << k); if (nm !== m) M.setGate(i, field, nm); } }
          else M.setGate(row, field, P.gateOf(M.dump, row, field) ^ (1 << k));
        } });
        live(() => { const v = on(); b.classList.toggle("on", v); b.textContent = v ? "✓" : ""; })();
        tr.append(h("td", {}, b));
      }
      tb.append(tr);
    }
    return h("div", { class: "grid" }, tb);
  };
  el.append(header("ToF errors", true), bannerEl(),
    note("Every reading comes with a range status. Pick per sensor which statuses count as a good reading, and which ones mean the opponent is there. Tap a number for its meaning."),
    chips(P.TOF_STATUS.map((_, k) => [String(k), () => info === k, () => { info = info === k ? null : k; }])), infoNote,
    header("Accepted statuses"), note("A reading passes the status gate only with a ticked status (while 'valid status' is on). For both DETECT and DIST?. Default: 0 and 2. ALL ticks a status for every sensor."),
    grid("okmask"), header("Statuses that detect"),
    note("A reading with a ticked status makes the sensor count as SEEING something, whatever the other gates say. Its distance is only trusted if that status is also accepted above."),
    grid("detmask"), header("Sigma too high → detect"), note("Sigma is the reading's estimated error in mm. Above this, the sensor counts as SEEING something. 0 = off."),
    card(...[...Array(P.NTOF)].map((_, i) => numberRow(P.sensorName(r, i), null, () => P.gateOf(M.dump, i, "sigmahigh"), (v) => M.setGate(i, "sigmahigh", v), { suffix: "mm" }))),
    saveBtn());
};

// -- Line sensors
BUILD.line = (el) => {
  const e = esp();
  el.append(header("Line sensors (ring edge)", true), bannerEl(), note(e ? "Hold a sensor over the white border and press WHITE, then over the black mat and press BLACK. Threshold 0 = automatic (white / black midpoint)." : "Calibrate, or set a threshold by hand."));
  for (const i of [0, 1]) {
    const name = i ? "RIGHT" : "LEFT";
    const mv = () => e ? (M.live?.lineMv[i] ?? M.snap?.EL?.[2 * i]) : M.snap?.L?.[2 * i];
    const on = () => e ? (M.live ? M.live.lineOn[i] : M.snap?.EL?.[2 * i + 1] === 1) : M.snap?.L?.[2 * i + 1] === 1;
    const bar = h("div"), v = h("span", { class: "val", style: "width:70px;text-align:right" }), tag = h("span", { class: "tag" });
    live(() => { const x = mv(); bar.style.width = ((x || 0) / (e ? 3300 : 1023) * 100) + "%"; bar.style.background = on() ? "var(--warn)" : "var(--accent)";
      v.textContent = x === undefined || x === null ? "—" : e ? `${x} mV` : String(x); tag.textContent = on() ? "LINE" : "mat"; tag.classList.toggle("on", on()); })();
    const rowsE = e ? [note(() => { const lc = M.dump?.ELC?.[i]; return lc ? `   white ${lc[1]} mV   black ${lc[2]} mV   in use ${lc[0]} mV${lc[3] === 0 ? "   (not calibrated)" : ""}` : ""; }),
      numberRow("Threshold", "0 = automatic (white / black midpoint). Needs Save.", () => M.dump?.ELC?.[i]?.[4], (x) => M.set(`line ${i} thr ${x}`, (d) => { if (d.ELC[i]) d.ELC[i][4] = x; }),
        { max: 3300, step: 10, suffix: "mV", zero: "auto" }),
      toggleRow("In use", "Off: a faulty sensor - still read (its mV shows), but never on the border, so it never starts an edge escape. (The robot's SENSORS pane.) Needs Save.",
        () => es(P.ES.LINEOFF) === undefined ? null : !((es(P.ES.LINEOFF) >> i) & 1),
        (on) => { const m = es(P.ES.LINEOFF) || 0; M.setEs("lineoff", P.ES.LINEOFF, on ? m & ~(1 << i) : m | (1 << i)); }),
      h("div", { class: "brow", style: "padding:0 14px 8px" }, btn(`${name} WHITE`, () => M.cfgCmd(`line ${i} white`)), btn(`${name} BLACK`, () => M.cfgCmd(`line ${i} black`)))]
      : [note(() => { const lc = M.dump?.LC?.[i]; return lc ? `   white ${lc[1]}   black ${lc[2]}` : ""; }),
        numberRow("Threshold", null, () => M.dump?.LC?.[i]?.[0], (x) => M.set(`line ${i} thr ${x}`, (d) => { if (d.LC[i]) d.LC[i][0] = x; }), { max: 1023, step: 5 })];
    el.append(card(h("div", { class: "srow" }, h("b", { style: "width:60px" }, name), h("div", { class: "bar", style: "flex:1" }, bar), v, tag), ...rowsE), h("div", { style: "height:10px" }));
  }
  el.append(btn("Calibrate BOTH white  (hold over the border)", () => M.cfgCmd("line white")), btn("Calibrate BOTH black  (hold over the mat)", () => M.cfgCmd("line black")),
    note(e ? "The robot saves the calibration after BLACK; a threshold needs Save." : "Save keeps it in EEPROM."));
  if (!e) {
    const dips = [0, 1, 2, 3].map((k) => { const d = h("div"); live(() => { const v = M.snap?.DIP?.[k]; d.textContent = `DIP ${k + 1} ${v === 1 ? "ON" : v === 0 ? "OFF" : "–"}`; d.classList.toggle("on", v === 1); })(); return d; });
    el.append(header("DIP switches"), note("DIP 1 = flag side: ON right, OFF left. DIP 2 = strategy: OFF blitz + dashes, ON forward + steer. DIP 4 ON = straight first move (DIP 3: OFF 50 ms, ON 250 ms); DIP 4 OFF = the first move set's UP (DIP 3 ON) / DOWN (DIP 3 OFF)."),
      h("div", { class: "dips" }, ...dips));
  }
  el.append(saveBtn());
};

// -- Driving / motors
const MOTOR_TIP = "This side's speed times this %, for a side that drives slower. 100 = as asked. If a side would go past max PWM, both come down together.";
BUILD.driving = (el) => {
  let tl = 120, tr = 120;
  el.append(header(esp() ? "Driving" : "Motors", true), bannerEl());
  if (esp()) el.append(card(
    numberRow("Max PWM", null, () => es(P.ES.MAXPWM), (v) => M.setEs("maxpwm", P.ES.MAXPWM, v), { max: 255, step: 5 }),
    toggleRow("Invert LEFT motor", null, () => es(P.ES.INVL) === undefined ? null : !!es(P.ES.INVL), (on) => M.setEs("invl", P.ES.INVL, on ? 1 : 0)),
    toggleRow("Invert RIGHT motor", null, () => es(P.ES.INVR) === undefined ? null : !!es(P.ES.INVR), (on) => M.setEs("invr", P.ES.INVR, on ? 1 : 0)),
    numberRow("LEFT motor power", MOTOR_TIP, () => es(P.ES.MOTL), (v) => M.setEs("motl", P.ES.MOTL, v), { min: 50, max: 150, suffix: "%" }),
    numberRow("RIGHT motor power", MOTOR_TIP, () => es(P.ES.MOTR), (v) => M.setEs("motr", P.ES.MOTR, v), { min: 50, max: 150, suffix: "%" })));
  else {
    const m = (k) => M.dump?.M?.[k], setM = (n, k, v) => M.set(`motor ${n} ${v}`, (d) => { if (d.M) d.M[k] = v; });
    el.append(card(
      choiceRow("Drive mode", "If reverse / invert brakes instead of reversing, switch this mode.", () => m(3), ["0 PWM + DIR", "1 IN1/IN2 H-bridge"], (i) => setM("mode", 3, i)),
      numberRow("Max PWM", null, () => m(0), (v) => setM("max", 0, v), { max: 255, step: 5 }),
      toggleRow("Invert LEFT", null, () => m(1) === undefined ? null : !!m(1), (on) => setM("invl", 1, on ? 1 : 0)),
      toggleRow("Invert RIGHT", null, () => m(2) === undefined ? null : !!m(2), (on) => setM("invr", 2, on ? 1 : 0)),
      numberRow("LEFT motor power", MOTOR_TIP, () => m(4), (v) => setM("pctl", 4, v), { min: 50, max: 150, suffix: "%" }),
      numberRow("RIGHT motor power", MOTOR_TIP, () => m(5), (v) => setM("pctr", 5, v), { min: 50, max: 150, suffix: "%" })));
  }
  el.append(header("Motor test"), note("Pulses both motors ~0.6 s, then stops (the robot must be stopped)."),
    card(numberRow("left", null, () => tl, (v) => { tl = v; }, { min: -255, max: 255, step: 10 }), numberRow("right", null, () => tr, (v) => { tr = v; }, { min: -255, max: 255, step: 10 })),
    brow(btn("Pulse motors", () => M.send(`test ${tl} ${tr}`)), btn("STOP", () => M.fightStop(), "danger")), note("To drive it by hand: the Drive page."), saveBtn());
};

// -- Strategy
const SEARCH_MODES = ["blitz (spin + random dashes)", "drive 200/180", "drive 180/180", "drive 180/200", "drive 200/200"];
const FIRST_MOVES = ["classic (curve + kick / straight)", "dash (UP 100 ms / straight / DOWN 50 ms)", "front back (back off the opponent)", "FB sharp (front back, sharper curve)"];
const SURE_TIP = "dashes: the attack starts once MIDDLE measures it nearer than this (or any front sensor while all three see it), after the attack delay. 70 = as before.";
const CLOSE_TIP = "A front sensor (MID_L, MIDDLE, MID_R) sees it nearer than this - by its own reading - and it attacks at once, dashes or steer: no turn, no waiting dash, no attack delay. A lift, the ring edge and the stall back-off still come first. 0 = off.";
BUILD.strategy = (el) => {
  el.append(header("Strategy / tactics", true), bannerEl());
  const E = P.ES, S = P.ST, b = (v) => v === undefined ? null : !!v;
  const blitz = (enabled) => [header("Blitz (case 0 search)"), note("When searching, dash forward on a random interval to sweep new ground."),
    card(...[["gapmin", "Gap min", 60000, 10, "ms"], ["gapmax", "Gap max (0 = off)", 60000, 10, "ms"], ["speed", "Dash speed", 255, 5, ""], ["dur", "Dash duration", 2000, 10, "ms"]]
      .map(([n, l, max, step, suf], k) => numberRow(l, null, () => M.dump?.BZ?.[k], (v) => M.set(`blitz ${n} ${v}`, (d) => { if (d.BZ) d.BZ[k] = v; }), { max, step, suffix: suf, enabled })))];
  if (esp()) {
    el.append(card(
      choiceRow("Start", "How a fight starts once a start turn is picked on the robot's FIGHT page. IR remote: READY, then the start module's START starts it.", () => es(E.STARTMODE),
        ["button: 5 s countdown", "IR remote: 5 s countdown", "IR remote: at once"], (i) => M.setEs("startmode", E.STARTMODE, i)),
      numberRow("Attack speed", null, () => es(E.ATK), (v) => M.setEs("atk", E.ATK, v), { max: 255, step: 5 }),
      numberRow("Search speed", null, () => es(E.SRCH), (v) => M.setEs("srch", E.SRCH, v), { max: 255, step: 5 }),
      numberRow("Speed scale", "Every fight move's speed x this %. 100 = as written in the strategy (src/fight).", () => es(E.SCALE), (v) => M.setEs("scale", E.SCALE, v), { min: 10, max: 200, step: 5, suffix: "%" }),
      numberRow("Extra speed (±)", "Flat PWM added to the magnitude of EVERY fight move's speed.", () => es(E.EXTRA), (v) => M.setEs("extra", E.EXTRA, v), { min: -128, max: 127, step: 5 }),
      numberRow("Case time (±)", "Added to the main movement of EVERY case.", () => es(E.CASEMS), (v) => M.setEs("casems", E.CASEMS, v), { min: -1000, max: 1000, step: 5, suffix: "ms" }),
      numberRow("Attack delay", "Front engage: once it is close, wait in place this long before the attack. 0 = at once.", () => es(E.ATKDELAY), (v) => M.setEs("atkdelay", E.ATKDELAY, v), { max: 5000, step: 50, suffix: "ms" })),
      header("Tactics: the robot's thinking, 1 - 4"), card(
        choiceRow("1. First move", "The start move the FIGHT page launches with UP / MID / DOWN.", () => es(E.FIRSTMOVE), FIRST_MOVES, (i) => M.setEs("firstmove", E.FIRSTMOVE, i)),
        choiceRow("2. Case 0 (nothing seen)", "blitz (spin at the search speed, a dash at random gaps), or a fixed drive (left / right).",
          () => es(E.SRCHMODE) === undefined ? null : Math.max(0, Math.min(4, es(E.SRCHMODE) - 3)), SEARCH_MODES, (i) => M.setEs("srchmode", E.SRCHMODE, i + 3)),
        toggleRow("3. Sharp sensors first", "When it sees it: the IMU turn below turns onto it (off: the timed turn), each reading the case table. On: a sharp side sensor seeing it overrides every other one - it turns that way at once, even mid-attack. Off: the full table, the sharp + other sensor cases too. (TACTICS 'Sharp first')",
          () => b(es(E.SHARPPRIO)), (on) => M.setEs("sharpprio", E.SHARPPRIO, on ? 1 : 0)),
        choiceRow("4. Front engage", "dashes: waits with a dash every 2.75 s until close, then attacks after the attack delay. STEER: the attack speed at once, the MID side slower.",
          () => es(E.EXPATK), ["dashes until close, then attack", "STEER: attack at once, MID side slower"], (i) => M.setEs("expatk", E.EXPATK, i)),
        numberRow("STEER offset", null, () => es(E.STEEROFF), (v) => M.setEs("steeroff", E.STEEROFF, v), { max: 255, step: 5, enabled: () => es(E.EXPATK) === 1 }),
        numberRow("Engage at", SURE_TIP, () => es(E.SURE), (v) => M.setEs("sure", E.SURE, v), { max: 1000, step: 5, suffix: "mm" }),
        numberRow("Super close attack", CLOSE_TIP, () => es(E.CLOSEATK), (v) => M.setEs("closeatk", E.CLOSEATK, v), { max: 1000, step: 5, suffix: "mm", zero: "off" }),
        toggleRow("Strong push first", "Every attack starts with a straight push at 250 for 300 ms.", () => b(es(E.ATKMODE)), (on) => M.setEs("atkmode", E.ATKMODE, on ? 1 : 0))),
      header("TACTICS page extras"), card(
        choiceRow("IMU turn", "Turning onto it (TACTICS 'IMU turn'): off the timed turn (the case's move, 50 ms steps), soft / fast by the gyro.", () => es(E.IMUSTRAIGHT), ["off (the timed turn)", "soft (gyro, slowing down)", "fast (a spin at the spin speed)"], (i) => M.setEs("imustraight", E.IMUSTRAIGHT, i)),
        numberRow("IMU turn spin speed", "IMU turn FAST's spin speed (220 default).", () => es(E.IMUSPIN), (v) => M.setEs("imuspin", E.IMUSPIN, v), { min: 100, max: 255, step: 5, enabled: () => es(E.IMUSTRAIGHT) === 2 }),
        toggleRow("Stall back-off", "Attacking and getting nowhere for 2 s (shaking on the spot too): back off.", () => b(es(E.STALLBACK)), (on) => M.setEs("stallback", E.STALLBACK, on ? 1 : 0)),
        toggleRow("Battery compensation", "Experimental: below the reference battery the moves get more speed / time.", () => b(es(E.BATTCOMP)), (on) => M.setEs("battcomp", E.BATTCOMP, on ? 1 : 0)),
        numberRow("Compensation reference", "The battery the moves are tuned at.", () => es(E.COMPREF), (v) => M.setEs("compref", E.COMPREF, v), { min: 6000, max: 9000, step: 50, suffix: "mV" })),
      ...blitz(() => es(E.SRCHMODE) === undefined || es(E.SRCHMODE) === 3));
  } else {
    el.append(card(
      numberRow("Button start delay", "Countdown after the start button / RUN.", () => st(S.DELAY), (v) => M.setSt("strat delay", S.DELAY, v), { max: 20000, step: 500, suffix: "ms" }),
      toggleRow("IR start module: 5 s countdown", "On: START begins a 5 s countdown. Off: START is the go.", () => b(st(S.IRDELAY)), (on) => M.setSt("strat irdelay", S.IRDELAY, on ? 1 : 0)),
      numberRow("Search speed (unused)", null, () => st(S.SEARCH), (v) => M.setSt("strat search", S.SEARCH, v), { max: 255, step: 5 }),
      numberRow("Attack speed", null, () => st(S.ATTACK), (v) => M.setSt("strat attack", S.ATTACK, v), { max: 255, step: 5 }),
      numberRow("Speed scale", "Global drive-speed trim for the fight strategy.", () => st(S.SCALE), (v) => M.setSt("speed", S.SCALE, v), { min: 10, max: 200, step: 5, suffix: "%" }),
      numberRow("Extra speed (±)", null, () => st(S.EXTRA), (v) => M.setSt("strat extra", S.EXTRA, v), { min: -128, max: 127, step: 5 }),
      numberRow("Case time (±)", null, () => st(S.MS), (v) => M.setSt("strat ms", S.MS, v), { min: -1000, max: 1000, step: 5, suffix: "ms" }),
      numberRow("Attack delay", null, () => st(S.ATKDELAY), (v) => M.setSt("strat atkdelay", S.ATKDELAY, v), { max: 5000, step: 50, suffix: "ms" })),
      header("Tactics (DIP 2 / 3 / 4 on the robot)"), card(
        choiceRow("1. First move set (DIP 4 OFF)", "DIP 4 ON: straight ahead instead (DIP 3 OFF 50 ms, ON 250 ms). DIP 4 OFF: this set - DIP 3 ON its UP move, OFF its DOWN move.",
          () => st(S.FIRST), ["classic", "dash", "front back", "fb sharp"], (i) => M.setSt("strat first", S.FIRST, i)),
        srow("2. Case 0", "Read as the fight starts.", h("span", { class: "note" }, "DIP 2 OFF blitz · ON 200/200")),
        srow("3. Sees it", "Off centre: the case's own speeds for 50 ms, then decides again.", h("span", { class: "note" }, "timed turn")),
        srow("4. Attack", "Once MIDDLE has it.", h("span", { class: "note" }, "DIP 2 OFF dashes · ON steer")),
        toggleRow("Push first (strong attack)", null, () => b(st(S.STRONG)), (on) => M.setSt("strat strong", S.STRONG, on ? 1 : 0)),
        numberRow("Steer (slower by)", null, () => st(S.STEER), (v) => M.setSt("strat steer", S.STEER, v), { max: 255, step: 5 }),
        numberRow("Engage at", SURE_TIP, () => st(S.SURE), (v) => M.setSt("strat sure", S.SURE, v), { max: 1000, step: 5, suffix: "mm" }),
        numberRow("Super close attack", CLOSE_TIP, () => st(S.CLOSE), (v) => M.setSt("strat close", S.CLOSE, v), { max: 1000, step: 5, suffix: "mm", zero: "off" })),
      ...blitz(() => true));
  }
  el.append(saveBtn());
};

// -- Servo / flag
BUILD.servo = (el) => {
  const e = esp();
  let deg = false;
  const toU = (us) => us === undefined || us === null ? null : deg ? Math.round((us - 500) * 180 / 2000) : us;
  const toUs = (v) => deg ? Math.round(500 + v * 2000 / 180) : v;
  const lim = () => deg ? { min: 0, max: 180, step: 1 } : { min: 500, max: e ? 2500 : 2700, step: 10 };
  const pos = (get, setUs) => numberBox(() => toU(get()), (v) => setUs(toUs(v)), { get min() { return lim().min; }, get max() { return lim().max; }, get step() { return lim().step; } });
  el.append(header("Flag servo", true), bannerEl(), note(e ? "Set the three positions; 'Move' sends the flag there." : "Set the three positions (each one moves the flag there). Works only while STOPPED."),
    chips([["µs", () => !deg, () => { deg = false; }], ["degrees", () => deg, () => { deg = true; }]]));
  if (e) {
    el.append(card(...["Left", "Middle", "Right"].map((n, j) => h("div", {},
      srow(n, null, pos(() => es(P.ES.SV_L + j), (us) => { const sv = [0, 1, 2].map((k) => es(P.ES.SV_L + k) ?? 1500); sv[j] = us;
        M.set(`set servo ${sv[0]} ${sv[1]} ${sv[2]}`, (d) => { if (d.ES) d.ES[P.ES.SV_L + j] = us; }); })),
      h("div", { style: "padding:0 14px 6px" }, btn(`Move to ${n}`, () => { const us = es(P.ES.SV_L + j); if (us) M.send(`servo ${us}`); })))),
      numberRow("Release after move", "After a move the flag is driven this long, then the servo goes limp. 0 = hold forever.", () => es(P.ES.SERVOHOLD),
        (v) => M.set(`servo hold ${v}`, (d) => { if (d.ES) d.ES[P.ES.SERVOHOLD] = v; }), { max: 10000, step: 50, suffix: "ms" }),
      choiceRow("After start", "Where the flag goes as a fight starts: down at the Left or Right position, at the go.", () => es(P.ES.FLAGSIDE), ["left", "right", "off (stays)"], (i) => M.setEs("flagside", P.ES.FLAGSIDE, i))));
  } else {
    el.append(card(...[["center", 0], ["left", 1], ["right", 2]].map(([n, k]) => h("div", {},
      srow(n[0].toUpperCase() + n.slice(1), null, pos(() => M.dump?.SV?.[k], (us) => { M.set(`servo set ${n} ${us}`, (d) => { if (d.SV) d.SV[k] = us; }); M.flagUs = us; })),
      h("div", { style: "padding:0 14px 6px" }, btn(`Move to ${n}`, () => M.send(`servo ${n}`))))),
      numberRow("Release after move", "After a move the flag is driven this long, then released. 0 = hold forever.", () => M.dump?.SV?.[4],
        (v) => M.set(`servo hold ${v}`, (d) => { if (d.SV) d.SV[4] = v; }), { max: 10000, step: 50, suffix: "ms" })));
  }
  const sl = h("input", { type: "range", min: 500, max: e ? 2500 : 2700, value: 1500 }), slv = h("b");
  sl.oninput = () => { slv.textContent = sl.value + " µs"; };
  sl.onchange = () => M.send(`servo ${sl.value}`);
  slv.textContent = "1500 µs";
  el.append(header("Live position"), slv, sl, note(() => `Sent when you let go. Flag now: ${M.flagUs ? M.flagUs + " µs" : "unknown"}.`), saveBtn());
};

// -- Case test
const BEAMS = [[[205, 368], [-100, 314], 24], [[224, 237], [-100, -34], 25], [[493, 131], [221, -300], 38], [[519, 131], [519, -120], 37],
  [[545, 131], [820, -300], 38], [[815, 238], [1139, -34], 25], [[832, 368], [1139, 314], 24]];
const EDGES = [[338, 222], [700, 222]], WX = -225, WY = -380, WW = 1489, WH = 1118;
const caseImg = new Image(); caseImg.src = "case_robot.png";
BUILD.case = (el) => {
  const r = M.shownRobot, bits = P.caseBits(r);
  const seen = Array(7).fill(false), dist = Array(7).fill(200), edge = [false, false];
  const sensorAt = [...Array(7)].map((_, k) => bits.indexOf(1 << k));
  const cs = () => seen.reduce((a, s, k) => a | (s ? 1 << k : 0), 0), edges = () => (edge[0] ? 1 : 0) | (edge[1] ? 2 : 0);
  const cv = h("canvas", { style: `aspect-ratio:${WW}/${WH};background:#2e3440;border-radius:10px` });
  cv.addEventListener("click", (e) => {
    const b = cv.getBoundingClientRect(), s = b.width / WW, x = (e.clientX - b.left) / s + WX, y = (e.clientY - b.top) / s + WY;
    for (let j = 0; j < 2; j++) if (Math.hypot(x - EDGES[j][0], y - EDGES[j][1]) < 50) { edge[j] = !edge[j]; return; }
    let best = -1, bd = 60;
    BEAMS.forEach(([a, c], k) => { const d = segDist(x, y, a, c); if (d < bd) { bd = d; best = k; } });
    if (best >= 0) seen[best] = !seen[best];
  });
  live(() => {
    const w = cv.clientWidth; if (!w) return;
    const dpr = devicePixelRatio || 1, hh = w * WH / WW;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
    const g = cv.getContext("2d"), s = w / WW, at = (p) => [(p[0] - WX) * s, (p[1] - WY) * s];
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
    if (caseImg.complete) g.drawImage(caseImg, ...at([0, 0]), 1095 * s, 738 * s);
    const now = M.tofNow();
    BEAMS.forEach(([a, c, wd], k) => { const t = now[sensorAt[k]];
      g.strokeStyle = seen[k] ? "#e5484d" : t && t.online && t.detect ? "#e0a03099" : "#80808080"; g.lineWidth = wd * s; g.lineCap = "round";
      g.beginPath(); g.moveTo(...at(a)); g.lineTo(...at(c)); g.stroke(); });
    EDGES.forEach((p, j) => { g.beginPath(); g.arc(...at(p), 30 * s, 0, 7); if (edge[j]) { g.fillStyle = "#fff"; g.fill(); } else { g.strokeStyle = "#ffffff60"; g.lineWidth = 4 * s; g.stroke(); } });
  });
  const title = h("div", { style: "font-size:20px;font-weight:700;margin-top:8px" }), names = note(() => P.caseNames(cs()) + (edges() ? `   +   edge ${["", "L", "R", "L + R"][edges()]} (the edge escape runs)` : ""));
  live(() => { title.textContent = `Case ${cs()}`; })();
  const runB = btn("▶ RUN CASE", () => M.runCase(cs(), edges(), seen.map((s2, k) => s2 ? dist[k] : 0)), "danger");
  live(() => { runB.textContent = M.ct.running ? "running…" : "▶ RUN CASE"; })();
  const res = h("div", { class: "card mono", style: "padding:10px;margin-top:8px" });
  live(() => { res.textContent = M.ct.result || ""; res.hidden = !M.ct.result; })();
  const rows = CASE_BITS_ROWS(r, seen, dist, sensorAt);
  const edgeRow = h("div", { class: "srow" }, ...[0, 1].map((j) => { const c = h("input", { type: "checkbox", onchange: () => { edge[j] = c.checked; } });
    live(() => { c.checked = edge[j]; })(); return h("label", { style: "flex:1" }, c, ` edge ${j ? "RIGHT" : "LEFT"}`); }));
  el.append(header("Case test", true), note("Tick the sensors that see the opponent (or tap a beam), set their distances, tick an edge if a line sensor is on the border. RUN CASE: the robot does one cycle of that case exactly as coded, at once (no countdown)."),
    cv, title, names, brow(runB, btn("Stop", () => M.send("stop")), btn("Clear", () => { seen.fill(false); dist.fill(200); edge[0] = edge[1] = false; })),
    btn("◉ What the sensors see now", () => {
      const now = M.tofNow();
      if (now.every((t) => !t)) return M.addLog("case test: no live readings - connect the robot");
      for (let k = 0; k < 7; k++) { const t = now[sensorAt[k]]; seen[k] = !!(t && t.online && t.detect); dist[k] = t && t.distOk ? Math.min(400, Math.max(1, t.dist)) : 0; }
      const l = M.live ? M.live.lineOn : (M.snap?.EL || M.snap?.L) ? [(M.snap.EL || M.snap.L)[1] === 1, (M.snap.EL || M.snap.L)[3] === 1] : null;
      if (l) { edge[0] = l[0]; edge[1] = l[1]; }
    }), res, header("Sensors"), card(...rows, edgeRow),
    note("'none' = it sees the opponent through an OR rule only (sig <, amb/sp >, spad <): no trusted distance. The case's code is in src/fight (espdev) / strategy.cpp - edit and flash it from RobotConfig on the PC."));
};
function CASE_BITS_ROWS(r, seen, dist, sensorAt) {
  return P.CASE_BITS.map((name, k) => {
    const c = h("input", { type: "checkbox", onchange: () => { seen[k] = c.checked; } }), lv = h("span", { class: "note", style: "flex:1" });
    live(() => { c.checked = seen[k]; const t = M.tofNow()[sensorAt[k]];
      lv.textContent = P.sensorShort(r, sensorAt[k]) + "  " + (!t || !t.online ? "–" : t.detect ? `✓ ${t.distOk ? t.dist + " mm" : "no dist"}` : "·"); })();
    return h("div", { class: "srow" }, c, h("b", { style: "width:76px" }, name), lv,
      numberBox(() => dist[k], (v) => { dist[k] = v; }, { max: 400, step: 10, zero: "none", enabled: () => seen[k] }));
  });
}
function segDist(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}

// -- Configs
BUILD.configs = (el) => {
  const r = M.shownRobot;
  let open = null, status = null;   // open: ["cfg", name] / ["auto", index]
  const list = h("div", { class: "list" }), autoList = h("div", { class: "list" }), editor = h("div");
  const onRobot = () => M.dump && M.dumpLive && P.dumpComplete(r, M.dump) ? JSON.stringify(P.configCommands(r, M.dump)) : null;
  const st2 = note(() => status ? [status[0], status[1] ? "var(--danger)" : "var(--accent)"] : "");
  let showAuto = false;
  const refresh = () => {
    const cfgs = M.configs(r), on = onRobot();
    list.replaceChildren(...Object.keys(cfgs).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((n) =>
      h("a", { href: "#", class: open && open[0] === "cfg" && open[1] === n ? "sel" : "", onclick: (e) => { e.preventDefault(); open = open?.[1] === n ? null : ["cfg", n]; refresh(); } },
        n, on && JSON.stringify(cfgs[n].commands) === on ? h("small", {}, "● on the robot") : null)));
    if (!Object.keys(cfgs).length) list.append(note("None yet: 'New from robot' saves the connected robot's settings as one."));
    autoList.replaceChildren(...(showAuto ? M.autos(r) : []).map((a, i) => h("a", { href: "#", class: open && open[0] === "auto" && open[1] === i ? "sel" : "",
      onclick: (e) => { e.preventDefault(); open = open?.[0] === "auto" && open[1] === i ? null : ["auto", i]; refresh(); } }, a.saved)));
    editor.replaceChildren(open ? configEditor(r, open, (s) => { status = s; }, (o) => { open = o; refresh(); }) : "");
  };
  const nextName = () => { const n = Object.keys(M.configs(r)).map((k) => /^Config (\d+)$/.exec(k)).filter(Boolean).map((m) => +m[1]); return `Config ${(n.length ? Math.max(...n) : 0) + 1}`; };
  el.append(header("Configs", true),
    note("Each robot's whole config kept in this browser by name. Same JSON files as RobotConfig's Configs tab and the Android app: Export one to move it to the PC (~/Documents/RobotConfig/" + P.ROBOTS[r].label + "/), Import the PC's."),
    st2, note(() => M.cfgLoad ? [M.cfgLoad, "var(--warn)"] : ""),
    brow(btn("New from robot", () => { status = ["Reading the robot's settings…", false];
      M.captureDump((d) => { if (!P.dumpComplete(r, d)) { status = ["The robot's settings came in incomplete - try again.", true]; return; }
        const c = M.configs(r), n = nextName(); c[n] = P.configData(r, d); M.saveConfigs(r, c); status = [`${n}: the robot's settings as they are now.`, false]; open = ["cfg", n]; refresh(); }); }, "", () => M.connected && M.consoleUp),
      btn("Import file…", () => pickFile(".json,application/json", (name, text) => {
        let o; try { o = JSON.parse(text); } catch (e) { status = ["not a JSON file", true]; return refresh(); }
        if (o.format !== P.CONFIG_FORMAT) { status = ["not a RobotConfig config file", true]; return refresh(); }
        const rr = P.ROBOTS[o.robot] ? o.robot : null;
        if (!rr) { status = [`unknown robot '${o.robot}'`, true]; return refresh(); }
        const c = M.configs(rr); let n = name.replace(/\.json$/i, ""), k = 1;
        while (c[n]) n = `${name.replace(/\.json$/i, "")} (${++k})`;
        c[n] = o; M.saveConfigs(rr, c); status = [`imported as ${n} (${P.ROBOTS[rr].label})`, false];
        if (rr === r) open = ["cfg", n];
        refresh();
      }))),
    header(`Configs (${P.ROBOTS[r].label})`), list, editor,
    header("Automatic copies"), note(`Every config read from the robot that differs from the last one (the newest ${50}), so a new board's defaults never take the settings away.`),
    btn("Show / hide them", () => { showAuto = !showAuto; refresh(); }), autoList);
  refresh();
  let lastDump = M.dump;
  live(() => { if (M.dump !== lastDump) { lastDump = M.dump; refresh(); } });
};
function configEditor(r, open, setStatus, reopen) {
  const auto = open[0] === "auto", cfgs = M.configs(r);
  const data = auto ? M.autos(r)[open[1]] : cfgs[open[1]];
  if (!data) return note("gone");
  const cmds = data.commands || [], edits = {};
  let name = auto ? "" : open[1];
  const edited = () => cmds.map((c) => { const [k] = P.cfgSplit(c); return edits[k] !== undefined ? `${k} ${edits[k].trim()}` : c; });
  const box = h("div", { style: "padding:4px 0 10px 8px" });
  if (!auto) { const ni = h("input", { type: "text", value: name, oninput: () => { name = ni.value; } }); box.append(srow("Name", null, ni)); }
  box.append(note([data.saved && `from the robot ${data.saved}`, data.edited && `edited ${data.edited}`, data.firmware && `firmware ${data.firmware}`, auto && "read-only: 'Keep as config' to edit it"].filter(Boolean).join("  ·  ")),
    brow(btn("Load onto robot", () => confirmBox("Load onto the robot?", `Sends every setting to the robot, then saves it there (${cmds.length} commands).`, () => M.loadConfig(name || data.saved, edited())), "warn", () => M.connected && M.consoleUp && !M.cfgLoad),
      btn("Export…", () => downloadText(`${name || "auto " + (data.saved || "").replace(/:/g, "-")}.json`, JSON.stringify(data, null, 1), "application/json"))));
  if (auto) box.append(btn("Keep as config", () => { const c = M.configs(r); let n = 1; while (c[`Config ${n}`]) n++; c[`Config ${n}`] = data; M.saveConfigs(r, c); setStatus([`Config ${n}: kept from the automatic copy.`, false]); reopen(["cfg", `Config ${n}`]); }));
  else box.append(brow(
    btn("Save", () => { const nm = name.replace(/[\\/:*?"<>|]/g, "-").trim(); if (!nm) return setStatus(["Give it a name first.", true]);
      const c = M.configs(r); if (nm !== open[1] && c[nm]) return setStatus([`There is already a config called '${nm}'.`, true]);
      const o = JSON.parse(JSON.stringify(data)), ec = edited();
      if (JSON.stringify(ec) !== JSON.stringify(cmds)) { o.commands = ec; o.edited = new Date().toISOString().replace("T", " ").slice(0, 19); delete o.dump; }
      delete c[open[1]]; c[nm] = o; M.saveConfigs(r, c); setStatus([`${nm} saved.`, false]); reopen(["cfg", nm]); }),
    btn("Duplicate", () => { const c = M.configs(r); let n = 1; while (c[`Config ${n}`]) n++; c[`Config ${n}`] = JSON.parse(JSON.stringify(data)); M.saveConfigs(r, c); reopen(["cfg", `Config ${n}`]); }),
    btn("Replace from robot", () => confirmBox("Replace?", `Overwrite ${open[1]} with the connected robot's settings now?`, () => M.captureDump((d) => {
      const c = M.configs(r); c[open[1]] = P.configData(r, d); M.saveConfigs(r, c); setStatus([`${open[1]} now holds the robot's settings.`, false]); reopen(open); })), "", () => M.connected && M.consoleUp),
    btn("Delete", () => confirmBox(`Delete ${open[1]}?`, "It is removed from this browser (Export it first to keep a copy).", () => { const c = M.configs(r); delete c[open[1]]; M.saveConfigs(r, c); reopen(null); }, "Delete"), "danger")));
  const rows = [], gates = {};
  for (const c of cmds) { const [k, v] = P.cfgSplit(c); const m = /^tof (\d+) (\w+)$/.exec(k);
    if (m && v.length === 1) (gates[+m[1]] = gates[+m[1]] || []).push([k, v]); else if (k !== "save") rows.push([...P.cfgLabel(k), k, v]); }
  rows.sort((a, b) => (P.CONFIG_GROUPS.indexOf(a[0]) + 100) % 100 - (P.CONFIG_GROUPS.indexOf(b[0]) + 100) % 100);
  const vrow = (label, k, v) => { const i = h("input", { type: "text", value: v.join(" "), oninput: () => { edits[k] = i.value; } }); if (auto) i.disabled = true;
    return h("div", { class: "vrow" }, h("div", { class: "k" }, label, h("small", {}, k)), i); };
  let last = null;
  for (const [g, l, k, v] of rows) { if (g !== last) { box.append(subh(g)); last = g; } box.append(vrow(l, k, v)); }
  for (const s of Object.keys(gates).map(Number).sort((a, b) => a - b)) {
    box.append(subh("ToF gates · " + (s >= P.NTOF ? `flag ${s === P.NTOF ? "left" : "right"} profile` : P.sensorName(r, s))));
    for (const [k, v] of gates[s]) { const f = k.split(" ")[2], gd = P.GATE[f]; box.append(vrow((gd ? gd[1] : f) + (gd?.[2] === "mcps" ? " (kcps)" : gd?.[2] === "mask" ? " (bits)" : ""), k, v)); }
  }
  return box;
}

// -- Replay
BUILD.replay = (el) => {
  let log = null, cur = 0, playing = false, speed = 1, last = 0, msg = null;
  const view = h("div");
  const open = () => pickFile(".csv,text/csv,text/plain", (name, text) => {
    try { log = parseLog(name, text); cur = log.fights.length ? log.t[log.fights[0].setup] : log.t[0];
      msg = `${log.kind}: ${log.t.length} rows, ${((log.t.at(-1) - log.t[0]) / 1000).toFixed(1)} s, ${log.fights.length} fight(s)`; build(); }
    catch (e) { msg = `can't read ${name}: ${e.message}`; }
  });
  el.append(header("Replay", true), note("The robot's logs: the SD card's logNNNN.csv and the recordings (Stats > Recording, the Android app's, RobotConfig's). The dohyo simulation of where it drove is on the PC (RobotConfig's Telemetry tab)."),
    btn("Open file…", open), note(() => msg || ""), view);
  const v = (n, i) => log.ch[n]?.[i] ?? NaN;
  function build() {
    const t0 = log.t[0], t1 = log.t.at(-1);
    const slider = h("input", { type: "range", min: 0, max: 1000, value: 0, oninput: () => { cur = t0 + slider.value / 1000 * (t1 - t0); playing = false; } });
    const time = h("div", { class: "val" });
    const step = (d) => () => { cur = log.t[Math.max(0, Math.min(log.t.length - 1, indexAt(log, cur) + d))]; playing = false; };
    const playB = btn("▶", () => { if (cur >= t1) cur = t0; playing = !playing; last = performance.now(); });
    const charts = [["mL", "mR", -255, 255, "motors L / R"], ["d0", "d6", 0, 600, "distances (mm)"], ["lineL", "lineR", 0, 3300, "line sensors (mV)"], ["gz", null, -800, 800, "turn rate (°/s)"]];
    const cvs = charts.map(() => h("canvas", { style: "height:90px;background:var(--panel);border-radius:8px" }));
    const sets = h("div", { class: "mono card", style: "padding:8px;font-size:10px;color:var(--lo)" });
    view.replaceChildren(
      log.fights.length ? h("div", {}, header("Fights"), chips(log.fights.map((f, k) => [`Fight ${k + 1}  ${((log.t[f.end] - log.t[f.go]) / 1000).toFixed(1)} s`,
        () => { const i = indexAt(log, cur); return i >= f.setup && i <= f.end; }, () => { cur = log.t[f.setup]; playing = false; }]))) : "",
      time, slider, brow(btn("⏮", step(-10)), btn("◀", step(-1)), playB, btn("▶|", step(1)), btn("⏭", step(10))),
      chips([0.1, 0.25, 0.5, 1, 2].map((s) => [s + "x", () => speed === s, () => { speed = s; }])),
      header("At this moment"), board3d(170, () => { const i = indexAt(log, cur); const q = [v("qw", i), v("qx", i), v("qy", i), v("qz", i)]; return q.every((x) => !isNaN(x)) && q.some(Boolean) ? q : null; }),
      card(statRow("Fight", () => { const i = indexAt(log, cur); return v("countdown", i) === 1 ? "COUNTDOWN" : v("run", i) === 1 ? (["BOOT", "SEARCH", "ATTACK", "EVADE EDGE", "LIFTED"][v("state", i)] || "running") : v("ready", i) === 1 ? "READY" : v("armed", i) === 1 ? "armed" : "idle"; }),
        statRow("Move", () => { const m = v("move", indexAt(log, cur)); return isNaN(m) ? "—" : MOVES[m] || `move ${m}`; }),
        statRow("Case", () => { const c = v("case", indexAt(log, cur)); return isNaN(c) || c < 0 ? "—" : `${c}  ${P.caseNames(c)}`; }),
        statRow("Motors L / R", () => { const i = indexAt(log, cur); return `${v("mL", i)} / ${v("mR", i)}`; }),
        statRow("Line L / R", () => { const i = indexAt(log, cur); return [`${v("lineL", i)} / ${v("lineR", i)} mV${v("edge", i) === 1 ? "  EDGE" : ""}`, v("edge", i) === 1 ? "var(--warn)" : null]; }),
        statRow("Battery", () => { const b = v("batt", indexAt(log, cur)); return isNaN(b) ? "—" : (b / 1000).toFixed(2) + " V"; }),
        statRow("Distances", () => { const i = indexAt(log, cur); return [...Array(7)].map((_, k) => isNaN(v(`d${k}`, i)) ? "-" : Math.round(v(`d${k}`, i))).join(" "); })),
      header("Charts (±3 s)"), ...charts.flatMap((c, k) => [note(c[4]), cvs[k]]), header("Settings at that moment (#DUMP)"), sets);
    const COLORS = ["#e5484d", "#e0a030", "#d0d040", "#37c871", "#40c8c8", "#4a9be8", "#b070e0"];
    live(() => {
      const now = performance.now();
      if (playing) { cur = Math.min(t1, cur + (now - last) * speed); if (cur >= t1) playing = false; }
      last = now;
      playB.textContent = playing ? "⏸" : "▶";
      if (document.activeElement !== slider) slider.value = Math.round((cur - t0) / Math.max(1, t1 - t0) * 1000);
      time.textContent = `${((cur - t0) / 1000).toFixed(2)} s  /  ${((t1 - t0) / 1000).toFixed(1)} s`;
      charts.forEach(([a, b, lo, hi], k) => {
        const cv = cvs[k], w = cv.clientWidth, hh = 90, dpr = devicePixelRatio || 1;
        if (!w) return;
        if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = hh * dpr; }
        const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
        const A = cur - 3000, B = cur + 3000, i0 = indexAt(log, A), i1 = indexAt(log, B), st3 = Math.max(1, Math.floor((i1 - i0) / 600));
        const X = (t) => (t - A) / (B - A) * w, Y = (x) => hh - (Math.max(lo, Math.min(hi, x)) - lo) / (hi - lo) * hh;
        const series = a === "d0" ? [...Array(7)].map((_, j) => [`d${j}`, COLORS[j]]) : [[a, "#37c871"], ...(b ? [[b, "#4a9be8"]] : [])];
        for (const [n, col] of series) { const c = log.ch[n]; if (!c) continue; g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); let pen = false;
          for (let i = i0; i <= i1; i += st3) { const x = c[i]; if (isNaN(x)) { pen = false; continue; } if (pen) g.lineTo(X(log.t[i]), Y(x)); else { g.moveTo(X(log.t[i]), Y(x)); pen = true; } }
          g.stroke(); }
        g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, hh); g.stroke();
      });
      const cf = log.cfg.filter((c) => c[0] <= cur + 0.5).at(-1) || log.cfg[0];
      sets.textContent = cf ? cf[1].join("\n") : "(none in this log)";
    });
  }
  return () => { playing = false; };
};

// -- IMU noise
BUILD.noise = (el) => {
  const ns = M.noise, RATES = [416, 833, 1666, 3333, 6666];
  const SIG = [["Gyro, all", [0, 1, 2]], ["Gyro X", [0]], ["Gyro Y", [1]], ["Gyro Z", [2]], ["Accel, all", [3, 4, 5]], ["Accel X", [3]], ["Accel Y", [4]], ["Accel Z", [5]]];
  let secs = 3, rate = 2, mode = 0, pwm = 150, cl = 150, cr = 150, sig = 0, nfft = 512, shown = null;
  const motors = () => mode === 1 ? [pwm, pwm] : mode === 2 ? [pwm, -pwm] : mode === 3 ? [cl, cr] : [0, 0];
  const out = h("div");
  const draw = () => {
    const c = ns.capture; shown = c;
    if (!c) return out.replaceChildren();
    const axes = SIG[sig][1], unit = axes[0] < 3 ? "dps" : "mg", spec = c.spectra(axes, nfft), avg = c.avg(axes, nfft), df = c.rate / nfft;
    const sp = h("canvas", { style: "height:180px;image-rendering:pixelated" }), sg = h("canvas", { style: "height:140px;background:var(--panel);border-radius:8px;margin-top:6px" });
    out.replaceChildren(header(`${c.mode()} · ${c.odr} Hz · ${(c.n / c.rate).toFixed(1)} s`),
      chips(SIG.map(([n], i) => [n, () => sig === i, () => { sig = i; draw(); }])), chips([256, 512, 1024].map((f) => [`FFT ${f}`, () => nfft === f, () => { nfft = f; draw(); }])),
      sp, note(`Frequency up (0 - ${(c.rate / 2) | 0} Hz), time across. A line that climbs with the PWM is the motors / gears; a flat line a resonance; a bright band everywhere broadband noise.`),
      sg, note("Peaks: " + (peaks(avg, df).map(([f, a]) => `${f.toFixed(0)} Hz (${a.toFixed(2)} ${unit})`).join("   ") || "none clear")),
      header("Per axis"), card(...c.stats().map((s, k) => statRow(AXES[k], () => [`mean ${s[0].toFixed(1)}  rms ${s[1].toFixed(2)}  p-p ${s[2].toFixed(1)} ${k < 3 ? "dps" : "mg"}${s[3] ? "  clip " + s[3] : ""}`, s[3] ? "var(--danger)" : null]))));
    requestAnimationFrame(() => {
      if (spec.length) {
        const db = (a) => a > 1e-9 ? 20 * Math.log10(a) : -180, all = spec.flatMap((f) => [...f.slice(1)].map(db)).sort((a, b) => a - b);
        const hi = all[Math.min(all.length - 1, Math.floor(all.length * 0.995))], lo = hi - 60, bins = spec[0].length;
        sp.width = spec.length; sp.height = bins;
        const g = sp.getContext("2d"), img = g.createImageData(spec.length, bins);
        const V = [[68, 1, 84], [71, 44, 122], [59, 81, 139], [44, 113, 142], [33, 144, 141], [39, 173, 129], [92, 200, 99], [170, 220, 50], [253, 231, 37]];
        spec.forEach((f, x) => { for (let y = 0; y < bins; y++) { const t = Math.max(0, Math.min(1, (db(f[y]) - lo) / (hi - lo))) * 8, k = Math.min(7, t | 0), fr = t - k;
          const o = ((bins - 1 - y) * spec.length + x) * 4; for (let ch = 0; ch < 3; ch++) img.data[o + ch] = V[k][ch] + (V[k + 1][ch] - V[k][ch]) * fr; img.data[o + 3] = 255; } });
        g.putImageData(img, 0, 0);
      }
      const w = sg.clientWidth, hh = 140; sg.width = w; sg.height = hh;
      const g2 = sg.getContext("2d"), d = [...avg.slice(1)].map((a) => a > 1e-9 ? 20 * Math.log10(a) : -180), hi2 = Math.max(...d) + 3, lo2 = hi2 - 70;
      g2.strokeStyle = "#37c871"; g2.lineWidth = 2; g2.beginPath();
      d.forEach((x, k) => { const px = (k + 1) / (avg.length - 1) * w, py = Math.max(0, Math.min(hh, (hi2 - x) / (hi2 - lo2) * hh)); k ? g2.lineTo(px, py) : g2.moveTo(px, py); });
      g2.stroke();
    });
  };
  el.append(header("IMU noise", true), note("What the IMU picks up while driving, as a blackbox spectrum - to choose its filters by. espdev over USB (Chrome on a PC / Android; not on iPhone): the robot records every raw sample, then sends them."),
    card(numberRow("Length", null, () => secs, (v) => { secs = v; }, { min: 1, max: 10, suffix: "s" }),
      choiceRow("Rate", null, () => rate, RATES.map((r2) => r2 + " Hz"), (i) => { rate = i; }),
      choiceRow("Motors", null, () => mode, ["off (standstill)", "forward ramp - wheels in the air!", "spin ramp in place", "custom left / right"], (i) => { mode = i; }),
      numberRow("Ramp to PWM", null, () => pwm, (v) => { pwm = v; }, { max: 255, step: 10, enabled: () => mode === 1 || mode === 2 }),
      numberRow("Custom left", null, () => cl, (v) => { cl = v; }, { min: -255, max: 255, step: 10, enabled: () => mode === 3 }),
      numberRow("Custom right", null, () => cr, (v) => { cr = v; }, { min: -255, max: 255, step: 10, enabled: () => mode === 3 })),
    brow(btn("Capture", () => { const [l, r2] = motors(); const go = () => ns.start(secs * 1000, l, r2, RATES[rate]);
      if (l || r2) confirmBox("Motors will turn", `The wheels ramp up to PWM ${l} / ${r2} over ${secs} s.${mode === 1 ? " Forward: lift the wheels off the table!" : ""}`, go, "Start"); else go(); }, "warn", () => !ns.busy),
      btn("Stop", () => ns.stop(), "danger")),
    note(() => ns.status ? [ns.status[0], ns.status[1] ? "var(--danger)" : "var(--accent)"] : ""),
    btn("Open a saved capture…", () => pickFile(".csv,text/csv", (n, t) => { try { ns.capture = Capture.parse(t); ns.status = [`opened ${n}`, false]; } catch (e) { ns.status = [`can't read ${n}`, true]; } M.changed(); })),
    note("Same CSV as RobotConfig's (~/Documents/RobotConfig/imucap)."), out);
  live(() => { if (ns.capture !== shown) draw(); });
};

// -- SD card
BUILD.sd = (el) => {
  const sd = () => M.connected ? M.sys?.sd : null, mb = (v) => v >= 1024 ? (v / 1024).toFixed(1) + " GB" : v + " MB";
  el.append(header("SD card", true), card(
    statRow("Status", () => !M.connected ? "—" : !sd() ? "…" : [{ 1: "Mounting…", 2: "Formatting…", 3: "Error" }[sd().status] || (sd().present ? "Ready" : "No card"), sd().present ? "var(--accent)" : null]),
    statRow("Type", () => sd()?.present ? { 1: "SDSC", 2: "SDHC", 3: "MMC" }[sd().type] || "—" : "—"),
    statRow("Capacity", () => sd()?.present ? mb(sd().cap) : "—"), statRow("Free", () => sd()?.present ? mb(sd().free) : "—"),
    statRow("Name", () => sd()?.present && sd().name ? sd().name : "—")),
    h("div", { style: "height:14px" }),
    btn("Format card (erases everything)", () => confirmBox("Format SD card?", "This erases all data on the card and reformats it (FAT). This cannot be undone.", () => { M.link.formatSd(); M.addLog("> sdformat"); }, "Format"), "danger", () => !!sd()?.present),
    note(() => M.connected && !M.sys ? "No SYS frames on this link (often on iPhone: too-small packets) - the card info can't come." : "The fight logs on the card (logNNNN.csv) replay on the Replay page and in RobotConfig."));
};

// -- Firmware upload
BUILD.firmware = (el) => {
  let image = null, name = null, err = null;
  const busy = () => M.ota && ["begin", "ask", "go", "progress"].includes(M.ota.event);
  const prog = h("progress", { max: 1, style: "width:100%" });
  live(() => { prog.hidden = !busy(); if (M.ota?.total) prog.value = M.ota.done / M.ota.total; })();
  el.append(header("Firmware upload (BLE)", true),
    note("Uploads an espdev firmware image over this Bluetooth link, as RobotConfig's 'Upload BLE'. Build it on the PC (pio run in ~/espdev) and copy .pio/build/esp32-s3fh4r2/firmware.bin here. The robot asks on its OLED first: MID = yes, hold MID = no. The old firmware stays until the new one is whole and verified."),
    card(statRow("Robot runs", () => M.build || "—"), statRow("Image", () => name ? `${name}  ${(image?.length || 0) >> 10} KB` : "—")),
    note(() => err ? [err, "var(--danger)"] : ""),
    btn("Pick firmware.bin…", () => pickFile(".bin,application/octet-stream", (n, buf) => {
      const b = new Uint8Array(buf); name = n;
      err = b.length < 1024 || b[0] !== 0xe9 ? "not an ESP32 app image (firmware.bin starts with 0xE9)" : null;
      image = err ? null : b;
    }, true), "", () => !busy()),
    btn("Upload to the robot", () => { if (!M.link?.upload?.(image)) M.onOta("fail", 0, image.length, "this link has no BLE upload (old firmware, or not BLE)"); }, "warn",
      () => !busy() && !!image && M.connected && M.transport === "BLE"),
    btn("Cancel upload", () => M.link?.cancelUpload(), "danger", busy), prog,
    note(() => { const o = M.ota; if (!o) return M.transport !== "BLE" ? "Needs the robot connected over Bluetooth." : "";
      const pct = o.total ? Math.round(o.done / o.total * 100) : 0;
      return [{ begin: "Waiting for the robot…", ask: "The robot asks on its OLED: press MID to accept (hold MID = no).", go: "Accepted - sending…",
        progress: `${o.done >> 10} / ${o.total >> 10} KB (${pct}%)`, ok: "Done and verified - the robot restarts into it (the link comes back by itself).",
        back: `The robot is back, running ${o.text}.` }[o.event] || "Failed: " + o.text, o.event === "fail" ? "var(--danger)" : ["ok", "back"].includes(o.event) ? "var(--accent)" : "var(--warn)"]; }));
};

// -- Console
BUILD.console = (el) => {
  const box = h("div", { class: "log" }), inp = h("input", { type: "text", placeholder: "command…", style: "flex:1", enterkeyhint: "send" });
  const go = () => { const c = inp.value.trim(); if (c) M.send(c); inp.value = ""; };
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  let n = -1;
  live(() => {
    if (M.log.length === n) return;
    n = M.log.length;
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    box.replaceChildren(...M.log.map((s) => h("div", { class: s.startsWith("> ") ? "me" : /^err|fail/i.test(s) ? "bad" : "" }, s)));
    if (atEnd) box.scrollTop = box.scrollHeight;
  })();
  const q = M.shownRobot === "minisumo" ? ["help", "dump", "boot", "i2c", "beep"] : ["id", "dump", "boot", "tasks", "imu", "btn", "tilt", "sr"];
  el.append(header("Console", true), note("Every reply and message from the robot; type any of its commands."),
    chips([...q.map((c) => [c, () => false, () => M.send(c)]), ["clear", () => false, () => { M.log = []; M.changed(); }]]), box,
    h("div", { class: "brow", style: "margin-top:8px" }, inp, h("button", { class: "btn", style: "flex:none;width:80px;margin:0", onclick: go }, "Send")));
};

// ---------------------------------------------------------------- shell: nav, top bar, action bar
function buildNav() {
  const nav = $("nav");
  nav.replaceChildren(h("h1", {}, "SCONTROLL"), h("div", { class: "sub" }, "sumo configurator"));
  if (!M.robot) nav.append(h("div", { class: "chips", style: "padding:0 16px" }, ...Object.values(P.ROBOTS).map((r) =>
    h("button", { class: "chip" + (M.shownRobot === r.key ? " sel" : ""), onclick: () => { M.pickRobot(r.key); showPage(page); } }, r.label))),
    h("div", { class: "note", style: "padding:0 20px" }, "Whose settings to show offline (a connected robot picks itself)."));
  let grp = null;
  for (const [id, label, g, e, l] of PAGES) {
    if (!(esp() ? e : l)) continue;
    if (g !== grp) { grp = g; nav.append(h("div", { class: "grp" }, g)); }
    nav.append(h("a", { href: "#", class: id === page ? "sel" : "", onclick: (ev) => { ev.preventDefault(); $("drawer").classList.remove("open"); showPage(id); } }, label));
  }
  nav.append(h("div", { class: "note", style: "padding:16px 20px" }, hasBluetooth() ? "" : "This browser has no Web Bluetooth. iPhone: open this page in the Bluefy browser. PC / Android: Chrome or Edge."));
}

let turn = 2;
function buildBar() {
  const fight = h("div", { class: "fight" }), more = h("select", { onchange: () => { if (more.value) M.cfgCmd(more.value); more.value = ""; } },
    h("option", { value: "" }, "⋯"), h("option", { value: "load" }, "Load EEPROM"), h("option", { value: "defaults" }, "Defaults (not saved)"));
  const save = h("button", { class: "bb green", onclick: () => M.cfgCmd("save") });
  const turnSel = h("select", { onchange: () => { turn = +turnSel.value; } }, ...P.START_TURNS.map((t, i) => h("option", { value: i, selected: i === turn }, t)));
  const run = h("button", { class: "run", onclick: () => M.fightStart(turn) }, "RUN");
  barUpd = () => {
    const e = esp(), L = M.live;
    save.textContent = e ? "Save" : "Save→EEPROM";
    more.hidden = e; turnSel.hidden = !e;
    run.disabled = !(M.connected && (e ? M.transport === "BLE" && L?.armed && !L.run : !M.running));
    fight.hidden = !M.connected;
    fight.textContent = !e ? (M.running ? "RUNNING (live view paused)" : "stopped") : !L ? "fight state unknown" : L.countdown ? "COUNTDOWN" : L.run ? "FIGHTING · " + fightLabel(L)
      : L.ready ? "READY (waiting for the IR start)" : L.armed ? "ARMED - pick a start turn and RUN" : "not armed (MID on the robot's FIGHT page arms it)";
    fight.style.color = L?.run || M.running ? "var(--danger)" : "";
  };
  $("bar").replaceChildren(fight, h("div", { class: "row" }, h("button", { class: "bb", onclick: () => M.reload() }, "Reload"), save, more,
    h("div", { style: "flex:1" }), turnSel, run, h("button", { class: "stop", onclick: () => M.fightStop() }, "STOP")));
}
let barUpd = () => {};

function topUpd() {
  const s = M.state, busy = ["CONNECTED", "SCANNING", "CONNECTING"].includes(s);
  $("robotLbl").textContent = P.ROBOTS[M.shownRobot].label + (s === "CONNECTED" ? "" : " (offline)");
  $("dot").style.background = s === "CONNECTED" ? "var(--accent)" : busy ? "var(--warn)" : "var(--danger)";
  $("linkLbl").textContent = s === "CONNECTED" ? M.transport : "";
  const b = $("connBtn");
  b.textContent = s === "CONNECTED" ? "Disconnect" : busy ? "Cancel" : "Connect";
  b.classList.toggle("busy", busy);
  $("note").hidden = !M.note; $("note").textContent = M.note || "";
}

async function connect(kind) {
  try {
    M.link = kind === "usb" ? new SerialLink(M) : new BleLink(M);
    await M.link.connect();
  } catch (e) {
    if (e.name !== "NotFoundError" && e.name !== "AbortError") M.addLog("connect: " + (e.message || e));
    if (M.state !== "CONNECTED") M.setState("IDLE");
  }
}
$("connBtn").onclick = () => {
  if (["CONNECTED", "SCANNING", "CONNECTING"].includes(M.state)) { M.link?.disconnect(); return; }
  const ble = hasBluetooth(), usb = hasSerial();
  if (ble && !usb) return connect("ble");
  if (usb && !ble) return connect("usb");
  if (!ble && !usb) return confirmBox("No Bluetooth here", "This browser can't reach the robot. iPhone: open this page in the free Bluefy browser (App Store). PC / Android: Chrome or Edge.", () => {}, "OK");
  const d = $("dlg");
  d.replaceChildren(h("h3", { style: "margin-top:0" }, "Connect"), btn("Bluetooth (espdev)", () => { d.close(); connect("ble"); }),
    btn("USB cable (espdev or shutDown)", () => { d.close(); connect("usb"); }), btn("Cancel", () => d.close(), "danger"));
  d.showModal();
};
$("menuBtn").onclick = () => $("drawer").classList.add("open");
document.querySelector("#drawer .shade").onclick = () => $("drawer").classList.remove("open");
document.addEventListener("visibilitychange", () => { if (document.hidden) M.link?.stopMotors?.(); });

window.showPage = (id) => showPage(id);
buildBar();
showPage(page);
setInterval(() => {
  if (M.shownRobot !== pageRobot) showPage(page);
  for (const fn of CUR) { try { fn(); } catch (e) { console.error(e); } }
  topUpd(); barUpd();
}, 150);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
