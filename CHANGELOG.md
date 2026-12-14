# Changelog

## 0.7.2 - 2026-12-14

### Changed

- Share one compact load subscription across visible composers with a polling fallback. Release it when the last composer closes.
- Prefer a known Linux listener process when multiple processes share a socket.

## 0.7.1 - 2026-12-09

### Changed

- The plugin appears as Machine Activity in Paseo, the plugin catalog and the README. Existing installations keep their settings, links and update source.

## 0.7.0 - 2026-12-09

### Added

- On Paseo 0.20, choose Meters, History or Rings in the composer widget. The widget shows GPU readings and provides controls for GPU visibility and the refresh interval.
- Overview switches the main chart between CPU, memory, swap, disk and GPUs with 5-minute, 15-minute and 1-hour ranges. The process table supports search, sorting and duplicate grouping.
- Ports & services adds search, reachability filters and Compose groups. Docker groups containers by Compose project and offers separate confirmed cleanup for stopped containers, dangling images, unused images and build cache.

### Fixed

- The macOS daemon finds Homebrew's Docker CLI and recognizes Colima through the active Docker connection.

## 0.6.1 - 2026-12-07

### Changed

- On Paseo 0.20, the composer indicator shares cached metrics with the Machine screen and its details card. The details scroll while the Open Machine button stays in view.
- Concurrent requests share one collection and add one point to the machine's metric history.

## 0.6.0 - 2026-12-04

### Added

- Overview shows per-device GPU use and memory on Apple Silicon, NVIDIA and AMD, plus temperature and power where the Linux driver reports them.

## 0.5.2 - 2026-12-02

### Changed

- Added compatibility coverage for Paseo 0.19.0-beta.1. Existing minimum Paseo versions still apply.

## 0.5.1 - 2026-11-28

### Changed

- Verified Machine Status with the Paseo 0.18 SDK and daemon, including Linux metrics and listening ports.

## 0.5.0 - 2026-11-24

### Added

- The Machine screen and composer pill work on Linux daemons. They show host
  and per-core CPU usage, RAM, swap, disk space and available sensor readings.
  The Overview shows CPU, memory and I/O stalls when the kernel exposes PSI.
- Linux ports and processes are attributed to Paseo agents. The Docker tab
  lists containers and supports their controls and logs. Cache cleanup covers
  known locations in the daemon user's home.

### Fixed

- On macOS, ports visible to `lsof` are included even if `netstat` misses them.

## 0.4.1 - 2026-11-19

### Fixed

- Background agents (Paseo 0.16) and agents in background workspaces count in **Who is using the CPU** and in port attribution. Paseo's default agent list leaves them out, so their processes showed under Paseo or Other processes.
- A background agent gets no load pill: it opens no tab, so it has no composer to show one in.

### Changed

- Paseo 0.16 and 0.17 checked: their daemons load the plugin, and it typechecks and passes its tests against their SDKs. The one breaking change in 0.16, the removed `agent.turn.after.timeline` field, is one this plugin never read.
- Development toolchain updated (Vite, Vitest, TanStack Query, semver).

## 0.4.0 - 2026-11-08

### Fixed

- The pill showed CPU as load average per core, which has no ceiling: a machine with 659 threads queued on 8 cores read "6337%". The pill, its card and the Machine tab now show utilisation from the kernel's tick counters, 0 to 100%, the figure Activity Monitor shows. Load stays visible as threads per core.
- Explain called a long-running process that had just become busy "held 99% CPU well past startup". It now compares the current rate with the process's CPU time over its whole life: Finder at 99% with an average of 5% over three days reads as a recent burst, busy for at most 3 h 53 min.
- Ports and services named no agent when Paseo started it through a launcher such as `node`, because matching went by binary name. Agents are now matched by the `PASEO_AGENT_ID` in their environment first.

### Added

- **Who is using the CPU**, in the pill's card and on the Overview: each agent, Paseo, macOS and other processes, in cores. A process belongs to the agent whose `PASEO_AGENT_ID` it or an ancestor carries, so helpers an agent left running outside its process tree still count. Only that id is read from a process environment.
- Per-core bars in the CPU detail, with efficiency and performance cores apart on Apple Silicon (from `ioreg`), and a line that reads the pattern: one pinned core, background work on the efficiency cores, or a saturated machine.
- An **AVG** column in the process table: CPU time over the process's whole life.
- Agent tools on Paseo 0.14 and newer: `machine_status` (the machine's state, the calling agent's own cores, who else uses the CPU, one line of guidance) and `machine_explain_process` (the Explain verdict for a PID). Older daemons get no tools; an error in the hook leaves the agent's start untouched.

