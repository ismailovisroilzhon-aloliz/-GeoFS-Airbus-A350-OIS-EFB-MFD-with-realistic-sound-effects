// ==UserScript==
// @name         GeoFS Airbus A350 OIS / EFB + MFD + Realism
// @namespace    https://github.com/ismailovisroilzhon-aloliz/-GeoFS-Airbus-A350-OIS-EFB-MFD-with-realistic-sound-effects
// @version      1.0
// @description  Airbus A350 OIS/EFB (Display 1, Jeppesen/Lido OANS) plus zero-lag dual-pane standalone Cesium.Primitive Airbus A350 MFD (FMS 1 / FMS 2 / SURV / FCU BKUP / CHECKLIST / MONITOR), unified 3D Möller-Trumbore [keep the rest of your existing description line]
// @author       Isroil Ismailov 
// @license      PolyForm-Noncommercial-1.0.0
// @homepageURL  https://github.com/ismailovisroilzhon-aloliz/-GeoFS-Airbus-A350-OIS-EFB-MFD-with-realistic-sound-effects
// @supportURL   https://github.com/ismailovisroilzhon-aloliz/-GeoFS-Airbus-A350-OIS-EFB-MFD-with-realistic-sound-effects/discussions
// @match        https://geo-fs.com/geofs.php*
// @match        https://www.geo-fs.com/geofs.php*
// @match        https://beta.geo-fs.com/geofs.php*
// @require      https://www.gstatic.com/draco/versioned/decoders/1.5.7/draco_decoder.js
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      cdn.jsdelivr.net
// @connect      raw.githubusercontent.com
// @connect      overpass-api.de
// @connect      overpass.kumi.systems
// @connect      maps.mail.ru
// @connect      overpass.private.coffee
// @connect      nominatim.openstreetmap.org
// @noframes
// @run-at       document-idle
// ==/UserScript==

/*
 * SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
 * License URL: https://polyformproject.org/licenses/noncommercial/1.0.0
 *
 * Required Notice: Copyright (c) 2026 Isroil Ismailov
 * Original Repo: https://github.com/ismailovisroilzhon-aloliz/-GeoFS-Airbus-A350-OIS-EFB-MFD-with-realistic-sound-effects
 *
 * Free for all GeoFS pilots to use, tweak, and improve (noncommercial only — no selling).
 * Modified it or made something cool? I'd love to see your diff and test it myself!
 * Fork it on GitHub or drop a link in Issues / Discussions.
 */

// ==========================================
// REALISM ADD-ON START from 20-2509
// Audio, Warnings, Alerts, V1/VR Callouts, TCAS, Debrief
// Delete everything between START and END to remove all realism
// features cleanly — the OIS/MFD add-on checks `realism?.` and
// keeps working normally without this section.
// ==========================================
// `window` is injected as a parameter so every window.geofs / window.localStorage / window.multiplayer
// access inside the engine targets the real PAGE context, not the userscript sandbox.
const REALISM_MODULE_FACTORY = (function (window) {
  'use strict';

  /* ---- Constants & helpers ---- */
  const REALISM_VERSION = '3.0.0-integrated';
  const TAG = '[MFD-Realism]';

  // Isolated storage keys (one-time read migration from legacy v2.2.0 keys)
  const SETTINGS_KEY = 'geofsMfdRealism.settings.v1';
  const VSPEEDS_KEY = 'geofsMfdRealism.vspeeds.v1';
  const HISTORY_KEY = 'geofsMfdRealism.history.v1';
  const OVERRIDE_KEY = 'geofsMfdRealism.aircraftOverride.v1';

  const LEGACY_SETTINGS_KEY = 'geofsCivSuite.settings.v2';
  const LEGACY_VSPEEDS_KEY = 'geofsCivSuite.vspeeds.v1';
  const LEGACY_HISTORY_KEY = 'geofsCivSuite.history.v1';
  const LEGACY_OVERRIDE_KEY = 'geofsCivSuite.aircraftOverride.v1';

  // Preserved GitHub audio hosting
  const REPO_RAW_BASE = 'https://raw.githubusercontent.com/ismailovisroilzhon-aloliz/GeoFS-Civil-Aviation-Realism-Suite/main/audio';
  const AUDIO_VERSION = '1'; // Bump after replacing MP3 files so browsers refetch them

  const M_TO_FT = 3.280839895;
  const FT_TO_M = 0.3048;
  const MS_TO_KT = 1.943844492;
  const NM_M = 1852;
  const G0 = 9.80665;
  const EARTH_R = 6371008.8;

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
  const wrap360 = (d) => ((d % 360) + 360) % 360;
  const ema = (prev, x, dt, tau) => (prev == null ? x : prev + (x - prev) * (1 - Math.exp(-dt / tau)));
  const slugify = (t) => String(t).toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  const pickNum = (obj, keys) => {
    if (!obj) return null;
    for (const k of keys) {
      const v = obj[k];
      if (isNum(v)) return v;
    }
    return null;
  };

  function parsePlanAlt(raw) {
    if (isNum(raw)) return raw;
    if (typeof raw !== 'string') return null;
    const s = raw.trim().toUpperCase();
    const fl = s.match(/^FL\s*(\d{1,3})$/);
    if (fl) return parseInt(fl[1], 10) * 100;
    const num = s.match(/^(\d{1,6})(?:\s*FT)?$/);
    if (num) return parseInt(num[1], 10);
    return null;
  }

  function toBool(v) {
    if (v === true || v === 1) return true;
    if (v === false || v === 0) return false;
    if (isNum(v)) return v > 0;
    return null;
  }

  function haversineM(lat1, lon1, lat2, lon2) {
    const p1 = rad(lat1), p2 = rad(lat2);
    const dp = p2 - p1, dl = rad(wrap180(lon2 - lon1));
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    const p1 = rad(lat1), p2 = rad(lat2), dl = rad(wrap180(lon2 - lon1));
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return wrap360(deg(Math.atan2(y, x)));
  }

  function destPoint(lat, lon, brgDeg, distM) {
    const d = distM / EARTH_R, b = rad(brgDeg), p1 = rad(lat), l1 = rad(lon);
    const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return { lat: deg(p2), lon: wrap180(deg(l2)) };
  }

  function enu(refLat, refLon, lat, lon) {
    return {
      e: rad(wrap180(lon - refLon)) * Math.cos(rad(refLat)) * EARTH_R,
      n: rad(lat - refLat) * EARTH_R,
    };
  }

  const Store = {
    get(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (_) { return fallback; }
    },
    set(key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
    },
  };

  const log = {
    info: (...a) => console.info(TAG, ...a),
    warn: (...a) => console.warn(TAG, ...a),
    error: (...a) => console.error(TAG, ...a),
  };

  const errorSeen = new Map();
  function reportError(scope, err) {
    const k = scope + ':' + (err && err.message);
    const t = Date.now();
    if (t - (errorSeen.get(k) || 0) < 30000) return;
    errorSeen.set(k, t);
    log.error(scope, err);
  }

  class Bus {
    constructor() { this.map = new Map(); }
    on(evt, fn) {
      let list = this.map.get(evt);
      if (!list) this.map.set(evt, (list = []));
      list.push(fn);
      return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); };
    }
    emit(evt, data) {
      const list = this.map.get(evt);
      if (!list) return;
      for (const fn of list.slice()) {
        try { fn(data); } catch (e) { reportError('bus:' + evt, e); }
      }
    }
  }

  const DIGIT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const flightLevelWords = (fl) =>
    'flight level ' + String(fl).padStart(3, '0').split('').map((d) => DIGIT_WORDS[+d]).join(' ');

  function fmtDuration(minutes) {
    if (!isNum(minutes) || minutes < 0) return '--';
    const total = Math.round(minutes);
    const h = Math.floor(total / 60), m = total % 60;
    return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
  }

  function fmtDurationSpoken(minutes) {
    if (!isNum(minutes) || minutes < 0) return '';
    const total = Math.max(1, Math.round(minutes));
    const h = Math.floor(total / 60), m = total % 60;
    const parts = [];
    if (h) parts.push(`${h} hour${h > 1 ? 's' : ''}`);
    if (m) parts.push(`${m} minute${m > 1 ? 's' : ''}`);
    return parts.join(' and ');
  }

  /* ---- GeoFS live mute & master volume detection (tracks 'S', rebinds, UI button, slider) ---- */
  function readGeoFsAudioState() {
    const w = window;
    const g = w.geofs;
    let muted = false;
    let foundExplicit = false;

    if (w.audio && typeof w.audio.on === 'boolean') {
      foundExplicit = true;
      if (w.audio.on === false) muted = true;
    }
    if (g && g.preferences) {
      if (typeof g.preferences.sound === 'boolean') {
        foundExplicit = true;
        if (g.preferences.sound === false) muted = true;
      }
      if (typeof g.preferences.mute === 'boolean') {
        foundExplicit = true;
        if (g.preferences.mute === true) muted = true;
      }
    }
    let vol = 1;
    const volCandidates = [
      g && g.preferences && g.preferences.volume,
      w.audio && w.audio.volume,
      w.audio && w.audio.masterVolume,
    ];
    for (const c of volCandidates) {
      if (isNum(c)) {
        // A volume value alone says nothing about mute state, so it must not suppress the DOM mute-button check.
        vol = c > 1 ? clamp(c / 100, 0, 1) : clamp(c, 0, 1);
        if (vol <= 0) muted = true;
        break;
      }
    }
    if (!foundExplicit) {
      const btn = document.querySelector('[title*="Mute" i], [title*="Unmute" i], .geofs-mute-btn');
      if (btn && (btn.classList.contains('muted') || btn.classList.contains('active') || btn.getAttribute('aria-pressed') === 'true')) {
        muted = true;
      }
    }
    if (g && (g.pause === true || g.pause === 1)) muted = true;
    return { muted, volume: muted ? 0 : vol };
  }

  /* ---- Settings, V-speeds, Aircraft profile ---- */
  const DEFAULT_SETTINGS = Object.freeze({
    // Master audio gate: OFF (muted) by default so user aircraft packs aren't overridden
    realismAudioMaster: false,
    volume: 0.9,
    speechFallback: true,

    // Decoupled visual systems: ON by default, individually toggleable in OIS
    tcasDisplay: true,
    monitorVisuals: true,

    // Individual audio feature flags (active only when realismAudioMaster === true)
    takeoffCallouts: true,    // 80 kt, V1, Rotate
    climbCallouts: true,      // Positive rate
    descentCallouts: true,    // Negative rate (new), Sink rate, Don't sink
    approachCallouts: true,   // 1000, 200, Approaching mins, Minimums, Retard, Stabilised
    gearWarnings: true,       // Too low gear, takeoff Gear up
    otherAlerts: true,        // Terrain/Pull up, Too low flaps/terrain, Bank angle, Config (incl. spoilers)
    tcasAudio: true,          // TCAS TA/RA voice advisories
    cabinPa: false,           // Chimes only (experimental)

    // Operational tuning
    terrainAhead: true,
    gearUpGraceSec: 6,
    strictAirliner: true,
    decisionHeight: 200,
  });

  // Single validation/clamp rule used by both load (localStorage / legacy migration) and set().
  function normalizeSetting(k, v) {
    if (!(k in DEFAULT_SETTINGS) || typeof v !== typeof DEFAULT_SETTINGS[k]) return undefined;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return undefined;
      if (k === 'volume') return clamp(v, 0, 1);
      if (k === 'decisionHeight') return clamp(Math.round(v), 0, 1000);
      if (k === 'gearUpGraceSec') return clamp(Math.round(v), 2, 30);
    }
    return v;
  }

  class Settings {
    constructor() {
      this.data = Object.assign({}, DEFAULT_SETTINGS, this._load());
      this._timer = null;
      if (this._migrated) this.flush();
    }
    _load() {
      this._migrated = false;
      let raw = Store.get(SETTINGS_KEY, null);
      if (raw == null) {
        const legacy = Store.get(LEGACY_SETTINGS_KEY, null);
        if (legacy && typeof legacy === 'object') {
          this._migrated = true;
          raw = {
            realismAudioMaster: false, // Always default OFF on migration
            tcasDisplay: true,
            monitorVisuals: true,
            volume: legacy.volume,
            speechFallback: legacy.speechFallback,
            takeoffCallouts: legacy.callouts,
            climbCallouts: legacy.callouts,
            approachCallouts: legacy.callouts && legacy.approachMonitor !== false,
            descentCallouts: legacy.gpws,
            gearWarnings: legacy.gpws && legacy.gearUpWarning !== false,
            otherAlerts: legacy.gpws,
            tcasAudio: legacy.tcas,
            cabinPa: false,
            terrainAhead: legacy.terrainAhead,
            gearUpGraceSec: legacy.gearUpGraceSec,
            strictAirliner: legacy.strictAirliner,
            decisionHeight: legacy.decisionHeight,
          };
        }
      }
      const out = {};
      if (raw && typeof raw === 'object') {
        for (const k of Object.keys(DEFAULT_SETTINGS)) {
          const nv = normalizeSetting(k, raw[k]);
          if (nv !== undefined) out[k] = nv;
        }
      }
      return out;
    }
    get(k) { return this.data[k]; }
    set(k, v) {
      v = normalizeSetting(k, v);
      if (v === undefined) return false;
      this.data[k] = v;
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this.flush(), 250);
      return true;
    }
    flush() { clearTimeout(this._timer); Store.set(SETTINGS_KEY, this.data); }
  }

  class VSpeeds {
    constructor() {
      let m = Store.get(VSPEEDS_KEY, null);
      if (m == null) {
        const leg = Store.get(LEGACY_VSPEEDS_KEY, null);
        m = leg && typeof leg === 'object' ? Object.assign({}, leg) : {};
        if (leg) Store.set(VSPEEDS_KEY, m);
      }
      this.map = m && typeof m === 'object' ? m : {};
    }
    get(key) {
      const e = this.map[key];
      return e ? { v1: e.v1 || 0, vr: e.vr || 0, auto: !!e.auto } : { v1: 0, vr: 0, auto: false };
    }
    set(key, v1, vr, auto) {
      const c = (x) => (isNum(x) ? clamp(Math.round(x), 0, 400) : 0);
      this.map[key] = { v1: c(v1), vr: c(vr), auto: !!auto };
      Store.set(VSPEEDS_KEY, this.map);
    }
    learn(key, liftoffIas) {
      if (!isNum(liftoffIas) || liftoffIas < 60) return false;
      const cur = this.map[key];
      if (cur && !cur.auto && (cur.vr > 0 || cur.v1 > 0)) return false;
      const vr = Math.max(55, Math.floor((liftoffIas - 8) / 5) * 5);
      this.set(key, vr - 5, vr, true);
      return true;
    }
  }

  const NON_AIRLINER_RE = new RegExp('\\b(?:' + [
    'f[-\\s]?(?:4|5|14|15|16|18|22|35|86|104|117)[a-z]?', 'f\\/?a[-\\s]?18', 'a[-\\s]?(?:4|6|7|10)', 'av[-\\s]?8', 'harrier',
    'mig[-\\s]?\\d+', 'su[-\\s]?\\d+', 'sukhoi su', 'eurofighter', 'typhoon', 'rafale', 'gripen', 'tornado', 'mirage',
    'jaguar', 'hawk', 'tejas', 'b[-\\s]?(?:1b?|2|17|24|29|52)', 'c[-\\s]?(?:5|17|130|141)', 'kc[-\\s]?(?:10|46|135)',
    'p[-\\s]?(?:3|8|51)', 't[-\\s]?(?:6|38|45)', 'u[-\\s]?2', 'sr[-\\s]?71', 'blue angels', 'thunderbirds', 'spitfire',
    'bf[-\\s]?109', 'corsair', 'mustang', 'hurricane', 'lancaster', 'tu[-\\s]?(?:22|95|160)',
    'cessna', 'piper', 'cirrus', 'beech', 'bonanza', 'mooney', 'diamond', 'da[-\\s]?\\d{2}', 'robin', 'extra',
    'pitts', 'zlin', 'decathlon', 'cub', 'aerocat', 'tbm', 'pilatus', 'king ?air', 'citation', 'learjet', 'gulfstream',
    'falcon', 'challenger', 'global', 'phenom', 'legacy', 'hondajet', 'sr[-\\s]?22', 'cherokee', 'skyhawk', 'skylane',
    'caravan', 'kodiak', 'stinson', 'aeronca', 'ultralight',
    'glider', 'sailplane', 'balloon', 'helicopter', 'heli', 'robinson', 'r22', 'r44', 'bell', 'uh[-\\s]?\\d+',
    'ah[-\\s]?\\d+', 'chinook', 'apache', 'black ?hawk', 'seahawk', 'osprey', 'mi[-\\s]?\\d+', 'ka[-\\s]?\\d+',
    'ec[-\\s]?\\d+', 'drone', 'uav',
  ].join('|') + ')\\b', 'i');

  const AIRLINER_RE = new RegExp([
    'boeing', '\\bb[-\\s]?7[0-9]7\\b', '\\b7[0-9]7\\b', 'airbus', '\\ba[-\\s]?3\\d{2}\\b', '\\ba[-\\s]?2[0-3]\\d\\b',
    'embraer', '\\berj', '\\be[-\\s]?jet', '\\be[-\\s]?1[79]\\d\\b', '\\be[-\\s]?2[79]\\d\\b', 'crj', 'canadair rj',
    '\\batr[-\\s]?\\d', '\\bdash[-\\s]?8', 'dhc[-\\s]?8', '\\bq[-\\s]?400', '\\bsaab[-\\s]?(?:340|2000)', 'fokker',
    '\\bmd[-\\s]?(?:11|8\\d|9\\d)', '\\bdc[-\\s]?(?:3|6|7|8|9|10)\\b', 'tupolev', '\\btu[-\\s]?\\d{2,3}', 'ilyushin',
    '\\bil[-\\s]?\\d{2,3}', 'concorde', 'comac', '\\bc9[12]9\\b', 'arj21', 'superjet', '\\bssj', 'bae[-\\s]?146',
    'avro rj', '\\brj[-\\s]?\\d{2}', 'l[-\\s]?1011', 'tristar', 'vickers', 'vc[-\\s]?10', 'caravelle', 'trident',
    '\\ban[-\\s]?(?:12|24|26|72|74|124|140|148|158|225)\\b', 'antonov', '\\byak[-\\s]?(?:40|42)\\b',
  ].join('|'), 'i');

  function classifyAircraft(name) {
    const n = String(name || '');
    if (!n || /^unknown/i.test(n)) return { civil: false, reason: 'aircraft not recognised' };
    if (NON_AIRLINER_RE.test(n)) return { civil: false, reason: 'not a commercial airliner' };
    if (AIRLINER_RE.test(n)) return { civil: true, reason: 'commercial airliner' };
    return { civil: false, reason: 'not a recognised airliner' };
  }

  class AircraftProfile {
    constructor() {
      let m = Store.get(OVERRIDE_KEY, null);
      if (m == null) {
        const leg = Store.get(LEGACY_OVERRIDE_KEY, null);
        m = leg && typeof leg === 'object' ? Object.assign({}, leg) : {};
        if (leg) Store.set(OVERRIDE_KEY, m);
      }
      this.overrides = m && typeof m === 'object' ? m : {};
      this.cache = { key: null, auto: null };
    }
    evaluate(key, name) {
      if (this.cache.key !== key) this.cache = { key, auto: classifyAircraft(name) };
      const auto = this.cache.auto;
      const ov = typeof this.overrides[key] === 'boolean' ? this.overrides[key] : null;
      return {
        enabled: ov != null ? ov : auto.civil,
        auto: auto.civil, reason: auto.reason, overridden: ov != null,
        assumeRetractable: auto.civil,
      };
    }
    setOverride(key, v) {
      if (v == null) delete this.overrides[key]; else this.overrides[key] = !!v;
      Store.set(OVERRIDE_KEY, this.overrides);
    }
  }

  /* ---- Telemetry (adds fast vsFastFpm + relaxed rolling gear-down learning) ---- */
  const PHASE = Object.freeze({
    PARKED: 'PARKED', TAXI: 'TAXI', TAKEOFF: 'TAKEOFF', CLIMB: 'CLIMB', CRUISE: 'CRUISE',
    DESCENT: 'DESCENT', APPROACH: 'APPROACH', LANDING: 'LANDING', ROLLOUT: 'ROLLOUT',
  });

  class Telemetry {
    constructor() { this.resetAll(); }
    resetAll() {
      this.hist = [];
      this.aircraftKey = null;
      this.offsetFt = 0;
      this.offsetInit = false;
      this.gearDownRef = null;
      this.gearRefAssumed = false;
      this.gpSettleSince = null;
      this.gearMoved = false;
      this.vsGuard = { game: 0, derived: 0, n: 0, useDerived: false };
      this.vsFast = null;
      this.vsMid = null;
      this.vsAvg = null;
      this.vsSm = null;
      this.vsSmPrev = null;
      this.hdgRate = 0;
      this.nz = 1;
      this.nzFast = 1;
      this.lastT = null;
    }

    read(now) {
      const g = window.geofs;
      const inst = g && g.aircraft && g.aircraft.instance;
      const v = g && g.animation && g.animation.values;
      if (!inst || !v) return null;
      const lla = inst.llaLocation;
      if (!lla || !isNum(lla[0]) || !isNum(lla[1])) return null;
      const lat = lla[0], lon = lla[1];
      const altFt = pickNum(v, ['altitude']) ?? (isNum(lla[2]) ? lla[2] * M_TO_FT : null);
      if (altFt == null) return null;
      const altM = isNum(lla[2]) ? lla[2] : altFt * FT_TO_M;

      const rec = inst.aircraftRecord || {};
      const name = String(rec.name || (inst.definition && inst.definition.name) || 'Unknown aircraft');
      const key = (rec.id != null ? rec.id : name) + '|' + name;
      let aircraftChanged = false;
      if (this.aircraftKey !== key) {
        const first = this.aircraftKey === null;
        this.resetAll();
        this.aircraftKey = key;
        aircraftChanged = !first;
      }

      let teleported = false;
      const last = this.hist[this.hist.length - 1];
      if (last) {
        const dtS = (now - last.t) / 1000;
        if (dtS > 0.05) {
          const d = haversineM(last.lat, last.lon, lat, lon);
          if (d > 2000 && d / dtS > 900) teleported = true;
        }
      }
      if (teleported) { this.hist = []; this.vsGuard.n = 0; }

      const dt = this.lastT == null ? 0.05 : clamp((now - this.lastT) / 1000, 0.001, 1);
      this.lastT = now;

      const rawAgl = pickNum(v, ['haglFeet']) ??
        (isNum(v.groundElevationFeet) ? altFt - v.groundElevationFeet : null);
      const gcRaw = v.groundContact !== undefined ? v.groundContact : inst.groundContact;
      const gcKnown = gcRaw !== undefined && gcRaw !== null;
      const hdg = pickNum(v, ['heading360', 'heading']);
      const bank = pickNum(v, ['roll', 'aroll']);
      const gsGame = pickNum(v, ['groundSpeedKnt']);
      const iasGame = pickNum(v, ['kias', 'kcas', 'ias']);
      const vsGame = pickNum(v, ['climbrate', 'verticalSpeed']);
      const gp = pickNum(v, ['gearPosition']);
      const fl = pickNum(v, ['flapsValue', 'flapsPosition', 'flapsTarget']);
      const ab = pickNum(v, ['airbrakesPosition', 'airbrakesTarget']);
      const ctl = window.controls;
      const thr = pickNum(v, ['throttle']) ?? (ctl && isNum(ctl.throttle) ? ctl.throttle : null);
      const pb = toBool(v.parkingBrake !== undefined ? v.parkingBrake : ctl && ctl.parkingBrake);
      const ap = g.autopilot;
      const apOn = ap && typeof ap.on === 'boolean' ? ap.on : null;

      let flapsText = null;
      const cf = ctl && ctl.flaps;
      const posIdx = cf && isNum(cf.position) ? cf.position : null;
      const stepsRaw = inst.definition && inst.definition.flapsSteps;
      const nSteps = Array.isArray(stepsRaw) ? stepsRaw.length : (isNum(stepsRaw) ? stepsRaw : null);
      if (posIdx != null && nSteps != null && Number.isInteger(posIdx) && posIdx >= 0 && posIdx <= nSteps) {
        flapsText = posIdx === 0 ? 'UP' : 'F' + posIdx;
      } else if (fl != null) {
        flapsText = fl > 0.02 ? 'EXT' : 'UP';
      }

      let ref = null;
      for (let i = this.hist.length - 1; i >= 0; i--) {
        if (now - this.hist[i].t >= 450) { ref = this.hist[i]; break; }
      }
      if (!ref && this.hist.length && now - this.hist[0].t >= 250) ref = this.hist[0];
      let vsDer = null, gsDer = null;
      if (ref) {
        const dtS = (now - ref.t) / 1000;
        vsDer = ((altFt - ref.altFt) / dtS) * 60;
        gsDer = (haversineM(ref.lat, ref.lon, lat, lon) / dtS) * MS_TO_KT;
      }

      const G = this.vsGuard;
      if (vsGame != null && vsDer != null && Math.abs(vsDer) > 300) {
        G.game += Math.abs(vsGame); G.derived += Math.abs(vsDer); G.n++;
        if (G.n >= 30) {
          const r = G.game / G.derived;
          G.useDerived = r < 0.4 || r > 2.5;
          G.game = 0; G.derived = 0; G.n = 0;
        }
      }
      let vsFpm;
      if (vsGame != null && !G.useDerived) vsFpm = vsGame;
      else if (vsDer != null) vsFpm = vsDer;
      else vsFpm = vsGame ?? 0;

      const gsKt = gsGame ?? gsDer ?? 0;
      const iasKt = iasGame ?? gsKt;
      const onGround = gcKnown ? toBool(gcRaw) === true : (rawAgl != null ? rawAgl < 3 && gsKt < 200 : false);

      let trackDeg = hdg;
      if (ref && gsDer != null && gsDer > 15) trackDeg = bearingDeg(ref.lat, ref.lon, lat, lon);

      if (rawAgl != null && onGround && gsKt < 10) {
        const target = clamp(rawAgl, 0, 30);
        this.offsetFt = this.offsetInit ? this.offsetFt * 0.9 + target * 0.1 : target;
        this.offsetInit = true;
      }
      const aglFt = rawAgl != null ? Math.max(0, rawAgl - this.offsetFt) : null;

      // Learn the gear-down end stop. On the ground (<50 kt) this is authoritative. After an airborne spawn or
      // teleport onto final nothing can be learned, so fall back to the GeoFS convention (0 = extended) only after
      // the value has sat on an end stop for 2 s; the first ground contact then overrides the assumption.
      if (gp != null) {
        if (onGround && gsKt < 50 && (this.gearDownRef == null || this.gearRefAssumed)) {
          if (gp < 0.1) { this.gearDownRef = 0; this.gearRefAssumed = false; }
          else if (gp > 0.9) { this.gearDownRef = 1; this.gearRefAssumed = false; }
        } else if (!onGround && this.gearDownRef == null) {
          if (gp < 0.05 || gp > 0.95) {
            if (this.gpSettleSince == null) this.gpSettleSince = now;
            if (now - this.gpSettleSince >= 2000) { this.gearDownRef = 0; this.gearRefAssumed = true; }
          } else this.gpSettleSince = null;
        }
      }
      let gearDown = null;
      if (gp != null && this.gearDownRef != null) {
        const d = Math.abs(gp - this.gearDownRef);
        gearDown = d < 0.1 ? true : d > 0.6 ? false : null;
        if (d > 0.5) this.gearMoved = true;
      }

      this.vsFast = ema(this.vsFast, vsFpm, dt, 0.3);
      this.vsMid = ema(this.vsMid, vsFpm, dt, 1.5);
      this.vsAvg = ema(this.vsAvg, vsFpm, dt, 4.0);
      const vsFps = vsFpm / 60;
      this.vsSm = ema(this.vsSm, vsFps, dt, 0.25);
      const az = this.vsSmPrev != null ? ((this.vsSm - this.vsSmPrev) / dt) * FT_TO_M : 0;
      this.vsSmPrev = this.vsSm;
      if (hdg != null && last && last.hdg != null) {
        const rate = clamp(wrap180(hdg - last.hdg) / dt, -60, 60);
        this.hdgRate = ema(this.hdgRate, rate, dt, 0.6);
      }
      const aLat = (gsKt / MS_TO_KT) * rad(this.hdgRate);
      const nzInst = Math.hypot(1 + az / G0, aLat / G0);
      this.nz = ema(this.nz, nzInst, dt, 0.45);
      this.nzFast = ema(this.nzFast, nzInst, dt, 0.12);

      this.hist.push({ t: now, lat, lon, altFt, hdg });
      while (this.hist.length > 60 || (this.hist.length > 2 && now - this.hist[0].t > 3000)) this.hist.shift();

      return {
        t: now, dt, aircraftKey: key, aircraftName: name, aircraftChanged, teleported,
        lat, lon, altFt, altM, aglFt, onGround,
        iasKt, gsKt, vsFpm, vsFastFpm: this.vsFast, vsMidFpm: this.vsMid, vsAvgFpm: this.vsAvg,
        headingDeg: hdg, trackDeg, bankDeg: bank,
        nz: this.nz, nzFast: this.nzFast,
        throttle: thr == null ? 0 : thr,
        gearDown, gearMoved: this.gearMoved,
        flapsOut: fl == null ? null : fl > 0.02, flapsText,
        spoilerOut: ab == null ? null : ab > 0.1,
        parkingBrake: pb, autopilot: apOn,
        caps: {
          agl: rawAgl != null, ias: iasGame != null, vs: vsGame != null, gear: gp != null,
          gearLearned: this.gearDownRef != null, flaps: fl != null, spoilers: ab != null,
          bank: bank != null, throttle: thr != null, heading: hdg != null, groundContact: gcKnown,
          autopilot: apOn != null,
          vsSource: G.useDerived || vsGame == null ? 'derived' : 'game',
        },
      };
    }
  }

  /* ---- Flight phase machine (fast holds + 5 s touch-and-go lockout) ---- */
  class PhaseMachine {
    constructor(bus) { this.bus = bus; this.reset(); }
    reset() {
      this.phase = null; this.since = 0; this.airborne = null;
      this.lastRaw = null; this.rawSince = 0; this.airborneSince = 0;
      this.lastTouchdownT = -1e9; this.lastAirVs = 0; this.maxAgl = 0; this.timers = {};
    }
    held(key, cond, now, ms) {
      if (!cond) { this.timers[key] = null; return false; }
      if (this.timers[key] == null) this.timers[key] = now;
      return now - this.timers[key] >= ms;
    }
    _set(to, now) {
      if (this.phase === to) return;
      const from = this.phase;
      this.phase = to; this.since = now; this.timers = {};
      this.bus.emit('phase', { from, to, t: now });
    }
    _init(s, now) {
      this.lastRaw = s.onGround; this.rawSince = now;
      this.airborne = !s.onGround; this.since = now;
      let p;
      if (s.onGround) p = s.gsKt < 2 ? PHASE.PARKED : PHASE.TAXI;
      else {
        this.airborneSince = now;
        const agl = s.aglFt, vs = s.vsFastFpm;
        if (agl != null && agl < 3000) p = vs < -150 ? PHASE.APPROACH : PHASE.CLIMB;
        else p = vs > 400 ? PHASE.CLIMB : vs < -400 ? PHASE.DESCENT : PHASE.CRUISE;
      }
      this.phase = p;
      this.bus.emit('phase', { from: null, to: p, t: now });
    }
    update(s, now) {
      if (this.airborne === null) { this._init(s, now); return this.phase; }
      const raw = s.onGround;
      if (raw !== this.lastRaw) { this.lastRaw = raw; this.rawSince = now; }
      const stable = now - this.rawSince;
      if (!raw) this.lastAirVs = s.vsFpm;

      if (this.airborne && raw && stable >= 120) {
        const bounce = now - this.lastTouchdownT < 5000;
        const airTimeS = (now - this.airborneSince) / 1000;
        this.airborne = false; this.lastTouchdownT = now;
        this.bus.emit('touchdown', { t: now, vsFpm: this.lastAirVs, gsKt: s.gsKt, nzFast: s.nzFast, bounce, airTimeS });
        this._set(s.gsKt > 30 ? PHASE.ROLLOUT : PHASE.TAXI, now);
      } else if (!this.airborne && !raw && stable >= 150) {
        this.airborne = true; this.airborneSince = now;
        if (this.phase === PHASE.ROLLOUT && now - this.lastTouchdownT < 5000) {
          this.bus.emit('bounce', { t: now });
          this._set(PHASE.LANDING, now);
        } else {
          this.maxAgl = 0;
          this.bus.emit('liftoff', { t: now, iasKt: s.iasKt, gsKt: s.gsKt, vsFpm: s.vsFpm });
          this._set(PHASE.CLIMB, now);
        }
      }
      if (this.airborne) this._air(s, now); else this._ground(s, now);
      return this.phase;
    }
    _descentTarget(agl) { return agl != null && agl < 3000 ? PHASE.APPROACH : PHASE.DESCENT; }
    _air(s, now) {
      const agl = s.aglFt, vsF = s.vsFastFpm, vsA = s.vsAvgFpm, p = this.phase;
      if (agl != null) this.maxAgl = Math.max(this.maxAgl, agl);

      if ((p === PHASE.APPROACH || p === PHASE.LANDING) && agl != null && agl > 50 &&
          this.held('ga', vsF > 350, now, 800)) {
        this.bus.emit('goaround', { t: now });
        this._set(PHASE.CLIMB, now);
        return;
      }
      switch (p) {
        case PHASE.CLIMB:
          if (this.held('toDesc', vsF < -450, now, 1500)) this._set(this._descentTarget(agl), now);
          else if (this.held('toCruise', Math.abs(vsA) < 250 && agl != null && agl > 3000, now, 18000)) this._set(PHASE.CRUISE, now);
          break;
        case PHASE.CRUISE:
          if (this.held('toDesc', vsF < -450, now, 1500)) this._set(this._descentTarget(agl), now);
          else if (this.held('toClimb', vsF > 500, now, 3000)) this._set(PHASE.CLIMB, now);
          break;
        case PHASE.DESCENT:
          if (agl != null && agl < 3000 && (vsF < -100 || s.gearDown === true)) this._set(PHASE.APPROACH, now);
          else if (this.held('toCruise', Math.abs(vsA) < 250 && agl != null && agl > 3000, now, 18000)) this._set(PHASE.CRUISE, now);
          else if (this.held('toClimb', vsF > 500, now, 3000)) this._set(PHASE.CLIMB, now);
          break;
        case PHASE.APPROACH:
          if (agl != null && agl <= 50 && vsF < 100) this._set(PHASE.LANDING, now);
          break;
        default:
          this._set(PHASE.CLIMB, now);
          break;
      }
    }
    _ground(s, now) {
      const gs = s.gsKt, thr = s.throttle;
      // 5 s post-touchdown lockout (supports touch-and-go callouts)
      const canTakeoff = thr >= 0.72 && gs >= 15 && now - this.lastTouchdownT > 5000;
      switch (this.phase) {
        case PHASE.PARKED:
          if (canTakeoff) this._set(PHASE.TAKEOFF, now);
          else if (this.held('moving', gs >= 3, now, 700)) this._set(PHASE.TAXI, now);
          break;
        case PHASE.TAXI:
          if (canTakeoff) this._set(PHASE.TAKEOFF, now);
          else if (this.held('stopped', gs < 1, now, 8000)) this._set(PHASE.PARKED, now);
          break;
        case PHASE.TAKEOFF:
          if (this.held('abort', thr < 0.3, now, 1200) || gs < 5) this._set(PHASE.TAXI, now);
          break;
        case PHASE.ROLLOUT:
          if (canTakeoff) this._set(PHASE.TAKEOFF, now);
          else if (this.held('slow', gs < 30, now, 800)) this._set(PHASE.TAXI, now);
          break;
        default:
          this._set(gs < 2 ? PHASE.PARKED : gs > 30 ? PHASE.ROLLOUT : PHASE.TAXI, now);
          break;
      }
    }
  }

  /* ---- Audio engine: lazy-loaded GitHub MP3s + Web Audio DSP + GeoFS mute sync ---- */
  const VOICE_PHRASES = [
    'Eighty knots', 'V one', 'Rotate', 'Positive rate', 'Negative rate', 'Minimums', 'Approaching minimums',
    'One thousand', 'Two hundred', 'Retard',
    'Pull up', 'Sink rate', "Don't sink", 'Too low, gear', 'Too low, flaps', 'Too low, terrain',
    'Bank angle', 'Terrain, terrain', 'Terrain, pull up', 'Gear up',
    'Configuration, parking brake', 'Configuration, spoilers', 'Configuration, flaps',
    'Stabilised', 'Not stabilised',
    'Climb, climb now', 'Descend, descend now', 'Maintain vertical speed, maintain', 'Clear of conflict', 'Traffic, traffic',
  ];

  // Note: switch-click.mp3 removed from preload because Shift+B spoiler arming is removed.
  const SFX = {
    whoop:    { file: 'whoop.mp3',         gain: 1.0 },
    gearhorn: { file: 'gear-horn.mp3',     gain: 1.0 },
    caution:  { file: 'caution-chime.mp3', gain: 1.0 },
    pa:       { file: 'pa-chime.mp3',      gain: 0.9 },
    seatbelt: { file: 'seatbelt-ding.mp3', gain: 0.9 },
  };

  const DSP = {
    voiceHighpass: 330, voiceLowpass: 3800, voicePresenceHz: 1700, voicePresenceDb: 3,
    sfxHighpass: 180, sfxLowpass: 7000,
    compThreshold: -22, compKnee: 10, compRatio: 6, compAttack: 0.003, compRelease: 0.18,
    makeup: 1.6,
  };

  const band = (p) => (p >= 80 ? 3 : p >= 40 ? 2 : 1);

  class AudioManager {
    constructor(settings, bus) {
      this.settings = settings;
      this.bus = bus;
      this.configured = !/[<>]/.test(REPO_RAW_BASE);
      this.ctx = null; this.voiceIn = null; this.sfxIn = null; this.master = null;
      this.queue = []; this.current = null;
      this.now = performance.now();
      this.lastEndAt = 0;
      this.cache = new Map(); this.loading = new Map(); this.failed = new Map();
      this.lastError = ''; this.preloadStarted = false; this.dropped = [];
      this.extMuted = false; this.extVol = 1; this._effectiveMuted = true;
      this.synth = window.speechSynthesis || null;
      this.voices = []; this.voicePick = undefined;
      this._onVoices = () => { this.voices = this.synth ? this.synth.getVoices() : []; this.voicePick = undefined; };
      if (this.synth) {
        this._onVoices();
        try { this.synth.addEventListener('voiceschanged', this._onVoices); } catch (_) { /* ignore */ }
      }
      const names = new Set(VOICE_PHRASES.map((t) => slugify(t) + '.mp3'));
      for (const k of Object.keys(SFX)) names.add(SFX[k].file);
      this.allClips = Array.from(names);
    }

    setTime(now) { this.now = now; }
    _url(file) { return REPO_RAW_BASE.replace(/\/+$/, '') + '/' + encodeURIComponent(file) + '?v=' + AUDIO_VERSION; }
    _canSpeak() { return !!(this.settings.get('speechFallback') && this.synth && typeof SpeechSynthesisUtterance !== 'undefined'); }
    _drop(item, reason) {
      this.dropped.push({ key: item.key, reason, t: Math.round(this.now) });
      if (this.dropped.length > 30) this.dropped.shift();
    }

    isActive() { return !!this.settings.get('realismAudioMaster'); }
    isEffectivelyMuted() { return !this.isActive() || this.extMuted; }
    effectiveVolume() { return this.isEffectivelyMuted() ? 0 : clamp(this.settings.get('volume') * this.extVol, 0, 1); }

    syncExternalMute() {
      const ext = readGeoFsAudioState();
      this.extMuted = ext.muted;
      this.extVol = ext.volume;
      const effMuted = this.isEffectivelyMuted();
      const effVol = this.effectiveVolume();
      if (effMuted && !this._effectiveMuted) {
        // Hard cut on transition to muted (Web Audio + browser speech)
        if (this.ctx && this.master) {
          try { this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.012); } catch (_) { /* ignore */ }
        }
        this.cancelAll();
      } else if (!effMuted && this.ctx && this.master) {
        try { this.master.gain.setTargetAtTime(effVol, this.ctx.currentTime, 0.02); } catch (_) { /* ignore */ }
      }
      this._effectiveMuted = effMuted;
    }

    _ensureCtx() {
      if (!this.isActive()) return null;
      if (this.ctx) return this.ctx;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      const filt = (type, f, q) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; return b; };
      const vHp = filt('highpass', DSP.voiceHighpass, 0.7);
      const vPk = filt('peaking', DSP.voicePresenceHz, 0.9); vPk.gain.value = DSP.voicePresenceDb;
      const vLp = filt('lowpass', DSP.voiceLowpass, 0.7);
      vHp.connect(vPk); vPk.connect(vLp);
      const sHp = filt('highpass', DSP.sfxHighpass, 0.7);
      const sLp = filt('lowpass', DSP.sfxLowpass, 0.7);
      sHp.connect(sLp);
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = DSP.compThreshold; comp.knee.value = DSP.compKnee; comp.ratio.value = DSP.compRatio;
      comp.attack.value = DSP.compAttack; comp.release.value = DSP.compRelease;
      const makeup = ctx.createGain(); makeup.gain.value = DSP.makeup;
      const master = ctx.createGain(); master.gain.value = this.effectiveVolume();
      vLp.connect(comp); sLp.connect(comp); comp.connect(makeup); makeup.connect(master); master.connect(ctx.destination);
      this.ctx = ctx; this.voiceIn = vHp; this.sfxIn = sHp; this.master = master;
      return ctx;
    }

    unlock() {
      if (!this.isActive()) return; // Lazy: never spin up AudioContext or fetch when master is OFF
      try {
        const ctx = this._ensureCtx();
        if (ctx && ctx.state === 'suspended') Promise.resolve(ctx.resume()).then(() => this.pump()).catch(() => { /* still locked */ });
        if (ctx) this._preload();
      } catch (_) { /* ignore */ }
    }

    async _preload() {
      if (this.preloadStarted || !this.configured || !this.ctx || !this.isActive()) return;
      this.preloadStarted = true;
      let i = 0;
      const worker = async () => {
        while (i < this.allClips.length) {
          if (!this.isActive()) { this.preloadStarted = false; return; }
          await this._load(this.allClips[i++]);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
    }

    _load(file) {
      if (!this.isActive()) return Promise.resolve(null);
      if (this.cache.has(file)) return Promise.resolve(this.cache.get(file));
      if (this.loading.has(file)) return this.loading.get(file);
      const failedAt = this.failed.get(file);
      if (failedAt != null && performance.now() - failedAt < 60000) return Promise.resolve(null);
      const ctx = this.ctx;
      if (!ctx || !this.configured) return Promise.resolve(null);
      const p = (async () => {
        try {
          const res = await fetch(this._url(file), { mode: 'cors' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const buf = await ctx.decodeAudioData(await res.arrayBuffer());
          this.cache.set(file, buf);
          this.failed.delete(file);
          return buf;
        } catch (e) {
          this.failed.set(file, performance.now());
          this.lastError = `${file}: ${e && e.message ? e.message : e}`;
          reportError('audio:' + file, e);
          return null;
        } finally { this.loading.delete(file); }
      })();
      this.loading.set(file, p);
      return p;
    }

    status() {
      const total = this.allClips.length, loaded = this.cache.size;
      const missing = this.allClips.filter((f) => this.failed.has(f)).length;
      if (!this.isActive()) return { ready: false, hint: 'Realism audio OFF', loaded, total, missing, lastError: this.lastError };
      if (this.extMuted) return { ready: false, hint: 'Muted (GeoFS sound off)', loaded, total, missing, lastError: this.lastError };
      const running = !!this.ctx && this.ctx.state === 'running';
      const fb = this._canSpeak();
      let hint = '';
      if (!running) hint = 'Click cockpit or Test Audio to unlock';
      else if (!this.configured) hint = 'GitHub URL unset' + (fb ? ' (speech fallback)' : '');
      else if (loaded + missing < total) hint = `Loading ${loaded}/${total}`;
      else if (missing) hint = `${missing}/${total} missing (${this.lastError})`;
      else hint = `Ready (${loaded}/${total})`;
      return { ready: running && (this.configured || fb), hint, loaded, total, missing, lastError: this.lastError };
    }

    report() {
      const rows = this.allClips.map((file) => ({
        file, state: this.cache.has(file) ? 'loaded' : this.failed.has(file) ? 'MISSING' : 'pending', url: this._url(file),
      }));
      return { configured: this.configured, base: REPO_RAW_BASE, speechFallback: this._canSpeak(), lastError: this.lastError, rows, dropped: this.dropped.slice() };
    }

    say(text, o = {}) {
      const voice = o.voice || 'gpws';
      if (this.isEffectivelyMuted()) return false;
      if (o.feat && !this.settings.get(o.feat)) return false;
      if (voice === 'pa') return false; // PA is chime-only (matches v2.2.0)
      const priority = o.priority ?? 50;
      return this._enqueue({
        type: 'voice', text, clip: slugify(text) + '.mp3', priority,
        ttl: o.ttl ?? 3000, born: this.now,
        key: o.key || text, feat: o.feat || null,
        resumable: !!o.resumable, pre: o.pre && SFX[o.pre] ? o.pre : null,
        onStart: o.onStart || null, onEnd: o.onEnd || null, isValid: o.isValid || null,
        _ended: false, _loading: false,
      });
    }

    chime(kind, o = {}) {
      if (!SFX[kind] || this.isEffectivelyMuted()) return false;
      if (o.feat && !this.settings.get(o.feat)) return false;
      return this._enqueue({
        type: 'sfx', kind, clip: SFX[kind].file, priority: o.priority ?? 20,
        ttl: o.ttl ?? 8000, born: this.now, key: 'chime:' + kind,
        feat: o.feat || null, resumable: false, pre: null,
        onStart: o.onStart || null, onEnd: o.onEnd || null, isValid: o.isValid || null,
        _ended: false, _loading: false,
      });
    }

    purge(prefix) {
      for (const q of this.queue) {
        if (q.key.startsWith(prefix)) this._notifyEnd(q, false, 'purged');
      }
      this.queue = this.queue.filter((q) => !q.key.startsWith(prefix));
      if (this.current && this.current.key.startsWith(prefix)) {
        this._interrupt();
        this.pump();
      }
    }

    _notifyEnd(item, completed, reason) {
      if (item._ended) return;
      item._ended = true;
      if (item.onEnd) {
        try { item.onEnd(completed, reason || ''); } catch (e) { reportError('audio:onEnd', e); }
      }
    }

    _enqueue(item) {
      if (this.queue.some((q) => q.key === item.key)) { this._drop(item, 'dup-queued'); return false; }
      if (this.current && this.current.key === item.key && this.now - this.current.born < 400) { this._drop(item, 'dup-playing'); return false; }
      // Critical warning flushes non-critical, non-resumable queued callouts
      if (band(item.priority) === 3) {
        const keep = [];
        for (const q of this.queue) {
          if (band(q.priority) === 3 || q.resumable) keep.push(q);
          else { this._drop(q, 'flushed-by-critical'); this._notifyEnd(q, false, 'flushed'); }
        }
        this.queue = keep;
      }
      this.queue.push(item);
      if (this.queue.length > 12) {
        this.queue.sort((a, b) => b.priority - a.priority || a.born - b.born);
        for (const q of this.queue.slice(12)) { this._drop(q, 'queue-full'); this._notifyEnd(q, false, 'queue-full'); }
        this.queue.length = 12;
      }
      this.pump();
      return true;
    }

    pump() {
      if (this.isEffectivelyMuted()) return;
      // While the AudioContext is still locked, keep queued callouts (they expire by TTL) instead of draining them.
      if (this.ctx && this.ctx.state !== 'running') return;
      const live = [];
      for (const q of this.queue) {
        const invalid = q.isValid && !q.isValid();
        if (invalid) { this._drop(q, 'invalid'); this._notifyEnd(q, false, 'invalid'); continue; }
        if (!q._loading && this.now - q.born > q.ttl) { this._drop(q, 'expired'); this._notifyEnd(q, false, 'expired'); continue; }
        live.push(q);
      }
      this.queue = live;
      if (!this.queue.length) return;
      this.queue.sort((a, b) => b.priority - a.priority || a.born - b.born);

      const n = this.queue[0];
      if (this.current) {
        const c = this.current;
        const bn = band(n.priority), bc = band(c.priority);
        // Band 3 escalations require +5 gap; Band 2 chains FIFO unless high urgency (+14 gap)
        const interrupt = bn > bc
          || (bn === 3 && bc === 3 && n.priority >= c.priority + 5)
          || (bn === 2 && bc === 2 && n.priority >= c.priority + 14)
          || (bn === 1 && bc === 1 && n.priority >= c.priority + 10);
        if (interrupt) this._interrupt(); else return;
      }
      // Natural 80 ms gap between chained Band 1/2 clips; 0 ms delay for Band 3 critical alerts
      if (band(n.priority) < 3 && this.now - this.lastEndAt < 80) return;

      const next = this.queue.shift();
      if (next) this._play(next);
    }

    _stopNodes(item) {
      if (item.speakTimer) { clearTimeout(item.speakTimer); item.speakTimer = null; }
      if (item.speaking) {
        item.speaking = false;
        try { if (this.synth) this.synth.cancel(); } catch (_) { /* ignore */ }
      }
      const ctx = this.ctx;
      if (!ctx || !item.nodes) return;
      for (const n of item.nodes) {
        try { n.g.gain.setTargetAtTime(0, ctx.currentTime, 0.008); n.src.stop(ctx.currentTime + 0.04); } catch (_) { /* ignore */ }
      }
      item.nodes = null;
    }

    _interrupt() {
      const cur = this.current;
      if (!cur) return;
      this.current = null;
      if (cur.watchdog) clearTimeout(cur.watchdog);
      const wasSpeaking = !!cur.speaking;
      this._stopNodes(cur);
      if (wasSpeaking) this._lastSynthCancelAt = performance.now();
      if (cur.resumable && this.now - cur.born < cur.ttl) this.queue.push(cur);
      else this._notifyEnd(cur, false, 'interrupted');
    }

    _start(buf, gain, dest, when) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(g); g.connect(dest);
      src.start(when);
      return { src, g };
    }

    _pickVoice() {
      if (this.voicePick !== undefined) return this.voicePick;
      const en = this.voices.filter((v) => /^en/i.test(v.lang));
      const pool = en.length ? en : this.voices;
      let pick = null;
      if (pool.length) {
        pick = pool.find((v) => /david|daniel|alex|mark|\bmale\b|guy|ryan|george/i.test(v.name)) || pool.find((v) => v.default) || pool[0];
      }
      this.voicePick = pick;
      return pick;
    }

    _speak(item, finish) {
      if (this.isEffectivelyMuted()) { finish(false, 'muted'); return; }
      try {
        const u = new SpeechSynthesisUtterance(item.text);
        u.lang = 'en-US';
        u.volume = this.effectiveVolume();
        u.rate = 1.12;
        u.pitch = 0.9;
        const voice = this._pickVoice();
        if (voice) u.voice = voice;
        const end = () => { item.speaking = false; finish(true, 'done'); };
        u.onend = end; u.onerror = () => { item.speaking = false; finish(false, 'tts-error'); };
        item.speaking = true;
        if (this.synth.paused) this.synth.resume();
        this.synth.speak(u);
      } catch (_) { item.speaking = false; finish(false, 'tts-throw'); }
    }

    _play(item) {
      this.current = item;
      item._loading = true;
      const finish = (completed, reason) => {
        if (this.current !== item) return;
        clearTimeout(item.watchdog);
        this._stopNodes(item);
        this.current = null;
        this.lastEndAt = this.now;
        this._notifyEnd(item, !!completed, reason);
        this.pump();
      };
      const ctx = this._ensureCtx();
      if (!ctx || ctx.state !== 'running') {
        this._drop(item, 'audio-locked');
        finish(false, 'locked');
        return;
      }
      item.watchdog = setTimeout(() => { this._drop(item, 'timeout'); finish(false, 'timeout'); }, 12000);
      const preDef = item.pre ? SFX[item.pre] : null;
      Promise.all([preDef ? this._load(preDef.file) : null, this._load(item.clip)]).then(([preBuf, mainBuf]) => {
        item._loading = false;
        if (this.current !== item) return;
        if (this.isEffectivelyMuted()) { finish(false, 'muted'); return; }
        if (item.isValid && !item.isValid()) { this._drop(item, 'invalid-after-load'); finish(false, 'invalid'); return; }

        const speakIt = !mainBuf && item.type === 'voice' && this._canSpeak();
        if (!preBuf && !mainBuf && !speakIt) { this._drop(item, 'clip-missing:' + item.clip); finish(false, 'missing'); return; }

        // Emit spoken log & start callback only when audio actually starts playing
        if (item.type === 'voice') this.bus.emit('spoken', { text: item.text, priority: item.priority });
        if (item.onStart) { try { item.onStart(); } catch (e) { reportError('audio:onStart', e); } }

        this.master.gain.setTargetAtTime(this.effectiveVolume(), ctx.currentTime, 0.01);
        const t0 = ctx.currentTime + 0.015;
        const nodes = [];
        let tMain = t0, endAt = t0;
        if (preBuf) {
          nodes.push(this._start(preBuf, preDef.gain, this.sfxIn, t0));
          tMain = t0 + Math.max(0, preBuf.duration - 0.08);
          endAt = t0 + preBuf.duration;
        }
        if (mainBuf) {
          if (item.type === 'sfx') nodes.push(this._start(mainBuf, SFX[item.kind].gain, this.sfxIn, t0));
          else nodes.push(this._start(mainBuf, 1, this.voiceIn, tMain));
          endAt = Math.max(endAt, (item.type === 'sfx' ? t0 : tMain) + mainBuf.duration);
        }
        item.nodes = nodes;
        clearTimeout(item.watchdog);
        if (speakIt) {
          // Small guard after speechSynthesis.cancel() so Chromium doesn't drop the new utterance
          const sinceCancel = performance.now() - (this._lastSynthCancelAt || 0);
          const cancelPad = sinceCancel < 40 ? 40 - sinceCancel : 0;
          const delayMs = Math.max(cancelPad, preBuf ? Math.max(0, preBuf.duration * 1000 - 80) : 0);
          item.watchdog = setTimeout(() => finish(false, 'tts-timeout'), delayMs + 2500 + item.text.length * 100);
          const run = () => { item.speakTimer = null; if (this.current === item) this._speak(item, finish); };
          if (delayMs > 0) item.speakTimer = setTimeout(run, delayMs); else run();
          return;
        }
        item.watchdog = setTimeout(() => finish(true, 'done'), Math.max(40, (endAt - ctx.currentTime) * 1000 + 60));
      });
    }

    cancelAll() {
      for (const q of this.queue) this._notifyEnd(q, false, 'cancelled');
      this.queue = [];
      if (this.current) {
        clearTimeout(this.current.watchdog);
        const cur = this.current;
        this.current = null;
        this._stopNodes(cur);
        this._notifyEnd(cur, false, 'cancelled');
      }
      if (this.synth) { try { this.synth.cancel(); } catch (_) { /* ignore */ } }
    }

    destroy() {
      this.cancelAll();
      if (this.synth) { try { this.synth.removeEventListener('voiceschanged', this._onVoices); } catch (_) { /* ignore */ } }
      if (this.ctx) { try { this.ctx.close(); } catch (_) { /* ignore */ } }
      this.ctx = null;
    }
  }

  /* ---- Scoring ---- */
  class Scoring {
    constructor(bus) { this.bus = bus; this.reset(); }
    reset() { this.flight = 100; this.comfort = 100; this.comfortReason = ''; this.items = []; this.cool = new Map(); }
    penalty(key, pts, reason, now, cooldownMs = 20000) {
      const last = this.cool.get(key);
      if (last != null && now - last < cooldownMs) return false;
      this.cool.set(key, now);
      this.flight = Math.max(0, this.flight - pts);
      this.items.push({ at: Date.now(), reason, pts });
      if (this.items.length > 200) this.items.shift();
      this.bus.emit('penalty', { reason, pts });
      return true;
    }
    comfortHit(pts, reason) {
      this.comfort = clamp(this.comfort - pts, 0, 100);
      if (reason) this.comfortReason = reason;
    }
    comfortLabel() {
      const c = this.comfort;
      return c >= 90 ? 'Delighted' : c >= 75 ? 'Comfortable' : c >= 55 ? 'Uneasy' : c >= 35 ? 'Unhappy' : 'Angry';
    }
    observe(s, phase, dt, now) {
      let rate = 0, reason = '';
      const air = !s.onGround;
      if (air && s.bankDeg != null && Math.abs(s.bankDeg) > 32) {
        rate += 3; reason = 'Steep bank';
        this.penalty('bank', 1, `Bank angle ${Math.round(Math.abs(s.bankDeg))}°`, now, 20000);
      }
      if (air && s.aglFt != null && s.aglFt > 30 && (s.nz > 1.5 || s.nz < 0.5)) {
        rate += 4; reason = 'Heavy G-load';
        this.penalty('gload', 1, `G-load ${s.nz.toFixed(1)}`, now, 20000);
      }
      if (phase === PHASE.TAXI && s.gsKt > 30) {
        rate += 1.5; reason = 'Taxiing too fast';
        this.penalty('taxi', 1, `Taxi speed ${Math.round(s.gsKt)} kt`, now, 30000);
      }
      if (air && s.iasKt > 250 && s.altFt < 10000 && (s.aglFt == null || s.aglFt > 1500)) {
        rate += 0.6; reason = 'Over 250 kt below 10,000 ft';
        this.penalty('spd250', 2, 'Over 250 kt below 10,000 ft', now, 30000);
      }
      if (rate > 0) {
        this.comfort = clamp(this.comfort - rate * dt, 0, 100);
        this.comfortReason = reason;
      } else {
        this.comfort = clamp(this.comfort + 0.15 * dt, 0, 100);
        if (this.comfort > 99.5) this.comfortReason = '';
      }
    }
  }

  /* ---- Callouts (Takeoff, Positive Rate, Negative Rate, Approach, Retard) ---- */
  const ALT_CALLS = [1000, 200];
  const ALT_WORDS = { 1000: 'One thousand', 200: 'Two hundred' };

  class Callouts {
    constructor(d) { this.audio = d.audio; this.settings = d.settings; this.vspeeds = d.vspeeds; this.reset(); }
    reset() {
      this.prevAgl = null;
      this.armed = new Map(ALT_CALLS.map((t) => [t, true]));
      this.dhApproachArmed = true; this.dhArmed = true;
      this.retard1 = false; this.retard2 = false;
      this.onTakeoffStart();
      this.posArmed = false; this.posSince = null; this.posArmT = 0;
      this.negArmed = false; this.negSince = null; this.negNextAt = 0; this.negInFlight = false;
    }
    onTakeoffStart() { this.sp = { eighty: false, v1: false, vr: false }; }
    armPostLiftoff(now) {
      this.posArmed = true; this.posSince = null; this.posArmT = now;
      this.negArmed = true; this.negSince = null; this.negNextAt = 0; this.negInFlight = false;
    }
    _say(text, priority, key, feat, ttl = 3000, extra = {}) {
      this.audio.say(text, Object.assign({ voice: 'gpws', priority, key, feat, ttl }, extra));
    }

    tick(s, phase, now) {
      if (this.audio.isEffectivelyMuted()) { this.prevAgl = s.aglFt; return; }
      const agl = s.aglFt;
      const strict = this.settings.get('strictAirliner');

      // 1. Takeoff speed callouts (FIFO chained so V1 -> Rotate are never dropped)
      if (this.settings.get('takeoffCallouts') && phase === PHASE.TAKEOFF && s.onGround) {
        const sp = this.vspeeds.get(s.aircraftKey);
        const ias = s.iasKt;
        const v1Due = !this.sp.v1 && sp.v1 > 0 && ias >= sp.v1;
        const vrDue = !this.sp.vr && sp.vr > 0 && ias >= sp.vr;
        if (!this.sp.eighty && ias >= 80 && (strict || sp.vr >= 100)) {
          this.sp.eighty = true;
          if (!vrDue) this._say('Eighty knots', 52, 'c:80', 'takeoffCallouts', 3500, { isValid: () => !this.sp.vr });
        }
        if (v1Due) {
          this.sp.v1 = true;
          this._say('V one', 54, 'c:v1', 'takeoffCallouts', 3500);
        }
        if (vrDue) {
          this.sp.vr = true;
          this._say('Rotate', 56, 'c:vr', 'takeoffCallouts', 3500);
        }
      }

      // 2. Positive rate (~0.6–0.8 s after liftoff instead of ~2.8 s)
      if (this.settings.get('climbCallouts') && this.posArmed) {
        if (s.onGround || (agl != null && agl > 1500) || now - this.posArmT > 45000) {
          if (agl != null && agl > 1500) this.posArmed = false;
          this.posSince = null;
        } else if (strict && phase === PHASE.CLIMB && now - this.posArmT >= 250 &&
                   agl != null && agl > 15 && s.vsFastFpm > 200) {
          if (this.posSince == null) this.posSince = now;
          if (now - this.posSince >= 400) {
            this.posArmed = false;
            this._say('Positive rate', 55, 'c:posrate', 'climbCallouts', 3500);
          }
        } else {
          this.posSince = null;
        }
      }

      // 3. New: Immediate post-liftoff Negative rate callout (speech fallback until MP3 uploaded)
      if (this.settings.get('descentCallouts') && this.negArmed) {
        if (s.onGround || (agl != null && agl > 700) || now - this.posArmT > 45000) {
          if (agl != null && agl > 700) this.negArmed = false;
          this.negSince = null;
        } else if (phase === PHASE.CLIMB && now - this.posArmT >= 600 &&
                   agl != null && agl > 15 && s.vsFastFpm < -150) {
          if (this.negSince == null) this.negSince = now;
          if (now - this.negSince >= 300 && !this.negInFlight && now >= this.negNextAt) {
            this.negInFlight = true;
            const sent = this.audio.say('Negative rate', {
              voice: 'gpws', priority: 86, key: 'c:negrate', feat: 'descentCallouts', ttl: 2500,
              onEnd: (ok) => { this.negInFlight = false; this.negNextAt = performance.now() + (ok ? 2500 : 1200); },
            });
            if (!sent) this.negInFlight = false;
          }
        } else {
          this.negSince = null;
        }
      }

      // 4. Approach altitude, minimums & retard callouts
      if (!this.settings.get('approachCallouts') || s.onGround || agl == null) { this.prevAgl = null; return; }
      const prev = this.prevAgl;
      this.prevAgl = agl;
      this._rearm(agl);
      if (prev == null) return;

      const inApproach = phase === PHASE.APPROACH || phase === PHASE.LANDING;
      const dh = this.settings.get('decisionHeight');
      if (inApproach && dh > 0) {
        if (this.dhArmed && prev > dh && agl <= dh) {
          this.dhArmed = false; this.dhApproachArmed = false;
          this._say('Minimums', 70, 'c:min', 'approachCallouts', 2500);
        } else if (this.dhApproachArmed && prev > dh + 100 && agl <= dh + 100) {
          this.dhApproachArmed = false;
          this._say('Approaching minimums', 66, 'c:appmin', 'approachCallouts', 2500);
        }
      }
      if (inApproach) {
        for (const t of ALT_CALLS) {
          if (!this.armed.get(t) || !(prev > t && agl <= t)) continue;
          this.armed.set(t, false);
          if (dh > 0 && Math.abs(t - dh) <= 5) continue;
          this._say(ALT_WORDS[t], t === 200 ? 64 : 62, 'c:alt' + t, 'approachCallouts', 2500);
        }
        if (strict) {
          const thr = s.throttle;
          if (!this.retard1 && agl <= 25 && s.vsFastFpm < -40 && thr > 0.15) {
            this.retard1 = true; this._say('Retard', 74, 'c:ret1', 'approachCallouts', 2000);
          } else if (this.retard1 && !this.retard2 && agl <= 12 && s.vsFastFpm < -30 && thr > 0.15) {
            this.retard2 = true; this._say('Retard', 74, 'c:ret2', 'approachCallouts', 2000);
          }
        }
      }
    }

    _rearm(agl) {
      for (const t of ALT_CALLS) {
        if (!this.armed.get(t) && agl > t + Math.max(30, t * 0.25)) this.armed.set(t, true);
      }
      const dh = this.settings.get('decisionHeight');
      if (agl > dh + 250) { this.dhArmed = true; this.dhApproachArmed = true; }
      if (agl > 60) { this.retard1 = false; this.retard2 = false; }
    }
  }

  /* ---- Terrain probe (adds geofs.api.getGroundAltitude candidate) ---- */
  const sinkCautionLimit = (agl) => 1200 + 0.8 * agl;

  class TerrainProbe {
    constructor() { this.modes = ['apiGroundAlt', 'groundAlt', 'globe']; this.reset(); }
    reset() {
      this.modeIdx = 0; this.valid = false; this.exhausted = false;
      this.delta = 0; this.deltas = []; this.lastCheck = -1e9;
      this.badRun = 0; this.fail = 0; this.lite = false; this.status = 'unchecked';
    }
    _raw(lat, lon, altHintM) {
      const mode = this.modes[this.modeIdx];
      const g = window.geofs;
      try {
        if (mode === 'apiGroundAlt') {
          if (!g || !g.api || typeof g.api.getGroundAltitude !== 'function') return undefined;
          const r = g.api.getGroundAltitude([lat, lon, altHintM || 0]);
          if (isNum(r)) return r;
          if (r && typeof r === 'object') {
            if (Array.isArray(r.location) && isNum(r.location[2])) return r.location[2];
            const h = pickNum(r, ['altitude', 'height', 'alt']);
            if (h != null) return h;
          }
          return null;
        }
        if (mode === 'groundAlt') {
          if (!g || typeof g.getGroundAltitude !== 'function') return undefined;
          const r = g.getGroundAltitude(lat, lon);
          if (isNum(r)) return r;
          if (r && typeof r === 'object') {
            if (Array.isArray(r.location) && isNum(r.location[2])) return r.location[2];
            const h = pickNum(r, ['altitude', 'height', 'alt']);
            if (h != null) return h;
          }
          return null;
        }
        const C = window.Cesium;
        const globe = g && g.api && g.api.viewer && g.api.viewer.scene && g.api.viewer.scene.globe;
        if (!C || !globe || typeof globe.getHeight !== 'function' || !C.Cartographic) return undefined;
        const h = globe.getHeight(C.Cartographic.fromDegrees(lon, lat));
        return isNum(h) ? h : null;
      } catch (_) { return null; }
    }
    _nextMode() {
      this.modeIdx++; this.deltas = []; this.valid = false;
      if (this.modeIdx >= this.modes.length) { this.exhausted = true; this.status = 'unavailable'; }
    }
    ready(s, now) {
      if (this.exhausted) return false;
      if (s.aglFt == null) { this.status = 'needs radio altitude'; return false; }
      if (now - this.lastCheck < 1000) return this.valid;
      this.lastCheck = now;
      const raw = this._raw(s.lat, s.lon, s.altM);
      if (raw === undefined) { this._nextMode(); return false; }
      if (raw === null) { this.status = 'no terrain data'; return this.valid; }
      const truth = s.altM - s.aglFt * FT_TO_M;
      const d = raw - truth;
      if (this.valid) {
        if (Math.abs(d - this.delta) > 80) {
          if (++this.badRun >= 5) { this.valid = false; this.deltas = []; this.badRun = 0; this.status = 'lost validation'; }
        } else {
          this.badRun = 0; this.delta = this.delta * 0.95 + d * 0.05;
        }
        return this.valid;
      }
      this.deltas.push(d);
      if (this.deltas.length > 4) this.deltas.shift();
      if (this.deltas.length === 4) {
        const mean = this.deltas.reduce((a, b) => a + b, 0) / 4;
        if (this.deltas.every((x) => Math.abs(x - mean) < 40)) {
          this.valid = true; this.delta = mean; this.badRun = 0;
          this.status = 'validated:' + this.modes[this.modeIdx];
        } else {
          this.status = 'source disagrees'; this.deltas.shift();
          if (++this.fail >= 12) { this.fail = 0; this._nextMode(); }
        }
      } else this.status = 'validating';
      return this.valid;
    }
    sample(lat, lon, altHintM) {
      const r = this._raw(lat, lon, altHintM);
      return isNum(r) ? r - this.delta : null;
    }
  }

  /* ---- Terrain awareness (250 ms scan, 100/200 ms hold, dead-air repeats) ---- */
  const TERRAIN_DEAD_AIR_MS = { 1: 2500, 2: 800, 3: 350 };

  class TerrainAwareness {
    constructor(gpws) { this.gpws = gpws; this.settings = gpws.settings; this.audio = gpws.audio; this.probe = new TerrainProbe(); this.reset(); }
    reset() {
      this.level = 0; this.up = null; this.down = null; this.downMax = 0;
      this.nextSayAt = 0; this.inFlight = false; this.lastScan = -1e9;
      this.fwd = null; this.trend = null; this.aglHist = [];
      this.probe.reset();
    }
    mode() { return !this.settings.get('terrainAhead') ? 'TREND' : (this.probe.valid ? 'FWD' : 'TREND'); }
    _clear(silent) {
      if (this.level > 0 && !silent) this.gpws.bus.emit('log', { text: 'Terrain clear' });
      this.level = 0; this.up = null; this.down = null; this.downMax = 0;
      this.inFlight = false; this.nextSayAt = 0;
      this.audio.purge('g:terrain'); this.audio.purge('g:pullup');
    }
    drop() {
      if (this.level > 0 || this.up || this.down) this._clear(true);
      this.fwd = null; this.trend = null; this.aglHist = [];
    }
    _trend(s, agl, now) {
      const h = this.aglHist;
      let ref = null;
      for (let i = h.length - 1; i >= 0; i--) { if (now - h[i].t >= 600) { ref = h[i]; break; } }
      if (!ref) return { level: 0 };
      const aglRate = ((agl - ref.agl) / ((now - ref.t) / 1000)) * 60;
      const terrRate = s.vsFastFpm - aglRate;
      if (agl < 100 || agl > 2200 || aglRate > -450 || terrRate < 380) return { level: 0 };
      const tti = agl / (-aglRate / 60);
      return { level: tti < 8 ? 3 : tti < 14 ? 2 : tti < 22 ? 1 : 0, tti, terrRate };
    }
    _forward(s, now) {
      const p = this.probe;
      if (!p.ready(s, now)) return null;
      const trk = isNum(s.trackDeg) ? s.trackDeg : s.headingDeg;
      if (!isNum(trk)) return null;
      const t0 = performance.now();
      const gsM = s.gsKt / MS_TO_KT;
      const here = s.altM - s.aglFt * FT_TO_M;
      const vsm = (s.vsFastFpm * FT_TO_M) / 60;
      const vsPred = vsm > 0 ? vsm * 0.5 : vsm;
      const landingCfg = s.gearDown === true && s.flapsOut !== false;
      const mocM = (landingCfg ? 100 : 300) * FT_TO_M;
      const lateral = p.lite ? [0] : [0, -6, 6];
      let level = 0, minClrM = Infinity, tHit = null, riseM = 0, valid = 0, total = 0;
      for (const T of [6, 12, 20, 30, 45]) {
        const d = Math.min(gsM * T, 25000);
        let terr = -Infinity;
        for (const ang of lateral) {
          const pt = destPoint(s.lat, s.lon, trk + ang, d);
          const h = p.sample(pt.lat, pt.lon, s.altM);
          total++;
          if (h != null) { valid++; if (h > terr) terr = h; }
        }
        if (terr === -Infinity) continue;
        const rise = terr - here;
        if (rise < 45) continue;
        const c = s.altM + vsPred * T - terr;
        let L = 0;
        if (T <= 12 && c < 0) L = 3;
        else if ((T <= 25 && c < 0) || (T <= 12 && c < mocM * 0.67)) L = 2;
        else if ((T <= 45 && c < 0) || (T <= 25 && c < mocM)) L = 1;
        if (L > level) level = L;
        if (L > 0 && c < minClrM) { minClrM = c; tHit = T; riseM = rise; }
      }
      if (performance.now() - t0 > 8) p.lite = true;
      if (total === 0 || valid / total < 0.5) return null;
      return { t: now, level, minClrFt: minClrM === Infinity ? null : Math.round(minClrM * M_TO_FT), tHit, riseFt: Math.round(riseM * M_TO_FT) };
    }
    tick(s, phase, now) {
      const agl = s.aglFt;
      if (s.onGround || agl == null || s.gsKt < 60 || agl < 30) { this.drop(); return; }
      this.aglHist.push({ t: now, agl });
      while (this.aglHist.length > 60 || (this.aglHist.length > 2 && now - this.aglHist[0].t > 3500)) this.aglHist.shift();

      this.trend = this._trend(s, agl, now);
      if (now - this.lastScan >= 250) {
        this.lastScan = now;
        this.fwd = this.settings.get('terrainAhead') ? this._forward(s, now) : null;
      }
      const fw = this.fwd && now - this.fwd.t < 1000 ? this.fwd : null;
      let raw = Math.max(this.trend.level, fw ? fw.level : 0);
      const landingCfg = s.gearDown === true && s.flapsOut !== false &&
        (phase === PHASE.APPROACH || phase === PHASE.LANDING) && agl < 500;
      if (landingCfg && raw > 1) raw = 1;
      this._update(raw, now);
    }
    _update(raw, now) {
      if (raw > this.level) {
        if (!this.up || this.up.lvl !== raw) this.up = { lvl: raw, since: now };
        if (now - this.up.since >= (raw >= 3 ? 100 : 200)) { this._setLevel(raw, now); this.up = null; this.down = null; }
      } else this.up = null;

      if (this.level > 0 && raw < this.level) {
        if (this.down == null) { this.down = now; this.downMax = raw; }
        this.downMax = Math.max(this.downMax, raw);
        if (now - this.down >= 2000) { this._setLevel(this.downMax, now); this.down = null; }
      } else this.down = null;

      if (this.level > 0 && !this.inFlight && now >= this.nextSayAt) {
        this._speak(this.level, true, now);
      }
    }
    _setLevel(n, now) {
      const prev = this.level;
      this.level = n;
      if (n === 0) { this._clear(false); return; }
      if (n > prev) {
        this.gpws.bus.emit('log', { text: n >= 3 ? 'Terrain: PULL UP' : n === 2 ? 'Terrain: TERRAIN, PULL UP' : 'Terrain: caution' });
        this.inFlight = false; this.nextSayAt = 0; // Escalation interrupts immediately
        this._speak(n, false, now);
      } else if (n < prev) {
        if (n < 3) this.audio.purge('g:pullup');
        this.gpws.bus.emit('log', { text: `Terrain threat reduced to L${n}` });
      }
    }
    _speak(level, repeat, now) {
      const g = this.gpws;
      const deadAir = TERRAIN_DEAD_AIR_MS[level];
      const onEnd = (ok) => { this.inFlight = false; this.nextSayAt = performance.now() + (ok ? deadAir : 1000); };
      this.inFlight = true;
      let sent = false;
      if (level === 3) {
        sent = g.alert({ text: 'Pull up', level: 'warning', pri: 140, key: 'g:pullup', feat: 'otherAlerts', score: 'terr3', pts: 8, pre: 'whoop', repeat, now, detail: 'Pull up: terrain', onEnd });
      } else if (level === 2) {
        sent = g.alert({ text: 'Terrain, pull up', level: 'warning', pri: 130, key: 'g:terrain', feat: 'otherAlerts', score: 'terr2', pts: 5, pre: 'caution', repeat, now, detail: 'Terrain, pull up', onEnd });
      } else {
        sent = g.alert({ text: 'Terrain, terrain', level: 'caution', pri: 95, key: 'g:terrain', feat: 'otherAlerts', score: 'terr1', pts: 2, pre: repeat ? null : 'caution', repeat, now, detail: 'Terrain, terrain', onEnd });
      }
      if (!sent) { this.inFlight = false; this.nextSayAt = now + deadAir; }
    }
  }

  /* ---- GPWS (modes 1–4, Bank angle; dead-air repeats stamped at playback end) ---- */
  class Gpws {
    constructor(d) {
      Object.assign(this, { audio: d.audio, settings: d.settings, bus: d.bus, scoring: d.scoring });
      this.terrain = new TerrainAwareness(this);
      this.reset();
    }
    reset() {
      this.timers = {}; this.nextAt = {}; this.inFlight = {};
      this.aglHist = []; this.liftoffT = null; this.maxAgl = 0;
      this.terrain.reset();
    }
    onLiftoff(now) { this.liftoffT = now; this.maxAgl = 0; }
    held(key, cond, now, ms) {
      if (!cond) { this.timers[key] = null; return false; }
      if (this.timers[key] == null) this.timers[key] = now;
      return now - this.timers[key] >= ms;
    }
    canFire(key, now) { return !this.inFlight[key] && now >= (this.nextAt[key] || 0); }

    alert(o) {
      const deadAir = o.deadAirMs || 2500;
      const emitVisual = () => {
        if (!o.repeat) {
          this.bus.emit('alert', { src: 'GPWS', level: o.level, text: o.detail || o.text, t: o.now });
          if (o.pts > 0) this.scoring.penalty(o.score, o.pts, 'GPWS: ' + (o.detail || o.text), o.now, 20000);
        }
      };
      if (this.audio.isEffectivelyMuted() || (o.feat && !this.settings.get(o.feat))) {
        emitVisual();
        if (o.key) this.nextAt[o.key] = o.now + deadAir;
        return false;
      }
      this.inFlight[o.key] = true;
      const sent = this.audio.say(o.text, {
        voice: 'gpws', priority: o.pri, key: o.key, feat: o.feat, ttl: o.ttl || 3000, pre: o.pre,
        onStart: emitVisual,
        onEnd: (ok, reason) => {
          this.inFlight[o.key] = false;
          this.nextAt[o.key] = performance.now() + (ok ? deadAir : 1000);
          if (o.onEnd) o.onEnd(ok, reason);
        },
      });
      if (!sent) { this.inFlight[o.key] = false; }
      return sent;
    }

    tick(s, phase, now) {
      const agl = s.aglFt;
      if (s.onGround || agl == null) { this.timers = {}; this.aglHist = []; this.terrain.drop(); return; }
      this.aglHist.push({ t: now, agl });
      while (this.aglHist.length > 60 || (this.aglHist.length > 2 && now - this.aglHist[0].t > 3500)) this.aglHist.shift();
      this.maxAgl = Math.max(this.maxAgl, agl);

      const sink = -s.vsFastFpm;
      const flying = s.gsKt > 50;

      // Mode 1: Excessive descent rate (descentCallouts)
      const m1 = flying && agl >= 30 && agl <= 2450;
      const caution = sinkCautionLimit(agl);
      const m1w = this.held('m1w', m1 && sink > caution * 1.45, now, 200);
      const m1c = this.held('m1c', m1 && sink > caution, now, 450);
      if (m1w && this.canFire('g:pullup', now)) {
        this.alert({ text: 'Pull up', level: 'warning', detail: 'Pull up: excessive sink rate', pri: 140, key: 'g:pullup', feat: 'descentCallouts', score: 'sinkW', pts: 6, pre: 'whoop', deadAirMs: 400, now });
      } else if (m1c && !m1w && this.canFire('g:sink', now)) {
        this.alert({ text: 'Sink rate', level: 'caution', detail: 'Sink rate', pri: 85, key: 'g:sink', feat: 'descentCallouts', score: 'sinkC', pts: 2, deadAirMs: 2200, now });
      }

      // Mode 2: Predictive terrain awareness (otherAlerts)
      if (this.settings.get('otherAlerts') || this.settings.get('monitorVisuals')) this.terrain.tick(s, phase, now);
      else this.terrain.drop();

      // Mode 3: Altitude loss after takeoff (descentCallouts)
      const m3 = phase === PHASE.CLIMB && this.liftoffT != null && now - this.liftoffT < 90000 &&
        agl > 30 && agl < 700 && this.maxAgl - agl > Math.max(25, this.maxAgl * 0.1) && s.vsFastFpm < -100;
      if (this.held('m3', m3, now, 450) && this.canFire('g:dontsink', now)) {
        this.alert({ text: "Don't sink", level: 'caution', detail: "Don't sink", pri: 90, key: 'g:dontsink', feat: 'descentCallouts', score: 'dontsink', pts: 3, deadAirMs: 2500, now });
      }

      // Mode 4: Gear / Flaps / Terrain config
      const landingPhase = phase === PHASE.DESCENT || phase === PHASE.APPROACH || phase === PHASE.LANDING;
      const m4g = landingPhase && agl > 30 && agl < 500 && s.gearDown === false && s.vsFastFpm < -100;
      if (this.held('m4g', m4g, now, 450) && this.canFire('g:gear', now)) {
        this.alert({ text: 'Too low, gear', level: 'warning', detail: 'Too low, gear', pri: 110, key: 'g:gear', feat: 'gearWarnings', score: 'gear', pts: 6, pre: 'gearhorn', deadAirMs: 2500, now });
      }
      const m4f = this.settings.get('strictAirliner') && phase === PHASE.APPROACH && agl > 30 && agl < 245 &&
        s.gearDown === true && s.flapsOut === false;
      if (this.held('m4f', m4f, now, 600) && this.canFire('g:flaps', now)) {
        this.alert({ text: 'Too low, flaps', level: 'warning', detail: 'Too low, flaps', pri: 88, key: 'g:flaps', feat: 'otherAlerts', score: 'flaps', pts: 3, deadAirMs: 4500, now });
      }
      const outsideClimbOut = this.liftoffT == null || now - this.liftoffT > 90000;
      const m4t = flying && outsideClimbOut && agl > 50 && agl < 500 && s.iasKt > 190 && s.gearDown === false && s.vsFastFpm < 300;
      if (this.held('m4t', m4t, now, 700) && this.canFire('g:toolow', now)) {
        this.alert({ text: 'Too low, terrain', level: 'warning', detail: 'Too low, terrain', pri: 105, key: 'g:toolow', feat: 'otherAlerts', score: 'toolow', pts: 4, deadAirMs: 3000, now });
      }

      if (s.bankDeg != null && Math.abs(s.bankDeg) > 45 && agl > 30 && this.canFire('g:bank', now)) {
        this.alert({ text: 'Bank angle', level: 'caution', detail: 'Bank angle', pri: 82, key: 'g:bank', feat: 'otherAlerts', score: 'bank45', pts: 2, deadAirMs: 3500, now });
      }
    }
  }

  /* ---- Takeoff gear-retraction warning ---- */
  class TakeoffGearMonitor {
    constructor(d) {
      Object.assign(this, { audio: d.audio, settings: d.settings, bus: d.bus, scoring: d.scoring, assumeRetractable: d.assumeRetractable || (() => false) });
      this.reset();
    }
    reset() {
      this.armed = false; this.active = false; this.liftoffT = 0;
      this.nextAt = 0; this.inFlight = false; this.count = 0; this.climbSince = null;
    }
    onLiftoff(now) { this.reset(); this.armed = true; this.liftoffT = now; }
    disarm() { this._stop(); this.armed = false; }
    _stop() {
      if (this.active) this.audio.purge('g:gearup');
      this.active = false; this.inFlight = false; this.climbSince = null;
    }
    tick(s, phase, now) {
      if (!this.armed || s.onGround) { this._stop(); return; }
      if (!(this.assumeRetractable() || s.gearMoved) || s.gearDown !== true) { this._stop(); return; }
      const climbing = s.aglFt != null && s.aglFt > 50 && s.vsFastFpm > 150;
      if (!climbing) { this.climbSince = null; this._stop(); return; }
      if (this.climbSince == null) this.climbSince = now;
      const graceMs = this.settings.get('gearUpGraceSec') * 1000;
      if (now - this.liftoffT < graceMs || now - this.climbSince < 900) return;
      if (phase !== PHASE.CLIMB && phase !== PHASE.CRUISE) return;

      if (!this.active) {
        this.active = true; this.count = 0;
        this.bus.emit('alert', { src: 'GEAR', level: 'warning', text: 'GEAR UP: gear still extended after takeoff', t: now });
        this.scoring.penalty('gearup', 3, 'Gear not retracted after takeoff', now, 120000);
      }
      if (this.count < 8 && !this.inFlight && now >= this.nextAt && !this.audio.isEffectivelyMuted() && this.settings.get('gearWarnings')) {
        this.inFlight = true;
        const sent = this.audio.say('Gear up', {
          voice: 'gpws', priority: 100, key: 'g:gearup', feat: 'gearWarnings', ttl: 3000, pre: 'gearhorn',
          onStart: () => { this.count++; },
          onEnd: (ok) => { this.inFlight = false; this.nextAt = performance.now() + (ok ? 2500 : 1000); },
        });
        if (!sent) this.inFlight = false;
      }
    }
  }

  /* ---- Takeoff configuration warning (read-only: keeps parking brake, spoilers, flaps) ---- */
  class ConfigMonitor {
    constructor(d) { Object.assign(this, { audio: d.audio, settings: d.settings, bus: d.bus, scoring: d.scoring }); this.reset(); }
    reset() { this.t = null; this.nextAt = 0; this.inFlight = false; this.reasons = []; }
    tick(s, phase, now) {
      const active = s.onGround && s.throttle > 0.7 && s.gsKt < 40 &&
        (phase === PHASE.TAXI || phase === PHASE.PARKED || phase === PHASE.TAKEOFF);
      const reasons = [];
      if (active) {
        if (s.parkingBrake === true) reasons.push('parking brake');
        if (s.spoilerOut === true) reasons.push('spoilers');
        if (this.settings.get('strictAirliner') && s.flapsOut === false) reasons.push('flaps');
      }
      if (!reasons.length) { this.t = null; this.reasons = []; return; }
      if (this.t == null) this.t = now;
      if (now - this.t < 300) return;
      this.reasons = reasons;
      if (this.inFlight || now < this.nextAt) return;

      const emit = () => {
        this.bus.emit('alert', { src: 'CONFIG', level: 'caution', text: 'Takeoff configuration: ' + reasons.join(', '), t: performance.now() });
        this.scoring.penalty('cfg', 3, 'Takeoff configuration: ' + reasons.join(', '), performance.now(), 60000);
      };
      if (this.audio.isEffectivelyMuted() || !this.settings.get('otherAlerts')) {
        emit(); this.nextAt = now + 2500; return;
      }
      this.inFlight = true;
      const sent = this.audio.say('Configuration, ' + reasons[0], {
        voice: 'gpws', priority: 30, key: 'cfg', feat: 'otherAlerts', ttl: 2500, pre: 'caution',
        onStart: emit,
        onEnd: (ok) => { this.inFlight = false; this.nextAt = performance.now() + (ok ? 2500 : 1200); },
      });
      if (!sent) this.inFlight = false;
    }
  }

  /* ---- Stabilised-approach monitor (arms at 1050 ft AGL for visual circuits) ---- */
  class ApproachMonitor {
    constructor(d) { Object.assign(this, { audio: d.audio, settings: d.settings, bus: d.bus, scoring: d.scoring }); this.reset(); }
    reset() { this.prev = null; this.armed = false; }
    tick(s, phase, now) {
      if (s.onGround || s.aglFt == null) { this.prev = null; return; }
      const agl = s.aglFt, prev = this.prev;
      this.prev = agl;
      if (!this.armed) { if (agl > 1050) this.armed = true; return; }
      if (prev == null || !(prev > 1000 && agl <= 1000)) return;
      this.armed = false;
      if (phase !== PHASE.APPROACH && phase !== PHASE.DESCENT) return;
      const issues = [];
      if (s.gearDown === false) issues.push('gear not down');
      if (-s.vsFastFpm > 1000) issues.push(`sink rate ${Math.round(-s.vsFastFpm)} fpm`);
      if (s.bankDeg != null && Math.abs(s.bankDeg) > 15) issues.push('bank over 15°');
      if (this.settings.get('strictAirliner') && s.flapsOut === false) issues.push('flaps retracted');
      if (!issues.length) {
        this.audio.say('Stabilised', { voice: 'gpws', priority: 48, key: 'stab', feat: 'approachCallouts', ttl: 3000 });
        this.bus.emit('log', { text: '1000 ft: stabilised' });
      } else {
        this.audio.say('Not stabilised', { voice: 'gpws', priority: 72, key: 'stab', feat: 'approachCallouts', ttl: 3000 });
        const msg = 'Not stabilised at 1000 ft: ' + issues.join(', ');
        this.bus.emit('alert', { src: 'APP', level: 'caution', text: msg, t: now });
        this.scoring.penalty('stab', 3, msg, now, 60000);
      }
    }
  }

  /* ---- TCAS (radar visuals decoupled from voice advisories) ---- */
  const TCAS_LEVELS = [
    { maxAltFt: 10000, tauTA: 40, tauRA: 25, dmodTA: 0.8, dmodRA: 0.55, zthrTA: 850, zthrRA: 600 },
    { maxAltFt: 20000, tauTA: 45, tauRA: 30, dmodTA: 0.8, dmodRA: 0.8, zthrTA: 850, zthrRA: 600 },
    { maxAltFt: Infinity, tauTA: 48, tauRA: 35, dmodTA: 1.0, dmodRA: 1.1, zthrTA: 850, zthrRA: 700 },
  ];

  class Track {
    constructor() { this.s = []; this.lastSeen = 0; }
    push(t, lat, lon, altM) {
      this.lastSeen = t;
      const last = this.s[this.s.length - 1];
      if (last && last.lat === lat && last.lon === lon && last.altM === altM && t - last.t < 1500) return;
      this.s.push({ t, lat, lon, altM });
      while (this.s.length > 14 || (this.s.length > 2 && t - this.s[0].t > 6000)) this.s.shift();
    }
    velocity() {
      const n = this.s.length;
      if (n < 2) return null;
      const newest = this.s[n - 1];
      let base = null;
      for (let i = n - 2; i >= 0; i--) { if (newest.t - this.s[i].t >= 800) { base = this.s[i]; break; } }
      if (!base) return null;
      const dt = (newest.t - base.t) / 1000;
      const d = enu(base.lat, base.lon, newest.lat, newest.lon);
      return { ve: d.e / dt, vn: d.n / dt, vz: (newest.altM - base.altM) / dt };
    }
  }

  function readUser(u, fallbackKey) {
    if (!u || typeof u !== 'object') return null;
    let c = u.lastUpdate && u.lastUpdate.co;
    if (!Array.isArray(c) || c.length < 3) c = u.referencePoint && u.referencePoint.lla;
    if (!Array.isArray(c) || c.length < 3) return null;
    const lat = c[0], lon = c[1], altM = c[2];
    if (!isNum(lat) || !isNum(lon) || !isNum(altM)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || altM < -500 || altM > 30000) return null;
    const id = String(u.id ?? u.acid ?? u.uid ?? fallbackKey);
    return { id, callsign: String(u.callsign || u.cs || 'Traffic'), lat, lon, altM };
  }

  function listMultiplayerUsers() {
    const m = window.multiplayer;
    const src = m && m.visibleUsers;
    if (!src || typeof src !== 'object') return [];
    const entries = src instanceof Map ? Array.from(src.entries())
      : Array.isArray(src) ? src.map((u, i) => [String(i), u]) : Object.keys(src).map((k) => [k, src[k]]);
    const myId = m.myId != null ? String(m.myId) : null;
    const out = [];
    for (const [k, u] of entries) {
      const r = readUser(u, k);
      if (r && r.id !== myId) out.push(r);
    }
    return out;
  }

  class Tcas {
    constructor(d) { Object.assign(this, { audio: d.audio, settings: d.settings, bus: d.bus, scoring: d.scoring }); this.reset(); }
    reset() {
      this.own = new Track(); this.tracks = new Map(); this.lastScan = -1e9;
      this.contacts = []; this.ra = null; this.raLastSeen = 0;
      this.raInFlight = false; this.raNextAt = 0;
      this.taUntil = 0; this.taNextAt = 0; this.taActive = false;
    }
    _clear() { this.contacts = []; this.ra = null; this.taActive = false; this.raInFlight = false; }

    tick(s, now) {
      const wantRadar = !!this.settings.get('tcasDisplay');
      const wantAudio = !this.audio.isEffectivelyMuted() && !!this.settings.get('tcasAudio');
      if (!wantRadar && !wantAudio) { this._clear(); return; }

      this.own.push(now, s.lat, s.lon, s.altM);
      if (now - this.lastScan < 400) return;
      this.lastScan = now;
      if (s.onGround && s.gsKt < 50) { this._clear(); return; }
      const ownV = this.own.velocity();
      if (!ownV) return;

      const P = TCAS_LEVELS.find((l) => s.altFt < l.maxAltFt);
      const agl = s.aglFt;
      const inhibitAll = agl != null && agl < 400;
      const inhibitRa = agl != null && agl < 1000;
      const heading = s.headingDeg != null ? s.headingDeg : wrap360(deg(Math.atan2(ownV.ve, ownV.vn)));
      const contacts = [];

      for (const u of listMultiplayerUsers()) {
        let tr = this.tracks.get(u.id);
        if (!tr) this.tracks.set(u.id, (tr = new Track()));
        tr.push(now, u.lat, u.lon, u.altM);
        const rel = enu(s.lat, s.lon, u.lat, u.lon);
        const rng = Math.hypot(rel.e, rel.n);
        const dz = u.altM - s.altM;
        if (rng > 20 * NM_M || Math.abs(dz) > 2000) continue;
        const v = tr.velocity();
        const bearing = wrap360(deg(Math.atan2(rel.e, rel.n)));
        const c = {
          id: u.id, callsign: u.callsign, rangeNm: rng / NM_M, relAltFt: dz * M_TO_FT,
          relBearing: wrap360(bearing - heading), status: 'OTHER', tau: Infinity, dzM: dz, vzInt: 0,
        };
        if (v) {
          if (Math.hypot(v.ve, v.vn) * MS_TO_KT < 25) continue;
          c.vzInt = v.vz;
          const rvE = v.ve - ownV.ve, rvN = v.vn - ownV.vn, rz = v.vz - ownV.vz;
          const dot = rel.e * rvE + rel.n * rvN;
          const v2 = rvE * rvE + rvN * rvN;
          const rangeRate = rng > 1 ? dot / rng : 0;
          const closing = rangeRate < -0.5;
          const tcpa = v2 > 1e-3 ? -dot / v2 : Infinity;
          const tc = clamp(Number.isFinite(tcpa) ? tcpa : 0, 0, 60);
          const miss = tcpa > 0 && Number.isFinite(tcpa) ? Math.hypot(rel.e + rvE * tcpa, rel.n + rvN * tcpa) : rng;
          const vertGap = Math.min(Math.abs(dz), Math.abs(dz + rz * tc));
          const tauFor = (dmod) => (rng > dmod * NM_M ? (rng * rng - (dmod * NM_M) ** 2) / (rng * -rangeRate) : 0);
          if (closing) {
            const tauTA = tauFor(P.dmodTA), tauRA = tauFor(P.dmodRA);
            c.tau = tauRA;
            const ra = (tauRA <= P.tauRA || rng <= P.dmodRA * NM_M) && vertGap <= P.zthrRA * FT_TO_M && miss <= 1.0 * NM_M;
            const ta = (tauTA <= P.tauTA || rng <= P.dmodTA * NM_M) && vertGap <= P.zthrTA * FT_TO_M && miss <= 1.5 * NM_M;
            if (ra) c.status = 'RA'; else if (ta) c.status = 'TA';
            c.tcpa = tcpa;
          }
          if (c.status === 'OTHER' && c.rangeNm < 6 && Math.abs(c.relAltFt) < 1200) c.status = 'PROX';
          if (inhibitAll && (c.status === 'RA' || c.status === 'TA')) c.status = 'PROX';
          else if (inhibitRa && c.status === 'RA') c.status = 'TA';
        }
        contacts.push(c);
      }

      for (const [id, tr] of this.tracks) if (now - tr.lastSeen > 10000) this.tracks.delete(id);
      const rank = { RA: 0, TA: 1, PROX: 2, OTHER: 3 };
      contacts.sort((a, b) => rank[a.status] - rank[b.status] || a.rangeNm - b.rangeNm);
      this.contacts = contacts.slice(0, 12);

      this._updateRa(contacts.filter((c) => c.status === 'RA').sort((a, b) => a.tau - b.tau), s, ownV, now, wantAudio);
      this._updateTa(contacts.some((c) => c.status === 'TA') && !this.ra, now, wantAudio);
    }

    _chooseSense(c, s, ownV) {
      const t = clamp(Number.isFinite(c.tcpa) ? c.tcpa : 15, 5, 30);
      const resp = (1500 * FT_TO_M) / 60;
      const intruderAlt = s.altM + c.dzM + c.vzInt * t;
      const sep = (vzNew) => Math.abs(intruderAlt - (s.altM + ownV.vz * Math.min(5, t) + vzNew * Math.max(0, t - 5)));
      const sepUp = sep(resp), sepDown = sep(-resp);
      const nonCrossing = c.dzM > 0 ? 'DESCEND' : 'CLIMB';
      if ((nonCrossing === 'CLIMB' ? sepUp : sepDown) >= 700 * FT_TO_M) return nonCrossing;
      return sepUp >= sepDown ? 'CLIMB' : 'DESCEND';
    }

    _updateRa(raList, s, ownV, now, wantAudio) {
      if (raList.length) {
        this.raLastSeen = now;
        if (!this.ra) {
          const sense = this._chooseSense(raList[0], s, ownV);
          this.ra = { sense, since: now, complied: false, maintained: false, c: raList[0] };
          if (wantAudio) this._sayRa(now);
          this.bus.emit('alert', { src: 'TCAS', level: 'warning', text: `TCAS RA: ${sense} (${raList[0].callsign})`, t: now });
          this.scoring.penalty('tcas-ra', 4, 'TCAS resolution advisory', now, 60000);
        }
      }
      const ra = this.ra;
      if (!ra) return;
      const ok = ra.sense === 'CLIMB' ? s.vsFastFpm >= 1300 : s.vsFastFpm <= -1300;
      if (ok && !ra.complied && now - ra.since >= 1200) {
        ra.complied = true;
        if (!ra.maintained && wantAudio) {
          ra.maintained = true;
          this.audio.say('Maintain vertical speed, maintain', { voice: 'gpws', priority: 89, key: 'tcas:maint', feat: 'tcasAudio', ttl: 2500 });
        }
      }
      ra.complied = ok && ra.complied;
      if (!ok && wantAudio && !this.raInFlight && now >= this.raNextAt) this._sayRa(now);
      if (!ok && now - ra.since > 8000) this.scoring.penalty('tcas-noncomply', 4, 'TCAS RA not followed', now, 60000);
      if (!raList.length && now - this.raLastSeen > 2000) {
        if (wantAudio) this.audio.say('Clear of conflict', { voice: 'gpws', priority: 60, key: 'tcas:clear', feat: 'tcasAudio', ttl: 3000 });
        this.bus.emit('alert', { src: 'TCAS', level: 'info', text: 'TCAS: clear of conflict', t: now });
        this.ra = null;
      }
    }

    _sayRa() {
      const text = this.ra.sense === 'CLIMB' ? 'Climb, climb now' : 'Descend, descend now';
      this.raInFlight = true;
      const sent = this.audio.say(text, {
        voice: 'gpws', priority: 120, key: 'tcas:ra', feat: 'tcasAudio', ttl: 3000, pre: 'whoop',
        onEnd: (ok) => { this.raInFlight = false; this.raNextAt = performance.now() + (ok ? 3500 : 1200); },
      });
      if (!sent) this.raInFlight = false;
    }

    _updateTa(taPresent, now, wantAudio) {
      if (taPresent) {
        this.taUntil = now + 4000;
        if (!this.taActive && now >= this.taNextAt) {
          if (wantAudio) {
            this.audio.say('Traffic, traffic', {
              voice: 'gpws', priority: 58, key: 'tcas:ta', feat: 'tcasAudio', ttl: 2500,
              onEnd: (ok) => { this.taNextAt = performance.now() + (ok ? 6000 : 2000); },
            });
          } else this.taNextAt = now + 6000;
          this.bus.emit('alert', { src: 'TCAS', level: 'caution', text: 'TCAS TA: traffic, traffic', t: now });
          this.scoring.penalty('tcas-ta', 1, 'TCAS traffic advisory', now, 60000);
        }
        this.taActive = true;
      } else if (this.taActive && now > this.taUntil) {
        this.taActive = false;
      }
    }
  }

  /* ---- Dispatch (MFD ACTIVE route override + geofs.flightPlan fallback + string alt) ---- */
  const PLAN_ARRAY_KEYS = ['waypointArray', 'waypoints', 'route', 'points'];

  function readWaypoint(w) {
    if (!w) return null;
    let lat = null, lon = null, alt = null, name = '';
    if (Array.isArray(w)) {
      lat = w[0]; lon = w[1]; alt = parsePlanAlt(w[2]);
    } else if (typeof w === 'object') {
      lat = pickNum(w, ['lat', 'latitude']);
      lon = pickNum(w, ['lon', 'lng', 'long', 'longitude']);
      if (lat == null || lon == null) {
        const arr = w.lla || w.coords || w.location || w.position;
        if (Array.isArray(arr)) { lat = arr[0]; lon = arr[1]; alt = parsePlanAlt(arr[2]); }
      } else alt = parsePlanAlt(w.alt ?? w.altitude ?? w.elevation);
      const raw = w.ident || w.name || w.icao || w.id || w.label;
      if (typeof raw === 'string' || typeof raw === 'number') name = String(raw).slice(0, 12);
    } else return null;
    if (!isNum(lat) || !isNum(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon, alt, name };
  }

  class Dispatch {
    constructor(bus) { this.bus = bus; this.plan = null; this.sig = ''; this.source = null; this.externalWpts = null; }
    setExternalRoute(wpts) {
      if (!Array.isArray(wpts) || !wpts.length) this.externalWpts = null;
      else this.externalWpts = wpts.map(readWaypoint).filter(Boolean);
      this.poll();
    }
    _locate() {
      if (this.externalWpts && this.externalWpts.length) return { arr: this.externalWpts, key: 'mfd-active' };
      const fp = window.geofs && window.geofs.flightPlan;
      if (!fp || typeof fp !== 'object') return null;
      for (const k of PLAN_ARRAY_KEYS) if (Array.isArray(fp[k])) return { arr: fp[k], key: k };
      return null;
    }
    poll() {
      let found = null;
      try { found = this._locate(); } catch (_) { found = null; }
      const wpts = found ? found.arr.map(readWaypoint).filter(Boolean) : [];
      const sig = wpts.map((w) => `${w.lat.toFixed(4)},${w.lon.toFixed(4)},${w.name}`).join('|');
      if (sig === this.sig) return;
      this.sig = sig;
      if (!wpts.length) { this.plan = null; this.source = null; this.bus.emit('flightplan', null); return; }
      const legM = [];
      for (let i = 0; i < wpts.length - 1; i++) legM.push(haversineM(wpts[i].lat, wpts[i].lon, wpts[i + 1].lat, wpts[i + 1].lon));
      const tailM = new Array(wpts.length).fill(0);
      for (let i = wpts.length - 2; i >= 0; i--) tailM[i] = tailM[i + 1] + legM[i];
      this.source = found.key;
      this.plan = { wpts, legM, tailM, totalNm: tailM[0] / NM_M };
      this.bus.emit('flightplan', this.plan);
    }
    label(w) { return w.name || `${w.lat.toFixed(2)},${w.lon.toFixed(2)}`; }
    progress(s) {
      const p = this.plan;
      if (!p || !s) return null;
      const w = p.wpts;
      if (w.length === 1) return { remNm: haversineM(s.lat, s.lon, w[0].lat, w[0].lon) / NM_M, next: w[0] };
      let best = null;
      for (let i = 0; i < w.length - 1; i++) {
        const L = p.legM[i];
        const da = haversineM(w[i].lat, w[i].lon, s.lat, s.lon);
        const db = haversineM(s.lat, s.lon, w[i + 1].lat, w[i + 1].lon);
        const excess = da + db - L;
        if (!best || excess < best.excess) {
          const t = L > 1 ? clamp((da * da - db * db + L * L) / (2 * L * L), 0, 1) : 1;
          best = { i, t, excess };
        }
      }
      const remM = (1 - best.t) * p.legM[best.i] + p.tailM[best.i + 1];
      let nextIdx = best.i + 1;
      if (best.t > 0.999 && nextIdx < w.length - 1) nextIdx++;
      return { remNm: remM / NM_M, next: w[nextIdx] };
    }
    remainingNm(s) { const pr = this.progress(s); return pr ? pr.remNm : null; }
    eteMin(s) { const d = this.remainingNm(s); return d != null && s && s.gsKt > 120 ? (d / s.gsKt) * 60 : null; }
    destName() { return this.plan ? this.label(this.plan.wpts[this.plan.wpts.length - 1]) : null; }
  }

  /* ---- Cabin PA (chimes only, OFF by default) ---- */
  class CabinPA {
    constructor(d) { Object.assign(this, { audio: d.audio, settings: d.settings, bus: d.bus, dispatch: d.dispatch }); this.resetLeg(); }
    resetLeg() { this.fired = new Set(); this.prevAlt = null; this.seatbelt = true; this.cruiseSeen = false; }
    _announce(id, chime, short) {
      if (this.fired.has(id)) return;
      this.fired.add(id);
      if (!this.settings.get('cabinPa') || this.audio.isEffectivelyMuted()) return;
      if (chime) this.audio.chime(chime, { priority: 20, feat: 'cabinPa' });
      this.bus.emit('log', { text: 'Cabin: ' + (short || id) });
    }
    onPhase(ev) {
      const { from, to } = ev;
      if (to === PHASE.TAXI && from === PHASE.PARKED) { this.seatbelt = true; this._announce('taxi', 'pa', 'welcome aboard'); }
      else if (to === PHASE.TAKEOFF) this._announce('takeoff', 'pa', 'seats for takeoff');
      else if (to === PHASE.CRUISE && !this.cruiseSeen && from !== null) { this.cruiseSeen = true; this._announce('cruise', 'pa', 'cruise altitude'); }
      else if ((to === PHASE.DESCENT || to === PHASE.APPROACH) && from !== null && from !== PHASE.PARKED && from !== PHASE.TAXI) this._announce('descent', 'pa', 'descent');
      if (to === PHASE.APPROACH) this._announce('approach', 'pa', 'seats for landing');
    }
    arrival() { this._announce('arrival', 'pa', 'doors to arrival'); }
    tick(s) {
      if (s.onGround) { this.prevAlt = null; return; }
      const alt = s.altFt, prev = this.prevAlt;
      this.prevAlt = alt;
      if (prev == null) return;
      if (prev < 10000 && alt >= 10000) { this.seatbelt = false; this._announce('climb10k', 'seatbelt', 'seat belt off'); }
      else if (prev >= 10000 && alt < 10000) { this.seatbelt = true; this._announce('desc10k', 'seatbelt', 'seat belt on'); }
    }
  }

  /* ---- Landing debrief ---- */
  function rateLanding(fpm) {
    const a = Math.abs(fpm);
    if (a <= 150) return { grade: 'Smooth', flight: 0, comfort: 0 };
    if (a <= 300) return { grade: 'Good', flight: 0, comfort: 2 };
    if (a <= 500) return { grade: 'Firm', flight: 4, comfort: 8 };
    if (a <= 700) return { grade: 'Hard', flight: 12, comfort: 25 };
    if (a <= 900) return { grade: 'Very hard', flight: 22, comfort: 45 };
    return { grade: 'Severe', flight: 35, comfort: 70 };
  }

  class Debrief {
    constructor(d) { Object.assign(this, { bus: d.bus, scoring: d.scoring, dispatch: d.dispatch }); this.reset(); }
    reset() { this.pending = null; this.last = null; }
    onTouchdown(ev, s) {
      if (this.pending) { this.pending.bounce = true; this.pending.vs = Math.min(this.pending.vs, ev.vsFpm); return; }
      this.pending = { t: ev.t, vs: ev.vsFpm, gs: ev.gsKt, bounce: ev.bounce, peakNz: s.nzFast };
    }
    tick(s, now) {
      const p = this.pending;
      if (!p) return;
      p.peakNz = Math.max(p.peakNz, s.nzFast);
      if (now - p.t < 1500) return;
      this.pending = null;
      const r = rateLanding(p.vs);
      let flightPts = r.flight + (p.bounce ? 3 : 0);
      const peakG = Math.round(p.peakNz * 10) / 10;
      if (peakG > 2.0) flightPts += 5;
      this.scoring.penalty('landing', flightPts, `Landing ${Math.round(p.vs)} fpm (${r.grade})`, now, 0);
      this.scoring.comfortHit(r.comfort + (p.bounce ? 5 : 0), r.comfort > 0 ? 'Hard landing' : '');
      const distNm = this.dispatch.remainingNm(s);
      this.last = {
        vsFpm: Math.round(p.vs), peakG, grade: r.grade, bounce: p.bounce,
        gsKt: Math.round(p.gs), distToDestNm: distNm == null ? null : Math.round(distNm * 10) / 10,
      };
      this.bus.emit('landing', this.last);
    }
  }

  /* ---- Headless Realism Engine (no 2D UI, no Shift+B, controlled solely via MFD/OIS) ---- */
  const newLeg = () => ({ blockOffT: null, liftoffT: null, touchdownT: null, blockOnT: null, landed: false, complete: false, atDest: false, landing: null });

  const FEATURE_PREFIXES = {
    takeoffCallouts: ['c:80', 'c:v1', 'c:vr'],
    climbCallouts: ['c:posrate'],
    descentCallouts: ['c:negrate', 'g:pullup', 'g:sink', 'g:dontsink'],
    approachCallouts: ['c:min', 'c:appmin', 'c:alt', 'c:ret', 'stab'],
    gearWarnings: ['g:gear', 'g:gearup'],
    otherAlerts: ['g:terrain', 'g:flaps', 'g:toolow', 'g:bank', 'cfg'],
    tcasAudio: ['tcas:'],
    cabinPa: ['chime:pa', 'chime:seatbelt'],
  };

  class RealismEngine {
    constructor(host = {}) {
      this.host = host;
      this.bus = new Bus();
      this.settings = new Settings();
      this.vspeeds = new VSpeeds();
      this.aircraftProfile = new AircraftProfile();
      this.telemetry = new Telemetry();
      this.audio = new AudioManager(this.settings, this.bus);
      this.scoring = new Scoring(this.bus);
      this.phase = new PhaseMachine(this.bus);
      this.dispatch = new Dispatch(this.bus);
      const deps = {
        audio: this.audio, settings: this.settings, bus: this.bus, scoring: this.scoring,
        vspeeds: this.vspeeds, dispatch: this.dispatch,
        assumeRetractable: () => !!(this.profile && this.profile.assumeRetractable),
      };
      this.callouts = new Callouts(deps);
      this.gpws = new Gpws(deps);
      this.gearmon = new TakeoffGearMonitor(deps);
      this.config = new ConfigMonitor(deps);
      this.approach = new ApproachMonitor(deps);
      this.tcas = new Tcas(deps);
      this.pa = new CabinPA(deps);
      this.debrief = new Debrief(deps);

      this.profile = null; this.profileKey = null; this.snap = null;
      this.leg = newLeg(); this.health = {}; this.eventLog = [];
      this.lastAlert = null; this.lastPlanPoll = -1e9;
      this.timer = null; this.destroyed = false;

      this.bus.on('phase', (e) => this._onPhase(e));
      this.bus.on('liftoff', (e) => this._onLiftoff(e));
      this.bus.on('touchdown', (e) => this._onTouchdown(e));
      this.bus.on('goaround', (e) => this._onGoAround(e));
      this.bus.on('landing', (r) => { this.leg.landing = r; });
      this.bus.on('flightplan', (p) => this._onPlan(p));
      this.bus.on('log', (e) => this._pushLog(e.text));
      this.bus.on('alert', (a) => { this.lastAlert = a; this._pushLog(`${a.src}: ${a.text}`); });
      this.bus.on('spoken', (e) => this._pushLog(`"${e.text}"`));
      this.bus.on('penalty', (e) => this._pushLog(`-${e.pts} ${e.reason}`));
    }

    get enabled() { return !!(this.profile && this.profile.enabled); }

    _pushLog(text) {
      const t = new Date();
      const stamp = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
      this.eventLog.push(`${stamp} ${text}`);
      if (this.eventLog.length > 40) this.eventLog.shift();
    }

    _run(name, fn) {
      const h = this.health[name] || (this.health[name] = { errs: 0, offUntil: 0 });
      const t = performance.now();
      if (t < h.offUntil) return;
      try { fn(); h.errs = 0; } catch (e) {
        h.errs++; reportError(name, e);
        if (h.errs >= 5) { h.errs = 0; h.offUntil = t + 30000; this._pushLog(`${name} paused after errors`); }
      }
    }

    start() {
      if (this.timer || this.destroyed) return;
      this.timer = setInterval(() => this.tick(performance.now()), 50); // 20 Hz crisp alert loop
      log.info(`v${REALISM_VERSION} ready (audio master default: OFF)`);
    }

    destroy() {
      this.destroyed = true;
      clearInterval(this.timer); this.timer = null;
      this.settings.flush();
      this.audio.destroy();
    }

    tick(now) {
      if (this.destroyed) return;
      this.audio.setTime(now);
      this.audio.syncExternalMute();
      const g = window.geofs;
      if (g && (g.pause === true || g.pause === 1)) return;

      this._run('plan', () => { if (now - this.lastPlanPoll >= 2000) { this.lastPlanPoll = now; this.dispatch.poll(); } });
      let s = null;
      this._run('telemetry', () => { s = this.telemetry.read(now); });
      if (!s) return;
      this.snap = s;

      const prevProfile = this.profile;
      this.profile = this.aircraftProfile.evaluate(s.aircraftKey, s.aircraftName);
      if (s.aircraftChanged || s.teleported) {
        this._resetModules(s.aircraftChanged ? 'aircraft' : 'teleport');
        if (this.host.onReset) this.host.onReset(s.aircraftChanged ? 'aircraft' : 'teleport', s);
      } else if (prevProfile && prevProfile.enabled !== this.profile.enabled) {
        this._resetModules('profile');
      }
      this.profileKey = s.aircraftKey;

      this._run('phase', () => this.phase.update(s, now));
      const wantMonitor = this.enabled && !!this.settings.get('monitorVisuals');
      const wantTcas = this.enabled && (!!this.settings.get('tcasDisplay') || (!this.audio.isEffectivelyMuted() && !!this.settings.get('tcasAudio')));
      const wantAudio = this.enabled && !this.audio.isEffectivelyMuted();
      const phase = this.phase.phase;

      if (wantAudio) this._run('callouts', () => this.callouts.tick(s, phase, now));
      if (wantMonitor || wantAudio) {
        this._run('gpws', () => this.gpws.tick(s, phase, now));
        this._run('gearmon', () => this.gearmon.tick(s, phase, now));
        this._run('config', () => this.config.tick(s, phase, now));
        this._run('approach', () => this.approach.tick(s, phase, now));
      }
      if (wantTcas) this._run('tcas', () => this.tcas.tick(s, now));
      else if (this.tcas.contacts.length || this.tcas.ra) this.tcas._clear();

      if (wantMonitor) {
        this._run('scoring', () => this.scoring.observe(s, phase, s.dt, now));
        this._run('debrief', () => this.debrief.tick(s, now));
      }
      if (wantAudio && this.settings.get('cabinPa')) this._run('pa', () => this.pa.tick(s));
      if (wantAudio) this.audio.pump();
    }

    _resetModules(reason) {
      this.phase.reset(); this.callouts.reset(); this.gpws.reset(); this.gearmon.reset();
      this.config.reset(); this.approach.reset(); this.tcas.reset(); this.debrief.reset();
      this.audio.cancelAll(); this.lastAlert = null;
      if (reason === 'aircraft' || reason === 'profile') {
        this.scoring.reset(); this.leg = newLeg(); this.pa.resetLeg();
      }
      this._pushLog(`Reset (${reason})`);
    }

    _onPlan(p) {
      if (!p) this._pushLog('Flight plan cleared');
      else this._pushLog(`Plan: ${this.dispatch.label(p.wpts[0])} -> ${this.dispatch.label(p.wpts[p.wpts.length - 1])}`);
    }
    _onPhase(ev) {
      if (!this.enabled) return;
      if (ev.from === PHASE.PARKED && ev.to === PHASE.TAXI && this.leg.complete) {
        this.scoring.reset(); this.leg = newLeg(); this.pa.resetLeg(); this.debrief.reset();
      }
      if (ev.from === PHASE.PARKED && ev.to === PHASE.TAXI && !this.leg.blockOffT) this.leg.blockOffT = Date.now();
      if (ev.to === PHASE.TAKEOFF) this.callouts.onTakeoffStart();
      if (this.settings.get('cabinPa')) this.pa.onPhase(ev);
      if (ev.to === PHASE.PARKED && this.leg.landed && !this.leg.complete) {
        const d = this.snap && this.dispatch.plan ? this.dispatch.remainingNm(this.snap) : null;
        this.leg.complete = true; this.leg.blockOnT = Date.now(); this.leg.atDest = !!(d != null && d < 10);
        if (this.settings.get('cabinPa')) this.pa.arrival();
        this._saveHistory();
      }
      this._pushLog(`Phase: ${ev.to}`);
    }
    _onLiftoff(ev) {
      if (!this.enabled) return;
      this.leg.liftoffT = Date.now();
      if (this.snap) this.vspeeds.learn(this.snap.aircraftKey, ev.iasKt);
      this.callouts.reset(); this.callouts.armPostLiftoff(ev.t);
      this.gpws.onLiftoff(ev.t); this.gearmon.onLiftoff(ev.t); this.approach.reset();
    }
    _onTouchdown(ev) {
      if (!this.enabled) return;
      this.leg.landed = true; this.leg.touchdownT = Date.now();
      this.gearmon.disarm();
      if (this.snap && this.settings.get('monitorVisuals')) this.debrief.onTouchdown(ev, this.snap);
    }
    _onGoAround(ev) {
      if (!this.enabled) return;
      this.callouts.reset(); this.callouts.armPostLiftoff(ev.t);
      this.gearmon.disarm(); this.approach.reset();
      this.scoring.penalty('goaround', 1, 'Go-around', performance.now(), 30000);
      this._pushLog('Go-around');
    }

    /* ---- Public OIS / MFD / Console API ---- */
    setRoute(wpts) { this.dispatch.setExternalRoute(wpts); }

    setSetting(key, val) {
      const ok = this.settings.set(key, val);
      if (!ok) return false;
      if (key === 'realismAudioMaster') {
        if (val) {
          // Re-arm gently so turning ON mid-flight doesn't replay stale takeoff/approach events
          this.callouts.reset(); this.approach.reset();
          this.audio.syncExternalMute();
          this.audio.unlock();
        } else {
          this.audio.cancelAll();
        }
      } else if (key in FEATURE_PREFIXES && !val) {
        for (const p of FEATURE_PREFIXES[key]) this.audio.purge(p);
      } else if (key === 'tcasDisplay' && !val && !this.settings.get('tcasAudio')) {
        this.tcas._clear();
      } else if (key === 'volume' && this.audio.ctx && this.audio.master) {
        try { this.audio.master.gain.setTargetAtTime(this.audio.effectiveVolume(), this.audio.ctx.currentTime, 0.02); } catch (_) { /* ignore */ }
      }
      return true;
    }

    setVSpeeds(v1, vr) {
      if (!this.snap) return false;
      this.vspeeds.set(this.snap.aircraftKey, v1, vr, false);
      return true;
    }
    getVSpeeds() { return this.snap ? this.vspeeds.get(this.snap.aircraftKey) : null; }
    setDecisionHeight(ft) { return this.setSetting('decisionHeight', Number(ft)); }
    setAircraftOverride(val) {
      if (!this.snap) return false;
      this.aircraftProfile.setOverride(this.snap.aircraftKey, val == null ? null : !!val);
      this.profile = this.aircraftProfile.evaluate(this.snap.aircraftKey, this.snap.aircraftName);
      this._resetModules('profile');
      return true;
    }
    testAudio() {
      if (!this.settings.get('realismAudioMaster')) { this._pushLog('Enable Realism Audio first'); return false; }
      this.audio.syncExternalMute();
      if (this.audio.extMuted) { this._pushLog('GeoFS sound is muted (press S)'); return false; }
      this.audio.unlock();
      return this.audio.say('Terrain, terrain', { voice: 'gpws', priority: 95, key: 'test', ttl: 3000, pre: 'caution' });
    }

    getWarnings(now = performance.now()) {
      if (!this.enabled) return [];
      const w = [];
      const ra = this.tcas.ra;
      if (ra) w.push({ level: 'warning', pri: 145, text: `TCAS RA: ${ra.sense}${ra.complied ? ' (COMPLYING)' : ' (COMPLY)'}` });
      const tl = this.gpws.terrain.level;
      if (tl >= 3) w.push({ level: 'warning', pri: 140, text: 'PULL UP' });
      else if (tl === 2) w.push({ level: 'warning', pri: 130, text: 'TERRAIN, PULL UP' });
      else if (tl === 1) w.push({ level: 'caution', pri: 95, text: 'TERRAIN' });
      if (this.gearmon.active) w.push({ level: 'warning', pri: 100, text: 'GEAR UP' });
      for (const r of this.config.reasons) w.push({ level: 'caution', pri: 60, text: 'CONFIG: ' + r.toUpperCase() });
      const a = this.lastAlert;
      // Skip the transient copy of an alert that an active entry above already represents.
      const covered = a && (
        a.src === 'GEAR' ||
        (a.src === 'GPWS' && tl > 0 && /^(pull up: terrain|terrain,)/i.test(a.text)) ||
        (a.src === 'CONFIG' && this.config.reasons.length > 0) ||
        (a.src === 'TCAS' && !!ra && /\bRA\b/.test(a.text))
      );
      if (a && !covered && now - a.t < 4500) {
        w.push({ level: a.level, pri: a.level === 'warning' ? 115 : a.level === 'caution' ? 70 : 10, text: `${a.src}: ${a.text}`.toUpperCase() });
      }
      w.sort((x, y) => y.pri - x.pri);
      const seen = new Set();
      return w.filter((x) => !seen.has(x.text) && seen.add(x.text));
    }

    getSnapshot() {
      const s = this.snap;
      const now = performance.now();
      const pl = this.dispatch.plan;
      const progress = pl && s ? this.dispatch.progress(s) : null;
      const gearLabel = !s || !s.caps.gear ? 'N/A'
        : !s.caps.gearLearned ? 'UNKNOWN'
        : s.gearDown === true ? 'DOWN'
        : s.gearDown === false ? 'UP' : 'TRANSIT';
      const missingCaps = s && s.caps
        ? Object.entries(s.caps).filter(([k, v]) => v === false && k !== 'gearLearned').map(([k]) => k)
        : [];
      return {
        ready: !!s,
        enabled: this.enabled,
        aircraft: s ? s.aircraftName : '',
        profile: this.profile || { enabled: false, auto: false, reason: 'waiting', overridden: false },
        phase: this.phase.phase || '--',
        settings: Object.assign({}, this.settings.data),
        vspeeds: s ? this.vspeeds.get(s.aircraftKey) : { v1: 0, vr: 0, auto: false },
        audio: Object.assign({ geoFsMuted: this.audio.extMuted, geoFsVol: this.audio.extVol }, this.audio.status()),
        warnings: this.getWarnings(now),
        terrain: { level: this.gpws.terrain.level, mode: this.gpws.terrain.mode(), status: this.gpws.terrain.probe.status },
        config: { gearLabel, flapsText: s ? s.flapsText : null, parkingBrake: s ? s.parkingBrake : null, autopilot: s ? s.autopilot : null, warn: this.config.reasons.length > 0 },
        tcas: { visible: this.enabled && !!this.settings.get('tcasDisplay'), contacts: this.tcas.contacts, ra: this.tcas.ra },
        monitor: {
          visible: this.enabled && !!this.settings.get('monitorVisuals'),
          score: Math.round(this.scoring.flight),
          comfort: Math.round(this.scoring.comfort),
          comfortLabel: this.scoring.comfortLabel(),
          comfortReason: this.scoring.comfortReason,
          landing: this.debrief.last,
        },
        plan: pl ? {
          source: this.dispatch.source,
          dest: this.dispatch.destName(),
          remNm: progress ? Math.round(progress.remNm) : null,
          ete: fmtDuration(this.dispatch.eteMin(s)),
        } : null,
        capsMissing: missingCaps,
        log: this.eventLog.slice(-8),
      };
    }

    pirepText() {
      const l = this.leg, s = this.snap, pl = this.dispatch.plan;
      const mins = (a, b) => (a && b ? (b - a) / 60000 : null);
      const lines = ['GeoFS Integrated MFD Realism - PIREP'];
      if (pl) lines.push(`Route: ${this.dispatch.label(pl.wpts[0])} -> ${this.dispatch.label(pl.wpts[pl.wpts.length - 1])} (${Math.round(pl.totalNm)} nm)`);
      if (s) lines.push(`Aircraft: ${s.aircraftName}`);
      lines.push(`Block: ${fmtDuration(mins(l.blockOffT, l.blockOnT || Date.now()))}  Air: ${fmtDuration(mins(l.liftoffT, l.touchdownT))}`);
      if (this.debrief.last) {
        const L = this.debrief.last;
        lines.push(`Landing: ${L.vsFpm} fpm, ${L.peakG.toFixed(1)} G, ${L.grade}${L.bounce ? ', bounced' : ''}`);
      }
      lines.push(`Score: ${Math.round(this.scoring.flight)}/100  Comfort: ${Math.round(this.scoring.comfort)}% (${this.scoring.comfortLabel()})`);
      for (const it of this.scoring.items.slice(-12)) lines.push(` - ${it.reason} (-${it.pts})`);
      return lines.join('\n');
    }

    copyPirep() {
      const text = this.pirepText();
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(() => this._pushLog('PIREP copied'), () => log.info(text));
          return;
        }
      } catch (_) { /* ignore */ }
      log.info(text); this._pushLog('PIREP printed to console');
    }

    _saveHistory() {
      let h = Store.get(HISTORY_KEY, null);
      if (h == null) h = Store.get(LEGACY_HISTORY_KEY, []);
      const list = Array.isArray(h) ? h : [];
      list.push({ at: Date.now(), pirep: this.pirepText() });
      Store.set(HISTORY_KEY, list.slice(-20));
    }

    audioReport() {
      const r = this.audio.report();
      console.log(TAG, 'base:', r.base, '| last error:', r.lastError || 'none');
      if (console.table) console.table(r.rows.map((x) => ({ file: x.file, state: x.state })));
      if (r.dropped.length) console.log(TAG, 'dropped:', r.dropped);
      return r;
    }

    probeTerrain() {
      const g = window.geofs, t = this.gpws.terrain;
      const info = {
        status: t.probe.status, mode: t.mode(), source: t.probe.modes[t.probe.modeIdx],
        hasApiGetGroundAltitude: !!(g && g.api && typeof g.api.getGroundAltitude === 'function'),
        hasGetGroundAltitude: !!(g && typeof g.getGroundAltitude === 'function'),
        hasCesiumGlobe: !!(g && g.api && g.api.viewer && g.api.viewer.scene && g.api.viewer.scene.globe && typeof g.api.viewer.scene.globe.getHeight === 'function'),
        level: t.level, forward: t.fwd, trend: t.trend,
      };
      console.log(TAG, 'terrain probe', info);
      return info;
    }
  }

  return (host) => {
    const engine = new RealismEngine(host);
    engine.start();
    return engine;
  };
})(typeof unsafeWindow !== 'undefined' ? unsafeWindow : window);
// ==========================================
// REALISM ADD-ON END
// ==========================================

(function () {
  'use strict';

  const PAGE = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // Realism engine handle (session-scoped; created in initSession, destroyed in disposeSession).
  // Every use is `realism?.` guarded, so deleting the REALISM ADD-ON block leaves OIS/MFD fully working.
  let realism = null;
  let realismRouteSig = '';
  let vsLast = null;       // last V1/VR pair known to be identical on the PERF page and in the engine
  let vsPending = false;   // a user edit is waiting for engine telemetry before it can be pushed

  /* ==========================================================================
   * 1. CONFIG
   * ======================================================================== */

  // Display 1 (OIS) - locked, do not change.
  const UV_X = 1390; const UV_Y = 1148; const UV_W = 636; const UV_H = 396;
  const OIS_UV = Object.freeze({ x: UV_X, y: UV_Y, w: UV_W, h: UV_H });

  // Display 2 (A350 Lower MFD) - standalone Cesium.Primitive ONLY (never writes to mainboard atlas).
  const MFD_CANVAS_W = 1024;
  const MFD_CANVAS_H = 640; // aspect 1.60 — matches verified crisp fit
  const MFD_CENTER = Object.freeze([30.873407, 1.043803, 0.000328]);
  const MFD_NORMAL = Object.freeze([-0.711079, 0.703103, -0.003581]); // faces pilot
  const MFD_DEFAULT_OFFSET_M = 0.002; // 2 mm along MFD_NORMAL toward pilot
  const MFD_CORNERS = Object.freeze({
    tl: [30.948603, 1.118430, -0.167297],
    tr: [30.948116, 1.121356,  0.169254],
    bl: [30.798374, 0.968201, -0.167297],
    br: [30.798374, 0.968201,  0.167303]
  });
  const MFD_QUAD_POSITIONS = Object.freeze([
    MFD_CORNERS.tr, MFD_CORNERS.tl, MFD_CORNERS.br,
    MFD_CORNERS.bl, MFD_CORNERS.br, MFD_CORNERS.tl
  ]);
  const MFD_QUAD_STS = Object.freeze([
    [1, 1], [0, 1], [1, 0],
    [0, 0], [1, 0], [0, 1]
  ]);
  const MFD_STORAGE_KEY = 'geofs_a350_mfd_v95_state';
  const MFD_STORAGE_KEY_LEGACY = 'geofs_a350_mfd_v9_state'; // one-time read fallback so saved state survives the rename
  const MFD_RENDER_INTERVAL_MS = 100; // ~10 Hz telemetry redraw

  const TEX_SIZE = 2048;
  const RENDER_INTERVAL_MS = 250;
  const WATCH_INTERVAL_MS = 1500;
  const MAX_CONSECUTIVE_RENDER_ERRORS = 5;

  // Display 1 corners in cockpit space [x, y, z] (tl = origin, tr = +U axis, bl = +V axis).
  const OIS_CORNERS = Object.freeze({
    tl: [-0.955, 30.882, 1.380],
    tr: [-0.635, 30.760, 1.377],
    bl: [-0.945, 30.860, 1.196]
  });

  const RUNWAY_SEARCH = Object.freeze({ lat: 0.25, lon: 0.35 });
  const RUNWAY_CACHE_TTL_MS = 5000;
  const RUNWAY_CACHE_EMPTY_TTL_MS = 1000;
  const RUNWAY_CACHE_MOVE_M = 400;

  // (MFD color palette & page config defined in Section 6.)

  const C = Object.freeze({
    bg: '#06080c', panel: '#0d1117', row: '#0f1722', head: '#0d1117', btn: '#181e28',
    line: '#1e2530', line2: '#1e293b', activeBg: '#1a2b42', cyan: '#33c4ff',
    green: '#26d962', amber: '#f59e0b', white: '#e2e8f0', grey: '#8896ab', magenta: '#e879f9'
  });

  /* ==========================================================================
   * 2. STATE (UI state survives re-initialisation; runtime handles do not)
   * ======================================================================== */

  const STATE = {
    session: null,
    initializing: false,
    generation: 0,
    activeTab: 'CHKL', // 'CHKL' | 'PERF' | 'INFO'
    northUp: true,
    darkMode: false,
    rangeNM: 1.0,
    ranges: [0.25, 0.5, 1.0, 2.0, 5.0],
    hoverPos: null,
    mfdHoverPos: null,
    checklist: [
      { id: 'bat',   label: 'BAT 1 & 2',       status: 'AUTO',   checked: false },
      { id: 'apu',   label: 'APU MASTER/STRT', status: 'ON',     checked: false },
      { id: 'adiru', label: 'ADIRU 1/2/3',     status: 'NAV',    checked: false },
      { id: 'baro',  label: 'BARO REF',        status: '1013',   checked: false },
      { id: 'doors', label: 'CABIN DOORS',     status: 'CLOSED', checked: false },
      { id: 'beac',  label: 'BEACON LT',       status: 'ON',     checked: false },
      { id: 'thr',   label: 'THRUST LEVERS',   status: 'IDLE',   checked: false },
      { id: 'pkbrk', label: 'PARK BRAKE',      status: 'SET',    checked: false },
      { id: 'flaps', label: 'FLAPS / SLATS',   status: 'CONF 1', checked: false },
      { id: 'splr',  label: 'GND SPOILERS',    status: 'ARMED',  checked: false },
      { id: 'to',    label: 'T.O CONFIG',      status: 'TEST',   checked: false }
    ]
  };

  /* ==========================================================================
   * 3. GEO + FLIGHT UTILITIES
   * ======================================================================== */

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function toLocalMeters(lat, lon, refLat, refLon) {
    const dLat = (lat - refLat) * 111320;
    const dLon = (lon - refLon) * 111320 * Math.cos((refLat * Math.PI) / 180);
    return { x: dLon, y: dLat };
  }

  function endpointFromHeading(lat, lon, hdgDeg, distMeters) {
    const rad = (hdgDeg * Math.PI) / 180;
    const dLat = (Math.cos(rad) * distMeters) / 111320;
    const dLon = (Math.sin(rad) * distMeters) / (111320 * Math.cos((lat * Math.PI) / 180));
    return [lat + dLat, lon + dLon];
  }

  function distanceNM(lat1, lon1, lat2, lon2) {
    const p = toLocalMeters(lat2, lon2, lat1, lon1);
    return Math.hypot(p.x, p.y) / 1852;
  }

  function trackDeg(lat1, lon1, lat2, lon2) {
    const p = toLocalMeters(lat2, lon2, lat1, lon1);
    return (((Math.atan2(p.x, p.y) * 180) / Math.PI) % 360 + 360) % 360;
  }

  function readFlight(ac) {
    const lla = ac.llaLocation || [43.0613, 74.4776, 637];
    return {
      lat: lla[0],
      lon: lla[1],
      altFt: Math.round((lla[2] || 0) * 3.28084),
      hdg: (((ac.htr?.[0] || 0) % 360) + 360) % 360,
      gsKt: Math.round(ac.animationValue?.ktas || 0),
      vsFpm: Math.round(Number(PAGE.geofs?.animation?.values?.verticalSpeed ?? PAGE.geofs?.animation?.values?.climbrate) || 0),
      flaps: ac.animationValue?.flapsPosition || 0
    };
  }

  function computePerf(flaps) {
    const conf = flaps > 0.5 ? 'CONF 2' : flaps > 0.1 ? 'CONF 1+F' : 'CONF 1';
    const v1 = flaps > 0.5 ? 136 : 142;
    return { conf, v1, vr: v1 + 5, v2: v1 + 11 };
  }

  function readFlightPlan() {
    const arr = PAGE.geofs?.flightPlan?.waypointArray;
    if (!Array.isArray(arr)) return [];
    return arr
      .map((w, i) => ({
        ident: String(w?.ident ?? w?.name ?? w?.id ?? `WPT${String(i + 1).padStart(2, '0')}`).slice(0, 8),
        lat: Number(w?.lat),
        lon: Number(w?.lon),
        alt: Number(w?.alt),
        spd: Number(w?.spd)
      }))
      .filter((w) => Number.isFinite(w.lat) && Number.isFinite(w.lon));
  }

  /* ==========================================================================
   * 4. RUNWAY SERVICE (cached; rw.t is the runway CENTER, rw.l its length in m)
   * ======================================================================== */

  function reciprocalRunwayName(name) {
    const num = parseInt(name, 10);
    if (Number.isNaN(num)) return '';
    const recip = String(((num + 17) % 36) + 1).padStart(2, '0');
    const suffix = name.replace(/[0-9]/g, '');
    const swapped = suffix === 'L' ? 'R' : suffix === 'R' ? 'L' : suffix;
    return recip + swapped;
  }

  function parseRunway(key, rw) {
    if (!rw || typeof rw !== 'object') return null;

    const hdg = Number(rw.h ?? rw.heading ?? 0);
    const len = Number(rw.l ?? rw.length ?? 3000);
    const width = Number(rw.w ?? rw.width ?? 45);
    const name1 = String(rw.n ?? rw.name1 ?? rw.name ?? '');
    let name2 = String(rw.name2 ?? '');
    let t1 = null;
    let t2 = null;
    let center = null;

    if (Array.isArray(rw.t) && rw.t.length >= 2) {
      center = [rw.t[0], rw.t[1]];
      const half = len * 0.5;
      t1 = endpointFromHeading(center[0], center[1], hdg + 180, half);
      t2 = endpointFromHeading(center[0], center[1], hdg, half);
      if (!name2 && name1) name2 = reciprocalRunwayName(name1);
    } else if (Array.isArray(rw.threshold1) && Array.isArray(rw.threshold2)) {
      t1 = rw.threshold1;
      t2 = rw.threshold2;
      center = [(t1[0] + t2[0]) / 2, (t1[1] + t2[1]) / 2];
    } else if (Array.isArray(rw.threshold) && rw.threshold.length >= 2) {
      t1 = rw.threshold;
      t2 = endpointFromHeading(t1[0], t1[1], hdg, len);
      center = [(t1[0] + t2[0]) / 2, (t1[1] + t2[1]) / 2];
    }

    if (!t1 || !t2 || !center) return null;
    if (![...t1, ...t2].slice(0, 4).every(Number.isFinite)) return null;

    return {
      icao: String(rw.icao || rw.airport || String(key).split('_')[0] || 'ARPT').toUpperCase(),
      name1, name2, t1, t2, center,
      width: Number.isFinite(width) ? width : 45,
      length: Number.isFinite(len) ? len : 3000
    };
  }

  const runwayCache = { lat: NaN, lon: NaN, at: 0, list: [] };
  const osmCache = {
    dataLat: NaN, dataLon: NaN,
    fetchingLat: NaN, fetchingLon: NaN,
    at: 0, fetching: false, reqId: 0,
    icao: '', airportName: '', runways: [], taxiways: []
  };
  const osmRegionCache = []; // LRU cache of recently fetched airports for instant re-entry
  const OSM_REFRESH_MOVE_M = 4500;
  const OSM_STALE_CLEAR_M = 12000;
  const OSM_RETRY_MS = 25000;
  const OVERPASS_ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ];
  const endpointCooldowns = new Map();
  let endpointCursor = 0;

  // Global OurAirports CDN index (1x1 deg spatial buckets) for instant worldwide runway & ICAO/name lookup.
  const OA_URLS = Object.freeze({
    airports: [
      'https://cdn.jsdelivr.net/gh/davidmegginson/ourairports-data@main/airports.csv',
      'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv'
    ],
    runways: [
      'https://cdn.jsdelivr.net/gh/davidmegginson/ourairports-data@main/runways.csv',
      'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/runways.csv'
    ]
  });
  const oaState = {
    status: 'idle', // 'idle' | 'loading' | 'ready' | 'failed'
    startedAt: 0,
    buckets: new Map(), // "latFloor_lonFloor" -> Array<airportObj>
    lastQueryKey: '',
    lastResult: null
  };

  function distToSegmentMeters(p1, p2) {
    const vx = p2.x - p1.x;
    const vy = p2.y - p1.y;
    const len2 = vx * vx + vy * vy;
    if (len2 < 1) return Math.hypot(p1.x, p1.y);
    const t = clamp((-p1.x * vx - p1.y * vy) / len2, 0, 1);
    return Math.hypot(p1.x + t * vx, p1.y + t * vy);
  }

  // resolveAirport() runs on every OIS/MFD redraw; the DOM scan below is only worth doing every few seconds.
  let atcHintCache = { at: -1e9, val: { airportName: '', rwy: '' } };
  function readGeoFsAtcHint() {
    const now = performance.now();
    if (now - atcHintCache.at < 4000) return atcHintCache.val;
    atcHintCache = { at: now, val: readGeoFsAtcHintUncached() };
    return atcHintCache.val;
  }

  function readGeoFsAtcHintUncached() {
    try {
      const selectors = ['.geofs-atc-message', '.geofs-ui-atc', '#geofs-atc', '.geofs-hud-atc', '[class*="atc"]', '[id*="atc"]'];
      let txt = '';
      for (const sel of selectors) {
        const els = document.querySelectorAll(sel);
        for (const el of els) {
          const t = el?.textContent?.trim() || '';
          if (t.length > 10 && t.length < 260 && /\b(?:Tower|Ground|Approach|Center|runway)\b/i.test(t)) {
            txt = t;
            break;
          }
        }
        if (txt) break;
      }
      if (!txt && document.body) {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const t = node.nodeValue?.trim() || '';
          if (t.length > 12 && t.length < 240 && /\b(?:Tower|Ground|Approach|Center)\b/i.test(t)) {
            txt = t;
            break;
          }
        }
      }
      if (!txt) return { airportName: '', rwy: '' };
      const towerMatch = txt.match(/([A-Za-z0-9\u00C0-\u024F\-\.\'\s]{3,44}?)\s+(?:Tower|Ground|Approach|Center)/i);
      const rwyMatch = txt.match(/\brunway\s+([0-9]{1,2}[LCR]?)\b/i);
      let airportName = towerMatch ? towerMatch[1].replace(/^.*,\s*/, '').trim() : '';
      if (airportName.length > 34) airportName = airportName.slice(0, 34).trim();
      return { airportName, rwy: rwyMatch ? rwyMatch[1].toUpperCase() : '' };
    } catch {
      return { airportName: '', rwy: '' };
    }
  }

  function gmRequest(opts, abortList) {
    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise((resolve) => {
        try {
          const handle = GM_xmlhttpRequest({
            method: opts.method || 'GET',
            url: opts.url,
            data: opts.data,
            headers: opts.headers || {},
            timeout: opts.timeout || 9000,
            onload: (resp) => resolve({ ok: resp.status >= 200 && resp.status < 300, status: resp.status, text: resp.responseText || '' }),
            onerror: (err) => resolve({ ok: false, status: 0, text: '', error: err?.error || 'network' }),
            ontimeout: () => resolve({ ok: false, status: 408, text: '', error: 'timeout' })
          });
          if (abortList && handle?.abort) abortList.push(() => { try { handle.abort(); } catch { /* ignore */ } });
        } catch (err) {
          resolve({ ok: false, status: 0, text: '', error: String(err) });
        }
      });
    }
    const ac = new AbortController();
    if (abortList) abortList.push(() => ac.abort());
    return fetch(opts.url, {
      method: opts.method || 'GET',
      body: opts.method === 'POST' ? opts.data : undefined,
      headers: opts.headers,
      signal: ac.signal
    })
      .then(async (r) => ({ ok: r.ok, status: r.status, text: await r.text() }))
      .catch((err) => ({ ok: false, status: 0, text: '', error: String(err) }));
  }

  async function fetchCdnText(urls) {
    for (const url of urls) {
      // Try browser fetch first so jsDelivr leverages native HTTP cache without GM overhead.
      try {
        const ac = new AbortController();
        const tid = setTimeout(() => ac.abort(), 15000);
        const resp = await fetch(url, { signal: ac.signal });
        clearTimeout(tid);
        if (resp.ok) {
          const txt = await resp.text();
          if (txt && txt.length > 1000) return txt;
        }
      } catch { /* fall back to GM_xmlhttpRequest */ }

      const gmRes = await gmRequest({ method: 'GET', url, timeout: 18000 });
      if (gmRes.ok && gmRes.text && gmRes.text.length > 1000) return gmRes.text;
    }
    return '';
  }

  function parseCsvLine(line) {
    if (line.indexOf('"') < 0) return line.split(',');
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  async function forEachCsvRow(text, onRow) {
    let start = 0;
    const len = text.length;
    let first = true;
    let rowCount = 0;
    let sliceStart = performance.now();
    while (start < len) {
      let end = text.indexOf('\n', start);
      if (end < 0) end = len;
      const lineEnd = end > start && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
      if (lineEnd > start) {
        const cols = parseCsvLine(text.slice(start, lineEnd));
        onRow(cols, first);
        first = false;
      }
      start = end + 1;
      // Yield to the event loop every ~10 ms so parsing ~80k airports never freezes the sim.
      if ((++rowCount & 255) === 0 && performance.now() - sliceStart > 10) {
        await new Promise((r) => setTimeout(r, 0));
        sliceStart = performance.now();
      }
    }
  }

  async function buildOurAirportsIndex(airportsCsv, runwaysCsv) {
    const byId = new Map();
    const byIdent = new Map();
    const buckets = new Map();
    let aCols = null;

    const typeScore = {
      large_airport: 4,
      medium_airport: 3,
      small_airport: 2,
      seaplane_base: 1,
      heliport: 0
    };

    await forEachCsvRow(airportsCsv, (cols, isHeader) => {
      if (isHeader) {
        aCols = {
          id: cols.indexOf('id'),
          ident: cols.indexOf('ident'),
          type: cols.indexOf('type'),
          name: cols.indexOf('name'),
          lat: cols.indexOf('latitude_deg'),
          lon: cols.indexOf('longitude_deg'),
          gps: cols.indexOf('gps_code'),
          icao: cols.indexOf('icao_code'),
          iata: cols.indexOf('iata_code')
        };
        return;
      }
      if (!aCols || aCols.id < 0) return;
      const type = cols[aCols.type] || '';
      if (type === 'closed') return;
      const lat = parseFloat(cols[aCols.lat]);
      const lon = parseFloat(cols[aCols.lon]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

      const id = cols[aCols.id];
      const ident = (cols[aCols.ident] || '').trim().toUpperCase();
      const icaoRaw = (aCols.icao >= 0 ? cols[aCols.icao] : '') || (aCols.gps >= 0 ? cols[aCols.gps] : '') || ident || (aCols.iata >= 0 ? cols[aCols.iata] : '');
      const icao = String(icaoRaw).trim().toUpperCase().slice(0, 5);
      const name = String(cols[aCols.name] || '').trim();
      const apt = {
        id, ident, icao, name, lat, lon,
        rank: typeScore[type] ?? 1,
        runways: []
      };
      byId.set(id, apt);
      if (ident) byIdent.set(ident, apt);

      const bKey = `${Math.floor(lat)}_${Math.floor(lon)}`;
      let bucket = buckets.get(bKey);
      if (!bucket) { bucket = []; buckets.set(bKey, bucket); }
      bucket.push(apt);
    });

    let rCols = null;
    let rwyCount = 0;
    await forEachCsvRow(runwaysCsv, (cols, isHeader) => {
      if (isHeader) {
        rCols = {
          aptRef: cols.indexOf('airport_ref'),
          aptIdent: cols.indexOf('airport_ident'),
          lenFt: cols.indexOf('length_ft'),
          widFt: cols.indexOf('width_ft'),
          closed: cols.indexOf('closed'),
          leIdent: cols.indexOf('le_ident'),
          leLat: cols.indexOf('le_latitude_deg'),
          leLon: cols.indexOf('le_longitude_deg'),
          leHdg: cols.indexOf('le_heading_degT'),
          heIdent: cols.indexOf('he_ident'),
          heLat: cols.indexOf('he_latitude_deg'),
          heLon: cols.indexOf('he_longitude_deg')
        };
        return;
      }
      if (!rCols || cols[rCols.closed] === '1') return;
      const apt = byId.get(cols[rCols.aptRef]) || byIdent.get((cols[rCols.aptIdent] || '').trim().toUpperCase());
      if (!apt) return;

      const lenFt = parseFloat(cols[rCols.lenFt]);
      const widFt = parseFloat(cols[rCols.widFt]);
      const lenM = Number.isFinite(lenFt) && lenFt > 100 ? lenFt * 0.3048 : 2200;
      const widM = Number.isFinite(widFt) && widFt > 10 ? widFt * 0.3048 : 45;

      const leLat = parseFloat(cols[rCols.leLat]);
      const leLon = parseFloat(cols[rCols.leLon]);
      const heLat = parseFloat(cols[rCols.heLat]);
      const heLon = parseFloat(cols[rCols.heLon]);
      const leHdg = parseFloat(cols[rCols.leHdg]);

      let t1 = null;
      let t2 = null;
      if (Number.isFinite(leLat) && Number.isFinite(leLon) && Number.isFinite(heLat) && Number.isFinite(heLon)) {
        t1 = [leLat, leLon];
        t2 = [heLat, heLon];
      } else if (Number.isFinite(leLat) && Number.isFinite(leLon) && Number.isFinite(leHdg)) {
        t1 = [leLat, leLon];
        t2 = endpointFromHeading(leLat, leLon, leHdg, lenM);
      } else if (Number.isFinite(heLat) && Number.isFinite(heLon) && Number.isFinite(leHdg)) {
        t2 = [heLat, heLon];
        t1 = endpointFromHeading(heLat, heLon, leHdg + 180, lenM);
      } else if (Number.isFinite(leHdg)) {
        t1 = endpointFromHeading(apt.lat, apt.lon, leHdg + 180, lenM * 0.5);
        t2 = endpointFromHeading(apt.lat, apt.lon, leHdg, lenM * 0.5);
      }
      if (!t1 || !t2) return;

      const seg = toLocalMeters(t2[0], t2[1], t1[0], t1[1]);
      const actualLen = Math.hypot(seg.x, seg.y);
      if (actualLen < 150) return;

      let name1 = String(cols[rCols.leIdent] || '').trim().toUpperCase();
      let name2 = String(cols[rCols.heIdent] || '').trim().toUpperCase();
      if (!name1) {
        const brg = Math.round((((Math.atan2(seg.x, seg.y) * 180) / Math.PI) % 360 + 360) % 360);
        name1 = String(Math.round(brg / 10) || 36).padStart(2, '0');
      }
      if (!name2) name2 = reciprocalRunwayName(name1);

      apt.runways.push({
        icao: apt.icao,
        airportName: apt.name,
        name1,
        name2,
        t1,
        t2,
        center: [(t1[0] + t2[0]) * 0.5, (t1[1] + t2[1]) * 0.5],
        width: widM,
        length: actualLen
      });
      rwyCount++;
    });

    return { buckets, airportCount: byId.size, rwyCount };
  }

  async function ensureOurAirportsLoaded() {
    if (oaState.status === 'loading' || oaState.status === 'ready') return;
    oaState.status = 'loading';
    oaState.startedAt = performance.now();
    try {
      const [airportsCsv, runwaysCsv] = await Promise.all([
        fetchCdnText(OA_URLS.airports),
        fetchCdnText(OA_URLS.runways)
      ]);
      if (!airportsCsv || !runwaysCsv) {
        oaState.status = 'failed';
        return;
      }
      const { buckets, airportCount, rwyCount } = await buildOurAirportsIndex(airportsCsv, runwaysCsv);
      oaState.buckets = buckets;
      oaState.lastQueryKey = '';
      oaState.lastResult = null;
      oaState.status = 'ready';
      console.log(`[A350 OIS v9.5] OurAirports global index ready (${airportCount} airports, ${rwyCount} runways in ${Math.round(performance.now() - oaState.startedAt)}ms).`);
      if (STATE.session) scheduleRender(STATE.session);
    } catch {
      oaState.status = 'failed';
    }
  }

  function queryOurAirports(lat, lon) {
    if (oaState.status !== 'ready') return null;
    const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
    if (oaState.lastQueryKey === key) return oaState.lastResult;

    const latF = Math.floor(lat);
    const lonF = Math.floor(lon);
    let best = null;
    let bestScore = Infinity;

    for (let dLat = -1; dLat <= 1; dLat++) {
      for (let dLon = -1; dLon <= 1; dLon++) {
        const list = oaState.buckets.get(`${latF + dLat}_${lonF + dLon}`);
        if (!list) continue;
        for (const apt of list) {
          const m = toLocalMeters(apt.lat, apt.lon, lat, lon);
          const aptDist = Math.hypot(m.x, m.y);
          if (aptDist > 55000) continue;

          let minDist = aptDist;
          for (const rw of apt.runways) {
            const p1 = toLocalMeters(rw.t1[0], rw.t1[1], lat, lon);
            const p2 = toLocalMeters(rw.t2[0], rw.t2[1], lat, lon);
            const rd = distToSegmentMeters(p1, p2);
            if (rd < minDist) minDist = rd;
          }

          // Favor airports with actual runways and major airport rank when close to a helipad/strip.
          const bonus = (apt.runways.length > 0 ? 3000 : 0) + apt.rank * 600;
          const score = minDist - bonus;
          if (score < bestScore) {
            bestScore = score;
            best = apt;
          }
        }
      }
    }

    const res = best ? { icao: best.icao, airportName: best.name, runways: best.runways } : null;
    oaState.lastQueryKey = key;
    oaState.lastResult = res;
    return res;
  }

  async function tryOneOverpassMirror(url, query, abortList) {
    // Use GET with query string and no custom headers so Overpass never rejects with HTTP 406 or CORS preflight.
    const fullUrl = `${url}?data=${encodeURIComponent(query)}`;
    const res = await gmRequest({
      method: 'GET',
      url: fullUrl,
      timeout: 9500
    }, abortList);
    if (res.ok && res.text) {
      try {
        const json = JSON.parse(res.text);
        if (Array.isArray(json?.elements) && !(json.remark && json.elements.length === 0)) {
          return { url, json };
        }
      } catch { /* fall through */ }
    }
    endpointCooldowns.set(url, performance.now() + (res.status === 429 || res.status === 406 ? 60000 : 25000));
    throw new Error(`Overpass ${url} failed (${res.status})`);
  }

  async function fetchOverpassJson(query, singleMirror = true) {
    const now = performance.now();
    const n = OVERPASS_ENDPOINTS.length;
    const ordered = [];
    for (let i = 0; i < n; i++) {
      ordered.push(OVERPASS_ENDPOINTS[(endpointCursor + i) % n]);
    }
    const ready = ordered.filter((u) => (endpointCooldowns.get(u) || 0) <= now);
    const pool = ready.length ? ready : [ordered[0]];

    const maxTries = singleMirror ? 1 : Math.min(2, pool.length);
    for (let i = 0; i < maxTries; i++) {
      const aborts = [];
      try {
        const winner = await tryOneOverpassMirror(pool[i], query, aborts);
        aborts.forEach((fn) => fn());
        endpointCursor = (OVERPASS_ENDPOINTS.indexOf(winner.url) + 1) % n;
        return winner.json;
      } catch {
        aborts.forEach((fn) => fn());
      }
    }
    return null;
  }

  let nominatimLastAt = -1e9;
  async function fetchNominatimAirportName(lat, lon) {
    // Nominatim usage policy: max 1 req/s, identify the app. fetch() cannot set User-Agent, and GM_xmlhttpRequest
    // (already used by gmRequest) is the only path that may, so we only throttle hard and ask for English names.
    if (performance.now() - nominatimLastAt < 10000) return '';
    nominatimLastAt = performance.now();
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&accept-language=en`;
    const res = await gmRequest({ method: 'GET', url, timeout: 5000, headers: { 'Accept-Language': 'en' } });
    if (!res.ok || !res.text) return '';
    try {
      const data = JSON.parse(res.text);
      const addr = data?.address || {};
      const cand = addr.aeroway || data?.name || '';
      return /airport|aerodrome|airfield|schiphol|intl/i.test(cand) ? String(cand).trim() : '';
    } catch {
      return '';
    }
  }

  function runwayEndpointsFromPoints(pts) {
    if (pts.length < 2) return null;
    const first = pts[0];
    const last = pts[pts.length - 1];
    const loopDist = Math.hypot(...Object.values(toLocalMeters(last[0], last[1], first[0], first[1])));
    if (loopDist > 120 || pts.length <= 3) return [first, last];
    let bestA = first;
    let bestB = pts[1];
    let bestLen = 0;
    const step = Math.max(1, Math.floor(pts.length / 24));
    for (let i = 0; i < pts.length; i += step) {
      for (let j = i + 1; j < pts.length; j += step) {
        const m = toLocalMeters(pts[j][0], pts[j][1], pts[i][0], pts[i][1]);
        const d = Math.hypot(m.x, m.y);
        if (d > bestLen) { bestLen = d; bestA = pts[i]; bestB = pts[j]; }
      }
    }
    return [bestA, bestB];
  }

  async function fetchOsmAirport(lat, lon, taxiwaysOnly = false) {
    const reqId = ++osmCache.reqId;
    osmCache.fetching = true;
    osmCache.fetchingLat = lat;
    osmCache.fetchingLon = lon;
    osmCache.at = performance.now();
    try {
      if (!taxiwaysOnly) {
        const dLat = 0.09;
        const dLon = clamp(0.09 / Math.max(0.25, Math.cos((lat * Math.PI) / 180)), 0.09, 0.25);
        const bbox = `${(lat - dLat).toFixed(4)},${(lon - dLon).toFixed(4)},${(lat + dLat).toFixed(4)},${(lon + dLon).toFixed(4)}`;
        const primaryQuery =
          `[out:json][timeout:8][bbox:${bbox}];` +
          `nwr["aeroway"="aerodrome"];out tags center;` +
          `way["aeroway"="runway"];out body;>;out skel qt;`;
        const data = await fetchOverpassJson(primaryQuery, false);
        if (reqId !== osmCache.reqId) return;

        const elements = Array.isArray(data?.elements) ? data.elements : [];
        const nodesById = new Map();
        const aerodromes = [];

        for (const el of elements) {
          if (el.type === 'node' && Number.isFinite(el.lat) && Number.isFinite(el.lon)) {
            nodesById.set(el.id, [el.lat, el.lon]);
          }
          const tags = el.tags || {};
          if (tags.aeroway === 'aerodrome') {
            const pLat = Number.isFinite(el.lat) ? el.lat : el.center?.lat;
            const pLon = Number.isFinite(el.lon) ? el.lon : el.center?.lon;
            const m = Number.isFinite(pLat) && Number.isFinite(pLon) ? toLocalMeters(pLat, pLon, lat, lon) : { x: 0, y: 0 };
            const dist = Math.hypot(m.x, m.y);
            const icaoTag = String(tags.icao || tags['icao:code'] || tags.ref || '').trim().toUpperCase();
            const iataTag = String(tags.iata || '').trim().toUpperCase();
            const code = (icaoTag.length >= 3 && icaoTag.length <= 5 ? icaoTag : '') ||
                         (iataTag.length === 3 ? iataTag : '');
            const name = String(tags['name:en'] || tags.name || tags.official_name || tags.alt_name || '').trim();
            aerodromes.push({ dist, code, hasIcao: Boolean(icaoTag && icaoTag.length === 4), name });
          }
        }

        aerodromes.sort((a, b) => (Number(b.hasIcao) - Number(a.hasIcao)) || (a.dist - b.dist));
        const bestApt = aerodromes[0] || null;
        const foundIcao = bestApt?.code || '';
        const foundName = bestApt?.name || '';

        const runways = [];
        for (const el of elements) {
          const tags = el.tags || {};
          if (el.type !== 'way' || tags.aeroway !== 'runway' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
          const pts = el.nodes.map((id) => nodesById.get(id)).filter(Boolean);
          const ends = runwayEndpointsFromPoints(pts);
          if (!ends) continue;
          const [t1, t2] = ends;
          const center = [(t1[0] + t2[0]) * 0.5, (t1[1] + t2[1]) * 0.5];
          const m = toLocalMeters(t2[0], t2[1], t1[0], t1[1]);
          const length = Math.hypot(m.x, m.y);
          if (length < 200) continue;
          const refParts = String(tags.ref || '').split(/[\/\-;,]/).map((s) => s.trim().toUpperCase()).filter(Boolean);
          let name1 = refParts[0] || '';
          let name2 = refParts[1] || '';
          const brg = Math.round((((Math.atan2(m.x, m.y) * 180) / Math.PI) % 360 + 360) % 360);
          if (!name1) {
            const r1 = Math.round(brg / 10) || 36;
            name1 = String(r1).padStart(2, '0');
            name2 = reciprocalRunwayName(name1);
          } else {
            const h1 = parseInt(name1, 10) * 10;
            const diff1 = Math.abs(((brg - h1 + 540) % 360) - 180);
            if (!name2) name2 = reciprocalRunwayName(name1);
            if (diff1 > 90 && name2) {
              const tmp = name1; name1 = name2; name2 = tmp;
            }
          }
          const width = parseFloat(tags.width);
          runways.push({
            icao: foundIcao || '',
            airportName: foundName || '',
            name1, name2, t1, t2, center,
            width: Number.isFinite(width) ? width : 45,
            length
          });
        }

        if (foundIcao || foundName || runways.length > 0) {
          osmCache.dataLat = lat;
          osmCache.dataLon = lon;
          osmCache.icao = foundIcao;
          osmCache.airportName = foundName;
          osmCache.runways = runways;
          osmRegionCache.unshift({ lat, lon, icao: foundIcao, airportName: foundName, runways, taxiways: [] });
          if (osmRegionCache.length > 12) osmRegionCache.pop();
          if (STATE.session) scheduleRender(STATE.session);
        }

        if (!foundName && reqId === osmCache.reqId) {
          const nomName = await fetchNominatimAirportName(lat, lon);
          if (reqId === osmCache.reqId && nomName) {
            osmCache.airportName = nomName;
            runways.forEach((r) => (r.airportName = nomName));
            if (osmRegionCache[0]?.runways === runways) osmRegionCache[0].airportName = nomName;
            if (STATE.session) scheduleRender(STATE.session);
          }
        }
      }

      // Background taxiways fetch (quiet single GET; falls back seamlessly to synthesized taxiways if skipped).
      const dLatTw = 0.02;
      const dLonTw = clamp(0.02 / Math.max(0.25, Math.cos((lat * Math.PI) / 180)), 0.02, 0.06);
      const twBbox = `${(lat - dLatTw).toFixed(4)},${(lon - dLonTw).toFixed(4)},${(lat + dLatTw).toFixed(4)},${(lon + dLonTw).toFixed(4)}`;
      const twQuery = `[out:json][timeout:8][bbox:${twBbox}];way["aeroway"="taxiway"];out body;>;out skel qt;`;
      const twData = await fetchOverpassJson(twQuery, true);
      if (reqId !== osmCache.reqId) return;
      const twEls = Array.isArray(twData?.elements) ? twData.elements : [];
      if (twEls.length > 0) {
        const twNodes = new Map();
        for (const el of twEls) {
          if (el.type === 'node' && Number.isFinite(el.lat) && Number.isFinite(el.lon)) {
            twNodes.set(el.id, [el.lat, el.lon]);
          }
        }
        const taxiways = [];
        for (const el of twEls) {
          if (el.type === 'way' && el.tags?.aeroway === 'taxiway' && Array.isArray(el.nodes)) {
            const pts = el.nodes.map((id) => twNodes.get(id)).filter(Boolean);
            if (pts.length >= 2) taxiways.push(pts);
          }
        }
        osmCache.dataLat = lat;
        osmCache.dataLon = lon;
        osmCache.taxiways = taxiways;
        const cached = osmRegionCache.find((c) => Math.hypot(...Object.values(toLocalMeters(lat, lon, c.lat, c.lon))) < OSM_STALE_CLEAR_M);
        if (cached) cached.taxiways = taxiways;
        else {
          osmRegionCache.unshift({ lat, lon, icao: osmCache.icao, airportName: osmCache.airportName, runways: osmCache.runways, taxiways });
          if (osmRegionCache.length > 12) osmRegionCache.pop();
        }
        if (STATE.session) scheduleRender(STATE.session);
      }
    } catch {
      /* optional Overpass lookup silently deferred */
    } finally {
      if (reqId === osmCache.reqId) osmCache.fetching = false;
    }
  }

  function getNearbyRunways(lat, lon) {
    ensureOurAirportsLoaded();
    const now = performance.now();
    const ttl = runwayCache.list.length ? RUNWAY_CACHE_TTL_MS : RUNWAY_CACHE_EMPTY_TTL_MS;
    const cachedMoved = Number.isFinite(runwayCache.lat)
      ? Math.hypot(...Object.values(toLocalMeters(lat, lon, runwayCache.lat, runwayCache.lon)))
      : Infinity;

    const osmDistData = Number.isFinite(osmCache.dataLat)
      ? Math.hypot(...Object.values(toLocalMeters(lat, lon, osmCache.dataLat, osmCache.dataLon)))
      : Infinity;
    const osmDistFetch = Number.isFinite(osmCache.fetchingLat)
      ? Math.hypot(...Object.values(toLocalMeters(lat, lon, osmCache.fetchingLat, osmCache.fetchingLon)))
      : Infinity;

    // Drop previous airport's Overpass taxiways/fallback data when moving to another airport.
    if (osmDistData >= OSM_STALE_CLEAR_M && (osmCache.runways.length || osmCache.taxiways.length || osmCache.icao || osmCache.airportName)) {
      osmCache.reqId++;
      osmCache.fetching = false;
      osmCache.dataLat = NaN;
      osmCache.dataLon = NaN;
      osmCache.fetchingLat = NaN;
      osmCache.fetchingLon = NaN;
      osmCache.at = 0;
      osmCache.icao = '';
      osmCache.airportName = '';
      osmCache.runways = [];
      osmCache.taxiways = [];

      const hit = osmRegionCache.find((c) => {
        const m = toLocalMeters(lat, lon, c.lat, c.lon);
        return Math.hypot(m.x, m.y) < OSM_STALE_CLEAR_M;
      });
      if (hit) {
        osmCache.dataLat = hit.lat;
        osmCache.dataLon = hit.lon;
        osmCache.icao = hit.icao;
        osmCache.airportName = hit.airportName;
        osmCache.runways = hit.runways;
        osmCache.taxiways = hit.taxiways;
      }
    }

    let list = runwayCache.list;
    if (!(cachedMoved < RUNWAY_CACHE_MOVE_M && now - runwayCache.at < ttl && runwayCache.list.length)) {
      list = [];
      const sources = [
        PAGE.geofs?.runways,
        PAGE.geofs?.runways?.runways,
        PAGE.geofs?.runways?.list,
        PAGE.geofs?.api?.runways,
        PAGE.geofs?.nav?.runways,
        PAGE.geofs?.navigation?.runways,
        PAGE.geofs?.map?.runways
      ];
      for (const src of sources) {
        if (!src || typeof src !== 'object') continue;
        const entries = Array.isArray(src) ? src.map((v, i) => [String(i), v]) : Object.entries(src);
        for (const [key, val] of entries) {
          const rw = parseRunway(key, val);
          if (!rw) continue;
          if (Math.abs(rw.center[0] - lat) < RUNWAY_SEARCH.lat && Math.abs(rw.center[1] - lon) < RUNWAY_SEARCH.lon) {
            list.push(rw);
          }
        }
        if (list.length > 0) break;
      }
      Object.assign(runwayCache, { lat, lon, at: now, list });
    }

    const oaMatch = queryOurAirports(lat, lon);
    const haveRunways = Boolean(list.length || oaMatch?.runways?.length);

    // Only call Overpass after OurAirports finishes (or fails) to avoid wasted/throttled queries:
    // - If OurAirports already gave runways: only fetch optional background taxiways once per airport.
    // - If OurAirports failed or has no runways nearby: fetch full Overpass airport + runways.
    const oaSettled = oaState.status === 'ready' || oaState.status === 'failed' || (oaState.status === 'loading' && now - oaState.startedAt > 6000);
    if (oaSettled) {
      const curOsmDistData = Number.isFinite(osmCache.dataLat)
        ? Math.hypot(...Object.values(toLocalMeters(lat, lon, osmCache.dataLat, osmCache.dataLon)))
        : Infinity;
      const movedAway = Math.min(curOsmDistData, osmDistFetch) >= OSM_REFRESH_MOVE_M;
      const missingUseful = haveRunways ? (!osmCache.taxiways.length && movedAway) : (!osmCache.runways.length && now - osmCache.at >= OSM_RETRY_MS);
      if ((!osmCache.fetching || osmDistFetch >= OSM_STALE_CLEAR_M) && (movedAway || missingUseful)) {
        fetchOsmAirport(lat, lon, haveRunways);
      }
    }

    if (list.length) return list;
    if (oaMatch?.runways?.length) return oaMatch.runways;
    return osmCache.runways;
  }

  function resolveAirport(f) {
    const oaMatch = queryOurAirports(f.lat, f.lon);
    const rawRunways = getNearbyRunways(f.lat, f.lon);
    const runways = rawRunways.filter((rw) => {
      const m = toLocalMeters(rw.center[0], rw.center[1], f.lat, f.lon);
      return Math.hypot(m.x, m.y) <= 45000;
    });
    const atcHint = readGeoFsAtcHint();
    let nearest = null;
    let best = Infinity;
    for (const rw of runways) {
      const p1 = toLocalMeters(rw.t1[0], rw.t1[1], f.lat, f.lon);
      const p2 = toLocalMeters(rw.t2[0], rw.t2[1], f.lat, f.lon);
      const d = distToSegmentMeters(p1, p2);
      if (d < best) { best = d; nearest = rw; }
    }

    let activeRwy = nearest?.name1 || atcHint.rwy || '--';
    let recipRwy = nearest?.name2 || (atcHint.rwy ? reciprocalRunwayName(atcHint.rwy) : '--');
    if (nearest) {
      const d1 = Math.hypot(...Object.values(toLocalMeters(nearest.t1[0], nearest.t1[1], f.lat, f.lon)));
      const d2 = Math.hypot(...Object.values(toLocalMeters(nearest.t2[0], nearest.t2[1], f.lat, f.lon)));
      if (d2 < d1 && nearest.name2) {
        activeRwy = nearest.name2;
        recipRwy = nearest.name1 || '--';
      }
    }

    const icao = (nearest?.icao && nearest.icao.length <= 5 ? nearest.icao : '') ||
                 oaMatch?.icao ||
                 osmCache.icao ||
                 (Math.abs(f.lat - 43.06) < 0.25 && Math.abs(f.lon - 74.47) < 0.25 ? 'UCFM' : 'ARPT');
    const airportName = nearest?.airportName || oaMatch?.airportName || osmCache.airportName || atcHint.airportName || '';
    return { runways, taxiways: osmCache.taxiways, nearest, activeRwy, recipRwy, icao, airportName };
  }

  /* ==========================================================================
   * 5. OIS LAYOUT + RENDERER (Display 1)
   * ======================================================================== */

  const SIDE_W = 206;
  const BAR_W = 32;
  const MAP_X = SIDE_W + 4;
  const MAP_W = UV_W - MAP_X - BAR_W - 4;
  const TOP_H = 26;
  const BOT_H = 22;
  const BODY_Y = TOP_H + 2;
  const BODY_H = UV_H - TOP_H - BOT_H - 4;
  const OIS_TABS = ['CHKL', 'PERF', 'INFO'];
  const OIS_SOFTKEYS = ['OIS MENU', 'FLT FOLDER', 'T.O. PERF', 'OANS MAP', 'CHK LIST'];
  const CHECKLIST_ROW0_Y = BODY_Y + 47;
  const CHECKLIST_ROW_H = 23;

  const checklistRowVisible = (idx) => CHECKLIST_ROW0_Y + idx * CHECKLIST_ROW_H + 21 <= BODY_Y + BODY_H - 24;

  function drawOIS(ctx, f, apt, perf, hoverPos) {
    const { lat, lon, altFt, hdg, gsKt } = f;
    const { runways, taxiways = [], nearest, activeRwy = '--', recipRwy = '--', icao, airportName = '' } = apt;
    const OIS_FONT = 'Consolas, "DejaVu Sans Mono", monospace';
    const OIS_SANS = '"Inter", "Segoe UI", Arial, sans-serif';

    const drawHairline = (x1, y1, x2, y2, color = C.line) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };

    const drawThresholdBars = (tx, ty, ux, uy, nx, ny, rwW, inwardSign) => {
      // Crisp white ICAO/Jeppesen threshold markings near runway ends
      const barCount = rwW >= 18 ? 6 : 4;
      const barLen = Math.min(10, Math.max(4, rwW * 0.42));
      const barW = Math.max(1.2, (rwW - 3) / (barCount * 2));
      const startOff = 3;
      ctx.fillStyle = '#f8fafc';
      for (let i = 0; i < barCount; i++) {
        const frac = (i + 0.5) / barCount - 0.5;
        const latOff = frac * (rwW - 3);
        const bx = tx + ux * inwardSign * startOff + nx * latOff;
        const by = ty + uy * inwardSign * startOff + ny * latOff;
        const ex = bx + ux * inwardSign * barLen;
        const ey = by + uy * inwardSign * barLen;
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = barW;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
      // Solid threshold line perpendicular to runway
      const half = rwW * 0.46;
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(tx + ux * inwardSign * 1.5 - nx * half, ty + uy * inwardSign * 1.5 - ny * half);
      ctx.lineTo(tx + ux * inwardSign * 1.5 + nx * half, ty + uy * inwardSign * 1.5 + ny * half);
      ctx.stroke();
    };

    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, UV_W, UV_H);

    // Top bar (flat panel + single bottom hairline)
    ctx.fillStyle = C.head;
    ctx.fillRect(0, 0, UV_W, TOP_H);
    drawHairline(0, TOP_H - 0.5, UV_W, TOP_H - 0.5, C.line);

    ctx.textAlign = 'left';
    ctx.fillStyle = C.green;
    ctx.font = `600 11px ${OIS_FONT}`;
    ctx.fillText(`OIS  |  ${icao}${activeRwy !== '--' ? ` RWY ${activeRwy}` : ''}`, 10, 17);
    ctx.fillStyle = C.grey;
    ctx.font = `500 10px ${OIS_FONT}`;
    ctx.fillText(`HDG`, 220, 17);
    ctx.fillStyle = C.green;
    ctx.fillText(`${String(Math.round(hdg)).padStart(3, '0')}°`, 246, 17);
    ctx.fillStyle = C.grey;
    ctx.fillText(`GS`, 290, 17);
    ctx.fillStyle = C.green;
    ctx.fillText(`${gsKt} KT`, 310, 17);
    ctx.fillStyle = C.grey;
    ctx.fillText(`ALT`, 366, 17);
    ctx.fillStyle = C.green;
    ctx.fillText(`${altFt} FT`, 392, 17);

    // Left sidebar surface (no outer strokeRect clutter)
    ctx.fillStyle = C.panel;
    ctx.fillRect(2, BODY_Y, SIDE_W, BODY_H);
    drawHairline(2 + SIDE_W + 0.5, BODY_Y, 2 + SIDE_W + 0.5, BODY_Y + BODY_H, C.line);

    // Sidebar tabs (flat Airbus tab strip with cyan active top/bottom line)
    const tabW = Math.floor((SIDE_W - 6) / 3);
    OIS_TABS.forEach((t, idx) => {
      const tx = 4 + idx * (tabW + 1);
      const ty = BODY_Y + 3;
      const th = 22;
      const active = STATE.activeTab === t;
      const hov = hoverPos && hoverPos.x >= tx && hoverPos.x <= tx + tabW && hoverPos.y >= ty && hoverPos.y <= ty + th;
      ctx.fillStyle = active ? C.activeBg : hov ? '#202836' : C.btn;
      ctx.fillRect(tx, ty, tabW, th);
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 1;
      ctx.strokeRect(tx + 0.5, ty + 0.5, tabW - 1, th - 1);
      if (active) {
        ctx.fillStyle = C.cyan;
        ctx.fillRect(tx, ty, tabW, 1.5);
        ctx.fillRect(tx, ty + th - 1.5, tabW, 1.5);
      }
      ctx.fillStyle = active ? C.white : C.grey;
      ctx.font = `500 10px ${OIS_SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText(t, tx + tabW * 0.5, ty + 14.5);
    });
    ctx.textAlign = 'left';

    const contentY = BODY_Y + 29;
    drawHairline(2, contentY, 2 + SIDE_W, contentY, C.line);

    if (STATE.activeTab === 'CHKL') {
      const doneCnt = STATE.checklist.filter((it) => it.checked).length;
      ctx.fillStyle = C.grey;
      ctx.font = `500 10px ${OIS_SANS}`;
      ctx.fillText('NORMAL CHECKLIST', 10, contentY + 13);
      ctx.textAlign = 'right';
      ctx.fillStyle = doneCnt === STATE.checklist.length ? C.green : C.cyan;
      ctx.font = `500 10px ${OIS_FONT}`;
      ctx.fillText(`${doneCnt}/${STATE.checklist.length}`, SIDE_W - 6, contentY + 13);
      ctx.textAlign = 'left';
      drawHairline(4, CHECKLIST_ROW0_Y - 1, SIDE_W, CHECKLIST_ROW0_Y - 1, C.line2);

      // Borderless dark checklist rows separated by 1px #1e293b hairlines
      STATE.checklist.forEach((item, idx) => {
        if (!checklistRowVisible(idx)) return;
        const ry = CHECKLIST_ROW0_Y + idx * CHECKLIST_ROW_H;
        const hov = hoverPos && hoverPos.x >= 2 && hoverPos.x <= 2 + SIDE_W && hoverPos.y >= ry && hoverPos.y < ry + CHECKLIST_ROW_H;
        ctx.fillStyle = item.checked ? 'rgba(38, 217, 98, 0.08)' : (hov ? '#16202e' : C.row);
        ctx.fillRect(2, ry, SIDE_W, CHECKLIST_ROW_H);

        // Minimal checkbox
        ctx.fillStyle = item.checked ? C.green : C.bg;
        ctx.fillRect(9, ry + 5, 11, 11);
        ctx.strokeStyle = item.checked ? C.green : (hov ? C.cyan : '#334155');
        ctx.lineWidth = 1;
        ctx.strokeRect(9.5, ry + 5.5, 10, 10);
        if (item.checked) {
          ctx.strokeStyle = '#06080c';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(11.5, ry + 10.5);
          ctx.lineTo(14, ry + 13);
          ctx.lineTo(18, ry + 8);
          ctx.stroke();
        }

        ctx.fillStyle = item.checked ? '#9ae6b4' : C.white;
        ctx.font = `400 10px ${OIS_FONT}`;
        ctx.fillText(item.label, 25, ry + 14.5);

        ctx.textAlign = 'right';
        ctx.fillStyle = item.checked ? C.green : C.grey;
        ctx.font = `500 10px ${OIS_FONT}`;
        ctx.fillText(item.status, SIDE_W - 6, ry + 14.5);
        ctx.textAlign = 'left';

        drawHairline(4, ry + CHECKLIST_ROW_H - 0.5, SIDE_W, ry + CHECKLIST_ROW_H - 0.5, C.line2);
      });

      const rstY = BODY_Y + BODY_H - 23;
      const rstHov = hoverPos && hoverPos.x >= 6 && hoverPos.x <= SIDE_W - 2 && hoverPos.y >= rstY && hoverPos.y <= rstY + 19;
      ctx.fillStyle = rstHov ? '#222b3a' : C.btn;
      ctx.fillRect(6, rstY, SIDE_W - 8, 19);
      if (rstHov) {
        ctx.strokeStyle = C.cyan;
        ctx.lineWidth = 1;
        ctx.strokeRect(6.5, rstY + 0.5, SIDE_W - 9, 18);
      } else {
        drawHairline(6, rstY + 0.5, SIDE_W - 2, rstY + 0.5, C.line2);
      }
      ctx.fillStyle = C.grey;
      ctx.font = `500 10px ${OIS_SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText('RESET CHECKLIST', 2 + SIDE_W * 0.5, rstY + 13);
      ctx.textAlign = 'left';
    } else {
      const isPerf = STATE.activeTab === 'PERF';
      ctx.fillStyle = C.grey;
      ctx.font = `500 10px ${OIS_SANS}`;
      ctx.fillText(isPerf ? 'T.O. PERFORMANCE' : 'AIRCRAFT & GPS INFO', 10, contentY + 14);
      drawHairline(4, contentY + 20, SIDE_W, contentY + 20, C.line2);

      const rows = isPerf
        ? [
            ['ARPT / RWY', `${icao} ${activeRwy}`],
            ['FLAPS', perf.conf],
            ['FLEX TEMP', '+54 °C'],
            ['V1', `${perf.v1} KT`],
            ['VR', `${perf.vr} KT`],
            ['V2', `${perf.v2} KT`],
            ['TRIM', 'UP 0.8'],
            ['PACKS', 'ON']
          ]
        : [
            ['TYPE', 'A350-941'],
            ['LAT', `${lat.toFixed(4)}°`],
            ['LON', `${lon.toFixed(4)}°`],
            ['ALT', `${altFt} FT`],
            ['GS', `${gsKt} KT`],
            ['HDG', `${Math.round(hdg)}°`],
            ['OANS RNG', `${STATE.rangeNM.toFixed(2)} NM`],
            ['MODE', STATE.northUp ? 'NORTH UP' : 'HDG UP']
          ];
      rows.forEach(([k, v], idx) => {
        const ry = contentY + 21 + idx * 28;
        ctx.fillStyle = idx % 2 === 0 ? C.row : C.panel;
        ctx.fillRect(2, ry, SIDE_W, 28);
        ctx.fillStyle = C.grey;
        ctx.font = `400 10px ${OIS_FONT}`;
        ctx.fillText(k, 10, ry + 18);
        ctx.textAlign = 'right';
        ctx.fillStyle = isPerf ? C.green : C.white;
        ctx.font = `500 11px ${OIS_FONT}`;
        ctx.fillText(v, SIDE_W - 6, ry + 18);
        ctx.textAlign = 'left';
        drawHairline(4, ry + 27.5, SIDE_W, ry + 27.5, C.line2);
      });
    }

    /* ---------- OANS CHART (Jeppesen / Lido Off-White Day Style) ---------- */
    ctx.save();
    ctx.beginPath();
    ctx.rect(MAP_X, BODY_Y, MAP_W, BODY_H);
    ctx.clip();

    ctx.fillStyle = STATE.darkMode ? '#080d14' : '#eef2f6';
    ctx.fillRect(MAP_X, BODY_Y, MAP_W, BODY_H);

    const cx = MAP_X + MAP_W * 0.5;
    const cy = STATE.northUp ? BODY_Y + BODY_H * 0.52 : BODY_Y + BODY_H * 0.65;
    const radiusPx = STATE.northUp ? 125 : 165;
    const metersPerPx = (STATE.rangeNM * 1852) / radiusPx;

    const gridStep = 250 / metersPerPx;
    if (gridStep > 16) {
      ctx.strokeStyle = STATE.darkMode ? 'rgba(51,196,255,0.06)' : 'rgba(30,41,59,0.08)';
      ctx.lineWidth = 1;
      for (let gx = MAP_X; gx < MAP_X + MAP_W; gx += gridStep) {
        ctx.beginPath(); ctx.moveTo(gx, BODY_Y); ctx.lineTo(gx, BODY_Y + BODY_H); ctx.stroke();
      }
      for (let gy = BODY_Y; gy < BODY_Y + BODY_H; gy += gridStep) {
        ctx.beginPath(); ctx.moveTo(MAP_X, gy); ctx.lineTo(MAP_X + MAP_W, gy); ctx.stroke();
      }
    }

    ctx.save();
    ctx.translate(cx, cy);
    if (!STATE.northUp) ctx.rotate((-hdg * Math.PI) / 180);

    const showTwCenterline = STATE.rangeNM <= 0.5;

    if (taxiways.length > 0) {
      const twW = Math.max(2.5, Math.min(18, 16 / metersPerPx));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Crisp 1px dark outline
      ctx.strokeStyle = STATE.darkMode ? '#334155' : '#1e293b';
      ctx.lineWidth = twW + 2;
      taxiways.forEach((pts) => {
        ctx.beginPath();
        pts.forEach((pt, pi) => {
          const m = toLocalMeters(pt[0], pt[1], lat, lon);
          const px = m.x / metersPerPx;
          const py = -m.y / metersPerPx;
          if (pi === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      });
      // Thin #94a3b8 fill
      ctx.strokeStyle = STATE.darkMode ? '#1e293b' : '#94a3b8';
      ctx.lineWidth = twW;
      taxiways.forEach((pts) => {
        ctx.beginPath();
        pts.forEach((pt, pi) => {
          const m = toLocalMeters(pt[0], pt[1], lat, lon);
          const px = m.x / metersPerPx;
          const py = -m.y / metersPerPx;
          if (pi === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      });
      // Yellow centerline only when zoomed in <= 0.5 NM
      if (showTwCenterline) {
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 0.9;
        taxiways.forEach((pts) => {
          ctx.beginPath();
          pts.forEach((pt, pi) => {
            const m = toLocalMeters(pt[0], pt[1], lat, lon);
            const px = m.x / metersPerPx;
            const py = -m.y / metersPerPx;
            if (pi === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
        });
      }
    }

    runways.forEach((rw) => {
      const p1 = toLocalMeters(rw.t1[0], rw.t1[1], lat, lon);
      const p2 = toLocalMeters(rw.t2[0], rw.t2[1], lat, lon);
      const x1 = p1.x / metersPerPx;
      const y1 = -p1.y / metersPerPx;
      const x2 = p2.x / metersPerPx;
      const y2 = -p2.y / metersPerPx;
      const rwW = Math.max(9, (rw.width || 45) / metersPerPx);

      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenPx = Math.hypot(dx, dy) || 1;
      const ux = dx / lenPx;
      const uy = dy / lenPx;
      const nx = -uy;
      const ny = ux;

      if (taxiways.length === 0) {
        const twOff = Math.max(22, 155 / metersPerPx);
        const twW = Math.max(2.5, Math.min(16, 16 / metersPerPx));
        ctx.lineCap = 'round';
        // Dark outline
        ctx.strokeStyle = STATE.darkMode ? '#334155' : '#1e293b';
        ctx.lineWidth = twW + 2;
        ctx.beginPath();
        ctx.moveTo(x1 + nx * twOff, y1 + ny * twOff);
        ctx.lineTo(x2 + nx * twOff, y2 + ny * twOff);
        for (const frac of [0.05, 0.28, 0.5, 0.72, 0.95]) {
          const bx = x1 + dx * frac;
          const by = y1 + dy * frac;
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + nx * twOff, by + ny * twOff);
        }
        ctx.stroke();
        // Slate fill
        ctx.strokeStyle = STATE.darkMode ? '#1e293b' : '#94a3b8';
        ctx.lineWidth = twW;
        ctx.stroke();

        if (showTwCenterline) {
          ctx.strokeStyle = '#eab308';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(x1 + nx * twOff, y1 + ny * twOff);
          ctx.lineTo(x2 + nx * twOff, y2 + ny * twOff);
          ctx.stroke();
        }
      }

      const isNearest = rw === nearest;
      // Solid dark charcoal runway body (no glowing cyan border)
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = rwW;
      ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

      // Thin 1px dashed white centerline
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1;
      ctx.setLineDash([7, 6]);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.setLineDash([]);

      // Crisp white threshold bars
      if (lenPx > 24) {
        drawThresholdBars(x1, y1, ux, uy, nx, ny, rwW, 1);
        drawThresholdBars(x2, y2, ux, uy, nx, ny, rwW, -1);
      }

      const ang = Math.atan2(dy, dx);
      ctx.fillStyle = isNearest ? '#f8fafc' : '#cbd5e1';
      ctx.font = `600 10px ${OIS_FONT}`;
      ctx.textAlign = 'center';
      if (rw.name1) {
        ctx.save();
        ctx.translate(x1 + ux * 20, y1 + uy * 20);
        ctx.rotate(ang + Math.PI / 2);
        ctx.fillText(rw.name1, 0, 3);
        ctx.restore();
      }
      if (rw.name2) {
        ctx.save();
        ctx.translate(x2 - ux * 20, y2 - uy * 20);
        ctx.rotate(ang - Math.PI / 2);
        ctx.fillText(rw.name2, 0, 3);
        ctx.restore();
      }
      ctx.textAlign = 'left';
    });

    // Subtle range rings
    ctx.strokeStyle = STATE.darkMode ? 'rgba(136,150,171,0.32)' : 'rgba(30,41,59,0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.arc(0, 0, radiusPx * 0.5, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, radiusPx, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#dc2626';
    ctx.font = `600 10px ${OIS_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('▲ N', 0, -radiusPx - 5);
    ctx.textAlign = 'left';

    if (STATE.northUp) ctx.rotate((hdg * Math.PI) / 180);

    // Magenta A350 ownship symbol
    ctx.fillStyle = C.magenta;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    [[0, -13], [2.5, -3.5], [14, 3], [14, 5.5], [2.5, 2], [2, 10.5], [7.5, 14.5], [7.5, 16], [0, 13.5],
     [-7.5, 16], [-7.5, 14.5], [-2, 10.5], [-2.5, 2], [-14, 5.5], [-14, 3], [-2.5, -3.5]]
      .forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Chart top strip (flat translucent paper + 1px bottom hairline)
    ctx.fillStyle = STATE.darkMode ? 'rgba(13,17,23,0.92)' : 'rgba(238,242,246,0.94)';
    ctx.fillRect(MAP_X, BODY_Y, MAP_W, 19);
    drawHairline(MAP_X, BODY_Y + 19, MAP_X + MAP_W, BODY_Y + 19, STATE.darkMode ? C.line : '#cbd5e1');
    ctx.fillStyle = STATE.darkMode ? C.white : '#0f172a';
    ctx.font = `600 10px ${OIS_FONT}`;
    const rawHeader = airportName
      ? `${icao} · ${airportName.toUpperCase()}`
      : `${icao} AERODROME GROUND CHART`;
    const chartHeader = rawHeader.length > 44 ? rawHeader.slice(0, 43) + '…' : rawHeader;
    ctx.fillText(chartHeader, MAP_X + 8, BODY_Y + 13);
    ctx.textAlign = 'right';
    ctx.fillStyle = STATE.darkMode ? C.cyan : '#334155';
    ctx.fillText(`RNG ${STATE.rangeNM.toFixed(2)} NM`, MAP_X + MAP_W - 8, BODY_Y + 13);
    ctx.textAlign = 'left';

    // Flat bottom-right chart info card
    const cardW = 148;
    const cardH = airportName ? 64 : 52;
    const cardX = MAP_X + MAP_W - cardW - 6;
    const cardY = BODY_Y + BODY_H - cardH - 6;
    ctx.fillStyle = STATE.darkMode ? 'rgba(13,17,23,0.92)' : 'rgba(238,242,246,0.95)';
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.strokeStyle = STATE.darkMode ? C.line2 : '#94a3b8';
    ctx.lineWidth = 1;
    ctx.strokeRect(cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1);
    let rowY = cardY + 12;
    if (airportName) {
      const shortApt = airportName.toUpperCase().slice(0, 22);
      ctx.fillStyle = STATE.darkMode ? C.cyan : '#0f172a';
      ctx.font = `600 10px ${OIS_FONT}`;
      ctx.fillText(shortApt, cardX + 6, rowY);
      rowY += 12;
    }
    ctx.font = `400 10px ${OIS_FONT}`;
    ctx.fillStyle = STATE.darkMode ? C.white : '#1e293b';
    ctx.fillText(`ELEV ${altFt} FT`, cardX + 6, rowY);
    ctx.fillText(`RWY ${activeRwy} / ${recipRwy}`, cardX + 6, rowY + 12);
    ctx.fillText(`LEN ${nearest?.length ? `${Math.round(nearest.length)}M` : '---'}`, cardX + 6, rowY + 24);
    ctx.fillStyle = STATE.darkMode ? C.cyan : '#0369a1';
    ctx.fillText(`ORIENT ${STATE.northUp ? 'NORTH UP' : 'HDG UP'}`, cardX + 6, rowY + 36);
    ctx.restore();

    // Right vertical control bar (flat slate buttons, exact hit bounds)
    const barX = UV_W - BAR_W - 2;
    ctx.fillStyle = C.panel;
    ctx.fillRect(barX, BODY_Y, BAR_W, BODY_H);
    drawHairline(barX - 0.5, BODY_Y, barX - 0.5, BODY_Y + BODY_H, C.line);

    [
      { label: '+', active: false },
      { label: '-', active: false },
      { label: STATE.northUp ? 'N' : 'H', active: true },
      { label: STATE.darkMode ? 'D' : 'L', active: STATE.darkMode }
    ].forEach((b, idx) => {
      const by = BODY_Y + 8 + idx * 36;
      const bx = barX + 4;
      const bw = BAR_W - 8;
      const bh = 28;
      const hov = hoverPos && hoverPos.x >= bx && hoverPos.x <= bx + bw && hoverPos.y >= by && hoverPos.y <= by + bh;
      ctx.fillStyle = b.active ? C.activeBg : hov ? '#222b3a' : C.btn;
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = hov ? C.cyan : C.line;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      if (b.active) {
        ctx.fillStyle = C.cyan;
        ctx.fillRect(bx, by, bw, 1.5);
        ctx.fillRect(bx, by + bh - 1.5, bw, 1.5);
      }
      ctx.fillStyle = b.active ? C.white : C.grey;
      ctx.font = `500 12px ${OIS_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(b.label, bx + bw * 0.5, by + 18);
    });
    ctx.textAlign = 'left';

    // Bottom softkey strip (flat buttons + 1px hairlines)
    const botY = UV_H - BOT_H;
    ctx.fillStyle = C.head;
    ctx.fillRect(0, botY, UV_W, BOT_H);
    drawHairline(0, botY + 0.5, UV_W, botY + 0.5, C.line);

    const skW = Math.floor((UV_W - 12) / OIS_SOFTKEYS.length);
    OIS_SOFTKEYS.forEach((sk, idx) => {
      const sx = 5 + idx * skW;
      const active =
        (idx === 2 && STATE.activeTab === 'PERF') ||
        ((idx === 1 || idx === 3) && STATE.activeTab === 'INFO') ||
        ((idx === 0 || idx === 4) && STATE.activeTab === 'CHKL');
      const hov = hoverPos && hoverPos.x >= sx && hoverPos.x <= sx + skW - 4 && hoverPos.y >= botY + 2 && hoverPos.y <= botY + BOT_H - 4;
      ctx.fillStyle = active ? C.activeBg : hov ? '#222b3a' : C.btn;
      ctx.fillRect(sx, botY + 2, skW - 4, BOT_H - 4);
      if (active) {
        ctx.fillStyle = C.cyan;
        ctx.fillRect(sx, botY + 2, skW - 4, 1.5);
      }
      drawHairline(sx + skW - 2, botY + 3, sx + skW - 2, botY + BOT_H - 3, C.line);
      ctx.fillStyle = active ? C.white : C.grey;
      ctx.font = `500 10px ${OIS_SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText(sk, sx + (skW - 4) * 0.5, botY + 13.5);
    });
    ctx.textAlign = 'left';

    if (hoverPos) {
      ctx.save();
      ctx.fillStyle = '#ef4444';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(hoverPos.x, hoverPos.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  /* ==========================================================================
   * 6. AIRBUS A350 MFD ENGINE (1024x640, standalone Cesium.Primitive ONLY)
   *    Authentic Thales/KCCU aesthetic, single-source hit registry, live
   *    telemetry adapter (--- when unavailable), real Haversine F-PLN math.
   * ======================================================================== */

  const MC = Object.freeze({
    bg: '#06080c',
    bezel: '#030406',
    panel: '#0d1117',
    panelAlt: '#0a0e14',
    btn: '#181e28',
    btnHover: '#222b3a',
    btnActive: '#1a2b42',
    activeBorder: '#33c4ff',
    hair: '#1e2530',
    hairDim: '#151b24',
    white: '#e2e8f0',
    cyan: '#33c4ff',
    green: '#26d962',
    magenta: '#e879f9',
    amber: '#f59e0b',
    red: '#ef4444',
    dim: '#8896ab'
  });

  const MFD_FONT_SANS = '"Inter","Segoe UI","DejaVu Sans",Arial,sans-serif';
  const MFD_FONT_MONO = '"Consolas","DejaVu Sans Mono",monospace';

  const MFD_SYSTEMS = Object.freeze(['FMS 1', 'FMS 2', 'SURV', 'FCU BKUP', 'CHECKLIST', 'MONITOR', 'REALISM']);
  const MFD_FMS_TABS = Object.freeze([
    { k: 'ACTIVE', l: 'ACTIVE' },
    { k: 'POSITION', l: 'POSITION' },
    { k: 'SEC INDEX', l: 'SEC INDEX' },
    { k: 'DATA', l: 'DATA' },
    { k: 'INIT', l: 'INIT' },
    { k: 'PERF', l: 'PERF' }
  ]);
  const MFD_FMS_TAB_KEYS = MFD_FMS_TABS.map((t) => t.k);
  const MFD_PANE_W = 510;
  const MFD_BEZEL_W = 4; // center bezel at x = 510..514 (midline x = 512)
  const MFD_CHECKLIST_PAGES = Object.freeze([
    {
      id: 'BEF_START', title: 'BEFORE START',
      items: [
        'COCKPIT PREP — COMPLETED',
        'GEAR PINS & COVERS — REMOVED',
        'SIGNS — ON / AUTO',
        'ADIRS — NAV',
        'FUEL QUANTITY — CHECKED',
        'TO DATA — SET',
        'BARO REF — SET',
        'WINDOWS / DOORS — CLOSED',
        'BEACON — ON',
        'PARKING BRAKE — SET'
      ]
    },
    {
      id: 'TAXI', title: 'TAXI',
      items: [
        'FLIGHT CONTROLS — CHECKED',
        'FLAPS — SET FOR T.O',
        'T.O SPEEDS / FLEX — CHECKED',
        'ATC CLEARANCE — CONFIRMED',
        'AUTO BRAKE — MAX',
        'RADAR / PWS — ON / AUTO',
        'T.O CONFIG — TESTED',
        'CABIN — READY'
      ]
    },
    {
      id: 'BEF_TO', title: 'BEFORE T/O',
      items: [
        'T.O RUNWAY — CONFIRMED',
        'TCAS — TA / RA',
        'XPDR — AUTO / ON',
        'PACKS — AS REQUIRED',
        'EXTERIOR LIGHTS — ON',
        'CABIN CREW — ADVISED'
      ]
    },
    {
      id: 'CLIMB', title: 'CLIMB',
      items: [
        'LANDING GEAR — UP',
        'FLAPS — RETRACTED',
        'BARO REF — STD (TRANS ALT)',
        'AP / A/THR — CHECKED',
        'ENGINES / PRESS — MONITOR'
      ]
    },
    {
      id: 'APPROACH', title: 'APPROACH',
      items: [
        'BRIEFING — CONFIRMED',
        'ECAM STATUS — CHECKED',
        'SEAT BELTS — ON',
        'BARO REF — LOCAL QNH',
        'MINIMA — SET',
        'AUTO BRAKE — SET',
        'ENG MODE — AS REQUIRED'
      ]
    },
    {
      id: 'LANDING', title: 'LANDING',
      items: [
        'CABIN — SECURED',
        'A/THR — SPEED / OFF',
        'AUTO-BRAKE — CHECKED',
        'GND SPOILERS — ARMED',
        'LANDING GEAR — DOWN',
        'FLAPS — FULL / CONF 3',
        'LANDING MEMO — GREEN'
      ]
    },
    {
      id: 'PARKING', title: 'PARKING',
      items: [
        'PARKING BRAKE — SET',
        'APU BLEED — ON',
        'ENGINES — OFF',
        'SEAT BELTS — OFF',
        'EXTERIOR LIGHTS — AS REQUIRED',
        'FUEL PUMPS — OFF',
        'TRANSPONDER — STBY'
      ]
    }
  ]);

  function sanitizePaneState(raw, fallback) {
    if (!raw || typeof raw !== 'object') return { ...fallback };
    return {
      system: MFD_SYSTEMS.includes(raw.system) ? raw.system : fallback.system,
      fmsTab: MFD_FMS_TAB_KEYS.includes(raw.fmsTab) ? raw.fmsTab : fallback.fmsTab,
      clPageIdx: clamp(Number(raw.clPageIdx) || 0, 0, MFD_CHECKLIST_PAGES.length - 1),
      dropdownOpen: false,
      wpScroll: 0
    };
  }

  function createDefaultMfdState() {
    const clDone = {};
    MFD_CHECKLIST_PAGES.forEach((p) => { clDone[p.id] = p.items.map(() => false); });
    return {
      panes: [
        { system: 'FMS 1', fmsTab: 'ACTIVE', clPageIdx: 0, dropdownOpen: false, wpScroll: 0 },
        { system: 'FMS 2', fmsTab: 'DATA',   clPageIdx: 0, dropdownOpen: false, wpScroll: 0 }
      ],
      brightness: 1.0,
      offsetM: MFD_DEFAULT_OFFSET_M,
      popoutOpen: false,
      statusMsg: 'MFD READY — CLICK CYAN FIELDS TO EDIT',
      statusLevel: 'info', // 'info' | 'ok' | 'warn'
      activeWpIdx: 0,
      geofsSeeded: false,
      waypoints: [], // [{ ident, lat, lon, alt }]
      secPlan: { origin: '', dest: '', waypoints: [] },
      init: {
        fltNbr: '',
        origin: '',
        dest: '',
        altn: '',
        crzFl: 'FL360',
        costIdx: '40',
        zfw: '',
        blockFuel: '',
        reserve: '',
        baroUnit: 'hPa', // 'hPa' | 'inHg'
        baroVal: '1013'
      },
      perf: {
        v1: '142',
        vr: '147',
        v2: '153',
        vapp: '140',
        transAlt: '10000',
        flexTemp: '54'
      },
      surv: {
        xpdr: 'STBY', // 'STBY' | 'AUTO' | 'ON'
        squawk: '2000',
        tcas: 'STBY', // 'STBY' | 'TA' | 'TA/RA'
        wxr: false,
        terr: false
      },
      checklist: clDone
    };
  }

  function sanitizeWaypointArray(arr) {
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((w) => w && typeof w.ident === 'string' && Number.isFinite(Number(w.lat)) && Number.isFinite(Number(w.lon)))
      .map((w) => ({
        ident: String(w.ident).toUpperCase().slice(0, 8),
        lat: Number(w.lat),
        lon: Number(w.lon),
        alt: Number.isFinite(Number(w.alt)) ? Number(w.alt) : null
      }));
  }

  function loadMfdState() {
    const def = createDefaultMfdState();
    try {
      const raw = localStorage.getItem(MFD_STORAGE_KEY) ?? localStorage.getItem(MFD_STORAGE_KEY_LEGACY);
      if (!raw) return def;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return def;

      let panes = def.panes.map((p) => ({ ...p }));
      if (Array.isArray(saved.panes) && saved.panes.length >= 2) {
        panes = [
          sanitizePaneState(saved.panes[0], def.panes[0]),
          sanitizePaneState(saved.panes[1], def.panes[1])
        ];
      } else if (saved.system) {
        // Migrate legacy single-pane v9.2 state into left pane
        panes[0] = sanitizePaneState(saved, def.panes[0]);
      }

      const secRaw = saved.secPlan && typeof saved.secPlan === 'object' ? saved.secPlan : {};
      const merged = {
        ...def,
        panes,
        brightness: clamp(Number.isFinite(Number(saved.brightness)) ? Number(saved.brightness) : 1.0, 0.25, 1.0),
        offsetM: clamp(Number.isFinite(Number(saved.offsetM)) ? Number(saved.offsetM) : MFD_DEFAULT_OFFSET_M, -0.05, 0.05),
        activeWpIdx: Math.max(0, Number(saved.activeWpIdx) || 0),
        waypoints: sanitizeWaypointArray(saved.waypoints),
        secPlan: {
          origin: typeof secRaw.origin === 'string' ? secRaw.origin.toUpperCase().slice(0, 5) : '',
          dest: typeof secRaw.dest === 'string' ? secRaw.dest.toUpperCase().slice(0, 5) : '',
          waypoints: sanitizeWaypointArray(secRaw.waypoints)
        },
        init: { ...def.init, ...(saved.init || {}) },
        perf: { ...def.perf, ...(saved.perf || {}) },
        surv: { ...def.surv, ...(saved.surv || {}) },
        checklist: { ...def.checklist }
      };
      if (saved.checklist && typeof saved.checklist === 'object') {
        for (const p of MFD_CHECKLIST_PAGES) {
          const arr = saved.checklist[p.id];
          if (Array.isArray(arr) && arr.length === p.items.length) {
            merged.checklist[p.id] = arr.map(Boolean);
          }
        }
      }
      return merged;
    } catch {
      return def;
    }
  }

  const MFD_STATE = loadMfdState();

  function saveMfdState() {
    try {
      localStorage.setItem(MFD_STORAGE_KEY, JSON.stringify({
        panes: MFD_STATE.panes.map((p) => ({
          system: p.system,
          fmsTab: p.fmsTab,
          clPageIdx: p.clPageIdx
        })),
        brightness: MFD_STATE.brightness,
        offsetM: MFD_STATE.offsetM,
        activeWpIdx: MFD_STATE.activeWpIdx,
        waypoints: MFD_STATE.waypoints,
        secPlan: MFD_STATE.secPlan,
        init: MFD_STATE.init,
        perf: MFD_STATE.perf,
        surv: MFD_STATE.surv,
        checklist: MFD_STATE.checklist
      }));
    } catch { /* ignore quota / private mode */ }
  }

  function setMfdStatus(msg, level = 'info') {
    MFD_STATE.statusMsg = String(msg || '').slice(0, 68);
    MFD_STATE.statusLevel = level;
    if (STATE.session?.mfd) markMfdDirty(STATE.session.mfd);
  }

  // Runtime flight timer & distance flown accumulator (reset on manual RESET).
  const MFD_FLIGHT_STATS = {
    airborne: false,
    fltSec: 0,
    lastTickMs: 0,
    distNM: 0,
    prevLat: NaN,
    prevLon: NaN
  };

  function finiteOrNull(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function haversineNM(lat1, lon1, lat2, lon2) {
    const R = 3440.065;
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a =
      Math.sin(dLat * 0.5) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon * 0.5) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }

  function initialBearingDeg(lat1, lon1, lat2, lon2) {
    const toRad = Math.PI / 180;
    const phi1 = lat1 * toRad;
    const phi2 = lat2 * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const y = Math.sin(dLon) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
    return (((Math.atan2(y, x) * 180) / Math.PI) % 360 + 360) % 360;
  }

  function normDeg(d) {
    return ((d % 360) + 360) % 360;
  }

  const EMPTY_APT = Object.freeze({ runways: [], taxiways: [], nearest: null, activeRwy: '--', recipRwy: '--', icao: '', airportName: '' });

  // Ground height via geofs.api.getGroundAltitude (same source as the realism TerrainProbe), cached 1 s.
  const groundElevCache = { at: -1e9, val: null };
  function readGroundElevM(lla) {
    const now = performance.now();
    if (now - groundElevCache.at < 1000) return groundElevCache.val;
    groundElevCache.at = now;
    let out = null;
    try {
      const api = PAGE.geofs?.api;
      if (typeof api?.getGroundAltitude === 'function' && Array.isArray(lla)) {
        const r = api.getGroundAltitude(lla);
        out = finiteOrNull(typeof r === 'number' ? r : (Array.isArray(r?.location) ? r.location[2] : (r?.altitude ?? r?.height ?? r?.alt)));
      }
    } catch { out = null; }
    groundElevCache.val = out;
    return out;
  }

  // Real ground track from successive positions, so crosswind drift is preserved (heading != track).
  const trkHist = { lat: NaN, lon: NaN, at: 0, trk: null };
  function deriveGroundTrack(lat, lon) {
    if (lat == null || lon == null) return trkHist.trk;
    const now = performance.now();
    if (!Number.isFinite(trkHist.lat)) { trkHist.lat = lat; trkHist.lon = lon; trkHist.at = now; return null; }
    if (now - trkHist.at < 400) return trkHist.trk;
    const m = haversineNM(trkHist.lat, trkHist.lon, lat, lon) * 1852;
    if (m >= 2 && m < 2000) trkHist.trk = initialBearingDeg(trkHist.lat, trkHist.lon, lat, lon);
    else if (m < 2) trkHist.trk = null; // effectively stationary: no meaningful track
    else trkHist.trk = null;            // teleport
    trkHist.lat = lat; trkHist.lon = lon; trkHist.at = now;
    return trkHist.trk;
  }

  // GeoFS animation value gearPosition is 0 when the gear is EXTENDED and 1 when retracted, but a few aircraft differ,
  // so the "down" end stop is learned on the ground. Airborne spawns fall back to the GeoFS convention once the
  // value has sat on an end stop for 2 s (corrected automatically at the first ground contact).
  const MFD_GEAR = { ref: null, assumed: false, settleSince: 0 };
  function resolveMfdGear(raw, onGround, gsKt, nowMs) {
    if (raw == null) return null;
    if (MFD_GEAR.ref == null || MFD_GEAR.assumed) {
      if (onGround && gsKt < 50) {
        if (raw < 0.1) { MFD_GEAR.ref = 0; MFD_GEAR.assumed = false; }
        else if (raw > 0.9) { MFD_GEAR.ref = 1; MFD_GEAR.assumed = false; }
      } else if (!onGround && MFD_GEAR.ref == null) {
        if (raw < 0.05 || raw > 0.95) {
          if (!MFD_GEAR.settleSince) MFD_GEAR.settleSince = nowMs;
          if (nowMs - MFD_GEAR.settleSince >= 2000) { MFD_GEAR.ref = 0; MFD_GEAR.assumed = true; }
        } else MFD_GEAR.settleSince = 0;
      }
    }
    if (MFD_GEAR.ref == null) return null;
    const d = Math.abs(raw - MFD_GEAR.ref);
    return d < 0.1 ? 'DOWN' : d > 0.9 ? 'UP' : 'TRANS';
  }

  function resetMfdTelemetryCaches() {
    MFD_GEAR.ref = null; MFD_GEAR.assumed = false; MFD_GEAR.settleSince = 0;
    trkHist.lat = NaN; trkHist.lon = NaN; trkHist.trk = null; trkHist.at = 0;
    groundElevCache.at = -1e9; groundElevCache.val = null;
  }

  function readMfdTelemetry(ac) {
    const av = ac?.animationValue || {};
    const gav = PAGE.geofs?.animation?.values || {};
    const lla = Array.isArray(ac?.llaLocation) ? ac.llaLocation : null;
    const htr = Array.isArray(ac?.htr) ? ac.htr : null;

    const lat = lla ? finiteOrNull(lla[0]) : null;
    const lon = lla ? finiteOrNull(lla[1]) : null;
    const altM = lla ? finiteOrNull(lla[2]) : null;
    const altFt = altM != null ? altM * 3.28084 : finiteOrNull(gav.altitude);

    const aglRaw = finiteOrNull(av.altitudeAGL ?? gav.haglFeet ?? gav.altitudeAGL);
    const groundElevM = finiteOrNull(av.groundElevation ?? gav.groundElevation) ?? readGroundElevM(lla);
    const aglFt = aglRaw != null
      ? aglRaw
      : (altFt != null && groundElevM != null ? Math.max(0, altFt - groundElevM * 3.28084) : null);

    const hdgRaw = htr ? finiteOrNull(htr[0]) : finiteOrNull(gav.heading360 ?? gav.heading);
    const hdg = hdgRaw != null ? normDeg(hdgRaw) : null;
    const pitch = htr ? finiteOrNull(htr[1]) : finiteOrNull(gav.atilt);
    const roll = htr ? finiteOrNull(htr[2]) : finiteOrNull(gav.aroll);

    const iasKt = finiteOrNull(av.kias ?? gav.kias);
    const tasKt = finiteOrNull(av.ktas ?? gav.ktas);
    let gsKt = finiteOrNull(av.groundSpeedKnt ?? gav.groundSpeedKnt ?? av.groundSpeed ?? gav.groundSpeed ?? av.gs);
    if (gsKt == null && tasKt != null) gsKt = tasKt;
    const mach = finiteOrNull(av.mach ?? gav.mach);

    const trkRaw = finiteOrNull(av.track ?? gav.track ?? gav.course);
    let trk = trkRaw != null ? normDeg(trkRaw) : null;
    if (trk == null) trk = deriveGroundTrack(lat, lon);
    if (trk == null && hdg != null && (gsKt ?? 0) > 2) trk = hdg; // last resort only

    const vsFpm = finiteOrNull(gav.verticalSpeed ?? gav.climbrate ?? av.verticalSpeed ?? av.climbrate);
    const aoa = finiteOrNull(av.aoa ?? gav.aoa);
    const slip = finiteOrNull(av.slip ?? gav.slip);

    const gcRaw = av.groundContact ?? gav.groundContact;
    const groundContact = typeof gcRaw === 'boolean' ? gcRaw : (Number.isFinite(Number(gcRaw)) ? Number(gcRaw) > 0.5 : null);

    const wx = PAGE.geofs?.weather;
    const windSpd = finiteOrNull(wx?.currentWindSpeed ?? gav.windSpeed ?? av.windSpeed);
    const windDirRaw = finiteOrNull(wx?.currentWindDirection ?? gav.windDirection ?? av.windDirection);
    const windDir = windDirRaw != null ? normDeg(windDirRaw) : null;

    const throttle = finiteOrNull(av.throttle ?? gav.throttle ?? PAGE.controls?.throttle);
    const airbrake = finiteOrNull(av.airbrakesTarget ?? av.airbrake ?? gav.airbrakesTarget);
    const flaps = finiteOrNull(av.flapsPosition ?? gav.flapsPosition ?? av.flapsValue);
    const gear = finiteOrNull(av.gearPosition ?? gav.gearPosition ?? av.gearTarget);
    const brakes = finiteOrNull(av.brakes ?? gav.brakes);
    const pbRaw = av.parkingBrake ?? gav.parkingBrake ?? PAGE.controls?.parkingBrake;
    const parkBrake = typeof pbRaw === 'boolean'
      ? pbRaw
      : (pbRaw != null && pbRaw !== '' && Number.isFinite(Number(pbRaw)) ? Number(pbRaw) > 0 : null);

    const rpm = finiteOrNull(av.rpm ?? av.engineRPM ?? gav.rpm ?? av.N1 ?? gav.N1);
    const fuel = finiteOrNull(av.fuel ?? gav.fuel ?? ac?.fuel);
    const weight = finiteOrNull(ac?.totalWeight ?? ac?.weight ?? av.weight);

    const apObj = PAGE.geofs?.autopilot || null;
    const apAvailable = Boolean(apObj && typeof apObj === 'object');
    const ap = {
      available: apAvailable,
      on: apAvailable && Boolean(apObj.on),
      spd: apAvailable ? finiteOrNull(apObj.values?.speed ?? apObj.speed) : null,
      hdg: apAvailable ? finiteOrNull(apObj.values?.heading ?? apObj.heading) : null,
      alt: apAvailable ? finiteOrNull(apObj.values?.altitude ?? apObj.altitude) : null,
      vs: apAvailable ? finiteOrNull(apObj.values?.verticalSpeed ?? apObj.verticalSpeed) : null,
      mode: apAvailable && typeof apObj.mode === 'string' ? apObj.mode : null,
      canSet: apAvailable && typeof apObj.setValues === 'function',
      canToggle: apAvailable && (typeof apObj.turnOn === 'function' || typeof apObj.toggle === 'function')
    };

    const acName = String(ac?.aircraftRecord?.name || ac?.name || 'A350').trim();
    const nowMs = Date.now();
    if (MFD_FLIGHT_STATS.lastTickMs > 0) {
      const dtSec = Math.min(2.0, Math.max(0, (nowMs - MFD_FLIGHT_STATS.lastTickMs) / 1000));
      const airborneNow = groundContact === false || (aglFt != null && aglFt > 25 && (gsKt ?? 0) > 45);
      if (airborneNow) {
        MFD_FLIGHT_STATS.airborne = true;
        MFD_FLIGHT_STATS.fltSec += dtSec;
      } else if (groundContact === true && (gsKt ?? 0) < 35) {
        MFD_FLIGHT_STATS.airborne = false;
      }
      if (lat != null && lon != null && Number.isFinite(MFD_FLIGHT_STATS.prevLat) && Number.isFinite(MFD_FLIGHT_STATS.prevLon)) {
        const step = haversineNM(MFD_FLIGHT_STATS.prevLat, MFD_FLIGHT_STATS.prevLon, lat, lon);
        if (step > 0 && step < 2.0) MFD_FLIGHT_STATS.distNM += step;
      }
    }
    MFD_FLIGHT_STATS.lastTickMs = nowMs;
    if (lat != null && lon != null) {
      MFD_FLIGHT_STATS.prevLat = lat;
      MFD_FLIGHT_STATS.prevLon = lon;
    }

    return {
      lat, lon, altFt, aglFt, hdg, trk, gsKt, iasKt, tasKt, mach, vsFpm,
      pitch, roll, aoa, slip, groundContact, windSpd, windDir,
      throttle, airbrake, flaps, gear, brakes, parkBrake,
      gearState: resolveMfdGear(
        gear,
        groundContact === true || (groundContact == null && (gsKt ?? 99) < 2 && Math.abs(vsFpm ?? 0) < 100),
        gsKt ?? 0,
        nowMs
      ),
      rpm, fuel, weight, ap, acName
    };
  }

  function detectFlightPhase(t) {
    const gs = t.gsKt ?? 0;
    const vs = t.vsFpm ?? 0;
    const agl = t.aglFt;
    const onGnd = t.groundContact === true || (agl != null && agl < 20);
    if (onGnd) {
      if (gs < 35) return MFD_FLIGHT_STATS.fltSec > 30 ? 'ROLLOUT' : 'PREFLIGHT';
      return MFD_FLIGHT_STATS.fltSec > 30 && vs < 100 ? 'ROLLOUT' : 'TAKEOFF';
    }
    if (vs > 350) return (agl != null && agl < 1500) ? 'TAKEOFF' : 'CLIMB';
    if (vs < -350) return (agl != null && agl < 3500) || (t.altFt != null && t.altFt < 5000) ? 'APPROACH' : 'DESCENT';
    return 'CRUISE';
  }

  function safeApAdjust(field, delta) {
    const apObj = PAGE.geofs?.autopilot;
    if (!apObj || typeof apObj !== 'object') {
      setMfdStatus('AP API UNAVAILABLE IN GEOFS', 'warn');
      return;
    }
    const vals = apObj.values || {};
    const cur = finiteOrNull(vals[field] ?? apObj[field]);
    if (cur == null && typeof apObj.setValues !== 'function') {
      setMfdStatus(`AP ${field.toUpperCase()} READ-ONLY`, 'warn');
      return;
    }
    let next = (cur ?? 0) + delta;
    if (field === 'heading') next = normDeg(next);
    if (field === 'speed') next = clamp(Math.round(next), 100, 420);
    if (field === 'altitude') next = clamp(Math.round(next), 0, 45000);
    if (field === 'verticalSpeed') next = clamp(Math.round(next), -6000, 6000);
    try {
      if (typeof apObj.setValues === 'function') {
        const patch = {};
        patch[field] = next;
        apObj.setValues(patch);
      } else if (apObj.values && field in apObj.values) {
        apObj.values[field] = next;
      } else if (field in apObj) {
        apObj[field] = next;
      }
      setMfdStatus(`AP ${field.toUpperCase()} -> ${next}`, 'ok');
    } catch {
      setMfdStatus(`AP ${field.toUpperCase()} COMMAND FAILED`, 'warn');
    }
  }

  function safeApSetDirect(field, rawVal) {
    const num = Number(rawVal);
    if (!Number.isFinite(num)) { setMfdStatus('INVALID NUMERIC VALUE', 'warn'); return; }
    const apObj = PAGE.geofs?.autopilot;
    if (!apObj || typeof apObj !== 'object') { setMfdStatus('AP API UNAVAILABLE', 'warn'); return; }
    let next = num;
    if (field === 'heading') next = normDeg(next);
    if (field === 'speed') next = clamp(Math.round(next), 100, 420);
    if (field === 'altitude') next = clamp(Math.round(next), 0, 45000);
    if (field === 'verticalSpeed') next = clamp(Math.round(next), -6000, 6000);
    try {
      if (typeof apObj.setValues === 'function') {
        const patch = {};
        patch[field] = next;
        apObj.setValues(patch);
      } else if (apObj.values && field in apObj.values) {
        apObj.values[field] = next;
      } else if (field in apObj) {
        apObj[field] = next;
      }
      setMfdStatus(`AP ${field.toUpperCase()} SET ${next}`, 'ok');
    } catch {
      setMfdStatus(`AP ${field.toUpperCase()} COMMAND FAILED`, 'warn');
    }
  }

  function safeApToggle() {
    const apObj = PAGE.geofs?.autopilot;
    if (!apObj) { setMfdStatus('AP API UNAVAILABLE', 'warn'); return; }
    try {
      if (typeof apObj.toggle === 'function') apObj.toggle();
      else if (apObj.on && typeof apObj.turnOff === 'function') apObj.turnOff();
      else if (!apObj.on && typeof apObj.turnOn === 'function') apObj.turnOn();
      else { setMfdStatus('AP TOGGLE NOT SUPPORTED', 'warn'); return; }
      setMfdStatus(`AP ${apObj.on ? 'ENGAGED' : 'DISENGAGED'}`, apObj.on ? 'ok' : 'warn');
    } catch {
      setMfdStatus('AP TOGGLE FAILED', 'warn');
    }
  }

  function syncWaypointsFromGeoFs(silent = false) {
    const wps = readFlightPlan();
    if (!wps.length) {
      if (!silent) setMfdStatus('NO GEOFS FLIGHT PLAN FOUND', 'warn');
      return false;
    }
    MFD_STATE.waypoints = wps.map((w) => ({
      ident: w.ident.toUpperCase(),
      lat: w.lat,
      lon: w.lon,
      alt: Number.isFinite(w.alt) ? Math.round(w.alt) : null
    }));
    MFD_STATE.activeWpIdx = 0;
    if (Array.isArray(MFD_STATE.panes)) {
      MFD_STATE.panes.forEach((p) => { p.wpScroll = 0; });
    }
    saveMfdState();
    if (!silent) setMfdStatus(`IMPORTED ${wps.length} WPT(S) FROM GEOFS`, 'ok');
    return true;
  }

  // Format helpers
  const fmtNum = (v, dec = 0, suffix = '') => (v != null && Number.isFinite(v) ? `${v.toFixed(dec)}${suffix}` : '---');
  const fmtPadDeg = (v) => (v != null && Number.isFinite(v) ? `${String(Math.round(normDeg(v))).padStart(3, '0')}°` : '---');
  const fmtLatLon = (lat, lon) => {
    if (lat == null || lon == null) return '---';
    const ns = lat >= 0 ? 'N' : 'S';
    const ew = lon >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(4)}°${ns}  ${Math.abs(lon).toFixed(4)}°${ew}`;
  };
  const fmtUtcHms = (d) =>
    `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
  const fmtUtcHm = (d) =>
    `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}Z`;
  const fmtDuration = (sec) => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };

  // Single Source of Truth Hit-Registry (rebuilt on every draw pass)
  let mfdHitRegistry = [];

  function findMfdHit(x, y) {
    // Search back-to-front so dropdown menus / overlays always capture first.
    for (let i = mfdHitRegistry.length - 1; i >= 0; i--) {
      const h = mfdHitRegistry[i];
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h;
    }
    return null;
  }

  function handleMfdRegistryClick(pt) {
    const hit = findMfdHit(pt.x, pt.y);
    if (!hit) return false;
    hit.onClick?.();
    if (STATE.session?.mfd) markMfdDirty(STATE.session.mfd);
    return true;
  }

  function isPointInRect(pt, x, y, w, h) {
    return Boolean(pt && pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h);
  }

  function drawA350MFD(ctx, t, apt, hoverPos) {
    const W = MFD_CANVAS_W;
    const H = MFD_CANVAS_H;
    mfdHitRegistry = [];
    // Lazy per-frame realism snapshot (only computed when a REALISM pane is actually drawn).
    let rsSnap;
    const getRs = () => (rsSnap === undefined ? (rsSnap = realism?.getSnapshot?.() ?? null) : rsSnap);

    const reg = (id, x, y, w, h, onClick, tooltip = '') => {
      mfdHitRegistry.push({ id, x, y, w, h, onClick, tooltip });
    };

    const text = (str, x, y, color = MC.white, size = 11, weight = '500', align = 'left', mono = false) => {
      ctx.fillStyle = color;
      ctx.font = `${weight} ${size}px ${mono ? MFD_FONT_MONO : MFD_FONT_SANS}`;
      ctx.textAlign = align;
      ctx.fillText(str, x, y);
    };

    const hLine = (x1, x2, y, color = MC.hair) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, Math.round(y) + 0.5);
      ctx.lineTo(x2, Math.round(y) + 0.5);
      ctx.stroke();
    };

    const vLine = (x, y1, y2, color = MC.hair) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, y1);
      ctx.lineTo(Math.round(x) + 0.5, y2);
      ctx.stroke();
    };

    const flatBtn = (id, x, y, w, h, label, onClick, opts = {}) => {
      const {
        active = false,
        color = MC.white,
        fontSize = 10,
        weight = '500',
        align = 'center',
        borderColor = null,
        bg = null,
        mono = false,
        blocked = false,
        indicator = false
      } = opts;
      const hov = !blocked && isPointInRect(hoverPos, x, y, w, h);
      ctx.fillStyle = bg || (active ? MC.btnActive : hov ? MC.btnHover : MC.btn);
      ctx.fillRect(x, y, w, h);
      if (borderColor || hov) {
        ctx.strokeStyle = hov && !active ? MC.cyan : (borderColor || MC.hair);
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      } else {
        hLine(x, x + w, y + h - 1, MC.hair);
      }
      if (active && indicator) {
        ctx.fillStyle = MC.cyan;
        ctx.fillRect(x, y, w, 1.5);
        ctx.fillRect(x, y + h - 1.5, w, 1.5);
      }
      const tx = align === 'left' ? x + 6 : align === 'right' ? x + w - 6 : x + w * 0.5;
      text(label, tx, y + h * 0.5 + fontSize * 0.35, color, fontSize, weight, align, mono);
      if (onClick) reg(id, x, y, w, h, onClick);
    };

    const menuTab = (id, x, y, w, h, label, active, textColor, onClick, blocked = false) => {
      const hov = !blocked && isPointInRect(hoverPos, x, y, w, h);
      ctx.fillStyle = active ? MC.btnActive : hov ? MC.btnHover : MC.panel;
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = MC.hair;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      if (active) {
        ctx.fillStyle = MC.cyan;
        ctx.fillRect(x + 1, y, w - 2, 1.5);
        ctx.fillRect(x + 1, y + h - 1.5, w - 2, 1.5);
      }
      text(label, x + w * 0.5, y + h * 0.5 + 3.5, active ? textColor : (hov ? MC.white : textColor), 10, active ? '600' : '500', 'center', false);
      if (onClick) reg(id, x, y, w, h, onClick);
    };

    const editSlot = (id, x, y, w, h, label, value, onEdit, opts = {}) => {
      const { unit = '', mono = true, blocked = false, inline = false } = opts;
      const disp = value !== '' && value != null ? `${value}${unit ? ' ' + unit : ''}` : '---';
      if (inline) {
        // Horizontal row: muted label left, flat editable cyan slot right
        text(label, x + 2, y + h * 0.5 + 3.5, MC.dim, 10, '500', 'left', false);
        const bw = opts.slotW || Math.max(76, Math.round(w * 0.48));
        const bx = x + w - bw;
        const by = y + 3;
        const bh = h - 6;
        const hov = !blocked && isPointInRect(hoverPos, bx, by, bw, bh);
        ctx.fillStyle = hov ? 'rgba(51,196,255,0.14)' : 'rgba(51,196,255,0.05)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = hov ? MC.white : 'rgba(51,196,255,0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
        text(disp, bx + bw - 6, by + bh * 0.5 + 4, value ? MC.cyan : MC.amber, 11, '600', 'right', mono);
        reg(id, bx, by, bw, bh, onEdit);
        return;
      }
      // Stacked flat slot with bottom hairline (cyan border only on editable input slot)
      text(label, x + 2, y + 11, MC.dim, 10, '500', 'left', false);
      const bx = x;
      const by = y + 15;
      const bw = w;
      const bh = h - 17;
      const hov = !blocked && isPointInRect(hoverPos, bx, by, bw, bh);
      ctx.fillStyle = hov ? 'rgba(51,196,255,0.14)' : 'rgba(51,196,255,0.04)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = hov ? MC.cyan : MC.hair;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      if (!hov) {
        // Subtle cyan bottom cue for editable field without heavy box glow
        ctx.fillStyle = 'rgba(51,196,255,0.65)';
        ctx.fillRect(bx, by + bh - 1, bw, 1);
      }
      text(disp, bx + 7, by + bh * 0.5 + 4.5, value ? MC.cyan : MC.amber, 12, '600', 'left', mono);
      reg(id, bx, by, bw, bh, onEdit);
    };

    const dataRow = (x, y, w, h, label, value, color = MC.green, sub = '', divider = true) => {
      text(label, x + 2, y + h * 0.5 + 3.5, MC.dim, 10, '500', 'left', false);
      text(value, x + w - 2, y + h * 0.5 + (sub ? -1 : 3.5), value === '---' ? MC.dim : color, 12, '500', 'right', true);
      if (sub) text(sub, x + w - 2, y + h - 4, MC.dim, 9, '400', 'right', true);
      if (divider) hLine(x, x + w, y + h - 1, MC.hairDim);
    };

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = MC.bg;
    ctx.fillRect(0, 0, W, H);

    // Auto-seed waypoints once if GeoFS has a flight plan loaded
    if (!MFD_STATE.geofsSeeded && MFD_STATE.waypoints.length === 0) {
      const gWps = readFlightPlan();
      if (gWps.length > 0) {
        syncWaypointsFromGeoFs(true);
        MFD_STATE.geofsSeeded = true;
      }
    }

    const now = new Date();
    const phase = detectFlightPhase(t);
    const shortPhase =
      phase === 'PREFLIGHT' ? 'PRE'
      : phase === 'TAKEOFF' ? 'T/O'
      : phase === 'CLIMB' ? 'CLB'
      : phase === 'CRUISE' ? 'CRZ'
      : phase === 'DESCENT' ? 'DES'
      : phase === 'APPROACH' ? 'APP'
      : 'ROL';

    // Helper for shared BARO edit dialog
    const openBaroEditor = () => {
      openMfdScratchpad({
        title: `BARO (${MFD_STATE.init.baroUnit})`,
        value: MFD_STATE.init.baroVal,
        placeholder: MFD_STATE.init.baroUnit === 'hPa' ? '1013' : '29.92',
        onConfirm: (val) => {
          const n = Number(val);
          if (!Number.isFinite(n)) return 'NUMERIC VALUE REQUIRED';
          if (MFD_STATE.init.baroUnit === 'hPa' && (n < 900 || n > 1060)) return 'RANGE 900–1060 hPa';
          if (MFD_STATE.init.baroUnit === 'inHg' && (n < 26 || n > 32)) return 'RANGE 26.00–32.00 inHg';
          MFD_STATE.init.baroVal = MFD_STATE.init.baroUnit === 'hPa' ? String(Math.round(n)) : n.toFixed(2);
          saveMfdState();
          setMfdStatus(`BARO SET ${MFD_STATE.init.baroVal} ${MFD_STATE.init.baroUnit}`, 'ok');
          return null;
        }
      });
    };

    const toggleBaroUnit = () => {
      const cur = Number(MFD_STATE.init.baroVal);
      if (MFD_STATE.init.baroUnit === 'hPa') {
        MFD_STATE.init.baroUnit = 'inHg';
        if (Number.isFinite(cur)) MFD_STATE.init.baroVal = (cur * 0.02953).toFixed(2);
      } else {
        MFD_STATE.init.baroUnit = 'hPa';
        if (Number.isFinite(cur)) MFD_STATE.init.baroVal = String(Math.round(cur / 0.02953));
      }
      saveMfdState();
      setMfdStatus(`BARO UNIT ${MFD_STATE.init.baroUnit}`, 'ok');
    };

    const openRouteEditor = () => {
      openMfdScratchpad({
        title: 'FROM / TO ROUTE (e.g. UCFM/EHAM)',
        value: `${MFD_STATE.init.origin}/${MFD_STATE.init.dest}`.replace(/^\/$/, ''),
        placeholder: 'ICAO/ICAO',
        onConfirm: (val) => {
          const parts = val.toUpperCase().split(/[\/\s\-]+/).filter(Boolean);
          if (parts.length < 1 || parts.some((p) => !/^[A-Z0-9]{3,5}$/.test(p))) return 'USE FORMAT ICAO/ICAO (e.g. UCFM/EHAM)';
          MFD_STATE.init.origin = parts[0] || '';
          if (parts[1]) MFD_STATE.init.dest = parts[1];
          saveMfdState();
          setMfdStatus(`ROUTE SET ${MFD_STATE.init.origin} → ${MFD_STATE.init.dest || '----'}`, 'ok');
          return null;
        }
      });
    };

    const drawPane = (pane, pi, px, pw) => {
      const idp = (k) => `p${pi}_${k}`;
      const blocked = Boolean(pane.dropdownOpen);
      const isFms = pane.system === 'FMS 1' || pane.system === 'FMS 2';
      const pad = 10;
      const innerW = pw - pad * 2;

      // Pane background clip
      ctx.save();
      ctx.beginPath();
      ctx.rect(px, 0, pw, H);
      ctx.clip();

      ctx.fillStyle = MC.bg;
      ctx.fillRect(px, 0, pw, H);

      /* ---------- PANE HEADER BAR (0..32) ---------- */
      ctx.fillStyle = MC.panel;
      ctx.fillRect(px, 0, pw, 32);
      hLine(px, px + pw, 31, MC.hair);

      flatBtn(
        idp('sys_dd'), px + 6, 4, 88, 24,
        `${pane.system}  ▾`,
        () => { pane.dropdownOpen = !pane.dropdownOpen; },
        {
          active: pane.dropdownOpen,
          color: MC.cyan,
          fontSize: 11,
          weight: '600',
          align: 'left',
          borderColor: pane.dropdownOpen ? MC.cyan : MC.hair,
          blocked: false
        }
      );

      const paneTitle = isFms
        ? (pane.fmsTab === 'ACTIVE' ? 'ACT F-PLN' : pane.fmsTab === 'DATA' ? 'A/C STATUS' : pane.fmsTab)
        : pane.system === 'SURV' ? 'SURV / RADAR'
        : pane.system === 'FCU BKUP' ? 'BACKUP FCU'
        : pane.system === 'MONITOR' ? 'FLT MONITOR'
        : pane.system === 'REALISM' ? 'REALISM / GPWS'
        : MFD_CHECKLIST_PAGES[pane.clPageIdx].title;
      text(paneTitle, px + 102, 20, MC.white, 12, '600', 'left');

      const fltLabel = MFD_STATE.init.fltNbr || apt.icao || 'A350';
      text(fltLabel, px + pw - 118, 20, MC.green, 11, '500', 'right', true);
      text(shortPhase, px + pw - 80, 20, phase === 'PREFLIGHT' || phase === 'ROLLOUT' ? MC.cyan : MC.magenta, 10, '600', 'right', true);
      text(fmtUtcHms(now), px + pw - 8, 20, MC.dim, 11, '500', 'right', true);

      /* ---------- DENSE AIRBUS TOP MENU TABS (32..56) ---------- */
      ctx.fillStyle = MC.panelAlt;
      ctx.fillRect(px, 32, pw, 24);
      hLine(px, px + pw, 55, MC.hair);

      if (isFms) {
        const count = MFD_FMS_TABS.length;
        const tw = pw / count;
        MFD_FMS_TABS.forEach((tb, i) => {
          const tx = Math.floor(px + i * tw);
          const nextTx = i === count - 1 ? px + pw : Math.floor(px + (i + 1) * tw);
          menuTab(
            idp(`tab_${tb.k}`), tx, 32, nextTx - tx, 24, tb.l,
            pane.fmsTab === tb.k,
            pane.fmsTab === tb.k ? MC.white : MC.dim,
            () => {
              pane.fmsTab = tb.k;
              saveMfdState();
            },
            blocked
          );
        });
      } else if (pane.system === 'CHECKLIST') {
        const shortNames = ['BEF ST', 'TAXI', 'BEF TO', 'CLB', 'APPR', 'LDG', 'PARK'];
        const count = MFD_CHECKLIST_PAGES.length;
        const tw = pw / count;
        MFD_CHECKLIST_PAGES.forEach((cp, i) => {
          const doneArr = MFD_STATE.checklist[cp.id] || [];
          const allDone = doneArr.length > 0 && doneArr.every(Boolean);
          const tx = Math.floor(px + i * tw);
          const nextTx = i === count - 1 ? px + pw : Math.floor(px + (i + 1) * tw);
          menuTab(
            idp(`cl_tab_${cp.id}`), tx, 32, nextTx - tx, 24, shortNames[i] || cp.title.slice(0, 6),
            pane.clPageIdx === i,
            allDone ? MC.green : (pane.clPageIdx === i ? MC.white : MC.dim),
            () => {
              pane.clPageIdx = i;
              saveMfdState();
            },
            blocked
          );
        });
      } else if (pane.system === 'SURV') {
        menuTab(idp('surv_hdr'), px, 32, 118, 24, 'RADAR / XPDR', true, MC.white, null, blocked);
        text(`XPDR ${MFD_STATE.surv.xpdr}  |  SQK ${MFD_STATE.surv.squawk}  |  TCAS ${MFD_STATE.surv.tcas}`,
          px + pw - 10, 48, MC.green, 10, '500', 'right', true);
      } else if (pane.system === 'FCU BKUP') {
        menuTab(idp('fcu_hdr'), px, 32, 118, 24, 'AP / FCU', true, MC.white, null, blocked);
        text(t.ap.available ? (t.ap.on ? 'AP 1 ENGAGED' : 'AP 1 OFF') : 'AP READ-ONLY',
          px + pw - 10, 48, t.ap.available ? (t.ap.on ? MC.green : MC.amber) : MC.dim, 10, '500', 'right', true);
      } else if (pane.system === 'REALISM') {
        const rsH = getRs();
        menuTab(idp('rlm_hdr'), px, 32, 118, 24, 'GPWS / TCAS', true, MC.white, null, blocked);
        const rlmState = !rsH ? 'ENGINE OFFLINE' : !rsH.ready ? 'WAITING FOR DATA' : rsH.enabled ? `ACTIVE  |  ${rsH.phase}` : 'A/C NOT ENABLED';
        text(rlmState, px + pw - 10, 48, rsH && rsH.enabled ? MC.green : MC.amber, 10, '500', 'right', true);
      } else {
        menuTab(idp('mon_hdr'), px, 32, 118, 24, 'ECAM / FLT', true, MC.white, null, blocked);
        text(`FLT ${fmtDuration(MFD_FLIGHT_STATS.fltSec)}  |  ${MFD_FLIGHT_STATS.distNM.toFixed(1)} NM`,
          px + pw - 10, 48, MC.green, 10, '500', 'right', true);
      }

      /* ---------- PANE CONTENT BODY (60..606) ---------- */
      const Y0 = 62;

      if (isFms && pane.fmsTab === 'ACTIVE') {
        // Dense route & telemetry header strip (flat surface + hairlines)
        const fromTxt = MFD_STATE.init.origin || apt.icao || '----';
        const toTxt = MFD_STATE.init.dest || '----';
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 62);
        hLine(px, px + pw, Y0 + 57, MC.hair);

        text('POSITION', px + pad, Y0 + 9, MC.dim, 9, '500');
        text(fmtLatLon(t.lat, t.lon), px + pad, Y0 + 23, t.lat != null ? MC.green : MC.dim, 11, '500', 'left', true);

        text('HDG/TRK', px + 216, Y0 + 9, MC.dim, 9, '500');
        text(`${fmtPadDeg(t.hdg)}/${fmtPadDeg(t.trk)}`, px + 216, Y0 + 23, t.hdg != null ? MC.green : MC.dim, 11, '500', 'left', true);

        text('ALT', px + 318, Y0 + 9, MC.dim, 9, '500');
        text(t.altFt != null ? `${Math.round(t.altFt)}` : '---', px + 318, Y0 + 23, t.altFt != null ? MC.green : MC.dim, 11, '500', 'left', true);

        text('GS', px + 390, Y0 + 9, MC.dim, 9, '500');
        text(t.gsKt != null ? `${Math.round(t.gsKt)}KT` : '---', px + 390, Y0 + 23, t.gsKt != null ? MC.green : MC.dim, 11, '500', 'left', true);

        text('V/S', px + 448, Y0 + 9, MC.dim, 9, '500');
        text(t.vsFpm != null ? `${t.vsFpm >= 0 ? '+' : ''}${Math.round(t.vsFpm)}` : '---',
          px + 448, Y0 + 23, Math.abs(t.vsFpm ?? 0) > 3000 ? MC.amber : (t.vsFpm != null ? MC.green : MC.dim), 11, '500', 'left', true);

        hLine(px + pad, px + pw - pad, Y0 + 29, MC.hairDim);
        text('FROM / TO', px + pad, Y0 + 47, MC.dim, 10, '500');
        flatBtn(idp('fpln_ft'), px + 76, Y0 + 34, 152, 20, `${fromTxt} → ${toTxt}`, openRouteEditor, {
          color: MC.cyan, fontSize: 11, weight: '600', mono: true, borderColor: 'rgba(51,196,255,0.55)', bg: 'rgba(51,196,255,0.05)', blocked
        });
        flatBtn(idp('fpln_sync'), px + pw - pad - 126, Y0 + 34, 126, 20, 'SYNC GEOFS PLAN', () => syncWaypointsFromGeoFs(false), {
          color: MC.cyan, fontSize: 10, blocked
        });

        // Waypoint table (flat rows + 1px hairlines, 8 visible rows)
        const ty = Y0 + 62;
        const rowH = 40;
        const maxRows = 8;
        const headerH = 22;
        const th = headerH + maxRows * rowH;

        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, ty, pw, th);
        ctx.fillStyle = '#111822';
        ctx.fillRect(px, ty, pw, headerH);
        hLine(px, px + pw, ty + headerH, MC.hair);

        text('STS', px + 10, ty + 14, MC.dim, 10, '600');
        text('IDENT', px + 46, ty + 14, MC.dim, 10, '600');
        text('ALT', px + 196, ty + 14, MC.dim, 10, '600', 'right');
        text('DIST', px + 252, ty + 14, MC.dim, 10, '600', 'right');
        text('BRG', px + 298, ty + 14, MC.dim, 10, '600', 'right');
        text('ETE/ETA', px + 382, ty + 14, MC.dim, 10, '600', 'right');
        text('ACT', px + pw - 14, ty + 14, MC.dim, 10, '600', 'right');

        const wps = MFD_STATE.waypoints;
        const maxScroll = Math.max(0, wps.length - maxRows);
        pane.wpScroll = clamp(pane.wpScroll, 0, maxScroll);
        const activeIdx = clamp(MFD_STATE.activeWpIdx, 0, Math.max(0, wps.length - 1));
        MFD_STATE.activeWpIdx = activeIdx;

        let totalRemNM = 0;
        let activeLegNM = 0;
        let activeBrg = null;
        const legInfo = [];
        for (let i = 0; i < wps.length; i++) {
          const w = wps[i];
          let legNM = null;
          let brg = null;
          if (i < activeIdx) {
            legNM = 0;
          } else if (i === activeIdx) {
            if (t.lat != null && t.lon != null) {
              legNM = haversineNM(t.lat, t.lon, w.lat, w.lon);
              brg = initialBearingDeg(t.lat, t.lon, w.lat, w.lon);
              activeLegNM = legNM;
              activeBrg = brg;
              totalRemNM += legNM;
            }
          } else {
            const prev = wps[i - 1];
            legNM = haversineNM(prev.lat, prev.lon, w.lat, w.lon);
            brg = initialBearingDeg(prev.lat, prev.lon, w.lat, w.lon);
            totalRemNM += legNM;
          }
          legInfo.push({ legNM, brg, cumNM: totalRemNM });
        }

        if (wps.length === 0) {
          text('NO WAYPOINTS LOADED', px + pw * 0.5, ty + 140, MC.amber, 13, '600', 'center');
          text('Use "+ ADD WPT" or "SYNC GEOFS PLAN" to build active route.', px + pw * 0.5, ty + 162, MC.dim, 11, '400', 'center');
        } else {
          for (let r = 0; r < maxRows; r++) {
            const idx = pane.wpScroll + r;
            if (idx >= wps.length) break;
            const w = wps[idx];
            const li = legInfo[idx];
            const ry = ty + headerH + r * rowH;
            const isAct = idx === activeIdx;
            const isPast = idx < activeIdx;

            if (isAct) {
              ctx.fillStyle = 'rgba(38,217,98,0.08)';
              ctx.fillRect(px, ry, pw, rowH);
              ctx.fillStyle = MC.green;
              ctx.fillRect(px, ry, 2, rowH);
            }
            hLine(px, px + pw, ry + rowH - 1, MC.hairDim);

            text(isAct ? 'ACT' : isPast ? 'PST' : `W${idx + 1}`, px + 10, ry + 18, isAct ? MC.green : isPast ? MC.dim : MC.cyan, 10, '600', 'left', true);
            text(w.ident, px + 46, ry + 17, isAct ? MC.green : isPast ? MC.dim : MC.white, 12, '600', 'left', true);
            text(`${w.lat.toFixed(2)}° ${w.lon.toFixed(2)}°`, px + 46, ry + 32, MC.dim, 9, '400', 'left', true);

            text(w.alt != null ? String(Math.round(w.alt)) : '---', px + 196, ry + 24, isAct ? MC.magenta : MC.white, 11, '500', 'right', true);
            text(li.legNM != null && !isPast ? `${li.legNM.toFixed(1)}` : '---', px + 252, ry + 24, isAct ? MC.green : MC.white, 11, '500', 'right', true);
            text(li.brg != null && !isPast ? fmtPadDeg(li.brg) : '---', px + 298, ry + 24, isAct ? MC.green : MC.white, 11, '500', 'right', true);

            let eteStr = '---';
            if (!isPast && li.cumNM != null && t.gsKt != null && t.gsKt >= 35) {
              const hrs = li.cumNM / t.gsKt;
              const mins = Math.round(hrs * 60);
              const eta = new Date(now.getTime() + hrs * 3600000);
              eteStr = `${mins}m/${fmtUtcHm(eta).slice(0, 4)}`;
            }
            text(eteStr, px + 382, ry + 24, isAct ? MC.green : MC.dim, 10, '500', 'right', true);

            flatBtn(idp(`wp_dir_${idx}`), px + 392, ry + 9, 54, 22, isAct ? 'ACT' : 'DIR', () => {
              MFD_STATE.activeWpIdx = idx;
              saveMfdState();
              setMfdStatus(`DIR TO ${w.ident}`, 'ok');
            }, { active: isAct, color: isAct ? MC.green : MC.cyan, fontSize: 10, blocked });

            flatBtn(idp(`wp_del_${idx}`), px + 452, ry + 9, 48, 22, 'DEL', () => {
              MFD_STATE.waypoints.splice(idx, 1);
              if (MFD_STATE.activeWpIdx >= MFD_STATE.waypoints.length) MFD_STATE.activeWpIdx = Math.max(0, MFD_STATE.waypoints.length - 1);
              saveMfdState();
              setMfdStatus(`REMOVED ${w.ident}`, 'info');
            }, { color: MC.amber, fontSize: 10, blocked });
          }
        }
        hLine(px, px + pw, ty + th, MC.hair);

        // Action bar
        const abY = ty + th + 8;
        flatBtn(idp('wp_add'), px + pad, abY, 104, 28, '+ ADD WPT', () => {
          openMfdScratchpad({
            title: 'ADD WAYPOINT: IDENT, LAT, LON, ALT(optional)',
            value: '',
            placeholder: 'e.g. BERAM, 43.12, 74.55, 12000',
            onConfirm: (val) => {
              const parts = val.split(/[,\s]+/).filter(Boolean);
              if (parts.length < 3) return 'ENTER: IDENT, LAT, LON [, ALT]';
              const ident = parts[0].toUpperCase().slice(0, 8);
              const lat = Number(parts[1]);
              const lon = Number(parts[2]);
              const alt = parts[3] != null ? Number(parts[3]) : null;
              if (!Number.isFinite(lat) || lat < -90 || lat > 90) return 'INVALID LAT (-90..90)';
              if (!Number.isFinite(lon) || lon < -180 || lon > 180) return 'INVALID LON (-180..180)';
              if (alt !== null && !Number.isFinite(alt)) return 'INVALID ALT';
              MFD_STATE.waypoints.push({ ident, lat, lon, alt: alt != null ? Math.round(alt) : null });
              saveMfdState();
              setMfdStatus(`ADDED ${ident} (${lat.toFixed(3)}, ${lon.toFixed(3)})`, 'ok');
              return null;
            }
          });
        }, { color: MC.cyan, fontSize: 10, borderColor: 'rgba(51,196,255,0.55)', blocked });

        flatBtn(idp('wp_clr'), px + pad + 110, abY, 72, 28, 'CLR PLN', () => {
          MFD_STATE.waypoints = [];
          MFD_STATE.activeWpIdx = 0;
          MFD_STATE.panes.forEach((p) => { p.wpScroll = 0; });
          saveMfdState();
          setMfdStatus('FLIGHT PLAN CLEARED', 'warn');
        }, { color: MC.amber, fontSize: 10, blocked });

        flatBtn(idp('wp_up'), px + pad + 188, abY, 34, 28, '▲', () => { pane.wpScroll = Math.max(0, pane.wpScroll - 1); }, { fontSize: 11, blocked });
        flatBtn(idp('wp_dn'), px + pad + 226, abY, 34, 28, '▼', () => { pane.wpScroll = Math.min(maxScroll, pane.wpScroll + 1); }, { fontSize: 11, blocked });

        text(`REM ${wps.length > 0 && t.lat != null ? `${totalRemNM.toFixed(1)} NM` : '---'}`, px + pw - pad, abY + 12, MC.green, 11, '500', 'right', true);
        text(`BRG ${activeBrg != null ? fmtPadDeg(activeBrg) : '---'}  |  ${wps.length} WPT`, px + pw - pad, abY + 26, MC.dim, 9, '500', 'right', true);

        // Compact schematic leg bar
        const rbY = abY + 38;
        ctx.fillStyle = MC.panelAlt;
        ctx.fillRect(px, rbY, pw, 96);
        hLine(px, px + pw, rbY, MC.hair);
        text('LATERAL ROUTE PROFILE', px + pad, rbY + 16, MC.dim, 9, '500');
        const lineX0 = px + 36;
        const lineX1 = px + pw - 36;
        const lineY = rbY + 48;
        ctx.strokeStyle = MC.hair;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(lineX0, lineY); ctx.lineTo(lineX1, lineY); ctx.stroke();

        const chain = [{ ident: 'A/C', act: true }, ...wps.slice(activeIdx, activeIdx + 5).map((w, k) => ({ ident: w.ident, act: false, next: k === 0 }))];
        const segCount = Math.max(1, chain.length - 1);
        chain.forEach((nd, i) => {
          const nx = lineX0 + (i / segCount) * (lineX1 - lineX0);
          if (i === 1) {
            ctx.strokeStyle = MC.green;
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(lineX0, lineY); ctx.lineTo(nx, lineY); ctx.stroke();
          }
          ctx.fillStyle = nd.act ? MC.magenta : nd.next ? MC.green : MC.cyan;
          ctx.beginPath(); ctx.arc(nx, lineY, nd.act ? 5 : 4, 0, Math.PI * 2); ctx.fill();
          text(nd.ident, nx, lineY + 18, nd.act ? MC.magenta : nd.next ? MC.green : MC.white, 10, '500', 'center', true);
        });
        if (wps.length > activeIdx && activeLegNM > 0) {
          text(`${activeLegNM.toFixed(1)} NM`, (lineX0 + lineX0 + (lineX1 - lineX0) / segCount) * 0.5, lineY - 10, MC.green, 10, '500', 'center', true);
        }

      } else if (isFms && pane.fmsTab === 'POSITION') {
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);
        text('POSITION MONITOR', px + pad, Y0 + 16, MC.white, 13, '600');
        text('ADIRS / GNSS LIVE', px + pw - pad, Y0 + 16, MC.green, 10, '500', 'right', true);
        hLine(px, px + pw, Y0 + 26, MC.hair);

        const posRows = [
          ['FMS 1 / MIX IRS', fmtLatLon(t.lat, t.lon), MC.green],
          ['GNSS 1 (GPS)', fmtLatLon(t.lat, t.lon), MC.green],
          ['GNSS 2 (GPS)', fmtLatLon(t.lat, t.lon), MC.green],
          ['TRUE / MAG HDG', fmtPadDeg(t.hdg), MC.green],
          ['TRACK (TRK)', fmtPadDeg(t.trk), MC.green],
          ['GROUND SPEED', t.gsKt != null ? `${Math.round(t.gsKt)} KT` : '---', MC.green],
          ['MSL / RADIO ALT', `${fmtNum(t.altFt, 0, ' FT')} / ${fmtNum(t.aglFt, 0, ' FT')}`, MC.green],
          ['VERTICAL SPEED', t.vsFpm != null ? `${t.vsFpm >= 0 ? '+' : ''}${Math.round(t.vsFpm)} FPM` : '---', Math.abs(t.vsFpm ?? 0) > 3000 ? MC.amber : MC.green],
          ['WIND VECTOR', t.windSpd != null && t.windDir != null ? `${fmtPadDeg(t.windDir)} / ${Math.round(t.windSpd)} KT` : '---', MC.cyan]
        ];
        posRows.forEach(([k, v, col], i) => {
          dataRow(px + pad, Y0 + 34 + i * 32, innerW, 32, k, v, col);
        });

        // Nearest airport section
        const ny = Y0 + 332;
        hLine(px, px + pw, ny, MC.hair);
        text('NEAREST AERODROME', px + pad, ny + 18, MC.dim, 10, '600');
        dataRow(px + pad, ny + 26, innerW, 30, 'ICAO / NAME', apt.icao ? `${apt.icao} · ${(apt.airportName || '').slice(0, 24).toUpperCase()}` : '---', MC.cyan);
        dataRow(px + pad, ny + 56, innerW, 30, 'ACTIVE / RECIP RWY', `${apt.activeRwy || '--'} / ${apt.recipRwy || '--'}`, MC.green);
        dataRow(px + pad, ny + 86, innerW, 30, 'RUNWAY LENGTH', apt.nearest?.length ? `${Math.round(apt.nearest.length)} M` : '---', MC.white);

        // Baro reference editable row
        const by = ny + 128;
        hLine(px, px + pw, by, MC.hair);
        editSlot(idp('pos_baro'), px + pad, by + 10, 280, 32, `BARO REF (${MFD_STATE.init.baroUnit})`, MFD_STATE.init.baroVal, openBaroEditor, { inline: true, slotW: 110, blocked });
        flatBtn(idp('pos_baro_unit'), px + pw - pad - 150, by + 14, 150, 24, `UNIT: ${MFD_STATE.init.baroUnit} ⇄`, toggleBaroUnit, { color: MC.cyan, fontSize: 10, blocked });

        text(`UTC ${fmtUtcHms(now)}  |  FLT TIME ${fmtDuration(MFD_FLIGHT_STATS.fltSec)}  |  DIST ${MFD_FLIGHT_STATS.distNM.toFixed(1)} NM`,
          px + pad, by + 64, MC.dim, 10, '500', 'left', true);

      } else if (isFms && pane.fmsTab === 'SEC INDEX') {
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);
        text('SEC F-PLN INDEX', px + pad, Y0 + 16, MC.white, 13, '600');
        text(MFD_STATE.secPlan.waypoints.length > 0 ? 'SEC LOADED' : 'EMPTY', px + pw - pad, Y0 + 16,
          MFD_STATE.secPlan.waypoints.length > 0 ? MC.green : MC.dim, 10, '500', 'right', true);
        hLine(px, px + pw, Y0 + 26, MC.hair);

        const sec = MFD_STATE.secPlan;
        const actRoute = `${MFD_STATE.init.origin || apt.icao || '----'} → ${MFD_STATE.init.dest || '----'}`;
        const secRoute = `${sec.origin || '----'} → ${sec.dest || '----'}`;

        dataRow(px + pad, Y0 + 36, innerW, 34, 'ACTIVE ROUTE', actRoute, MC.green, `${MFD_STATE.waypoints.length} WAYPOINTS`);
        dataRow(px + pad, Y0 + 70, innerW, 34, 'SECONDARY ROUTE', secRoute, sec.waypoints.length > 0 ? MC.white : MC.dim, `${sec.waypoints.length} WAYPOINTS`);
        dataRow(px + pad, Y0 + 104, innerW, 34, 'CRZ FL / COST IDX', `${MFD_STATE.init.crzFl || '---'} / ${MFD_STATE.init.costIdx || '---'}`, MC.cyan);

        // Quick-action buttons (flat slate)
        const sy = Y0 + 156;
        text('SECONDARY PLAN OPERATIONS', px + pad, sy + 12, MC.dim, 10, '600');
        hLine(px + pad, px + pw - pad, sy + 20, MC.hairDim);

        flatBtn(idp('sec_copy'), px + pad, sy + 32, innerW, 34, 'COPY ACTIVE  →  SECONDARY', () => {
          MFD_STATE.secPlan = {
            origin: MFD_STATE.init.origin || apt.icao || '',
            dest: MFD_STATE.init.dest || '',
            waypoints: MFD_STATE.waypoints.map((w) => ({ ...w }))
          };
          saveMfdState();
          setMfdStatus(`COPIED ${MFD_STATE.secPlan.waypoints.length} WPT(S) TO SEC`, 'ok');
        }, { color: MC.cyan, fontSize: 11, borderColor: 'rgba(51,196,255,0.45)', blocked });

        flatBtn(idp('sec_swap'), px + pad, sy + 74, innerW, 34, 'SWAP ACTIVE  ⇄  SECONDARY', () => {
          if (MFD_STATE.secPlan.waypoints.length === 0 && !MFD_STATE.secPlan.origin) {
            setMfdStatus('SEC F-PLN IS EMPTY', 'warn');
            return;
          }
          const prevAct = {
            origin: MFD_STATE.init.origin,
            dest: MFD_STATE.init.dest,
            waypoints: MFD_STATE.waypoints.map((w) => ({ ...w }))
          };
          MFD_STATE.init.origin = MFD_STATE.secPlan.origin;
          MFD_STATE.init.dest = MFD_STATE.secPlan.dest;
          MFD_STATE.waypoints = MFD_STATE.secPlan.waypoints.map((w) => ({ ...w }));
          MFD_STATE.secPlan = prevAct;
          MFD_STATE.activeWpIdx = 0;
          MFD_STATE.panes.forEach((p) => { p.wpScroll = 0; });
          saveMfdState();
          setMfdStatus('SWAPPED ACTIVE & SEC F-PLN', 'ok');
        }, { color: MC.amber, fontSize: 11, blocked });

        flatBtn(idp('sec_del'), px + pad, sy + 116, innerW, 34, 'DELETE SECONDARY PLAN', () => {
          MFD_STATE.secPlan = { origin: '', dest: '', waypoints: [] };
          saveMfdState();
          setMfdStatus('SECONDARY F-PLN DELETED', 'warn');
        }, { color: MC.red, fontSize: 11, blocked });

        // Quick jump links matching Airbus SEC INDEX
        const jy = sy + 178;
        text('QUICK ACCESS', px + pad, jy + 12, MC.dim, 10, '600');
        hLine(px + pad, px + pw - pad, jy + 20, MC.hairDim);
        const bw = (innerW - 12) / 2;
        flatBtn(idp('sec_go_init'), px + pad, jy + 32, bw, 30, '‹  INIT', () => { pane.fmsTab = 'INIT'; saveMfdState(); }, { color: MC.cyan, fontSize: 11, blocked });
        flatBtn(idp('sec_go_fpln'), px + pad + bw + 12, jy + 32, bw, 30, 'F-PLN  ›', () => { pane.fmsTab = 'ACTIVE'; saveMfdState(); }, { color: MC.cyan, fontSize: 11, blocked });
        flatBtn(idp('sec_go_perf'), px + pad, jy + 70, bw, 30, '‹  PERF', () => { pane.fmsTab = 'PERF'; saveMfdState(); }, { color: MC.cyan, fontSize: 11, blocked });
        flatBtn(idp('sec_go_data'), px + pad + bw + 12, jy + 70, bw, 30, 'DATA  ›', () => { pane.fmsTab = 'DATA'; saveMfdState(); }, { color: MC.cyan, fontSize: 11, blocked });

      } else if (isFms && pane.fmsTab === 'DATA') {
        // Authentic Airbus A350 DATA / A/C STATUS page
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);
        text('DATA / STATUS', px + pad, Y0 + 16, MC.white, 13, '600');
        text('A350-941', px + pw - pad, Y0 + 16, MC.green, 12, '600', 'right', true);
        hLine(px, px + pw, Y0 + 26, MC.hair);

        const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
        const navCycle = `${String(now.getUTCFullYear()).slice(-2)}${monthNames[now.getUTCMonth()]}-LIVE`;

        dataRow(px + pad, Y0 + 32, innerW, 28, 'AIRCRAFT TYPE', t.acName.slice(0, 20).toUpperCase(), MC.green);
        dataRow(px + pad, Y0 + 60, innerW, 28, 'ENGINE MODEL', 'TRENT XWB-84', MC.green);
        dataRow(px + pad, Y0 + 88, innerW, 28, 'IDLE / PERF FACTOR', '+0.0 / +0.0', MC.green);
        dataRow(px + pad, Y0 + 116, innerW, 28, 'NAV DATABASE', `GEOFS ${navCycle}`, MC.green);

        const ey = Y0 + 158;
        hLine(px, px + pw, ey, MC.hair);
        text('ACTIVE FLIGHT IDENT', px + pad, ey + 18, MC.dim, 10, '600');
        const halfW = (innerW - 12) / 2;
        const quickFields = [
          ['fltNbr', 'FLT NBR', 'e.g. AFR123'],
          ['crzFl', 'CRZ FL', 'e.g. FL360'],
          ['origin', 'ORIGIN ICAO', 'e.g. UCFM'],
          ['dest', 'DEST ICAO', 'e.g. EHAM']
        ];
        quickFields.forEach(([key, label, ph], i) => {
          const fx = px + pad + (i % 2) * (halfW + 12);
          const fy = ey + 26 + Math.floor(i / 2) * 46;
          editSlot(idp(`data_${key}`), fx, fy, halfW, 40, label, MFD_STATE.init[key], () => {
            openMfdScratchpad({
              title: label,
              value: MFD_STATE.init[key],
              placeholder: ph,
              onConfirm: (val) => {
                MFD_STATE.init[key] = val.trim().toUpperCase();
                saveMfdState();
                setMfdStatus(`${label} SET TO ${MFD_STATE.init[key] || '---'}`, 'ok');
                return null;
              }
            });
          }, { blocked });
        });

        const ly = ey + 132;
        hLine(px, px + pw, ly, MC.hair);
        text('LIVE TELEMETRY & STORED ELEMENTS', px + pad, ly + 18, MC.dim, 10, '600');
        dataRow(px + pad, ly + 26, innerW, 26, 'NEAREST ARPT', apt.icao || '---', MC.cyan);
        dataRow(px + pad, ly + 52, innerW, 26, 'LIVE FUEL', t.fuel != null ? fmtNum(t.fuel, 1) : '---', MC.green);
        dataRow(px + pad, ly + 78, innerW, 26, 'LIVE WEIGHT', t.weight != null ? fmtNum(t.weight, 0) : '---', MC.green);
        dataRow(px + pad, ly + 104, innerW, 26, 'ALT / GS / HDG', `${fmtNum(t.altFt, 0)} FT / ${fmtNum(t.gsKt, 0)} KT / ${fmtPadDeg(t.hdg)}`, MC.green);
        dataRow(px + pad, ly + 130, innerW, 26, 'STORED WAYPOINTS', String(MFD_STATE.waypoints.length), MC.white);
        dataRow(px + pad, ly + 156, innerW, 26, 'SEC WAYPOINTS', String(MFD_STATE.secPlan.waypoints.length), MC.white);
        dataRow(px + pad, ly + 182, innerW, 26, 'RUNWAYS IN RANGE', String((apt.runways || []).length), MC.white, '', false);

      } else if (isFms && pane.fmsTab === 'INIT') {
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);
        text('INIT / FLIGHT PREP', px + pad, Y0 + 16, MC.white, 13, '600');
        text('CYAN = EDITABLE', px + pw - pad, Y0 + 16, MC.cyan, 10, '500', 'right');
        hLine(px, px + pw, Y0 + 26, MC.hair);

        const colW = (innerW - 12) / 2;
        const fields = [
          ['fltNbr', 'FLT NBR', 'e.g. AFR123', ''],
          ['origin', 'ORIGIN ICAO', 'e.g. UCFM', ''],
          ['dest', 'DEST ICAO', 'e.g. EHAM', ''],
          ['altn', 'ALTN ICAO', 'e.g. EDDK', ''],
          ['crzFl', 'CRZ FL', 'e.g. FL360', ''],
          ['costIdx', 'COST INDEX', '0 - 999', ''],
          ['zfw', 'ZFW (TONNES)', 'e.g. 182.5', 'T'],
          ['blockFuel', 'BLOCK FUEL (T)', 'e.g. 54.0', 'T'],
          ['reserve', 'RESERVE (T)', 'e.g. 5.5', 'T']
        ];
        fields.forEach(([key, label, ph, unit], i) => {
          const fx = px + pad + (i % 2) * (colW + 12);
          const fy = Y0 + 36 + Math.floor(i / 2) * 52;
          editSlot(idp(`init_${key}`), fx, fy, colW, 44, label, MFD_STATE.init[key], () => {
            openMfdScratchpad({
              title: label,
              value: MFD_STATE.init[key],
              placeholder: ph,
              onConfirm: (val) => {
                MFD_STATE.init[key] = val.trim().toUpperCase();
                saveMfdState();
                setMfdStatus(`${label} SET TO ${MFD_STATE.init[key] || '---'}`, 'ok');
                return null;
              }
            });
          }, { unit, blocked });
        });

        // BARO field right beside RESERVE
        const baroX = px + pad + colW + 12;
        const baroY = Y0 + 36 + 4 * 52;
        editSlot(idp('init_baro'), baroX, baroY, colW, 44, `BARO (${MFD_STATE.init.baroUnit})`, MFD_STATE.init.baroVal, openBaroEditor, { blocked });

        flatBtn(idp('init_baro_unit'), px + pad, baroY + 58, colW, 28, `BARO UNIT: ${MFD_STATE.init.baroUnit} ⇄`, toggleBaroUnit, { color: MC.cyan, fontSize: 10, blocked });
        flatBtn(idp('init_route_dlg'), px + pad + colW + 12, baroY + 58, colW, 28, 'SET FROM / TO ROUTE', openRouteEditor, { color: MC.cyan, fontSize: 10, blocked });

        // Compact live telemetry footer
        const ty = baroY + 102;
        hLine(px, px + pw, ty, MC.hair);
        text('LIVE GEOFS READOUTS', px + pad, ty + 18, MC.dim, 10, '600');
        dataRow(px + pad, ty + 26, innerW, 26, 'POSITION', fmtLatLon(t.lat, t.lon), MC.green);
        dataRow(px + pad, ty + 52, innerW, 26, 'MSL / AGL', `${fmtNum(t.altFt, 0)} FT / ${fmtNum(t.aglFt, 0)} FT`, MC.green);
        dataRow(px + pad, ty + 78, innerW, 26, 'FUEL / WEIGHT', `${t.fuel != null ? fmtNum(t.fuel, 1) : '---'} / ${t.weight != null ? fmtNum(t.weight, 0) : '---'}`, MC.green);
        dataRow(px + pad, ty + 104, innerW, 26, 'NEAREST ARPT', apt.icao || '---', MC.cyan, '', false);

      } else if (isFms && pane.fmsTab === 'PERF') {
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);

        // Compact phase strip
        const phases = ['PRE', 'T/O', 'CLB', 'CRZ', 'DES', 'APP', 'ROL'];
        const fullPhases = ['PREFLIGHT', 'TAKEOFF', 'CLIMB', 'CRUISE', 'DESCENT', 'APPROACH', 'ROLLOUT'];
        const pbw = (innerW - (phases.length - 1) * 3) / phases.length;
        phases.forEach((p, i) => {
          const ppx = px + pad + i * (pbw + 3);
          const act = fullPhases[i] === phase;
          ctx.fillStyle = act ? 'rgba(38,217,98,0.16)' : MC.panelAlt;
          ctx.fillRect(ppx, Y0 + 4, pbw, 20);
          if (act) {
            ctx.fillStyle = MC.green;
            ctx.fillRect(ppx, Y0 + 22.5, pbw, 1.5);
          } else {
            hLine(ppx, ppx + pbw, Y0 + 23, MC.hairDim);
          }
          text(p, ppx + pbw * 0.5, Y0 + 18, act ? MC.green : MC.dim, 10, act ? '600' : '500', 'center');
        });

        const ly = Y0 + 34;
        text('V-SPEEDS & TAKEOFF PERF (CYAN = EDITABLE)', px + pad, ly + 11, MC.dim, 10, '600');
        const colW = (innerW - 12) / 2;
        const perfFields = [
          ['v1', 'V1', '142', 'KT'],
          ['vr', 'VR', '147', 'KT'],
          ['v2', 'V2', '153', 'KT'],
          ['vapp', 'VAPP', '140', 'KT'],
          ['transAlt', 'TRANS ALT', '10000', 'FT'],
          ['flexTemp', 'FLEX TEMP', '54', '°C']
        ];
        perfFields.forEach(([key, label, ph, unit], i) => {
          const fx = px + pad + (i % 2) * (colW + 12);
          const fy = ly + 18 + Math.floor(i / 2) * 44;
          editSlot(idp(`perf_${key}`), fx, fy, colW, 38, label, MFD_STATE.perf[key], () => {
            openMfdScratchpad({
              title: `${label} (${unit})`,
              value: MFD_STATE.perf[key],
              placeholder: ph,
              onConfirm: (val) => {
                const n = Number(val);
                if (!Number.isFinite(n)) return 'NUMERIC VALUE REQUIRED';
                if (key === 'v1' || key === 'vr') {
                  if (n < 0 || n > 400) return 'RANGE 0-400 KT';
                  const r = applyVSpeedEdit(key, n);
                  if (typeof r === 'string') return r;
                  setMfdStatus(r.applied ? `${label} SET ${Math.round(n)} ${unit}` : `${label} SAVED - APPLIES WHEN TELEMETRY READY`, r.applied ? 'ok' : 'warn');
                  return null;
                }
                MFD_STATE.perf[key] = String(Math.round(n));
                saveMfdState();
                setMfdStatus(`${label} SET ${MFD_STATE.perf[key]} ${unit}`, 'ok');
                return null;
              }
            });
          }, { unit, blocked });
        });

        // Reference speeds (flat hairline row)
        const refY = ly + 158;
        hLine(px, px + pw, refY, MC.hair);
        const v2Num = Number(MFD_STATE.perf.v2);
        const vappNum = Number(MFD_STATE.perf.vapp);
        const refs = [
          ['GD', Number.isFinite(v2Num) ? `${Math.round(v2Num + 65)}` : '---', MC.green],
          ['S-SPD', Number.isFinite(v2Num) ? `${Math.round(v2Num + 35)}` : '---', MC.green],
          ['F-SPD', Number.isFinite(v2Num) ? `${Math.round(v2Num + 15)}` : '---', MC.green],
          ['VLS', Number.isFinite(vappNum) ? `${Math.round(vappNum - 5)}` : '---', MC.amber]
        ];
        const rw = innerW / 4;
        refs.forEach(([k, v, col], i) => {
          const rx = px + pad + i * rw;
          text(k, rx + rw * 0.5, refY + 16, MC.dim, 9, '500', 'center');
          text(`${v} KT`, rx + rw * 0.5, refY + 32, col, 12, '500', 'center', true);
          if (i > 0) vLine(rx, refY + 4, refY + 36, MC.hairDim);
        });

        // Live AP / FCU controls
        const ay = refY + 46;
        hLine(px, px + pw, ay, MC.hair);
        text('LIVE AP / FCU CONTROL', px + pad, ay + 20, MC.white, 11, '600');
        flatBtn(idp('perf_ap_tog'), px + pw - pad - 118, ay + 6, 118, 22, t.ap.on ? 'AP: ENGAGED' : 'AP: OFF', safeApToggle, {
          active: t.ap.on, color: t.ap.available ? (t.ap.on ? MC.green : MC.amber) : MC.dim, fontSize: 10, indicator: true, blocked
        });

        const apRows = [
          { k: 'speed', label: 'SPD (KT)', val: t.ap.spd, step: 5 },
          { k: 'heading', label: 'HDG (°)', val: t.ap.hdg, step: 5 },
          { k: 'altitude', label: 'ALT (FT)', val: t.ap.alt, step: 500 },
          { k: 'verticalSpeed', label: 'V/S (FPM)', val: t.ap.vs, step: 100 }
        ];
        apRows.forEach((row, i) => {
          const ry = ay + 36 + i * 54;
          hLine(px + pad, px + pw - pad, ry + 53, MC.hairDim);
          text(row.label, px + pad, ry + 18, MC.dim, 10, '500');
          text(row.val != null ? (row.k === 'heading' ? fmtPadDeg(row.val) : String(Math.round(row.val))) : '---',
            px + pad, ry + 40, row.val != null ? MC.cyan : MC.dim, 14, '600', 'left', true);

          flatBtn(idp(`ap_m_${row.k}`), px + pw - pad - 186, ry + 14, 58, 26, `−${row.step}`, () => safeApAdjust(row.k, -row.step), { color: MC.cyan, fontSize: 10, blocked });
          flatBtn(idp(`ap_s_${row.k}`), px + pw - pad - 122, ry + 14, 58, 26, 'SET', () => {
            openMfdScratchpad({
              title: `SET AP ${row.label}`,
              value: row.val != null ? String(Math.round(row.val)) : '',
              placeholder: 'ENTER VALUE',
              onConfirm: (val) => { safeApSetDirect(row.k, val); return null; }
            });
          }, { color: MC.magenta, fontSize: 10, blocked });
          flatBtn(idp(`ap_p_${row.k}`), px + pw - pad - 58, ry + 14, 58, 26, `+${row.step}`, () => safeApAdjust(row.k, row.step), { color: MC.cyan, fontSize: 10, blocked });
        });

        text(t.ap.available ? 'GEOFS.AUTOPILOT CONNECTED' : 'GEOFS.AUTOPILOT NOT EXPOSED (READ-ONLY)',
          px + pad, ay + 278, t.ap.available ? MC.dim : MC.amber, 10, '500', 'left', true);

      } else if (pane.system === 'SURV') {
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);

        // Tactical compass rose (top half)
        const cx = px + pw * 0.5;
        const cy = Y0 + 132;
        const rad = 104;
        const hdgVal = t.hdg ?? 0;

        ctx.fillStyle = '#05070b';
        ctx.fillRect(px, Y0 - 4, pw, 272);
        hLine(px, px + pw, Y0 + 268, MC.hair);

        ctx.strokeStyle = MC.hair;
        ctx.lineWidth = 1;
        for (const frac of [0.35, 0.7, 1.0]) {
          ctx.beginPath(); ctx.arc(cx, cy, rad * frac, 0, Math.PI * 2); ctx.stroke();
        }
        for (let deg = 0; deg < 360; deg += 10) {
          const rel = ((deg - hdgVal) * Math.PI) / 180;
          const major = deg % 30 === 0;
          const r0 = major ? rad - 10 : rad - 5;
          ctx.strokeStyle = major ? MC.white : MC.dim;
          ctx.lineWidth = major ? 1.5 : 1;
          ctx.beginPath();
          ctx.moveTo(cx + Math.sin(rel) * r0, cy - Math.cos(rel) * r0);
          ctx.lineTo(cx + Math.sin(rel) * rad, cy - Math.cos(rel) * rad);
          ctx.stroke();
          if (major) {
            const lbl = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg / 10);
            text(lbl, cx + Math.sin(rel) * (rad + 14), cy - Math.cos(rel) * (rad + 14) + 3.5, deg === 0 ? MC.amber : MC.white, 10, '500', 'center', true);
          }
        }
        ctx.fillStyle = MC.amber;
        ctx.fillRect(cx - 1.5, cy - rad - 6, 3, 14);

        if (t.trk != null) {
          const trkRel = ((t.trk - hdgVal) * Math.PI) / 180;
          const tx = cx + Math.sin(trkRel) * (rad - 18);
          const ty = cy - Math.cos(trkRel) * (rad - 18);
          ctx.strokeStyle = MC.green;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tx, ty); ctx.stroke();
          ctx.fillStyle = MC.green;
          ctx.beginPath(); ctx.arc(tx, ty, 3.5, 0, Math.PI * 2); ctx.fill();
        }

        const actWp = MFD_STATE.waypoints[MFD_STATE.activeWpIdx];
        let wpDist = null;
        let wpBrg = null;
        if (actWp && t.lat != null && t.lon != null) {
          wpDist = haversineNM(t.lat, t.lon, actWp.lat, actWp.lon);
          wpBrg = initialBearingDeg(t.lat, t.lon, actWp.lat, actWp.lon);
          const rel = ((wpBrg - hdgVal) * Math.PI) / 180;
          const wx = cx + Math.sin(rel) * (rad - 26);
          const wy = cy - Math.cos(rel) * (rad - 26);
          ctx.strokeStyle = MC.magenta;
          ctx.setLineDash([5, 4]);
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(wx, wy); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = MC.magenta;
          ctx.beginPath(); ctx.arc(wx, wy, 4.5, 0, Math.PI * 2); ctx.fill();
        }

        ctx.fillStyle = MC.amber;
        ctx.beginPath();
        ctx.moveTo(cx, cy - 10);
        ctx.lineTo(cx + 11, cy + 6);
        ctx.lineTo(cx + 2.5, cy + 3);
        ctx.lineTo(cx + 2.5, cy + 11);
        ctx.lineTo(cx - 2.5, cy + 11);
        ctx.lineTo(cx - 2.5, cy + 3);
        ctx.lineTo(cx - 11, cy + 6);
        ctx.closePath();
        ctx.fill();

        text(`HDG ${fmtPadDeg(t.hdg)}`, px + pad, Y0 + 258, MC.amber, 10, '500', 'left', true);
        text(`TRK ${fmtPadDeg(t.trk)}`, px + 96, Y0 + 258, MC.green, 10, '500', 'left', true);
        text(actWp ? `${actWp.ident}: ${fmtPadDeg(wpBrg)} / ${wpDist != null ? wpDist.toFixed(1) + 'NM' : '---'}` : 'WPT: NONE',
          px + pw - pad, Y0 + 258, actWp ? MC.magenta : MC.dim, 10, '500', 'right', true);

        // Live telemetry hairline table
        const ty = Y0 + 276;
        const colW = (innerW - 14) / 2;
        const survCards = [
          ['RADIO ALT', t.aglFt != null ? `${Math.round(t.aglFt)} FT` : '---', (t.aglFt ?? 9999) < 500 ? MC.amber : MC.green],
          ['PITCH / ROLL', `${fmtNum(t.pitch, 1)}° / ${fmtNum(t.roll, 1)}°`, MC.green],
          ['AOA / SLIP', t.aoa != null || t.slip != null ? `${fmtNum(t.aoa, 1)}° / ${fmtNum(t.slip, 1)}` : '---', MC.green],
          ['GND CONTACT', t.groundContact === null ? '---' : (t.groundContact ? 'ON GND' : 'AIR'), t.groundContact ? MC.cyan : MC.green],
          ['WIND', t.windSpd != null && t.windDir != null ? `${fmtPadDeg(t.windDir)} / ${Math.round(t.windSpd)} KT` : '---', MC.cyan],
          ['TCAS', MFD_STATE.surv.tcas, MFD_STATE.surv.tcas === 'STBY' ? MC.amber : MC.green]
        ];
        survCards.forEach(([k, v, col], i) => {
          const sx = px + pad + (i % 2) * (colW + 14);
          const sy = ty + Math.floor(i / 2) * 32;
          dataRow(sx, sy, colW, 32, k, v, col);
        });

        // Surveillance controls
        const cy2 = ty + 108;
        hLine(px, px + pw, cy2, MC.hair);
        text('SURVEILLANCE CONTROLS', px + pad, cy2 + 18, MC.dim, 10, '600');

        text('XPDR', px + pad, cy2 + 44, MC.dim, 10, '500');
        ['STBY', 'AUTO', 'ON'].forEach((m, i) => {
          flatBtn(idp(`surv_xpdr_${m}`), px + 62 + i * 70, cy2 + 28, 64, 24, m, () => {
            MFD_STATE.surv.xpdr = m; saveMfdState(); setMfdStatus(`XPDR -> ${m}`, 'ok');
          }, { active: MFD_STATE.surv.xpdr === m, color: m === 'STBY' ? MC.amber : MC.green, fontSize: 10, indicator: true, blocked });
        });
        flatBtn(idp('surv_sqk'), px + pw - pad - 118, cy2 + 28, 118, 24, `SQK ${MFD_STATE.surv.squawk}`, () => {
          openMfdScratchpad({
            title: 'TRANSPONDER SQUAWK (4-DIGIT OCTAL 0-7)',
            value: MFD_STATE.surv.squawk,
            placeholder: '2000',
            onConfirm: (val) => {
              if (!/^[0-7]{4}$/.test(val.trim())) return 'MUST BE 4 OCTAL DIGITS (0-7)';
              MFD_STATE.surv.squawk = val.trim();
              saveMfdState();
              setMfdStatus(`SQUAWK SET ${MFD_STATE.surv.squawk}`, 'ok');
              return null;
            }
          });
        }, { color: MC.cyan, fontSize: 11, mono: true, borderColor: 'rgba(51,196,255,0.55)', blocked });

        text('TCAS', px + pad, cy2 + 78, MC.dim, 10, '500');
        ['STBY', 'TA', 'TA/RA'].forEach((m, i) => {
          flatBtn(idp(`surv_tcas_${m}`), px + 62 + i * 96, cy2 + 62, 88, 24, m, () => {
            MFD_STATE.surv.tcas = m; saveMfdState(); setMfdStatus(`TCAS -> ${m}`, 'ok');
          }, { active: MFD_STATE.surv.tcas === m, color: m === 'STBY' ? MC.amber : MC.green, fontSize: 10, indicator: true, blocked });
        });

        const togW = (innerW - 10) / 2;
        flatBtn(idp('surv_wxr'), px + pad, cy2 + 98, togW, 28, `WXR RADAR: ${MFD_STATE.surv.wxr ? 'ON' : 'OFF'}`, () => {
          MFD_STATE.surv.wxr = !MFD_STATE.surv.wxr; saveMfdState(); setMfdStatus(`WXR ${MFD_STATE.surv.wxr ? 'ON' : 'OFF'}`, 'ok');
        }, { active: MFD_STATE.surv.wxr, color: MFD_STATE.surv.wxr ? MC.green : MC.dim, fontSize: 10, indicator: true, blocked });

        flatBtn(idp('surv_terr'), px + pad + togW + 10, cy2 + 98, togW, 28, `TERRAIN: ${MFD_STATE.surv.terr ? 'ON' : 'OFF'}`, () => {
          MFD_STATE.surv.terr = !MFD_STATE.surv.terr; saveMfdState(); setMfdStatus(`TERR ${MFD_STATE.surv.terr ? 'ON' : 'OFF'}`, 'ok');
        }, { active: MFD_STATE.surv.terr, color: MFD_STATE.surv.terr ? MC.green : MC.dim, fontSize: 10, indicator: true, blocked });

      } else if (pane.system === 'FCU BKUP') {
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);

        const boxes = [
          { k: 'speed', label: 'SPD / MACH (KT)', val: t.ap.spd, live: t.iasKt, step: 5 },
          { k: 'heading', label: 'HDG / TRK (°)', val: t.ap.hdg, live: t.hdg, step: 5 },
          { k: 'altitude', label: 'ALTITUDE (FT)', val: t.ap.alt, live: t.altFt, step: 500 },
          { k: 'verticalSpeed', label: 'V/S (FPM)', val: t.ap.vs, live: t.vsFpm, step: 100 }
        ];
        const colW = (innerW - 14) / 2;
        boxes.forEach((b, i) => {
          const bx = px + pad + (i % 2) * (colW + 14);
          const by = Y0 + 10 + Math.floor(i / 2) * 184;
          ctx.fillStyle = MC.panelAlt;
          ctx.fillRect(bx, by, colW, 170);
          hLine(bx, bx + colW, by + 169, MC.hair);
          if (i % 2 === 0) vLine(bx + colW + 7, by, by + 166, MC.hairDim);

          text(b.label, bx + colW * 0.5, by + 18, MC.dim, 10, '600', 'center');
          const disp = b.val != null ? (b.k === 'heading' ? fmtPadDeg(b.val) : String(Math.round(b.val))) : '---';
          text(disp, bx + colW * 0.5, by + 56, b.val != null ? MC.cyan : MC.dim, 24, '600', 'center', true);
          text(`LIVE ${b.live != null ? (b.k === 'heading' ? fmtPadDeg(b.live) : String(Math.round(b.live))) : '---'}`,
            bx + colW * 0.5, by + 78, MC.green, 10, '500', 'center', true);

          const bw = (colW - 22) / 2;
          flatBtn(idp(`fcu_m_${b.k}`), bx + 8, by + 94, bw, 30, `−${b.step}`, () => safeApAdjust(b.k, -b.step), { color: MC.cyan, fontSize: 11, blocked });
          flatBtn(idp(`fcu_p_${b.k}`), bx + 14 + bw, by + 94, bw, 30, `+${b.step}`, () => safeApAdjust(b.k, b.step), { color: MC.cyan, fontSize: 11, blocked });
          flatBtn(idp(`fcu_s_${b.k}`), bx + 8, by + 130, colW - 16, 28, 'SET VALUE', () => {
            openMfdScratchpad({
              title: `SET ${b.label}`,
              value: b.val != null ? String(Math.round(b.val)) : '',
              placeholder: 'ENTER VALUE',
              onConfirm: (val) => { safeApSetDirect(b.k, val); return null; }
            });
          }, { color: MC.cyan, fontSize: 10, borderColor: 'rgba(51,196,255,0.45)', blocked });
        });

        const ey = Y0 + 394;
        flatBtn(idp('fcu_ap_master'), px + pad, ey, innerW, 40, t.ap.on ? 'AP 1   ENGAGED' : 'AP 1   DISENGAGED', safeApToggle, {
          active: t.ap.on, color: t.ap.available ? (t.ap.on ? MC.green : MC.amber) : MC.dim, fontSize: 13, weight: '600', indicator: true, blocked
        });
        dataRow(px + pad, ey + 52, innerW, 28, 'AP MODE', t.ap.mode || '---', MC.magenta);
        dataRow(px + pad, ey + 80, innerW, 28, 'BARO REF', `${MFD_STATE.init.baroVal} ${MFD_STATE.init.baroUnit}`, MC.cyan);
        dataRow(px + pad, ey + 108, innerW, 28, 'AUTOPILOT API', t.ap.available ? 'ONLINE' : 'READ-ONLY', t.ap.available ? MC.green : MC.amber, '', false);

      } else if (pane.system === 'MONITOR') {
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);

        const drawBar = (x, y, w, label, frac, valueText, color = MC.green) => {
          text(label, x + 2, y + 14, MC.dim, 10, '500');
          text(valueText, x + w - 2, y + 14, valueText === '---' ? MC.dim : color, 11, '500', 'right', true);
          ctx.fillStyle = MC.panelAlt;
          ctx.fillRect(x, y + 20, w, 10);
          ctx.strokeStyle = MC.hair;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 20.5, w - 1, 9);
          if (frac != null && Number.isFinite(frac)) {
            ctx.fillStyle = color;
            ctx.fillRect(x + 1, y + 21, Math.max(2, (w - 2) * clamp(frac, 0, 1)), 8);
          }
          hLine(x, x + w, y + 40, MC.hairDim);
        };

        drawBar(px + pad, Y0 + 4, innerW, 'THRUST LEVER', t.throttle, t.throttle != null ? `${Math.round(t.throttle * 100)} %` : '---', MC.green);
        drawBar(px + pad, Y0 + 50, innerW, 'SPEEDBRAKE', t.airbrake, t.airbrake != null ? `${Math.round(t.airbrake * 100)} %` : '---', (t.airbrake ?? 0) > 0.05 ? MC.amber : MC.cyan);
        drawBar(px + pad, Y0 + 96, innerW, 'FLAPS / SLATS', t.flaps, t.flaps != null ? `${Math.round(t.flaps * 100)} %` : '---', (t.flaps ?? 0) > 0.05 ? MC.green : MC.cyan);
        drawBar(px + pad, Y0 + 142, innerW, 'RPM / N1 (LIVE)', t.rpm != null ? (t.rpm > 100 ? t.rpm / 10000 : t.rpm / 100) : null,
          t.rpm != null ? fmtNum(t.rpm, 0) : '---', MC.green);

        const gearLabel = t.gearState ?? '---';
        const gearCol = gearLabel === 'DOWN' ? MC.green : gearLabel === 'TRANS' ? MC.amber : MC.cyan;
        const gy = Y0 + 196;
        const colW = (innerW - 14) / 2;
        const monRows = [
          ['LANDING GEAR', gearLabel, gearCol],
          ['BRAKES', t.brakes != null ? (t.brakes > 0.1 ? 'APPLIED' : 'REL') : '---', (t.brakes ?? 0) > 0.1 ? MC.amber : MC.green],
          ['PARK BRAKE', t.parkBrake === null ? '---' : (t.parkBrake ? 'SET' : 'OFF'), t.parkBrake ? MC.amber : MC.green],
          ['PHASE', phase, phase === 'PREFLIGHT' ? MC.cyan : MC.magenta],
          ['IAS (KT)', fmtNum(t.iasKt, 0), MC.green],
          ['TAS (KT)', fmtNum(t.tasKt, 0), MC.green],
          ['MACH', t.mach != null ? `.${String(Math.round(t.mach * 1000)).padStart(3, '0')}` : '---', MC.green],
          ['GS (KT)', fmtNum(t.gsKt, 0), MC.green],
          ['V/S (FPM)', t.vsFpm != null ? `${t.vsFpm >= 0 ? '+' : ''}${Math.round(t.vsFpm)}` : '---', Math.abs(t.vsFpm ?? 0) > 3000 ? MC.amber : MC.green],
          ['PITCH / ROLL', `${fmtNum(t.pitch, 1)}° / ${fmtNum(t.roll, 1)}°`, MC.cyan],
          ['ALT (MSL)', fmtNum(t.altFt, 0, ' FT'), MC.green],
          ['AGL', fmtNum(t.aglFt, 0, ' FT'), MC.green]
        ];
        monRows.forEach(([k, v, col], i) => {
          dataRow(px + pad + (i % 2) * (colW + 14), gy + Math.floor(i / 2) * 32, colW, 32, k, v, col);
        });

        const fy = gy + 206;
        hLine(px, px + pw, fy, MC.hair);
        text('FLIGHT TIMER & DISTANCE', px + pad, fy + 20, MC.dim, 10, '600');
        text(fmtDuration(MFD_FLIGHT_STATS.fltSec), px + pad, fy + 50, MFD_FLIGHT_STATS.airborne ? MC.green : MC.cyan, 20, '600', 'left', true);
        text(`${MFD_FLIGHT_STATS.distNM.toFixed(1)} NM`, px + 190, fy + 50, MC.green, 16, '500', 'left', true);
        flatBtn(idp('mon_rst'), px + pw - pad - 82, fy + 28, 82, 28, 'RESET', () => {
          MFD_FLIGHT_STATS.fltSec = 0;
          MFD_FLIGHT_STATS.distNM = 0;
          setMfdStatus('FLIGHT TIMER & DIST RESET', 'ok');
        }, { color: MC.amber, fontSize: 10, blocked });
        text('AUTO-STARTS ON LIFTOFF · "---" = NOT EXPOSED BY GEOFS', px + pad, fy + 76, MC.dim, 9, '400');

      } else if (pane.system === 'REALISM') {
        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);
        text('REALISM / GPWS / TCAS', px + pad, Y0 + 16, MC.white, 13, '600');
        const rs = getRs();
        if (!rs) {
          text('ENGINE NOT LOADED', px + pw - pad, Y0 + 16, MC.amber, 10, '500', 'right', true);
          hLine(px, px + pw, Y0 + 26, MC.hair);
          text('Realism add-on missing or failed to start (see console).', px + pad, Y0 + 56, MC.dim, 11, '400');
        } else {
          const st = rs.settings;
          const prof = rs.profile || {};
          text(rs.enabled ? 'ENABLED' : 'DISABLED', px + pw - pad, Y0 + 16, rs.enabled ? MC.green : MC.amber, 10, '600', 'right', true);
          hLine(px, px + pw, Y0 + 26, MC.hair);

          const profTxt = prof.overridden ? (prof.enabled ? 'FORCED ON' : 'FORCED OFF')
            : (prof.auto ? 'AUTO · AIRLINER' : `AUTO · ${String(prof.reason || '').toUpperCase()}`);
          dataRow(px + pad, Y0 + 30, innerW, 24, 'AIRCRAFT', (rs.aircraft || '---').slice(0, 26).toUpperCase(), MC.green);
          dataRow(px + pad, Y0 + 54, innerW, 24, 'PROFILE', profTxt.slice(0, 30), rs.enabled ? MC.green : MC.amber);
          dataRow(px + pad, Y0 + 78, innerW, 24, 'FLIGHT PHASE', rs.phase || '---', MC.magenta);
          dataRow(px + pad, Y0 + 102, innerW, 24, 'AUDIO', String(rs.audio?.hint || '---').slice(0, 34), rs.audio?.ready ? MC.green : MC.amber, '', false);

          // Feature toggles (settings persist in localStorage via the engine)
          const toggles = [
            ['realismAudioMaster', 'AUDIO MASTER'], ['tcasDisplay', 'TCAS RADAR'],
            ['monitorVisuals', 'MONITOR VISUALS'], ['terrainAhead', 'TERRAIN AHEAD'],
            ['takeoffCallouts', 'T/O CALLOUTS'], ['climbCallouts', 'CLIMB CALLS'],
            ['descentCallouts', 'DESCENT CALLS'], ['approachCallouts', 'APPROACH CALLS'],
            ['gearWarnings', 'GEAR WARN'], ['otherAlerts', 'GPWS ALERTS'],
            ['tcasAudio', 'TCAS AUDIO'], ['cabinPa', 'CABIN PA']
          ];
          const tw = (innerW - 8) / 2;
          toggles.forEach(([key, label], i) => {
            const on = Boolean(st[key]);
            flatBtn(idp(`rlm_t_${key}`), px + pad + (i % 2) * (tw + 8), Y0 + 134 + Math.floor(i / 2) * 30, tw, 26,
              `${label}: ${on ? 'ON' : 'OFF'}`, () => {
                const next = !realism?.settings.get(key);
                const ok = realism?.setSetting(key, next);
                setMfdStatus(ok ? `${label} ${next ? 'ON' : 'OFF'}` : `${label} NOT CHANGED`, ok ? 'ok' : 'warn');
              }, { active: on, color: on ? MC.green : MC.dim, fontSize: 10, indicator: true, blocked });
          });

          // V-speed / decision-height entry
          const vs = rs.ready ? (rs.vspeeds || { v1: 0, vr: 0, auto: false })
            : { v1: Number(MFD_STATE.perf.v1) || 0, vr: Number(MFD_STATE.perf.vr) || 0, auto: false };
          const sw = (innerW - 16) / 3;
          const sy = Y0 + 322;
          const setSpeed = (which, label) => () => openMfdScratchpad({
            title: `${label} (KT) - 0 CLEARS`,
            value: vs[which] ? String(vs[which]) : '',
            placeholder: which === 'v1' ? '142' : '147',
            onConfirm: (val) => {
              const n = Number(val);
              if (val === '' || !Number.isFinite(n) || n < 0 || n > 400) return 'RANGE 0-400 KT';
              const r = applyVSpeedEdit(which, n);
              if (typeof r === 'string') return r;
              setMfdStatus(r.applied ? `${label} SET ${Math.round(n)} KT` : `${label} SAVED - APPLIES WHEN TELEMETRY READY`, r.applied ? 'ok' : 'warn');
              return null;
            }
          });
          editSlot(idp('rlm_v1'), px + pad, sy, sw, 40, vs.auto ? 'V1 (AUTO)' : 'V1', vs.v1 ? String(vs.v1) : '', setSpeed('v1', 'V1'), { unit: 'KT', blocked });
          editSlot(idp('rlm_vr'), px + pad + sw + 8, sy, sw, 40, vs.auto ? 'VR (AUTO)' : 'VR', vs.vr ? String(vs.vr) : '', setSpeed('vr', 'VR'), { unit: 'KT', blocked });
          editSlot(idp('rlm_dh'), px + pad + (sw + 8) * 2, sy, sw, 40, 'DEC HEIGHT', String(st.decisionHeight ?? ''), () => openMfdScratchpad({
            title: 'DECISION HEIGHT (FT AGL)',
            value: String(realism?.settings.get('decisionHeight') ?? ''),
            placeholder: '200',
            onConfirm: (val) => {
              const n = Number(val);
              if (!Number.isFinite(n) || n < 0 || n > 1000) return 'RANGE 0-1000 FT';
              realism?.setDecisionHeight(n);
              setMfdStatus(`DH SET ${Math.round(n)} FT`, 'ok');
              return null;
            }
          }), { unit: 'FT', blocked });

          // Volume / test / profile override / PIREP
          const bw3 = (innerW - 12) / 3;
          const volPct = Math.round((st.volume ?? 0) * 100);
          const nudgeVol = (d) => () => {
            const cur = Number(realism?.settings.get('volume')) || 0;
            realism?.setSetting('volume', Math.round(clamp(cur + d, 0, 1) * 10) / 10);
            setMfdStatus(`VOLUME ${Math.round((Number(realism?.settings.get('volume')) || 0) * 100)}%`, 'ok');
          };
          flatBtn(idp('rlm_vol_m'), px + pad, Y0 + 372, bw3, 26, '- VOL', nudgeVol(-0.1), { color: MC.cyan, fontSize: 10, blocked });
          // Plain readout (not a button): no hover state, no hit region.
          ctx.fillStyle = MC.panelAlt;
          ctx.fillRect(px + pad + bw3 + 6, Y0 + 372, bw3, 26);
          text(`VOL ${volPct}%`, px + pad + bw3 + 6 + bw3 * 0.5, Y0 + 372 + 17, MC.green, 11, '600', 'center', true);
          flatBtn(idp('rlm_vol_p'), px + pad + (bw3 + 6) * 2, Y0 + 372, bw3, 26, '+ VOL', nudgeVol(0.1), { color: MC.cyan, fontSize: 10, blocked });

          flatBtn(idp('rlm_test'), px + pad, Y0 + 404, bw3, 26, 'TEST AUDIO', () => {
            const ok = realism?.testAudio();
            setMfdStatus(ok ? 'TEST CALLOUT QUEUED' : 'ENABLE AUDIO MASTER / UNMUTE GEOFS (S)', ok ? 'ok' : 'warn');
          }, { color: MC.cyan, fontSize: 10, blocked });
          const ovLabel = prof.overridden ? (prof.enabled ? 'FORCED ON' : 'FORCED OFF') : 'AUTO';
          flatBtn(idp('rlm_ovr'), px + pad + bw3 + 6, Y0 + 404, bw3, 26, `A/C: ${ovLabel}`, () => {
            const p = realism?.getSnapshot?.()?.profile || {};
            const cur = p.overridden ? p.enabled : null;
            const next = cur === null ? true : cur === true ? false : null;
            const applied = realism?.setAircraftOverride(next) === true;
            setMfdStatus(applied ? `A/C PROFILE ${next === null ? 'AUTO' : next ? 'FORCED ON' : 'FORCED OFF'}` : 'NO TELEMETRY YET - NOT APPLIED', applied ? 'ok' : 'warn');
          }, { color: MC.amber, fontSize: 10, blocked });
          flatBtn(idp('rlm_pirep'), px + pad + (bw3 + 6) * 2, Y0 + 404, bw3, 26, 'COPY PIREP', () => {
            realism?.copyPirep();
            setMfdStatus('PIREP COPIED TO CLIPBOARD', 'ok');
          }, { color: MC.cyan, fontSize: 10, blocked });

          // Live monitor readout
          hLine(px, px + pw, Y0 + 440, MC.hair);
          const mon = rs.monitor || {};
          text(`SCORE ${mon.score ?? '--'}/100   COMFORT ${mon.comfort ?? '--'}% ${String(mon.comfortLabel || '').toUpperCase()}`,
            px + pad, Y0 + 458, (mon.score ?? 100) < 70 ? MC.amber : MC.green, 11, '500', 'left', true);
          const ld = mon.landing;
          text(ld ? `LDG ${ld.vsFpm} FPM  ${Number(ld.peakG).toFixed(1)}G  ${String(ld.grade).toUpperCase()}${ld.bounce ? '  BOUNCED' : ''}` : 'LDG ---',
            px + pad, Y0 + 474, ld ? MC.cyan : MC.dim, 10, '500', 'left', true);
          const tc = rs.tcas || {};
          const nTraffic = tc.contacts ? tc.contacts.length : 0;
          text(tc.ra ? `TCAS RA ${tc.ra.sense}` : `TCAS ${tc.visible ? nTraffic + ' TRK' : 'OFF'}`,
            px + pad, Y0 + 490, tc.ra ? MC.red : MC.dim, 10, '500', 'left', true);
          if (rs.plan) {
            text(`RTE > ${String(rs.plan.dest || '---').slice(0, 10)}  ${rs.plan.remNm ?? '--'} NM  ${rs.plan.ete}`,
              px + pw - pad, Y0 + 490, MC.green, 10, '500', 'right', true);
          }
          const warns = (rs.warnings || []).slice(0, 3);
          if (!warns.length) {
            text('NO ACTIVE ALERTS', px + pad, Y0 + 512, MC.green, 10, '500', 'left', true);
          } else {
            warns.forEach((w, i) => text(String(w.text).slice(0, 54), px + pad, Y0 + 512 + i * 14,
              w.level === 'warning' ? MC.red : MC.amber, 10, '600', 'left', true));
          }
        }

      } else if (pane.system === 'CHECKLIST') {
        const cp = MFD_CHECKLIST_PAGES[pane.clPageIdx];
        const states = MFD_STATE.checklist[cp.id] || [];
        const doneCount = states.filter(Boolean).length;
        const allDone = doneCount === cp.items.length;

        ctx.fillStyle = MC.panel;
        ctx.fillRect(px, Y0 - 4, pw, 548);
        text(`${cp.title} CHECKLIST`, px + pad, Y0 + 17, MC.white, 13, '600');
        text(allDone ? 'COMPLETE ✓' : `${doneCount} / ${cp.items.length}`, px + pw - pad, Y0 + 17, allDone ? MC.green : MC.amber, 11, '600', 'right', true);
        hLine(px, px + pw, Y0 + 27, allDone ? MC.green : MC.hair);

        const rowH = 42;
        cp.items.forEach((item, idx) => {
          const done = Boolean(states[idx]);
          const iy = Y0 + 30 + idx * rowH;
          const hov = !blocked && isPointInRect(hoverPos, px, iy, pw, rowH);

          if (done) {
            ctx.fillStyle = 'rgba(38,217,98,0.07)';
            ctx.fillRect(px, iy, pw, rowH);
          } else if (hov) {
            ctx.fillStyle = '#161e2b';
            ctx.fillRect(px, iy, pw, rowH);
          }
          hLine(px + pad, px + pw - pad, iy + rowH - 1, MC.hairDim);

          // Minimal flat checkbox
          const cb = 14;
          const cy = iy + (rowH - cb) * 0.5;
          ctx.fillStyle = done ? MC.green : MC.bg;
          ctx.fillRect(px + pad, cy, cb, cb);
          ctx.strokeStyle = done ? MC.green : (hov ? MC.cyan : '#334155');
          ctx.lineWidth = 1;
          ctx.strokeRect(px + pad + 0.5, cy + 0.5, cb - 1, cb - 1);
          if (done) {
            ctx.strokeStyle = MC.bg;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(px + pad + 3, cy + 7);
            ctx.lineTo(px + pad + 6, cy + 10.5);
            ctx.lineTo(px + pad + 11.5, cy + 4);
            ctx.stroke();
          }

          text(item, px + pad + 24, iy + rowH * 0.5 + 4, done ? '#9ae6b4' : MC.white, 11, '500', 'left');
          text(done ? 'DONE' : 'OPEN', px + pw - pad, iy + rowH * 0.5 + 4, done ? MC.green : MC.dim, 10, '500', 'right', true);

          reg(idp(`cl_item_${idx}`), px, iy, pw, rowH, () => {
            MFD_STATE.checklist[cp.id][idx] = !MFD_STATE.checklist[cp.id][idx];
            saveMfdState();
            const nowAll = MFD_STATE.checklist[cp.id].every(Boolean);
            setMfdStatus(nowAll ? `${cp.title} COMPLETE` : `${cp.title}: ${MFD_STATE.checklist[cp.id].filter(Boolean).length}/${cp.items.length}`, nowAll ? 'ok' : 'info');
          });
        });

        const by = Y0 + 498;
        hLine(px, px + pw, by - 8, MC.hair);
        const bw = (innerW - 12) / 3;
        flatBtn(idp('cl_rst_pg'), px + pad, by, bw, 28, 'RESET PAGE', () => {
          MFD_STATE.checklist[cp.id] = cp.items.map(() => false);
          saveMfdState();
          setMfdStatus(`RESET ${cp.title}`, 'info');
        }, { color: MC.amber, fontSize: 10, blocked });

        flatBtn(idp('cl_rst_all'), px + pad + bw + 6, by, bw, 28, 'RESET ALL', () => {
          for (const p of MFD_CHECKLIST_PAGES) MFD_STATE.checklist[p.id] = p.items.map(() => false);
          saveMfdState();
          setMfdStatus('ALL CHECKLISTS RESET', 'warn');
        }, { color: MC.red, fontSize: 10, blocked });

        flatBtn(idp('cl_next'), px + pad + (bw + 6) * 2, by, bw, 28, 'NEXT C/L ▸', () => {
          pane.clPageIdx = (pane.clPageIdx + 1) % MFD_CHECKLIST_PAGES.length;
          saveMfdState();
          setMfdStatus(`C/L: ${MFD_CHECKLIST_PAGES[pane.clPageIdx].title}`, 'info');
        }, { color: MC.cyan, fontSize: 10, blocked });
      }

      /* ---------- PANE BOTTOM BAR (608..640) ---------- */
      ctx.fillStyle = MC.panel;
      ctx.fillRect(px, 608, pw, 32);
      hLine(px, px + pw, 608, MC.hair);
      if (pi === 0) {
        const stCol = MFD_STATE.statusLevel === 'ok' ? MC.green : MFD_STATE.statusLevel === 'warn' ? MC.amber : MC.cyan;
        const msg = (MFD_STATE.statusMsg || 'READY').slice(0, 48);
        text(msg, px + 10, 628, stCol, 10, '500', 'left', true);
        flatBtn(idp('scratch_clr'), px + pw - 60, 613, 52, 22, 'CLR', () => {
          MFD_STATE.statusMsg = '';
          MFD_STATE.statusLevel = 'info';
        }, { color: MC.dim, fontSize: 10, blocked: false });
      } else {
        text(t.acName.slice(0, 20).toUpperCase(), px + 10, 628, MC.dim, 10, '500', 'left', true);
        text(`XPDR ${MFD_STATE.surv.xpdr}  ${MFD_STATE.surv.squawk}`, px + pw - 78, 628, MC.green, 10, '500', 'right', true);
        text(`BRT ${Math.round(MFD_STATE.brightness * 100)}%`, px + pw - 10, 628, MC.dim, 10, '500', 'right', true);
      }

      ctx.restore();
    };

    /* ---------- RENDER LEFT PANE (0..510) & RIGHT PANE (514..1024) ---------- */
    drawPane(MFD_STATE.panes[0], 0, 0, MFD_PANE_W);
    drawPane(MFD_STATE.panes[1], 1, MFD_PANE_W + MFD_BEZEL_W, MFD_PANE_W);

    /* ---------- 4PX CENTER PHYSICAL BEZEL DIVIDER (510..514) ---------- */
    ctx.fillStyle = MC.bezel;
    ctx.fillRect(MFD_PANE_W, 0, MFD_BEZEL_W, H);
    vLine(MFD_PANE_W - 1, 0, H, '#181f2a');
    vLine(MFD_PANE_W + MFD_BEZEL_W, 0, H, '#181f2a');

    /* ---------- INDEPENDENT SYSTEM DROPDOWN OVERLAYS ---------- */
    MFD_STATE.panes.forEach((pane, pi) => {
      if (!pane.dropdownOpen) return;
      const px = pi === 0 ? 0 : MFD_PANE_W + MFD_BEZEL_W;
      // Scoped backdrop closes only this pane's dropdown so opposite pane stays clickable
      reg(`p${pi}_dd_bg`, px, 32, MFD_PANE_W, H - 32, () => { pane.dropdownOpen = false; });

      const dx = px + 6;
      const dy = 30;
      const dw = 148;
      const rowH = 30;
      const dh = MFD_SYSTEMS.length * rowH + 6;
      ctx.fillStyle = '#0d1117';
      ctx.fillRect(dx, dy, dw, dh);
      ctx.strokeStyle = MC.cyan;
      ctx.lineWidth = 1;
      ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);

      MFD_SYSTEMS.forEach((sys, i) => {
        const iy = dy + 3 + i * rowH;
        const active = sys === pane.system;
        const hov = isPointInRect(hoverPos, dx + 2, iy, dw - 4, rowH - 2);
        ctx.fillStyle = active ? MC.btnActive : hov ? MC.btnHover : MC.panelAlt;
        ctx.fillRect(dx + 2, iy, dw - 4, rowH - 2);
        if (i < MFD_SYSTEMS.length - 1) hLine(dx + 4, dx + dw - 4, iy + rowH - 2, MC.hairDim);
        text(sys, dx + 12, iy + 18, active ? MC.cyan : MC.white, 11, active ? '600' : '500', 'left');
        if (active) text('●', dx + dw - 12, iy + 18, MC.green, 9, '600', 'right');
        reg(`p${pi}_dd_sys_${sys}`, dx + 2, iy, dw - 4, rowH - 2, () => {
          pane.system = sys;
          pane.dropdownOpen = false;
          saveMfdState();
          setMfdStatus(`PANE ${pi + 1} → ${sys}`, 'ok');
        });
      });
    });

    /* ---------- BRIGHTNESS DIMMER (non-blurry alpha overlay) ---------- */
    const dimAlpha = 1 - clamp(MFD_STATE.brightness, 0.25, 1.0);
    if (dimAlpha > 0.005) {
      ctx.fillStyle = `rgba(0,0,0,${dimAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }

    /* ---------- HOVER CROSSHAIR / DOT ---------- */
    if (hoverPos) {
      ctx.save();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(hoverPos.x - 6, hoverPos.y); ctx.lineTo(hoverPos.x - 2, hoverPos.y);
      ctx.moveTo(hoverPos.x + 2, hoverPos.y); ctx.lineTo(hoverPos.x + 6, hoverPos.y);
      ctx.moveTo(hoverPos.x, hoverPos.y - 6); ctx.lineTo(hoverPos.x, hoverPos.y - 2);
      ctx.moveTo(hoverPos.x, hoverPos.y + 2); ctx.lineTo(hoverPos.x, hoverPos.y + 6);
      ctx.stroke();
      ctx.fillStyle = MC.cyan;
      ctx.beginPath();
      ctx.arc(hoverPos.x, hoverPos.y, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  /* ==========================================================================
   * 7. MULTI-LAYER TEXTURE COMPOSITING (handles mainbrd, pedestal, ovhd, etc.)
   * ======================================================================== */

  function makeCanvas(size = TEX_SIZE) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return canvas;
  }

  function createLayer(name, matIdx, mat, nodeNames, baseTex, emisTex, baseImg, emisImg) {
    const baseCanvas = makeCanvas();
    const emisCanvas = makeCanvas();
    return {
      name, matIdx, mat, nodeNames, baseTex, emisTex, baseImg, emisImg,
      baseCanvas, emisCanvas,
      baseCtx: baseCanvas.getContext('2d'),
      emisCtx: emisCanvas.getContext('2d'),
      bgInit: false,
      overlayDirty: false,
      baseBlackedKey: ''
    };
  }

  let mipmapWarned = false;
  function generateMips(tex) {
    try {
      tex?.generateMipmap?.();
    } catch (err) {
      if (!mipmapWarned) {
        mipmapWarned = true;
        console.warn('[A350 OIS v9.5] generateMipmap failed (continuing without mips):', err);
      }
    }
  }

  function uploadBase(layer) {
    if (!layer.baseTex) return;
    layer.baseTex.copyFrom({ source: layer.baseCanvas });
    generateMips(layer.baseTex);
  }

  function uploadEmis(layer) {
    if (!layer.emisTex) return;
    layer.emisTex.copyFrom({ source: layer.emisCanvas });
    generateMips(layer.emisTex);
  }

  function isEmissiveActive(layer) {
    if (!layer.emisTex) return false;
    const ef = layer.mat?.emissiveFactor;
    if (ef && typeof ef[0] === 'number') {
      return (ef[0] + ef[1] + ef[2]) > 0.01;
    }
    return true;
  }

  function initLayerBackground(layer) {
    const { baseCtx, emisCtx } = layer;
    if (layer.baseTex) {
      if (layer.baseImg) baseCtx.drawImage(layer.baseImg, 0, 0, TEX_SIZE, TEX_SIZE);
      else { baseCtx.fillStyle = '#000000'; baseCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE); }
    }
    if (layer.emisTex) {
      if (layer.emisImg) emisCtx.drawImage(layer.emisImg, 0, 0, TEX_SIZE, TEX_SIZE);
      else { emisCtx.fillStyle = '#000000'; emisCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE); }
    }
    layer.bgInit = true;
    layer.overlayDirty = false;
    layer.baseBlackedKey = '';
  }

  function composeLayer(layer, panels, overlay) {
    const { baseCtx, emisCtx } = layer;
    const emisOn = isEmissiveActive(layer);

    if (overlay || !layer.bgInit || layer.overlayDirty) {
      initLayerBackground(layer);
      let baseDirty = Boolean(layer.baseTex);
      if (layer.baseTex) {
        if (emisOn) {
          baseCtx.fillStyle = '#000000';
          for (const { rect } of panels) baseCtx.fillRect(rect.x, rect.y, rect.w, rect.h);
          layer.baseBlackedKey = panels.map((p) => `${p.rect.x},${p.rect.y},${p.rect.w},${p.rect.h}`).join('|');
        } else {
          for (const { rect, canvas } of panels) baseCtx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h);
          if (overlay) overlay(baseCtx);
        }
      }
      if (layer.emisTex) {
        for (const { rect, canvas } of panels) emisCtx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h);
        if (overlay) overlay(emisCtx);
      }
      if (baseDirty) uploadBase(layer);
      uploadEmis(layer);
      if (overlay) layer.overlayDirty = true;
      return;
    }

    if (emisOn) {
      const rectKey = panels.map((p) => `${p.rect.x},${p.rect.y},${p.rect.w},${p.rect.h}`).join('|');
      if (layer.baseTex && layer.baseBlackedKey !== rectKey) {
        if (layer.baseImg) baseCtx.drawImage(layer.baseImg, 0, 0, TEX_SIZE, TEX_SIZE);
        else { baseCtx.fillStyle = '#000000'; baseCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE); }
        baseCtx.fillStyle = '#000000';
        for (const { rect } of panels) baseCtx.fillRect(rect.x, rect.y, rect.w, rect.h);
        layer.baseBlackedKey = rectKey;
        uploadBase(layer);
      }
      for (const { rect, canvas } of panels) emisCtx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h);
      uploadEmis(layer);
    } else {
      if (layer.baseTex) {
        for (const { rect, canvas } of panels) baseCtx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h);
        uploadBase(layer);
      }
      if (layer.emisTex) {
        for (const { rect, canvas } of panels) emisCtx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h);
        uploadEmis(layer);
      }
    }
  }

  function restoreLayer(layer) {
    initLayerBackground(layer);
    uploadBase(layer);
    uploadEmis(layer);
  }

  function collectCesiumMaterialPairs(ac) {
    const sg = ac.parts.cockpit.object3d.model._model._sceneGraph;
    const pairs = [];
    const byMat = new Map();
    (sg._runtimeNodes || []).forEach((rn) => {
      const nodeName = rn?.node?.name || '';
      (rn.runtimePrimitives || []).forEach((rp) => {
        const mat = rp.primitive?.material;
        if (!mat) return;
        let entry = byMat.get(mat);
        if (entry) {
          if (nodeName) entry.nodeNames.add(nodeName);
          return;
        }
        const bt = mat?.metallicRoughness?.baseColorTexture?.texture || null;
        const et = mat?.emissiveTexture?.texture || null;
        const bOk = bt && bt.width === TEX_SIZE;
        const eOk = et && et.width === TEX_SIZE;
        if (bOk || eOk) {
          const nodeNames = new Set();
          if (nodeName) nodeNames.add(nodeName);
          entry = { mat, bt: bOk ? bt : null, et: eOk ? et : null, nodeName, nodeNames };
          byMat.set(mat, entry);
          pairs.push(entry);
        }
      });
    });
    return pairs;
  }

  const SAMPLE_ROWS = Object.freeze([255, 767, 1280, 1792]);

  function getGlContext(tex) {
    return tex?._context?._gl || PAGE.geofs?.api?.viewer?.scene?.context?._gl || null;
  }

  function readTextureSampleRows(tex) {
    const gl = getGlContext(tex);
    if (!gl || !tex?._texture) return null;
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const fbo = gl.createFramebuffer();
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex._texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;

      const rows = [];
      for (const y of SAMPLE_ROWS) {
        const buf = new Uint8Array(TEX_SIZE * 4);
        gl.readPixels(0, y, TEX_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        rows.push(buf);
      }
      return rows;
    } catch {
      return null;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      gl.deleteFramebuffer(fbo);
    }
  }

  function snapshotTextureToCanvas(tex) {
    const gl = getGlContext(tex);
    if (!gl || !tex?._texture) return null;
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const fbo = gl.createFramebuffer();
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex._texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;

      const pixels = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
      gl.readPixels(0, 0, TEX_SIZE, TEX_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

      const canvas = makeCanvas(TEX_SIZE);
      const ctx = canvas.getContext('2d');
      const imgData = ctx.createImageData(TEX_SIZE, TEX_SIZE);
      if (tex._flipY) {
        const rowBytes = TEX_SIZE * 4;
        for (let y = 0; y < TEX_SIZE; y++) {
          const srcOff = (TEX_SIZE - 1 - y) * rowBytes;
          imgData.data.set(pixels.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
        }
      } else {
        imgData.data.set(pixels);
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas;
    } catch {
      return null;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      gl.deleteFramebuffer(fbo);
    }
  }

  function computeBitmapSampleRows(bmp) {
    if (!bmp) return null;
    const c = document.createElement('canvas');
    c.width = TEX_SIZE;
    c.height = SAMPLE_ROWS.length;
    const ctx = c.getContext('2d');
    SAMPLE_ROWS.forEach((y, ri) => {
      ctx.drawImage(bmp, 0, y, TEX_SIZE, 1, 0, ri, TEX_SIZE, 1);
    });
    const data = ctx.getImageData(0, 0, TEX_SIZE, SAMPLE_ROWS.length).data;
    return SAMPLE_ROWS.map((_, ri) => data.subarray(ri * TEX_SIZE * 4, (ri + 1) * TEX_SIZE * 4));
  }

  function rowDiffScore(texRows, bmpRows) {
    if (!texRows || !bmpRows) return Infinity;
    let sum = 0;
    let count = 0;
    for (let r = 0; r < texRows.length; r++) {
      const a = texRows[r];
      const b = bmpRows[r];
      for (let x = 0; x < TEX_SIZE; x += 8) {
        const p = x * 4;
        sum += Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]);
        count += 3;
      }
    }
    return count ? sum / count : Infinity;
  }

  function collectGltfMaterialPairs(gltf) {
    const nodes = gltf.nodes || [];
    const orderedMatIndices = [];
    const seen = new Set();

    for (let ni = 0; ni < nodes.length; ni++) {
      const n = nodes[ni];
      if (!n || n.mesh == null) continue;
      const mesh = gltf.meshes?.[n.mesh];
      (mesh?.primitives || []).forEach((p) => {
        if (p.material != null && !seen.has(p.material)) {
          seen.add(p.material);
          orderedMatIndices.push(p.material);
        }
      });
    }

    (gltf.materials || []).forEach((_, idx) => {
      if (!seen.has(idx)) { seen.add(idx); orderedMatIndices.push(idx); }
    });

    const out = [];
    for (const mi of orderedMatIndices) {
      const m = gltf.materials?.[mi];
      if (!m) continue;
      const baseTexIdx = m.pbrMetallicRoughness?.baseColorTexture?.index;
      const emisTexIdx = m.emissiveTexture?.index;
      const baseImgIdx = baseTexIdx != null ? gltf.textures?.[baseTexIdx]?.source : null;
      const emisImgIdx = emisTexIdx != null ? gltf.textures?.[emisTexIdx]?.source : null;
      if (baseImgIdx != null || emisImgIdx != null) {
        out.push({
          matIdx: mi,
          name: m.name || `mat_${mi}`,
          baseImgIdx: baseImgIdx ?? null,
          emisImgIdx: emisImgIdx ?? null
        });
      }
    }
    return out;
  }

  /* ==========================================================================
   * 8. GLTF PARSING + AUTOMATIC 3D CORNER EXTRACTION FOR DISPLAY 2
   * ======================================================================== */

  function mulMat4(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[r] * b[c * 4] +
          a[4 + r] * b[c * 4 + 1] +
          a[8 + r] * b[c * 4 + 2] +
          a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function mat4FromNode(node) {
    if (Array.isArray(node.matrix) && node.matrix.length === 16) {
      return Float32Array.from(node.matrix);
    }
    const t = node.translation || [0, 0, 0];
    const q = node.rotation || [0, 0, 0, 1];
    const s = node.scale || [1, 1, 1];
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;

    return new Float32Array([
      (1 - (yy + zz)) * s[0], (xy + wz) * s[0],       (xz - wy) * s[0],       0,
      (xy - wz) * s[1],       (1 - (xx + zz)) * s[1], (yz + wx) * s[1],       0,
      (xz + wy) * s[2],       (yz - wx) * s[2],       (1 - (xx + yy)) * s[2], 0,
      t[0],                   t[1],                   t[2],                   1
    ]);
  }

  function readAccessor(gltf, buf, binOffset, accIdx) {
    const acc = gltf.accessors?.[accIdx];
    if (!acc || acc.bufferView == null) return null;
    const bv = gltf.bufferViews?.[acc.bufferView];
    if (!bv) return null;
    const comps = acc.type === 'SCALAR' ? 1 : acc.type === 'VEC2' ? 2 : acc.type === 'VEC3' ? 3 : acc.type === 'VEC4' ? 4 : 0;
    if (!comps) return null;
    const compBytes = acc.componentType === 5126 || acc.componentType === 5125 ? 4 : acc.componentType === 5123 ? 2 : acc.componentType === 5121 ? 1 : 0;
    if (!compBytes) return null;
    const stride = bv.byteStride || comps * compBytes;
    const base = binOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const dv = new DataView(buf);
    const out = new Float32Array(acc.count * comps);
    const norm = Boolean(acc.normalized);
    for (let i = 0; i < acc.count; i++) {
      const off = base + i * stride;
      for (let c = 0; c < comps; c++) {
        const p = off + c * compBytes;
        let v = 0;
        if (acc.componentType === 5126) v = dv.getFloat32(p, true);
        else if (acc.componentType === 5125) v = dv.getUint32(p, true);
        else if (acc.componentType === 5123) { v = dv.getUint16(p, true); if (norm) v /= 65535; }
        else if (acc.componentType === 5121) { v = dv.getUint8(p); if (norm) v /= 255; }
        out[i * comps + c] = v;
      }
    }
    return { data: out, comps, count: acc.count };
  }

  // Lazy Draco decoder used ONLY to extract exact 3D triangles/UVs for Display 1 (OIS)
  // picking when cockpit.glb is Draco-compressed. MFD never uses Draco and never writes to mainboard.
  let dracoModulePromise = null;
  function getDracoModule() {
    if (dracoModulePromise) return dracoModulePromise;
    const factory =
      typeof DracoDecoderModule === 'function'
        ? DracoDecoderModule
        : (typeof PAGE.DracoDecoderModule === 'function' ? PAGE.DracoDecoderModule : null);
    if (!factory) {
      dracoModulePromise = Promise.resolve(null);
      return dracoModulePromise;
    }
    dracoModulePromise = new Promise((resolve) => {
      try {
        const res = factory({});
        if (res && typeof res.then === 'function') res.then(resolve, () => resolve(null));
        else resolve(res || null);
      } catch {
        resolve(null);
      }
    });
    return dracoModulePromise;
  }

  function decodeDracoPrimitive(draco, gltf, buf, binOffset, prim) {
    const ext = prim.extensions?.KHR_draco_mesh_compression;
    if (!draco || !ext) return null;
    const bv = gltf.bufferViews?.[ext.bufferView];
    if (!bv) return null;
    const posId = ext.attributes?.POSITION;
    const uvId = ext.attributes?.TEXCOORD_0;
    if (posId == null || uvId == null) return null;

    const decoder = new draco.Decoder();
    const dBuf = new draco.DecoderBuffer();
    let mesh = null;
    let posArr = null;
    let uvArr = null;
    let faceArr = null;
    try {
      const bytes = new Int8Array(buf, binOffset + (bv.byteOffset || 0), bv.byteLength);
      dBuf.Init(bytes, bytes.byteLength);
      if (decoder.GetEncodedGeometryType(dBuf) !== draco.TRIANGULAR_MESH) return null;
      mesh = new draco.Mesh();
      const status = decoder.DecodeBufferToMesh(dBuf, mesh);
      if (!status || !status.ok()) return null;

      const posAttr = decoder.GetAttributeByUniqueId(mesh, posId);
      const uvAttr = decoder.GetAttributeByUniqueId(mesh, uvId);
      if (!posAttr || !uvAttr) return null;

      const numPts = mesh.num_points();
      const numFaces = mesh.num_faces();
      if (numPts <= 0 || numFaces <= 0) return null;

      posArr = new draco.DracoFloat32Array();
      if (!decoder.GetAttributeFloatForAllPoints(mesh, posAttr, posArr)) return null;
      const posData = new Float32Array(numPts * 3);
      for (let i = 0; i < posData.length; i++) posData[i] = posArr.GetValue(i);

      uvArr = new draco.DracoFloat32Array();
      if (!decoder.GetAttributeFloatForAllPoints(mesh, uvAttr, uvArr)) return null;
      const uvData = new Float32Array(numPts * 2);
      for (let i = 0; i < uvData.length; i++) uvData[i] = uvArr.GetValue(i);

      faceArr = new draco.DracoInt32Array();
      const idxData = new Uint32Array(numFaces * 3);
      for (let f = 0; f < numFaces; f++) {
        decoder.GetFaceFromMesh(mesh, f, faceArr);
        idxData[f * 3 + 0] = faceArr.GetValue(0);
        idxData[f * 3 + 1] = faceArr.GetValue(1);
        idxData[f * 3 + 2] = faceArr.GetValue(2);
      }
      return { posData, uvData, idxData, triCount: numFaces };
    } catch {
      return null;
    } finally {
      try { if (faceArr) draco.destroy(faceArr); } catch { /* ignore */ }
      try { if (uvArr) draco.destroy(uvArr); } catch { /* ignore */ }
      try { if (posArr) draco.destroy(posArr); } catch { /* ignore */ }
      try { if (mesh) draco.destroy(mesh); } catch { /* ignore */ }
      try { draco.destroy(dBuf); } catch { /* ignore */ }
      try { draco.destroy(decoder); } catch { /* ignore */ }
    }
  }

  function extractPanelQuadsFromGltf(gltf, buf, binOffset, uvRect, matIdxFilter = null, draco = null) {
    try {
      const nodes = gltf.nodes || [];
      const scene = gltf.scenes?.[gltf.scene ?? 0];
      const roots = scene?.nodes || (nodes.length ? [0] : []);
      const worldMats = new Array(nodes.length);
      const id = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

      const walk = (ni, parentMat) => {
        const node = nodes[ni];
        if (!node) return;
        const m = mulMat4(parentMat, mat4FromNode(node));
        worldMats[ni] = m;
        if (Array.isArray(node.children)) node.children.forEach((ci) => walk(ci, m));
      };
      roots.forEach((ri) => walk(ri, id));

      const u0 = uvRect.x / TEX_SIZE;
      const u1 = (uvRect.x + uvRect.w) / TEX_SIZE;
      const v0 = uvRect.y / TEX_SIZE;
      const v1 = (uvRect.y + uvRect.h) / TEX_SIZE;
      const eps = 0.025;

      const xform = (m, x, y, z) => [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14]
      ];

      const clusters = [];
      for (let ni = 0; ni < nodes.length; ni++) {
        const meshIdx = nodes[ni]?.mesh;
        const m = worldMats[ni];
        if (meshIdx == null || !m) continue;
        const mesh = gltf.meshes?.[meshIdx];
        if (!mesh?.primitives) continue;

        for (const prim of mesh.primitives) {
          if (prim.mode != null && prim.mode !== 4) continue;
          if (matIdxFilter != null && prim.material !== matIdxFilter) continue;

          let posData, uvData, idxData, triCount;
          if (prim.extensions?.KHR_draco_mesh_compression) {
            const dec = decodeDracoPrimitive(draco, gltf, buf, binOffset, prim);
            if (!dec) continue;
            posData = dec.posData;
            uvData = dec.uvData;
            idxData = dec.idxData;
            triCount = dec.triCount;
          } else {
            const posAcc = prim.attributes?.POSITION;
            const uvAcc = prim.attributes?.TEXCOORD_0;
            if (posAcc == null || uvAcc == null) continue;
            const pos = readAccessor(gltf, buf, binOffset, posAcc);
            const uvs = readAccessor(gltf, buf, binOffset, uvAcc);
            if (!pos || !uvs) continue;
            const idxAcc = prim.indices != null ? readAccessor(gltf, buf, binOffset, prim.indices) : null;
            posData = pos.data;
            uvData = uvs.data;
            idxData = idxAcc ? idxAcc.data : null;
            triCount = idxAcc ? Math.floor(idxAcc.count / 3) : Math.floor(pos.count / 3);
          }

          for (let t = 0; t < triCount; t++) {
            const i0 = idxData ? idxData[t * 3] : t * 3;
            const i1 = idxData ? idxData[t * 3 + 1] : t * 3 + 1;
            const i2 = idxData ? idxData[t * 3 + 2] : t * 3 + 2;

            const t0 = [uvData[i0 * 2], uvData[i0 * 2 + 1]];
            const t1 = [uvData[i1 * 2], uvData[i1 * 2 + 1]];
            const t2 = [uvData[i2 * 2], uvData[i2 * 2 + 1]];

            const inBox = [t0, t1, t2].every(([u, v]) => u >= u0 - eps && u <= u1 + eps && v >= v0 - eps && v <= v1 + eps);
            if (!inBox) continue;

            const uvArea = Math.abs((t1[0] - t0[0]) * (t2[1] - t0[1]) - (t2[0] - t0[0]) * (t1[1] - t0[1]));
            if (uvArea < 1e-6) continue;

            const p0 = xform(m, posData[i0 * 3], posData[i0 * 3 + 1], posData[i0 * 3 + 2]);
            const p1 = xform(m, posData[i1 * 3], posData[i1 * 3 + 1], posData[i1 * 3 + 2]);
            const p2 = xform(m, posData[i2 * 3], posData[i2 * 3 + 1], posData[i2 * 3 + 2]);

            const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
            const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
            let nx = uy * vz - uz * vy;
            let ny = uz * vx - ux * vz;
            let nz = ux * vy - uy * vx;
            const nlen = Math.hypot(nx, ny, nz);
            if (nlen < 1e-7) continue;
            nx /= nlen; ny /= nlen; nz /= nlen;

            const cx = (p0[0] + p1[0] + p2[0]) / 3;
            const cy = (p0[1] + p1[1] + p2[1]) / 3;
            const cz = (p0[2] + p1[2] + p2[2]) / 3;

            let target = clusters.find((cl) => {
              if (cl.matIdx !== prim.material) return false;
              const dot = cl.n[0] * nx + cl.n[1] * ny + cl.n[2] * nz;
              if (Math.abs(dot) < 0.96) return false;
              const pDist = Math.abs((p0[0] - cl.p[0]) * cl.n[0] + (p0[1] - cl.p[1]) * cl.n[1] + (p0[2] - cl.p[2]) * cl.n[2]);
              if (pDist >= 0.04) return false;
              return Math.hypot(cx - cl.cx, cy - cl.cy, cz - cl.cz) < 0.8;
            });
            if (!target) {
              target = { matIdx: prim.material, n: [nx, ny, nz], p: p0, cx, cy, cz, minU: 1, maxU: 0, minV: 1, maxV: 0, tris: [], nodeNames: new Set() };
              clusters.push(target);
            }
            if (nodes[ni]?.name) target.nodeNames.add(nodes[ni].name);
            for (const [u, v] of [t0, t1, t2]) {
              if (u < target.minU) target.minU = u;
              if (u > target.maxU) target.maxU = u;
              if (v < target.minV) target.minV = v;
              if (v > target.maxV) target.maxV = v;
            }
            target.tris.push({ p0, p1, p2, t0, t1, t2, area: uvArea });
          }
        }
      }

      const quads = [];
      for (const cl of clusters) {
        const ow = Math.max(0, Math.min(cl.maxU, u1) - Math.max(cl.minU, u0));
        const oh = Math.max(0, Math.min(cl.maxV, v1) - Math.max(cl.minV, v0));
        const score = ow * oh;
        if (score <= 0 || cl.tris.length === 0) continue;

        const evalCorner = (u, v) => {
          let chosen = cl.tris[0];
          let bestDist = Infinity;
          for (const tr of cl.tris) {
            const du1 = tr.t1[0] - tr.t0[0], dv1 = tr.t1[1] - tr.t0[1];
            const du2 = tr.t2[0] - tr.t0[0], dv2 = tr.t2[1] - tr.t0[1];
            if (Math.abs(du1 * dv2 - dv1 * du2) < 1e-9) continue;
            const cu = (tr.t0[0] + tr.t1[0] + tr.t2[0]) / 3;
            const cv = (tr.t0[1] + tr.t1[1] + tr.t2[1]) / 3;
            const d = Math.hypot(u - cu, v - cv);
            if (d < bestDist) { bestDist = d; chosen = tr; }
          }
          const { p0, p1, p2, t0, t1, t2 } = chosen;
          const du1 = t1[0] - t0[0], dv1 = t1[1] - t0[1];
          const du2 = t2[0] - t0[0], dv2 = t2[1] - t0[1];
          const det = du1 * dv2 - dv1 * du2;
          if (Math.abs(det) < 1e-9) return null;
          const du = u - t0[0], dv = v - t0[1];
          const a = (du * dv2 - dv * du2) / det;
          const b = (du1 * dv - dv1 * du) / det;
          return [
            p0[0] + a * (p1[0] - p0[0]) + b * (p2[0] - p0[0]),
            p0[1] + a * (p1[1] - p0[1]) + b * (p2[1] - p0[1]),
            p0[2] + a * (p1[2] - p0[2]) + b * (p2[2] - p0[2])
          ];
        };

        const tl = evalCorner(u0, v0);
        const tr = evalCorner(u1, v0);
        const bl = evalCorner(u0, v1);
        const br = evalCorner(u1, v1);
        if (tl && tr && bl && br) {
          quads.push({ matIdx: cl.matIdx, nodeNames: cl.nodeNames, cx: cl.cx, cy: cl.cy, cz: cl.cz, tl, tr, bl, br, tris: cl.tris, score });
        }
      }

      quads.sort((a, b) => (b.score - a.score) || (a.cx - b.cx));
      if (!quads.length) return [];
      const topScore = quads[0].score;
      return quads.filter((q) => q.score >= topScore * 0.45).slice(0, 4);
    } catch (err) {
      console.warn('[A350 OIS v9.5] Could not extract 3D corners from cockpit.glb:', err);
      return [];
    }
  }

  async function loadImageBitmapByIdx(gltf, buf, binOffset, idx, cache) {
    if (idx == null) return null;
    if (cache.has(idx)) return cache.get(idx);
    const def = gltf.images?.[idx];
    const bv = def && gltf.bufferViews?.[def.bufferView];
    if (!bv) { cache.set(idx, null); return null; }
    const blob = new Blob([new Uint8Array(buf, binOffset + (bv.byteOffset || 0), bv.byteLength)], {
      type: def.mimeType || 'image/png'
    });
    const bmp = await createImageBitmap(blob);
    cache.set(idx, bmp);
    return bmp;
  }

  async function loadCockpitData(ac) {
    const buf = await (await fetch(ac.aircraftRecord.fullPath + 'cockpit/cockpit.glb')).arrayBuffer();
    const dv = new DataView(buf);
    const jsonLen = dv.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
    const binOffset = 20 + jsonLen + 8;

    const cesPairs = collectCesiumMaterialPairs(ac);
    const gltfPairs = collectGltfMaterialPairs(gltf);
    const imgCache = new Map();

    // Load all 2048x2048 images from cockpit.glb and precompute row fingerprints.
    const gltf2kPairs = [];
    const candidates = [];
    const addCandidate = (imgIdx, img, matInfo) => {
      if (!img || img.width !== TEX_SIZE) return;
      if (!candidates.some((c) => c.imgIdx === imgIdx)) {
        candidates.push({ imgIdx, img, rows: computeBitmapSampleRows(img), matInfo });
      }
    };

    for (const gp of gltfPairs) {
      const bImg = await loadImageBitmapByIdx(gltf, buf, binOffset, gp.baseImgIdx, imgCache);
      const eImg = await loadImageBitmapByIdx(gltf, buf, binOffset, gp.emisImgIdx, imgCache);
      const bOk = bImg && bImg.width === TEX_SIZE;
      const eOk = eImg && eImg.width === TEX_SIZE;
      if (bOk) addCandidate(gp.baseImgIdx, bImg, gp);
      if (eOk) addCandidate(gp.emisImgIdx, eImg, gp);
      if (bOk || eOk) {
        gltf2kPairs.push({ ...gp, bImg: bOk ? bImg : null, eImg: eOk ? eImg : null });
      }
    }

    const matchTexture = (tex) => {
      if (!tex) return { img: null, matInfo: null };
      const texRows = readTextureSampleRows(tex);
      if (texRows && candidates.length > 0) {
        const flippedRows = [...texRows].reverse();
        let best = null;
        let bestScore = Infinity;
        for (const cand of candidates) {
          const score = Math.min(rowDiffScore(texRows, cand.rows), rowDiffScore(flippedRows, cand.rows));
          if (score < bestScore) { bestScore = score; best = cand; }
        }
        if (best && bestScore < 18) {
          return { img: best.img, matInfo: best.matInfo };
        }
      }
      // Fallback: snapshot the exact GPU pixels so we never overwrite a mesh with the wrong texture.
      const snap = snapshotTextureToCanvas(tex);
      return { img: snap, matInfo: null };
    };

    const layers = [];
    for (let i = 0; i < cesPairs.length; i++) {
      const cp = cesPairs[i];
      const bMatch = matchTexture(cp.bt);
      const eMatch = matchTexture(cp.et);
      const gpFallback = gltf2kPairs[i] || null;
      const matInfo = bMatch.matInfo || eMatch.matInfo ||
        (cp.nodeName ? gltf2kPairs.find((g) => g.name && cp.nodeName.toLowerCase().includes(g.name.toLowerCase())) : null) ||
        gpFallback;
      const name = matInfo?.name || cp.nodeName || `layer_${i}`;
      const matIdx = matInfo?.matIdx ?? null;
      const baseImg = bMatch.img || gpFallback?.bImg || null;
      const emisImg = eMatch.img || gpFallback?.eImg || null;
      layers.push(createLayer(name, matIdx, cp.mat, cp.nodeNames, cp.bt, cp.et, baseImg, emisImg));
    }

    const mainLayer = layers.find((l) => /mainb/i.test(l.name)) || layers[1] || layers[0];

    let oisQuads = extractPanelQuadsFromGltf(gltf, buf, binOffset, OIS_UV, mainLayer?.matIdx ?? null, null);
    if (!oisQuads.length) oisQuads = extractPanelQuadsFromGltf(gltf, buf, binOffset, OIS_UV, null, null);

    // Only invoke Draco decoder if cockpit.glb had Draco-compressed OIS geometry.
    if (!oisQuads.length) {
      const hasDraco = (gltf.meshes || []).some((m) =>
        (m.primitives || []).some((p) => p.extensions?.KHR_draco_mesh_compression)
      );
      if (hasDraco) {
        const draco = await getDracoModule();
        if (draco) {
          oisQuads = extractPanelQuadsFromGltf(gltf, buf, binOffset, OIS_UV, mainLayer?.matIdx ?? null, draco);
          if (!oisQuads.length) oisQuads = extractPanelQuadsFromGltf(gltf, buf, binOffset, OIS_UV, null, draco);
        }
      }
    }

    return {
      gltf, buf, binOffset, layers,
      bitmaps: Array.from(imgCache.values()).filter(Boolean),
      oisQuads
    };
  }

  /* ==========================================================================
   * 9. 3D PICKING FOR DISPLAY 1 (OIS) - Exact Möller–Trumbore ray-triangle picking
   *    (matches the working MFD picker; uses exact glTF triangles when available)
   * ======================================================================== */

  function createProjector(ac, oisQuads) {
    const Cesium = PAGE.Cesium;
    const scl = ac.cockpitSetup.scale || [1, 1, 1];
    const invMat = new Cesium.Matrix4();
    const scratchAxisMat = new Cesium.Matrix4();
    const ray = new Cesium.Ray();
    const winPos = new Cesium.Cartesian2();
    const localOrig = new Cesium.Cartesian3();
    const localDir = new Cesium.Cartesian3();
    const endWorld = new Cesium.Cartesian3();
    const endLocal = new Cesium.Cartesian3();
    const testPt = new Cesium.Cartesian3();
    const testWorld = new Cesium.Cartesian3();
    const mfdWorldRef = new Cesium.Cartesian3();
    const mfdLocalRef = new Cesium.Cartesian3(MFD_CENTER[0], MFD_CENTER[1], MFD_CENTER[2]);

    const edge1 = new Cesium.Cartesian3();
    const edge2 = new Cesium.Cartesian3();
    const hVec = new Cesium.Cartesian3();
    const sVec = new Cesium.Cartesian3();
    const qVec = new Cesium.Cartesian3();

    const u0 = OIS_UV.x / TEX_SIZE;
    const uSpan = OIS_UV.w / TEX_SIZE;
    const v0 = OIS_UV.y / TEX_SIZE;
    const vSpan = OIS_UV.h / TEX_SIZE;

    const toVec3 = (arr) => new Cesium.Cartesian3(arr[0], arr[1], arr[2]);

    const hasGltfOis = Array.isArray(oisQuads) && oisQuads.length > 0 && oisQuads.some((q) => Array.isArray(q.tris) && q.tris.length > 0);
    const tris = [];
    let centroidSum = [0, 0, 0];
    let centroidCount = 0;

    if (hasGltfOis) {
      for (const q of oisQuads) {
        for (const tr of q.tris || []) {
          tris.push({
            v0: toVec3(tr.p0),
            v1: toVec3(tr.p1),
            v2: toVec3(tr.p2),
            t0: tr.t0,
            t1: tr.t1,
            t2: tr.t2
          });
          centroidSum[0] += (tr.p0[0] + tr.p1[0] + tr.p2[0]) / 3;
          centroidSum[1] += (tr.p0[1] + tr.p1[1] + tr.p2[1]) / 3;
          centroidSum[2] += (tr.p0[2] + tr.p1[2] + tr.p2[2]) / 3;
          centroidCount++;
        }
      }
    } else {
      // Fallback only if cockpit.glb is Draco-compressed and the decoder is unavailable.
      const toModel = ([lx, ly, lz]) => [ly / scl[1], lz / scl[2], lx / scl[0]];
      const tl = toModel(OIS_CORNERS.tl);
      const tr = toModel(OIS_CORNERS.tr);
      const bl = toModel(OIS_CORNERS.bl);
      const br = [tr[0] + bl[0] - tl[0], tr[1] + bl[1] - tl[1], tr[2] + bl[2] - tl[2]];
      const uvTL = [u0, v0];
      const uvTR = [u0 + uSpan, v0];
      const uvBL = [u0, v0 + vSpan];
      const uvBR = [u0 + uSpan, v0 + vSpan];
      tris.push({ v0: toVec3(tr), v1: toVec3(tl), v2: toVec3(br), t0: uvTR, t1: uvTL, t2: uvBR });
      tris.push({ v0: toVec3(bl), v1: toVec3(br), v2: toVec3(tl), t0: uvBL, t1: uvBR, t2: uvTL });
      centroidSum = [
        (tl[0] + tr[0] + bl[0] + br[0]) / 4,
        (tl[1] + tr[1] + bl[1] + br[1]) / 4,
        (tl[2] + tr[2] + bl[2] + br[2]) / 4
      ];
      centroidCount = 1;
      console.warn('[A350 OIS v9.5] Exact glTF OIS triangles unavailable; using fallback OIS_CORNERS.');
    }

    const oisCentroid = new Cesium.Cartesian3(
      centroidSum[0] / Math.max(1, centroidCount),
      centroidSum[1] / Math.max(1, centroidCount),
      centroidSum[2] / Math.max(1, centroidCount)
    );

    const isCockpitCam = () => {
      const cam = PAGE.geofs?.camera;
      if (!cam) return false;
      const mode = cam.currentMode;
      const name = String(
        cam.currentModeName ||
        cam.currentName ||
        cam.modes?.[mode]?.name ||
        cam.definitions?.[mode]?.name ||
        ''
      ).toLowerCase();
      return mode === 1 || name.includes('cockpit') || name.includes('vc');
    };

    // Match the exact same matrix source as MFD (sg._computedModelMatrix); if a raw glTF vertex
    // buffer needs axisCorrectionMatrix to land near MFD_CENTER (~1.0 m away), detect it cleanly.
    let lockedMode = null; // 'sg' | 'sgAxis' | 'model'
    const getActiveMatrix = (model) => {
      const sg = model?._sceneGraph;
      const baseSg = sg?._computedModelMatrix || sg?.computedModelMatrix || model?._computedModelMatrix || model?.computedModelMatrix || model?.modelMatrix || null;
      if (!baseSg) return null;

      const evalMat = (key) => {
        if (key === 'sg') return baseSg;
        if (key === 'model') return model?._computedModelMatrix || model?.modelMatrix || baseSg;
        if (key === 'sgAxis' && sg?._axisCorrectionMatrix) {
          try {
            return Cesium.Matrix4.multiplyTransformation(baseSg, sg._axisCorrectionMatrix, scratchAxisMat);
          } catch {
            return null;
          }
        }
        return null;
      };

      if (lockedMode) {
        const m = evalMat(lockedMode);
        if (m) return m;
        lockedMode = null;
      }

      Cesium.Matrix4.multiplyByPoint(baseSg, mfdLocalRef, mfdWorldRef);
      const candidates = ['sg', 'sgAxis', 'model'];
      let bestKey = 'sg';
      let bestDist = Infinity;
      for (const key of candidates) {
        const m = evalMat(key);
        if (!m) continue;
        Cesium.Matrix4.multiplyByPoint(m, oisCentroid, testWorld);
        const d = Cesium.Cartesian3.distance(testWorld, mfdWorldRef);
        if (d < bestDist) {
          bestDist = d;
          bestKey = key;
        }
      }
      if (bestDist < 3.0) lockedMode = bestKey;
      return evalMat(bestKey) || baseSg;
    };

    const intersectTriangle = (orig, dir, tri) => {
      const EPS = 1e-7;
      Cesium.Cartesian3.subtract(tri.v1, tri.v0, edge1);
      Cesium.Cartesian3.subtract(tri.v2, tri.v0, edge2);
      Cesium.Cartesian3.cross(dir, edge2, hVec);
      const a = Cesium.Cartesian3.dot(edge1, hVec);
      if (a > -EPS && a < EPS) return null;

      const f = 1.0 / a;
      Cesium.Cartesian3.subtract(orig, tri.v0, sVec);
      const u = f * Cesium.Cartesian3.dot(sVec, hVec);
      if (u < -1e-4 || u > 1.0001) return null;

      Cesium.Cartesian3.cross(sVec, edge1, qVec);
      const v = f * Cesium.Cartesian3.dot(dir, qVec);
      if (v < -1e-4 || u + v > 1.0001) return null;

      const t = f * Cesium.Cartesian3.dot(edge2, qVec);
      if (t <= 0.02 || t > 5.0) return null;

      const w = 1.0 - u - v;
      const su = w * tri.t0[0] + u * tri.t1[0] + v * tri.t2[0];
      const sv = w * tri.t0[1] + u * tri.t1[1] + v * tri.t2[1];
      const px = ((su - u0) / uSpan) * UV_W;
      const py = ((sv - v0) / vSpan) * UV_H;
      if (px < 0 || px > UV_W || py < 0 || py > UV_H) return null;
      return { t, x: px, y: py };
    };

    const screenToOisCanvas = (clientX, clientY) => {
      if (!isCockpitCam() || !tris.length) return null;
      const viewer = PAGE.geofs?.api?.viewer;
      const model = ac.parts?.cockpit?.object3d?.model?._model;
      const canvas = viewer?.canvas;
      if (!viewer || !model || !canvas) return null;

      const mat = getActiveMatrix(model);
      if (!mat) return null;

      const rect = canvas.getBoundingClientRect();
      winPos.x = clientX - rect.left;
      winPos.y = clientY - rect.top;
      if (winPos.x < 0 || winPos.y < 0 || winPos.x > rect.width || winPos.y > rect.height) return null;

      const pickRay = viewer.camera.getPickRay(winPos, ray);
      if (!pickRay) return null;

      try {
        Cesium.Matrix4.inverseTransformation(mat, invMat);
      } catch {
        return null;
      }

      Cesium.Matrix4.multiplyByPoint(invMat, pickRay.origin, localOrig);
      Cesium.Cartesian3.add(pickRay.origin, pickRay.direction, endWorld);
      Cesium.Matrix4.multiplyByPoint(invMat, endWorld, endLocal);
      Cesium.Cartesian3.subtract(endLocal, localOrig, localDir);
      Cesium.Cartesian3.normalize(localDir, localDir);

      let best = null;
      for (let i = 0; i < tris.length; i++) {
        const hit = intersectTriangle(localOrig, localDir, tris[i]);
        if (hit && (!best || hit.t < best.t)) best = hit;
      }
      return best ? { x: best.x, y: best.y } : null;
    };

    const debugOisInfo = () => {
      const model = ac.parts?.cockpit?.object3d?.model?._model;
      const viewer = PAGE.geofs?.api?.viewer;
      if (!model || !viewer) return null;
      const mat = getActiveMatrix(model);
      if (!mat) return null;
      testPt.x = oisCentroid.x;
      testPt.y = oisCentroid.y;
      testPt.z = oisCentroid.z;
      Cesium.Matrix4.multiplyByPoint(mat, testPt, testWorld);
      const toWin =
        Cesium.SceneTransforms.worldToWindowCoordinates ||
        Cesium.SceneTransforms.wgs84ToWindowCoordinates;
      const w = toWin ? toWin(viewer.scene, testWorld, new Cesium.Cartesian2()) : null;
      return { mode: hasGltfOis ? 'glTF-raycast' : 'fallback-raycast', tris: tris.length, matrix: lockedMode || 'sg', centerWin: w ? `${Math.round(w.x)},${Math.round(w.y)}` : 'offscreen' };
    };

    return { screenToOisCanvas, debugOisInfo };
  }

  function handleOisClick(pt) {
    if (pt.x >= 2 && pt.x <= 2 + SIDE_W && pt.y >= BODY_Y && pt.y <= BODY_Y + BODY_H) {
      if (pt.y <= BODY_Y + 28) {
        const idx = Math.floor((pt.x - 5) / ((SIDE_W - 8) / 3));
        if (OIS_TABS[idx]) STATE.activeTab = OIS_TABS[idx];
      } else if (STATE.activeTab === 'CHKL') {
        if (pt.y >= BODY_Y + BODY_H - 25) {
          STATE.checklist.forEach((c) => (c.checked = false));
        } else {
          const idx = Math.floor((pt.y - CHECKLIST_ROW0_Y) / CHECKLIST_ROW_H);
          const item = STATE.checklist[idx];
          if (item && pt.y >= CHECKLIST_ROW0_Y && checklistRowVisible(idx)) item.checked = !item.checked;
        }
      }
      return;
    }

    const barX = UV_W - BAR_W - 2;
    if (pt.x >= barX && pt.x <= barX + BAR_W && pt.y >= BODY_Y && pt.y <= BODY_Y + BODY_H) {
      const btn = Math.floor((pt.y - (BODY_Y + 8)) / 36);
      const ri = STATE.ranges.indexOf(STATE.rangeNM);
      if (btn === 0 && ri > 0) STATE.rangeNM = STATE.ranges[ri - 1];
      else if (btn === 1 && ri < STATE.ranges.length - 1) STATE.rangeNM = STATE.ranges[ri + 1];
      else if (btn === 2) STATE.northUp = !STATE.northUp;
      else if (btn === 3) STATE.darkMode = !STATE.darkMode;
      return;
    }

    if (pt.y >= UV_H - BOT_H) {
      const skIdx = Math.floor((pt.x - 5) / ((UV_W - 12) / OIS_SOFTKEYS.length));
      if (skIdx === 0 || skIdx === 4) STATE.activeTab = 'CHKL';
      else if (skIdx === 1 || skIdx === 3) STATE.activeTab = 'INFO';
      else if (skIdx === 2) STATE.activeTab = 'PERF';
    }
  }

  /* ==========================================================================
   * 10. STANDALONE A350 MFD (Cesium.Primitive + Raycast + Scratchpad + Pop-Out)
   *     NEVER writes MFD pixels to mainboard or any cockpit texture atlas.
   * ======================================================================== */

  let activeScratchpad = null;

  function closeMfdScratchpad() {
    if (!activeScratchpad) return;
    const sp = activeScratchpad;
    activeScratchpad = null;
    try { sp.abort.abort(); } catch { /* ignore */ }
    try { sp.root.remove(); } catch { /* ignore */ }
  }

  function openMfdScratchpad(opts) {
    closeMfdScratchpad();
    const {
      title = 'FMS SCRATCHPAD',
      value = '',
      placeholder = '',
      maxLength = 64,
      onConfirm
    } = opts || {};

    const abort = new AbortController();
    const root = document.createElement('div');
    root.id = 'a350-mfd-scratchpad';
    root.setAttribute('data-a350-mfd-ui', '1');
    root.style.cssText =
      'position:fixed;inset:0;z-index:2147483640;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(2,6,14,0.62);font-family:Consolas,"Courier New",monospace;';

    const card = document.createElement('div');
    card.style.cssText =
      'background:#0a1524;border:1px solid #38bdf8;border-radius:6px;padding:14px 16px;min-width:340px;max-width:92vw;' +
      'box-shadow:0 16px 40px rgba(0,0,0,0.65);color:#e2e8f0;';

    const hdr = document.createElement('div');
    hdr.textContent = title;
    hdr.style.cssText = 'color:#38bdf8;font-size:13px;font-weight:700;letter-spacing:0.6px;margin-bottom:8px;';

    const input = document.createElement('input');
    input.type = 'text';
    input.value = String(value ?? '');
    input.placeholder = placeholder;
    input.maxLength = maxLength;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.style.cssText =
      'width:100%;box-sizing:border-box;background:#050b14;color:#00ff66;border:1px solid #1e3a5f;' +
      'border-radius:4px;padding:8px 10px;font:700 15px Consolas,"Courier New",monospace;outline:none;';

    const errEl = document.createElement('div');
    errEl.style.cssText = 'color:#fbbf24;font-size:11px;min-height:16px;margin-top:6px;';

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:10px;';

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.textContent = 'CANCEL (ESC)';
    btnCancel.style.cssText =
      'background:#102033;color:#94a3b8;border:1px solid #334155;border-radius:4px;' +
      'padding:5px 10px;font:700 11px Consolas,monospace;cursor:pointer;';

    const btnOk = document.createElement('button');
    btnOk.type = 'button';
    btnOk.textContent = 'ENTER';
    btnOk.style.cssText =
      'background:#0369a1;color:#ffffff;border:1px solid #38bdf8;border-radius:4px;' +
      'padding:5px 14px;font:700 11px Consolas,monospace;cursor:pointer;';

    row.appendChild(btnCancel);
    row.appendChild(btnOk);
    card.appendChild(hdr);
    card.appendChild(input);
    card.appendChild(errEl);
    card.appendChild(row);
    root.appendChild(card);

    const submit = () => {
      if (typeof onConfirm === 'function') {
        const err = onConfirm(input.value.trim());
        if (err) {
          errEl.textContent = String(err);
          input.focus();
          return;
        }
      }
      if (STATE.session?.mfd) markMfdDirty(STATE.session.mfd);
      closeMfdScratchpad();
    };

    const stopAllKey = (e) => {
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      if (e.type === 'keydown') {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeMfdScratchpad();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          submit();
        }
      }
    };

    // Capture keyboard events strictly so GeoFS flight bindings never fire while typing.
    root.addEventListener('keydown', stopAllKey, { capture: true, signal: abort.signal });
    root.addEventListener('keyup', stopAllKey, { capture: true, signal: abort.signal });
    root.addEventListener('keypress', stopAllKey, { capture: true, signal: abort.signal });
    root.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      if (e.target === root) closeMfdScratchpad();
    }, { signal: abort.signal });
    root.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal: abort.signal });
    root.addEventListener('click', (e) => e.stopPropagation(), { signal: abort.signal });

    btnCancel.addEventListener('click', closeMfdScratchpad, { signal: abort.signal });
    btnOk.addEventListener('click', submit, { signal: abort.signal });

    document.body.appendChild(root);
    activeScratchpad = { root, abort };
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  function markMfdDirty(mfd) {
    if (!mfd) return;
    mfd.needsRedraw = true;
    mfd.texDirty = true;
    PAGE.geofs?.api?.viewer?.scene?.requestRender?.();
  }

  function computeOffsetQuadVertices(offsetM) {
    const nx = MFD_NORMAL[0] * offsetM;
    const ny = MFD_NORMAL[1] * offsetM;
    const nz = MFD_NORMAL[2] * offsetM;
    const pos = new Float64Array(MFD_QUAD_POSITIONS.length * 3);
    for (let i = 0; i < MFD_QUAD_POSITIONS.length; i++) {
      const p = MFD_QUAD_POSITIONS[i];
      pos[i * 3 + 0] = p[0] + nx;
      pos[i * 3 + 1] = p[1] + ny;
      pos[i * 3 + 2] = p[2] + nz;
    }
    return pos;
  }

  function buildMfdPrimitive(canvas, offsetM, initialMatrix = null) {
    const Cesium = PAGE.Cesium;
    const posArr = computeOffsetQuadVertices(offsetM);
    const normArr = new Float32Array(MFD_QUAD_POSITIONS.length * 3);
    const stArr = new Float32Array(MFD_QUAD_STS.length * 2);

    for (let i = 0; i < MFD_QUAD_POSITIONS.length; i++) {
      normArr[i * 3 + 0] = MFD_NORMAL[0];
      normArr[i * 3 + 1] = MFD_NORMAL[1];
      normArr[i * 3 + 2] = MFD_NORMAL[2];
    }
    for (let i = 0; i < MFD_QUAD_STS.length; i++) {
      stArr[i * 2 + 0] = MFD_QUAD_STS[i][0];
      stArr[i * 2 + 1] = MFD_QUAD_STS[i][1];
    }

    const localBoundingSphere = Cesium.BoundingSphere.fromVertices(posArr);
    const geometry = new Cesium.Geometry({
      attributes: {
        position: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.DOUBLE,
          componentsPerAttribute: 3,
          values: posArr
        }),
        normal: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 3,
          values: normArr
        }),
        st: new Cesium.GeometryAttribute({
          componentDatatype: Cesium.ComponentDatatype.FLOAT,
          componentsPerAttribute: 2,
          values: stArr
        })
      },
      indices: new Uint16Array([0, 1, 2, 3, 4, 5]),
      primitiveType: Cesium.PrimitiveType.TRIANGLES,
      boundingSphere: localBoundingSphere
    });

    const instance = new Cesium.GeometryInstance({
      geometry,
      id: 'a350_mfd_quad'
    });

    const material = Cesium.Material.fromType('Image', {
      image: canvas,
      repeat: new Cesium.Cartesian2(1.0, 1.0)
    });

    const appearance = new Cesium.MaterialAppearance({
      material,
      flat: true,
      faceForward: false,
      translucent: false,
      closed: false,
      renderState: {
        depthTest: { enabled: true },
        depthMask: true,
        cull: { enabled: false },
        polygonOffset: { enabled: true, factor: -2, units: -4 }
      }
    });

    const primitive = new Cesium.Primitive({
      geometryInstances: instance,
      appearance,
      asynchronous: false,
      allowPicking: false,
      cull: false,
      modelMatrix: initialMatrix ? Cesium.Matrix4.clone(initialMatrix) : Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY)
    });
    primitive.cull = false;
    primitive.show = true;
    return { primitive, localBoundingSphere };
  }

  function syncMfdWebGLTexture(primitive, canvas, scene) {
    const tex = primitive?.appearance?.material?._textures?.image;
    const webglTex = tex?._texture;
    const gl = tex?._context?._gl || scene?.context?._gl;
    if (!tex || !webglTex || !gl) return false;
    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) return false;

    const isWebGL2 =
      (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) ||
      gl.UNPACK_ROW_LENGTH !== undefined;

    const prevActive = gl.getParameter(gl.ACTIVE_TEXTURE);
    const prevBind = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const prevFlipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    const prevPremul = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    const prevAlign = gl.getParameter(gl.UNPACK_ALIGNMENT);
    const prevColorspace = gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL);
    const prevRowLen = isWebGL2 ? gl.getParameter(gl.UNPACK_ROW_LENGTH) : 0;
    const prevSkipPx = isWebGL2 ? gl.getParameter(gl.UNPACK_SKIP_PIXELS) : 0;
    const prevSkipRows = isWebGL2 ? gl.getParameter(gl.UNPACK_SKIP_ROWS) : 0;

    try {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, webglTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      if (isWebGL2) {
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      }

      if (tex._width === canvas.width && tex._height === canvas.height) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        tex._width = canvas.width;
        tex._height = canvas.height;
      }

      if (isWebGL2) {
        const minFilter = gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER);
        if (
          minFilter === gl.NEAREST_MIPMAP_NEAREST ||
          minFilter === gl.LINEAR_MIPMAP_NEAREST ||
          minFilter === gl.NEAREST_MIPMAP_LINEAR ||
          minFilter === gl.LINEAR_MIPMAP_LINEAR
        ) {
          gl.generateMipmap(gl.TEXTURE_2D);
        }
      }
      return true;
    } catch {
      return false;
    } finally {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, prevBind);
      gl.activeTexture(prevActive);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, prevFlipY);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, prevPremul);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, prevAlign);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, prevColorspace);
      if (isWebGL2) {
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, prevRowLen);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, prevSkipPx);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, prevSkipRows);
      }
    }
  }

  function createMfdRaycaster() {
    const Cesium = PAGE.Cesium;
    const invMat = new Cesium.Matrix4();
    const ray = new Cesium.Ray();
    const winPos = new Cesium.Cartesian2();
    const localOrig = new Cesium.Cartesian3();
    const localDir = new Cesium.Cartesian3();
    const endWorld = new Cesium.Cartesian3();
    const endLocal = new Cesium.Cartesian3();

    const edge1 = new Cesium.Cartesian3();
    const edge2 = new Cesium.Cartesian3();
    const hVec = new Cesium.Cartesian3();
    const sVec = new Cesium.Cartesian3();
    const qVec = new Cesium.Cartesian3();

    const tris = [
      { v0: new Cesium.Cartesian3(), v1: new Cesium.Cartesian3(), v2: new Cesium.Cartesian3(), st0: MFD_QUAD_STS[0], st1: MFD_QUAD_STS[1], st2: MFD_QUAD_STS[2] },
      { v0: new Cesium.Cartesian3(), v1: new Cesium.Cartesian3(), v2: new Cesium.Cartesian3(), st0: MFD_QUAD_STS[3], st1: MFD_QUAD_STS[4], st2: MFD_QUAD_STS[5] }
    ];

    const updateOffset = (offsetM) => {
      const nx = MFD_NORMAL[0] * offsetM;
      const ny = MFD_NORMAL[1] * offsetM;
      const nz = MFD_NORMAL[2] * offsetM;
      const setV = (out, p) => {
        out.x = p[0] + nx;
        out.y = p[1] + ny;
        out.z = p[2] + nz;
      };
      setV(tris[0].v0, MFD_QUAD_POSITIONS[0]);
      setV(tris[0].v1, MFD_QUAD_POSITIONS[1]);
      setV(tris[0].v2, MFD_QUAD_POSITIONS[2]);
      setV(tris[1].v0, MFD_QUAD_POSITIONS[3]);
      setV(tris[1].v1, MFD_QUAD_POSITIONS[4]);
      setV(tris[1].v2, MFD_QUAD_POSITIONS[5]);
    };

    const isCockpitCam = () => {
      const cam = PAGE.geofs?.camera;
      if (!cam) return false;
      const mode = cam.currentMode;
      const name = String(
        cam.currentModeName ||
        cam.currentName ||
        cam.modes?.[mode]?.name ||
        cam.definitions?.[mode]?.name ||
        ''
      ).toLowerCase();
      return mode === 1 || name.includes('cockpit') || name.includes('vc');
    };

    const intersectTriangle = (orig, dir, tri) => {
      const EPS = 1e-7;
      Cesium.Cartesian3.subtract(tri.v1, tri.v0, edge1);
      Cesium.Cartesian3.subtract(tri.v2, tri.v0, edge2);
      Cesium.Cartesian3.cross(dir, edge2, hVec);
      const a = Cesium.Cartesian3.dot(edge1, hVec);
      if (a > -EPS && a < EPS) return null;

      const f = 1.0 / a;
      Cesium.Cartesian3.subtract(orig, tri.v0, sVec);
      const u = f * Cesium.Cartesian3.dot(sVec, hVec);
      if (u < 0.0 || u > 1.0) return null;

      Cesium.Cartesian3.cross(sVec, edge1, qVec);
      const v = f * Cesium.Cartesian3.dot(dir, qVec);
      if (v < 0.0 || u + v > 1.0) return null;

      const t = f * Cesium.Cartesian3.dot(edge2, qVec);
      if (t <= 0.02 || t > 5.0) return null;

      const w = 1.0 - u - v;
      const su = w * tri.st0[0] + u * tri.st1[0] + v * tri.st2[0];
      const sv = w * tri.st0[1] + u * tri.st1[1] + v * tri.st2[1];
      return {
        t,
        x: clamp(su * MFD_CANVAS_W, 0, MFD_CANVAS_W),
        y: clamp((1.0 - sv) * MFD_CANVAS_H, 0, MFD_CANVAS_H)
      };
    };

    const pick = (clientX, clientY, modelMatrix) => {
      if (!isCockpitCam() || !modelMatrix) return null;
      const viewer = PAGE.geofs?.api?.viewer;
      const canvas = viewer?.canvas;
      if (!viewer || !canvas) return null;
      const rect = canvas.getBoundingClientRect();
      winPos.x = clientX - rect.left;
      winPos.y = clientY - rect.top;
      if (winPos.x < 0 || winPos.y < 0 || winPos.x > rect.width || winPos.y > rect.height) return null;

      const pickRay = viewer.camera.getPickRay(winPos, ray);
      if (!pickRay) return null;

      try {
        Cesium.Matrix4.inverseTransformation(modelMatrix, invMat);
      } catch {
        return null;
      }

      Cesium.Matrix4.multiplyByPoint(invMat, pickRay.origin, localOrig);
      Cesium.Cartesian3.add(pickRay.origin, pickRay.direction, endWorld);
      Cesium.Matrix4.multiplyByPoint(invMat, endWorld, endLocal);
      Cesium.Cartesian3.subtract(endLocal, localOrig, localDir);
      Cesium.Cartesian3.normalize(localDir, localDir);

      const h0 = intersectTriangle(localOrig, localDir, tris[0]);
      const h1 = intersectTriangle(localOrig, localDir, tris[1]);
      if (h0 && h1) return h0.t <= h1.t ? { x: h0.x, y: h0.y } : { x: h1.x, y: h1.y };
      if (h0) return { x: h0.x, y: h0.y };
      if (h1) return { x: h1.x, y: h1.y };
      return null;
    };

    updateOffset(MFD_STATE.offsetM);
    return { pick, updateOffset };
  }

  function createMfdController(ac) {
    const Cesium = PAGE.Cesium;
    const viewer = PAGE.geofs?.api?.viewer;
    const scene = viewer?.scene;
    if (!Cesium || !viewer || !scene) return null;

    const canvas = document.createElement('canvas');
    canvas.width = MFD_CANVAS_W;
    canvas.height = MFD_CANVAS_H;
    const ctx = canvas.getContext('2d');

    const raycaster = createMfdRaycaster();
    let primitive = null;
    let localBoundingSphere = null;
    let activeCommands = [];
    let lastMatrix = null;
    let lastWebglTex = null;
    let hookedModel = null;
    let origModelUpdate = null;
    let popoutOpen = false;
    let popoutHover = null;
    const worldBoundingSphere = new Cesium.BoundingSphere();
    const uiAbort = new AbortController();

    const getComputedCockpitMatrix = () => {
      const model = ac.parts?.cockpit?.object3d?.model?._model;
      const sg = model?._sceneGraph;
      return (
        sg?._computedModelMatrix ||
        sg?.computedModelMatrix ||
        model?._computedModelMatrix ||
        model?.computedModelMatrix ||
        model?.modelMatrix ||
        null
      );
    };

    const syncCommandsToMatrix = (mat) => {
      if (!primitive || !mat) return;
      lastMatrix = mat;
      Cesium.Matrix4.clone(mat, primitive.modelMatrix);
      if (localBoundingSphere) {
        Cesium.BoundingSphere.transform(localBoundingSphere, mat, worldBoundingSphere);
      }
      for (let i = 0; i < activeCommands.length; i++) {
        const cmd = activeCommands[i];
        if (!cmd) continue;
        cmd.cull = false;
        if (cmd.modelMatrix) {
          if (cmd.modelMatrix !== primitive.modelMatrix) {
            Cesium.Matrix4.clone(mat, cmd.modelMatrix);
          }
        } else {
          cmd.modelMatrix = Cesium.Matrix4.clone(mat);
        }
        if (localBoundingSphere) {
          cmd.boundingVolume = worldBoundingSphere;
        }
      }
    };

    const wrappedModelUpdate = function (frameState) {
      const ret = origModelUpdate.call(this, frameState);
      // Immediately after cockpitModel.update() recomputes sg._computedModelMatrix for THIS frame,
      // sync every MFD DrawCommand so there is strictly 0-frame lag even during violent spawn bounces.
      const mat = getComputedCockpitMatrix();
      if (mat) syncCommandsToMatrix(mat);
      return ret;
    };

    const unhookModel = () => {
      if (hookedModel && origModelUpdate) {
        try {
          if (hookedModel.update === wrappedModelUpdate) {
            hookedModel.update = origModelUpdate;
          }
        } catch { /* ignore */ }
      }
      hookedModel = null;
      origModelUpdate = null;
    };

    const ensureModelHooked = () => {
      const model = ac.parts?.cockpit?.object3d?.model?._model;
      if (!model || typeof model.update !== 'function') return;
      if (hookedModel === model) return;
      unhookModel();
      hookedModel = model;
      origModelUpdate = model.update;
      model.update = wrappedModelUpdate;
    };

    const ensurePrimitiveMounted = () => {
      if (!primitive) return;
      try {
        if (primitive.isDestroyed?.()) {
          mountPrimitive();
          return;
        }
        if (!scene.primitives.contains(primitive)) {
          scene.primitives.add(primitive);
          mfd.texDirty = true;
        }
      } catch { /* ignore */ }
    };

    const mountPrimitive = () => {
      if (primitive) {
        try { scene.primitives.remove(primitive); } catch { /* ignore */ }
        primitive = null;
      }
      activeCommands = [];
      lastWebglTex = null;
      const initialMat = getComputedCockpitMatrix() || lastMatrix;
      if (initialMat) lastMatrix = initialMat;
      const built = buildMfdPrimitive(canvas, MFD_STATE.offsetM, initialMat);
      primitive = built.primitive;
      localBoundingSphere = built.localBoundingSphere;

      const origPrimUpdate = primitive.update.bind(primitive);
      primitive.update = (frameState) => {
        const matBefore = getComputedCockpitMatrix();
        if (matBefore) {
          lastMatrix = matBefore;
          Cesium.Matrix4.clone(matBefore, primitive.modelMatrix);
        }
        const cmdList = frameState?.commandList;
        const startIdx = cmdList ? cmdList.length : 0;
        origPrimUpdate(frameState);
        if (cmdList && cmdList.length > startIdx) {
          activeCommands = cmdList.slice(startIdx);
          const matAfter = getComputedCockpitMatrix() || matBefore;
          if (matAfter) syncCommandsToMatrix(matAfter);
        } else {
          activeCommands = [];
        }
      };

      scene.primitives.add(primitive);
      ensureModelHooked();
      mfd.texDirty = true;
      scene.requestRender?.();
    };

    // 2D Pop-Out Mirror Window (Alt+M only — bottom-left floating button removed per request)
    const popout = document.createElement('div');
    popout.id = 'a350-mfd-popout';
    popout.setAttribute('data-a350-mfd-ui', '1');
    popout.hidden = true;
    popout.style.cssText =
      'position:fixed;bottom:48px;left:12px;z-index:999991;width:min(640px, 92vw);' +
      'background:#07111f;border:1px solid #38bdf8;border-radius:6px;overflow:hidden;' +
      'box-shadow:0 16px 40px rgba(0,0,0,0.68);font-family:Consolas,"Courier New",monospace;';

    const pHdr = document.createElement('div');
    pHdr.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;padding:6px 10px;' +
      'background:#0d1e33;border-bottom:1px solid #1e3a5f;color:#e2e8f0;font-size:11px;';
    pHdr.innerHTML =
      '<span><strong style="color:#38bdf8;">A350 MFD</strong> <span style="color:#64748b;">(Alt+M)</span></span>';

    const pClose = document.createElement('button');
    pClose.type = 'button';
    pClose.textContent = '×';
    pClose.style.cssText =
      'background:transparent;color:#94a3b8;border:none;font:700 16px Consolas,monospace;cursor:pointer;padding:0 4px;line-height:1;';
    pHdr.appendChild(pClose);

    const mirrorCanvas = document.createElement('canvas');
    mirrorCanvas.width = MFD_CANVAS_W;
    mirrorCanvas.height = MFD_CANVAS_H;
    mirrorCanvas.style.cssText = 'display:block;width:100%;height:auto;cursor:default;background:#040a14;';
    const mirrorCtx = mirrorCanvas.getContext('2d');

    const pFoot = document.createElement('div');
    pFoot.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;' +
      'padding:6px 10px;background:#0a1728;border-top:1px solid #1e3a5f;color:#94a3b8;font-size:11px;';

    const brWrap = document.createElement('label');
    brWrap.style.cssText = 'display:flex;align-items:center;gap:6px;';
    const brLbl = document.createElement('span');
    brLbl.textContent = `BRT ${Math.round(MFD_STATE.brightness * 100)}%`;
    brLbl.style.cssText = 'min-width:58px;color:#38bdf8;';
    const brSlider = document.createElement('input');
    brSlider.type = 'range';
    brSlider.min = '25';
    brSlider.max = '100';
    brSlider.step = '1';
    brSlider.value = String(Math.round(MFD_STATE.brightness * 100));
    brSlider.style.cssText = 'width:96px;cursor:pointer;';
    brWrap.appendChild(brLbl);
    brWrap.appendChild(brSlider);

    const offWrap = document.createElement('div');
    offWrap.style.cssText = 'display:flex;align-items:center;gap:5px;';
    const miniBtnCss =
      'background:#102033;color:#e2e8f0;border:1px solid #334155;border-radius:3px;' +
      'padding:2px 6px;font:700 11px Consolas,monospace;cursor:pointer;';
    const offTag = document.createElement('span');
    offTag.textContent = 'Z-OFF';
    const offMinus = document.createElement('button');
    offMinus.type = 'button';
    offMinus.textContent = '−0.001';
    offMinus.style.cssText = miniBtnCss;
    const offVal = document.createElement('span');
    offVal.style.cssText = 'min-width:60px;text-align:center;color:#00ff66;';
    const offPlus = document.createElement('button');
    offPlus.type = 'button';
    offPlus.textContent = '+0.001';
    offPlus.style.cssText = miniBtnCss;
    const offReset = document.createElement('button');
    offReset.type = 'button';
    offReset.textContent = 'RST';
    offReset.style.cssText = miniBtnCss;

    const refreshFooter = () => {
      brLbl.textContent = `BRT ${Math.round(MFD_STATE.brightness * 100)}%`;
      brSlider.value = String(Math.round(MFD_STATE.brightness * 100));
      offVal.textContent = `${MFD_STATE.offsetM >= 0 ? '+' : ''}${MFD_STATE.offsetM.toFixed(3)}m`;
    };

    const setOffset = (val) => {
      MFD_STATE.offsetM = clamp(Math.round(val * 1000) / 1000, -0.05, 0.05);
      saveMfdState();
      refreshFooter();
      raycaster.updateOffset(MFD_STATE.offsetM);
      mountPrimitive();
    };

    offWrap.appendChild(offTag);
    offWrap.appendChild(offMinus);
    offWrap.appendChild(offVal);
    offWrap.appendChild(offPlus);
    offWrap.appendChild(offReset);
    pFoot.appendChild(brWrap);
    pFoot.appendChild(offWrap);
    popout.appendChild(pHdr);
    popout.appendChild(mirrorCanvas);
    popout.appendChild(pFoot);

    const redraw = () => {
      const t = readMfdTelemetry(ac);
      // Without a position fix, never query/fetch airport data for (0,0).
      const apt = t.lat != null && t.lon != null ? resolveAirport({ lat: t.lat, lon: t.lon }) : EMPTY_APT;
      const hover = popoutOpen && popoutHover ? popoutHover : STATE.mfdHoverPos;
      drawA350MFD(ctx, t, apt, hover);
      if (popoutOpen && mirrorCtx) {
        mirrorCtx.clearRect(0, 0, MFD_CANVAS_W, MFD_CANVAS_H);
        mirrorCtx.drawImage(canvas, 0, 0);
      }
      mfd.needsRedraw = false;
      mfd.texDirty = true;
    };

    // Pop-out hover redraws are coalesced to one per animation frame (pointermove can fire >100x/s).
    let popRaf = 0;
    const requestPopRedraw = () => {
      if (popRaf) return;
      popRaf = requestAnimationFrame(() => { popRaf = 0; redraw(); });
    };

    const toMirrorPt = (e) => {
      const r = mirrorCanvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      const x = ((e.clientX - r.left) / r.width) * MFD_CANVAS_W;
      const y = ((e.clientY - r.top) / r.height) * MFD_CANVAS_H;
      if (x < 0 || y < 0 || x > MFD_CANVAS_W || y > MFD_CANVAS_H) return null;
      return { x, y };
    };

    const setPopoutOpen = (open) => {
      popoutOpen = Boolean(open);
      popout.hidden = !popoutOpen;
      if (popoutOpen) {
        refreshFooter();
        redraw();
      } else {
        popoutHover = null;
      }
    };

    // Stop propagation on pop-out so GeoFS camera/keys stay isolated.
    popout.addEventListener('pointerdown', (e) => e.stopPropagation(), { signal: uiAbort.signal });
    popout.addEventListener('mousedown', (e) => e.stopPropagation(), { signal: uiAbort.signal });
    popout.addEventListener('wheel', (e) => e.stopPropagation(), { signal: uiAbort.signal });

    pClose.addEventListener('click', () => setPopoutOpen(false), { signal: uiAbort.signal });

    brSlider.addEventListener('input', () => {
      MFD_STATE.brightness = clamp(Number(brSlider.value) / 100, 0.25, 1.0);
      saveMfdState();
      refreshFooter();
      redraw();
    }, { signal: uiAbort.signal });

    offMinus.addEventListener('click', () => setOffset(MFD_STATE.offsetM - 0.001), { signal: uiAbort.signal });
    offPlus.addEventListener('click', () => setOffset(MFD_STATE.offsetM + 0.001), { signal: uiAbort.signal });
    offReset.addEventListener('click', () => setOffset(MFD_DEFAULT_OFFSET_M), { signal: uiAbort.signal });

    mirrorCanvas.addEventListener('pointermove', (e) => {
      const pt = toMirrorPt(e);
      popoutHover = pt;
      mirrorCanvas.style.cursor = pt && findMfdHit(pt.x, pt.y) ? 'pointer' : 'default';
      requestPopRedraw();
    }, { signal: uiAbort.signal });

    mirrorCanvas.addEventListener('pointerleave', () => {
      popoutHover = null;
      mirrorCanvas.style.cursor = 'default';
      requestPopRedraw();
    }, { signal: uiAbort.signal });

    mirrorCanvas.addEventListener('click', (e) => {
      e.stopPropagation();
      const pt = toMirrorPt(e);
      if (pt && handleMfdRegistryClick(pt)) {
        redraw();
      }
    }, { signal: uiAbort.signal });

    const onPreRender = () => {
      if (!primitive) return;
      ensurePrimitiveMounted();
      ensureModelHooked();
      const mat = getComputedCockpitMatrix();
      if (mat) syncCommandsToMatrix(mat);
      if (mfd.needsRedraw) {
        redraw();
      }
      const texObj = primitive?.appearance?.material?._textures?.image;
      const curWebglTex = texObj?._texture || null;
      if (curWebglTex && curWebglTex !== lastWebglTex) {
        mfd.texDirty = true;
      }
      if (mfd.texDirty && primitive.ready) {
        if (syncMfdWebGLTexture(primitive, canvas, scene)) {
          lastWebglTex = primitive?.appearance?.material?._textures?.image?._texture || null;
          mfd.texDirty = false;
        }
      }
    };

    const mfd = {
      canvas,
      ctx,
      needsRedraw: true,
      texDirty: true,
      timer: 0,
      pick: (cx, cy) => raycaster.pick(cx, cy, lastMatrix || getComputedCockpitMatrix()),
      redraw,
      togglePopout: () => setPopoutOpen(!popoutOpen),
      setPopoutOpen,
      destroy: () => {
        clearInterval(mfd.timer);
        if (popRaf) { cancelAnimationFrame(popRaf); popRaf = 0; }
        unhookModel();
        activeCommands = [];
        try { scene.preRender.removeEventListener(onPreRender); } catch { /* ignore */ }
        if (primitive) {
          try { scene.primitives.remove(primitive); } catch { /* ignore */ }
          primitive = null;
        }
        try { uiAbort.abort(); } catch { /* ignore */ }
        try { popout.remove(); } catch { /* ignore */ }
        closeMfdScratchpad();
      }
    };

    document.body.appendChild(popout);
    refreshFooter();
    mountPrimitive();
    redraw();
    scene.preRender.addEventListener(onPreRender);
    mfd.timer = setInterval(() => { if (!document.hidden || popoutOpen) redraw(); }, MFD_RENDER_INTERVAL_MS);

    return mfd;
  }

  /* ==========================================================================
   * 11. SESSION LIFECYCLE (OIS atlas + standalone MFD primitive)
   * ======================================================================== */

  const A350_NAME_RE = /\ba?350\b|airbus.*350/i;

  function isA350CockpitReady() {
    if (!PAGE.Cesium || !PAGE.geofs?.api?.viewer?.scene) return false;
    const ac = PAGE.geofs?.aircraft?.instance;
    if (!ac || !ac.cockpitSetup || !ac.parts?.cockpit?.object3d) return false;
    const name = String(ac.aircraftRecord?.name || ac.name || '');
    const fullPath = String(ac.aircraftRecord?.fullPath || ac.fullPath || '');
    if (!A350_NAME_RE.test(name) && !A350_NAME_RE.test(fullPath)) return false;
    const sg = ac.parts.cockpit.object3d.model?._model?._sceneGraph;
    return Boolean(sg && Array.isArray(sg._runtimeNodes) && sg._runtimeNodes.length > 0);
  }

  const getSceneGraph = () => PAGE.geofs?.aircraft?.instance?.parts?.cockpit?.object3d?.model?._model?._sceneGraph;

  const isValidVSpeedPair = (v1, vr) =>
    Number.isFinite(v1) && Number.isFinite(vr) && v1 >= 0 && vr >= 0 && v1 <= 400 && vr <= 400 &&
    (v1 === 0 || vr === 0 || vr >= v1);

  // Single entry point for any V1/VR edit (FMS PERF page or REALISM page). Returns an error string or { applied }.
  function applyVSpeedEdit(which, n) {
    const next = { v1: Number(MFD_STATE.perf.v1) || 0, vr: Number(MFD_STATE.perf.vr) || 0 };
    next[which] = Math.round(n);
    if (!isValidVSpeedPair(next.v1, next.vr)) return which === 'v1' ? 'V1 MUST BE <= VR' : 'VR MUST BE >= V1';
    MFD_STATE.perf.v1 = String(next.v1);
    MFD_STATE.perf.vr = String(next.vr);
    saveMfdState();
    const applied = realism?.setVSpeeds(next.v1, next.vr) === true;
    if (applied) { vsLast = next; vsPending = false; } else vsPending = true;
    return { applied };
  }

  // Keeps MFD_STATE.perf (V1/VR) and the engine's per-aircraft V-speeds identical. Whichever side changed since the
  // last sync wins, so engine auto-learning (when V1/VR are cleared to 0) flows back to the PERF page too.
  function syncRealismVSpeeds(s) {
    const r = s.realism;
    const rv = r?.getVSpeeds?.();
    if (!rv) return; // telemetry not ready yet
    const pv = { v1: Number(MFD_STATE.perf.v1), vr: Number(MFD_STATE.perf.vr) };
    const pOk = isValidVSpeedPair(pv.v1, pv.vr);
    const same = (a, b) => a.v1 === b.v1 && a.vr === b.vr;
    const pull = () => {
      MFD_STATE.perf.v1 = String(rv.v1);
      MFD_STATE.perf.vr = String(rv.vr);
      vsLast = { v1: rv.v1, vr: rv.vr };
      saveMfdState();
    };
    const push = () => { if (r.setVSpeeds(pv.v1, pv.vr) === true) { vsLast = { ...pv }; vsPending = false; } };

    if (vsPending || !vsLast) {
      if (!vsPending && rv.v1 > 0 && rv.vr > 0 && !rv.auto) pull(); // user-set values stored for this aircraft
      else if (pOk) push();
      else vsLast = { v1: rv.v1, vr: rv.vr };
      return;
    }
    if (!same(pv, vsLast) && pOk) push();
    else if (!same(rv, vsLast)) pull();
  }

  // Push the MFD active route into the realism engine only when it actually changed.
  function syncRealismRoute(s) {
    if (!s.realism) return;
    const wps = MFD_STATE.waypoints;
    const sig = `${wps.length}:${wps.map((w) => `${w.ident}@${w.lat.toFixed(4)},${w.lon.toFixed(4)}`).join('|')}`;
    if (sig === realismRouteSig) return;
    realismRouteSig = sig;
    s.realism.setRoute(wps); // empty list -> engine falls back to geofs.flightPlan
  }

  function renderSession(s) {
    syncRealismRoute(s);
    syncRealismVSpeeds(s);
    const f = readFlight(s.ac);
    const apt = resolveAirport(f);
    const perf = computePerf(f.flaps);

    // Display 1 (OIS) ONLY — zero MFD writes to mainboard or any cockpit texture atlas.
    drawOIS(s.oisCtx, f, apt, perf, STATE.hoverPos);
    for (const idx of s.oisLayerIndices) {
      const layer = s.layers[idx];
      if (layer) composeLayer(layer, [{ rect: OIS_UV, canvas: s.oisCanvas }], null);
    }

    PAGE.geofs?.api?.viewer?.scene?.requestRender?.();
  }

  function safeRender(s) {
    if (STATE.session !== s) return;
    try {
      renderSession(s);
      s.errors = 0;
    } catch (err) {
      console.error('[A350 OIS v9.5] render error:', err);
      if (++s.errors >= MAX_CONSECUTIVE_RENDER_ERRORS) {
        console.error('[A350 OIS v9.5] too many render errors, disposing session.');
        disposeSession(s, false);
      }
    }
  }

  function scheduleRender(s) {
    if (s.rafId) return;
    s.rafId = requestAnimationFrame(() => {
      s.rafId = 0;
      safeRender(s);
    });
  }

  function disposeSession(s, restore) {
    if (!s) return;
    clearInterval(s.timer);
    if (s.rafId) cancelAnimationFrame(s.rafId);
    s.abort.abort();
    s.mfd?.destroy?.();
    try { s.realism?.destroy?.(); } catch (err) { console.warn('[A350 OIS v9.5] realism teardown failed:', err); }
    if (realism === s.realism) realism = null;
    realismRouteSig = '';
    vsLast = null;
    vsPending = false;
    mfdHitRegistry = [];
    resetMfdTelemetryCaches();
    closeMfdScratchpad();

    if (restore) {
      try {
        s.layers.forEach(restoreLayer);
        PAGE.geofs?.api?.viewer?.scene?.requestRender?.();
      } catch { /* cockpit already gone */ }
    }
    s.bitmaps.forEach((b) => b?.close?.());

    STATE.hoverPos = null;
    STATE.mfdHoverPos = null;
    if (STATE.session === s) STATE.session = null;
    console.log('[A350 OIS v9.5] Session disposed.');
  }

  function resolveLayerIndices(layers, quads, nameRegex, fallbackIdx) {
    const qMatIndices = new Set(quads.map((q) => q.matIdx).filter((m) => m != null));
    let candidates = layers
      .map((l, idx) => ({ l, idx }))
      .filter(({ l }) => (qMatIndices.size ? qMatIndices.has(l.matIdx) : nameRegex.test(l.name)));
    if (!candidates.length) {
      candidates = layers.map((l, idx) => ({ l, idx })).filter(({ l }) => nameRegex.test(l.name));
    }
    if (!candidates.length && fallbackIdx >= 0 && layers[fallbackIdx]) {
      candidates = [{ l: layers[fallbackIdx], idx: fallbackIdx }];
    }

    const qNodeNames = new Set();
    quads.forEach((q) => q.nodeNames?.forEach((n) => { if (n) qNodeNames.add(n); }));
    if (qNodeNames.size > 0) {
      const exact = candidates.filter(({ l }) => {
        for (const n of l.nodeNames || []) if (qNodeNames.has(n)) return true;
        return false;
      });
      if (exact.length > 0 && exact.length < candidates.length) {
        candidates = exact;
      }
    }

    const seenTex = new Set();
    const out = [];
    for (const { l, idx } of candidates) {
      const key = `${l.baseTex?._texture ? layers.findIndex((x) => x.baseTex === l.baseTex) : -1}:${l.emisTex?._texture ? layers.findIndex((x) => x.emisTex === l.emisTex) : -1}`;
      if (key !== '-1:-1' && seenTex.has(key)) continue;
      seenTex.add(key);
      out.push(idx);
    }
    return out;
  }

  async function initSession() {
    if (STATE.session || STATE.initializing) return;
    STATE.initializing = true;
    const generation = ++STATE.generation;
    const pending = { abort: null, mfd: null, realism: null }; // torn down if init throws before STATE.session is set

    try {
      const ac = PAGE.geofs.aircraft.instance;
      const sceneGraph = getSceneGraph();
      const cesPairs = collectCesiumMaterialPairs(ac);
      if (cesPairs.length === 0) return;

      const { layers, bitmaps, oisQuads } = await loadCockpitData(ac);

      if (generation !== STATE.generation || PAGE.geofs?.aircraft?.instance !== ac) {
        bitmaps.forEach((b) => b?.close?.());
        return;
      }
      if (layers.length === 0) {
        bitmaps.forEach((b) => b?.close?.());
        console.warn('[A350 OIS v9.5] No 2048x2048 cockpit texture layers found.');
        return;
      }

      const oisFallback = layers.findIndex((l) => /mainb/i.test(l.name));
      const oisLayerIndices = resolveLayerIndices(layers, oisQuads, /mainb/i, oisFallback >= 0 ? oisFallback : (layers.length > 1 ? 1 : 0));
      const oisLayerIdx = oisLayerIndices[0] ?? (layers.length > 1 ? 1 : 0);

      const abort = new AbortController();
      const oisCanvas = makeCanvas(UV_W);
      oisCanvas.height = UV_H;

      const mfd = createMfdController(ac);

      // Realism engine (GPWS / callouts / TCAS / debrief). Declared above the main IIFE, so no TDZ risk.
      // A failure here must never take down the OIS/MFD, hence the guard + try/catch.
      let realismEngine = null;
      if (typeof REALISM_MODULE_FACTORY === 'function') {
        try {
          realismEngine = REALISM_MODULE_FACTORY({
            page: PAGE,
            version: '9.5.0',
            onReset: () => {
              realismRouteSig = '';
              vsLast = null;
              vsPending = false;
              if (STATE.session?.mfd) markMfdDirty(STATE.session.mfd);
            }
          });
        } catch (err) {
          console.error('[A350 OIS v9.5] Realism engine failed to start (OIS/MFD continue without it):', err);
        }
      }

      const session = {
        ac, sceneGraph, abort, bitmaps, layers, oisLayerIdx,
        oisLayerIndices, errors: 0, rafId: 0, timer: 0,
        oisCanvas, oisCtx: oisCanvas.getContext('2d'),
        mfd, realism: realismEngine
      };

      pending.abort = abort; pending.mfd = mfd; pending.realism = realismEngine;
      const { screenToOisCanvas, debugOisInfo } = createProjector(ac, oisQuads);
      const signal = abort.signal;
      let lastDownAt = 0;
      // Exact paired press tokens: ONLY swallow pointerup/mouseup/click that match a press we swallowed.
      // Never swallow release events based on hover position, or GeoFS gets stuck rotating the camera.
      let swallowedPointerId = null;
      let lastSwallowedPointerDownAt = 0;
      let swallowedMouseDown = false;
      let swallowClickUntil = 0;

      const clearPressTokens = () => {
        swallowedPointerId = null;
        lastSwallowedPointerDownAt = 0;
        swallowedMouseDown = false;
        swallowClickUntil = 0;
      };

      const updateCursor = (active) => {
        const canvas = PAGE.geofs?.api?.viewer?.canvas;
        if (canvas) canvas.style.cursor = active ? 'pointer' : '';
      };

      const BLOCKING_UI_SEL = [
        '[data-a350-mfd-ui]',
        '#a350-mfd-scratchpad',
        '#a350-mfd-popout',
        'button', 'a', 'input', 'select', 'textarea',
        '.leaflet-container', '.ol-viewport', '.geofs-map-viewport', '#geofs-map',
        '.geofs-ui-bottom', '.geofs-ui-right', '.geofs-ui-top',
        '.geofs-list', '.geofs-preferences', '.geofs-dialog', '.mdl-dialog'
      ].join(',');

      const isCockpitInteractionAllowed = (e) => {
        if (activeScratchpad) return false;
        if (e.target?.closest?.(BLOCKING_UI_SEL)) return false;
        const maps = document.querySelectorAll('.leaflet-container, .ol-viewport, .geofs-map-viewport, #geofs-map');
        for (const m of maps) {
          const cs = getComputedStyle(m);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') continue;
          if (parseFloat(cs.opacity || '1') <= 0.05) continue;
          const r = m.getBoundingClientRect();
          if (r.width > 120 && r.height > 120 &&
              e.clientX >= r.left && e.clientX <= r.right &&
              e.clientY >= r.top && e.clientY <= r.bottom) {
            return false;
          }
        }
        return true;
      };

      PAGE.addEventListener('pointermove', (e) => {
        if (!isCockpitInteractionAllowed(e)) {
          const hadOis = Boolean(STATE.hoverPos);
          const hadMfd = Boolean(STATE.mfdHoverPos);
          STATE.hoverPos = null;
          STATE.mfdHoverPos = null;
          updateCursor(false);
          if (hadOis) scheduleRender(session);
          if (hadMfd && session.mfd) markMfdDirty(session.mfd);
          return;
        }
        const pt1 = screenToOisCanvas(e.clientX, e.clientY);
        const pt2 = pt1 ? null : (session.mfd?.pick(e.clientX, e.clientY) || null);
        const mfdHit = pt2 ? findMfdHit(pt2.x, pt2.y) : null;

        const oisChanged = Boolean(pt1) !== Boolean(STATE.hoverPos) || Boolean(pt1);
        const mfdChanged = Boolean(pt2) !== Boolean(STATE.mfdHoverPos) || Boolean(pt2);

        STATE.hoverPos = pt1;
        STATE.mfdHoverPos = pt2;
        updateCursor(Boolean(pt1 || mfdHit));
        if (oisChanged) scheduleRender(session);
        if (mfdChanged && session.mfd) markMfdDirty(session.mfd);
      }, { capture: true, signal });

      const triggerDisplayAction = (pt1, pt2, now) => {
        if (now - lastDownAt < 80) return;
        lastDownAt = now;
        if (pt1) {
          handleOisClick(pt1);
          scheduleRender(session);
        } else if (pt2) {
          handleMfdRegistryClick(pt2);
          session.mfd?.redraw();
        }
      };

      const onPointerDown = (e) => {
        if (e.button !== 0 || !isCockpitInteractionAllowed(e)) return;
        const pt1 = screenToOisCanvas(e.clientX, e.clientY);
        const pt2 = pt1 ? null : (session.mfd?.pick(e.clientX, e.clientY) || null);
        const hitMfd = pt2 && findMfdHit(pt2.x, pt2.y);
        if (!pt1 && !hitMfd) return;

        const now = performance.now();
        swallowedPointerId = e.pointerId;
        lastSwallowedPointerDownAt = now;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        triggerDisplayAction(pt1, hitMfd ? pt2 : null, now);
      };

      const onMouseDown = (e) => {
        if (e.button !== 0 || !isCockpitInteractionAllowed(e)) return;
        const now = performance.now();
        // If pointerdown for this exact press was already swallowed moments ago, also swallow its paired mousedown.
        if (swallowedPointerId !== null && now - lastSwallowedPointerDownAt < 50) {
          swallowedMouseDown = true;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          return;
        }
        const pt1 = screenToOisCanvas(e.clientX, e.clientY);
        const pt2 = pt1 ? null : (session.mfd?.pick(e.clientX, e.clientY) || null);
        const hitMfd = pt2 && findMfdHit(pt2.x, pt2.y);
        if (!pt1 && !hitMfd) return;

        swallowedMouseDown = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        triggerDisplayAction(pt1, hitMfd ? pt2 : null, now);
      };

      const onPointerUp = (e) => {
        if (swallowedPointerId !== null && e.pointerId === swallowedPointerId) {
          swallowedPointerId = null;
          lastSwallowedPointerDownAt = 0;
          swallowClickUntil = performance.now() + 250;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }
      };

      const onMouseUp = (e) => {
        if (swallowedMouseDown && e.button === 0) {
          swallowedMouseDown = false;
          swallowClickUntil = performance.now() + 250;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }
      };

      const onClickCapture = (e) => {
        if (swallowClickUntil > 0) {
          const active = performance.now() < swallowClickUntil && isCockpitInteractionAllowed(e);
          swallowClickUntil = 0;
          if (active) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
          }
        }
      };

      // Browsers need a user gesture before audio can start. Registered BEFORE the cockpit handlers below,
      // which swallow cockpit presses with stopImmediatePropagation and would otherwise starve this one.
      const unlockRealismAudio = () => {
        const a = session.realism?.audio;
        if (a?.isActive() && a.ctx?.state !== 'running') a.unlock();
      };
      PAGE.addEventListener('pointerdown', unlockRealismAudio, { capture: true, passive: true, signal });
      PAGE.addEventListener('keydown', unlockRealismAudio, { capture: true, passive: true, signal });

      PAGE.addEventListener('pointerdown', onPointerDown, { capture: true, signal });
      PAGE.addEventListener('mousedown', onMouseDown, { capture: true, signal });
      PAGE.addEventListener('pointerup', onPointerUp, { capture: true, signal });
      PAGE.addEventListener('mouseup', onMouseUp, { capture: true, signal });
      PAGE.addEventListener('click', onClickCapture, { capture: true, signal });
      PAGE.addEventListener('pointercancel', clearPressTokens, { capture: true, signal });
      PAGE.addEventListener('blur', clearPressTokens, { signal });

      PAGE.addEventListener('keydown', (e) => {
        if (activeScratchpad) return;
        if (!e.altKey || e.repeat || e.code !== 'KeyM') return;
        e.preventDefault();
        session.mfd?.togglePopout();
      }, { signal });

      STATE.session = session;
      realism = realismEngine;
      safeRender(session);
      session.timer = setInterval(() => safeRender(session), RENDER_INTERVAL_MS);

      const oisInfo = debugOisInfo();
      console.log(
        `[A350 OIS v9.5] Active. Display 1 (OIS) on [${oisLayerIndices.join(',')}] ${layers[oisLayerIdx]?.name} ` +
        `(${oisInfo ? `${oisInfo.mode}, tris:${oisInfo.tris}, mat:${oisInfo.matrix}, center:${oisInfo.centerWin}` : 'waiting'}); ` +
        `Display 2 (MFD) standalone Cesium.Primitive (0 mainboard MFD writes).`
      );
    } catch (err) {
      console.error('[A350 OIS v9.5] Initialization error:', err);
      if (!STATE.session) {
        // Without this, every retry from watch() would stack another MFD primitive, pop-out, realism engine and listeners.
        try { pending.abort?.abort(); } catch { /* ignore */ }
        try { pending.mfd?.destroy?.(); } catch { /* ignore */ }
        try { pending.realism?.destroy?.(); } catch { /* ignore */ }
        if (realism === pending.realism) realism = null;
      }
    } finally {
      STATE.initializing = false;
    }
  }

  function watch() {
    const lla = PAGE.geofs?.aircraft?.instance?.llaLocation;
    if (Array.isArray(lla) && Number.isFinite(lla[0]) && Number.isFinite(lla[1])) {
      getNearbyRunways(lla[0], lla[1]);
    }

    const session = STATE.session;
    const ready = isA350CockpitReady();

    if (session) {
      const stale =
        !ready ||
        PAGE.geofs.aircraft.instance !== session.ac ||
        getSceneGraph() !== session.sceneGraph;
      if (stale) {
        STATE.generation++;
        disposeSession(session, false);
      }
    }

    if (!STATE.session && !STATE.initializing && isA350CockpitReady()) initSession();
  }

  ensureOurAirportsLoaded();
  setInterval(watch, WATCH_INTERVAL_MS);
})();
