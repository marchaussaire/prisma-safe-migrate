/**
 * Starts throwaway PostgreSQL, MySQL and MariaDB containers for local development and fixture
 * generation, writes their connection URLs to tmp/dev-databases.json, and stops them on Ctrl+C.
 *   npm run dev:databases
 * The URLs use the root (superuser) account, so Prisma can create and drop shadow databases.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { MySqlContainer } from "@testcontainers/mysql";
import { MariaDbContainer } from "@testcontainers/mariadb";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedMySqlContainer } from "@testcontainers/mysql";
import type { StartedMariaDbContainer } from "@testcontainers/mariadb";

interface DevDatabaseUrls {
  postgresql: string;
  mysql: string;
  mariadb: string;
}

const OUTPUT_DIR: string = "tmp";
const OUTPUT_FILE: string = `${OUTPUT_DIR}/dev-databases.json`;
const DATABASE_NAME: string = "app";
const PASSWORD: string = "secret";
const KEEP_ALIVE_INTERVAL_MS: number = 2 ** 30;

async function main(): Promise<void> {
  const [postgres, mysql, mariadb]: [StartedPostgreSqlContainer, StartedMySqlContainer, StartedMariaDbContainer] =
    await Promise.all([
      new PostgreSqlContainer("postgres:17-alpine").withDatabase(DATABASE_NAME).withPassword(PASSWORD).start(),
      new MySqlContainer("mysql:8.4").withDatabase(DATABASE_NAME).withRootPassword(PASSWORD).start(),
      new MariaDbContainer("mariadb:11.8").withDatabase(DATABASE_NAME).withRootPassword(PASSWORD).start(),
    ]);

  const urls: DevDatabaseUrls = {
    postgresql: postgres.getConnectionUri(),
    mysql: mysql.getConnectionUri(true),
    mariadb: mariadb.getConnectionUri(true),
  };
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(OUTPUT_FILE, `${JSON.stringify(urls, null, 2)}\n`);
  console.log(`Databases ready, URLs written to ${OUTPUT_FILE}:`);
  console.log(JSON.stringify(urls, null, 2));

  // Signal listeners do not keep Node alive: without this timer the process would exit here and
  // testcontainers would remove the containers.
  const keepAlive: NodeJS.Timeout = setInterval(() => undefined, KEEP_ALIVE_INTERVAL_MS);
  await new Promise<void>((resolve) => {
    process.once("SIGINT", () => resolve());
    process.once("SIGTERM", () => resolve());
  });
  clearInterval(keepAlive);
  console.log("Stopping containers…");
  await Promise.all([postgres.stop(), mysql.stop(), mariadb.stop()]);
}

await main();
