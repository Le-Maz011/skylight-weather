/* ==========================================================================
   Skylight — data, search, location & startup
   Plain JavaScript. No frameworks, no build step, no API keys.

   Contents: forecast and air-quality loading, city search, geolocation,
   unit switching, events and boot. Uses the helpers and renderers in core.js,
   so load core.js first (index.html does this with two deferred scripts).
   ========================================================================== */
"use strict";
  const STORAGE_FAVORITES = "skylight.favorites.v1";
  const STORAGE_LAST_WEATHER = "skylight.lastWeather.v1";

  /* Set the saved theme before first paint to avoid a flash. */
  document.documentElement.setAttribute("data-theme", state.prefs.theme === "light" ? "light" : "dark");

  /* ------------------------------------------------------------------------
     Data loading
     ------------------------------------------------------------------------ */
  function normalizePlace(place) {
    return {
      name: place.name || "",
      country: place.country || "",
      country_code: place.country_code || "",
      admin1: place.admin1 || "",
      latitude: place.latitude,
      longitude: place.longitude
    };
  }

  function isValidPlace(place) {
    return place && typeof place.name === "string" && isNum(place.latitude) && isNum(place.longitude);
  }

  async function loadWeather(place) {
    const id = ++state.requestId;
    const target = normalizePlace(place);
    state.failedPlace = target;
    if (!navigator.onLine) {
      const cached = findCachedWeather(target);
      if (cached && cached.weather) {
        applyCachedWeather(cached, target);
        return;
      }
    }
    el.loadError.hidden = true;
    el.dashboard.hidden = false;
    el.dashboard.classList.add("is-loading");
    el.dashboard.setAttribute("aria-busy", "true");
    el.refreshBtn.disabled = true;
    el.refreshBtn.classList.add("is-spinning");

    const params = new URLSearchParams({
      latitude: String(target.latitude),
      longitude: String(target.longitude),
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,precipitation,rain,showers,snowfall",
      hourly: "temperature_2m,apparent_temperature,precipitation_probability,weather_code,visibility,uv_index,is_day,wind_speed_10m", 
      minutely_15: "precipitation_probability,precipitation",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max",
      timezone: "auto",
      forecast_days: "7",
      wind_speed_unit: "kmh"
    });

    try {
      const data = await fetchJSON(FORECAST_URL + "?" + params.toString(), 15000);
      if (id !== state.requestId) return;
      if (!data || !data.current || !data.hourly || !data.daily || !data.hourly.time) {
        throw new Error("Incomplete forecast data");
      }

      data.updatedFetchAt = Date.now();
      state.weather = data;
      state.place = target;
      state.air = null;
      state.airHourly = null;
      state.airStatus = "loading";
      state.exactSpots = null;
      state.exactStatus = "idle";
      state.places = null;
      state.placesStatus = "idle";
      state.astronomy = null;
      state.astronomyStatus = "idle";
      if (el.insights) el.insights.hidden = true;
      if (el.exactBtn) el.exactBtn.setAttribute("aria-expanded", "false");
      if (el.exactStatus) el.exactStatus.textContent = t("exactStatusIdle");
      if (el.exactGrid) el.exactGrid.innerHTML = "";
      if (el.placesStatus) el.placesStatus.textContent = t("placesStatusIdle");
      if (el.placesList) el.placesList.innerHTML = "";
      if (el.placesSummary) el.placesSummary.textContent = "";
      storageSet(STORAGE_PLACE, JSON.stringify(target));
      storageSet(STORAGE_LAST_WEATHER, JSON.stringify({ place: target, weather: data, air: state.air, airHourly: state.airHourly, savedAt: Date.now() }));
      if (el.offlineBanner) el.offlineBanner.hidden = true;
      updateFavoriteCache(target, data, state.air, state.airHourly);
      updateShareUrl(target);

      el.loadError.hidden = true;
      el.dashboard.hidden = false;
      renderWeather(data);
      renderNowcast(data);
      updateDataStatus();
      maybeNotify(data, state.air);
      setRadarPlace(target);
      refreshTimer = window.setTimeout(function () { refreshSilently(); }, REFRESH_MS);
      fetchAirQuality(target, id);
      fetchAstronomy(target, id);
      fetchHistory(target, id);
    } catch (error) {
      if (id !== state.requestId) return;
      let cached = null;
      try { cached = JSON.parse(storageGet(STORAGE_LAST_WEATHER) || "null"); } catch (e) { cached = null; }
      if ((!cached || !cached.weather || (cached.place && !samePlace(cached.place, target))) && !state.weather) {
        const favoriteCached = getFavorites().find(function (item) { return samePlace(item, target) && item.cached && item.cached.weather; });
        if (favoriteCached) cached = { place: favoriteCached, weather: favoriteCached.cached.weather, air: favoriteCached.cached.air, airHourly: favoriteCached.cached.airHourly, savedAt: favoriteCached.cached.savedAt };
      }
      if (cached && cached.weather && (!state.weather)) {
        state.weather = cached.weather;
        state.place = cached.place || target;
        state.air = cached.air || null;
        state.airHourly = cached.airHourly || null;
        state.airStatus = state.air ? "ready" : "error";
        state.astronomyStatus = state.astronomy ? "ready" : "error";
        el.loadError.hidden = true;
        el.dashboard.hidden = false;
        renderWeather(state.weather);
        renderNowcast(state.weather);
        renderMetrics();
        renderAlerts(state.weather, state.air);
        if (el.offlineBanner) {
          el.offlineBanner.hidden = false;
          if (el.offlineWhen) el.offlineWhen.textContent = formatAge(cached.savedAt || Date.now());
        }
        updateOfflineAge();
        showToast(t("toastRefreshFail"));
      } else if (!state.weather) {
        el.dashboard.hidden = true;
        el.loadError.hidden = false;
      } else {
        showToast(t("toastRefreshFail"));
      }
    } finally {
      if (id === state.requestId) {
        el.dashboard.classList.remove("is-loading");
        el.dashboard.setAttribute("aria-busy", "false");
        el.refreshBtn.disabled = false;
        el.refreshBtn.classList.remove("is-spinning");
      }
    }
  }

  function refreshSilently() {
    if (document.hidden || !state.weather) return;
    loadWeather(state.place);
  }

  async function fetchAirQuality(place, weatherId) {
    state.airStatus = "loading";
    renderMetrics();
          const params = new URLSearchParams({
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      current: "us_aqi,pm10,pm2_5,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide,alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen",
      hourly: "us_aqi,pm10,pm2_5,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide,alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen",
      timezone: "auto"
    });
    try {
      const data = await fetchJSON(AIR_URL + "?" + params.toString(), 10000);
      if (weatherId !== state.requestId) return;
      state.air = data && data.current ? data.current : null;
      state.airHourly = data && data.hourly ? data.hourly : null;
      state.airStatus = state.air ? "ready" : "error";
    } catch (error) {
      if (weatherId !== state.requestId) return;
      state.air = null;
      state.airHourly = null;
      state.airStatus = "error";
    }
    renderMetrics();
    renderAlerts(state.weather, state.air);
    renderAqiForecast(state.airHourly);
    updateDataStatus();
    if (state.place && state.weather) {
      storageSet(STORAGE_LAST_WEATHER, JSON.stringify({ place: state.place, weather: state.weather, air: state.air, airHourly: state.airHourly, savedAt: Date.now() }));
      updateFavoriteCache(state.place, state.weather, state.air, state.airHourly);
    }
    maybeNotify(state.weather, state.air);
  }

  /* ------------------------------------------------------------------------
     Astronomy (moon phases, eclipses, seasons) via USNO, no API key
     ------------------------------------------------------------------------ */
  const USNO = "https://aa.usno.navy.mil/api/";

  async function fetchAstronomy(place, weatherId) {
    state.astronomyStatus = "loading";
    if (el.astroEvents) el.astroEvents.innerHTML = "";
    const today = new Date();
    const year = today.getUTCFullYear();
    const ymd = today.toISOString().slice(0, 10);
    const zone = (state.weather && state.weather.timezone) || "UTC";
    const nowDate = new Date(Date.UTC(year, today.getUTCMonth(), today.getUTCDate()));
    const afterNow = function (entry) { return new Date(Date.UTC(entry.year, entry.month - 1, entry.day)) >= nowDate; };
    try {
      const [phasesRes, eclipsesThis, eclipsesNext, seasonsThis, seasonsNext] = await Promise.all([
        fetchJSON(USNO + "moon/phases/date?date=" + ymd + "&nump=10", 12000),
        fetchJSON(USNO + "eclipses/solar/year?year=" + year, 12000),
        fetchJSON(USNO + "eclipses/solar/year?year=" + (year + 1), 12000),
        fetchJSON(USNO + "seasons?year=" + year, 12000),
        fetchJSON(USNO + "seasons?year=" + (year + 1), 12000)
      ]);
      if (weatherId !== state.requestId) return;
      const list = function (res, key) { return res && Array.isArray(res[key]) ? res[key] : []; };
      const phases = list(phasesRes, "phasedata");
      const eclipses = list(eclipsesThis, "eclipses_in_year").concat(list(eclipsesNext, "eclipses_in_year"));
      const seasons = list(seasonsThis, "data").concat(list(seasonsNext, "data"));
      const nextFull = phases.find(function (p) { return p.phase === "Full Moon"; });
      const nextNew = phases.find(function (p) { return p.phase === "New Moon"; });
      const nextEclipse = eclipses.find(afterNow);
      const nextSeason = seasons.find(afterNow);

      state.astronomy = {
        raw: {
          zone: zone,
          nextFullMoon: nextFull || null,
          nextNewMoon: nextNew || null,
          nextEclipse: nextEclipse || null,
          nextSeason: nextSeason || null,
          eventKey: nextEclipse ? eclipseKey(nextEclipse.event) : "",
          phenomKey: nextSeason ? seasonKey(nextSeason.phenom) : ""
        }
      };
      state.astronomyStatus = "ready";
      refreshAstronomyText();
    } catch (error) {
      if (weatherId !== state.requestId) return;
      state.astronomy = null;
      state.astronomyStatus = "error";
    }
    if (weatherId === state.requestId) renderAstronomy();
  }

  function monthName(m) {
    if (m < 1 || m > 12) return "";
    try {
      return new Intl.DateTimeFormat(currentLocale(), { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2027, m - 1, 1)));
    } catch (error) {
      return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1];
    }
  }

  function astronomyDate(entry, zone) {
    if (!entry) return null;
    const iso = entry.year + "-" + String(entry.month).padStart(2, "0") + "-" + String(entry.day).padStart(2, "0") + "T" + (entry.time || "00:00") + ":00Z";
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return null;
    try {
      return new Intl.DateTimeFormat(currentLocale(), { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
    } catch (error) {
      return d.toISOString().slice(0, 16).replace("T", " ");
    }
  }

  /* Astronomy dates are stored raw, so a language switch reformats them. */
  function refreshAstronomyText() {
    const data = state.astronomy;
    if (!data || !data.raw) return;
    const raw = data.raw;
    data.nextFullMoon = astronomyDate(raw.nextFullMoon, raw.zone);
    data.nextNewMoon = astronomyDate(raw.nextNewMoon, raw.zone);
    data.nextEclipse = raw.nextEclipse ? {
      date: (function () {
        const entry = raw.nextEclipse;
        const d = new Date(Date.UTC(entry.year, entry.month - 1, entry.day));
        if (!Number.isFinite(d.getTime())) return entry.day + " " + monthName(entry.month) + " " + entry.year;
        try {
          return new Intl.DateTimeFormat(currentLocale(), { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(d);
        } catch (error) {
          return entry.day + " " + monthName(entry.month) + " " + entry.year;
        }
      })(),
      event: raw.nextEclipse.event,
      eventKey: raw.eventKey
    } : null;
    data.nextSeason = raw.nextSeason ? { date: astronomyDate(raw.nextSeason, raw.zone), phenom: raw.nextSeason.phenom, phenomKey: raw.phenomKey } : null;
  }

  function eclipseKey(event) {
    const name = String(event || "").toLowerCase();
    if (name.indexOf("partial") !== -1) return "eclipsePartial";
    if (name.indexOf("annular") !== -1) return "eclipseAnnular";
    if (name.indexOf("hybrid") !== -1) return "eclipseHybrid";
    if (name.indexOf("total") !== -1) return "eclipseTotal";
    return "";
  }

  function seasonKey(phenom) {
    const name = String(phenom || "").toLowerCase();
    if (name.indexOf("vernal") !== -1) return "seasonVernal";
    if (name.indexOf("summer") !== -1) return "seasonSummer";
    if (name.indexOf("autumnal") !== -1) return "seasonAutumnal";
    if (name.indexOf("winter") !== -1) return "seasonWinter";
    if (name.indexOf("perihelion") !== -1) return "seasonPerihelion";
    if (name.indexOf("aphelion") !== -1) return "seasonAphelion";
    return "";
  }

  /* ------------------------------------------------------------------------
     Historical comparison (vs last year)
     ------------------------------------------------------------------------ */
  async function fetchHistory(place, weatherId) {
    const target = normalizePlace(place);
    const today = (state.weather && state.weather.current && state.weather.current.time) ? state.weather.current.time.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const lastYear = (parseInt(today.slice(0, 4), 10) - 1) + today.slice(4);
    const params = new URLSearchParams({
      latitude: String(target.latitude),
      longitude: String(target.longitude),
      start_date: lastYear,
      end_date: lastYear,
      daily: "temperature_2m_mean",
      timezone: "auto"
    });
    try {
      const data = await fetchJSON("https://archive-api.open-meteo.com/v1/archive?" + params.toString(), 12000);
      if (weatherId !== state.requestId) return;
      const val = data && data.daily && Array.isArray(data.daily.temperature_2m_mean) ? data.daily.temperature_2m_mean[0] : null;
      state.history = isNum(val) ? val : null;
    } catch (e) {
      if (weatherId !== state.requestId) return;
      state.history = null;
    }
    if (weatherId === state.requestId) renderHistory();
  }

  /* ------------------------------------------------------------------------
     Search
     ------------------------------------------------------------------------ */
  function metaLine(place) {
    const parts = [];
    if (place.admin1 && place.admin1.toLowerCase() !== String(place.name).toLowerCase()) parts.push(place.admin1);
    if (place.country) parts.push(place.country);
    return parts.join(", ") || t("nearby");
  }

  function openSuggestions() {
    el.suggestions.hidden = false;
    el.searchInput.setAttribute("aria-expanded", "true");
  }

  function closeSuggestions() {
    el.suggestions.hidden = true;
    el.searchInput.setAttribute("aria-expanded", "false");
    el.searchInput.removeAttribute("aria-activedescendant");
    state.activeIndex = -1;
    state.dropdownMode = "closed";
  }

  function setSearching(flag) {
    el.searchSpinner.hidden = !flag;
  }

  function renderSuggestions(mode) {
    state.dropdownMode = mode;
    state.activeIndex = -1;
    el.searchInput.removeAttribute("aria-activedescendant");

    if (mode === "popular" || mode === "results") {
      const places = mode === "popular" ? POPULAR_PLACES : state.searchResults;
      state.dropdownPlaces = places;
      let html = '<p class="suggestions__label">' + escapeHTML(mode === "popular" ? t("popularPlaces") : t("placesListLabel")) + "</p>";
      places.forEach(function (place, i) {
        html += '<button class="suggestion" type="button" role="option" id="suggestion-' + i + '" data-index="' + i + '" aria-selected="false">' +
          '<span class="suggestion__flag" aria-hidden="true">' + flagEmoji(place.country_code) + "</span>" +
          '<span class="suggestion__text"><span class="suggestion__name" dir="auto">' + escapeHTML(place.name) + '</span><span class="suggestion__meta" dir="auto">' + escapeHTML(metaLine(place)) + "</span></span>" +
          '<svg class="suggestion__arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>' +
          "</button>";
      });
      el.suggestions.innerHTML = html;
    } else {
      state.dropdownPlaces = [];
      const messages = {
        loading: t("searchSearching"),
        hint: t("searchHint"),
        empty: t("searchEmpty"),
        error: t("searchError")
      };
      el.suggestions.innerHTML = '<p class="suggestions__empty">' + messages[mode] + "</p>";
    }

    openSuggestions();
    updateActiveOption();
  }

  function updateActiveOption() {
    const items = el.suggestions.querySelectorAll(".suggestion");
    items.forEach(function (item, i) {
      const active = i === state.activeIndex;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-selected", active ? "true" : "false");
      if (active) {
        el.searchInput.setAttribute("aria-activedescendant", item.id);
        if (item.scrollIntoView) item.scrollIntoView({ block: "nearest" });
      }
    });
    if (state.activeIndex < 0) el.searchInput.removeAttribute("aria-activedescendant");
  }

  function pickPlace(place) {
    if (!isValidPlace(place)) return;
    window.clearTimeout(searchTimer);
    state.searchId += 1;
    setSearching(false);
    closeSuggestions();
    el.searchInput.value = "";
    el.searchInput.blur();
    loadWeather(place);
  }

  function toPlace(result) {
    return {
      name: result.name,
      country: result.country || "",
      country_code: result.country_code || "",
      admin1: result.admin1 || "",
      latitude: result.latitude,
      longitude: result.longitude
    };
  }

  const PHOTON_URL = "https://photon.komoot.io/api/";

  function hasPersianScript(text) {
    return /[\u0600-\u06FF]/.test(String(text || ""));
  }

  function dedupePlaces(places) {
    const seen = new Set();
    return places.filter(function (p) {
      const key = (p.name || "") + "|" + (p.country_code || "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /* Photon (OpenStreetMap data) finds Persian-script city names that the
     Open-Meteo geocoder misses, and ranks Iranian towns first in Farsi. */
  async function photonSearch(query) {
    const params = new URLSearchParams({ q: query, limit: "8" });
    const data = await fetchJSON(PHOTON_URL + "?" + params.toString(), 8000);
    const features = data && Array.isArray(data.features) ? data.features : [];
    return features.map(function (feature) {
      const p = feature && feature.properties ? feature.properties : {};
      const c = feature && feature.geometry && Array.isArray(feature.geometry.coordinates) ? feature.geometry.coordinates : null;
      if (!c) return null;
      if (p.osm_key && p.osm_key !== "place") return null;
      if (p.type === "other" || p.type === "water") return null;
      return {
        name: p.name || p.city || "",
        country: p.country || "",
        country_code: p.countrycode || "",
        admin1: p.state || p.county || "",
        latitude: c[1],
        longitude: c[0],
        photon: true
      };
    }).filter(isValidPlace);
  }

  async function geocode(query) {
    const params = new URLSearchParams({
      name: query,
      count: "6",
      language: currentLanguage,
      format: "json"
    });
    const persian = hasPersianScript(query);
    const wantPhoton = currentLanguage === "fa" || persian;
    const [data, photonList] = await Promise.all([
      fetchJSON(GEOCODE_URL + "?" + params.toString(), 9000).catch(function () { return null; }),
      wantPhoton ? photonSearch(query).catch(function () { return []; }) : Promise.resolve([])
    ]);
    let places = (data && Array.isArray(data.results) ? data.results : []).map(toPlace).filter(isValidPlace);
    if (wantPhoton && photonList.length) {
      const extra = persian ? photonList : photonList.filter(function (p) { return p.country_code === "IR"; });
      if (extra.length) places = dedupePlaces(extra.concat(places));
    }
    places = dedupePlaces(await refinePlaceNames(places.slice(0, 8)));
    return places.slice(0, 6).map(function (p) {
      return { name: p.name, country: p.country, country_code: p.country_code, admin1: p.admin1 || "", latitude: p.latitude, longitude: p.longitude };
    });
  }

  /* ------------------------------------------------------------------------
     Place names: keep city and country names in the chosen language
     ------------------------------------------------------------------------ */
  function cleanLocalName(data, fallback) {
    let name = data && (data.city || data.locality || data.principalSubdivision)
      ? (data.city || data.locality || data.principalSubdivision)
      : "";
    if (!name) return fallback || "";
    if (name.indexOf("\u060C") !== -1) {
      const head = name.split("\u060C")[0].trim();
      if (head) name = head;
    }
    return String(name).trim();
  }

  function shortCountry(name) {
    return String(name || "").replace("United Kingdom of Great Britain and Northern Ireland", "United Kingdom");
  }

  function applyLocalizedPlace(place, data) {
    if (!place || !data) return;
    const name = cleanLocalName(data, "");
    if (name) place.name = name;
    if (data.countryName) place.country = shortCountry(data.countryName);
    if (data.principalSubdivision && data.principalSubdivision !== name) place.admin1 = data.principalSubdivision;
  }

  async function reversePlace(lat, lon, lang) {
    const q = new URLSearchParams({ latitude: String(lat), longitude: String(lon), localityLanguage: lang });
    return fetchJSON(REVERSE_URL + "?" + q.toString(), 7000);
  }

  /* Open-Meteo has some weak Farsi spellings for Iranian towns. BigDataCloud
     returns the proper Persian name for the same coordinates. */
  async function refinePlaceNames(places) {
    if (!places.length) return places;
    const lang = currentLanguage;
    const targets = places.filter(function (place) {
      return place.photon || (lang === "fa" && place.country_code === "IR");
    }).slice(0, 6);
    await Promise.all(targets.map(async function (place) {
      try {
        const data = await reversePlace(place.latitude, place.longitude, lang);
        if (lang !== currentLanguage) return;
        const name = cleanLocalName(data, "");
        if (name) place.name = name;
        if (data.countryName) place.country = shortCountry(data.countryName);
        if (data.principalSubdivision) place.admin1 = data.principalSubdivision;
      } catch (error) { /* keep the original name */ }
    }));
    return places;
  }

  async function localizeCurrentPlace() {
    const place = state.place;
    if (!place || !isNum(place.latitude) || !isNum(place.longitude)) return;
    const id = state.requestId;
    const lang = currentLanguage;
    try {
      const data = await reversePlace(place.latitude, place.longitude, lang);
      if (id !== state.requestId || lang !== currentLanguage) return;
      applyLocalizedPlace(place, data);
      storageSet(STORAGE_PLACE, JSON.stringify(place));
      renderPlace(place);
      updateShareUrl(place);
      syncRadarLabel();
    } catch (error) { /* keep the current name */ }
    relocalizeExactSpots(lang, id);
    localizeFavorites(lang);
  }

  async function relocalizeExactSpots(lang, id) {
    const spots = state.exactSpots;
    if (!spots || !spots.length) return;
    await Promise.all(spots.map(async function (spot) {
      try {
        const data = await reversePlace(spot.lat, spot.lon, lang);
        if (id !== state.requestId || lang !== currentLanguage || state.exactSpots !== spots) return;
        const district = cleanLocalName(data, "");
        const fallback = spot.labelKey ? t(spot.labelKey) : (spot.label || "");
        spot.name = district && district !== state.place.name ? district : fallback;
      } catch (error) { /* keep the current name */ }
    }));
    if (id === state.requestId && lang === currentLanguage && state.exactSpots === spots) renderExactSpots(spots);
  }

  async function localizeFavorites(lang) {
    const list = getFavorites();
    if (!list.length) return;
    let changed = false;
    await Promise.all(list.map(async function (fav) {
      if (!isValidPlace(fav)) return;
      const before = JSON.stringify([fav.name, fav.country, fav.admin1]);
      try {
        const data = await reversePlace(fav.latitude, fav.longitude, lang);
        if (lang !== currentLanguage) return;
        applyLocalizedPlace(fav, data);
        if (JSON.stringify([fav.name, fav.country, fav.admin1]) !== before) changed = true;
      } catch (error) { /* keep the saved name */ }
    }));
    if (changed && lang === currentLanguage) {
      saveFavorites(list);
      renderFavorites();
    }
  }

  async function searchPlaces(query) {
    const id = ++state.searchId;
    setSearching(true);
    state.searchResults = [];
    renderSuggestions("loading");

    try {
      const results = await geocode(query);
      if (id !== state.searchId) return;
      state.searchResults = results;
      renderSuggestions(results.length ? "results" : "empty");
    } catch (error) {
      if (id !== state.searchId) return;
      state.searchResults = [];
      renderSuggestions("error");
    } finally {
      if (id === state.searchId) setSearching(false);
    }
  }

  function handleInput() {
    window.clearTimeout(searchTimer);
    const query = el.searchInput.value.trim();
    state.activeIndex = -1;

    if (query.length === 0) {
      state.searchId += 1;
      setSearching(false);
      state.searchResults = [];
      renderSuggestions("popular");
      return;
    }
    if (query.length < 2) {
      state.searchId += 1;
      setSearching(false);
      state.searchResults = [];
      renderSuggestions("hint");
      return;
    }

    setSearching(true);
    state.dropdownPlaces = [];
    renderSuggestions("loading");
    searchTimer = window.setTimeout(function () { searchPlaces(query); }, 280);
  }

  function handleFocus() {
    if (state.dropdownMode !== "closed") return;
    const query = el.searchInput.value.trim();
    if (query.length === 0) renderSuggestions("popular");
    else if (state.searchResults.length) renderSuggestions("results");
    else if (query.length >= 2) handleInput();
    else renderSuggestions("hint");
  }

  function handleKeydown(event) {
    if (event.key === "Escape") {
      if (state.dropdownMode !== "closed") {
        event.preventDefault();
        closeSuggestions();
      }
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (state.dropdownMode === "closed") {
      handleFocus();
      return;
    }
    const items = el.suggestions.querySelectorAll(".suggestion");
    if (!items.length) return;
    event.preventDefault();
    if (event.key === "ArrowDown") state.activeIndex = (state.activeIndex + 1) % items.length;
    else state.activeIndex = (state.activeIndex - 1 + items.length) % items.length;
    updateActiveOption();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const places = state.dropdownPlaces;
    if ((state.dropdownMode === "results" || state.dropdownMode === "popular") && places.length) {
      const choice = state.activeIndex >= 0 ? places[state.activeIndex] : places[0];
      pickPlace(choice);
      return;
    }

    const query = el.searchInput.value.trim();
    if (query.length === 0) {
      renderSuggestions("popular");
      return;
    }
    if (query.length < 2) {
      renderSuggestions("hint");
      return;
    }

    const id = ++state.searchId;
    window.clearTimeout(searchTimer);
    setSearching(true);
    renderSuggestions("loading");
    try {
      const results = await geocode(query);
      if (id !== state.searchId) return;
      state.searchResults = results;
      if (results.length) pickPlace(results[0]);
      else renderSuggestions("empty");
    } catch (error) {
      if (id !== state.searchId) return;
      renderSuggestions("error");
    } finally {
      if (id === state.searchId) setSearching(false);
    }
  }

  /* ------------------------------------------------------------------------
     Geolocation
     ------------------------------------------------------------------------ */
  function resetLocateButton() {
    el.locateBtn.disabled = false;
    el.locateBtn.classList.remove("is-locating");
  }

  function locateUser(options) {
    const opts = options || {};
    if (!("geolocation" in navigator)) {
      if (opts.fallbackToDefault) loadWeather(DEFAULT_PLACE);
      else showToast(t("toastLocUnavailable"));
      return;
    }
    if (el.locateBtn.disabled) return;
    el.locateBtn.disabled = true;
    el.locateBtn.classList.add("is-locating");

    navigator.geolocation.getCurrentPosition(async function (position) {
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;
      let place = {
        name: "",
        country: "",
        country_code: "",
        admin1: "",
        latitude: latitude,
        longitude: longitude
      };

      try {
        const data = await reversePlace(latitude, longitude, currentLanguage);
        const name = cleanLocalName(data, "");
        const admin1 = data.principalSubdivision && data.principalSubdivision !== name ? data.principalSubdivision : "";
        place = {
          name: name,
          country: shortCountry(data.countryName || ""),
          country_code: data.countryCode || "",
          admin1: admin1,
          latitude: latitude,
          longitude: longitude
        };
      } catch (error) {
        /* Keep the coordinate-only place if reverse geocoding fails. */
      }

      resetLocateButton();
      loadWeather(place);
    }, function (error) {
      resetLocateButton();
      if (opts.fallbackToDefault && !state.weather) {
        loadWeather(DEFAULT_PLACE);
        return;
      }
      let message = t("toastLocFail");
      if (error && error.code === 1) message = t("toastLocBlocked");
      else if (error && error.code === 3) message = t("toastLocTimeout");
      showToast(message);
    }, {
      enableHighAccuracy: false,
      timeout: 10000,
      maximumAge: 5 * 60 * 1000
    });
  }

  /* ------------------------------------------------------------------------
     Units & preferences
     ------------------------------------------------------------------------ */
  function updateToggle(toggle, attr, value) {
    if (!toggle) return;
    toggle.querySelectorAll("button").forEach(function (button) {
      const active = button.getAttribute(attr) === String(value);
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function savePrefs() {
    storageSet("skylight-prefs", JSON.stringify(state.prefs));
  }

  function applyUnit(unit) {
    state.unit = unit === "f" ? "f" : "c";
    storageSet(STORAGE_UNIT, state.unit);
    updateToggle(el.unitToggle, "data-unit", state.unit);
  }

  function setUnit(unit) {
    if (unit === state.unit) return;
    applyUnit(unit);
    if (state.weather) renderWeather(state.weather);
  }

  function applyTheme(theme) {
    state.prefs.theme = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.prefs.theme);
    if (el.themeBtn) el.themeBtn.textContent = state.prefs.theme === "light" ? "\u25D1" : "\u25D0";
  }

  function setWindUnit(unit) {
    state.prefs.windUnit = unit === "mph" ? "mph" : "kmh";
    savePrefs();
    updateToggle(el.windUnitToggle, "data-wind", state.prefs.windUnit);
    if (state.weather) renderWeather(state.weather);
  }

  function setVisUnit(unit) {
    state.prefs.visUnit = unit === "mi" ? "mi" : "km";
    savePrefs();
    updateToggle(el.visUnitToggle, "data-vis", state.prefs.visUnit);
    if (state.weather) renderWeather(state.weather);
  }

  function setHourlyHours(hours) {
    state.hourlyHours = hours === 48 ? 48 : 24;
    updateToggle(el.hourlyRangeToggle, "data-hours", state.hourlyHours);
    setText($("hourlyTitle"), t("nextHours", { n: state.hourlyHours }));
    if (state.weather) renderHourly(state.weather);
  }

  function rerenderAll() {
    if (el.langSelect) el.langSelect.value = state.prefs.lang;
    if (state.astronomyStatus === "ready") refreshAstronomyText();
    setText($("hourlyTitle"), t("nextHours", { n: state.hourlyHours }));
    updateClock();
    renderFavorites();
    if (state.weather) {
      renderWeather(state.weather);
      renderMetrics();
      renderAlerts(state.weather, state.air);
      renderAqiForecast(state.airHourly);
    } else {
      renderMoonPhase(null);
    }
    if (state.exactSpots) renderExactSpots(state.exactSpots);
    else if (el.exactStatus) el.exactStatus.textContent = t("exactStatusIdle");
    if (state.places && state.placesCtx) renderPlaces(state.places, state.placesCtx);
    else if (el.placesStatus) el.placesStatus.textContent = t("placesStatusIdle");
    if (el.astroEvents && state.astronomyStatus !== "ready") renderAstronomy();
    if (state.dropdownMode !== "closed") renderSuggestions(state.dropdownMode);
    syncRadarLabel();
  }

  function applyLang(code) {
    const chosen = setLanguage(code);
    state.prefs.lang = chosen;
    savePrefs();
    translatePage();
    rerenderAll();
    localizeCurrentPlace();
  }

  function bindControls() {
    applyTheme(state.prefs.theme);
    setLanguage(state.prefs.lang);
    translatePage();
    if (el.langSelect) {
      el.langSelect.innerHTML = LANGUAGES.map(function (lang) {
        return '<option value="' + lang.code + '">' + lang.name + "</option>";
      }).join("");
      el.langSelect.value = state.prefs.lang;
      el.langSelect.addEventListener("change", function () { applyLang(el.langSelect.value); });
    }

    if (el.unitToggle) {
      el.unitToggle.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-unit]");
        if (button) setUnit(button.dataset.unit);
      });
    }
    if (el.themeBtn) {
      el.themeBtn.addEventListener("click", function () {
        applyTheme(state.prefs.theme === "light" ? "dark" : "light");
        savePrefs();
      });
    }
    if (el.windUnitToggle) {
      el.windUnitToggle.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-wind]");
        if (button) setWindUnit(button.dataset.wind);
      });
      setWindUnit(state.prefs.windUnit);
    }
    if (el.visUnitToggle) {
      el.visUnitToggle.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-vis]");
        if (button) setVisUnit(button.dataset.vis);
      });
      setVisUnit(state.prefs.visUnit);
    }
    if (el.hourlyRangeToggle) {
      el.hourlyRangeToggle.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-hours]");
        if (button) setHourlyHours(Number(button.dataset.hours));
      });
      updateToggle(el.hourlyRangeToggle, "data-hours", state.hourlyHours);
    }
    if (el.shareBtn) el.shareBtn.addEventListener("click", shareWeatherImage);
  }

  /* ------------------------------------------------------------------------
     Share as image: renders a 1200x630 weather card, then shares or saves it
     ------------------------------------------------------------------------ */
  const CARD_FONT_FALLBACK = "system-ui, -apple-system, 'Segoe UI', sans-serif";
  const CARD_SERIF_FALLBACK = "Georgia, 'Times New Roman', serif";

  function cardFonts() {
    let sans = "";
    let serif = "";
    try {
      const style = getComputedStyle(document.documentElement);
      sans = style.getPropertyValue("--font-sans").trim();
      serif = style.getPropertyValue("--font-display").trim();
    } catch (error) { /* Use the fallback stacks. */ }
    return { sans: sans || CARD_FONT_FALLBACK, serif: serif || CARD_SERIF_FALLBACK };
  }

  function fitText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let out = text;
    while (out.length > 1 && ctx.measureText(out + "\u2026").width > maxWidth) out = out.slice(0, -1);
    return out + "\u2026";
  }

  /* Shrink the font size until the text fits, then cut only as a last resort. */
  function fitLabel(ctx, text, maxWidth, maxSize, weight, family) {
    let size = maxSize;
    ctx.font = weight + " " + size + "px " + family;
    while (size > 13 && ctx.measureText(text).width > maxWidth) {
      size -= 1;
      ctx.font = weight + " " + size + "px " + family;
    }
    return { text: fitText(ctx, text, maxWidth), font: weight + " " + size + "px " + family };
  }

  function loadSvgImage(svg) {
    return new Promise(function (resolve, reject) {
      const img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
  }

  async function shareWeatherImage() {
    const w = state.weather;
    if (!w || !w.current) { showToast(t("toastWait")); return; }
    const light = state.prefs.theme === "light";
    const cur = w.current;
    const daily = w.daily || {};
    const info = weatherInfo(cur.weather_code, cur.is_day !== 0);
    const place = state.place || { name: "Weather", country: "" };
    const W = 1200, H = 630;
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");
    const c = light
      ? { bg1: "#fbf6ef", bg2: "#eadfd1", fg: "#22303f", muted: "rgba(34,48,63,.62)", accent: "#b35f14", cool: "#1c6c8c", glow: "rgba(255,190,110,.32)" }
      : { bg1: "#1b2c48", bg2: "#0a1422", fg: "#f4e5da", muted: "rgba(244,229,218,.62)", accent: "#ffcf7a", cool: "#9fe3ff", glow: "rgba(255,207,122,.20)" };

    const text = function (value, x, y, font, color) {
      ctx.font = font;
      ctx.fillStyle = color;
      ctx.fillText(value, x, y);
    };

    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch (error) { /* Keep going with the fallback fonts. */ }
    }
    const F = cardFonts();
    const CARD_FONT = F.sans;
    const CARD_SERIF = F.serif;

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, c.bg1);
    grad.addColorStop(1, c.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(W - 200, 120, 20, W - 200, 120, 420);
    glow.addColorStop(0, c.glow);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    text(fitText(ctx, t("cardBrand"), 660), 72, 84, "600 22px " + CARD_FONT, c.accent);
    ctx.font = "700 62px " + CARD_SERIF;
    text(fitText(ctx, place.name || "Weather", 660), 72, 168, "700 62px " + CARD_SERIF, c.fg);
    const meta = [place.country, formatLocalClock(w).date].filter(Boolean).join("  \u00B7  ");
    ctx.font = "400 24px " + CARD_FONT;
    text(fitText(ctx, meta, 660), 72, 208, "400 24px " + CARD_FONT, c.muted);

    ctx.font = "700 190px " + CARD_SERIF;
    ctx.fillStyle = c.fg;
    const tText = tempText(cur.temperature_2m).replace("\u00B0", "");
    ctx.fillText(tText, 68, 400);
    text(state.unit === "f" ? "\u00B0F" : "\u00B0C", 68 + ctx.measureText(tText).width + 14, 338, "600 46px " + CARD_FONT, c.accent);

    ctx.font = "600 34px " + CARD_FONT;
    text(fitText(ctx, info.label, 640), 72, 452, "600 34px " + CARD_FONT, c.accent);
    const hi = daily.temperature_2m_max ? tempText(daily.temperature_2m_max[0]) : "\u2014";
    const lo = daily.temperature_2m_min ? tempText(daily.temperature_2m_min[0]) : "\u2014";
    ctx.font = "400 24px " + CARD_FONT;
    text(fitText(ctx, t("cardLine", { feels: tempText(cur.apparent_temperature), high: hi, low: lo }), 660), 72, 494, "400 24px " + CARD_FONT, c.cool);

    try {
      const icon = await loadSvgImage(weatherIcon(cur.weather_code, cur.is_day !== 0, 260));
      ctx.drawImage(icon, 850, 120, 260, 260);
    } catch (e) { /* The card still works without the icon. */ }

    const stats = [
      [t("cardHumidity"), isNum(cur.relative_humidity_2m) ? Math.round(cur.relative_humidity_2m) + "%" : "\u2014"],
      [t("cardWind"), windSpeedText(cur.wind_speed_10m)],
      [t("cardUv"), daily.uv_index_max && isNum(daily.uv_index_max[0]) ? String(Math.round(daily.uv_index_max[0])) : "\u2014"],
      [t("cardAir"), state.air && isNum(state.air.us_aqi) ? Math.round(state.air.us_aqi) + " AQI" : "\u2014"]
    ];
    stats.forEach(function (item, i) {
      const x = 760 + (i % 2) * 190;
      const y = 430 + Math.floor(i / 2) * 62;
      const label = fitLabel(ctx, item[0].toUpperCase(), 174, 18, "400", CARD_FONT);
      text(label.text, x, y, label.font, c.muted);
      const value = fitLabel(ctx, item[1], 174, 26, "600", CARD_FONT);
      text(value.text, x, y + 30, value.font, c.fg);
    });

    ctx.font = "400 18px " + CARD_FONT;
    text(fitText(ctx, t("cardDataBy"), 400), 72, 580, "400 18px " + CARD_FONT, c.muted);
    ctx.textAlign = "right";
    text("skylight-weather", W - 72, 580, "400 18px " + CARD_FONT, c.muted);
    ctx.textAlign = "left";

    const blob = await new Promise(function (resolve) { canvas.toBlob(resolve, "image/png"); });
    if (!blob) { showToast(t("toastImageFail")); return; }
    const safe = (place.name || "weather").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
    const fileName = "skylight-" + (safe || "weather") + ".png";
    const file = new File([blob], fileName, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: t("cardShareTitle"), text: (place.name || t("cardShareTitle")) + " \u00B7 " + tempText(cur.temperature_2m) + " \u00B7 " + info.label });
        showToast(t("toastShared"));
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    downloadBlob(blob, fileName);
  }

  function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast(t("toastSaved"));
  }

  /* ------------------------------------------------------------------------
     Radar map: OpenStreetMap base tiles + live RainViewer radar tiles
     Built in plain JavaScript so map labels follow the map script correctly
     in every language (including Persian and other right-to-left text).
     ------------------------------------------------------------------------ */
  const RADAR_MAPS_URL = "https://api.rainviewer.com/public/weather-maps.json";
  const OSM_TILE_URL = "https://tile.openstreetmap.org/";
  const RADAR_TILE_SIZE = 256;
  const RADAR_ZOOM_MIN = 4;
  const RADAR_ZOOM_MAX = 11;
  const RADAR_ZOOM_MAX_TILE = 7;
  const radar = {
    map: null,
    tiles: null,
    marker: null,
    label: null,
    time: null,
    playBtn: null,
    zoomInBtn: null,
    zoomOutBtn: null,
    fullBtn: null,
    center: { lat: 51.5072, lon: -0.1276 },
    zoom: 8,
    place: null,
    host: "",
    frames: [],
    frame: 0,
    playing: false,
    timer: 0,
    loaded: false,
    loading: false,
    fullscreen: false,
    raf: 0,
    drag: null
  };

  function radarWorldX(lon, zoom) {
    return ((lon + 180) / 360) * RADAR_TILE_SIZE * Math.pow(2, zoom);
  }

  function radarWorldY(lat, zoom) {
    const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
    const rad = clamped * Math.PI / 180;
    return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * RADAR_TILE_SIZE * Math.pow(2, zoom);
  }

  function radarLonAt(x, zoom) {
    return (x / (RADAR_TILE_SIZE * Math.pow(2, zoom))) * 360 - 180;
  }

  function radarLatAt(y, zoom) {
    const n = Math.PI - (2 * Math.PI * y) / (RADAR_TILE_SIZE * Math.pow(2, zoom));
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  function renderRadar() {
    radar.raf = 0;
    if (!radar.map || !radar.tiles) return;
    const width = radar.map.clientWidth || 640;
    const height = radar.map.clientHeight || 320;
    const zoom = radar.zoom;
    const count = Math.pow(2, zoom);
    const cx = radarWorldX(radar.center.lon, zoom);
    const cy = radarWorldY(radar.center.lat, zoom);
    const left = cx - width / 2;
    const top = cy - height / 2;
    const x0 = Math.floor(left / RADAR_TILE_SIZE);
    const x1 = Math.floor((left + width) / RADAR_TILE_SIZE);
    const y0 = Math.max(0, Math.floor(top / RADAR_TILE_SIZE));
    const y1 = Math.min(count - 1, Math.floor((top + height) / RADAR_TILE_SIZE));
    let baseHtml = "";
    for (let ty = y0; ty <= y1; ty += 1) {
      for (let tx = x0; tx <= x1; tx += 1) {
        const wrap = ((tx % count) + count) % count;
        const style = "left:" + fx(tx * RADAR_TILE_SIZE - left) + "px;top:" + fx(ty * RADAR_TILE_SIZE - top) + "px;";
        baseHtml += '<img class="radar__tile" alt="" draggable="false" src="' + OSM_TILE_URL + zoom + "/" + wrap + "/" + ty + '.png" style="' + style + '">';
      }
    }
    const frame = radar.frames[radar.frame];
    let radarHtml = "";
    if (frame && radar.host) {
      // RainViewer radar tiles cover zoom levels up to 7; magnify them for closer views.
      const rz = Math.min(zoom, RADAR_ZOOM_MAX_TILE);
      const rcount = Math.pow(2, rz);
      const scale = Math.pow(2, zoom - rz);
      const rcx = radarWorldX(radar.center.lon, rz);
      const rcy = radarWorldY(radar.center.lat, rz);
      const rleft = rcx - (width / 2) / scale;
      const rtop = rcy - (height / 2) / scale;
      const rx0 = Math.floor(rleft / RADAR_TILE_SIZE);
      const rx1 = Math.floor((rleft + width / scale) / RADAR_TILE_SIZE);
      const ry0 = Math.max(0, Math.floor(rtop / RADAR_TILE_SIZE));
      const ry1 = Math.min(rcount - 1, Math.floor((rtop + height / scale) / RADAR_TILE_SIZE));
      const size = RADAR_TILE_SIZE * scale;
      for (let ty = ry0; ty <= ry1; ty += 1) {
        for (let tx = rx0; tx <= rx1; tx += 1) {
          const wrap = ((tx % rcount) + rcount) % rcount;
          const px = (tx * RADAR_TILE_SIZE - rleft) * scale;
          const py = (ty * RADAR_TILE_SIZE - rtop) * scale;
          radarHtml += '<img class="radar__tile radar__tile--radar" alt="" draggable="false" src="' + radar.host + frame.path + "/256/" + rz + "/" + wrap + "/" + ty + '/6/1_1.png" style="left:' + fx(px) + 'px;top:' + fx(py) + 'px;width:' + fx(size) + 'px;height:' + fx(size) + 'px;">';
        }
      }
    }
    radar.tiles.innerHTML = baseHtml + radarHtml;
    if (radar.marker && radar.place) {
      const mx = radarWorldX(radar.place.longitude, zoom) - left;
      const my = radarWorldY(radar.place.latitude, zoom) - top;
      radar.marker.style.left = fx(mx) + "px";
      radar.marker.style.top = fx(my) + "px";
      radar.marker.hidden = mx < -80 || mx > width + 80 || my < -80 || my > height + 80;
    }
  }

  function scheduleRadar() {
    if (radar.raf) return;
    if (window.requestAnimationFrame) {
      radar.raf = window.requestAnimationFrame(renderRadar);
    } else {
      renderRadar();
    }
  }

  function updateRadarTime() {
    if (!radar.time) return;
    const frame = radar.frames[radar.frame];
    if (!frame) { radar.time.textContent = ""; return; }
    const date = new Date(frame.time * 1000);
    const zone = (state.weather && state.weather.timezone) || "UTC";
    let clock;
    try {
      clock = new Intl.DateTimeFormat(currentLocale(), { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
    } catch (error) {
      clock = date.toISOString().slice(11, 16);
    }
    radar.time.textContent = t("updatedAt", { time: clock });
  }

  function setRadarPlayButton() {
    if (!radar.playBtn) return;
    radar.playBtn.textContent = radar.playing ? "⏸" : "▶";
    radar.playBtn.setAttribute("aria-label", t(radar.playing ? "radarPause" : "radarPlay"));
    radar.playBtn.setAttribute("aria-pressed", radar.playing ? "true" : "false");
  }

  function startRadarPlayback() {
    window.clearInterval(radar.timer);
    radar.timer = 0;
    if (!radar.playing || radar.frames.length < 2) return;
    radar.timer = window.setInterval(function () {
      radar.frame = (radar.frame + 1) % radar.frames.length;
      updateRadarTime();
      renderRadar();
    }, 700);
  }

  function toggleRadarPlay() {
    radar.playing = !radar.playing;
    if (radar.playing && radar.frames.length) radar.frame = 0;
    setRadarPlayButton();
    updateRadarTime();
    startRadarPlayback();
    scheduleRadar();
  }

  function zoomRadar(delta) {
    const next = Math.max(RADAR_ZOOM_MIN, Math.min(RADAR_ZOOM_MAX, radar.zoom + delta));
    if (next === radar.zoom) return;
    radar.zoom = next;
    scheduleRadar();
  }

  function radarPointerDown(event) {
    if (event.button != null && event.button !== 0) return;
    if (event.target && event.target.closest && event.target.closest(".radar__controls, .radar__attr")) return;
    radar.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, lat: radar.center.lat, lon: radar.center.lon };
    if (radar.map.setPointerCapture) {
      try { radar.map.setPointerCapture(event.pointerId); } catch (error) { /* optional */ }
    }
    radar.map.classList.add("is-dragging");
    event.preventDefault();
  }

  function radarPointerMove(event) {
    if (!radar.drag || event.pointerId !== radar.drag.id) return;
    if (event.target && event.target.closest && event.target.closest(".radar__controls")) return;
    const zoom = radar.zoom;
    const world = RADAR_TILE_SIZE * Math.pow(2, zoom);
    const cx = radarWorldX(radar.drag.lon, zoom) - (event.clientX - radar.drag.x);
    const cy = radarWorldY(radar.drag.lat, zoom) - (event.clientY - radar.drag.y);
    const wrapped = ((cx % world) + world) % world;
    radar.center.lon = radarLonAt(wrapped, zoom);
    radar.center.lat = Math.max(-85, Math.min(85, radarLatAt(Math.max(0, Math.min(world - 0.01, cy)), zoom)));
    scheduleRadar();
  }

  function radarPointerUp() {
    if (!radar.drag) return;
    radar.drag = null;
    radar.map.classList.remove("is-dragging");
  }

  function radarWheel(event) {
    if (event.target && event.target.closest && event.target.closest(".radar__controls")) return;
    event.preventDefault();
    zoomRadar(event.deltaY < 0 ? 1 : -1);
  }

  /* Arrow keys move the map and plus or minus keys zoom it, so the map
     works without a mouse. */
  function radarKey(event) {
    if (event.target && event.target !== radar.map) return;
    const step = event.shiftKey ? 0.4 : 0.15;
    let used = true;
    if (event.key === "ArrowLeft") radar.center.lon -= step;
    else if (event.key === "ArrowRight") radar.center.lon += step;
    else if (event.key === "ArrowUp") radar.center.lat += step * 0.6;
    else if (event.key === "ArrowDown") radar.center.lat -= step * 0.6;
    else if (event.key === "+" || event.key === "=") zoomRadar(1);
    else if (event.key === "-" || event.key === "_") zoomRadar(-1);
    else used = false;
    if (used) {
      event.preventDefault();
      scheduleRadar();
    }
  }

  function toggleRadarFullscreen() {
    radar.fullscreen = !radar.fullscreen;
    const card = radar.map ? radar.map.closest(".radar") : null;
    if (card) card.classList.toggle("is-full", radar.fullscreen);
    document.body.classList.toggle("radar-full-open", radar.fullscreen);
    if (radar.fullBtn) radar.fullBtn.setAttribute("aria-pressed", radar.fullscreen ? "true" : "false");
    scheduleRadar();
    window.setTimeout(scheduleRadar, 50);
  }

  async function loadRadar() {
    if (radar.loaded || radar.loading) return;
    radar.loading = true;
    try {
      const data = await fetchJSON(RADAR_MAPS_URL, 9000);
      const past = data && data.radar && Array.isArray(data.radar.past) ? data.radar.past : [];
      const nowcast = data && data.radar && Array.isArray(data.radar.nowcast) ? data.radar.nowcast : [];
      const frames = past.concat(nowcast).filter(function (frame) { return frame && frame.path; });
      if (!frames.length) throw new Error("No radar frames");
      radar.host = data.host || "https://tilecache.rainviewer.com";
      radar.frames = frames;
      radar.frame = Math.max(0, past.length - 1);
      radar.loaded = true;
      updateRadarTime();
      renderRadar();
      if (radar.playing) startRadarPlayback();
    } catch (error) {
      radar.frames = [];
      radar.host = "";
      renderRadar();
    } finally {
      radar.loading = false;
    }
  }

  function setRadarPlace(place) {
    if (!place || !isNum(place.latitude) || !isNum(place.longitude)) return;
    radar.place = { latitude: place.latitude, longitude: place.longitude, name: place.name || "" };
    radar.center = { lat: place.latitude, lon: place.longitude };
    radar.zoom = 8;
    syncRadarLabel();
    scheduleRadar();
    loadRadar();
  }

  function syncRadarLabel() {
    if (radar.label) radar.label.textContent = (state.place && state.place.name) || "";
    if (radar.map) radar.map.setAttribute("aria-label", t("radarFrameTitle"));
    if (radar.zoomInBtn) radar.zoomInBtn.setAttribute("aria-label", t("radarZoomIn"));
    if (radar.zoomOutBtn) radar.zoomOutBtn.setAttribute("aria-label", t("radarZoomOut"));
    setRadarPlayButton();
    updateRadarTime();
  }

  function initRadar() {
    radar.map = $("radarMap");
    if (!radar.map) return;
    radar.tiles = $("radarTiles");
    radar.marker = $("radarMarker");
    radar.label = $("radarLabel");
    radar.time = $("radarTime");
    radar.playBtn = $("radarPlay");
    radar.zoomInBtn = $("radarZoomIn");
    radar.zoomOutBtn = $("radarZoomOut");
    radar.fullBtn = el.radarLink;
    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    radar.playing = !reduceMotion;
    setRadarPlayButton();
    if (radar.playBtn) radar.playBtn.addEventListener("click", toggleRadarPlay);
    if (radar.zoomInBtn) radar.zoomInBtn.addEventListener("click", function () { zoomRadar(1); });
    if (radar.zoomOutBtn) radar.zoomOutBtn.addEventListener("click", function () { zoomRadar(-1); });
    if (radar.fullBtn) radar.fullBtn.addEventListener("click", toggleRadarFullscreen);
    radar.map.addEventListener("pointerdown", radarPointerDown);
    radar.map.addEventListener("pointermove", radarPointerMove);
    radar.map.addEventListener("pointerup", radarPointerUp);
    radar.map.addEventListener("pointercancel", radarPointerUp);
    radar.map.addEventListener("wheel", radarWheel, { passive: false });
    radar.map.addEventListener("keydown", radarKey);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && radar.fullscreen) toggleRadarFullscreen();
    });
    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(function () { scheduleRadar(); });
      observer.observe(radar.map);
    } else {
      window.addEventListener("resize", scheduleRadar);
    }
    syncRadarLabel();
  }

  /* ------------------------------------------------------------------------
     Scene & events
     ------------------------------------------------------------------------ */
  function initScene() {
    for (let i = 0; i < 16; i += 1) {
      const drop = document.createElement("i");
      drop.style.setProperty("--x", String(5 + ((i * 29 + 7) % 90)));
      drop.style.setProperty("--t", (0.85 + (i % 5) * 0.11).toFixed(2) + "s");
      drop.style.setProperty("--delay", (-(i * 0.17)).toFixed(2) + "s");
      el.rain.appendChild(drop);
    }
    for (let i = 0; i < 18; i += 1) {
      const flake = document.createElement("i");
      flake.style.setProperty("--x", String(3 + ((i * 23 + 5) % 93)));
      flake.style.setProperty("--t", (3.6 + (i % 6) * 0.35).toFixed(2) + "s");
      flake.style.setProperty("--delay", (-(i * 0.42)).toFixed(2) + "s");
      el.snow.appendChild(flake);
    }
  }

  function bindEvents() {
    el.searchInput.addEventListener("input", handleInput);
    el.searchInput.addEventListener("focus", handleFocus);
    el.searchInput.addEventListener("keydown", handleKeydown);
    el.searchForm.addEventListener("submit", handleSubmit);

    el.suggestions.addEventListener("click", function (event) {
      const button = event.target.closest(".suggestion");
      if (!button) return;
      const index = Number(button.dataset.index);
      const place = state.dropdownPlaces[index];
      if (place) pickPlace(place);
    });

    el.searchWrap.addEventListener("focusout", function (event) {
      if (!el.searchWrap.contains(event.relatedTarget)) closeSuggestions();
    });

    document.addEventListener("pointerdown", function (event) {
      if (!el.searchWrap.contains(event.target) && state.dropdownMode !== "closed") closeSuggestions();
    });

    el.locateBtn.addEventListener("click", function () { locateUser({}); });
    if (el.exactBtn) el.exactBtn.addEventListener("click", openExactPanel);
    if (el.favBtn) el.favBtn.addEventListener("click", saveFavorite);
    if (el.notifyBtn) el.notifyBtn.addEventListener("click", toggleNotifications);
    if (el.installBtn) el.installBtn.addEventListener("click", installApp);
    if (el.privacyBtn) el.privacyBtn.addEventListener("click", openPrivacyModal);
    if (el.privacyClose) el.privacyClose.addEventListener("click", closePrivacyModal);
    if (el.privacyModal) el.privacyModal.addEventListener("click", function (event) {
      const panel = el.privacyModal.querySelector(".modal__panel");
      if (!panel || !panel.contains(event.target)) closePrivacyModal();
    });
    document.addEventListener("keydown", function (event) {
      if (!el.privacyModal || el.privacyModal.hidden) return;
      if (event.key === "Escape") { closePrivacyModal(); return; }
      if (event.key !== "Tab") return;
      const panel = el.privacyModal.querySelector(".modal__panel");
      const focusable = panel ? Array.from(panel.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")).filter(function (node) {
        return !node.hasAttribute("disabled") && node.getClientRects().length > 0;
      }) : [];
      if (!focusable.length) { event.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey) {
        if (document.activeElement === first) { event.preventDefault(); last.focus(); }
      } else {
        if (document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }, true);
    el.refreshBtn.addEventListener("click", function () {
      if (state.weather) loadWeather(state.place);
      else loadWeather(state.failedPlace || DEFAULT_PLACE);
    });

    el.retryBtn.addEventListener("click", function () {
      el.loadError.hidden = true;
      loadWeather(state.failedPlace || state.place);
    });

    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(function () {
        if (!state.chart) return;
        window.cancelAnimationFrame(state.chartRaf);
        state.chartRaf = window.requestAnimationFrame(drawChart);
      });
      observer.observe(el.hourlyScroll);
    } else {
      window.addEventListener("resize", function () {
        if (state.chart) drawChart();
      });
    }

    window.addEventListener("online", function () {
      updateOfflineAge();
      if (el.offlineBanner) el.offlineBanner.hidden = true;
      if (state.weather && state.place) loadWeather(state.place);
    });
    window.addEventListener("offline", function () {
      if (el.offlineBanner) el.offlineBanner.hidden = false;
      if (el.offlineWhen) el.offlineWhen.textContent = "now";
      updateOfflineAge();
    });
    window.setInterval(updateOfflineAge, 60000);
    window.setInterval(function () {
      if (!navigator.onLine || !state.weather || !state.place) return;
      const raw = storageGet(STORAGE_LAST_WEATHER);
      let savedAt = Date.now();
      try { savedAt = JSON.parse(raw || "{}").savedAt || savedAt; } catch (e) { /* ignore */ }
      if (Date.now() - savedAt > REFRESH_MS) refreshSilently();
    }, 60000);
    window.setInterval(function () {
      if (!('Notification' in window) || Notification.permission !== 'granted' || !state.place) return;
      loadWeather(state.place).then(function () { maybeNotify(state.weather, state.air); }).catch(function () { /* ignore */ });
    }, 600000);

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.weather && state.weather.updatedFetchAt) {
        const age = Date.now() - state.weather.updatedFetchAt;
        if (age > REFRESH_MS) loadWeather(state.place);
      }
    });
  }

  async function geolocationAlreadyAllowed() {
    if (!navigator.permissions || !navigator.permissions.query) return false;
    try {
      const result = await navigator.permissions.query({ name: "geolocation" });
      return result.state === "granted";
    } catch (error) {
      return false;
    }
  }

  async function boot() {
    el.dashboard = $("dashboard");
    el.loadError = $("loadError");
    el.retryBtn = $("retryBtn");
    el.searchWrap = $("searchWrap");
    el.searchForm = $("searchForm");
    el.searchInput = $("searchInput");
    el.searchSpinner = $("searchSpinner");
    el.suggestions = $("suggestions");
    el.locateBtn = $("locateBtn");
    el.refreshBtn = $("refreshBtn");
    el.themeBtn = $("themeBtn");
    el.windUnitToggle = $("windUnitToggle");
    el.visUnitToggle = $("visUnitToggle");
    el.hourlyRangeToggle = $("hourlyRangeToggle");
    el.unitToggle = $("unitToggle");
    el.updatedText = $("updatedText");
    el.placeName = $("placeName");
    el.placeCountry = $("placeCountry");
    el.localDate = $("localDate");
    el.localTime = $("localTime");
    el.conditionText = $("conditionText");
    el.heroTemp = $("heroTemp");
    el.tempValue = $("tempValue");
    el.tempUnit = $("tempUnit");
    el.feelsLike = $("feelsLike");
    el.highTemp = $("highTemp");
    el.lowTemp = $("lowTemp");
    el.summary = $("summary");
    el.skyArt = $("skyArt");
    el.rain = $("rain");
    el.snow = $("snow");
    el.hourlyScroll = $("hourlyScroll");
    el.hourlyChart = $("hourlyChart");
    el.dailyList = $("dailyList");
    el.sunArc = $("sunArc");
    el.sunNote = $("sunNote");
    el.sunriseTime = $("sunriseTime");
    el.sunsetTime = $("sunsetTime");
    el.daylightLength = $("daylightLength");
    el.uvValue = $("uvValue");
    el.uvSub = $("uvSub");
    el.pressureValue = $("pressureValue");
    el.pressureSub = $("pressureSub");
    el.visValue = $("visValue");
    el.visUnit = $("visUnit");
    el.visSub = $("visSub");
    el.aqiValue = $("aqiValue");
    el.historyLine = $("historyLine");
    el.radarLink = $("radarLink");
    el.radarNow = $("radarNow");
    el.shareBtn = $("shareBtn");
    el.installBtn = $("installBtn");
    el.notifyBtn = $("notifyBtn");
    el.offlineBanner = $("offlineBanner");
    el.offlineWhen = $("offlineWhen");
    el.nowcast = $("nowcast");
    el.privacyBtn = $("privacyBtn");
    el.privacyModal = $("privacyModal");
    el.privacyClose = $("privacyClose");
    el.dataStatus = $("dataStatus");
    el.pollenValue = $("pollenValue");
    el.pollenSub = $("pollenSub");
    el.aqiDot = $("aqiDot");
    el.aqiSub = $("aqiSub");
    el.airGuide = $("airGuide");
    el.aqiForecast = $("aqiForecast");
    el.localClock = $("localClock");
    el.exactBtn = $("exactBtn");
    el.insights = $("insights");
    el.exactStatus = $("exactStatus");
    el.exactGrid = $("exactGrid");
    el.placesStatus = $("placesStatus");
    el.placesSummary = $("placesSummary");
    el.placesList = $("placesList");
    el.alerts = $("alerts");
    el.favorites = $("favorites");
    el.favBtn = $("favBtn");
    el.clothing = $("clothing");
    el.bestTime = $("bestTime");
    el.moonPhase = $("moonPhase");
    el.astroEvents = $("astroEvents");
    el.humidityValue = $("humidityValue");
    el.humiditySub = $("humiditySub");
    el.windValue = $("windValue");
    el.windSub = $("windSub");
    el.rainValue = $("rainValue");
    el.rainSub = $("rainSub");
    el.cloudValue = $("cloudValue");
    el.cloudSub = $("cloudSub");
    el.toast = $("toast");

    initScene();
    initRadar();
    bindEvents();
    el.langSelect = $("langSelect");
    bindControls();

    const storedUnit = storageGet(STORAGE_UNIT);
    applyUnit(storedUnit === "f" ? "f" : "c");

    let saved = null;
    const rawPlace = storageGet(STORAGE_PLACE);
    if (rawPlace) {
      try {
        const parsed = JSON.parse(rawPlace);
        if (isValidPlace(parsed)) saved = parsed;
      } catch (error) { /* ignore broken storage */ }
    }

    renderFavorites();

    clockTimer = window.setInterval(updateClock, 1000);

    const params = new URLSearchParams(window.location.search);
    const sharedLat = parseFloat(params.get("lat"));
    const sharedLon = parseFloat(params.get("lon"));
    const sharedName = params.get("name");
    if (Number.isFinite(sharedLat) && Number.isFinite(sharedLon)) {
      loadWeather({
        name: sharedName || t("sharedPlace"),
        country: "",
        country_code: "",
        admin1: "",
        latitude: sharedLat,
        longitude: sharedLon
      });
    } else if (saved) {
      loadWeather(saved);
    } else if (await geolocationAlreadyAllowed()) {
      locateUser({ fallbackToDefault: true });
    } else {
      loadWeather(DEFAULT_PLACE);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  function samePlace(a, b) {
    return !!(a && b && a.latitude === b.latitude && a.longitude === b.longitude);
  }

  function findCachedWeather(target) {
    let cached = null;
    try { cached = JSON.parse(storageGet(STORAGE_LAST_WEATHER) || "null"); } catch (e) { cached = null; }
    if (cached && cached.weather && (!target || samePlace(cached.place, target))) return cached;
    const favoriteCached = getFavorites().find(function (item) { return samePlace(item, target) && item.cached && item.cached.weather; });
    if (favoriteCached) return { place: favoriteCached, weather: favoriteCached.cached.weather, air: favoriteCached.cached.air, airHourly: favoriteCached.cached.airHourly, savedAt: favoriteCached.cached.savedAt };
    return cached && cached.weather ? cached : null;
  }

  function applyCachedWeather(cached, target) {
    state.weather = cached.weather;
    state.place = cached.place || target;
    state.air = cached.air || null;
    state.airHourly = cached.airHourly || null;
    state.airStatus = state.air ? "ready" : "error";
    state.astronomyStatus = state.astronomy ? "ready" : "error";
    el.loadError.hidden = true;
    el.dashboard.hidden = false;
    renderWeather(state.weather);
    renderNowcast(state.weather);
    renderMetrics();
    renderAlerts(state.weather, state.air);
    if (el.offlineBanner) {
      el.offlineBanner.hidden = false;
      if (el.offlineWhen) el.offlineWhen.textContent = formatAge(cached.savedAt || Date.now());
    }
    updateOfflineAge();
  }

  function getFavorites() {
    try { return JSON.parse(storageGet(STORAGE_FAVORITES) || "[]"); } catch (error) { return []; }
  }

  function saveFavorites(list) {
    storageSet(STORAGE_FAVORITES, JSON.stringify(list));
  }

  function renderFavorites() {
    if (!el.favorites) return;
    const list = getFavorites();
    if (!list.length) { el.favorites.hidden = true; el.favorites.innerHTML = ""; return; }
    el.favorites.hidden = false;
    el.favorites.innerHTML = '<span class="favorites__label">' + escapeHTML(t("favoritesLabel")) + '</span>' + list.map(function (p, i) {
      const dist = (state.place && isNum(p.latitude) && isNum(p.longitude)) ? haversineKm(state.place.latitude, state.place.longitude, p.latitude, p.longitude) : null;
      const mins = dist != null ? travelTimes(dist, "normal").car : null;
      const title = dist != null ? (dist.toFixed(1) + ' km, about ' + mins + ' min by car') : '';
      return '<button class="fav-chip" type="button" data-index="' + i + '" title="' + escapeHTML(title) + '">' + escapeHTML(p.name) + '</button>' +
        '<button class="fav-remove" type="button" data-index="' + i + '" aria-label="' + escapeHTML(t("favRemove", { name: p.name })) + '">×</button>';
    }).join("");
    el.favorites.querySelectorAll(".fav-chip").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const i = Number(btn.dataset.index);
        const p = getFavorites()[i];
        if (p) loadWeather(p);
      });
    });
    el.favorites.querySelectorAll(".fav-remove").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const i = Number(btn.dataset.index);
        const list = getFavorites();
        list.splice(i, 1);
        saveFavorites(list);
        renderFavorites();
      });
    });
  }

  function updateFavoriteCache(place, weather, air, airHourly) {
    if (!place || !weather) return;
    const list = getFavorites();
    const index = list.findIndex(function (p) { return samePlace(p, place); });
    if (index === -1) return;
    list[index].cached = { weather: weather, air: air, airHourly: airHourly, savedAt: Date.now() };
    saveFavorites(list);
  }

  function saveFavorite() {
    if (!state.place) return;
    const list = getFavorites();
    if (list.some(function (p) { return p.name === state.place.name && p.latitude === state.place.latitude; })) {
      showToast(t("toastAlreadySaved"));
      return;
    }
    list.push(Object.assign({}, state.place, state.weather ? { cached: { weather: state.weather, air: state.air, airHourly: state.airHourly, savedAt: Date.now() } } : {}));
    saveFavorites(list);
    renderFavorites();
    showToast(t("toastSavedFav"));
  }

  function updateShareUrl(place) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("lat", place.latitude);
      url.searchParams.set("lon", place.longitude);
      url.searchParams.set("name", place.name);
      window.history.replaceState({}, "", url);
    } catch (error) { /* ignore */ }
  }

  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (el.installBtn) el.installBtn.hidden = false;
  });

  function installApp() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    deferredInstallPrompt.userChoice.finally(function () {
      deferredInstallPrompt = null;
      if (el.installBtn) el.installBtn.hidden = true;
    });
  }

  function toggleNotifications() {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      maybeNotify(state.weather, state.air);
      return;
    }
    Notification.requestPermission().then(function (perm) {
      if (perm === 'granted') {
        if (el.notifyBtn) el.notifyBtn.textContent = '🔔';
        maybeNotify(state.weather, state.air);
      } else if (el.notifyBtn) {
        el.notifyBtn.textContent = '🔕';
      }
    });
  }

  function maybeNotify(weather, air) {
    if (!weather || !weather.current || !('Notification' in window) || Notification.permission !== 'granted') return;
    const cur = weather.current;
    const code = Number(cur.weather_code);
    const msgs = [];
    if (code >= 95) msgs.push('Thunderstorms are possible');
    if (isNum(cur.precipitation) && cur.precipitation >= 5) msgs.push('Heavy rain is falling');
    if ([71, 73, 75, 77, 85, 86].indexOf(code) !== -1) msgs.push('Snow is expected');
    if (isNum(cur.wind_speed_10m) && cur.wind_speed_10m >= 40) msgs.push('Strong wind');
    if (isNum(cur.temperature_2m) && cur.temperature_2m >= 35) msgs.push('Very hot weather');
    if (isNum(cur.temperature_2m) && cur.temperature_2m <= 0) msgs.push('Very cold weather');
    if (air && isNum(air.us_aqi) && air.us_aqi >= 151) msgs.push('Poor air quality');
    if (!msgs.length) return;
    const key = msgs.join('|') + '|' + String(cur.time || '');
    if (storageGet('skylight-last-notify') === key) return;
    storageSet('skylight-last-notify', key);
    try { new Notification('Skylight weather alert', { body: msgs.join('. ') + '.' }); } catch (e) { /* ignore */ }
  }

  function updateDataStatus() {
    if (!el.dataStatus) return;
    el.dataStatus.textContent = 'Updated ' + new Date().toLocaleTimeString();
  }

  function formatAge(ms) {
    const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (mins < 1) return 'just now';
    if (mins === 1) return '1 minute ago';
    if (mins < 60) return mins + ' minutes ago';
    const hours = Math.round(mins / 60);
    return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  }

  function renderNowcast(weather) {
    if (!el.nowcast) return;
    const minutely = weather && weather.minutely_15;
    if (!minutely || !Array.isArray(minutely.precipitation_probability) || !minutely.precipitation_probability.length) {
      el.nowcast.textContent = '';
      el.nowcast.hidden = true;
      return;
    }
    const probs = minutely.precipitation_probability.slice(0, 4);
    const maxProb = probs.reduce(function (a, b) { return Math.max(a, Number(b) || 0); }, 0);
    el.nowcast.hidden = false;
    if (maxProb >= 40) {
      el.nowcast.textContent = 'Rain likely in the next hour (' + maxProb + '% chance).';
    } else {
      el.nowcast.textContent = 'No rain expected in the next hour.';
    }
  }

  function updateOfflineAge() {
    if (!el.offlineBanner || el.offlineBanner.hidden) return;
    const raw = storageGet(STORAGE_LAST_WEATHER);
    if (!raw) return;
    try {
      const cached = JSON.parse(raw);
      if (cached && cached.savedAt && el.offlineWhen) el.offlineWhen.textContent = formatAge(cached.savedAt);
    } catch (e) { /* ignore */ }
  }

  if (el.notifyBtn) el.notifyBtn.hidden = !('Notification' in window);

  function openPrivacyModal() {
    if (!el.privacyModal) return;
    el.privacyModal.hidden = false;
    el._previousFocus = document.activeElement;
    const panel = el.privacyModal.querySelector('.modal__panel');
    const focusable = panel ? Array.from(panel.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")).filter(function (node) {
      return !node.hasAttribute('disabled') && node.getClientRects().length > 0;
    }) : [];
    if (focusable.length) focusable[0].focus();
    else if (panel) panel.focus();
  }

  function closePrivacyModal() {
    if (!el.privacyModal) return;
    el.privacyModal.hidden = true;
    if (el._previousFocus && typeof el._previousFocus.focus === 'function') el._previousFocus.focus();
  }

  /* PWA service worker */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('./sw.js').catch(function () {});
  });
}
