/**
 * The contract between the two halves of MQTT reading, proved across the
 * language boundary rather than by reading source as text.
 *
 * Rust emits a reading on a named Tauri event; the webview listens for that
 * name and runs each payload through the shipped `toExternalReading`. Because
 * the two halves compile separately, nothing else executes the Rust reader
 * against a real broker and feeds its *real* output into the *shipped*
 * converter — so a field renamed on either side would otherwise fail silently,
 * and a sensor that never reports looks exactly like a sensor that is not
 * configured. Here it reddens the build instead.
 *
 * What this file does NOT do: start a broker. It needs one the caller has
 * already started, named by `VITALS_MQTT_TEST_BROKER`; with nothing listening
 * it skips loudly, naming what is missing, rather than passing on a run that
 * measured nothing. The Rust half it drives is
 * `crates/vitals-mqtt/examples/probe_readings.rs`, which it builds and runs;
 * the shape that probe prints is the desktop's `SubscriptionReading`
 * (camelCase: `sensorId`, `name`, `topic`, `unit`, `value`, `atMs`), which the
 * `MqttReading` interface mirrors.
 */

import { describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

import { MQTT_ID_PREFIX, MQTT_READING_EVENT, toExternalReading } from './reads';
import type { MqttReading } from './reads';

/** The broker the caller must provide; the example is handed the same value. */
const BROKER_ENV = 'VITALS_MQTT_TEST_BROKER';

/** Matches `SENSOR_ID` in `crates/vitals-mqtt/examples/probe_readings.rs`. */
const SENSOR_ID = 'probe';

/** The JSON key the probe reads and the test publishes under. */
const READING_KEY = 'temperature';
const READING_VALUE = 21.4;

/** How long to wait for the reading the test caused. The example itself stops
 * after 6 s, so a longer wait only ever ends early, never hangs. */
const READING_WAIT_MS = 8_000;

/** How long "nothing arrived" is asserted over. */
const QUIET_WINDOW_MS = 1_200;

/** How long the publish handshake (CONNACK, then PUBACK) may take. */
const HANDSHAKE_TIMEOUT_MS = 3_000;

/** The build is bounded so a broken toolchain cannot wedge the run. */
const BUILD_TIMEOUT_MS = 300_000;

/** The build can be cold; the test's own waits are what stop it hanging. */
const TEST_TIMEOUT_MS = 300_000;

const SKIP_REASON =
  `no MQTT broker to test against: set ${BROKER_ENV} to a reachable broker ` +
  `(for example ${BROKER_ENV}=mqtt://127.0.0.1:18830) and start one yourself — ` +
  'this test never starts one.';

interface BrokerTarget {
  readonly host: string;
  readonly port: number;
}

/** The broker URL from the environment, or `undefined` when it is not set. */
function brokerUrl(): string | undefined {
  const raw = process.env[BROKER_ENV];
  if (raw === undefined || raw.trim() === '') return undefined;
  return raw.trim();
}

/** `mqtt://host:port` split into what a socket needs, or `undefined` if it is
 * not an MQTT address. */
function parseBroker(raw: string): BrokerTarget | undefined {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'mqtt:' && url.protocol !== 'mqtts:') return undefined;
    if (url.hostname === '') return undefined;
    const port = url.port !== '' ? Number(url.port) : url.protocol === 'mqtts:' ? 8883 : 1883;
    return { host: url.hostname, port };
  } catch {
    return undefined;
  }
}

/** Whether something accepts a TCP connection there, so a broker that is simply
 * absent is a skip rather than a failed assertion. */
function reachable(target: BrokerTarget, timeoutMs = 1_500): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const socket = createConnection({ host: target.host, port: target.port });
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/** The repository root, found by walking up for the workspace manifest, so this
 * works whatever directory the runner runs the file from. */
function repoRoot(): string {
  let dir = process.cwd();
  for (let depth = 0; depth < 12; depth += 1) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`the workspace root was not found above ${process.cwd()}`);
}

