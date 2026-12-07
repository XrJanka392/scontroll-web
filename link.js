// The two ways to the robot, as the Android app's BleController / UsbController:
//  BleLink    - Web Bluetooth (Chrome on Android / PC, Bluefy on iPhone): the console
//               characteristic (the USB text protocol over BLE), LIVE / SYS frames, the
//               OLED mirror, the command opcodes, the firmware upload (ble_ota.c).
//  SerialLink - Web Serial (Chrome on PC / Android, not iPhone): either robot on USB.

const SVC = "12345678-1234-5678-1234-56789abcdef0";
const U = (n) => `12345678-1234-5678-1234-56789abcdef${n}`;
const CMD = U(1), BUILD = U(3), SCREEN = U(4), LIVE = U(7), CONSOLE = U(8), OTA = U(9);
const OP = { FORMAT_SD: 2, DRIVE: 3, LINE_WHITE: 4, LINE_BLACK: 5, RATE: 6, FIGHT_STOP: 7, FIGHT_START: 8 };
const OTA_BEGIN = 1, OTA_DATA = 2, OTA_ABORT = 4, N_ASK = 0x10, N_GO = 0x11, N_ACK = 0x12, N_OK = 0x13, N_FAIL = 0x20;
export const OTA_FAIL_TEXT = ["", "a fight is armed / READY / on (or a case test)", "declined on the robot (hold MID)",
  "no answer on the robot in 30 s", "no spare app slot (flash it over USB once)", "wrong image size",
  "the robot is out of memory", "data out of order (a lost chunk)", "the robot's buffer overflowed",
  "flash write error on the robot", "not espdev firmware", "the image failed its check (SHA-256)",
  "the robot got no data for 10 s", "BLE disconnected", "cancelled", "an upload is already on"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const le32 = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];

export const hasBluetooth = () => !!navigator.bluetooth;
export const hasSerial = () => !!navigator.serial;

export class BleLink {
  constructor(model) {
    this.model = model;
    this.transport = "BLE";
    this.q = Promise.resolve();
    this.ch = {};
    this.wanted = false;
    this.rx = "";
    this.screen = new Uint8Array(1024);
    this.driveLR = [0, 0];
    this.driveQueued = false;
    this.ota = null;
    this.chunk = 180;           // console / OTA write size (iPhone: ATT MTU 185)
  }

  /** One GATT operation at a time (browsers refuse overlapping ones). */
  op(fn) {
    const p = this.q.then(fn);
    this.q = p.catch(() => {});
    return p;
  }

