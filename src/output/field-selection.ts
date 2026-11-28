import type { FieldSelection } from '../spec-manifest.js';

/** A selector is valid in any response variant; an allOf contributes the fields of each constituent. */
export function acceptsField(selection: FieldSelection, field: string): boolean {
  const path = field.split('.');
  if (path.some(part => part === '')) return false;
  const visited = new Set<string>();
  const accepts = (id: string, offset: number): boolean => {
    if (offset === path.length) return true;
    const key = `${id}:${offset}`;
    if (visited.has(key)) return false;
    visited.add(key);
    const node = selection.nodes[id];
    if (!node) return false;
    const part = path[offset] ?? '';
    const child = node.properties && Object.hasOwn(node.properties, part) ? node.properties[part] : undefined;
    if (child !== undefined && accepts(child, offset + 1)) return true;
    if (node.variants?.some(variant => accepts(variant, offset))) return true;
    if (node.items !== undefined && /^(?:0|[1-9]\d*)$/.test(part) && accepts(node.items, offset + 1)) return true;
    if (child === undefined && node.additional === true) return true;
    return child === undefined && typeof node.additional === 'string' && accepts(node.additional, offset + 1);
  };
  return accepts(selection.root, 0);
}
