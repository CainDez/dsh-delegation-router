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
    // BEGIN GENERATED POOL SCHEMA
    // Generated from src/config.js by node scripts/sync-client-schema.js.
    const configSchema = (() => {
      const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
      const MAX_CONFIGS = 32;
      const MAX_ITEMS = 4096;
      const isConfigId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value);

      function invalid(message) {
        throw Object.assign(new Error(message), { code: 'INVALID_CONFIG' });
      }
      function plain(value, label) {
        if (!value || typeof value !== 'object' || Array.isArray(value) ||
            ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid(label + ' must be a plain object');
      }
      // Inspect every descriptor, including inactive pools, before reading any value.
      function safeData(value, depth = 0, seen = new Set(), budget = { nodes: 0 }) {
        // Bound total work across all pools, including disabled targets and capabilities.
        if (++budget.nodes > 150000 || depth > 32) invalid('Stored configuration exceeds structural limits');
        if (value === null || ['boolean', 'undefined'].includes(typeof value)) return;
        if (typeof value === 'string') {
          if (value.length > 100000) invalid('Configuration text is too long');
          return;
        }
        if (typeof value === 'number' && Number.isFinite(value)) return;
        if (!value || typeof value !== 'object') invalid('Stored configuration must contain only JSON-like data');
        if (seen.has(value)) invalid('Stored configuration must not contain cycles');
        const array = Array.isArray(value);
        if (array) {
          if (Object.getPrototypeOf(value) !== Array.prototype || value.length > MAX_ITEMS) invalid('Invalid configuration array');
        } else plain(value, 'Configuration object');
        seen.add(value);
        for (const key of Reflect.ownKeys(value)) {
          if (typeof key !== 'string' || FORBIDDEN.has(key)) invalid('Forbidden configuration key');
          const descriptor = Object.getOwnPropertyDescriptor(value, key);
          if (!('value' in descriptor)) invalid('Configuration accessors are forbidden');
          if (array && key === 'length') continue;
          if (!descriptor.enumerable) invalid('Nonenumerable configuration properties are forbidden');
          if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)) invalid('Invalid configuration array property');
          safeData(descriptor.value, depth + 1, seen, budget);
        }
        if (array && Object.keys(value).length !== value.length) invalid('Sparse configuration arrays are forbidden');
        seen.delete(value);
      }
      function keys(value, allowed, label) {
        plain(value, label);
        for (const key of Object.keys(value)) if (!allowed.includes(key)) invalid('Unknown ' + label + ' key: ' + key);
      }
      function configId(value, label) {
        if (!isConfigId(value)) invalid('Invalid ' + label);
        return value;
      }
      function text(value, label, max = 200) {
        if (typeof value !== 'string' || !value.length || value.length > max || value.trim() !== value || /[\x00-\x1f\x7f]/.test(value)) invalid('Invalid ' + label);
        return value;
      }
      function integer(value, label, fallback, max = 1000000) {
        if (value === undefined) return fallback;
        if (!Number.isSafeInteger(value) || value < 1 || value > max) invalid('Invalid ' + label);
        return value;
      }
      function configName(value) {
        if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) invalid('Invalid configuration name');
        const name = value.trim();
        if (!name.length || name.length > 120) invalid('Invalid configuration name');
        return name;
      }

      function normalizeLimits(raw = {}) {
        keys(raw, ['maxActivePerModel', 'metadataTimeoutMs'], 'limits');
        return Object.freeze({
          maxActivePerModel: integer(raw.maxActivePerModel, 'maxActivePerModel', 8),
          metadataTimeoutMs: integer(raw.metadataTimeoutMs, 'metadataTimeoutMs', 5000, 600000),
        });
      }

      const modelKey = ({provider, model}) => JSON.stringify([provider, model]);
      const targetKey = ({provider, model, effort}) => JSON.stringify([provider, model, effort]);
      const targetFields = ['provider', 'model', 'effort'];
      const POOL_PREFERENCES = Object.freeze(['balanced', 'quality', 'economy', 'custom']);
      const DELEGATION_TENDENCIES = Object.freeze(['autonomous', 'conservative', 'balanced', 'proactive', 'independent_review']);
      // Existing v8 documents predate delegation advice. Never opt them in on an unrelated edit.
      function tendencyOf(value) {
        if (!Object.hasOwn(value, 'delegationTendency')) return 'autonomous';
        if (!DELEGATION_TENDENCIES.includes(value.delegationTendency)) invalid('Invalid delegation tendency');
        return value.delegationTendency;
      }
      const POOL_BILLING = Object.freeze(['api', 'subscription', 'free', 'local', 'unknown']);
      const POOL_COST = Object.freeze(['low', 'medium', 'high', 'unknown']);

      function exactEffort(value) {
        if (value === null) return null;
        if (value === 'default') invalid('Use an exact advertised effort, not default');
        return text(value, 'effort');
      }
      function targetFieldsOf(item) {
        return { provider: text(item.provider, 'provider'), model: text(item.model, 'model'), effort: exactEffort(item.effort) };
      }

      function normalizePricing(raw) {
        keys(raw, ['currency', 'input', 'output', 'cacheRead', 'cacheWrite'], 'pricing');
        if (typeof raw.currency !== 'string' || !/^[A-Z]{3}$/.test(raw.currency)) invalid('Invalid pricing currency');
        const result = { currency: raw.currency };
        for (const field of ['input', 'output', 'cacheRead', 'cacheWrite']) {
          if (field.startsWith('cache') && raw[field] === undefined) continue;
          if (!Number.isFinite(raw[field]) || raw[field] < 0) invalid('Invalid per-million price: ' + field);
          result[field] = raw[field];
        }
        return Object.freeze(result);
      }

      function normalizePool(raw, enabled) {
        keys(raw, ['targets', 'preference', 'instruction', 'experience', 'retentionDays'], 'pool');
        if (!POOL_PREFERENCES.includes(raw.preference)) invalid('Invalid pool preference');
        if (!Array.isArray(raw.targets)) invalid('Expected a list of pool targets');
        const seen = new Set();
        const targets = raw.targets.map(item => {
          keys(item, [...targetFields, 'enabled', 'billing', 'cost', 'note', 'pricing'], 'pool target');
          const target = { ...targetFieldsOf(item), enabled: item.enabled === undefined ? true : item.enabled };
          if (typeof target.enabled !== 'boolean') invalid('Invalid pool target enabled');
          const key = targetKey(target);
          if (seen.has(key)) invalid('Duplicate pool model and effort');
          seen.add(key);
          for (const [field, choices] of [['billing', POOL_BILLING], ['cost', POOL_COST]]) {
            if (item[field] === undefined) continue;
            if (!choices.includes(item[field])) invalid('Invalid pool target ' + field);
            target[field] = item[field];
          }
          if (item.note !== undefined) target.note = item.note === '' ? '' : text(item.note, 'pool target note', 500);
          if (item.pricing !== undefined) target.pricing = normalizePricing(item.pricing);
          return Object.freeze(target);
        });
        if (enabled && !targets.some(item => item.enabled)) invalid('An enabled active pool requires at least one enabled target');
        const { experience = false } = raw;
        if (typeof experience !== 'boolean') invalid('Invalid pool experience');
        const pool = { targets: Object.freeze(targets), preference: raw.preference, experience,
          retentionDays: integer(raw.retentionDays, 'pool retentionDays', 90, 365) };
        if (raw.instruction !== undefined) pool.instruction = raw.instruction === '' ? '' : text(raw.instruction, 'pool instruction', 500);
        return Object.freeze(pool);
      }

      function normalizeCapabilities(rows = []) {
        if (!Array.isArray(rows) || rows.length > MAX_ITEMS) invalid('Invalid capability list');
        const models = new Set();
        const fields = ['provider', 'model', 'description', 'generated', 'basis'];
        return Object.freeze(rows.map(item => {
          keys(item, fields, 'model capability');
          const row = {provider: text(item.provider, 'provider'), model: text(item.model, 'model'),
            description: item.description === '' ? '' : text(item.description, 'capability description', 1000)};
          for (const field of ['generated', 'basis']) {
            if (item[field] !== undefined) row[field] = item[field] === '' ? '' : text(item[field], 'capability ' + field, field === 'basis' ? 500 : 1000);
          }
          const key = modelKey(row);
          if (models.has(key)) invalid('Duplicate capability for this provider and model');
          models.add(key);
          return Object.freeze(row);
        }));
      }

      function initialConfig() {
        return { schemaVersion: 8, delegationTendency: 'balanced', activeConfigId: 'pool-1', configs: [
          { id: 'pool-1', name: 'Default pool', pool: { targets: [], preference: 'balanced' } },
        ], capabilities: [] };
      }

      function namedConfigs(raw) {
        plain(raw, 'Model pools');
        if (raw.schemaVersion !== 8) invalid('Unsupported model pool format. Expected schemaVersion 8 with only model pools; back up old settings and configure new pools.');
        keys(raw, ['schemaVersion', 'enabled', 'delegationTendency', 'limits', 'activeConfigId', 'configs', 'capabilities'], 'model pools');
        const activeConfigId = configId(raw.activeConfigId, 'activeConfigId');
        if (!Array.isArray(raw.configs) || !raw.configs.length || raw.configs.length > MAX_CONFIGS) invalid('Configuration sets must contain between 1 and 32 configurations');
        const enabled = raw.enabled === undefined ? false : raw.enabled;
        if (typeof enabled !== 'boolean') invalid('Invalid enabled');
        const ids = new Set(), names = new Set();
        const configs = raw.configs.map(entry => {
          keys(entry, ['id', 'name', 'pool'], 'model pool');
          if (!Object.hasOwn(entry, 'pool')) invalid('Each entry must contain a model pool');
          const id = configId(entry.id, 'configuration id'), name = configName(entry.name);
          if (ids.has(id)) invalid('Duplicate configuration id: ' + id);
          if (names.has(name.toLowerCase())) invalid('Duplicate configuration name: ' + name);
          ids.add(id); names.add(name.toLowerCase());
          const active = enabled && id === activeConfigId;
          return Object.freeze({ id, name, pool: normalizePool(entry.pool, active) });
        });
        if (!ids.has(activeConfigId)) invalid('activeConfigId must explicitly reference a configuration id');
        return Object.freeze({ schemaVersion: 8, enabled, delegationTendency: tendencyOf(raw), limits: normalizeLimits(raw.limits), activeConfigId,
          configs: Object.freeze(configs), capabilities: normalizeCapabilities(raw.capabilities) });
      }

      function normalizeConfigSets(raw = initialConfig()) {
        safeData(raw);
        return namedConfigs(raw);
      }

      // Keep the array wire format, but never choose between conflicting source pools.
      function poolDraft(sets, ids) {
        safeData(ids);
        if (!Array.isArray(ids) || ids.length > 1) invalid('Expected zero or one source pool ID');
        const valid = normalizeConfigSets(sets);
        if (!ids.length) return { preference: 'balanced', experience: false, retentionDays: 90, targets: [] };
        const source = valid.configs.find(entry => entry.id === ids[0]);
        if (!source) invalid('Unknown source pool ID');
        // The preview edits targets and their nested prices independently of the saved pool.
        const targets = source.pool.targets.map(item => item.pricing ? { ...item, pricing: { ...item.pricing } } : { ...item });
        return { ...source.pool, targets };
      }
      return { normalizeConfigSets, initialConfig, poolDraft, DELEGATION_TENDENCIES, tendencyOf };
    })();
    // END GENERATED POOL SCHEMA
    // Re-home cross-realm input without JSON.stringify silently dropping bad
    // keys, coercing NaN to null or calling a getter before schema validation.
    function clone(value, depth = 0, budget = { nodes: 0 }) {
      if (++budget.nodes > 150010 || depth > 33) throw Error('Data too large');
      if (value == null || typeof value !== 'object') return value;
      const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
      if (array ? !Array.isArray(proto) : proto && Object.getPrototypeOf(proto) !== null) throw Error('Invalid data');
      const result = array ? [] : {};
      for (const key of Reflect.ownKeys(value)) {
        if (array && key === 'length') continue;
        const item = Object.getOwnPropertyDescriptor(value, key);
        if (typeof key !== 'string' || !item.enumerable || !('value' in item) || key === '__proto__') throw Error('Invalid property');
        result[key] = clone(item.value, depth + 1, budget);
      }
      if (array && result.length !== value.length) throw Error('Invalid list');
      return result;
    }
    const stable = value => JSON.stringify(value, (_key, item) => item && !Array.isArray(item) && typeof item === 'object' ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
    const zh = {
  "nav": "委派路由",
  "chatTitle": "确认委派路由变更",
  "chatScope": "适用当前 Profile 的所有会话，仅影响后续委派。主模型不变。",
  "chatCreate": "创建并激活模型池",
      "chatCopy": "新建非活动模型池",
      "chatNewPool": "新建模型池",
      "chatEditedPool": "编辑模型池",
      "chatRoutingPool": "路由使用的模型池",
  "chatSave": "确认保存",
  "chatActivate": "保存并激活",
  "chatCopySource": "复制来源（原池不变）",
  "chatBlank": "从空池开始",
  "chatSourceInvalid": "此预览的复制来源不受支持。请取消后重新预览：从空池开始或仅复制一个池。",
  "chatOn": "路由开",
  "chatOff": "路由关",
  "chatEnabled": "可选组合",
  "chatDetails": "查看完整差异",
  "chatAllow": "在此池中新增或解禁的组合",
  "chatOptIn": "将开启本地经验记录",
  "chatExtend": "将延长经验留存期（天）",
  "chatRemaining": "确认剩余时间",
  "chatEnded": "本次确认已结束。请核对当前设置，需要修改时重新预览。",
  "chatDisabled": "已保存，插件选模与委派建议已关闭。原生委派不受影响。",
  "chatRestricted": "已保存，但部分组合或当前会话的路由受限。请核对路由状态。",
  "chatDenied": "未保存。请核对当前模型目录、推理档位和 DSH 选模权限。",
  "chatMore": "其他变更见完整差异",
  "chatCancel": "不保存",
  "chatCancelled": "已取消，未保存。",
  "chatUnavailable": "无法打开此预览。请检查连接或重新预览。",
  "chatReload": "重新读取",
  "chatStale": "预览已失效，未保存。请核对最新设置后重新预览。",
  "chatUnknown": "未能核实保存结果，请先核对当前配置，不要重复提交。",
  "chatLive": "已保存，路由配置已生效。",
  "chatPending": "已保存，尚未确认路由完整生效。请核对路由状态。",
  "chatDismiss": "关闭提示",
  "title": "委派路由",
  "workspaceIntro": "主智能体决定是否委派。插件提供委派建议，并为 routed_subagent 新建的文本子会话选模，不切换主模型或已有子会话的模型。",
  "tendency": "委派倾向（所有模型池）",
  "tendency_autonomous": "自主判断",
  "tendency_conservative": "保守委派",
  "tendency_balanced": "均衡委派",
  "tendency_proactive": "积极委派",
  "tendency_independent_review": "独立复核",
  "tendencyHelp_autonomous": "不额外提示何时委派，由主智能体自行判断。",
  "tendencyHelp_conservative": "优先自行完成。只有任务能独立交付、收益明显超过交接和验收成本时，才建议委派。",
  "tendencyHelp_balanced": "有两项以上可独立推进的工作，且节省时间或提高质量的收益超过协作成本时，优先并行委派。",
  "tendencyHelp_proactive": "尽早拆分并委派独立任务，主智能体负责协调、整合和验收。简单任务仍自行处理。",
  "tendencyHelp_independent_review": "重要设计、架构决策或高风险改动，建议另请未参与实施的子智能体独立复核。",
  "tendencyScope": "仅在路由可用时提供建议，不强制创建子会话。切换模型池不改变此项。委派可能增加用量和费用。",
  "workspaceStatus": "保存状态",
  "enabled": "启用创建路由",
  "routingOff": "插件选模与委派建议已关闭，不影响 DSH 原生委派。",
  "routingScope": "subagent 从空白会话开始；subagent_fork 继承当前步骤之前的历史。两者都由 DSH 选模，不使用本页模型池。",
  "serviceMounted": "路由服务已加载",
  "serviceUnknown": "未确认路由服务。请检查插件是否启用、版本是否兼容，再刷新。",
  "healthRefresh": "刷新诊断",
  "healthChecking": "正在核对路由服务与目录…",
  "configValid": "模型池结构有效",
  "configInvalid": "模型池无效，请检查路由配置",
  "configPending": "尚未确认模型池生效",
  "configMismatch": "开关状态与服务不一致，请刷新诊断",
  "nativeDefault": "DSH 原生默认",
  "nativeDefaultNone": "未设置或不可读取",
  "authList": "按 DSH 允许列表选模，请在目标会话用 router_status 核对。",
  "poolDenied": "当前池已启用的组合都不在 DSH 允许列表内。请核对模型、推理档位和子智能体选模权限。",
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
  "autosaveSuspended": "自动保存已暂停，更改尚未写入。再次修改后才会自动保存。",
  "autosaveComposing": "正在输入，暂不保存。",
  "autosaveIncomplete": "更改尚未保存：",
  "incompleteLimits": "配额必须是范围内的整数。",
  "autosaveFailed": "未能自动保存。输入已保留，下次修改时会再次尝试保存。",
  "saveBusy": "仍有委派尚未结清，暂时不能保存此设置。",
  "operationFailed": "操作未保存。",
  "saving": "正在保存…",
  "saved": "已保存到当前 Profile。",
  "savedButNotLive": "已保存到当前 Profile，但有效配置被更高层覆盖；本次设置未生效。",
  "saveFailed": "宿主未接受此次保存。",
  "verifyFailed": "暂未确认保存结果。确认前不会再次写入。",
  "writeUncertain": "未收到保存结果。",
  "connectionReset": "连接已重置，正在等待宿主配置。",
  "connectionChangesNotConfirmed": "连接已恢复，之前的修改未获确认；当前显示宿主配置。",
  "conflict": "配置已在其他页面更新，本次修改未保存。",
  "switchBusy": "未能切换模型池：仍有委派尚未结清。当前模型池不变。",
  "closeRename": "结束编辑",
  "configNotConfirmed": "当前更改尚未确认生效，实际委派仍以宿主已保存的有效配置为准。",
  "invalidSourceTitle": "无效配置",
  "invalidSource": "仅支持 schemaVersion 8 的纯模型池配置。请先备份并在原生设置中检查配置；本页不会覆盖原始数据。",
  "activeConfig": "模型池",
  "managePresetOps": "管理模型池",
  "configSetProtected": "当前修改尚未确认，暂时不能管理或切换模型池。",
  "advancedLink": "配额与超时",
  "executionEvidence": "保存或列出模型不会执行委派，也不能证明实际路由。用 router_status 查询当前会话的路由能力及子会话首条请求，不跟踪后续换模。",
  "sessionToolHint": "也可以在会话中让主智能体使用 delegation_config 工具预览配置变更。",
  "chooseModel": "模型",
  "chooseModelPlaceholder": "选择模型",
  "effort": "推理档位",
  "description": "能力说明",
  "descriptionHelp": "描述适合的任务和局限，可留空。更改自动保存后，使用该模型的所有模型池都会看到新说明。",
  "capabilityLimit": "全局能力说明已达 4096 个模型的上限。仍可编辑已有说明，无法新增。",
  "descriptionInvalid": "能力说明不能有首尾空格或控制符，最多 1000 个字符。",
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
  "chooseEffort": "请选择推理档位",
  "noReasoning": "此模型没有可选推理档位，委派时不发送档位。",
  "noEffort": "无可选档位",
  "effortRequired": "请选择模型支持的推理档位。",
  "configSetsHelp": "同一 Profile 最多保存 32 个模型池。切换后用于之后的委派，不会取消已有委派。",
  "configName": "副本名称",
  "configNameHint": "输入新模型池名称（1–120 个字符）",
  "copyConfig": "复制当前模型池",
  "invalidConfigName": "模型池名须为 1–120 个字符，不能含控制符或与其他模型池重名（不区分大小写）。",
  "renameConfig": "重命名",
  "switchConfig": "设为当前",
  "deleteConfig": "删除",
  "configActiveBadge": "当前",
  "deleteConfigWarning": "删除后无法恢复。",
  "confirmDeleteConfig": "确认删除",
  "cancelDeleteConfig": "取消",
  "modelsUnit": "个模型与档位组合",
  "configSwitchHelp": "切换保存成功后用于后续创建；如仍有未结委派，宿主可能拒绝切换。不会取消已有委派。",
  "initialConfig": "默认模型池",
  "back": "返回",
  "advanced": "高级设置",
  "advancedHelp": "同一 Profile 的模型池共用这些设置。每个父会话按模型单独计数；总并发与委派深度由 DSH 管理。",
  "limits": "配额与超时",
  "maxActivePerModel": "每模型并发上限（含创建中）",
  "metadataTimeoutMs": "元数据与预检超时（毫秒）",
  "authority": "能力说明仅为选型资料，不授予权限或安排任务。非法提案将被拒绝，不自动换模型。当前创建仅传文本，不转发图片。",
  "summary": "在设置 → 委派路由中管理模型池、能力说明与本地经验。",
  "invalidDraft": "请检查模型池、能力说明和配额设置。",
  "layerMismatch": "已保存的模型池与生效配置不同。为防止覆盖数据，本页已暂停编辑，请先检查配置层级。",
  "capabilities": "全局模型能力说明",
  "capabilitiesIntro": "同一提供商、同一模型只填写一次，所有模型池和推理档位共用。",
  "fixNote": "以下模型的能力说明有误，点击模型名修正后才能自动保存：",
  "sharedBy": "使用此模型的模型池",
  "unused": "当前没有模型池使用此模型。",
  "emptyNote": "未填写说明",
  "noEffortLabel": "无档位",
  "poolName": "智能模型池",
  "poolCreate": "创建智能模型池",
  "poolCreateHint": "可以从空池开始，也可以复制一个已有模型池。确认前不写入配置。",
  "poolCopyHelp": "复制后切换到新池，保留偏好、模型、费用和经验设置。能力说明全局共用。",
  "poolPresetLimit": "已达到 32 个模型池的上限。请先删除不用的模型池。",
  "poolPreviewHelp": "此处仅预览。确认后新建并切换到该模型池，已保存的其他池保持不变。",
  "poolNewName": "新模型池名称",
  "poolSource": "复制来源",
  "poolSourceBlank": "从空池开始",
  "poolSourceHelp": "默认复制当前池。更换来源会保留手动添加的组合，并重置预览里的启停改动。",
  "poolReviewScope": "已勾选的组合可参与自动选模，仍受 DSH 授权限制。",
  "poolPreview": "与当前自动选模范围对比",
  "poolEnabled": "已启用",
  "poolExcluded": "未启用",
  "poolRetained": "保留",
  "poolNewTarget": "新增可选组合",
  "poolOmitted": "不再参与自动选模",
  "poolEmpty": "池中还没有模型。可在下方添加，或在创建后再配置。",
  "poolAfterOn": "创建路由保持开启。确认后，新委派可在上方已启用的组合中选模，仍受 DSH 授权限制。",
  "poolAfterOff": "创建路由保持关闭。新池将设为当前池，不会自动开启选模。",
  "poolConfirmCreate": "确认创建并设为当前",
  "poolNeedsModel": "开启创建路由前，模型池中至少要有一个已启用的模型与档位组合。",
  "poolTooMany": "每个池最多 4096 个组合。",
  "poolCopyOverflow": "加上手动添加的组合后超过 4096 个。请更换复制来源，或选「从空池开始」后移除部分手动添加的组合。",
  "poolDuplicate": "该模型和档位已在池中。",
  "poolAdd": "加入模型池",
  "poolRemove": "移除组合",
  "poolRemoveWarn": "仅从当前池移除此组合，保留共用能力说明与经验记录。",
  "poolEnableTarget": "允许选用",
  "poolLast": "这是最后一个启用的组合。请先启用其他组合，或关闭创建路由。",
  "poolNativeScope": "原生默认不决定本池选模，也不代表授权。",
  "poolHomeHelp": "主智能体按任务需要，从已启用且获授权的组合中自主选模。偏好、费用和经验仅作参考。切换选模偏好只影响新委派。",
  "poolPreference": "选模偏好",
  "preference_balanced": "均衡",
  "preference_quality": "质量优先",
  "preference_economy": "节省成本",
  "preference_custom": "自定义",
  "poolInstruction": "自定义选模提示（可选）",
  "poolInstructionHint": "例如：简单整理优先低成本，复杂核对优先准确性。",
  "poolExperience": "使用本地经验",
  "poolExperienceHelp": "开启后，验收结果可供同一项目的后续选模参考。关闭后不再记录或检索，仍可管理已有记录。",
  "poolExperienceOn": "经验已开启",
  "poolExperienceOff": "经验已关闭",
  "poolDays": "保留天数（1–365）",
  "poolDaysInvalid": "保留天数须为 1–365 的整数。",
  "poolInvalid": "请检查模型池设置。提示和备注限 500 字，不能有首尾空白或换行。",
  "poolModels": "模型与推理档位",
  "poolContext": "上下文窗口",
  "poolText": "文本",
  "poolImage": "图像",
  "poolCatalogChanged": "新增组合未通过当前目录核对。请刷新模型，或移除未匹配的新增组合。",
  "poolCostEdit": "费用与备注",
  "poolBilling": "计费方式",
  "billing_unknown": "计费方式未知",
  "billing_api": "API 按量计费",
  "billing_subscription": "订阅",
  "billing_free": "免费",
  "billing_local": "本地运行",
  "poolCost": "相对成本",
  "cost_unknown": "成本未知",
  "cost_low": "低成本",
  "cost_medium": "中等成本",
  "cost_high": "高成本",
  "poolNote": "该档位的备注（可选）",
  "poolPrices": "每百万 token 单价",
  "poolPriceHelp": "仅用来估算 API 费用，不是实际账单。未填的缓存单价视为未知，不按零计。",
  "poolClearPrice": "移除价格",
  "poolAddPrice": "填写价格",
  "poolCurrency": "币种（如 CNY、USD）",
  "price_input": "输入",
  "price_output": "输出",
  "price_cacheRead": "缓存读取（可选）",
  "price_cacheWrite": "缓存写入（可选）",
  "poolPriceInvalid": "币种为三个大写英文字母；输入和输出单价必填，所有单价均不能为负。",
  "draftLanguage": "zh",
  "poolDraft": "生成能力草稿",
  "poolDraftScope": "选择要整理的模型",
  "poolDraftHelp": "同一模型的不同档位合并为一条草稿。生成和编辑草稿都不会写入配置，返回时丢弃未采纳的内容。",
  "poolSelectAll": "全选",
  "poolDeselect": "取消全选",
  "poolMethod": "生成方式",
  "method_offline": "仅整理公开规格（默认）",
  "method_ai": "AI 辅助整理",
  "poolOfflineHint": "从 DSH 模型元数据整理，不发起模型推理，不是能力实测。",
  "poolAIHint": "点击生成后，将向所选生成模型发送临时编号和公开规格，可能产生费用。不发送原始模型标识、私人说明、经验或任务。AI 只建议待验证方向，不代表实测结果。",
  "poolGenerator": "选择池内生成模型与档位",
  "poolNoGenerator": "当前没有可用的生成模型。仅可选择目录匹配、池中已启用且由 DSH 明确允许的组合。",
  "poolDraftLimit": "一次最多整理 512 个模型与档位组合，请减少选择。",
  "poolGenerate": "生成本地草稿",
  "poolGenerateAI": "使用所选 AI 生成草稿",
  "poolReview": "核对能力草稿",
  "poolAdoptHelp": "只替换勾选模型的已采纳草稿与生成依据。所有模型池共用，不会覆盖手写说明。",
  "poolPreviewNote": "能力草稿（可编辑）",
  "poolDraftInvalid": "请填写 1–1000 个字符，不含首尾空白或换行。",
  "poolAdopt": "采纳勾选的草稿",
  "poolDiscard": "放弃本批草稿",
  "poolGenerated": "已采纳的草稿",
  "poolRemoveGenerated": "移除已采纳的草稿",
  "poolBasis": "生成依据",
  "poolLoading": "正在处理…",
  "poolDraftFailed": "未获得可核对的完整草稿。未自动重试，配置未更改。",
  "POOL_STALE": "模型池版本仍不一致。请稍后刷新，或重新加载设置页。",
  "POOL_LAYER_MISMATCH": "已保存的模型池与实际生效的配置不一致。请检查配置覆盖项。",
  "POOL_SETTINGS_UNAVAILABLE": "路由设置入口不可用。请检查委派路由插件是否已启用并正常运行。",
  "poolSwitched": "当前模型池已切换，已退出原页面。请核对当前池后重新打开。",
  "poolRefreshFailed": "未能获取最新模型池设置。请检查连接后重新加载设置页。",
  "poolWriteStale": "模型池设置已变化，操作未自动重试。请刷新记录后再决定是否继续。",
  "poolDraftStale": "模型池设置已变化，未自动重试生成。请核对当前池后重新选择。",
  "POOL_UNAVAILABLE": "当前模型池服务不可用。请核对已保存的当前池和服务状态。",
  "DRAFT_AUTHORIZATION": "未能确认生成模型的授权。请检查 DSH 允许列表。",
  "DRAFT_PREPARE": "所选生成模型准备失败。未发起生成请求。",
  "DRAFT_BUSY": "已有一批草稿正在生成。请等待完成，不会自动重试。",
  "DRAFT_OUTPUT": "AI 返回结果不完整或无法核对。未自动重试，配置未更改。",
  "DRAFT_METADATA": "无法核对所选模型与档位的规格。请刷新目录后检查选择。",
  "DRAFT_TIMEOUT": "草稿生成超时。未自动重试，配置未更改。",
  "DRAFT_GENERATION": "所选生成模型未完成请求。未重试或换用其他模型。",
  "poolHistory": "经验记录与建议",
  "poolHistoryHelp": "显示本机所有项目在保留期内的记录，按当前池的提供商、模型和推理档位精确匹配，含未启用组合。项目以代号区分，不显示目录。管理记录不会改动委派审计日志。",
  "poolProject": "项目代号",
  "poolHistoryRefresh": "刷新记录与建议",
  "poolSuggestions": "长期优化建议（只读）",
  "poolSuggestionsHelp": "仅在此页展示，不会自动修改设置或在委派时弹出。",
  "poolNoSuggestions": "目前没有可展示的建议。",
  "suggest_missing": "缺少能力说明，可补充适用任务和局限。",
  "suggest_cost": "建议核对计费方式、单价与实际用量。",
  "suggest_review": "建议复核近期验收结果及适用场景。",
  "poolSamples": "记录数",
  "poolRecords": "经验记录",
  "poolNoRecords": "当前范围内暂无记录。",
  "poolSummaryFailed": "无法读取经验记录。请检查本地服务状态，稍后刷新。",
  "poolRecordUnconfirmed": "未确认记录是否已更新。请先刷新查看实际结果；不会自动重试。",
  "poolRecordsUpdated": "经验记录已更新，审计日志未改动。",
  "poolRecordDisabled": "已停用，不参与检索",
  "poolRecordManage": "管理记录",
  "poolCorrect": "更正验收结果",
  "poolSaveCorrection": "保存更正",
  "poolCorrected": "已由用户更正",
  "record_disable": "停用",
  "record_remove": "删除记录",
  "record_clear": "清空记录",
  "recordWarn_disable": "确认停用此记录？保留原记录，但不再用于选模。",
  "recordWarn_remove": "此记录将永久删除，不影响审计日志。",
  "recordWarn_clear": "将永久清空本机所有项目在保留期内、与当前池组合精确匹配的记录，包括未启用组合和已停用记录。审计日志不受影响。",
  "recordConfirm_disable": "确认停用",
  "recordConfirm_remove": "确认删除记录",
  "recordConfirm_clear": "确认清空记录",
  "outcome_first_pass": "一次通过",
  "outcome_corrected": "修正后通过",
  "outcome_partial": "部分完成",
  "outcome_insufficient": "未达要求",
  "outcome_environment": "环境限制",
  "outcome_cancelled": "已取消",
  "outcome_unknown": "无法判定",
  "inputTokens": "未缓存输入",
  "outputTokens": "输出",
  "cacheReadTokens": "缓存读取",
  "cacheWriteTokens": "缓存写入",
  "poolUsagePartial": "仅部分用量可用",
  "poolEstimate": "估算费用",
  "poolNoEstimate": "费用未估算"
    };
    const en = {
  "nav": "Delegation Router",
  "chatTitle": "Review delegation changes",
  "chatScope": "All sessions in this profile. Future delegations only. The parent model stays unchanged.",
  "chatCreate": "Create and activate pool",
      "chatCopy": "Create an inactive pool",
      "chatNewPool": "New pool",
      "chatEditedPool": "Edited pool",
      "chatRoutingPool": "Pool selected for routing",
  "chatSave": "Confirm save",
  "chatActivate": "Save and activate",
  "chatCopySource": "Source pool (left unchanged)",
  "chatBlank": "Start with an empty pool",
  "chatSourceInvalid": "This preview has an unsupported copy source. Cancel and preview again with an empty pool or a copy of one pool.",
  "chatOn": "Routing on",
  "chatOff": "Routing off",
  "chatEnabled": "Selectable combinations",
  "chatDetails": "View exact changes",
  "chatAllow": "Newly allowed combinations in this pool",
  "chatOptIn": "This enables local experience recording",
  "chatExtend": "This extends experience retention (days)",
  "chatRemaining": "Time to confirm",
  "chatEnded": "Review closed. Check current settings before preparing another preview.",
  "chatDisabled": "Saved. Router selection and delegation advice are off. Native delegation is unaffected.",
  "chatRestricted": "Saved, but some choices or this session are restricted. Check router status.",
  "chatDenied": "Not saved. Check the catalog, effort and DSH model-selection permissions.",
  "chatMore": "Additional edits in the full diff",
  "chatCancel": "Do not save",
  "chatCancelled": "Cancelled without saving.",
  "chatUnavailable": "Could not open this preview. Check the connection or preview again.",
  "chatReload": "Reload preview",
  "chatStale": "Preview no longer valid. Nothing saved. Check current settings before previewing again.",
  "chatUnknown": "Save unverified. Check settings before doing anything else. Do not submit again.",
  "chatLive": "Saved and verified in the router.",
  "chatPending": "Saved, but routing is not fully verified. Check router status.",
  "chatDismiss": "Dismiss notice",
  "title": "Delegation Router",
  "workspaceIntro": "The parent decides when to delegate. The router offers advice and helps select models for new text-only children via routed_subagent. It never switches the parent or existing children.",
  "tendency": "Delegation tendency (all pools)",
  "tendency_autonomous": "Agent discretion",
  "tendency_conservative": "Conservative",
  "tendency_balanced": "Balanced delegation",
  "tendency_proactive": "Proactive",
  "tendency_independent_review": "Independent review",
  "tendencyHelp_autonomous": "Leave the decision to the parent without additional advice on when to delegate.",
  "tendencyHelp_conservative": "Prefer direct work. Delegate only when an independent task clearly justifies handoff and verification costs.",
  "tendencyHelp_balanced": "Prefer parallel delegation for two or more independent tasks when time or quality gains outweigh coordination costs.",
  "tendencyHelp_proactive": "Delegate independent tasks early. The parent coordinates, integrates and verifies results, and handles simple tasks directly.",
  "tendencyHelp_independent_review": "For important designs, architecture decisions or high-risk changes, seek a fresh reviewer who did not do the work.",
  "tendencyScope": "Advice only when routing is available. It never forces delegation or changes with the pool. Delegation may increase usage and costs.",
  "workspaceStatus": "Save status",
  "enabled": "Enable creation routing",
  "routingOff": "Router selection and delegation advice are off. Native DSH delegation is unaffected.",
  "routingScope": "subagent starts fresh. subagent_fork inherits history before the current step. Both use DSH model selection, not these pools.",
  "serviceMounted": "Router service loaded",
  "serviceUnknown": "Router service unconfirmed. Check that the plugin is enabled and compatible, then refresh.",
  "healthRefresh": "Refresh checks",
  "healthChecking": "Checking router service and catalog…",
  "configValid": "Valid pool structure",
  "configInvalid": "Invalid pool. Check the router configuration",
  "configPending": "Effective pool not confirmed",
  "configMismatch": "Switch and service disagree. Refresh checks",
  "nativeDefault": "DSH native default",
  "nativeDefaultNone": "Not set or unavailable",
  "authList": "DSH allowlist applies. Check router_status in the target session.",
  "poolDenied": "No enabled combination in this pool is on the DSH allowlist. Check the model, effort and subagent permissions.",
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
  "autosaveSuspended": "Autosave is paused. Changes are unsaved. Make another edit to resume autosave.",
  "autosaveComposing": "Text input in progress. Autosave is paused.",
  "autosaveIncomplete": "Not saved yet:",
  "incompleteLimits": "Quotas must be whole numbers within range.",
  "autosaveFailed": "Could not save automatically. Your input is kept; saving will be attempted on your next edit.",
  "saveBusy": "Previous delegations have not settled. This setting cannot be saved yet.",
  "operationFailed": "The operation was not saved.",
  "saving": "Saving…",
  "saved": "Saved to this profile.",
  "savedButNotLive": "Saved to this profile, but a higher-priority configuration overrides it. These settings are not effective.",
  "saveFailed": "The host did not accept this save.",
  "verifyFailed": "Save not yet confirmed. No further writes will be sent until it can be verified.",
  "writeUncertain": "No save result was received.",
  "connectionReset": "Connection reset. Waiting for host settings.",
  "connectionChangesNotConfirmed": "Reconnected. Previous changes were not confirmed; showing the host settings.",
  "conflict": "Settings changed in another page. Your changes were not saved.",
  "switchBusy": "Could not switch pools: previous delegations have not settled. The current pool did not change.",
  "closeRename": "Finish editing",
  "configNotConfirmed": "These changes are not confirmed effective. Delegation still follows the host’s saved effective configuration.",
  "invalidSourceTitle": "Invalid configuration",
  "invalidSource": "Only schemaVersion 8 configurations containing exclusively model pools are supported. Back up your data and check native settings. This page will not overwrite the original data.",
  "activeConfig": "Pools",
  "managePresetOps": "Manage pools",
  "configSetProtected": "Current changes are not confirmed; pools cannot be managed or switched yet.",
  "advancedLink": "Quotas and timeouts",
  "executionEvidence": "Saving or listing models does not execute delegation or prove actual child routing. Check router_status for session capabilities and the first child request, not later switches.",
  "sessionToolHint": "You can also ask the parent agent to preview changes with the delegation_config tool in a session.",
  "chooseModel": "Model",
  "chooseModelPlaceholder": "Select a model",
  "effort": "Reasoning effort",
  "description": "Capability note",
  "descriptionHelp": "Describe strengths and limitations, or leave blank. Autosave applies changes across all pools using this model.",
  "capabilityLimit": "The limit of 4096 models with global notes has been reached. Existing notes can still be edited, but new ones cannot be added.",
  "descriptionInvalid": "Capability notes allow at most 1000 characters without surrounding whitespace or control characters.",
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
  "chooseEffort": "Choose a reasoning effort",
  "noReasoning": "No reasoning effort is available for this model. No effort will be sent.",
  "noEffort": "No selectable effort",
  "effortRequired": "Choose an effort supported by the model.",
  "configSetsHelp": "A profile keeps at most 32 pools. Switching applies to later delegations and never cancels existing ones.",
  "configName": "Copy name",
  "configNameHint": "Enter a new pool name (1–120 characters)",
  "copyConfig": "Copy current pool",
  "invalidConfigName": "Use 1–120 characters without control characters or duplicate names (case-insensitive).",
  "renameConfig": "Rename",
  "switchConfig": "Make current",
  "deleteConfig": "Delete",
  "configActiveBadge": "Current",
  "deleteConfigWarning": "This cannot be undone.",
  "confirmDeleteConfig": "Confirm delete",
  "cancelDeleteConfig": "Cancel",
  "modelsUnit": "model/effort combinations",
  "configSwitchHelp": "After a confirmed save, the selection applies to future starts. Outstanding delegations may prevent switching; existing work is never cancelled.",
  "initialConfig": "Default pool",
  "back": "Back",
  "advanced": "Advanced settings",
  "advancedHelp": "These settings apply across pools. Model limits count separately for each parent session. DSH controls total capacity and delegation depth.",
  "limits": "Quotas and timeouts",
  "maxActivePerModel": "Maximum active children per model (including starts)",
  "metadataTimeoutMs": "Metadata and preflight timeout (milliseconds)",
  "authority": "Capability notes guide selection, not authorization or task assignment. Invalid proposals are rejected without switching models. Creation is text-only and does not forward images.",
  "summary": "Manage model pools, capabilities and local experience in Settings → Delegation Router.",
  "invalidDraft": "Check the model pool, capability notes and limits.",
  "layerMismatch": "Saved and effective pools differ. Editing is paused to protect your data. Check higher-priority settings.",
  "capabilities": "Global model capabilities",
  "capabilitiesIntro": "Write one note per provider and model, shared across pools and reasoning efforts.",
  "fixNote": "Fix the capability notes for these models to resume autosave:",
  "sharedBy": "Used by pools",
  "unused": "No pool uses this model yet.",
  "emptyNote": "No note",
  "noEffortLabel": "No effort",
  "poolName": "Smart model pool",
  "poolCreate": "Create smart model pool",
  "poolCreateHint": "Start with an empty pool or copy one existing pool. Nothing changes until you confirm.",
  "poolCopyHelp": "Copy and switch to a new pool with the same preferences, models, costs and experience settings. Capability notes are shared.",
  "poolPresetLimit": "The 32-pool limit has been reached. Remove an unused pool first.",
  "poolPreviewHelp": "Preview only. Confirming creates and activates a new pool without changing any saved pools.",
  "poolNewName": "New pool name",
  "poolSource": "Copy source",
  "poolSourceBlank": "Start with an empty pool",
  "poolSourceHelp": "The current pool is selected by default. Changing the source keeps manually added combinations and resets enable/disable changes in the preview.",
  "poolReviewScope": "Checked combinations can be selected automatically, subject to DSH authorization.",
  "poolPreview": "Changes to automatic selection",
  "poolEnabled": "Enabled",
  "poolExcluded": "Disabled",
  "poolRetained": "Retained",
  "poolNewTarget": "Newly selectable",
  "poolOmitted": "No longer selected automatically",
  "poolEmpty": "No models yet. Add one below or configure the pool after creation.",
  "poolAfterOn": "Creation routing will stay on. New delegations can use the enabled combinations above, subject to DSH authorization.",
  "poolAfterOff": "Creation routing will stay off. Activating the new pool does not enable routing.",
  "poolConfirmCreate": "Create and make current",
  "poolNeedsModel": "Enable at least one model and effort combination before turning on creation routing.",
  "poolTooMany": "Each pool can hold up to 4096 combinations.",
  "poolCopyOverflow": "Your additions put this pool over the 4096-combination limit. Choose a different source or select “Start with an empty pool” to remove some additions.",
  "poolDuplicate": "This model and effort are already in the pool.",
  "poolAdd": "Add to pool",
  "poolRemove": "Remove combination",
  "poolRemoveWarn": "Remove only this combination from this pool. Shared model notes and experience records are kept.",
  "poolEnableTarget": "Allow selection",
  "poolLast": "This is the last enabled combination. Enable another one or turn off creation routing first.",
  "poolNativeScope": "The native default neither controls pool selection nor grants authorization.",
  "poolHomeHelp": "The parent agent chooses an enabled, authorized combination for each task. Preferences, costs and experience guide the choice. Preference changes apply only to new delegations.",
  "poolPreference": "Selection preference",
  "preference_balanced": "Balanced",
  "preference_quality": "Prioritize quality",
  "preference_economy": "Minimize cost",
  "preference_custom": "Custom",
  "poolInstruction": "Custom selection guidance (optional)",
  "poolInstructionHint": "For example, favor low cost for sorting and accuracy for complex reviews.",
  "poolExperience": "Use local experience",
  "poolExperienceHelp": "Use evaluations to inform future choices in the same project. Turning this off stops recording and retrieval. Existing records remain manageable.",
  "poolExperienceOn": "Experience on",
  "poolExperienceOff": "Experience off",
  "poolDays": "Retention in days (1–365)",
  "poolDaysInvalid": "Retention must be a whole number from 1 to 365 days.",
  "poolInvalid": "Check the pool settings. Guidance and notes allow up to 500 characters, without surrounding spaces or line breaks.",
  "poolModels": "Models and reasoning efforts",
  "poolContext": "Context window",
  "poolText": "Text",
  "poolImage": "Image",
  "poolCatalogChanged": "A new combination could not be verified against the catalog. Refresh the catalog or remove the unmatched addition.",
  "poolCostEdit": "Costs and notes",
  "poolBilling": "Billing method",
  "billing_unknown": "Billing unknown",
  "billing_api": "Metered API",
  "billing_subscription": "Subscription",
  "billing_free": "Free",
  "billing_local": "Local",
  "poolCost": "Relative cost",
  "cost_unknown": "Cost unknown",
  "cost_low": "Low cost",
  "cost_medium": "Medium cost",
  "cost_high": "High cost",
  "poolNote": "Note for this effort (optional)",
  "poolPrices": "Prices per million tokens",
  "poolPriceHelp": "For API estimates only, not an invoice. Missing cache prices are unknown, not zero.",
  "poolClearPrice": "Remove prices",
  "poolAddPrice": "Enter prices",
  "poolCurrency": "Currency (e.g. USD, CNY)",
  "price_input": "Input",
  "price_output": "Output",
  "price_cacheRead": "Cache read (optional)",
  "price_cacheWrite": "Cache write (optional)",
  "poolPriceInvalid": "Use a three-letter uppercase currency code and provide both input and output prices. No price can be negative.",
  "draftLanguage": "en",
  "poolDraft": "Draft capability notes",
  "poolDraftScope": "Choose models to describe",
  "poolDraftHelp": "All efforts for one model share one draft. Generating or editing drafts changes no settings. Going back discards unaccepted drafts.",
  "poolSelectAll": "Select all",
  "poolDeselect": "Deselect all",
  "poolMethod": "Drafting method",
  "method_offline": "Public specifications only (default)",
  "method_ai": "AI-assisted review",
  "poolOfflineHint": "Uses DSH model metadata without running inference. Specifications are not performance tests.",
  "poolAIHint": "Generating sends temporary labels and public specifications to the selected model and may incur charges. Original model IDs, private notes, experience and tasks are excluded. AI suggests what to test, not verified capabilities.",
  "poolGenerator": "Choose a generator and effort from this pool",
  "poolNoGenerator": "No eligible generator. Choose a catalog-matched combination enabled in this pool and explicitly allowed by DSH.",
  "poolDraftLimit": "Select at most 512 model and effort combinations per batch.",
  "poolGenerate": "Generate local drafts",
  "poolGenerateAI": "Generate with selected AI",
  "poolReview": "Review capability drafts",
  "poolAdoptHelp": "Replace the generated notes and supporting details for checked models across all pools. Your own notes stay intact.",
  "poolPreviewNote": "Editable draft",
  "poolDraftInvalid": "Enter 1–1000 characters without surrounding whitespace or line breaks.",
  "poolAdopt": "Accept checked drafts",
  "poolDiscard": "Discard batch",
  "poolGenerated": "Accepted draft",
  "poolRemoveGenerated": "Remove accepted draft",
  "poolBasis": "Evidence",
  "poolLoading": "Working…",
  "poolDraftFailed": "Could not verify the complete batch. No automatic retry or settings change.",
  "POOL_STALE": "The pool revision still differs. Refresh later or reload settings.",
  "POOL_LAYER_MISMATCH": "The saved and effective pools differ. Check configuration overrides.",
  "POOL_SETTINGS_UNAVAILABLE": "The routing settings entry is unavailable. Check that the delegation router plugin is enabled and running.",
  "poolSwitched": "The active pool changed. The previous page was closed. Check the current pool before reopening it.",
  "poolRefreshFailed": "Could not get the latest pool settings. Check the connection and reload settings.",
  "poolWriteStale": "Pool settings changed. No automatic retry was made. Refresh the records before deciding whether to continue.",
  "poolDraftStale": "Pool settings changed. Generation was not retried. Check the current pool and select again.",
  "POOL_UNAVAILABLE": "The pool service is unavailable. Verify the saved active pool and service status.",
  "DRAFT_AUTHORIZATION": "Could not verify generator authorization. Check the DSH allowlist.",
  "DRAFT_PREPARE": "Could not prepare the selected generator. No generation request was made.",
  "DRAFT_BUSY": "Another batch is being drafted. Wait for completion. There is no automatic retry.",
  "DRAFT_OUTPUT": "The AI result was incomplete or could not be verified. No automatic retry or settings change.",
  "DRAFT_METADATA": "Could not verify the selected model specifications and efforts. Refresh the catalog and check the selection.",
  "DRAFT_TIMEOUT": "Drafting timed out. No automatic retry or settings change.",
  "DRAFT_GENERATION": "The chosen generator did not complete the request. No retry or model substitution was attempted.",
  "poolHistory": "Experience and suggestions",
  "poolHistoryHelp": "Shows retained records from all local projects for the exact combinations in this pool, including disabled ones. Project codes identify projects without showing paths. Managing records does not change the delegation audit log.",
  "poolProject": "Project code",
  "poolHistoryRefresh": "Refresh records and suggestions",
  "poolSuggestions": "Long-term optimization suggestions (read-only)",
  "poolSuggestionsHelp": "Shown only on this page. Suggestions never change settings or prompt during delegation.",
  "poolNoSuggestions": "No suggestions to show yet.",
  "suggest_missing": "Consider describing suitable tasks and limitations for this model.",
  "suggest_cost": "Check the billing method, prices and observed usage.",
  "suggest_review": "Review recent evaluations and the tasks this model suits.",
  "poolSamples": "Records",
  "poolRecords": "Experience records",
  "poolNoRecords": "No records in this scope.",
  "poolSummaryFailed": "Could not read experience records. Check the local service and refresh later.",
  "poolRecordUnconfirmed": "The update is unconfirmed. Refresh to check the result. No automatic retry will occur.",
  "poolRecordsUpdated": "Experience updated. The audit log was not changed.",
  "poolRecordDisabled": "Disabled and excluded from retrieval",
  "poolRecordManage": "Manage record",
  "poolCorrect": "Correct evaluation",
  "poolSaveCorrection": "Save correction",
  "poolCorrected": "Corrected by user",
  "record_disable": "Disable",
  "record_remove": "Delete record",
  "record_clear": "Clear records",
  "recordWarn_disable": "Disable this record? It will be kept but no longer inform model selection.",
  "recordWarn_remove": "This permanently deletes the record without changing the audit log.",
  "recordWarn_clear": "Permanently clear records matching the current pool’s exact combinations within the retention period across all local projects, including disabled combinations and records. The audit log is unaffected.",
  "recordConfirm_disable": "Confirm disable",
  "recordConfirm_remove": "Confirm record deletion",
  "recordConfirm_clear": "Confirm clearing records",
  "outcome_first_pass": "Passed on first attempt",
  "outcome_corrected": "Passed after corrections",
  "outcome_partial": "Partially completed",
  "outcome_insufficient": "Below requirements",
  "outcome_environment": "Environment limitation",
  "outcome_cancelled": "Cancelled",
  "outcome_unknown": "Undetermined",
  "inputTokens": "Uncached input",
  "outputTokens": "Output",
  "cacheReadTokens": "Cache read",
  "cacheWriteTokens": "Cache write",
  "poolUsagePartial": "Partial usage only",
  "poolEstimate": "Estimated cost",
  "poolNoEstimate": "No cost estimate"
    };

    const defaultLimits = { maxActivePerModel: 8, metadataTimeoutMs: 5000 };
    const emptyDraft = () => projectConfigSet(configSchema.initialConfig());
    const PLUGIN_KEYS = ['ui', 'auditFile'];
    const UI_KEYS = ['enabled', 'delegationTendency', 'pool', 'limits', 'capabilities'];
    const LIMIT_KEYS = Object.keys(defaultLimits);
    const MAX_CAPABILITIES = 4096;
    const blankTarget = () => ({ provider: '', model: '', effort: '' });
    const configName = value => typeof value === 'string' ? value.trim() : '';
    const validConfigName = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 120 && !/[\x00-\x1f\x7f]/.test(value);

    // Never replace an unsupported document with a new default on save.
    function readSource(value) {
      if (value === undefined) return {};
      let data;
      try {
        data = clone(value);
        if (!supportedFields(data, PLUGIN_KEYS) || data.auditFile !== undefined && typeof data.auditFile !== 'string') return { invalid: true, data };
        const normalized = data.ui === undefined ? undefined : configSchema.normalizeConfigSets(data.ui);
        return { data, normalized };
      } catch { return { invalid: true, data }; }
    }
    function inspectHost(host) {
      const user = readSource(host.user), effective = readSource(host.value);
      // Never replace hidden pools or capability notes with a different
      // higher-layer collection. A base-only configuration is still editable.
      const mismatch = !user.invalid && !effective.invalid && user.normalized !== undefined && stable(user.normalized) !== stable(effective.normalized);
      return { invalid: !!(user.invalid || effective.invalid || mismatch), mismatch,
        badUi: (user.invalid ? user : effective.invalid ? effective : undefined)?.data?.ui,
        source: !user.invalid && !mismatch && user.normalized ? user.data : effective.invalid ? undefined : effective.data };
    }
    function normalizeAckUi(value) {
      if (value === undefined) return value;
      try { return configSchema.normalizeConfigSets(clone(value)); } catch { return value; }
    }
    const validText = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
    const targetComplete = row => !!row && validText(row.provider, 200) && validText(row.model, 200) &&
      (row.effort === null || validText(row.effort, 200) && row.effort !== 'default');
    const validDescription = text => text === '' || validText(text, 1000);
    const limitValid = (key, value) => value === undefined || (Number.isSafeInteger(value) && value >= 1 && value <= (key === 'metadataTimeoutMs' ? 600000 : 1000000));
    const supportedFields = (item, keys) => item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).every(key => keys.includes(key));
    function validDraft(ui, schemaVersion) {
      try {
        const data = clone(ui);
        if (!supportedFields(data, UI_KEYS)) return false;
        const { pool, ...shared } = data;
        configSchema.normalizeConfigSets({ schemaVersion: schemaVersion ?? 8, ...shared,
          activeConfigId: 'draft', configs: [{ id: 'draft', name: 'Draft', pool }] });
        return true;
      } catch { return false; }
    }
    function projectConfigSet(value) {
      const { pool } = value.configs.find(row => row.id === value.activeConfigId);
      return { enabled: value.enabled ?? false, delegationTendency: configSchema.tendencyOf(value),
        pool: clone(pool), capabilities: clone(value.capabilities ?? []),
        limits: { ...defaultLimits, ...value.limits } };
    }
    function validConfigSets(value) {
      try { configSchema.normalizeConfigSets(clone(value)); return true; } catch { return false; }
    }
    function configSetFrom(value, initialName) {
      const checked = readSource(value);
      const source = checked.invalid ? undefined : checked.data?.ui;
      const sets = source ?? configSchema.initialConfig();
      if (!source && initialName) sets.configs[0].name = initialName;
      return { ...sets, enabled: sets.enabled ?? false, limits: { ...defaultLimits, ...sets.limits } };
    }
    const CATALOG_EVENTS = ['llm/adapters-updated', 'llm/models-updated', 'settings/document-updated', 'credentials/record-updated', 'credentials/reference-updated'];
    const modelKey = model => JSON.stringify([model.provider, model.model]);
    const targetKey = target => JSON.stringify([target.provider, target.model, target.effort]);
    const targetOf = ({ provider, model, effort }) => ({ provider, model, effort });
    const isEnabled = target => target.enabled !== false;
    const groupModels = targets => {
      const groups = new Map();
      for (const row of targets) {
        const key = modelKey(row);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      return groups;
    };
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
          if (Number.isSafeInteger(model.contextWindow) && model.contextWindow > 0) output.contextWindow = model.contextWindow;
          if (Array.isArray(model.inputModalities) && model.inputModalities.length <= 2 && model.inputModalities.every(item => ['text', 'image'].includes(item))) {
            output.inputModalities = [...model.inputModalities];
          }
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
      const allowedRoutes = value.allowedRoutes.map(item => {
        const grant = route(item);
        if (!grant) return;
        if (Object.hasOwn(item, 'effort')) {
          if (!targetComplete(item)) return;
          grant.effort = item.effort;
        }
        if (Object.hasOwn(item, 'efforts')) {
          if (!Array.isArray(item.efforts) || item.efforts.length > 4096 || !item.efforts.every(effort => targetComplete({ ...grant, effort }))) return;
          grant.efforts = [...item.efforts];
        }
        return grant;
      });
      if (nativeDefault === undefined || allowedRoutes.includes(undefined) || (value.authorization === 'allowlist') !== (allowedRoutes.length > 0) ||
          new Set(allowedRoutes.map(modelKey)).size !== allowedRoutes.length) return;
      return { service: 'mounted', configuration: value.configuration, enabled: value.enabled,
        authorization: value.authorization, allowedRoutes, nativeDefault };
    }
    const usableEffort = effort => validText(effort.id, 200) && effort.id !== 'default';
    // Invalid IDs are never trimmed or replaced with a different selection.
    // A list of unusable efforts does not prove that the model has no effort.
    const usableModel = (provider, model) => validText(provider, 200) && validText(model.id, 200) &&
      (!model.reasoning?.efforts.length || model.reasoning.efforts.some(usableEffort));
    function catalogEfforts(model, t) {
      if (!model) return [];
      if (!model.reasoning || model.reasoning.efforts.length === 0) return [{ id: null, name: t('noEffort') }];
      return model.reasoning.efforts.filter(usableEffort);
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
        return this.snapshot.groups.find(group => group.id === provider)?.models.find(item => item.id === model && usableModel(provider, item));
      }
      resolve(key, t) {
        if (this.disposed || this.snapshot.status !== 'ready') return;
        for (const group of this.snapshot.groups) for (const model of group.models) {
          if (key !== modelKey({ provider: group.id, model: model.id }) || !this.find(group.id, model.id)) continue;
          const options = catalogEfforts(model, t);
          // Only a verified effort-less record yields null; no catalog is not null.
          const effort = options.some(option => option.id === null) ? null : options.some(option => option.id === model.reasoning?.defaultEffort) ? model.reasoning.defaultEffort : '';
          return { provider: group.id, model: model.id, effort };
        }
      }
      withEffort(row, value, t) {
        if (this.disposed || !row) return;
        const option = catalogEfforts(this.find(row.provider, row.model), t).find(option => effortKey(option.id) === value);
        if (option) return { ...targetOf(row), effort: option.id };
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
        if (current !== this.host) this.checked = inspectHost(current);
        this.configSet = configSetFrom(this.checked.source, this.t('initialConfig'));
        this.draft = projectConfigSet(this.configSet);
        this.baseSource = stable(this.checked.source?.ui);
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
        this.checked = inspectHost(current);
        if (!this.configSet) this.adopt(current);
        if (notified && current.status === 'ready' && previous !== current && this.connectionReset && !this.reloading) {
          // A fresh host notification may arrive after the first reconnect read failed.
          this.finishReset(current);
        }
        if (!this.saving && !this.reloading && !this.connectionReset && current.status === 'ready') {
          if (this.receiptUnverified && notified) this.confirmReceipt(current);
          const sourceChanged = !this.checked.invalid && this.baseSource !== stable(this.checked.source?.ui);
          const changed = current.revision !== this.baseRevision || sourceChanged;
          if (sourceChanged && current.revision === this.baseRevision && !this.receiptUnverified) this.generation++;
          if (this.renamePending && changed) {
            this.cancelAutosave();
            this.error = this.t('conflict');
          }
          if (!this.receiptUnverified && this.dirty && changed) {
            this.acceptLatest(current);
            this.error = this.t('conflict');
          } else if (!this.receiptUnverified && !this.dirty && changed) {
            this.saved = false; this.savedButNotLive = false; this.autosavePaused = false; this.conflicted = false;
            this.adopt(current);
          }
        }
        if (!this.editable()) { this.cancelAutosave(); this.composing = false; }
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
        if (value === this.composing) return;
        this.composing = value;
        if (value) {
          // Starting and cancelling IME input isn't a new edit, so it must
          // not requeue a draft paused by a read-only or loading transition.
          this.compositionBaseline = this.autosaveTimer === undefined ? this.draft : undefined;
          this.cancelAutosave();
        } else {
          if (this.compositionBaseline !== this.draft) this.scheduleAutosave();
          this.compositionBaseline = undefined;
        }
        this.publish();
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
        const { invalid, mismatch, badUi } = this.checked;
        // Unsupported documents may contain credentials. Leave the source in the host form.
        const invalidVersion = Number.isSafeInteger(badUi?.schemaVersion) ? badUi.schemaVersion : undefined;
        const canRenameConfig = this.canRenameConfig();
        this.snapshot = { revision: this.baseRevision, status: this.host?.status, writable: this.host?.writable, draft: this.draft, configSet: this.storedDraft(), canManageConfigs: canRenameConfig && !this.renamePending, canRenameConfig, renamePending: !!this.renamePending, dirty: this.dirty, saving: this.saving, reloading: this.reloading, saved: this.saved, savedButNotLive: this.savedButNotLive, autosavePaused: this.autosavePaused, error: this.error, conflicted: this.conflicted, invalidSource: invalid, invalidVersion,
          autosaveQueued: this.autosaveTimer !== undefined, composing: this.composing,
          layerMismatch: mismatch,
          auditFile: invalid ? undefined : this.host?.value?.auditFile, receiptUnverified: this.receiptUnverified, connectionReset: this.connectionReset };
        for (const listener of this.listeners) listener();
      }
      subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
      getSnapshot = () => this.snapshot;
      editable() {
        return !this.disposed && !this.conflicted && !this.saving && !this.reloading && !this.connectionReset && this.host.writable && this.host.status === 'ready' && !this.receiptUnverified && !this.checked.invalid;
      }
      edit(update) {
        if (!this.editable() || this.renamePending) return false;
        const next = clone(this.draft); update(next);
        if (stable(next) === stable(this.draft)) return false;
        const restored = this.dirty && stable(next) === stable(projectConfigSet(this.configSet));
        this.draft = next;
        this.dirty = !restored; this.saved = false;
        this.autosavePaused = false; this.savedButNotLive = false; this.error = '';
        this.scheduleAutosave(); this.publish(); return true;
      }
      viewToken() { return stable([this.generation, this.baseRevision, this.configSet.activeConfigId]); }
      matchesView(token, requireWritable = true) {
        const current = this.form.getSnapshot();
        if (this.disposed || token !== this.viewToken()) return false;
        if (!requireWritable) return true;
        if (current.revision !== this.baseRevision || current.status !== 'ready' || !current.writable || !this.editable()) return false;
        if (current === this.host) return true;
        const fresh = inspectHost(current);
        return !fresh.invalid && stable(fresh.source) === stable(this.checked.source);
      }
      storedDraft() {
        const next = clone(this.configSet);
        next.enabled = this.draft.enabled; next.limits = clone(this.draft.limits);
        if (configSchema.tendencyOf(next) !== this.draft.delegationTendency) next.delegationTendency = this.draft.delegationTendency;
        const current = next.configs.find(item => item.id === next.activeConfigId);
        current.pool = clone(this.draft.pool);
        if (next.capabilities !== undefined || this.draft.capabilities?.length) next.capabilities = clone(this.draft.capabilities);
        return next;
      }
      draftComplete() {
        return validDraft(this.draft, this.configSet.schemaVersion);
      }
      canRenameConfig() {
        return this.editable() && !this.dirty && !this.composing && !this.autosavePaused && !this.savedButNotLive && this.draftComplete();
      }
      canManageConfigs() { return !this.renamePending && this.canRenameConfig(); }
      availableConfigName(name, exceptId) {
        return validConfigName(name) && !this.configSet.configs.some(row => row.id !== exceptId && configName(row.name).toLowerCase() === configName(name).toLowerCase());
      }
      async changeConfigSet(update, operation = 'pool') {
        // A discrete operation is not an editable draft; show only the confirmed collection.
        if (!this.canManageConfigs()) return false;
        const before = stable([this.host.value, this.host.user]), revision = this.baseRevision;
        this.read();
        if (!this.canManageConfigs() || revision !== this.baseRevision || before !== stable([this.host.value, this.host.user])) return false;
        const next = this.storedDraft();
        if (update(next) === false || !validConfigSets(next)) return false;
        this.cancelAutosave();
        return this.persist(next, operation);
      }
      createConfig(name, copyCurrent = false) {
        if (typeof copyCurrent !== 'boolean') return Promise.resolve(false);
        const pool = copyCurrent ? this.draft.pool : emptyDraft().pool;
        return this.createPool(name, pool, this.viewToken());
      }
      createPool(name, pool, token) {
        return this.changeConfigSet(next => {
          const saved = this.checked.source?.ui !== undefined;
          const exceptId = saved ? undefined : next.activeConfigId;
          if (!this.matchesView(token) || !this.availableConfigName(name, exceptId) || next.configs.length >= 32) return false;
          // The initial editable pool is not a saved pool. Reuse its slot on first creation.
          if (!saved) next.configs = [];
          let index = 1; while (next.configs.some(row => row.id === 'pool-' + index)) index++;
          const id = 'pool-' + index;
          next.configs.push({ id, name: configName(name), pool: clone(pool) });
          next.activeConfigId = id;
        }, 'switch');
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
          if (next.enabled && !target.pool.targets.some(isEnabled)) {
            this.error = this.t('poolNeedsModel'); this.publish(); return false;
          }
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
        if (this.pendingDesired === undefined || current.status !== 'ready') return false;
        const raw = readSource(current.user);
        if (raw.invalid || stable(raw.data?.ui) !== stable(this.pendingDesired)) return false;
        // An effective match alone is not a receipt: the surrounding documents must
        // also be valid; outer illegal keys keep the save not-live.
        const live = readSource(current.value);
        const effective = !live.invalid && stable(live.normalized) === stable(raw.normalized);
        this.receiptUnverified = false; this.pendingDesired = undefined;
        this.autosavePaused = !effective;
        this.dirty = false; this.saved = effective; this.savedButNotLive = !effective; this.conflicted = false;
        this.adopt(current);
        this.error = '';
        return true;
      }
      async reload({ poolConflict = false } = {}) {
        if (this.saving || this.reloading || this.disposed) return;
        this.cancelAutosave(); this.composing = false;
        const generation = this.generation, revision = this.baseRevision;
        this.reloading = true; this.publish();
        try {
          const before = this.mirror.getSnapshot?.();
          if (this.mirror.ensure) await this.mirror.ensure({ refresh: true });
          else await this.mirror.load();
          if (this.disposed || generation !== this.generation) return;
          const current = this.form.getSnapshot();
          if (current.status !== 'ready') this.error = this.t('unavailable');
          else if (this.connectionReset) this.finishReset(current);
          else if (this.receiptUnverified && !this.confirmReceipt(current)) this.error = this.t('verifyFailed');
          // A failed refresh can leave a ready form backed by the old view.
          const after = this.mirror.getSnapshot?.();
          return current.status === 'ready' && (after ? after.status === 'ready' && !after.error && !!after.view && after.view !== before?.view
            : current.revision !== revision);
        } catch (error) {
          if (!poolConflict && !this.disposed && generation === this.generation) this.error = error.message ?? String(error);
        }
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
    };
    const STYLE = [
      '.dr-root { --dr-text: var(--dsw-alias-label-primary); --dr-text-2: var(--dsw-alias-label-secondary); --dr-border: var(--dsw-alias-border-l2); --dr-border-soft: var(--dsw-alias-border-l1); --dr-fill: var(--dsw-alias-bg-layer-2); --dr-stroke: var(--dsw-alias-border-l1); --dr-accent: var(--dsw-alias-brand-primary); --dr-link: color-mix(in srgb, var(--dsw-alias-brand-primary) 80%, var(--dsw-alias-label-primary)); --dr-error: var(--dsw-alias-state-error-primary); --dr-hover: color-mix(in srgb, var(--dr-text) 6%, transparent); display: grid; min-width: 0; color: var(--dr-text); font-size: 14px; line-height: 1.6; }',
      '.dr-root *, .dr-root *::before, .dr-root *::after { box-sizing: border-box; }',
      '.dr-root h2, .dr-root h3, .dr-root h4, .dr-root p { margin: 0; }',
      // :where keeps this reset at one class of specificity, so a single-class colour rule such as .dr-btn-primary still wins.
      '.dr-root :where(button, input, select, textarea) { font: inherit; color: inherit; }',
      '.dr-i { width: 16px; height: 16px; flex: none; }',
      '.dr-page { display: grid; gap: 20px; min-width: 0; padding-bottom: 8px; }',
      '.dr-head, .dr-sec, .dr-sub-head { display: grid; gap: 8px; min-width: 0; }',
      '.dr-head-top, .dr-sec-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }',
      '.dr-sec-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
      '.dr-grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(192px, 100%), 1fr)); align-items: start; gap: 12px; min-width: 0; }',
      '.dr-sec-head { align-items: baseline; }',
      '.dr-title { font-size: 18px; line-height: 1.35; font-weight: 600; }',
      '.dr-sec-title { font-size: 14px; line-height: 1.4; font-weight: 600; }',
      '.dr-desc { overflow-wrap: anywhere; color: var(--dr-text-2); }',
      '.dr-hint { color: var(--dr-text-2); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }',
      '.dr-switch-row { display: inline-flex; align-items: center; gap: 8px; flex: none; color: var(--dr-text-2); font-size: 13px; white-space: nowrap; }',
      '.dr-switch { position: relative; width: 36px; height: 24px; flex: none; padding: 0; border: 0; border-radius: 999px; background: transparent; cursor: pointer; }',
      '.dr-switch::before { content: ""; position: absolute; left: 0; right: 0; top: 2px; height: 20px; border-radius: 999px; background: var(--dr-border); transition: background-color .15s ease; }',
      '.dr-switch::after { content: ""; position: absolute; top: 4px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-bg-base); box-shadow: 0 1px 2px var(--dr-border); transition: transform .15s ease; }',
      '.dr-switch.on::before { background: var(--dsw-alias-brand-primary); }',
      '.dr-switch.on::after { transform: translateX(16px); }',
      '.dr-switch:disabled { opacity: .5; cursor: not-allowed; }',
      '.dr-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; padding: 0 14px; border: 1px solid var(--dr-border); border-radius: 8px; background: transparent; cursor: pointer; white-space: nowrap; font-weight: 500; transition: background-color .15s ease, opacity .15s ease; }',
      '.dr-btn:hover:not(:disabled) { background: var(--dr-hover); }',
      '.dr-btn-primary, .dr-btn-primary:hover:not(:disabled) { border-color: transparent; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }',
      '.dr-btn-primary:hover:not(:disabled) { opacity: .88; }',
      '.dr-btn-sm { min-height: 28px; padding: 0 10px; font-size: 13px; }',
      '.dr-btn-danger { border-color: transparent; color: var(--dr-error); }',
      '.dr-btn:disabled, .dr-link:disabled, .dr-chip:disabled, .dr-back:disabled { opacity: .45; cursor: not-allowed; }',
      '.dr-link { display: inline-flex; min-width: 0; max-width: 100%; text-align: start; overflow-wrap: anywhere; align-items: center; gap: 4px; min-height: 24px; padding: 0; border: 0; background: none; color: var(--dr-link); cursor: pointer; font-size: 13px; font-weight: 500; }',
      '.dr-link:hover:not(:disabled) { text-decoration: underline; }',
      '.dr-back { display: inline-flex; align-items: center; gap: 4px; justify-self: start; min-height: 28px; padding: 0 8px 0 4px; border: 0; border-radius: 8px; background: none; color: var(--dr-text-2); cursor: pointer; font-size: 13px; }',
      '.dr-back:hover:not(:disabled) { background: var(--dr-hover); color: var(--dr-text); }',
      '.dr-status { display: grid; gap: 6px; padding: 12px 14px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); }',
      '.dr-status.is-error { border-color: color-mix(in srgb, var(--dr-error) 40%, transparent); }',
      '.dr-status.is-quiet { padding: 0; border: 0; background: transparent; color: var(--dr-text-2); font-size: 12px; }',
      '.dr-preset-select { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }',
      '.dr-preset-select > .dr-link { margin-inline-start: auto; }',
      '.dr-status-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }',
      '.dr-status-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; font-weight: 500; }',
      '.dr-status.is-error .dr-status-text { color: var(--dr-error); }',
      '.dr-banner { padding: 10px 14px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); color: var(--dr-text-2); }',
      '.dr-text-error { color: var(--dr-error); }',
      '.dr-chips { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }',
      '.dr-chip { min-height: 30px; max-width: 100%; padding: 0 12px; border: 1px solid var(--dr-border); border-radius: 999px; background: transparent; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.dr-chip:hover:not(:disabled) { background: var(--dr-hover); }',
      '.dr-chip.on { border-color: transparent; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); font-weight: 500; }',
      '.dr-list { display: grid; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); overflow: hidden; }',
      '.dr-row-meta { color: var(--dr-text-2); font: 12px/1.5 monospace; overflow-wrap: anywhere; }',
      '.dr-tag { display: inline-flex; align-items: center; flex: none; padding: 0 6px; border-radius: 4px; background: var(--dr-hover); color: var(--dr-text-2); font-size: 12px; line-height: 20px; font-weight: 500; }',
      '.dr-tag-strong { background: color-mix(in srgb, var(--dr-accent) 14%, transparent); color: var(--dr-link); }',
      '.dr-pool-row { display: grid; gap: 8px; padding-top: 10px; border-top: 1px solid var(--dr-border-soft); min-width: 0; }',
      '.dr-input[aria-invalid=true] { border-color: var(--dr-error); }',
      '.dr-note { white-space: pre-wrap; overflow-wrap: anywhere; }',
      '.dr-review { color: var(--dsw-alias-state-warn-primary); }',
      '.dr-field { display: grid; gap: 6px; min-width: 0; }',
      '.dr-field > span { color: var(--dr-text-2); font-size: 13px; }',
      '.dr-input { width: 100%; min-width: 0; min-height: 34px; padding: 0 12px; border: 1px solid var(--dr-border); border-radius: 8px; background: var(--dsw-alias-bg-base, transparent); outline: none; }',
      'select.dr-input { padding-right: 8px; }',
      '.dr-textarea { min-height: 84px; padding: 8px 12px; resize: vertical; line-height: 1.6; }',
      '.dr-input:disabled { opacity: .55; cursor: not-allowed; }',
      '.dr-input:focus-visible, .dr-btn:focus-visible, .dr-link:focus-visible, .dr-back:focus-visible, .dr-chip:focus-visible, .dr-switch:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: 2px; }',
      '.dr-card { display: grid; min-width: 0; overflow-wrap: anywhere; gap: 10px; padding: 14px 16px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); }',
      '.dr-chat-card { margin-block: 4px; padding: 10px 12px; font-size: 13px; gap: 6px; }',
      '.dr-chat-body { min-width: 0; max-height: min(26vh, 216px); overflow: auto; overscroll-behavior: contain; }',
      '.dr-chat-body pre { margin: 0; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; unicode-bidi: plaintext; }',
      '.dr-chat-body ul { padding-inline-start: 18px; margin: 2px 0; }',
      '.dr-chat-card button:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: 2px; }',
      '.dr-list-plain { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }',
      '.dr-list-plain li { overflow-wrap: anywhere; }',
      '.dr-preset-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; padding: 10px 12px 10px 16px; border-top: 1px solid var(--dr-border-soft); }',
      '.dr-preset-row:first-child { border-top: 0; }',
      '.dr-preset-info { display: grid; gap: 2px; min-width: 0; }',
      '.dr-preset-name { display: flex; align-items: center; gap: 8px; min-width: 0; font-weight: 500; overflow-wrap: anywhere; }',
      '.dr-preset-meta { overflow-wrap: anywhere; color: var(--dr-text-2); font-size: 12px; }',
      '.dr-preset-actions, .dr-confirm, .dr-rename, .dr-create { display: flex; align-items: center; gap: 8px; }',
      '.dr-preset-actions, .dr-confirm { flex-wrap: wrap; }',
      '.dr-confirm-text { color: var(--dr-text-2); font-size: 13px; }',
      '.dr-rename { flex: 1 1 auto; min-width: 0; }',
      '.dr-create { flex-wrap: wrap; }',
      '.dr-create .dr-input { flex: 1 1 200px; }',
      '.dr-limits { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: 12px; }',
      '.dr-catalog { display: grid; min-width: 0; gap: 6px; }',
      '.dr-catalog-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--dr-text-2); font-size: 12px; }',
      '.dr-pool-entry { border-color: color-mix(in srgb, var(--dr-accent) 40%, var(--dr-border-soft)); }',
      '.dr-pool-entry .dr-btn, .dr-pool .dr-btn { white-space: normal; max-width: 100%; overflow-wrap: anywhere; }',
      '.dr-pool .dr-btn-danger { border-color: color-mix(in srgb, var(--dr-error) 45%, var(--dr-border)); }',
      '.dr-pool .dr-switch-row { white-space: normal; flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; }',
      '.dr-pool .dr-tag { max-width: 100%; overflow-wrap: anywhere; }',
      '.dr-pool summary { cursor: pointer; color: var(--dr-link); font-size: 13px; }',
      '.dr-pool summary:focus-visible, .dr-choice input:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: 2px; }',
      '.dr-pool details[open] > summary { margin-bottom: 8px; }',
      '.dr-pool progress { width: 100%; accent-color: var(--dr-accent); }',
      '.dr-choice { display: flex; align-items: baseline; gap: 8px; overflow-wrap: anywhere; min-width: 0; cursor: pointer; }',
      '.dr-choice input { flex: none; margin: 0; accent-color: var(--dr-accent); }',
      '.dr-footer { display: grid; gap: 6px; padding-top: 4px; border-top: 1px solid var(--dr-border-soft); }',
      '@media (prefers-reduced-motion: reduce) { .dr-root * { transition: none !important; } }'
    ].join('\n');
    const noopSubscribe = () => () => {};
    const cx = (...names) => names.filter(Boolean).join(' ');
    const routeLabel = (row, t) => [row.provider, row.model, row.effort === null ? t('noEffortLabel') : row.effort].filter(Boolean).join(' / ');
    const validDays = value => Number.isSafeInteger(value) && value >= 1 && value <= 365;
    const nonnegative = value => Number.isFinite(value) && value >= 0;
    const validPrices = prices => /^[A-Z]{3}$/.test(prices.currency) && nonnegative(prices.input) && nonnegative(prices.output) &&
      ['cacheRead', 'cacheWrite'].every(key => prices[key] === undefined || nonnegative(prices[key]));
    const outcomes = ['first_pass', 'corrected', 'partial', 'insufficient', 'environment', 'cancelled', 'unknown'];
    const suggestions = ['missing', 'cost', 'review'];
    const MAX_DRAFT_TARGETS = 512;
    function checkPoolRequest(request) {
      const invalid = () => { throw Error('Invalid pool request'); };
      if (!request || !Number.isSafeInteger(request.revision) || request.revision < 0 || !validText(request.activeConfigId, 120) ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(request.activeConfigId)) invalid();
      const keys = ['activeConfigId', 'revision', 'action'];
      const exact = row => supportedFields(row, ['provider', 'model', 'effort']) && targetComplete(row);
      if (request.action === 'draft') {
        keys.push('targets', 'generator', 'language');
        if (!Array.isArray(request.targets) || !request.targets.length || request.targets.length > MAX_DRAFT_TARGETS || !request.targets.every(exact) ||
          request.language !== undefined && !['zh', 'en'].includes(request.language) ||
          new Set(request.targets.map(targetKey)).size !== request.targets.length || request.generator !== undefined && !exact(request.generator)) invalid();
      } else if (['disable', 'remove', 'correct'].includes(request.action)) {
        keys.push('id');
        if (!validText(request.id, 128) || !/^[a-zA-Z0-9_-]+$/.test(request.id)) invalid();
        if (request.action === 'correct') {
          keys.push('outcome');
          if (!outcomes.slice(0, 4).includes(request.outcome)) invalid();
        }
      } else if (!['clear', 'summary'].includes(request.action)) invalid();
      if (!supportedFields(request, keys)) invalid();
      return request;
    }
    // Keep only typed display fields. In particular, a malformed summary is
    // not an empty history, and a duplicate model is not a second proposal.
    function normalizePoolResult(value) {
      const invalid = () => { throw Error('Invalid pool response'); };
      const seen = new Set();
      if (Array.isArray(value?.drafts)) {
        if (!value.drafts.length || value.drafts.length > MAX_DRAFT_TARGETS || value.records || value.suggestions) invalid();
        return { drafts: value.drafts.map(row => {
          if (!validText(row?.provider, 200) || !validText(row.model, 200) || seen.has(modelKey(row)) ||
            !validText(row.generated, 1000) || !validText(row.basis, 500)) invalid();
          seen.add(modelKey(row));
          return { provider: row.provider, model: row.model, generated: row.generated, basis: row.basis };
        }) };
      }
      if (!Array.isArray(value?.records) || value.records.length > 500 || !Array.isArray(value.suggestions) ||
        value.experienceUnavailable !== undefined && typeof value.experienceUnavailable !== 'boolean') invalid();
      const records = value.records.map(row => {
        if (!targetComplete(row) || !validText(row.id, 128) || !/^[a-zA-Z0-9_-]+$/.test(row.id) || seen.has(row.id) ||
          !Number.isSafeInteger(row.time) || row.time < 0 || !Number.isFinite(new Date(row.time).getTime()) ||
          !outcomes.includes(row.outcome) || typeof row.disabled !== 'boolean' || !Array.isArray(row.tags) || row.tags.length > 8 ||
          !row.tags.every(tag => validText(tag, 32)) || row.lesson !== undefined && !validText(row.lesson, 240)) invalid();
        seen.add(row.id);
        const record = { ...targetOf(row), id: row.id, time: row.time, outcome: row.outcome, tags: [...row.tags], disabled: row.disabled, lesson: row.lesson,
          correctedByOwner: row.correctedByOwner === true };
        if (row.projectRef !== undefined) {
          if (typeof row.projectRef !== 'string' || !/^[a-f0-9]{12}$/.test(row.projectRef)) invalid();
          record.projectRef = row.projectRef;
        }
        if (row.usage) {
          record.usage = { partial: row.usage.partial === true };
          for (const field of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
            if (Number.isSafeInteger(row.usage[field]) && row.usage[field] >= 0) record.usage[field] = row.usage[field];
          }
        }
        if (!record.usage?.partial && nonnegative(row.estimatedCost?.amount) && typeof row.estimatedCost.currency === 'string' && /^[A-Z]{3}$/.test(row.estimatedCost.currency)) {
          record.estimatedCost = { amount: row.estimatedCost.amount, currency: row.estimatedCost.currency };
        }
        return record;
      });
      return { records, experienceUnavailable: value.experienceUnavailable === true, suggestions: value.suggestions.map(row => {
        if (!targetComplete(row) || !suggestions.includes(row.kind) || row.count !== undefined && (!Number.isSafeInteger(row.count) || row.count < 0)) invalid();
        return { ...targetOf(row), kind: row.kind, count: row.count };
      }) };
    }
    function confirmedPool(editor, action, write) {
      const s = editor.getSnapshot();
      if (!action?.draft?.pool || s.draft !== action.draft || !editor.matchesView(action.token, write) || s.status !== 'ready' ||
        s.invalidSource || s.dirty || s.saving || s.reloading || s.savedButNotLive || s.connectionReset || s.receiptUnverified || s.conflicted || s.renamePending) return false;
      const host = editor.form.getSnapshot();
      if (host.revision !== s.revision || host.status !== 'ready') return false;
      if (host === editor.host) return true;
      const fresh = inspectHost(host);
      return !fresh.invalid && stable(fresh.source) === stable(editor.checked.source);
    }
    function icon(name, className, filled) {
      return h('svg', { className: cx('dr-i', className), viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true, fill: filled ? 'currentColor' : 'none',
        stroke: filled ? 'none' : 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' },
        ICONS[name].map((d, index) => h('path', { key: index, d })));
    }
    function incompleteReason(state) {
      const { pool } = state.draft;
      if (state.draft.capabilities?.some(row => !validDescription(row.description))) return 'descriptionInvalid';
      if (LIMIT_KEYS.some(key => !limitValid(key, state.draft.limits?.[key]))) return 'incompleteLimits';
      if (!pool) return 'invalidDraft';
      if (state.draft.enabled && !pool.targets.some(isEnabled)) return 'poolNeedsModel';
      if (!validDays(pool.retentionDays ?? 90)) return 'poolDaysInvalid';
      if (pool.targets.some(row => row.pricing && !validPrices(row.pricing))) return 'poolPriceInvalid';
      return 'poolInvalid';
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
      if (state.composing) return { key: 'autosaveComposing' };
      if (state.dirty) return editor.draftComplete() ? { key: state.autosaveQueued ? 'autosavePending' : 'autosaveSuspended' }
        : { key: 'autosaveIncomplete', reason: incompleteReason(state) };
      return { key: state.saved ? 'saved' : 'autosave' };
    }
    function SaveStatus({ editor, state, t, view }) {
      const status = statusInfo(editor, state);
      // Preview text is local until explicit acceptance. Do not show the
      // editor's generic autosave message as a receipt for a draft or record.
      if (view?.poolAction && ['autosave', 'saved'].includes(status.key)) return null;
      const message = t(status.key);
      const showError = state.error && state.error !== message && !state.invalidSource;
      return h('div', {
        className: cx('dr-status', (state.error || state.invalidSource || state.conflicted) && 'is-error', ['saved', 'autosave'].includes(status.key) && 'is-quiet'),
        'data-autosave': true
      }, h('div', { className: 'dr-status-row' },
        h('span', { role: 'status', 'aria-label': t('workspaceStatus'), 'aria-live': 'polite', 'aria-atomic': true, className: 'dr-status-text' },
          message, status.reason ? ' ' + t(status.reason) : null)),
        state.invalidSource ? h('p', { role: 'alert', className: 'dr-hint' }, state.layerMismatch ? t('layerMismatch') : t('invalidSourceTitle') +
          (state.invalidVersion === undefined ? '' : ' (ui.schemaVersion: ' + state.invalidVersion + ')') + ' · ' + t('invalidSource')) : null,
        state.receiptUnverified || state.savedButNotLive || state.error && state.dirty ? h('p', { role: 'status', className: 'dr-hint' }, t('configNotConfirmed')) : null,
        showError ? h('p', { role: 'alert', className: 'dr-hint' }, state.error) : null);
    }
    // View navigation lives outside React state so the same store can drive the
    // settings page in any React version and in the headless tests.
    class RouterView {
      constructor() {
        this.listeners = new Set();
        this.snapshot = { view: 'main', newName: '', renameId: undefined, renameName: '' };
        this.subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
        this.getSnapshot = () => this.snapshot;
      }
      update(patch) { this.snapshot = { ...this.snapshot, ...patch }; for (const listener of this.listeners) listener(); }
      go(view, fields) {
        this.cancelPoolRequest();
        this.update({ view, action: undefined, poolAction: undefined, poolNotice: undefined, poolDetail: undefined, capability: undefined,
          newName: '', renameId: undefined, renameName: '', deletion: undefined, ...fields });
      }
      cancelPoolRequest() {
        this.poolRequest?.controller?.abort();
        this.poolRequest = undefined;
      }
      async requestPool(editor, request, allowRefresh = true) {
        const action = this.snapshot.poolAction, write = request.action !== 'summary';
        if (!action || action.busy || !confirmedPool(editor, action, write)) return;
        const activeConfigId = editor.configSet.activeConfigId;
        this.cancelPoolRequest();
        const flight = this.poolRequest = { controller: typeof AbortController === 'function' ? new AbortController() : undefined };
        const pending = { ...action, result: undefined, error: undefined, confirm: undefined, correction: undefined, busy: true };
        this.update({ poolAction: pending });
        const ownsPage = () => !editor.disposed && this.poolRequest === flight && this.snapshot.poolAction === pending;
        const live = () => ownsPage() && confirmedPool(editor, action, write);
        try {
          const remote = routerRemote(editor.ctx);
          const response = await remote.poolData({ ...request, activeConfigId, revision: editor.baseRevision }, flight.controller?.signal);
          if (!live()) return;
          if (response?.ok !== true) throw response?.error;
          const result = normalizePoolResult(response.value);
          if (request.action === 'draft') {
            const expected = groupModels(request.targets);
            if (!result.drafts || expected.size !== result.drafts.length || result.drafts.some(row => !expected.has(modelKey(row)))) throw Error('Unexpected draft scope');
          } else {
            const scope = new Set(action.draft.pool.targets.map(targetKey));
            if (!result.records || [...result.records, ...result.suggestions].some(row => !scope.has(targetKey(row)))) throw Error('Unexpected summary scope');
          }
          this.update({ poolAction: { ...pending, busy: false, result, selected: result.drafts?.map(modelKey) ?? [], completed: request.action } });
        } catch (error) {
          // Never surface transport/provider error text. A lost mutation receipt
          // calls for refreshing the summary, not resubmitting the mutation.
          const code = error?.details?.code ?? error?.data?.code;
          if (code === 'POOL_STALE' && allowRefresh && live()) {
            const refreshed = await editor.reload({ poolConflict: true });
            // Reload intentionally replaces the old draft and view token. Navigation,
            // disposal or a different request must still invalidate this continuation.
            if (!ownsPage()) return;
            const state = editor.getSnapshot(), anchor = poolKey({ editor, state });
            if (state.invalidSource || editor.configSet.activeConfigId !== activeConfigId) return;
            if (!refreshed || !confirmedPool(editor, anchor, false)) {
              this.go('main', { poolNotice: 'poolRefreshFailed' });
            } else if (request.action === 'draft') {
              this.go('main', { poolNotice: 'poolDraftStale' });
            } else if (write) {
              this.update({ poolAction: { ...anchor, error: 'poolWriteStale' } });
            } else {
              this.update({ poolAction: anchor });
              return this.requestPool(editor, { action: 'summary' }, false);
            }
            return;
          }
          const message = ['POOL_STALE', 'POOL_LAYER_MISMATCH', 'POOL_SETTINGS_UNAVAILABLE', 'POOL_UNAVAILABLE', 'DRAFT_AUTHORIZATION', 'DRAFT_PREPARE', 'DRAFT_BUSY', 'DRAFT_OUTPUT', 'DRAFT_METADATA', 'DRAFT_TIMEOUT', 'DRAFT_GENERATION'].includes(code)
            ? code : request.action === 'draft' ? 'poolDraftFailed' : write ? 'poolRecordUnconfirmed' : 'poolSummaryFailed';
          if (live()) this.update({ poolAction: { ...pending, busy: false,
            error: message } });
        } finally {
          if (this.poolRequest === flight) {
            this.poolRequest = undefined;
            if (!editor.disposed && this.snapshot.poolAction === pending) this.go('main', {
              poolNotice: !editor.checked.invalid && editor.configSet.activeConfigId !== activeConfigId ? 'poolSwitched' : undefined
            });
          }
        }
      }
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
    const onAllowlist = (health, row) => health.allowedRoutes.some(route => route.provider === row.provider && route.model === row.model &&
      (route.effort === undefined || route.effort === row.effort) && (!route.efforts || route.efforts.includes(row.effort)));
    function HealthPanel({ catalog, snapshot, state, t }) {
      const loading = snapshot.status === 'loading';
      const health = snapshot.health;
      const config = state.invalidSource || health?.configuration === 'invalid' ? 'configInvalid'
        : state.status !== 'ready' || state.dirty || state.receiptUnverified || state.saving || state.reloading || state.connectionReset || state.savedButNotLive || state.renamePending || state.conflicted ? 'configPending'
        : health?.enabled !== state.draft.enabled ? 'configMismatch' : 'configValid';
      const auth = health?.authorization === 'allowlist' ? 'authList' : health?.authorization === 'parent-only' ? 'authParent' : 'authUnavailable';
      const { pool } = state.draft;
      const denied = !loading && config === 'configValid' && health?.enabled && health.authorization === 'allowlist' &&
        !pool.targets.some(row => isEnabled(row) && onAllowlist(health, row));
      const issue = !loading && (!health || config === 'configInvalid' || config === 'configMismatch' || auth === 'authUnavailable' || denied);
      return h('section', { className: cx('dr-status', issue && 'is-error'), 'data-router-health': true },
        h('div', { className: 'dr-status-row' },
          h('span', { className: 'dr-status-text', role: 'status' }, loading ? t('healthChecking') : !health ? t('serviceUnknown') : [t('serviceMounted'), t(config)].join(' · ')),
          catalog ? h(Button, { label: t('healthRefresh'), variant: 'sm', disabled: loading, onClick: () => catalog.load() }) : null),
        !loading && health ? h('p', { className: 'dr-hint' }, t(auth)) : null,
        denied ? h('p', { role: 'alert', className: 'dr-hint dr-text-error' }, t('poolDenied')) : null,
        health ? h('p', { className: 'dr-hint' }, t('nativeDefault') + ': ' + (health.nativeDefault ? routeLabel(health.nativeDefault, t) : t('nativeDefaultNone')) + ' · ' + t('poolNativeScope')) : null,
        snapshot.failures.length ? h('p', { className: 'dr-hint' }, t('catalogPartial')) : null,
        snapshot.status === 'error' ? h('p', { className: 'dr-hint' }, t(snapshot.errorCode === 'catalog/timeout' ? 'catalogTimeout' : 'catalogFailed')) : null);
    }
    function TargetHealth({ row, id, snapshot, t }) {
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
        'data-route-check': id }, t(match), ' · ', t(auth));
    }
    function TargetPicker({ editor, catalog, catalogState, ui, view, state, t, staged: row, onStage }) {
      const token = editor.viewToken(), disabled = fieldsDisabled(state);
      const model = catalog?.find(row.provider, row.model);
      const efforts = catalogEfforts(model, t), selected = row.effort !== '' && row.effort !== undefined;
      const unverified = catalogState.status !== 'ready' || catalogState.failures.some(failure => failure.id === row.provider);
      const current = () => !disabled && ui.getSnapshot() === view && editor.matchesView(token) &&
        catalog?.getSnapshot() === catalogState && catalogState.status === 'ready' && editor.draft === state.draft;
      const choose = event => {
        if (!current()) return;
        onStage(catalog.resolve(event.target.value, t));
      };
      const setEffort = event => {
        if (!current()) return;
        onStage(catalog.withEffort(row, event.target.value, t));
      };
      const options = catalogState.groups.map(group => {
        if (catalogState.failures.some(failure => failure.id === group.id)) return null;
        const models = group.models.filter(item => usableModel(group.id, item));
        return !models.length ? null : h('optgroup', { key: group.id, label: group.name + ' (' + group.id + ')' }, models.map(item =>
          h('option', { key: item.id, value: modelKey({ provider: group.id, model: item.id }), title: group.id + ' / ' + item.id }, item.name === item.id ? item.id : item.name + ' — ' + item.id)));
      });
      const note = row.model && state.draft.capabilities?.find(entry => modelKey(entry) === modelKey(row));
      return h('div', { className: 'dr-sec', 'data-model-picker': 'staged' },
        h('div', { className: 'dr-grid-2' },
          h('label', { className: 'dr-field' }, h('span', null, t('chooseModel')),
            h('select', { className: 'dr-input', 'aria-label': t('chooseModel'), disabled: disabled || catalogState.status !== 'ready',
              value: row.model ? modelKey(row) : '', onChange: choose },
              row.model ? null : h('option', { value: '', disabled: true }, t('chooseModelPlaceholder')), options,
              row.model && !model ? h('option', { value: modelKey(row), disabled: true }, row.provider + ' / ' + row.model) : null)),
          h('label', { className: 'dr-field' }, h('span', null, t('effort')),
            h('select', { className: 'dr-input', 'aria-label': t('effort'), disabled: disabled || !model,
              value: selected ? effortKey(row.effort) : '', onChange: setEffort },
              h('option', { value: '', disabled: true }, t('chooseEffort')),
              efforts.map(option => h('option', { key: effortKey(option.id), value: effortKey(option.id) }, option.name + (option.id === null || option.id === option.name ? '' : ' (' + option.id + ')'))),
              selected && !efforts.some(option => option.id === row.effort) ? h('option', { value: effortKey(row.effort), disabled: true },
                (row.effort === null ? t('noEffort') : row.effort) + ' — ' + t(!model ? 'catalogUnverified' : 'unknownEffort')) : null))),
        row.model && !model ? h('p', { role: 'status', className: 'dr-hint' }, t(unverified ? 'catalogUnverified' : 'catalogMissing')) : null,
        model && !selected ? h('p', { role: 'status', className: 'dr-hint' }, t('effortRequired')) : null,
        row.effort === null && efforts.some(option => option.id === null) ? h('p', { className: 'dr-hint' }, t('noReasoning')) : null,
        row.model ? h('div', { className: 'dr-hint' }, h('span', { className: 'dr-row-meta' }, routeLabel(row, t)), ' · ',
          h(TargetHealth, { row, id: 'staged', snapshot: catalogState, t })) : null,
        note?.description ? h('p', { className: 'dr-hint' }, t('description') + ': ', note.description) : null);
    }
    // Keep focused text fields read-only during a save. A missing receipt after it ends still locks all fields.
    const textFieldsDisabled = state => state.status !== 'ready' || !state.writable || state.reloading || state.connectionReset ||
      (state.receiptUnverified && !state.saving) || state.invalidSource || state.conflicted || state.renamePending;
    const fieldsDisabled = state => state.saving || textFieldsDisabled(state);
    const poolKey = ({ editor, state }) => ({ token: editor.viewToken(), draft: state.draft, activeConfigId: editor.configSet.activeConfigId });
    const samePage = ({ editor, ui, view, state }, token) => ui.getSnapshot() === view && editor.draft === state.draft && editor.matchesView(token);
    const modelLabel = row => row.provider + ' / ' + row.model;
    const toggleItem = (list, key) => list.includes(key) ? list.filter(item => item !== key) : [...list, key];
    function Choice({ label, checked, disabled, onChange, children }) {
      return h('label', { className: 'dr-choice' }, h('input', { type: 'checkbox', checked, disabled, 'aria-label': label, onChange }),
        h('span', null, label, children));
    }
    function PoolEntry(props) {
      const { editor, state, ui, t } = props, { configSet } = state;
      const anchor = poolKey(props), full = configSet.configs.length >= 32;
      const open = () => {
        if (full || !state.canManageConfigs || !samePage(props, anchor.token) || !editor.canManageConfigs()) return;
        let name = t('poolName'), n = 2;
        while (!editor.availableConfigName(name)) name = t('poolName') + ' ' + n++;
        const sourceId = editor.checked.source?.ui ? configSet.activeConfigId : '';
        ui.go('pool-create', { poolAction: { ...anchor, sourceId, name, target: blankTarget(), additions: [], toggled: [] } });
      };
      return h('section', { className: 'dr-card dr-pool-entry', 'data-pool-entry': true },
        h('div', { className: 'dr-head-top' }, h('h3', { className: 'dr-sec-title' }, t('poolName')),
          h(Button, { label: t('poolCreate'), variant: 'primary', iconName: 'plus', disabled: full || !state.canManageConfigs, onClick: open })),
        h('p', { className: 'dr-hint' }, t(full ? 'poolPresetLimit' : 'poolCreateHint')));
    }
    // Both creation and regular editing stage a complete catalog identity first.
    // No catalog refresh or stale picker callback can add a different effort.
    function PoolPicker(props) {
      const { t, editor, state, catalog, catalogState, targets, target, onStage, onAdd } = props;
      const token = editor.viewToken();
      const duplicate = targets.some(row => targetKey(row) === targetKey(target));
      const permitted = !duplicate && targets.length < MAX_CAPABILITIES && targetComplete(target) && catalog?.withEffort(target, effortKey(target.effort), t);
      const add = () => {
        if (permitted && samePage(props, token) && catalog.getSnapshot() === catalogState && catalog.withEffort(target, effortKey(target.effort), t)) onAdd(targetOf(target));
      };
      return h('div', { className: 'dr-sec' },
        h(TargetPicker, { ...props, staged: target, onStage: row => { if (row) onStage(row); } }),
        duplicate ? h('p', { className: 'dr-hint dr-text-error', role: 'alert' }, t('poolDuplicate')) : null,
        targets.length >= MAX_CAPABILITIES ? h('p', { className: 'dr-hint' }, t('poolTooMany')) : null,
        h('div', { className: 'dr-sec-actions' }, h(Button, { label: t('poolAdd'), iconName: 'plus', disabled: fieldsDisabled(state) || !permitted, onClick: add })),
        h(CatalogPanel, { catalog, state: catalogState, blocked: fieldsDisabled(state), t }));
    }
    function PoolCreatePage(props) {
      const { editor, state, view, ui, t, catalog, catalogState } = props, { configSet: sets } = state;
      const action = view.poolAction, { token, sourceId, name, additions, toggled } = action;
      const writable = () => state.canManageConfigs && samePage(props, token) && editor.canManageConfigs();
      const update = patch => { if (writable()) ui.update({ poolAction: { ...action, ...patch } }); };
      const sources = editor.checked.source?.ui ? sets.configs : [];
      const chooseSource = event => {
        const id = event.target.value;
        if (id !== sourceId && (id === '' || sources.some(preset => preset.id === id))) update({ sourceId: id, toggled: [] });
      };
      let pool;
      try { pool = configSchema.poolDraft(sets, sourceId === '' ? [] : [sourceId]); } catch { /* Do not confirm an invalid draft. */ }
      const current = state.draft.pool;
      const previous = new Map(current.targets.filter(isEnabled).map(row => [targetKey(row), row]));
      const copied = new Set(pool?.targets.map(targetKey));
      const extras = additions.filter(row => !copied.has(targetKey(row)));
      const changed = new Set(toggled);
      if (pool) pool.targets = [...pool.targets, ...extras].map(row => changed.has(targetKey(row)) ? { ...row, enabled: !isEnabled(row) } : row);
      const invalidAddition = extras.some(row => !catalog?.withEffort(row, effortKey(row.effort), t));
      const targets = pool?.targets ?? [], enabled = new Set(targets.filter(isEnabled).map(targetKey));
      const omitted = [...previous].filter(([key]) => !enabled.has(key));
      const invalidName = !editor.availableConfigName(name, editor.checked.source?.ui ? undefined : sets.activeConfigId), missing = sets.enabled && !enabled.size;
      const previewError = !pool ? 'poolInvalid' : targets.length > MAX_CAPABILITIES ? 'poolCopyOverflow' : null;
      const allowed = !previewError && !invalidName && !missing && !invalidAddition && state.canManageConfigs;
      const create = async () => {
        if (!allowed || !writable() || extras.length && catalog?.getSnapshot() !== catalogState) return;
        if (await editor.createPool(name, pool, token) && ui.getSnapshot() === view) ui.go('main');
      };
      return h('div', { className: 'dr-page dr-pool', 'data-router-view': 'pool-create' },
        h(SubHead, { title: t('poolCreate'), desc: t('poolPreviewHelp'), t, onBack: () => { if (ui.getSnapshot() === view) ui.go('presets'); } }),
        h(SaveStatus, props),
        h('section', { className: 'dr-card' },
          h('label', { className: 'dr-field' }, h('span', null, t('poolNewName')),
            h('input', { className: 'dr-input', 'aria-label': t('poolNewName'), value: name, disabled: !state.canManageConfigs, maxLength: 120,
              'aria-invalid': invalidName, onChange: event => update({ name: event.target.value }) })),
          invalidName ? h('p', { className: 'dr-hint dr-text-error' }, t('invalidConfigName')) : null,
          h('label', { className: 'dr-field' }, h('span', null, t('poolSource')),
            h('select', { className: 'dr-input', 'aria-label': t('poolSource'), value: sourceId,
              'aria-describedby': sources.length ? 'dr-pool-source-help' : undefined, disabled: !state.canManageConfigs || !sources.length, onChange: chooseSource },
              h('option', { value: '' }, t('poolSourceBlank')),
              sources.map(preset => h('option', { key: preset.id, value: preset.id }, preset.name +
                (preset.id === sets.activeConfigId ? ' · ' + t('configActiveBadge') : '') + ' · ' + preset.pool.targets.length + ' ' + t('modelsUnit'))))),
          sources.length ? h('p', { id: 'dr-pool-source-help', className: 'dr-hint' }, t('poolSourceHelp')) : null),
        previewError ? h('p', { className: 'dr-banner dr-text-error', role: 'alert' }, t(previewError)) :
          h('section', { className: 'dr-card', 'data-pool-preview': true },
            h('h3', { className: 'dr-sec-title' }, t('poolPreview'), ' · ', enabled.size + '/' + targets.length + ' ' + t('poolEnabled')),
            h('p', { className: 'dr-hint' }, [t('preference_' + pool.preference), t(pool.experience ? 'poolExperienceOn' : 'poolExperienceOff'),
              t('poolDays') + ': ' + pool.retentionDays, pool.instruction].filter(Boolean).join(' · ')),
            targets.length ? h('p', { className: 'dr-hint dr-review' }, t('poolReviewScope')) : null,
            targets.map(row => {
              const key = targetKey(row), extra = !copied.has(key);
              return h('div', { key, className: 'dr-pool-row', 'data-pool-preview-target': key },
                h('div', { className: 'dr-sec-head' },
                  h(Choice, { label: routeLabel(row, t), checked: isEnabled(row), disabled: !state.canManageConfigs,
                    onChange: () => update({ toggled: toggleItem(toggled, key) }) }),
                  h('span', { className: cx('dr-tag', isEnabled(row) && !previous.has(key) && 'dr-tag-strong') },
                    t(!isEnabled(row) ? 'poolExcluded' : previous.has(key) ? 'poolRetained' : 'poolNewTarget'))),
                h(TargetHealth, { row, id: key, snapshot: catalogState, t }),
                extra ? h('div', null, h(Button, { label: t('poolRemove'), ariaLabel: t('poolRemove') + ' · ' + routeLabel(row, t), variant: 'sm', disabled: !state.canManageConfigs,
                  onClick: () => update({ additions: additions.filter(item => targetKey(item) !== key), toggled: toggled.filter(id => id !== key) }) })) : null);
            }),
            omitted.length ? h('p', { className: 'dr-hint' }, t('poolOmitted') + ': ' + omitted.map(([, row]) => routeLabel(row, t)).join(' · ')) : null,
            !targets.length ? h('p', { className: 'dr-hint' }, t('poolEmpty')) : null,
            h(PoolPicker, { ...props, target: action.target, targets, onStage: target => update({ target }),
              onAdd: target => update({ additions: [...additions, target], target: blankTarget() }) })),
        h('div', { className: 'dr-sec' },
          h('p', { className: 'dr-hint' }, t(sets.enabled ? 'poolAfterOn' : 'poolAfterOff')),
          invalidAddition ? h('p', { className: 'dr-hint dr-text-error' }, t('poolCatalogChanged')) : null,
          missing ? h('p', { className: 'dr-hint dr-text-error' }, t('poolNeedsModel')) : null,
          h('div', { className: 'dr-sec-actions' }, h(Button, { label: t('poolConfirmCreate'), variant: 'primary', disabled: !allowed, onClick: create }))));
    }
    const poolPreferences = ['balanced', 'quality', 'economy', 'custom'];
    const poolBilling = ['unknown', 'api', 'subscription', 'free', 'local'];
    const poolCosts = ['unknown', 'low', 'medium', 'high'];
    function PoolSelect({ label, options, prefix, value, disabled, onChange, t, describedBy }) {
      return h('label', { className: 'dr-field' }, h('span', null, t(label)),
        h('select', { className: 'dr-input', 'aria-label': t(label), 'aria-describedby': describedBy, value, disabled,
          onChange: event => { if (!disabled && options.includes(event.target.value)) onChange(event.target.value); } },
        options.map(option => h('option', { key: option, value: option }, t(prefix + option)))));
    }
    function PoolInput({ editor, state, t, ui, view, label, value, onChange, invalid, ...input }) {
      const token = editor.viewToken();
      const composing = value => { if (ui.getSnapshot() === view && editor.matchesView(token)) editor.setComposing(value); };
      return h('label', { className: 'dr-field' }, h('span', null, t(label)),
        h('input', { className: 'dr-input', 'aria-label': t(label), disabled: textFieldsDisabled(state), readOnly: state.saving,
          'aria-invalid': !!invalid, value: value ?? '', ...input, onChange: event => onChange(event.target.value),
          onCompositionStart: () => composing(true), onCompositionEnd: () => composing(false) }));
    }
    function PoolCosts({ editor, state, t, ui, view, row, change }) {
      const disabled = fieldsDisabled(state), prices = row.pricing, shared = { editor, state, t, ui, view };
      const update = (field, value) => change(item => { item[field] = value; });
      return h('div', { className: 'dr-sec', 'data-pool-costs': targetKey(row) },
        h('div', { className: 'dr-grid-2' },
          h(PoolSelect, { label: 'poolBilling', options: poolBilling, prefix: 'billing_', value: row.billing ?? 'unknown', disabled, t, onChange: value => update('billing', value) }),
          h(PoolSelect, { label: 'poolCost', options: poolCosts, prefix: 'cost_', value: row.cost ?? 'unknown', disabled, t, onChange: value => update('cost', value) })),
        h(PoolInput, { ...shared, label: 'poolNote', maxLength: 500, value: row.note, invalid: row.note && !validText(row.note, 500), onChange: value => update('note', value) }),
        h('div', { className: 'dr-sec-head' }, h('h4', { className: 'dr-sec-title' }, t('poolPrices')),
          h(Button, { label: t(prices ? 'poolClearPrice' : 'poolAddPrice'), variant: 'sm', disabled,
            onClick: () => change(item => { if (prices) delete item.pricing; else item.pricing = { currency: '', input: '', output: '' }; }) })),
        h('p', { className: 'dr-hint' }, t('poolPriceHelp')),
        prices ? h('div', { className: 'dr-grid-2' },
          h(PoolInput, { ...shared, label: 'poolCurrency', maxLength: 3, value: prices.currency, invalid: !/^[A-Z]{3}$/.test(prices.currency),
            onChange: value => change(item => { item.pricing.currency = value.toUpperCase(); }) }),
          ['input', 'output', 'cacheRead', 'cacheWrite'].map(key => h(PoolInput, { ...shared, key, label: 'price_' + key, min: 0, type: 'number', step: 'any',
            inputMode: 'decimal', value: prices[key], invalid: prices[key] !== undefined && !nonnegative(prices[key]), onChange: value => change(item => {
              if (key.startsWith('cache') && value === '') delete item.pricing[key];
              else item.pricing[key] = value === '' ? '' : Number(value);
            }) }))) : null,
        prices && !validPrices(prices) ? h('p', { className: 'dr-hint dr-text-error' }, t('poolPriceInvalid')) : null);
    }
    function PoolEffort(props) {
      const { editor, state, ui, t, view, row, catalogState, enabledCount } = props;
      const token = editor.viewToken(), key = targetKey(row), label = routeLabel(row, t), disabled = fieldsDisabled(state);
      const current = () => !disabled && samePage(props, token);
      const last = state.draft.enabled && isEnabled(row) && enabledCount === 1;
      const change = update => {
        if (current()) editor.edit(next => update(next.pool.targets.find(item => targetKey(item) === key)));
      };
      const confirm = view.action?.token === token && view.action.draft === state.draft && view.action.remove === key;
      const expanded = view.poolDetail?.target === key && view.poolDetail.preset === state.configSet.activeConfigId && view.poolDetail.generation === editor.generation;
      const invalid = row.pricing && !validPrices(row.pricing) || row.note && !validText(row.note, 500);
      const remove = () => {
        if (last || !current() || !confirm) return;
        if (editor.edit(next => { next.pool.targets = next.pool.targets.filter(item => targetKey(item) !== key); })) ui.update({ action: undefined, poolDetail: undefined });
      };
      return h('div', { className: 'dr-pool-row', 'data-pool-target': key },
        h('div', { className: 'dr-head-top' },
          h('span', { className: 'dr-switch-row' }, h(Switch, { checked: isEnabled(row), label: t('poolEnableTarget') + ' · ' + label, disabled: disabled || last,
            onClick: () => { if (!last) change(item => { item.enabled = !isEnabled(item); }); } }),
          h('strong', null, row.effort ?? t('noEffortLabel')), h('span', { className: 'dr-tag' }, t(isEnabled(row) ? 'poolEnabled' : 'poolExcluded'))),
          h('div', { className: 'dr-sec-actions' },
            h('button', { type: 'button', className: cx('dr-link', invalid && 'dr-text-error'), 'aria-expanded': expanded, 'aria-label': t('poolCostEdit') + ' · ' + label,
              onClick: () => { if (ui.getSnapshot() === view && editor.matchesView(token, false)) ui.update({ action: undefined,
                poolDetail: expanded ? undefined : { target: key, preset: state.configSet.activeConfigId, generation: editor.generation } }); } },
            t('poolCostEdit'), icon('chevron')),
            h(Button, { label: t('poolRemove'), ariaLabel: t('poolRemove') + ' · ' + label, variant: 'danger', disabled: !!(last || disabled || state.autosaveQueued || confirm),
              onClick: () => { if (!last && current() && !state.autosaveQueued && !confirm) ui.update({ action: { ...poolKey(props), remove: key } }); } }))),
        h('p', { className: 'dr-hint' }, [t('billing_' + (row.billing ?? 'unknown')), t('cost_' + (row.cost ?? 'unknown')),
          row.pricing && validPrices(row.pricing) ? row.pricing.currency + ' · ' + t('price_input') + ' ' + row.pricing.input + ' / ' + t('price_output') + ' ' + row.pricing.output : '',
          row.note].filter(Boolean).join(' · ')),
        h(TargetHealth, { row, id: key, snapshot: catalogState, t }),
        last ? h('p', { className: 'dr-hint' }, t('poolLast')) : null,
        confirm ? h('div', { className: 'dr-confirm' }, h('span', { className: 'dr-confirm-text' }, t('poolRemoveWarn')),
          h(Button, { label: t('confirmDeleteConfig'), variant: 'danger', disabled, onClick: remove }),
          h(Button, { label: t('cancelDeleteConfig'), variant: 'sm', onClick: () => { if (current()) ui.update({ action: undefined }); } })) : null,
        expanded ? h(PoolCosts, { editor, state, t, ui, view, row, change }) : null);
    }
    function PoolHome(props) {
      const { state, editor, catalog, ui, view, t } = props, { pool } = state.draft, { targets } = pool;
      const groups = groupModels(targets), enabledCount = targets.filter(isEnabled).length;
      const notes = new Map(state.draft.capabilities.map(row => [modelKey(row), row]));
      const anchor = poolKey(props), disabled = fieldsDisabled(state);
      const writable = () => !disabled && samePage(props, anchor.token);
      const patch = (key, value) => { if (writable()) editor.edit(next => { next.pool[key] = value; }); };
      const days = pool.retentionDays ?? 90;
      const staged = view.action?.token === anchor.token && view.action.draft === state.draft ? view.action.target : undefined;
      const records = () => {
        if (ui.getSnapshot() !== view || !confirmedPool(editor, anchor, false)) return;
        ui.go('pool-history', { poolAction: anchor });
        return ui.requestPool(editor, { action: 'summary' });
      };
      const capabilities = key => {
        if (ui.getSnapshot() === view && editor.matchesView(anchor.token, false)) ui.go('capabilities', { capability: key });
      };
      const invalidNote = state.draft.capabilities.find(row => !validDescription(row.description));
      return h('div', { className: 'dr-page dr-pool', 'data-pool-home': true },
        h('section', { className: 'dr-card' },
          h('div', { className: 'dr-head-top' }, h('h3', { className: 'dr-sec-title' }, t('poolName')),
            h('span', { className: 'dr-tag dr-tag-strong' }, groups.size + ' ' + t('models') + ' · ' + enabledCount + '/' + targets.length + ' ' + t('poolEnabled'))),
          h('p', { className: 'dr-hint' }, t('poolHomeHelp')),
          h(PoolSelect, { label: 'poolPreference', options: poolPreferences, prefix: 'preference_', value: pool.preference, disabled, t, onChange: value => patch('preference', value) }),
          h(PoolInput, { editor, state, t, ui, view, label: 'poolInstruction', value: pool.instruction, maxLength: 500, placeholder: t('poolInstructionHint'),
            invalid: pool.instruction && !validText(pool.instruction, 500), onChange: value => patch('instruction', value) }),
          h('div', { className: 'dr-pool-row' },
            h('div', { className: 'dr-head-top' },
              h('span', { className: 'dr-switch-row' }, t('poolExperience'), h(Switch, { checked: pool.experience, label: t('poolExperience'), disabled,
                onClick: () => patch('experience', !pool.experience) })),
              h(Button, { label: t('poolHistory'), variant: 'sm', disabled: !confirmedPool(editor, anchor, false), onClick: records })),
            h('p', { className: 'dr-hint' }, t('poolExperienceHelp')),
            h(PoolInput, { editor, state, t, ui, view, label: 'poolDays', type: 'number', inputMode: 'numeric', min: 1, max: 365, step: 1, invalid: !validDays(days), value: days,
              onChange: value => patch('retentionDays', value === '' ? '' : Number(value)) }))),
        h('section', { className: 'dr-card' },
          h('div', { className: 'dr-head-top' }, h('h3', { className: 'dr-sec-title' }, t('poolModels')),
            h('div', { className: 'dr-sec-actions' }, h('button', { type: 'button', className: 'dr-link', onClick: () => capabilities(invalidNote && modelKey(invalidNote)) }, t('capabilities'), icon('chevron')),
              h(Button, { label: t('poolDraft'), variant: 'sm', disabled: !enabledCount || !state.canManageConfigs, onClick: () => openDrafts(props) }))),
          invalidNote ? h('p', { role: 'alert', className: 'dr-hint dr-text-error' }, modelLabel(invalidNote) + ' · ' + t('descriptionInvalid')) : null,
          !enabledCount ? h('p', { className: 'dr-hint' }, t('poolNeedsModel')) : null,
          h(PoolPicker, { ...props, target: staged ?? blankTarget(), targets, onStage: target => {
            if (writable()) ui.update({ action: { ...anchor, target } });
          }, onAdd: target => {
            if (writable() && editor.edit(next => next.pool.targets.push(target))) ui.update({ action: undefined });
          } })),
        [...groups].map(([key, rows]) => {
          const model = catalog?.find(rows[0].provider, rows[0].model), note = notes.get(key);
          const details = [model?.contextWindow && t('poolContext') + ' ' + model.contextWindow,
            model?.inputModalities?.map(item => t(item === 'text' ? 'poolText' : 'poolImage')).join(' / ')].filter(Boolean);
          return h('section', { key, className: 'dr-card', 'data-pool-model': key },
            h('div', { className: 'dr-head-top' }, h('h3', { className: 'dr-sec-title' }, modelLabel(rows[0])),
              h('button', { type: 'button', className: 'dr-link', 'aria-label': t('description') + ' · ' + modelLabel(rows[0]),
                onClick: () => capabilities(key) }, t('description'), icon('chevron'))),
            details.length ? h('p', { className: 'dr-hint' }, details.join(' · ')) : null,
            note?.description ? h('p', { className: 'dr-hint' }, note.description) : null,
            note?.generated ? h('p', { className: 'dr-hint' }, t('poolGenerated') + ': ' + note.generated) : null,
            rows.map(row => h(PoolEffort, { ...props, key: targetKey(row), row, enabledCount })));
        }));
    }
    function openDrafts(props, key) {
      const { editor, ui, state, view } = props, anchor = poolKey(props);
      if (ui.getSnapshot() !== view || !confirmedPool(editor, anchor, true)) return;
      const groups = groupModels(state.draft.pool.targets.filter(isEnabled));
      if (!groups.size || key && !groups.has(key)) return;
      const existing = new Set(state.draft.capabilities.filter(row => row.generated).map(modelKey));
      // Selecting AI is never sticky. The user must pick an exact, enabled
      // generator and issue a separate request every time they open this page.
      const selected = key ? [key] : [...groups.keys()].filter(id => !existing.has(id));
      ui.go('pool-drafts', { poolAction: { ...anchor, fromModel: key, selected, generator: '', mode: 'offline' } });
    }
    function PoolFeedback({ action, t }) {
      if (action.busy) return h('div', { role: 'status', className: 'dr-sec' }, t('poolLoading'), h('progress', { 'aria-label': t('poolLoading') }));
      return action.error ? h('p', { role: 'alert', className: 'dr-banner dr-text-error' }, t(action.error)) : null;
    }
    function DraftsPage(props) {
      const { editor, state, ui, view, t, catalog, catalogState } = props, action = view.poolAction;
      const { selected, mode, generator, busy, result } = action, { pool, capabilities } = state.draft;
      const targets = pool.targets.filter(isEnabled), models = groupModels(targets);
      const library = new Map(capabilities.map(row => [modelKey(row), row]));
      const keys = new Set(selected), ai = mode === 'ai';
      const generators = ai && catalogState.health?.authorization === 'allowlist' ? targets.filter(row =>
        onAllowlist(catalogState.health, row) && catalog?.withEffort(row, effortKey(row.effort), t)) : [];
      const chosen = generators.find(row => targetKey(row) === generator);
      const scope = targets.filter(row => keys.has(modelKey(row)));
      const overLimit = scope.length > MAX_DRAFT_TARGETS;
      const ready = !busy && confirmedPool(editor, action, true);
      const current = () => ready && ui.getSnapshot() === view && confirmedPool(editor, action, true);
      const update = patch => { if (current()) ui.update({ poolAction: { ...action, ...patch, error: undefined } }); };
      const canGenerate = ready && !result && !!scope.length && !overLimit && (!ai || !!chosen);
      const generate = () => {
        if (!canGenerate || !current() || ai && catalog.getSnapshot() !== catalogState) return;
        return ui.requestPool(editor, { action: 'draft', language: t('draftLanguage'), targets: scope.map(targetOf), ...(ai ? { generator: targetOf(chosen) } : {}) });
      };
      const selectedRows = result?.drafts.filter(row => keys.has(modelKey(row))) ?? [];
      const overflow = capabilities.length + selectedRows.filter(row => !library.has(modelKey(row))).length > MAX_CAPABILITIES;
      const canAdopt = ready && !overflow && !!selectedRows.length && selectedRows.every(row => validText(row.generated, 1000));
      const adopt = () => {
        if (!canAdopt || !current()) return;
        editor.edit(next => {
          const notes = new Map(next.capabilities.map(row => [modelKey(row), row]));
          for (const row of selectedRows) {
            const saved = notes.get(modelKey(row));
            if (saved) { saved.generated = row.generated; saved.basis = row.basis; }
            else next.capabilities.push({ ...row, description: '' });
          }
        });
        ui.go('capabilities', { capability: modelKey(selectedRows[0]) });
      };
      const select = key => update({ selected: toggleItem(selected, key) });
      const reset = () => update({ result: undefined, generator: '', mode: 'offline' });
      const back = () => {
        if (ui.getSnapshot() !== view) return;
        if (action.fromModel) ui.go('capabilities', { capability: action.fromModel }); else ui.go('main');
      };
      return h('div', { className: 'dr-page dr-pool', 'data-router-view': 'pool-drafts' },
        h(SubHead, { title: t(result ? 'poolReview' : 'poolDraft'), desc: t('poolDraftHelp'), t, onBack: back }),
        h(SaveStatus, props),
        !result ? h('section', { className: 'dr-card' },
          h('div', { className: 'dr-head-top' }, h('h3', { className: 'dr-sec-title' }, t('poolDraftScope')),
            h(Button, { label: t(selected.length === models.size ? 'poolDeselect' : 'poolSelectAll'), variant: 'sm', disabled: !ready,
              onClick: () => update({ selected: selected.length === models.size ? [] : [...models.keys()] }) })),
          [...models].map(([key, rows]) => h(Choice, { key, label: modelLabel(rows[0]), checked: keys.has(key), disabled: !ready, onChange: () => select(key) },
            ' · ' + rows.map(row => row.effort ?? t('noEffortLabel')).join(' / '), library.get(key)?.generated ? ' · ' + t('poolGenerated') : '')),
          overLimit ? h('p', { className: 'dr-hint dr-text-error' }, t('poolDraftLimit')) : null,
          h(PoolSelect, { label: 'poolMethod', options: ['offline', 'ai'], prefix: 'method_', value: mode, disabled: !ready, t,
            onChange: value => update({ mode: value, generator: '' }) }),
          ai ? h('div', { className: 'dr-sec' },
            h('p', { className: 'dr-hint dr-review' }, t('poolAIHint')),
            !generators.length ? h('p', { className: 'dr-hint' }, t('poolNoGenerator')) : null,
            h('label', { className: 'dr-field' }, h('span', null, t('poolGenerator')),
              h('select', { className: 'dr-input', 'aria-label': t('poolGenerator'), disabled: !ready || !generators.length, value: chosen ? generator : '',
                onChange: event => { if (catalog?.getSnapshot() === catalogState && generators.some(row => targetKey(row) === event.target.value)) update({ generator: event.target.value }); } },
              h('option', { value: '', disabled: true }, t('chooseModelPlaceholder')),
              generators.map(row => h('option', { key: targetKey(row), value: targetKey(row) }, routeLabel(row, t))))),
            h(CatalogPanel, { catalog, state: catalogState, blocked: !ready, t })) : h('p', { className: 'dr-hint' }, t('poolOfflineHint')),
          h('div', null, h(Button, { label: t(ai ? 'poolGenerateAI' : 'poolGenerate'), variant: 'primary', disabled: !canGenerate, onClick: generate }))) : null,
        h(PoolFeedback, { action, t }),
        result ? h('div', { className: 'dr-page' },
          h('p', { className: 'dr-banner' }, t('poolAdoptHelp')),
          result.drafts.map((row, index) => {
            const key = modelKey(row), old = library.get(key), invalid = !validText(row.generated, 1000);
            return h('section', { key, className: 'dr-card', 'data-pool-draft': key },
              h(Choice, { label: modelLabel(row), checked: keys.has(key), disabled: !ready, onChange: () => select(key) }),
              h('p', { className: 'dr-hint' }, t('description') + ': ' + (old?.description || t('emptyNote'))),
              old?.generated ? h('p', { className: 'dr-hint' }, t('poolGenerated') + ': ' + old.generated) : null,
              h('p', { className: 'dr-hint' }, t('poolBasis') + ': ' + row.basis),
              h('label', { className: 'dr-field' }, h('span', null, t('poolPreviewNote')),
                h('textarea', { className: 'dr-input dr-textarea', rows: 4, 'aria-label': t('poolPreviewNote') + ' · ' + modelLabel(row), maxLength: 1000,
                  'aria-invalid': invalid, disabled: !ready, value: row.generated, onChange: event => {
                    const drafts = result.drafts.slice(); drafts[index] = { ...row, generated: event.target.value }; update({ result: { drafts } });
                  } })),
              invalid ? h('p', { className: 'dr-hint dr-text-error' }, t('poolDraftInvalid')) : null);
          }),
          overflow ? h('p', { className: 'dr-hint dr-text-error' }, t('capabilityLimit')) : null,
          h('div', { className: 'dr-sec-actions' }, h(Button, { label: t('poolAdopt'), variant: 'primary', disabled: !canAdopt, onClick: adopt }),
            h(Button, { label: t('poolDiscard'), disabled: !ready, onClick: reset }))) : null);
    }
    function PoolHistory(props) {
      const { editor, state, ui, view, t } = props, action = view.poolAction;
      const { result, confirm, busy } = action;
      const writable = !busy && !result?.experienceUnavailable && confirmedPool(editor, action, true);
      const current = write => !busy && ui.getSnapshot() === view && confirmedPool(editor, action, write);
      const invoke = request => { if (current(request.action !== 'summary')) return ui.requestPool(editor, request); };
      const recordInfo = row => [row.projectRef && t('poolProject') + ': ' + row.projectRef, new Date(row.time).toLocaleString()].filter(Boolean).join(' · ');
      const correction = row => {
        if (row.disabled || !outcomes.slice(0, 4).includes(row.outcome)) return null;
        const outcome = action.correction?.id === row.id ? action.correction.outcome : row.outcome;
        const enabled = !confirm && writable;
        return h('div', { className: 'dr-sec-actions' },
          h(PoolSelect, { label: 'poolCorrect', t, options: outcomes.slice(0, 4), prefix: 'outcome_', disabled: !enabled, value: outcome,
            onChange: outcome => { if (enabled && current(true)) ui.update({ poolAction: { ...action, correction: { id: row.id, outcome } } }); } }),
          h(Button, { label: t('poolSaveCorrection'), variant: 'sm', disabled: !enabled || outcome === row.outcome,
            onClick: () => { if (enabled && outcome !== row.outcome) return invoke({ action: 'correct', id: row.id, outcome }); } }));
      };
      const control = (kind, row) => {
        const label = t('record_' + kind), request = row ? { action: kind, id: row.id } : { action: kind };
        const identity = stable(request);
        if (confirm === identity) return h('div', { className: 'dr-confirm' },
          h('span', { className: 'dr-confirm-text' }, t('recordWarn_' + kind)),
          h(Button, { label: t('recordConfirm_' + kind), variant: 'danger', disabled: !writable, onClick: () => { if (writable) return invoke(request); } }),
          h(Button, { label: t('cancelDeleteConfig'), variant: 'sm', onClick: () => { if (current(false)) ui.update({ poolAction: { ...action, confirm: undefined } }); } }));
        return h(Button, { label, ariaLabel: row ? label + ' · ' + routeLabel(row, t) + ' · ' + recordInfo(row) : label,
          variant: kind === 'disable' ? 'sm' : 'danger', disabled: !!confirm || !writable, onClick: () => {
            if (!confirm && writable && current(true)) ui.update({ poolAction: { ...action, confirm: identity } });
          } });
      };
      return h('div', { className: 'dr-page dr-pool', 'data-router-view': 'pool-history' },
        h(SubHead, { title: t('poolHistory'), desc: t('poolHistoryHelp'), t, onBack: () => { if (ui.getSnapshot() === view) ui.go('main'); } }),
        h(SaveStatus, props),
        h('div', { className: 'dr-head-top' },
          h('span', { className: 'dr-tag' }, t(state.draft.pool.experience ? 'poolExperienceOn' : 'poolExperienceOff')),
          h(Button, { label: t('poolHistoryRefresh'), variant: 'sm', disabled: !!busy, onClick: () => invoke({ action: 'summary' }) })),
        h(PoolFeedback, { action, t }),
        result ? h('section', { className: 'dr-card', 'data-pool-suggestions': true },
          h('h3', { className: 'dr-sec-title' }, t('poolSuggestions')),
          h('p', { className: 'dr-hint' }, t('poolSuggestionsHelp')),
          result.suggestions.length ? result.suggestions.map((item, index) => h('div', { className: 'dr-pool-row', key: index },
            h('strong', null, routeLabel(item, t)), h('p', { className: 'dr-hint' }, t('suggest_' + item.kind),
              item.count === undefined ? '' : ' · ' + t('poolSamples') + ': ' + item.count))) : h('p', { className: 'dr-hint' }, t('poolNoSuggestions'))) : null,
        !result ? null : result.experienceUnavailable ? h('p', { className: 'dr-banner', role: 'alert' }, t('poolSummaryFailed')) :
          h('section', { className: 'dr-sec' },
            h('div', { className: 'dr-head-top' }, h('h3', { className: 'dr-sec-title' }, t('poolRecords') + ' · ' + result.records.length), result.records.length ? control('clear') : null),
            action.completed !== 'summary' ? h('p', { className: 'dr-hint', role: 'status' }, t('poolRecordsUpdated')) : null,
            !result.records.length ? h('p', { className: 'dr-hint' }, t('poolNoRecords')) : null,
            result.records.map(row => {
              const usage = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'].filter(field => row.usage?.[field] !== undefined);
              return h('div', { className: 'dr-card', key: row.id, 'data-pool-record': row.id },
                h('div', { className: 'dr-head-top' }, h('strong', null, routeLabel(row, t)), h('span', { className: 'dr-tag' }, t('outcome_' + row.outcome))),
                h('p', { className: 'dr-hint' }, [recordInfo(row), ...row.tags].join(' · ')),
                row.lesson ? h('p', { className: 'dr-note' }, row.lesson) : null,
                h('p', { className: 'dr-hint' }, [row.usage?.partial && t('poolUsagePartial'), ...usage.map(field => t(field) + ': ' + row.usage[field]),
                  row.estimatedCost ? t('poolEstimate') + ': ' + row.estimatedCost.amount + ' ' + row.estimatedCost.currency : t('poolNoEstimate')].filter(Boolean).join(' · ')),
                row.correctedByOwner ? h('p', { className: 'dr-hint' }, t('poolCorrected')) : null,
                row.disabled ? h('div', null, h('span', { className: 'dr-tag' }, t('poolRecordDisabled'))) : null,
                h('details', { onToggle: event => {
                  if (event.currentTarget.open || !current(false)) return;
                  const confirming = ['remove', 'disable'].some(kind => confirm === stable({ action: kind, id: row.id }));
                  if (confirming || action.correction?.id === row.id) ui.update({ poolAction: { ...action,
                    ...(confirming ? { confirm: undefined } : {}), ...(action.correction?.id === row.id ? { correction: undefined } : {}) } });
                } }, h('summary', { 'aria-label': [t('poolRecordManage'), routeLabel(row, t), recordInfo(row)].join(' · ') }, t('poolRecordManage')),
                  h('div', { className: 'dr-sec' }, correction(row),
                    h('div', { className: 'dr-sec-actions' }, row.disabled ? null : control('disable', row), control('remove', row)))));
            })));
    }
    function MainPage(props) {
      const { editor, catalog, catalogState, ui, t, state, view, poolNotice } = props;
      const viewToken = editor.viewToken(), disabled = fieldsDisabled(state), configSet = state.configSet;
      const current = () => !disabled && ui.getSnapshot() === view && editor.matchesView(viewToken);
      const switchTo = id => {
        if (!current()) return;
        Promise.resolve(editor.switchConfig(id)).then(done => { if (done && ui.getSnapshot() === view) ui.go('main'); });
      };
      const pool = state.draft.pool;
      const toggleDisabled = disabled || !state.draft.enabled && !pool.targets.some(isEnabled);
      const toggle = () => { if (!toggleDisabled && current() && editor.draft === state.draft) editor.edit(next => { next.enabled = !next.enabled; }); };
      return h('div', { className: 'dr-page', 'data-router-view': 'main' },
        h('header', { className: 'dr-head' },
          h('div', { className: 'dr-head-top' },
            h('h2', { className: 'dr-title' }, t('title')),
            h('span', { className: 'dr-switch-row' }, t('enabled'), h(Switch, { checked: !!state.draft.enabled, label: t('enabled'), disabled: toggleDisabled, onClick: toggle }))),
          h('p', { className: 'dr-desc' }, t('workspaceIntro'))),
        h(SaveStatus, { editor, state, t }),
        poolNotice ? h('p', { role: 'alert', className: 'dr-banner' }, t(poolNotice)) : null,
        h(HealthPanel, { catalog, snapshot: catalogState, state, t }),
        state.status === 'ready' && !state.invalidSource && !state.dirty && !state.receiptUnverified && !state.connectionReset && !state.draft.enabled && catalogState.health?.enabled === false ? h('p', { className: 'dr-banner' }, t('routingOff')) : null,
        state.invalidSource ? null : h('section', { className: 'dr-sec' },
          h(PoolSelect, { label: 'tendency', options: configSchema.DELEGATION_TENDENCIES, prefix: 'tendency_',
            value: state.draft.delegationTendency, disabled, t, describedBy: 'dr-tendency-help dr-tendency-scope',
            onChange: value => { if (current() && editor.draft === state.draft) editor.edit(next => { next.delegationTendency = value; }); } }),
          h('p', { id: 'dr-tendency-help', className: 'dr-hint', 'aria-live': 'polite' }, t('tendencyHelp_' + state.draft.delegationTendency)),
          h('p', { id: 'dr-tendency-scope', className: 'dr-hint' }, t('tendencyScope'))),
        state.invalidSource ? null : h('section', { className: 'dr-sec' },
          h('div', { className: 'dr-preset-select' },
            h('h3', { className: 'dr-sec-title' }, t('activeConfig')),
            h('div', { className: 'dr-chips' }, configSet.configs.map(row => h('button', { key: row.id, type: 'button', className: cx('dr-chip', row.id === configSet.activeConfigId && 'on'), 'aria-pressed': row.id === configSet.activeConfigId,
              disabled: row.id !== configSet.activeConfigId && !state.canManageConfigs,
              onClick: () => { if (row.id !== configSet.activeConfigId) switchTo(row.id); } }, row.name))),
            h('button', { type: 'button', className: 'dr-link', onClick: () => ui.go('presets') }, t('managePresetOps'))),
          h('p', { className: 'dr-hint' }, t('configSwitchHelp'))),
        !state.invalidSource ? h(PoolHome, props) : null,
        h('footer', { className: 'dr-footer' },
          state.invalidSource ? null : h('div', null, h('button', { type: 'button', className: 'dr-link', onClick: () => ui.go('advanced') }, t('advancedLink'), icon('chevron'))),
          h('p', { className: 'dr-hint' }, t('routingScope')),
          state.invalidSource ? null : h('p', { className: 'dr-hint' }, t('sessionToolHint')),
          h('p', { className: 'dr-hint' }, t('authority')),
          h('p', { className: 'dr-hint' }, t('executionEvidence'))));
    }
    function CapabilitiesPage(props) {
      const { editor, catalog, catalogState, ui, state, view, t } = props;
      const token = editor.viewToken(), draft = state.draft, library = draft.capabilities ?? [];
      const models = new Map(), usage = new Map();
      const add = row => {
        const key = modelKey(row);
        if (!models.has(key)) models.set(key, { provider: row.provider, model: row.model });
        return key;
      };
      for (const target of draft.pool.targets) add(target);
      for (const preset of state.configSet.configs) for (const target of preset.pool.targets) {
        const key = add(target);
        if (!usage.has(key)) usage.set(key, new Set());
        usage.get(key).add(preset.name);
      }
      for (const row of library) add(row);
      for (const group of catalogState.groups) for (const model of group.models) {
        if (catalog?.find(group.id, model.id)) add({ provider: group.id, model: model.id });
      }
      const label = row => row.provider + ' / ' + row.model;
      const key = models.has(view.capability) ? view.capability : models.keys().next().value;
      const target = models.get(key), existing = library.find(row => modelKey(row) === key);
      const atLimit = !existing && library.length >= MAX_CAPABILITIES;
      const description = existing?.description ?? '', invalid = !validDescription(description);
      const invalidNotes = library.filter(row => !validDescription(row.description));
      const current = () => ui.getSnapshot() === view && editor.matchesView(token, false);
      const writable = () => !atLimit && current() && !fieldsDisabled(state) && editor.matchesView(token);
      const select = next => { if (current() && !editor.composing && models.has(next)) ui.update({ capability: next }); };
      const patch = event => {
        if (!writable() || !target) return;
        const text = event.target.value;
        editor.edit(next => {
          const rows = next.capabilities ??= [];
          const index = rows.findIndex(row => modelKey(row) === key);
          if (index < 0) {
            if (text && rows.length < MAX_CAPABILITIES) rows.push({ ...target, description: text });
          } else if (text === '' && !rows[index].generated && !editor.configSet.capabilities?.some(row => modelKey(row) === key)) {
            // Undo a draft-only note without deleting a saved row.
            rows.splice(index, 1);
          } else rows[index].description = text;
        });
      };
      return h('div', { className: 'dr-page', 'data-router-view': 'capabilities' },
        h(SubHead, { title: t('capabilities'), desc: t('capabilitiesIntro'), t, onBack: () => ui.go('main') }),
        h(SaveStatus, { editor, state, t }),
        draft.pool.targets.some(row => isEnabled(row) && modelKey(row) === key) ? h('div', { className: 'dr-sec-actions' },
          h(Button, { label: t('poolDraft'), variant: 'sm', disabled: !state.canManageConfigs, onClick: () => openDrafts(props, key) })) : null,
        invalidNotes.length ? h('div', { role: 'alert', className: 'dr-banner', 'data-invalid-notes': true },
          h('p', { className: 'dr-hint dr-text-error' }, t('fixNote')),
          h('div', { className: 'dr-sec-actions' }, invalidNotes.map(row => h('button', { key: modelKey(row), type: 'button', className: 'dr-link',
            onClick: () => select(modelKey(row)) }, label(row))))) : null,
        h('section', { className: 'dr-card' },
          h('label', { className: 'dr-field' }, h('span', null, t('chooseModel')),
            h('select', { className: 'dr-input', 'aria-label': t('chooseModel'), value: key ?? '', disabled: !target,
              onChange: event => select(event.target.value) }, Array.from(models, ([key, row]) => h('option', { key, value: key }, label(row))))),
          h(CatalogPanel, { catalog, state: catalogState, blocked: false, t })),
        target ? h('section', { key, className: 'dr-card', 'data-capability': key },
          h('h3', { className: 'dr-sec-title' }, label(target)),
          h('p', { className: 'dr-hint' }, usage.has(key) ? t('sharedBy') + ': ' + [...usage.get(key)].join(' · ') : t('unused')),
          h('label', { className: 'dr-field' }, h('span', null, t('description')),
            h('textarea', { className: 'dr-input dr-textarea', rows: 4, 'aria-label': t('description') + ' · ' + label(target), 'aria-invalid': invalid,
              maxLength: 1000, disabled: atLimit || textFieldsDisabled(state), readOnly: state.saving, value: description, onChange: patch,
              onCompositionStart: () => { if (writable()) editor.setComposing(true); }, onCompositionEnd: () => { if (writable()) editor.setComposing(false); } })),
          atLimit ? h('p', { role: 'status', className: 'dr-hint dr-review' }, t('capabilityLimit')) :
            h('p', { className: cx('dr-hint', invalid && 'dr-text-error') }, t(invalid ? 'descriptionInvalid' : 'descriptionHelp'), ' · ' + description.length + '/1000')) : null,
        existing?.generated ? h('section', { className: 'dr-card', 'data-pool-generated': key },
          h('div', { className: 'dr-sec-head' }, h('h3', { className: 'dr-sec-title' }, t('poolGenerated')),
            h(Button, { label: t('poolRemoveGenerated'), variant: 'sm', disabled: !writable(), onClick: () => {
              if (writable() && editor.draft === draft) editor.edit(next => {
                const row = next.capabilities.find(item => modelKey(item) === key);
                delete row.generated; delete row.basis;
              });
            } })),
          h('p', { className: 'dr-note' }, existing.generated),
          existing.basis ? h('p', { className: 'dr-hint' }, t('poolBasis') + ': ' + existing.basis) : null) : null);
    }
    function PresetsPage(props) {
      const { editor, ui, t, state, view } = props;
      const viewToken = editor.viewToken();
      const configSet = state.configSet;
      const canManage = state.canManageConfigs;
      const name = view.newName;
      const createReady = canManage && configSet.configs.length < 32 && editor.availableConfigName(name);
      const act = done => { if (done && ui.getSnapshot() === view) ui.update({ newName: '', renameId: undefined, renameName: '', deletion: undefined }); };
      const copy = () => { if (createReady && fresh()) Promise.resolve(editor.createConfig(name, true)).then(act); };
      const rename = (value, id) => {
        if (!editor.matchesView(viewToken) || ui.getSnapshot().renameId !== id) return;
        ui.update({ renameName: value });
        editor.scheduleRename(value, id);
      };
      // A pool id may be reused. Bind the prompt and the eventual click to
      // both named rows and to the originating connection and host revision.
      const activeRow = configSet.configs.find(row => row.id === configSet.activeConfigId);
      const identity = row => stable([viewToken, activeRow, row]);
      const fresh = () => canManage && ui.getSnapshot() === view && editor.matchesView(viewToken);
      const remove = row => () => {
        if (fresh() && view.deletion === identity(row)) Promise.resolve(editor.deleteConfig(row.id, true)).then(act);
      };
      const switchTo = id => () => { if (fresh()) Promise.resolve(editor.switchConfig(id)).then(done => { if (done && ui.getSnapshot() === view) ui.go('main'); }); };
      const beginRename = row => () => { if (fresh()) ui.update({ renameId: row.id, renameName: row.name, deletion: undefined }); };
      const rows = configSet.configs.map(row => {
        const active = row.id === configSet.activeConfigId;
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
        } else if (!active && view.deletion && view.deletion === identity(row)) {
          actions = h('div', { className: 'dr-confirm' },
            h('span', { className: 'dr-confirm-text' }, t('deleteConfigWarning')),
            h(Button, { label: t('confirmDeleteConfig'), variant: 'sm', disabled: !canManage, onClick: remove(row) }),
            h(Button, { label: t('cancelDeleteConfig'), variant: 'sm', onClick: () => { if (ui.getSnapshot() === view) ui.update({ deletion: undefined }); } }));
        } else {
          actions = h('div', { className: 'dr-preset-actions' },
            active ? null : h(Button, { label: t('switchConfig'), ariaLabel: t('switchConfig') + ' ' + row.name, variant: 'sm', disabled: !canManage, onClick: switchTo(row.id) }),
            active ? h(Button, { label: t('renameConfig'), variant: 'sm', disabled: !canManage, onClick: beginRename(row) }) : null,
            active || configSet.configs.length <= 1 ? null : h(Button, { label: t('deleteConfig'), ariaLabel: t('deleteConfig') + ' ' + row.name, variant: 'sm', disabled: !canManage,
              onClick: () => { if (fresh()) ui.update({ deletion: identity(row), renameId: undefined }); } }));
        }
        return h('div', { key: row.id, className: 'dr-preset-row', 'data-preset-row': row.id },
          h('div', { className: 'dr-preset-info' },
            h('span', { className: 'dr-preset-name' }, row.name, active ? h('span', { className: 'dr-tag dr-tag-strong' }, t('configActiveBadge')) : null),
            h('span', { className: 'dr-preset-meta' }, row.pool.targets.length + ' ' + t('modelsUnit') + ' · ' + t('preference_' + row.pool.preference))),
          actions);
      });
      return h('div', { className: 'dr-page', 'data-router-view': 'presets', 'data-config-sets': true },
        h(SubHead, { title: t('managePresetOps'), desc: t('configSetsHelp'), t, onBack: () => ui.go('main') }),
        h(SaveStatus, { editor, state, t }),
        canManage ? null : h('p', { role: 'status', className: 'dr-banner' }, t('configSetProtected')),
        h(PoolEntry, props),
        editor.checked.source?.ui ? h('section', { className: 'dr-card' },
          h('h3', { className: 'dr-sec-title' }, t('configName')),
          h('div', { className: 'dr-create' },
            h('input', { className: 'dr-input', 'aria-label': t('configName'), placeholder: t('configNameHint'), value: name, maxLength: 120, disabled: !canManage,
              onCompositionStart: () => { if (editor.matchesView(viewToken)) editor.setComposing(true); }, onCompositionEnd: () => { if (editor.matchesView(viewToken)) editor.setComposing(false); },
              onChange: event => ui.update({ newName: event.target.value }) }),
            h(Button, { label: t('copyConfig'), disabled: !createReady, onClick: copy })),
          h('p', { className: 'dr-hint' }, t('poolCopyHelp')),
          name && !editor.availableConfigName(name) ? h('p', { role: 'status', className: 'dr-hint' }, t('invalidConfigName')) : null) : null,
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
      const catalogState = React.useSyncExternalStore(catalog?.subscribe ?? noopSubscribe, catalog?.getSnapshot ?? (() => emptyCatalog), catalog?.getSnapshot ?? (() => emptyCatalog));
      const root = React.useRef(null);
      React.useEffect(() => { root.current?.scrollIntoView?.({ block: 'start' }); }, [view.view]);
      React.useEffect(() => () => { if (ui.getSnapshot().poolAction) ui.go('main'); }, [ui]);
      // A host notification can switch pools even after the last request settled.
      const switched = !state.invalidSource && !state.connectionReset && ['pool-history', 'pool-drafts'].includes(view.view) &&
        view.poolAction?.activeConfigId !== state.configSet.activeConfigId;
      React.useEffect(() => {
        if (switched && ui.getSnapshot() === view) ui.go('main', { poolNotice: 'poolSwitched' });
      }, [switched, ui, view]);
      const shared = { editor, catalog, catalogState, ui, t, state, view, poolNotice: switched ? 'poolSwitched' : view.poolNotice };
      const activeStage = view.poolAction?.token === editor.viewToken() && view.poolAction.draft === state.draft && !state.connectionReset;
      const page = state.invalidSource ? h(MainPage, shared)
        : activeStage && view.view === 'pool-create' ? h(PoolCreatePage, shared)
        : activeStage && view.view === 'pool-drafts' ? h(DraftsPage, shared)
        : activeStage && view.view === 'pool-history' ? h(PoolHistory, shared)
        : view.view === 'capabilities' ? h(CapabilitiesPage, shared)
        : view.view === 'presets' ? h(PresetsPage, shared)
        : view.view === 'advanced' ? h(AdvancedPage, shared)
        : h(MainPage, shared);
      return h('div', { className: 'dr-root', 'data-router-workspace': true, ref: root }, h('style', null, STYLE), page);
    }
    const reviewText = value => String(value).replace(/[\u202a-\u202e\u2066-\u2069]/g, ch => '\\u' + ch.charCodeAt(0).toString(16));
    function reviewMessage(result) {
      if (result?.state === 'cancelled') return 'chatCancelled';
      // The other owner tab may have submitted already. Do not assert a write
      // or a non-write merely from the disappearance of an address.
      if (result?.state === 'unavailable') return 'chatEnded';
      if (result?.state === 'not-saved') {
        if (result.code === 'CONFIG_BUSY') return 'saveBusy';
        if (['CONFIG_ROUTE_UNAUTHORIZED', 'AUTHORIZATION_UNAVAILABLE', 'CONFIG_ROUTE_UNAVAILABLE', 'CONFIG_EFFORT_UNAVAILABLE'].includes(result.code)) return 'chatDenied';
        return 'chatStale';
      }
      if (result?.state === 'saved') {
        switch (result.routing?.state) {
          case 'active': return 'chatLive';
          case 'disabled': return 'chatDisabled';
          case 'restricted': return 'chatRestricted';
          default: return 'chatPending';
        }
      }
      return 'chatUnknown';
    }
    function ReviewTimer({ deadline, t }) {
      const [now, tick] = React.useState(Date.now);
      React.useEffect(() => {
        const timer = setInterval(() => tick(Date.now()), 1000);
        return () => clearInterval(timer);
      }, [deadline]);
      const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
      return h('span', { role: 'timer', className: 'dr-hint' }, t('chatRemaining') + ' ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
    }
    const unsupportedCopySource = createPool => createPool && (!Array.isArray(createPool.sourceIds) ||
      createPool.sourceIds.length > 1 || createPool.sourceIds.length === 1 && !validText(createPool.sourceIds[0], 200));
    function ReviewDiff({ preview, t }) {
      const { changes, target } = preview, { routing, createPool } = changes;
      const unsupportedSource = unsupportedCopySource(createPool);
      const label = item => reviewText(item.name) + ' (' + item.id + ')';
      const summary = item => label(item) + ' · ' + t(item.enabled ? 'chatOn' : 'chatOff');
      // An inactive pool can be created or edited together with a switch on another pool.
      const separate = routing && routing.after.id !== target.id;
      const poolInfo = pool => {
        const targets = pool.targets.filter(isEnabled);
        return h(React.Fragment, null,
          h('p', null, [t('chatEnabled') + ': ' + targets.length, t('preference_' + pool.preference),
            t(pool.experience ? 'poolExperienceOn' : 'poolExperienceOff'),
            ...(pool.experience ? [t('poolDays') + ': ' + pool.retentionDays] : [])].join(' · ')),
          pool.instruction ? h('p', null, t('poolInstruction') + ': ', reviewText(pool.instruction)) : null,
          targets.length ? h('ul', null, targets.map(row => h('li', { key: targetKey(row) },
            h('bdi', null, reviewText(row.provider + ' / ' + row.model + ' · ' + (row.effort ?? t('noEffortLabel'))))))) : null);
      };
      const tendency = changes.delegationTendency;
      const extra = Object.keys(changes).filter(key => !['createPool', 'routing', 'delegationTendency'].includes(key));
      const grants = (preview.grants ?? []).map(item => {
        // Creation and routing are shown in the title and before/after row.
        if (item.kind === 'allow') return t('chatAllow') + ': ' + item.count;
        if (item.kind === 'experience') return t('chatOptIn');
        if (item.kind === 'retention') return t('chatExtend') + ': ' + item.before + ' → ' + item.after;
      }).filter(Boolean);
      return h('div', { className: 'dr-chat-body', tabIndex: 0, role: 'region', 'aria-label': t('chatDetails') },
        tendency ? h('div', null,
          h('strong', null, t('tendency') + ': ' + t('tendency_' + tendency.before) + ' → ' + t('tendency_' + tendency.after)),
          h('p', null, t('tendencyHelp_' + tendency.after)), h('p', { className: 'dr-hint' }, t('tendencyScope'))) : null,
        routing ? h('strong', null, summary(routing.before) + ' → ' + summary(routing.after)) : null,
        h('div', { 'data-review-target': target.id },
          (!routing || separate) && (!tendency || createPool || extra.length) ? h('strong', null, t(createPool ? 'chatNewPool' : 'chatEditedPool') + ': ' + label(target)) : null,
          grants.length ? h('p', null, grants.join(' · ')) : null,
          unsupportedSource ? h('p', { className: 'dr-hint dr-text-error', role: 'alert' }, t('chatSourceInvalid')) :
            createPool ? h('p', { className: 'dr-hint' }, createPool.sourceIds.length ? t('chatCopySource') + ': ' + reviewText(createPool.sourceIds[0]) : t('chatBlank')) : null,
          createPool && (!routing || separate) ? poolInfo(createPool.preset.pool) : null),
        routing ? h('div', { 'data-review-routing': routing.after.id },
          separate ? h('strong', null, t('chatRoutingPool') + ': ' + label(routing.after)) : null,
          poolInfo(routing.after)) : null,
        extra.length ? h('p', null, t('chatMore') + ': ' + extra.join(', ')) : null,
        h('details', { open: extra.length > 0 }, h('summary', null, t('chatDetails')),
          h('pre', null, reviewText(JSON.stringify(changes, null, 2)))));
    }

    // A projection merely wakes the current session. Fetch the immutable
    // form and its one-use key from the owner connection, never from chat text.
    function ReviewDock({ ctx, t, sessionId, useProjection }) {
      const address = useProjection('delegationRouterReview');
      const [notice, setNotice] = React.useState(null);
      const [retry, reload] = React.useReducer(n => n + 1, 0);
      const [view, setView] = React.useState(null);
      const request = React.useRef(null);
      const callId = address?.callId, previewId = address?.previewId;
      React.useEffect(() => {
        if (!sessionId || !callId || !previewId) {
          if (view?.data && !view.active.busy && view.active.key.sessionId === sessionId) {
            setNotice({ sessionId, previewId: view.active.key.previewId, message: 'chatEnded' });
          }
          setView(null);
          return;
        }
        const controller = new AbortController(), { signal } = controller;
        const key = { sessionId, callId, previewId };
        const active = request.current = { key, controller };
        let timer;
        setNotice(null);
        async function read(attempt) {
          try {
            const result = await routerRemote(ctx).reviewSettings({ ...key, action: 'peek' }, signal);
            if (signal.aborted) return;
            if (result?.error?.code === 'gateway/forbidden' || result?.error?.code === 'remote-access/denied') return;
            const data = result?.ok === true && result.value;
            // A tool/call event can reach the page just before dispatch.
            if (data?.state !== 'ready' || data.preview?.previewId !== previewId || !data.formKey ||
                !Number.isSafeInteger(data.remainingMs) || data.remainingMs <= 0) throw Error();
            setView({ active, data, deadline: Date.now() + data.remainingMs });
            timer = setTimeout(() => {
              if (!signal.aborted && !active.busy) {
                active.busy = true;
                setView(null);
                setNotice({ sessionId, previewId, message: 'chatEnded' });
              }
            }, data.remainingMs);
          } catch {
            if (signal.aborted) return;
            if (attempt < 4) timer = setTimeout(() => read(attempt + 1), 150 * 2 ** attempt);
            else setView({ active, error: true });
          }
        }
        void read(0);
        return () => {
          clearTimeout(timer); controller.abort();
          if (request.current === active) request.current = null;
        };
      }, [ctx, sessionId, callId, previewId, retry]);
      const submit = async action => {
        const { active, data } = view;
        if (active !== request.current || active.busy || active.key.previewId !== previewId || active.key.sessionId !== sessionId) return;
        if (action === 'save' && unsupportedCopySource(data.preview.changes.createPool)) return;
        active.busy = true;
        setView({ ...view, busy: true });
        let message = 'chatUnknown';
        try {
          // Session projection may clear before this RPC returns. Do not
          // cancel or replay an in-flight save on view changes.
          const response = await routerRemote(ctx).reviewSettings({ ...active.key, action, formKey: data.formKey });
          message = reviewMessage(response?.ok === true && response.value);
        } catch { /* Unknown receipt: do not retry. */ }
        if (!request.current || request.current === active) {
          setView(null);
          setNotice({ sessionId, previewId, message });
        }
      };
      const current = view && view.active === request.current && view.active.key.sessionId === sessionId &&
        view.active.key.callId === callId && view.active.key.previewId === previewId;
      const note = notice?.sessionId === sessionId && (!previewId || previewId === notice.previewId) && notice.message;
      if (!current && !note) return null;
      const preview = current ? view.data?.preview : undefined;
      const creating = preview?.changes.createPool, routing = preview?.changes.routing;
      const activate = routing && (creating ? routing.after.id === creating.preset.id : routing.before.id !== routing.after.id);
      const title = creating && activate ? t('chatCreate') : creating && !routing ? t('chatCopy') : t('chatTitle');
      return h('div', { className: 'dr-root dr-pool' }, h('style', null, STYLE),
        h('section', { className: 'dr-card dr-chat-card dr-pool-entry', 'aria-label': t('chatTitle') },
          note ? h('div', { className: 'dr-head-top' }, h('span', { role: 'status' }, t(note)),
            h(Button, { variant: 'sm', label: t('chatDismiss'), onClick: () => setNotice(null) })) :
          view.error ? h('div', { className: 'dr-head-top' }, h('span', { role: 'alert' }, t('chatUnavailable')),
            h(Button, { variant: 'sm', label: t('chatReload'), onClick: reload })) :
          h(React.Fragment, null,
            h('div', { className: 'dr-head-top' }, h('strong', { role: 'status' }, title),
              h('div', { className: 'dr-sec-actions' },
                h(Button, { label: t('chatCancel'), disabled: view.busy, onClick: () => submit('cancel') }),
                h(Button, { variant: 'primary', disabled: view.busy || unsupportedCopySource(creating), label: t(view.busy ? 'saving' : activate ? 'chatActivate' : 'chatSave'), onClick: () => submit('save') }))),
            h('div', { className: 'dr-head-top' }, h('span', { className: 'dr-hint' }, t('chatScope')),
              view.busy ? h('progress', { 'aria-label': t('saving') }) : h(ReviewTimer, { deadline: view.deadline, t })),
            h(ReviewDiff, { preview, t }))));
    }

    function catalogRemoteDescriptors() {
      const codec = (name, parse) => ({ mode: 'strict', typeSymbol: 'dsh-delegation-router#' + name, create: () => ({ parse }) });
      return [{ id: 'dsh-delegation-router#delegationRouter/modelCatalog', service: 'delegationRouter', namespace: 'delegationRouter', method: 'modelCatalog',
        invocation: { kind: 'direct' }, parameters: [], cancellation: { parameter: 'signal' },
        result: codec('ModelCatalog', value => { normalizeCatalog(value); return value; }) },
      { id: 'dsh-delegation-router#delegationRouter/poolData', service: 'delegationRouter', namespace: 'delegationRouter', method: 'poolData',
        invocation: { kind: 'direct' }, parameters: [{ name: 'request', wire: 'request', source: 'json', codec: codec('PoolDataRequest', checkPoolRequest) }],
        cancellation: { parameter: 'signal' }, result: codec('PoolDataResult', normalizePoolResult) },
      { id: 'dsh-delegation-router#delegationRouter/reviewSettings', service: 'delegationRouter', namespace: 'delegationRouter', method: 'reviewSettings',
        invocation: { kind: 'direct' }, parameters: [{ name: 'request', wire: 'request', source: 'json', codec: codec('ReviewSettingsRequest', value => {
          if (!['peek','save','cancel'].includes(value?.action) || !value.sessionId || !value.callId || !value.previewId ||
              (value.action !== 'peek' && !value.formKey)) throw Error('Invalid settings review');
          return value;
        }) }], cancellation: { parameter: 'signal' }, result: codec('ReviewSettingsResult', value => {
          if (!['ready','unavailable','saved','cancelled','not-saved','unverified'].includes(value?.state)) throw Error('Invalid review result');
          return value;
        }) }];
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
      ctx.effect(() => () => { ui.cancelPoolRequest(); editor.dispose(); }, 'delegation-router: editor subscription');
      ctx.effect(() => () => catalog.dispose(), 'delegation-router: native catalog subscriptions');
      ctx.on('connection/reset', () => { if (ui.getSnapshot().poolAction) ui.go('main'); editor.resetConnection(); catalog.resetConnection(); });
      if (typeof ctx.remote.$mount !== 'function') void catalog.load();
      // The plugin rows keep a short pointer; all management lives in the settings section.
      for (const [name, key] of [['plugins.bundle.config', 'dsh-delegation-router'], ['plugins.row.config', 'dsh-delegation-router#delegation-router']]) {
        ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({ name, key }, summary)), 'delegation-router: ' + name);
      }
      ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock', id: 'delegation-router-review', order: 30,
      }, props => typeof props.useProjection === 'function' ? h(ReviewDock, { ...props, ctx, t, key: props.sessionId }) : null)), 'delegation-router: owner settings review');
    }
    return { inject: ['slots', 'locale', 'configForms', 'remote', 'remote:settings', 'remote:models'], apply,
      catalogRemoteDescriptors, reviewMessage, ReviewDiff, RouterEditor, ModelCatalog, normalizeCatalog, modelKey, effortKey,
      emptyDraft, projectConfigSet, configSetFrom,
      normalizeAckUi, validDraft, RouterView, RouterSettings, RouterIcon, dictionaries: { zh, en } };
  }
});
