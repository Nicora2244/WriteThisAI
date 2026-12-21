import { describe, expect, it } from 'vitest';
import { HUB, NODES, NODE_BY_ID, NODE_MANUAL, ROOT, RULE_NODE } from './graph.ts';

describe('call route graph', () => {
  it('has unique ids and a root and hub', () => {
    expect(new Set(NODES.map((n) => n.id)).size).toBe(NODES.length);
    expect(NODE_BY_ID.has(ROOT)).toBe(true);
    expect(NODE_BY_ID.has(HUB)).toBe(true);
  });

  it('every link points to an existing node', () => {
    for (const n of NODES) for (const l of n.next) expect(NODE_BY_ID.has(l.to), `${n.id} -> ${l.to}`).toBe(true);
  });

  it('every node can be reached from the start', () => {
    const seen = new Set<string>();
    const walk = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      NODE_BY_ID.get(id)!.next.forEach((l) => walk(l.to));
    };
    walk(ROOT);
    expect(NODES.filter((n) => !seen.has(n.id)).map((n) => n.id)).toEqual([]);
  });

  it('every node with phrases has a manual section to fall back to', () => {
    for (const k of Object.keys(NODE_MANUAL)) expect(NODE_BY_ID.has(k), k).toBe(true);
    for (const n of NODES.filter((x) => x.sections?.length)) expect(NODE_MANUAL[n.id], n.id).toBeTruthy();
  });

  it('advisories suggest existing nodes', () => {
    for (const [rule, node] of Object.entries(RULE_NODE)) expect(NODE_BY_ID.has(node), `${rule} -> ${node}`).toBe(true);
  });

  it('every node offers something to do or say, or somewhere to go', () => {
    for (const n of NODES) expect((n.sections?.length ?? 0) + n.next.length, n.id).toBeGreaterThan(0);
  });
});
