#!/usr/bin/env node
// Install / uninstall workbuddy-bootstrap into the local opencode config.
//
//   node install.mjs            install (build + copy)
//   node install.mjs --uninstall
//
// The plugin is bundled with `bun build` when bun is available, and copied to
// <config>/plugins/workbuddy-bootstrap/index.js. opencode picks local plugins
// up from that directory on its next config reload.

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const source = join(here, "plugins", "workbuddy-bootstrap", "index.ts")

function configDir() {
  const xdg = process.env.XDG_CONFIG_HOME
  const base = xdg && xdg !== "" ? xdg : join(homedir(), ".config")
  return join(base, "opencode")
}

const target = join(configDir(), "plugins", "workbuddy-bootstrap")

function build() {
  const out = join(here, ".build")
  mkdirSync(out, { recursive: true })
  const bun = spawnSync(
    "bun",
    ["build", source, "--target=bun", "--external", "@opencode/plugin", "--outdir", out],
    { stdio: "inherit" },
  )
  if (bun.error || bun.status !== 0) {
    console.error("bun build failed; install bun or build a JS entry manually")
    process.exit(1)
  }
  return join(out, "index.js")
}

function ensurePluginRegistered() {
  const configPath = join(configDir(), "opencode.json")
  if (!existsSync(configPath)) {
    console.log(`no config at ${configPath}; create one and add the plugin there`)
    return
  }
  const raw = readFileSync(configPath, "utf8")
  const parsed = JSON.parse(raw)
  const list = Array.isArray(parsed.plugins) ? parsed.plugins : []
  const has = list.some((entry) =>
    typeof entry === "string"
      ? entry === "workbuddy2opencode"
      : entry?.package === "workbuddy2opencode",
  )
  if (!has) {
    console.log(
      "workbuddy2opencode is not in the plugins list; add `opencode plugin add workbuddy2opencode` first",
    )
  }
}

function install() {
  const built = build()
  mkdirSync(target, { recursive: true })
  cpSync(built, join(target, "index.js"))
  cpSync(source, join(target, "index.ts"))
  writeFileSync(
    join(target, ".installed-from"),
    `${here}\n${new Date().toISOString()}\n`,
    "utf8",
  )
  ensurePluginRegistered()
  console.log(`installed to ${target}`)
  console.log("reload opencode (or run `opencode service restart`) to apply")
}

function uninstall() {
  if (existsSync(target)) {
    rmSync(target, { recursive: true, force: true })
    console.log(`removed ${target}`)
  } else {
    console.log("nothing to remove")
  }
  rmSync(join(here, ".build"), { recursive: true, force: true })
}

if (process.argv.includes("--uninstall")) uninstall()
else install()
