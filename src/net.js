/**
 * 联机客户端：房间 + 实时通道。
 *
 * 两种传输，按服务地址自动选：
 *   · 本机 dev-server（地址留空）→ EventSource（SSE）：自带断线重连，Node 端好实现；
 *   · 远端 Cloudflare Worker（有 http(s) 地址）→ WebSocket：Durable Object 推荐的做法，
 *     也不用在 Worker 里维持长 SSE 流。
 *
 * 判定全在服务器，这里只负责「发动作」和「收广播刷状态」。
 */

const STORE_ROOM = 'tone-boss-room';
const STORE_PLAYER = 'tone-boss-player';
const STORE_BASE = 'tone-boss-net-base';

/**
 * 线上（GitHub Pages）没有后端，地址留空时要自动指到 Worker。
 * 部署完 `wrangler deploy` 会打印真实地址，把它填在这里。
 */
export const PUBLIC_BASE = 'https://tone-boss-rooms.tufutac.workers.dev';

function isLocalHost(host) {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host === '';
}

/** 地址怎么定：用户填的 > 本机同源 > 线上 Worker。 */
export function resolveBase(raw) {
  const given = String(raw ?? '').trim().replace(/\/+$/, '');
  if (given) return given;
  let host = '';
  try { host = location.hostname; } catch { host = ''; }
  if (isLocalHost(host)) return '';
  return PUBLIC_BASE;
}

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
    base: resolveBase(baseUrl || readStore(STORE_BASE) || ''),
    roomId: readStore(STORE_ROOM) || '',
    playerId: readStore(STORE_PLAYER) || '',
    room: null,
    connected: false,
    lastError: ''
  };
  let es = null;
  let ws = null;
  let retryTimer = 0;
  let retryDelay = 1200;
  let closedByUs = false;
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
    const raw = await res.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { /* 非 JSON：多半是网关的挑战页或错误页 */ }
    if (!res.ok) {
      // workers.dev 偶发会被 Cloudflare 的 Bot 防护挡住，返回一整页 HTML 而不是 JSON。
      // 这时候直接抛「HTTP 403」用户看不懂，得说清楚是可以换地址解决的。
      const blocked = res.status === 403 || res.status === 503 || /Just a moment|cf_chl/i.test(raw);
      const message = blocked
        ? '云端房间服务被网关拦截了（HTTP ' + res.status + '）。可以在下面的「房间服务地址」里填自己的服务地址，或先用本机 / 内网。'
        : (data?.message || ('请求失败：HTTP ' + res.status));
      const err = new Error(message);
      err.code = data?.error || (blocked ? 'blocked' : 'http_' + res.status);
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

  /** SSE 与 WebSocket 共用的事件处理：两边推的是同一套语义。 */
  function handle(type, data) {
    if (type === 'state') {
      applyRoom(data);
      emit({ type: 'state', room: data });
      return;
    }
    if (type === 'start') { emit({ type: 'start', ...data }); return; }
    if (type === 'hit') { emit({ type: 'hit', ...data }); return; }
    if (type === 'over') { emit({ type: 'over', ...data }); return; }
    if (type === 'ping') return;
    if (type === 'down') {
      const p = state.room?.players?.find((x) => x.id === data.playerId);
      if (p) p.down = Boolean(data.down);
      emit({ type: 'down', ...data });
      return;
    }
    if (type === 'sync') {
      if (state.room) {
        state.room.sync = { ...(state.room.sync || {}), [data.kind]: data.payload };
      }
      emit({ type: 'sync', ...data });
      return;
    }
    if (type === 'move') {
      const p = state.room?.players?.find((x) => x.id === data.playerId);
      if (p) { p.x = data.x; p.y = data.y; }
      emit({ type: 'move', ...data });
    }
  }

  function scheduleReconnect() {
    if (closedByUs || retryTimer) return;
    if (!state.roomId || !state.playerId) return;
    let hidden = false;
    try { hidden = document.visibilityState === 'hidden'; } catch { hidden = false; }
    if (hidden) return; // 页面在后台就先不重连，切回来时再连
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      retryDelay = Math.min(retryDelay * 1.6, 8000);
      connect();
    }, retryDelay);
  }

  function connectSse() {
    const src = new EventSource(endpoint('/api/room/' + state.roomId + '/events?player=' + encodeURIComponent(state.playerId)));
    es = src;
    src.addEventListener('open', () => {
      state.connected = true;
      retryDelay = 1200;
      emit({ type: 'connected' });
    });
    for (const type of ['state', 'start', 'hit', 'down', 'over', 'sync', 'move']) {
      src.addEventListener(type, (ev) => {
        let data = {};
        try { data = JSON.parse(ev.data); } catch { return; }
        handle(type, data);
      });
    }
    src.addEventListener('error', () => {
      state.connected = false;
      emit({ type: 'disconnected' });
    });
  }

  function connectWs() {
    const wsUrl = state.base.replace(/^http/, 'ws') +
      '/api/room/' + state.roomId + '/ws?player=' + encodeURIComponent(state.playerId);
    let socket;
    try {
      socket = new WebSocket(wsUrl);
    } catch (e) {
      state.lastError = e?.message || 'WebSocket 建不起来';
      scheduleReconnect();
      return;
    }
    ws = socket;
    socket.addEventListener('open', () => {
      state.connected = true;
      retryDelay = 1200;
      emit({ type: 'connected' });
    });
    socket.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg && typeof msg.t === 'string') handle(msg.t, msg.d ?? {});
    });
    socket.addEventListener('close', () => {
      state.connected = false;
      if (ws === socket) ws = null;
      emit({ type: 'disconnected' });
      scheduleReconnect();
    });
    socket.addEventListener('error', () => {
      state.lastError = 'WebSocket 连接出错';
    });
  }

  function connect() {
    disconnect();
    closedByUs = false;
    if (!state.roomId || !state.playerId) return;
    if (state.base) connectWs();
    else connectSse();
  }

  function disconnect() {
    closedByUs = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
    if (es) { try { es.close(); } catch { /* ignore */ } }
    es = null;
    if (ws) { try { ws.close(); } catch { /* ignore */ } }
    ws = null;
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
    get transport() { return state.base ? 'ws' : 'sse'; },

    setBase(url) {
      state.base = resolveBase(url);
      writeStore(STORE_BASE, String(url || '').trim());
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

    /** 房主开局。words 是换词池（服务器念对后从里面挑下一个字）。 */
    async start(targetWord, words) { return post('/api/room/' + state.roomId + '/start', { playerId: state.playerId, targetWord, words }); },
    async say(text, word) { return post('/api/room/' + state.roomId + '/say', { playerId: state.playerId, text, word }); },

    /** 倒地（on=true）/ 起身或被队友救起（on=false，传 target 表示救的是谁）。 */
    async down(on, target) {
      return post('/api/room/' + state.roomId + '/down', { playerId: state.playerId, down: Boolean(on), target: target || '' });
    },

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

    /** 刷新页面后把通道接回去（房间还在服务器上就继续用）。 */
    resume() { connect(); },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }
  };
}
