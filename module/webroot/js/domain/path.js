// Nested get/set on plain objects addressed by path arrays.
export function getPath(obj, path) {
  let node = obj;
  for (const k of path) {
    if (node == null || typeof node !== "object") return undefined;
    node = node[k];
  }
  return node;
}

export function setPath(obj, path, value) {
  let node = obj;
  for (let i = 0; i < path.length - 1; i++) {
    if (typeof node[path[i]] !== "object" || node[path[i]] === null) node[path[i]] = {};
    node = node[path[i]];
  }
  node[path[path.length - 1]] = value;
  return obj;
}