/** Where `cargo build --example` puts the probe. */
function exampleBinary(): string {
  const target = process.env.CARGO_TARGET_DIR ?? join(repoRoot(), 'target');
  const name = process.platform === 'win32' ? 'probe_readings.exe' : 'probe_readings';
  return join(target, 'debug', 'examples', name);
}

/** Builds the probe once per run and returns its path; two tests build one
 * binary. */
let builtExample: string | undefined;
function ensureExample(): string {
  if (builtExample !== undefined) return builtExample;
  const result = spawnSync('cargo', ['build', '-p', 'vitals-mqtt', '--example', 'probe_readings'], {
    cwd: repoRoot(),
    encoding: 'utf8',
    timeout: BUILD_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
  });
  const path = exampleBinary();
  if (result.status !== 0 || !existsSync(path)) {
    throw new Error(
      `could not build the probe example (cargo exit ${String(result.status)}):\n${result.stderr ?? ''}`,
    );
  }
  builtExample = path;
  return path;
}

/** The Rust half of the event-name contract, read as text. */
function readRustMqttSource(): string {
  const path = join(repoRoot(), 'apps', 'desktop', 'src-tauri', 'src', 'mqtt.rs');
  if (!existsSync(path)) throw new Error(`the Rust half was not found at ${path}`);
  return readFileSync(path, 'utf8');
}

interface LineStream {
  /** The next line, or `null` when none arrived within the window. */
  nextLine(timeoutMs: number): Promise<string | null>;
  close(): void;
}

/** A stream of whole lines from a child's stdout, buffered so a line that
 * arrives while nobody is waiting is not lost. */
function lineStream(input: NodeJS.ReadableStream): LineStream {
  const buffered: string[] = [];
  const waiters: Array<(line: string | null) => void> = [];
  let closed = false;
  const reader = createInterface({ input });
  reader.on('line', (line: string) => {
    const waiter = waiters.shift();
    if (waiter === undefined) buffered.push(line);
    else waiter(line);
  });
  reader.on('close', () => {
    closed = true;
    for (const waiter of waiters.splice(0)) waiter(null);
  });
  return {
    nextLine(timeoutMs: number): Promise<string | null> {
      const ready = buffered.shift();
      if (ready !== undefined) return Promise.resolve(ready);
      if (closed) return Promise.resolve(null);
      return new Promise<string | null>((resolve) => {
        const waiter = (line: string | null): void => {
          clearTimeout(timer);
          resolve(line);
        };
        const timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index !== -1) waiters.splice(index, 1);
          resolve(null);
        }, timeoutMs);
        waiters.push(waiter);
      });
    },
    close(): void {
      reader.close();
    },
  };
}

// ── A minimal MQTT 3.1.1 publisher ─────────────────────────────────────
//
// The test needs to publish one message and the repository has no JavaScript
// MQTT client to import, so the CONNECT and PUBLISH packets are built by hand
// rather than pulling in a dependency the app itself would never use. Only the
// packets the handshake needs are read back.
//
// The publish is QoS 1 and the test waits for the broker's PUBACK before
// closing. A QoS 0 publish followed by an immediate close is a race — the
// broker can drop the message, and the test then flakes for a reason that has
// nothing to do with the contract it exists to check. The PUBACK is the broker
// saying it has the message, so by the time the socket closes the retained
// value the probe will subscribe to is definitely there.

/** A UTF-8 string with the two-byte big-endian length prefix MQTT requires. */
function mqttString(text: string): Buffer {
  const body = Buffer.from(text, 'utf8');
  const length = Buffer.allocUnsafe(2);
  length.writeUInt16BE(body.length, 0);
  return Buffer.concat([length, body]);
}

/** MQTT's variable-length remaining-length field, seven bits per byte. */
function mqttRemainingLength(length: number): Buffer {
  const bytes: number[] = [];
  let rest = length;
  do {
    let byte = rest % 128;
    rest = Math.floor(rest / 128);
    if (rest > 0) byte |= 0x80;
    bytes.push(byte);
  } while (rest > 0);
  return Buffer.from(bytes);
}

function mqttPacket(header: number, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([header]), mqttRemainingLength(body.length), body]);
}

