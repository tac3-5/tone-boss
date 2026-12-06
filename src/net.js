/**
 * 联机客户端：房间 + SSE。
 *
 * 为什么只有这么一点代码：
 *   · 音频不出本机，识别在本地跑，这里只负责「我念对了」这一句；
 *   · 判定全在服务器，客户端不做任何扣血计算，只按服务器广播刷 UI；
 *   · 用 EventSource 而不是 WebSocket —— 断线重连是浏览器自带的。
 */

const STORE_ROOM = 'tone-boss-room';
const STORE_PLAYER = 'tone-boss-player';
const STORE_BASE = 'tone-boss-net-base';

function readStore(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function writeStore(key, value) {
  try {
    if (value) sessionStorage.setItem(key, String(value));
    else sessionStorage.removeItem(key);
  } catch { /* 隐私模式忽略 */ }
}

export function createNet({ baseUrl = '', log = () => {} } = {}) {
  const state = {
    base: String(baseUrl || '').replace(/\/+$/, ''),
    roomId: readStore(STORE_ROOM) || '',
    playerId: readStore(STORE_PLAYER) || '',
    room: null,
    connected: false,
    lastError: ''
  };
  let es = null;
  const listeners = new Set();

  function emit(event) {
    for (const fn of listeners) {
      try { fn(event); } catch (e) { log('联机事件处理出错', { error: e?.message }); }
    }
  }

  function endpoint(path) {
    return state.base + path;
  }

  async function post(path, body) {
    const res = await fetch(endpoint(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {})
    });
    let data = {};
    try { data = await res.json(); } catch { /* 空响应 */ }
    if (!res.ok) {
      const err = new Error(data?.message || ('请求失败：HTTP ' + res.status));
      err.code = data?.error || 'http_' + res.status;
      throw err;
    }
    return data;
  }

  function applyRoom(room) {
    if (!room) return;
    state.room = room;
    writeStore(STORE_ROOM, room.id);
    writeStore(STORE_PLAYER, state.playerId);
  }

  function connect() {
    disconnect();
    if (!state.roomId || !state.playerId) return;
    const src = new EventSource(endpoint('/api/room/' + state.roomId + '/events?player=' + encodeURIComponent(state.playerId)));
    es = src;
    src.addEventListener('open', () => { state.connected = true; emit({ type: 'connected' }); });
    src.addEventListener('state', (ev) => {
      const room = JSON.parse(ev.data);
      applyRoom(room);
      emit({ type: 'state', room });
    });
    src.addEventListener('start', (ev) => {
      const data = JSON.parse(ev.data);
      emit({ type: 'start', ...data });
    });
    src.addEventListener('hit', (ev) => {
      const data = JSON.parse(ev.data);
      emit({ type: 'hit', ...data });
    });
    src.addEventListener('down', (ev) => {
      const data = JSON.parse(ev.data);
      const p = state.room?.players?.find((x) => x.id === data.playerId);
      if (p) p.down = Boolean(data.down);
      emit({ type: 'down', ...data });
    });
    src.addEventListener('over', (ev) => {
      const data = JSON.parse(ev.data);
      emit({ type: 'over', ...data });
    });
    // 情景对话 / 地图辨析的联机同步：服务器把 payload 原样转给所有人，
    // 顺手存进快照，后来的人在 state 事件里就能拿到 sync 这一块。
    src.addEventListener('sync', (ev) => {
      const data = JSON.parse(ev.data);
      if (state.room) {
        state.room.sync = { ...(state.room.sync || {}), [data.kind]: data.payload };
      }
      emit({ type: 'sync', ...data });
    });
    src.addEventListener('move', (ev) => {
      const data = JSON.parse(ev.data);
      // 直接把坐标补进本地快照，listener 拿 net.players 就能画队友。
      const p = state.room?.players?.find((x) => x.id === data.playerId);
      if (p) { p.x = data.x; p.y = data.y; }
      emit({ type: 'move', ...data });
    });
    src.addEventListener('error', () => {
      state.connected = false;
      emit({ type: 'disconnected' });
    });
  }

  function disconnect() {
    if (es) { try { es.close(); } catch { /* ignore */ } }
    es = null;
    state.connected = false;
  }

  return {
    get state() { return state; },
    get room() { return state.room; },
    get roomId() { return state.roomId; },
    get playerId() { return state.playerId; },
    get isOnline() { return Boolean(state.roomId && state.playerId); },
    get players() { return state.room?.players ?? []; },
    get me() { return (state.room?.players ?? []).find((p) => p.id === state.playerId) ?? null; },
    get isHost() { return Boolean(state.room && state.room.hostId === state.playerId); },

    setBase(url) {
      state.base = String(url || '').replace(/\/+$/, '');
      writeStore(STORE_BASE, state.base);
    },

    /** mode: 'coop'（一起打 Boss）| 'story'（情景对话）| 'map'（地图辨析） */
    async create(name, mode = 'coop') {
      const data = await post('/api/room/create', { name, mode });
      state.roomId = data.roomId;
      state.playerId = data.playerId;
      applyRoom(data.room);
      connect();
      log('已创建房间 ' + data.roomId);
      return data;
    },

    async join(code, name) {
      const id = String(code || '').trim().toUpperCase();
      if (!id) throw new Error('请输入房间码');
      const data = await post('/api/room/' + id + '/join', { name });
      state.roomId = data.roomId;
      state.playerId = data.playerId;
      applyRoom(data.room);
      connect();
      log('已加入房间 ' + data.roomId);
      return data;
    },

    async ready(on) { return post('/api/room/' + state.roomId + '/ready', { playerId: state.playerId, ready: Boolean(on) }); },
    /**
   * 房主开局。
   * @param {string} targetWord 第一个字
   * @param {string[]} [words]  换词池（服务器念对后从里面挑下一个字；不传就用兜底池）
   */
  async start(targetWord, words) { return post('/api/room/' + state.roomId + '/start', { playerId: state.playerId, targetWord, words }); },
    async say(text, word) { return post('/api/room/' + state.roomId + '/say', { playerId: state.playerId, text, word }); },

    /** 倒地（on=true）/ 起身或被队友救起（on=false，传 target 表示救的是谁）。 */
    async down(on, target) {
      return post('/api/room/' + state.roomId + '/down', { playerId: state.playerId, down: Boolean(on), target: target || '' });
    },

    /**
     * 同步情景对话 / 地图辨析的进度。kind 只能是 story / map。
     * 这两个模式没有服务器裁定，谁都能写；房间里后来的人靠快照对齐。
     */
    async sync(kind, payload) {
      if (!state.roomId || !state.playerId) return null;
      try {
        return await post('/api/room/' + state.roomId + '/sync', {
          playerId: state.playerId, kind, payload: payload || {}
        });
      } catch (e) {
        log('同步失败', { kind, error: e?.message });
        return null;
      }
    },

    /** 上报自己的位置（每 140ms 一次，不阻塞主循环）。竖版两个轴都要同步。 */
    async move(x, y) {
      try { await post('/api/room/' + state.roomId + '/move', { playerId: state.playerId, x, y }); } catch { /* 掉一次不要紧 */ }
    },

    async leave() {
      try {
        if (state.roomId && state.playerId) await post('/api/room/' + state.roomId + '/leave', { playerId: state.playerId });
      } catch { /* 房间可能已经没了 */ }
      disconnect();
      state.roomId = '';
      state.playerId = '';
      state.room = null;
      writeStore(STORE_ROOM, '');
      writeStore(STORE_PLAYER, '');
    },

    /** 刷新页面后把 SSE 接回去（房间还在服务器内存里就继续用）。 */
    resume() { connect(); },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
  };
}
