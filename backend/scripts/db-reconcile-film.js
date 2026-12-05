import "dotenv/config";
import { migrateDatabase } from "./database/migrate.js";
import { readDatabaseUrl, reportDatabaseError } from "./database/connection.js";
try {
  const result = await migrateDatabase({
    databaseUrl: readDatabaseUrl(),
    mode: process.env.RIO_DATABASE_MODE,
    reconcileFilmMigration: true,
  });
  console.log(JSON.stringify(result));
} catch (error) {
  reportDatabaseError(error);
}
