// The robot's extended telemetry frames (espdev src/system/telem_frame.c): LIVE and SYS,
// little-endian - over BLE the live characteristic, over USB "XT <hex>" lines. Field
// names as RobotConfig's robot_extras.decode(); the CSV columns as the phone's recordings.

const LIVE_LEN = 68, SYS_LEN = 171, LIVE_EXT_LEN = 181, SYS_EXT_LEN = 190;
export const TOF_COLS = ["cn1", "cn2", "cn3", "cn4", "cn5", "cn6", "cn8"];

export function decode(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (b.length < 8 || b[1] !== 1) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (i) => v.getUint16(i, true), i16 = (i) => v.getInt16(i, true), u32 = (i) => v.getUint32(i, true);
  const opt = (x) => x === 0xffff ? -1 : x;
  if (b[0] === 1 && b.length >= LIVE_LEN) {
    const fl = b[8], ext = b.length >= LIVE_EXT_LEN;
    const f = { kind: "live", seq: u16(2), uptime: u32(4), run: !!(fl & 1), countdown: !!(fl & 2), edge: !!(fl & 4),
      lineOn: [!!(fl & 8), !!(fl & 16)], tipped: !!(fl & 32), imuOk: !!(fl & 64), armed: !!(fl & 128),
      state: b[9], startTurn: b[10], present: b[11], detect: b[12], distok: b[13],
      dist: [...Array(7)].map((_, k) => opt(u16(14 + 2 * k))), lineMv: [u16(28), u16(30)],
      applied: [i16(32), i16(34)], target: [i16(36), i16(38)], current: [opt(u16(40)), opt(u16(42))],
      accel: [i16(44), i16(46), i16(48)], gyro: [i16(50) / 10, i16(52) / 10, i16(54) / 10],
      quat: [i16(56) / 1e4, i16(58) / 1e4, i16(60) / 1e4, i16(62) / 1e4], batt: u16(64), nearest: opt(u16(66)),
      ext, fightCase: -1, ready: false, ir: false, resume: false, flagSide: -1, cmd: [0, 0], servo: 0, tof: [] };
    if (ext) {
      const f2 = b[69];
      Object.assign(f, { fightCase: b[68], ready: !!(f2 & 1), ir: !!(f2 & 2), resume: !!(f2 & 4),
        flagSide: f2 & 8 ? 0 : f2 & 16 ? 1 : -1, cmd: [i16(70), i16(72)], servo: u16(74) });
      for (let k = 0; k < 7; k++) {
        const o = 76 + 15 * k, st = b[o];
        f.tof.push({ present: st !== 0xff, status: st, dist: u16(o + 1), sigma: u16(o + 3), signal: u16(o + 5),
          ambient: u16(o + 7), sigsp: u16(o + 9), ambsp: u16(o + 11), spad: u16(o + 13) });
      }
    }
    return f;
  }
  if (b[0] === 2 && b.length >= SYS_LEN) {
    const fl = b[25], ext = b.length >= SYS_EXT_LEN;
    let name = "";
    for (let i = 78; i < 94 && b[i]; i++) name += String.fromCharCode(b[i]);
    const s = { kind: "sys", seq: u16(2), uptime: u32(4), temp: i16(8) / 10, cpu0: b[10], cpu1: b[11], heapFree: u32(12),
      heapMin: u32(16), psram: u32(20), reset: b[24], lineCal: [!!(fl & 1), !!(fl & 2)], radio: !!(fl & 4),
      sdEnabled: !!(fl & 8), invl: !!(fl & 16), invr: !!(fl & 32), passAvg: u16(26), passMax: u16(28), reads: u16(30),
      lineGap: u16(32), lineRead: u16(34), white: [u16(36), u16(38)], black: [u16(40), u16(42)], thr: [u16(44), u16(46)],
      thrManual: [u16(48), u16(50)], atk: b[52], srch: b[53], srchMode: b[54], maxPwm: b[55], lowBatt: u16(56),
      gapMin: u16(58), gapMax: u16(60), blitzSpeed: u16(62), blitzMs: u16(64),
      sd: { present: !!b[66], status: b[67], type: b[68], cap: u32(70), free: u32(74), name: name.trim() }, rate: b[69], ext };
    if (ext) Object.assign(s, { latAvg: u16(171), latMax: u16(173), startMode: b[175], scale: b[176], extra: v.getInt8(177),
      caseMs: i16(178), servoHold: u16(182), servoPos: [u16(184), u16(186), u16(188)] });   // (180: the retired start delay, 0)
    return s;
  }
  return null;
}

