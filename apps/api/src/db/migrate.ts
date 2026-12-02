import { getDriver, closeDriver } from "./neo4jClient.js";
import { ensureSchema } from "./schema.js";

async function migrate() {
  await getDriver().verifyConnectivity();
  const failures = await ensureSchema((line) => console.log(line));
  if (failures.length > 0) {
    console.error(`Migration finished with ${failures.length} failure(s):\n${failures.join("\n")}`);
    process.exitCode = 1;
    return;
  }
  console.log("Migration complete.");
}

migrate()
  .catch((err) => {
    console.error("Migration failed:", err);
    process.exitCode = 1;
  })
  .finally(() => closeDriver());
