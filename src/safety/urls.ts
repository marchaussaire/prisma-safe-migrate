import { SafeMigrateError } from "../errors.ts";

/** Hosts considered local without `--allow-host`: the only built-in list of the tool, a protection. */
const LOCAL_HOSTNAMES: readonly string[] = ["localhost", "::1", "[::1]"];
const LOOPBACK_IPV4_PREFIX: string = "127.";
const SOCKET_PARAMETERS: readonly string[] = ["host", "socket"];
const DEFAULT_PORTS: Record<string, string> = {
  "postgresql:": "5432",
  "postgres:": "5432",
  "mysql:": "3306",
};

/** Hides the password of a connection URL, for messages. */
export function redactUrl(url: string): string {
  if (url.startsWith("file:")) {
    return url;
  }
  const parsed: URL = parseUrl(url, "database URL");
  if (parsed.password !== "") {
    parsed.password = "***";
  }
  return parsed.toString();
}

/** Throws a `refused` error unless the database behind `url` is local or its host was explicitly allowed. */
export function assertLocalDatabase(url: string, label: string, allowedHosts: readonly string[]): void {
  if (url.startsWith("file:")) {
    return;
  }
  const parsed: URL = parseUrl(url, label);
  if (usesUnixSocket(parsed)) {
    return;
  }
  const hostname: string = parsed.hostname.toLowerCase();
  if (LOCAL_HOSTNAMES.includes(hostname) || hostname.startsWith(LOOPBACK_IPV4_PREFIX)) {
    return;
  }
  if (allowedHosts.map((host) => host.toLowerCase()).includes(hostname)) {
    return;
  }
  throw new SafeMigrateError(
    "refused",
    `The ${label} (${redactUrl(url)}) is not local. prisma-safe-migrate only touches local databases. ` +
      `If this host is a local service (e.g. a Docker Compose service), allow it with --allow-host ${hostname}.`,
    null,
  );
}

/** Throws a `refused` error when the shadow database is the main database: Prisma resets the shadow database. */
export function assertDistinctDatabases(mainUrl: string, shadowUrl: string): void {
  if (databaseIdentity(mainUrl) === databaseIdentity(shadowUrl)) {
    throw new SafeMigrateError(
      "refused",
      `The shadow database is the main database (${redactUrl(mainUrl)}). Prisma resets the shadow database: ` +
        "configure a dedicated, throwaway database as shadow database.",
      null,
    );
  }
}

function databaseIdentity(url: string): string {
  if (url.startsWith("file:")) {
    return url;
  }
  const parsed: URL = parseUrl(url, "database URL");
  const port: string = parsed.port !== "" ? parsed.port : portFor(parsed.protocol);
  const socket: string = SOCKET_PARAMETERS.map((name) => parsed.searchParams.get(name))
    .filter((value) => value !== null)
    .join(",");
  return `${parsed.hostname.toLowerCase()}|${port}|${parsed.pathname}|${socket}`;
}

function portFor(protocol: string): string {
  const port: string | undefined = DEFAULT_PORTS[protocol];
  if (port === undefined) {
    throw new SafeMigrateError("config", `Unsupported database URL protocol "${protocol}".`, null);
  }
  return port;
}

function usesUnixSocket(parsed: URL): boolean {
  return SOCKET_PARAMETERS.some((name) => parsed.searchParams.get(name)?.startsWith("/") === true);
}

function parseUrl(url: string, label: string): URL {
  if (!URL.canParse(url)) {
    throw new SafeMigrateError("config", `The ${label} is not a valid URL.`, null);
  }
  return new URL(url);
}
