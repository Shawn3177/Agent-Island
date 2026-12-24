// 就地更新：结构没变的元素原样留着，只改变了的文字和属性；结构变了的地方才换新元素。这样焦点、滚动位置、过渡、转圈都接得上。
const keyOf = (n) => n.getAttribute?.('data-k') ?? null;

/** 带 data-k 的按 k 认，新来的插在旁边，已有的原地不动；没有 data-k 的按位置认。已有节点从不挪动。 */
export function patchChildren(parent, next) {
  let cur = parent.firstChild;
  const dropUntil = (end) => {
    while (cur !== end) {
      const gone = cur;
      cur = cur.nextSibling;
      gone.remove();
    }
  };
  for (const node of [...next.childNodes]) {
    const k = keyOf(node);
    const same = (n) => keyOf(n) === k && n.nodeName === node.nodeName;
    let match = cur;
    while (k != null && match && !same(match)) match = match.nextSibling;
    if (match && same(match)) {
      dropUntil(match);
      patchNode(match, node);
      cur = match.nextSibling;
    } else parent.insertBefore(node, cur);
  }
  dropUntil(null);
}

function patchNode(cur, next) {
  if (cur.nodeType !== 1) {
    if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue;
    return;
  }
  // style 是代码设的（转到哪、环画多长、选中的底色在哪），模板里从来不写：别动它。
  for (const { name } of [...cur.attributes]) if (!next.hasAttribute(name) && name !== 'style') cur.removeAttribute(name);
  for (const { name, value } of next.attributes) if (cur.getAttribute(name) !== value) cur.setAttribute(name, value);
  patchChildren(cur, next);
}
