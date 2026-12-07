// The robots' text protocol, as RobotConfig (~/RobotConfig/robot_config.py) and the
// Android app (android/.../Protocol.kt) speak it: `dump` -> DUMP / ... / ENDDUMP (the
// settings), `snap` -> SNAP / ... / ENDSNAP (one live frame), and the setting commands.
// Keep in step with robot_config.py's dump_line(), config_commands() and CONFIG_LABELS.

export const NTOF = 7;
export const ROBOTS = {
  espdev: { key: "espdev", label: "espdev" },
  minisumo: { key: "minisumo", label: "shutDown" },    // (key: RobotConfig's name in config files)
};

// VL53 gates in the firmware's dump order: [name, label, kind] (kind: int / mcps / bool / mask)
export const GATES = [
  ["dist", "dist ≤ mm", "int"], ["distmin", "dist ≥ mm", "int"], ["cap", "cap > → mm", "int"],
  ["sigma", "sigma ≤ mm", "int"], ["sig", "sig ≥ MCPS", "mcps"], ["amb", "amb ≤ MCPS", "mcps"],
  ["sigsp", "sig/sp ≥ MCPS", "mcps"], ["spad", "spad ≥", "int"], ["valid", "valid status", "bool"],
  ["siglow", "sig < MCPS", "mcps"], ["ambsp", "amb/sp > MCPS", "mcps"], ["spadlow", "spad <", "int"],
  ["okmask", "accepted statuses", "mask"], ["detmask", "statuses that detect", "mask"],
  ["sigmahigh", "sigma > mm", "int"], ["sighigh", "sig > MCPS (any)", "mcps"],
  ["rejlo", "reject ≥ MCPS", "mcps"], ["rejhi", "reject ≤ MCPS", "mcps"],
];
export const gateIndex = (n) => GATES.findIndex((g) => g[0] === n);
export const GATE = Object.fromEntries(GATES.map((g) => [g[0], g]));
export const THRESH_GATES = ["dist", "distmin", "sig", "sighigh", "siglow", "rejlo", "rejhi", "ambsp", "spadlow"];
export const DIST_GATES = ["cap", "sigma", "amb", "sigsp", "spad", "valid"];
export const GATE_HELP = {
  dist: "Sees it only up to this distance (0 = off).",
  distmin: "Sees it only from this distance on (0 = off).",
  cap: "A distance above this is reported as this (0 = off).",
  sigma: "Distance trusted only with sigma (its error) up to this.",
  sig: "Needs at least this signal.", amb: "Ambient light at most this.",
  sigsp: "Signal per SPAD at least this.", spad: "At least this many SPADs.",
  valid: "Require an accepted range status (ToF errors page; default 0 and 2).",
  siglow: "Crosstalk rule: a signal below this counts as SEEING something.",
  ambsp: "Crosstalk rule: ambient per SPAD above this counts as SEEING something.",
  spadlow: "Fewer SPADs than this (a strong, close return) counts as SEEING something.",
  sigmahigh: "Sigma above this counts as SEEING something (0 = off).",
  sighigh: "A signal above this SEES something whatever its status (0 = off).",
  rejlo: "Reject band: a signal between 'from' and 'to' is thrown away (both 0 = off). A detecting status, sigma >, spad < and amb/sp > still outrank it.",
  rejhi: "Reject band upper end (see 'reject ≥').",
};

export const TOF_STATUS = [
  ["valid", "distance is valid"], ["sigma high", "sigma above the sensor's limit - warning"],
  ["signal low", "signal below the sensor's limit - warning"], ["below min dist", "distance below the detection threshold - error"],
  ["phase limit", "phase out of valid limits - error"], ["HW fail", "hardware fail - error"],
  ["no wrap check", "phase valid but no wrap-around check done - warning"], ["wrapped", "wrapped target, phase does not match - error"],
  ["proc fail", "processing fail - error"], ["xtalk fail", "crosstalk signal fail - error"],
  ["int error", "interrupt error - error"], ["merged", "merged target - error"],
  ["signal too low", "signal too low - error"], ["other", "other / undocumented status"],
];
export const statusText = (st) => st === 255 ? "255 no data" : st < TOF_STATUS.length ? `${st} ${TOF_STATUS[st][0]}` : `${st}`;

