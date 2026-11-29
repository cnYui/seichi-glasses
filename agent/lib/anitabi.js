import { validCoords } from './geo.js';
import { clearOutlines } from './outline-cache.js';
export const CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
export const BACKUP_TTL = 24 * 60 * 60 * 1000;
export function imageURL(value) {
  if (typeof value !== 'string') return '';
  // 不依赖环境可能缺失的 URL 构造器；限定完整 authority，拒绝凭据、端口及其它域名。
  const match = /^https:\/\/(?:image|img-tc)\.anitabi\.cn(\/[^?&#\s\\]*\.(?:jpg|jpeg|png|webp))(?:[?&][^#\s]*)?(?:#[^\s]*)?$/i.exec(value);
  if (!match) return '';
  const path = match[1].replace(/^\/images\//, '/');
  return 'https://img-tc.anitabi.cn' + path + '?plan=h360';
}
export function parseBangumi(value) {
  if (!value || !Number.isSafeInteger(value.id) || value.id <= 0 || !(value.cn || value.title)) throw new Error('作品资料格式无效');
  return { id: value.id, work: String(value.cn || value.title), city: String(value.city || '') };
}
export function parseSearch(value) {
  const item = value && Array.isArray(value.data) && value.data[0];
  if (!item) throw new Error('未找到这部动画，请换一个作品名或提供 Bangumi 编号');
  if (!Number.isSafeInteger(item.id) || item.id <= 0 || !(item.name_cn || item.name)) throw new Error('作品搜索返回格式无效');
  return { id: item.id, work: String(item.name_cn || item.name) };
}
function hasGeo(point) { return Array.isArray(point.geo) && validCoords(point.geo[0], point.geo[1]); }
export function parsePoints(value, work, coordinates) {
  if (!Array.isArray(value)) throw new Error('点位资料格式无效');
  const spots = [], seen = new Set();
  for (let i = 0; i < value.length; i++) {
    const p = value[i];
    if (!p || p.id == null || !imageURL(p.image)) continue;
    const geo = hasGeo(p) ? p.geo : coordinates && coordinates.get(String(p.id));
    if (!geo || seen.has(String(p.id))) continue;
    seen.add(String(p.id));
    spots.push({ id: 'anitabi-' + work.id + '-' + p.id, bangumiId: work.id, work: work.work, scene: String(p.cn || p.name || '未命名场景'),
      ep: p.ep == null ? '' : String(p.ep), time: Number.isFinite(Number(p.s)) ? Number(p.s) : 0,
      lat: geo[0], lng: geo[1], image: imageURL(p.image), origin: String(p.origin || 'Anitabi 贡献者'), originURL: String(p.originURL || '') });
  }
  if (value.length && !spots.length) throw new Error('点位资料没有有效坐标或缩略图');
  return spots;
}

export function parseBackup(value, id) {
  if (!value || value.id !== id || !(value.title_cn || value.title_jp) || !Array.isArray(value.points)) throw new Error('备份作品编号或点位资料格式无效');
  const spots = [], seen = new Set();
  for (const p of value.points) {
    if (!p || p.id == null || !validCoords(p.lat, p.lng) || typeof p.image_path !== 'string' || p.image_path.charAt(0) !== '/' || p.image_path.charAt(1) === '/') continue;
    const image = imageURL('https://img-tc.anitabi.cn' + p.image_path);
    if (!image || seen.has(String(p.id))) continue;
    seen.add(String(p.id));
    spots.push({ id: 'anitabi-' + id + '-' + p.id, bangumiId: id, work: String(value.title_cn || value.title_jp),
      scene: String(p.name || '未命名场景'), ep: p.ep_cut == null ? '' : String(p.ep_cut), time: null,
      lat: p.lat, lng: p.lng, image, origin: 'Anitabi（第三方备份）',
      originURL: 'https://www.anitabi.cn/map?bangumiId=' + id + '&pid=' + encodeURIComponent(String(p.id)) });
  }
  if (value.points.length && !spots.length) throw new Error('备份点位没有有效坐标或缩略图');
  return spots;
}

export function createCatalog(store, network, now) {
  now = now || Date.now;
  return {
    followed() { const ids = store.get('seichi.works', [115908]); return Array.isArray(ids) ? ids.filter(id => Number.isSafeInteger(id) && id > 0) : [115908]; },
    follow(id) {
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('作品编号无效');
      const ids = this.followed(); if (ids.indexOf(id) < 0) ids.push(id);
      return store.set('seichi.works', ids);
    },
    async search(work) {
      return parseSearch(await network.request('https://api.bgm.tv/v0/search/subjects', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keyword: work, filter: { type: [2] } })
      }));
    },
    async load(id, force) {
      const key = 'seichi.points.' + id;
      const raw = store.get(key, null);
      const cache = raw && raw.version === 4 && (raw.source === 'Anitabi' || raw.source === 'GitHub 备份' || raw.source === 'Anitabi + 备份坐标') && Number.isFinite(raw.at) && Array.isArray(raw.spots) && raw.spots.every(p => p && p.bangumiId === id && validCoords(p.lat, p.lng) && imageURL(p.image) && imageURL(p.image) === p.image) ? raw : null;
      if (cache && !force && now() - cache.at <= (cache.source === 'Anitabi' ? CACHE_TTL : BACKUP_TTL)) {
        console.log('点位路径：' + cache.source + '缓存');
        return { spots: cache.spots, source: cache.source === 'Anitabi' ? '缓存' : cache.source + '（缓存）', error: '' };
      }
      const save = (spots, source, error) => {
        const data = { version: 4, at: now(), source, spots };
        let saved = store.set(key, data);
        if (!saved) { clearOutlines(store); saved = store.set(key, data); }
        return { spots, source, error: error + (saved ? '' : (error ? '；' : '') + '点位已加载，但本地缓存未保存') };
      };
      const readBackup = () => network.request('https://raw.githubusercontent.com/Xmader/anitabi_backup/master/data/anime/' + id + '.json', {}, '', 20000);
      const fallback = error => ({ spots: cache ? cache.spots : [], source: cache ? '过期缓存（' + cache.source + '）' : '内置点位', error });
      let apiError;
      try {
        const lite = await network.request('https://api.anitabi.cn/bangumi/' + id + '/lite');
        const meta = parseBangumi(lite);
        if (meta.id !== id) throw new Error('作品编号与返回资料不一致');
        const detail = await network.request('https://api.anitabi.cn/bangumi/' + id + '/points/detail?haveImage=true');
        const expected = Math.max(Number(lite.pointsLength) || 0, Number(lite.imagesLength) || 0);
        if (Array.isArray(detail) && (!detail.every(p => p && hasGeo(p)) || new Set(detail.map(p => p.id == null ? null : String(p.id))).size < expected)) {
          try {
            const backup = await readBackup();
            if (!backup || backup.id !== id || !Array.isArray(backup.points)) throw new Error('备份作品编号或点位资料格式无效');
            const coordinates = new Map();
            for (const p of backup.points) if (p && p.id != null && validCoords(p.lat, p.lng)) coordinates.set(String(p.id), [p.lat, p.lng]);
            const backupSpots = parseBackup(backup, id);
            // 即使接口点全都不可用，也保留备份独有点。
            let spots = [];
            try { spots = parsePoints(detail, meta, coordinates); }
            catch (e) { if (!backupSpots.length) throw e; }
            const seen = new Set(spots.map(p => p.id));
            for (const p of backupSpots) if (!seen.has(p.id)) { spots.push(p); seen.add(p.id); }
            return save(spots, 'Anitabi + 备份坐标', '');
          } catch (e) {
            const error = '接口没有坐标，备份也没读到：' + e.message;
            try {
              const spots = parsePoints(detail, meta);
              if (spots.length) return save(spots, 'Anitabi', '备份补全失败：' + e.message);
            } catch (_) { /* 没有可用接口点，沿用旧缓存或内置点位。 */ }
            return fallback(error);
          }
        }
        const spots = parsePoints(detail, meta);
        return save(spots, 'Anitabi', '');
      } catch (e) {
        apiError = 'Anitabi：' + e.message;
        if (e.message === '请求已取消') return { spots: cache ? cache.spots : [], source: cache ? '过期缓存' : '内置点位', error: apiError };
      }
      try {
        const spots = parseBackup(await readBackup(), id);
        return save(spots, 'GitHub 备份', apiError + '；已改用 GitHub 备份');
      } catch (e) {
        const error = apiError + '；GitHub 备份：' + e.message;
        console.log('点位降级路径：' + (cache ? '缓存' : '内置点位') + ' ' + error);
        return { spots: cache ? cache.spots : [], source: cache ? '过期缓存（' + cache.source + '）' : '内置点位', error };
      }
    }
  };
}
