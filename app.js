/* ==========================================================================
   Skylight — data, search, location & startup
   Plain JavaScript. No frameworks, no build step, no API keys.

   Contents: forecast and air-quality loading, city search, geolocation,
   unit switching, events and boot. Uses the helpers and renderers in core.js,
   so load core.js first (index.html does this with two deferred scripts).
   ========================================================================== */
"use strict";
  const STORAGE_FAVORITES = "skylight.favorites.v1";

  /* ------------------------------------------------------------------------
     Data loading
     ------------------------------------------------------------------------ */
  function normalizePlace(place) {
    return {
      name: place.name || "Your location",
      country: place.country || "Nearby",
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
    el.loadError.hidden = true;
    el.dashboard.hidden = false;
    el.dashboard.classList.add("is-loading");
    el.dashboard.setAttribute("aria-busy", "true");
    el.refreshBtn.disabled = true;
    el.refreshBtn.classList.add("is-spinning");

    const params = new URLSearchParams({
      latitude: String(target.latitude),
      longitude: String(target.longitude),
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility",
      hourly: "temperature_2m,apparent_temperature,precipitation_probability,weather_code,visibility,uv_index,is_day,wind_speed_10m", 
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
      if (el.exactStatus) el.exactStatus.textContent = "Tap Exact to load nearby spots.";
      if (el.exactGrid) el.exactGrid.innerHTML = "";
      if (el.placesStatus) el.placesStatus.textContent = "Places load with the exact spots.";
      if (el.placesList) el.placesList.innerHTML = "";
      if (el.placesSummary) el.placesSummary.textContent = "";
      storageSet(STORAGE_PLACE, JSON.stringify(target));
      updateShareUrl(target);

      el.loadError.hidden = true;
      el.dashboard.hidden = false;
      renderWeather(data);
      refreshTimer = window.setTimeout(function () { refreshSilently(); }, REFRESH_MS);
      fetchAirQuality(target, id);
      fetchAstronomy(target, id);
    fetchHistory(target, id);
    const radarUrl = 'https://www.rainviewer.com/map.html?loc=' + target.latitude + ',' + target.longitude + ',8&oFa=0&oFc=0&oFf=0&oFs=0&oFt=0';
    if (el.radarFrame) el.radarFrame.src = radarUrl;
    if (el.radarLink) el.radarLink.href = radarUrl;
    } catch (error) {
      if (id !== state.requestId) return;
      if (!state.weather) {
        el.dashboard.hidden = true;
        el.loadError.hidden = false;
      } else {
        showToast("Could not refresh the weather. Showing the last update.");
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
  }

  /* ------------------------------------------------------------------------
     Astronomy (moon phases, eclipses, seasons) via USNO, no API key
     ------------------------------------------------------------------------ */
  async function fetchAstronomy(place, weatherId) {
    state.astronomyStatus = "loading";
    if (el.astroEvents) el.astroEvents.innerHTML = "";
    const today = new Date();
    const ymd = today.toISOString().slice(0, 10);
    const year = today.getUTCFullYear();
    const zone = (state.weather && state.weather.timezone) || "UTC";
    try {
      const [phasesRes, eclipsesRes, seasonsRes] = await Promise.all([
        fetchJSON("https://aa.usno.navy.mil/api/moon/phases/date?date=" + ymd + "&nump=10", 12000),
        fetchJSON("https://aa.usno.navy.mil/api/eclipses/solar/year?year=" + year, 12000),
        fetchJSON("https://aa.usno.navy.mil/api/seasons?year=" + year, 12000)
      ]);
      if (weatherId !== state.requestId) return;
      const phases = phasesRes && Array.isArray(phasesRes.phasedata) ? phasesRes.phasedata : [];
      // find next full moon and new moon
      const nextFull = phases.find(function (p) { return p.phase === "Full Moon"; });
      const nextNew = phases.find(function (p) { return p.phase === "New Moon"; });
      // next solar eclipse (this year, then next year if none left)
      let eclipses = eclipsesRes && Array.isArray(eclipsesRes.eclipses_in_year) ? eclipsesRes.eclipses_in_year : [];
      const nowDate = new Date(Date.UTC(year, today.getUTCMonth(), today.getUTCDate()));
      let nextEclipse = eclipses.find(function (e) {
        return new Date(Date.UTC(e.year, e.month - 1, e.day)) >= nowDate;
      });
      if (!nextEclipse) {
        const nextYear = year + 1;
        const res2 = await fetchJSON("https://aa.usno.navy.mil/api/eclipses/solar/year?year=" + nextYear, 12000);
        const list2 = res2 && Array.isArray(res2.eclipses_in_year) ? res2.eclipses_in_year : [];
        nextEclipse = list2.length ? list2[0] : null;
      }
      // next season event
      const seasons = seasonsRes && Array.isArray(seasonsRes.data) ? seasonsRes.data : [];
      let nextSeason = seasons.find(function (s) {
        return new Date(Date.UTC(s.year, s.month - 1, s.day)) >= nowDate;
      });
      if (!nextSeason) {
        const res3 = await fetchJSON("https://aa.usno.navy.mil/api/seasons?year=" + (year + 1), 12000);
        const list3 = res3 && Array.isArray(res3.data) ? res3.data : [];
        nextSeason = list3.length ? list3[0] : null;
      }

      const toLocal = function (entry) {
        if (!entry) return null;
        const iso = entry.year + "-" + String(entry.month).padStart(2, "0") + "-" + String(entry.day).padStart(2, "0") + "T" + (entry.time || "00:00") + ":00Z";
        const d = new Date(iso);
        if (!Number.isFinite(d.getTime())) return null;
        try {
          return new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
        } catch (e) {
          return d.toISOString().slice(0, 16).replace("T", " ");
        }
      };

      state.astronomy = {
        nextFullMoon: nextFull ? toLocal(nextFull) : null,
        nextNewMoon: nextNew ? toLocal(nextNew) : null,
        nextEclipse: nextEclipse ? { date: nextEclipse.day + " " + monthName(nextEclipse.month) + " " + nextEclipse.year, event: nextEclipse.event } : null,
        nextSeason: nextSeason ? { date: toLocal(nextSeason), phenom: nextSeason.phenom } : null
      };
      state.astronomyStatus = "ready";
    } catch (error) {
      if (weatherId !== state.requestId) return;
      state.astronomy = null;
      state.astronomyStatus = "error";
    }
    if (weatherId === state.requestId) renderAstronomy();
  }

  function monthName(m) {
    return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1] || "";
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

  function renderHistory() {
    if (!el.historyLine) return;
    const w = state.weather;
    const cur = w && w.current ? w.current.temperature_2m : null;
    if (!isNum(cur) || !isNum(state.history)) { el.historyLine.hidden = true; return; }
    const diff = cur - state.history;
    const sign = diff >= 0 ? "+" : "";
    el.historyLine.textContent = sign + diff.toFixed(1) + "° vs this day last year (" + Math.round(state.history) + "°)";
    el.historyLine.hidden = false;
  }
  window.renderHistory = renderHistory;

  /* ------------------------------------------------------------------------
     Search
     ------------------------------------------------------------------------ */
  function metaLine(place) {
    const parts = [];
    if (place.admin1 && place.admin1.toLowerCase() !== String(place.name).toLowerCase()) parts.push(place.admin1);
    if (place.country) parts.push(place.country);
    return parts.join(", ") || "Nearby";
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
      let html = '<p class="suggestions__label">' + (mode === "popular" ? "Popular places" : "Places") + "</p>";
      places.forEach(function (place, i) {
        html += '<button class="suggestion" type="button" role="option" id="suggestion-' + i + '" data-index="' + i + '" aria-selected="false">' +
          '<span class="suggestion__flag" aria-hidden="true">' + flagEmoji(place.country_code) + "</span>" +
          '<span class="suggestion__text"><span class="suggestion__name">' + escapeHTML(place.name) + '</span><span class="suggestion__meta">' + escapeHTML(metaLine(place)) + "</span></span>" +
          '<svg class="suggestion__arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>' +
          "</button>";
      });
      el.suggestions.innerHTML = html;
    } else {
      state.dropdownPlaces = [];
      const messages = {
        loading: "Searching places…",
        hint: "Keep typing to search for a city.",
        empty: "No places found. Try a different spelling.",
        error: "Could not search right now. Check your connection and try again."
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

  async function geocode(query) {
    const params = new URLSearchParams({
      name: query,
      count: "6",
      language: "en",
      format: "json"
    });
    const data = await fetchJSON(GEOCODE_URL + "?" + params.toString(), 9000);
    return (data && Array.isArray(data.results) ? data.results : []).map(toPlace).filter(isValidPlace);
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
      else showToast("Location is not available in this browser. Search for a city instead.");
      return;
    }
    if (el.locateBtn.disabled) return;
    el.locateBtn.disabled = true;
    el.locateBtn.classList.add("is-locating");

    navigator.geolocation.getCurrentPosition(async function (position) {
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;
      let place = {
        name: "Your location",
        country: "Nearby",
        country_code: "",
        admin1: "",
        latitude: latitude,
        longitude: longitude
      };

      try {
        const params = new URLSearchParams({
          latitude: String(latitude),
          longitude: String(longitude),
          localityLanguage: "en"
        });
        const data = await fetchJSON(REVERSE_URL + "?" + params.toString(), 7000);
        const name = data.city || data.locality || data.principalSubdivision || "Your location";
        const admin1 = data.principalSubdivision && data.principalSubdivision !== name ? data.principalSubdivision : "";
        place = {
          name: name,
          country: data.countryName || "Nearby",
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
      let message = "Could not get your location. Search for a city instead.";
      if (error && error.code === 1) message = "Location access is blocked. Allow it in your browser, or search for a city.";
      else if (error && error.code === 3) message = "Finding your location took too long. Try again or search for a city.";
      showToast(message);
    }, {
      enableHighAccuracy: false,
      timeout: 10000,
      maximumAge: 5 * 60 * 1000
    });
  }

  /* ------------------------------------------------------------------------
     Units
     ------------------------------------------------------------------------ */
  function applyUnit(unit) {
    state.unit = unit === "f" ? "f" : "c";
    storageSet(STORAGE_UNIT, state.unit);

  /* Theme toggle */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('skylight-theme', theme); } catch (e) {}
    if (el.themeBtn) el.themeBtn.textContent = theme === 'light' ? '\u25D1' : '\u25D0';
  }
  const savedTheme = (function () { try { return localStorage.getItem('skylight-theme'); } catch (e) { return null; } })();
  applyTheme(savedTheme === 'light' ? 'light' : 'dark');
  if (el.themeBtn) {
    el.themeBtn.addEventListener('click', function () {
      const cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'light' ? 'dark' : 'light');
    });
  }

  /* Wind / visibility unit toggles */
  function savePrefs() {
    try { localStorage.setItem('skylight-prefs', JSON.stringify(state.prefs)); } catch (e) {}
  }
  function applyWindUnit(unit) {
    state.prefs.windUnit = unit;
    savePrefs();
    if (el.windUnitToggle) {
      el.windUnitToggle.querySelectorAll('button').forEach(function (b) {
        const active = b.getAttribute('data-wind') === unit;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    }
    renderMetrics();
  }
  function applyVisUnit(unit) {
    state.prefs.visUnit = unit;
    savePrefs();
    if (el.visUnitToggle) {
      el.visUnitToggle.querySelectorAll('button').forEach(function (b) {
        const active = b.getAttribute('data-vis') === unit;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    }
    renderMetrics();
  }
  if (el.windUnitToggle) {
    el.windUnitToggle.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { applyWindUnit(b.getAttribute('data-wind')); });
    });
  }
  if (el.visUnitToggle) {
    el.visUnitToggle.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { applyVisUnit(b.getAttribute('data-vis')); });
    });
  }
  // init active states
  if (el.windUnitToggle) applyWindUnit(state.prefs.windUnit);
  if (el.visUnitToggle) applyVisUnit(state.prefs.visUnit);

  /* Hourly range toggle */
  if (el.hourlyRangeToggle) {
    el.hourlyRangeToggle.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        const hours = parseInt(b.getAttribute('data-hours'), 10) || 24;
        state.hourlyHours = hours;
        el.hourlyRangeToggle.querySelectorAll('button').forEach(function (x) {
          const active = parseInt(x.getAttribute('data-hours'), 10) === hours;
          x.classList.toggle('is-active', active);
          x.setAttribute('aria-pressed', String(active));
        });
        const title = document.getElementById('hourlyTitle');
        if (title) title.textContent = 'The next ' + hours + ' hours';
        if (state.weather) renderHourly(state.weather);
      });
    });
  }

  /* Share as image: renders a 1200x630 weather card, then shares or saves it */
  function fitText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let out = text;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) out = out.slice(0, -1);
    return out + '…';
  }

  function drawWeatherGlyph(ctx, type, cx, cy, s) {
    const cloud = function () {
      ctx.beginPath();
      ctx.arc(cx - s * 0.42, cy + s * 0.02, s * 0.34, 0, Math.PI * 2);
      ctx.arc(cx - s * 0.02, cy - s * 0.2, s * 0.44, 0, Math.PI * 2);
      ctx.arc(cx + s * 0.44, cy + s * 0.04, s * 0.32, 0, Math.PI * 2);
      ctx.rect(cx - s * 0.42, cy + s * 0.02, s * 0.86, s * 0.34);
      ctx.fill();
    };
    const sun = function (x, y, r) {
      ctx.strokeStyle = '#ffd27d';
      ctx.lineWidth = s * 0.06;
      ctx.lineCap = 'round';
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * 2 * i) / 8;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * r * 1.45, y + Math.sin(a) * r * 1.45);
        ctx.lineTo(x + Math.cos(a) * r * 1.95, y + Math.sin(a) * r * 1.95);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffd27d';
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    };
    const drops = function (kind) {
      ctx.strokeStyle = '#9fe3ff';
      ctx.lineWidth = s * 0.07;
      ctx.lineCap = 'round';
      for (let i = -1; i <= 1; i++) {
        if (kind === 'snow') {
          ctx.beginPath(); ctx.arc(cx + i * s * 0.3, cy + s * 0.62, s * 0.055, 0, Math.PI * 2); ctx.fillStyle = '#e4ecff'; ctx.fill();
        } else {
          ctx.beginPath(); ctx.moveTo(cx + i * s * 0.3, cy + s * 0.5); ctx.lineTo(cx + i * s * 0.3 - s * 0.08, cy + s * 0.78); ctx.stroke();
        }
      }
    };
    const bolt = function () {
      ctx.fillStyle = '#ffd27d';
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.08, cy + s * 0.42);
      ctx.lineTo(cx - s * 0.14, cy + s * 0.78);
      ctx.lineTo(cx + s * 0.02, cy + s * 0.78);
      ctx.lineTo(cx - s * 0.06, cy + s * 1.06);
      ctx.lineTo(cx + s * 0.24, cy + s * 0.64);
      ctx.lineTo(cx + s * 0.06, cy + s * 0.64);
      ctx.closePath(); ctx.fill();
    };
    const isStorm = type === 'storm';
    const isRain = type === 'rain' || type === 'drizzle';
    const isSnow = type === 'snow';
    const isFog = type === 'fog';
    const hasCloud = !(type === 'sun' || type === 'moon');

    if (type === 'sun') { sun(cx, cy, s * 0.36); return; }
    if (type === 'moon') {
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.48, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = '#e4ecff';
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.48, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0)'; ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath(); ctx.arc(cx + s * 0.24, cy - s * 0.14, s * 0.42, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      return;
    }
    if (type === 'partly-day') sun(cx + s * 0.38, cy - s * 0.3, s * 0.24);
    if (hasCloud) { ctx.fillStyle = type === 'partly-night' ? '#dce8fb' : '#f4f8ff'; cloud(); }
    if (type === 'partly-night') {
      ctx.fillStyle = '#e4ecff';
      ctx.beginPath(); ctx.arc(cx + s * 0.42, cy - s * 0.34, s * 0.16, 0, Math.PI * 2); ctx.fill();
    }
    if (isRain || isStorm) drops('rain');
    if (isSnow) drops('snow');
    if (isFog) {
      ctx.strokeStyle = '#cfe2f4'; ctx.lineWidth = s * 0.07; ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath(); ctx.moveTo(cx - s * 0.42 + i * s * 0.08, cy + s * 0.5 + i * s * 0.16); ctx.lineTo(cx + s * 0.42 - i * s * 0.08, cy + s * 0.5 + i * s * 0.16); ctx.stroke();
      }
    }
    if (isStorm) bolt();
  }

  function shareWeatherImage() {
    const w = state.weather;
    if (!w || !w.current) { showToast('Wait for the weather to load, then try again.'); return; }
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    const W = 1200, H = 630;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const cur = w.current;
    const daily = w.daily || {};
    const info = weatherInfo(cur.weather_code, cur.is_day !== 0);
    const place = state.place || { name: 'Weather', country: '' };
    const fg = light ? '#22303f' : '#f4e5da';
    const muted = light ? 'rgba(34,48,63,.62)' : 'rgba(244,229,218,.62)';
    const accent = light ? '#b35f14' : '#ffcf7a';
    const cool = light ? '#1c6c8c' : '#9fe3ff';
    const unit = state.unit === 'f' ? '°F' : '°C';

    const grad = ctx.createLinearGradient(0, 0, W, H);
    /* Dark or light card background */
    if (light) { grad.addColorStop(0, '#fbf6ef'); grad.addColorStop(1, '#eadfd1'); }
    else { grad.addColorStop(0, '#1b2c48'); grad.addColorStop(1, '#0a1422'); }
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    /* Soft accent glow */
    const glow = ctx.createRadialGradient(W - 200, 120, 20, W - 200, 120, 420);
    glow.addColorStop(0, light ? 'rgba(255,190,110,.32)' : 'rgba(255,207,122,.20)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

    ctx.textBaseline = 'alphabetic';
    /* Brand */
    ctx.fillStyle = accent;
    ctx.font = '600 22px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText('SKYLIGHT  ·  WEATHER ALMANAC', 72, 84);

    /* Place */
    ctx.fillStyle = fg;
    ctx.font = '700 62px Georgia, "Times New Roman", serif';
    const placeName = fitText(ctx, place.name || 'Weather', 660);
    ctx.fillText(placeName, 72, 168);
    ctx.fillStyle = muted;
    ctx.font = '400 24px system-ui, -apple-system, Segoe UI, sans-serif';
    const meta = [place.country, (function () { try { return formatLocalClock(w).date; } catch (e) { return ''; } })()].filter(Boolean).join('  ·  ');
    ctx.fillText(meta, 72, 208);

    /* Temperature */
    ctx.fillStyle = fg;
    ctx.font = '700 190px Georgia, "Times New Roman", serif';
    const tText = tempText(cur.temperature_2m).replace('°', '');
    ctx.fillText(tText, 68, 400);
    const tw = ctx.measureText(tText).width;
    ctx.fillStyle = accent;
    ctx.font = '600 46px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(unit, 68 + tw + 14, 338);

    /* Condition and summary line */
    ctx.fillStyle = accent;
    ctx.font = '600 34px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(fitText(ctx, info.label, 640), 72, 452);
    ctx.fillStyle = cool;
    ctx.font = '400 24px system-ui, -apple-system, Segoe UI, sans-serif';
    const hi = daily.temperature_2m_max ? tempText(daily.temperature_2m_max[0]) : '—';
    const lo = daily.temperature_2m_min ? tempText(daily.temperature_2m_min[0]) : '—';
    ctx.fillText('Feels like ' + tempText(cur.apparent_temperature) + '   ·   High ' + hi + '   ·   Low ' + lo, 72, 494);

    /* Glyph on the right */
    drawWeatherGlyph(ctx, info.iconType, 980, 250, 150);

    /* Stats panel */
    const stats = [
      ['Humidity', isNum(cur.relative_humidity_2m) ? Math.round(cur.relative_humidity_2m) + '%' : '—'],
      ['Wind', windSpeedText(cur.wind_speed_10m)],
      ['UV index', (daily.uv_index_max && isNum(daily.uv_index_max[0])) ? Math.round(daily.uv_index_max[0]) : '—'],
      ['Air quality', (state.air && isNum(state.air.us_aqi)) ? String(Math.round(state.air.us_aqi)) + ' AQI' : '—']
    ];
    ctx.fillStyle = muted;
    ctx.font = '400 18px system-ui, -apple-system, Segoe UI, sans-serif';
    stats.forEach(function (item, i) {
      const x = 760 + (i % 2) * 190;
      const y = 430 + Math.floor(i / 2) * 62;
      ctx.fillStyle = muted;
      ctx.fillText(item[0].toUpperCase(), x, y);
      ctx.fillStyle = fg;
      ctx.font = '600 26px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText(item[1], x, y + 30);
      ctx.font = '400 18px system-ui, -apple-system, Segoe UI, sans-serif';
    });

    /* Footer */
    ctx.fillStyle = muted;
    ctx.font = '400 18px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText('Data by Open-Meteo', 72, 580);
    ctx.textAlign = 'right';
    ctx.fillText('skylight-weather', W - 72, 580);
    ctx.textAlign = 'left';

    canvas.toBlob(function (blob) {
      if (!blob) { showToast('Could not create the image.'); return; }
      const safe = (place.name || 'weather').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
      const fileName = 'skylight-' + (safe || 'weather') + '.png';
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: 'Skylight weather', text: (place.name || 'Weather') + ' · ' + tempText(cur.temperature_2m) + ' · ' + info.label })
          .then(function () { showToast('Weather card shared.'); })
          .catch(function (err) {
            if (err && err.name === 'AbortError') return;
            downloadBlob(blob, fileName);
          });
        return;
      }
      downloadBlob(blob, fileName);
    }, 'image/png');
  }

  function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fileName;
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('Weather card saved.');
  }

  if (el.shareBtn) {
    el.shareBtn.addEventListener('click', shareWeatherImage);
  }

