/*
 * MV3 Service Worker
 * Schedules prayer-time notifications using chrome.alarms + chrome.notifications.
 */

/* global IslamicDay, ThemeTokens */

importScripts(
  "praytimes.js",
  "hijri-calendars.js",
  "hijri.js",
  "islamic-day.js",
  "settings-registry.js",
  "theme-tokens.js",
);

const RESCHEDULE_ALARM_NAME = "md_reschedule";
const PRAYER_ALARM_PREFIX = "md_prayer_";
const FASTING_ALARM_NAME = "md_fasting_suhur";
const BADGE_TICK_ALARM_NAME = "md_badge_tick";
const PQ_OFFSCREEN_DOCUMENT_PATH = "offscreen.html";
let pqOffscreenCreatePromise = null;

// If a device sleeps, Chrome may deliver missed alarms immediately on wake.
// Suppress notifications that are *too late* to avoid spamming.
const MAX_ALARM_LATE_MS = 5 * 60 * 1000;

const STORAGE_KEYS = {
  settings: "md_settings",
  lastLocation: "md_lastLocation",
};

const PRAYER_DEFS = [
  { key: "fajr", name: "Fajr" },
  { key: "sunrise", name: "Sunrise" },
  { key: "duha", name: "Duha" },
  { key: "dhuhr", name: "Dhuhr" },
  { key: "asr", name: "Asr" },
  { key: "maghrib", name: "Maghrib" },
  { key: "isha", name: "Isha" },
  { key: "midnight", name: "Midnight" },
  { key: "qiyam", name: "Qiyam" },
];

const DEFAULT_PRAYER_VISIBILITY = {
  fajr: true,
  sunrise: true,
  duha: false,
  dhuhr: true,
  asr: true,
  maghrib: true,
  isha: true,
  midnight: false,
  qiyam: false,
};

function logServiceWorkerDebug(scope, error, extra = null) {
  const message = error?.message || String(error);
  if (extra !== null && typeof extra !== "undefined") {
    console.debug(`[ServiceWorker] ${scope}: ${message}`, extra);
    return;
  }
  console.debug(`[ServiceWorker] ${scope}: ${message}`);
}

function storageGet(keys) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(keys, (result) => resolve(result || {}));
    } catch (e) {
      logServiceWorkerDebug("storageGet failed", e, keys);
      resolve({});
    }
  });
}

function storageSet(obj) {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.set(obj, () => resolve());
    } catch (e) {
      logServiceWorkerDebug("storageSet failed", e, obj);
      resolve();
    }
  });
}

function alarmsGetAll() {
  return new Promise((resolve) => {
    try {
      chrome.alarms.getAll((alarms) =>
        resolve(Array.isArray(alarms) ? alarms : []),
      );
    } catch (e) {
      logServiceWorkerDebug("alarmsGetAll failed", e);
      resolve([]);
    }
  });
}

function alarmsClear(name) {
  return new Promise((resolve) => {
    try {
      chrome.alarms.clear(name, () => resolve());
    } catch (e) {
      logServiceWorkerDebug(`alarmsClear failed for ${name}`, e);
      resolve();
    }
  });
}

function alarmsCreate(name, alarmInfo) {
  return new Promise((resolve) => {
    try {
      chrome.alarms.create(name, alarmInfo, () => {
        const err = chrome.runtime?.lastError;
        if (!err) {
          resolve(true);
          return;
        }

        void storageSet({
          md_alarm_lastError: {
            at: Date.now(),
            name,
            alarmInfo,
            message: err.message || String(err),
          },
        });
        logServiceWorkerDebug(`Failed to create alarm ${name}`, err, alarmInfo);
        resolve(false);
      });
    } catch (e) {
      void storageSet({
        md_alarm_lastError: {
          at: Date.now(),
          name,
          alarmInfo,
          message: e?.message || String(e),
        },
      });
      logServiceWorkerDebug(`Exception creating alarm ${name}`, e, alarmInfo);
      resolve(false);
    }
  });
}

