# Developing piclaw add-ons

This guide covers how to create, test, and publish an extension for [piclaw](https://github.com/rcarmo/piclaw).

---

## Quick start

> **Install-path rule:** first-party `piclaw-addons` must install via **public GitHub-hosted tarball URLs** from `catalog.json`.
> Do **not** change docs, generated catalog entries, or runtime integration back to npmjs.org package specs or authenticated GitHub Packages reads.
> Runtime install/remove must remain zero-auth.


```bash
# 1. Create your addon directory
mkdir -p addons/my-addon/skills/my-skill

# 2. Write your entry point, package.json, and skill
# 3. Sync the catalog
bun run sync:catalog

# 4. Validate the repository contracts
bun install --frozen-lockfile
bun run check:catalog
bun run typecheck:earendil-compat
bun run test:earendil-compat
# Prepare a disposable dependency root, then follow “Standalone import test” below.
bun pm pack --dry-run

# 5. Commit on a feature branch and open a pull request
git switch -c feat/my-addon
git add addons/my-addon package.json catalog.json
git commit -m "feat: add my-addon"
git push -u origin feat/my-addon
gh pr create
```

---

## Addon structure

> **Important:** standalone add-on packages must be self-contained.
> If an add-on is published as its own npm package (for example `@rcarmo/piclaw-addon-portainer`), it must not rely on repo-root files outside its package directory at runtime. Do not import `../../lib/compat/*` from a published standalone package unless those files are vendored into that package.

```
addons/<slug>/
├── index.ts          # Runtime entry point (default export)
├── web/
│   └── index.ts      # Optional browser-side settings pane / web entry
├── package.json      # Package manifest
├── skills/           # Optional: agent skills
│   └── my-skill/
│       └── SKILL.md
└── *.ts              # Supporting modules
```

---

## Entry point

The default export is a function that receives the `ExtensionAPI`:

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const baseDir = dirname(fileURLToPath(import.meta.url));

export default function myAddon(pi: ExtensionAPI) {
  // Register skills for agent discovery
  pi.on("resources_discover", () => ({
    skillPaths: [join(baseDir, "skills", "my-skill", "SKILL.md")],
  }));

  // Register a tool
  pi.registerTool({
    name: "my_tool",
    label: "my_tool",
    description: "What this tool does.",
    parameters: MyToolSchema,
    async execute(_toolCallId, params, _signal, _update, ctx) {
      return { content: [{ type: "text", text: "result" }] };
    },
  });
}
```

---

## package.json

```json
{
  "name": "@rcarmo/piclaw-addon-<slug>",
  "version": "0.1.0",
  "description": "One-line description",
  "type": "module",
  "main": "index.ts",
  "piclaw": {
    "type": "extension",
    "compatibleVersions": ">=2.0.0",
    "tags": ["relevant", "tags"]
  },
  "pi": {
    "extensions": ["index.ts"],
    "web": {
      "entries": ["web/index.ts"]
    },
    "skills": ["skills"]
  },
  "peerDependencies": {
    "@earendil-works/pi-coding-agent": "*",
    "@sinclair/typebox": "*"
  },
  "keywords": ["piclaw", "piclaw-addon"],
  "license": "MIT"
}
```

| Field | Required | Notes |
|---|---|---|
| `name` | ✓ | `@rcarmo/piclaw-addon-<slug>` |
| `version` | ✓ | Bump on every functional change |
| `description` | ✓ | Shown in the catalog and web UI |
| `piclaw.type` | ✓ | `"extension"` or `"skill"` |
| `piclaw.compatibleVersions` | ✓ | Actual supported Piclaw Core range (semver). `sync:catalog` republishes it in `catalog.json`; Piclaw Core decides compatibility from it and does not pin add-on versions. Raise it when the add-on starts relying on a newer Core |
| `piclaw.tags` | ✓ | Categorisation for search and display |
| `pi.extensions` | ✓ | Entry points — usually `["index.ts"]` |
| `peerDependencies` | ✓ | Must declare imported Pi core packages (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-ai`, `@earendil-works/pi-tui`) plus `@sinclair/typebox` when imported |


---

## Skills

A skill teaches the agent *when and how* to use your tools:

```
addons/<slug>/skills/<skill-name>/SKILL.md
```

Front matter:
```yaml
---
name: my-skill
description: What this skill teaches the agent
distribution: public
---
```

Register skills via `resources_discover`:
```ts
pi.on("resources_discover", () => ({
  skillPaths: [join(baseDir, "skills", "my-skill", "SKILL.md")],
}));
```

---

## Extension API reference

