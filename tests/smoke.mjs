/* Smoke test: load index.html in jsdom with fixed API data, run core.js and
   app.js, then check that the key values render. No network access is used. */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

const root = new URL("../", import.meta.url);
const read = (name) => readFile(new URL(name, root), "utf8");

/* ---------------------------------------------------------------------------
   Fixed API responses
   ------------------------------------------------------------------------ */
const HOURS = 48;
const hourlyTimes = Array.from({ length: HOURS }, (_, i) => {
  const day = i < 24 ? "2026-12-28" : "2026-12-29";
  return day + "T" + String(i % 24).padStart(2, "0") + ":00";
});
const days = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"];

const forecast = {
  timezone: "Europe/London",
  utc_offset_seconds: 0,
  current: {
    time: "2026-12-28T12:00",
    temperature_2m: 8.4,
    relative_humidity_2m: 78,
    apparent_temperature: 6.2,
    is_day: 1,
    weather_code: 3,
    cloud_cover: 85,
    pressure_msl: 1018.4,
    wind_speed_10m: 12.4,
    wind_direction_10m: 225,
    wind_gusts_10m: 22.3,
    visibility: 16000,
    precipitation: 0.3,
    rain: 0.3,
    showers: 0
  },
  minutely_15: {
    time: ["2026-12-28T11:45", "2026-12-28T12:00", "2026-12-28T12:15", "2026-12-28T12:30"],
    precipitation_probability: [10, 70, 55, 30],
    precipitation: [0, 0.3, 0.1, 0]
  },
  hourly: {
    time: hourlyTimes,
    temperature_2m: hourlyTimes.map((_, i) => 8 + (i % 24) / 10),
    apparent_temperature: hourlyTimes.map(() => 6),
    precipitation_probability: hourlyTimes.map((_, i) => (i === 12 ? 40 : 20)),
    weather_code: hourlyTimes.map(() => 3),
    visibility: hourlyTimes.map(() => 16000),
    uv_index: hourlyTimes.map((_, i) => (i === 12 ? 2 : 0)),
    is_day: hourlyTimes.map((_, i) => (i % 24 >= 8 && i % 24 < 16 ? 1 : 0)),
    wind_speed_10m: hourlyTimes.map(() => 12)
  },
  daily: {
    time: days,
    weather_code: [3, 61, 1, 0, 2, 3, 63],
    temperature_2m_max: [10.2, 9.1, 11.4, 12.0, 10.5, 8.8, 9.3],
    temperature_2m_min: [3.6, 4.2, 5.1, 2.8, 4.0, 3.1, 5.5],
    sunrise: days.map((d) => d + "T08:05"),
    sunset: days.map((d) => d + "T15:55"),
    uv_index_max: [2, 1, 2, 2, 1, 1, 1],
    precipitation_probability_max: [40, 80, 10, 0, 20, 30, 70]
  }
};

const airQuality = {
  current: {
    us_aqi: 42,
    pm10: 18,
    pm2_5: 9,
    ozone: 60,
    nitrogen_dioxide: 15,
    sulphur_dioxide: 2,
    carbon_monoxide: 180,
    alder_pollen: 5,
    birch_pollen: 10,
    grass_pollen: 25,
    mugwort_pollen: 0,
    olive_pollen: 0,
    ragweed_pollen: 0
  },
  hourly: {
    time: hourlyTimes,
    us_aqi: hourlyTimes.map((_, i) => 40 + (i % 24))
  }
};

const astronomy = {
  "moon/phases": {
    phasedata: [
      { year: 2027, month: 1, day: 6, phase: "Full Moon", time: "20:00" },
      { year: 2027, month: 1, day: 22, phase: "New Moon", time: "12:30" }
    ]
  },
  "eclipses/solar/year": {
    eclipses_in_year: [{ year: 2027, month: 2, day: 6, event: "Partial Solar Eclipse" }]
  },
  seasons: {
    data: [{ year: 2027, month: 3, day: 20, phenom: "Vernal Equinox", time: "12:00" }]
  }
};

const fetchCounts = { valhalla: 0, transit: 0 };
let transitFault = null;

