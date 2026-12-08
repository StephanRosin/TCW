/**
 * One-off: Helferpunkte season → helper events with completed registrations (C8a, D8).
 *   DATABASE_URL=<tcw_migrator> tsx scripts/helferpunkte-import.ts [--season 2026] [--apply]
 * Without --apply it runs inside a transaction, prints the report and rolls back. With --apply it commits
 * only if every team has the same points, squad and helpers as on today's Helferpunkte page.
 * The report holds counts and team names only, never person names.
 */
import { importHelferpunkte, openTcwDb } from "@tcw/core";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL fehlt (Verbindung als tcw_migrator).");
  process.exit(1);
}
const apply = process.argv.includes("--apply");
const seasonArg = process.argv.indexOf("--season");
const season = seasonArg > 0 ? Number(process.argv[seasonArg + 1]) : 2026;

class Rollback extends Error {}
const db = openTcwDb(url);
let exitCode = 0;
try {
  await db.transaction().execute(async (trx) => {
    const report = await importHelferpunkte(trx, { season, now: new Date() });
    const { parity, ...counts } = report;
    console.log(JSON.stringify(counts));
    for (const p of parity) console.log(`${p.old.join("/") === p.new.join("/") ? "  ok  " : "  DIFF"} ${p.name}: vorher ${p.old.join("/")} nachher ${p.new.join("/")} (Punkte/Spieler/Beteiligte)`);
    if (!report.ok) {
      exitCode = 2;
      throw new Rollback("Parität verletzt oder mehrdeutige Namen: nichts geschrieben.");
    }
    if (!apply) throw new Rollback("Probelauf: nichts geschrieben. Mit --apply übernehmen.");
  });
  console.log("Übernommen.");
} catch (error) {
  if (!(error instanceof Rollback)) throw error;
  console.log(error.message);
} finally {
  await db.destroy();
}
process.exit(exitCode);
