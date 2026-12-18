# DSH Delegation Router · 委派路由

主 Agent 决定委派后，插件按当前预设为**新建的文本子会话**选择模型。选模不额外调用模型，也不切换主模型。

## 使用

1. 从 [GitHub Releases](https://github.com/CainDez/dsh-delegation-router/releases/latest) 下载插件包并核对 SHA-256。在 DSH `0.3.0-rc.2` 起的 0.x 版本中，打开「插件 → 添加插件」安装并启用。升级前先核对下方配置格式。
2. 打开「设置 → 委派路由」，从模型目录添加档案，填写名称、思考档位和分工说明。点星标指定默认档案，再打开「启用创建路由」。
3. 让主 Agent 使用 `routed_subagent`。指定 `candidate_id` 时精确匹配；省略时使用默认档案。拒绝或预检失败不会自动换模型、降档或重试。

**开关只管插件选模，不禁止委派。** 开启时，插件提示主 Agent 优先用 `routed_subagent`，不拦截合法的原生调用。关闭后仍可管理配置、查询状态和结清委派。

| 创建入口 | 模型选择 | 对话历史 |
| --- | --- | --- |
| `routed_subagent` | 当前预设，仍须通过宿主授权与守卫 | 不继承，需提供完整任务 |
| `subagent` | DSH | 不继承 |
| `subagent_fork` | DSH | 继承已完成轮次，不含当前轮次 |

Team 成员遵循实际创建入口。需要同时继承历史和指定预设时，当前宿主不支持。路由要求主 Agent 在同一步可调用插件入口和支持显式选模的原生 `subagent`；仅有 `run_code` 不够。

## 配置

- 每个 Profile 最多 32 套预设。新建沿用当前模型、档位和默认项，清空分工说明；复制保留全部内容。只能删除非当前预设。开关和配额全局共享，切换只影响后续委派。
- 有效编辑停止约 600 毫秒后自动保存，预设切换以宿主确认为准。普通编辑被拒绝时保留输入，修改后再保存；版本冲突采用宿主最新值，结果不明时只核对、不重发。遇到 `CONFIG_BUSY` 请等待未结委派结束。
- 也可在会话中说：「整理当前委派预设，先列出新增、修改和移除的档案，等我确认。」`delegation_config` 可查看预设和目录，`preview` 只预览，15 分钟内由同一会话 `apply`。宿主确认当前会话为完整访问时不重复弹窗，其他模式仍需一次性审批。写入前重新校验权限、目录和配置版本，只替换目标预设的档案和默认项。

配置仅接受 `ui.schemaVersion: 5` 的独立预设，见[默认关闭的示例](<examples/candidates.json>)。未提供 `ui` 时从空预设开始。**不自动迁移旧配置**；安装前请备份并核对格式。`candidates` 只放在各自的 `configs[]` 中，启用时当前预设须有本地 `defaultCandidateId`。每个档案固定 `provider / model / effort`；仅当目录确认无可选档位时，`effort` 才填 `null`。

## 核对委派

`delegation_routes` 列出当前获授权的候选，不做预检。若使用该列表创建，请传回 `policy_revision`。目录可见不等于获授权，`router_status.routedSubagentAvailable` 也不表示已创建。

用 `router_status` 查看当前父会话的记录：`selected` 是选模意图，`accepted` 是创建回执，`observed` 是实际请求，`settled` 只表示生命周期结束，不代表任务成功。`router_reconcile` 仅凭宿主持久化的终态证据结清已接受的子会话。**结果未知时不要重发**，也不要删除锁或改审计路径绕过未结状态。

审计默认保存在 Profile 的 `delegation-router/audit.jsonl`，可用 `auditFile` 指定独占绝对路径。不记录任务正文、分工说明或凭据。

## 开发与验证

Node.js `^24.22.3 || >=26.13.1`。宿主依赖由 DSH 提供，版本见[包清单](<package.json>)。

插件的 DSH 版本范围为 `>=0.3.0-rc.2 <1.0.0-0`：`0.3.0-rc.2` 起的所有 0.x 更新（含补丁、小版本与预发布）不再触发版本拒绝。宿主接口不满足时由运行期检查给出 `HOST_INCOMPATIBLE` 等诊断；DSH 1.0.0 起需重新验证并更新此范围。

在仓库根目录执行：

```sh
npm run check
npm test
npm pack --ignore-scripts
node scripts/verify-pack.js
node scripts/verify-host-matrix.js /path/to/dsh/package.json 0.3.0-rc.2
```

打包检查比对归档和源码，并对解包内容重跑测试。宿主检查使用隔离目录和离线模型，不访问实际 Profile。桌面 ASAR 需以对应 Electron 可执行文件代替 `node`，并设置 `ELECTRON_RUN_AS_NODE=1`。

[MIT 许可证](<LICENSE>)
