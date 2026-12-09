import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { tryRun } from "./exec";

/** GUI-launched macOS daemons may not inherit the user's Homebrew PATH. */
export async function findDockerCli(): Promise<string | null> {
  if (process.platform !== "darwin") return "docker";
  const directories = new Set([
    ...(process.env.PATH ?? "").split(delimiter).filter(isAbsolute),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(homedir(), ".docker", "bin"),
    "/Applications/Docker.app/Contents/Resources/bin",
  ]);
  for (const directory of directories) {
    const cli = join(directory, "docker");
    try {
      if (!(await stat(cli)).isFile()) continue;
      await access(cli, constants.X_OK);
      return cli;
    } catch {
      // This install location has no usable Docker executable.
    }
  }
  return null;
}

export async function requireDockerCli(): Promise<string> {
  const cli = await findDockerCli();
  if (!cli) throw new Error("The Docker CLI was not found on the Paseo host.");
  return cli;
}

export async function tryDocker(args: string[], timeout: number): Promise<string | null> {
  const cli = await findDockerCli();
  return cli ? tryRun(cli, args, timeout) : null;
}