function getVisiblePrayerDefs(settings) {
  const rawVisibility =
    settings?.prayerVisibility && typeof settings.prayerVisibility === "object"
      ? settings.prayerVisibility
      : {};

  const visibility = {
    ...DEFAULT_PRAYER_VISIBILITY,
    ...rawVisibility,
  };

  return PRAYER_DEFS.filter((def) => visibility[def.key] === true);
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isStaleAlarm(alarm, maxLateMs) {
  const scheduledTime = alarm?.scheduledTime;
  if (!Number.isFinite(scheduledTime)) return false;

  const lateMs = Date.now() - scheduledTime;
  return lateMs > maxLateMs;
}

function toISODateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseTimeToDate(timeStr, baseDate) {
  if (!timeStr || timeStr === "-----") return null;

  const match = String(timeStr).match(/(\d+):(\d+)/);
  if (!match) return null;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);

  const normalized = String(timeStr).toUpperCase();
  const hasAM = normalized.includes("AM");
  const hasPM = normalized.includes("PM");

  if (hasPM && hours !== 12) hours += 12;
  if (hasAM && hours === 12) hours = 0;

  return new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    hours,
    minutes,
    0,
    0,
  );
}

function getServiceWorkerCoordinateExample() {
  return { latitude: 40.7128, longitude: -74.006, city: "Coordinate Example" };
}

function pickLocation(settings, lastLocation) {
  if (
    settings.locationMethod === "manual" &&
    Number.isFinite(Number(settings.latitude)) &&
    Number.isFinite(Number(settings.longitude))
  ) {
    return {
      latitude: Number(settings.latitude),
      longitude: Number(settings.longitude),
      city: settings.city || "Custom Location",
    };
  }

  if (
    lastLocation &&
    Number.isFinite(Number(lastLocation.latitude)) &&
    Number.isFinite(Number(lastLocation.longitude))
  ) {
    return {
      latitude: Number(lastLocation.latitude),
      longitude: Number(lastLocation.longitude),
      city: lastLocation.city || "Last Location",
    };
  }

  return getServiceWorkerCoordinateExample();
}

async function clearPrayerAlarms() {
  const alarms = await alarmsGetAll();
  const toClear = alarms
    .map((a) => a && a.name)
    .filter(
      (name) =>
        typeof name === "string" && name.startsWith(PRAYER_ALARM_PREFIX),
    );

  for (const name of toClear) {
    // eslint-disable-next-line no-await-in-loop
    await alarmsClear(name);
  }
}

async function scheduleDailyRescheduleAlarm(now = new Date()) {
  const next = new Date(now);
  next.setDate(now.getDate() + 1);
  next.setHours(0, 5, 0, 0); // 00:05 local time
  return alarmsCreate(RESCHEDULE_ALARM_NAME, { when: next.getTime() });
}

function getPrayerNotificationsSettings(settings) {
  const pn =
    settings.prayerNotifications &&
    typeof settings.prayerNotifications === "object"
      ? settings.prayerNotifications
      : {};

  const defaultBeforeMinutes = clampNumber(pn.beforeMinutes, 0, 180, 10);
  const defaultAfterMinutes = clampNumber(pn.afterMinutes, 0, 180, 0);

  const perPrayerRaw =
    pn.perPrayer && typeof pn.perPrayer === "object" ? pn.perPrayer : null;

  const perPrayer = perPrayerRaw ? {} : null;
  if (perPrayerRaw) {
    for (const def of PRAYER_DEFS) {
      const entry = perPrayerRaw[def.key];

      // Legacy shape: boolean per prayer.
      if (typeof entry === "boolean") {
        perPrayer[def.key] = {
          enabled: entry === true,
          beforeMinutes: defaultBeforeMinutes,
          afterMinutes: defaultAfterMinutes,
          atTimeEnabled: true,
        };
        continue;
      }

      // New shape: object per prayer.
      if (entry && typeof entry === "object") {
        perPrayer[def.key] = {
          enabled: entry.enabled === true,
          beforeMinutes: clampNumber(
            entry.beforeMinutes,
            0,
            180,
            defaultBeforeMinutes,
          ),
          afterMinutes: clampNumber(
            entry.afterMinutes,
            0,
            180,
            defaultAfterMinutes,
          ),
          atTimeEnabled: entry.atTimeEnabled !== false,
        };
      }
    }
  }

  return {
    enabled: Boolean(pn.enabled),
    defaultBeforeMinutes,
    defaultAfterMinutes,
    // at-time notification defaults to on when not explicitly configured
    atTimeEnabled: pn.atTimeEnabled !== false,
    perPrayer,
  };
}

