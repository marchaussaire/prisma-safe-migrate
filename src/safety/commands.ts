/**
 * The closed list of Prisma commands prisma-safe-migrate may run. Anything else is a bug in this tool,
 * never a user error: the runner calls `assertAllowedPrismaCommand` before every execution.
 */
const ALLOWED_COMMANDS: readonly (readonly string[])[] = [
  ["migrate", "diff"],
  ["migrate", "deploy"],
  ["generate"],
  ["version"],
];

const FORBIDDEN_FLAGS: readonly string[] = ["--accept-data-loss", "--force-reset", "--force"];

export function assertAllowedPrismaCommand(args: readonly string[]): void {
  const allowed: boolean = ALLOWED_COMMANDS.some((command) => command.every((word, index) => args[index] === word));
  if (!allowed) {
    throw new Error(`Internal error: refusing to run "prisma ${args.join(" ")}", not in the closed command list.`);
  }
  const forbidden: string | undefined = args.find((arg) => FORBIDDEN_FLAGS.includes(arg));
  if (forbidden !== undefined) {
    throw new Error(`Internal error: refusing to run Prisma with ${forbidden}.`);
  }
}
