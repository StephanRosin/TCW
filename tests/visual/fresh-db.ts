/**
 * Fresh copy of the local source database for one visual run: the writing servers (admin, Waidcup,
 * Helferpunkte sync) must not change the source between runs. Local throwaway server only.
 * Then the pending migrations, the Helferpunkte season moved into the helper data as on live (C8b; only
 * if the source predates it), and an admin with a known session token (VISUAL_ADMIN_SESSION), so the
 * admin shot shows the app and not the login page.
 */
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { sql } from "kysely";
import { migrate } from "@tcw/db";
import { importHelferpunkte, openPgKysely, TCW_SEARCH_PATH, type TcwSchema } from "@tcw/core";
import { VISUAL_ADMIN_SESSION } from "./playwright.config";

const url = process.env.VISUAL_PG_URL;
const source = process.env.VISUAL_PG_SOURCE ?? "tcw_visual_source";
if (!url) throw new Error("VISUAL_PG_URL fehlt (Superuser auf dem lokalen Wegwerf-PostgreSQL)");
if (!/^[a-z_]+$/.test(source)) throw new Error(`ungültiger Quellname: ${source}`);
const admin = new pg.Client({ connectionString: url });
await admin.connect();
try {
  // Check first: dropping tcw_visual and then failing on a missing source leaves nothing to start on.
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [source]);
  if (!rowCount) throw new Error(`Quelldatenbank ${source} fehlt: erst einen Live-Dump dorthin einspielen (siehe playwright.config.ts)`);
  await admin.query("DROP DATABASE IF EXISTS tcw_visual WITH (FORCE)");
  await admin.query(`CREATE DATABASE tcw_visual TEMPLATE ${source} OWNER tcw_migrator`);
} finally {
  await admin.end();
}

const db = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: "/tcw_visual" }).toString() });
await db.connect();
try {
  await db.query("SET ROLE tcw_migrator");
  await migrate(db);
  await db.query("RESET ROLE");
  const { rows } = await db.query<{ id: number }>(
    "INSERT INTO auth.admin_user (email, display_name, webauthn_user_id) VALUES ('baseline@example.test', 'Baseline', $1) RETURNING id",
    [randomBytes(32)],
  );
  const id = rows[0]!.id;
  await db.query("INSERT INTO auth.admin_permission (user_id, module, level) VALUES ($1, 'ic_teams', 'write'), ($1, 'users', 'write')", [id]);
  await db.query(
    "INSERT INTO auth.admin_session (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES ($1, $2, now(), now(), now() + interval '1 day')",
    [createHash("sha256").update(VISUAL_ADMIN_SESSION).digest(), id],
  );
} finally {
  await db.end();
}

const kysely = openPgKysely<TcwSchema>({ connectionString: Object.assign(new URL(url), { pathname: "/tcw_visual" }).toString(), searchPath: [...TCW_SEARCH_PATH] });
try {
  const { rows } = await sql<{ wert: string }>`SELECT wert FROM helferpunkte.einstellungen WHERE schluessel = 'saison'`.execute(kysely);
  const season = Number(rows[0]?.wert);
  const done = Number.isInteger(season) && (await kysely.selectFrom("event").select("id").where("season", "=", season).executeTakeFirst());
  if (Number.isInteger(season) && !done) {
    const report = await kysely.transaction().execute(async (trx) => {
      const r = await importHelferpunkte(trx, { season, now: new Date() });
      if (!r.ok) throw new Error(`Helferpunkte-Import der Testdaten: Parität verletzt (${JSON.stringify(r.parity.filter((p) => p.old.join() !== p.new.join()).map((p) => p.name))})`);
      return r;
    });
    console.log(`Helferpunkte ${season}: ${report.events} Anlässe, ${report.registrations} Einsätze übernommen.`);
  }
} finally {
  await kysely.destroy();
}
