// Replay of the espdev's logs, as RobotConfig's Telemetry tab (telemetry_view.py) reads
// them: the SD card's logNNNN.csv (logger.c, 100 rows/s, '#DUMP' settings snapshots) and
// the phone / PC / web recordings. (The dohyo simulation of where it drove stays on the PC.)

// channel -> [SD column, scale], [recording column, scale]
const CH = [["t", "t_ms", "robot_ms"], ["run", "run", "fight_run"], ["state", "state", "state"], ["mL", "mL", "m_l"],
  ["mR", "mR", "m_r"], ["tgtL", "tgt_l", "tgt_l"], ["tgtR", "tgt_r", "tgt_r"],
  ..."1234568".split("").map((c, i) => [`d${i}`, `d_cn${c}`, `cn${c}_dist_mm`]),
  ["detect", "detect", "tof_detect"], ["distok", "distok", "tof_distok"], ["lineL", "lineL_mv", "line_l_mv"],
  ["lineR", "lineR_mv", "line_r_mv"], ["lineOnL", "lineL_on", "line_l_on"], ["lineOnR", "lineR_on", "line_r_on"],
  ["edge", "edge", "edge"], ["gz", "gz_dps10", "gz_dps", 0.1], ["qw", "qw_e4", "qw", 1e-4], ["qx", "qx_e4", "qx", 1e-4],
  ["qy", "qy_e4", "qy", 1e-4], ["qz", "qz_e4", "qz", 1e-4], ["tipped", "tipped", "tipped"], ["tilt", "tilt_dd", "tilt_deg", 0.1],
  ["batt", "batt_mv", "batt_mv"], ["case", "case", "case"], ["move", "move", "move"], ["armed", "armed", "armed"],
  ["ready", "ready", "ready"], ["countdown", "countdown", "countdown"]];
const SD_37 = ("t_ms,run,state,mL,mR,curL_mv,curR_mv,d_cn1,d_cn2,d_cn3,d_cn4,d_cn5,d_cn6,d_cn8,detect,distok,lineL_mv," +
  "lineR_mv,lineL_on,lineR_on,edge,ax_mg,ay_mg,az_mg,gx_dps10,gy_dps10,gz_dps10,qw_e4,qx_e4,qy_e4,qz_e4,tipped,imu_ok," +
  "batt_mv,temp_dc,cpu0,cpu1").split(",");
export const MOVES = { 0: "idle", 1: "countdown", 2: "start turn", 3: "search", 4: "blitz dash", 5: "case", 6: "front wait",
  7: "front dash", 8: "attack delay", 9: "ATTACK", 10: "edge escape", 11: "edge back", 12: "tilt back-off", 13: "side dash",
  14: "exp chase", 15: "strong push", 16: "imu turn", 17: "PID", 18: "sim move", 19: "to middle", 20: "EXP ATTACK",
  21: "motion wait", 22: "stall back-off" };

export function parseLog(name, text) {
  const lines = text.split(/\r?\n/);
  const cfg = [];
  let dump = null, dumpT = 0, lastT = 0, i = 0;
  const meta = (ln) => {
    const s = ln.slice(1).trim();
    if (dump) { if (s.startsWith("ENDDUMP")) { cfg.push([dumpT, dump]); dump = null; } else dump.push(s); return; }
    const p = s.split(/\s+/);
    if (p[0] === "DUMP") { dumpT = p[1] !== undefined ? +p[1] : lastT; dump = []; }
  };
  while (i < lines.length && lines[i].startsWith("#")) meta(lines[i++]);
  let names = (lines[i] || "").trim().split(",").map((x) => x.trim());
  if (/^-?\d/.test(names[0] || "")) names = SD_37; else i++;
  const idx = Object.fromEntries(names.map((n, k) => [n, k]));
  const phone = "robot_ms" in idx && !("t_ms" in idx);
  const plan = CH.map(([n, sd, ph, sc]) => {
    const col = phone ? ph : sd, alt = phone ? sd : ph;
    const scale = (phone ? 1 : sc || 1);
    return col in idx ? [n, idx[col], scale] : alt in idx ? [n, idx[alt], phone ? sc || 1 : 1] : null;
  }).filter(Boolean);
  const tp = plan.find((p) => p[0] === "t");
  if (!tp) throw new Error("not a robot log (no t_ms / robot_ms column)");
  const t = [], ch = Object.fromEntries(plan.map((p) => [p[0], []]));
  for (; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln) continue;
    if (ln[0] === "#") { meta(ln); continue; }
    const parts = ln.split(",");
    const tv = parseFloat(parts[tp[1]]);
    if (isNaN(tv)) continue;
    lastT = tv;
    t.push(tv);
    for (const [n, col, sc] of plan) {
      const s = parts[col];
      const v = s === undefined || s === "" ? NaN : s === "true" ? 1 : s === "false" ? 0 : parseFloat(s) * sc;
      ch[n].push(v);
    }
  }
  if (!t.length) throw new Error("no data rows");
  for (let k = 1; k < t.length; k++) if (t[k] < t[k - 1]) t[k] = t[k - 1];
  for (let k = 0; k < 7; k++) { const a = ch[`d${k}`]; if (a) for (let j = 0; j < a.length; j++) if (a[j] < 0) a[j] = NaN; }
  return { name, kind: phone ? "recording" : "SD log", t, ch, cfg, fights: fights(t.length, ch) };
}

function fights(n, ch) {
  const run = ch.run; if (!run) return [];
  const cd = ch.countdown, armed = ch.armed, ready = ch.ready, mL = ch.mL, mR = ch.mR;
  const hasCd = cd && cd.some((v) => v === 1), out = [];
  for (let i = 0; i < n;) {
    if (run[i] !== 1) { i++; continue; }
    let j = i;
    while (j + 1 < n && run[j + 1] === 1) j++;
    let go = hasCd ? i : i;
    if (hasCd) { go = j; for (let k = i; k <= j; k++) if (cd[k] !== 1) { go = k; break; } }
    else for (let k = i; k <= j; k++) if ((mL && mL[k]) || (mR && mR[k])) { go = k; break; }
    let s = i;
    while (s > 0 && ((armed && armed[s - 1] === 1) || (ready && ready[s - 1] === 1))) s--;
    out.push({ setup: s, start: i, go, end: j });
    i = j + 1;
  }
  return out;
}

export function indexAt(log, ms) {
  let lo = 0, hi = log.t.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (log.t[m] <= ms) lo = m; else hi = m - 1; }
  return lo;
}
