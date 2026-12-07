// IMU noise (espdev over USB - the capture is too big for BLE), as RobotConfig's IMU
// noise tab (imu_noise.py): `imucap <ms> <l> <r> <hz>` records every raw gyro + accel
// sample while the motors ramp, then sends ICAP / ICS / ICT / ICAPEND. Captures are
// saved in the PC's CSV format ("# espdev imucap 1").
import { hex, downloadText } from "./util.js";

const GYRO_DPS_LSB = 0.07, CLIP_RAW = 32700;
export const AXES = ["gx", "gy", "gz", "ax", "ay", "az"];

export class Capture {
  constructor() {
    Object.assign(this, { odr: 0, rate: 0, ms: 0, left: 0, right: 0, gzero: [0, 0, 0], accLsb: 0.061, stopped: false,
      saved: "", note: "", s: AXES.map(() => []), pwmL: [], pwmR: [], batt: [], cache: {} });
  }
  get n() { return this.s[0].length; }
  scale(i) { return i < 3 ? GYRO_DPS_LSB : this.accLsb; }
  mode() {
    const { left: l, right: r } = this;
    return !l && !r ? "motors off" : l === r ? `forward ramp to ${l}` : l === -r ? `spin ramp to ${Math.abs(l)}` : `ramp to ${l} / ${r}`;
  }
  ticks(t) {
    const n = this.n;
    this.pwmL = new Array(n).fill(0); this.pwmR = new Array(n).fill(0); this.batt = new Array(n).fill(0);
    t.forEach((k, j) => { const s1 = j + 1 < t.length ? t[j + 1][0] : n;
      for (let i = Math.max(0, k[0]); i < Math.min(n, s1); i++) { this.pwmL[i] = k[1]; this.pwmR[i] = k[2]; this.batt[i] = k[3]; } });
  }
  csv() {
    const tag = !this.left && !this.right ? "off" : this.left === this.right ? `fwd${this.left}` :
      this.left === -this.right ? `spin${Math.abs(this.left)}` : `lr${this.left}_${this.right}`;
    const lines = ["# espdev imucap 1", `# odr_hz ${this.odr}`, `# rate_hz ${this.rate.toFixed(4)}`, `# ms ${this.ms}`,
      `# motors ${this.left} ${this.right}`, `# stopped ${this.stopped ? 1 : 0}`, `# gyro_zero ${this.gzero.map((v) => v.toFixed(3)).join(" ")}`,
      `# accel_mg_lsb ${this.accLsb.toFixed(3)}`, `# saved ${this.saved}`, `# note ${this.note}`,
      `# units: raw LSB; gyro ${GYRO_DPS_LSB.toFixed(3)} dps/LSB, accel ${this.accLsb.toFixed(3)} mg/LSB; sensor axes (the chip is upside down: robot left = +x, front = +y, up = -z); pwm on the pins`,
      "i,gx,gy,gz,ax,ay,az,pwm_l,pwm_r,batt_mv"];
    for (let i = 0; i < this.n; i++) lines.push([i, ...this.s.map((a) => a[i]), this.pwmL[i] | 0, this.pwmR[i] | 0, this.batt[i] | 0].join(","));
    const z = (n) => String(n).padStart(2, "0"), d = new Date();
    return [`imucap_${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}_${tag}.csv`, lines.join("\n") + "\n"];
  }
  static parse(text) {
    const c = new Capture();
    for (const ln of text.split(/\r?\n/)) {
      if (ln.startsWith("#")) {
        const [k, ...rest] = ln.slice(1).trim().split(" "); const v = rest.join(" ");
        if (k === "odr_hz") c.odr = +v; else if (k === "rate_hz") c.rate = +v; else if (k === "ms") c.ms = +v;
        else if (k === "motors") [c.left, c.right] = v.split(" ").map(Number); else if (k === "stopped") c.stopped = v.trim() === "1";
        else if (k === "gyro_zero") c.gzero = v.split(" ").map(Number); else if (k === "accel_mg_lsb") c.accLsb = +v;
        else if (k === "saved") c.saved = v.trim(); else if (k === "note") c.note = v.trim();
      } else if (ln && !ln.startsWith("i,")) {
        const v = ln.split(",").map(Number);
        for (let k = 0; k < 6; k++) c.s[k].push(v[1 + k]);
        c.pwmL.push(v[7]); c.pwmR.push(v[8]); c.batt.push(v[9]);
      }
    }
    if (!c.rate) c.rate = c.odr || 1;
    return c;
  }
  /** Power per bin, frames x bins per axis (Hann, hop nfft/4), in units^2 of a sine's amplitude. */
  powers(nfft) {
    if (this.cache[nfft]) return this.cache[nfft];
    const hop = Math.max(1, nfft >> 2), win = Float64Array.from({ length: nfft }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / nfft));
    const norm = 2 / win.reduce((a, b) => a + b, 0), half = nfft / 2 + 1, starts = [];
    for (let s0 = 0; s0 + nfft <= this.n; s0 += hop) starts.push(s0);
    const P = this.s.map((a, k) => {
      const sc = (this.scale(k) * norm) ** 2;
      return starts.map((s0) => {
        let m = 0;
        for (let i = 0; i < nfft; i++) m += a[s0 + i];
        m /= nfft;
        const re = Float64Array.from({ length: nfft }, (_, i) => (a[s0 + i] - m) * win[i]), im = new Float64Array(nfft);
        fft(re, im);
        return Float64Array.from({ length: half }, (_, b) => (re[b] * re[b] + im[b] * im[b]) * sc);
      });
    });
    return (this.cache[nfft] = P);
  }
  spectra(axes, nfft) {
    const P = this.powers(nfft), frames = P[0].length, half = nfft / 2 + 1;
    return [...Array(frames)].map((_, f) => Float64Array.from({ length: half }, (_, b) => Math.sqrt(axes.reduce((s, a) => s + P[a][f][b], 0))));
  }
  avg(axes, nfft) {
    const fr = this.spectra(axes, nfft);
    if (!fr.length) return new Float64Array(0);
    return Float64Array.from({ length: fr[0].length }, (_, b) => Math.sqrt(fr.reduce((s, f) => s + f[b] * f[b], 0) / fr.length));
  }
  stats() {
    return this.s.map((a, k) => {
      const n = a.length; if (!n) return [0, 0, 0, 0];
      let sum = 0, mn = Infinity, mx = -Infinity, clip = 0;
      for (const v of a) { sum += v; if (v < mn) mn = v; if (v > mx) mx = v; if (Math.abs(v) >= CLIP_RAW) clip++; }
      const m = sum / n; let sq = 0;
      for (const v of a) sq += (v - m) ** 2;
      const z = k < 3 ? this.gzero[k] : 0, sc = this.scale(k);
      return [(m - z) * sc, Math.sqrt(sq / n) * sc, (mx - mn) * sc, clip];
    });
  }
}

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/** The biggest local maxima well above the noise floor: [[Hz, amplitude]]. */
export function peaks(amp, df, count = 3) {
  if (amp.length < 5) return [];
  const lo = Math.max(1, Math.floor(3 / df) + 1), rest = [...amp.slice(lo)].sort((a, b) => a - b);
  const floor = rest[rest.length >> 1] || 1e-9, out = [];
  const cand = [];
  for (let k = lo; k < amp.length - 1; k++) if (amp[k] >= amp[k - 1] && amp[k] > amp[k + 1] && amp[k] > 3 * floor) cand.push(k);
  cand.sort((a, b) => amp[b] - amp[a]);
  for (const k of cand) { if (out.every((j) => Math.abs(k - j) > 3)) out.push(k); if (out.length >= count) break; }
  return out.map((k) => { const [y0, y1, y2] = [amp[k - 1], amp[k], amp[k + 1]], d = y0 - 2 * y1 + y2;
    return [(k + (d ? 0.5 * (y0 - y2) / d : 0)) * df, y1]; });
}

