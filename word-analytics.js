/*
 * word-analytics.js — usage, device, performance and stability tracker for The Word
 * (Capacitor / Android WebView). No dependencies. Load as a plain <script> (window.WordAnalytics)
 * or require/import it.
 *
 * QUICK START
 *   WordAnalytics.init({
 *     endpoint: 'https://your-server.example.com',
 *     apiKey: 'APP_KEY',
 *     appVersion: '1.0.0',
 *     analyticsDefault: true,   // usage stats on until the user turns them off
 *     supportDefault: true      // remote support on until the user turns it off
 *   });
 *   WordAnalytics.registerFeatures(['nav.open', 'mouth.ask', 'orb.trials.start', 'settings.open']);
 *   WordAnalytics.screen('Navigation');
 *   const ask = WordAnalytics.wrap('mouth.ask', askTheMouth);   // times every call, records failures
 *
 * DATA CATEGORIES (each switchable / prioritised / sampled from the portal, no new APK needed)
 *   engagement   screens, taps on controls, scroll depth, feature use, sessions
 *   device       model, OS, screen, language, time zone, battery, network, memory, storage
 *   performance  start-up time, function timings, frame rate, freezes (long tasks)
 *   stability    JS errors, unhandled promise failures, failed functions, native crashes
 *   acquisition  first open, download source / campaign
 *   content      Mouth conversations            — ONLY after setContentSharing(true)  (separate opt-in)
 *   location     precise GPS position           — ONLY after setLocationSharing(true) (separate opt-in)
 *
 * NEVER COLLECTED: what users type into inputs, keystroke timing, contacts, other apps, device files.
 */
