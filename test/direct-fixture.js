export const target = (model, effort = null, provider = 'p') => ({ provider, model, effort });

export const role = (name = 'Review', model = target('m'), id = 'review') => ({
  id, name, levels: [{ name: 'Routine', criteria: 'Small changes', ...model }]
});

// Independent storage fixture: expected CAS writes never use the client serializer.
export function singlePreset({ enabled = false, limits, defaultModel, manualModels, roles, capabilities }, name = 'Default preset') {
  const optional = value => Object.fromEntries(Object.entries(value)
    .filter(([, item]) => item !== undefined).map(([key, item]) => [key, structuredClone(item)]));
  return {
    schemaVersion: 7, enabled, activeConfigId: 'config-1', ...optional({ limits, capabilities }),
    configs: [{ id: 'config-1', name, ...optional({ defaultModel, manualModels, roles }) }]
  };
}
