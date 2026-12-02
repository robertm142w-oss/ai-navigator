/*
 * word-analytics-off.js — drop-in replacement that turns ALL data collection off.
 *
 * Swap this file in for word-analytics.js (same name in your <script> tag, or rename it) and rebuild.
 * Every WordAnalytics.* call your app makes keeps working but does nothing and sends nothing,
 * so you don't have to hunt down and delete each call. Wrapped functions still run normally.
 * It also clears anything the tracker left on the device.
 */
(function (root) {
  'use strict';
  try {
    ['wa_device_id', 'wa_session', 'wa_queue', 'wa_config', 'wa_config2', 'wa_user_id', 'wa_consent',
      'wa_support_mode', 'wa_content_optin', 'wa_location_optin', 'wa_notice_shown', 'wa_first_open', 'wa_catalog_sent']
      .forEach(function (k) { root.localStorage.removeItem(k); });
  } catch (e) {}
  function noop() {}
  function no() { return false; }
  var api = {
    init: function () { return api; },
    setConsent: noop, hasConsent: no, setContentSharing: noop, contentSharing: no,
    setLocationSharing: noop, locationSharing: no, setSupportMode: noop, supportMode: no,
    needsNotice: no, markNoticeShown: noop, deviceId: function () { return null; },
    identify: noop, setSuperProps: noop, registerFeatures: noop, track: noop, screen: noop,
    wrap: function (name, fn) { return fn; },
    time: function () { return noop; },
    trackContent: noop,
    isEnabled: function (feature, fallback) { return fallback === undefined ? true : !!fallback; },
    registerTest: noop,
    flush: function () { return Promise.resolve(); },
    config: function () { return { enabled: false }; },
    CATEGORIES: []
  };
  root.WordAnalytics = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