export const ESP_CONN = ["CN1", "CN2", "CN3", "CN4", "CN5", "CN6", "CN8"];
export const ESP_POS = ["SHARP_L", "SIDE_L", "MID_R", "MIDDLE", "MID_L", "SIDE_R", "SHARP_R"];
export const CASE_BITS = ["SHARP_L", "SIDE_L", "MID_L", "MIDDLE", "MID_R", "SIDE_R", "SHARP_R"];
export const START_TURNS = ["UP", "DOWN", "MID"];

export function sensorName(robot, i) {
  if (i >= NTOF) return i === NTOF ? "flag left" : "flag right";
  return robot === "minisumo" ? `S${i}` : `${ESP_CONN[i]} ${ESP_POS[i]}`;
}
export function sensorShort(robot, i) {
  if (i >= NTOF) return i === NTOF ? "flag L" : "flag R";
  return robot === "minisumo" ? `S${i}` : ESP_CONN[i];
}
/** Each robot's sensor i -> its case bit (strategy.cpp / fight_logic.h SENSOR_BIT). */
export const caseBits = (robot) => robot === "minisumo" ? [64, 32, 4, 8, 16, 2, 1] : ESP_POS.map((p) => 1 << CASE_BITS.indexOf(p));
export const flagSensors = (robot) => robot === "minisumo" ? [6, 0] : [0, 6];
export const caseNames = (c) => CASE_BITS.filter((_, k) => (c >> k) & 1).join(" + ") || "nothing seen";
export const CT_REC = 12;

// espdev ES fields (serialcli_settings.c SETTINGS[]), shutDown ST fields (cli.cpp dumpCfg)
export const ES = { LOWBATT: 0, ATK: 1, SV_L: 3, SV_M: 4, SV_R: 5, RADIO: 6, MAXPWM: 7, INVL: 8, INVR: 9,
  SRCHMODE: 10, STARTMODE: 12, SERVOHOLD: 13, SCALE: 14, EXTRA: 15, CASEMS: 16, ATKDELAY: 17,   // (2, 11: retired, 0)
  FLAGSIDE: 18, MOTL: 19, MOTR: 20, IMU: 21, ATKMODE: 23, FIRSTMOVE: 24, BATTCOMP: 25,
  IMUSTRAIGHT: 26, COMPREF: 27, EXPATK: 29, STEEROFF: 31, IMUSPIN: 36, STALLBACK: 37, SURE: 38, CLOSEATK: 39,
  SHARPPRIO: 40, TOFOFF: 41, LINEOFF: 42, SCREEN: 43, IMUSOFTMIN: 44, IMUSOFTMAX: 45, BLEPAIR: 46 };
export const ST = { DELAY: 0, SEARCH: 1, ATTACK: 2, MODE: 3, SCALE: 4, EXTRA: 5, MS: 6, ATKDELAY: 7, IRDELAY: 8,
  STRONG: 10, FIRST: 11, ATKMODE: 12, STEER: 13, SURE: 14, CLOSE: 15 };

/** An empty dump (the robot's settings as `dump` shows them). */
export function newDump() { return { G: {}, LC: {}, ELC: {}, XT: {} }; }
export const copyDump = (d) => JSON.parse(JSON.stringify(d));

/** One line between DUMP and ENDDUMP into d (dump_line). */
export function dumpLine(d, s) {
  const p = s.trim().split(/\s+/);
  const ints = (from, n) => p.slice(from, from + n).map((x) => { const v = parseInt(x, 10); if (isNaN(v)) throw 0; return v; });
  try {
    switch (p[0]) {
      case "G": d.G[+p[1]] = ints(2, GATES.length); break;
      case "LC": d.LC[+p[1]] = ints(2, 3); break;
      case "M": d.M = ints(1, 6); break;
      case "ST": d.ST = ints(1, 16); break;
      case "BZ": d.BZ = ints(1, 4); break;
      case "TB": d.TB = ints(1, 1)[0]; break;
      case "IN": d.IN = ints(1, 1)[0]; break;
      case "SV": d.SV = ints(1, 5); break;
      case "XT": d.XT[+p[1]] = ints(2, 1)[0]; break;
      case "SL": d.SL = ints(1, 1)[0]; break;
      case "BL": d.BL = ints(1, 1)[0]; break;
      case "EID": d.EID = s.trim().slice(3).trim(); break;
      case "SP": d.SP = ints(1, 1)[0]; break;
      case "EPR": d.EPR = ints(1, 1)[0]; break;
      case "EIL": d.EIL = ints(1, 3); break;
      case "ELC": d.ELC[+p[1]] = ints(2, 5); break;
      case "ES": d.ES = ints(1, p.length - 1); break;
    }
  } catch (e) { /* a garbled line */ }
}

