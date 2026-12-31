/* ==========================================================================
   Skylight — weather logic & rendering
   Plain JavaScript. No frameworks, no build step, no API keys.

   Contents: weather codes, formatting, units, icons, summaries, and the
   functions that draw the hero, hourly chart, daily list, sun arc and
   atmosphere tiles. Loaded before app.js.

   Data sources:
   - Open-Meteo forecast + geocoding + air quality (open-meteo.com)
   - BigDataCloud reverse geocoding
   ========================================================================== */
"use strict";


  /* ------------------------------------------------------------------------
     Constants & state
     ------------------------------------------------------------------------ */
  const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
  const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
  const AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
  const REVERSE_URL = "https://api.bigdatacloud.net/data/reverse-geocode-client";
  const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
  const ROUTING_URL = "https://valhalla1.openstreetmap.de/sources_to_targets";
  const ROUTING_COSTING = { walk: "pedestrian", bike: "bicycle", moto: "motorcycle", car: "auto" };
  const TRANSIT_URL = "https://api.transitous.org/api/v1/plan";
  const CACHE_TTL = 10 * 60 * 1000;
  const routingCache = new Map();
  const transitCache = new Map();

  const STORAGE_PLACE = "skylight.place.v1";
  const STORAGE_UNIT = "skylight.unit.v1";
  const REFRESH_MS = 10 * 60 * 1000;

  const DEFAULT_PLACE = {
    name: "London",
    country: "United Kingdom",
    country_code: "GB",
    admin1: "England",
    latitude: 51.5072,
    longitude: -0.1276
  };

  const POPULAR_PLACES = [
    DEFAULT_PLACE,
    { name: "New York", country: "United States", country_code: "US", admin1: "New York", latitude: 40.7128, longitude: -74.0060 },
    { name: "Tokyo", country: "Japan", country_code: "JP", admin1: "Tokyo", latitude: 35.6762, longitude: 139.6503 },
    { name: "Paris", country: "France", country_code: "FR", admin1: "Île-de-France", latitude: 48.8566, longitude: 2.3522 },
    { name: "Sydney", country: "Australia", country_code: "AU", admin1: "New South Wales", latitude: -33.8688, longitude: 151.2093 }
  ];

  const WEATHER_KINDS = {
    0: "clear", 1: "clear", 2: "partly", 3: "cloudy",
    45: "fog", 48: "fog",
    51: "drizzle", 53: "drizzle", 55: "rain", 56: "drizzle", 57: "rain",
    61: "rain", 63: "rain", 65: "rain", 66: "rain", 67: "rain",
    71: "snow", 73: "snow", 75: "snow", 77: "snow",
    80: "rain", 81: "rain", 82: "rain", 85: "snow", 86: "snow",
    95: "storm", 96: "storm", 99: "storm"
  };

  const state = {
    unit: "c",
    place: DEFAULT_PLACE,
    weather: null,
    air: null,
    airHourly: null,
    airStatus: "idle",
    requestId: 0,
    searchId: 0,
    searchResults: [],
    dropdownMode: "closed",
    dropdownPlaces: [],
    activeIndex: -1,
    chart: null,
    hourlyHours: 24,
    failedPlace: null,
    chartRaf: 0,
    exactSpots: null,
    exactStatus: "idle",
    places: null,
    placesStatus: "idle",
    astronomy: null,
    astronomyStatus: "idle",
    prefs: { windUnit: "kmh", visUnit: "km", theme: "dark", lang: "en" },
    history: null
  };

  const el = {};
  try {
    const p = JSON.parse(localStorage.getItem("skylight-prefs") || "{}");
    if (p.windUnit === "mph") state.prefs.windUnit = "mph";
    if (p.visUnit === "mi") state.prefs.visUnit = "mi";
    if (p.theme === "light") state.prefs.theme = "light";
    if (p.lang) state.prefs.lang = languageInfo(p.lang).code;
  } catch (e) {}
  setLanguage(state.prefs.lang);
  let searchTimer = 0;
  let toastTimer = 0;
  let clockTimer = 0;
  let refreshTimer = 0;

  /* ------------------------------------------------------------------------
     Small helpers
     ------------------------------------------------------------------------ */
  const $ = (id) => document.getElementById(id);

  function isNum(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function setText(node, text) {
    if (node) node.textContent = text;
  }

  // Numbers with units ("0.5 km", "12 km/h", "78%") must stay left to right
  // even inside a right-to-left page.
  function nowrap(value) {
    return '<span class="nowrap" dir="ltr">' + value + '</span>';
  }

  function escapeHTML(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }

  function storageSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (error) { /* storage can be blocked */ }
  }

  function flagEmoji(code) {
    if (!code || !/^[A-Za-z]{2}$/.test(code)) return "🌍";
    return String.fromCodePoint.apply(null, code.toUpperCase().split("").map(function (c) {
      return 0x1F1E6 + c.charCodeAt(0) - 65;
    }));
  }

  async function fetchJSON(url, timeoutMs) {
    const controller = new AbortController();
    const timer = window.setTimeout(function () { controller.abort(); }, timeoutMs || 14000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error("Request failed (" + response.status + ")");
      return await response.json();
    } finally {
      window.clearTimeout(timer);
    }
  }

  function showToast(message) {
    if (!el.toast) return;
    setText(el.toast, message);
    el.toast.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      el.toast.classList.remove("is-visible");
    }, 4200);
  }

  /* ------------------------------------------------------------------------
     Units & formatting
     ------------------------------------------------------------------------ */
  function convertTemp(celsius) {
    return state.unit === "f" ? (celsius * 9) / 5 + 32 : celsius;
  }

  function tempNumber(celsius) {
    return Math.round(convertTemp(celsius));
  }

  function tempText(celsius) {
    return isNum(celsius) ? tempNumber(celsius) + "°" : "—";
  }

  function windValue(kmh) {
    if (!isNum(kmh)) return null;
    return state.prefs.windUnit === "mph" ? kmh * 0.621371 : kmh;
  }

  function windSpeedText(kmh) {
    const value = windValue(kmh);
    if (value == null) return "—";
    return Math.round(value) + (state.prefs.windUnit === "mph" ? " mph" : " km/h");
  }

  function windDirection(degrees) {
    if (!isNum(degrees)) return "";
    const points = ["dirN", "dirNE", "dirE", "dirSE", "dirS", "dirSW", "dirW", "dirNW"];
    return points[Math.round(degrees / 45) % 8];
  }

  function formatTime(iso) {
    if (!iso || typeof iso !== "string") return "—";
    return iso.slice(11, 16);
  }

  function formatDuration(ms) {
    const totalMinutes = Math.max(0, Math.round(ms / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return minutes + "m";
    if (minutes === 0) return hours + "h";
    return hours + "h " + minutes + "m";
  }

  function parseLocal(iso) {
    if (!iso) return NaN;
    return Date.parse(iso.indexOf("Z") === -1 ? iso + "Z" : iso);
  }

  function hourlyIndex(weather) {
    const target = weather.current.time.slice(0, 13);
    const index = weather.hourly.time.findIndex(function (time) {
      return time.slice(0, 13) === target;
    });
    return index < 0 ? 0 : index;
  }

  /* Rain right now: use the 15-minute slot closest to the current time when
     Open-Meteo provides it, then fall back to the hourly chance. */
  function rainNowInfo(weather, index) {
    const cur = weather && weather.current ? weather.current : {};
    let mm = 0;
    if (isNum(cur.precipitation)) mm = cur.precipitation;
    else if (isNum(cur.rain) || isNum(cur.showers)) mm = (isNum(cur.rain) ? cur.rain : 0) + (isNum(cur.showers) ? cur.showers : 0);
    let prob = null;
    const min = weather && weather.minutely_15;
    if (min && Array.isArray(min.time) && min.precipitation_probability) {
      const nowStr = String(cur.time || "");
      let slot = -1;
      for (let i = 0; i < min.time.length; i += 1) {
        if (String(min.time[i]) <= nowStr) slot = i;
        else break;
      }
      if (slot >= 0 && isNum(min.precipitation_probability[slot])) prob = min.precipitation_probability[slot];
    }
    if (prob == null && weather && weather.hourly && weather.hourly.precipitation_probability) {
      const value = weather.hourly.precipitation_probability[index];
      if (isNum(value)) prob = value;
    }
    return { prob: prob, mm: Math.max(0, mm), raining: mm > 0.02 };
  }

  /* When will rain reach the selected spot? Uses the 15-minute slots. */
  function rainArrival(weather) {
    const min = weather && weather.minutely_15;
    const cur = weather && weather.current ? weather.current : {};
    const rainNow = rainNowInfo(weather, 0);
    if (rainNow.raining) return { state: "now", minutes: 0 };
    if (!min || !Array.isArray(min.time) || !min.time.length) return { state: "none", minutes: 0 };
    const nowStr = String(cur.time || "");
    const nowMs = parseLocal(nowStr);
    if (!Number.isFinite(nowMs)) return { state: "none", minutes: 0 };
    for (let i = 0; i < min.time.length; i += 1) {
      const slot = String(min.time[i]);
      if (slot <= nowStr) continue;
      const mm = min.precipitation && isNum(min.precipitation[i]) ? min.precipitation[i] : 0;
      if (mm >= 0.1) {
        const minutes = Math.round((parseLocal(slot) - nowMs) / 60000);
        if (minutes > 0 && minutes <= 180) return { state: "soon", minutes: minutes };
        return { state: "none", minutes: 0 };
      }
    }
    return { state: "none", minutes: 0 };
  }

  function renderRadarArrival(weather) {
    if (!el.radarNow) return;
    const info = rainArrival(weather);
    if (info.state === "now") setText(el.radarNow, t("rainHere"));
    else if (info.state === "soon") setText(el.radarNow, t("rainReaches", { n: info.minutes }));
    else setText(el.radarNow, "");
    el.radarNow.hidden = info.state === "none";
  }

  function formatLocalClock(weather) {
    const zone = weather.timezone;
    const now = new Date();
    const locale = currentLocale();
    try {
      const date = new Intl.DateTimeFormat(locale, {
        timeZone: zone, weekday: "long", day: "numeric", month: "long"
      }).format(now);
      const time24 = new Intl.DateTimeFormat(locale, {
        timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
      }).format(now);
      const time12 = new Intl.DateTimeFormat(currentLanguage === "en" ? "en-US" : locale, {
        timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true
      }).format(now);
      return { date: date, time24: time24, time12: time12 };
    } catch (error) {
      return { date: "—", time24: formatTime(weather.current.time), time12: formatTime(weather.current.time) };
    }
  }

  function updateClock() {
    if (!state.weather) return;
    const clock = formatLocalClock(state.weather);
    setText(el.localDate, clock.date);
    setText(el.localTime, clock.time12);
    setText(el.localClock, clock.time24);
  }

  /* ------------------------------------------------------------------------
     Weather descriptions & icons
     ------------------------------------------------------------------------ */
  function weatherInfo(code, isDay) {
    const known = Object.prototype.hasOwnProperty.call(WEATHER_KINDS, code);
    const base = { kind: known ? WEATHER_KINDS[code] : "cloudy" };
    const day = Boolean(isDay);
    const result = {
      label: known ? t("wc" + code) : t("wcUnsettled"),
      iconType: "cloudy",
      sky: day ? "cloudy-day" : "cloudy-night",
      intensity: ""
    };

    switch (base.kind) {
      case "clear":
        result.iconType = day ? "sun" : "moon";
        result.sky = day ? "clear-day" : "clear-night";
        break;
      case "partly":
        result.iconType = day ? "partly-day" : "partly-night";
        result.sky = day ? "partly-day" : "partly-night";
        break;
      case "fog":
        result.iconType = "fog";
        result.sky = "fog";
        break;
      case "drizzle":
        result.iconType = "drizzle";
        result.sky = "rain";
        result.intensity = "drizzle";
        break;
      case "rain":
        result.iconType = "rain";
        result.sky = "rain";
        break;
      case "snow":
        result.iconType = "snow";
        result.sky = "snow";
        break;
      case "storm":
        result.iconType = "storm";
        result.sky = "storm";
        break;
      default:
        break;
    }
    return result;
  }

  function weatherIcon(code, isDay, size) {
    const type = weatherInfo(code, isDay).iconType;
    const px = size || 26;
    const cloud = function (fill, transform) {
      return '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" fill="' + (fill || "#f4f8ff") + '"' + (transform ? ' transform="' + transform + '"' : "") + "/>";
    };
    const sunSmall = '<circle cx="8" cy="8" r="3.8" fill="#ffd27d"/><g stroke="#ffd27d" stroke-width="1.5" stroke-linecap="round"><path d="M8 1.6v1.5M8 12.9v1.5M1.6 8h1.5M12.9 8h1.5M3.5 3.5l1 1M11.5 11.5l1 1M12.5 3.5l-1 1M4.5 11.5l-1 1"/></g>';
    const moonSmall = '<path d="M20.4 14.8A8.6 8.6 0 1 1 9.2 3.6a7 7 0 0 0 11.2 11.2Z" fill="#e4ecff" transform="translate(-2.2 -2.6) scale(.72)"/>';
    const drops = '<path d="M9 17.3l-1.3 3.2M13 17.3l-1.3 3.2M17 17.3l-1.3 3.2" stroke="#9fe3ff" stroke-width="1.9" stroke-linecap="round"/>';
    let inner = "";

    switch (type) {
      case "sun":
        inner = '<circle cx="12" cy="12" r="4.5" fill="#ffd27d"/><g stroke="#ffd27d" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.5 1.5M17.1 17.1l1.5 1.5M18.6 5.4l-1.5 1.5M6.9 17.1l-1.5 1.5"/></g>';
        break;
      case "moon":
        inner = '<path d="M20.4 14.8A8.6 8.6 0 1 1 9.2 3.6a7 7 0 0 0 11.2 11.2Z" fill="#e4ecff"/><circle cx="18.2" cy="5.4" r="1" fill="#ffd27d"/><circle cx="21.2" cy="8.8" r=".6" fill="#ffd27d" opacity=".8"/>';
        break;
      case "partly-day":
        inner = sunSmall + cloud("#f4f8ff", "translate(3.1 4.2) scale(.86)");
        break;
      case "partly-night":
        inner = moonSmall + cloud("#f4f8ff", "translate(3.1 4.2) scale(.86)");
        break;
      case "cloudy":
        inner = cloud("#dce8fb", "translate(3 3.6) scale(.95)") + cloud("#f4f8ff", "translate(4.6 3.8) scale(.74)");
        break;
      case "fog":
        inner = cloud("#e8f1ff", "translate(4 -3.2) scale(.8)") +
          '<g stroke="#cfe2f4" stroke-width="1.8" stroke-linecap="round"><path d="M5 16.6h14M7 19.6h10M8.5 22.4h7"/></g>';
        break;
      case "drizzle":
        inner = cloud("#eef5ff", "translate(3.8 -1.6) scale(.86)") +
          '<path d="M9.5 17.6l-1 2.6M14.5 17.6l-1 2.6" stroke="#9fe3ff" stroke-width="1.9" stroke-linecap="round"/>';
        break;
      case "rain":
        inner = cloud("#eef5ff", "translate(3.8 -1.8) scale(.86)") + drops;
        break;
      case "snow":
        inner = cloud("#f4f8ff", "translate(3.8 -1.8) scale(.86)") +
          '<g fill="#eef7ff"><circle cx="9" cy="19.8" r="1.25"/><circle cx="13.2" cy="22" r="1.25"/><circle cx="17.2" cy="19.8" r="1.25"/></g>';
        break;
      case "storm":
        inner = cloud("#dfe5f5", "translate(3.8 -2.4) scale(.86)") +
          '<path d="M13.4 14.2 9.8 19.8h3.1l-1.1 4.4 4.5-6.5h-3.2l1.6-3.5Z" fill="#ffd86b"/>';
        break;
      default:
        inner = cloud("#eef5ff");
    }

    return '<svg xmlns="http://www.w3.org/2000/svg" class="wx-icon" width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" aria-hidden="true">' + inner + "</svg>";
  }

  function rainDroplet(size) {
    return '<svg width="' + (size || 12) + '" height="' + (size || 12) + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3.1S5.9 9.9 5.9 14.3a6.1 6.1 0 0 0 12.2 0C18.1 9.9 12 3.1 12 3.1Z"/></svg>';
  }

  /* ------------------------------------------------------------------------
     Text summaries & indices
     ------------------------------------------------------------------------ */
  function isSnowCode(code) {
    return [71, 73, 75, 77, 85, 86].indexOf(code) !== -1;
  }

  function buildSummary(weather) {
    const index = hourlyIndex(weather);
    const current = weather.current;
    const feels = isNum(current.apparent_temperature) ? current.apparent_temperature : 15;
    const rain = weather.hourly.precipitation_probability.slice(index, index + 12).filter(isNum);
    const maxRain = rain.length ? Math.max.apply(null, rain) : 0;
    const codes = weather.hourly.weather_code.slice(index, index + 12);
    const snow = isSnowCode(current.weather_code) || codes.some(isSnowCode);
    const storm = current.weather_code >= 95 || codes.some(function (code) { return code >= 95; });

    let skyLine;
    if (snow && maxRain >= 30) {
      skyLine = t("summarySkySnow");
    } else if (storm && maxRain >= 35) {
      skyLine = t("summarySkyStorm");
    } else if (maxRain >= 65) {
      skyLine = t("summarySkyRainHigh");
    } else if (maxRain >= 35) {
      skyLine = t("summarySkyRainSome");
    } else if (maxRain >= 15) {
      skyLine = t("summarySkyRainLight");
    } else {
      skyLine = t("summarySkyDry");
    }

    let comfortLine;
    if (feels <= 0) comfortLine = t("summaryComfortFreezing");
    else if (feels < 9) comfortLine = t("summaryComfortChilly");
    else if (feels < 16) comfortLine = t("summaryComfortLight");
    else if (feels < 24) comfortLine = t("summaryComfortMild");
    else if (feels < 30) comfortLine = t("summaryComfortWarm");
    else comfortLine = t("summaryComfortHot");

    return skyLine + " " + comfortLine;
  }

  function uvLabel(value) {
    if (value <= 2) return t("uvLow");
    if (value <= 5) return t("uvModerate");
    if (value <= 7) return t("uvHigh");
    if (value <= 10) return t("uvVeryHigh");
    return t("uvExtreme");
  }

  function aqiInfo(value) {
    if (!isNum(value)) return null;
    if (value <= 50) return { label: t("aqiGood"), color: "#2f9e62" };
    if (value <= 100) return { label: t("aqiModerate"), color: "#d98a1f" };
    if (value <= 150) return { label: t("aqiUnhealthySome"), color: "#d96a2b" };
    if (value <= 200) return { label: t("aqiUnhealthy"), color: "#cf4444" };
    if (value <= 300) return { label: t("aqiVeryUnhealthy"), color: "#8b5fd6" };
    return { label: t("aqiHazardous"), color: "#b03060" };
  }

  /* ------------------------------------------------------------------------
     Rendering — hero, clock, hourly, daily, sun, metrics
     ------------------------------------------------------------------------ */
  function renderPlace(place) {
    const name = place.name || t("yourLocation");
    setText(el.placeName, name);
    setText(el.placeCountry, place.country || t("nearby"));
    document.title = t("docTitle", { name: name });
  }

  function renderWeather(weather) {
    const current = weather.current;
    const daily = weather.daily;
    const index = hourlyIndex(weather);
    const info = weatherInfo(current.weather_code, current.is_day);
    const tempC = current.temperature_2m;
    const highC = daily.temperature_2m_max[0];
    const lowC = daily.temperature_2m_min[0];

    document.body.dataset.theme = info.sky;
    if (el.skyArt) {
      el.skyArt.dataset.sky = info.sky;
      if (info.intensity) el.skyArt.dataset.intensity = info.intensity;
      else el.skyArt.removeAttribute("data-intensity");
    }

    renderPlace(state.place);
    updateClock();
    setText(el.updatedText, t("updatedAt", { time: formatTime(current.time) }));
    setText(el.conditionText, info.label);
    setText(el.tempValue, isNum(tempC) ? String(tempNumber(tempC)) : "--");
    setText(el.tempUnit, state.unit === "f" ? "F" : "C");
    el.heroTemp.setAttribute("aria-label", t("tempAriaLabel", {
      v: tempText(tempC).replace("°", ""),
      unit: state.unit === "f" ? t("unitFahrenheit") : t("unitCelsius")
    }));
    el.feelsLike.innerHTML = nowrap(escapeHTML(tempText(current.apparent_temperature)));
    el.highTemp.innerHTML = nowrap(escapeHTML(tempText(highC)));
    el.lowTemp.innerHTML = nowrap(escapeHTML(tempText(lowC)));
    setText(el.summary, buildSummary(weather));
    renderClothing(weather);
    renderBestTime(weather, state.air);
    renderMoonPhase(weather);
    renderAstronomy();
    renderHistory();

    const humidity = current.relative_humidity_2m;
    const wind = current.wind_speed_10m;
    const gusts = current.wind_gusts_10m;
    const rainNow = rainNowInfo(weather, index);
    const clouds = current.cloud_cover;
    const direction = windDirection(current.wind_direction_10m);

    el.humidityValue.innerHTML = nowrap(escapeHTML(isNum(humidity) ? Math.round(humidity) + "%" : "—"));
    setText(el.humiditySub, isNum(humidity)
      ? (humidity < 30 ? t("humidityDry") : humidity < 60 ? t("humidityComfortable") : humidity < 80 ? t("humidityHumid") : t("humidityVeryHumid"))
      : t("subHumidity"));

    el.windValue.innerHTML = nowrap(escapeHTML(windSpeedText(wind)));
    const windDirText = direction ? t("windDir", { dir: t(direction) }) : t("wind");
    let windSubHtml = escapeHTML(windDirText);
    if (isNum(gusts)) {
      const gustValue = windSpeedText(gusts);
      const gustHtml = escapeHTML(t("gusts", { v: "__GUST_VALUE__" })).replace("__GUST_VALUE__", nowrap(escapeHTML(gustValue)));
      windSubHtml += " · " + gustHtml;
    }
    el.windSub.innerHTML = windSubHtml;

    el.rainValue.innerHTML = nowrap(escapeHTML(isNum(rainNow.prob) ? Math.round(clamp(rainNow.prob, 0, 100)) + "%" : "—"));
    setText(el.rainSub, rainNow.raining ? t("rainingNow") : t("chanceThisHour"));

    el.cloudValue.innerHTML = nowrap(escapeHTML(isNum(clouds) ? Math.round(clouds) + "%" : "—"));
    setText(el.cloudSub, isNum(clouds)
      ? (clouds <= 15 ? t("cloudMostlyClear") : clouds <= 50 ? t("cloudSome") : clouds <= 85 ? t("cloudMostlyCloudy") : t("cloudOvercast"))
      : t("subCloud"));

    renderHourly(weather);
    renderDaily(weather);
    renderSun(weather);
    renderMetrics();
    renderRadarArrival(weather);
    renderAlerts(weather, state.air);
  }

  function renderHourly(weather) {
    const index = hourlyIndex(weather);
    const hourly = weather.hourly;
    const n = state.hourlyHours || 24;
    const times = hourly.time.slice(index, index + n);
    const tempsC = hourly.temperature_2m.slice(index, index + n);
    const rain = hourly.precipitation_probability.slice(index, index + n).map(function (value) {
      return isNum(value) ? clamp(value, 0, 100) : 0;
    });

    state.chart = {
      times: times,
      temps: tempsC.map(convertTemp),
      rain: rain
    };
    drawChart();
  }

  function fx(value) {
    return Math.round(value * 100) / 100;
  }

  function smoothLine(points) {
    if (!points.length) return "";
    let d = "M " + fx(points[0].x) + " " + fx(points[0].y);
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i - 1] || points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2] || p2;
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = p2.y - (p3.y - p1.y) / 6;
      d += " C " + fx(c1x) + " " + fx(c1y) + ", " + fx(c2x) + " " + fx(c2y) + ", " + fx(p2.x) + " " + fx(p2.y);
    }
    return d;
  }

  function drawChart() {
    const chart = state.chart;
    const container = el.hourlyChart;
    if (!chart || !container || !chart.times.length) return;

    const styles = getComputedStyle(document.body);
    const tone = function (name) { return styles.getPropertyValue(name).trim(); };
    const ink = tone("--ink");
    const inkSoft = tone("--ink-3");
    const line = tone("--line");
    const lineStrong = tone("--line-strong");
    const accent = tone("--accent");
    const rainTone = tone("--rain");
    const dotFill = tone("--dot-fill");

    const width = Math.max(Math.floor(el.hourlyScroll.clientWidth) - 8, 250);
    const height = 264;
    const padX = 30;
    const curveTop = 48;
    const curveBase = 138;
    const rainBase = 194;
    const rainMaxH = 30;
    const hourY = 248;
    const n = chart.temps.length;
    const step = n > 1 ? (width - padX * 2) / (n - 1) : 0;
    const labelEvery = width < 620 ? 6 : 3;
    const barHalf = step < 12 ? 3.2 : 4.5;

    const minTemp = Math.min.apply(null, chart.temps);
    const maxTemp = Math.max.apply(null, chart.temps);
    const span = Math.max(maxTemp - minTemp, 4);
    const lo = minTemp - span * 0.18;
    const hi = maxTemp + span * 0.18;
    const yFor = function (temp) {
      return curveBase - ((temp - lo) / (hi - lo)) * (curveBase - curveTop);
    };

    const points = chart.temps.map(function (temp, i) {
      return { x: padX + i * step, y: yFor(temp) };
    });
    const linePath = smoothLine(points);
    const areaPath = linePath + " L " + fx(points[n - 1].x) + " " + (curveBase + 8) + " L " + fx(points[0].x) + " " + (curveBase + 8) + " Z";

    let svg = '<svg width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">';
    svg += "<defs>" +
      '<linearGradient id="hourlyFill" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + accent + '" stop-opacity=".28"/>' +
      '<stop offset="1" stop-color="' + accent + '" stop-opacity="0"/>' +
      "</linearGradient>" +
      "</defs>";

    svg += '<line x1="' + padX + '" y1="' + curveTop + '" x2="' + (width - padX) + '" y2="' + curveTop + '" stroke="' + line + '" stroke-width="1" stroke-dasharray="3 6"/>';
    svg += '<line x1="' + padX + '" y1="' + curveBase + '" x2="' + (width - padX) + '" y2="' + curveBase + '" stroke="' + line + '" stroke-width="1" stroke-dasharray="3 6"/>';
    svg += '<line x1="' + padX + '" y1="' + rainBase + '" x2="' + (width - padX) + '" y2="' + rainBase + '" stroke="' + lineStrong + '" stroke-width="1"/>';

    svg += '<path d="' + areaPath + '" fill="url(#hourlyFill)"/>';
    svg += '<path d="' + linePath + '" fill="none" stroke="' + accent + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';

    for (let i = 0; i < n; i += 1) {
      const p = points[i];
      const rain = chart.rain[i];
      const isKey = i === 0 || i === n - 1 || i % labelEvery === 0;

      if (rain > 0) {
        const barH = Math.max(2, (rain / 100) * rainMaxH);
        const barY = rainBase - barH;
        svg += '<rect x="' + fx(p.x - barHalf) + '" y="' + fx(barY) + '" width="' + fx(barHalf * 2) + '" height="' + fx(barH) + '" rx="' + barHalf + '" fill="' + rainTone + '" opacity="' + fx(0.35 + (rain / 100) * 0.55) + '"/>';
        if (isKey && rain >= 10) {
          svg += '<text x="' + fx(p.x) + '" y="' + fx(barY - 7) + '" text-anchor="middle" font-family="DM Sans, system-ui, sans-serif" font-size="10.5" font-weight="600" fill="' + rainTone + '">' + Math.round(rain) + "%</text>";
        }
      }

      svg += '<circle cx="' + fx(p.x) + '" cy="' + fx(p.y) + '" r="' + (i === 0 ? 4.6 : 3.2) + '" fill="' + dotFill + '" stroke="' + accent + '" stroke-width="' + (i === 0 ? 2.4 : 2) + '"/>';

      if (isKey) {
        const labelY = clamp(p.y - 13, 17, curveBase - 8);
        svg += '<text x="' + fx(p.x) + '" y="' + fx(labelY) + '" text-anchor="middle" font-family="DM Sans, system-ui, sans-serif" font-size="12.5" font-weight="600" fill="' + ink + '">' + Math.round(chart.temps[i]) + "°</text>";
        const hour = i === 0 ? t("now") : formatTime(chart.times[i]);
        svg += '<text x="' + fx(p.x) + '" y="' + hourY + '" text-anchor="middle" font-family="DM Sans, system-ui, sans-serif" font-size="11" font-weight="500" fill="' + (i === 0 ? ink : inkSoft) + '">' + hour + "</text>";
      }
    }

    svg += "</svg>";
    container.innerHTML = svg;

    const maxRain = Math.max.apply(null, chart.rain);
    const unitName = state.unit === "f" ? t("unitFahrenheit") : t("unitCelsius");
    container.setAttribute("aria-label", t("chartAria", {
      n: n,
      unit: unitName,
      now: Math.round(chart.temps[0]),
      high: Math.round(maxTemp),
      low: Math.round(minTemp),
      rain: Math.round(maxRain)
    }));
  }

  function renderDaily(weather) {
    const daily = weather.daily;
    const count = Math.min(7, daily.time.length);
    const lows = daily.temperature_2m_min.slice(0, count);
    const highs = daily.temperature_2m_max.slice(0, count);
    const weekMin = Math.min.apply(null, lows);
    const weekMax = Math.max.apply(null, highs);
    const weekRange = Math.max(weekMax - weekMin, 1);
    const weekdayFormat = new Intl.DateTimeFormat(currentLocale(), { weekday: "short", timeZone: "UTC" });
    const dateFormat = new Intl.DateTimeFormat(currentLocale(), { day: "numeric", month: "short", timeZone: "UTC" });
    let html = "";

    for (let i = 0; i < count; i += 1) {
      const date = new Date(daily.time[i] + "T12:00:00Z");
      const info = weatherInfo(daily.weather_code[i], true);
      const pop = daily.precipitation_probability_max ? daily.precipitation_probability_max[i] : null;
      const low = lows[i];
      const high = highs[i];
      let left = ((low - weekMin) / weekRange) * 100;
      let width = ((high - low) / weekRange) * 100;
      if (width < 8) {
        left = clamp(left, 0, 92);
        width = 8;
      } else if (left + width > 100) {
        left = 100 - width;
      }

      html += '<div class="day' + (i === 0 ? " is-today" : "") + '" role="listitem">' +
        '<div class="day__name"><span class="day__label">' + (i === 0 ? t("dailyToday") : weekdayFormat.format(date)) + '</span><span class="day__date">' + dateFormat.format(date) + "</span></div>" +
        '<div class="day__condition"><span class="day__icon">' + weatherIcon(daily.weather_code[i], true, 26) + '</span><span class="day__text">' + escapeHTML(info.label) + "</span></div>" +
        (isNum(pop)
          ? '<div class="day__rain" title="' + escapeHTML(t("rainTitle")) + '"><span>' + rainDroplet(11) + "</span><span>" + Math.round(pop) + "%</span></div>"
          : '<div class="day__rain day__rain--none">—</div>') +
        '<div class="day__temp" aria-label="' + escapeHTML(t("dailyAria", { low: tempText(low), high: tempText(high) })) + '">' +
        '<span class="day__low">' + tempText(low) + "</span>" +
        '<span class="day__bar" aria-hidden="true"><span style="left:' + fx(left) + "%;width:" + fx(width) + '%"></span></span>' +
        '<span class="day__high">' + tempText(high) + "</span></div>" +
        "</div>";
    }

    el.dailyList.innerHTML = html;
  }

  function renderSun(weather) {
    const daily = weather.daily;
    const sunrise = daily.sunrise ? daily.sunrise[0] : null;
    const sunset = daily.sunset ? daily.sunset[0] : null;
    const rise = parseLocal(sunrise);
    const set = parseLocal(sunset);
    const now = parseLocal(weather.current.time);

    if (!sunrise || !sunset || !Number.isFinite(rise) || !Number.isFinite(set) || set <= rise) {
      el.sunArc.innerHTML = '<div class="sun__empty">' + escapeHTML(t("sunMissing")) + '</div>';
      el.sunArc.removeAttribute("aria-label");
      setText(el.sunNote, "");
      setText(el.sunriseTime, "—");
      setText(el.sunsetTime, "—");
      setText(el.daylightLength, "—");
      return;
    }

    const length = set - rise;
    const progress = clamp((now - rise) / length, 0, 1);
    const isUp = now >= rise && now <= set;
    const cx = 130;
    const cy = 122;
    const radius = 100;
    const angle = Math.PI * (1 - progress);
    const sunX = cx + radius * Math.cos(angle);
    const sunY = cy - radius * Math.sin(angle);
    const dash = isUp ? (progress * 100).toFixed(2) : "0";
    const styles = getComputedStyle(document.body);
    const tone = function (name) { return styles.getPropertyValue(name).trim(); };
    const accent = tone("--accent");
    const line = tone("--line");
    const lineStrong = tone("--line-strong");
    const paper = tone("--paper");

    let note;
    if (isUp) note = t("sunUp", { d: formatDuration(set - now) });
    else if (now < rise) note = t("sunBefore", { d: formatDuration(rise - now) });
    else note = t("sunSet");

    el.sunArc.innerHTML =
      '<svg viewBox="0 0 260 150" role="img" aria-label="' + escapeHTML(t("sunAria", {
        rise: formatTime(sunrise),
        set: formatTime(sunset),
        state: isUp ? t("sunAriaUp") : t("sunAriaDown")
      })) + '">' +
      "<defs>" +
      '<linearGradient id="sunFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + accent + '" stop-opacity=".16"/><stop offset="1" stop-color="' + accent + '" stop-opacity="0"/></linearGradient>' +
      '<radialGradient id="sunMarkerGlow"><stop offset="0" stop-color="' + accent + '" stop-opacity=".55"/><stop offset="1" stop-color="' + accent + '" stop-opacity="0"/></radialGradient>' +
      "</defs>" +
      '<path d="M30 122 A 100 100 0 0 1 230 122 L30 122 Z" fill="url(#sunFill)"/>' +
      '<line x1="14" y1="122" x2="246" y2="122" stroke="' + lineStrong + '" stroke-width="1"/>' +
      '<path d="M30 122 A 100 100 0 0 1 230 122" fill="none" stroke="' + line + '" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M30 122 A 100 100 0 0 1 230 122" fill="none" stroke="' + accent + '" stroke-width="2.6" stroke-linecap="round" pathLength="100" stroke-dasharray="' + dash + ' 100"/>' +
      '<line x1="30" y1="126" x2="30" y2="118" stroke="' + lineStrong + '" stroke-width="1.5" stroke-linecap="round"/>' +
      '<line x1="230" y1="126" x2="230" y2="118" stroke="' + lineStrong + '" stroke-width="1.5" stroke-linecap="round"/>' +
      (isUp
        ? '<circle cx="' + fx(sunX) + '" cy="' + fx(sunY) + '" r="22" fill="url(#sunMarkerGlow)"/>' +
          '<circle cx="' + fx(sunX) + '" cy="' + fx(sunY) + '" r="5.5" fill="' + accent + '" stroke="' + paper + '" stroke-width="1.5"/>'
        : '<circle cx="230" cy="122" r="3" fill="' + lineStrong + '"/>') +
      "</svg>";

    setText(el.sunNote, note);
    setText(el.sunriseTime, formatTime(sunrise));
    setText(el.sunsetTime, formatTime(sunset));
    setText(el.daylightLength, formatDuration(length));
  }

  function renderMetrics() {
    const weather = state.weather;
    if (!weather) return;
    const index = hourlyIndex(weather);
    const hourly = weather.hourly;
    const current = weather.current;

    const uvNow = hourly.uv_index ? hourly.uv_index[index] : null;
    const uvMax = weather.daily.uv_index_max ? weather.daily.uv_index_max[0] : null;
    const uv = isNum(uvNow) ? uvNow : uvMax;
    setText(el.uvValue, isNum(uv) ? String(Math.round(uv)) : "—");
    if (isNum(uv)) {
      const peak = isNum(uvMax) ? Math.round(uvMax) : Math.round(uv);
      setText(el.uvSub, t("uvSub", { label: uvLabel(uv), peak: peak }));
    } else {
      setText(el.uvSub, t("notAvailable"));
    }

    setText(el.pressureValue, isNum(current.pressure_msl) ? String(Math.round(current.pressure_msl)) : "—");
    setText(el.pressureSub, t("seaLevelPressure"));

    const visibilityM = isNum(current.visibility) ? current.visibility : (hourly.visibility ? hourly.visibility[index] : null);
    if (isNum(visibilityM)) {
      const km = visibilityM / 1000;
      if (state.prefs.visUnit === "mi") {
        const miles = km * 0.621371;
        setText(el.visValue, miles >= 10 ? String(Math.round(miles)) : miles.toFixed(1));
        setText(el.visUnit, "mi");
      } else {
        setText(el.visValue, km >= 10 ? String(Math.round(km)) : km.toFixed(1));
        setText(el.visUnit, "km");
      }
      setText(el.visSub, km >= 10 ? t("visExcellent") : km >= 4 ? t("visGood") : km >= 1 ? t("visModerate") : t("visPoor"));
    } else {
      setText(el.visValue, "—");
      setText(el.visSub, t("notAvailable"));
    }

    if (state.airStatus === "loading") {
      setText(el.aqiValue, "—");
      setText(el.aqiSub, t("fetchingAir"));
      el.aqiDot.style.background = "var(--ink-3)";
      el.aqiDot.style.boxShadow = "none";
    } else if (state.airStatus === "ready" && state.air && isNum(state.air.us_aqi)) {
      const aqi = Math.round(state.air.us_aqi);
      const info = aqiInfo(aqi);
      setText(el.aqiValue, String(aqi));
      setText(el.aqiSub, info.label);
      el.aqiDot.style.background = info.color;
      el.aqiDot.style.boxShadow = "0 0 8px " + info.color;
    } else {
      setText(el.aqiValue, "—");
      setText(el.aqiSub, state.airStatus === "error" ? t("notAvailable") : t("fetchingAir"));
      el.aqiDot.style.background = "var(--ink-3)";
      el.aqiDot.style.boxShadow = "none";
    }
    renderPollen();
    renderAirGuide();
  }

  function renderPollen() {
    if (!el.pollenValue) return;
    const air = state.air;
    const species = [
      { key: "alder_pollen", label: t("pollenAlder") },
      { key: "birch_pollen", label: t("pollenBirch") },
      { key: "grass_pollen", label: t("pollenGrass") },
      { key: "mugwort_pollen", label: t("pollenMugwort") },
      { key: "olive_pollen", label: t("pollenOlive") },
      { key: "ragweed_pollen", label: t("pollenRagweed") }
    ];
    if (!air) {
      setText(el.pollenValue, "—");
      setText(el.pollenSub, state.airStatus === "loading" ? t("pollenFetching") : t("pollenNotAvailable"));
      return;
    }
    const present = species.filter(function (sp) { return isNum(air[sp.key]); });
    if (!present.length) {
      setText(el.pollenValue, "—");
      setText(el.pollenSub, t("pollenEuropeOnly"));
      return;
    }
    const total = present.reduce(function (sum, sp) { return sum + air[sp.key]; }, 0);
    const top = present.reduce(function (a, b) { return air[a.key] >= air[b.key] ? a : b; });
    setText(el.pollenValue, Math.round(total));
    setText(el.pollenSub, t("pollenSub", { species: top.label, v: Math.round(air[top.key]) }));
  }

  /* ------------------------------------------------------------------------
     Air quality guide & exact local spots
     ------------------------------------------------------------------------ */
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  const TRAVEL_MODES = [
    { key: "walk", label: "travelWalk" },
    { key: "bike", label: "travelBike" },
    { key: "moto", label: "travelMoto" },
    { key: "car", label: "travelCar" },
    { key: "bus", label: "travelBus" }
  ];

  const TRAVEL_SPEEDS = {
    normal: { walk: 4.8, bike: 15, moto: 30, car: 24, bus: 18 },
    rain: { walk: 4.2, bike: 12, moto: 25, car: 20, bus: 15 },
    snow: { walk: 3.2, bike: 8, moto: 16, car: 14, bus: 12 }
  };

  // Fallback travel time in minutes for a straight-line distance. The
  // distance is stretched to allow for streets, and each mode has a typical
  // city speed that gets slower in rain or snow.
  function travelTimes(distKm, condition) {
    const routeKm = Math.max(0, distKm) * 1.3;
    const speeds = TRAVEL_SPEEDS[condition] || TRAVEL_SPEEDS.normal;
    const busWait = condition === "snow" ? 6 : (condition === "rain" ? 5 : 4);
    const times = {};
    Object.keys(speeds).forEach(function (mode) {
      const extra = mode === "bus" ? busWait : 0;
      times[mode] = Math.max(1, Math.round((routeKm / speeds[mode]) * 60 + extra));
    });
    return times;
  }

  // Make a routed road time longer in rain or snow.
  function weatherAdjusted(minutes, mode, condition) {
    const speeds = TRAVEL_SPEEDS[condition] || TRAVEL_SPEEDS.normal;
    const factor = TRAVEL_SPEEDS.normal[mode] / speeds[mode];
    return Math.max(1, Math.round(minutes * factor));
  }

  // At night Transitous can return the first morning bus as the next trip.
  // A nearby trip over 2 hours, or a first bus more than 1 hour from now,
  // is not useful, so the bus time stays as the ≈ estimate.
  const TRANSIT_MAX_SECONDS = 120 * 60;
  const TRANSIT_MAX_WAIT_MS = 60 * 60 * 1000;

  // Real bus times come from Transitous, which uses local timetable data.
  // The trip time includes the walk to the stop and the wait for the bus.
  function transitAdjusted(seconds, condition) {
    if (!isNum(seconds) || seconds <= 0 || seconds > TRANSIT_MAX_SECONDS) return null;
    const speeds = TRAVEL_SPEEDS[condition] || TRAVEL_SPEEDS.normal;
    const factor = TRAVEL_SPEEDS.normal.bus / speeds.bus;
    return Math.max(1, Math.round((seconds / 60) * factor));
  }

  // Short keys and a 10-minute store for route and bus answers.
  function pointKey(lat, lon) {
    return Number(lat).toFixed(4) + "," + Number(lon).toFixed(4);
  }

  function transitKey(center, place) {
    return pointKey(center.latitude, center.longitude) + "|" + pointKey(place.lat, place.lon);
  }

  function cacheGet(map, key) {
    const hit = map.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at < CACHE_TTL) return hit.value;
    map.delete(key);
    return null;
  }

  function cachePut(map, key, value) {
    const now = Date.now();
    map.forEach(function (entry, entryKey) {
      if (now - entry.at > CACHE_TTL) map.delete(entryKey);
    });
    map.set(key, { at: now, value: value });
  }

  // Transitous asks for gentle use. All bus requests share one queue with a
  // short gap, so the app never sends a burst that the server would refuse.
  const TRANSIT_GAP = 300;
  let transitQueue = Promise.resolve();
  let transitLastAt = 0;

  function transitSlot(task) {
    const run = transitQueue.then(async function () {
      const wait = transitLastAt + TRANSIT_GAP - Date.now();
      if (wait > 0) await new Promise(function (resolve) { window.setTimeout(resolve, wait); });
      transitLastAt = Date.now();
      return task();
    });
    transitQueue = run.catch(function () {});
    return run;
  }

  async function transitFetch(center, place) {
    const params = new URLSearchParams({
      fromPlace: center.latitude + "," + center.longitude,
      toPlace: place.lat + "," + place.lon,
      numItineraries: "1"
    });
    const controller = new AbortController();
    const timer = window.setTimeout(function () { controller.abort(); }, 6000);
    try {
      const res = await fetch(TRANSIT_URL + "?" + params.toString(), { signal: controller.signal });
      if (!res.ok) return null;
      const data = await res.json();
      const first = data && Array.isArray(data.itineraries) ? data.itineraries[0] : null;
      let seconds = first && isNum(first.duration) && first.duration > 0 ? first.duration : null;
      if (seconds == null && first && first.startTime && first.endTime) {
        const span = (Date.parse(first.endTime) - Date.parse(first.startTime)) / 1000;
        if (Number.isFinite(span) && span > 0) seconds = span;
      }
      if (seconds == null || seconds > TRANSIT_MAX_SECONDS) return null;
      if (first && first.startTime) {
        const wait = Date.parse(first.startTime) - Date.now();
        if (Number.isFinite(wait) && wait > TRANSIT_MAX_WAIT_MS) return null;
      }
      return seconds;
    } catch (error) {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function transitSeconds(center, place) {
    const key = transitKey(center, place);
    const hit = cacheGet(transitCache, key);
    if (hit != null) return hit;
    const seconds = await transitSlot(function () { return transitFetch(center, place); });
    if (seconds != null) cachePut(transitCache, key, seconds);
    return seconds;
  }

  /* One request per place, one after another. onResult is called as each
     answer arrives. Returns an array of seconds, or null where none was found. */
  async function transitTimes(center, places, onResult) {
    if (!center || !places || !places.length) return null;
    const out = new Array(places.length).fill(null);
    for (let i = 0; i < places.length; i += 1) {
      out[i] = await transitSeconds(center, places[i]);
      if (onResult) onResult(i, out[i]);
    }
    return out.some(isNum) ? out : null;
  }

  /* Real road times (seconds) from the FOSSGIS Valhalla server, one request
     per mode for all places. Returns null for a mode or place it cannot route. */
  function routingKey(center, places) {
    return pointKey(center.latitude, center.longitude) + "|" +
      places.map(function (p) { return pointKey(p.lat, p.lon); }).join(";");
  }

  async function routingTimes(center, places) {
    if (!center || !places || !places.length) return null;
    const key = routingKey(center, places);
    const hit = cacheGet(routingCache, key);
    if (hit) return hit;
    const jobs = Object.keys(ROUTING_COSTING).map(async function (mode) {
      const controller = new AbortController();
      const timer = window.setTimeout(function () { controller.abort(); }, 8000);
      try {
        const res = await fetch(ROUTING_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            sources: [{ lat: center.latitude, lon: center.longitude }],
            targets: places.map(function (p) { return { lat: p.lat, lon: p.lon }; }),
            costing: ROUTING_COSTING[mode],
            units: "kilometers"
          })
        });
        if (!res.ok) return null;
        const data = await res.json();
        const row = data && Array.isArray(data.sources_to_targets) ? data.sources_to_targets[0] : null;
        if (!Array.isArray(row)) return null;
        return { mode: mode, times: row.map(function (cell) { return cell && isNum(cell.time) && cell.time >= 0 ? cell.time : null; }) };
      } catch (error) {
        return null;
      } finally {
        window.clearTimeout(timer);
      }
    });
    const results = (await Promise.all(jobs)).filter(Boolean);
    if (!results.length) return null;
    const routes = {};
    results.forEach(function (item) { routes[item.mode] = item.times; });
    cachePut(routingCache, key, routes);
    return routes;
  }

  function travelChipsHtml(travel, routed) {
    return TRAVEL_MODES.map(function (m) {
      const minutesLabel = t("travelMin", { n: travel[m.key] });
      const label = t(m.label);
      const estimate = !routed || !routed[m.key];
      const spoken = label + ": " + minutesLabel + (estimate ? " (" + t("travelEstimate") + ")" : "");
      return '<span class="travel-chip' + (estimate ? " is-estimate" : "") + '" title="' + escapeHTML(spoken) + '" aria-label="' + escapeHTML(spoken) + '">' +
        travelIcon(m.key) + '<span class="nowrap">' + (estimate ? "≈" : "") + escapeHTML(minutesLabel) + '</span></span>';
    }).join("");
  }

  /* Put real road times on a list of places and keep estimates for modes
     that the routing service could not answer. A mode that already has a
     real time, such as a bus trip, is left alone. */
  function applyRoutedTimes(targets, routes, condition) {
    if (!routes) return;
    targets.forEach(function (p, i) {
      p.travelRouted = p.travelRouted || {};
      Object.keys(p.travel).forEach(function (mode) {
        // Bus trips come only from timetable data.
        if (p.travelRouted[mode]) return;
        const list = routes[mode];
        const secs = list ? list[i] : null;
        // A zero time is valid when the place is the same point as the start.
        const away = isNum(p.dist) ? p.dist : p.distance;
        const samePoint = isNum(away) && away < 0.05;
        if (isNum(secs) && (secs > 0 || (secs === 0 && samePoint))) {
          p.travel[mode] = weatherAdjusted(Math.round(secs / 60), mode, condition);
          p.travelRouted[mode] = true;
        }
      });
    });
  }

  function applyTransitTimes(targets, list, condition) {
    if (!list) return;
    targets.forEach(function (p, i) {
      const secs = list[i];
      const mins = transitAdjusted(secs, condition);
      if (mins == null) return;
      p.travel = p.travel || {};
      p.travel.bus = mins;
      p.travelRouted = p.travelRouted || {};
      p.travelRouted.bus = true;
    });
  }

  function travelIcon(mode) {
    const open = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    if (mode === "walk") return open + '<circle cx="13" cy="4" r="2"/><path d="M11 21l1.6-5.5-2.1-2.5.9-4.5 3.1 1.4 2 3.1"/><path d="M12.6 15.5 15 21"/></svg>';
    if (mode === "bike") return open + '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M6 17l4-8 2 5h5l-2-5"/><path d="M10 9h3"/></svg>';
    if (mode === "moto") return open + '<circle cx="5.5" cy="17" r="2.7"/><circle cx="18.5" cy="17" r="2.7"/><path d="M5.5 17l4.5-5h5l3.5 5"/><path d="M9 12l1-4h4l2 4"/></svg>';
    if (mode === "car") return open + '<path d="M3 15h18v-3l-2-4H8L5 12H3z"/><circle cx="7" cy="16.5" r="1.6"/><circle cx="17" cy="16.5" r="1.6"/></svg>';
    return open + '<rect x="4" y="4" width="16" height="14" rx="2.5"/><path d="M4 11h16M8 18v2M16 18v2"/><circle cx="8" cy="14.5" r=".8"/><circle cx="16" cy="14.5" r=".8"/></svg>';
  }

  function renderAirGuide() {
    if (!el.airGuide) return;
    const air = state.air;
    const aqi = air && isNum(air.us_aqi) ? Math.round(air.us_aqi) : null;
    const info = aqi != null ? aqiInfo(aqi) : null;
    if (aqi == null) {
      el.airGuide.innerHTML = '<p class="air-guide__title">' + escapeHTML(t("airGuideTitle")) + '</p><p class="air-guide__empty">' +
        escapeHTML(state.airStatus === "loading" ? t("fetchingAir") : t("airGuideNA")) + '</p>';
      return;
    }

    const rows = [
      { name: t("actWalking"), good: aqi <= 100, limit: aqi <= 150 },
      { name: t("actRunning"), good: aqi <= 50, limit: aqi <= 100 },
      { name: t("actChildren"), good: aqi <= 50, limit: aqi <= 100 },
      { name: t("actSport"), good: aqi <= 50, limit: aqi <= 100 }
    ];

    let html = '<div class="air-guide__head"><span class="air-guide__dot" style="background:' + info.color + ';box-shadow:0 0 8px ' + info.color + '"></span>' +
      '<strong>' + escapeHTML(info.label) + '</strong><span>AQI ' + aqi + '</span></div>';

    const pollutantDefs = [
      { key: "pm2_5", label: "PM2.5", fmt: function (v) { return v.toFixed(1); } },
      { key: "pm10", label: "PM10", fmt: function (v) { return v.toFixed(1); } },
      { key: "ozone", label: t("ozone"), fmt: Math.round },
      { key: "nitrogen_dioxide", label: "NO₂", fmt: Math.round },
      { key: "sulphur_dioxide", label: "SO₂", fmt: Math.round },
      { key: "carbon_monoxide", label: "CO", fmt: Math.round }
    ];
    const pollutants = pollutantDefs
      .filter(function (d) { return air && isNum(air[d.key]); })
      .map(function (d) { return { label: d.label, value: d.fmt(air[d.key]) + " µg/m³" }; });
    if (pollutants.length) {
      html += '<div class="air-guide__pollutants">' + pollutants.map(function (p) {
        return '<span><b>' + escapeHTML(p.label) + '</b> ' + escapeHTML(p.value) + '</span>';
      }).join("") + '</div>';
    }

    html += '<ul class="air-guide__list">';
    rows.forEach(function (row) {
      const status = row.good ? t("statusGood") : (row.limit ? t("statusLimit") : t("statusAvoid"));
      const cls = row.good ? "is-good" : (row.limit ? "is-limit" : "is-avoid");
      html += '<li class="' + cls + '"><span>' + escapeHTML(row.name) + '</span><strong>' + status + '</strong></li>';
    });
    html += '</ul>';
    el.airGuide.innerHTML = html;
  }

  function openExactPanel() {
    if (!el.insights) return;
    const willOpen = el.insights.hidden;
    el.insights.hidden = !willOpen;
    if (el.exactBtn) el.exactBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    if (willOpen && state.exactSpots == null && state.exactStatus !== "loading") {
      fetchExactLocal();
    }
  }

  async function fetchExactLocal() {
    if (!state.place) return;
    state.exactStatus = "loading";
    state.placesStatus = "loading";
    if (el.exactStatus) el.exactStatus.textContent = t("loadingSpots");
    if (el.placesStatus) el.placesStatus.textContent = t("loadingPlaces");
    if (el.exactGrid) el.exactGrid.innerHTML = "";
    if (el.placesList) el.placesList.innerHTML = "";

    const center = state.place;
    const points = [
      { key: "centre", labelKey: "cityCentre", label: t("cityCentre"), lat: center.latitude, lon: center.longitude },
      { key: "north", labelKey: "north", label: t("north"), lat: center.latitude + 0.05, lon: center.longitude },
      { key: "south", labelKey: "south", label: t("south"), lat: center.latitude - 0.05, lon: center.longitude },
      { key: "east", labelKey: "east", label: t("east"), lat: center.latitude, lon: center.longitude + 0.065 },
      { key: "west", labelKey: "west", label: t("west"), lat: center.latitude, lon: center.longitude - 0.065 }
    ];

    try {
      const lats = points.map(function (p) { return p.lat; }).join(",");
      const lons = points.map(function (p) { return p.lon; }).join(",");
      const params = new URLSearchParams({
        latitude: lats,
        longitude: lons,
        current: "temperature_2m,apparent_temperature,weather_code,cloud_cover,relative_humidity_2m,wind_speed_10m,is_day",
        timezone: "auto"
      });
      const airParams = new URLSearchParams({
        latitude: lats,
        longitude: lons,
        current: "us_aqi,pm2_5",
        timezone: "auto"
      });

      const [weatherData, airData] = await Promise.all([
        fetchJSON(FORECAST_URL + "?" + params.toString(), 15000),
        fetchJSON(AIR_URL + "?" + airParams.toString(), 12000)
      ]);

      const weatherList = Array.isArray(weatherData) ? weatherData : [weatherData];
      const airList = Array.isArray(airData) ? airData : [airData];

      const reverseList = await Promise.all(points.map(function (p) {
        const q = new URLSearchParams({ latitude: String(p.lat), longitude: String(p.lon), localityLanguage: currentLanguage });
        return fetchJSON(REVERSE_URL + "?" + q.toString(), 7000).catch(function () { return null; });
      }));

      const spots = points.map(function (p, i) {
        const w = weatherList[i] && weatherList[i].current ? weatherList[i].current : {};
        const a = airList[i] && airList[i].current ? airList[i].current : null;
        const rev = reverseList[i] || {};
        const district = rev.locality || rev.city || rev.principalSubdivision || p.label;
        const name = district && district !== center.name ? district : p.label;
        const info = weatherInfo(w.weather_code, w.is_day !== 0);
        const distance = haversineKm(center.latitude, center.longitude, p.lat, p.lon);
        return {
          name: name,
          label: p.label,
          labelKey: p.labelKey,
          lat: p.lat,
          lon: p.lon,
          tempC: w.temperature_2m,
          feelsC: w.apparent_temperature,
          code: w.weather_code,
          isDay: w.is_day !== 0,
          info: info,
          humidity: w.relative_humidity_2m,
          wind: w.wind_speed_10m,
          clouds: w.cloud_cover,
          aqi: a && isNum(a.us_aqi) ? Math.round(a.us_aqi) : null,
          pm25: a && isNum(a.pm2_5) ? a.pm2_5 : null,
          distance: distance
        };
      });

      const wCur = state.weather && state.weather.current ? state.weather.current : {};
      const wInfo = weatherInfo(wCur.weather_code, wCur.is_day !== 0);
      const spotCondition = wInfo.sky === "snow" ? "snow" : (wInfo.sky === "rain" || wInfo.sky === "storm") ? "rain" : "normal";
      spots.forEach(function (spot) {
        spot.travel = travelTimes(spot.distance, spotCondition);
      });

      state.exactSpots = spots;
      state.exactStatus = "ready";
      renderExactSpots(spots);
      fetchPlaces(center, spots);

      // Real road times from the selected location to each spot.
      const spotsRef = spots;
      routingTimes(center, spots).then(function (routes) {
        if (!routes || state.exactSpots !== spotsRef) return;
        applyRoutedTimes(spotsRef, routes, spotCondition);
        if (state.exactSpots === spotsRef) renderExactSpots(spotsRef);
      });
      // Real bus trips come from timetable data when that place has any.
      transitTimes(center, spots, function (i, secs) {
        if (state.exactSpots !== spotsRef || !isNum(secs)) return;
        applyTransitTimes([spotsRef[i]], [secs], spotCondition);
        renderExactSpots(spotsRef);
      });
    } catch (error) {
      state.exactStatus = "error";
      if (el.exactStatus) el.exactStatus.textContent = t("spotsError");
      if (el.placesStatus) el.placesStatus.textContent = t("placesLoadError");
    }
  }

  function renderExactSpots(spots) {
    if (!el.exactGrid) return;
    if (!spots || !spots.length) {
      if (el.exactStatus) el.exactStatus.textContent = t("noSpots");
      return;
    }
    if (el.exactStatus) el.exactStatus.textContent = t("spotsCount", { n: spots.length }) + " " + t("travelEstimateNote");
    let leave = null;
    if (state.weather) leave = leavePlan(state.weather);
    el.exactGrid.innerHTML = spots.map(function (spot, i) {
      const aqi = spot.aqi != null ? aqiInfo(spot.aqi) : null;
      const label = spot.labelKey ? t(spot.labelKey) : (spot.label || "");
      const leaveText = leave ? leaveTextFor(spot.travel, leave) : "";
      return '<article class="exact-spot">' +
        '<div class="exact-spot__head"><strong dir="auto">' + escapeHTML(spot.name) + '</strong><span dir="auto">' + escapeHTML(label) + (spot.distance > 0.2 ? " · " + nowrap(spot.distance.toFixed(1) + " km") : "") + '</span></div>' +
        '<div class="exact-spot__temp">' + nowrap(escapeHTML(tempText(spot.tempC))) + '</div>' +
        '<p class="exact-spot__cond">' + weatherIcon(spot.code, spot.isDay, 20) + escapeHTML(weatherInfo(spot.code, spot.isDay).label) + '</p>' +
        '<div class="exact-spot__meta">' +
        '<span>' + escapeHTML(t("feelsInline", { v: "__TEMP_VALUE__" })).replace("__TEMP_VALUE__", nowrap(escapeHTML(tempText(spot.feelsC)))) + '</span>' +
        '<span>' + escapeHTML(t("humidityInline", { v: "__HUMIDITY_VALUE__" })).replace("__HUMIDITY_VALUE__", nowrap(escapeHTML(isNum(spot.humidity) ? Math.round(spot.humidity) + "%" : "—"))) + '</span>' +
        '<span>' + escapeHTML(t("windInline", { v: "__WIND_VALUE__" })).replace("__WIND_VALUE__", nowrap(escapeHTML(windSpeedText(spot.wind)))) + '</span>' +
        (spot.aqi != null ? '<span class="exact-spot__aqi" style="color:' + aqi.color + '">AQI ' + spot.aqi + ' · ' + escapeHTML(aqi.label) + '</span>' : '') +
        '</div>' +
        '<div class="exact-spot__travel">' + travelChipsHtml(spot.travel || travelTimes(spot.distance, "normal"), spot.travelRouted) + '</div>' +
        (leaveText ? '<p class="exact-spot__when">' + escapeHTML(leaveText) + '</p>' : '') +
        '</article>';
    }).join("");
  }

  /* Best plan for a trip right now: beat the next rain if it comes within
     three hours, otherwise beat sunset. */
  function leavePlan(weather) {
    const now = parseLocal(weather && weather.current ? weather.current.time : "");
    const leave = { event: "", time: null, now: now };
    if (!Number.isFinite(now)) return leave;
    const rain = rainArrival(weather);
    if (rain.state === "soon") {
      leave.event = "rain";
      leave.time = now + rain.minutes * 60000;
      return leave;
    }
    if (rain.state === "now") return leave;
    const daily = weather.daily || {};
    const sunset = daily.sunset && daily.sunset[0] ? parseLocal(daily.sunset[0]) : NaN;
    if (Number.isFinite(sunset) && sunset > now) {
      leave.event = "sunset";
      leave.time = sunset;
    }
    return leave;
  }

  /* Rain and sunset times from Open-Meteo are local wall-clock times. The
     plan keeps them in that wall-clock form (see parseLocal), so show the
     clock in UTC to avoid adding the place's offset a second time. */
  function leaveTextFor(travel, leave) {
    if (!travel || !leave || !leave.event || !Number.isFinite(leave.now)) return "";
    const event = t(leave.event === "rain" ? "eventRain" : "eventSunset");
    const walkMs = (travel.walk || 0) * 60000;
    const depart = leave.time - walkMs;
    if (depart <= leave.now) return t("leaveNow", { event: event });
    let clock;
    try {
      clock = new Intl.DateTimeFormat(currentLocale(), { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(depart));
    } catch (error) {
      clock = new Date(depart).toISOString().slice(11, 16);
    }
    return t("leaveBefore", { time: clock, event: event });
  }

  function isOpenNow(osmTags, zone) {
    const hours = osmTags && osmTags.opening_hours;
    if (!hours) return null;
    const text = String(hours).trim();
    if (/^24\/7$/i.test(text)) return true;

    const now = new Date();
    let dayIndex;
    let minutes;
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: zone || "UTC", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false
      }).formatToParts(now);
      const wd = parts.find(function (p) { return p.type === "weekday"; }).value;
      const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      dayIndex = dayMap[wd] != null ? dayMap[wd] : now.getDay();
      const hh = parts.find(function (p) { return p.type === "hour"; }).value;
      const mm = parts.find(function (p) { return p.type === "minute"; }).value;
      minutes = Number(hh) * 60 + Number(mm);
    } catch (error) {
      dayIndex = now.getDay();
      minutes = now.getHours() * 60 + now.getMinutes();
    }

    const dayNames = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
    const expandDays = function (token) {
      const set = new Set();
      token.split(",").forEach(function (part) {
        part = part.trim();
        const range = part.match(/^([A-Za-z]{2})-([A-Za-z]{2})$/);
        if (range) {
          const start = dayNames.indexOf(range[1]);
          const end = dayNames.indexOf(range[2]);
          if (start >= 0 && end >= 0) {
            for (let i = start; i !== (end + 1) % 7; i = (i + 1) % 7) {
              set.add(i);
              if (i === end) break;
            }
          }
        } else {
          const idx = dayNames.indexOf(part);
          if (idx >= 0) set.add(idx);
        }
      });
      return set;
    };

    const rules = text.split(";").map(function (r) { return r.trim(); }).filter(Boolean);
    return rules.some(function (rule) {
      // remove comments
      rule = rule.replace(/\([^)]*\)/g, "").trim();
      if (!rule) return false;
      const space = rule.indexOf(" ");
      let dayToken = "";
      let timePart = rule;
      if (space > 0 && /[A-Za-z]{2}/.test(rule.slice(0, space))) {
        dayToken = rule.slice(0, space);
        timePart = rule.slice(space + 1);
      }
      const days = dayToken ? expandDays(dayToken) : new Set([0,1,2,3,4,5,6]);
      if (!days.has(dayIndex)) return false;
      const ranges = timePart.split(",").map(function (r) { return r.trim(); }).filter(Boolean);
      return ranges.some(function (range) {
        const m = range.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
        if (!m) return true;
        const start = Number(m[1]) * 60 + Number(m[2]);
        const end = Number(m[3]) * 60 + Number(m[4]);
        if (end < start) return minutes >= start || minutes <= end;
        return minutes >= start && minutes <= end;
      });
    });
  }

  async function fetchPlaces(center, spots) {
    if (!el.placesList) return;
    state.placesStatus = "loading";
    if (el.placesStatus) el.placesStatus.textContent = t("loadingPlaces");
    const radius = 1500;
    const query = '[out:json][timeout:15];(' +
      'node["amenity"~"cafe|restaurant|fast_food|library|museum|community_centre"](around:' + radius + ',' + center.latitude + ',' + center.longitude + ');' +
      'node["leisure"~"park|garden|playground"](around:' + radius + ',' + center.latitude + ',' + center.longitude + ');' +
      'node["tourism"~"museum|attraction|viewpoint|gallery"](around:' + radius + ',' + center.latitude + ',' + center.longitude + ');' +
      ');out body 80;';

    try {
      const url = OVERPASS_URL + "?data=" + encodeURIComponent(query);
      const response = await fetch(url, { headers: { "Accept": "application/json", "User-Agent": "Skylight/1.0" } });
      if (!response.ok) throw new Error("Places request failed");
      const json = await response.json();
      const elements = Array.isArray(json.elements) ? json.elements : [];

      const weather = state.weather;
      const air = state.air;
      const aqi = air && isNum(air.us_aqi) ? Math.round(air.us_aqi) : null;
      const currentCode = weather && weather.current ? weather.current.weather_code : 0;
      const info = weatherInfo(currentCode, weather && weather.current ? weather.current.is_day : 1);
      const rainy = info.sky === "rain" || info.sky === "storm" || info.sky === "snow" || info.sky === "fog";
      const condition = info.sky === "snow" ? "snow" : (info.sky === "rain" || info.sky === "storm") ? "rain" : "normal";
      const outdoorOk = !rainy && (aqi == null || aqi <= 100);
      const hour = weather && weather.current ? Number(String(weather.current.time).slice(11, 13)) : new Date().getHours();
      const night = hour >= 20 || hour < 6;

      const typeOf = function (tags) {
        if (tags.leisure === "park" || tags.leisure === "garden") return "typePark";
        if (tags.leisure === "playground") return "typePlayground";
        if (tags.tourism === "museum" || tags.amenity === "museum") return "typeMuseum";
        if (tags.tourism === "gallery") return "typeGallery";
        if (tags.tourism === "viewpoint") return "typeViewpoint";
        if (tags.tourism === "attraction") return "typeAttraction";
        if (tags.amenity === "library") return "typeLibrary";
        if (tags.amenity === "cafe") return "typeCafe";
        if (tags.amenity === "restaurant") return "typeRestaurant";
        if (tags.amenity === "fast_food") return "typeFastFood";
        if (tags.amenity === "community_centre") return "typeCommunityCentre";
        return "typePlace";
      };
      const isOutdoor = function (type) {
        return type === "typePark" || type === "typePlayground" || type === "typeViewpoint";
      };

      const places = elements.map(function (elmt) {
        const tags = elmt.tags || {};
        const nameTags = {};
        Object.keys(tags).forEach(function (key) {
          if (key === "name") nameTags.name = tags[key];
          else if (key.indexOf("name:") === 0) nameTags[key.slice(5)] = tags[key];
        });
        const name = nameTags[currentLanguage] || nameTags.name || nameTags.en;
        if (!name) return null;
        const type = typeOf(tags);
        const outdoor = isOutdoor(type);
        const dist = haversineKm(center.latitude, center.longitude, elmt.lat, elmt.lon);
        const open = isOpenNow(tags, weather ? weather.timezone : "UTC");
        return { name: name, names: nameTags, type: type, outdoor: outdoor, dist: dist, lat: elmt.lat, lon: elmt.lon, open: open, hours: tags.opening_hours || "", score: 0 };
      }).filter(Boolean);

      // dedupe by name+type
      const seen = new Set();
      const unique = places.filter(function (p) {
        const key = p.name + "|" + p.type;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      // Only places that are open (or have no listed hours) and fit the
      // weather, time and air quality can be recommended.
      const airTooPoor = aqi != null && aqi > 200;
      const candidates = airTooPoor ? [] : unique.filter(function (p) {
        if (p.open === false) return false;
        if (p.outdoor && (night || !outdoorOk)) return false;
        return true;
      });

      candidates.forEach(function (p) {
        let score = 0;
        const why = [];
        if (p.open === true) score += 3;
        if (p.dist <= 0.5) { score += 2; why.push("reasonNear"); }
        else if (p.dist <= 1) { score += 1; why.push("reasonNear"); }
        if (!p.outdoor && (night || rainy || (aqi != null && aqi > 100))) { score += 2; why.push("reasonIndoor"); }
        if (p.outdoor && outdoorOk && !night) { score += 2; why.push("reasonOutdoor"); }
        p.score = score;
        p.why = why;
      });

      candidates.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return a.dist - b.dist;
      });

      // Show either 3 to 10 recommendations, or none.
      const tooFew = candidates.length < 3;
      const selected = tooFew ? [] : candidates.slice(0, 10);
      selected.forEach(function (p) {
        p.travel = travelTimes(p.dist, condition);
      });

      state.places = selected;
      state.placesStatus = "ready";
      state.placesCtx = {
        outdoorOk: outdoorOk,
        rainy: rainy,
        night: night,
        aqi: aqi,
        condition: condition,
        reason: airTooPoor ? "air" : (tooFew ? "few" : "")
      };
      renderPlaces(state.places, state.placesCtx);

      // Replace the distance estimates with real road times when routing works.
      const placesRef = selected;
      routingTimes(center, selected).then(function (routes) {
        if (!routes || state.places !== placesRef) return;
        applyRoutedTimes(placesRef, routes, condition);
        if (state.places === placesRef) renderPlaces(placesRef, state.placesCtx);
      });
      // Real bus trips come from timetable data when that place has any.
      transitTimes(center, selected, function (i, secs) {
        if (state.places !== placesRef || !isNum(secs)) return;
        applyTransitTimes([placesRef[i]], [secs], condition);
        renderPlaces(placesRef, state.placesCtx);
      });
    } catch (error) {
      state.placesStatus = "error";
      if (el.placesStatus) el.placesStatus.textContent = t("placesTryLater");
      if (el.placesSummary) el.placesSummary.textContent = "";
    }
  }

  function renderPlaces(places, ctx) {
    if (!el.placesList) return;
    ctx = ctx || {};
    if (ctx.reason) {
      if (el.placesStatus) el.placesStatus.textContent = ctx.reason === "air" ? t("placesNoAir") : t("placesNoFew");
      if (el.placesSummary) el.placesSummary.textContent = "";
      el.placesList.innerHTML = "";
      return;
    }
    if (!places || !places.length) {
      if (el.placesStatus) el.placesStatus.textContent = t("noPlaces");
      if (el.placesSummary) el.placesSummary.textContent = "";
      el.placesList.innerHTML = "";
      return;
    }
    if (el.placesStatus) el.placesStatus.textContent = t("placesCount", { n: places.length });
    const outdoorText = ctx.outdoorOk ? t("placesOutdoorGood") : t("placesIndoorBetter");
    const word = ctx.aqi != null ? (ctx.aqi <= 50 ? t("aqiGoodWord") : ctx.aqi <= 100 ? t("aqiModerateWord") : t("aqiPoorWord")) : "";
    const aqiText = ctx.aqi != null ? t("placesAqi", { word: word }) : "";
    const condition = ctx.condition || "normal";
    const travelWeather = condition === "rain" ? t("travelRainNote") : (condition === "snow" ? t("travelSnowNote") : "");
    if (el.placesSummary) {
      el.placesSummary.textContent = outdoorText + aqiText + (ctx.night ? t("placesNight") : "") + " " + t("travelNote") + travelWeather + " " + t("travelEstimateNote");
    }

    el.placesList.innerHTML = places.map(function (p) {
      const openKnown = p.open === true || p.open === false;
      const openText = p.open === true ? t("openNow") : (p.open === false ? t("closedNow") : "");
      const openClass = p.open === true ? "is-open" : "is-closed";
      const hours = p.hours ? escapeHTML(p.hours) : "";
      const unknownHours = !openKnown && !hours && !p.outdoor ? t("hoursUnknown") : "";
      const side = (openKnown || hours || unknownHours)
        ? '<div class="place-item__side">' +
            (openKnown ? '<span class="place-item__open ' + openClass + '">' + openText + '</span>' : '') +
            (hours ? '<span class="place-item__hours"><bdi dir="auto">' + hours + '</bdi></span>' : '') +
            (unknownHours ? '<span class="place-item__hours">' + escapeHTML(unknownHours) + '</span>' : '') +
          '</div>'
        : '';
      const travel = p.travel || travelTimes(p.dist, condition);
      const placeName = (p.names && (p.names[currentLanguage] || p.names.name || p.names.en)) || p.name;
      const chips = travelChipsHtml(travel, p.travelRouted);
      const why = (p.why || []).slice(0, 2).map(function (key) { return t(key); }).join(" · ");
      return '<li class="place-item">' +
        '<div class="place-item__main">' +
          '<strong dir="auto">' + escapeHTML(placeName) + '</strong>' +
          '<span dir="auto">' + escapeHTML(t(p.type)) + ' · ' + nowrap(p.dist.toFixed(1) + ' km') + '</span>' +
          (why ? '<p class="place-item__why">' + escapeHTML(why) + '</p>' : '') +
          '<div class="place-item__travel">' + chips + '</div>' +
        '</div>' +
        side + '</li>';
    }).join("");
  }

  function renderClothing(weather) {
    if (!el.clothing) return;
    if (!weather || !weather.current) { setText(el.clothing, ""); return; }
    const cur = weather.current;
    const feels = isNum(cur.apparent_temperature) ? cur.apparent_temperature : cur.temperature_2m;
    if (!isNum(feels)) { setText(el.clothing, ""); return; }
    let text = t("clothingPrefix");
    if (feels <= 0) text += t("clothingFreezing");
    else if (feels <= 8) text += t("clothingCold");
    else if (feels <= 16) text += t("clothingMild");
    else if (feels <= 24) text += t("clothingWarm");
    else text += t("clothingHot");
    const index = hourlyIndex(weather);
    const rainProb = weather.hourly && weather.hourly.precipitation_probability ? weather.hourly.precipitation_probability[index] : 0;
    if (isNum(rainProb) && rainProb >= 50) text += t("clothingUmbrella");
    if (isNum(cur.wind_speed_10m) && cur.wind_speed_10m >= 25) text += t("clothingWindy");
    const uvNow = weather.hourly && weather.hourly.uv_index ? weather.hourly.uv_index[index] : (weather.daily && weather.daily.uv_index_max ? weather.daily.uv_index_max[0] : null);
    if (isNum(uvNow) && uvNow >= 6) text += t("clothingUV");
    if (state.air && isNum(state.air.us_aqi) && state.air.us_aqi > 100) text += t("clothingMask");
    setText(el.clothing, text);
  }

  function renderBestTime(weather, air) {
    if (!el.bestTime) return;
    if (!weather || !weather.hourly) { setText(el.bestTime, ""); return; }
    const idx = hourlyIndex(weather);
    const temps = (weather.hourly.apparent_temperature || weather.hourly.temperature_2m);
    const rains = weather.hourly.precipitation_probability;
    const uvs = weather.hourly.uv_index || [];
    const winds = weather.hourly.wind_speed_10m || [];
    const isDays = weather.hourly.is_day || [];
    const times = weather.hourly.time;
    const aqi = air && isNum(air.us_aqi) ? Math.round(air.us_aqi) : null;
    const aqiHourly = (state.airHourly && Array.isArray(state.airHourly.us_aqi)) ? state.airHourly.us_aqi : null;
    let best = null;
    for (let i = 0; i < 24 && idx + i < times.length; i++) {
      const t = temps[idx + i];
      const r = rains[idx + i];
      const uv = isNum(uvs[idx + i]) ? uvs[idx + i] : 0;
      const w = isNum(winds[idx + i]) ? winds[idx + i] : 0;
      const day = isDays[idx + i];
      const hourAqi = aqiHourly && isNum(aqiHourly[idx + i]) ? Math.round(aqiHourly[idx + i]) : aqi;
      if (!isNum(t)) continue;
      let score = 0;
      if (t >= 14 && t <= 24) score += 3;
      else if (t >= 8 && t <= 28) score += 1;
      else score -= 2;
      if (isNum(r)) score += (100 - r) / 25;
      if (uv >= 8) score -= 2;
      else if (uv >= 6) score -= 1;
      if (w >= 35) score -= 2;
      else if (w >= 25) score -= 1;
      if (day === 0) score -= 1.5;
      if (hourAqi != null && hourAqi > 100) score -= 2;
      else if (hourAqi != null && hourAqi > 50) score -= 0.5;
      if (!best || score > best.score) best = { i: i, score: score, t: t, r: r, time: times[idx + i] };
    }
    if (!best) { setText(el.bestTime, ""); return; }
    const time = best.time ? best.time.slice(11, 16) : "";
    {
      const tempVal = tempText(best.t);
      const rainNum = isNum(best.r) ? Math.round(best.r) : 0;
      let bestHtml = escapeHTML(t("bestTime", { time: time, temp: tempVal, rain: rainNum }));
      bestHtml = bestHtml.replace(escapeHTML(tempVal), nowrap(escapeHTML(tempVal)));
      bestHtml = bestHtml.replace(rainNum + "%", nowrap(rainNum + "%"));
      el.bestTime.innerHTML = bestHtml;
    }
  }

  function moonPhase(date) {
    const ref = Date.UTC(2000, 0, 6, 18, 14, 0);
    const days = (date.getTime() - ref) / 86400000;
    const phase = ((days % 29.53058867) + 29.53058867) % 29.53058867;
    const keys = ["moonNew", "moonWaxingCrescent", "moonFirstQuarter", "moonWaxingGibbous", "moonFull", "moonWaningGibbous", "moonLastQuarter", "moonWaningCrescent"];
    const idx = Math.round(phase / 3.69132358) % 8;
    const illum = 50 - 50 * Math.cos((phase / 29.53058867) * 2 * Math.PI);
    return { name: t(keys[idx]), illumination: Math.round(illum) };
  }

  function renderMoonPhase(weather) {
    if (!el.moonPhase) return;
    let now = new Date();
    if (weather && weather.current && typeof weather.current.time === "string") {
      const datePart = weather.current.time.slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
        const offsetMs = (weather.utc_offset_seconds || 0) * 1000;
        now = new Date(Date.parse(datePart + "T12:00:00Z") - offsetMs);
      }
    }
    const phase = moonPhase(now);
    setText(el.moonPhase, t("moonLine", { phase: phase.name, v: phase.illumination }));
  }

  function renderAstronomy() {
    if (!el.astroEvents) return;
    const data = state.astronomy;
    if (state.astronomyStatus === "loading") {
      el.astroEvents.innerHTML = '<p class="astro__item"><span class="astro__label">' + escapeHTML(t("astronomy")) + '</span><span class="astro__value">' + escapeHTML(t("loading")) + '</span></p>';
      return;
    }
    if (!data) {
      el.astroEvents.innerHTML = "";
      return;
    }
    const items = [];
    if (data.nextFullMoon) items.push({ label: t("nextFullMoon"), value: data.nextFullMoon });
    if (data.nextNewMoon) items.push({ label: t("nextNewMoon"), value: data.nextNewMoon });
    if (data.nextEclipse) items.push({ label: t("nextSolarEclipse"), value: t(data.nextEclipse.eventKey || "eclipseOther") + " · " + data.nextEclipse.date });
    if (data.nextSeason) items.push({ label: t("nextSeason", { event: t(data.nextSeason.phenomKey || "astroEvent") }), value: data.nextSeason.date });
    if (!items.length) { el.astroEvents.innerHTML = ""; return; }
    el.astroEvents.innerHTML = items.map(function (it) {
      return '<div class="astro__item"><span class="astro__label">' + escapeHTML(it.label) + '</span><span class="astro__value">' + escapeHTML(it.value) + '</span></div>';
    }).join("");
  }

  function renderHistory() {
    if (!el.historyLine) return;
    const weather = state.weather;
    const cur = weather && weather.current ? weather.current.temperature_2m : null;
    if (!isNum(cur) || !isNum(state.history)) { el.historyLine.hidden = true; return; }
    const diff = cur - state.history;
    {
      const diffStr = (diff >= 0 ? "+" : "") + diff.toFixed(1);
      const lastStr = String(Math.round(state.history));
      let histHtml = escapeHTML(t("historyLine", { diff: diffStr, last: lastStr }));
      histHtml = histHtml.replace(escapeHTML(diffStr + "°"), nowrap(escapeHTML(diffStr + "°")));
      histHtml = histHtml.replace(escapeHTML(lastStr + "°"), nowrap(escapeHTML(lastStr + "°")));
      el.historyLine.innerHTML = histHtml;
    }
    el.historyLine.hidden = false;
  }

  function renderAlerts(weather, air) {
    if (!el.alerts) return;
    const alerts = [];
    const cur = weather && weather.current;
    const daily = weather && weather.daily;
    if (cur) {
      const feels = isNum(cur.apparent_temperature) ? cur.apparent_temperature : cur.temperature_2m;
      if (isNum(feels) && feels <= -10) alerts.push(t("alertExtremeCold"));
      else if (isNum(feels) && feels <= 0) alerts.push(t("alertFreezing"));
      if (isNum(cur.wind_gusts_10m) && cur.wind_gusts_10m >= 60) alerts.push(t("alertWind"));
      if (isNum(cur.weather_code) && cur.weather_code >= 95) alerts.push(t("alertThunder"));
      if (isNum(cur.visibility) && cur.visibility < 1000) alerts.push(t("alertLowVis"));
      if (isNum(cur.weather_code) && (cur.weather_code === 45 || cur.weather_code === 48)) alerts.push(t("alertFog"));
      if (isSnowCode(cur.weather_code)) alerts.push(t("alertSnow"));
    }
    if (weather && weather.hourly && weather.hourly.precipitation_probability) {
      const idx = hourlyIndex(weather);
      const probs = weather.hourly.precipitation_probability.slice(idx, idx + 24);
      const filteredProbs = probs.filter(isNum);
      const maxProb = filteredProbs.length ? Math.max.apply(null, filteredProbs) : 0;
      if (isNum(maxProb) && maxProb >= 80) alerts.push(t("alertHeavyRain"));
    }
    if (daily) {
      const max = daily.temperature_2m_max && daily.temperature_2m_max[0];
      const min = daily.temperature_2m_min && daily.temperature_2m_min[0];
      const uv = daily.uv_index_max && daily.uv_index_max[0];
      if (isNum(max) && max >= 35) alerts.push(t("alertHeat"));
      if (isNum(min) && min <= -15) alerts.push(t("alertSevereCold"));
      if (isNum(uv) && uv >= 8) alerts.push(t("alertHighUV"));
    }
    if (air && isNum(air.us_aqi) && air.us_aqi > 150) alerts.push(t("alertPoorAir"));
    if (!alerts.length) {
      el.alerts.hidden = true;
      el.alerts.innerHTML = "";
      return;
    }
    el.alerts.hidden = false;
    el.alerts.innerHTML = alerts.map(function (a) { return '<p class="alert">' + escapeHTML(a) + '</p>'; }).join("");
  }

  function renderAqiForecast(hourly) {
    if (!el.aqiForecast) return;
    if (!hourly || !hourly.time) { el.aqiForecast.innerHTML = ""; return; }
    const currentTime = state.weather && state.weather.current ? state.weather.current.time : null;
    let start = 0;
    if (currentTime) {
      for (let i = 0; i < hourly.time.length; i++) {
        if (hourly.time[i] >= currentTime.slice(0, 13)) { start = i; break; }
      }
    } else {
      const now = Date.now();
      for (let i = 0; i < hourly.time.length; i++) {
        if (Date.parse(hourly.time[i] + "Z") >= now - 3600000) { start = i; break; }
      }
    }
    const items = [];
    for (let i = start; i < start + 12 && i < hourly.time.length; i++) {
      const aqi = hourly.us_aqi && hourly.us_aqi[i];
      const aqiRounded = isNum(aqi) ? Math.round(aqi) : null;
      const info = aqiInfo(aqiRounded);
      const dot = info ? '<span class="aqi-forecast__dot" style="background:' + info.color + '"></span>' : '';
      items.push('<span class="aqi-forecast__item">' + dot + '<strong>' + escapeHTML(hourly.time[i].slice(11, 16)) + '</strong> ' + (aqiRounded != null ? aqiRounded : "—") + (info ? " " + escapeHTML(info.label) : "") + '</span>');
    }
    el.aqiForecast.innerHTML = items.length ? '<p class="aqi-forecast__title">' + escapeHTML(t("aqiForecastTitle")) + '</p>' + items.join("") : "";
  }
