/* Native Settings companion: no separate page, server, or parent model changes. */
window.__ModuleLoader__.load({
  id: 'dsh-delegation-router',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'delegationRouter', ENTRY = 'delegation-router';
    // This namespace is mounted by this plugin: a required inject would deadlock startup.
    // Cordis get() is the optional, caller-scoped lookup; direct property access throws in a fiber.
    const routerRemote = ctx => typeof ctx.get === 'function' ? ctx.get('remote:delegationRouter') : ctx.remote?.delegationRouter;
    const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    const stable = value => JSON.stringify(value, (_key, item) => item && !Array.isArray(item) && typeof item === 'object' ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
    const zh = {
  "nav": "委派路由",
  "title": "委派路由",
  "workspaceIntro": "按任务分工为 routed_subagent 新建的文本子会话选模。不决定是否委派，也不切换主模型或已有子会话的模型。",
  "workspaceStatus": "保存状态",
  "enabled": "启用创建路由",
  "routingOff": "插件选模已关闭，不影响 DSH 原生委派。",
  "routingScope": "subagent 从空白会话开始；subagent_fork 继承当前步骤之前的历史。两者都由 DSH 选模，不使用本页预设。",
  "serviceMounted": "路由服务已加载",
  "serviceUnknown": "未确认路由服务。请检查插件是否启用、版本是否兼容，再刷新。",
  "healthRefresh": "刷新诊断",
  "healthChecking": "正在核对路由服务与目录…",
  "configValid": "预设结构有效",
  "configInvalid": "预设无效，请检查 v6 配置",
  "configPending": "尚未确认预设生效",
  "configMismatch": "开关状态与服务不一致，请刷新诊断",
  "nativeDefault": "DSH 原生默认",
  "nativeDefaultNone": "未设置或不可读取",
  "nativeScope": "原生默认与星标档案互不覆盖，默认值不代表授权。",
  "authList": "按 DSH 允许列表选模，请在目标会话用 router_status 核对。",
  "defaultDenied": "星标档案未获授权。请改选星标档案，或检查 DSH 的子智能体选模设置。",
  "authParent": "仅允许父会话当前模型，请在目标会话用 router_status 核对。",
  "authUnavailable": "未能读取授权，请检查 DSH 子智能体选模设置。",
  "routeAllowed": "在允许列表内",
  "routeDenied": "不在允许列表内",
  "routeParent": "须匹配父模型",
  "routeUnknown": "授权未确认",
  "routeMatch": "模型与档位匹配目录",
  "routeEffort": "档位不匹配，请重新选择",
  "routePendingEffort": "待选择档位",
  "routeAbsent": "目录未列出此模型",
  "routeUnchecked": "目录未确认",
  "loading": "正在读取当前 Profile 配置…",
  "unavailable": "此 Profile 尚未提供路由配置，请先启用插件。",
  "readOnly": "当前配置为只读。",
  "autosave": "停止输入约 0.6 秒后自动保存，无需手动提交。",
  "autosavePending": "更改待自动保存…",
  "autosaveIncomplete": "更改尚未保存：",
  "incompleteCandidate": "有委派模型还没填完（模型、思考档位或名称）。",
  "incompleteDefault": "启用创建路由时必须指定默认委派模型（点星标）。",
  "incompleteLimits": "配额必须是范围内的整数。",
  "autosaveFailed": "未能自动保存。输入已保留，下次修改时会再次尝试保存。",
  "saveBusy": "仍有委派尚未结清，暂时不能保存此设置。",
  "operationFailed": "操作未保存。",
  "saving": "正在保存…",
  "saved": "已保存；下一次创建使用新配置。",
  "savedButNotLive": "已保存到当前 Profile，但有效配置被更高层覆盖；本次设置未生效。",
  "saveFailed": "宿主未接受此次保存。",
  "verifyFailed": "暂未确认保存结果。确认前不会再次写入。",
  "writeUncertain": "未收到保存结果。",
  "connectionReset": "连接已重置，正在等待宿主配置。",
  "connectionChangesNotConfirmed": "连接已恢复，之前的修改未获确认；当前显示宿主配置。",
  "conflict": "配置已在其他页面更新，本次修改未保存。",
  "switchBusy": "未能切换预设：仍有委派尚未结清。当前预设不变。",
  "closeRename": "结束编辑",
  "configNotConfirmed": "当前更改尚未确认生效，实际委派仍以宿主已保存的有效配置为准。",
  "invalidSourceTitle": "无效配置",
  "invalidSource": "仅支持 v6 独立预设。请在原生设置中检查配置；本页不会覆盖原始数据。",
  "activeConfig": "预设",
  "managePresetOps": "管理预设",
  "configSetProtected": "当前修改尚未确认，暂时不能管理或切换预设。",
  "presetModels": "当前预设的委派模型",
  "presetModelsHelp": "routed_subagent 既未指定档案也未按职责分级时，使用星标项。目录匹配不代表获准创建。",
  "roles": "职责与难度",
  "rolesHelp": "主智能体根据职责和任务难度选级。难度不是模型的推理档位。档案可重复使用，推荐不改变星标或授权。",
  "rolesEmpty": "按职责和任务难度推荐档案，供主智能体选用。留空时仍可指定档案或使用星标。",
  "noRoleMapping": "未分配职责",
  "rolesNeedProfiles": "先在下方添加委派模型，再设置职责。",
  "addRole": "添加职责",
  "editRole": "编辑职责",
  "removeRole": "删除职责",
  "removeRoleWarning": "将删除此职责下的所有等级，自动保存后无法撤销。",
  "roleId": "职责 ID",
  "roleName": "职责名称",
  "roleDescription": "职责说明（可选）",
  "roleDescriptionHint": "负责哪些任务，交付什么结果？",
  "roleHandoff": "升级与交回（可选）",
  "roleHandoffHint": "何时提升难度或交回主智能体？",
  "levels": "难度等级",
  "levelsHelp": "由易到难自动编号；不细分时只保留 L1。删除后，后续等级会依次前移。",
  "addLevel": "添加等级",
  "removeLevel": "删除等级",
  "removeLevelWarning": "删除后，后续等级将依次前移。自动保存后无法撤销。",
  "levelName": "等级名称",
  "levelCriteria": "判断条件",
  "levelCriteriaHint": "哪些任务适合这个等级？",
  "recommendedProfile": "推荐档案",
  "chooseProfile": "选择本预设的档案",
  "profileInUse": "以下等级使用此档案，修改会影响这些推荐。移除前，请先更改推荐或删除对应职责：",
  "invalidRoles": "每个预设最多设置 32 个职责，须使用数组。",
  "invalidRoleShape": "职责或等级的字段不符合要求。",
  "invalidRoleId": "职责 ID 必须唯一，限 1–120 个字符，以英文字母或数字开头，可含点、下划线和连字符。",
  "invalidRoleName": "请填写职责名称，最多 120 个字符，不含首尾空白或控制符。",
  "duplicateRole": "同一预设的职责名称不能重复（不区分大小写）。",
  "invalidRoleNotes": "每项说明最多 500 个字符，不含首尾空白或控制符。",
  "invalidLevels": "每个职责须有 1–8 个难度等级。",
  "invalidLevelName": "请填写等级名称，最多 80 个字符，不含首尾空白或控制符。",
  "duplicateLevel": "同一职责的等级名称不能重复（不区分大小写）。",
  "invalidCriteria": "请填写判断条件，最多 500 个字符，不含首尾空白或控制符。",
  "invalidReference": "推荐档案未选择或不存在，请从本预设中选择。",
  "addCandidate": "添加模型",
  "noCandidates": "这个预设还没有委派模型",
  "noCandidatesHelp": "添加后，主智能体才能按档案委派。",
  "setDefault": "设为默认",
  "clearDefault": "清除默认项",
  "defaultBadge": "默认",
  "defaultCandidateNoEffort": "无档位",
  "advancedLink": "配额与超时",
  "executionEvidence": "保存或列出档案不会执行委派，也不能证明实际路由。用 router_status 查询当前会话的路由能力及子会话首条请求，不跟踪后续换模。",
  "sessionToolHint": "需要 AI 帮忙整理配置时，请在会话中让主智能体使用 delegation_config 工具；本页只提供手动编辑。",
  "addCandidateTitle": "添加委派模型",
  "editCandidateTitle": "编辑委派模型",
  "editorScope": "从 DSH 模型目录选择；改动只影响当前预设。",
  "editorDefaultNote": "这是默认委派模型。移除后需要为当前预设重新选择默认项。",
  "chooseModel": "模型",
  "chooseModelPlaceholder": "选择模型",
  "effort": "思考档位",
  "name": "名称",
  "description": "分工说明",
  "descriptionHelp": "决定委派后，主智能体据此选择适合任务的档案。",
  "nameRequired": "请填写名称。",
  "nameInvalid": "名称不能有首尾空格或控制符，最多 120 个字符。",
  "descriptionInvalid": "分工说明不能有首尾空格或控制符，最多 1000 个字符。",
  "remove": "移除",
  "backToModelList": "返回模型列表",
  "catalogReady": "模型已更新",
  "catalogTimeout": "读取超过 20 秒，请重试；现有配置未改变。",
  "providers": "个 Provider",
  "models": "个模型",
  "catalogRefresh": "刷新模型",
  "catalogLoading": "正在读取模型目录…",
  "catalogEmpty": "目录中暂无可用模型。",
  "catalogFailed": "模型读取失败，请重试。现有配置保持不变。",
  "catalogPartial": "部分 Provider 目录读取失败；仅可选择成功返回的模型，失败 Provider 的旧配置不视为不存在。",
  "catalogMissing": "已保存的模型不在当前成功目录中；值保持不变，请确认后明确重新选择。",
  "catalogUnverified": "尚未确认此模型的当前目录信息；现有模型与档位保持不变。",
  "unknownEffort": "已保存的未知档位（保留，不可新选）",
  "chooseEffort": "请选择真实思考档位",
  "noReasoning": "目录确认此模型没有可选思考档位；本候选使用 null，不发送思考档位。",
  "noEffort": "无可选档位（null）",
  "effortRequired": "请选择模型支持的思考档位。",
  "configSetsHelp": "同一 Profile 最多保存 32 套预设。切换后用于之后的委派，不会取消已有委派。",
  "configName": "新建或复制预设",
  "configNameHint": "输入预设名（1–120 个字符）",
  "newConfig": "新建",
  "copyConfig": "复制当前预设",
  "configSetLimit": "新建沿用当前预设的模型、档位和默认项，但清空分工说明和职责；复制保留全部内容。",
  "invalidConfigName": "预设名须为 1–120 个字符，不能含控制符或与其他预设重名（不区分大小写）。",
  "renameConfig": "重命名",
  "switchConfig": "设为当前",
  "deleteConfig": "删除",
  "configActiveBadge": "当前",
  "deleteConfigWarning": "删除后无法恢复。",
  "confirmDeleteConfig": "确认删除",
  "cancelDeleteConfig": "取消",
  "modelsUnit": "个模型",
  "noDefault": "未设置默认项",
  "configSwitchHelp": "切换保存成功后用于后续创建；如仍有未结委派，宿主可能拒绝切换。不会取消已有委派。",
  "initialConfig": "默认预设",
  "switchNeedsDefault": "该预设未设置默认委派模型。请先关闭创建路由，再切换并设置默认项。",
  "back": "返回",
  "advanced": "高级设置",
  "advancedHelp": "同一 Profile 的预设共用这些设置。每个父会话按模型单独计数；总并发与委派深度由 DSH 管理。",
  "limits": "配额与超时",
  "maxActivePerModel": "每模型并发上限（含创建中）",
  "metadataTimeoutMs": "元数据与预检超时（毫秒）",
  "authority": "候选说明仅为选型资料，不授予能力、权限或安排任务。非法提案将被拒绝，不自动换模型。当前创建仅传文本，不转发图片。",
  "summary": "在设置 → 委派路由 中管理预设、职责与难度、委派模型、配额与超时。",
  "invalidDraft": "请补全每个候选的名称、唯一 ID、模型和单个档位；启用前必须明确选择有效默认候选。"
    };
    const en = {
  "nav": "Delegation Router",
  "title": "Delegation Router",
  "workspaceIntro": "Choose a model by role for new text-only children started via routed_subagent. This does not decide when to delegate or switch the parent or existing children.",
  "workspaceStatus": "Save status",
  "enabled": "Enable creation routing",
  "routingOff": "Router selection is off. Native DSH delegation is unaffected.",
  "routingScope": "subagent starts fresh. subagent_fork inherits history before the current step. Both use DSH model selection, not these presets.",
  "serviceMounted": "Router service loaded",
  "serviceUnknown": "Router service unconfirmed. Check that the plugin is enabled and compatible, then refresh.",
  "healthRefresh": "Refresh checks",
  "healthChecking": "Checking router service and catalog…",
  "configValid": "Valid preset structure",
  "configInvalid": "Invalid preset. Check the v6 configuration",
  "configPending": "Effective preset not confirmed",
  "configMismatch": "Switch and service disagree. Refresh checks",
  "nativeDefault": "DSH native default",
  "nativeDefaultNone": "Not set or unavailable",
  "nativeScope": "Native and starred defaults are independent. Neither grants authorization.",
  "authList": "DSH allowlist applies. Check router_status in the target session.",
  "defaultDenied": "The starred profile is not authorized. Star another profile or check DSH subagent model selection settings.",
  "authParent": "Only the current parent model is allowed. Check router_status in the target session.",
  "authUnavailable": "Authorization unavailable. Check DSH subagent model selection settings.",
  "routeAllowed": "On allowlist",
  "routeDenied": "Not on allowlist",
  "routeParent": "Must match parent model",
  "routeUnknown": "Authorization unconfirmed",
  "routeMatch": "Model and effort match catalog",
  "routeEffort": "Effort mismatch. Select again",
  "routePendingEffort": "Select an effort",
  "routeAbsent": "Model not listed",
  "routeUnchecked": "Catalog unconfirmed",
  "loading": "Reading profile configuration…",
  "unavailable": "Routing settings are unavailable in this profile. Enable the plugin first.",
  "readOnly": "This configuration is read-only.",
  "autosave": "Changes save automatically after 0.6 seconds of inactivity; no manual submission needed.",
  "autosavePending": "Changes pending automatic save…",
  "autosaveIncomplete": "Not saved yet:",
  "incompleteCandidate": "A delegation model is unfinished (model, reasoning effort or name).",
  "incompleteDefault": "Creation routing needs a default delegation model (use the star).",
  "incompleteLimits": "Quotas must be whole numbers within range.",
  "autosaveFailed": "Could not save automatically. Your input is kept; saving will be attempted on your next edit.",
  "saveBusy": "Previous delegations have not settled. This setting cannot be saved yet.",
  "operationFailed": "The operation was not saved.",
  "saving": "Saving…",
  "saved": "Saved; new creations use the updated configuration.",
  "savedButNotLive": "Saved to this profile, but a higher-priority configuration overrides it. These settings are not effective.",
  "saveFailed": "The host did not accept this save.",
  "verifyFailed": "Save not yet confirmed. No further writes will be sent until it can be verified.",
  "writeUncertain": "No save result was received.",
  "connectionReset": "Connection reset. Waiting for host settings.",
  "connectionChangesNotConfirmed": "Reconnected. Previous changes were not confirmed; showing the host settings.",
  "conflict": "Settings changed in another page. Your changes were not saved.",
  "switchBusy": "Could not switch presets: previous delegations have not settled. The current preset did not change.",
  "closeRename": "Finish editing",
  "configNotConfirmed": "These changes are not confirmed effective. Delegation still follows the host’s saved effective configuration.",
  "invalidSourceTitle": "Invalid configuration",
  "invalidSource": "Only independent v6 presets are supported. Check native settings; this form will not overwrite the original.",
  "activeConfig": "Presets",
  "managePresetOps": "Manage presets",
  "configSetProtected": "Current changes are not confirmed; presets cannot be managed or switched yet.",
  "presetModels": "Delegation models of the current preset",
  "presetModelsHelp": "routed_subagent uses the star only when neither a profile nor a role and level are specified. A catalog match is not authorization.",
  "roles": "Roles and difficulty",
  "rolesHelp": "The parent agent judges the role and task difficulty, not model effort. Profiles can be reused. Recommendations do not change the star or grant access.",
  "rolesEmpty": "Recommend profiles by role and task difficulty. Leave this empty to choose profiles directly or use the star.",
  "noRoleMapping": "No role assigned",
  "rolesNeedProfiles": "Add a delegation model below before setting up a role.",
  "addRole": "Add role",
  "editRole": "Edit role",
  "removeRole": "Delete role",
  "removeRoleWarning": "This removes all levels in the role. Automatic saving makes this permanent.",
  "roleId": "Role ID",
  "roleName": "Role name",
  "roleDescription": "Responsibilities (optional)",
  "roleDescriptionHint": "Which tasks and deliverables does this role cover?",
  "roleHandoff": "Escalation and handoff (optional)",
  "roleHandoffHint": "When should work move up a level or return to the parent?",
  "levels": "Difficulty levels",
  "levelsHelp": "Levels run from easiest to hardest. Keep just L1 for a single tier. Removing a level renumbers those that follow.",
  "addLevel": "Add level",
  "removeLevel": "Delete level",
  "removeLevelWarning": "Later levels will be renumbered. You cannot undo this after autosave.",
  "levelName": "Level name",
  "levelCriteria": "Decision criteria",
  "levelCriteriaHint": "What makes a task fit this level?",
  "recommendedProfile": "Recommended profile",
  "chooseProfile": "Choose a profile from this preset",
  "profileInUse": "Editing this profile affects the recommendations below. Before removing it, change the recommendations or delete the roles:",
  "invalidRoles": "Use a list of at most 32 roles per preset.",
  "invalidRoleShape": "A role or level contains unsupported fields.",
  "invalidRoleId": "Role IDs must be unique, use 1–120 letters, digits, dots, underscores or hyphens, and start with a letter or digit.",
  "invalidRoleName": "Enter a role name of 1–120 characters without surrounding whitespace or control characters.",
  "duplicateRole": "Role names must be unique within this preset (case-insensitive).",
  "invalidRoleNotes": "Responsibilities and handoff each allow up to 500 characters without surrounding whitespace or control characters.",
  "invalidLevels": "Each role needs 1–8 difficulty levels.",
  "invalidLevelName": "Enter a level name of 1–80 characters without surrounding whitespace or control characters.",
  "duplicateLevel": "Level names must be unique within this role (case-insensitive).",
  "invalidCriteria": "Enter decision criteria of 1–500 characters without surrounding whitespace or control characters.",
  "invalidReference": "The recommended profile is missing. Select a profile from this preset.",
  "addCandidate": "Add model",
  "noCandidates": "This preset has no delegation models yet",
  "noCandidatesHelp": "Add one so the parent agent can delegate by profile.",
  "clearDefault": "Clear default",
  "setDefault": "Set as default",
  "defaultBadge": "Default",
  "defaultCandidateNoEffort": "No effort",
  "advancedLink": "Quotas and timeouts",
  "executionEvidence": "Saving or listing profiles does not execute delegation or prove actual child routing. Check router_status for session capabilities and the first child request, not later switches.",
  "sessionToolHint": "To have AI help draft a configuration, ask the parent agent in a session to use the delegation_config tool; this page offers manual editing only.",
  "addCandidateTitle": "Add delegation model",
  "editCandidateTitle": "Edit delegation model",
  "editorScope": "Pick from the DSH model catalog. Changes affect only the current preset.",
  "editorDefaultNote": "This is the default delegation model. After removing it, choose a new default for the current preset.",
  "chooseModel": "Model",
  "chooseModelPlaceholder": "Select a model",
  "effort": "Reasoning effort",
  "name": "Name",
  "description": "Role notes",
  "descriptionHelp": "After deciding to delegate, the parent uses this to pick a profile for the task.",
  "nameRequired": "Enter a name.",
  "descriptionInvalid": "The role description cannot have leading or trailing spaces or control characters, and is limited to 1000 characters.",
  "nameInvalid": "Names cannot have leading or trailing spaces or control characters; 120 characters at most.",
  "remove": "Remove",
  "backToModelList": "Back to model list",
  "catalogReady": "Models updated",
  "catalogTimeout": "Loading exceeded 20 seconds. Retry; existing settings are unchanged.",
  "providers": "providers",
  "models": "models",
  "catalogRefresh": "Refresh models",
  "catalogLoading": "Reading model catalog…",
  "catalogEmpty": "No models are available in the catalog.",
  "catalogFailed": "Model loading failed. Retry; existing settings are unchanged.",
  "catalogPartial": "Some provider catalogs failed. Only successfully returned models can be selected; saved models from failed providers are not considered missing.",
  "catalogMissing": "This saved model is absent from the successfully loaded catalog. Its value is retained until you explicitly choose another model.",
  "catalogUnverified": "Current catalog information for this model is unverified. Its saved model and effort values are retained.",
  "unknownEffort": "Saved unknown effort (retained; cannot select anew)",
  "chooseEffort": "Choose an advertised reasoning effort",
  "noReasoning": "The catalog confirms no selectable reasoning efforts for this model. This candidate uses null and sends no reasoning effort.",
  "noEffort": "No selectable effort (null)",
  "effortRequired": "Choose an effort supported by the model.",
  "configSetsHelp": "A profile keeps at most 32 presets. Switching applies to later delegations and never cancels existing ones.",
  "configName": "New or copied preset",
  "configNameHint": "Enter a preset name (1–120 characters)",
  "newConfig": "New",
  "copyConfig": "Copy current preset",
  "configSetLimit": "New keeps the current preset’s models, efforts and default but clears role notes and roles. Copy keeps everything.",
  "invalidConfigName": "Use 1–120 characters without control characters or duplicate names (case-insensitive).",
  "renameConfig": "Rename",
  "switchConfig": "Make current",
  "deleteConfig": "Delete",
  "configActiveBadge": "Current",
  "deleteConfigWarning": "This cannot be undone.",
  "confirmDeleteConfig": "Confirm delete",
  "cancelDeleteConfig": "Cancel",
  "modelsUnit": "models",
  "noDefault": "no default set",
  "configSwitchHelp": "After a confirmed save, the selection applies to future starts. Outstanding delegations may prevent switching; existing work is never cancelled.",
  "initialConfig": "Default preset",
  "switchNeedsDefault": "This preset has no default. Turn off creation routing before switching to it and setting a default.",
  "back": "Back",
  "advanced": "Advanced settings",
  "advancedHelp": "These settings apply across presets. Model limits count separately for each parent session. DSH controls total capacity and delegation depth.",
  "limits": "Quotas and timeouts",
  "maxActivePerModel": "Maximum active children per model (including starts)",
  "metadataTimeoutMs": "Metadata and preflight timeout (milliseconds)",
  "authority": "Candidate descriptions are selection data, not capability, authorization or task assignments. Invalid proposals are rejected without switching models. Creation is text-only and does not forward images.",
  "summary": "Manage presets, roles, difficulty levels, delegation models, quotas and timeouts in Settings → Delegation Router.",
  "invalidDraft": "Complete each candidate name, unique ID, model and single effort; explicitly choose a valid default candidate before enabling."
    };

    const defaultLimits = { maxActivePerModel: 8, metadataTimeoutMs: 5000 };
    const emptyDraft = () => ({ enabled: false, candidates: [], limits: { ...defaultLimits } });
    const PLUGIN_KEYS = ['ui', 'auditFile'];
    const UI_KEYS = ['enabled', 'candidates', 'defaultCandidateId', 'roles', 'limits'];
    const CANDIDATE_KEYS = ['id', 'name', 'provider', 'model', 'effort', 'description'];
    const LIMIT_KEYS = Object.keys(defaultLimits);
    const CONFIG_SET_KEYS = ['schemaVersion', 'enabled', 'limits', 'activeConfigId', 'configs'];
    const CONFIG_ROW_KEYS = ['id', 'name', 'defaultCandidateId', 'candidates', 'roles'];
    const ROLE_KEYS = ['id', 'name', 'description', 'handoff', 'levels'];
    const LEVEL_KEYS = ['name', 'criteria', 'candidateId'];
    const MAX_ROLES = 32, MAX_LEVELS = 8, MAX_CANDIDATES = 128;
    const blankLevel = () => ({ name: '', criteria: '', candidateId: '' });
    const isBlankLevel = level => !level.name && !level.criteria && !level.candidateId;
    const configName = value => typeof value === 'string' ? value.trim() : '';
    const validConfigName = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 120 && !/[\x00-\x1f\x7f]/.test(value);

    // Never replace an unsupported document with a new default on save.
    function invalidSource(value) {
      if (value === undefined) return false;
      return !value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).some(key => !PLUGIN_KEYS.includes(key)) ||
        value.auditFile !== undefined && typeof value.auditFile !== 'string' ||
        value.ui !== undefined && !validConfigSets(value.ui);
    }
    function normalizeAckUi(value) {
      if (!validConfigSets(value)) return value;
      return { ...value, enabled: value.enabled ?? false, limits: { ...defaultLimits, ...value.limits },
        configs: value.configs.map(row => ({ ...row, name: configName(row.name),
          candidates: row.candidates.map(candidate => ({ description: '', ...candidate })) })) };
    }
    const validText = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
    const rowComplete = row => !!row && validText(row.name, 120) && validText(row.provider, 200) && validText(row.model, 200) &&
      (row.effort === null || validText(row.effort, 200) && row.effort !== 'default') &&
      (row.description === undefined || row.description === '' || validText(row.description, 1000));
    const limitValid = (key, value) => value === undefined || (Number.isSafeInteger(value) && value >= 1 && value <= (key === 'metadataTimeoutMs' ? 600000 : 1000000));
    // Return only a locale key and positions: even a malformed inactive preset
    // can be diagnosed without exposing values from an unsupported document.
    const supportedFields = (item, keys) => item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).every(key => keys.includes(key));
    function roleIssue(roles, candidateIds) {
      if (roles === undefined) return;
      if (!Array.isArray(roles) || roles.length > MAX_ROLES) return { key: 'invalidRoles' };
      const ids = new Set(), names = new Set();
      for (const [roleIndex, role] of roles.entries()) {
        const issue = (key, field, levelIndex) => ({ key, roleIndex, field, levelIndex });
        if (!supportedFields(role, ROLE_KEYS)) return issue('invalidRoleShape');
        if (typeof role.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(role.id) || ids.has(role.id)) return issue('invalidRoleId');
        if (!validText(role.name, 120)) return issue('invalidRoleName', 'name');
        if (names.has(role.name.toLowerCase())) return issue('duplicateRole', 'name');
        ids.add(role.id); names.add(role.name.toLowerCase());
        for (const key of ['description', 'handoff']) {
          if (role[key] !== undefined && role[key] !== '' && !validText(role[key], 500)) return issue('invalidRoleNotes', key);
        }
        if (!Array.isArray(role.levels) || !role.levels.length || role.levels.length > MAX_LEVELS) return issue('invalidLevels');
        const labels = new Set();
        for (const [index, level] of role.levels.entries()) {
          if (!supportedFields(level, LEVEL_KEYS)) return issue('invalidRoleShape', undefined, index);
          if (!validText(level.name, 80)) return issue('invalidLevelName', 'name', index);
          if (labels.has(level.name.toLowerCase())) return issue('duplicateLevel', 'name', index);
          labels.add(level.name.toLowerCase());
          if (!validText(level.criteria, 500)) return issue('invalidCriteria', 'criteria', index);
          if (!candidateIds.has(level.candidateId)) return issue('invalidReference', 'candidateId', index);
        }
      }
    }
    function sourceRoleIssue(ui) {
      if (ui?.schemaVersion !== 6 || !Array.isArray(ui.configs) || ui.configs.length > 32) return;
      for (const [presetIndex, row] of ui.configs.entries()) {
        if (row?.roles === undefined || !Array.isArray(row.candidates) || row.candidates.length > MAX_CANDIDATES) continue;
        const issue = roleIssue(row.roles, new Set(row.candidates.map(item => item?.id)));
        if (issue) return { ...issue, presetIndex };
      }
    }
    function profileReferences(draft, id) {
      return (draft.roles ?? []).flatMap(role => {
        const levels = role.levels.flatMap((level, index) => level.candidateId === id ? ['L' + (index + 1)] : []);
        return levels.length ? [(role.name || role.id) + ' · ' + levels.join(', ')] : [];
      });
    }
    function validDraft(ui) {
      if (!Array.isArray(ui.candidates) || ui.candidates.length > MAX_CANDIDATES) return false;
      const limits = ui.limits;
      for (const key of Object.keys(ui)) if (!UI_KEYS.includes(key)) return false;
      if (ui.enabled !== undefined && typeof ui.enabled !== 'boolean') return false;
      if (limits !== undefined) {
        if (!limits || typeof limits !== 'object' || Array.isArray(limits)) return false;
        for (const key of Object.keys(limits)) if (!LIMIT_KEYS.includes(key) || !limitValid(key, limits[key])) return false;
      }
      const ids = new Set();
      for (const candidate of ui.candidates) {
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
        for (const key of Object.keys(candidate)) if (!CANDIDATE_KEYS.includes(key)) return false;
        if (!validText(candidate.id,120) || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(candidate.id) || ids.has(candidate.id) || !rowComplete(candidate)) return false;
        ids.add(candidate.id);
      }
      return (!ui.enabled || ids.has(ui.defaultCandidateId)) && (ui.defaultCandidateId === undefined || ids.has(ui.defaultCandidateId)) && !roleIssue(ui.roles, ids);
    }
    function projectConfigSet(value) {
      const { candidates, defaultCandidateId, roles } = value.configs.find(row => row.id === value.activeConfigId);
      return { enabled: value.enabled ?? false, candidates: clone(candidates), limits: { ...defaultLimits, ...value.limits },
        ...(roles === undefined ? {} : { roles: clone(roles) }),
        ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }) };
    }
    function validConfigSets(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== 6 ||
          Object.keys(value).some(key => !CONFIG_SET_KEYS.includes(key)) || !Array.isArray(value.configs) || value.configs.length < 1 || value.configs.length > 32 ||
          value.enabled !== undefined && typeof value.enabled !== 'boolean') return false;
      const ids = new Set(), names = new Set();
      for (const row of value.configs) {
        if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !CONFIG_ROW_KEYS.includes(key)) ||
            typeof row.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(row.id) || ids.has(row.id) || !validConfigName(row.name)) return false;
        const name = configName(row.name).toLowerCase();
        if (names.has(name) || !validDraft({ enabled: row.id === value.activeConfigId && !!value.enabled,
          candidates: row.candidates, defaultCandidateId: row.defaultCandidateId, roles: row.roles, limits: value.limits })) return false;
        ids.add(row.id); names.add(name);
      }
      return ids.has(value.activeConfigId);
    }
    function configSetFrom(value, initialName) {
      const source = invalidSource(value) ? undefined : value?.ui;
      return { schemaVersion: 6, enabled: source?.enabled ?? false, limits: { ...defaultLimits, ...source?.limits },
        activeConfigId: source?.activeConfigId ?? 'config-1',
        configs: source ? clone(source.configs) : [{ id: 'config-1', name: initialName, candidates: [] }] };
    }
    const CATALOG_EVENTS = ['llm/adapters-updated', 'llm/models-updated', 'settings/document-updated', 'credentials/record-updated', 'credentials/reference-updated'];
    const modelKey = model => JSON.stringify([model.provider, model.model]);
    // Keep only display fields from the host catalog.
    function normalizeCatalog(value) {
      const invalid = () => { throw Error('Invalid native model catalog'); };
      const text = item => typeof item === 'string' && item.trim().length > 0;
      if (!value || !Array.isArray(value.groups) || !Array.isArray(value.failures)) invalid();
      const seen = new Set();
      const groups = value.groups.map(group => {
        if (!group || !text(group.id) || seen.has(group.id) || !Array.isArray(group.models)) invalid();
        seen.add(group.id); const models = new Set();
        return { id: group.id, name: text(group.name) ? group.name : group.id, models: group.models.map(model => {
          if (!model || !text(model.id) || models.has(model.id)) invalid();
          models.add(model.id); const output = { id: model.id, name: text(model.name) ? model.name : model.id };
          if (model.reasoning !== undefined) {
            if (!model.reasoning || !Array.isArray(model.reasoning.efforts)) invalid();
            const efforts = new Set();
            output.reasoning = { efforts: model.reasoning.efforts.map(effort => {
              if (!effort || !text(effort.id) || efforts.has(effort.id)) invalid();
              efforts.add(effort.id); return { id: effort.id, name: text(effort.name) ? effort.name : effort.id };
            }) };
            if (text(model.reasoning.defaultEffort)) output.reasoning.defaultEffort = model.reasoning.defaultEffort;
          }
          return output;
        }) };
      });
      const failures = value.failures.map(failure => {
        if (!failure || !text(failure.id) || typeof failure.message !== 'string') invalid();
        // The native catalog can carry raw adapter errors, including URLs or credentials.
        return { id: failure.id, name: text(failure.name) ? failure.name : failure.id,
          message: failure.message === 'Model catalog loading timed out.' ? failure.message : 'Model catalog unavailable for this provider.' };
      });
      return { groups, failures };
    }
    // Only the plugin's owner RPC can attest to the routing service. Never infer
    // authorization from a native catalog, native default or successful save.
    function normalizeHealth(value) {
      const route = item => item && validText(item.provider, 200) && validText(item.model, 200)
        ? { provider: item.provider, model: item.model } : undefined;
      if (value?.service !== 'mounted' || !['valid', 'invalid'].includes(value.configuration) || typeof value.enabled !== 'boolean' ||
          !['allowlist', 'parent-only', 'unavailable'].includes(value.authorization) || !Array.isArray(value.allowedRoutes)) return;
      const nativeDefault = value.nativeDefault === null ? null : route(value.nativeDefault);
      const allowedRoutes = value.allowedRoutes.map(route);
      if (nativeDefault === undefined || allowedRoutes.includes(undefined) || (value.authorization === 'allowlist') !== (allowedRoutes.length > 0) ||
          new Set(allowedRoutes.map(modelKey)).size !== allowedRoutes.length) return;
      return { service: 'mounted', configuration: value.configuration, enabled: value.enabled,
        authorization: value.authorization, allowedRoutes, nativeDefault };
    }
    function catalogEfforts(model, t) {
      if (!model) return [];
      if (!model.reasoning || model.reasoning.efforts.length === 0) return [{ id: null, name: t('noEffort') }];
      return model.reasoning.efforts.filter(effort => effort.id !== 'default');
    }
    const effortKey = effort => JSON.stringify(effort);
    const emptyCatalog = { status: 'idle', groups: [], failures: [], error: '' };
    class ModelCatalog {
      constructor(ctx, timers = globalThis, timeoutMs = 20000) {
        this.timers = timers; this.timeoutMs = timeoutMs;
        this.ctx = ctx; this.disposed = false; this.listeners = new Set(); this.offs = [];
        this.snapshot = emptyCatalog;
        if (typeof ctx.remote?.$on === 'function') for (const event of CATALOG_EVENTS) {
          this.offs.push(ctx.remote.$on(event, () => this.invalidate()));
        }
      }
      subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
      getSnapshot = () => this.snapshot;
      publish(value) { this.snapshot = value; for (const listener of this.listeners) listener(); }
      load() {
        if (this.disposed) return Promise.resolve(false);
        if (this.inFlight) return this.inFlight.promise;
        const flight = {};
        this.inFlight = flight;
        flight.promise = Promise.resolve().then(() => {
          if (this.inFlight !== flight) return;
          const remote = routerRemote(this.ctx);
          flight.isolated = typeof remote?.modelCatalog === 'function';
          if (!flight.isolated && typeof this.ctx.remote?.models?.catalog !== 'function') throw Error('Native model catalog is unavailable');
          flight.controller = typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : undefined;
          const request = flight.isolated ? remote.modelCatalog(flight.controller?.signal) : this.ctx.remote.models.catalog();
          if (typeof this.timers.setTimeout !== 'function') return request;
          return Promise.race([request, new Promise((_resolve, reject) => {
            flight.timer = this.timers.setTimeout(() => {
              const error = Error('Model catalog request timed out. Refresh to try again.');
              error.code = 'catalog/timeout'; reject(error); flight.controller?.abort();
            }, this.timeoutMs);
          })]);
        }).then(response => {
          if (this.inFlight !== flight || this.refreshPending) return false;
          if (response?.ok !== true) throw Error('Model catalog request failed');
          const catalog = normalizeCatalog(response.value);
          const health = flight.isolated ? normalizeHealth(response.value.health) : undefined;
          this.publish({ status: 'ready', ...catalog, health, error: '' }); return true;
        }).catch(error => {
          if (this.inFlight === flight && !this.refreshPending) this.publish({ ...emptyCatalog, status: 'error',
            errorCode: error?.code === 'catalog/timeout' ? 'catalog/timeout' : 'catalog/unavailable' });
          return false;
        }).finally(() => {
          if (flight.timer !== undefined) this.timers.clearTimeout(flight.timer);
          if (this.inFlight !== flight) return;
          this.inFlight = undefined;
          if (this.refreshPending) { this.refreshPending = false; void this.load(); }
        });
        this.publish({ ...emptyCatalog, status: 'loading' });
        return flight.promise;
      }
      invalidate() {
        if (this.disposed) return;
        if (this.inFlight) { this.refreshPending = true; this.publish({ ...emptyCatalog, status: 'loading' }); }
        else void this.load();
      }
      cancelLoad() {
        this.inFlight?.controller?.abort();
        if (this.inFlight?.timer !== undefined) this.timers.clearTimeout(this.inFlight.timer);
        this.inFlight = undefined; this.refreshPending = false;
      }
      resetConnection() {
        if (this.disposed) return;
        this.cancelLoad();
        this.publish({ ...emptyCatalog }); void this.load();
      }
      find(provider, model) {
        if (this.snapshot.status !== 'ready' || this.snapshot.failures.some(failure => failure.id === provider)) return;
        return this.snapshot.groups.find(group => group.id === provider)?.models.find(item => item.id === model);
      }
      select(editor, index, key, expected, viewToken) {
        if (viewToken !== undefined && !editor.matchesView(viewToken)) return false;
        if (this.disposed || this.snapshot.status !== 'ready') return false;
        const candidate = editor.candidateRows()[index];
        if (!candidate || expected && stable(candidate) !== stable(expected)) return false;
        for (const group of this.snapshot.groups) for (const model of group.models) {
          if (key !== modelKey({ provider: group.id, model: model.id }) || !this.find(group.id, model.id)) continue;
          const options = catalogEfforts(model, editor.t);
          // Only a verified effort-less record yields null; no catalog is not null.
          const effort = options.some(option => option.id === null) ? null : options.some(option => option.id === model.reasoning?.defaultEffort) ? model.reasoning.defaultEffort : '';
          return editor.edit(next => { Object.assign(next.candidates[index], { provider: group.id, model: model.id, effort }); });
        }
        return false;
      }
      setEffort(editor, index, value, expected, viewToken) {
        if (viewToken !== undefined && !editor.matchesView(viewToken)) return false;
        const candidate = editor.candidateRows()[index];
        if (this.disposed || !candidate || expected && (candidate.id !== expected.id || modelKey(candidate) !== modelKey(expected))) return false;
        const option = catalogEfforts(this.find(candidate.provider, candidate.model), editor.t).find(option => effortKey(option.id) === value);
        if (!option) return false;
        return editor.edit(next => { next.candidates[index].effort = option.id; });
      }
      dispose() {
        if (this.disposed) return;
        this.disposed = true; this.cancelLoad();
        for (const off of this.offs) off(); this.offs = []; this.listeners.clear(); this.snapshot = emptyCatalog;
      }
    }

    class RouterEditor {
      constructor(ctx, t, timers = globalThis) {
        this.timers = timers; this.autosaveTimer = undefined; this.autosaveEpoch = 0; this.autosavePaused = false; this.composing = false; this.renamePending = false;
        this.ctx = ctx; this.t = t; this.form = ctx.configForms.get(ENTRY); this.mirror = ctx.configForms.describe();
        this.listeners = new Set(); this.disposed = false; this.generation = 0; this.connectionReset = false;
        this.saving = false; this.reloading = false; this.dirty = false; this.conflicted = false;
        this.error = ''; this.saved = false; this.savedButNotLive = false; this.receiptUnverified = false;
        this.read(); this.off = this.form.subscribe(() => this.read(true));
      }
      adopt(current) {
        this.configSet = configSetFrom(current.value, this.t('initialConfig'));
        this.draft = projectConfigSet(this.configSet);
        this.baseRevision = current.revision;
      }
      acceptLatest(current) {
        this.cancelAutosave();
        this.dirty = false; this.conflicted = false; this.autosavePaused = false; this.composing = false;
        this.saved = false; this.savedButNotLive = false;
        this.adopt(current);
      }
      read(notified = false) {
        const previous = this.host;
        this.host = this.form.getSnapshot();
        const current = this.host;
        if (!this.configSet) this.adopt(current);
        if (notified && current.status === 'ready' && previous !== current && this.connectionReset && !this.reloading) {
          // A fresh host notification may arrive after the first reconnect read failed.
          this.finishReset(current);
        }
        if (!this.saving && !this.reloading && !this.connectionReset && current.status === 'ready') {
          if (this.renamePending && current.revision !== this.baseRevision) {
            this.cancelAutosave();
            this.error = this.t('conflict');
          }
          if (this.receiptUnverified && notified) this.confirmReceipt(current);
          if (!this.receiptUnverified && this.dirty && current.revision !== this.baseRevision) {
            this.acceptLatest(current);
            this.error = this.t('conflict');
          } else if (!this.receiptUnverified && !this.dirty && (!this.conflicted || current.revision !== this.baseRevision)) {
            if (current.revision !== this.baseRevision) {
              this.saved = false; this.savedButNotLive = false; this.autosavePaused = false; this.conflicted = false;
            }
            this.adopt(current);
          }
        }
        if (!this.editable()) this.cancelAutosave();
        this.publish();
      }
      cancelAutosave() {
        this.autosaveEpoch++;
        if (this.autosaveTimer !== undefined) this.timers.clearTimeout(this.autosaveTimer);
        this.autosaveTimer = undefined; this.renamePending = false;
      }
      scheduleAutosave() {
        // Queue only from user edits; host notifications must never retry a failed write.
        this.cancelAutosave();
        if (!this.dirty || !this.editable() || this.autosavePaused || this.composing || !this.draftComplete()) return;
        const epoch = this.autosaveEpoch;
        this.autosaveTimer = this.timers.setTimeout(() => {
          if (this.disposed || epoch !== this.autosaveEpoch) return;
          this.autosaveTimer = undefined;
          void this.save();
        }, 600);
      }
      setComposing(value) {
        this.composing = value;
        if (value) this.cancelAutosave(); else this.scheduleAutosave();
      }
      scheduleRename(name, targetId) {
        this.cancelAutosave();
        const target = this.configSet.configs.find(row => row.id === targetId);
        if (this.canRenameConfig() && targetId === this.configSet.activeConfigId && target?.name !== configName(name) && this.availableConfigName(name, targetId)) {
          const token = this.viewToken(), epoch = this.autosaveEpoch;
          this.renamePending = true; this.error = '';
          this.autosaveTimer = this.timers.setTimeout(() => {
            if (this.disposed || epoch !== this.autosaveEpoch) return;
            this.read();
            if (epoch !== this.autosaveEpoch) return;
            this.autosaveTimer = undefined; this.renamePending = false;
            if (this.matchesView(token)) void this.renameConfig(name);
            else this.publish();
          }, 600);
        }
        this.publish();
      }
      publish() {
        const badDoc = invalidSource(this.host?.user) ? this.host.user : invalidSource(this.host?.value) ? this.host.value : undefined;
        // Unsupported documents may contain credentials. Leave the source in the host form.
        const invalidVersion = Number.isSafeInteger(badDoc?.ui?.schemaVersion) ? badDoc.ui.schemaVersion : undefined;
        const canRenameConfig = this.canRenameConfig();
        this.snapshot = { revision: this.baseRevision, status: this.host?.status, writable: this.host?.writable, draft: this.draft, configSet: this.storedDraft(), canManageConfigs: canRenameConfig && !this.renamePending, canRenameConfig, renamePending: !!this.renamePending, dirty: this.dirty, saving: this.saving, reloading: this.reloading, saved: this.saved, savedButNotLive: this.savedButNotLive, autosavePaused: this.autosavePaused, error: this.error, conflicted: this.conflicted, invalidSource: badDoc !== undefined, invalidVersion,
          roleIssue: badDoc !== undefined ? sourceRoleIssue(badDoc?.ui) : roleIssue(this.draft.roles, new Set(this.draft.candidates.map(row => row.id))),
          auditFile: badDoc === undefined ? this.host?.value?.auditFile : undefined, receiptUnverified: this.receiptUnverified, connectionReset: this.connectionReset };
        for (const listener of this.listeners) listener();
      }
      subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
      getSnapshot = () => this.snapshot;
      editable() {
        return !this.disposed && !this.conflicted && !this.saving && !this.reloading && !this.connectionReset && this.host.writable && this.host.status === 'ready' && !this.receiptUnverified && !invalidSource(this.host.value) && !invalidSource(this.host.user);
      }
      edit(update) {
        if (!this.editable() || this.renamePending) return false;
        const next = clone(this.draft); update(next);
        if (this.dirty && stable(next) === stable(this.draft)) return false;
        const restored = this.dirty && stable(next) === stable(projectConfigSet(this.configSet));
        this.draft = next;
        this.dirty = !restored; this.saved = false;
        this.autosavePaused = false; this.savedButNotLive = false; this.error = '';
        this.scheduleAutosave(); this.publish(); return true;
      }
      viewToken() { return stable([this.generation, this.baseRevision, this.configSet.activeConfigId]); }
      matchesView(token, requireWritable = true) {
        const current = this.form.getSnapshot();
        const activeId = value => value?.ui?.activeConfigId ?? 'config-1';
        if (this.disposed || token !== this.viewToken()) return false;
        if (!requireWritable) return true;
        return current.revision === this.baseRevision && activeId(current.value) === activeId(this.host.value) &&
          current.status === 'ready' && current.writable && !invalidSource(current.value) && !invalidSource(current.user);
      }
      storedDraft() {
        const next = clone(this.configSet);
        next.enabled = this.draft.enabled; next.limits = clone(this.draft.limits);
        const current = next.configs.find(item => item.id === next.activeConfigId);
        current.candidates = clone(this.draft.candidates);
        if (this.draft.roles === undefined) delete current.roles; else current.roles = clone(this.draft.roles);
        if (this.draft.defaultCandidateId === undefined) delete current.defaultCandidateId; else current.defaultCandidateId = this.draft.defaultCandidateId;
        return next;
      }
      draftComplete() {
        return validDraft(this.draft);
      }
      canRenameConfig() {
        return this.editable() && !this.dirty && !this.composing && !this.autosavePaused && !this.savedButNotLive && validDraft(this.draft);
      }
      canManageConfigs() { return !this.renamePending && this.canRenameConfig(); }
      availableConfigName(name, exceptId) {
        return validConfigName(name) && !this.configSet.configs.some(row => row.id !== exceptId && configName(row.name).toLowerCase() === configName(name).toLowerCase());
      }
      async changeConfigSet(update, operation = 'preset') {
        // A discrete operation is not an editable draft; show only the confirmed collection.
        const before = stable([this.host.value, this.host.user]), revision = this.baseRevision;
        this.read();
        if (!this.canManageConfigs() || revision !== this.baseRevision || before !== stable([this.host.value, this.host.user])) return false;
        const next = this.storedDraft();
        if (update(next) === false || !validConfigSets(next)) return false;
        this.cancelAutosave();
        return this.persist(next, operation);
      }
      createConfig(name, copyCurrent = false) {
        if (typeof copyCurrent !== 'boolean' || !this.availableConfigName(name) || this.configSet.configs.length >= 32) return Promise.resolve(false);
        return this.changeConfigSet(next => {
          let index = 1; while (next.configs.some(row => row.id === 'config-' + index)) index++;
          const id = 'config-' + index;
          const source = next.configs.find(row => row.id === next.activeConfigId);
          const candidates = clone(source.candidates);
          if (!copyCurrent) for (const candidate of candidates) candidate.description = '';
          next.configs.push({ id, name: configName(name), ...(source.defaultCandidateId === undefined ? {} : { defaultCandidateId: source.defaultCandidateId }), candidates,
            ...(source.roles === undefined ? {} : { roles: copyCurrent ? clone(source.roles) : [] }) });
          next.activeConfigId = id;
        });
      }
      renameConfig(name) {
        const activeId = this.configSet.activeConfigId;
        if (!this.availableConfigName(name, activeId)) return Promise.resolve(false);
        return this.changeConfigSet(next => {
          const row = next.configs.find(row => row.id === next.activeConfigId);
          if (row.name === configName(name)) return false;
          row.name = configName(name);
        });
      }
      switchConfig(id) {
        return this.changeConfigSet(next => {
          const target = next.configs.find(row => row.id === id);
          if (!target || id === next.activeConfigId) return false;
          if (next.enabled && !target.defaultCandidateId) { this.error = this.t('switchNeedsDefault'); this.publish(); return false; }
          next.activeConfigId = id;
        }, 'switch');
      }
      deleteConfig(id, confirmed = false) {
        if (confirmed !== true) return Promise.resolve(false);
        return this.changeConfigSet(next => {
          if (id === next.activeConfigId || next.configs.length <= 1 || !next.configs.some(row => row.id === id)) return false;
          next.configs = next.configs.filter(row => row.id !== id);
        });
      }
      addRole() {
        const roles = this.draft.roles ?? [];
        if (roles.length >= MAX_ROLES || !this.draft.candidates.some(rowComplete)) return false;
        const original = this.configSet.configs.find(row => row.id === this.configSet.activeConfigId).roles ?? [];
        const reserved = new Set([...roles, ...original].map(row => row.id));
        let index = 1; while (reserved.has('role-' + index)) index++;
        // Never infer a recommendation from the first candidate or the star.
        return this.edit(next => { (next.roles ??= []).push({ id: 'role-' + index, name: '', levels: [blankLevel()] }); });
      }
      discardBlankRole(role) {
        if (this.composing || !this.draft.roles?.includes(role) || role.name || role.description || role.handoff || !role.levels.every(isBlankLevel)) return;
        // The public snapshot includes unsaved rows. Only the baseline distinguishes new roles.
        const original = this.configSet.configs.find(row => row.id === this.configSet.activeConfigId);
        if (!original.roles?.some(row => row.id === role.id)) this.removeRole(role.id);
      }
      removeRole(id) {
        if (!this.draft.roles?.some(row => row.id === id)) return false;
        const original = this.configSet.configs.find(row => row.id === this.configSet.activeConfigId);
        return this.edit(next => {
          next.roles = next.roles.filter(row => row.id !== id);
          // Discarding the first unfinished role is a no-op on legacy presets.
          if (!next.roles.length && original.roles === undefined) delete next.roles;
        });
      }
      candidateRows() { return this.draft.candidates; }
      addCandidate() {
        const rows = this.candidateRows();
        if (rows.length >= MAX_CANDIDATES) return false;
        const persisted = configSetFrom(this.host.value, this.t('initialConfig'));
        const original = persisted.configs.find(config => config.id === this.configSet.activeConfigId)?.candidates ?? [];
        const reserved = new Set([...rows, ...original].map(candidate => candidate.id));
        let index = 1; while (reserved.has('candidate-' + index)) index++;
        // Empty model/effort deliberately block autosave until explicitly selected.
        return this.edit(next => next.candidates.push({ id: 'candidate-' + index, name: '', provider: '', model: '', effort: '', description: '' }));
      }
      removeCandidate(id) {
        if (!this.candidateRows().some(row => row.id === id) || profileReferences(this.draft, id).length) return false;
        return this.edit(next => { next.candidates = next.candidates.filter(row => row.id !== id); });
      }
      discardIncompleteCandidate(id) {
        const row = this.candidateRows().find(item => item.id === id);
        if (!this.editable() || !row || rowComplete(row) || profileReferences(this.draft, id).length || projectConfigSet(this.configSet).candidates.some(item => item.id === id)) return;
        this.draft = { ...this.draft, candidates: this.candidateRows().filter(item => item.id !== id) };
        this.composing = false;
        this.dirty = stable(this.draft) !== stable(projectConfigSet(this.configSet));
        this.scheduleAutosave(); this.publish();
      }
      resetConnection() {
        if (this.disposed) return;
        this.cancelAutosave(); this.composing = false;
        this.generation++; this.connectionReset = true; this.conflicted = true;
        this.saving = false; this.reloading = false; this.saved = false; this.savedButNotLive = false;
        this.resetBaseline = this.mirror.getSnapshot?.();
        this.error = this.t('connectionReset'); this.publish();
        return this.reload();
      }
      finishReset(current) {
        const mirror = this.mirror.getSnapshot?.();
        // Native mirrors retain a ready but stale view on read failure.
        if (mirror && (mirror.status !== 'ready' || mirror.error || !mirror.view || mirror.view === this.resetBaseline?.view)) return false;
        this.connectionReset = false; this.resetBaseline = undefined;
        if (this.receiptUnverified && this.confirmReceipt(current)) return true;
        const wasPending = this.receiptUnverified || this.dirty;
        this.receiptUnverified = false; this.pendingDesired = undefined;
        this.acceptLatest(current);
        this.error = wasPending ? this.t('connectionChangesNotConfirmed') : '';
        return true;
      }
      confirmReceipt(current) {
        if (this.pendingDesired === undefined || current.status !== 'ready' || stable(current.user?.ui) !== stable(this.pendingDesired)) return false;
        // An effective match alone is not a receipt: the surrounding documents must
        // also be legitimate sources; outer illegal keys keep the save not-live.
        const effective = !invalidSource(current.user) && !invalidSource(current.value) &&
          stable(normalizeAckUi(current.value?.ui)) === stable(normalizeAckUi(this.pendingDesired));
        this.receiptUnverified = false; this.pendingDesired = undefined;
        this.autosavePaused = !effective;
        this.dirty = false; this.saved = effective; this.savedButNotLive = !effective; this.conflicted = false;
        this.adopt(current);
        this.error = '';
        return true;
      }
      async reload() {
        if (this.saving || this.reloading || this.disposed) return;
        this.cancelAutosave(); this.composing = false;
        const generation = this.generation;
        this.reloading = true; this.publish();
        try {
          await this.mirror.load();
          if (this.disposed || generation !== this.generation) return;
          const current = this.form.getSnapshot();
          if (current.status !== 'ready') this.error = this.t('unavailable');
          else if (this.connectionReset) this.finishReset(current);
          else if (this.receiptUnverified && !this.confirmReceipt(current)) this.error = this.t('verifyFailed');
        } catch (error) { if (!this.disposed && generation === this.generation) this.error = error.message ?? String(error); }
        finally { if (!this.disposed && generation === this.generation) { this.reloading = false; this.read(); } }
      }
      async save() {
        this.cancelAutosave();
        if (this.disposed || this.composing) return false;
        this.read();
        if (!this.dirty || !this.editable() || this.autosavePaused) return false;
        const desired = this.storedDraft();
        if (!this.draftComplete() || !validConfigSets(desired)) { this.error = this.t('invalidDraft'); this.publish(); return false; }
        return this.persist(desired, 'edit');
      }
      async persist(desired, operation) {
        const revision = this.baseRevision, generation = this.generation;
        const live = () => !this.disposed && generation === this.generation;
        this.autosavePaused = true;
        this.saving = true; this.error = ''; this.saved = false; this.pendingDesired = desired; this.receiptUnverified = true; this.publish();
        let accepted = false;
        let failure;
        let explicitFailure = false;
        try {
          try {
            const response = await this.ctx.remote.settings.mutate(ENTRY, [{ op: 'set', path: ['ui'], value: desired }], revision);
            if (!live()) return false;
            accepted = response?.ok === true;
            explicitFailure = response?.ok === false;
            failure = response?.error;
          } catch (error) {
            if (!live()) return false;
            // A thrown transport error is never a definite refusal.
            failure = { message: error?.message ?? String(error) };
          }
          // A gateway/transport error may also be reported after a committed write.
          const rejected = explicitFailure && ['settings/rejected', 'settings/conflict', 'gateway/bad-request'].includes(failure?.code);
          if (rejected) {
            this.receiptUnverified = false; this.pendingDesired = undefined;
            this.autosavePaused = operation === 'edit';
            this.conflicted = failure.code === 'settings/conflict';
            const busy = failure.message === 'CONFIG_BUSY' || failure.message === 'Wait for existing preparation and child work to settle before changing an enabled policy';
            this.error = this.conflicted ? this.t('conflict') : busy ? this.t(operation === 'switch' ? 'switchBusy' : 'saveBusy') : failure.message || this.t('saveFailed');
          } else if (!accepted) this.error = failure?.message || this.t('writeUncertain');

          const beforeRead = this.mirror.getSnapshot?.();
          try { await this.mirror.load(); } catch { /* Read failure cannot change the write outcome. */ }
          if (!live()) return false;
          const current = this.form.getSnapshot(), mirror = this.mirror.getSnapshot?.();
          const fresh = mirror && mirror.status === 'ready' && !mirror.error && mirror.view && mirror.view !== beforeRead?.view;
          if (rejected && this.conflicted && current.status === 'ready' && (current.revision !== revision || fresh)) {
            this.acceptLatest(current);
          } else if (!rejected && !this.confirmReceipt(current) && accepted) this.error = this.t('verifyFailed');
        } finally { if (live()) { this.saving = false; this.read(); } }
        return this.saved;
      }
      dispose() { if (this.disposed) return; this.cancelAutosave(); this.disposed = true; this.generation++; this.off(); this.listeners.clear(); }
    }

    // ── Settings section ──
    // Native settings.section page with one nav row and automatic saving
    // through RouterEditor. Host design tokens follow light and dark modes.
    const SECTION_ID = 'delegation-router';
    const ICONS = {
      plus: ['M12 5l0 14', 'M5 12l14 0'],
      chevron: ['M9 6l6 6l-6 6'],
      back: ['M5 12l14 0', 'M5 12l6 6', 'M5 12l6 -6'],
      search: ['M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M21 21l-6 -6'],
      trash: ['M4 7l16 0', 'M10 11l0 6', 'M14 11l0 6', 'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12', 'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3'],
      check: ['M5 12l5 5l10 -10'],
      bulb: ['M3 12h1m8 -9v1m8 8h1m-15.4 -6.4l.7 .7m12.1 -.7l-.7 .7', 'M9 16a5 5 0 1 1 6 0a3.5 3.5 0 0 0 -1 3a2 2 0 0 1 -4 0a3.5 3.5 0 0 0 -1 -3', 'M9.7 17l4.6 0'],
      star: ['M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873l-6.158 -3.245'],
      starFilled: ['M8.243 7.34l-6.38 .925l-.113 .023a1 1 0 0 0 -.44 1.684l4.622 4.499l-1.09 6.355l-.013 .11a1 1 0 0 0 1.464 .944l5.706 -3l5.693 3l.1 .046a1 1 0 0 0 1.352 -1.1l-1.091 -6.355l4.624 -4.5l.078 -.085a1 1 0 0 0 -.633 -1.62l-6.38 -.926l-2.852 -5.78a1 1 0 0 0 -1.794 0l-2.853 5.78z']
    };
    const STYLE = [
      '.dr-root { --dr-text: var(--dsw-alias-label-primary); --dr-text-2: var(--dsw-alias-label-secondary); --dr-text-3: var(--dsw-alias-label-tertiary); --dr-border: var(--dsw-alias-border-l3); --dr-border-soft: var(--dsw-alias-border-l4); --dr-fill: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2)); --dr-stroke: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4)); --dr-accent: var(--dsw-alias-brand-primary-new-colorprimary-new-color); --dr-link: color-mix(in srgb, var(--dsw-alias-brand-primary-new-colorprimary-new-color) 80%, var(--dsw-alias-label-primary)); --dr-error: var(--dsw-alias-state-error-primary); --dr-error-fill: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); --dr-hover: var(--dsw-alias-interactive-bg-hover); display: grid; min-width: 0; color: var(--dr-text); font-size: 14px; line-height: 1.6; }',
      '.dr-root *, .dr-root *::before, .dr-root *::after { box-sizing: border-box; }',
      '.dr-root h2, .dr-root h3, .dr-root h4, .dr-root p { margin: 0; }',
      // :where keeps this reset at one class of specificity, so a single-class colour rule such as .dr-btn-primary still wins.
      '.dr-root :where(button, input, select, textarea) { font: inherit; color: inherit; }',
      '.dr-i { width: 16px; height: 16px; flex: none; }',
      '.dr-page { display: grid; gap: 20px; min-width: 0; padding-bottom: 8px; }',
      '.dr-head, .dr-sec, .dr-sub-head { display: grid; gap: 8px; min-width: 0; }',
      '.dr-presets { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; min-width: 0; }',
      '.dr-head-top, .dr-sec-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }',
      '.dr-sec-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
      '.dr-grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(192px, 100%), 1fr)); align-items: start; gap: 12px; min-width: 0; }',
      '.dr-sec-head { align-items: baseline; }',
      '.dr-title { font-size: 18px; line-height: 1.35; font-weight: 600; }',
      '.dr-sec-title { font-size: 14px; line-height: 1.4; font-weight: 600; }',
      '.dr-desc { color: var(--dr-text-2); }',
      '.dr-hint { color: var(--dr-text-2); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }',
      '.dr-switch-row { display: inline-flex; align-items: center; gap: 8px; flex: none; color: var(--dr-text-2); font-size: 13px; white-space: nowrap; }',
      '.dr-switch { position: relative; width: 36px; height: 24px; flex: none; padding: 0; border: 0; border-radius: 999px; background: transparent; cursor: pointer; }',
      '.dr-switch::before { content: ""; position: absolute; left: 0; right: 0; top: 2px; height: 20px; border-radius: 999px; background: var(--dr-border); transition: background-color .15s ease; }',
      '.dr-switch::after { content: ""; position: absolute; top: 4px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-bg-base, #fff); box-shadow: 0 1px 2px rgba(0, 0, 0, .25); transition: transform .15s ease; }',
      '.dr-switch.on::before { background: var(--dsw-alias-brand-primary); }',
      '.dr-switch.on::after { transform: translateX(16px); }',
      '.dr-switch:disabled { opacity: .5; cursor: not-allowed; }',
      '.dr-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; padding: 0 14px; border: 1px solid var(--dr-border); border-radius: 8px; background: transparent; cursor: pointer; white-space: nowrap; font-weight: 500; transition: background-color .15s ease, opacity .15s ease; }',
      '.dr-btn:hover:not(:disabled) { background: var(--dr-hover); }',
      '.dr-btn-primary, .dr-btn-primary:hover:not(:disabled) { border-color: transparent; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base, #fff); }',
      '.dr-btn-primary:hover:not(:disabled) { opacity: .88; }',
      '.dr-btn-sm { min-height: 28px; padding: 0 10px; font-size: 13px; }',
      '.dr-btn-danger { border-color: transparent; color: var(--dr-error); }',
      '.dr-btn:disabled, .dr-link:disabled, .dr-chip:disabled, .dr-star:disabled, .dr-back:disabled { opacity: .45; cursor: not-allowed; }',
      '.dr-link { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; padding: 0; border: 0; background: none; color: var(--dr-link); cursor: pointer; font-size: 13px; font-weight: 500; }',
      '.dr-link:hover:not(:disabled) { text-decoration: underline; }',
      '.dr-back { display: inline-flex; align-items: center; gap: 4px; justify-self: start; min-height: 28px; padding: 0 8px 0 4px; border: 0; border-radius: 8px; background: none; color: var(--dr-text-2); cursor: pointer; font-size: 13px; }',
      '.dr-back:hover:not(:disabled) { background: var(--dr-hover); color: var(--dr-text); }',
      '.dr-status { display: grid; gap: 6px; padding: 12px 14px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); }',
      '.dr-status.is-error { border-color: color-mix(in srgb, var(--dr-error) 40%, transparent); }',
      '.dr-status.is-quiet { padding: 0; border: 0; background: transparent; color: var(--dr-text-2); font-size: 12px; }',
      '.dr-preset-select { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }',
      '.dr-preset-select > .dr-link { margin-inline-start: auto; }',
      '.dr-status-row { display: flex; align-items: center; gap: 10px; }',
      '.dr-status-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; font-weight: 500; }',
      '.dr-status.is-error .dr-status-text { color: var(--dr-error); }',
      '.dr-text-error { color: var(--dr-error); }',
      '.dr-banner { padding: 10px 14px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); color: var(--dr-text-2); }',
      '.dr-chips { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }',
      '.dr-chip { min-height: 30px; max-width: 100%; padding: 0 12px; border: 1px solid var(--dr-border); border-radius: 999px; background: transparent; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.dr-chip:hover:not(:disabled) { background: var(--dr-hover); }',
      '.dr-chip.on { border-color: transparent; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base, #fff); font-weight: 500; }',
      '.dr-list { display: grid; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); overflow: hidden; }',
      '.dr-row { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 6px 8px 6px 4px; border-top: 1px solid var(--dr-border-soft); }',
      '.dr-row:first-child { border-top: 0; }',
      '.dr-star { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: none; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--dr-text-3); cursor: pointer; }',
      '.dr-star:hover:not(:disabled) { background: var(--dr-hover); color: var(--dr-text); }',
      '.dr-star.on { color: var(--dr-accent); }',
      '.dr-row-main { display: grid; flex: 1 1 auto; gap: 1px; min-width: 0; padding: 4px 8px; border: 0; border-radius: 8px; background: none; text-align: left; cursor: pointer; }',
      '.dr-row-main:hover { background: var(--dr-hover); }',
      '.dr-row-name { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; font-weight: 500; }',
      '.dr-row-name > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.dr-row-meta { color: var(--dr-text-2); font: 12px/1.5 var(--ds-font-family-code, monospace); overflow-wrap: anywhere; }',
      '.dr-row-desc { color: var(--dr-text-2); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }',
      '.dr-row-chevron { margin-right: 4px; color: var(--dr-text-3); pointer-events: none; }',
      '.dr-tag { display: inline-flex; align-items: center; flex: none; padding: 0 6px; border-radius: 4px; background: var(--dr-hover); color: var(--dr-text-2); font-size: 12px; line-height: 20px; font-weight: 500; }',
      '.dr-tag-strong { background: color-mix(in srgb, var(--dr-accent) 14%, transparent); color: var(--dr-link); }',
      '.dr-role-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; min-width: 0; padding: 10px 14px; text-align: start; border: 0; background: transparent; overflow-wrap: anywhere; cursor: pointer; }',
      '.dr-role-content { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; min-width: 0; }',
      '.dr-role-row + .dr-role-row, .dr-level { border-top: 1px solid var(--dr-border-soft); }',
      '.dr-role-row:hover { background: var(--dr-hover); }',
      '.dr-role-row:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: -3px; }',
      '.dr-role-title { display: grid; flex: 1 1 124px; min-width: 0; }',
      '.dr-role-levels { flex: 4 1 290px; min-width: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(132px, 100%), 1fr)); gap: 8px 12px; }',
      '.dr-role-cell { display: grid; align-content: start; gap: 2px; min-width: 0; font-size: 13px; }',
      '.dr-level { display: grid; gap: 8px; padding-top: 10px; min-width: 0; }',
      '.dr-role-editor, .dr-role-editor .dr-sec-head { min-width: 0; overflow-wrap: anywhere; }',
      '.dr-role-editor .dr-textarea { min-height: 64px; }',
      '.dr-role-editor [aria-invalid=true] { border-color: var(--dr-error); }',
      '.dr-role-editor :focus-visible, .dr-root [data-role-matrix] .dr-btn:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: 2px; }',
      '.dr-empty { display: grid; justify-items: center; gap: 6px; padding: 28px 16px; border: 1px dashed var(--dr-border); border-radius: 12px; text-align: center; }',
      '.dr-empty-title { font-weight: 500; }',
      '.dr-empty-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 6px; }',
      '.dr-editor { display: grid; gap: 14px; padding: 16px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); }',
      '.dr-editor-head { display: grid; gap: 4px; }',
      '.dr-editor-title { font-size: 14px; font-weight: 600; }',
      '.dr-field { display: grid; gap: 6px; min-width: 0; }',
      '.dr-field > span { color: var(--dr-text-2); font-size: 13px; }',
      '.dr-input { width: 100%; min-width: 0; min-height: 34px; padding: 0 12px; border: 1px solid var(--dr-border); border-radius: 8px; background: var(--dsw-alias-bg-base, transparent); outline: none; }',
      'select.dr-input { padding-right: 8px; }',
      '.dr-textarea { min-height: 84px; padding: 8px 12px; resize: vertical; line-height: 1.6; }',
      '.dr-input:disabled { opacity: .55; cursor: not-allowed; }',
      '.dr-input:focus-visible, .dr-btn:focus-visible, .dr-link:focus-visible, .dr-back:focus-visible, .dr-chip:focus-visible, .dr-star:focus-visible, .dr-row-main:focus-visible, .dr-switch:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: 2px; }',
      '.dr-editor-foot { display: flex; align-items: center; gap: 8px; }',
      '.dr-editor-foot > .dr-hint { flex: 1 1 auto; }',
      '.dr-box-wrap { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; flex: none; }',
      '.dr-box-wrap input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }',
      '.dr-box-wrap input:disabled { cursor: not-allowed; }',
      '.dr-box { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border: 1px solid var(--dr-border); border-radius: 4px; background: var(--dsw-alias-bg-base, transparent); color: transparent; }',
      '.dr-box .dr-i { width: 12px; height: 12px; stroke-width: 2.5; }',
      '.dr-box-wrap input:checked + .dr-box { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base, #fff); }',
      '.dr-box-wrap input:focus-visible + .dr-box { outline: 2px solid var(--dr-accent); outline-offset: 2px; }',
      '.dr-box-wrap input:disabled + .dr-box { opacity: .45; }',
      '.dr-check { display: flex; align-items: flex-start; gap: 10px; min-width: 0; cursor: pointer; }',
      '.dr-check > span:last-child { min-width: 0; overflow-wrap: anywhere; }',
      '.dr-scope-list { display: grid; max-height: 280px; overflow-y: auto; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); }',
      '.dr-scope { padding: 6px 12px 6px 8px; border-top: 1px solid var(--dr-border-soft); }',
      '.dr-scope:first-child { border-top: 0; }',
      '.dr-scope.is-off { cursor: not-allowed; opacity: .6; }',
      '.dr-search { position: relative; display: flex; align-items: center; }',
      '.dr-search .dr-i { position: absolute; left: 12px; color: var(--dr-text-3); pointer-events: none; }',
      '.dr-search .dr-input { padding-left: 34px; }',
      '.dr-card { display: grid; gap: 10px; padding: 14px 16px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); }',
      '.dr-review-summary { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; color: var(--dr-text-2); font-size: 12px; }',
      '.dr-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }',
      '.dr-card-title { display: grid; gap: 2px; min-width: 0; }',
      '.dr-card-title strong { overflow-wrap: anywhere; font-weight: 600; }',
      '.dr-diff { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(192px, 100%), 1fr)); gap: 12px; min-width: 0; }',
      '.dr-diff > div { display: grid; align-content: start; gap: 8px; min-width: 0; padding: 8px 10px; border-radius: 8px; background: var(--dr-hover); }',
      '.dr-diff > div:last-child { background: transparent; padding: 0; }',
      '.dr-diff-label { color: var(--dr-text-2); font-size: 12px; }',
      '.dr-diff p { overflow-wrap: anywhere; }',
      '.dr-list-plain { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }',
      '.dr-list-plain li { overflow-wrap: anywhere; }',
      '.dr-bar { position: sticky; bottom: -24px; display: flex; align-items: center; gap: 12px; margin: 4px -24px -24px; padding: 12px 24px 16px; border-top: 1px solid var(--dr-stroke); background: var(--dsw-alias-bg-base, #fff); }',
      '.dr-bar > .dr-check { flex: 1 0 100%; }',
      '.dr-bar:has(> .dr-check) { flex-wrap: wrap; justify-content: flex-end; }',
      '.dr-bar > .dr-hint { flex: 1 1 auto; }',
      '.dr-preset-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; padding: 10px 12px 10px 16px; border-top: 1px solid var(--dr-border-soft); }',
      '.dr-preset-row:first-child { border-top: 0; }',
      '.dr-preset-info { display: grid; gap: 2px; min-width: 0; }',
      '.dr-preset-name { display: flex; align-items: center; gap: 8px; min-width: 0; font-weight: 500; overflow-wrap: anywhere; }',
      '.dr-preset-meta { color: var(--dr-text-2); font-size: 12px; }',
      '.dr-preset-actions, .dr-confirm, .dr-rename, .dr-create { display: flex; align-items: center; gap: 8px; }',
      '.dr-preset-actions, .dr-confirm { flex: none; }',
      '.dr-confirm-text { color: var(--dr-text-2); font-size: 13px; }',
      '.dr-rename { flex: 1 1 auto; min-width: 0; }',
      '.dr-create { flex-wrap: wrap; }',
      '.dr-create .dr-input { flex: 1 1 200px; }',
      '.dr-limits { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: 12px; }',
      '.dr-catalog { display: grid; gap: 6px; }',
      '.dr-catalog-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--dr-text-2); font-size: 12px; }',
      '.dr-footer { display: grid; gap: 6px; padding-top: 4px; border-top: 1px solid var(--dr-border-soft); }',
      '@media (prefers-reduced-motion: reduce) { .dr-root * { transition: none !important; } }'
    ].join('\n');
    const noopSubscribe = () => () => {};
    const cx = (...names) => names.filter(Boolean).join(' ');
    const routeLabel = (row, t) => [row.provider, row.model, row.effort === null ? t('defaultCandidateNoEffort') : row.effort].filter(Boolean).join(' / ');
    function icon(name, className, filled) {
      return h('svg', { className: cx('dr-i', className), viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true, fill: filled ? 'currentColor' : 'none',
        stroke: filled ? 'none' : 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' },
        ICONS[name].map((d, index) => h('path', { key: index, d })));
    }
    function incompleteReason(state) {
      if (state.draft.candidates.some(row => !rowComplete(row)) || state.draft.candidates.length > MAX_CANDIDATES) return 'incompleteCandidate';
      const ids = new Set(state.draft.candidates.map(row => row.id));
      if (state.draft.defaultCandidateId !== undefined && !ids.has(state.draft.defaultCandidateId)) return 'incompleteDefault';
      if (state.draft.enabled && state.draft.defaultCandidateId === undefined) return 'incompleteDefault';
      if (LIMIT_KEYS.some(key => !limitValid(key, state.draft.limits?.[key]))) return 'incompleteLimits';
      return state.roleIssue?.key ?? 'invalidDraft';
    }
    function statusInfo(editor, state) {
      if (state.status !== 'ready') return { key: state.status === 'loading' ? 'loading' : 'unavailable' };
      // An accepted save that a higher layer overrides is the outcome of the user's last action, so it outranks the read-only state the override may also cause.
      if (state.saving) return { key: 'saving' };
      if (state.savedButNotLive) return { key: 'savedButNotLive' };
      if (state.invalidSource || !state.writable) return { key: 'readOnly' };
      if (state.connectionReset) return { key: 'connectionReset' };
      if (state.receiptUnverified) return { key: 'verifyFailed' };
      if (state.conflicted || state.error === editor.t('conflict')) return { key: 'conflict' };
      if (state.error === editor.t('connectionChangesNotConfirmed')) return { key: 'connectionChangesNotConfirmed' };
      if (state.renamePending) return { key: 'autosavePending' };
      if (state.error === editor.t('switchBusy')) return { key: 'switchBusy' };
      if (state.error) return { key: state.dirty ? 'autosaveFailed' : 'operationFailed' };
      if (state.dirty) return editor.draftComplete() ? { key: 'autosavePending' } : { key: 'autosaveIncomplete', reason: incompleteReason(state) };
      return { key: state.saved ? 'saved' : 'autosave' };
    }
    function SaveStatus({ editor, state, t }) {
      const status = statusInfo(editor, state);
      const message = t(status.key);
      const showError = state.error && state.error !== message && !state.invalidSource;
      const issue = state.roleIssue;
      const issueText = issue && [issue.presetIndex !== undefined && t('activeConfig') + ' #' + (issue.presetIndex + 1),
        issue.roleIndex !== undefined && t('roles') + ' #' + (issue.roleIndex + 1),
        issue.levelIndex !== undefined && 'L' + (issue.levelIndex + 1), t(issue.key)].filter(Boolean).join(' · ');
      return h('div', {
        className: cx('dr-status', (state.error || state.invalidSource || state.conflicted) && 'is-error', ['saved', 'autosave'].includes(status.key) && 'is-quiet'),
        'data-autosave': true
      }, h('div', { className: 'dr-status-row' },
        h('span', { role: 'status', 'aria-label': t('workspaceStatus'), 'aria-live': 'polite', 'aria-atomic': true, className: 'dr-status-text' },
          message, status.reason ? ' ' + (status.reason === issue?.key ? issueText : t(status.reason)) : null)),
        state.invalidSource ? h('p', { role: 'alert', className: 'dr-hint' }, t('invalidSourceTitle') +
          (state.invalidVersion === undefined ? '' : ' (ui.schemaVersion: ' + state.invalidVersion + ')') + ' · ' + t('invalidSource')) : null,
        issueText && status.reason !== issue.key ? h('p', { role: 'alert', className: 'dr-hint dr-text-error' }, issueText) : null,
        state.receiptUnverified || state.savedButNotLive || state.error && state.dirty ? h('p', { role: 'status', className: 'dr-hint' }, t('configNotConfirmed')) : null,
        showError ? h('p', { role: 'alert', className: 'dr-hint' }, state.error) : null);
    }
    // View navigation lives outside React state so the same store can drive the
    // settings page in any React version and in the headless tests.
    class RouterView {
      constructor() {
        this.listeners = new Set();
        this.snapshot = { view: 'main', editing: undefined, newName: '', renameId: undefined, renameName: '', deleteId: undefined };
        this.subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
        this.getSnapshot = () => this.snapshot;
      }
      update(patch) { this.snapshot = { ...this.snapshot, ...patch }; for (const listener of this.listeners) listener(); }
      go(view) { this.update({ view, editing: undefined, role: undefined, newName: '', renameId: undefined, renameName: '', deleteId: undefined }); }
      openRole(id, presetId) { this.update({ view: 'role', role: { id, presetId }, editing: undefined }); }
      open(row, presetId) { this.update({ view: 'main', role: undefined, editing: { id: row.id, presetId, isNew: !row.model } }); }
    }
    function Button({ label, iconName, variant, disabled, ariaLabel, onClick }) {
      return h('button', { type: 'button', className: cx('dr-btn', variant && 'dr-btn-' + variant), disabled: !!disabled, 'aria-label': ariaLabel, onClick }, iconName ? icon(iconName) : null, label);
    }
    function Switch({ checked, label, disabled, onClick }) {
      return h('button', { type: 'button', role: 'switch', className: cx('dr-switch', checked && 'on'), 'aria-checked': !!checked, 'aria-label': label, disabled: !!disabled, onClick });
    }
    function SubHead({ title, desc, t, onBack }) {
      return h('header', { className: 'dr-sub-head' },
        h('button', { type: 'button', className: 'dr-back', onClick: onBack }, icon('back'), t('back')),
        h('h2', { className: 'dr-title' }, title),
        desc ? h('p', { className: 'dr-desc' }, desc) : null);
    }
    function RouterIcon({ size }) {
      return h('svg', { viewBox: '0 0 24 24', width: size ?? 16, height: size ?? 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M3 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0' }),
        h('path', { d: 'M19 7a2 2 0 1 0 0 -4a2 2 0 1 0 0 4z' }),
        h('path', { d: 'M11 19h5.5a3.5 3.5 0 0 0 0 -7h-8a3.5 3.5 0 0 1 0 -7h4.5' }));
    }
    function CatalogPanel({ catalog, state, blocked, t }) {
      const count = state.groups.reduce((total, group) => total + group.models.length, 0);
      const statusText = state.status === 'ready' ? t('catalogReady') + ' · ' + state.groups.length + ' ' + t('providers') + ' / ' + count + ' ' + t('models') : state.status === 'loading' ? t('catalogLoading') : '';
      return h('section', { className: 'dr-catalog', 'data-model-catalog': true },
        h('div', { className: 'dr-catalog-head' },
          h('span', { role: 'status', 'aria-live': 'polite' }, statusText),
          h(Button, { label: t(state.status === 'loading' ? 'catalogLoading' : 'catalogRefresh'), variant: 'sm', disabled: blocked || !catalog || state.status === 'loading', onClick: () => { if (!blocked) return catalog?.load(); } })),
        state.status === 'error' ? h('p', { role: 'alert', className: 'dr-hint' }, t(state.errorCode === 'catalog/timeout' ? 'catalogTimeout' : 'catalogFailed')) : null,
        state.failures.length ? h('div', { role: 'alert', className: 'dr-hint' },
          h('p', null, t('catalogPartial')),
          h('ul', { className: 'dr-list-plain' }, state.failures.map(failure => h('li', { key: failure.id }, failure.name + ' (' + failure.id + ')')))) : null,
        state.status === 'ready' && count === 0 ? h('p', { role: 'status', className: 'dr-hint' }, t('catalogEmpty')) : null);
    }
    const onAllowlist = (health, row) => health.allowedRoutes.some(route => route.provider === row.provider && route.model === row.model);
    function HealthPanel({ catalog, snapshot, state, editing, t }) {
      const loading = snapshot.status === 'loading';
      const health = snapshot.health;
      const config = state.invalidSource || health?.configuration === 'invalid' ? 'configInvalid'
        : state.status !== 'ready' || state.dirty || state.receiptUnverified || state.saving || state.reloading || state.connectionReset || state.savedButNotLive || state.renamePending || state.conflicted ? 'configPending'
        : health?.enabled !== state.draft.enabled ? 'configMismatch' : 'configValid';
      const auth = health?.authorization === 'allowlist' ? 'authList' : health?.authorization === 'parent-only' ? 'authParent' : 'authUnavailable';
      const starred = state.draft.candidates.find(row => row.id === state.draft.defaultCandidateId);
      const denied = !loading && config === 'configValid' && health?.enabled && health.authorization === 'allowlist' && starred && !onAllowlist(health, starred);
      const issue = !loading && (!health || config === 'configInvalid' || config === 'configMismatch' || auth === 'authUnavailable' || denied);
      return h('section', { className: cx('dr-status', issue && 'is-error'), 'data-router-health': true },
        h('div', { className: 'dr-status-row' },
          h('span', { className: 'dr-status-text', role: 'status' }, loading ? t('healthChecking') : !health ? t('serviceUnknown') : [t('serviceMounted'), t(config), t(auth)].join(' · ')),
          !editing && catalog ? h(Button, { label: t('healthRefresh'), variant: 'sm', disabled: loading, onClick: () => catalog.load() }) : null),
        denied ? h('p', { role: 'alert', className: 'dr-hint dr-text-error' }, t('defaultDenied')) : null,
        health ? h('p', { className: 'dr-hint' }, t('nativeDefault') + ': ' + (health.nativeDefault ? routeLabel(health.nativeDefault, t) : t('nativeDefaultNone')) + ' · ' + t('nativeScope')) : null,
        !editing && snapshot.failures.length ? h('p', { className: 'dr-hint' }, t('catalogPartial')) : null,
        !editing && snapshot.status === 'error' ? h('p', { className: 'dr-hint' }, t(snapshot.errorCode === 'catalog/timeout' ? 'catalogTimeout' : 'catalogFailed')) : null);
    }
    function CandidateHealth({ row, snapshot, t }) {
      if (!row.model || !row.provider) return null;
      const health = snapshot.health;
      const auth = health?.authorization === 'allowlist'
        ? onAllowlist(health, row) ? 'routeAllowed' : 'routeDenied'
        : health?.authorization === 'parent-only' ? 'routeParent' : 'routeUnknown';
      const model = snapshot.groups.find(group => group.id === row.provider)?.models.find(item => item.id === row.model);
      const match = snapshot.status !== 'ready' || snapshot.failures.some(failure => failure.id === row.provider) ? 'routeUnchecked'
        : !model ? 'routeAbsent' : row.effort === '' ? 'routePendingEffort'
        : catalogEfforts(model, t).some(option => option.id === row.effort) ? 'routeMatch' : 'routeEffort';
      return h('span', { className: cx('dr-hint', (auth === 'routeDenied' || match === 'routeEffort') && 'dr-text-error'),
        'data-route-check': row.id }, t(match), ' · ', t(auth));
    }
    function ModelRow({ row, snapshot, isDefault, unmapped, disabled, t, onOpen, onDefault }) {
      return h('div', { className: 'dr-row' },
        h('button', { type: 'button', className: cx('dr-star', isDefault && 'on'), 'aria-label': t('setDefault') + ' · ' + (row.name || row.id), 'aria-pressed': !!isDefault, disabled: !!disabled, onClick: onDefault }, icon(isDefault ? 'starFilled' : 'star', null, isDefault)),
        h('button', { type: 'button', className: 'dr-row-main', 'data-candidate': row.id, onClick: onOpen },
          h('span', { className: 'dr-row-name' }, h('span', null, row.name || row.id),
            isDefault ? h('span', { className: 'dr-tag' }, t('defaultBadge')) : null,
            unmapped ? h('span', { className: 'dr-tag' }, t('noRoleMapping')) : null),
          h('span', { className: 'dr-row-meta' }, routeLabel(row, t) || t('chooseModelPlaceholder')),
          h(CandidateHealth, { row, snapshot, t }),
          row.description ? h('span', { className: 'dr-row-desc' }, row.description) : null),
        icon('chevron', 'dr-row-chevron'));
    }
    function ModelEditor({ editor, catalog, catalogState, ui, t, state, editing, row, index, disabled }) {
      const viewToken = editor.viewToken();
      const { isNew } = editing;
      const isDefault = row.id === state.draft.defaultCandidateId;
      const references = profileReferences(state.draft, row.id);
      const dangling = state.draft.defaultCandidateId !== undefined && !state.draft.candidates.some(item => item.id === state.draft.defaultCandidateId);
      const writable = () => !disabled && ui.getSnapshot().editing === editing && editor.candidateRows()[index]?.id === row.id && editor.matchesView(viewToken);
      const patch = values => { if (writable()) return editor.edit(next => { Object.assign(next.candidates[index], values); }); return false; };
      const composing = value => () => { if (writable()) editor.setComposing(value); };
      const model = catalog?.find(row.provider, row.model);
      const efforts = catalogEfforts(model, t);
      const savedEffort = row.effort === '' || row.effort === undefined ? undefined : row.effort;
      const description = row.description ?? '';
      // Returning is navigation: don't flush or undo a valid edit. A new incomplete
      // row was never eligible to save and must not block the rest of the form.
      const backToList = () => {
        if (writable()) editor.discardIncompleteCandidate(row.id);
        ui.update({ editing: undefined });
      };
      const remove = () => { if (!references.length && writable() && editor.removeCandidate(row.id)) ui.update({ editing: undefined }); };
      const modelOptions = catalogState.groups.filter(group => group.models.length).map(group => h('optgroup', { key: group.id, label: group.name + ' (' + group.id + ')', disabled: catalogState.failures.some(failure => failure.id === group.id) },
        group.models.map(item => h('option', { key: item.id, value: modelKey({ provider: group.id, model: item.id }), title: group.id + ' / ' + item.id }, item.name === item.id ? item.id : item.name + ' — ' + item.id))));
      const unverified = catalogState.status !== 'ready' || catalogState.failures.some(failure => failure.id === row.provider);
      if (row.model && !model) modelOptions.push(h('optgroup', { key: '__saved__', label: row.provider }, h('option', { value: modelKey(row), disabled: true }, row.model + ' — ' + t(unverified ? 'catalogUnverified' : 'catalogMissing'))));
      const effortOptions = efforts.map(option => h('option', { key: effortKey(option.id), value: effortKey(option.id) }, option.name + (option.id === null ? '' : ' (' + option.id + ')')));
      if (savedEffort !== undefined && !efforts.some(option => option.id === savedEffort)) effortOptions.push(h('option', { key: '__saved__', value: effortKey(savedEffort), disabled: true },
        (savedEffort === null ? t('noEffort') : savedEffort) + ' — ' + t(savedEffort === null || !model ? 'catalogUnverified' : 'unknownEffort')));
      const nameValid = validText(row.name, 120);
      const descriptionValid = description === '' || validText(description, 1000);
      return h('section', { className: 'dr-editor', 'data-model-editor': 'preset' },
        h('div', { className: 'dr-editor-head' },
          h('h3', { className: 'dr-editor-title' }, t(isNew ? 'addCandidateTitle' : 'editCandidateTitle')),
          h('p', { className: 'dr-hint' }, t('editorScope')),
          h('p', { className: 'dr-hint' }, t('autosave'))),
        references.length ? h('p', { role: 'status', className: 'dr-hint' }, t('profileInUse'), ' ', references.join(' / ')) : null,
        h(CatalogPanel, { catalog, state: catalogState, blocked: disabled, t }),
        h(CandidateHealth, { row, snapshot: catalogState, t }),
        h('div', { className: 'dr-field' },
          h('span', null, t('chooseModel')),
          h('select', { className: 'dr-input', 'aria-label': t('chooseModel'), disabled: disabled || catalogState.status !== 'ready', value: row.model ? modelKey(row) : '',
            onChange: event => { if (writable()) catalog?.select(editor, index, event.target.value, row, viewToken); } },
            row.model ? null : h('option', { value: '', disabled: true }, t('chooseModelPlaceholder')), modelOptions),
          row.model && !model ? h('p', { role: 'status', className: 'dr-hint' }, t(unverified ? 'catalogUnverified' : 'catalogMissing')) : null),
        h('div', { className: 'dr-field' },
          h('span', null, t('effort')),
          h('select', { className: 'dr-input', 'aria-label': t('effort'), disabled: disabled || !model, value: savedEffort === undefined ? '' : effortKey(savedEffort),
            onChange: event => { const option = efforts.find(item => effortKey(item.id) === event.target.value); if (option && writable()) catalog?.setEffort(editor, index, event.target.value, { id: row.id, provider: row.provider, model: row.model }, viewToken); } },
            h('option', { value: '', disabled: true }, t('chooseEffort')), effortOptions),
          model && savedEffort === undefined ? h('p', { role: 'status', className: 'dr-hint' }, t('effortRequired')) : null,
          efforts.some(option => option.id === null) ? h('p', { role: 'status', className: 'dr-hint' }, t('noReasoning')) : null),
        h('div', { className: 'dr-field' },
          h('span', null, t('name')),
          h('input', { className: 'dr-input', 'aria-label': t('name'), value: row.name, maxLength: 120, disabled,
            onCompositionStart: composing(true), onCompositionEnd: composing(false), onChange: event => patch({ name: event.target.value }) }),
          nameValid ? null : h('p', { role: 'status', className: 'dr-hint' }, t(row.name ? 'nameInvalid' : 'nameRequired'))),
        h('div', { className: 'dr-field' },
          h('span', null, t('description')),
          h('textarea', { className: 'dr-input dr-textarea', 'aria-label': t('description'), value: row.description ?? '', maxLength: 1000, rows: 3, disabled,
            onCompositionStart: composing(true), onCompositionEnd: composing(false), onChange: event => patch({ description: event.target.value }) }),
          h('p', { className: cx('dr-hint', !descriptionValid && 'dr-text-error') }, t(descriptionValid ? 'descriptionHelp' : 'descriptionInvalid'))),
        dangling ? h('div', { className: 'dr-status is-error', role: 'status' },
          h('div', { className: 'dr-status-row' }, h('span', { className: 'dr-status-text' }, t('incompleteDefault')),
            h(Button, { label: t('clearDefault'), variant: 'sm', disabled, onClick: () => { if (writable()) editor.edit(next => { next.defaultCandidateId = undefined; }); } }))) : null,
        h('div', { className: 'dr-editor-foot' },
          h(Button, { label: t('remove'), iconName: 'trash', variant: 'danger', disabled: disabled || references.length > 0, onClick: remove }),
          h('span', { className: 'dr-hint' }, isDefault ? t('editorDefaultNote') : ''),
          h(Button, { label: t('backToModelList'), variant: 'sm', onClick: backToList })));
    }
    // Keep focused text fields read-only during a save. A missing receipt after it ends still locks all fields.
    const textFieldsDisabled = state => state.status !== 'ready' || !state.writable || state.reloading || state.connectionReset ||
      (state.receiptUnverified && !state.saving) || state.invalidSource || state.conflicted || state.renamePending;
    const fieldsDisabled = state => state.saving || textFieldsDisabled(state);
    function RoleMatrix({ editor, ui, state, t }) {
      const { roles = [], candidates } = state.draft;
      const profiles = new Map(candidates.map(item => [item.id, item]));
      const names = new Map();
      for (const item of candidates) names.set(item.name, (names.get(item.name) || 0) + 1);
      const viewToken = editor.viewToken(), presetId = state.configSet.activeConfigId, view = ui.getSnapshot();
      const hasProfiles = candidates.some(rowComplete);
      const disabled = fieldsDisabled(state) || !hasProfiles || roles.length >= MAX_ROLES;
      const add = () => {
        if (!disabled && ui.getSnapshot() === view && editor.matchesView(viewToken) && editor.addRole()) ui.openRole(editor.getSnapshot().draft.roles.at(-1).id, presetId);
      };
      const cell = (level, index) => {
        const profile = profiles.get(level.candidateId);
        const label = profile ? (profile.name || profile.id) + (names.get(profile.name) > 1 ? ' · ' + profile.id : '') : t('chooseProfile');
        return h('span', { key: index, className: 'dr-role-cell', title: [level.criteria, profile && routeLabel(profile, t)].filter(Boolean).join(' · ') },
          h('span', { className: 'dr-hint' }, h('span', { className: 'dr-tag dr-tag-strong' }, 'L' + (index + 1)), ' ', level.name),
          h('span', { className: profile ? undefined : 'dr-text-error' }, label));
      };
      return h('section', { className: 'dr-sec', 'aria-label': t('roles'), 'data-role-matrix': true },
        h('div', { className: 'dr-sec-head' },
          h('h3', { className: 'dr-sec-title' }, t('roles'), ' · ' + roles.length + '/' + MAX_ROLES),
          h(Button, { label: t('addRole'), variant: 'sm', iconName: 'plus', disabled, onClick: add })),
        h('p', { className: 'dr-hint' }, t(!hasProfiles ? 'rolesNeedProfiles' : !roles.length ? 'rolesEmpty' : 'rolesHelp')),
        roles.length ? h('div', { className: 'dr-list' }, roles.map(role =>
          h('button', { key: role.id, type: 'button', className: 'dr-role-row', 'data-role-id': role.id, title: t('editRole'),
            'aria-label': [t('editRole'), role.name || role.id, t('levels') + ': ' + role.levels.length].join(' · '),
            onClick: () => { if (ui.getSnapshot() === view && editor.matchesView(viewToken, false)) ui.openRole(role.id, presetId); } },
            h('span', { className: 'dr-role-content' },
              h('span', { className: 'dr-role-title' }, h('strong', null, role.name || role.id), role.name ? h('span', { className: 'dr-row-meta' }, role.id) : null),
              h('span', { className: 'dr-role-levels' }, role.levels.map(cell))),
            icon('chevron', 'dr-row-chevron')))) : null);
    }
    function RolePage({ editor, ui, state, view, role, t }) {
      const viewToken = editor.viewToken(), selection = view.role;
      const disabled = fieldsDisabled(state);
      const writable = () => !disabled && ui.getSnapshot().role === selection && editor.matchesView(viewToken);
      const currentRole = () => editor.getSnapshot().draft.roles?.find(item => item.id === role.id);
      const edit = update => {
        if (!writable() || currentRole()?.levels.length !== role.levels.length) return false;
        return editor.edit(next => update(next.roles.find(item => item.id === role.id)));
      };
      // A level has no persisted ID. Invalidate old position-based handlers
      // even if removing and adding a level restores the previous length.
      const changeLevels = update => {
        if (edit(row => update(row.levels))) ui.openRole(role.id, selection.presetId);
      };
      const composing = value => () => { if (writable()) editor.setComposing(value); };
      const patch = (field, index) => event => {
        const value = event.target.value;
        edit(row => { (index === undefined ? row : row.levels[index])[field] = value; });
      };
      const issue = state.roleIssue;
      const invalid = (field, index) => {
        if (issue?.field !== field) return false;
        const affected = state.draft.roles[issue.roleIndex];
        if (issue.key === 'duplicateRole') return index === undefined && affected.name.toLowerCase() === role.name.toLowerCase();
        if (affected !== role) return false;
        if (issue.key === 'duplicateLevel') return index !== undefined && role.levels[index].name.toLowerCase() === role.levels[issue.levelIndex].name.toLowerCase();
        return issue.levelIndex === index;
      };
      const fieldLabel = (key, index) => (index === undefined ? '' : 'L' + (index + 1) + ' · ') + t(key);
      const textField = (key, field, maxLength, index, hint) => {
        const value = (index === undefined ? role : role.levels[index])[field] ?? '';
        const errorId = invalid(field, index) ? 'dr-role-error-' + field + '-' + (index ?? 'role') : undefined;
        return h('label', { className: 'dr-field' }, h('span', null, t(key)),
          h(hint ? 'textarea' : 'input', { className: cx('dr-input', hint && 'dr-textarea'), rows: hint ? 2 : undefined,
            'aria-label': fieldLabel(key, index), required: field === 'name' || field === 'criteria', 'aria-invalid': !!errorId, 'aria-describedby': errorId,
            value, maxLength, disabled: textFieldsDisabled(state), readOnly: state.saving, placeholder: hint ? t(hint) : undefined,
            onCompositionStart: composing(true), onCompositionEnd: composing(false), onChange: patch(field, index) }),
          errorId ? h('small', { id: errorId, className: 'dr-hint dr-text-error' }, t(issue.key)) : null);
      };
      const profiles = state.draft.candidates;
      const options = profiles.map(row => h('option', { key: row.id, value: row.id, disabled: !rowComplete(row) },
        (row.name || row.id) + ' · ' + row.id + ' · ' + routeLabel(row, t)));
      const preset = state.configSet.configs.find(item => item.id === selection.presetId);
      const removeControl = index => {
        const level = role.levels[index];
        const key = level ? 'removeLevel' : 'removeRole';
        const target = level ? 'L' + (index + 1) + (level.name ? ' · ' + level.name : '') : role.name || role.id;
        // Confirmation applies only to the exact draft and ordinal that were
        // shown. Editing, switching or receiving a host revision disarms it.
        const fresh = () => writable() && currentRole() === role;
        const remove = () => {
          if (!fresh()) return;
          if (level) changeLevels(items => items.splice(index, 1));
          else if (editor.removeRole(role.id)) ui.go('main');
        };
        const pending = selection.removal;
        if (pending?.token === viewToken && pending.role === role && pending.index === index) {
          return h('div', { className: 'dr-sec-actions' },
            h('span', { className: 'dr-confirm-text', role: 'alert' }, target + ' · ' + t(level ? 'removeLevelWarning' : 'removeRoleWarning')),
            h(Button, { label: t('confirmDeleteConfig'), ariaLabel: t('confirmDeleteConfig') + ' · ' + target, variant: 'danger', disabled, onClick: remove }),
            h(Button, { label: t('cancelDeleteConfig'), variant: 'sm',
              onClick: () => { if (ui.getSnapshot().role === selection) ui.openRole(role.id, selection.presetId); } }));
        }
        return h(Button, { label: t(key), ariaLabel: fieldLabel(key, index), iconName: level ? undefined : 'trash', variant: 'danger', disabled,
          onClick: () => {
            if (!fresh()) return;
            if (level && isBlankLevel(level)) remove();
            else ui.update({ role: { ...selection, removal: { token: viewToken, role, index } } });
          } });
      };
      const back = () => {
        if (ui.getSnapshot().role !== selection || !editor.matchesView(viewToken, false)) return;
        if (writable()) editor.discardBlankRole(role);
        ui.go('main');
      };
      return h('div', { className: 'dr-page dr-role-editor', 'data-router-view': 'role' },
        h(SubHead, { title: t('editRole'), desc: preset.name + ' · ' + t('roleId') + ': ' + role.id, t, onBack: back }),
        h(SaveStatus, { editor, state, t }),
        h('section', { className: 'dr-card' },
          textField('roleName', 'name', 120),
          h('div', { className: 'dr-grid-2' },
            textField('roleDescription', 'description', 500, undefined, 'roleDescriptionHint'),
            textField('roleHandoff', 'handoff', 500, undefined, 'roleHandoffHint'))),
        h('section', { className: 'dr-card' },
          h('h3', { className: 'dr-sec-title' }, t('levels'), ' · ' + role.levels.length + '/' + MAX_LEVELS),
          h('p', { className: 'dr-hint' }, t('levelsHelp')),
          role.levels.map((level, index) => {
            const missing = !profiles.some(row => row.id === level.candidateId);
            const errorId = invalid('candidateId', index) ? 'dr-role-error-profile-' + index : undefined;
            return h('div', { key: index, className: 'dr-level', role: 'group', 'aria-label': 'L' + (index + 1) },
              h('div', { className: 'dr-sec-head' },
                h('h4', { className: 'dr-tag dr-tag-strong' }, 'L' + (index + 1)),
                role.levels.length > 1 ? removeControl(index) : null),
              h('div', { className: 'dr-grid-2' },
                textField('levelName', 'name', 80, index),
                h('label', { className: 'dr-field' }, h('span', null, t('recommendedProfile')),
                  h('select', { className: 'dr-input', 'aria-label': fieldLabel('recommendedProfile', index), required: true,
                    'aria-invalid': missing, 'aria-describedby': errorId, disabled, value: level.candidateId, onChange: patch('candidateId', index) },
                    missing ? h('option', { value: level.candidateId, disabled: true }, t('chooseProfile')) : null, options),
                  errorId ? h('small', { id: errorId, className: 'dr-hint dr-text-error' }, t('invalidReference')) : null)),
              textField('levelCriteria', 'criteria', 500, index, 'levelCriteriaHint'));
          }),
          h('div', null, h(Button, { label: t('addLevel'), iconName: 'plus', variant: 'sm', disabled: disabled || role.levels.length >= MAX_LEVELS,
            onClick: () => { if (role.levels.length < MAX_LEVELS) changeLevels(items => items.push(blankLevel())); } }))),
        h('div', { className: 'dr-sec-actions' }, removeControl()));
    }
    function MainPage({ editor, catalog, ui, t, state }) {
      const catalogState = React.useSyncExternalStore(catalog?.subscribe ?? noopSubscribe, catalog?.getSnapshot ?? (() => emptyCatalog), catalog?.getSnapshot ?? (() => emptyCatalog));
      const viewToken = editor.viewToken();
      const disabled = fieldsDisabled(state);
      const configSet = state.configSet;
      const rows = state.draft.candidates;
      const editing = ui.getSnapshot().editing;
      const editingIndex = editing && (editing.presetId === undefined || editing.presetId === configSet.activeConfigId)
        ? rows.findIndex(row => row.id === editing.id) : -1;
      const editingRow = editingIndex >= 0 ? rows[editingIndex] : undefined;
      const add = () => {
        if (disabled || rows.length >= MAX_CANDIDATES || !editor.matchesView(viewToken) || !editor.addCandidate()) return;
        const next = editor.candidateRows();
        ui.open(next[next.length - 1], configSet.activeConfigId);
      };
      const switchTo = id => {
        if (!editor.matchesView(viewToken)) return;
        Promise.resolve(editor.switchConfig(id)).then(done => { if (done) ui.go('main'); });
      };
      const toggle = () => { if (!disabled && editor.matchesView(viewToken)) editor.edit(next => { next.enabled = !next.enabled; }); };
      const makeDefault = id => () => {
        if (disabled || !editor.matchesView(viewToken)) return;
        const current = editor.getSnapshot().draft;
        if (!id || id === current.defaultCandidateId || current.candidates.filter(row => row.id === id).length !== 1) return;
        editor.edit(next => { next.defaultCandidateId = id; });
      };
      const clearDefault = () => {
        if (disabled || !editor.matchesView(viewToken)) return;
        const current = editor.getSnapshot().draft;
        if (!current.enabled && current.defaultCandidateId !== undefined) editor.edit(next => { delete next.defaultCandidateId; });
      };
      const statusBlock = h(SaveStatus, { editor, state, t });
      const mapped = state.draft.roles?.length ? new Set(state.draft.roles.flatMap(role => role.levels.map(level => level.candidateId))) : undefined;
      const models = editingRow
        ? h(ModelEditor, { editor, catalog, catalogState, ui, t, state, editing, row: editingRow, index: editingIndex, disabled })
        : rows.length
          ? h('div', { className: 'dr-list' }, rows.map(row => h(ModelRow, { key: row.id, row, snapshot: catalogState,
            isDefault: row.id === state.draft.defaultCandidateId, unmapped: mapped && !mapped.has(row.id), disabled, t,
            onOpen: () => { if (editor.matchesView(viewToken, false)) ui.open(row, configSet.activeConfigId); }, onDefault: makeDefault(row.id) })))
          : h('div', { className: 'dr-empty' },
              h('p', { className: 'dr-empty-title' }, t('noCandidates')),
              h('p', { className: 'dr-hint' }, t('noCandidatesHelp')),
              h('div', { className: 'dr-empty-actions' },
                h(Button, { label: t('addCandidate'), iconName: 'plus', variant: 'primary', disabled: disabled || rows.length >= MAX_CANDIDATES, onClick: add })));
      return h('div', { className: 'dr-page', 'data-router-view': 'main' },
        h('header', { className: 'dr-head' },
          h('div', { className: 'dr-head-top' },
            h('h2', { className: 'dr-title' }, t('title')),
            h('span', { className: 'dr-switch-row' }, t('enabled'), h(Switch, { checked: !!state.draft.enabled, label: t('enabled'), disabled, onClick: toggle }))),
          h('p', { className: 'dr-desc' }, t('workspaceIntro'))),
        statusBlock,
        h(HealthPanel, { catalog, snapshot: catalogState, state, editing: !!editingRow, t }),
        state.status === 'ready' && !state.invalidSource && !state.dirty && !state.receiptUnverified && !state.connectionReset && !state.draft.enabled && catalogState.health?.enabled === false ? h('p', { className: 'dr-banner' }, t('routingOff')) : null,
        state.invalidSource ? null : h('section', { className: 'dr-sec' },
          h('div', { className: 'dr-preset-select' },
            h('h3', { className: 'dr-sec-title' }, t('activeConfig')),
            h('div', { className: 'dr-chips' }, configSet.configs.map(row => h('button', { key: row.id, type: 'button', className: cx('dr-chip', row.id === configSet.activeConfigId && 'on'), 'aria-pressed': row.id === configSet.activeConfigId,
              disabled: row.id !== configSet.activeConfigId && !state.canManageConfigs,
              onClick: () => { if (row.id !== configSet.activeConfigId) switchTo(row.id); } }, row.name))),
            h('button', { type: 'button', className: 'dr-link', onClick: () => ui.go('presets') }, t('managePresetOps'))),
          h('p', { className: 'dr-hint' }, t('configSwitchHelp'))),
        !state.invalidSource && !editingRow ? h(RoleMatrix, { editor, ui, state, t }) : null,
        state.invalidSource ? null : h('section', { className: 'dr-sec' },
          h('div', { className: 'dr-sec-head' },
            h('h3', { className: 'dr-sec-title' }, t('presetModels') + ' · ' + rows.length + '/' + MAX_CANDIDATES),
            !editingRow && rows.length > 0 ? h('div', { className: 'dr-sec-actions' },
              h(Button, { label: t('addCandidate'), iconName: 'plus', variant: 'primary', disabled: disabled || rows.length >= MAX_CANDIDATES, onClick: add })) : null),
          h('p', { className: 'dr-hint' }, t('presetModelsHelp')),
          !editingRow && !state.draft.enabled && state.draft.defaultCandidateId !== undefined ? h('div', null,
            h(Button, { label: t('clearDefault'), variant: 'sm', disabled, onClick: clearDefault })) : null,
          models),
        h('footer', { className: 'dr-footer' },
          h('div', null, h('button', { type: 'button', className: 'dr-link', onClick: () => ui.go('advanced') }, t('advancedLink'), icon('chevron'))),
          h('p', { className: 'dr-hint' }, t('routingScope')),
          h('p', { className: 'dr-hint' }, t('sessionToolHint')),
          h('p', { className: 'dr-hint' }, t('authority')),
          h('p', { className: 'dr-hint' }, t('executionEvidence'))));
    }
    function PresetsPage({ editor, ui, t, state, view }) {
      const viewToken = editor.viewToken();
      const configSet = state.configSet;
      const canManage = state.canManageConfigs;
      const name = view.newName;
      const createReady = canManage && configSet.configs.length < 32 && editor.availableConfigName(name);
      const act = done => { if (done) ui.update({ newName: '', renameId: undefined, renameName: '', deleteId: undefined }); };
      const create = copyCurrent => () => { if (createReady && editor.matchesView(viewToken)) Promise.resolve(editor.createConfig(name, copyCurrent)).then(act); };
      const rename = (value, id) => {
        if (!editor.matchesView(viewToken) || ui.getSnapshot().renameId !== id) return;
        ui.update({ renameName: value });
        editor.scheduleRename(value, id);
      };
      const remove = id => () => { if (canManage && editor.matchesView(viewToken)) Promise.resolve(editor.deleteConfig(id, true)).then(act); };
      const switchTo = id => () => { if (editor.matchesView(viewToken)) Promise.resolve(editor.switchConfig(id)).then(done => { if (done) ui.go('main'); }); };
      const beginRename = row => () => ui.update({ renameId: row.id, renameName: row.name, deleteId: undefined });
      const rows = configSet.configs.map(row => {
        const active = row.id === configSet.activeConfigId;
        const candidates = active ? state.draft.candidates : row.candidates;
        const defaultId = active ? state.draft.defaultCandidateId : row.defaultCandidateId;
        const defaultName = candidates.find(candidate => candidate.id === defaultId)?.name;
        let actions;
        if (active && view.renameId === row.id) {
          actions = h('div', { className: 'dr-rename' },
            h('input', { className: 'dr-input', 'aria-label': t('renameConfig'), value: view.renameName, maxLength: 120, disabled: !state.canRenameConfig && !editor.composing,
              onCompositionStart: () => { if (editor.matchesView(viewToken)) editor.setComposing(true); },
              onCompositionEnd: event => {
                if (!editor.matchesView(viewToken)) return;
                editor.setComposing(false);
                rename(event?.currentTarget?.value ?? ui.getSnapshot().renameName, row.id);
              },
              onChange: event => rename(event.target.value, row.id) }),
            !editor.availableConfigName(view.renameName, row.id) ? h('p', { role: 'status', className: 'dr-hint' }, t('invalidConfigName')) : null,
            h(Button, { label: t('closeRename'), variant: 'sm', onClick: () => {
              if (editor.composing) editor.setComposing(false);
              ui.update({ renameId: undefined, renameName: '' });
            } }));
        } else if (view.deleteId === row.id) {
          actions = h('div', { className: 'dr-confirm' },
            h('span', { className: 'dr-confirm-text' }, t('deleteConfigWarning')),
            h(Button, { label: t('confirmDeleteConfig'), variant: 'sm', disabled: !canManage, onClick: remove(row.id) }),
            h(Button, { label: t('cancelDeleteConfig'), variant: 'sm', onClick: () => ui.update({ deleteId: undefined }) }));
        } else {
          actions = h('div', { className: 'dr-preset-actions' },
            active ? null : h(Button, { label: t('switchConfig'), variant: 'sm', disabled: !canManage, onClick: switchTo(row.id) }),
            active ? h(Button, { label: t('renameConfig'), variant: 'sm', disabled: !canManage, onClick: beginRename(row) }) : null,
            active || configSet.configs.length <= 1 ? null : h(Button, { label: t('deleteConfig'), ariaLabel: t('deleteConfig') + ' ' + row.name, variant: 'sm', disabled: !canManage, onClick: () => ui.update({ deleteId: row.id, renameId: undefined }) }));
        }
        return h('div', { key: row.id, className: 'dr-preset-row', 'data-preset-row': row.id },
          h('div', { className: 'dr-preset-info' },
            h('span', { className: 'dr-preset-name' }, row.name, active ? h('span', { className: 'dr-tag dr-tag-strong' }, t('configActiveBadge')) : null),
            h('span', { className: 'dr-preset-meta' }, candidates.length + ' ' + t('modelsUnit') + ' · ' + (defaultName ? t('defaultBadge') + ' ' + defaultName : t('noDefault')))),
          actions);
      });
      return h('div', { className: 'dr-page', 'data-router-view': 'presets', 'data-config-sets': true },
        h(SubHead, { title: t('managePresetOps'), desc: t('configSetsHelp'), t, onBack: () => ui.go('main') }),
        h(SaveStatus, { editor, state, t }),
        canManage ? null : h('p', { role: 'status', className: 'dr-banner' }, t('configSetProtected')),
        h('section', { className: 'dr-card' },
          h('h3', { className: 'dr-sec-title' }, t('configName')),
          h('div', { className: 'dr-create' },
            h('input', { className: 'dr-input', 'aria-label': t('configName'), placeholder: t('configNameHint'), value: name, maxLength: 120, disabled: !canManage,
              onCompositionStart: () => { if (editor.matchesView(viewToken)) editor.setComposing(true); }, onCompositionEnd: () => { if (editor.matchesView(viewToken)) editor.setComposing(false); },
              onChange: event => ui.update({ newName: event.target.value }) }),
            h(Button, { label: t('newConfig'), disabled: !createReady, onClick: create(false) }),
            h(Button, { label: t('copyConfig'), disabled: !createReady, onClick: create(true) })),
          h('p', { className: 'dr-hint' }, t('configSetLimit')),
          name && !editor.availableConfigName(name) ? h('p', { role: 'status', className: 'dr-hint' }, t('invalidConfigName')) : null),
        h('div', { className: 'dr-list' }, rows));
    }
    function AdvancedPage({ editor, ui, t, state }) {
      const viewToken = editor.viewToken();
      const disabled = fieldsDisabled(state);
      const limits = state.draft.limits ?? {};
      return h('div', { className: 'dr-page', 'data-router-view': 'advanced' },
        h(SubHead, { title: t('advanced'), desc: t('advancedHelp'), t, onBack: () => ui.go('main') }),
        h(SaveStatus, { editor, state, t }),
        h('section', { className: 'dr-sec' },
          h('h3', { className: 'dr-sec-title' }, t('limits')),
          h('div', { className: 'dr-limits' }, LIMIT_KEYS.map(key => h('div', { key, className: 'dr-field' },
            h('span', null, t(key)),
            h('input', { className: 'dr-input', type: 'number', min: 1, max: key === 'metadataTimeoutMs' ? 600000 : 1000000, step: 1, inputMode: 'numeric', 'aria-label': t(key), value: limits[key] ?? '', disabled,
              onChange: event => { if (!disabled && editor.matchesView(viewToken)) editor.edit(next => { next.limits = { ...next.limits, [key]: Number(event.target.value) }; }); } })))),
          h('p', { className: 'dr-hint' }, t('authority'))));
    }
    function RouterSettings({ editor, catalog, ui, t }) {
      const state = React.useSyncExternalStore(editor.subscribe, editor.getSnapshot, editor.getSnapshot);
      const view = React.useSyncExternalStore(ui.subscribe, ui.getSnapshot, ui.getSnapshot);
      const root = React.useRef(null);
      React.useEffect(() => { root.current?.scrollIntoView?.({ block: 'start' }); }, [view.view]);
      const shared = { editor, catalog, ui, t, state, view };
      const role = view.view === 'role' && !state.invalidSource && view.role?.presetId === state.configSet.activeConfigId &&
        state.draft.roles?.find(item => item.id === view.role.id);
      const page = role ? h(RolePage, { ...shared, role })
        : view.view === 'presets' ? h(PresetsPage, shared)
        : view.view === 'advanced' ? h(AdvancedPage, shared)
        : h(MainPage, shared);
      return h('div', { className: 'dr-root', 'data-router-workspace': true, ref: root }, h('style', null, STYLE), page);
    }
    function catalogRemoteDescriptors() {
      return [{ id: 'dsh-delegation-router#delegationRouter/modelCatalog', service: 'delegationRouter', namespace: 'delegationRouter', method: 'modelCatalog',
        invocation: { kind: 'direct' }, parameters: [], cancellation: { parameter: 'signal' },
        result: { mode: 'strict', typeSymbol: 'dsh-delegation-router#ModelCatalog', create: () => ({ parse(value) { normalizeCatalog(value); return value; } }) } }];
    }
    function apply(ctx) {
      const t = ctx.locale.bind(NS);
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'delegation-router: locale');
      const editor = new RouterEditor(ctx, t);
      const catalog = new ModelCatalog(ctx);
      const ui = new RouterView();
      const section = props => h(RouterSettings, { ...props, editor, catalog, ui, t });
      const summary = () => h('span', null, t('summary'));
      // The host mounts only the active settings.section; the icon id must match its section id.
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: SECTION_ID, order: 30, label: () => t('nav') }, section)), 'delegation-router: settings.section');
      ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id: SECTION_ID }, RouterIcon)), 'delegation-router: settings.section.icon');
      if (typeof ctx.remote.$mount === 'function') ctx.effect(() => {
        let disposed = false, release;
        const pending = ctx.remote.$mount({ package: 'dsh-delegation-router', descriptors: catalogRemoteDescriptors() }).then(async off => {
          if (disposed) await off(); else { release = off; catalog.resetConnection(); }
        }).catch(() => { if (!disposed) catalog.resetConnection(); });
        return async () => { disposed = true; await pending; await release?.(); };
      }, 'delegation-router: model catalog remote');
      ctx.effect(() => {
        const warnUnsaved = event => {
          const state = editor.getSnapshot();
          if (state.dirty || state.renamePending || state.saving || state.receiptUnverified) { event.preventDefault(); event.returnValue = ''; }
        };
        window.addEventListener?.('beforeunload', warnUnsaved);
        return () => window.removeEventListener?.('beforeunload', warnUnsaved);
      }, 'delegation-router: unsaved changes warning');
      ctx.effect(() => () => editor.dispose(), 'delegation-router: editor subscription');
      ctx.effect(() => () => catalog.dispose(), 'delegation-router: native catalog subscriptions');
      ctx.on('connection/reset', () => { editor.resetConnection(); catalog.resetConnection(); });
      if (typeof ctx.remote.$mount !== 'function') void catalog.load();
      // The plugin rows keep a short pointer; all management lives in the settings section.
      for (const [name, key] of [['plugins.bundle.config', 'dsh-delegation-router'], ['plugins.row.config', 'dsh-delegation-router#delegation-router']]) {
        ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({ name, key }, summary)), 'delegation-router: ' + name);
      }
    }
    return { inject: ['slots', 'locale', 'configForms', 'remote', 'remote:settings', 'remote:models'], apply,
      catalogRemoteDescriptors, RouterEditor, ModelCatalog, normalizeCatalog, modelKey, effortKey,
      emptyDraft, projectConfigSet, configSetFrom,
      normalizeAckUi, validDraft, RouterView, RouterSettings, RouterIcon, dictionaries: { zh, en } };
  }
});