### Changed

- The README opens with a banner in the style of the author's other plugins, generated by `npm run banner` from the plugin's own palette and formatters.

## 0.3.3 - 2026-11-04

### Changed

- The README and the plugin directory listing link to the author's other Paseo plugins.

## 0.3.2 - 2026-11-01

### Fixed

- The load pill follows agents across a dropped connection. Paseo 0.15 no longer sets a plugin up again when it reconnects, so an agent created while the app was away got no pill until it next changed, and one removed meanwhile kept its pill. The pill also reads agents beyond the first 200, and asks for a new observation when Paseo drops one.

## 0.3.1 - 2026-10-27

### Changed

- Paseo 0.14 checked, including its betas: a 0.14 daemon loads the plugin, and the plugin typechecks and passes its tests against the 0.14 SDK. 0.14 changes only the server half of the SDK, in hooks and agent tools this plugin does not use, so the plugin itself did not need changes.

## 0.3.0 - 2026-10-26

### Added

- A plugin icon, a gauge, which the Paseo plugin directory shows on the listing. The manifest declares it as `assets/icon.png`, and the package check fails when the tarball lacks the icon the manifest names.

### Changed

- Requires Paseo 0.11 or newer, on the daemon and in the app. Paseo 0.8 to 0.10 and the 0.11.0 betas refuse a manifest with an `icon` field. Those versions can stay on 0.2.3: `paseo plugin add dutchakdev/paseo-plugin-machine-status --ref v0.2.3`.

## 0.2.3 - 2026-10-22

### Changed

- The README opens with a screenshot of the Machine screen, and its install section lists
  the plugin directory, npm and GitHub sources by Paseo version.

### Fixed

- Removing a Docker image from the Docker tab failed with an RPC rejection, because the
  daemon never registered its handler. A test now fails for any client action without a
  handler, which also caught this one.
- Docker actions take only the hex ids the plugin itself lists. An id that Docker would
  read as an option, such as `--force`, is refused before any command runs.

## 0.2.2 - 2026-10-22

### Changed

- Paseo 0.13 checked, including its betas: a 0.13 daemon loads the plugin, and the plugin typechecks and passes its tests against the 0.13 SDK. The plugin keeps importing UI from `@getpaseo/plugin/client/react-native`, which 0.13 deprecates in favor of `client/ui` but still serves; only the old path works on every supported app from 0.8.

## 0.2.1 - 2026-10-17

### Changed

- Paseo 0.12 checked, including its betas: a 0.12 daemon loads the plugin, and the plugin typechecks and passes its tests against the 0.12 SDK. The plugin itself did not need changes.

## 0.2.0 - 2026-10-15

### Added

- On Paseo 0.11 and newer, ⌘K offers "Machine: ports & services" and "Machine: Docker",
  which open the Machine screen on that tab. The tab is part of the screen's link, so
  reload and back keep it.

### Changed

- On Paseo 0.11 and newer, Machine is a screen with a sidebar header item, the API that
  replaced surfaces. Paseo 0.8 to 0.10 keep the surface and sidebar item they had.
  Both use the id `main`, so saved links open the same screen after an upgrade.
- The npm package includes `OVERVIEW.md`, which the Paseo plugin directory shows on the
  plugin's page.
- npm releases are published from GitHub Actions with provenance, so you can trace a
  package version to the commit and workflow that built it.

## 0.1.1 - 2026-10-05

### Added

- A load pill beside every agent's composer shows CPU load and memory pressure from one
  shared poll. Pressing it opens a compact card with both readings and their trend, the
  top CPU processes, and the development ports held by agents; **Open Machine** leads to
  the full screen.
- Published to npm as `paseo-plugin-machine-status`.

### Changed

- Requires Paseo 0.8 or newer: the plugin is split into `index.server.ts` and
  `index.client.tsx` runtime entries, and the manifest declares `requirements.paseo`.
  Paseo 0.9, 0.10 and 0.11 are supported.
- The pill, the card and the dashboard share one set of severity thresholds, so the same
  memory pressure no longer reads High in one place and OK in another.

### Fixed

- Starting Docker Desktop and reading a container's logs from the Docker tab failed with
  an RPC rejection, because neither handler was registered.

## 0.1.0 - 2026-08-28

### Added

- The Machine dashboard for macOS daemons: CPU, memory, swap, disk, battery and thermal
  state, with what cannot be measured reported as such rather than estimated.
- Ports and services: listening ports classified by the executable's path, and
  background processes attributed to the agent that started them through the process
  tree.
- Docker containers with start, stop and logs; cache cleanup with a plan before anything
  is removed; stopping a process with guards on PIDs and paths.
