import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { SafeMigrateError } from "../errors.ts";
import type { PrismaInstallation, PrismaMajor } from "../types.ts";

interface PrismaPackageJson {
  version: string;
  bin: Record<string, string>;
}

const SUPPORTED_MAJORS: readonly PrismaMajor[] = [6, 7];

/** Finds the Prisma CLI installed in the project (never a bundled or global one). */
export function resolvePrismaInstallation(projectDir: string): PrismaInstallation {
  const packageJsonPath: string | null = findPackageJson(projectDir, "prisma");
  if (packageJsonPath === null) {
    throw new SafeMigrateError(
      "config",
      `Prisma is not installed in ${projectDir}. Install it in the project (npm install --save-dev prisma).`,
      null,
    );
  }
  // Real path, like Node's own resolution: Prisma's dependencies are found from where it really lives
  // (pnpm, workspaces and symlinked installs).
  const packageDir: string = realpathSync(dirname(packageJsonPath));
  const packageJson: PrismaPackageJson = JSON.parse(
    readFileSync(join(packageDir, "package.json"), "utf8"),
  ) as PrismaPackageJson;
  const binPath: string | undefined = packageJson.bin.prisma;
  if (binPath === undefined) {
    throw new SafeMigrateError("config", `The installed prisma package (${packageDir}) has no "prisma" binary.`, null);
  }
  return {
    entry: join(packageDir, binPath),
    packageDir,
    version: packageJson.version,
    major: supportedMajor(packageJson.version),
  };
}

/**
 * Looks for `<name>/package.json` along Node's resolution paths from `fromDir`. Reading the file directly
 * avoids `require.resolve`, which fails on packages whose `exports` field hides package.json.
 */
export function findPackageJson(fromDir: string, name: string): string | null {
  const request: string = `${name}/package.json`;
  const paths: string[] | null = createRequire(join(fromDir, "package.json")).resolve.paths(request);
  if (paths === null) {
    return null;
  }
  const found: string | undefined = paths.map((path) => join(path, request)).find((candidate) => existsSync(candidate));
  return found === undefined ? null : found;
}

function supportedMajor(version: string): PrismaMajor {
  const major: number = Number(version.split(".")[0]);
  const supported: PrismaMajor | undefined = SUPPORTED_MAJORS.find((candidate) => candidate === major);
  if (supported !== undefined) {
    return supported;
  }
  if (major >= 8) {
    throw new SafeMigrateError(
      "config",
      `Prisma ${version} is installed. Prisma 8 removed \`prisma migrate dev\` and ships its own migration ` +
        "workflow (prisma migration plan, prisma db migrate): prisma-safe-migrate supports Prisma 6 and 7.",
      null,
    );
  }
  throw new SafeMigrateError(
    "config",
    `Prisma ${version} is installed: prisma-safe-migrate supports Prisma 6 and 7.`,
    null,
  );
}
