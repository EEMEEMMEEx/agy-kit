import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import inspector from 'node:inspector';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hydrateClosureScope } from '../lib/native-host.mjs';

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const bindingsSource = readFileSync(join(pluginDir, 'lib', 'native-bindings.js'), 'utf8');

test('native-bindings resolves all required bindings from __agyClosureScope when main.js is IIFE-wrapped (Antigravity 2.39.0+)', () => {
  const Sy = () => null;
  Sy.displayName = 'CompactTooltipBaseUi';
  const protoModule = { CascadeConfigSchema: { typeName: 'CascadeConfig' } };
  const annModule = { ConversationAnnotationsSchema: { typeName: 'ConversationAnnotations' } };
  const Kc = x => x;

  const closureScope = Object.create(null);
  Object.assign(closureScope, {
    HC: () => ({ defaultOpen: 1, matchTriggerWidth: 1, disableMobileSheet: 1 }),
    IC: () => ({ startDragTracking: 1, tag: 'popover-trigger-element', asChild: 1 }),
    JC: function LQ({ arrowNavigable: l, matchTriggerWidth: k, collisionAvoidance: n }) { const y = { contentRef: {} }; y.contentRef.current = l || k || n; return y; },
    KC: () => ({ asChild: 1, isMobile: 1, setIsOpen: 1 }),
    GC: () => ({ tooltipPlace: 1, secondaryAction: 1, tag: 'main-row-trigger' }),
    Uy: () => ({ paddingClassName: 1, computedAriaLabel: 1, asChild: 1 }),
    XP: () => ({ onCheckedChange: 1, desc: 'aria-describedby', role:"switch" }),
    UP: ({label: a}) => ({ rightElement: a, extraContent: 1, descriptionId: 1 }),
    TP: () => 'agy-card bg-transparent rounded-xl border border-border overflow-hidden divide-y divide-border',
    VP: () => ({ headerRight: 1, defaultCollapsed: 1, forceExpanded: 1 }),
    dq: ({name: a}) => ({ cls: 'google-symbols', kind: 'Icon', a }),
    k0: ({trigger: a}) => ({ triggerVisible: a, onCollapseComplete: 1, defaultExpanded: 1 }),
    Sy,
    kT: () => ({ ownsHighlight: 1, onHighlightExit: 1, onSearchQueryChange: 1 }),
    lT: () => ({ asChild: 1, openOnHover: 1, closeDelay: 1, attr: "data-no-drag" }),
    mT: () => ({ collisionBoundary: 1, pad: 1, alignOffset: 1, keepMounted: 1 }),
    nT: () => ({ highlighted: 1, selected: 1, action: 1, description: 1, managedHighlight: 1 }),
    HU: s => s.sourceTrajectoryStepInfo?.stepIndex,
    Kc,
    segmentFn: () => ({ getStepRendererConfig: 1, hasBeenCollapsed: 1, leadingSteps: 1 }),
    menuFn: function VId(a,{onRenameClick:b}) { return { b, onRestoreClick: 1, onCreateGroup: 1 }; },
    M: protoModule,
    MAlias: protoModule,
    YF: annModule,
    YFAlias: annModule,
    Wb: x => { const o = Object.create(null); o.$typeName=x.members+'oneof'; return o; },
    IJ: s => { const x = {}; x._dirtyElements=1; x._dirtyLeaves=1; x._parsed=!0; return JSON.parse(s); },
    LN: s => JSON.stringify({ version:1, singleParagraph: s, type:"root" }),
  });

  const ctx = vm.createContext({
    React: {},
    createFileRoute: () => opts => opts,
    __agyClosureScope: closureScope,
  });
  // Put resolveFn inside __agyClosureScope with exact matcher literal checkpointConfig=void 0
  vm.runInContext(
    `__agyClosureScope.resolveFn = function(checkpointConfig=void 0){ const x=Kc(M.CascadeConfigSchema, checkpointConfig); return { lookupCustomModelInfo: x, customModelInfoOverride: 1 }; };`,
    ctx
  );
  vm.runInContext(bindingsSource, ctx);

  const resolved = ctx.__agyResolveNativeBindings(['HC', 'M', 'resolveFn']);
  assert.equal(resolved.names.HC, 'HC');
  assert.equal(resolved.names.Sy, 'Sy');
  assert.ok(['M', 'MAlias'].includes(resolved.names.I));
  assert.equal(resolved.bindings.I, protoModule);
  assert.equal(resolved.bindings.YF, annModule);
  assert.equal(resolved.names.tc, 'Kc');
  assert.equal(resolved.bindings.tc, Kc);
  assert.equal(resolved.names.menu, 'menuFn');

  // Antigravity 2.41.3 exposes the tooltip as a memo wrapper named CompactTooltip.
  // Keep accepting the older plain-function displayName for older Hub builds.
  closureScope.Sy = {
    $$typeof: Symbol.for('react.memo'),
    displayName: 'CompactTooltip',
    type: function CompactTooltipInner() { return null; },
  };
  const resolvedRenamed = ctx.__agyResolveNativeBindings(['HC', 'M', 'resolveFn']);
  assert.equal(resolvedRenamed.names.Sy, 'Sy');
  assert.equal(resolvedRenamed.bindings.Sy, closureScope.Sy);
});