function respond(url, options) {
  if (url.startsWith("https://api.open-meteo.com/v1/forecast")) return forecast;
  if (url === "https://valhalla1.openstreetmap.de/sources_to_targets") {
    fetchCounts.valhalla += 1;
    const body = JSON.parse((options && options.body) || "{}");
    const time = body.costing === "pedestrian" ? 1200 : 600;
    const row = body.targets.map(() => ({ time: time, distance: 1.5 }));
    return { sources_to_targets: [row] };
  }
  if (url.startsWith("https://api.transitous.org/api/v1/plan")) {
    fetchCounts.transit += 1;
    const now = Date.now();
    const iso = (ms) => new Date(ms).toISOString();
    if (transitFault === "long") {
      return { itineraries: [{ duration: 8 * 3600, startTime: iso(now + 7 * 3600 * 1000), endTime: iso(now + 8 * 3600 * 1000) }] };
    }
    if (transitFault === "late") {
      return { itineraries: [{ duration: 900, startTime: iso(now + 3 * 3600 * 1000), endTime: iso(now + 3 * 3600 * 1000 + 900 * 1000) }] };
    }
    return { itineraries: [{ duration: 900, startTime: iso(now + 2 * 60 * 1000), endTime: iso(now + 2 * 60 * 1000 + 900 * 1000) }] };
  }
  if (url.startsWith("https://overpass-api.de/")) {
    return {
      elements: [
        { lat: 51.5073, lon: -0.1278, tags: { amenity: "cafe", name: "Cafe Test", "name:fa": "کافه تست", opening_hours: "24/7" } },
        { lat: 51.509, lon: -0.128, tags: { amenity: "restaurant", name: "Museum Test", opening_hours: "24/7" } },
        { lat: 51.51, lon: -0.13, tags: { leisure: "park", name: "Park Test", opening_hours: "24/7" } },
        { lat: 51.512, lon: -0.124, tags: { tourism: "museum", name: "Library Test", opening_hours: "24/7" } }
      ]
    };
  }
  if (url.startsWith("https://air-quality-api.open-meteo.com/")) return airQuality;
  if (url.startsWith("https://archive-api.open-meteo.com/")) {
    return { daily: { time: ["2025-12-28"], temperature_2m_mean: [7.5] } };
  }
  if (url.startsWith("https://aa.usno.navy.mil/api/")) {
    const key = url.includes("moon/phases") ? "moon/phases" : url.includes("eclipses") ? "eclipses/solar/year" : "seasons";
    return astronomy[key];
  }
  if (url.startsWith("https://api.rainviewer.com/public/weather-maps.json")) {
    return {
      host: "https://tilecache.rainviewer.com",
      radar: {
        past: [
          { time: 1798661000, path: "/v2/radar/test-old" },
          { time: 1798662000, path: "/v2/radar/test" }
        ],
        nowcast: []
      }
    };
  }
  if (url.startsWith("https://api.bigdatacloud.net/data/reverse-geocode-client")) {
    return { city: "London", locality: "London", countryName: "United Kingdom", principalSubdivision: "England", countryCode: "GB" };
  }
  throw new Error("Unexpected request in smoke test: " + url);
}

/* ---------------------------------------------------------------------------
   Load the page
   ------------------------------------------------------------------------ */
const html = (await read("index.html")).replace(/<script\b[^>]*><\/script>/g, "");
const dom = new JSDOM(html, { url: "http://localhost:3000/", runScripts: "dangerously", pretendToBeVisual: true });
const { window } = dom;
const { document } = window;
const pageErrors = [];
window.addEventListener("error", (event) => pageErrors.push(event.message || String(event.error)));

window.fetch = async (url, options) => {
  const target = String(url);
  if (target.startsWith("https://api.transitous.org/") && transitFault === "http") {
    fetchCounts.transit += 1;
    return { ok: false, status: 429, json: async () => { throw new Error("rate limited"); } };
  }
  if (target.startsWith("https://api.transitous.org/") && transitFault === "network") {
    fetchCounts.transit += 1;
    throw new TypeError("Failed to fetch");
  }
  try {
    return { ok: true, status: 200, json: async () => respond(target, options) };
  } catch (error) {
    return { ok: false, status: 404, json: async () => { throw error; } };
  }
};

function runScript(code) {
  const script = document.createElement("script");
  script.textContent = code;
  document.body.appendChild(script);
}

runScript(await read("i18n.js"));
runScript(await read("core.js"));
runScript(await read("app.js"));

const text = (id) => document.getElementById(id).textContent.trim();
const msg = window.eval("t");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, label) {
  for (let i = 0; i < 500; i += 1) {
    if (check()) return;
    await sleep(20);
  }
  throw new Error("Timed out waiting for: " + label);
}

let checks = 0;
function expect(actual, expected, label) {
  assert.equal(actual, expected, label);
  checks += 1;
  console.log("ok  " + label);
}

/* ---------------------------------------------------------------------------
   Checks: the forecast, air quality, astronomy and history all render
   ------------------------------------------------------------------------ */
await waitFor(
  () => text("aqiValue") === "42" && document.querySelectorAll("#astroEvents .astro__item").length === 4 && !document.getElementById("historyLine").hidden,
  "all API data to render"
);

