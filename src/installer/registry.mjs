import { createAutostartComponent } from './components/autostart.mjs';
import { createGatewayComponent } from './components/gateway.mjs';
import { createIdeComponent } from './components/ide.mjs';
import { createPatchComponent } from './components/patch.mjs';
import { createPluginComponent } from './components/plugin.mjs';
import { createProxyComponent } from './components/proxy.mjs';

export const COMPONENT_ORDER = Object.freeze([
  'plugin',
  'patch',
  'gateway',
  'proxy',
  'ide',
  'autostart',
]);

export function createComponentRegistry(overrides = {}) {
  const defaults = [
    createPluginComponent(overrides.plugin),
    createPatchComponent(overrides.patch),
    createGatewayComponent(overrides.gateway),
    createProxyComponent(overrides.proxy),
    createIdeComponent(overrides.ide),
    createAutostartComponent(overrides.autostart),
  ];

  const map = new Map();
  for (const comp of defaults) {
    map.set(comp.id, comp);
  }
  return map;
}

export function resolveInstallOrder(requested = COMPONENT_ORDER, registry = createComponentRegistry()) {
  const list = Array.isArray(requested) && requested.length > 0 ? requested : COMPONENT_ORDER;
  const visited = new Set();
  const visiting = new Set();
  const ordered = [];

  const visit = (id) => {
    if (!registry.has(id)) {
      const err = new Error(`UNKNOWN_COMPONENT: "${id}" is not registered in installer registry`);
      err.code = 'UNKNOWN_COMPONENT';
      throw err;
    }
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      const err = new Error(`CYCLIC_DEPENDENCY: Cycle detected involving "${id}"`);
      err.code = 'CYCLIC_DEPENDENCY';
      throw err;
    }
    visiting.add(id);
    const comp = registry.get(id);
    for (const dep of comp.dependencies || []) {
      visit(dep);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(comp);
  };

  for (const id of list) {
    visit(id);
  }
  return ordered;
}

export function resolveUninstallOrder(requested = COMPONENT_ORDER, registry = createComponentRegistry()) {
  const list = Array.isArray(requested) && requested.length > 0 ? requested : COMPONENT_ORDER;
  const selected = new Set(list);
  for (const id of selected) {
    if (!registry.has(id)) {
      const err = new Error(`UNKNOWN_COMPONENT: "${id}" is not registered in installer registry`);
      err.code = 'UNKNOWN_COMPONENT';
      throw err;
    }
  }

  // Topological sort of the full graph, then reverse and filter so dependents always
  // tear down before dependencies (e.g., autostart -> patch, gateway -> plugin, ide -> proxy).
  const fullForward = resolveInstallOrder(Array.from(registry.keys()), registry);
  return fullForward.filter((comp) => selected.has(comp.id)).reverse();
}