export const gateOf = (d, slot, name) => d?.G?.[slot]?.[gateIndex(name)];

/** The commands that give a robot the config in dump d, ending with "save" (config_commands). */
export function configCommands(robot, d) {
  const cmds = [];
  for (const i of Object.keys(d.G || {}).map(Number).sort((a, b) => a - b))
    d.G[i].forEach((v, k) => { if (k < GATES.length) cmds.push(`tof ${i} ${GATES[k][0]} ${v}`); });
  if (d.BZ && d.BZ.length >= 4) ["gapmin", "gapmax", "speed", "dur"].forEach((n, k) => cmds.push(`blitz ${n} ${d.BZ[k]}`));
  if (robot === "espdev") {
    const es = d.ES || [];
    const names = [[0, "lowbatt"], [1, "atk"], [7, "maxpwm"], [8, "invl"], [9, "invr"], [10, "srchmode"],
      [12, "startmode"], [14, "scale"], [15, "extra"], [16, "casems"], [17, "atkdelay"], [18, "flagside"],
      [19, "motl"], [20, "motr"], [21, "imu"], [23, "atkmode"], [24, "firstmove"], [25, "battcomp"],
      [26, "imustraight"], [27, "compref"], [29, "expatk"], [31, "steeroff"], [36, "imuspin"], [37, "stallback"],
      [38, "sure"], [39, "closeatk"], [40, "sharpprio"], [41, "tofoff"], [42, "lineoff"], [43, "screen"],
      [44, "imusoftmin"], [45, "imusoftmax"]];   // (not 46 blepair: a robot's own; over BLE it would lock the rest out)
    for (const [k, n] of names) if (k < es.length) cmds.push(`set ${n} ${es[k]}`);
    if (es.length >= 6) cmds.push(`set servo ${es[3]} ${es[4]} ${es[5]}`);
    if (es.length >= 14) cmds.push(`servo hold ${es[13]}`);
    for (const i of Object.keys(d.ELC || {}).map(Number).sort((a, b) => a - b)) {
      const lc = d.ELC[i];
      if (lc.length >= 5) cmds.push(`line ${i} thr ${lc[4]}`);
      if (lc.length >= 4 && lc[3]) cmds.push(`line ${i} cal ${lc[1]} ${lc[2]}`);
    }
    if (d.EIL && d.EIL.length >= 3 && d.EIL.some((v) => v)) cmds.push(`imuleft ${d.EIL[0]} ${d.EIL[1]} ${d.EIL[2]}`);
    if (es.length >= 7) cmds.push(`set radio ${es[6]}`);
  } else {
    for (const i of Object.keys(d.LC || {}).map(Number).sort((a, b) => a - b)) cmds.push(`line ${i} thr ${d.LC[i][0]}`);
    (d.M || []).forEach((v, k) => { const n = ["max", "invl", "invr", "mode", "pctl", "pctr"][k]; if (n) cmds.push(`motor ${n} ${v}`); });
    const stc = ["strat delay", "strat search", "strat attack", "strat mode", "speed", "strat extra", "strat ms",
      "strat atkdelay", "strat irdelay", null, "strat strong", "strat first", "strat atkmode", "strat steer",
      "strat sure", "strat close"];
    (d.ST || []).forEach((v, k) => { if (stc[k]) cmds.push(`${stc[k]} ${v}`); });
    if (d.TB !== undefined) cmds.push(`tb ${d.TB}`);
    if (d.IN !== undefined) cmds.push(`intr ${d.IN}`);
    const sv = d.SV || [];
    if (sv.length >= 3) cmds.push(`servo set center ${sv[0]}`, `servo set right ${sv[2]}`, `servo set left ${sv[1]}`);
    if (sv.length >= 5) cmds.push(`servo hold ${sv[4]}`);
    for (const i of Object.keys(d.XT || {}).map(Number).sort((a, b) => a - b)) cmds.push(`xtalk ${i} set ${d.XT[i]}`);
  }
  cmds.push("save");
  return cmds;
}

