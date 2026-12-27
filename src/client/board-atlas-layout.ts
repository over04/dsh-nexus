import type { AtlasNode } from './board-atlas.ts'

type Point = [number, number]
export interface AtlasBox {
  node: AtlasNode; parent?: AtlasBox; x: number; y: number; width: number; height: number; paired: boolean; wire: Point[]
}

function compact(node: AtlasNode) {
  return node.kind === 'task' && !node.direct && !node.showOwners
}

// x is the centre of the card. Each subtree stays inside its own horizontal slot,
// leaving the central gutter for all later siblings to connect to the same hub.
export function layoutAtlas(root: AtlasNode, width: number, collapsed: ReadonlySet<string>) {
  const boxes: AtlasBox[] = []
  function place(node: AtlasNode, x: number, y: number, slot: number, parent?: AtlasBox, bends: Point[] = []): number {
    const paired = compact(node) && slot < 120
    const height = node.kind === 'main' ? 50 : node.kind === 'group' ? 32 : paired ? 50 : compact(node) ? 33 : 46
    const max = node.kind === 'main' ? 199 : node.kind === 'group' ? 146 : 236
    const wire: Point[] = parent ? [[parent.x, parent.y + parent.height], ...bends, [x, y]] : []
    const box: AtlasBox = { node, parent, x, y, width: Math.min(max, slot), height, paired, wire }
    boxes.push(box)
    const bottom = y + height, children = node.children
    if (!children.length || collapsed.has(node.key)) return bottom
    const main = node.kind === 'main'
    if (children.length === 1) return place(children[0], x, bottom + (main ? 32 : 19), slot, box)

    if (slot >= 268 || (slot >= 132 && children.every(compact))) {
      const gutter = slot < 268 ? (slot < 170 ? 6 : 9) : (slot < 350 ? 18 : 24)
      const column = (slot - gutter) / 2, offset = (column + gutter) / 2
      const ends = [bottom, bottom]
      children.forEach((child, i) => {
        const side = i % 2, cx = x + (side ? offset : -offset)
        const top = ends[side] + (main ? 32 : 25), fork = top - (main ? 17 : 14)
        ends[side] = place(child, cx, top, column, box, [[x, fork], [cx, fork]])
      })
      return Math.max(...ends)
    }

    // Nested branches too narrow for two columns share an outside rail. Bends
    // sit entirely in the gaps above nodes, never on a card's left/right edge.
    const inset = Math.min(14, slot / 8, Math.max(1, (slot - 100) / 2))
    const rail = x - slot / 2 + inset / 4
    let end = bottom
    children.forEach((child, i) => {
      const top = end + (i ? 26 : 22)
      const bends: Point[] = i ? [[x, bottom + 10], [rail, bottom + 10], [rail, top - 14], [x, top - 14]] : []
      end = place(child, x, top, i === children.length - 1 ? slot : slot - inset, box, bends)
    })
    return end
  }
  const height = width > 4 ? place(root, width / 2, 6, width - 4) + 8 : 0
  return { boxes, height }
}

// Round each orthogonal corner without extending past the adjacent segments.
export function atlasPath(wire: Point[]) {
  const [start, ...rest] = wire
  const [x, y] = rest.pop()!
  const points = [start, ...rest, [x, y - 5]]
  let path = `M${start[0]} ${start[1]}`
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i], [ax, ay] = points[i - 1], [bx, by] = points[i + 1]
    const radius = Math.min(5, Math.hypot(px - ax, py - ay) / 2, Math.hypot(bx - px, by - py) / 2)
    path += `L${px + Math.sign(ax - px) * radius} ${py + Math.sign(ay - py) * radius}`
    path += `Q${px} ${py} ${px + Math.sign(bx - px) * radius} ${py + Math.sign(by - py) * radius}`
  }
  return path + `L${x} ${y - 5}`
}
