const RAD = Math.PI / 180;
export const POSITION_OPTIONS = { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 };

export function haversine(lat1, lng1, lat2, lng2) {
  const a = Math.sin((lat2 - lat1) * RAD / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin((lng2 - lng1) * RAD / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}
export function validCoords(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}
export function enterRadius(accuracy) { return Math.max(60, Math.min(accuracy, 120)); }
export function geoError(error) {
  const labels = { 1: '定位权限被拒绝，请在手机 Hi Rokid 和系统设置中允许定位', 2: '暂时无法定位，请检查手机连接及定位服务', 3: '定位超时，正在等待下一次定位' };
  return labels[error && error.code] || '定位失败，请检查手机 Hi Rokid 连接';
}

// 复用条目和排序数组，避免每次 GPS 回调重新分配几百个对象。
export function createProximity(spots) {
  const entries = spots.map(spot => ({ spot, distance: Infinity, inside: false, outside: 0, dismissed: false, radius: 60 }));
  const sorted = entries.slice();
  return {
    entries, sorted,
    dismiss(id) { const e = entries.find(item => item.spot.id === id); if (e) e.dismissed = true; },
    update(position) {
      const accuracy = position.accuracy;
      const reliable = Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 300;
      let nearest = null;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        e.distance = haversine(position.lat, position.lng, e.spot.lat, e.spot.lng);
        if (!reliable) continue;
        if (!e.inside && e.distance <= enterRadius(accuracy)) {
          e.inside = true; e.outside = 0; e.radius = enterRadius(accuracy);
        } else if (e.inside) {
          if (e.distance > e.radius * 1.6) e.outside++;
          else e.outside = 0;
          if (e.outside >= 2) { e.inside = false; e.dismissed = false; e.outside = 0; }
        }
        if (e.inside && !e.dismissed && (!nearest || e.distance < nearest.distance)) nearest = e;
      }
      sorted.sort((a, b) => a.distance - b.distance);
      return reliable ? nearest : null;
    }
  };
}

export function createLocator(options) {
  const api = options.api;
  const now = options.now || Date.now;
  const every = options.every || setInterval;
  const clear = options.clear || clearInterval;
  let active = false, watch = null, timer = null, generation = 0;
  let lastAt = -Infinity, lastAttemptAt = -Infinity, retryDelay = 8000, pendingAt = null;
  function stop() {
    active = false; generation++;
    if (watch !== null && api && typeof api.clearWatch === 'function') {
      try { api.clearWatch(watch); } catch (e) { console.log('停止定位监听失败：' + e); }
    }
    watch = null;
    if (Number.isInteger(timer) && timer >= 0) clear(timer);
    timer = null; pendingAt = null;
  }
  return {
    stop,
    start() {
      if (active) return;
      active = true;
      const token = ++generation;
      if (!api || typeof api.getCurrentPosition !== 'function') {
        console.log('定位路径：缺少 Geolocation'); options.onError('当前运行环境不支持定位，可手动查看点位'); return;
      }
      const success = position => {
        if (!active || token !== generation) return;
        pendingAt = null;
        const c = position && position.coords;
        if (!c || !validCoords(c.latitude, c.longitude) || !Number.isFinite(c.accuracy) || c.accuracy < 0) {
          options.onError('定位返回的数据无效'); return;
        }
        lastAt = now(); retryDelay = 8000;
        const value = { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy, timestamp: Number.isFinite(position.timestamp) ? position.timestamp : lastAt, receivedAt: lastAt };
        console.log('定位采样 ' + JSON.stringify(value));
        options.onPosition(value);
      };
      const failure = error => {
        if (!active || token !== generation) return;
        pendingAt = null; lastAttemptAt = now(); retryDelay = error && error.code === 1 ? 30000 : 8000;
        console.log('定位错误 ' + JSON.stringify({ code: error && error.code, message: String(error && error.message) }));
        options.onError(geoError(error));
      };
      const poll = () => {
        if (now() - lastAt < 8000 || now() - lastAttemptAt < retryDelay || (pendingAt !== null && now() - pendingAt < 15000)) return;
        pendingAt = now(); lastAttemptAt = pendingAt;
        console.log('定位路径：getCurrentPosition 兜底');
        try { api.getCurrentPosition(success, failure, POSITION_OPTIONS); } catch (e) { failure(e); }
      };
      if (typeof api.watchPosition === 'function') {
        try { watch = api.watchPosition(success, failure, POSITION_OPTIONS); console.log('定位路径：watchPosition'); }
        catch (e) { failure(e); }
      } else console.log('定位路径：缺少 watchPosition，仅轮询');
      poll(); timer = every(poll, 1000);
    }
  };
}