/** A MQTT 3.1.1 CONNECT with a clean session and no credentials. */
function mqttConnect(clientId: string): Buffer {
  const variableHeader = Buffer.concat([
    mqttString('MQTT'), // protocol name
    Buffer.from([0x04]), // protocol level 4 = 3.1.1
    Buffer.from([0x02]), // connect flags: clean session
    Buffer.from([0x00, 0x3c]), // keep-alive: 60 s
  ]);
  return mqttPacket(0x10, Buffer.concat([variableHeader, mqttString(clientId)]));
}

/** A PUBLISH that carries a packet id and asks for acknowledgement, optionally
 * retained so a reader that subscribes later still receives it. */
function mqttPublish(topic: string, payload: string, retain: boolean, packetId: number): Buffer {
  const header = 0x30 | 0x02 | (retain ? 0x01 : 0x00); // PUBLISH, QoS 1
  const body = Buffer.concat([
    mqttString(topic),
    Buffer.from([(packetId >> 8) & 0xff, packetId & 0xff]),
    Buffer.from(payload, 'utf8'),
  ]);
  return mqttPacket(header, body);
}

interface MqttPacket {
  readonly header: number;
  /** Whatever followed this packet, so a chunk holding more than one is not
   * dropped. */
  readonly rest: Buffer;
}

/** One whole MQTT packet from the front of `buffer`, or `null` until all of it
 * has arrived. */
function takePacket(buffer: Buffer): MqttPacket | null {
  if (buffer.length < 2) return null;
  const header = buffer[0] ?? 0;
  let multiplier = 1;
  let length = 0;
  let index = 1;
  for (;;) {
    const byte = buffer[index];
    if (byte === undefined) return null; // the length field is incomplete
    index += 1;
    length += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) break;
    multiplier *= 128;
    if (multiplier > 128 * 128 * 128) throw new Error('malformed MQTT remaining length');
  }
  if (buffer.length < index + length) return null;
  return { header, rest: buffer.subarray(index + length) };
}

/** Connects, publishes one message, waits for the broker to acknowledge it, and
 * disconnects. */
async function publishOnce(
  target: BrokerTarget,
  topic: string,
  payload: string,
  retain: boolean,
): Promise<void> {
  const socket = createConnection({ host: target.host, port: target.port });
  // Explicitly `Buffer`, not the `Buffer<ArrayBuffer>` that `alloc` narrows to,
  // because it is reassigned with `Buffer.concat`.
  let buffer: Buffer = Buffer.alloc(0);
  // Packets already received, and callers waiting for the next one. Queued
  // rather than dispatched straight to a waiter, because a broker may send the
  // CONNACK and the PUBACK in one chunk.
  const received: number[] = [];
  const waiters: Array<(header: number) => void> = [];
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const packet = takePacket(buffer);
      if (packet === null) break;
      buffer = packet.rest;
      const waiter = waiters.shift();
      if (waiter === undefined) received.push(packet.header);
      else waiter(packet.header);
    }
  });
  const nextPacket = (timeoutMs: number): Promise<number> => {
    const ready = received.shift();
    if (ready !== undefined) return Promise.resolve(ready);
    return new Promise<number>((resolve, reject) => {
      const waiter = (header: number): void => {
        clearTimeout(timer);
        resolve(header);
      };
      const timer = setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index !== -1) waiters.splice(index, 1);
        reject(new Error(`the broker sent no packet within ${timeoutMs} ms`));
      }, timeoutMs);
      waiters.push(waiter);
    });
  };

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('error', reject);
    });
    const clientId = `vitals-contract-${String(process.pid)}-${Date.now().toString(36)}`;
    socket.write(mqttConnect(clientId));
    const connack = await nextPacket(HANDSHAKE_TIMEOUT_MS);
    if (connack !== 0x20) {
      throw new Error(`the broker did not answer the CONNECT (header ${connack})`);
    }
    const packetId = (process.pid % 0xffff) + 1;
    socket.write(mqttPublish(topic, payload, retain, packetId));
    const puback = await nextPacket(HANDSHAKE_TIMEOUT_MS);
    if (puback !== 0x40) {
      throw new Error(`the broker did not acknowledge the publish (header ${puback})`);
    }
  } finally {
    socket.destroy();
  }
}