function getPrayerNotificationConfig(prayerKey, settings, pn) {
  if (!pn.enabled) return null;

  // If user explicitly configured perPrayer, use it.
  if (pn.perPrayer) {
    const cfg = pn.perPrayer[prayerKey];
    if (!cfg || cfg.enabled !== true) return null;
    return cfg;
  }

  // Fallback: notify for visible prayers, using defaults.
  const vis =
    settings.prayerVisibility && typeof settings.prayerVisibility === "object"
      ? settings.prayerVisibility
      : {};
  if (vis[prayerKey] !== true) return null;

  return {
    enabled: true,
    beforeMinutes: pn.defaultBeforeMinutes,
    afterMinutes: pn.defaultAfterMinutes,
    atTimeEnabled: pn.atTimeEnabled !== false,
  };
}

async function schedulePrayerNotifications() {
  const {
    [STORAGE_KEYS.settings]: settingsRaw,
    [STORAGE_KEYS.lastLocation]: lastLocationRaw,
  } = await storageGet([STORAGE_KEYS.settings, STORAGE_KEYS.lastLocation]);

  const settings =
    settingsRaw && typeof settingsRaw === "object" ? settingsRaw : {};
  const lastLocation =
    lastLocationRaw && typeof lastLocationRaw === "object"
      ? lastLocationRaw
      : null;

  const pn = getPrayerNotificationsSettings(settings);

  // Always clear existing alarms so we don't duplicate.
  await clearPrayerAlarms();

  // Keep the daily rescheduler alive.
  const dailyRescheduleScheduled = await scheduleDailyRescheduleAlarm(
    new Date(),
  );

  if (!pn.enabled) return;

  const location = pickLocation(settings, lastLocation);
  const day = new IslamicDay(settings);

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const timeFormat = settings.timeFormat || "24h";

  const times = day.timesFor(today, location);

  // Store a small cache for debugging/visibility.
  await storageSet({
    md_prayerTimes_cache: {
      date: toISODateKey(today),
      location,
      timeFormat,
      times,
      scheduledAt: Date.now(),
    },
  });

  let scheduledCount = 0;
  let failedCount = 0;

  for (const def of PRAYER_DEFS) {
    const cfg = getPrayerNotificationConfig(def.key, settings, pn);
    if (!cfg) continue;

    const baseTimeStr = times[def.key];
    const baseDate = parseTimeToDate(baseTimeStr, today);
    if (!baseDate) continue;

    // Base (at-time)
    if (pn.atTimeEnabled && cfg.atTimeEnabled) {
      const when = baseDate.getTime();
      if (when > Date.now() + 1000) {
        const ok = await alarmsCreate(`${PRAYER_ALARM_PREFIX}${def.key}_at`, {
          when,
        });
        if (ok) scheduledCount += 1;
        else failedCount += 1;
      }
    }

    // Before
    if (cfg.beforeMinutes > 0) {
      const when = baseDate.getTime() - cfg.beforeMinutes * 60 * 1000;
      if (when > Date.now() + 1000) {
        const ok = await alarmsCreate(
          `${PRAYER_ALARM_PREFIX}${def.key}_before`,
          { when },
        );
        if (ok) scheduledCount += 1;
        else failedCount += 1;
      }
    }

    // After
    if (cfg.afterMinutes > 0) {
      const when = baseDate.getTime() + cfg.afterMinutes * 60 * 1000;
      if (when > Date.now() + 1000) {
        const ok = await alarmsCreate(
          `${PRAYER_ALARM_PREFIX}${def.key}_after`,
          {
            when,
          },
        );
        if (ok) scheduledCount += 1;
        else failedCount += 1;
      }
    }
  }

  await storageSet({
    md_prayerSchedule_lastRun: {
      at: Date.now(),
      date: toISODateKey(today),
      dailyRescheduleScheduled,
      scheduledCount,
      failedCount,
    },
  });
}