/** A real dump (a BLE link without the console only makes a partial one). */
export const dumpComplete = (robot, d) => robot === "espdev" ? !!d.ES && Object.keys(d.G).length > 0 : !!d.ST && !!d.M;

/** 'tof 3 dist 200' -> ['tof 3 dist', ['200']] */
export function cfgSplit(cmd) {
  const t = cmd.trim().split(/\s+/);
  let n = t.length;
  while (n > 0 && /^-?\d+$/.test(t[n - 1])) n--;
  return [t.slice(0, n).join(" "), t.slice(n)];
}

export const CONFIG_LABELS = {
  "set atk": ["Strategy", "Attack speed"], "strat attack": ["Strategy", "Attack speed"],
  "set srchmode": ["Strategy", "Search mode (3 blitz, 4 200/180, 5 180/180, 6 180/200, 7 200/200)"],
  "set atkmode": ["Strategy", "Attack mode (0 normal, 1 strong)"],
  "set firstmove": ["Strategy", "First move set (0 classic, 1 dash, 2 front back, 3 FB sharp)"],
  "set battcomp": ["Strategy", "Experimental battery compensation (0 off, 1 on)"],
  "set imustraight": ["Strategy", "IMU turn by the gyro (0 off, 1 soft, 2 fast, 3 all)"],
  "set imuspin": ["Strategy", "IMU turn fast: spin speed (100..255)"],
  "set compref": ["Strategy", "Compensation battery reference (mV)"],
  "set expatk": ["Strategy", "Attack once MIDDLE has it (0 dashes, 1 STEER)"],
  "set steeroff": ["Strategy", "STEER: the MID side's wheel slower by"],
  "set stallback": ["Strategy", "Stall back-off (0 off, 1 on)"],
  "set sure": ["Strategy", "Dashes: attack once MIDDLE is nearer than (mm, 70)"],
  "set closeatk": ["Strategy", "Super close attack: a front sensor nearer than (mm, 50; 0 off)"],
  "set sharpprio": ["Strategy", "Sharp first: a sharp sensor overrides the rest (0 off, 1 on)"],
  "set tofoff": ["ToF", "Distance sensors switched off (bit i = CN1..CN8)"],
  "set lineoff": ["Line sensors", "Line sensors switched off (bit 0 left, bit 1 right)"],
  "set screen": ["Robot", "OLED brightness (0 medium, 1 high, 2 low)"],
  "strat sure": ["Strategy", "Dashes: attack once MIDDLE is nearer than (mm, 70)"],
  "strat close": ["Strategy", "Super close attack: a front sensor nearer than (mm, 50; 0 off)"],
  "strat mode": ["Strategy", "Case 0 search (3 blitz, 4 200/170, 5 170/170, 6 170/200, 7 200/200)"],
  "strat strong": ["Strategy", "Push first / strong attack (0 off, 1 on)"],
  "strat first": ["Strategy", "First move set (0 classic, 1 dash, 2 front back, 3 fb sharp)"],
  "strat atkmode": ["Strategy", "Attack once MIDDLE has it (0 dashes, 1 steer)"],
  "strat steer": ["Strategy", "Steer: the MID side's wheel slower by"],
  "set startmode": ["Strategy", "Start (0 button, 1 IR 5 s, 2 IR now)"],
  "strat delay": ["Strategy", "Start delay (ms)"],
  "strat irdelay": ["Strategy", "IR start: 5 s countdown (0 off, 1 on)"],
  "set scale": ["Strategy", "Speed scale (%)"], "speed": ["Strategy", "Speed scale (%)"],
  "set extra": ["Strategy", "Extra speed (±)"], "strat extra": ["Strategy", "Extra speed (±)"],
  "set casems": ["Strategy", "Case time (± ms)"], "strat ms": ["Strategy", "Case time (± ms)"],
  "set atkdelay": ["Strategy", "Attack delay (ms)"], "strat atkdelay": ["Strategy", "Attack delay (ms)"],
  "blitz gapmin": ["Search blitz", "Gap min (ms)"], "blitz gapmax": ["Search blitz", "Gap max (ms, 0 = blitz off)"],
  "blitz speed": ["Search blitz", "Dash speed"], "blitz dur": ["Search blitz", "Dash length (ms)"],
  "set maxpwm": ["Driving", "Max PWM"], "motor max": ["Driving", "Max PWM"],
  "set invl": ["Driving", "Reverse left motor (0/1)"], "motor invl": ["Driving", "Reverse left motor (0/1)"],
  "set invr": ["Driving", "Reverse right motor (0/1)"], "motor invr": ["Driving", "Reverse right motor (0/1)"],
  "motor mode": ["Driving", "Drive mode (0/1)"],
  "set motl": ["Driving", "Left motor (%)"], "motor pctl": ["Driving", "Left motor (%)"],
  "set motr": ["Driving", "Right motor (%)"], "motor pctr": ["Driving", "Right motor (%)"],
  "set servo": ["Servo / flag", "Positions left / middle / right (µs)"],
  "servo set center": ["Servo / flag", "Centre position (µs)"], "servo set left": ["Servo / flag", "Left position (µs)"],
  "servo set right": ["Servo / flag", "Right position (µs)"],
  "servo hold": ["Servo / flag", "Hold after a move (ms, 0 = always)"],
  "set flagside": ["Servo / flag", "Flag after the start (0 left, 1 right, 2 off)"],
  "line 0 thr": ["Line sensors", "Left threshold (0 = auto)"], "line 1 thr": ["Line sensors", "Right threshold (0 = auto)"],
  "line 0 cal": ["Line sensors", "Left white / black (mV)"], "line 1 cal": ["Line sensors", "Right white / black (mV)"],
  "set imu": ["IMU", "Tilt back-off (0 off, 1 on)"], "imuleft": ["IMU", "Learned left side (x y z)"],
  "tb": ["ToF", "Timing budget (ms)"], "intr": ["ToF", "Interrupt mode (0/1)"],
  "set lowbatt": ["Robot", "Low battery warning (mV)"], "set radio": ["Robot", "Bluetooth (0 off, 1 on)"],
};
// Carried in the configs but not shown: the search speed (espdev: retired 2026-12-07, its
// `set srch` ignored; shutDown: unused), removed from the apps (user 2026-12-04 / 12-07).
export const CONFIG_HIDDEN = new Set(["set srch", "strat search"]);
export const CONFIG_GROUPS = ["Strategy", "Search blitz", "Driving", "Servo / flag", "Line sensors", "IMU", "ToF", "Robot", "Other"];
export function cfgLabel(key) {
  if (CONFIG_LABELS[key]) return CONFIG_LABELS[key];
  const m = /^xtalk (\d+) set$/.exec(key);
  return m ? ["ToF", `S${m[1]} crosstalk (kcps, 0 = off)`] : ["Other", key];
}