expect(text("placeName"), "London", "place name");
expect(document.title.includes("London") && /skylight/i.test(document.title), true, "document title");
expect(text("conditionText"), msg("wc3"), "condition matches the weather code");
expect(text("tempValue"), "8", "current temperature");
expect(text("tempUnit"), "C", "temperature unit");
expect(text("feelsLike"), "6°", "feels like");
expect(text("highTemp"), "10°", "daily high");
expect(text("lowTemp"), "4°", "daily low");
expect(text("humidityValue"), "78%", "humidity");
expect(text("windValue"), "12 km/h", "wind speed");
expect(/SW/.test(text("windSub")) && text("windSub").includes("22 km/h"), true, "wind direction and gusts");
expect(text("rainValue"), "70%", "rain chance uses the 15-minute data");
expect(text("rainSub"), msg("rainingNow"), "rain card says it is raining now");
expect(text("radarNow"), msg("rainHere"), "radar says rain is over the spot now");
expect(text("cloudValue"), "85%", "cloud cover");
expect(text("uvValue"), "2", "UV index");
expect(text("pressureValue"), "1018", "pressure");
expect(text("visValue"), "16", "visibility");
expect(text("visUnit"), "km", "visibility unit");
expect(text("aqiValue"), "42", "air quality");
expect(text("nowcast"), "Rain likely in the next hour (70% chance).", "rain nowcast text");
expect(text("aqiSub"), msg("aqiGood"), "air quality label");
expect(text("pollenValue"), "40", "pollen total");
expect(text("pollenSub").includes(msg("pollenGrass")) && text("pollenSub").includes("25"), true, "pollen top species and count");
const history = document.getElementById("historyLine").textContent.trim();
expect(/\+?0\.9\s*°/.test(history) && history.includes("8°") && /last year/i.test(history), true, "history line");
expect(text("sunriseTime"), "08:05", "sunrise");
expect(text("sunsetTime"), "15:55", "sunset");
expect(/7h\s*50m/.test(text("daylightLength")), true, "daylight length");
const moonNames = ["moonNew", "moonWaxingCrescent", "moonFirstQuarter", "moonWaxingGibbous", "moonFull", "moonWaningGibbous", "moonLastQuarter", "moonWaningCrescent"].map((key) => msg(key));
expect(moonNames.some((name) => text("moonPhase").includes(name)) && /\d+\s*%/.test(text("moonPhase")), true, "moon phase and illumination");

expect(document.querySelectorAll("#dailyList .day").length, 7, "seven-day forecast rows");
expect(document.querySelectorAll("#hourlyChart svg").length, 1, "hourly chart drawn");
expect(document.querySelectorAll("#sunArc svg").length, 1, "sun arc drawn");
expect(document.querySelectorAll("#astroEvents .astro__item").length, 4, "astronomy events");

const astro = text("astroEvents");
expect(/full moon/i.test(astro) && astro.includes("6 Jan"), true, "full moon event");
expect(/new moon/i.test(astro) && astro.includes("22 Jan"), true, "new moon event");
expect(/partial solar eclipse/i.test(astro) && astro.includes("6 February 2027"), true, "solar eclipse event");
expect(/vernal equinox/i.test(astro) && astro.includes("20 Mar"), true, "season event");

const clock = document.getElementById("localClock").textContent;
expect(/^\d{2}:\d{2}:\d{2}$/.test(clock), true, "big clock uses 24-hour format");
expect(/(am|pm)/i.test(text("localTime")), true, "small clock uses 12-hour AM/PM format");

await waitFor(() => document.querySelector("#radarTiles .radar__tile--radar"), "radar map tiles");
const radarBase = document.querySelector("#radarTiles .radar__tile");
expect(radarBase.getAttribute("src").startsWith("https://tile.openstreetmap.org/8/"), true, "radar base map uses local OpenStreetMap tiles");
const radarOverlay = document.querySelector("#radarTiles .radar__tile--radar").getAttribute("src");
expect(radarOverlay.startsWith("https://tilecache.rainviewer.com/v2/radar/test/256/7/"), true, "radar overlay uses the latest RainViewer frame");
expect(text("radarLabel"), "London", "radar map labels the city");
expect(document.getElementById("radarLink").tagName, "BUTTON", "full-screen control is a button");

/* ---------------------------------------------------------------------------
   Checks: unit toggles re-render the page
   ------------------------------------------------------------------------ */
document.querySelector('#unitToggle button[data-unit="f"]').click();
expect(text("tempValue"), "47", "temperature switches to Fahrenheit");
expect(text("tempUnit"), "F", "Fahrenheit label");

