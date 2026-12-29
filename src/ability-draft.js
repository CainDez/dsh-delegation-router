// This module has no access to settings, history, credentials or a Session.
// Only the controller can authorize targets and a user-selected generator.
const messages = {
  INVALID_DRAFT_REQUEST: 'Expected 1–512 exact model targets and an optional exact generator.',
  DRAFT_METADATA: 'No matching model specifications, or metadata lookup failed. No generation was attempted.',
  DRAFT_PREPARE: 'Could not prepare the exact selected generator. No generation was attempted.',
  DRAFT_AUTHORIZATION: 'Generation authorization could not be confirmed. No generation was attempted.',
  DRAFT_GENERATION: 'The selected generator did not complete successfully. No retry or substitution was attempted.',
  DRAFT_OUTPUT: 'The generator returned invalid or incomplete draft selections. No retry was attempted.',
  DRAFT_TIMEOUT: 'Ability draft generation timed out. No retry was attempted.',
  ABORTED: 'Ability draft generation was cancelled. No retry was attempted.',
};

function check(valid) {
  if (!valid) throw new TypeError('Invalid draft data');
}

function line(value, max = 200) {
  check(typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value));
  return value;
}

// Select own data fields, never spread an adapter response or evaluate getters.
function field(record, key) {
  check(record && typeof record === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(record)));
  const entry = Object.getOwnPropertyDescriptor(record, key);
  if (!entry) return undefined;
  check(entry.enumerable && Object.hasOwn(entry, 'value'));
  return entry.value;
}

function list(array, max, project) {
  check(Array.isArray(array) && Object.getPrototypeOf(array) === Array.prototype &&
    array.length > 0 && array.length <= max && Reflect.ownKeys(array).length === array.length + 1);
  return Array.from({ length: array.length }, (_, i) => {
    const entry = Object.getOwnPropertyDescriptor(array, i);
    check(entry?.enumerable && Object.hasOwn(entry, 'value'));
    return project(entry.value);
  });
}

function target(value) {
  const provider = line(field(value, 'provider')), model = line(field(value, 'model'));
  const effort = field(value, 'effort');
  check(Reflect.ownKeys(value).length === 3 && effort !== 'default');
  return { provider, model, effort: effort === null ? null : line(effort) };
}

function groupTargets(targets) {
  const groups = new Map();
  for (const { provider, model, effort } of list(targets, 512, target)) {
    const key = JSON.stringify([provider, model]);
    if (!groups.has(key)) groups.set(key, { provider, model, efforts: new Set() });
    const group = groups.get(key);
    check(!group.efforts.has(effort));
    group.efforts.add(effort);
  }
  return [...groups.values()];
}

function modalities(value) {
  const inputs = list(value, 2, item => item);
  check(inputs.every(item => item === 'text' || item === 'image') && new Set(inputs).size === inputs.length);
  return inputs;
}

function tokens(value) {
  check(Number.isSafeInteger(value) && value > 0);
  return value;
}

function verifyEfforts(reasoning, selected) {
  if (reasoning === undefined) {
    check(selected.size === 1 && selected.has(null));
    return [];
  }
  const ids = list(field(reasoning, 'efforts'), 512, item => line(field(item, 'id')));
  const advertised = new Set(ids), defaultId = field(reasoning, 'defaultEffort');
  check(advertised.size === ids.length && !advertised.has('default') &&
    (defaultId === undefined || advertised.has(defaultId)));
  for (const effort of selected) check(advertised.has(effort));
  return ids;
}

// Only public structured facts from LlmResolvedModelInfo. Names, descriptions,
// badges and even custom effort ids may contain private or instruction-like text.
function project(group, info, index) {
  check(field(info, 'provider') === group.provider && field(info, 'id') === group.model);
  const spec = { id: 'm' + (index + 1) };
  const inputs = field(info, 'inputModalities'), context = field(info, 'context');
  const output = field(info, 'defaultMaxTokens');
  if (inputs !== undefined) spec.inputModalities = modalities(inputs);
  if (context !== undefined) spec.contextWindow = tokens(field(context, 'contextWindow'));
  if (output !== undefined) spec.defaultMaxTokens = tokens(output);
  const ids = verifyEfforts(field(info, 'reasoning'), group.efforts);
  if (ids.length) spec.reasoningEffortCount = ids.length;
  const standard = ids.every(id => /^(none|off|minimal|low|medium|high|xhigh|max)$/.test(id));
  return { spec, labels: standard ? ids : undefined };
}

