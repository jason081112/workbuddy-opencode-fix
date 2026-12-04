# workbuddy-opencode-fix

Patch layer for [`workbuddy2opencode`](https://www.npmjs.com/package/workbuddy2opencode) on **OpenCode 2.x**.

> This is not the official plugin. It is a small local plugin that loads upstream's package, repairs the parts that break on OpenCode 2.x, and turns on both the international and the CN integration point at once.

## Why this exists

On OpenCode 2.x, `workbuddy2opencode@0.2.1` loads, reports `active`, and registers all its tools — but no provider and no models ever appear. Browser login for the CN integration also writes into the wrong credential store.

Three defects, all reproducible:

| # | Defect | Upstream location | Effect |
| --- | --- | --- | --- |
| 1 | Provider is only `update()`d, never `add()`ed | `src/v2.ts` (provider transform) | On OpenCode 2.x `update()` only edits an existing provider. `workbuddy` never materializes, so neither do its models. Tools still register, which makes the plugin look healthy. |
| 2 | CN OAuth callback omits the store name | `src/v2.ts` (CN oauth callback) | `pollPluginCredential(state, base)` falls back to the international store, so CN login overwrites `workbuddy-auth.json` and CN itself stays unauthenticated. |
| 3 | The provider must be created before the CN export can be loaded | — | Upstream's `package.json` `exports` only exposes `.`, whose default export is pinned to the international region. Loading CN therefore needs an explicit `definePlugin("cn")` and its own provider. |

Everything else is upstream's: billing, quota, check-in, the model catalogue, the CLI.

## What it does

`plugins/workbuddy-bootstrap/index.ts` runs before upstream's model transforms and:

1. **Adds** the `workbuddy` and `workbuddy-cn` providers, so upstream's `update()` calls have something to update and its model transforms have a provider to attach to.
2. **Loads the CN region** via upstream's named `definePlugin("cn")` export, giving the CN provider its own models and `workbuddy_cn_*` tools.
3. **Repairs the CN credential store** when the CN store is missing: it copies `workbuddy-auth.json` to `workbuddy-cn-auth.json`. It never copies in the other direction, so the international credential is never clobbered.
4. **Resolves upstream without a cache hash**: it asks the config's module graph first, then scans `~/.cache/opencode/npm` and picks the newest `workbuddy2opencode@*`, so a plugin update does not break the import.

## Install

Requirements: OpenCode 2.x, `workbuddy2opencode` already added to OpenCode's plugins list, and Bun (for the build).

```sh
opencode plugin add workbuddy2opencode   # if not done yet
git clone https://github.com/jason081112/workbuddy-opencode-fix.git
cd workbuddy-opencode-fix
node install.mjs
opencode service restart
```

`node install.mjs` builds the plugin and copies it to `~/.config/opencode/plugins/workbuddy-bootstrap/`. Remove it with `node install.mjs --uninstall`.

## Log in

Both integration points show up under `/connect`:

- `WorkBuddy AI` — international
- `WorkBuddy AI (CN)` — CN

Each keeps its own credential file in the OpenCode config directory:

```
workbuddy-auth.json      # international
workbuddy-cn-auth.json   # CN
```

Because upstream's CN browser login writes to the international store, prefer the token form for CN (`/connect` → CN → key) or drop a CN credential into `workbuddy-cn-auth.json` yourself. Setting `WORKBUDDY_CN_TOKEN` in the server environment also works.

## Verify

```sh
opencode models | grep workbuddy     # both providers should list models
opencode plugin list                 # workbuddy-bootstrap should be listed
```

Then ask the agent for `workbuddy_quota` and `workbuddy_cn_quota`; both should answer with an account and a balance.

## Notes

- The model picker can list models the account is not entitled to. The gateway answers `code 11102 "model [...] is only available for authorized users"` for those. That is an account entitlement, not a bug here.
- Billing and check-in are not gated by the desktop device-token check, which is why quota works on Linux/Android. Chat may require upstream's device-token path depending on the gateway.
- Credential files are ignored by `.gitignore`. Never commit them.

## License

MIT. Upstream `workbuddy2opencode` is MIT as well; this repo only adds the patch layer and contains no upstream source.