export function fightLabel(f) {
  if (!f) return "—";
  if (f.countdown) return "COUNTDOWN";
  if (f.run) return { 1: "SEARCH", 2: "ATTACK", 3: "EDGE ESCAPE", 4: "TIPPED" }[f.state] || "RUNNING";
  return "IDLE";
}
const RESETS = { 1: "Power-on", 2: "External pin", 3: "Software", 4: "Panic", 5: "Interrupt WDT", 6: "Task WDT", 7: "Other WDT",
  8: "Deep sleep", 9: "Brownout", 10: "SDIO", 11: "USB", 12: "JTAG", 13: "eFuse", 14: "Power glitch", 15: "CPU lockup" };
export const resetLabel = (r) => RESETS[r] || "Unknown";
export const resetBad = (r) => (r >= 4 && r <= 7) || r === 9 || r === 14 || r === 15;

const m3 = (k) => `${Math.floor(k / 1000)}.${String(k % 1000).padStart(3, "0")}`;

// CSV columns: [name, fn(row)] - row = { pc, live, sys, rssi, dropped }
function columns() {
  const c = [];
  const add = (n, fn) => c.push([n, fn]);
  const live = (n, fn) => add(n, (r) => fn(r.live));
  const ext = (n, fn) => add(n, (r) => r.live.ext ? fn(r.live) : null);
  const sys = (n, fn) => add(n, (r) => r.sys ? fn(r.sys) : null);
  const sysx = (n, fn) => add(n, (r) => r.sys && r.sys.ext ? fn(r.sys) : null);
  add("phone_ms", (r) => r.pc); live("robot_ms", (f) => f.uptime); live("seq", (f) => f.seq);
  add("rssi_dbm", (r) => r.rssi); add("live_dropped", (r) => r.dropped);
  live("state", (f) => f.state); live("state_label", fightLabel); live("fight_run", (f) => f.run);
  live("countdown", (f) => f.countdown); live("armed", (f) => f.armed); ext("ready", (f) => f.ready);
  ext("ir_start", (f) => f.ir); ext("resume_armed", (f) => f.resume); live("start_turn", (f) => f.startTurn);
  ext("case", (f) => f.fightCase); live("tipped", (f) => f.tipped); live("imu_ok", (f) => f.imuOk);
  live("edge", (f) => f.edge); live("line_l_on", (f) => f.lineOn[0]); live("line_r_on", (f) => f.lineOn[1]);
  live("line_l_mv", (f) => f.lineMv[0]); live("line_r_mv", (f) => f.lineMv[1]);
  live("tof_present", (f) => f.present); live("tof_detect", (f) => f.detect); live("tof_distok", (f) => f.distok);
  live("nearest_mm", (f) => f.nearest >= 0 ? f.nearest : null);
  TOF_COLS.forEach((n, i) => {
    const raw = (name, fn) => add(`${n}_${name}`, (r) => r.live.ext && r.live.tof[i].present ? fn(r.live.tof[i]) : null);
    live(`${n}_present`, (f) => !!((f.present >> i) & 1)); live(`${n}_detect`, (f) => !!((f.detect >> i) & 1));
    live(`${n}_distok`, (f) => !!((f.distok >> i) & 1)); live(`${n}_dist_mm`, (f) => f.dist[i] >= 0 ? f.dist[i] : null);
    raw("status", (t) => t.status); raw("raw_mm", (t) => t.dist); raw("sigma_mm", (t) => t.sigma);
    raw("signal_mcps", (t) => m3(t.signal)); raw("ambient_mcps", (t) => m3(t.ambient));
    raw("sig_per_spad_mcps", (t) => m3(t.sigsp)); raw("amb_per_spad_mcps", (t) => m3(t.ambsp)); raw("spads", (t) => t.spad);
  });
  live("m_l", (f) => f.applied[0]); live("m_r", (f) => f.applied[1]); live("tgt_l", (f) => f.target[0]); live("tgt_r", (f) => f.target[1]);
  ext("cmd_l", (f) => f.cmd[0]); ext("cmd_r", (f) => f.cmd[1]);
  live("cur_l_mv", (f) => f.current[0] >= 0 ? f.current[0] : null); live("cur_r_mv", (f) => f.current[1] >= 0 ? f.current[1] : null);
  "xyz".split("").forEach((a, k) => live(`a${a}_mg`, (f) => f.accel[k]));
  "xyz".split("").forEach((a, k) => live(`g${a}_dps`, (f) => f.gyro[k]));
  "wxyz".split("").forEach((a, k) => live(`q${a}`, (f) => f.quat[k]));
  live("batt_mv", (f) => f.batt); ext("servo_us", (f) => f.servo || null); ext("flag_side", (f) => f.flagSide);
  sys("sys_seq", (s) => s.seq); sys("sys_robot_ms", (s) => s.uptime); sys("temp_c", (s) => s.temp);
  sys("cpu_fight_pct", (s) => s.cpu1); sys("cpu_aux_pct", (s) => s.cpu0); sys("heap_free", (s) => s.heapFree);
  sys("heap_min", (s) => s.heapMin); sys("psram_free", (s) => s.psram); sys("reset_reason", (s) => s.reset);
  sys("reset_label", (s) => resetLabel(s.reset)); sys("tof_pass_avg_us", (s) => s.passAvg); sys("tof_pass_max_us", (s) => s.passMax);
  sys("tof_reads_s", (s) => s.reads); sysx("tof_lat_avg_us", (s) => s.latAvg); sysx("tof_lat_max_us", (s) => s.latMax);
  sys("line_gap_max_us", (s) => s.lineGap); sys("line_read_us", (s) => s.lineRead);
  sys("line_l_cal", (s) => s.lineCal[0]); sys("line_r_cal", (s) => s.lineCal[1]);
  sys("line_l_white_mv", (s) => s.white[0]); sys("line_r_white_mv", (s) => s.white[1]);
  sys("line_l_black_mv", (s) => s.black[0]); sys("line_r_black_mv", (s) => s.black[1]);
  sys("line_l_thr_mv", (s) => s.thr[0]); sys("line_r_thr_mv", (s) => s.thr[1]);
  sys("line_l_thr_manual_mv", (s) => s.thrManual[0]); sys("line_r_thr_manual_mv", (s) => s.thrManual[1]);
  sys("radio_on", (s) => s.radio); sys("sd_enabled", (s) => s.sdEnabled); sys("invert_l", (s) => s.invl); sys("invert_r", (s) => s.invr);
  sys("attack_speed", (s) => s.atk); sys("search_speed", (s) => s.srch); sys("search_mode", (s) => s.srchMode);
  sys("max_pwm", (s) => s.maxPwm); sys("low_batt_mv", (s) => s.lowBatt);
  sys("blitz_gap_min_ms", (s) => s.gapMin); sys("blitz_gap_max_ms", (s) => s.gapMax);
  sys("blitz_speed", (s) => s.blitzSpeed); sys("blitz_ms", (s) => s.blitzMs);
  sysx("start_mode", (s) => s.startMode); sysx("speed_scale_pct", (s) => s.scale);
  sysx("extra_speed", (s) => s.extra); sysx("case_ms", (s) => s.caseMs); sysx("servo_hold_ms", (s) => s.servoHold);
  ["left", "mid", "right"].forEach((n, k) => sysx(`servo_${n}_us`, (s) => s.servoPos[k]));
  sys("sd_present", (s) => s.sd.present); sys("sd_status", (s) => s.sd.status); sys("sd_type", (s) => s.sd.type);
  sys("sd_cap_mb", (s) => s.sd.cap); sys("sd_free_mb", (s) => s.sd.free); sys("sd_name", (s) => s.sd.name);
  sys("live_rate_hz", (s) => s.rate);
  return c;
}
const COLS = columns();
const cell = (v) => v === null || v === undefined ? "" : v === true ? "1" : v === false ? "0" :
  typeof v === "string" ? v.replace(/[,"]/g, " ") : String(v);

/** Every LIVE frame as a CSV row (in memory; saved as a download). */
export class Recorder {
  constructor() { this.rows = null; this.name = null; this.count = 0; }
  get on() { return this.rows !== null; }
  start() {
    const z = (n) => String(n).padStart(2, "0"), d = new Date();
    this.name = `espdev_${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.csv`;
    this.rows = [COLS.map((c) => c[0]).join(",")];
    this.count = 0;
  }
  row(live, sys, rssi, dropped) {
    if (!this.rows) return;
    const r = { pc: Math.round(performance.now()), live, sys, rssi, dropped };
    this.rows.push(COLS.map(([, fn]) => cell(fn(r))).join(","));
    this.count++;
  }
  stop() { const t = this.rows ? this.rows.join("\n") + "\n" : null; this.rows = null; return t; }
}