function getPrayerName(prayerKey, referenceDate = new Date()) {
  const baseName =
    PRAYER_DEFS.find((p) => p.key === prayerKey)?.name || prayerKey;
  if (prayerKey === "dhuhr" && referenceDate.getDay() === 5) {
    return "Jumu'ah";
  }
  return baseName;
}

function formatBadgeCountdown(totalMinutes) {
  const minutes = clampNumber(totalMinutes, 0, 99999, 0);
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  if (hours <= 9) {
    return `${hours}:${String(remainingMinutes).padStart(2, "0")}`;
  }

  if (hours <= 99) {
    return `${hours}h`;
  }

  return "99+h";
}

function formatCountdownTitle(totalMinutes) {
  const minutes = clampNumber(totalMinutes, 0, 99999, 0);
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  if (hours <= 0) {
    return `${remainingMinutes}m`;
  }

  return `${hours}h ${String(remainingMinutes).padStart(2, "0")}m`;
}

function clearActionCountdownBadge() {
  try {
    chrome.action.setBadgeText({ text: "" });
  } catch (e) {
    logServiceWorkerDebug("setBadgeText clear failed", e);
  }

  try {
    chrome.action.setTitle({ title: "Muslim Dashboard" });
  } catch (e) {
    logServiceWorkerDebug("setTitle clear failed", e);
  }
}

function getNextVisiblePrayerInfo(settings, location, nowDate = new Date()) {
  const visiblePrayers = getVisiblePrayerDefs(settings);
  if (visiblePrayers.length === 0) return null;

  const day = new IslamicDay(settings || {});

  const today = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  );
  const todayTimes = day.timesFor(today, location);

  for (const def of visiblePrayers) {
    const at = parseTimeToDate(todayTimes[def.key], today);
    if (!at) continue;

    if (at.getTime() > nowDate.getTime()) {
      return {
        key: def.key,
        name: getPrayerName(def.key, today),
        at,
      };
    }
  }

  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowTimes = day.timesFor(tomorrow, location);

  for (const def of visiblePrayers) {
    const at = parseTimeToDate(tomorrowTimes[def.key], tomorrow);
    if (!at) continue;

    return {
      key: def.key,
      name: getPrayerName(def.key, tomorrow),
      at,
    };
  }

  return null;
}

const DEFAULT_ACTION_BADGE_BG = "#0d3d2e";
const DEFAULT_ACTION_BADGE_TEXT = "#ffffff";

function resolveActionBadgeColors(settings) {
  const theme = settings?.theme;
  const name = theme?.name;
  const mode = theme?.mode === "light" ? "light" : "dark";
  const customPalette = name && theme?.customPalettes?.[name]?.[mode];
  const candidateBg =
    theme?.badgeBg ||
    theme?.primaryDark ||
    theme?.primary ||
    customPalette?.primary ||
    null;
  const bg =
    ThemeTokens.normalizeHexColor(candidateBg) || DEFAULT_ACTION_BADGE_BG;
  const text =
    ThemeTokens.normalizeHexColor(theme?.badgeText) ||
    ThemeTokens.resolveOnPrimaryText(null, bg) ||
    DEFAULT_ACTION_BADGE_TEXT;
  return { bg, text };
}