document.querySelector('#windUnitToggle button[data-wind="mph"]').click();
expect(text("windValue"), "8 mph", "wind switches to mph");
expect(/SW/.test(text("windSub")) && text("windSub").includes("14 mph"), true, "gusts switch to mph");

document.querySelector('#visUnitToggle button[data-vis="mi"]').click();
expect(text("visValue"), "9.9", "visibility switches to miles");
expect(text("visUnit"), "mi", "visibility label switches to miles");

document.querySelector('#themeBtn').click();
expect(document.documentElement.getAttribute("data-theme"), "light", "theme toggle switches to light");

document.querySelector('#hourlyRangeToggle button[data-hours="48"]').click();
expect(text("hourlyTitle").includes("48") && text("hourlyTitle") === msg("nextHours", { n: 48 }), true, "hourly range switches to 48h");

/* ---------------------------------------------------------------------------
   Checks: language switch updates the page and right-to-left direction
   ------------------------------------------------------------------------ */
const langSelect = document.getElementById("langSelect");
expect(langSelect.options.length, 17, "seventeen languages offered");
const messages = window.eval("MESSAGES");
const enKeys = Object.keys(messages.en);
const complete = Object.keys(messages).every((code) => enKeys.every((key) => typeof messages[code][key] === "string" && messages[code][key].length > 0));
expect(complete, true, "every language has every message");
langSelect.value = "es";
langSelect.dispatchEvent(new window.Event("change"));
expect(document.documentElement.lang, "es", "page language set to Spanish");
expect(document.documentElement.dir, "ltr", "Spanish reads left to right");
expect(text("humidityValue"), "78%", "values stay after language switch");
expect(text("tempUnit"), "F", "selected unit stays after language switch");
expect(text("uvSub").includes("2"), true, "localized UV line keeps its number");

document.querySelector('#unitToggle button[data-unit="c"]').click();
langSelect.value = "ar";
langSelect.dispatchEvent(new window.Event("change"));
expect(document.documentElement.lang, "ar", "page language set to Arabic");
expect(document.documentElement.dir, "rtl", "Arabic reads right to left");

langSelect.value = "fa";
langSelect.dispatchEvent(new window.Event("change"));
expect(document.documentElement.dir, "rtl", "Farsi reads right to left");
expect(text("placeName"), "London", "place name stays after switching to Farsi");
expect(text("windSub").includes(msg("dirSW")) && !text("windSub").includes("SW"), true, "Farsi wind direction uses Farsi compass words");

langSelect.value = "ja";
langSelect.dispatchEvent(new window.Event("change"));
expect(document.documentElement.lang, "ja", "page language set to Japanese");
expect(document.documentElement.dir, "ltr", "Japanese reads left to right");
expect(text("humidityValue"), "78%", "values stay after switching to Japanese");
expect(text("windSub").includes(msg("dirSW")) && text("windSub").includes("南西"), true, "Japanese wind direction uses Japanese compass words");

langSelect.value = "pl";
langSelect.dispatchEvent(new window.Event("change"));
expect(text("tempUnit"), "C", "Celsius label stays after switching to Polish");

/* Unknown astronomy values fall back to clear, translated names */
langSelect.value = "de";
langSelect.dispatchEvent(new window.Event("change"));
const deNewMoon = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date("2027-01-22T12:30:00Z"));
expect(text("astroEvents").includes(deNewMoon), true, "astronomy dates follow the language");
expect(window.eval("seasonKey('Perihelion')"), "seasonPerihelion", "perihelion maps to its message key");
expect(window.eval("seasonKey('Aphelion')"), "seasonAphelion", "aphelion maps to its message key");
expect(window.eval("seasonKey('Some New Event')"), "", "unknown season maps to an empty key");
expect(window.eval("eclipseKey('Unusual Solar Event')"), "", "unknown eclipse maps to an empty key");

astronomy.seasons.data = [{ year: 2027, month: 1, day: 3, phenom: "Perihelion", time: "12:00" }];
document.getElementById("refreshBtn").click();
await waitFor(() => text("astroEvents").includes(msg("seasonPerihelion")), "translated perihelion event");
expect(/perihelion/i.test(text("astroEvents")), false, "perihelion shows with no English text in German");

astronomy.seasons.data = [{ year: 2027, month: 1, day: 4, phenom: "Brand New Event", time: "12:00" }];
astronomy["eclipses/solar/year"].eclipses_in_year = [{ year: 2027, month: 2, day: 6, event: "Unusual Solar Event" }];
document.getElementById("refreshBtn").click();
await waitFor(() => text("astroEvents").includes(msg("astroEvent")) && text("astroEvents").includes(msg("eclipseOther")), "fallback names for unknown astronomy values");
expect(text("astroEvents").includes("Brand New Event") || text("astroEvents").includes("Unusual Solar Event"), false, "unknown astronomy values do not show raw English");

