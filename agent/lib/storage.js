export function createStore(storage) {
  const memory = Object.create(null);
  return {
    keys() {
      try {
        if (!storage) return Object.keys(memory);
        if (typeof storage.key !== 'function' || !Number.isInteger(storage.length)) {
          console.log('缓存路径：缺少键枚举能力，使用本次会话已知键'); return Object.keys(memory);
        }
        const keys = [];
        for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key !== null) keys.push(key); }
        return keys;
      } catch (e) { console.log('枚举缓存失败：' + e); return []; }
    },
    remove(key) {
      delete memory[key];
      if (!storage) return true;
      try { storage.removeItem(key); return true; }
      catch (e) { console.log('删除缓存失败：' + key + ' ' + e); return false; }
    },
    get(key, fallback) {
      try {
        const raw = storage ? storage.getItem(key) : memory[key];
        return raw == null ? fallback : JSON.parse(raw);
      } catch (e) { console.log('读取缓存失败：' + key + ' ' + e); return fallback; }
    },
    set(key, value) {
      const raw = JSON.stringify(value);
      memory[key] = raw;
      if (!storage) { console.log('localStorage 不可用，仅本次会话保存：' + key); return false; }
      try { storage.setItem(key, raw); return true; }
      catch (e) { console.log('写入缓存失败：' + key + ' ' + e); return false; }
    }
  };
}

export function runtimeStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch (e) { console.log('localStorage 不可访问：' + e); return null; }
}