(function (root) {
  'use strict';

  var LS = {
    device: 'wa_device_id', session: 'wa_session', queue: 'wa_queue', config: 'wa_config2',
    user: 'wa_user_id', consent: 'wa_consent', support: 'wa_support_mode',
    content: 'wa_content_optin', location: 'wa_location_optin', notice: 'wa_notice_shown',
    firstOpen: 'wa_first_open', catalog: 'wa_catalog_sent'
  };
  var SESSION_IDLE_MS = 30 * 60 * 1000;
  var MAX_QUEUE = 3000;
  var CATEGORIES = ['engagement', 'device', 'performance', 'stability', 'acquisition', 'content', 'location'];

  function defaultCategories() {
    return {
      engagement:  { enabled: true, priority: 'normal',  sampleRate: 1 },
      device:      { enabled: true, priority: 'normal',  sampleRate: 1 },
      performance: { enabled: true, priority: 'low',     sampleRate: 1 },
      stability:   { enabled: true, priority: 'instant', sampleRate: 1 },
      acquisition: { enabled: true, priority: 'instant', sampleRate: 1 },
      content:     { enabled: true, priority: 'normal',  sampleRate: 1 },
      location:    { enabled: true, priority: 'normal',  sampleRate: 1 }
    };
  }

  var state = {
    opts: null,
    config: {
      enabled: true,
      sampleRate: 1,            // share of DEVICES that report at all (0..1)
      flushIntervalMs: 5000,    // batch send interval ("near real time")
      batchSize: 25,
      configRefreshMs: 5 * 60 * 1000,
      categories: defaultCategories(),
      dropEvents: [],           // event names to drop; trailing * = prefix match
      dropProps: [],            // property names to strip from every event
      autoTaps: true,
      autoScroll: true,
      fpsSampleEveryMs: 60000,  // 0 = off
      longTaskMs: 200,          // main-thread block counted as a freeze
      features: {},             // feature switches: { 'orb.trials': false }
      debug: false              // set per device from the portal: sends everything instantly + all logs
    },
    logs: [],
    queue: [], timer: null, configTimer: null, supportTimer: null, sending: false,
    currentScreen: null, screenStartedAt: 0, scrollMax: 0, tapsOnScreen: 0,
    superProps: {}, tests: {}, freezes: { count: 0, maxMs: 0 }
  };

  // ---------------- small helpers ----------------
  function lsGet(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { root.localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { root.localStorage.removeItem(k); } catch (e) {} }
  function jget(k, d) { try { var v = lsGet(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function now() { return Date.now(); }
  function perfNow() { return root.performance && root.performance.now ? root.performance.now() : Date.now(); }
  function uuid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  function plugins() { try { return (root.Capacitor && root.Capacitor.Plugins) || {}; } catch (e) { return {}; } }
  function platform() { try { if (root.Capacitor && root.Capacitor.getPlatform) return root.Capacitor.getPlatform(); } catch (e) {} return 'web'; }

  function deviceId() { var id = lsGet(LS.device); if (!id) { id = uuid(); lsSet(LS.device, id); } return id; }
  function sessionInfo() {
    var s = jget(LS.session, null), t = now();
    var isNew = !s || t - s.last > SESSION_IDLE_MS;
    if (isNew) s = { id: uuid(), started: t, last: t, n: (s && s.n ? s.n : 0) + 1 };
    s.last = t; lsSet(LS.session, JSON.stringify(s));
    return { id: s.id, isNew: isNew, number: s.n };
  }

  function hasConsent() { return lsGet(LS.consent) === 'yes'; }
  function hash01(str) { var h = 0; for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0; return (h % 10000) / 10000; }
  function deviceInSample() { var r = Number(state.config.sampleRate); return !(r < 1) || hash01(deviceId()) < r; }

  function cat(name) {
    var c = (state.config.categories || {})[name];
    return c || { enabled: true, priority: 'normal', sampleRate: 1 };
  }

  function eventDropped(name) {
    var list = state.config.dropEvents || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (p === name || (p.slice(-1) === '*' && name.indexOf(p.slice(0, -1)) === 0)) return true;
    }
    return false;
  }

  function cleanProps(p, maxStr) {
    var out = {}, drop = state.config.dropProps || [];
    if (!p || typeof p !== 'object') return out;
    Object.keys(p).slice(0, 40).forEach(function (k) {
      if (drop.indexOf(k) !== -1) return;
      var v = p[k];
      if (v === null || typeof v === 'boolean') out[k] = v;
      else if (typeof v === 'number') { if (isFinite(v)) out[k] = v; }
      else if (typeof v === 'string') out[k] = v.slice(0, maxStr || 200);
    });
    return out;
  }

  // ---------------- simulator mode (portal → Simulator tab) ----------------
  // When the app is loaded inside the portal's simulator (index.html?wa_sim=1 in an iframe), the tracker
  // fakes the device (Capacitor plugins), applies that device's settings, and sends everything to the
  // portal window instead of the server, so simulations never mix with real data.
  var SIM = null;
  try {
    if (/[?&]wa_sim=1/.test(root.location.search) && root.parent !== root && root.parent.__WA_SIM) SIM = root.parent.__WA_SIM;
  } catch (e) { SIM = null; }
  function simPost(msg) { try { root.parent.postMessage(Object.assign({ source: 'wa_sim' }, msg), '*'); } catch (e) {} }
  var navListeners = [];
  if (SIM) {
    var p0 = SIM.profile || {};
    var mockListeners = { networkStatusChange: [], appStateChange: [] };
    var mock = {
      Device: {
        getInfo: function () { return Promise.resolve({ model: p0.model || 'Simulated', manufacturer: p0.manufacturer || '', operatingSystem: 'android', osVersion: p0.os_version || '', platform: 'android', webViewVersion: p0.webview_version || '', isVirtual: true, memUsed: null }); },
        getBatteryInfo: function () { return Promise.resolve({ batteryLevel: (SIM.battery != null ? SIM.battery : (p0.battery_pct != null ? p0.battery_pct : 80)) / 100, isCharging: false }); },
        getId: function () { return Promise.resolve({ identifier: 'simulator' }); }
      },
      Network: {
        getStatus: function () { return Promise.resolve({ connected: SIM.network !== 'offline', connectionType: SIM.network === 'offline' ? 'none' : (p0.network_type || 'wifi') }); },
        addListener: function (ev, fn) { (mockListeners[ev] = mockListeners[ev] || []).push(fn); return { remove: function () {} }; }
      },
      App: { addListener: function (ev, fn) { (mockListeners[ev] = mockListeners[ev] || []).push(fn); return { remove: function () {} }; } },
      Geolocation: { getCurrentPosition: function () { return Promise.reject(new Error('Location is not simulated')); } }
    };
    if (!root.Capacitor) root.Capacitor = { getPlatform: function () { return 'android'; }, isNativePlatform: function () { return false; }, Plugins: {} };
    root.Capacitor.Plugins = root.Capacitor.Plugins || {};
    Object.keys(mock).forEach(function (k) { if (!root.Capacitor.Plugins[k]) root.Capacitor.Plugins[k] = mock[k]; });
    SIM._emit = function (ev, data) { (mockListeners[ev] || []).forEach(function (fn) { try { fn(data); } catch (e) {} }); };
    try { root.localStorage.setItem('wa_consent', 'yes'); root.localStorage.setItem('wa_device_id', 'sim-' + (SIM.deviceId || 'device')); } catch (e) {}

    // Simulated network conditions for the app's own requests.
    if (root.fetch) {
      var realFetch = root.fetch;
      root.fetch = function (input, init) {
        if (SIM.network === 'offline') return Promise.reject(new TypeError('Failed to fetch (simulated offline)'));
        var delay = SIM.network === 'slow' ? 1500 + Math.random() * 1500 : 0;
        var self = this, args = arguments;
        return new Promise(function (r) { setTimeout(r, delay); }).then(function () { return realFetch.apply(self, args); });
      };
    }
    root.addEventListener('message', function (e) {
      var m = e.data || {};
      if (m.source !== 'wa_portal') return;
      if (m.type === 'update') {
        if (m.network !== undefined) { SIM.network = m.network; SIM._emit('networkStatusChange', { connected: m.network !== 'offline', connectionType: m.network === 'offline' ? 'none' : 'wifi' }); }
        if (m.battery !== undefined) SIM.battery = m.battery;
        if (m.config) applyConfig(m.config);
      }
      if (m.type === 'command') runCommand(m.command);
      if (m.type === 'replay') replayStep(m.step);
      if (m.type === 'lifecycle') SIM._emit('appStateChange', { isActive: !!m.active });
    });
  }

  function replayStep(step) {
    if (!step) return;
    var result = { ok: true, note: '' };
    try {
      if (step.type === 'screen') {
        if (navListeners.length) { navListeners.forEach(function (fn) { fn(step.name); }); result.note = 'navigated to ' + step.name; }
        else { result.ok = false; result.note = 'App has no WordAnalytics.onNavigate() handler, so screens cannot be replayed'; }
      } else if (step.type === 'tap') {
        var t = step.target || '';
        var el = null;
        try { el = root.document.querySelector('[data-track="' + t.replace(/"/g, '') + '"]') || root.document.getElementById(t); } catch (e) {}
        if (!el) {
          var all = root.document.querySelectorAll('button,a,[role=button]');
          for (var i = 0; i < all.length; i++) if ((all[i].textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) === t) { el = all[i]; break; }
        }
        if (el) { el.click(); result.note = 'tapped ' + t; } else { result.ok = false; result.note = 'Could not find "' + t + '" on this screen'; }
      } else if (step.type === 'input') {
        var f = null, key = (step.field || '').replace(/"/g, '');
        try {
          f = root.document.querySelector('[data-track="' + key + '"]') || root.document.getElementById(key) ||
              root.document.querySelector('[name="' + key + '"]') || root.document.querySelector('[aria-label="' + key + '"]') ||
              root.document.querySelector('[placeholder="' + key + '"]');
        } catch (e) {}
        if (!f) { result.ok = false; result.note = 'Could not find field "' + step.field + '"'; }
        else {
          var val = step.value != null ? step.value : (step.placeholder || 'sample text');
          var setter = Object.getOwnPropertyDescriptor(f.tagName === 'TEXTAREA' ? root.HTMLTextAreaElement.prototype : root.HTMLInputElement.prototype, 'value');
          if (setter && setter.set) setter.set.call(f, val); else f.value = val;
          f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true }));
          if (step.submit) {
            f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            if (f.form && f.form.requestSubmit) f.form.requestSubmit();
          }
          result.note = (step.value != null ? 'typed recorded text into ' : 'typed placeholder (user did not opt in) into ') + step.field;
        }
      } else { result.note = 'shown only (not replayable): ' + step.type + ' ' + (step.name || ''); }
    } catch (e) { result.ok = false; result.note = e.message; }
    simPost({ type: 'replay_result', step: step, result: result });
  }

  // ---------------- core queue ----------------
  /**
   * opts: { category, duration_ms, ok, error, force, maxStr, catalog }
   * force = bypass analytics consent (used only for support-mode on/off notices)
   */
  function enqueue(type, name, props, opts) {
    opts = opts || {};
    if (!state.opts) return;
    var category = opts.category || 'engagement';
    var c = cat(category);
    if (!opts.force) {
      if (!state.config.enabled || !deviceInSample()) return;
      if (category === 'content') { if (lsGet(LS.content) !== 'yes') return; }
      else if (category === 'location') { if (lsGet(LS.location) !== 'yes') return; }
      else if (!hasConsent()) return;
      if (!c.enabled || eventDropped(name)) return;
      if (!state.config.debug && c.priority === 'low' && Math.random() >= Number(c.sampleRate == null ? 1 : c.sampleRate)) return;
      if (!state.config.debug && c.priority !== 'low' && c.sampleRate < 1 && Math.random() >= c.sampleRate) return;
    }
    var sess = sessionInfo();
    if (sess.isNew && !opts.force && name !== 'session_start') {
      pushEvent('session_start', 'session_start', { session_number: sess.number }, { category: 'engagement' }, sess.id);
      setTimeout(collectDeviceInfo, 0);
      setTimeout(collectLocation, 0);
    }
    pushEvent(type, name, props, opts, sess.id);
    if (SIM || state.config.debug || c.priority === 'instant' || state.queue.length >= state.config.batchSize) flush();
  }

  function pushEvent(type, name, props, opts, sid) {
    opts = opts || {};
    var ev = {
      id: uuid(), ts: now(), type: type, name: String(name).slice(0, 120),
      category: opts.category || 'engagement',
      props: Object.assign({}, opts.category === 'content' ? {} : state.superProps, cleanProps(props, opts.maxStr)),
      session_id: sid, device_id: deviceId(), user_id: lsGet(LS.user) || null,
      screen: state.currentScreen, app_version: state.opts.appVersion || null, platform: platform()
    };
    if (opts.duration_ms != null && isFinite(opts.duration_ms)) ev.duration_ms = Math.round(opts.duration_ms);
    if (opts.ok != null) ev.ok = !!opts.ok;
    if (opts.error) ev.error = String(opts.error).slice(0, 1000);
    if (opts.catalog) ev.catalog = opts.catalog.slice(0, 500).map(function (s) { return String(s).slice(0, 120); });
    state.queue.push(ev);
    if (state.queue.length > MAX_QUEUE) state.queue.splice(0, state.queue.length - MAX_QUEUE);
    lsSet(LS.queue, JSON.stringify(state.queue));
  }

  function base() { return state.opts.endpoint.replace(/\/$/, ''); }
  function q() { return '?key=' + encodeURIComponent(state.opts.apiKey) + '&device=' + encodeURIComponent(deviceId()); }

  function flush(useBeacon) {
    if (!state.opts || state.sending || !state.queue.length) return Promise.resolve();
    if (SIM) {
      simPost({ type: 'events', events: state.queue.slice() });
      state.queue = []; lsSet(LS.queue, '[]');
      return Promise.resolve();
    }
    var batch = state.queue.slice(0, 200);
    var body = JSON.stringify({ events: batch });
    var url = base() + '/v1/events' + q();
    function done() { state.queue.splice(0, batch.length); lsSet(LS.queue, JSON.stringify(state.queue)); }
    if (useBeacon && root.navigator && root.navigator.sendBeacon) {
      try { if (root.navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))) done(); } catch (e) {}
      return Promise.resolve();
    }
    state.sending = true;
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: body, keepalive: body.length < 60000 })
      .then(function (r) { if (r.ok) done(); })
      .catch(function () {})
      .then(function () { state.sending = false; });
  }

  function schedule() {
    if (state.timer) clearInterval(state.timer);
    state.timer = setInterval(flush, state.config.debug ? 1000 : Math.max(1000, state.config.flushIntervalMs));
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    var prevInterval = state.config.flushIntervalMs, prevDebug = state.config.debug, prevFps = state.config.fpsSampleEveryMs;
    Object.keys(state.config).forEach(function (k) {
      if (cfg[k] === undefined) return;
      if (k === 'categories') {
        var merged = defaultCategories();
        Object.keys(cfg.categories || {}).forEach(function (n) { merged[n] = Object.assign({}, merged[n] || {}, cfg.categories[n]); });
        state.config.categories = merged;
      } else state.config[k] = cfg[k];
    });
    lsSet(LS.config, JSON.stringify(state.config));
    if (state.config.flushIntervalMs !== prevInterval || state.config.debug !== prevDebug) schedule();
    if (state.config.fpsSampleEveryMs !== prevFps) startFps();
  }

  function refreshConfig() {
    if (SIM) { applyConfig(SIM.config); return Promise.resolve(); }
    return fetch(base() + '/v1/config' + q())
      .then(function (r) { return r.ok ? r.json() : null; }).then(applyConfig).catch(function () {});
  }

  // ---------------- automatic collection ----------------
  function collectDeviceInfo() {
    var info = {
      screen_w: root.screen ? root.screen.width : null, screen_h: root.screen ? root.screen.height : null,
      pixel_ratio: root.devicePixelRatio || null,
      viewport_w: root.innerWidth || null, viewport_h: root.innerHeight || null,
      language: root.navigator ? root.navigator.language : null,
      timezone: (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return null; } })(),
      device_memory_gb: root.navigator && root.navigator.deviceMemory ? root.navigator.deviceMemory : null,
      cpu_cores: root.navigator && root.navigator.hardwareConcurrency ? root.navigator.hardwareConcurrency : null,
      user_agent: root.navigator ? String(root.navigator.userAgent).slice(0, 200) : null,
      network_type: root.navigator && root.navigator.connection ? root.navigator.connection.effectiveType : null,
      online: root.navigator ? root.navigator.onLine : null,
      webgl: (function () {
        try {
          var c = root.document.createElement('canvas');
          var gl = c.getContext('webgl2') ? 'webgl2' : (c.getContext('webgl') ? 'webgl1' : 'none');
          return gl;
        } catch (e) { return null; }
      })()
    };
    var p = plugins(), tasks = [];
    if (p.Device && p.Device.getInfo) {
      tasks.push(p.Device.getInfo().then(function (d) {
        info.model = d.model; info.manufacturer = d.manufacturer; info.os = d.operatingSystem;
        info.os_version = d.osVersion; info.android_sdk = d.androidSDKVersion || null;
        info.webview_version = d.webViewVersion; info.is_virtual = d.isVirtual;
        info.mem_used_mb = d.memUsed ? Math.round(d.memUsed / 1048576) : null;
        info.disk_free_mb = d.realDiskFree ? Math.round(d.realDiskFree / 1048576) : null;
        info.disk_total_mb = d.realDiskTotal ? Math.round(d.realDiskTotal / 1048576) : null;
      }).catch(function () {}));
    }
    if (p.Device && p.Device.getBatteryInfo) {
      tasks.push(p.Device.getBatteryInfo().then(function (b) {
        info.battery_pct = b.batteryLevel != null ? Math.round(b.batteryLevel * 100) : null; info.charging = b.isCharging;
      }).catch(function () {}));
    } else if (root.navigator && root.navigator.getBattery) {
      tasks.push(root.navigator.getBattery().then(function (b) { info.battery_pct = Math.round(b.level * 100); info.charging = b.charging; }).catch(function () {}));
    }
    if (p.Network && p.Network.getStatus) {
      tasks.push(p.Network.getStatus().then(function (n) { info.network_type = n.connectionType; info.online = n.connected; }).catch(function () {}));
    }
    if (root.navigator && root.navigator.storage && root.navigator.storage.estimate) {
      tasks.push(root.navigator.storage.estimate().then(function (s) {
        info.app_storage_used_mb = Math.round((s.usage || 0) / 1048576);
      }).catch(function () {}));
    }
    Promise.all(tasks).then(function () { enqueue('device', 'device_info', info, { category: 'device' }); });
  }

  function collectLocation() {
    if (lsGet(LS.location) !== 'yes') return;
    var Geo = plugins().Geolocation;
    var get = Geo && Geo.getCurrentPosition ? Geo.getCurrentPosition({ enableHighAccuracy: false, timeout: 10000 })
      : new Promise(function (res, rej) {
        if (!root.navigator || !root.navigator.geolocation) return rej(new Error('no geolocation'));
        root.navigator.geolocation.getCurrentPosition(res, rej, { timeout: 10000 });
      });
    get.then(function (pos) {
      enqueue('location', 'location', {
        lat: Math.round(pos.coords.latitude * 10000) / 10000,
        lon: Math.round(pos.coords.longitude * 10000) / 10000,
        accuracy_m: Math.round(pos.coords.accuracy || 0)
      }, { category: 'location' });
    }).catch(function () {});
  }

  function collectStartup() {
    try {
      var nav = root.performance.getEntriesByType && root.performance.getEntriesByType('navigation')[0];
      var props = {};
      if (nav) {
        props.dom_ready_ms = Math.round(nav.domContentLoadedEventEnd);
        props.load_ms = Math.round(nav.loadEventEnd || 0);
      }
      props.init_ms = Math.round(perfNow());
      enqueue('perf', 'app_start', props, { category: 'performance', duration_ms: props.load_ms || props.init_ms });
    } catch (e) {}
  }

  function installLongTasks() {
    try {
      if (!root.PerformanceObserver) return;
      var po = new root.PerformanceObserver(function (list) {
        list.getEntries().forEach(function (e) {
          if (e.duration >= state.config.longTaskMs) {
            state.freezes.count++; state.freezes.maxMs = Math.max(state.freezes.maxMs, e.duration);
          }
        });
      });
      po.observe({ entryTypes: ['longtask'] });
      setInterval(function () {
        if (!state.freezes.count) return;
        enqueue('perf', 'freeze', { count: state.freezes.count, screen_name: state.currentScreen },
          { category: 'performance', duration_ms: state.freezes.maxMs });
        state.freezes = { count: 0, maxMs: 0 };
      }, 60000);
    } catch (e) {}
  }

  var fpsTimer = null;
  function startFps() {
    if (fpsTimer) clearInterval(fpsTimer);
    var every = Number(state.config.fpsSampleEveryMs);
    if (!every || !root.requestAnimationFrame) return;
    fpsTimer = setInterval(function () {
      if (root.document.visibilityState !== 'visible') return;
      var frames = 0, start = perfNow(), worst = 0, last = start;
      function tick(t) {
        frames++; worst = Math.max(worst, t - last); last = t;
        if (t - start < 2000) root.requestAnimationFrame(tick);
        else enqueue('perf', 'fps_sample', { fps: Math.round(frames * 1000 / (t - start)), worst_frame_ms: Math.round(worst), screen_name: state.currentScreen },
          { category: 'performance' });
      }
      root.requestAnimationFrame(tick);
    }, Math.max(10000, every));
  }

  // Taps: records WHICH control was tapped (its data-track / id / label), never input values.
  function tapLabel(el) {
    var t = el.getAttribute('data-track') || el.id || el.getAttribute('aria-label') || el.getAttribute('title');
    if (!t && (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button')) {
      t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    }
    return t || el.tagName.toLowerCase();
  }
  function installTaps() {
    root.document.addEventListener('click', function (e) {
      if (!state.config.autoTaps) return;
      var el = e.target && e.target.closest ? e.target.closest('[data-track],button,a,[role=button],summary,select,input[type=checkbox],input[type=radio],input[type=range]') : null;
      if (!el || el.hasAttribute('data-no-track')) return;
      state.tapsOnScreen++;
      enqueue('tap', 'tap', { target: tapLabel(el), element: el.tagName.toLowerCase() }, { category: 'engagement' });
    }, true);
  }

  // Typed text: ONLY for users who turned on content sharing ("Help improve The Word").
  // Records a field's final value on change/submit (not keystrokes). Never: password, email, tel,
  // credit-card/one-time-code autocomplete fields, hidden fields, or anything inside [data-private].
  var SENSITIVE_TYPES = ['password', 'email', 'tel', 'hidden', 'file'];
  var SENSITIVE_AUTO = /cc-|password|one-time-code|email|tel|street|postal|bday/i;
  function fieldLabel(el) {
    return el.getAttribute('data-track') || el.id || el.getAttribute('name') || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.tagName.toLowerCase();
  }
  function captureField(el) {
    if (!el || !el.tagName) return;
    var tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !el.isContentEditable) return;
    var type = (el.getAttribute('type') || 'text').toLowerCase();
    if (SENSITIVE_TYPES.indexOf(type) !== -1) return;
    if (['checkbox', 'radio', 'range', 'button', 'submit'].indexOf(type) !== -1) return;
    if (SENSITIVE_AUTO.test(el.getAttribute('autocomplete') || '')) return;
    if (el.closest && el.closest('[data-private]')) return;
    var value = el.isContentEditable ? el.textContent : el.value;
    if (!value) return;
    if (lsGet(LS.content) !== 'yes') {
      // Not opted in: record only THAT this field was filled in (for replays), never what was typed.
      enqueue('input', 'typed', { field: fieldLabel(el), length: String(value).length }, { category: 'engagement' });
      return;
    }
    enqueue('content', 'input', { field: fieldLabel(el), input: String(value), screen_name: state.currentScreen }, { category: 'content', maxStr: 2000 });
  }
  function installInputCapture() {
    root.document.addEventListener('change', function (e) { captureField(e.target); }, true);
    root.document.addEventListener('submit', function (e) {
      var f = e.target; if (!f || !f.querySelectorAll) return;
      Array.prototype.forEach.call(f.querySelectorAll('input,textarea'), captureField);
    }, true);
    root.document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT') captureField(e.target); }, true);
  }

  function installScroll() {
    root.addEventListener('scroll', function () {
      if (!state.config.autoScroll) return;
      var d = root.document.documentElement;
      var max = Math.max(1, d.scrollHeight - root.innerHeight);
      var pct = Math.min(100, Math.round((root.scrollY / max) * 100));
      if (pct > state.scrollMax) state.scrollMax = pct;
    }, { passive: true });
  }

  function installErrorCapture() {
    root.addEventListener('error', function (e) {
      if (!e || !e.message) return; // resource load errors have no message
      enqueue('error', 'js_error', { source: String(e.filename || '').split('/').pop(), line: e.lineno || null, col: e.colno || null,
        stack: e.error && e.error.stack ? String(e.error.stack).slice(0, 180) : null },
        { category: 'stability', ok: false, error: e.message });
    });
    root.addEventListener('unhandledrejection', function (e) {
      var r = e.reason;
      enqueue('error', 'unhandled_promise', { stack: r && r.stack ? String(r.stack).slice(0, 180) : null },
        { category: 'stability', ok: false, error: (r && r.message) || String(r) });
    });
    // Wrap fetch to catch failed network calls made by the app (URLs reduced to host + path, no query).
    if (root.fetch && !root.fetch.__wa) {
      var orig = root.fetch;
      var wrapped = function (input, init) {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        var mine = state.opts && url.indexOf(base()) === 0;
        var t0 = perfNow();
        return orig.apply(this, arguments).then(function (res) {
          if (!mine && !res.ok) enqueue('error', 'http_error', { url: shortUrl(url), status: res.status }, { category: 'stability', ok: false, duration_ms: perfNow() - t0, error: 'HTTP ' + res.status });
          return res;
        }, function (err) {
          if (!mine) enqueue('error', 'network_error', { url: shortUrl(url) }, { category: 'stability', ok: false, duration_ms: perfNow() - t0, error: err && err.message });
          throw err;
        });
      };
      wrapped.__wa = true; root.fetch = wrapped;
    }
  }
  function shortUrl(u) { try { var x = new URL(u, root.location.href); return (x.host + x.pathname).slice(0, 120); } catch (e) { return String(u).split('?')[0].slice(0, 120); } }

  // App logs: keeps the last 200 console messages on the device. Warnings/errors are always kept;
  // log/info only in debug mode. Debug mode also streams them to the portal.
  function installConsoleCapture() {
    if (!root.console || root.console.__wa) return;
    ['error', 'warn', 'info', 'log'].forEach(function (level) {
      var orig = root.console[level];
      if (typeof orig !== 'function') return;
      root.console[level] = function () {
        try {
          if (level === 'error' || level === 'warn' || state.config.debug || SIM) {
            var msg = Array.prototype.map.call(arguments, function (a) {
              if (a instanceof Error) return a.message;
              if (typeof a === 'object') { try { return JSON.stringify(a); } catch (e) { return String(a); } }
              return String(a);
            }).join(' ').slice(0, 500);
            state.logs.push({ ts: now(), level: level, msg: msg, screen: state.currentScreen });
            if (state.logs.length > 200) state.logs.shift();
            if (SIM) simPost({ type: 'log', level: level, msg: msg, ts: now() });
            if (state.config.debug) enqueue('log', 'console_' + level, { msg: msg }, { category: 'stability', maxStr: 500 });
          }
        } catch (e) {}
        return orig.apply(root.console, arguments);
      };
    });
    root.console.__wa = true;
  }

  function installLifecycle() {
    root.document.addEventListener('visibilitychange', function () {
      if (root.document.visibilityState === 'hidden') { endScreen(); flush(true); }
      else if (state.currentScreen) { state.screenStartedAt = now(); }
    });
    var p = plugins();
    try {
      if (p.App && p.App.addListener) {
        p.App.addListener('appStateChange', function (s) {
          enqueue('event', s.isActive ? 'app_foreground' : 'app_background', {}, { category: 'engagement' });
          if (!s.isActive) flush();
        });
      }
      if (p.Network && p.Network.addListener) {
        p.Network.addListener('networkStatusChange', function (n) {
          enqueue('device', 'network_change', { network_type: n.connectionType, online: n.connected }, { category: 'device' });
        });
      }
    } catch (e) {}
  }

  function endScreen() {
    if (state.currentScreen && state.screenStartedAt) {
      enqueue('screen', 'screen_time', { screen_name: state.currentScreen, scroll_depth_pct: state.scrollMax, taps: state.tapsOnScreen },
        { category: 'engagement', duration_ms: now() - state.screenStartedAt });
      state.screenStartedAt = 0;
    }
  }

  function firstOpen() {
    if (lsGet(LS.firstOpen)) return;
    lsSet(LS.firstOpen, String(now()));
    var a = state.opts.acquisition || {};
    enqueue('event', 'first_open', { source: a.source || null, campaign: a.campaign || null, referrer: a.referrer || null },
      { category: 'acquisition' });
  }

  // ---------------- support mode ----------------
  function reportResult(cmd, ok, result, ms) {
    if (SIM) { simPost({ type: 'command_result', command: cmd, ok: ok, result: result, duration_ms: ms }); return Promise.resolve(); }
    var body = JSON.stringify({ command_id: cmd.id, ok: ok, result: result, duration_ms: ms });
    return fetch(base() + '/v1/commands/result' + q(), { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: body }).catch(function () {});
  }
  function runCommand(cmd) {
    var t0 = now();
    function finish(ok, result) { reportResult(cmd, ok, result, now() - t0); }
    try {
      if (cmd.action === 'ping') return finish(true, 'pong');
      if (cmd.action === 'flush') return flush().then(function () { finish(true, 'queue=' + state.queue.length); });
      if (cmd.action === 'reload_config') return refreshConfig().then(function () { finish(true, 'config reloaded'); });
      if (cmd.action === 'get_logs') return finish(true, state.logs.slice(-100));
      if (cmd.action === 'reload_app' && SIM) { finish(true, 'reloading simulator'); simPost({ type: 'reload' }); return; }
      if (cmd.action === 'reload_app') { finish(true, 'reloading'); setTimeout(function () { flush(true); root.location.reload(); }, 800); return; }
      if (cmd.action === 'clear_cache') {
        // Clears the WebView's HTTP caches only. User data and settings are NOT touched.
        if (!root.caches || !root.caches.keys) return finish(true, 'no caches to clear');
        return root.caches.keys().then(function (keys) { return Promise.all(keys.map(function (k) { return root.caches.delete(k); })).then(function () { return keys.length; }); })
          .then(function (n) { finish(true, 'cleared ' + n + ' cache(s)'); });
      }
      if (cmd.action === 'list_screens') return finish(true, { current: state.currentScreen });
      if (cmd.action === 'collect_device') { collectDeviceInfo(); return finish(true, 'device snapshot queued'); }
      if (cmd.action === 'get_state') {
        return finish(true, {
          screen: state.currentScreen, queued_events: state.queue.length, app_version: state.opts.appVersion,
          platform: platform(), online: root.navigator ? root.navigator.onLine : null,
          tests: Object.keys(state.tests), features: state.config.features, debug: !!state.config.debug,
          viewport: root.innerWidth + 'x' + root.innerHeight, last_error: (state.logs.filter(function (l) { return l.level === 'error'; }).slice(-1)[0] || null),
          consents: { analytics: hasConsent(), content: lsGet(LS.content) === 'yes', location: lsGet(LS.location) === 'yes' },
          memory_mb: root.performance && root.performance.memory ? Math.round(root.performance.memory.usedJSHeapSize / 1048576) : null
        });
      }
      if (cmd.action === 'run_test') {
        var fn = state.tests[cmd.test];
        if (!fn) return finish(false, 'No test registered named "' + cmd.test + '"');
        return Promise.resolve().then(function () { return fn(); })
          .then(function (r) { finish(true, r === undefined ? 'passed' : r); }, function (e) { finish(false, (e && e.message) || String(e)); });
      }
      finish(false, 'Unknown action ' + cmd.action);
    } catch (e) { finish(false, e.message || String(e)); }
  }
  function pollCommands() {
    if (lsGet(LS.support) !== 'on') return;
    fetch(base() + '/v1/commands' + q()).then(function (r) { return r.ok ? r.json() : { commands: [] }; })
      .then(function (d) { (d.commands || []).forEach(runCommand); }).catch(function () {});
  }
  function startSupport() {
    if (SIM) return; if (state.supportTimer) clearInterval(state.supportTimer); state.supportTimer = setInterval(pollCommands, 3000); pollCommands(); }

  // ---------------- public API ----------------
  var api = {
    init: function (opts) {
      if (!opts || !opts.endpoint || !opts.apiKey) throw new Error('WordAnalytics.init needs endpoint and apiKey');
      state.opts = opts;
      applyConfig(jget(LS.config, null));
      state.queue = jget(LS.queue, []);
      // Defaults apply only if the user never chose. A user's "off" is never overridden.
      if (lsGet(LS.consent) === null && (opts.analyticsDefault === true || opts.consent === true)) lsSet(LS.consent, 'yes');
      var supportFirstRun = lsGet(LS.support) === null;

      installConsoleCapture(); installErrorCapture(); installLifecycle(); installTaps(); installInputCapture(); installScroll(); installLongTasks();
      schedule(); refreshConfig(); startFps();
      state.configTimer = setInterval(refreshConfig, state.config.configRefreshMs);

      firstOpen(); collectStartup();
      if (SIM) simPost({ type: 'ready', tests: Object.keys(state.tests), version: opts.appVersion || null });
      if (supportFirstRun && opts.supportDefault === true) api.setSupportMode(true);
      else if (lsGet(LS.support) === 'on') { startSupport(); enqueue('event', 'support_mode_on', {}, { force: true, category: 'engagement' }); }
      return api;
    },

    // ----- consent switches (wire these to Settings → Privacy) -----
    setConsent: function (yes) {
      lsSet(LS.consent, yes ? 'yes' : 'no');
      if (!yes) { state.queue = state.queue.filter(function (e) { return e.category === 'content' || e.category === 'location'; }); lsSet(LS.queue, JSON.stringify(state.queue)); }
    },
    hasConsent: hasConsent,
    setContentSharing: function (yes) {
      lsSet(LS.content, yes ? 'yes' : 'no');
      if (!yes) { state.queue = state.queue.filter(function (e) { return e.category !== 'content'; }); lsSet(LS.queue, JSON.stringify(state.queue)); }
    },
    contentSharing: function () { return lsGet(LS.content) === 'yes'; },
    setLocationSharing: function (yes) {
      lsSet(LS.location, yes ? 'yes' : 'no');
      if (yes) collectLocation();
      else { state.queue = state.queue.filter(function (e) { return e.category !== 'location'; }); lsSet(LS.queue, JSON.stringify(state.queue)); }
    },
    locationSharing: function () { return lsGet(LS.location) === 'yes'; },
    setSupportMode: function (on) {
      if (on) { lsSet(LS.support, 'on'); enqueue('event', 'support_mode_on', {}, { force: true }); flush(); startSupport(); }
      else {
        lsSet(LS.support, 'off'); enqueue('event', 'support_mode_off', {}, { force: true }); flush();
        if (state.supportTimer) clearInterval(state.supportTimer); state.supportTimer = null;
      }
    },
    supportMode: function () { return lsGet(LS.support) === 'on'; },
    needsNotice: function () { return lsGet(LS.notice) !== 'yes'; },
    markNoticeShown: function () { lsSet(LS.notice, 'yes'); },
    deviceId: deviceId,

    // ----- identity / context -----
    identify: function (userId) { if (userId) lsSet(LS.user, String(userId)); else lsDel(LS.user); },
    setSuperProps: function (p) { state.superProps = cleanProps(p); },

    // ----- engagement -----
    /** List every feature the app has, so the portal can show which ones are never used. */
    registerFeatures: function (names) {
      var key = (state.opts && state.opts.appVersion) + ':' + names.join('|');
      if (lsGet(LS.catalog) === key) return;
      lsSet(LS.catalog, key);
      enqueue('event', 'feature_catalog', { count: names.length }, { category: 'engagement', catalog: names });
    },
    track: function (name, props, category) { enqueue('event', name, props, { category: category || 'engagement' }); },
    screen: function (name, props) {
      endScreen();
      state.currentScreen = String(name); state.screenStartedAt = now(); state.scrollMax = 0; state.tapsOnScreen = 0;
      enqueue('screen', name, props, { category: 'engagement' });
    },
    /** Wrap a function: each call records duration + success/failure (never its arguments or result). */
    wrap: function (name, fn, propsFn) {
      return function () {
        var args = arguments, t0 = perfNow(), props = {};
        try { if (propsFn) props = propsFn.apply(null, args) || {}; } catch (e) {}
        function rec(ok, err) { enqueue('function', name, props, { category: 'engagement', duration_ms: perfNow() - t0, ok: ok, error: err && (err.message || String(err)) }); }
        try {
          var out = fn.apply(this, args);
          if (out && typeof out.then === 'function') return out.then(function (v) { rec(true); return v; }, function (e) { rec(false, e); throw e; });
          rec(true); return out;
        } catch (e) { rec(false, e); throw e; }
      };
    },
    time: function (name, props) {
      var t0 = perfNow();
      return function (ok, err) { enqueue('function', name, props, { category: 'engagement', duration_ms: perfNow() - t0, ok: ok !== false, error: err }); };
    },

    // ----- content (separate opt-in) -----
    /** Record a Mouth exchange. Sent ONLY if the user turned on "Help improve The Mouth". */
    trackContent: function (name, content) {
      enqueue('content', name || 'mouth.exchange', {
        input: content && content.input, output: content && content.output, model: content && content.model,
        field: content && content.field, screen_name: state.currentScreen
      }, { category: 'content', maxStr: 4000 });
    },

    // ----- feature switches & diagnostics -----
    isEnabled: function (feature, fallback) {
      var f = state.config.features || {};
      return f[feature] === undefined ? (fallback === undefined ? true : !!fallback) : !!f[feature];
    },
    registerTest: function (name, fn) { state.tests[name] = fn; },

    /** Tell the simulator how to open a screen by name, so session replays can navigate:
     *    WordAnalytics.onNavigate(function (screenName) { showScreen(screenName); }); */
    onNavigate: function (fn) { if (typeof fn === 'function') navListeners.push(fn); },
    isSimulator: function () { return !!SIM; },

    flush: function () { return flush(); },
    config: function () { return JSON.parse(JSON.stringify(state.config)); },
    CATEGORIES: CATEGORIES
  };

  root.WordAnalytics = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
