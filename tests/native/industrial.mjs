import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, createConnection } from "node:net";
import { once } from "node:events";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { Host } from "../helpers/host.mjs";
import { digest } from "../../scripts/pinned-download.mjs";
const output = resolve(
  process.env.GEN_QUALIFICATION_DIR ?? ".tooling/release-validation/evidence",
);
await mkdir(output, { recursive: true });
const dir = await mkdtemp(join(tmpdir(), "genelec-industrial-"));
const exe = resolve(
  process.env.GEN_TEST_HOST ??
    "target/debug/gen-host" + (process.platform === "win32" ? ".exe" : ""),
);
const host = new Host(dir, { executable: exe, timeoutMs: 240000 });
const templateArgs = {
  inputVoltage: 12,
  loadCurrent: 1,
  boardWidth: 120,
  boardHeight: 90,
};
const metrics = {};
function packet(id, pdu) {
  const h = Buffer.alloc(7);
  h.writeUInt16BE(id, 0);
  h.writeUInt16BE(pdu.length + 1, 4);
  h[6] = 1;
  return Buffer.concat([h, Buffer.from(pdu)]);
}
async function modbus(p) {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const args = {
    bind: "127.0.0.1",
    peer: "127.0.0.1",
    port,
    expectedRevision: p.revision,
  };
  assert.equal((await host.call("hilStart", args)).phase, "waiting");
  let socket;
  try {
    await assert.rejects(
      host.call("generate", {
        template: "robotArm",
        name: "Robot",
        ...templateArgs,
      }),
      /banc/i,
    );
    socket = createConnection(port, "127.0.0.1");
    await once(socket, "connect");
    const replies = new Map();
    let raw = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      raw = Buffer.concat([raw, chunk]);
      while (raw.length >= 7 && raw.length >= 6 + raw.readUInt16BE(4)) {
        const size = 6 + raw.readUInt16BE(4);
        replies.set(raw.readUInt16BE(0), raw.subarray(7, size));
        raw = raw.subarray(size);
      }
    });
    const write = packet(17, [6, 0, 0, 0x27, 0x10]);
    socket.write(write.subarray(0, 4));
    await delay(15);
    socket.write(
      Buffer.concat([
        write.subarray(4),
        packet(18, [3, 0, 0, 0, 1]),
        packet(19, [6, 0, 0, 0xff, 0xff]),
        packet(20, [4, 0, 16, 0, 3]),
      ]),
    );
    for (let i = 0; i < 120 && replies.size < 4; i++) await delay(20);
    assert.deepEqual([...replies.get(17)], [6, 0, 0, 0x27, 0x10]);
    assert.deepEqual([...replies.get(18)], [3, 2, 0x27, 0x10]);
    assert.deepEqual([...replies.get(19)], [0x86, 3]);
    assert.equal(replies.get(20)[1], 6);
    let status;
    for (let i = 0; i < 160; i++) {
      status = await host.call("hilStatus");
      if (status.phase === "stopped") break;
      await delay(25);
    }
    assert.equal(status.phase, "stopped");
    assert.match(status.reason, /watchdog|deux secondes|depuis 2 s|écriture/i);
    return {
      frames: 4,
      cycles: status.cycles,
      maxLagMs: status.maxLagMs,
      reason: status.reason,
    };
  } finally {
    socket?.destroy();
    await host.call("hilStop");
  }
}
try {
  for (const [template, duration] of [
    ["conveyorCell", 3],
    ["robotArm", 1],
    ["pneumaticStation", 3],
  ]) {
    const { project } = await host.call("generate", {
      template,
      name: template,
      ...templateArgs,
    });
    const archive = await host.call("exportPortable", {
      expectedRevision: project.revision,
    });
    assert.deepEqual(await host.call("readPortable", { archive }), project);
    await assert.rejects(host.call("readPortable", { archive: "UEs=" }));
    const args = {
      expectedRevision: project.revision,
      duration,
      mechanicalOnly: true,
    };
    const report = await host.call("machineRun", args);
    assert.equal(report.revision, project.revision);
    const first = report.samples[0],
      end = report.samples.at(-1);
    const page = await host.call("machineTrace", {
      recording: report.recording,
      start: 1,
      count: 2,
    });
    assert.equal(page.samples.length, 2);
    assert.ok(page.manifest.sampleCount >= duration * 99);
    assert.equal(
      (await host.call("machineReopen", { recording: report.recording }))
        .samples.length,
      report.samples.length,
    );
    assert.ok(
      (await host.call("machineRecordings")).some(
        (v) => v.id === report.recording,
      ),
    );
    await assert.rejects(
      host.call("machineTrace", { recording: "../../outside" }),
    );
    if (template === "conveyorCell") {
      const plate = project.assembly.parts[0];
      const step = await host.call("stepPart", { features: plate.features });
      assert.match(step, /ISO-10303-21/);
      const m = await host.call("meshPart", { features: [], stepSource: step });
      assert.ok(m.length > 36 && m.every(Number.isFinite));
      assert.ok(
        first.poses.load.position.x < -60 &&
          end.poses.load.position.x > 60 &&
          end.poses.load.position.x < 85 &&
          end.signals.contacts > 0,
      );
      metrics.conveyor = {
        fromMm: first.poses.load.position.x,
        toMm: end.poses.load.position.x,
        contacts: end.signals.contacts,
      };
    } else if (template === "robotArm") {
      assert.equal(Object.keys(end.positions).length, 6);
      assert.ok(
        Object.entries(end.positions).every(
          ([k, v]) => k.startsWith("axis") && Number.isFinite(v),
        ),
      );
      const chain = project.assembly.plant.robotChain,
        offset = project.assembly.plant.toolOffset;
      const pose = {
        ...first.poses[chain.at(-1)],
        position: { ...first.poses[chain.at(-1)].position },
      };
      pose.position.z += offset.z;
      const seed = await host.call("solveRobotPose", {
        target: pose,
        seed: {},
      });
      assert.equal(Object.keys(seed).length, 6);
      await assert.rejects(
        host.call("solveRobotPose", {
          target: { ...pose, position: { x: 1e6, y: 0, z: 0 } },
          seed: {},
        }),
      );
      metrics.robot = {
        axes: Object.keys(seed).length,
        endDegrees: end.positions,
      };
    } else {
      const maximum = Math.max(...report.samples.map((s) => s.positions.rod));
      assert.ok(maximum > 59 && end.positions.rod < 3);
      assert.ok(end.signals["rod/B (bar)"] > end.signals["rod/A (bar)"]);
      const csv = await host.call("machineChannel", {
        recording: report.recording,
        channel: "j/rod",
      });
      assert.equal(
        csv.trim().split("\n").length,
        page.manifest.sampleCount + 1,
      );
      const blocked = await host.call("machineRun", {
        ...args,
        duration: 0.8,
        blocked: true,
      });
      assert.ok(Math.abs(blocked.samples.at(-1).positions.rod) < 0.2);
      metrics.pneumatic = {
        maxMm: maximum,
        finalMm: end.positions.rod,
        blockedMm: blocked.samples.at(-1).positions.rod,
      };
      metrics.modbusLoopback = await modbus(project);
    }
    console.log(
      template,
      Math.round(duration * 1000) + " ms",
      page.manifest.sampleCount + " échantillons",
    );
  }
  const version = JSON.parse(await readFile("package.json")).version;
  await writeFile(
    join(output, "industrial.json"),
    JSON.stringify(
      {
        version,
        platform: process.platform,
        engineSha256: await digest(exe),
        at: new Date().toISOString(),
        metrics,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify(metrics));
} finally {
  try {
    await host.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
