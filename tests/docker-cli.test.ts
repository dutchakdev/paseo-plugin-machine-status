import { access, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Stats } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findDockerCli } from "../server/docker-cli";
import { controlEngineHandler, engineForSocket, pruneDockerHandler, readDockerHandler } from "../server/docker";
import { run, tryRun } from "../server/exec";

vi.mock("node:fs/promises", () => ({ access: vi.fn(), realpath: vi.fn(), stat: vi.fn() }));
vi.mock("../server/exec", () => ({ run: vi.fn(), tryRun: vi.fn() }));

const homebrewDocker = "/opt/homebrew/bin/docker";
const colimaHome = join(homedir(), ".colima");
const colimaSocket = join(colimaHome, "default", "docker.sock");

describe.skipIf(process.platform !== "darwin")("Docker on macOS", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("PATH", "/usr/bin:/bin");
    vi.stubEnv("DOCKER_CONTEXT", "");
    vi.stubEnv("DOCKER_HOST", "");
    vi.stubEnv("COLIMA_HOME", "");
    vi.mocked(stat).mockImplementation(async (path) => {
      if (path === homebrewDocker) return { isFile: () => true } as Stats;
      throw new Error("ENOENT");
    });
    vi.mocked(access).mockResolvedValue(undefined);
    vi.mocked(realpath).mockImplementation(async (path) => String(path));
  });

  afterEach(() => vi.unstubAllEnvs());

  it("finds the Homebrew CLI when the daemon PATH omits Homebrew", async () => {
    expect(await findDockerCli()).toBe(homebrewDocker);
    expect(access).toHaveBeenCalledWith(homebrewDocker, expect.any(Number));
  });

  it("reads the active Colima engine and its Docker inventory", async () => {
    vi.mocked(tryRun).mockImplementation(async (_cli, args) => {
      if (args[0] === "context") return args[1] === "show" ? "colima\n" : `unix://${colimaSocket}\n`;
      if (args[0] === "version") return "29.5.2\n";
      if (args[0] === "--context" && args[2] === "ps") return "abcdef123456\tweb\tnginx\trunning\tUp 2 hours\t\tstack\tweb";
      return "";
    });
    const result = await readDockerHandler();
    expect(result.engine).toEqual({ state: "running", app: "Colima", version: "29.5.2", canManageService: false });
    expect(result.available).toBe(true);
    expect(result.containers[0]?.name).toBe("web");
    expect(result.containers[0]?.composeProject).toBe("stack");
    expect(vi.mocked(tryRun).mock.calls.every(([command]) => command === homebrewDocker)).toBe(true);
    expect(result.targetToken).toMatch(/^[a-f0-9]{64}$/);
    vi.stubEnv("DOCKER_HOST", "unix:///var/run/docker.sock");
    expect(await pruneDockerHandler({ target: "unused-images", targetToken: result.targetToken })).toEqual({
      ok: false, reclaimedBytes: 0, error: "Docker context changed. Refresh before confirming cleanup again.",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("keeps desktop lifecycle actions away from an explicit Colima socket", async () => {
    vi.stubEnv("DOCKER_HOST", `unix://${colimaSocket}`);
    expect(await controlEngineHandler({ action: "quit" })).toEqual({
      ok: false,
      error: "Manage Colima on the host.",
    });
    expect(tryRun).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});

it("recognizes a Colima profile socket without matching unrelated paths", () => {
  expect(engineForSocket(colimaSocket, homedir(), colimaHome)).toBe("Colima");
  expect(engineForSocket(colimaHome + "-other/default/docker.sock", homedir(), colimaHome)).toBeNull();
});