| Capability | Method |
|---|---|
| Register tools | `pi.registerTool({ name, parameters, execute })` |
| Lifecycle hooks | `pi.on("before_agent_start", fn)` |
| Resource discovery | `pi.on("resources_discover", fn)` |
| Interactive UI | `ctx.ui.select()`, `.confirm()`, `.input()` |
| Progress | `ctx.ui.setWorkingMessage(text)` |
| Status | `ctx.ui.setStatus(key, text)` |
| Widgets | `ctx.ui.setWidget(key, content, options)` |
| Toasts | `ctx.ui.notify(message, type)` |

### Tool call summaries

Every active tool must declare an add-on-owned, pure synchronous `callSummary(args)` provider. Keep formatting and safe-field selection in the package’s `summary.ts`, then attach it with the self-contained `toolCallSummary()` spread helper. Use the same metadata in legacy and native factories. Do not rely on a Core tool-name dictionary or a global status-hint registration for timeline captions.

The callback receives readonly argument data, has no execution/session context, and returns detail text only. Never read services, configuration or keychain, start async work, mutate arguments, or serialise bodies/credentials/typed text. Core provides generic text validation, clipping and fallback.

See [the full contract](documentation/tool-call-summaries.md). Run `bun run sync:tool-summary-helpers --write`, `bun run typecheck:tool-summaries` and `bun test tool-call-summaries.test.ts`. Bump changed package versions and include formatter/helper files in standalone package allowlists. Retired packages stay byte-identical.

### Tool parameters

Use `@sinclair/typebox`. Represent closed string choices as `Type.String({ enum: [...] })`; avoid literal unions because some provider schema dialects reject them:

```ts
import { Type } from "@sinclair/typebox";

const Params = Type.Object({
  action: Type.String({ enum: ["get", "list"] }),
  id: Type.Optional(Type.String()),
});
```

### KV storage

Persist config or state:

```ts
import { createExtensionStorage } from "./compat/extension-kv.js";

const kv = createExtensionStorage("my-addon");
kv.set("config", value, "chat", chatJid);   // per-chat
kv.set("prefs", value, "global");            // cross-chat
```

### Settings panes and direct config API

For add-ons that expose a **Settings** pane:

#### Runtime side

Register config handlers directly from the runtime entry using the global registrar exposed by piclaw:

```ts
const registerAddonConfigApi = globalThis.__piclaw_registerAddonConfigApi;

registerAddonConfigApi?.("my-addon", "config", {
  get: async () => loadConfig(),
  set: async (payload) => {
    const next = saveConfig(payload);
    return { ok: true, config: next };
  },
}, import.meta.dir);
```

#### Browser side

Use the browser globals provided by piclaw and fetch the authenticated local config API:

```ts
const API = "/agent/addons/api/my-addon";
const preactHtm = globalThis.__piclawPreactHtm || globalThis.__piclawPreact;

await fetch(`${API}/config`);
await fetch(`${API}/config`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ enabled: true }),
});
```

Use `/agent/keychain` only for secrets. Do **not** build new settings panes around internal slash commands.

---

## Testing

Unit tests must retain the repository and test-directory `bunfig.toml` preloads. Each run isolates workspace, database, home, Pi profile and temporary directories before add-on imports; inherited production credentials are removed. New test directories need their own preload (checked automatically). Browser tests require an explicit disposable `PICLAW_E2E_URL`, `PICLAW_E2E_DISPOSABLE=1`, and test-only `PICLAW_E2E_INTERNAL_SECRET` if authentication is enabled. Never use the active instance as an implicit test target.

`prepare-addon-test-instance.ts` always creates a fresh temporary workspace and prints its paths. It never installs into inherited `PICLAW_WORKSPACE`. Preserve that prepared directory until the disposable runtime is stopped; remove only the printed owned root afterwards.

### Standalone import test

After the frozen root install, acquire the standalone dependency graphs in a separate preparation step. Use a fresh directory owned by this test run:

```bash
fixture_root=$(mktemp -d "${TMPDIR:-/tmp}/standalone-imports.XXXXXX")
bun run scripts/prepare-standalone-imports.ts "$fixture_root"
PICLAW_STANDALONE_FIXTURES="$fixture_root" bun test standalone-import.test.ts
```

Preparation uses the test consumer's host pins and records the resolved lock hash for each graph. The test copies current candidate sources and imports them outside the repository. It rejects missing or stale fixtures instead of resolving dependencies inside the test. The Restic-only check needs no standalone dependency installation. Remove the owned fixture when done; do not point preparation at an existing profile or reuse it after dependency changes.

### Compatibility checks

```bash
bun run typecheck:earendil-compat
bun run test:earendil-compat
bun pm pack --dry-run
```

For browser-level add-on changes, run `bun run addon:e2e`; use `bun run addon:e2e:all` for the complete add-on matrix.

### Catalog validation

```bash
bun run check:catalog
```

### UI screenshot workflow (recommended)