async function updateActionPrayerCountdownBadge() {
  try {
    const {
      [STORAGE_KEYS.settings]: settingsRaw,
      [STORAGE_KEYS.lastLocation]: lastLocationRaw,
    } = await storageGet([STORAGE_KEYS.settings, STORAGE_KEYS.lastLocation]);

    const settings =
      settingsRaw && typeof settingsRaw === "object" ? settingsRaw : {};
    const lastLocation =
      lastLocationRaw && typeof lastLocationRaw === "object"
        ? lastLocationRaw
        : null;

    if (settings?.componentVisibility?.prayerTimes === false) {
      clearActionCountdownBadge();
      return;
    }

    if (getVisiblePrayerDefs(settings).length === 0) {
      clearActionCountdownBadge();
      return;
    }

    const location = pickLocation(settings, lastLocation);
    const now = new Date();
    const next = getNextVisiblePrayerInfo(settings, location, now);

    if (!next?.at) {
      clearActionCountdownBadge();
      return;
    }

    const remainingMinutes = Math.max(
      0,
      Math.ceil((next.at.getTime() - now.getTime()) / (60 * 1000)),
    );

    const badgeText = formatBadgeCountdown(remainingMinutes);
    const badgeColors = resolveActionBadgeColors(settings);

    try {
      chrome.action.setBadgeBackgroundColor({ color: badgeColors.bg });
    } catch (e) {
      logServiceWorkerDebug("setBadgeBackgroundColor failed", e);
    }

    try {
      if (typeof chrome.action.setBadgeTextColor === "function") {
        chrome.action.setBadgeTextColor({ color: badgeColors.text });
      }
    } catch (e) {
      logServiceWorkerDebug("setBadgeTextColor failed", e);
    }

    try {
      chrome.action.setBadgeText({ text: badgeText });
    } catch (e) {
      logServiceWorkerDebug("setBadgeText failed", e);
    }

    try {
      chrome.action.setTitle({
        title: `Next ${next.name} in ${formatCountdownTitle(remainingMinutes)}`,
      });
    } catch (e) {
      logServiceWorkerDebug("setTitle failed", e);
    }
  } catch (e) {
    logServiceWorkerDebug("updateActionPrayerCountdownBadge failed", e);
    clearActionCountdownBadge();
  }
}

function ensureBadgeTickAlarm() {
  const now = new Date();
  const nextMinute = new Date(now);
  nextMinute.setSeconds(0, 0);
  nextMinute.setMinutes(nextMinute.getMinutes() + 1);

  void alarmsCreate(BADGE_TICK_ALARM_NAME, {
    when: nextMinute.getTime(),
    periodInMinutes: 1,
  });
}

function formatMinutes(n) {
  return n === 1 ? "1 minute" : `${n} minutes`;
}

async function showPrayerNotification(prayerKey, kind) {
  const prayerName = getPrayerName(prayerKey);
  const titleBase = `${prayerName}`;

  let BeforeMinutes = 0;
  let AfterMinutes = 0;

  try {
    const { [STORAGE_KEYS.settings]: settingsRaw } = await storageGet([
      STORAGE_KEYS.settings,
    ]);

    const settings =
      settingsRaw && typeof settingsRaw === "object" ? settingsRaw : {};

    const pn = getPrayerNotificationsSettings(settings);
    if (pn && pn.enabled) {
      const cfg = getPrayerNotificationConfig(prayerKey, settings, pn);
      if (cfg) {
        BeforeMinutes = clampNumber(cfg.beforeMinutes, 0, 180, 0);
        AfterMinutes = clampNumber(cfg.afterMinutes, 0, 180, 0);
      } else {
        BeforeMinutes = clampNumber(pn.defaultBeforeMinutes, 0, 180, 0);
        AfterMinutes = clampNumber(pn.defaultAfterMinutes, 0, 180, 0);
      }
    }
  } catch (e) {
    logServiceWorkerDebug("showPrayerNotification settings read failed", e);
  }

  let message = "";
  const bothZero = BeforeMinutes === 0 && AfterMinutes === 0;

  if (bothZero) {
    message = "Just now.";
  } else if (kind === "before") {
    message =
      BeforeMinutes === 0
        ? "Just now."
        : `Upcoming in ${formatMinutes(BeforeMinutes)}.`;
  } else if (kind === "after") {
    if (AfterMinutes === 0) {
      message = "Just now.";
    } else if (AfterMinutes === 1) {
      message = `1 minute has passed since ${prayerName} time.`;
    } else {
      message = `${AfterMinutes} minutes have passed since ${prayerName} time.`;
    }
  } else {
    message = "Just now.";
  }

  const notificationId = `${PRAYER_ALARM_PREFIX}${prayerKey}_${kind}_${Date.now()}`;

  const iconUrl =
    typeof chrome !== "undefined" && chrome.runtime?.getURL
      ? chrome.runtime.getURL("icons/icon128.png")
      : "icons/icon128.png";

  try {
    chrome.notifications.create(
      notificationId,
      {
        type: "basic",
        iconUrl,
        title: titleBase,
        message,
        priority: 1,
      },
      () => {
        const err = chrome.runtime?.lastError;
        if (err) {
          // Best-effort debugging aid.
          storageSet({
            md_prayerNotifications_lastError: {
              at: Date.now(),
              message: err.message || String(err),
              prayerKey,
              kind,
              BeforeMinutes,
              AfterMinutes,
            },
          });
        }
      },
    );
  } catch (e) {
    storageSet({
      md_prayerNotifications_lastError: {
        at: Date.now(),
        message: e?.message || String(e),
        prayerKey,
        kind,
        BeforeMinutes,
        AfterMinutes,
      },
    });
  }
}

