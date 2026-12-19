/* =========================================================================
 * ViajeSync — Real-Time Cloud Sync (Firebase RTDB REST + SSE) & Sharing
 * - Zero external dependencies, works offline with automatic queue flush
 * - Per-section updates so partners editing different tabs never collide
 * - Magic invite links (?trip=CODE&db=URL) & serverless snapshot links (?snap=...)
 * ========================================================================= */
(function () {
  const META_KEYS = {
    dbUrl: 'navidad_eeuu_sync_db_v1',
    roomCode: 'navidad_eeuu_sync_room_v1',
    userName: 'navidad_eeuu_sync_user_v1',
    clientId: 'navidad_eeuu_sync_client_v1',
    dirty: 'navidad_eeuu_sync_dirty_v1'
  };

  const SECTION_LABELS = {
    itinerary: 'Itinerario',
    placeTips: 'Recomendaciones',
    hotels: 'Hoteles',
    bookings: 'Reservas',
    checklist: 'Checklist',
    expenses: 'Gastos',
    visited: 'Favoritos',
    rate: 'Tipo de cambio'
  };

  const SECTIONS = Object.keys(SECTION_LABELS);

  let eventSource = null;
  let reconnectTimer = null;
  let status = 'local'; // 'local' | 'connecting' | 'live' | 'offline' | 'error'
  let lastError = '';
  let hooks = null; // { getSectionData, applySectionData, onStatusChange, showToast, getAllSnapshot, applyAllSnapshot }
  let isApplyingRemote = false;

  function getClientId() {
    let id = localStorage.getItem(META_KEYS.clientId);
    if (!id) {
      id = 'cli-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      try { localStorage.setItem(META_KEYS.clientId, id); } catch (_) {}
    }
    return id;
  }

  function normalizeDbUrl(raw) {
    if (!raw) return '';
    let url = String(raw).trim().replace(/\/+$/, '');
    if (!url) return '';
    if (!/^https:\/\//i.test(url)) {
      url = 'https://' + url.replace(/^http:\/\//i, '');
    }
    try {
      const parsed = new URL(url);
      if (
        !parsed.hostname.endsWith('.firebaseio.com') &&
        !parsed.hostname.endsWith('.firebasedatabase.app')
      ) {
        return '';
      }
      return parsed.origin;
    } catch (_) {
      return '';
    }
  }

  function normalizeRoomCode(raw) {
    if (!raw) return '';
    return String(raw)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32);
  }

  function getConfigDefaultUrl() {
    return normalizeDbUrl((window.VIAJE_SYNC_CONFIG && window.VIAJE_SYNC_CONFIG.firebaseDatabaseUrl) || '');
  }

  function getConfigDefaultRoom() {
    return normalizeRoomCode((window.VIAJE_SYNC_CONFIG && window.VIAJE_SYNC_CONFIG.defaultTripCode) || 'NAVIDAD-EEUU-2026');
  }

  function getDbUrl() {
    const saved = normalizeDbUrl(localStorage.getItem(META_KEYS.dbUrl) || '');
    return saved || getConfigDefaultUrl();
  }

  function getRoomCode() {
    const saved = normalizeRoomCode(localStorage.getItem(META_KEYS.roomCode) || '');
    return saved || getConfigDefaultRoom();
  }

  function getUserName() {
    return (localStorage.getItem(META_KEYS.userName) || '').trim();
  }

  function setUserName(name) {
    const clean = String(name || '').trim().slice(0, 24);
    try { localStorage.setItem(META_KEYS.userName, clean); } catch (_) {}
    return clean;
  }

  function getDirtySet() {
    try {
      const raw = localStorage.getItem(META_KEYS.dirty);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveDirtySet(set) {
    try { localStorage.setItem(META_KEYS.dirty, JSON.stringify(Array.from(set))); } catch (_) {}
  }

  function markDirty(section) {
    const set = getDirtySet();
    set.add(section);
    saveDirtySet(set);
  }

  function clearDirty(section) {
    const set = getDirtySet();
    if (set.delete(section)) saveDirtySet(set);
  }

  function setStatus(nextStatus, errMsg) {
    status = nextStatus;
    lastError = errMsg || '';
    if (hooks && hooks.onStatusChange) {
      hooks.onStatusChange({
        status,
        error: lastError,
        dbUrl: getDbUrl(),
        roomCode: getRoomCode(),
        userName: getUserName(),
        pendingCount: getDirtySet().size
      });
    }
  }

  function getEndpoint(section) {
    const dbUrl = getDbUrl();
    const room = getRoomCode();
    if (!dbUrl || !room) return '';
    if (section) {
      return `${dbUrl}/trips/${encodeURIComponent(room)}/${encodeURIComponent(section)}.json`;
    }
    return `${dbUrl}/trips/${encodeURIComponent(room)}.json`;
  }

  function disconnectStream() {
    clearTimeout(reconnectTimer);
    if (eventSource) {
      try { eventSource.close(); } catch (_) {}
      eventSource = null;
    }
  }

  function applyRemoteEnvelope(section, envelope, silent) {
    if (!SECTIONS.includes(section) || !envelope || typeof envelope !== 'object') return;
    if (envelope.clientId === getClientId()) return; // Ignore echo of our own write
    if (envelope.value === undefined) return;

    isApplyingRemote = true;
    try {
      if (hooks && hooks.applySectionData) {
        hooks.applySectionData(section, envelope.value);
      }
    } finally {
      isApplyingRemote = false;
    }

    if (!silent && hooks && hooks.showToast) {
      const who = envelope.updatedBy ? `${envelope.updatedBy} actualizó` : 'Sincronizado:';
      hooks.showToast(`🔄 ${who} ${SECTION_LABELS[section]}`);
    }
  }

  async function pushSection(section, silentError) {
    if (isApplyingRemote) return false;
    const url = getEndpoint(section);
    if (!url) return false;

    if (!navigator.onLine) {
      markDirty(section);
      setStatus('offline');
      return false;
    }

    const value = hooks && hooks.getSectionData ? hooks.getSectionData(section) : null;
    const payload = {
      value,
      updatedAt: Date.now(),
      updatedBy: getUserName() || 'Compañero',
      clientId: getClientId()
    };

    try {
      const resp = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      clearDirty(section);
      if (status !== 'live') setStatus('live');
      else setStatus('live');
      return true;
    } catch (err) {
      markDirty(section);
      if (!navigator.onLine) {
        setStatus('offline');
      } else {
        setStatus('error', err.message || 'Error al sincronizar');
        if (!silentError && hooks && hooks.showToast) {
          hooks.showToast('⚠️ Sin sync nube (guardado en local)');
        }
      }
      return false;
    }
  }

  async function flushDirtySections() {
    const dirty = Array.from(getDirtySet());
    if (dirty.length === 0) return;
    for (const section of dirty) {
      await pushSection(section, true);
    }
  }

  async function initialSyncAndConnect(options) {
    const opts = options || {};
    disconnectStream();

    const dbUrl = getDbUrl();
    const room = getRoomCode();
    if (!dbUrl || !room) {
      setStatus('local');
      return;
    }

    if (!navigator.onLine) {
      setStatus('offline');
      return;
    }

    setStatus('connecting');

    try {
      const resp = await fetch(getEndpoint(), { cache: 'no-store' });
      if (!resp.ok) {
        throw new Error(
          resp.status === 401 || resp.status === 403
            ? 'Permiso denegado en reglas de Firebase'
            : `HTTP ${resp.status}`
        );
      }

      const remoteData = await resp.json();
      const dirty = getDirtySet();

      if (!remoteData || typeof remoteData !== 'object') {
        // Brand-new trip room: seed Firebase with local data
        for (const section of SECTIONS) {
          await pushSection(section, true);
        }
        if (opts.notify && hooks && hooks.showToast) {
          hooks.showToast(`☁️ Sala ${room} creada y sincronizada`);
        }
      } else {
        // Room exists: pull non-dirty remote sections, then flush any offline local edits
        let appliedAny = false;
        for (const section of SECTIONS) {
          if (remoteData[section] && !dirty.has(section)) {
            applyRemoteEnvelope(section, remoteData[section], true);
            appliedAny = true;
          }
        }
        await flushDirtySections();
        if (opts.notify && hooks && hooks.showToast) {
          hooks.showToast(
            appliedAny
              ? `☁️ Conectado a ${room} (datos actualizados)`
              : `☁️ Conectado a la sala ${room}`
          );
        }
      }

      openRealtimeStream();
    } catch (err) {
      if (!navigator.onLine) {
        setStatus('offline');
      } else {
        setStatus('error', err.message || 'No se pudo conectar');
        if (opts.notify && hooks && hooks.showToast) {
          hooks.showToast(`❌ Error sync: ${err.message || 'revisa URL/reglas'}`);
        }
      }
    }
  }

  function openRealtimeStream() {
    disconnectStream();
    const endpoint = getEndpoint();
    if (!endpoint || !navigator.onLine) return;

    try {
      eventSource = new EventSource(endpoint);

      eventSource.addEventListener('open', () => {
        setStatus('live');
      });

      eventSource.addEventListener('put', (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (!msg || !msg.data) return;
          if (msg.path === '/') {
            for (const section of SECTIONS) {
              if (msg.data[section]) {
                applyRemoteEnvelope(section, msg.data[section], false);
              }
            }
          } else {
            const section = msg.path.replace(/^\/+/, '').split('/')[0];
            if (SECTIONS.includes(section)) {
              applyRemoteEnvelope(section, msg.data, false);
            }
          }
        } catch (_) {}
      });

      eventSource.addEventListener('patch', (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (!msg || !msg.data) return;
          if (msg.path === '/') {
            for (const section of Object.keys(msg.data)) {
              if (SECTIONS.includes(section)) {
                applyRemoteEnvelope(section, msg.data[section], false);
              }
            }
          }
        } catch (_) {}
      });

      eventSource.addEventListener('cancel', () => {
        disconnectStream();
        setStatus('error', 'Permiso revocado en Firebase');
      });

      eventSource.onerror = () => {
        if (!navigator.onLine) {
          disconnectStream();
          setStatus('offline');
          return;
        }
        // Reconnect gently after a short backoff
        disconnectStream();
        setStatus('connecting');
        reconnectTimer = setTimeout(() => {
          initialSyncAndConnect({ notify: false });
        }, 5000);
      };
    } catch (err) {
      setStatus('error', err.message || 'Stream no disponible');
    }
  }

  // Encode/decode compact UTF-8 Base64 snapshot for serverless 1-tap sharing
  function encodeSnapshot(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeSnapshot(str) {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json);
  }

  function getBaseAppUrl() {
    return window.location.origin + window.location.pathname;
  }

  function buildShareUrl(includeSnapshotIfLocal) {
    const base = getBaseAppUrl();
    const dbUrl = getDbUrl();
    const room = getRoomCode();
    const params = new URLSearchParams();

    if (dbUrl && room) {
      params.set('trip', room);
      // Only include &db= if it isn't already baked into sync-config.js
      if (dbUrl !== getConfigDefaultUrl()) {
        params.set('db', dbUrl);
      }
      return `${base}?${params.toString()}`;
    }

    if (includeSnapshotIfLocal && hooks && hooks.getAllSnapshot) {
      try {
        const snap = encodeSnapshot(hooks.getAllSnapshot());
        if (snap.length < 6000) {
          params.set('snap', snap);
          return `${base}?${params.toString()}`;
        }
      } catch (_) {}
    }

    return base;
  }

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return `EEUU-${suffix}`;
  }

  function handleIncomingUrlParams() {
    const params = new URLSearchParams(window.location.search);
    let handledInvite = false;
    let initialTab = params.get('tab');

    const incomingDb = normalizeDbUrl(params.get('db') || '');
    const incomingTrip = normalizeRoomCode(params.get('trip') || '');
    const incomingSnap = params.get('snap') || '';

    if (incomingDb) {
      try { localStorage.setItem(META_KEYS.dbUrl, incomingDb); } catch (_) {}
      handledInvite = true;
    }
    if (incomingTrip) {
      try { localStorage.setItem(META_KEYS.roomCode, incomingTrip); } catch (_) {}
      handledInvite = true;
    }

    if (incomingSnap && hooks && hooks.applyAllSnapshot) {
      try {
        const parsed = decodeSnapshot(incomingSnap);
        hooks.applyAllSnapshot(parsed);
        if (hooks.showToast) {
          hooks.showToast('✅ Datos del viaje cargados desde el enlace');
        }
        handledInvite = true;
      } catch (_) {
        if (hooks.showToast) hooks.showToast('⚠️ No se pudo leer el enlace compartido');
      }
    }

    // Clean sensitive/one-shot query params from address bar
    if (handledInvite || initialTab) {
      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch (_) {}
    }

    return { handledInvite, initialTab };
  }

  window.ViajeSync = {
    init(appHooks) {
      hooks = appHooks;
      const { handledInvite, initialTab } = handleIncomingUrlParams();

      window.addEventListener('online', () => {
        if (getDbUrl()) {
          if (hooks && hooks.showToast) hooks.showToast('🌐 Conexión recuperada · Sincronizando...');
          initialSyncAndConnect({ notify: false });
        } else {
          setStatus('local');
        }
      });

      window.addEventListener('offline', () => {
        disconnectStream();
        setStatus('offline');
      });

      // Re-sync when user returns to PWA from background (critical on iOS!)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && getDbUrl() && navigator.onLine) {
          initialSyncAndConnect({ notify: false });
        }
      });

      if (getDbUrl()) {
        initialSyncAndConnect({ notify: handledInvite });
      } else {
        setStatus(navigator.onLine ? 'local' : 'offline');
      }

      return { initialTab };
    },

    configure({ dbUrl, roomCode, userName }) {
      if (userName !== undefined) setUserName(userName);

      const cleanUrl = normalizeDbUrl(dbUrl);
      if (dbUrl && !cleanUrl) {
        if (hooks && hooks.showToast) {
          hooks.showToast('❌ URL inválida (debe ser *.firebaseio.com o *.firebasedatabase.app)');
        }
        return false;
      }

      const cleanRoom = normalizeRoomCode(roomCode) || getConfigDefaultRoom();

      try {
        if (cleanUrl) localStorage.setItem(META_KEYS.dbUrl, cleanUrl);
        else localStorage.removeItem(META_KEYS.dbUrl);
        localStorage.setItem(META_KEYS.roomCode, cleanRoom);
      } catch (_) {}

      if (cleanUrl) {
        initialSyncAndConnect({ notify: true });
      } else {
        disconnectStream();
        setStatus(navigator.onLine ? 'local' : 'offline');
        if (hooks && hooks.showToast) hooks.showToast('Modo local activado (sin nube)');
      }
      return true;
    },

    disconnect() {
      disconnectStream();
      try { localStorage.removeItem(META_KEYS.dbUrl); } catch (_) {}
      setStatus(navigator.onLine ? 'local' : 'offline');
      if (hooks && hooks.showToast) hooks.showToast('Desconectado de la nube');
    },

    notifyLocalChange(section) {
      if (isApplyingRemote || !SECTIONS.includes(section)) return;
      if (!getDbUrl()) return;
      pushSection(section, false);
    },

    forceSync() {
      if (!getDbUrl()) {
        if (hooks && hooks.showToast) hooks.showToast('Configura primero la URL de Firebase');
        return;
      }
      initialSyncAndConnect({ notify: true });
    },

    getState() {
      return {
        status,
        error: lastError,
        dbUrl: getDbUrl(),
        roomCode: getRoomCode(),
        userName: getUserName(),
        pendingCount: getDirtySet().size,
        isConfigured: Boolean(getDbUrl())
      };
    },

    setUserName,
    generateRoomCode,
    buildShareUrl
  };
})();
