/**
 * Integration test against a real PostgreSQL: TEST_DATABASE_URL must point to a superuser
 * connection (CI: postgres service container). Without it the test fails instead of skipping,
 * so a missing database can never look like a passing run.
 *
 * Data is synthetic: the repo is public.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { migrate } from "./index.js";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const DB_NAME = `tcw_test_${randomBytes(4).toString("hex")}`;
const tmp = mkdtempSync(join(tmpdir(), "tcw-db-test-"));
let admin: pg.Client;
let client: pg.Client;

before(async () => {
  assert.ok(ADMIN_URL, "TEST_DATABASE_URL is not set: these tests need a PostgreSQL superuser connection");
  admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(readFileSync(join(import.meta.dirname, "../sql/roles.sql"), "utf8"));
  // Same as production: C collation, so ORDER BY matches SQLite's byte order.
  await admin.query(`CREATE DATABASE ${DB_NAME} OWNER tcw_migrator TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C'`);
  // As ops/postgres/init/10-tcw.sh: only granted logins may connect.
  await admin.query(`REVOKE CONNECT ON DATABASE ${DB_NAME} FROM PUBLIC`);
  await admin.query(`GRANT CONNECT ON DATABASE ${DB_NAME} TO tcw_migrator, tcw_reader, tcw_writer`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${DB_NAME}`;
  client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
});

after(async () => {
  await client?.end();
  await admin?.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
  await admin?.end();
  rmSync(tmp, { recursive: true, force: true });
});

async function asRole<T>(role: string, run: () => Promise<T>): Promise<T> {
  await client.query(`SET ROLE ${role}`);
  try {
    return await run();
  } finally {
    await client.query("RESET ROLE");
  }
}

test("migrations apply as tcw_migrator and are idempotent", async () => {
  const first = await asRole("tcw_migrator", () => migrate(client));
  assert.ok(first.applied.includes("0001_initial.sql"));
  const second = await asRole("tcw_migrator", () => migrate(client));
  assert.deepEqual(second.applied, []);
});

test("a misnamed migration file is an error, not silently skipped", async () => {
  const dir = mkdtempSync(join(tmp, "migrations-"));
  writeFileSync(join(dir, "0002-falsch.sql"), "SELECT 1;");
  await assert.rejects(migrate(client, dir), /NNNN_name\.sql: 0002-falsch\.sql/);
});

test("tcw_reader can read but not write", async () => {
  await client.query("INSERT INTO core.player_registry (name_key, display_name) VALUES ('a', 'A'), ('b', 'B')");
  await asRole("tcw_reader", async () => {
    const { rows } = await client.query<{ n: string }>("SELECT count(*) AS n FROM core.player_registry");
    assert.equal(rows[0]?.n, "2");
    await assert.rejects(client.query("INSERT INTO spielbetrieb.settings (key, value) VALUES ('a', 'b')"), /permission denied/);
  });
});

test("Helferpunkte and the TCW apps cannot reach each other's tables", async () => {
  await asRole("tcw_helfer", async () => {
    await client.query("SELECT count(*) FROM helferpunkte.personen");
    await client.query("UPDATE helferpunkte.einstellungen SET wert = wert");
    for (const table of ["core.team", "core.season", "core.player_registry", "core.person_email"]) {
      await assert.rejects(client.query(`SELECT count(*) FROM ${table}`), /permission denied/);
    }
    // C8b (0016): only the columns the evaluation needs.
    await client.query("SELECT id, name FROM core.person");
    await client.query("SELECT person_id, team_id, season, is_primary FROM core.team_assignment");
    await client.query("SELECT e.id, e.season, e.name, e.points, e.visible, d.day, r.person_id, r.status FROM helfer.event e JOIN helfer.event_day d ON d.event_id = e.id JOIN helfer.registration r ON r.event_id = e.id");
    // 0019: the forecast joins a registration to its day.
    await client.query("SELECT r.person_id FROM helfer.registration r JOIN helfer.event_day d ON d.id = r.day_id");
    for (const column of ["core.person.registry_id", "core.person.active", "core.person.kind", "helfer.registration.note", "helfer.registration.signup_email", "helfer.event.description"]) {
      const [schema, table, name] = column.split(".");
      await assert.rejects(client.query(`SELECT ${name} FROM ${schema}.${table}`), /permission denied/, column);
    }
    await assert.rejects(client.query("UPDATE helfer.registration SET status = status"), /permission denied/);
  });
  for (const role of ["tcw_admin", "tcw_waidcup", "tcw_public"]) {
    await asRole(role, async () => {
      for (const table of ["core.team", "core.person", "core.team_assignment", "core.season"]) await client.query(`SELECT count(*) FROM ${table}`);
      await assert.rejects(client.query("SELECT count(*) FROM helferpunkte.personen"), /permission denied/);
      // The pre-B5 archive is for the owner only.
      await assert.rejects(client.query("SELECT count(*) FROM spielbetrieb.players_pre_b5"), /permission denied/);
    });
  }
  await asRole("tcw_admin", () => client.query("UPDATE core.team_assignment SET is_primary = is_primary"));
  await asRole("tcw_public", () => assert.rejects(client.query("UPDATE core.team_assignment SET is_primary = is_primary"), /permission denied/));
});

test("only tcw_migrator changes the cut-over marker, nobody truncates, the retired shadow role cannot log in", async () => {
  for (const role of ["tcw_admin", "tcw_waidcup", "tcw_helfer"]) {
    await asRole(role, async () => {
      await client.query("SELECT count(*) FROM core.cutover");
      await assert.rejects(client.query("DELETE FROM core.cutover"), /permission denied/);
    });
  }
  await asRole("tcw_admin", () => assert.rejects(client.query("TRUNCATE spielbetrieb.settings"), /permission denied/));
  const { rows } = await admin.query<{ rolcanlogin: boolean }>("SELECT rolcanlogin FROM pg_roles WHERE rolname = 'tcw_shadow'");
  assert.equal(rows[0]?.rolcanlogin, false);
  const { rows: member } = await admin.query("SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles u ON u.oid = m.member WHERE r.rolname = 'tcw_writer' AND u.rolname = 'tcw_shadow'");
  assert.equal(member.length, 0);
});

test("auth schema: only the admin login reaches it, and the audit is append-only", async () => {
  const tables = ["admin_user", "admin_permission", "admin_session", "admin_passkey", "admin_token", "webauthn_challenge", "throttle", "audit"];
  for (const role of ["tcw_public", "tcw_waidcup", "tcw_helfer", "tcw_reader", "tcw_writer"]) {
    await asRole(role, async () => {
      for (const table of tables) await assert.rejects(client.query(`SELECT 1 FROM auth.${table}`), /permission denied/, `${role} ${table}`);
    });
  }
  await asRole("tcw_admin", async () => {
    await client.query("INSERT INTO auth.admin_user (email, display_name, webauthn_user_id) VALUES ('a@example.test', 'A', '\\x01')");
    for (const table of tables) await client.query(`SELECT count(*) FROM auth.${table}`);
    await client.query("INSERT INTO auth.audit (at, actor, action) VALUES (now(), 'test', 'x')");
    await assert.rejects(client.query("UPDATE auth.audit SET action = 'y'"), /permission denied/);
    await assert.rejects(client.query("DELETE FROM auth.audit"), /permission denied/);
    await assert.rejects(client.query("TRUNCATE auth.audit"), /permission denied/);
    await assert.rejects(client.query("INSERT INTO auth.admin_user (email, display_name, webauthn_user_id) VALUES ('B@Example.test', 'B', '\\x02')"), /check constraint/);
  });
});

test("helfer schema: only the admin login reaches it, and the history is append-only", async () => {
  for (const role of ["tcw_public", "tcw_waidcup", "tcw_helfer", "tcw_reader", "tcw_writer"]) {
    // tcw_helfer reads three columns of registration (0016, checked above); the rest stays closed.
    for (const table of role === "tcw_helfer" ? ["member_token", "device", "device_person", "pending_guest", "mail_outbox"] : ["registration", "member_token", "device", "device_person", "pending_guest", "mail_outbox"]) {
      await asRole(role, () => assert.rejects(client.query(`SELECT 1 FROM helfer.${table}`), /permission denied/, `${role} ${table}`));
    }
  }
  await asRole("tcw_admin", async () => {
    await client.query("SELECT 1 FROM helfer.registration_history");
    await assert.rejects(client.query("UPDATE helfer.registration_history SET detail = 'x'"), /permission denied/);
    await assert.rejects(client.query("DELETE FROM helfer.registration_history"), /permission denied/);
    await assert.rejects(client.query("UPDATE helfer.identity_audit SET detail = 'x'"), /permission denied/);
    // Anonymisation (C7e, migration 0015) may delete a person's rows; nothing may rewrite them.
    await client.query("DELETE FROM helfer.identity_audit WHERE false");
  });
});

test("tcw_member (Helfer member app): reads the plan, writes only a member's own actions, no admin data", async () => {
  // Its own CONNECT: SET ROLE in the tests below would not notice a login that cannot connect.
  const { rows } = await admin.query<{ ok: boolean }>(`SELECT has_database_privilege('tcw_member', '${DB_NAME}', 'CONNECT') AS ok`);
  assert.equal(rows[0]?.ok, true);
  await asRole("tcw_member", async () => {
    await client.query("SELECT 1 FROM helfer.event, helfer.shift, core.person, core.person_email LIMIT 1");
    // The mail language is the one person column it may change (0018); only the four app languages.
    await client.query("UPDATE core.person SET language = 'fr' WHERE false");
    await assert.rejects(client.query("INSERT INTO helfer.pending_guest (handle_hash, name, email, signup, created_at, expires_at, language) VALUES (decode(repeat('00', 32), 'hex'), 'x', 'x', '{}', now(), now(), 'xx')"), /check constraint/);
    for (const table of ["auth.admin_user", "auth.admin_session", "helfer.mail_outbox", "spielbetrieb.settings", "core.player_registry"]) {
      await assert.rejects(client.query(`SELECT 1 FROM ${table}`), /permission denied/, table);
    }
    for (const statement of [
      "UPDATE helfer.event SET visible = true", "UPDATE helfer.shift SET max = 99", "DELETE FROM helfer.registration",
      "UPDATE core.person SET name = 'x'", "DELETE FROM core.person", "DELETE FROM core.person_email",
      "UPDATE helfer.registration_history SET detail = 'x'", "DELETE FROM helfer.identity_audit", "TRUNCATE helfer.throttle",
      "SELECT 1 FROM helfer.identity_audit", "SELECT 1 FROM helfer.registration_history", "DELETE FROM helfer.member_token", "DELETE FROM helfer.pending_guest",
    ]) {
      await assert.rejects(client.query(statement), /permission denied/, statement);
    }
    // 0019: the Helferpunkte page's season, rules and public team columns, nothing else of that schema.
    await client.query("SELECT schluessel, wert FROM helferpunkte.wertung_einstellungen");
    await client.query("SELECT id, name, einzel, sortierung, extern_id, captain FROM helferpunkte.teams");
    for (const statement of ["SELECT 1 FROM helferpunkte.einstellungen", "SELECT 1 FROM helferpunkte.personen", "UPDATE helferpunkte.teams SET einzel = 4"]) {
      await assert.rejects(client.query(statement), /permission denied/, statement);
    }
  });
  await client.query(`INSERT INTO helferpunkte.einstellungen (schluessel, wert) VALUES ('saison', '2027'), ('abgleich', '{"neuAngelegt":["Name"]}')`);
  const keys = await asRole("tcw_member", () => client.query<{ schluessel: string }>("SELECT schluessel FROM helferpunkte.wertung_einstellungen"));
  assert.deepEqual(keys.rows.map((r) => r.schluessel), ["saison"], "the sync report names persons: not in the view");
});

test("tcw_public (0020): the next helper event's name, days and shift times, nothing about persons", async () => {
  await asRole("tcw_public", async () => {
    await client.query("SELECT e.name, d.day, s.starts, s.ends FROM helfer.event e JOIN helfer.event_day d ON d.event_id = e.id LEFT JOIN helfer.shift s ON s.day_id = d.id WHERE e.visible");
    for (const statement of [
      "SELECT description FROM helfer.event", "SELECT label FROM helfer.shift", "SELECT 1 FROM helfer.registration",
      "SELECT 1 FROM helfer.member_token", "UPDATE helfer.event SET visible = true",
    ]) {
      await assert.rejects(client.query(statement), /permission denied/, statement);
    }
  });
});

test("person_email: only the admin login reaches the addresses", async () => {
  for (const role of ["tcw_public", "tcw_waidcup", "tcw_helfer", "tcw_reader", "tcw_writer"]) {
    await asRole(role, () => assert.rejects(client.query("SELECT 1 FROM core.person_email"), /permission denied/, role));
  }
  await asRole("tcw_admin", async () => {
    const { rows } = await client.query<{ id: number }>("INSERT INTO core.person (name) VALUES ('Test Person') RETURNING id");
    await client.query("INSERT INTO core.person_email (email, person_id) VALUES ('t@example.test', $1)", [rows[0]!.id]);
    await assert.rejects(client.query("INSERT INTO core.person_email (email, person_id) VALUES ('T@example.test', $1)", [rows[0]!.id]), /check constraint/);
    await client.query("DELETE FROM core.person WHERE id = $1", [rows[0]!.id]);
  });
});
