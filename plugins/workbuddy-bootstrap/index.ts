// workbuddy-bootstrap: a local patch layer for workbuddy2opencode.
//
// workbuddy2opencode 0.2.1 targets the opencode 2.x plugin API but has three
// defects that keep its providers from working end to end:
//
//   1. src/v2.ts calls `providers.update(id, ...)` and never `providers.add`.
//      In the 2.x API `update` only edits an existing provider, so nothing
//      appears in /api/provider and the model transforms have no host.
//   2. The CN browser-login callback calls `pollPluginCredential(state, base)`
//      without the region's `storeName`, so a CN login writes the *intl*
//      credential file, clobbering it and leaving CN unauthenticated.
//   3. The package lives under a content-hashed cache directory
//      (~/.cache/opencode/npm/workbuddy2opencode@latest/<hash>/...), so any
//      hardcoded import path breaks on the next plugin update.
//
// This plugin is loaded next to the official package and repairs all three
// from the outside. It does not patch the package, so `opencode plugin
// update` keeps working.

import { copyFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import { join } from "node:path"
import { Plugin, Provider } from "@opencode/plugin"

const SDK_PACKAGE = "aisdk:workbuddy2opencode"
const INTL_PROVIDER = "workbuddy"
const CN_PROVIDER = "workbuddy-cn"

const INTL_STORE = "workbuddy-auth.json"
const CN_STORE = "workbuddy-cn-auth.json"

const INSTANCES = [
  { id: INTL_PROVIDER, name: "WorkBuddy AI" },
  { id: CN_PROVIDER, name: "WorkBuddy AI (CN)" },
] as const

function log(message: string): void {
  // The host prints plugin setup output; keep it to real problems.
  process.stderr.write(`[workbuddy-bootstrap] ${message}\n`)
}

/** ~/.config/opencode, honouring XDG_CONFIG_HOME like the host does. */
function configDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  const base = xdg && xdg !== "" ? xdg : join(homedir(), ".config")
  return join(base, "opencode")
}

function storePath(name: string): string {
  return join(configDir(), name)
}

/**
 * Fix #3: locate the official package without hardcoding a cache hash.
 *
 * The host resolves plugins from ~/.cache/opencode/npm/<pkg>@<tag>/<hash>/
 * node_modules/<pkg>. A plain resolve works when the package is linked or
 * globally installed; otherwise we scan the cache and keep the entry whose
 * `dist/index.js` is newest, which is the one the host itself just loaded.
 */
export function resolveWorkBuddyEntry(): string | undefined {
  const req = createRequire(join(configDir(), "opencode.json"))
  try {
    const resolved = req.resolve("workbuddy2opencode")
    if (existsSync(resolved)) return resolved
  } catch {
    /* fall through to the cache scan */
  }

  const cacheRoot = join(homedir(), ".cache", "opencode", "npm")
  if (!existsSync(cacheRoot)) return undefined

  const entries: string[] = []
  for (const name of readdirSync(cacheRoot)) {
    if (!name.startsWith("workbuddy2opencode@")) continue
    const tagDir = join(cacheRoot, name)
    let hashes: string[] = []
    try {
      hashes = readdirSync(tagDir)
    } catch {
      continue
    }
    for (const hash of hashes) {
      const entry = join(tagDir, hash, "node_modules", "workbuddy2opencode", "dist", "index.js")
      if (existsSync(entry)) entries.push(entry)
    }
  }
  // Prefer the most recently modified copy: the host loads the freshest one.
  return entries
    .sort((a, b) => statMtime(a) - statMtime(b))
    .at(-1)
}

function statMtime(file: string): number {
  try {
    return statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/**
 * Fix #2: make sure both hosts get a provider. `add` only when absent, so a
 * host that already has them keeps its own definition.
 */
async function ensureProviders(ctx: {
  provider: {
    transform: (
      fn: (editor: {
        get: (id: string) => unknown
        add: (input: unknown) => void
      }) => void,
    ) => unknown
  }
}): Promise<void> {
  await ctx.provider.transform((editor) => {
    for (const instance of INSTANCES) {
      if (editor.get(instance.id)) continue
      const info = {
        ...Provider.Info.empty(Provider.ID.make(instance.id)),
        name: instance.name,
        activation: "enabled" as const,
        package: SDK_PACKAGE,
        integrationID: instance.id,
        headers: {},
        body: {},
      }
      try {
        editor.add({ info, models: [] })
      } catch {
        // Another plugin may have added it between get() and add().
      }
    }
  })
}

function readStore(file: string): { credential?: { domain?: string } } | undefined {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as {
      credential?: { domain?: string }
    }
    return parsed && typeof parsed.credential === "object" ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Fix #1: the CN browser login writes the intl store because the upstream
 * callback omits `storeName`. Give CN its own copy so it can authenticate.
 *
 * Rules, in order:
 *   - no intl store                 -> nothing to copy
 *   - CN store already present      -> leave it alone (the user's own login wins)
 *   - CN store missing              -> copy the intl credential
 *
 * Only intl -> CN is ever copied, so the intl credential is never at risk.
 */
export function repairCnStore(): "copied" | "skipped" | "no-source" {
  const intl = storePath(INTL_STORE)
  const cn = storePath(CN_STORE)
  if (!existsSync(intl) || !readStore(intl)) return "no-source"
  if (existsSync(cn)) return "skipped"
  try {
    copyFileSync(intl, cn)
    return "copied"
  } catch (error) {
    log(`could not copy the credential to ${CN_STORE}: ${String(error)}`)
    return "skipped"
  }
}

type OfficialModule = {
  definePlugin?: (region: "intl" | "cn") => { setup?: (c: unknown) => unknown }
}

export default Plugin.define({
  id: "workbuddy-bootstrap",
  async setup(ctx) {
    await ensureProviders(ctx as never)

    // Fix #1: run before the official setup so the CN instance sees a store.
    const repaired = repairCnStore()
    if (repaired === "copied") log(`copied the intl credential to ${CN_STORE}`)

    const entry = resolveWorkBuddyEntry()
    if (!entry) {
      log("workbuddy2opencode not found; providers registered without models")
      return
    }

    // Load the CN instance so its models register under workbuddy-cn. The
    // package default export is hardwired to intl; the named export lets a
    // second instance pick the other region.
    const official = (await import(entry)) as OfficialModule
    const cn = official.definePlugin?.("cn")
    if (cn?.setup) await cn.setup(ctx)
    else log("definePlugin('cn') is unavailable in the installed workbuddy2opencode")
  },
})