/** The live frame of a `snap` reply. */
export function newSnap() { return { T: {}, ED: {} }; }
export function snapLine(sn, s) {
  const p = s.trim().split(/\s+/);
  const ints = (from, n) => p.slice(from, from + n).map(Number);
  switch (p[0]) {
    case "T": sn.T[+p[1]] = ints(2, 11); break;
    case "L": sn.L = ints(1, 4); break;
    case "DIP": sn.DIP = ints(1, 4); break;
    case "ED": sn.ED[+p[1]] = ints(2, 2); break;
    case "EL": sn.EL = ints(1, 4); break;
    case "EB": sn.EB = ints(1, 4); break;
    case "EI": sn.EI = ints(1, 12); break;
    case "ET": return ints(1, 9);
  }
  return null;
}

export const tofFromSnap = (t) => t && t.length >= 11 ? { online: !!t[0], status: t[1], dist: t[2], sigma: t[3],
  signal: t[4], ambient: t[5], sigsp: t[6], ambsp: t[7], spad: t[8], detect: !!t[9], distOk: !!t[10] } : null;

export function tofFromLive(f, i) {
  const r = f.tof?.[i];
  if (!r) return null;
  return { online: r.present && !!((f.present >> i) & 1), status: r.status, dist: r.dist, sigma: r.sigma, signal: r.signal,
    ambient: r.ambient, sigsp: r.sigsp, ambsp: r.ambsp, spad: r.spad, detect: !!((f.detect >> i) & 1), distOk: !!((f.distok >> i) & 1) };
}

export const mcps = (k) => (k / 1000).toFixed(3);