/* Routing times replace the distance estimate when the service answers */
const routed = await window.eval('routingTimes({ latitude: 51.5, longitude: -0.1 }, [{ lat: 51.51, lon: -0.09 }, { lat: 51.52, lon: -0.08 }])');
expect(routed.walk[0], 1200, "walking route time comes from the routing API");
expect(routed.car[1], 600, "car route time comes from the routing API");
expect(routed.bus, undefined, "road routing does not ask for a bus time");
expect(fetchCounts.valhalla, 4, "road times use one request per mode");
await window.eval('routingTimes({ latitude: 51.5, longitude: -0.1 }, [{ lat: 51.51, lon: -0.09 }, { lat: 51.52, lon: -0.08 }])');
expect(fetchCounts.valhalla, 4, "a repeated road request uses the short cache");

/* Real bus trips come from timetable data */
const busList = await window.eval('transitTimes({ latitude: 51.5, longitude: -0.1 }, [{ lat: 51.51, lon: -0.09 }, { lat: 51.52, lon: -0.08 }])');
expect(busList[0], 900, "bus trip time comes from timetable data");
expect(fetchCounts.transit, 2, "bus times use one request per place");
const transitAfter = fetchCounts.transit;
await window.eval('transitTimes({ latitude: 51.5, longitude: -0.1 }, [{ lat: 51.51, lon: -0.09 }, { lat: 51.52, lon: -0.08 }])');
expect(fetchCounts.transit, transitAfter, "a repeated bus request uses the short cache");
expect(window.eval('transitAdjusted(900, "normal")'), 15, "normal weather keeps the bus trip time");
expect(window.eval('transitAdjusted(900, "rain")'), 18, "rain slows the bus trip time");
expect(window.eval('transitAdjusted(900, "snow")'), 23, "snow slows the bus trip time");

const chipsHtml = window.eval('travelChipsHtml({ walk: 5, bike: 3, moto: 3, car: 3, bus: 7 }, { walk: true, bike: true })');
expect((chipsHtml.match(/is-estimate/g) || []).length, 3, "times without a route are marked as estimates");
expect(chipsHtml.includes("≈"), true, "estimate chips show the ≈ mark");

const arrival = await window.eval('JSON.stringify(rainArrival({ current: { time: "2026-12-28T12:00", precipitation: 0 }, minutely_15: { time: ["2026-12-28T12:00", "2026-12-28T12:15", "2026-12-28T12:30"], precipitation: [0, 0.4, 0], precipitation_probability: [10, 80, 20] } }))');
expect(arrival, JSON.stringify({ state: "soon", minutes: 15 }), "rain arrival reads the 15-minute data");
expect(window.eval('weatherAdjusted(10, "walk", "normal")'), 10, "normal weather keeps the route time");
expect(window.eval('weatherAdjusted(10, "walk", "rain")'), 11, "rain slows the walking route time");
expect(window.eval('weatherAdjusted(10, "walk", "snow")'), 15, "snow slows the walking route time");

/* Exact spots and places: reasons, real bus times, leave-by hint, Farsi order */
langSelect.value = "en";
langSelect.dispatchEvent(new window.Event("change"));
document.getElementById("exactBtn").click();
await waitFor(
  () => document.querySelectorAll("#exactGrid .exact-spot").length === 5 && document.querySelectorAll("#placesList .place-item").length >= 3,
  "exact spots and places to load"
);
await waitFor(() => {
  const chips = document.querySelectorAll("#placesList .place-item .travel-chip");
  return chips.length >= 10 && !chips[0].classList.contains("is-estimate") && !chips[4].classList.contains("is-estimate") &&
    document.querySelectorAll("#exactGrid .travel-chip.is-estimate").length === 0;
}, "routed times and bus times on places and spots");

const firstPlace = document.querySelector("#placesList .place-item");
expect(document.querySelectorAll("#placesList .place-item").length, 4, "recommended places render");
expect(firstPlace.querySelector(".place-item__why").textContent.trim().length > 0, true, "each place shows why it was picked");
expect(firstPlace.querySelectorAll(".travel-chip")[0].classList.contains("is-estimate"), false, "walking chip shows the routed time");
const busChip = firstPlace.querySelectorAll(".travel-chip")[4];
expect(busChip.classList.contains("is-estimate"), false, "real bus time replaces the estimate");
expect(busChip.textContent.includes(msg("travelMin", { n: 15 })), true, "bus chip shows the timetable time");
expect(text("placesSummary").includes(msg("travelEstimateNote")), true, "summary explains the ≈ mark");

