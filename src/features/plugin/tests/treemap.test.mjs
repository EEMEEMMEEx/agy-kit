import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTreemapNodes, layoutSquarifiedTreemap } from '../lib/treemap.mjs';

test('buildTreemapNodes excludes free space by default and supports drill-down into children', () => {
  const categories = [
    {
      key: 'system',
      label: 'System Prompt',
      tokens: 20000,
      percent: 20,
      children: [
        { label: 'rules', tokens: 12000, percent: 12 },
        { label: 'identity', tokens: 8000, percent: 8 }
      ]
    },
    { key: 'messages', label: 'Chat Messages', tokens: 50000, percent: 50, children: [] },
    { key: 'free', label: 'Free', tokens: 30000, percent: 30 }
  ];

  const top = buildTreemapNodes(categories);
  assert.equal(top.parent, null);
  assert.equal(top.nodes.length, 2);
  assert.equal(top.nodes[0].key, 'messages');
  assert.equal(top.nodes[1].hasChildren, true);

  const drilled = buildTreemapNodes(categories, { drillKey: 'system' });
  assert.equal(drilled.parent.key, 'system');
  assert.equal(drilled.nodes.length, 2);
  assert.equal(drilled.nodes[0].label, 'rules');
});

test('layoutSquarifiedTreemap produces non-overlapping tiles covering full bounds', () => {
  const nodes = [
    { key: 'a', label: 'Messages', tokens: 60000 },
    { key: 'b', label: 'Tools', tokens: 25000 },
    { key: 'c', label: 'System', tokens: 10000 },
    { key: 'd', label: 'Skills', tokens: 5000 }
  ];

  const rects = layoutSquarifiedTreemap(nodes, { width: 100, height: 100 });
  assert.equal(rects.length, 4);

  let areaSum = 0;
  for (const r of rects) {
    assert.ok(r.x >= -0.01 && r.y >= -0.01, 'coords non-negative');
    assert.ok(r.w > 0 && r.h > 0, 'positive dimensions');
    assert.ok(r.x + r.w <= 100.05 && r.y + r.h <= 100.05, 'within 100x100 bounds');
    areaSum += r.w * r.h;
  }
  assert.ok(Math.abs(areaSum - 10000) < 5, `expected area ~10000, got ${areaSum}`);

  // Check pairwise non-overlap
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(overlapX <= 0.05 || overlapY <= 0.05, `tiles ${a.key} and ${b.key} overlap`);
    }
  }
});

test('layoutSquarifiedTreemap aggregates tiny tail nodes into Other', () => {
  const nodes = [
    { key: 'big', label: 'Big', tokens: 95000 },
    { key: 'm1', label: 'M1', tokens: 2000 },
    { key: 'm2', label: 'M2', tokens: 1500 },
    { key: 't1', label: 'Tiny1', tokens: 300 },
    { key: 't2', label: 'Tiny2', tokens: 200 },
    { key: 't3', label: 'Tiny3', tokens: 100 }
  ];
  const rects = layoutSquarifiedTreemap(nodes, { minPercent: 1.0 });
  const other = rects.find(r => r.isOther);
  assert.ok(other, 'expected merged Other tile');
  assert.equal(other.tokens, 600);
  assert.equal(other.mergedCount, 3);
});