test('hydrateClosureScope extracts IIFE closure variables via V8 CDP and releases object group', async () => {
  const session = new inspector.Session();
  session.connect();
  const releasedGroups = [];
  const client = {
    send(method, params = {}) {
      if (method === 'Runtime.releaseObjectGroup') releasedGroups.push(params.objectGroup);
      return new Promise((resolve, reject) =>
        session.post(method, params, (err, res) => (err ? reject(err) : resolve(res)))
      );
    },
  };

  try {
    await client.send('Runtime.evaluate', {
      expression: `(function(){
        'use strict';
        const hiddenSchema = { CascadeConfigSchema: { ok: 239 } };
        function hiddenWidget() { return hiddenSchema; }
        function consumer() { return hiddenWidget(); }
        function routeFactory(path) { return path; }
        globalThis.__testIifeCreateFileRoute = routeFactory;
        globalThis.__testIifeKeep = [consumer];
      }).call(this);`,
    });

    const result = await hydrateClosureScope(client, {
      probeExpressions: ['globalThis.__testIifeCreateFileRoute'],
      chunkSize: 1,
    });
    assert.equal(result.hydrated, true);
    assert.ok(result.count >= 2);
    assert.equal(releasedGroups.length, 1);

    const check = await client.send('Runtime.evaluate', {
      expression: `({
        hasWidget: typeof globalThis.__agyClosureScope?.hiddenWidget === 'function',
        schemaOk: globalThis.__agyClosureScope?.hiddenSchema?.CascadeConfigSchema?.ok === 239
      })`,
      returnByValue: true,
    });
    assert.deepEqual(check.result.value, { hasWidget: true, schemaOk: true });

    // Non-IIFE global function with no closure scope returns hydrated=false cleanly
    await client.send('Runtime.evaluate', {
      expression: 'globalThis.__testPlainRouteFactory = function(p){ return p; };',
    });
    const plain = await hydrateClosureScope(client, {
      probeExpressions: ['globalThis.__testPlainRouteFactory'],
    });
    assert.deepEqual(plain, { hydrated: false, count: 0 });
  } finally {
    await client.send('Runtime.evaluate', {
      expression: 'delete globalThis.__testIifeCreateFileRoute; delete globalThis.__testIifeKeep; delete globalThis.__testPlainRouteFactory; delete globalThis.__agyClosureScope;',
    }).catch(() => {});
    session.disconnect();
  }
});