describe('the MQTT reading contract, across the Rust/TypeScript boundary', () => {
  it(
    'turns a reading the real Rust reader takes from a broker into an app reading',
    async (context) => {
      const broker = brokerUrl();
      if (broker === undefined) {
        console.warn(SKIP_REASON);
        context.skip(SKIP_REASON);
        return;
      }
      const target = parseBroker(broker);
      if (target === undefined) {
        const reason = `${SKIP_REASON} (it is not an mqtt:// address: ${broker})`;
        console.warn(reason);
        context.skip(reason);
        return;
      }
      if (!(await reachable(target))) {
        const reason = `${SKIP_REASON} (nothing is listening at ${broker})`;
        console.warn(reason);
        context.skip(reason);
        return;
      }

      // Taken before anything else the test does, so a reading whose receipt
      // time is earlier would mean the time did not come from this arrival.
      const started = Date.now();

      // A topic unique to this run: a broker replays retained messages to every
      // new subscription, so a shared name would let an earlier run satisfy —
      // or confuse — this one.
      const topic = `vitals-contract-${String(process.pid)}-${Date.now().toString(36)}`;

      const example = ensureExample();
      const child = spawn(example, [topic, READING_KEY, 'celsius'], {
        // Passed explicitly rather than relied on through inheritance: the same
        // value has to reach the example and be the one this test published to.
        env: { ...process.env, [BROKER_ENV]: broker },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (child.stdout === null || child.stderr === null) {
        throw new Error('the probe was spawned without piped output');
      }
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      const lines = lineStream(child.stdout);

      try {
        // Retained, so delivery cannot race the subscription: if the message
        // lands before the reader has subscribed, the broker replays it, and
        // the reading arriving is what proves the reader is subscribed.
        await publishOnce(target, topic, JSON.stringify({ [READING_KEY]: READING_VALUE }), true);

        const line = await lines.nextLine(READING_WAIT_MS);
        if (line === null) {
          throw new Error(
            `the probe printed no reading within ${READING_WAIT_MS} ms on topic ${topic}; ` +
              `exit code ${String(child.exitCode)}; stderr so far:\n${stderr}`,
          );
        }

        // The real output, through the shipped converter — not reimplemented.
        const payload = JSON.parse(line) as MqttReading;
        const reading = toExternalReading(payload);
        if (reading === null) {
          throw new Error(`the shipped converter refused the probe's own reading: ${line}`);
        }
        expect(reading.id).toBe(`${MQTT_ID_PREFIX}${SENSOR_ID}`);
        expect(reading.source).toBe('mqtt');
        expect(reading.unit).toBe('celsius');
        expect(reading.value).toBeCloseTo(READING_VALUE, 6);
        expect(reading.at).toBeGreaterThanOrEqual(started);

        // A payload that carries no number: the reader must produce nothing,
        // and the app must never see a zero invented for a word. A retained
        // replay of the reading above is a refresh of the same value and is
        // tolerated; any *other* line means a value was fabricated.
        await publishOnce(target, topic, 'online', false);
        const deadline = Date.now() + QUIET_WINDOW_MS;
        for (;;) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) break;
          const stray = await lines.nextLine(remaining);
          if (stray === null) break;
          if (stray !== line) {
            throw new Error(`a payload that carries no number produced a reading line: ${stray}`);
          }
        }
      } finally {
        lines.close();
        child.kill();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it('uses the same event name the Rust side emits', () => {
    // The event name is the one thing this file cannot reach by running the
    // reader: it is emitted by the desktop crate, which this test does not
    // build. Asserted against the source so a rename on the Rust side is still
    // caught — `reads.test.ts` already pins this too, so keep one of the two.
    expect(MQTT_READING_EVENT).not.toBe('');
    expect(readRustMqttSource()).toContain(
      `pub const READING_EVENT: &str = "${MQTT_READING_EVENT}"`,
    );
  });
});