/** The app's copy of tofgate_detected(): which rule most likely set DETECT (as _why_detect). */
export function whyDetect(d, slot, t) {
  if (!d) return "no settings read yet";
  const g = (n) => gateOf(d, slot, n) || 0;
  const st = t.status, why = [];
  if (st < 16 && (g("detmask") >> st) & 1) why.push(`status ${st} is ticked in 'statuses that detect'`);
  if (g("sigmahigh") && t.sigma > g("sigmahigh")) why.push(`sigma above 'sigma >' ${g("sigmahigh")} mm`);
  if (g("spadlow") && t.spad > 0 && t.spad < g("spadlow")) why.push(`spad below 'spad <' ${g("spadlow")}`);
  if (g("ambsp") && t.ambsp > g("ambsp")) why.push(`amb/sp above 'amb/sp >' ${mcps(g("ambsp"))} (crosstalk rule)`);
  const lo = Math.min(g("rejlo"), g("rejhi")), hi = Math.max(g("rejlo"), g("rejhi"));
  if (hi && t.signal >= lo && t.signal <= hi) {
    if (why.length) return why.join("; ");
    return `signal ${mcps(t.signal)} is inside the reject band ${mcps(lo)}-${mcps(hi)} and nothing that outranks it tripped, so it should NOT detect - the robot's gates may differ (Reload)`;
  }
  if (g("sighigh") && t.signal > g("sighigh")) why.push(`signal above 'sig > (any)' ${mcps(g("sighigh"))}`);
  if (g("siglow") && t.signal < g("siglow")) why.push(`signal below 'sig <' ${mcps(g("siglow"))} (crosstalk rule)`);
  const ok = !((g("valid") && !(st < 16 && (g("okmask") >> st) & 1)) || (g("dist") && t.dist > g("dist")) ||
    (g("distmin") && t.dist < g("distmin")) || (g("sigma") && t.sigma > g("sigma")) || (g("sig") && t.signal < g("sig")) ||
    (g("amb") && t.ambient > g("amb")) || (g("sigsp") && t.sigsp < g("sigsp")) || (g("spad") && t.spad < g("spad")));
  if (ok) why.push("passed every presence gate (looks like a real target)");
  return why.length ? why.join("; ") : "no rule here explains it - the robot's gates may differ (Reload)";
}

/** "Robot did ..." text of a CT report: <case> <edges> <ms> <n> + n x (left right t). */
export function caseReport(v, robot, sent) {
  const [cs, edges, ms, n] = v;
  const what = edges ? `the edge escape (${{ 1: "left edge", 2: "right edge" }[edges] || "both edges"})` : `case ${cs} (${caseNames(cs)})`;
  const out = [`Robot did ${what} for ${ms} ms.`, "Motors, left / right " + (robot === "minisumo" ?
    "PWM (after extra speed + speed scale):" : "(as asked, before the soft-start ramp and max PWM):")];
  for (let k = 0; k < n; k++) {
    const o = 4 + 3 * k;
    if (o + 2 >= v.length) break;
    out.push(`${String(v[o + 2]).padStart(5)} ms  ${String(v[o]).padStart(5)} / ${v[o + 1]}`);
  }
  if (n >= CT_REC) out.push(`   ... (only the first ${CT_REC} changes)`);
  out.push(`${String(ms).padStart(5)} ms  stop`);
  if (cs !== sent && !edges) out.push(`NOTE: the app made this case ${sent} - its sensor map differs from the robot's.`);
  return out.join("\n");
}

export const OFFLINE_CMDS = /^(tof|tofall|motor|strat|speed|blitz|tb|intr|set|save|load|defaults)( |$)|^line [01] thr |^servo hold |^xtalk \d+ (set|off|clear)\b/;
export const CONFIG_REPLY = /^((ok|err|saved)\b|\?|stop first)/;
export const CONFIG_FORMAT = "RobotConfig config 1";

/** A config file's data (config_file_data). */
export function configData(robot, d) {
  const now = new Date(), z = (n) => String(n).padStart(2, "0");
  return { format: CONFIG_FORMAT, robot, saved: `${now.getFullYear()}-${z(now.getMonth() + 1)}-${z(now.getDate())} ${z(now.getHours())}:${z(now.getMinutes())}:${z(now.getSeconds())}`,
    firmware: d.EID || "", slot: d.SL ?? null, commands: configCommands(robot, d), dump: d };
}