// The model selects a *test hypothesis*, not free text. Nothing it returns is
// copied to a capability, a source citation, a prompt, or an executable action.
const hypotheses = {
  zh: {
    extract: '可用给定文本验证结构化字段提取。',
    compare: '可用多段文本验证信息一致性核对。',
    visual: '可用图表样例验证图中信息读取。',
    constraints: '可用带多项约束的文本任务验证条件核对。',
    unknown: '依据不足，专项能力未知。',
  },
  en: {
    extract: 'Try extracting structured fields from a sample text.',
    compare: 'Try checking several passages for inconsistencies.',
    visual: 'Try reading values from a sample chart.',
    constraints: 'Try checking a text task against multiple constraints.',
    unknown: 'Insufficient evidence to suggest a specific task.',
  },
};

function render({ provider, model }, { spec, labels }, selection, language) {
  const en = language === 'en', facts = [], sources = ['provider', 'id'];
  const { inputModalities: inputs, contextWindow, defaultMaxTokens, reasoningEffortCount } = spec;
  if (inputs) {
    facts.push(en ? 'inputs: ' + inputs.join(', ') : '输入：' + inputs.map(item => item === 'text' ? '文本' : '图像').join('、'));
    sources.push('inputModalities');
  }
  if (contextWindow) {
    facts.push((en ? 'context window: ' : '上下文窗口：') + contextWindow + ' tokens');
    sources.push('context.contextWindow');
  }
  if (defaultMaxTokens) {
    facts.push((en ? 'default output cap: ' : '默认输出上限：') + defaultMaxTokens + ' tokens');
    sources.push('defaultMaxTokens');
  }
  if (reasoningEffortCount) {
    facts.push(en ? 'reasoning levels: ' + (labels?.join(', ') ?? reasoningEffortCount) :
      '可配置推理档位：' + (labels?.join('、') ?? `${reasoningEffortCount} 档`));
    sources.push('reasoning.efforts[].id');
  }
  let generated = en ? `DSH metadata: ${facts.join('; ') || 'model identity only; specifications unknown'}.` :
    `DSH 元数据：${facts.join('；') || '仅确认模型标识，能力规格未知'}。`;
  let basis = en ? `DSH llm.resolveModelInfo: ${sources.join(', ')}.` : `DSH llm.resolveModelInfo：${sources.join('、')}。`;
  if (selection !== undefined) {
    generated += (en ? ' AI hypothesis (untested): ' : ' AI 推断（未实测）：') + hypotheses[language][selection];
    basis += en ? ' AI assistance limited to selecting a test scenario.' : ' AI 仅辅助选择待验证场景。';
  }
  return { provider, model, generated: line(generated, 1000), basis: line(basis, 500) };
}

const system = '仅依据输入规格，为每个编号选择一项值得实测的任务，不断言能力、价格、跑分或来源。' +
  'extract=文本字段提取，compare=多段文本核对，visual=图表读取，constraints=多条件核对，unknown=依据不足。' +
  '仅返回 JSON 二维数组，每行 [编号,该编号的 options 中的一个值]，如 [["m1","unknown"]]。每个编号恰好一次。';

function choices({ spec }) {
  const options = ['unknown'];
  if (spec.inputModalities?.includes('text')) {
    options.push('extract', 'compare');
    if (spec.reasoningEffortCount) options.push('constraints');
  }
  if (spec.inputModalities?.includes('image')) options.push('visual');
  return { ...spec, options };
}

function parseSelections(text, rows) {
  const parsed = JSON.parse(text);
  check(Array.isArray(parsed) && parsed.length === rows.length);
  const options = new Map(rows.map(row => [row.id, row.options])), selected = new Map();
  for (const pair of parsed) {
    check(Array.isArray(pair) && pair.length === 2);
    const [id, choice] = pair;
    check(options.get(id)?.includes(choice) && !selected.has(id));
    selected.set(id, choice);
  }
  return rows.map(row => selected.get(row.id));
}

// DSH permits delta-only streams. A block-end is the complete block, not a
// second copy to append. Never ingest reasoning, tool calls or provider errors.
async function readSelections(stream, active, onAbort) {
  const blocks = new Map();
  let finish, characters = 0, chunks = 0;
  for await (const chunk of stream) {
    active();
    check(!finish && ++chunks <= 65536);
    const type = field(chunk, 'type');
    if (type === 'finish') {
      finish = field(field(chunk, 'reason'), 'kind');
      if (finish === 'aborted') onAbort();
      check(finish === 'stop');
      continue;
    }
    if (type === 'usage') continue;
    const index = field(chunk, 'index');
    check(Number.isSafeInteger(index) && index >= 0);
    const end = type === 'block-end', start = type === 'block-start';
    const part = end ? field(chunk, 'block') : chunk;
    const kind = start ? field(chunk, 'blockType') : end ? field(part, 'type') :
      type === 'text-delta' ? 'text' : type === 'reasoning-delta' ? 'reasoning' : undefined;
    check(kind === 'text' || kind === 'reasoning');
    const block = blocks.get(index) ?? { kind, text: '' };
    check(!block.closed && block.kind === kind && !(start && blocks.has(index)));
    blocks.set(index, block);
    if (!start && kind === 'text') {
      const text = field(part, 'text');
      check(typeof text === 'string' && (characters += text.length) <= 65536);
      if (end) check(!block.text || block.text === text);
      block.text = end ? text : block.text + text;
    }
    block.closed = end;
  }
  check(finish);
  return [...blocks.values()].map(block => block.text).join('');
}