/** The capture being received, fed by Model.onLine. */
export class NoiseSession {
  constructor(model) { this.model = model; this.busy = false; this.status = null; this.capture = null; this.rx = null; }
  start(ms, l, r, hz) {
    const m = this.model;
    if (this.busy) return;
    if (m.transport !== "USB" || m.robot !== "espdev") { this.status = ["Connect espdev over USB first (the capture is too big for BLE).", true]; return m.changed(); }
    this.busy = true; this.rx = null;
    this.status = [`Capturing ${ms / 1000} s at ${hz} Hz, ${!l && !r ? "motors off" : `motors ramping to ${l} / ${r}`}…`, false];
    m.send(`imucap ${ms} ${l} ${r} ${hz}`);
  }
  stop() { if (this.busy) this.model.send("stop"); }
  linkLost() { if (this.busy) this.finish(null, "The link dropped during the capture."); }
  onLine(s, tag) {
    if (!this.busy) return tag === "ICS" || tag === "ICT";
    if (s.startsWith("err imucap")) { this.finish(null, "The robot said: " + s.split(":").slice(1).join(":").trim()); return false; }
    if (s.startsWith("ok imucap")) return false;
    const p = s.split(" ");
    if (tag === "ICAP") {
      const c = new Capture(), ver = +p[1];
      c.odr = +p[2]; c.rate = +p[3] / 1000; c.ms = +p[6]; c.gzero = [7, 8, 9].map((k) => +p[k] / (ver >= 2 ? 1000 : 1));
      c.stopped = p[10] === "1"; c.left = +p[11]; c.right = +p[12]; if (ver >= 2) c.accLsb = +p[13] / 1000;
      this.rx = { c, n: +p[4], nt: +p[5], ticks: [], sum: 0, bad: null };
      this.status = [`Receiving ${this.rx.n} samples…`, false];
      this.model.changed();
      return false;
    }
    const rx = this.rx;
    if (!rx) return false;
    if (tag === "ICS") {
      const i0 = +p[1], raw = hex(p[2] || "");
      if (i0 !== rx.c.n) rx.bad = rx.bad || `samples missing at ${rx.c.n}`;
      if (!raw) { rx.bad = rx.bad || "a broken data line"; return true; }
      const dv = new DataView(raw.buffer);
      for (let k = 0; k + 1 < raw.length; k += 2) { const v = dv.getInt16(k, true); rx.c.s[(k >> 1) % 6].push(v); rx.sum = (rx.sum + (v & 0xffff)) >>> 0; }
      return true;
    }
    if (tag === "ICT") {
      const v = p.slice(1).map(Number);
      if (v[0] !== rx.ticks.length) rx.bad = rx.bad || "ticks missing";
      for (let j = 0; j < (v.length - 1) >> 2; j++) rx.ticks.push(v.slice(1 + 4 * j, 5 + 4 * j));
      return true;
    }
    if (tag === "ICAPEND") {
      const [n, nt, sm] = p.slice(1).map(Number);
      let err = rx.bad;
      if (!err && (n !== rx.c.n || nt !== rx.ticks.length)) err = `got ${rx.c.n} samples / ${rx.ticks.length} ticks of ${n} / ${nt}`;
      if (!err && sm !== rx.sum) err = "checksum wrong";
      if (err) this.finish(null, `Capture damaged on the way (${err}) - take it again.`);
      else if (rx.c.n < 64) this.finish(null, "Capture empty.");
      else { rx.c.ticks(rx.ticks); this.finish(rx.c, null); }
    }
    return false;
  }
  finish(c, err) {
    this.busy = false; this.rx = null;
    if (err) { this.status = [err, true]; this.model.addLog("IMU noise: " + err); return this.model.changed(); }
    c.saved = new Date().toISOString().replace("T", " ").slice(0, 19);
    const [name, text] = c.csv();
    downloadText(name, text, "text/csv");
    this.status = [`Got ${c.n} samples at ${c.rate.toFixed(1)} Hz${c.stopped ? " - stopped early" : ""}, saved as ${name}`, false];
    this.capture = c;
    this.model.changed();
  }
}
