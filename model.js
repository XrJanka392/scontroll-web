// Everything the pages show, whichever link delivers it (as the Android app's RobotModel).
// Settings work as RobotConfig's: the pages show the robot's `dump` (or the last one read,
// kept in this browser, while it isn't connected - changes then wait and go out when it
// connects), and every change is the robot's own command.
import * as P from "./protocol.js";
import { decode, Recorder } from "./telemetry.js";
import { NoiseSession } from "./noise.js";
import { hex, downloadText } from "./util.js";
export { hex, downloadText };

const LS = window.localStorage;
const load = (k, d) => { try { const v = LS.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
const save = (k, v) => { try { LS.setItem(k, JSON.stringify(v)); } catch (e) { /* full */ } };
export const AUTO_KEEP = 50;            // automatic config copies kept per robot (browser storage is small)

export class Model {
  constructor() {
    this.listeners = new Set();
    this.link = null;
    this.state = "IDLE";               // IDLE SCANNING CONNECTING CONNECTED FAILED
    this.note = null;
    this.transport = null;
    this.robot = null;                 // connected robot: "espdev" / "minisumo"
    this.shown = load("robot", "espdev");
    this.consoleUp = false;
    this.dump = load("dump_" + this.shown, null);
    this.dumpLive = false;
    this.snap = null;
    this.timing = null;
    this.log = [];
    this.offline = load("offline", []);
    this.live = null;
    this.sys = null;
    this.screen = null;
    this.build = null;
    this.firmwareTooOld = false;
    this.rateHz = load("rate", 25);
    this.ct = { running: false, result: null };
    this.imuCal = null;
    this.xtalkMsg = null;
    this.ota = null;
    this.cfgLoad = null;
    this.running = false;
    this.flagUs = null;
    this.paused = false; this.frozen = null; this.armDetect = false;
    this.showSensor = Array(P.NTOF).fill(true);
    this.rec = new Recorder();
    this.history = [];                 // recent LIVE frames (charts)
    this.dropped = 0; this.lastSeq = -1;
    this.nLive = 0; this.nSys = 0; this.liveHz = 0; this.sysHz = 0;
    this.noise = new NoiseSession(this);
    this.snapUsers = 0;
    this.inDump = null; this.inSnap = null;
    this.cfgQ = []; this.cfgErrors = []; this.cfgCapture = null;
    setInterval(() => { this.liveHz = this.nLive * 2; this.sysHz = this.nSys * 2; this.nLive = this.nSys = 0; }, 500);
  }

  on(fn) { this.listeners.add(fn); }
  changed() { for (const fn of this.listeners) fn(); }
  get connected() { return this.state === "CONNECTED"; }
  get shownRobot() { return this.robot || this.shown; }

  setState(s, note = null) { this.state = s; this.note = note; this.changed(); }
  addLog(s) { this.log.push(s); if (this.log.length > 400) this.log.splice(0, this.log.length - 400); this.changed(); }

  onConnected(t) { this.transport = t; this.state = "CONNECTED"; this.note = null; this.firmwareTooOld = false; this.changed(); }
  onLinkLost(note) { this.state = "CONNECTING"; this.note = note; this.consoleUp = false; this.addLog(note); this.endSession(); }
  onDisconnected(failed) {
    this.state = failed ? "FAILED" : "IDLE"; this.note = null; this.transport = null; this.build = null;
    this.robot = null; this.consoleUp = false; this.endSession();
    if (this.rec.on) this.stopRecording();
    this.dump = load("dump_" + this.shown, null);
    this.changed();
  }
  endSession() {
    this.live = this.sys = this.screen = this.snap = null;
    this.dumpLive = false; this.running = false;
    if (this.ct.running) this.ct = { running: false, result: "The link dropped during the case test." };
    if (this.cfgLoad) this.cfgEnd("the link dropped", true);
    this.noise.linkLost();
    this.inDump = this.inSnap = null;
    this.changed();
  }
  onBuild(b) {
    this.build = b;
    if (this.otaBack) { this.otaBack = false; this.ota = { event: "back", done: 0, total: 0, text: b }; }
    this.changed();
  }
  onConsole(up, robot) {
    this.robot = robot;
    if (this.shown !== robot) this.pickRobot(robot);
    this.consoleUp = up;
    if (!up) { this.addLog("this firmware has no BLE console - only live data and a few commands (USB-flash it once)"); return; }
    this.link.send("id");
    this.link.send("dump");
    const mine = this.offline.filter((o) => o[0] === robot).map((o) => o[1]);
    this.offline = this.offline.filter((o) => o[0] !== robot);
    save("offline", this.offline);
    mine.forEach((c) => this.link.send(c));
    if (mine.length) this.addLog(`sent ${mine.length} change(s) made while not connected: ${mine.join("; ")}`);
    this.changed();
  }
  pickRobot(r) {
    if (this.robot && this.robot !== r) return;
    this.shown = r; save("robot", r);
    this.dump = load("dump_" + r, null); this.dumpLive = false;
    this.changed();
  }

  // ---- sending
  send(cmd, quiet = false) {
    const l = this.link;
    if (l && this.connected && l.send(cmd)) { if (!quiet) this.addLog("> " + cmd); return; }
    const r = this.shownRobot;
    if (P.OFFLINE_CMDS.test(cmd) && this.dump) {
      this.offline.push([r, cmd]); save("offline", this.offline);
      this.addLog(`(not connected) kept, sent when ${P.ROBOTS[r].label} connects: ${cmd}`);
    } else if (P.OFFLINE_CMDS.test(cmd)) this.addLog("(not connected) not kept - connect the robot once first, so the app shows its real settings: " + cmd);
    else if (!quiet) this.addLog("(not connected) not sent: " + cmd);
  }
  /** A setting change: the command, and the same change in the dump shown. */
  set(cmd, edit) {
    if (this.dump) { const d = P.copyDump(this.dump); edit(d); this.dump = d; }
    this.send(cmd);
    this.changed();
  }
  cfgCmd(cmd) { this.send(cmd); if (this.connected) setTimeout(() => this.link?.send("dump"), 250); }
  reload() { if (this.connected) this.send("dump"); else this.addLog("(not connected)"); }
  setGate(slot, name, v) {
    const k = P.gateIndex(name);
    if (slot < 0) this.set(`tofall ${name} ${v}`, (d) => { for (let i = 0; i < P.NTOF; i++) if (d.G[i]) d.G[i][k] = v; });
    else this.set(`tof ${slot} ${name} ${v}`, (d) => { if (d.G[slot]) d.G[slot][k] = v; });
  }
  setEs(name, k, v) { this.set(`set ${name} ${v}`, (d) => { if (d.ES && k < d.ES.length) d.ES[k] = v; }); }
  setSt(cmd, k, v) { this.set(`${cmd} ${v}`, (d) => { if (d.ST && k < d.ST.length) d.ST[k] = v; }); }

  // ---- incoming
  onLine(raw) {
    let s = raw;
    while (s.startsWith("> ")) s = s.slice(2);
    s = s.trim();
    if (!s || s === ">") return;
    const p = s.split(/\s+/), tag = p[0];
    if (s.includes(" timing: dist pass")) return;
    if ((tag.startsWith("IC") || tag === "ok" || tag === "err") && this.noise.onLine(s, tag)) return;
    if (tag === "XT") { if (p[1]) this.onFrame(hex(p[1])); return; }
    if (tag === "XO") { if (p[1]) { const b = hex(p[1]); if (b && b.length >= 1024) this.onScreen(b); } return; }
    if (tag === "DUMP") { this.inDump = P.newDump(); return; }
    if (tag === "ENDDUMP") { if (this.inDump) this.onDump(this.inDump); this.inDump = null; return; }
    if (tag === "SNAP") { this.inSnap = P.newSnap(); return; }
    if (tag === "ENDSNAP") { this.link?.snapDone?.(); if (this.inSnap) this.onSnap(this.inSnap); this.inSnap = null; return; }
    if (this.inDump) { P.dumpLine(this.inDump, s); return; }
    if (this.inSnap) { const et = P.snapLine(this.inSnap, s); if (et) this.timing = et; return; }
    if (tag === "EID") { this.build = this.build || s.slice(3).trim().replace(/^ESPDEV\s*/, ""); this.changed(); return; }
    if (tag === "XTCAL" && p.length >= 4) { this.onXtalk(+p[1], +p[2], +p[3]); return; }
    if (tag === "CT" && p.length >= 5) {
      const v = p.slice(1).map(Number);
      if (v.every((x) => !isNaN(x))) { this.ct = { running: false, result: P.caseReport(v, this.robot, this.ctSent) };
        this.addLog(`case test: ${v[1] ? "edge escape" : "case " + v[0]}, ${v[2]} ms`); return; }
    }
    if (this.cfgLoad && P.CONFIG_REPLY.test(s)) {
      if (!(s.startsWith("ok") || s.startsWith("saved"))) this.cfgErrors.push(`${this.cfgLast} -> ${s}`);
      this.cfgNext(); return;
    }
    if (/^(ok|err) (imucal|tilt)/.test(s)) this.imuCal = [s, s.startsWith("ok")];
    this.addLog(s);
    let m;
    if ((m = /ok servo (\d+)$/.exec(s))) this.flagUs = +m[1];
    if ((m = /ok (left|right|center)$/.exec(s))) { const sv = this.dump?.SV; this.flagUs = sv ? sv[{ center: 0, left: 1, right: 2 }[m[1]]] : null; }
    if (this.ct.running && (s.startsWith("? type") || s.startsWith("err ct") || s === "stop first"))
      this.ct = { running: false, result: s.startsWith("? type") ? "The robot doesn't know the case test: its firmware is older."
        : `The robot refused it (${s}): stop / disarm the fight first.` };
  }
  onDump(d) {
    const r = this.robot || this.shown;
    this.dump = d; this.dumpLive = true;
    if (d.SP > 0) this.flagUs = d.SP;
    if (d.SV && d.SV[3] > 0) this.flagUs = d.SV[3];
    save("dump_" + r, d);
    this.autoSave(r, d);
    if (this.cfgCapture) { const f = this.cfgCapture; this.cfgCapture = null; f(d); }
    this.changed();
  }
  onSnap(s) {
    if (this.paused) return;
    this.snap = s;
    if (this.armDetect && this.robot === "minisumo") this.checkDetect([...Array(P.NTOF)].map((_, i) => P.tofFromSnap(s.T[i])));
    this.changed();
  }
  onFrame(b) {
    const f = b && decode(b);
    if (!f) return;
    if (f.kind === "sys") { this.sys = f; this.nSys++; return; }
    if (this.lastSeq >= 0) { const gap = (f.seq - this.lastSeq - 1) & 0xffff; if (gap > 0 && gap < 1000) this.dropped += gap; }
    this.lastSeq = f.seq;
    this.live = f; this.nLive++;
    if (f.servo > 0) this.flagUs = f.servo;
    this.history.push(f); if (this.history.length > 1500) this.history.splice(0, 300);
    if (this.rec.on) this.rec.row(f, this.sys, null, this.dropped);
    if (this.armDetect && !this.paused && f.ext) this.checkDetect([...Array(P.NTOF)].map((_, i) => P.tofFromLive(f, i)));
  }
  onScreen(fb) { this.screen = fb; }

  tofNow() {
    if (this.paused && this.frozen) return this.frozen;
    const f = this.live;
    if (f && f.ext) return [...Array(P.NTOF)].map((_, i) => P.tofFromLive(f, i));
    const s = this.snap;
    return [...Array(P.NTOF)].map((_, i) => s ? P.tofFromSnap(s.T[i]) : null);
  }
  setPaused(on) { this.frozen = on ? this.tofNow() : null; this.paused = on; this.changed(); }
  checkDetect(t) {
    const hits = t.map((r, i) => i).filter((i) => this.showSensor[i] && t[i] && t[i].online && t[i].detect);
    if (!hits.length) return;
    this.frozen = t; this.paused = true; this.armDetect = false;
    const time = new Date().toTimeString().slice(0, 8);
    for (const i of hits) {
      const r = t[i];
      this.addLog(`auto-pause ${time}: ${P.sensorName(this.robot, i)} DETECT - ${P.statusText(r.status)}, ${r.dist} mm, sigma ${r.sigma} mm, ` +
        `signal ${P.mcps(r.signal)} MCPS, ambient ${P.mcps(r.ambient)}, amb/sp ${P.mcps(r.ambsp)}, spad ${r.spad}, DIST? ${r.distOk ? "ok" : "-"} -> ` +
        P.whyDetect(this.dump, this.flagSlot(i), r));
    }
  }
  flagSide() {
    const us = this.flagUs, d = this.dump;
    if (!us || !d) return -1;
    const [l, r] = this.shownRobot === "minisumo" ? [d.SV?.[1], d.SV?.[2]] : [d.ES?.[P.ES.SV_L], d.ES?.[P.ES.SV_R]];
    return us === l ? 0 : us === r ? 1 : -1;
  }
  flagSlot(i) { const s = this.flagSide(); return s >= 0 && i === P.flagSensors(this.shownRobot)[s] ? P.NTOF + s : i; }
  wantSnaps() { return this.robot === "minisumo" || this.snapUsers > 0; }
  useSnaps(on) {
    this.snapUsers = Math.max(0, this.snapUsers + (on ? 1 : -1));
    clearInterval(this.snapTimer);
    if (this.snapUsers > 0 && this.transport === "BLE")
      this.snapTimer = setInterval(() => { if (this.connected && this.consoleUp) this.link.send("snap"); }, 200);
  }

  // ---- fight / case test / calibrations
  fightStart(turn) {
    if (!this.link) return this.addLog("(not connected)");
    if (this.robot === "minisumo") { this.running = true; this.addLog("> run"); } else this.addLog(`> fight start ${P.START_TURNS[turn]}`);
    this.link.fightStart(turn);
    this.changed();
  }
  fightStop() { if (!this.link) return this.addLog("(not connected)"); this.running = false; this.addLog("> stop"); this.link.fightStop(); this.changed(); }
  runCase(cs, edges, distByPos) {
    if (!this.connected || !this.consoleUp) { this.ct = { running: false, result: "Needs the robot connected (BLE: firmware with the console)." }; return this.changed(); }
    if (this.ct.running) return;
    const bits = P.caseBits(this.robot);
    let seen = 0;
    bits.forEach((b, i) => { if (cs & b) seen |= 1 << i; });
    const mm = bits.map((b) => distByPos[Math.log2(b)]);
    this.ctSent = cs;
    this.ct = { running: true, result: "running…" };
    this.send(`ct 0 ${seen} ${edges} ${mm.join(" ")}`);
    const seq = (this.ctSeq = (this.ctSeq || 0) + 1);
    const atk = this.robot === "minisumo" ? this.dump?.ST?.[P.ST.ATKDELAY] : this.dump?.ES?.[P.ES.ATKDELAY];
    setTimeout(() => { if (seq === this.ctSeq && this.ct.running) { this.ct = { running: false, result: "No report from the robot. Did the link drop?" }; this.changed(); } },
      3000 + (atk ?? 500));
    this.changed();
  }
  xtalkCal(i, mm, n) { this.xtalkMsg = `calibrating crosstalk S${i} @ ${mm} mm x${n} - keep the target still (~1 s)…`; this.send(`xtalk ${i} cal ${mm} ${n}`); }
  onXtalk(i, st, kc) {
    this.xtalkMsg = st === 0 ? `crosstalk S${i} calibrated: ${kc} kcps (Save to keep it)` : `crosstalk S${i} calibration FAILED (status ${st})`;
    this.addLog(this.xtalkMsg);
    if (st === 0 && this.dump) { const d = P.copyDump(this.dump); d.XT[i] = kc; this.dump = d; }
    this.link?.send("dump");
  }
  imuCalibrate() { this.imuCal = ["calibrating… keep it still and flat (~1 s)", true]; this.send("imucal"); this.changed(); }

  // ---- firmware upload
  onOta(event, done, total, text) {
    this.ota = { event, done, total, text };
    if (event === "ask") this.addLog("upload: the robot asks on its OLED - press MID to accept (hold MID = no)");
    else if (event === "go") this.addLog(`upload: accepted, sending ${total >> 10} KB`);
    else if (event === "ok") { this.addLog("upload: done and verified - the robot restarts into it"); this.otaBack = true; }
    else if (event === "fail") this.addLog("upload failed: " + text);
    this.changed();
  }

  // ---- recording
  startRecording() { this.rec.start(); this.dropped = 0; this.changed(); }
  stopRecording() {
    const name = this.rec.name, text = this.rec.stop();
    if (text) { downloadText(name, text, "text/csv"); this.addLog(`recording saved: ${name}`); }
    this.changed();
  }
  setRate(hz) { this.rateHz = hz; save("rate", hz); if (this.connected) this.link.setTelemetryRate(hz); this.changed(); }

  // ---- configs (browser storage; the same JSON as RobotConfig's files)
  configs(r) { return load("configs_" + r, {}); }
  saveConfigs(r, c) { save("configs_" + r, c); this.changed(); }
  autos(r) { return load("autos_" + r, []); }
  autoSave(r, d) {
    if (!P.dumpComplete(r, d)) return;
    const a = this.autos(r), cmds = P.configCommands(r, d);
    if (a.length && JSON.stringify(a[0].commands) === JSON.stringify(cmds)) return;
    a.unshift(P.configData(r, d));
    save("autos_" + r, a.slice(0, AUTO_KEEP));
  }
  captureDump(done) { if (!this.connected || !this.consoleUp) return this.addLog("(not connected)"); this.cfgCapture = done; this.link.send("dump"); }
  loadConfig(name, cmds) {
    if (!this.connected || !this.consoleUp) return this.addLog("Load: connect the robot first");
    if (this.cfgLoad) return;
    this.cfgQ = [...cmds]; this.cfgName = name; this.cfgErrors = [];
    this.addLog(`loading '${name}' onto the robot: ${cmds.length} commands`);
    this.cfgNext();
  }
  cfgNext() {
    clearTimeout(this.cfgTimer);
    const c = this.cfgQ.shift();
    if (c === undefined) {
      return this.cfgEnd(this.cfgErrors.length ? `'${this.cfgName}' loaded with ${this.cfgErrors.length} error(s): ${this.cfgErrors.join("; ")}`
        : `'${this.cfgName}' is on the robot (and saved)`, this.cfgErrors.length > 0);
    }
    this.cfgLast = c;
    this.cfgLoad = `loading '${this.cfgName}': ${c}  (${this.cfgQ.length} to go)`;
    this.link.send(c);
    this.cfgTimer = setTimeout(() => this.cfgNext(), 400);
    this.changed();
  }
  cfgEnd(msg, err) {
    clearTimeout(this.cfgTimer); this.cfgQ = []; this.cfgLoad = null;
    this.addLog((err ? "Load: " : "") + msg);
    if (this.connected) setTimeout(() => this.link?.send("dump"), 250);
  }
}