function prepareOptions(prepared, config, rows, signal) {
  const actual = field(prepared, 'config');
  check(Reflect.ownKeys(actual).length === Object.keys(config).length &&
    Object.keys(config).every(key => field(actual, key) === config[key]));
  const inputs = field(prepared, 'inputModalities');
  if (inputs !== undefined) check(modalities(inputs).includes('text'));
  const content = Object.freeze([Object.freeze({ type: 'text', text: JSON.stringify(rows) })]);
  return Object.freeze({ ...config, signal, system, messages: Object.freeze([Object.freeze({ role: 'user', content })]) });
}

/** Build an atomic, detached draft batch. The owner must explicitly confirm it elsewhere. */
export async function buildAbilityDrafts({ llm, targets, generator, signal, timeoutMs = 60000, beforeGenerate, language = 'zh' }) {
  let stage = 'INVALID_DRAFT_REQUEST', stopped, timer, cancel, unsubscribe;
  const controller = new AbortController();
  const cancelled = new Promise((_, reject) => {
    cancel = code => {
      if (stopped) return;
      stopped = code;
      reject();
      controller.abort(); // never forward the caller's arbitrary abort reason
    };
  });
  const onAbort = () => cancel('ABORTED');
  const run = async () => {
    check(language === 'zh' || language === 'en');
    check(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 600000);
    check(signal === undefined || signal instanceof AbortSignal);
    const deadline = performance.now() + timeoutMs;
    const active = () => {
      if (performance.now() >= deadline) cancel('DRAFT_TIMEOUT');
      controller.signal.throwIfAborted();
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      unsubscribe = () => signal.removeEventListener('abort', onAbort);
      if (signal.aborted) onAbort();
    }
    timer = setTimeout(() => cancel('DRAFT_TIMEOUT'), timeoutMs);
    active();
    const groups = groupTargets(targets), rows = [];
    const chosen = generator === undefined ? undefined : target(generator);
    check(beforeGenerate === undefined || typeof beforeGenerate === 'function');
    stage = 'DRAFT_METADATA';
    for (const group of groups) {
      active();
      const info = await llm.resolveModelInfo(group.provider, group.model, controller.signal);
      active();
      rows.push(project(group, info, rows.length));
    }
    let selections;
    if (chosen) {
      const data = rows.map(choices);
      check(data.some(row => row.options.length > 1));
      stage = 'DRAFT_PREPARE';
      const config = Object.freeze({ provider: chosen.provider, model: chosen.model,
        ...(chosen.effort === null ? {} : { reasoningEffort: chosen.effort }), maxTokens: 2048 + 16 * data.length });
      active();
      const prepared = await llm.prepareCall(config, controller.signal, (controls, model) => {
        // Null means no selectable effort, not a route that gained efforts but
        // advertises no default. Recheck in the registration bound to dispatch.
        check(field(model, 'provider') === chosen.provider && field(model, 'id') === chosen.model);
        verifyEfforts(field(model, 'reasoning'), new Set([chosen.effort]));
        return controls;
      });
      active();
      const options = prepareOptions(prepared, config, data, controller.signal);
      const stream = field(prepared, 'stream');
      check(typeof stream === 'function');
      stage = 'DRAFT_AUTHORIZATION';
      const authorized = beforeGenerate?.();
      if (authorized instanceof Promise) authorized.catch(() => {});
      check(authorized === undefined || authorized === true);
      active(); // no await between the authorization check and one-shot dispatch
      stage = 'DRAFT_GENERATION';
      const text = await readSelections(stream.call(prepared, options), active, onAbort);
      active();
      stage = 'DRAFT_OUTPUT';
      selections = parseSelections(text, data);
    }
    const drafts = groups.map((group, i) => render(group, rows[i], selections?.[i], language));
    active();
    return { drafts };
  };
  try {
    // Release callers even if a metadata lookup, preparation or iterator ignores abort.
    return await Promise.race([run(), cancelled]);
  } catch {
    const code = stopped ?? stage;
    controller.abort();
    throw Object.assign(new Error(messages[code]), { code, ...(code === 'ABORTED' ? { name: 'AbortError' } : {}) });
  } finally {
    clearTimeout(timer);
    unsubscribe?.();
  }
}