test('native-bindings disambiguates Antigravity 2.43.0 UP wrapper and matches localized sidebarItems', () => {
  const Sy = () => null;
  Sy.displayName = 'CompactTooltip';
  const protoModule = { CascadeConfigSchema: { typeName: 'CascadeConfig' } };
  const annModule = { ConversationAnnotationsSchema: { typeName: 'ConversationAnnotations' } };
  const Kc = x => x;
  const xW = ({label: a}) => ({ rightElement: a, extraContent: 1, descriptionId: 1, badgeTestId: 'settings-row-badge' });
  const QJc = ({label: a}) => ({ rightElement: a, extraContent: 1, descriptionId: 1, placeholder: '' });
  const s0d = args => ({
    onlyShowFirstFewConvos: args?.onlyShowFirstFewConvos,
    item: { type: 'show-more', id: `show-more-${args?.id}`, label: 'localized' },
  });

  const closureScope = Object.create(null);
  Object.assign(closureScope, {
    HC: () => ({ defaultOpen: 1, matchTriggerWidth: 1, disableMobileSheet: 1 }),
    IC: () => ({ startDragTracking: 1, tag: 'popover-trigger-element', asChild: 1 }),
    JC: function LQ({ arrowNavigable: l, matchTriggerWidth: k, collisionAvoidance: n }) { const y = { contentRef: {} }; y.contentRef.current = l || k || n; return y; },
    KC: () => ({ asChild: 1, isMobile: 1, setIsOpen: 1 }),
    GC: () => ({ tooltipPlace: 1, secondaryAction: 1, tag: 'main-row-trigger' }),
    Uy: () => ({ paddingClassName: 1, computedAriaLabel: 1, asChild: 1 }),
    XP: () => ({ onCheckedChange: 1, desc: 'aria-describedby', role:"switch" }),
    QJc,
    xW,
    s0d,
    TP: () => 'agy-card bg-transparent rounded-xl border border-border overflow-hidden divide-y divide-border',
    VP: () => ({ headerRight: 1, defaultCollapsed: 1, forceExpanded: 1 }),
    dq: ({name: a}) => ({ cls: 'google-symbols', kind: 'Icon', a }),
    k0: ({trigger: a}) => ({ triggerVisible: a, onCollapseComplete: 1, defaultExpanded: 1 }),
    Sy,
    kT: () => ({ ownsHighlight: 1, onHighlightExit: 1, onSearchQueryChange: 1 }),
    lT: () => ({ asChild: 1, openOnHover: 1, closeDelay: 1, attr: "data-no-drag" }),
    mT: () => ({ collisionBoundary: 1, pad: 1, alignOffset: 1, keepMounted: 1 }),
    nT: () => ({ highlighted: 1, selected: 1, action: 1, description: 1, managedHighlight: 1 }),
    HU: s => s.sourceTrajectoryStepInfo?.stepIndex,
    Kc,
    segmentFn: () => ({ getStepRendererConfig: 1, hasBeenCollapsed: 1, leadingSteps: 1 }),
    menuFn: function VId(a,{onRenameClick:b}) { return { b, onRestoreClick: 1, onCreateGroup: 1 }; },
    M: protoModule,
    YF: annModule,
    Wb: x => { const o = Object.create(null); o.$typeName=x.members+'oneof'; return o; },
    IJ: s => { const x = {}; x._dirtyElements=1; x._dirtyLeaves=1; x._parsed=!0; return JSON.parse(s); },
    LN: s => JSON.stringify({ version:1, singleParagraph: s, type:"root" }),
  });

  const ctx = vm.createContext({
    React: {},
    createFileRoute: () => opts => opts,
    __agyClosureScope: closureScope,
  });
  vm.runInContext(
    `__agyClosureScope.resolveFn = function(checkpointConfig=void 0){ const x=Kc(M.CascadeConfigSchema, checkpointConfig); return { lookupCustomModelInfo: x, customModelInfoOverride: 1 }; };`,
    ctx
  );
  // Ensure JSON-like type:"show-more" syntax matches minified Antigravity output
  vm.runInContext(
    `__agyClosureScope.s0d = function s0d(args){ return { onlyShowFirstFewConvos: args?.onlyShowFirstFewConvos, item: { type:"show-more", id:\`show-more-\${args?.id}\`, label: q0d() } }; };`,
    ctx
  );
  vm.runInContext(bindingsSource, ctx);

  const resolved = ctx.__agyResolveNativeBindings(['HC', 'M', 'resolveFn']);
  assert.equal(resolved.names.UP, 'xW');
  assert.equal(resolved.bindings.UP, xW);
  assert.equal(resolved.names.sidebarItems, 's0d');

  // If multiple UP candidates exist without settings-row-badge, fail loudly listing candidates
  closureScope.xW = ({label: a}) => ({ rightElement: a, extraContent: 1, descriptionId: 1 });
  assert.throws(
    () => ctx.__agyResolveNativeBindings(['HC', 'M', 'resolveFn']),
    /Antigravity compatibility: UP \(QJc,xW\)/
  );
});