document.querySelectorAll(".unit-toggle button").forEach(function (button) {
      const active = button.dataset.unit === state.unit;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function setUnit(unit) {
    const next = unit === "f" ? "f" : "c";
    if (next === state.unit) return;
    applyUnit(next);
    if (state.weather) renderWeather(state.weather);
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
    el.unitToggle = document.querySelector(".unit-toggle");
    el.unitToggle.addEventListener("click", function (event) {
      const button = event.target.closest("button[data-unit]");
      if (button) setUnit(button.dataset.unit);
    });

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
    el.radarFrame = $("radarFrame");
    el.radarLink = $("radarLink");
    el.shareBtn = $("shareBtn");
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
    bindEvents();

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
        name: sharedName || "Shared place",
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
    el.favorites.innerHTML = '<span class="favorites__label">Favorites:</span>' + list.map(function (p, i) {
      return '<button class="fav-chip" type="button" data-index="' + i + '">' + escapeHTML(p.name) + '</button>' +
        '<button class="fav-remove" type="button" data-index="' + i + '" aria-label="Remove ' + escapeHTML(p.name) + '">×</button>';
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

  function saveFavorite() {
    if (!state.place) return;
    const list = getFavorites();
    if (list.some(function (p) { return p.name === state.place.name && p.latitude === state.place.latitude; })) {
      showToast("Already saved.");
      return;
    }
    list.push(state.place);
    saveFavorites(list);
    renderFavorites();
    showToast("Saved to favorites.");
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

/* PWA service worker */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  });
}
