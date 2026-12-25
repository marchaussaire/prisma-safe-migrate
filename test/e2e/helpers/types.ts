import type { PrismaMajor, Provider } from "../../../src/types.ts";

/** Root URLs of the database servers started by the global setup. */
export interface DatabaseServers {
  postgresql: string;
  mysql: string;
}

export interface MatrixEntry {
  prisma: PrismaMajor;
  provider: Provider;
}

export interface ProjectSetup {
  prisma: PrismaMajor;
  provider: Provider;
  /** Models and enums of the schema, without the datasource block. */
  models: string;
}

export interface CliRun {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** The --json document, as far as the tests read it. */
export interface CliJson {
  schemaVersion: number;
  command: string | null;
  status: string;
  exitCode: number;
  migration: CliJsonMigration | null;
  applied: boolean;
  findings: CliJsonFinding[];
  sql: string | null;
  next: string[];
  error: CliJsonError | null;
}

export interface CliJsonMigration {
  name: string;
  directory: string;
  sql: string;
}

export interface CliJsonFinding {
  rule: string;
  severity: string;
  message: string;
  acknowledged: boolean;
  allowTarget: string;
}

export interface CliJsonError {
  message: string;
  details: string | null;
}

export interface Databases {
  main: string;
  shadow: string;
}
