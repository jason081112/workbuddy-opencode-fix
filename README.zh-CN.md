# workbuddy-opencode-fix

为 **[`workbuddy2opencode`](https://www.npmjs.com/package/workbuddy2opencode)** 在 **OpenCode 2.x** 上提供补丁层。

> 这不是官方插件，而是一个本地小插件：它加载上游包，修好其在 OpenCode 2.x 上失效的部分，并同时启用国际版和国内版两个 provider。

## 为什么需要它

在 OpenCode 2.x 上，`workbuddy2opencode@0.2.1` 能正常加载，状态显示 `active`，所有工具也都注册成功——但 provider 和模型一个都不会出现。国内版的浏览器登录还会写错凭证文件。

三个缺陷，均可复现：

| # | 缺陷 | 上游位置 | 后果 |
| --- | --- | --- | --- |
| 1 | provider 只调用了 `update()`，从未 `add()` | `src/v2.ts`（provider transform） | OpenCode 2.x 的 `update()` 只能修改已存在的 provider。`workbuddy` 从未被创建，模型自然挂不上去。但工具仍会注册，所以插件看起来是好的。 |
| 2 | 国内版 OAuth 回调漏传凭证文件名 | `src/v2.ts`（CN oauth callback） | `pollPluginCredential(state, base)` 回退到国际版凭证文件，导致国内版登录覆盖 `workbuddy-auth.json`，而国内版自己始终未登录。 |
| 3 | 必须先创建 provider 才能加载国内版导出 | — | 上游 `package.json` 的 `exports` 只暴露 `.`，默认导出固定为国际版；要加载国内版必须显式调用 `definePlugin("cn")` 并给它单独的 provider。 |

其余全部来自上游：计费、额度、签到、模型目录、CLI。

## 它做了什么

`plugins/workbuddy-bootstrap/index.ts` 在上游的模型 transform 之前运行：

1. **添加** `workbuddy` 和 `workbuddy-cn` 两个 provider，让上游的 `update()` 有对象可改、模型 transform 有 provider 可挂。
2. **加载国内版**：调用上游具名导出 `definePlugin("cn")`，国内版 provider 因此获得自己的模型和 `workbuddy_cn_*` 工具。
3. **修复国内版凭证**：国内版凭证缺失时，把 `workbuddy-auth.json` 复制为 `workbuddy-cn-auth.json`。绝不反向复制，因此国际版凭证不会被覆盖。
4. **免缓存哈希定位上游**：先通过配置的模块解析查找，再扫描 `~/.cache/opencode/npm` 取最新的 `workbuddy2opencode@*`，插件升级后导入不会失效。

## 安装

要求：OpenCode 2.x、已将 `workbuddy2opencode` 加入 OpenCode 插件列表、以及用于构建的 Bun。

```sh
opencode plugin add workbuddy2opencode   # 若尚未添加
git clone https://github.com/jason081112/workbuddy-opencode-fix.git
cd workbuddy-opencode-fix
node install.mjs
opencode service restart
```

`node install.mjs` 会构建并复制到 `~/.config/opencode/plugins/workbuddy-bootstrap/`。卸载用 `node install.mjs --uninstall`。

## 登录

`/connect` 里会出现两个集成点：

- `WorkBuddy AI` —— 国际版
- `WorkBuddy AI (CN)` —— 国内版

各自使用独立的凭证文件（位于 OpenCode 配置目录）：

```
workbuddy-auth.json      # 国际版
workbuddy-cn-auth.json   # 国内版
```

由于上游国内版的浏览器登录会写进国际版凭证，国内版建议用 key 方式（`/connect` → CN → key）自行填入 token，或直接放置 `workbuddy-cn-auth.json`。在服务环境里设置 `WORKBUDDY_CN_TOKEN` 同样有效。

## 验证

```sh
opencode models | grep workbuddy     # 两个 provider 都应列出模型
opencode plugin list                 # 应能看到 workbuddy-bootstrap
```

然后请 agent 调用 `workbuddy_quota` 和 `workbuddy_cn_quota`，两者都应返回账号与余额。

## 说明

- 模型列表可能包含账号无权限的模型，网关会返回 `code 11102 "model [...] is only available for authorized users"`。这是账号权限问题，不是本仓库的缺陷。
- 计费与签到不受桌面端设备指纹校验限制，所以 Linux/Android 上额度查询可用；对话在部分网关下仍需要上游的设备 token 路径。
- 凭证文件已被 `.gitignore` 忽略，切勿提交。

## 许可证

MIT。上游 `workbuddy2opencode` 同为 MIT；本仓库只含补丁层，不包含上游源码。
