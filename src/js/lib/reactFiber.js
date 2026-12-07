// React fiber helpers for MAIN-world page scripts that read a site's component state.

function getDomFiber (dom) {
  const key = Object.keys(dom).find(key => key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$'))
  return key ? dom[key] : null
}

// Committed fibers from `dom`'s host fiber up to the root, nearest first.
//
// The fiber React attaches to a DOM node is set once, when the node is created,
// while React swaps between two fiber versions on every update. So it, and the
// `.return` chain above it, may be the previous render's version holding stale
// props. Use it only to reach the root, which both versions share, then search
// the committed tree from `root.current` down to `dom`, recording the path.
export function getCommittedPath (dom) {
  let fiber = getDomFiber(dom)
  if (!fiber) return []
  while (fiber.return) fiber = fiber.return
  const root = fiber.stateNode && fiber.stateNode.current
  if (!root) return []

  const path = []
  const stack = [[root, 0]]
  while (stack.length !== 0) {
    const [node, depth] = stack.pop()
    path.length = depth
    path.push(node)
    if (node.stateNode === dom) return path.reverse()
    for (let child = node.child; child; child = child.sibling) {
      stack.push([child, depth + 1])
    }
  }
  return []
}