For add-ons with a settings pane or other meaningful web UI, contributors should capture a screenshot from the **microVM test instance** and commit it alongside the add-on docs.

Recommended flow:

1. deploy/test on the microVM using the `microvm-ui-test` skill
2. prepare the microVM as a **clean screenshot fixture** for the target add-on:
   - prefer a temporary **overlayfs** mount for the microVM add-on directory instead of destructive copy/delete cycles
   - install or expose only the target add-on in that overlay
   - if `cheapskate` is installed for general testing, remove it **before** the screenshot so it does not clutter the settings nav
3. capture the UI with the shared script:
   ```bash
   cd /workspace/piclaw-addons
   PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
     bun run scripts/capture-addon-settings-screenshot.ts \
     --url http://192.168.1.78:8080 \
     --pane "<Pane Label>" \
     --out addons/<slug>/assets/settings-pane-microvm.png
   ```
4. reference the screenshot from `addons/<slug>/README.md`
5. reinstall `cheapskate` after the screenshot pass so the microVM remains ready for testing
6. prefer at least one screenshot for settings-pane add-ons; for non-UI add-ons, screenshots are optional

Store screenshots under `addons/<slug>/assets/` when possible so the README can reference them with a stable relative path.

---

## Publishing

### What happens in CI

1. `validate-metadata` runs on pull requests and pushes to `main`; it checks generated metadata and Earendil compatibility.
2. `sync-catalog` runs on `main` after add-on or catalog-script changes and may update both `catalog.json` and root `package.json`.
3. `build + deploy` runs on `main` after add-on, catalog, asset, or build changes and publishes the GitHub Pages site and public `.tgz` files.
4. `publish` runs on `main` for version-bumped add-on manifests and mirrors packages to GitHub Packages for archival or alternate use.

### Manual sync

```bash
bun run sync:catalog    # regenerate
bun run check:catalog   # validate only (exits 1 if out of sync)
```

### After syncing

Add `owner` and `contributors` to your new entry in `catalog.json` — these fields are hand-managed and preserved by the sync script but cannot be generated automatically:

```json
"owner": { "login": "yourname", "url": "https://github.com/yourname" },
"contributors": []
```

---

## Conventions

- Slug: lowercase kebab-case (`proxmox`, `dev-tools`, `kanban-board-widget`)
- One extension entry point per addon
- Peer deps only — never bundle imported Pi core packages (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-ai`, `@earendil-works/pi-tui`)
- Never import from piclaw runtime internals
- `lib/compat/` is for in-repo development only — published packages must vendor any shims they need
- Browser-side settings panes must use the **direct backend add-on config API** (`/agent/addons/api/<addon>/<action>`) and secrets should still go through `/agent/keychain`
- Runtime-side settings/config handlers should register via `globalThis.__piclaw_registerAddonConfigApi(...)` at module load time so the web pane does not depend on slash commands
- Test Settings panes against current Classic. Keep a standalone legacy-host fixture when the package supports older hosts; do not import the retired Visual frontend in current-core fixtures.
- Slash-command config bridges are legacy fallback only; do not add new settings-pane code that relies on `/addon-config-get` / `/addon-config-set`
- Settings-pane add-ons should include at least one committed README screenshot captured from the microVM test instance when the UI meaningfully changes
- For screenshot capture runs, use the microVM as a clean fixture: prefer overlayfs, expose the target add-on only, keep `cheapskate` out of the actual screenshot, then reinstall or restore `cheapskate` afterward
- Skills go in `skills/<name>/SKILL.md`
- Bump version for every functional change
- Never change the files of a published version. Piclaw pins installed add-on bytes per version, so in-place edits break existing installations; publish a new version instead
- Deprecate an add-on in `deprecated-addons.json` (reason, last version and `sourceSha256` from `addonSourceDigest`), never in its `package.json`. Deprecated add-ons leave the catalogue and aggregate loader but keep their versioned archive; catalogue checks fail if their files change
- Run `sync:catalog` after every `package.json` edit
- Catalog install entries for first-party add-ons must stay `kind: "tarball"` with public `https://rcarmo.github.io/piclaw-addons/packages/...tgz` URLs

## Git workflow

- **Always use pull requests** — never commit directly to `main`
- Create a feature branch, commit, push, and open a PR via `gh pr create`
- Wait for the user to approve or say "merge" before merging
- Use `gh pr merge --merge --delete-branch` to merge and clean up
- PR descriptions should include: summary, what changed, test results
- One logical change per PR; don't bundle unrelated work

### Worktrees

- Use `git worktree add` for parallel work instead of switching branches in the main checkout
- After merging a PR, remove the worktree (`git worktree remove <path>`) and confirm cleanup with `git worktree list`
- Before starting new work, run `git worktree list` and prune any stale/orphaned worktrees (`git worktree prune`)
- Never leave merged-branch worktrees lying around
