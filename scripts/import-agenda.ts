/**
 * Einmaliger Agenda-Import (für Tests und manuelle Aktualisierung).
 */
import { createAgendaImporter, getPublicAgenda, loadConfig, openTcwDb } from "@tcw/core";

const config = loadConfig();

async function main(): Promise<void> {
  const database = openTcwDb({ databaseUrl: config.databaseUrl, filePath: config.dbFilePath });
  const importer = createAgendaImporter(config, database);
  const count = await importer.importAgenda();
  console.log(`Agenda importiert: ${count} Events.`);
  const agenda = await getPublicAgenda(database);
  console.log(`Laufend/bevorstehend: ${agenda.events.length}`);
  for (const event of agenda.events) {
    console.log(`  ${event.dateLabel}  ${event.title}  [${event.category}]` + (event.registrationLabel ? `  · ${event.registrationLabel}` : ""));
  }
  await database.destroy();
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exit(1);
}