  async connect() {
    this.device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SVC] }, { namePrefix: "espdev" }], optionalServices: [SVC] });
    this.wanted = true;
    this.device.addEventListener("gattserverdisconnected", () => this.onDrop());
    this.model.setState("CONNECTING");
    await this.session();
  }

  async session() {
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(SVC);
    const get = async (u) => { try { return await svc.getCharacteristic(u); } catch (e) { return null; } };
    for (const [k, u] of Object.entries({ cmd: CMD, build: BUILD, screen: SCREEN, live: LIVE, console: CONSOLE, ota: OTA }))
      this.ch[k] = await get(u);
    this.model.onConnected("BLE");
    const sub = async (c, fn) => {
      if (!c) return;
      c.addEventListener("characteristicvaluechanged", (e) => fn(new Uint8Array(e.target.value.buffer.slice(
        e.target.value.byteOffset, e.target.value.byteOffset + e.target.value.byteLength))));
      await this.op(() => c.startNotifications());
    };
    await sub(this.ch.live, (b) => this.model.onFrame(b));
    await sub(this.ch.screen, (b) => this.onScreen(b));
    await sub(this.ch.console, (b) => this.onConsole(b));
    await sub(this.ch.ota, (b) => b.length >= 5 && this.otaEvent(b[0], b[1] | b[2] << 8 | b[3] << 16 | b[4] << 24));
    if (this.ch.build) {
      try { const v = await this.op(() => this.ch.build.readValue()); this.model.onBuild(new TextDecoder().decode(v).trim()); } catch (e) {}
    }
    if (!this.ch.live) this.model.firmwareTooOld = true;
    this.setTelemetryRate(this.model.rateHz);
    this.model.onConsole(!!this.ch.console, "espdev");
  }

  async onDrop() {
    this.driveStop();
    if (this.ota) this.otaFail("BLE disconnected");
    if (!this.wanted) return;
    this.model.onLinkLost("BLE link lost - reconnecting…");
    for (let k = 0; this.wanted && k < 60; k++) {          // (as RobotConfig: keep trying)
      await sleep(k ? 1000 : 300);
      try { await this.session(); return; } catch (e) { /* not back yet */ }
    }
    if (this.wanted) { this.wanted = false; this.model.onDisconnected(true); }
  }

  onConsole(b) {
    for (const x of b) {
      const c = String.fromCharCode(x);
      if (c === "\n" || c === "\r") { if (this.rx) { this.model.onLine(this.rx); this.rx = ""; } }
      else if (this.rx.length < 4096) this.rx += c;
    }
  }

  onScreen(v) {   // [frame id][offset hi][offset lo][data]
    if (v.length < 4) return;
    const off = v[1] << 8 | v[2], n = v.length - 3;
    if (off + n > 1024) return;
    this.screen.set(v.subarray(3), off);
    if (off + n >= 1024) this.model.onScreen(this.screen.slice());
  }

  write(c, bytes, response) {
    if (!c) return Promise.resolve();
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return this.op(() => response ? (c.writeValueWithResponse ? c.writeValueWithResponse(data) : c.writeValue(data))
      : (c.writeValueWithoutResponse ? c.writeValueWithoutResponse(data) : c.writeValue(data)));
  }

  send(cmd) {
    if (!this.device?.gatt?.connected) return false;
    if (!this.ch.console) {                // older firmware: the few opcodes there are
      const op = { "line white": OP.LINE_WHITE, "line black": OP.LINE_BLACK, "stop": OP.FIGHT_STOP, "sdformat": OP.FORMAT_SD }[cmd];
      if (op === undefined) return false;
      this.write(this.ch.cmd, [op], false);
      return true;
    }
    const data = new TextEncoder().encode(cmd + "\n");
    for (let i = 0; i < data.length; i += this.chunk) this.write(this.ch.console, data.subarray(i, i + this.chunk), true).catch(() => {});
    return true;
  }

  fightStart(turn) { this.write(this.ch.cmd, [OP.FIGHT_START, turn], true).catch(() => {}); }
  fightStop() { if (this.ch.cmd) this.ch.cmd.writeValue(new Uint8Array([OP.FIGHT_STOP])).catch(() => this.write(this.ch.cmd, [OP.FIGHT_STOP], true)); }
  formatSd() { this.write(this.ch.cmd, [OP.FORMAT_SD], true).catch(() => {}); }
  setTelemetryRate(hz) { this.write(this.ch.cmd, [OP.RATE, Math.max(5, Math.min(50, hz))], true).catch(() => {}); }
  screenMirror() {}

  // Drive: re-sent every 100 ms while non-zero (the robot stops 250 ms after the last);
  // one drive write waits in the queue at most, and it takes the newest speeds.
  drive(l, r) {
    const was = this.driveLR[0] || this.driveLR[1];
    this.driveLR = [Math.max(-255, Math.min(255, l | 0)), Math.max(-255, Math.min(255, r | 0))];
    this.queueDrive();
    if ((l || r) && !was) { clearInterval(this.driveTimer); this.driveTimer = setInterval(() => this.queueDrive(), 100); }
    if (!l && !r) { clearInterval(this.driveTimer); this.driveTimer = null; }
  }
  queueDrive() {
    if (!this.ch.cmd || this.driveQueued) return;
    this.driveQueued = true;
    this.op(() => {
      this.driveQueued = false;
      const [l, r] = this.driveLR;
      const b = new Uint8Array([OP.DRIVE, l & 255, (l >> 8) & 255, r & 255, (r >> 8) & 255]);
      return this.ch.cmd.writeValueWithoutResponse ? this.ch.cmd.writeValueWithoutResponse(b) : this.ch.cmd.writeValue(b);
    }).catch(() => {});
  }
  driveStop() { clearInterval(this.driveTimer); this.driveTimer = null; this.driveLR = [0, 0]; }
  stopMotors() { this.drive(0, 0); }

  // Firmware upload: BEGIN [size]; the robot asks on its OLED (MID = yes) -> ASK, GO [window];
  // DATA [offset][bytes] within the window past the last ACK; OK = verified, it restarts.
  upload(image) {
    if (!this.ch.ota || this.ota) return false;
    this.ota = { data: image, win: -1, sent: 0, acked: 0, last: Date.now(), start: Date.now(), size: image.length };
    this.write(this.ch.cmd, [OP.RATE, 5], true).catch(() => {});
    this.write(this.ch.ota, [OTA_BEGIN, ...le32(image.length)], true).catch((e) => this.otaFail("BLE: " + e.message));
    this.model.onOta("begin", 0, image.length, "");
    this.otaTimer = setInterval(() => this.otaTick(), 1000);
    return true;
  }
  cancelUpload() {
    if (!this.ota) return;
    this.write(this.ch.ota, [OTA_ABORT], false).catch(() => {});
    this.otaFail("cancelled");
  }
  async otaTick() {
    const o = this.ota;
    if (!o) return;
    const now = Date.now();
    if (o.win < 0 && now - o.start > 40000) return this.otaFail("no answer from the robot");
    if (o.win >= 0 && now - o.last > 15000) return this.otaFail("the robot stopped answering");
    if (now - o.last > 1000) {              // (a lost notify)
      try {
        const v = new Uint8Array((await this.op(() => this.ch.ota.readValue())).buffer);
        if (v.length >= 5) this.otaEvent(v[0], v[1] | v[2] << 8 | v[3] << 16 | v[4] << 24);
      } catch (e) {}
    }
  }
  otaEvent(code, v) {
    const o = this.ota;
    if (!o) return;
    o.last = Date.now();
    if (code === N_ASK) this.model.onOta("ask", 0, o.size, "");
    else if (code === N_GO) { o.win = v; this.model.onOta("go", 0, o.size, ""); this.otaFill(); }
    else if (code === N_ACK && v > o.acked) { o.acked = v; this.model.onOta("progress", v, o.size, ""); this.otaFill(); }
    else if (code === N_OK) { this.ota = null; clearInterval(this.otaTimer); this.model.onOta("ok", o.size, o.size, ""); }
    else if (code === N_FAIL) this.otaFail(OTA_FAIL_TEXT[v] || `error ${v}`);
  }
  otaFill() {
    const o = this.ota;
    if (!o || o.win < 0) return;
    const chunk = this.chunk - 5;
    while (o.sent < o.size && o.sent - o.acked + chunk <= o.win) {
      const n = Math.min(chunk, o.size - o.sent), off = o.sent;
      const b = new Uint8Array(5 + n);
      b.set([OTA_DATA, ...le32(off)]);
      b.set(o.data.subarray(off, off + n), 5);
      this.write(this.ch.ota, b, false).catch((e) => {
        if (this.chunk > 20) { this.chunk = 20; this.model.addLog("upload: smaller chunks (" + e.message + ")"); }
        this.otaFail("BLE write failed: " + e.message);
      });
      o.sent += n;
    }
  }
  otaFail(text) {
    const size = this.ota?.size || 0;
    this.ota = null;
    clearInterval(this.otaTimer);
    this.setTelemetryRate(this.model.rateHz);
    this.model.onOta("fail", 0, size, text);
  }

  disconnect() {
    this.wanted = false;
    this.driveStop();
    try { this.device?.gatt?.disconnect(); } catch (e) {}
    this.model.onDisconnected(false);
  }
}