expect(document.querySelector("#exactGrid .exact-spot__when"), null, "no leave hint while it rains now");
// Paris is passed as an extra argument to catch a double time-zone offset:
// the hint must keep the local wall-clock time, not add the place offset.
const rainText = await window.eval('leaveTextFor({ walk: 5 }, { event: "rain", time: Date.parse("2026-12-28T12:15:00Z"), now: Date.parse("2026-12-28T12:00:00Z") }, "Europe/Paris")');
expect(rainText, msg("leaveBefore", { time: "12:10", event: msg("eventRain") }), "leave-by hint counts the walk back from the rain");
const sunsetPlan = await window.eval('JSON.stringify(leavePlan({ current: { time: "2026-12-28T12:00" }, daily: { sunset: ["2026-12-28T15:55"] } }))');
expect(JSON.parse(sunsetPlan).event, "sunset", "leave plan uses sunset when no rain is coming");
const sunsetText = await window.eval('leaveTextFor({ walk: 20 }, leavePlan({ current: { time: "2026-12-28T12:00" }, daily: { sunset: ["2026-12-28T15:55"] } }), "Europe/Paris")');
expect(sunsetText, msg("leaveBefore", { time: "15:35", event: msg("eventSunset") }), "leave-by hint before sunset uses the walking time");
expect(document.querySelectorAll("#exactGrid .exact-spot .travel-chip.is-estimate").length, 0, "spot cards show real times for all modes");

langSelect.value = "fa";
langSelect.dispatchEvent(new window.Event("change"));
await waitFor(() => document.getElementById("placesList").textContent.includes("کافه تست"), "Farsi place names");
expect(document.getElementById("placeName").getAttribute("dir"), "auto", "city name keeps automatic direction");
expect(document.getElementById("radarLabel").getAttribute("dir"), "auto", "radar label keeps automatic direction");
const faPlace = Array.from(document.querySelectorAll("#placesList .place-item strong")).find((node) => node.textContent === "کافه تست");
expect(Boolean(faPlace), true, "Farsi place name uses the name:fa tag");
expect(faPlace.getAttribute("dir"), "auto", "Farsi place name is marked for automatic direction");
const faMain = faPlace.closest(".place-item__main");
const distSpan = faMain.querySelector(".nowrap");
expect(distSpan.getAttribute("dir"), "ltr", "distance unit stays left to right in Farsi");
expect(/^\d+\.\d km$/.test(distSpan.textContent), true, "distance text keeps its number order in Farsi");
const hoursNode = faPlace.closest(".place-item").querySelector(".place-item__hours bdi");
expect(Boolean(hoursNode) && hoursNode.getAttribute("dir"), "auto", "opening hours are isolated for right-to-left text");

/* Keyboard and screen reader support */
const nameless = Array.from(document.querySelectorAll("button")).filter(
  (button) => !(button.getAttribute("aria-label") || "").trim() && !button.textContent.trim()
);
expect(nameless.length, 0, "every button has a name for screen readers");
expect(document.getElementById("radarMap").getAttribute("role"), "group", "radar map is a group so its buttons stay reachable");
expect(document.getElementById("radarMap").getAttribute("tabindex"), "0", "radar map can take keyboard focus");
const lonBefore = window.eval("radar.center.lon");
const keyEvent = new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true });
document.getElementById("radarMap").dispatchEvent(keyEvent);
expect(window.eval("radar.center.lon") > lonBefore, true, "arrow key moves the radar map");

/* Long night bus trips (the first morning bus) are not used as trip times */
transitFault = "long";
const longTrip = await window.eval('transitTimes({ latitude: 52.52, longitude: 13.4 }, [{ lat: 52.53, lon: 13.41 }])');
expect(longTrip, null, "a first-morning bus trip of many hours gives no bus time");
transitFault = "late";
const lateTrip = await window.eval('transitTimes({ latitude: 52.52, longitude: 13.4 }, [{ lat: 52.53, lon: 13.41 }])');
expect(lateTrip, null, "a first bus more than an hour away gives no bus time");
expect(window.eval('transitAdjusted(8 * 3600, "normal")'), null, "a long bus trip is not turned into chip minutes");
const longChip = JSON.parse(window.eval('JSON.stringify((function () { var p = { travel: { walk: 5, bus: 7 }, travelRouted: {} }; applyTransitTimes([p], [8 * 3600], "normal"); return p; })())'));
expect(longChip.travel.bus, 7, "a long bus trip leaves the ≈ estimate on the card");
expect(longChip.travelRouted.bus === true, false, "a long bus trip is not marked as a real bus time");

