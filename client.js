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
    // BEGIN GENERATED PRESET SCHEMA
    // Generated from src/config.js by node scripts/sync-client-schema.js.
    const configSchema = (() => {
      const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
      const MAX_CONFIGS = 32;
      const MAX_SOURCES = MAX_CONFIGS * 128;
      const MAX_LEVELS = 8;
      const isConfigId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value);
      const isLevel = value => Number.isSafeInteger(value) && value >= 1 && value <= MAX_LEVELS;

      function invalid(message) {
        throw Object.assign(new Error(message), { code: 'INVALID_CONFIG' });
      }
      function plain(value, label) {
        if (!value || typeof value !== 'object' || Array.isArray(value) ||
            ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid(label + ' must be a plain object');
      }
      // Inspect every descriptor, including inactive presets, before reading any value.
      function safeData(value, depth = 0, seen = new Set(), budget = { nodes: 0 }) {
        // A full collection can contain 8192 levels and 4096 archived v6 notes.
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
          if (Object.getPrototypeOf(value) !== Array.prototype || value.length > MAX_SOURCES) invalid('Invalid configuration array');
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
      function id(value, label) {
        text(value, label, 120);
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(value)) invalid('Invalid ' + label);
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
      const modelTarget = ({provider, model, effort}) => ({provider, model, effort});
      const targetFields = ['provider', 'model', 'effort'];

      function exactEffort(value) {
        if (value === null) return null;
        if (value === 'default') invalid('Use an exact advertised effort, not default');
        return text(value, 'effort');
      }
      function targetFieldsOf(item) {
        return { provider: text(item.provider, 'provider'), model: text(item.model, 'model'), effort: exactEffort(item.effort) };
      }
      function normalizeTarget(item) {
        keys(item, targetFields, 'model target');
        return Object.freeze(targetFieldsOf(item));
      }

      // Levels are ordinal within a role. Storing an ordered array rather than a
      // second numeric key makes gaps and duplicate ordinals unrepresentable.
      function normalizeRoles(rows, candidateIds) {
        if (!Array.isArray(rows) || rows.length > 32) invalid('Expected at most 32 roles per preset');
        const ids = new Set(), names = new Set();
        return Object.freeze(rows.map(row => {
          keys(row, ['id', 'name', 'description', 'handoff', 'levels'], 'role');
          const id = configId(row.id, 'role id');
          const name = text(row.name, 'role name', 120);
          if (ids.has(id) || names.has(name.toLowerCase())) invalid('Duplicate role id or name: ' + id);
          ids.add(id); names.add(name.toLowerCase());
          const role = { id, name };
          for (const field of ['description', 'handoff']) {
            if (row[field] !== undefined) role[field] = row[field] === '' ? '' : text(row[field], 'role ' + field, 500);
          }
          if (!Array.isArray(row.levels) || !row.levels.length || row.levels.length > MAX_LEVELS) {
            invalid(`Role ${id} requires 1–${MAX_LEVELS} levels`);
          }
          const labels = new Set();
          role.levels = Object.freeze(row.levels.map((item, index) => {
            keys(item, ['name', 'criteria', ...(candidateIds ? ['candidateId'] : targetFields)], 'role level');
            const location = `${id} L${index + 1}`;
            const name = text(item.name, location + ' name', 80);
            if (labels.has(name.toLowerCase())) invalid('Duplicate level name at ' + location);
            labels.add(name.toLowerCase());
            const criteria = text(item.criteria, location + ' criteria', 500);
            if (!candidateIds) return Object.freeze({ name, criteria, ...targetFieldsOf(item) });
            if (!candidateIds.has(item.candidateId)) invalid(location + ' must reference a candidate in the same preset');
            return Object.freeze({ name, criteria, candidateId: item.candidateId });
          }));
          return Object.freeze(role);
        }));
      }

      // Only the v6 reader accepts named profiles. A v7 level cannot reference one.
      function profiles({ candidates: rows, defaultCandidateId, roles }, enabled) {
        if (!Array.isArray(rows) || rows.length > 128 || (enabled && !rows.length)) invalid('Invalid candidates list');
        const ids = new Set();
        const candidates = rows.map(candidate => {
          keys(candidate, ['id', 'name', 'provider', 'model', 'effort', 'description'], 'candidate');
          const candidateId = id(candidate.id, 'candidate id');
          if (ids.has(candidateId)) invalid('Duplicate candidate id: ' + candidateId);
          ids.add(candidateId);
          const result = { id: candidateId, name: text(candidate.name, 'candidate name', 120),
            ...targetFieldsOf(candidate) };
          if (candidate.description !== undefined) result.description = candidate.description === '' ? '' : text(candidate.description, 'candidate description', 1000);
          return Object.freeze(result);
        });
        if ((enabled || defaultCandidateId !== undefined) && !ids.has(defaultCandidateId)) invalid('defaultCandidateId must explicitly reference a candidate id');
        return { candidates: Object.freeze(candidates), ...(defaultCandidateId === undefined ? {} : { defaultCandidateId }),
          ...(roles === undefined ? {} : { roles: normalizeRoles(roles, ids) }) };
      }

      function directModels({defaultModel, manualModels, roles}, enabled) {
        if (enabled && defaultModel === undefined) invalid('An enabled preset requires an explicit defaultModel');
        const result = {};
        if (defaultModel !== undefined) result.defaultModel = normalizeTarget(defaultModel);
        if (manualModels !== undefined) {
          if (!Array.isArray(manualModels) || manualModels.length > 128) invalid('Expected at most 128 additional models');
          const seen = new Set();
          result.manualModels = Object.freeze(manualModels.map(item => {
            const target = normalizeTarget(item), key = targetKey(target);
            if (seen.has(key)) invalid('Duplicate manual model and effort');
            seen.add(key);
            return target;
          }));
        }
        if (roles !== undefined) result.roles = normalizeRoles(roles);
        return result;
      }

      function normalizeCapabilities(rows = [], allowSources = true) {
        if (!Array.isArray(rows) || rows.length > MAX_SOURCES) invalid('Invalid capability list');
        const models = new Set(), archived = new Set();
        return Object.freeze(rows.map(item => {
          keys(item, allowSources ? ['provider','model','description','sources'] : ['provider','model','description'], 'model capability');
          const row = {provider: text(item.provider, 'provider'), model: text(item.model, 'model'),
            description: item.description === '' ? '' : text(item.description, 'capability description', 1000)};
          const key = modelKey(row);
          if (models.has(key)) invalid('Duplicate capability for this provider and model');
          models.add(key);
          if (item.sources !== undefined) {
            if (!Array.isArray(item.sources)) invalid('Expected archived descriptions');
            row.sources = Object.freeze(item.sources.map(source => {
              keys(source, ['presetId','presetName','id','name','effort','description'], 'archived description');
              const record = {presetId: configId(source.presetId, 'source preset id'), presetName: text(source.presetName, 'source preset name', 120),
                id: id(source.id, 'source id'), name: text(source.name, 'source name', 120), effort: exactEffort(source.effort)};
              const identity = JSON.stringify([record.presetId, record.id]);
              if (archived.has(identity) || archived.size >= MAX_SOURCES) invalid('Duplicate or excessive archived descriptions');
              archived.add(identity);
              if (source.description !== undefined) record.description = source.description === '' ? '' : text(source.description, 'archived description', 1000);
              return Object.freeze(record);
            }));
          }
          return Object.freeze(row);
        }));
      }

      function initialConfig() {
        return { schemaVersion: 7, activeConfigId: 'config-1', configs: [{ id: 'config-1', name: 'Default preset' }], capabilities: [] };
      }

      function namedConfigs(raw) {
        plain(raw, 'Configuration sets');
        const version = raw.schemaVersion;
        if (version !== 6 && version !== 7) invalid('Expected schemaVersion 7 or a valid v6 preset collection');
        const direct = version === 7;
        keys(raw, ['schemaVersion', 'enabled', 'limits', 'activeConfigId', 'configs', ...(direct ? ['capabilities'] : [])], 'configuration sets');
        const activeConfigId = configId(raw.activeConfigId, 'activeConfigId');
        if (!Array.isArray(raw.configs) || !raw.configs.length || raw.configs.length > MAX_CONFIGS) invalid('Configuration sets must contain between 1 and 32 configurations');
        const enabled = raw.enabled === undefined ? false : raw.enabled;
        if (typeof enabled !== 'boolean') invalid('Invalid enabled');
        const ids = new Set(), names = new Set();
        const configs = raw.configs.map(entry => {
          keys(entry, ['id', 'name', 'roles', ...(direct ? ['defaultModel','manualModels'] : ['defaultCandidateId','candidates'])], 'configuration preset');
          const id = configId(entry.id, 'configuration id'), name = configName(entry.name);
          if (ids.has(id)) invalid('Duplicate configuration id: ' + id);
          if (names.has(name.toLowerCase())) invalid('Duplicate configuration name: ' + name);
          ids.add(id); names.add(name.toLowerCase());
          const read = direct ? directModels : profiles;
          return Object.freeze({ id, name, ...read(entry, enabled && id === activeConfigId) });
        });
        if (!ids.has(activeConfigId)) invalid('activeConfigId must explicitly reference a configuration id');
        return Object.freeze({ schemaVersion: version, enabled, limits: normalizeLimits(raw.limits), activeConfigId, configs: Object.freeze(configs),
          ...(direct ? { capabilities: normalizeCapabilities(raw.capabilities) } : {}) });
      }

      function normalizeConfigSets(raw = initialConfig()) {
        safeData(raw);
        return namedConfigs(raw);
      }

      // No writes, catalog calls or inferred model defaults. Retain every source,
      // including inactive presets, aliases of the same target and unused models.
      function toDirectConfig(raw = initialConfig()) {
        const valid = normalizeConfigSets(raw);
        if (valid.schemaVersion === 7) return raw;
        const library = new Map();
        const configs = valid.configs.map((preset, index) => {
          const result = { id: preset.id, name: raw.configs[index].name };
          const targets = new Map(), unused = new Map();
          for (const {id, name, provider, model, effort, description} of preset.candidates) {
            const target = {provider, model, effort};
            targets.set(id, target);
            unused.set(targetKey(target), target);
            const key = modelKey(target);
            if (!library.has(key)) library.set(key, {provider, model, description: description ?? '', sources: []});
            const row = library.get(key);
            // Never silently make one department's assignment universal. Conflicts
            // remain visible next to an empty shared description for human editing.
            if (row.description !== (description ?? '')) row.description = '';
            row.sources.push({presetId: preset.id, presetName: preset.name, id, name, effort,
              ...(description === undefined ? {} : {description})});
          }
          const bind = id => {
            const target = targets.get(id);
            unused.delete(targetKey(target));
            return {...target};
          };
          if (preset.defaultCandidateId !== undefined) result.defaultModel = bind(preset.defaultCandidateId);
          if (preset.roles !== undefined) result.roles = preset.roles.map(role => ({...role,
            levels: role.levels.map(({name, criteria, candidateId}) => ({name, criteria, ...bind(candidateId)}))}));
          if (unused.size) result.manualModels = [...unused.values()];
          return result;
        });
        const next = {...raw, schemaVersion: 7, configs, capabilities: [...library.values()]};
        normalizeConfigSets(next);
        return next;
      }
      return { normalizeConfigSets, toDirectConfig, initialConfig };
    })();
    // END GENERATED PRESET SCHEMA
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
  "configInvalid": "预设无效，请检查路由配置",
  "configPending": "尚未确认预设生效",
  "configMismatch": "开关状态与服务不一致，请刷新诊断",
  "nativeDefault": "DSH 原生默认",
  "nativeDefaultNone": "未设置或不可读取",
  "nativeScope": "DSH 原生默认与本预设默认互不覆盖，默认值不代表授权。",
  "authList": "按 DSH 允许列表选模，请在目标会话用 router_status 核对。",
  "defaultDenied": "预设默认模型未获授权。请改选模型或检查 DSH 子智能体选模设置。",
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
  "incompleteDefault": "请补全默认模型和推理档位，启用时不能为空。",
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
  "invalidSource": "仅支持有效的 v6 或 v7 预设。请在原生设置中检查配置；本页不会覆盖原始数据。",
  "activeConfig": "预设",
  "managePresetOps": "管理预设",
  "configSetProtected": "当前修改尚未确认，暂时不能管理或切换预设。",
  "roles": "职责与难度",
  "rolesHelp": "按职责和任务难度选择模型。任务难度与模型推理档位相互独立。",
  "rolesEmpty": "先添加职责，再为每个难度等级直接选择模型和推理档位。",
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
  "clearDefault": "清除默认项",
  "defaultBadge": "默认",
  "advancedLink": "配额与超时",
  "executionEvidence": "保存或列出模型不会执行委派，也不能证明实际路由。用 router_status 查询当前会话的路由能力及子会话首条请求，不跟踪后续换模。",
  "sessionToolHint": "需要 AI 帮忙整理配置时，请在会话中让主智能体使用 delegation_config 工具；本页只提供手动编辑。",
  "chooseModel": "模型",
  "chooseModelPlaceholder": "选择模型",
  "effort": "推理档位",
  "description": "能力说明",
  "descriptionHelp": "描述适合的任务和局限，可留空。修改会立即参与所有相关预设的自动保存。",
  "capabilityLimit": "全局能力说明已达 4096 个模型的上限。仍可编辑已有说明，无法新增。",
  "descriptionInvalid": "能力说明不能有首尾空格或控制符，最多 1000 个字符。",
  "remove": "移除附加项",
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
  "configSetsHelp": "同一 Profile 最多保存 32 套预设。切换后用于之后的委派，不会取消已有委派。",
  "configName": "新建或复制预设",
  "configNameHint": "输入预设名（1–120 个字符）",
  "newConfig": "新建",
  "copyConfig": "复制当前预设",
  "configSetLimit": "新建只沿用默认模型和档位；复制保留当前职责和手动附加项，可独立编辑。能力说明始终全局共用。",
  "invalidConfigName": "预设名须为 1–120 个字符，不能含控制符或与其他预设重名（不区分大小写）。",
  "renameConfig": "重命名",
  "switchConfig": "设为当前",
  "deleteConfig": "删除",
  "configActiveBadge": "当前",
  "deleteConfigWarning": "删除后无法恢复。",
  "confirmDeleteConfig": "确认删除",
  "cancelDeleteConfig": "取消",
  "modelsUnit": "个模型与档位组合",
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
  "authority": "能力说明仅为选型资料，不授予权限或安排任务。非法提案将被拒绝，不自动换模型。当前创建仅传文本，不转发图片。",
  "summary": "在设置 → 委派路由 中管理预设、职责与难度、委派模型、配额与超时。",
  "invalidDraft": "请检查默认模型、手动附加项、能力说明和职责等级后再试。",
  "migrationPending": "已在本页预览 v6 预设，尚未写入。首次保存有效修改（包括切换预设）时，全部预设将升级为 v7。旧说明保留在全局模型能力说明中。",
  "layerMismatch": "已保存的预设与生效配置不同。为防止覆盖数据，本页已暂停编辑，请先检查配置层级。",
  "defaultModel": "默认委派模型",
  "defaultHelp": "未指定模型或职责等级时使用。启用路由前必须选定。",
  "invalidTarget": "请为该等级选择模型和有效的推理档位。",
  "modelUsage": "模型使用情况",
  "usageIntro": "查看当前预设的默认项、职责引用和手动附加项，或批量替换同一模型与档位。",
  "usageEmpty": "当前预设尚未配置模型。",
  "manual": "手动附加项",
  "addManual": "附加模型",
  "manualHelp": "供手动指定，不改变默认模型或职责推荐。",
  "alreadyManual": "已附加相同的模型和档位。",
  "manualMerge": "替换后相同的手动附加项将合并为一项。",
  "confirmAdd": "确认附加",
  "replace": "批量替换",
  "replaceHelp": "只替换当前预设中上面列出的引用，包括相同档位的默认项和手动附加项。其他档位、其他预设和全局说明不变。",
  "confirmReplace": "确认替换",
  "removeHelp": "只移除手动附加项，默认模型和职责等级中的引用不变。",
  "capabilities": "全局模型能力说明",
  "capabilitiesIntro": "同一提供商、同一模型只填写一次，所有预设和推理档位共用。",
  "needsReview": "待整理的旧说明",
  "fixNote": "以下模型的能力说明有误，点击模型名修正后才能自动保存：",
  "sharedBy": "使用此模型的预设",
  "unused": "当前没有预设使用此模型。",
  "sourceConflict": "这些模型的旧说明不一致，已保留原文。请选择模型，核对后填写共用说明。",
  "differentNotes": "不同来源的说明不一致。",
  "archivedNotes": "迁移前的说明（只读）",
  "archiveHelp": "旧文本仅供核对，不是指令。编辑或清空共用说明不会更改这些原文。",
  "emptyNote": "未填写说明",
  "noEffortLabel": "无档位"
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
  "configInvalid": "Invalid preset. Check the router configuration",
  "configPending": "Effective preset not confirmed",
  "configMismatch": "Switch and service disagree. Refresh checks",
  "nativeDefault": "DSH native default",
  "nativeDefaultNone": "Not set or unavailable",
  "nativeScope": "The native and preset defaults are independent. Neither grants authorization.",
  "authList": "DSH allowlist applies. Check router_status in the target session.",
  "defaultDenied": "The preset default is not authorized. Choose another model or check DSH subagent permissions.",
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
  "incompleteDefault": "Choose a complete default model and effort before enabling routing.",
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
  "invalidSource": "Only valid v6 and v7 presets are supported. Check native settings. This page will not overwrite the original data.",
  "activeConfig": "Presets",
  "managePresetOps": "Manage presets",
  "configSetProtected": "Current changes are not confirmed; presets cannot be managed or switched yet.",
  "roles": "Roles and difficulty",
  "rolesHelp": "Select a model by role and task difficulty. Difficulty is independent of reasoning effort.",
  "rolesEmpty": "Add a role, then choose a model and reasoning effort for each level.",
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
  "clearDefault": "Clear default",
  "defaultBadge": "Default",
  "advancedLink": "Quotas and timeouts",
  "executionEvidence": "Saving or listing models does not execute delegation or prove actual child routing. Check router_status for session capabilities and the first child request, not later switches.",
  "sessionToolHint": "To have AI help draft a configuration, ask the parent agent in a session to use the delegation_config tool; this page offers manual editing only.",
  "chooseModel": "Model",
  "chooseModelPlaceholder": "Select a model",
  "effort": "Reasoning effort",
  "description": "Capability note",
  "descriptionHelp": "Describe strengths and limitations, or leave blank. Autosave applies changes across all presets using this model.",
  "capabilityLimit": "The limit of 4096 models with global notes has been reached. Existing notes can still be edited, but new ones cannot be added.",
  "descriptionInvalid": "Capability notes allow at most 1000 characters without surrounding whitespace or control characters.",
  "remove": "Remove manual option",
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
  "configSetsHelp": "A profile keeps at most 32 presets. Switching applies to later delegations and never cancels existing ones.",
  "configName": "New or copied preset",
  "configNameHint": "Enter a preset name (1–120 characters)",
  "newConfig": "New",
  "copyConfig": "Copy current preset",
  "configSetLimit": "New keeps just the default model and effort. Copy includes independent roles and manual options. Capability notes are always shared.",
  "invalidConfigName": "Use 1–120 characters without control characters or duplicate names (case-insensitive).",
  "renameConfig": "Rename",
  "switchConfig": "Make current",
  "deleteConfig": "Delete",
  "configActiveBadge": "Current",
  "deleteConfigWarning": "This cannot be undone.",
  "confirmDeleteConfig": "Confirm delete",
  "cancelDeleteConfig": "Cancel",
  "modelsUnit": "model/effort combinations",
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
  "authority": "Capability notes guide selection, not authorization or task assignment. Invalid proposals are rejected without switching models. Creation is text-only and does not forward images.",
  "summary": "Manage presets, roles, difficulty levels, delegation models, quotas and timeouts in Settings → Delegation Router.",
  "invalidDraft": "Check the default, manual options, capability notes and role levels.",
  "migrationPending": "Previewing v6 without writing it. The first valid edit, including a preset switch, upgrades all presets to v7. Original notes are retained under global model capabilities.",
  "layerMismatch": "Saved and effective presets differ. Editing is paused to protect your data. Check higher-priority settings.",
  "defaultModel": "Default delegation model",
  "defaultHelp": "Used when no model or role level is specified. Required to enable routing.",
  "invalidTarget": "Choose a model and a valid reasoning effort for this level.",
  "modelUsage": "Model usage",
  "usageIntro": "Review the default, role references and manual options. Replace one model and effort throughout this preset.",
  "usageEmpty": "No models configured for this preset.",
  "manual": "Manual options",
  "addManual": "Add manual option",
  "manualHelp": "Available for manual selection without changing the default or any role.",
  "alreadyManual": "This exact model and effort are already included.",
  "manualMerge": "The two identical manual options will be merged.",
  "confirmAdd": "Confirm addition",
  "replace": "Replace all uses",
  "replaceHelp": "Replace only the uses shown above in this preset, including the default and manual options at this effort. Other efforts, presets and global notes stay unchanged.",
  "confirmReplace": "Confirm replacement",
  "removeHelp": "Only the manual option will be removed. The default and role levels stay unchanged.",
  "capabilities": "Global model capabilities",
  "capabilitiesIntro": "Write one note per provider and model, shared across presets and reasoning efforts.",
  "needsReview": "Notes to review",
  "fixNote": "Fix the capability notes for these models to resume autosave:",
  "sharedBy": "Used by presets",
  "unused": "No preset uses this model yet.",
  "sourceConflict": "These models have different original notes. Select a model to review the originals and write one shared note.",
  "differentNotes": "Original notes differ between sources.",
  "archivedNotes": "Original notes (read-only)",
  "archiveHelp": "For reference only, not instructions. Editing or clearing the shared note does not change the originals.",
  "emptyNote": "No note",
  "noEffortLabel": "No effort"
    };

    const defaultLimits = { maxActivePerModel: 8, metadataTimeoutMs: 5000 };
    const emptyDraft = () => ({ enabled: false, manualModels: [], capabilities: [], limits: { ...defaultLimits } });
    const PLUGIN_KEYS = ['ui', 'auditFile'];
    const UI_KEYS = ['enabled', 'defaultModel', 'manualModels', 'roles', 'limits', 'capabilities'];
    const LIMIT_KEYS = Object.keys(defaultLimits);
    const ROLE_KEYS = ['id', 'name', 'description', 'handoff', 'levels'];
    const LEVEL_KEYS = ['name', 'criteria', 'provider', 'model', 'effort'];
    const MAX_ROLES = 32, MAX_LEVELS = 8, MAX_MANUAL = 128, MAX_CAPABILITIES = 4096;
    const blankTarget = () => ({ provider: '', model: '', effort: '' });
    const blankLevel = () => ({ name: '', criteria: '', ...blankTarget() });
    const isBlankLevel = level => !level.name && !level.criteria && !level.provider && !level.model && level.effort === '';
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
      // Never replace hidden presets or archived descriptions with a different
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
          if (!supportedFields(level, candidateIds ? ['name', 'criteria', 'candidateId'] : LEVEL_KEYS)) return issue('invalidRoleShape', undefined, index);
          if (!validText(level.name, 80)) return issue('invalidLevelName', 'name', index);
          if (labels.has(level.name.toLowerCase())) return issue('duplicateLevel', 'name', index);
          labels.add(level.name.toLowerCase());
          if (!validText(level.criteria, 500)) return issue('invalidCriteria', 'criteria', index);
          if (candidateIds ? !candidateIds.has(level.candidateId) : !targetComplete(level)) return issue('invalidTarget', 'model', index);
        }
      }
    }
    function sourceRoleIssue(ui) {
      if (![6, 7].includes(ui?.schemaVersion) || !Array.isArray(ui.configs) || ui.configs.length > 32) return;
      for (const [presetIndex, row] of ui.configs.entries()) {
        if (row?.roles === undefined || ui.schemaVersion === 6 && (!Array.isArray(row.candidates) || row.candidates.length > 128)) continue;
        const issue = roleIssue(row.roles, ui.schemaVersion === 6 ? new Set(row.candidates.map(item => item?.id)) : undefined);
        if (issue) return { ...issue, presetIndex };
      }
    }
    function validDraft(ui) {
      try {
        const data = clone(ui);
        if (!supportedFields(data, UI_KEYS)) return false;
        const { enabled, limits, capabilities, ...preset } = data;
        configSchema.normalizeConfigSets({ schemaVersion: 7, enabled, limits, capabilities,
          activeConfigId: 'draft', configs: [{ id: 'draft', name: 'Draft', ...preset }] });
        return true;
      } catch { return false; }
    }
    function projectConfigSet(value) {
      const { defaultModel, manualModels, roles } = value.configs.find(row => row.id === value.activeConfigId);
      return { enabled: value.enabled ?? false, manualModels: clone(manualModels ?? []), capabilities: clone(value.capabilities ?? []), limits: { ...defaultLimits, ...value.limits },
        ...(roles === undefined ? {} : { roles: clone(roles) }),
        ...(defaultModel === undefined ? {} : { defaultModel: clone(defaultModel) }) };
    }
    function validConfigSets(value) {
      try { return configSchema.normalizeConfigSets(clone(value)).schemaVersion === 7; } catch { return false; }
    }
    function configSetFrom(value, initialName) {
      const checked = readSource(value);
      const source = checked.invalid ? undefined : checked.data?.ui;
      const direct = source ? configSchema.toDirectConfig(source) : configSchema.initialConfig();
      if (!source && initialName) direct.configs[0].name = initialName;
      return { ...direct, enabled: direct.enabled ?? false, limits: { ...defaultLimits, ...direct.limits } };
    }
    const CATALOG_EVENTS = ['llm/adapters-updated', 'llm/models-updated', 'settings/document-updated', 'credentials/record-updated', 'credentials/reference-updated'];
    const modelKey = model => JSON.stringify([model.provider, model.model]);
    const targetKey = target => JSON.stringify([target.provider, target.model, target.effort]);
    const targetOf = ({ provider, model, effort }) => ({ provider, model, effort });
    const archived = rows => (rows ?? []).filter(row => row.sources !== undefined).map(row => [modelKey(row), row.sources]);
    // Usage and replacement share one identity: a provider/model pair alone
    // identifies a capability, but never a replaceable reasoning selection.
    function modelUsage(preset) {
      const rows = new Map();
      const add = item => {
        const key = targetKey(item);
        if (!rows.has(key)) rows.set(key, { key, target: targetOf(item), references: [] });
        return rows.get(key);
      };
      if (preset.defaultModel) add(preset.defaultModel).isDefault = true;
      for (const role of preset.roles ?? []) role.levels.forEach((level, index) => {
        if (level.model) add(level).references.push({ role, index });
      });
      for (const target of preset.manualModels ?? []) add(target).manual = true;
      return [...rows.values()];
    }
    function replaceTarget(preset, key, replacement) {
      if (preset.defaultModel && targetKey(preset.defaultModel) === key) preset.defaultModel = targetOf(replacement);
      for (const role of preset.roles ?? []) for (const level of role.levels) {
        if (targetKey(level) === key) Object.assign(level, targetOf(replacement));
      }
      if (preset.manualModels?.some(row => targetKey(row) === key)) {
        const alreadyAdded = preset.manualModels.some(row => targetKey(row) === targetKey(replacement));
        preset.manualModels = alreadyAdded ? preset.manualModels.filter(row => targetKey(row) !== key)
          : preset.manualModels.map(row => targetKey(row) === key ? targetOf(replacement) : row);
      }
    }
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
      select(editor, slot, key, expected, viewToken) {
        return this.bind(editor, slot, this.resolve(key, editor.t), expected, viewToken);
      }
      setEffort(editor, slot, value, expected, viewToken) {
        const row = this.bound(editor.draft, slot);
        return this.bind(editor, slot, this.withEffort(row, value, editor.t), expected, viewToken);
      }
      bound(draft, slot) {
        return slot === 'defaultModel' ? draft?.defaultModel : draft?.roles?.find(row => row.id === slot.roleId)?.levels[slot.index];
      }
      bind(editor, slot, target, expected, viewToken) {
        if (!target || !editor.matchesView(viewToken ?? editor.viewToken())) return false;
        const row = this.bound(editor.draft, slot);
        if (expected !== undefined && stable(row) !== stable(expected) || !row && slot !== 'defaultModel') return false;
        return editor.edit(next => {
          if (slot === 'defaultModel') next.defaultModel = target;
          else Object.assign(this.bound(next, slot), target);
        });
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
        this.provenance = stable(archived(this.configSet.capabilities));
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
        const { invalid, mismatch, badUi, source } = this.checked;
        // Unsupported documents may contain credentials. Leave the source in the host form.
        const invalidVersion = Number.isSafeInteger(badUi?.schemaVersion) ? badUi.schemaVersion : undefined;
        const canRenameConfig = this.canRenameConfig();
        this.snapshot = { revision: this.baseRevision, status: this.host?.status, writable: this.host?.writable, draft: this.draft, configSet: this.storedDraft(), canManageConfigs: canRenameConfig && !this.renamePending, canRenameConfig, renamePending: !!this.renamePending, dirty: this.dirty, saving: this.saving, reloading: this.reloading, saved: this.saved, savedButNotLive: this.savedButNotLive, autosavePaused: this.autosavePaused, error: this.error, conflicted: this.conflicted, invalidSource: invalid, invalidVersion,
          autosaveQueued: this.autosaveTimer !== undefined, composing: this.composing,
          layerMismatch: mismatch, migrationPending: !invalid && source?.ui?.schemaVersion === 6,
          roleIssue: invalid ? sourceRoleIssue(badUi) : roleIssue(this.draft.roles),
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
        const current = next.configs.find(item => item.id === next.activeConfigId);
        for (const key of ['roles', 'defaultModel']) {
          if (this.draft[key] === undefined) delete current[key]; else current[key] = clone(this.draft[key]);
        }
        // Keep absent optional lists absent on unrelated edits.
        if (current.manualModels !== undefined || this.draft.manualModels?.length) current.manualModels = clone(this.draft.manualModels);
        if (next.capabilities !== undefined || this.draft.capabilities?.length) next.capabilities = clone(this.draft.capabilities);
        return next;
      }
      draftComplete() {
        return validDraft(this.draft) && stable(archived(this.draft.capabilities)) === this.provenance;
      }
      canRenameConfig() {
        return this.editable() && !this.dirty && !this.composing && !this.autosavePaused && !this.savedButNotLive && this.draftComplete();
      }
      canManageConfigs() { return !this.renamePending && this.canRenameConfig(); }
      availableConfigName(name, exceptId) {
        return validConfigName(name) && !this.configSet.configs.some(row => row.id !== exceptId && configName(row.name).toLowerCase() === configName(name).toLowerCase());
      }
      async changeConfigSet(update, operation = 'preset') {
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
        if (typeof copyCurrent !== 'boolean' || !this.availableConfigName(name) || this.configSet.configs.length >= 32) return Promise.resolve(false);
        return this.changeConfigSet(next => {
          let index = 1; while (next.configs.some(row => row.id === 'config-' + index)) index++;
          const id = 'config-' + index;
          const source = next.configs.find(row => row.id === next.activeConfigId);
          const fields = copyCurrent ? clone(source) : source.defaultModel ? { defaultModel: clone(source.defaultModel) } : {};
          next.configs.push({ ...fields, id, name: configName(name) });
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
          if (next.enabled && !target.defaultModel) { this.error = this.t('switchNeedsDefault'); this.publish(); return false; }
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
        if (roles.length >= MAX_ROLES) return false;
        const original = this.configSet.configs.find(row => row.id === this.configSet.activeConfigId).roles ?? [];
        const reserved = new Set([...roles, ...original].map(row => row.id));
        let index = 1; while (reserved.has('role-' + index)) index++;
        // Choose each level independently, including the very first one.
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
      addManual(target) {
        const rows = this.draft.manualModels ?? [];
        if (!targetComplete(target) || rows.length >= MAX_MANUAL || rows.some(row => targetKey(row) === targetKey(target))) return false;
        return this.edit(next => (next.manualModels ??= []).push(targetOf(target)));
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
        // also be legitimate sources; outer illegal keys keep the save not-live.
        const live = readSource(current.value);
        const effective = !live.invalid && stable(live.normalized) === stable(raw.normalized);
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
        if (stable(archived(desired.capabilities)) !== this.provenance) return false;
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
      trash: ['M4 7l16 0', 'M10 11l0 6', 'M14 11l0 6', 'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12', 'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3'],
    };
    const STYLE = [
      '.dr-root { --dr-text: var(--dsw-alias-label-primary); --dr-text-2: var(--dsw-alias-label-secondary); --dr-text-3: var(--dr-text-2); --dr-border: var(--dsw-alias-border-l2); --dr-border-soft: var(--dsw-alias-border-l1); --dr-fill: var(--dsw-alias-bg-layer-2); --dr-stroke: var(--dsw-alias-border-l1); --dr-accent: var(--dsw-alias-brand-primary); --dr-link: color-mix(in srgb, var(--dsw-alias-brand-primary) 80%, var(--dsw-alias-label-primary)); --dr-error: var(--dsw-alias-state-error-primary); --dr-hover: color-mix(in srgb, var(--dr-text) 6%, transparent); display: grid; min-width: 0; color: var(--dr-text); font-size: 14px; line-height: 1.6; }',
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
      '.dr-text-error { color: var(--dr-error); }',
      '.dr-banner { padding: 10px 14px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); color: var(--dr-text-2); }',
      '.dr-chips { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }',
      '.dr-chip { min-height: 30px; max-width: 100%; padding: 0 12px; border: 1px solid var(--dr-border); border-radius: 999px; background: transparent; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.dr-chip:hover:not(:disabled) { background: var(--dr-hover); }',
      '.dr-chip.on { border-color: transparent; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); font-weight: 500; }',
      '.dr-list { display: grid; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); overflow: hidden; }',
      '.dr-row-meta { color: var(--dr-text-2); font: 12px/1.5 monospace; overflow-wrap: anywhere; }',
      '.dr-row-chevron { margin-right: 4px; color: var(--dr-text-3); pointer-events: none; }',
      '.dr-tag { display: inline-flex; align-items: center; flex: none; padding: 0 6px; border-radius: 4px; background: var(--dr-hover); color: var(--dr-text-2); font-size: 12px; line-height: 20px; font-weight: 500; }',
      '.dr-tag-strong { background: color-mix(in srgb, var(--dr-accent) 14%, transparent); color: var(--dr-link); }',
      '.dr-role-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; min-width: 0; padding: 10px 14px; text-align: start; border: 0; background: transparent; overflow-wrap: anywhere; cursor: pointer; }',
      '.dr-role-content { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; min-width: 0; }',
      '.dr-role-row + .dr-role-row, .dr-level { border-top: 1px solid var(--dr-border-soft); }',
      '.dr-role-row:hover { background: var(--dr-hover); }',
      '.dr-role-row:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: -3px; }',
      '.dr-role-title { display: grid; flex: 1 1 124px; min-width: 0; }',
      '.dr-role-levels { overflow-wrap: anywhere; flex: 4 1 290px; min-width: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(132px, 100%), 1fr)); gap: 8px 12px; }',
      '.dr-role-cell { display: grid; align-content: start; gap: 2px; min-width: 0; font-size: 13px; }',
      '.dr-level { display: grid; gap: 8px; padding-top: 10px; min-width: 0; }',
      '.dr-level[aria-current=true] { border-inline-start: 3px solid var(--dr-accent); padding-inline-start: 12px; scroll-margin-block: 16px; }',
      '.dr-role-editor, .dr-role-editor .dr-sec-head { min-width: 0; overflow-wrap: anywhere; }',
      '.dr-role-editor .dr-textarea { min-height: 64px; }',
      '.dr-input[aria-invalid=true] { border-color: var(--dr-error); }',
      '.dr-role-editor :focus-visible, .dr-root [data-role-matrix] .dr-btn:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: 2px; }',
      '.dr-source { white-space: pre-wrap; overflow-wrap: anywhere; }',
      '.dr-review { color: var(--dsw-alias-state-warn-primary); }',
      '.dr-field { display: grid; gap: 6px; min-width: 0; }',
      '.dr-field > span { color: var(--dr-text-2); font-size: 13px; }',
      '.dr-input { width: 100%; min-width: 0; min-height: 34px; padding: 0 12px; border: 1px solid var(--dr-border); border-radius: 8px; background: var(--dsw-alias-bg-base, transparent); outline: none; }',
      'select.dr-input { padding-right: 8px; }',
      '.dr-textarea { min-height: 84px; padding: 8px 12px; resize: vertical; line-height: 1.6; }',
      '.dr-input:disabled { opacity: .55; cursor: not-allowed; }',
      '.dr-input:focus-visible, .dr-btn:focus-visible, .dr-link:focus-visible, .dr-back:focus-visible, .dr-chip:focus-visible, .dr-switch:focus-visible { outline: 2px solid var(--dr-accent); outline-offset: 2px; }',
      '.dr-card { display: grid; min-width: 0; overflow-wrap: anywhere; gap: 10px; padding: 14px 16px; border: 1px solid var(--dr-stroke); border-radius: 12px; background: var(--dr-fill); }',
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
      '.dr-footer { display: grid; gap: 6px; padding-top: 4px; border-top: 1px solid var(--dr-border-soft); }',
      '@media (prefers-reduced-motion: reduce) { .dr-root * { transition: none !important; } }'
    ].join('\n');
    const noopSubscribe = () => () => {};
    const cx = (...names) => names.filter(Boolean).join(' ');
    const routeLabel = (row, t) => [row.provider, row.model, row.effort === null ? t('noEffortLabel') : row.effort].filter(Boolean).join(' / ');
    const differentNotes = row => new Set((row.sources ?? []).map(source => source.description ?? '')).size > 1;
    const needsReview = row => !row.description && differentNotes(row);
    function icon(name, className, filled) {
      return h('svg', { className: cx('dr-i', className), viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': true, fill: filled ? 'currentColor' : 'none',
        stroke: filled ? 'none' : 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' },
        ICONS[name].map((d, index) => h('path', { key: index, d })));
    }
    function incompleteReason(state) {
      if ((state.draft.enabled || state.draft.defaultModel !== undefined) && !targetComplete(state.draft.defaultModel)) return 'incompleteDefault';
      if (state.draft.capabilities?.some(row => !validDescription(row.description))) return 'descriptionInvalid';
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
      if (state.composing) return { key: 'autosaveComposing' };
      if (state.dirty) return editor.draftComplete() ? { key: state.autosaveQueued ? 'autosavePending' : 'autosaveSuspended' }
        : { key: 'autosaveIncomplete', reason: incompleteReason(state) };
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
        state.migrationPending ? h('p', { role: 'status', className: 'dr-banner', 'data-migration': 6 }, t('migrationPending')) : null,
        state.invalidSource ? h('p', { role: 'alert', className: 'dr-hint' }, state.layerMismatch ? t('layerMismatch') : t('invalidSourceTitle') +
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
        this.snapshot = { view: 'main', newName: '', renameId: undefined, renameName: '' };
        this.subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
        this.getSnapshot = () => this.snapshot;
      }
      update(patch) { this.snapshot = { ...this.snapshot, ...patch }; for (const listener of this.listeners) listener(); }
      go(view) { this.update({ view, action: undefined, capability: undefined, role: undefined, newName: '', renameId: undefined, renameName: '', deletion: undefined }); }
      openRole(id, presetId, focusIndex, from = 'main') { this.update({ view: 'role', role: { id, presetId, focusIndex, from }, action: undefined }); }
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
      const target = state.draft.defaultModel;
      const denied = !loading && config === 'configValid' && health?.enabled && health.authorization === 'allowlist' && target && !onAllowlist(health, target);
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
    function TargetPicker({ editor, catalog, catalogState, ui, view, state, t, slot, staged, onStage, error, prefix = '' }) {
      const token = editor.viewToken(), disabled = fieldsDisabled(state);
      const bound = slot === 'defaultModel' ? state.draft.defaultModel : staged ?? state.draft.roles.find(item => item.id === slot.roleId).levels[slot.index];
      const row = bound ?? blankTarget(), model = catalog?.find(row.provider, row.model);
      const efforts = catalogEfforts(model, t), selected = row.effort !== '' && row.effort !== undefined;
      const unverified = catalogState.status !== 'ready' || catalogState.failures.some(failure => failure.id === row.provider);
      const current = () => !disabled && ui.getSnapshot() === view && editor.matchesView(token) &&
        catalog?.getSnapshot() === catalogState && catalogState.status === 'ready' && editor.draft === state.draft;
      const choose = event => {
        if (!current()) return;
        const key = event.target.value;
        if (onStage) onStage(catalog.resolve(key, t));
        else catalog.select(editor, slot, key, bound, token);
      };
      const setEffort = event => {
        if (!current()) return;
        const value = event.target.value;
        if (onStage) onStage(catalog.withEffort(row, value, t));
        else catalog.setEffort(editor, slot, value, bound, token);
      };
      const options = catalogState.groups.map(group => {
        if (catalogState.failures.some(failure => failure.id === group.id)) return null;
        const models = group.models.filter(item => usableModel(group.id, item));
        return !models.length ? null : h('optgroup', { key: group.id, label: group.name + ' (' + group.id + ')' }, models.map(item =>
          h('option', { key: item.id, value: modelKey({ provider: group.id, model: item.id }), title: group.id + ' / ' + item.id }, item.name === item.id ? item.id : item.name + ' — ' + item.id)));
      });
      const check = slot === 'defaultModel' ? slot : onStage ? 'staged' : slot.roleId + ':' + slot.index;
      const note = row.model && state.draft.capabilities?.find(entry => modelKey(entry) === modelKey(row));
      const errorId = error ? 'dr-target-error-' + check : undefined;
      return h('div', { className: 'dr-sec', 'data-model-picker': check },
        h('div', { className: 'dr-grid-2' },
          h('label', { className: 'dr-field' }, h('span', null, t('chooseModel')),
            h('select', { className: 'dr-input', 'aria-label': prefix + t('chooseModel'), disabled: disabled || catalogState.status !== 'ready',
              value: row.model ? modelKey(row) : '', onChange: choose, 'aria-invalid': !!error && !model, 'aria-describedby': errorId },
              row.model ? null : h('option', { value: '', disabled: true }, t('chooseModelPlaceholder')), options,
              row.model && !model ? h('option', { value: modelKey(row), disabled: true }, row.provider + ' / ' + row.model) : null)),
          h('label', { className: 'dr-field' }, h('span', null, t('effort')),
            h('select', { className: 'dr-input', 'aria-label': prefix + t('effort'), disabled: disabled || !model,
              value: selected ? effortKey(row.effort) : '', onChange: setEffort, 'aria-invalid': !!error && !selected, 'aria-describedby': errorId },
              h('option', { value: '', disabled: true }, t('chooseEffort')),
              efforts.map(option => h('option', { key: effortKey(option.id), value: effortKey(option.id) }, option.name + (option.id === null || option.id === option.name ? '' : ' (' + option.id + ')'))),
              selected && !efforts.some(option => option.id === row.effort) ? h('option', { value: effortKey(row.effort), disabled: true },
                (row.effort === null ? t('noEffort') : row.effort) + ' — ' + t(!model ? 'catalogUnverified' : 'unknownEffort')) : null))),
        errorId ? h('small', { id: errorId, className: 'dr-hint dr-text-error' }, t(slot === 'defaultModel' ? 'incompleteDefault' : 'invalidTarget')) : null,
        row.model && !model ? h('p', { role: 'status', className: 'dr-hint' }, t(unverified ? 'catalogUnverified' : 'catalogMissing')) : null,
        model && !selected ? h('p', { role: 'status', className: 'dr-hint' }, t('effortRequired')) : null,
        row.effort === null && efforts.some(option => option.id === null) ? h('p', { className: 'dr-hint' }, t('noReasoning')) : null,
        row.model ? h('div', { className: 'dr-hint' }, h('span', { className: 'dr-row-meta' }, routeLabel(row, t)), ' · ',
          h(TargetHealth, { row, id: check, snapshot: catalogState, t })) : null,
        note?.description ? h('p', { className: 'dr-hint' }, t('description') + ': ', note.description) : null);
    }
    // Keep focused text fields read-only during a save. A missing receipt after it ends still locks all fields.
    const textFieldsDisabled = state => state.status !== 'ready' || !state.writable || state.reloading || state.connectionReset ||
      (state.receiptUnverified && !state.saving) || state.invalidSource || state.conflicted || state.renamePending;
    const fieldsDisabled = state => state.saving || textFieldsDisabled(state);
    function RoleMatrix({ editor, ui, state, t }) {
      const { roles = [] } = state.draft;
      const viewToken = editor.viewToken(), presetId = state.configSet.activeConfigId, view = ui.getSnapshot();
      const disabled = fieldsDisabled(state) || roles.length >= MAX_ROLES;
      const add = () => {
        if (!disabled && ui.getSnapshot() === view && editor.matchesView(viewToken) && editor.addRole()) ui.openRole(editor.getSnapshot().draft.roles.at(-1).id, presetId);
      };
      const cell = (level, index) => {
        const label = routeLabel(level, t) || t('chooseModelPlaceholder');
        return h('span', { key: index, className: 'dr-role-cell', title: [level.criteria, label].filter(Boolean).join(' · ') },
          h('span', { className: 'dr-hint' }, h('span', { className: 'dr-tag dr-tag-strong' }, 'L' + (index + 1)), ' ', level.name),
          h('span', { className: targetComplete(level) ? undefined : 'dr-text-error' }, label));
      };
      return h('section', { className: 'dr-sec', 'aria-label': t('roles'), 'data-role-matrix': true },
        h('div', { className: 'dr-sec-head' },
          h('h3', { className: 'dr-sec-title' }, t('roles'), ' · ' + roles.length + '/' + MAX_ROLES),
          h(Button, { label: t('addRole'), variant: 'sm', iconName: 'plus', disabled, onClick: add })),
        h('p', { className: 'dr-hint' }, t(!roles.length ? 'rolesEmpty' : 'rolesHelp')),
        roles.length ? h('div', { className: 'dr-list' }, roles.map(role =>
          h('button', { key: role.id, type: 'button', className: 'dr-role-row', 'data-role-id': role.id, title: t('editRole'),
            'aria-label': [t('editRole'), role.name || role.id, t('levels') + ': ' + role.levels.length].join(' · '),
            onClick: () => { if (ui.getSnapshot() === view && editor.matchesView(viewToken, false)) ui.openRole(role.id, presetId); } },
            h('span', { className: 'dr-role-content' },
              h('span', { className: 'dr-role-title' }, h('strong', null, role.name || role.id), role.name ? h('span', { className: 'dr-row-meta' }, role.id) : null),
              h('span', { className: 'dr-role-levels' }, role.levels.map(cell))),
            icon('chevron', 'dr-row-chevron')))) : null);
    }
    function RolePage(props) {
      const { editor, catalog, catalogState, ui, state, view, role, t } = props;
      const viewToken = editor.viewToken(), selection = view.role;
      const focusedLevel = React.useRef(null);
      React.useEffect(() => {
        focusedLevel.current?.focus?.({ preventScroll: true });
        focusedLevel.current?.scrollIntoView?.({ block: 'center' });
      }, [selection.focusIndex, role.id]);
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
        if (edit(row => update(row.levels))) ui.openRole(role.id, selection.presetId, undefined, selection.from);
      };
      const composing = value => () => { if (writable()) editor.setComposing(value); };
      const patch = (field, index) => event => {
        const value = event.target.value;
        edit(row => {
          if (value === '' && (field === 'description' || field === 'handoff')) {
            const original = editor.configSet.configs.find(item => item.id === selection.presetId).roles?.find(item => item.id === row.id);
            if (original?.[field] === undefined) { delete row[field]; return; }
          }
          (index === undefined ? row : row.levels[index])[field] = value;
        });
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
          else if (editor.removeRole(role.id)) ui.go(selection.from);
        };
        const pending = selection.removal;
        if (pending?.token === viewToken && pending.role === role && pending.index === index) {
          return h('div', { className: 'dr-sec-actions' },
            h('span', { className: 'dr-confirm-text', role: 'alert' }, target + ' · ' + t(level ? 'removeLevelWarning' : 'removeRoleWarning')),
            h(Button, { label: t('confirmDeleteConfig'), ariaLabel: t('confirmDeleteConfig') + ' · ' + target, variant: 'danger', disabled, onClick: remove }),
            h(Button, { label: t('cancelDeleteConfig'), variant: 'sm',
              onClick: () => { if (ui.getSnapshot().role === selection) ui.openRole(role.id, selection.presetId, selection.focusIndex, selection.from); } }));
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
        ui.go(selection.from);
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
          h(CatalogPanel, { catalog, state: catalogState, blocked: disabled, t }),
          role.levels.map((level, index) => {
            const focus = selection.focusIndex === index;
            return h('div', { key: index, className: 'dr-level', role: 'group', 'aria-label': 'L' + (index + 1),
              ...(focus ? { ref: focusedLevel, tabIndex: -1, 'aria-current': true } : {}) },
              h('div', { className: 'dr-sec-head' },
                h('h4', { className: 'dr-tag dr-tag-strong' }, 'L' + (index + 1)),
                role.levels.length > 1 ? removeControl(index) : null),
              textField('levelName', 'name', 80, index),
              textField('levelCriteria', 'criteria', 500, index, 'levelCriteriaHint'),
              h(TargetPicker, { ...props, slot: { roleId: role.id, index }, prefix: 'L' + (index + 1) + ' · ', error: invalid('model', index) }));
          }),
          h('div', null, h(Button, { label: t('addLevel'), iconName: 'plus', variant: 'sm', disabled: disabled || role.levels.length >= MAX_LEVELS,
            onClick: () => { if (role.levels.length < MAX_LEVELS) changeLevels(items => items.push(blankLevel())); } }))),
        h('div', { className: 'dr-sec-actions' }, removeControl()));
    }
    function MainPage(props) {
      const { editor, catalog, catalogState, ui, t, state, view } = props;
      const viewToken = editor.viewToken(), disabled = fieldsDisabled(state), configSet = state.configSet;
      const current = () => !disabled && ui.getSnapshot() === view && editor.matchesView(viewToken);
      const switchTo = id => {
        if (!current()) return;
        Promise.resolve(editor.switchConfig(id)).then(done => { if (done && ui.getSnapshot() === view) ui.go('main'); });
      };
      const toggle = () => { if (current()) editor.edit(next => { next.enabled = !next.enabled; }); };
      const clearDefault = () => {
        if (current() && editor.draft === state.draft && !editor.draft.enabled) editor.edit(next => { delete next.defaultModel; });
      };
      const conflicts = (state.draft.capabilities ?? []).filter(needsReview).length;
      const invalidNote = (state.draft.capabilities ?? []).find(row => !validDescription(row.description));
      return h('div', { className: 'dr-page', 'data-router-view': 'main' },
        h('header', { className: 'dr-head' },
          h('div', { className: 'dr-head-top' },
            h('h2', { className: 'dr-title' }, t('title')),
            h('span', { className: 'dr-switch-row' }, t('enabled'), h(Switch, { checked: !!state.draft.enabled, label: t('enabled'), disabled, onClick: toggle }))),
          h('p', { className: 'dr-desc' }, t('workspaceIntro'))),
        h(SaveStatus, { editor, state, t }),
        h(HealthPanel, { catalog, snapshot: catalogState, state, t }),
        state.status === 'ready' && !state.invalidSource && !state.dirty && !state.receiptUnverified && !state.connectionReset && !state.draft.enabled && catalogState.health?.enabled === false ? h('p', { className: 'dr-banner' }, t('routingOff')) : null,
        state.invalidSource ? null : h('section', { className: 'dr-sec' },
          h('div', { className: 'dr-preset-select' },
            h('h3', { className: 'dr-sec-title' }, t('activeConfig')),
            h('div', { className: 'dr-chips' }, configSet.configs.map(row => h('button', { key: row.id, type: 'button', className: cx('dr-chip', row.id === configSet.activeConfigId && 'on'), 'aria-pressed': row.id === configSet.activeConfigId,
              disabled: row.id !== configSet.activeConfigId && !state.canManageConfigs,
              onClick: () => { if (row.id !== configSet.activeConfigId) switchTo(row.id); } }, row.name))),
            h('button', { type: 'button', className: 'dr-link', onClick: () => ui.go('presets') }, t('managePresetOps'))),
          h('p', { className: 'dr-hint' }, t('configSwitchHelp'))),
        state.invalidSource ? null : h('section', { className: 'dr-card', 'data-default-model': true },
          h('div', { className: 'dr-sec-head' },
            h('h3', { className: 'dr-sec-title' }, t('defaultModel')),
            !state.draft.enabled && state.draft.defaultModel ? h(Button, { label: t('clearDefault'), variant: 'sm', disabled, onClick: clearDefault }) : null),
          h('p', { className: 'dr-hint' }, t('defaultHelp')),
          h(TargetPicker, { ...props, slot: 'defaultModel', error: state.draft.enabled && !targetComplete(state.draft.defaultModel) }),
          h(CatalogPanel, { catalog, state: catalogState, blocked: disabled, t })),
        state.invalidSource ? null : h(RoleMatrix, { editor, ui, state, t }),
        state.invalidSource ? null : h('div', { className: 'dr-grid-2' },
          h('section', { className: 'dr-card' }, h('div', null, h('button', { type: 'button', className: 'dr-link', onClick: () => ui.go('usage') }, t('modelUsage'), icon('chevron'))),
            h('p', { className: 'dr-hint' }, t('usageIntro'))),
          h('section', { className: 'dr-card' }, h('div', null, h('button', { type: 'button', className: 'dr-link', onClick: () => {
            ui.go('capabilities'); if (invalidNote) ui.update({ capability: modelKey(invalidNote) });
          } }, t('capabilities'), icon('chevron'))),
            h('p', { className: 'dr-hint' }, t('capabilitiesIntro')),
            invalidNote ? h('p', { className: 'dr-hint dr-text-error' }, invalidNote.provider + ' / ' + invalidNote.model + ' · ' + t('descriptionInvalid')) : null,
            conflicts ? h('p', { className: 'dr-hint dr-review' }, t('needsReview') + ': ' + conflicts) : null)),
        h('footer', { className: 'dr-footer' },
          h('div', null, h('button', { type: 'button', className: 'dr-link', onClick: () => ui.go('advanced') }, t('advancedLink'), icon('chevron'))),
          h('p', { className: 'dr-hint' }, t('routingScope')),
          h('p', { className: 'dr-hint' }, t('sessionToolHint')),
          h('p', { className: 'dr-hint' }, t('authority')),
          h('p', { className: 'dr-hint' }, t('executionEvidence'))));
    }
    function UsagePage(props) {
      const { editor, catalog, catalogState, ui, state, view, t } = props;
      // Don't open another staged operation just before an outstanding save
      // adopts its receipt and invalidates the draft underlying the prompt.
      const draft = state.draft, token = editor.viewToken(), disabled = fieldsDisabled(state) || state.autosaveQueued;
      const rows = modelUsage(draft), manual = draft.manualModels ?? [];
      const preset = state.configSet.configs.find(row => row.id === state.configSet.activeConfigId);
      const action = view.action?.token === token && view.action.draft === draft ? view.action : undefined;
      const fresh = () => !disabled && !editor.getSnapshot().autosaveQueued && ui.getSnapshot() === view && editor.matchesView(token) && editor.draft === draft;
      const begin = (kind, key) => {
        if (fresh() && !(kind === 'add' && manual.length >= MAX_MANUAL)) ui.update({ action: { kind, key, token, draft, target: blankTarget() } });
      };
      const cancel = () => { if (ui.getSnapshot() === view) ui.update({ action: undefined }); };
      const panel = () => {
        const { target, kind, key } = action;
        const duplicate = manual.some(item => targetKey(item) === targetKey(target));
        const allowed = kind === 'remove' || targetComplete(target) && targetKey(target) !== key &&
          catalog?.withEffort(target, effortKey(target.effort), t) && (kind !== 'add' || !duplicate && manual.length < MAX_MANUAL);
        const confirm = () => {
          if (!allowed || !fresh()) return;
          if (kind !== 'remove' && (catalog.getSnapshot() !== catalogState || !catalog.withEffort(target, effortKey(target.effort), t))) return;
          const changed = kind === 'add' ? editor.addManual(target) : editor.edit(next => {
            if (kind === 'remove') next.manualModels = next.manualModels.filter(row => targetKey(row) !== key);
            else replaceTarget(next, key, target);
          });
          if (changed) cancel();
        };
        return h('div', { className: 'dr-level', 'data-usage-action': kind },
          h('p', { className: 'dr-hint' }, t(kind === 'replace' ? 'replaceHelp' : kind === 'remove' ? 'removeHelp' : 'manualHelp')),
          kind === 'remove' ? null : h(TargetPicker, { ...props, staged: target, onStage: value => {
            if (value && fresh()) ui.update({ action: { ...action, target: value } });
          } }),
          kind === 'add' && duplicate ? h('p', { className: 'dr-hint dr-text-error', role: 'alert' }, t('alreadyManual')) : null,
          kind === 'replace' && duplicate && manual.some(row => targetKey(row) === key) ? h('p', { className: 'dr-hint' }, t('manualMerge')) : null,
          h('div', { className: 'dr-sec-actions' },
            h(Button, { label: t(kind === 'add' ? 'confirmAdd' : kind === 'replace' ? 'confirmReplace' : 'confirmDeleteConfig'),
              variant: kind === 'remove' ? 'danger' : 'primary', disabled: disabled || !allowed, onClick: confirm }),
            h(Button, { label: t('cancelDeleteConfig'), variant: 'sm', onClick: cancel })));
      };
      return h('div', { className: 'dr-page', 'data-router-view': 'usage' },
        h(SubHead, { title: t('modelUsage'), desc: preset.name + ' · ' + t('usageIntro'), t, onBack: () => ui.go('main') }),
        h(SaveStatus, { editor, state, t }),
        h('section', { className: 'dr-card' },
          h('div', { className: 'dr-sec-head' }, h('h3', { className: 'dr-sec-title' }, t('manual'), ' · ' + manual.length + '/' + MAX_MANUAL),
            h(Button, { label: t('addManual'), iconName: 'plus', variant: 'sm', disabled: disabled || !!action || manual.length >= MAX_MANUAL,
              onClick: () => { if (!action) begin('add'); } })),
          h(CatalogPanel, { catalog, state: catalogState, blocked: disabled, t }),
          action?.kind === 'add' ? panel() : h('p', { className: 'dr-hint' }, t('manualHelp'))),
        !rows.length ? h('p', { className: 'dr-hint' }, t('usageEmpty')) : null,
        rows.map(({ key, target, references, isDefault, manual }) => h('section', { key, className: 'dr-card', 'data-usage-target': key },
          h('div', { className: 'dr-sec-head' }, h('h3', { className: 'dr-sec-title' }, routeLabel(target, t)),
            h('div', { className: 'dr-sec-actions' }, isDefault ? h('span', { className: 'dr-tag dr-tag-strong' }, t('defaultBadge')) : null,
              manual ? h('span', { className: 'dr-tag' }, t('manual')) : null)),
          h(TargetHealth, { row: target, id: key, snapshot: catalogState, t }),
          references.length ? h('ul', { className: 'dr-list-plain' }, references.map(({ role, index }) =>
            h('li', { key: role.id + ':' + index }, h('button', { type: 'button', className: 'dr-link',
              onClick: () => { if (ui.getSnapshot() === view && editor.matchesView(token, false) && editor.draft === draft) ui.openRole(role.id, preset.id, index, 'usage'); } },
              [role.name || role.id, 'L' + (index + 1), role.levels[index].name].filter(Boolean).join(' · '), icon('chevron'))))) : null,
          action?.key === key ? panel() : h('div', { className: 'dr-sec-actions' },
            h(Button, { label: t('replace'), ariaLabel: t('replace') + ' · ' + routeLabel(target, t), variant: 'sm', disabled: disabled || !!action,
              onClick: () => { if (!action) begin('replace', key); } }),
            manual ? h(Button, { label: t('remove'), ariaLabel: t('remove') + ' · ' + routeLabel(target, t), variant: 'danger', disabled: disabled || !!action,
              onClick: () => { if (!action) begin('remove', key); } }) : null))));
    }
    function CapabilitiesPage({ editor, catalog, catalogState, ui, state, view, t }) {
      const token = editor.viewToken(), draft = state.draft, library = draft.capabilities ?? [];
      const models = new Map(), usage = new Map();
      const add = row => {
        const key = modelKey(row);
        if (!models.has(key)) models.set(key, { provider: row.provider, model: row.model });
        return key;
      };
      for (const { target } of modelUsage(draft)) add(target);
      for (const preset of state.configSet.configs) for (const { target } of modelUsage(preset)) {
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
      const unresolved = library.filter(needsReview);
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
          } else if (text === '' && rows[index].sources === undefined && !editor.configSet.capabilities?.some(row => modelKey(row) === key)) {
            // Undo a draft-only note without deleting a saved or archived row.
            rows.splice(index, 1);
          } else rows[index].description = text;
        });
      };
      return h('div', { className: 'dr-page', 'data-router-view': 'capabilities' },
        h(SubHead, { title: t('capabilities'), desc: t('capabilitiesIntro'), t, onBack: () => ui.go('main') }),
        h(SaveStatus, { editor, state, t }),
        invalidNotes.length ? h('div', { role: 'alert', className: 'dr-banner', 'data-invalid-notes': true },
          h('p', { className: 'dr-hint dr-text-error' }, t('fixNote')),
          h('div', { className: 'dr-sec-actions' }, invalidNotes.map(row => h('button', { key: modelKey(row), type: 'button', className: 'dr-link',
            onClick: () => select(modelKey(row)) }, label(row))))) : null,
        unresolved.length ? h('div', { className: 'dr-banner' }, h('p', { className: 'dr-hint' }, t('sourceConflict')),
          h('div', { className: 'dr-sec-actions' }, unresolved.map(row => h('button', { key: modelKey(row), type: 'button', className: 'dr-link',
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
        existing?.sources?.length ? h('section', { className: 'dr-card', 'data-archived-sources': true },
          h('h3', { className: 'dr-sec-title' }, t('archivedNotes')),
          h('p', { className: 'dr-hint' }, t('archiveHelp')),
          differentNotes(existing) ? h('p', { className: 'dr-hint dr-review' }, t('differentNotes')) : null,
          existing.sources.map(source => h('div', { className: 'dr-level', key: JSON.stringify([source.presetId, source.id]) },
            h('p', { className: 'dr-row-meta' }, [source.presetName + ' (' + source.presetId + ')', source.name + ' (' + source.id + ')', source.effort ?? t('noEffortLabel')].join(' · ')),
            h('p', { className: 'dr-source' }, source.description || t('emptyNote'))))) : null);
    }
    function PresetsPage({ editor, ui, t, state, view }) {
      const viewToken = editor.viewToken();
      const configSet = state.configSet;
      const canManage = state.canManageConfigs;
      const name = view.newName;
      const createReady = canManage && configSet.configs.length < 32 && editor.availableConfigName(name);
      const act = done => { if (done && ui.getSnapshot() === view) ui.update({ newName: '', renameId: undefined, renameName: '', deletion: undefined }); };
      const create = copyCurrent => () => { if (createReady && editor.matchesView(viewToken)) Promise.resolve(editor.createConfig(name, copyCurrent)).then(act); };
      const rename = (value, id) => {
        if (!editor.matchesView(viewToken) || ui.getSnapshot().renameId !== id) return;
        ui.update({ renameName: value });
        editor.scheduleRename(value, id);
      };
      // A preset id may be reused. Bind the prompt and the eventual click to
      // both named rows and to the originating connection and host revision.
      const activeRow = configSet.configs.find(row => row.id === configSet.activeConfigId);
      const identity = row => stable([viewToken, activeRow, row]);
      const fresh = () => canManage && ui.getSnapshot() === view && editor.matchesView(viewToken);
      const remove = row => () => {
        if (fresh() && view.deletion === identity(row)) Promise.resolve(editor.deleteConfig(row.id, true)).then(act);
      };
      const switchTo = id => () => { if (editor.matchesView(viewToken)) Promise.resolve(editor.switchConfig(id)).then(done => { if (done) ui.go('main'); }); };
      const beginRename = row => () => { if (fresh()) ui.update({ renameId: row.id, renameName: row.name, deletion: undefined }); };
      const rows = configSet.configs.map(row => {
        const active = row.id === configSet.activeConfigId;
        const defaultName = row.defaultModel && routeLabel(row.defaultModel, t);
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
            active ? null : h(Button, { label: t('switchConfig'), variant: 'sm', disabled: !canManage, onClick: switchTo(row.id) }),
            active ? h(Button, { label: t('renameConfig'), variant: 'sm', disabled: !canManage, onClick: beginRename(row) }) : null,
            active || configSet.configs.length <= 1 ? null : h(Button, { label: t('deleteConfig'), ariaLabel: t('deleteConfig') + ' ' + row.name, variant: 'sm', disabled: !canManage,
              onClick: () => { if (fresh()) ui.update({ deletion: identity(row), renameId: undefined }); } }));
        }
        return h('div', { key: row.id, className: 'dr-preset-row', 'data-preset-row': row.id },
          h('div', { className: 'dr-preset-info' },
            h('span', { className: 'dr-preset-name' }, row.name, active ? h('span', { className: 'dr-tag dr-tag-strong' }, t('configActiveBadge')) : null),
            h('span', { className: 'dr-preset-meta' }, modelUsage(row).length + ' ' + t('modelsUnit') + ' · ' + (defaultName ? t('defaultBadge') + ' ' + defaultName : t('noDefault')))),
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
      const catalogState = React.useSyncExternalStore(catalog?.subscribe ?? noopSubscribe, catalog?.getSnapshot ?? (() => emptyCatalog), catalog?.getSnapshot ?? (() => emptyCatalog));
      const root = React.useRef(null);
      React.useEffect(() => { if (view.role?.focusIndex === undefined) root.current?.scrollIntoView?.({ block: 'start' }); }, [view.view]);
      const shared = { editor, catalog, catalogState, ui, t, state, view };
      const role = view.view === 'role' && !state.invalidSource && view.role?.presetId === state.configSet.activeConfigId &&
        state.draft.roles?.find(item => item.id === view.role.id);
      const page = state.invalidSource ? h(MainPage, shared)
        : role ? h(RolePage, { ...shared, role })
        : view.view === 'usage' ? h(UsagePage, shared)
        : view.view === 'capabilities' ? h(CapabilitiesPage, shared)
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
