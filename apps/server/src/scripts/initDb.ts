import { loadConfig } from "../config.js";
import { openDatabase } from "../db.js";

const config = loadConfig();
await openDatabase(config.DATABASE_PATH);

console.log(`SQLite database is ready at ${config.DATABASE_PATH}`);