/* When the timetable service fails, bus times stay as ≈ estimates */
transitFault = "http";
const failedLimit = await window.eval('transitTimes({ latitude: 48.85, longitude: 2.35 }, [{ lat: 48.86, lon: 2.36 }, { lat: 48.87, lon: 2.37 }])');
expect(failedLimit, null, "a rate-limited timetable request gives no bus time");
transitFault = "network";
const failedNet = await window.eval('transitTimes({ latitude: 48.85, longitude: 2.35 }, [{ lat: 48.86, lon: 2.36 }, { lat: 48.87, lon: 2.37 }])');
expect(failedNet, null, "a failed timetable request gives no bus time");

langSelect.value = "en";
langSelect.dispatchEvent(new window.Event("change"));
transitFault = "http";
const transitBefore = fetchCounts.transit;
await window.eval('loadWeather({ name: "Paris", country: "France", country_code: "FR", admin1: "Ile-de-France", latitude: 48.8566, longitude: 2.3522 })');
await waitFor(() => text("placeName") === "Paris", "Paris weather to load");
document.getElementById("exactBtn").click();
await waitFor(
  () => document.querySelectorAll("#exactGrid .exact-spot").length === 5 && document.querySelectorAll("#placesList .place-item").length === 4,
  "spots and places to load while the timetable service is rate limited"
);
await waitFor(() => fetchCounts.transit >= transitBefore + 9, "all rate-limited timetable requests to finish");
await sleep(100);
const failedSpotBus = Array.from(document.querySelectorAll("#exactGrid .exact-spot")).map((card) => card.querySelectorAll(".travel-chip")[4]);
const failedPlaceBus = Array.from(document.querySelectorAll("#placesList .place-item")).map((card) => card.querySelectorAll(".travel-chip")[4]);
expect(failedSpotBus.length, 5, "spot cards still render when the timetable service fails");
expect(failedSpotBus.every((chip) => chip.classList.contains("is-estimate") && chip.textContent.includes("≈")), true, "spot bus chips fall back to the ≈ estimate on a timetable error");
expect(failedPlaceBus.every((chip) => chip.classList.contains("is-estimate") && chip.textContent.includes("≈")), true, "place bus chips fall back to the ≈ estimate on a timetable error");
expect(document.querySelectorAll("#placesList .place-item .travel-chip.is-estimate").length, 4, "only the bus chips stay as estimates in the places list");
expect(window.eval('state.exactStatus + "/" + state.placesStatus'), "ready/ready", "spots and places keep their ready state");
expect(text("placesSummary").includes(msg("travelEstimateNote")), true, "summary still explains the ≈ mark");
expect(pageErrors.length, 0, "no page errors when the timetable service fails");

const swCode = await read("sw.js");
expect(!/open-meteo|rainviewer|valhalla|transitous|bigdatacloud|overpass/i.test(swCode), true, "service worker leaves weather and route data uncached");
expect(/req\.mode === 'navigate'/.test(swCode), true, "service worker uses network-first navigation");
expect(/caches\.match\(INDEX_URL\)/.test(swCode), true, "service worker falls back to the cached app shell");
expect(swCode.includes("APP_SHELL") && swCode.includes("'./index.html'"), true, "service worker caches the app shell");

/* ---------------------------------------------------------------------------
   Notification logic: severe weather creates one browser notification
   ------------------------------------------------------------------------ */
class FakeNotification {
  constructor(title, options) {
    window.__notifications.push({ title: title, body: options && options.body });
  }
  static permission = "granted";
  static requestPermission() { return Promise.resolve("granted"); }
}
window.Notification = FakeNotification;
window.__notifications = [];
window.localStorage.removeItem("skylight-last-notify");
const alertWeather = JSON.parse(JSON.stringify(forecast));
alertWeather.current.weather_code = 95;
alertWeather.current.precipitation = 6;
alertWeather.current.wind_speed_10m = 45;
alertWeather.current.temperature_2m = 36;
const alertAir = { us_aqi: 180 };
await window.eval(`maybeNotify(${JSON.stringify(alertWeather)}, ${JSON.stringify(alertAir)})`);
expect(window.__notifications.length, 1, "notification logic creates a severe weather alert");
expect(window.__notifications[0].body.includes("Thunderstorms"), true, "notification lists thunderstorms");
await window.eval(`maybeNotify(${JSON.stringify(alertWeather)}, ${JSON.stringify(alertAir)})`);
expect(window.__notifications.length, 1, "notification logic does not repeat the same alert");

/* ---------------------------------------------------------------------------
   Freshness text: the updated time is shown after data loads
   ------------------------------------------------------------------------ */
window.eval("updateDataStatus()");
expect(text("dataStatus").startsWith("Updated "), true, "freshness text shows the update time");