// ============================================================================
// FASTING NOTIFICATIONS
// ============================================================================

/**
 * Schedule fasting Suhur notification for today (if applicable).
 */
async function scheduleFastingNotifications() {
  // Clear existing fasting alarm
  await alarmsClear(FASTING_ALARM_NAME);

  const {
    [STORAGE_KEYS.settings]: settingsRaw,
    [STORAGE_KEYS.lastLocation]: lastLocationRaw,
  } = await storageGet([STORAGE_KEYS.settings, STORAGE_KEYS.lastLocation]);

  const settings =
    settingsRaw && typeof settingsRaw === "object" ? settingsRaw : {};
  const lastLocation =
    lastLocationRaw && typeof lastLocationRaw === "object"
      ? lastLocationRaw
      : null;

  const fasting = settings.fasting || {};
  const notifications = fasting.notifications || {};

  // Check if fasting notifications are enabled
  if (!notifications.enabled) {
    await storageSet({
      md_fasting_status: { enabled: false, scheduledAt: Date.now() },
    });
    return;
  }

  const today = new Date();
  const todayStart = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
  );

  const day = new IslamicDay(settings);

  // Check if today is a fasting day
  const fastingType = day.fastingDayFor(day.dayFor(todayStart));
  if (!fastingType) {
    await storageSet({
      md_fasting_status: {
        enabled: true,
        fastingDay: false,
        scheduledAt: Date.now(),
        date: toISODateKey(todayStart),
      },
    });
    return;
  }

  // Get Fajr time for today
  const location = pickLocation(settings, lastLocation);

  const timeFormat = settings.timeFormat || "24h";
  const times = day.timesFor(todayStart, location);

  const fajrTimeStr = times.fajr;
  const fajrDate = parseTimeToDate(fajrTimeStr, todayStart);

  if (!fajrDate) {
    await storageSet({
      md_fasting_status: {
        enabled: true,
        error: "Could not parse Fajr time",
        fajrTimeStr,
        scheduledAt: Date.now(),
      },
    });
    return;
  }

  // Calculate Suhur notification time (minutesBefore before Fajr)
  const minutesBefore = SettingsRegistry.coerce(
    "fasting.notifications.minutesBefore",
    notifications.minutesBefore,
  );
  const suhurTime = fajrDate.getTime() - minutesBefore * 60 * 1000;

  // Only schedule if the time is in the future
  if (suhurTime > Date.now() + 1000) {
    const alarmCreated = await alarmsCreate(FASTING_ALARM_NAME, {
      when: suhurTime,
    });

    await storageSet({
      md_fasting_status: {
        enabled: true,
        fastingDay: true,
        fastingType: fastingType.type,
        fastingLabel: fastingType.label,
        fajrTime: fajrTimeStr,
        suhurNotificationTime: new Date(suhurTime).toISOString(),
        minutesBefore,
        alarmCreated,
        scheduledAt: Date.now(),
        date: toISODateKey(todayStart),
      },
    });
  } else {
    await storageSet({
      md_fasting_status: {
        enabled: true,
        fastingDay: true,
        fastingType: fastingType.type,
        fastingLabel: fastingType.label,
        missed: true,
        reason: "Suhur time already passed",
        fajrTime: fajrTimeStr,
        scheduledAt: Date.now(),
        date: toISODateKey(todayStart),
      },
    });
  }
}

/**
 * Show the fasting Suhur notification.
 */
