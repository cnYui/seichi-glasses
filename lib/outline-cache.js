const FAMILY = 'seichi.outline.';
const PREFIX = 'seichi.outline.v3.';
const INDEX = 'seichi.outlines';
function indexedKeys(store) {
  const saved = store.get(INDEX, []);
  return Array.isArray(saved) ? saved.filter((key, i) => typeof key === 'string' && key.indexOf(FAMILY) === 0 && saved.indexOf(key) === i) : [];
}
export function clearOutlines(store) {
  const keys = new Set(store.keys().concat(indexedKeys(store)));
  for (const key of keys) if (key.indexOf(FAMILY) === 0) store.remove(key);
  store.remove(INDEX);
}
export function touchOutline(store, key, value) {
  const saved = indexedKeys(store);
  for (const old of new Set(store.keys().concat(saved))) {
    if (old.indexOf(FAMILY) === 0 && old.indexOf(PREFIX) !== 0 && !store.remove(old)) return;
  }
  const actual = store.keys().filter(k => k.indexOf(PREFIX) === 0);
  const recent = saved.filter(k => k.indexOf(PREFIX) === 0 && k !== key && store.get(k, null) !== null);
  // 旧版本没有索引的轮廓先淘汰，兼容已有 localStorage。
  const keys = actual.filter(k => recent.indexOf(k) < 0 && k !== key).concat(recent);
  while (keys.length >= 8) {
    if (!store.remove(keys.shift())) return;
  }
  if (value !== undefined && !store.set(key, value)) return;
  keys.push(key);
  if (!store.set(INDEX, keys) && value !== undefined) store.remove(key);
}