/* ---------------------------------------------------------------------------
   Offline reload: a saved forecast is shown when the network is unavailable
   ------------------------------------------------------------------------ */
const offlineHtml = (await read("index.html")).replace(/<script\b[^>]*><\/script>/g, "");
const offlineDom = new JSDOM(offlineHtml, { url: "http://localhost:3000/", runScripts: "dangerously", pretendToBeVisual: true });
const { window: offlineWindow } = offlineDom;
const offlineDocument = offlineWindow.document;
const offlineErrors = [];
offlineWindow.addEventListener("error", (event) => offlineErrors.push(event.message || String(event.error)));
offlineWindow.fetch = async () => { throw new TypeError("Failed to fetch"); };
const offlinePlace = { name: "Paris", country: "France", country_code: "FR", admin1: "Ile-de-France", latitude: 48.8566, longitude: 2.3522 };
offlineWindow.localStorage.setItem("skylight.place.v1", JSON.stringify(offlinePlace));
offlineWindow.localStorage.setItem("skylight.lastWeather.v1", JSON.stringify({
  place: offlinePlace,
  weather: forecast,
  air: airQuality,
  airHourly: airQuality.hourly,
  savedAt: Date.now()
}));
function runOfflineScript(code) {
  const script = offlineDocument.createElement("script");
  script.textContent = code;
  offlineDocument.body.appendChild(script);
}
runOfflineScript(await read("i18n.js"));
runOfflineScript(await read("core.js"));
runOfflineScript(await read("app.js"));
for (let i = 0; i < 500; i += 1) {
  if (offlineDocument.getElementById("placeName") && offlineDocument.getElementById("placeName").textContent.trim() === "Paris") break;
  await new Promise((resolve) => setTimeout(resolve, 10));
}
const offlineText = (id) => offlineDocument.getElementById(id).textContent.trim();
expect(offlineText("placeName"), "Paris", "offline reload shows the saved city");
expect(offlineText("tempValue"), "8", "offline reload shows the saved temperature");
expect(offlineDocument.getElementById("offlineBanner").hidden, false, "offline reload shows the saved-weather banner");
const savedOffline = JSON.parse(offlineWindow.localStorage.getItem("skylight.lastWeather.v1"));
expect(JSON.stringify(Object.keys(savedOffline).sort()), JSON.stringify(["air", "airHourly", "place", "savedAt", "weather"]), "offline cache stores only forecast and air data");
expect(offlineErrors.length, 0, "no page errors on an offline reload");
offlineDom.window.close();

/* ---------------------------------------------------------------------------
   Favorite cache: saved city keeps forecast and air data
   ------------------------------------------------------------------------ */
await waitFor(() => window.eval('!!state.air'), "air quality to load for favorite cache");
window.localStorage.removeItem("skylight.favorites.v1");
window.eval("saveFavorite()");
const favoriteRaw = window.localStorage.getItem("skylight.favorites.v1");
const favorites = JSON.parse(favoriteRaw || "[]");
expect(favorites.length, 1, "favorite cache test saves the city");
expect(favorites[0].cached && favorites[0].cached.weather && favorites[0].cached.weather.current ? favorites[0].cached.weather.current.temperature_2m : null, 8.4, "favorite cache keeps forecast data");
expect(favorites[0].cached && favorites[0].cached.air ? favorites[0].cached.air.us_aqi : null, 42, "favorite cache keeps air data");

/* ---------------------------------------------------------------------------
   Favorite cache updates after air quality loads
   ------------------------------------------------------------------------ */
window.localStorage.removeItem("skylight.favorites.v1");
window.eval("state.air = null; saveFavorite();");
const favoriteBeforeAir = JSON.parse(window.localStorage.getItem("skylight.favorites.v1") || "[]");
expect(favoriteBeforeAir.length, 1, "favorite saved before air quality loads");
expect(favoriteBeforeAir[0].cached && favoriteBeforeAir[0].cached.air ? favoriteBeforeAir[0].cached.air.us_aqi : null, null, "favorite saved before air has no air data");
window.eval("fetchAirQuality(state.place, state.requestId);");
await waitFor(() => {
  const list = JSON.parse(window.localStorage.getItem("skylight.favorites.v1") || "[]");
  return list.length === 1 && list[0].cached && !!list[0].cached.air;
}, "favorite cache to update after air quality loads");
const favoriteAfterAir = JSON.parse(window.localStorage.getItem("skylight.favorites.v1") || "[]");
expect(favoriteAfterAir[0].cached.air.us_aqi, 42, "favorite cache updates after air quality loads");

window.close();
console.log("\n" + checks + " smoke checks passed.");
