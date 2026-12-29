// Squarified Context Treemap Layout Engine (Browser & Node ESM compatible)
// Inspired by elvisc06/antigravity-context-viewer (MIT License)

export function buildTreemapNodes(categories = [], options = {}) {
  const includeFree = Boolean(options?.includeFree);
  const drillKey = typeof options?.drillKey === 'string' && options.drillKey.trim() ? options.drillKey.trim() : null;
  const list = Array.isArray(categories) ? categories : [];

  if (drillKey) {
    const parent = list.find(c => (c?.key || c?.label) === drillKey);
    const rawChildren = Array.isArray(parent?.children) ? parent.children : [];
    const validChildren = rawChildren
      .filter(ch => ch && String(ch.label || '').trim() && Number.isFinite(Number(ch.tokens)) && Number(ch.tokens) > 0)
      .map((ch, idx) => ({
        key: `${drillKey}::${ch.label}::${idx}`,
        label: String(ch.label).trim(),
        tokens: Number(ch.tokens),
        percent: Number.isFinite(Number(ch.percent)) ? Number(ch.percent) : null,
        hasChildren: false,
        parentKey: drillKey,
        colorIndex: idx
      }))
      .sort((a, b) => b.tokens - a.tokens);
    if (validChildren.length > 0) {
      return {
        parent: { key: drillKey, label: String(parent.label || drillKey), tokens: Number(parent.tokens) || 0 },
        nodes: validChildren
      };
    }
  }

  const nodes = list
    .filter(c => c && (includeFree || c.key !== 'free') && Number.isFinite(Number(c.tokens)) && Number(c.tokens) > 0)
    .map((c, idx) => {
      const key = String(c.key || c.label || `cat-${idx}`);
      const kids = Array.isArray(c.children)
        ? c.children.filter(ch => ch && String(ch.label || '').trim() && Number.isFinite(Number(ch.tokens)) && Number(ch.tokens) > 0)
        : [];
      return {
        key,
        label: String(c.label || key),
        tokens: Number(c.tokens),
        percent: Number.isFinite(Number(c.percent)) ? Number(c.percent) : null,
        hasChildren: c.key !== 'free' && kids.length > 0,
        childCount: kids.length,
        isFree: c.key === 'free',
        colorIndex: idx
      };
    })
    .sort((a, b) => b.tokens - a.tokens);

  return { parent: null, nodes };
}

export function layoutSquarifiedTreemap(nodes = [], options = {}) {
  const width = Number.isFinite(Number(options?.width)) && Number(options.width) > 0 ? Number(options.width) : 100;
  const height = Number.isFinite(Number(options?.height)) && Number(options.height) > 0 ? Number(options.height) : 100;
  const minPercent = Number.isFinite(Number(options?.minPercent)) ? Math.max(0, Number(options.minPercent)) : 0.6;
  const maxTiles = Number.isInteger(options?.maxTiles) && options.maxTiles >= 2 ? options.maxTiles : 16;

  const valid = (Array.isArray(nodes) ? nodes : [])
    .filter(n => n && Number.isFinite(Number(n.tokens)) && Number(n.tokens) > 0)
    .sort((a, b) => Number(b.tokens) - Number(a.tokens));

  if (!valid.length) return [];

  const totalTokens = valid.reduce((sum, n) => sum + Number(n.tokens), 0);
  if (!(totalTokens > 0)) return [];

  const primary = [];
  const tail = [];
  for (let i = 0; i < valid.length; i++) {
    const item = valid[i];
    const sharePct = (Number(item.tokens) / totalTokens) * 100;
    if (primary.length < maxTiles - 1 && (sharePct >= minPercent || primary.length < 3)) {
      primary.push(item);
    } else {
      tail.push(item);
    }
  }

  const items = tail.length === 1
    ? [...primary, tail[0]]
    : tail.length > 1
      ? [
          ...primary,
          {
            key: '__other__',
            label: 'Other',
            tokens: tail.reduce((s, t) => s + Number(t.tokens), 0),
            percent: tail.every(t => Number.isFinite(Number(t.percent)))
              ? Number(tail.reduce((s, t) => s + Number(t.percent), 0).toFixed(1))
              : null,
            hasChildren: false,
            isOther: true,
            mergedCount: tail.length,
            colorIndex: primary.length
          }
        ]
      : primary;

  const totalArea = width * height;
  const weighted = items.map(item => ({
    ...item,
    share: Number(((Number(item.tokens) / totalTokens) * 100).toFixed(1)),
    area: (Number(item.tokens) / totalTokens) * totalArea
  }));

  const rects = [];
  let rx = 0;
  let ry = 0;
  let rw = width;
  let rh = height;

  const worstRatio = (row, sideLength) => {
    if (!row.length || !(sideLength > 0)) return Infinity;
    let sum = 0;
    let maxA = 0;
    let minA = Infinity;
    for (let i = 0; i < row.length; i++) {
      const a = row[i].area;
      sum += a;
      if (a > maxA) maxA = a;
      if (a < minA) minA = a;
    }
    if (!(sum > 0) || !(minA > 0)) return Infinity;
    const s2 = sideLength * sideLength;
    const sum2 = sum * sum;
    return Math.max((s2 * maxA) / sum2, sum2 / (s2 * minA));
  };

  const commitRow = row => {
    const rowSum = row.reduce((s, item) => s + item.area, 0);
    if (!(rowSum > 0)) return;
    if (rw >= rh) {
      const colW = Math.min(rw, rh > 0 ? rowSum / rh : 0);
      let cy = ry;
      for (let i = 0; i < row.length; i++) {
        const item = row[i];
        const cellH = i === row.length - 1 ? Math.max(0, ry + rh - cy) : (colW > 0 ? item.area / colW : 0);
        rects.push({
          ...item,
          x: Number(rx.toFixed(4)),
          y: Number(cy.toFixed(4)),
          w: Number(colW.toFixed(4)),
          h: Number(cellH.toFixed(4))
        });
        cy += cellH;
      }
      rx += colW;
      rw = Math.max(0, rw - colW);
    } else {
      const rowH = Math.min(rh, rw > 0 ? rowSum / rw : 0);
      let cx = rx;
      for (let i = 0; i < row.length; i++) {
        const item = row[i];
        const cellW = i === row.length - 1 ? Math.max(0, rx + rw - cx) : (rowH > 0 ? item.area / rowH : 0);
        rects.push({
          ...item,
          x: Number(cx.toFixed(4)),
          y: Number(ry.toFixed(4)),
          w: Number(cellW.toFixed(4)),
          h: Number(rowH.toFixed(4))
        });
        cx += cellW;
      }
      ry += rowH;
      rh = Math.max(0, rh - rowH);
    }
  };

  let row = [];
  for (let i = 0; i < weighted.length; i++) {
    const next = weighted[i];
    const side = Math.min(rw, rh);
    if (!row.length) {
      row.push(next);
    } else if (worstRatio([...row, next], side) <= worstRatio(row, side)) {
      row.push(next);
    } else {
      commitRow(row);
      row = [next];
    }
  }
  if (row.length) commitRow(row);

  return rects;
}