async function showFastingNotification() {
  const { [STORAGE_KEYS.settings]: settingsRaw } = await storageGet([
    STORAGE_KEYS.settings,
  ]);
  const settings =
    settingsRaw && typeof settingsRaw === "object" ? settingsRaw : {};

  const fasting = settings.fasting || {};
  const minutesBefore = SettingsRegistry.coerce(
    "fasting.notifications.minutesBefore",
    fasting.notifications?.minutesBefore,
  );

  // Get today's fasting type for the notification message
  const today = new Date();
  const todayStart = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
  );

  const day = new IslamicDay(settings);
  const fastingType = day.fastingDayFor(day.dayFor(todayStart));

  const title = "🌙 Suhur Time";
  let message = `Time to prepare for Suhur! Fajr is in ${minutesBefore} minutes.`;

  if (fastingType) {
    message = `${fastingType.label}: Time to prepare for Suhur! Fajr is in ${minutesBefore} minutes.`;
  }

  const notificationId = `${FASTING_ALARM_NAME}_${Date.now()}`;

  const iconUrl =
    typeof chrome !== "undefined" && chrome.runtime?.getURL
      ? chrome.runtime.getURL("icons/icon128.png")
      : "icons/icon128.png";

  try {
    chrome.notifications.create(
      notificationId,
      {
        type: "basic",
        iconUrl,
        title,
        message,
        priority: 2,
      },
      () => {
        const err = chrome.runtime?.lastError;
        if (err) {
          storageSet({
            md_fastingNotifications_lastError: {
              at: Date.now(),
              message: err.message || String(err),
            },
          });
        }
      },
    );
  } catch (e) {
    storageSet({
      md_fastingNotifications_lastError: {
        at: Date.now(),
        message: e?.message || String(e),
      },
    });
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  const name = alarm?.name;
  if (name === BADGE_TICK_ALARM_NAME) {
    updateActionPrayerCountdownBadge();
    return;
  }

  if (name === RESCHEDULE_ALARM_NAME) {
    schedulePrayerNotifications();
    scheduleFastingNotifications();
    updateActionPrayerCountdownBadge();
    return;
  }

  if (name === FASTING_ALARM_NAME) {
    if (isStaleAlarm(alarm, MAX_ALARM_LATE_MS)) return;
    void showFastingNotification();
    return;
  }

  if (typeof name !== "string" || !name.startsWith(PRAYER_ALARM_PREFIX)) return;

  if (isStaleAlarm(alarm, MAX_ALARM_LATE_MS)) return;

  const tail = name.slice(PRAYER_ALARM_PREFIX.length);
  const parts = tail.split("_");
  const prayerKey = parts[0];
  const kind = parts[1] || "at";

  void showPrayerNotification(prayerKey, kind);
});

chrome.runtime.onInstalled.addListener(() => {
  schedulePrayerNotifications();
  scheduleFastingNotifications();
  ensureBadgeTickAlarm();
  updateActionPrayerCountdownBadge();
});

chrome.runtime.onStartup?.addListener?.(() => {
  schedulePrayerNotifications();
  scheduleFastingNotifications();
  ensureBadgeTickAlarm();
  updateActionPrayerCountdownBadge();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;

  if (changes[STORAGE_KEYS.settings] || changes[STORAGE_KEYS.lastLocation]) {
    schedulePrayerNotifications();
    scheduleFastingNotifications();
    updateActionPrayerCountdownBadge();
  }
});

function getPocketQuranOffscreenDocumentUrl() {
  try {
    return chrome.runtime.getURL(PQ_OFFSCREEN_DOCUMENT_PATH);
  } catch (error) {
    return "";
  }
}

async function hasPocketQuranOffscreenDocument() {
  if (typeof chrome.runtime?.getContexts !== "function") {
    return false;
  }

  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [getPocketQuranOffscreenDocumentUrl()],
    });
    return Array.isArray(contexts) && contexts.length > 0;
  } catch (error) {
    logServiceWorkerDebug("Failed checking offscreen contexts", error);
    return false;
  }
}