export class SerialLink {
  constructor(model) { this.model = model; this.transport = "USB"; this.running = false; this.screenOn = false; }

  async connect() {
    this.port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }, { usbVendorId: 0x2341 }, { usbVendorId: 0x2a03 }] });
    const info = this.port.getInfo();
    this.robot = info.usbVendorId === 0x303a ? "espdev" : "minisumo";
    this.model.setState("CONNECTING");
    await this.port.open({ baudRate: 115200 });
    // DTR on (the Leonardo only talks with it); RTS off (the ESP32-S3 resets with RTS on, DTR off).
    try { await this.port.setSignals({ dataTerminalReady: true, requestToSend: false }); } catch (e) {}
    this.writer = this.port.writable.getWriter();
    this.running = true;
    this.snapsOut = 0;
    this.paused = false;
    this.readLoop();
    this.model.onConnected("USB");
    this.model.onConsole(true, this.robot);
    let n = 0;
    this.timer = setInterval(() => {
      if (this.robot === "espdev") {
        if (n % 10 === 0) { this.send(`xt ${this.model.rateHz}`); this.send(`scr ${this.screenOn ? 1 : 0}`); }
      } else if (!this.paused && this.model.wantSnaps()) {
        if (this.snapsOut > 0 && Date.now() - this.lastSnap > 600) this.snapsOut = 0;
        while (this.snapsOut < 2) { this.send("snap"); this.snapsOut++; this.lastSnap = Date.now(); }
      }
      n++;
    }, 100);
  }

  async readLoop() {
    const dec = new TextDecoder();
    let buf = "";
    try {
      this.reader = this.port.readable.getReader();
      while (this.running) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let k;
        while ((k = buf.search(/[\r\n]/)) >= 0) {
          const s = buf.slice(0, k);
          buf = buf.slice(k + 1);
          if (s) this.model.onLine(s);
        }
        if (buf.length > 16384) buf = "";
      }
    } catch (e) {
      if (this.running) { this.close(); this.model.addLog("USB: " + (e.message || "the robot went away")); this.model.onDisconnected(false); }
    }
  }

  snapDone() { if (this.snapsOut > 0) this.snapsOut--; }

  send(cmd) {
    if (!this.running) return false;
    this.writer.write(new TextEncoder().encode(cmd + "\n")).catch(() => {});
    return true;
  }

  drive(l, r) {
    if (this.robot !== "espdev") return;
    this.driveLR = [l | 0, r | 0];
    clearInterval(this.driveTimer);
    const go = () => this.send(`drive ${this.driveLR[0]} ${this.driveLR[1]}`);
    go();
    if (l || r) this.driveTimer = setInterval(go, 100);
  }
  stopMotors() { this.drive(0, 0); }
  fightStart() { if (this.robot === "minisumo") { this.send("run"); this.paused = true; } }
  fightStop() { this.send("stop"); this.paused = false; this.snapsOut = 0; }
  formatSd() { this.send("sdformat"); }
  setTelemetryRate(hz) { if (this.robot === "espdev") this.send(`xt ${hz}`); }
  screenMirror(on) { this.screenOn = on; if (this.robot === "espdev") this.send(`scr ${on ? 1 : 0}`); }
  upload() { return false; }
  cancelUpload() {}

  async close() {
    this.running = false;
    clearInterval(this.timer);
    clearInterval(this.driveTimer);
    try { await this.reader?.cancel(); } catch (e) {}
    try { this.reader?.releaseLock(); } catch (e) {}
    try { this.writer?.releaseLock(); } catch (e) {}
    try { await this.port?.close(); } catch (e) {}
  }

  async disconnect() {
    if (this.robot === "espdev" && this.running) { this.send("xt 0"); this.send("scr 0"); this.send("drive 0 0"); await sleep(150); }
    await this.close();
    this.model.onDisconnected(false);
  }
}
