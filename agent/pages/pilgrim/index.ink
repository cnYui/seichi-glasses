<script def>
{
  "description": "圣地巡礼打卡：靠近取景点显示绿色轮廓，单击拍照。请作为独立沉浸式页面打开。",
  "schema": {
    "data": {
      "type": "object",
      "properties": {
        "work": { "type": "string", "description": "用户说的动画作品名称" },
        "bangumiId": { "type": "number", "description": "Bangumi 作品数字编号" },
        "demo": { "type": "boolean", "description": "在获得当前位置后放置原创测试点" }
      }
    }
  }
}
</script>

<script setup>
import wx from 'wx';
import { createStore, runtimeStorage } from '../../lib/storage.js';
import { createLocator, createProximity } from '../../lib/geo.js';
import { createNetwork } from '../../lib/network.js';
import { createCatalog } from '../../lib/anitabi.js';
import { createPhotos } from '../../lib/photos.js';
import { loadOutline, drawOutline } from '../../lib/outline.js';
import { createTempleInput, createActionGuard, TAP_GUARD_MS, SWIPE_GUARD_MS } from '../../lib/temple.js';
import pack from '../../data/pack.js';
import demo from '../../data/demo.js';

function distanceText(value) {
  if (!Number.isFinite(value)) return '距离未知';
  return value >= 1000 ? (value / 1000).toFixed(1) + ' 千米' : Math.round(value) + ' 米';
}
function episodeText(spot) {
  if (spot.time === null) return spot.ep ? '第 ' + spot.ep + ' 集' : '';
  const seconds = Math.max(0, Math.floor(Number(spot.time) || 0));
  return (spot.ep ? '第 ' + spot.ep + ' 集 ' : '') + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function emptySlot() { return { title: '', detail: '', selected: false }; }

export default {
  data: {
    screen: 'list', status: '等待手机 Hi Rokid 定位', notice: '', photoMessage: '',
    slot0: emptySlot(), slot1: emptySlot(), slot2: emptySlot(), slot3: emptySlot(),
    selectionText: '', cardTitle: '', cardDetail: '', attribution: '', compact: false,
    latitude: '—', longitude: '—', accuracy: '—', samples: 0, best: '—', median: '—', updated: '—', lastError: '无',
    photoCount: 0, preview: false
  },
  onLoad(query) {
    query = query || {};
    this._visible = false; this._ready = false; this._dead = false;
    this._query = query; this._queryHandled = false;
    this._wantDemo = query.demo === true || query.demo === 'true';
    this._store = createStore(runtimeStorage());
    this._network = createNetwork(); this._catalog = createCatalog(this._store, this._network);
    this._photos = createPhotos({ wx, navigator: typeof navigator === 'undefined' ? null : navigator,
      ImageCapture: typeof ImageCapture === 'function' ? ImageCapture : null, store: this._store });
    this._pack = pack.slice(); this._remote = {}; this._demo = null;
    this._position = null; this._accuracies = []; this._sampleCount = 0; this._best = Infinity; this._geoError = ''; this._lastGeoError = '';
    this._selected = 0; this._offset = 0; this._hasMoved = false; this._active = null; this._outline = null;
    this._lastListActionAt = -Infinity;
    this._outlineToken = 0; this._loadToken = 0; this._cardTimer = null; this._photoTimer = null; this._ticker = null;
    this._tap = createActionGuard(Date.now, TAP_GUARD_MS); this._swipe = createActionGuard(Date.now, SWIPE_GUARD_MS);
    this._temple = createTempleInput({ now: Date.now, schedule: setTimeout, cancel: clearTimeout,
      onLoneGlobalHook: () => { console.log('触控路径：单独 GlobalHook 延迟单击'); this.activate(); } });
    this._locator = createLocator({ api: typeof navigator !== 'undefined' ? navigator.geolocation : null,
      onPosition: p => this.positionReceived(p), onError: message => {
        this._geoError = message; this._lastGeoError = message; this.refreshStatus();
        if (this._visible && this._wantDemo && !this._position && !this._demoPreviewed) { this._demoPreviewed = true; this.placeDemo(); }
      } });
    this.setData({ photoCount: this._photos.count(), preview: this._store.get('seichi.preview', false) === true });
    this.rebuildSpots();
    console.log('巡礼页面已加载，目标 0.18.0；窗口应处于焦点以拍照');
  },
  onReady() { this._ready = true; if (this.data.screen === 'outline') this.draw(); },
  onShow() {
    if (this._dead || this._visible) return;
    this._visible = true;
    this._locator.start();
    this._ticker = setInterval(() => this.refreshStatus(), 1000);
    if (this.data.screen === 'outline' && this._active) this.openSpot(this._active.spot, false, this._active.previewOnly && !this._position);
    this.refreshPoints(false);
  },
  onHide() {
    this._visible = false; this._loadToken++; this._outlineToken++;
    this._locator.stop(); this._network.cancelAll(); this._temple.dispose(); this._photos.dispose();
    if (Number.isInteger(this._ticker) && this._ticker >= 0) clearInterval(this._ticker); this._ticker = null;
    if (Number.isInteger(this._cardTimer) && this._cardTimer >= 0) clearTimeout(this._cardTimer); this._cardTimer = null;
    this.clearPhotoTimer();
    try { if (typeof speechSynthesis !== 'undefined' && typeof speechSynthesis.cancel === 'function') speechSynthesis.cancel(); }
    catch (e) { console.log('语音清理失败：' + e); }
  },
  onUnload() { this.onHide(); this._dead = true; },
  rebuildSpots() {
    const anchor = this.selectionAnchor();
    const spots = this._pack.slice();
    for (const id of Object.keys(this._remote)) for (const spot of this._remote[id]) spots.push(spot);
    if (this._demo) spots.push(this._demo);
    const old = this._proximity;
    this._proximity = createProximity(spots);
    if (old) {
      const state = new Map(old.entries.map(e => [e.spot.id, e]));
      for (const entry of this._proximity.entries) {
        const prior = state.get(entry.spot.id);
        if (prior) { entry.inside = prior.inside; entry.outside = prior.outside; entry.dismissed = prior.dismissed; entry.radius = prior.radius; }
      }
    }
    if (this._position) this._proximity.update(this._position);
    this.restoreSelection(anchor);
    this.renderList();
  },
  listEntries() { return this._proximity ? this._proximity.sorted.slice(0, 30) : []; },
  outlineEntries() {
    const entries = this.listEntries();
    if (this._demo && !entries.some(e => e.spot.id === this._demo.id)) {
      const entry = this._proximity.entries.find(e => e.spot.id === this._demo.id);
      if (entry) entries.push(entry);
    }
    return entries;
  },
  selectionAnchor() {
    if (!this._hasMoved) return null;
    const entries = this.listEntries(), entry = entries[this._selected];
    return entry ? { id: entry.spot.id } : { action: this._selected - entries.length };
  },
  restoreSelection(anchor) {
    const entries = this.listEntries();
    this._selected = !anchor ? 0 : anchor.id ? Math.max(0, entries.findIndex(e => e.spot.id === anchor.id)) : entries.length + anchor.action;
    this._selected = Math.max(0, Math.min(entries.length + 4, this._selected));
  },
  async refreshPoints(force) {
    if (!this._visible) return;
    const token = ++this._loadToken;
    this.setData({ notice: '正在读取点位…' });
    const query = this._query;
    let queryError = '';
    if (!this._queryHandled) {
      // 取消时保留未完成的查询，下一次 onShow 可以重试。
      try {
        if (query.work && String(query.work).trim()) {
          const work = await this._catalog.search(String(query.work).trim());
          if (token !== this._loadToken || !this._visible) return;
          if (!this._catalog.follow(work.id)) queryError = '关注作品未持久保存；';
        } else if (query.bangumiId !== undefined) {
          const id = Number(query.bangumiId);
          if (!Number.isSafeInteger(id) || id <= 0) throw new Error('作品编号无效');
          if (!this._catalog.follow(id)) queryError = '关注作品未持久保存；';
        }
        this._queryHandled = true;
      } catch (e) {
        if (token !== this._loadToken || !this._visible) return;
        queryError = String(e.message) + '；'; this._queryHandled = true;
      }
    }
    const ids = this._catalog.followed(), errors = [], sources = [];
    for (const id of ids) {
      const result = await this._catalog.load(id, force);
      if (token !== this._loadToken || !this._visible) return;
      this._remote[id] = result.spots; sources.push(result.source);
      if (result.error && errors.indexOf(result.error) < 0) errors.push(result.error);
      this.rebuildSpots();
    }
    if (token !== this._loadToken || !this._visible) return;
    const total = this._proximity.entries.length;
    this.setData({ notice: queryError + (errors.length ? errors.join('；') : sources.join('、') + ' · ' + total + ' 个点位') + (total ? '' : '。可在当前位置放测试点') });
    if (this._position) this.evaluatePosition();
  },
  positionReceived(position) {
    if (!this._visible) return;
    this._position = position; this._geoError = ''; this._sampleCount++;
    this._best = Math.min(this._best, position.accuracy);
    this._accuracies.push(position.accuracy); if (this._accuracies.length > 512) this._accuracies.shift();
    if (this._wantDemo) {
      this._wantDemo = false; this.placeDemo();
      if (this._active && this._active.previewOnly && this._active.spot.id === demo.id) this.openSpot(this._demo, false);
    }
    this.evaluatePosition(); this.refreshStatus();
  },
  evaluatePosition() {
    const anchor = this.selectionAnchor();
    const nearest = this._proximity.update(this._position);
    this.restoreSelection(anchor);
    this.renderList();
    if (this.data.screen === 'list' && nearest && Date.now() - this._lastListActionAt >= 10000) this.openSpot(nearest.spot, true);
    else if (this.data.screen === 'outline' && this._active) this.updateCard();
  },
  refreshStatus() {
    const p = this._position;
    const age = p ? Math.max(0, Math.floor((Date.now() - p.receivedAt) / 1000)) : 0;
    const accuracy = p ? '±' + Math.round(p.accuracy) + ' 米' : '—';
    const values = this._accuracies.slice().sort((a, b) => a - b), middle = Math.floor(values.length / 2);
    const median = values.length ? (values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2) : 0;
    this.setData({ status: this._geoError || (p ? accuracy + ' · ' + age + ' 秒前' + (p.accuracy > 300 ? ' · 精度差，请手动打开点位' : '') : '等待手机 Hi Rokid 定位'),
      latitude: p ? p.lat.toFixed(6) : '—', longitude: p ? p.lng.toFixed(6) : '—', accuracy,
      samples: this._sampleCount, best: values.length ? '±' + Math.round(this._best) + ' 米' : '—',
      median: values.length ? '±' + Math.round(median) + ' 米' : '—', updated: p ? new Date(p.timestamp).toISOString() : '—', lastError: this._lastGeoError || '无' });
  },
  renderList() {
    const entries = this.listEntries(), count = entries.length;
    const actions = ['在我这里放测试点', '定位诊断', '拍照方式：' + (this.data.preview ? '系统预览' : '直接'), '刷新点位', '已拍 ' + this.data.photoCount + ' 张'];
    if (this._selected < this._offset) this._offset = this._selected;
    if (this._selected > this._offset + 3) this._offset = this._selected - 3;
    this._offset = Math.max(0, Math.min(this._offset, count + actions.length - 4));
    const update = { selectionText: (this._selected + 1) + ' / ' + (count + actions.length) };
    for (let i = 0; i < 4; i++) {
      const index = this._offset + i, entry = entries[index];
      update['slot' + i] = { title: entry ? entry.spot.scene : (actions[index - count] || ''),
        detail: entry ? entry.spot.work + ' · ' + distanceText(entry.distance) : '', selected: index === this._selected };
    }
    this.setData(update);
  },
  placeDemo() {
    if (!this._position) { this.openSpot(demo, false, true); return; }
    this._demo = Object.assign({}, demo, { lat: this._position.lat, lng: this._position.lng });
    this.rebuildSpots();
    const entry = this._proximity.entries.find(e => e.spot.id === this._demo.id);
    if (entry) { entry.dismissed = false; entry.outside = 0; }
    this.setData({ notice: '原创测试点已放在当前位置' });
  },
  activate() {
    if (!this._visible || !this._tap()) return;
    if (this.data.screen === 'outline') { this.capture(); return; }
    if (this.data.screen === 'diagnostic') return;
    this._lastListActionAt = Date.now();
    const entries = this.listEntries(), entry = entries[this._selected];
    if (entry) { this.openSpot(entry.spot, false); return; }
    const action = this._selected - entries.length;
    if (action === 0) { this.placeDemo(); if (this._position) this.openSpot(this._demo, false); }
    else if (action === 1) { this.refreshStatus(); this.setData({ screen: 'diagnostic' }); }
    else if (action === 2) {
      const preview = !this.data.preview; const saved = this._store.set('seichi.preview', preview);
      this.setData({ preview, notice: saved ? '' : '拍照设置仅本次生效' }); this.renderList();
    } else if (action === 3) this.refreshPoints(true);
    else if (action === 4) this.setData({ notice: '照片保存在本小程序 OPFS，暂不支持导出' });
  },
  move(delta) {
    if (!this._visible || !this._swipe()) return;
    if (this.data.screen === 'list') {
      this._lastListActionAt = Date.now();
      this._hasMoved = true;
      const count = this.listEntries().length + 5;
      this._selected = (this._selected + delta + count) % count; this.renderList();
    } else if (this.data.screen === 'outline') {
      const entries = this.outlineEntries();
      if (!entries.length) return;
      let index = entries.findIndex(e => e.spot.id === this._active.spot.id);
      index = (index + delta + entries.length) % entries.length;
      this.openSpot(entries[index].spot, false);
    }
  },
  updateCard() {
    if (!this._active) return;
    const spot = this._active.spot;
    const entry = this._proximity.entries.find(e => e.spot.id === spot.id);
    this.setData({ cardTitle: spot.work + ' · ' + spot.scene,
      cardDetail: (episodeText(spot) ? episodeText(spot) + ' · ' : '') + distanceText(entry ? entry.distance : Infinity), attribution: '图片：' + spot.origin });
  },
  openSpot(spot, automatic, previewOnly) {
    this._active = { spot, previewOnly: previewOnly === true }; this._outline = null;
    const token = ++this._outlineToken;
    if (Number.isInteger(this._cardTimer) && this._cardTimer >= 0) clearTimeout(this._cardTimer);
    this.clearPhotoTimer();
    this.setData({ screen: 'outline', compact: false, photoMessage: '正在准备轮廓…' }); this.updateCard();
    this.clearCanvas();
    this._cardTimer = setTimeout(() => { if (this._visible && token === this._outlineToken) this.setData({ compact: true }); }, 4000);
    if (automatic) {
      const text = '附近是' + spot.work + '的' + spot.scene + '，可以对照轮廓拍照';
      try {
        if (typeof speechSynthesis !== 'undefined' && typeof speechSynthesis.speak === 'function' && typeof SpeechSynthesisUtterance === 'function') {
          const utterance = new SpeechSynthesisUtterance(text); utterance.lang = 'zh-CN'; speechSynthesis.speak(utterance);
          console.log('语音路径：speechSynthesis');
        } else console.log('语音路径：不可用，跳过播报');
      } catch (e) { console.log('语音不可用：' + e); }
    }
    loadOutline(spot, { store: this._store, network: this._network, pageContext: () => this.context('pixels'),
      isActive: () => this._visible && token === this._outlineToken }).then(outline => {
      if (!this._visible || token !== this._outlineToken || this.data.screen !== 'outline') return;
      this._outline = outline;
      this.setData({ photoMessage: previewOnly ? '没有定位，仅预览测试轮廓' : '' }); this.draw();
    }).catch(e => {
      if (this._visible && token === this._outlineToken) this.setData({ photoMessage: '轮廓不可用：' + e.message });
    });
  },
  context(id) {
    try {
      if (wx && typeof wx.createCanvasContext === 'function') {
        const ctx = wx.createCanvasContext(id, this); if (ctx) return ctx;
      }
      if (typeof this.selectComponent === 'function') {
        const canvas = this.selectComponent('#' + id);
        if (canvas && typeof canvas.getContext === 'function') return canvas.getContext('2d');
      }
    } catch (e) { console.log('画布不可用：' + e); }
    return null;
  },
  clearCanvas() {
    const ctx = this.context('outline');
    if (ctx) { ctx.clearRect(0, 0, 480, 352); if (typeof ctx.flush === 'function') ctx.flush(); else if (typeof ctx.draw === 'function') ctx.draw(); }
  },
  draw() {
    if (!this._ready || !this._outline) return;
    try {
      const ctx = this.context('outline');
      if (!ctx) throw new Error('没有可用的页面画布');
      drawOutline(ctx, this._outline);
    } catch (e) { this.setData({ photoMessage: '轮廓绘制失败：' + e.message }); }
  },
  capture() {
    if (!this._active || this._photos.busy) return;
    // capture() 在本事件栈内调用 takePhoto，前面没有 await 或延时。
    const operation = this._photos.capture(this._active.spot, this._position, this.data.preview);
    const token = this._outlineToken;
    this.clearPhotoTimer();
    this.setData({ photoMessage: '正在拍照并保存…' });
    operation.then(result => {
      if (!this._visible) return;
      this.setData({ photoCount: this._photos.count() }); this.renderList();
      if (token !== this._outlineToken || this.data.screen !== 'outline') return;
      this.setData({ photoMessage: result.indexed ? '已保存到本小程序' : '照片文件已保存，但索引没存上' });
      if (result.indexed) this._photoTimer = setTimeout(() => { this._photoTimer = null; this.setData({ photoMessage: '' }); }, 3000);
    }).catch(e => { if (this._visible && token === this._outlineToken) this.setData({ photoMessage: String(e.message) }); });
  },
  clearPhotoTimer() {
    if (Number.isInteger(this._photoTimer) && this._photoTimer >= 0) clearTimeout(this._photoTimer); this._photoTimer = null;
  },
  back() {
    if (this.data.screen === 'outline' && this._active) {
      for (const entry of this._proximity.entries) if (entry.inside) entry.dismissed = true;
      this._proximity.dismiss(this._active.spot.id);
    }
    this._outlineToken++; if (Number.isInteger(this._cardTimer) && this._cardTimer >= 0) clearTimeout(this._cardTimer); this._cardTimer = null;
    this.clearPhotoTimer();
    this._temple.dispose(); this._active = null; this._outline = null;
    this.setData({ screen: 'list', photoMessage: '' }); this.renderList();
  },
  onKeyDown(event) {
    if (event.code === 'Enter' || event.code === 'ArrowUp' || event.code === 'ArrowDown' || event.code === 'Backspace') this._temple.gestureKeyDown();
  },
  onKeyUp(event) {
    if (!this._visible) return;
    const key = event.code;
    if (key === 'Backspace') {
      this._temple.gestureKeyUp();
      if (this.data.screen !== 'list') { if (event.preventDefault) event.preventDefault(); this.back(); }
      return;
    }
    if (key === 'GlobalHook') { if (event.preventDefault) event.preventDefault(); this._temple.globalHookUp(); return; }
    if (key === 'Enter' || key === 'ArrowUp' || key === 'ArrowDown') {
      if (event.preventDefault) event.preventDefault(); this._temple.gestureKeyUp();
      if (key === 'Enter') this.activate(); else this.move(key === 'ArrowUp' ? -1 : 1);
    }
  }
};
</script>

<page>
  <view class="stage">
    <canvas id="pixels" canvas-id="pixels" width="480" height="352" class="pixels" />
    <canvas id="outline" canvas-id="outline" width="480" height="352" class="{{screen === 'outline' ? 'canvas' : 'hidden-canvas'}}" />
    <view class="panel" ink:if="{{screen === 'list'}}">
      <view class="heading"><text class="title">圣地巡礼</text><text class="muted">{{selectionText}}</text></view>
      <text class="status">{{status}}</text>
      <view class="{{slot0.selected ? 'row selected' : 'row'}}"><text>{{slot0.title}}</text><text class="muted detail">{{slot0.detail}}</text></view>
      <view class="{{slot1.selected ? 'row selected' : 'row'}}"><text>{{slot1.title}}</text><text class="muted detail">{{slot1.detail}}</text></view>
      <view class="{{slot2.selected ? 'row selected' : 'row'}}"><text>{{slot2.title}}</text><text class="muted detail">{{slot2.detail}}</text></view>
      <view class="{{slot3.selected ? 'row selected' : 'row'}}"><text>{{slot3.title}}</text><text class="muted detail">{{slot3.detail}}</text></view>
      <text class="notice">{{notice}}</text>
    </view>
    <view class="overlay" ink:if="{{screen === 'outline'}}">
      <text class="photo-state">{{photoMessage}}</text>
      <view class="{{compact ? 'card compact' : 'card'}}">
        <text class="card-title" ink:if="{{!compact}}">{{cardTitle}}</text>
        <text class="muted" ink:if="{{!compact}}">{{cardDetail}}</text>
        <text class="muted" ink:if="{{!compact}}">{{attribution}}</text>
        <text class="compact-line" ink:if="{{compact}}">{{cardTitle}} · {{cardDetail}} · {{attribution}}</text>
      </view>
    </view>
    <view class="panel diagnostic" ink:if="{{screen === 'diagnostic'}}">
      <text class="title">定位诊断</text>
      <text>纬度 {{latitude}}　经度 {{longitude}}</text>
      <text>当前精度 {{accuracy}}</text>
      <text>采样 {{samples}} 次　最好 {{best}}　中位 {{median}}</text>
      <text class="muted">更新 {{updated}}</text>
      <text>{{status}}</text>
      <text class="notice">最近错误：{{lastError}}</text>
    </view>
  </view>
</page>

<style>
.stage { width: 480px; height: 352px; position: relative; overflow: hidden; background: #000000; color: #40ff5e; font-size: 16px; }
.panel { position: absolute; top: 0; left: 0; width: 480px; height: 352px; padding: 12px 16px; box-sizing: border-box; background: #000000; }
.heading { display: flex; flex-direction: row; justify-content: space-between; align-items: center; height: 28px; }
.title { font-size: 24px; font-weight: 700; }
.muted { color: rgba(64,255,94,0.6); font-size: 13px; }
.status { display: block; font-size: 13px; height: 34px; line-height: 17px; overflow: hidden; margin-top: 4px; }
.row { height: 49px; padding: 4px 8px; box-sizing: border-box; border: 1px solid #000000; overflow: hidden; }
.row text { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row.selected { border-color: #40ff5e; background: rgba(64,255,94,0.08); }
.detail { margin-top: 2px; }
.notice { display: block; margin-top: 6px; font-size: 13px; line-height: 17px; max-height: 66px; overflow: hidden; }
.canvas, .hidden-canvas, .pixels { position: absolute; left: 0; top: 0; width: 480px; height: 352px; }
.hidden-canvas, .pixels { opacity: 0; }
.overlay { position: absolute; left: 0; top: 0; width: 480px; height: 352px; }
.photo-state { position: absolute; top: 8px; left: 16px; width: 448px; font-size: 14px; }
.card { position: absolute; left: 16px; bottom: 8px; width: 448px; padding: 8px 10px; border: 1px solid rgba(64,255,94,0.6); box-sizing: border-box; background: #000000; }
.card text { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 19px; }
.card-title { font-size: 16px; }
.compact { padding: 4px 6px; border-color: rgba(64,255,94,0.4); }
.compact .card-title { font-size: 13px; }
.compact-line { font-size: 11px; color: rgba(64,255,94,0.6); }
.diagnostic text { display: block; margin-bottom: 16px; }
</style>
