"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const request = require("supertest");
const { io } = require("socket.io-client");
const { createNexoraServer } = require("../server/create-server-v31.cjs");

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nexora-stabilization-"));
  const instance = await createNexoraServer({ dataDir: directory, tls: false, redirect: false, port: 0, host: "127.0.0.1", quiet: true });
  const status = await instance.listen();
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await instance.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  async function register(username) {
    const agent = request.agent(instance.app);
    const response = await agent.post("/api/auth/register").send({ username, displayName: username, password: "Stabilization123!" }).expect(201);
    const userId = response.body.user.id;
    const cookie = response.headers["set-cookie"][0].split(";")[0];
    const csrf = response.body.csrfToken;
    const dm = instance.store.read((state) => state.conversations.find((item) => item.type === "dm" && item.userIds.length === 1 && item.userIds[0] === userId).id);
    return { agent, userId, cookie, csrf, dm };
  }
  async function connect(account) {
    const socket = io(`http://127.0.0.1:${status.port}`, { transports: ["websocket"], extraHeaders: { Cookie: account.cookie }, auth: { clientVersion: "3.6.0" }, reconnection: false });
    sockets.push(socket);
    await new Promise((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    // The base handler persists lastSeen before registering message listeners.
    await instance.store.flush();
    await new Promise((resolve) => setTimeout(resolve, 30));
    return socket;
  }
  return { instance, register, connect };
}
const send = (socket, account, text) => socket.timeout(3000).emitWithAck("message:send", { conversationId: account.dm, text, clientId: crypto.randomUUID() });

test("NX-001: expired session cannot write via an established socket", async (t) => {
  const f = await fixture(t);
  const a = await f.register("expiry");
  const socket = await f.connect(a);
  assert.equal((await send(socket, a, "before expiry")).ok, true);
  await f.instance.store.mutate((state) => {
    for (const session of state.sessions.filter((item) => item.userId === a.userId)) session.expiresAt = new Date(Date.now() - 1000).toISOString();
  });
  await a.agent.get("/api/bootstrap").expect(401);
  if (socket.connected) {
    const rejected = await send(socket, a, "stale session").catch(() => null);
    if (rejected) assert.equal(rejected.code, "AUTH_REQUIRED");
  }
  assert.equal(f.instance.store.read((state) => state.messages.some((item) => item.text === "stale session")), false);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(socket.connected, false);
});

test("NX-002: emergency read-only rejects message mutations and pauses scheduled delivery", async (t) => {
  const f = await fixture(t);
  const a = await f.register("readonly");
  const socket = await f.connect(a);
  const created = await send(socket, a, "original");
  assert.equal(created.ok, true);
  const id = created.message.id;
  const scheduledId = crypto.randomUUID();
  await f.instance.store.mutate((state) => {
    state.settings.emergencyReadOnly = true;
    state.scheduledMessages.push({ id: scheduledId, userId: a.userId, conversationId: a.dm, text: "scheduled", status: "pending", scheduledAt: new Date(Date.now() - 1000).toISOString(), createdAt: new Date().toISOString() });
  });
  for (const [event, payload] of [
    ["message:send", { conversationId: a.dm, text: "new", clientId: crypto.randomUUID() }],
    ["message:edit", { messageId: id, text: "edited" }],
    ["message:delete", { messageId: id }],
    ["message:forward", { messageId: id, conversationId: a.dm }],
    ["message:react", { messageId: id, emoji: "👍" }],
    ["message:pin", { messageId: id }],
    ["conversation:read", { conversationId: a.dm }],
  ]) {
    const result = await socket.timeout(3000).emitWithAck(event, payload);
    assert.equal(result.code, "SERVER_READ_ONLY", event);
  }
  await a.agent.patch("/api/v3/privacy").set("X-Nexora-CSRF", a.csrf).send({ presenceVisibility: "nobody", lastSeenVisibility: "hidden", readReceiptsVisibility: "nobody" }).expect(503);
  await new Promise((resolve) => setTimeout(resolve, 1150));
  assert.equal(f.instance.store.read((state) => state.scheduledMessages.find((item) => item.id === scheduledId).status), "pending");
  assert.equal(f.instance.store.read((state) => state.messages.find((item) => item.id === id).text), "original");
  await f.instance.store.mutate((state) => { state.settings.emergencyReadOnly = false; });
  assert.equal((await send(socket, a, "after read-only")).ok, true);
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && f.instance.store.read((state) => state.scheduledMessages.find((item) => item.id === scheduledId).status) !== "sent") {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(f.instance.store.read((state) => state.scheduledMessages.find((item) => item.id === scheduledId).status), "sent");
});

test("NX-005: idempotency is payload-bound, serialized and atomic with contact state", async (t) => {
  const f = await fixture(t);
  const a = await f.register("idem_a");
  const b = await f.register("idem_b");
  const c = await f.register("idem_c");
  const key = "test-stabilization-idempotency";
  const sendRequest = (target, idempotency = key) => a.agent.post("/api/v3/contacts/requests").set("X-Nexora-CSRF", a.csrf).set("Idempotency-Key", idempotency).send({ userId: target });
  const results = await Promise.all([sendRequest(b.userId), sendRequest(b.userId)]);
  assert.deepEqual(results.map((item) => item.status), [201, 201]);
  assert.equal(results[0].body.contactRequest.id, results[1].body.contactRequest.id);
  assert.equal(results.filter((item) => item.body.duplicate === true).length, 1);
  await sendRequest(c.userId).expect(409);
  assert.equal(f.instance.store.read((state) => state.contactRequests.length), 1);
  assert.equal(f.instance.store.db.prepare("SELECT COUNT(*) AS n FROM connect_audit WHERE action='contact.request_created'").get().n, 1);
  // A controlled SQL failure while persisting the replay receipt must roll back
  // the contact request as well; the same request remains retryable.
  f.instance.store.db.exec("CREATE TRIGGER reject_test_idempotency BEFORE INSERT ON connect_idempotency BEGIN SELECT RAISE(ABORT, 'test failpoint'); END;");
  await sendRequest(c.userId, "rollback-key-stabilization").expect(500);
  assert.equal(f.instance.store.read((state) => state.contactRequests.length), 1);
  f.instance.store.db.exec("DROP TRIGGER reject_test_idempotency");
  await sendRequest(c.userId, "rollback-key-stabilization").expect(201);
  assert.equal(f.instance.store.read((state) => state.contactRequests.length), 2);
});

test("NX-006: composed history cursor preserves all messages with identical timestamps", async (t) => {
  const f = await fixture(t);
  const a = await f.register("pagination");
  const timestamp = new Date().toISOString();
  await f.instance.store.mutate((state) => {
    for (let i = 0; i < 201; i++) state.messages.push({ id: crypto.randomUUID(), conversationId: a.dm, senderId: a.userId, type: "text", text: "seed " + i, createdAt: timestamp });
  });
  const ids = new Set();
  let query = "";
  const endpoint = "/api/conversations/" + a.dm + "/messages";
  for (let page = 0; page < 3; page++) {
    const result = await a.agent.get(endpoint + query).expect(200);
    for (const message of result.body.messages) {
      assert.equal(ids.has(message.id), false);
      ids.add(message.id);
    }
    if (!result.body.hasMore) { assert.equal(page, 2); break; }
    const cursor = result.body.nextCursor;
    assert.equal(cursor.createdAt, timestamp);
    query = "?before=" + encodeURIComponent(cursor.createdAt) + "&beforeId=" + encodeURIComponent(cursor.id);
  }
  assert.equal(ids.size, 201);
  await a.agent.get(endpoint + "?beforeId=missing-date").expect(400);
});

test("NX-004: backup verification rejects missing and same-size corrupted attachments", async (t) => {
  const f = await fixture(t);
  const a = await f.register("backup");
  const contents = Buffer.from("backup fixture");
  await a.agent.post("/api/conversations/" + a.dm + "/upload").set("X-Nexora-CSRF", a.csrf).field("kind", "file").attach("file", contents, "fixture.txt").expect(201);
  const file = f.instance.store.read((state) => state.files.find((item) => item.originalName === "fixture.txt"));
  const backup = await f.instance.maintenance.createBackup({ reason: "stabilization" });
  const name = path.join(backup.directory, "uploads", file.storedName);
  assert.equal((await f.instance.maintenance.verifyBackup(backup.directory)).attachmentIntegrity, "sha256");
  await fs.writeFile(name, Buffer.alloc(contents.length, 1));
  await assert.rejects(f.instance.maintenance.verifyBackup(backup.directory), /контрольные суммы/i);
  await fs.unlink(name);
  await assert.rejects(f.instance.maintenance.verifyBackup(backup.directory), /вложение/i);
  await fs.writeFile(name, contents);
  const manifestPath = path.join(backup.directory, "manifest.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  delete manifest.attachments;
  manifest.formatVersion = 1;
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  assert.equal((await f.instance.maintenance.verifyBackup(backup.directory)).attachmentIntegrity, "legacy-size-only");
});