async function ensurePocketQuranOffscreenDocument() {
  if (typeof chrome.offscreen?.createDocument !== "function") {
    return false;
  }

  if (await hasPocketQuranOffscreenDocument()) {
    return true;
  }

  if (pqOffscreenCreatePromise) {
    return pqOffscreenCreatePromise;
  }

  pqOffscreenCreatePromise = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: PQ_OFFSCREEN_DOCUMENT_PATH,
        reasons: ["AUDIO_PLAYBACK"],
        justification:
          "Keep Pocket Quran ayah playback running when popup is closed.",
      });
      return true;
    } catch (error) {
      const message = String(error?.message || "").toLowerCase();
      if (message.includes("exists") || message.includes("already")) {
        return true;
      }

      logServiceWorkerDebug(
        "Failed creating Pocket Quran offscreen doc",
        error,
      );
      return await hasPocketQuranOffscreenDocument();
    } finally {
      pqOffscreenCreatePromise = null;
    }
  })();

  return pqOffscreenCreatePromise;
}

async function sendMessageToPocketQuranOffscreen(message) {
  return await new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        const runtimeError = chrome.runtime?.lastError;
        if (runtimeError) {
          resolve({
            ok: false,
            error: runtimeError.message || String(runtimeError),
          });
          return;
        }

        resolve(
          response && typeof response === "object" ? response : { ok: false },
        );
      });
    } catch (error) {
      resolve({ ok: false, error: error?.message || String(error) });
    }
  });
}

function isPocketQuranOffscreenReceiverMissing(result) {
  const message = String(result?.error || "").toLowerCase();
  if (!message) return false;

  return (
    message.includes("receiving end does not exist") ||
    message.includes("could not establish connection")
  );
}

async function executePocketQuranOffscreenCommand(command) {
  const ready = await ensurePocketQuranOffscreenDocument();
  if (!ready) {
    return { ok: false, error: "offscreen-unavailable" };
  }

  let result = await sendMessageToPocketQuranOffscreen({
    type: "md_pq_offscreen_execute_internal",
    command,
  });

  if (result?.ok === true) {
    return result;
  }

  if (isPocketQuranOffscreenReceiverMissing(result)) {
    const stillReady = await ensurePocketQuranOffscreenDocument();
    if (stillReady) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      result = await sendMessageToPocketQuranOffscreen({
        type: "md_pq_offscreen_execute_internal",
        command,
      });
    }
  }

  return result;
}

async function stopPocketQuranOffscreenPlayback() {
  if (!(await hasPocketQuranOffscreenDocument())) {
    return { ok: true, skipped: true };
  }

  return await sendMessageToPocketQuranOffscreen({
    type: "md_pq_offscreen_stop_internal",
  });
}

// Listen for manual reschedule request from settings
chrome.runtime.onMessage?.addListener?.((message, sender, sendResponse) => {
  // Only this extension's own pages may drive the worker's schedules.
  if (!chrome.runtime?.id || sender?.id !== chrome.runtime.id) return;

  if (message?.type === "md_reschedule_fasting") {
    scheduleFastingNotifications();
    return;
  }

  if (message?.type === "md_update_prayer_badge") {
    updateActionPrayerCountdownBadge();
    return;
  }

  if (message?.type === "md_pq_offscreen_execute") {
    void executePocketQuranOffscreenCommand(message.command)
      .then((result) => {
        sendResponse?.(
          result && typeof result === "object" ? result : { ok: false },
        );
      })
      .catch((error) => {
        logServiceWorkerDebug(
          "Failed executing Pocket Quran offscreen command",
          error,
        );
        sendResponse?.({ ok: false, error: error?.message || String(error) });
      });
    return true;
  }

  if (message?.type === "md_pq_offscreen_stop") {
    void stopPocketQuranOffscreenPlayback()
      .then((result) => {
        sendResponse?.(
          result && typeof result === "object" ? result : { ok: true },
        );
      })
      .catch((error) => {
        logServiceWorkerDebug(
          "Failed stopping Pocket Quran offscreen playback",
          error,
        );
        sendResponse?.({ ok: false, error: error?.message || String(error) });
      });
    return true;
  }

  if (message?.type === "md_pq_ensure_dashboard_controller") {
    sendResponse?.({ ok: false });
    return true;
  }
});

ensureBadgeTickAlarm();
updateActionPrayerCountdownBadge();
