import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { MySqlContainer } from "@testcontainers/mysql";
import type { TestProject } from "vitest/node";
import type { DatabaseServers } from "./helpers/types.ts";

const PASSWORD: string = "secret";
const BOOTSTRAP_DATABASE: string = "bootstrap";

/** Starts one PostgreSQL and one MySQL server for the whole e2e run; each test creates its own databases. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const [postgres, mysql] = await Promise.all([
    new PostgreSqlContainer("postgres:17-alpine").withDatabase(BOOTSTRAP_DATABASE).withPassword(PASSWORD).start(),
    new MySqlContainer("mysql:8.4").withDatabase(BOOTSTRAP_DATABASE).withRootPassword(PASSWORD).start(),
  ]);
  const servers: DatabaseServers = {
    postgresql: postgres.getConnectionUri(),
    mysql: mysql.getConnectionUri(true),
  };
  project.provide("databaseServers", servers);
  return async () => {
    await Promise.all([postgres.stop(), mysql.stop()]);
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    databaseServers: DatabaseServers;
  }
}
