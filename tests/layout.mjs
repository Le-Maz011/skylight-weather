/* Layout test: load the real page in Chromium at desktop, tablet and phone
   widths with fixed API data, then check that cards fit without horizontal
   overflow. No network access is used. */

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = fileURLToPath(new URL("../", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ttf": "font/ttf"
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    let path = normalize(decodeURIComponent(url.pathname));
    if (path === "/" || path === "\\") path = "/index.html";
    const file = join(root, path);
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch (error) {
    res.writeHead(404);
    res.end("not found");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;

const hours = Array.from({ length: 48 }, (_, i) => {
  const day = i < 24 ? "2026-12-28" : "2026-12-29";
  return day + "T" + String(i % 24).padStart(2, "0") + ":00";
});
const days = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"];
const forecast = {
  timezone: "Europe/London",
  utc_offset_seconds: 0,
  current: {
    time: "2026-12-28T12:00", temperature_2m: 8.4, relative_humidity_2m: 78,
    apparent_temperature: 6.2, is_day: 1, weather_code: 3, cloud_cover: 85,
    pressure_msl: 1018.4, wind_speed_10m: 12.4, wind_direction_10m: 225,
    wind_gusts_10m: 22.3, visibility: 16000, precipitation: 0.3, rain: 0.3, showers: 0
  },
  minutely_15: {
    time: ["2026-12-28T11:45", "2026-12-28T12:00", "2026-12-28T12:15", "2026-12-28T12:30"],
    precipitation_probability: [10, 70, 55, 30],
    precipitation: [0, 0.3, 0.1, 0]
  },
  hourly: {
    time: hours,
    temperature_2m: hours.map((_, i) => 8 + (i % 24) / 10),
    apparent_temperature: hours.map(() => 6),
    precipitation_probability: hours.map((_, i) => (i === 12 ? 40 : 20)),
    weather_code: hours.map(() => 3),
    visibility: hours.map(() => 16000),
    uv_index: hours.map((_, i) => (i === 12 ? 2 : 0)),
    is_day: hours.map((_, i) => (i % 24 >= 8 && i % 24 < 16 ? 1 : 0)),
    wind_speed_10m: hours.map(() => 12)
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
    us_aqi: 42, pm10: 18, pm2_5: 9, ozone: 60, nitrogen_dioxide: 15,
    sulphur_dioxide: 2, carbon_monoxide: 180, alder_pollen: 5, birch_pollen: 10,
    grass_pollen: 25, mugwort_pollen: 0, olive_pollen: 0, ragweed_pollen: 0
  },
  hourly: { time: hours, us_aqi: hours.map((_, i) => 40 + (i % 24)) }
};

const browser = await chromium.launch();
let failed = 0;
const pass = (name) => console.log("ok - " + name);
const check = (value, name, detail) => {
  try {
    assert.ok(value, detail || name);
    pass(name);
  } catch (error) {
    failed += 1;
    console.log("not ok - " + name + (detail ? " (" + detail + ")" : ""));
  }
};

async function openAt(width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url.startsWith(baseUrl)) return route.continue();
    if (url.startsWith("https://api.open-meteo.com/v1/forecast")) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(forecast) });
    }
    if (url.startsWith("https://air-quality-api.open-meteo.com/")) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(airQuality) });
    }
    if (url.startsWith("https://api.rainviewer.com/public/weather-maps.json")) {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ host: "https://tilecache.rainviewer.com", radar: { past: [], nowcast: [] } }) });
    }
    return route.abort();
  });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#dashboard:not([hidden]) #dailyList .day", { timeout: 15000 });
  await page.waitForFunction(() => {
    const status = document.getElementById("dataStatus");
    return status && status.textContent.trim().length > 0;
  }, { timeout: 15000 });
  return { context, page };
}

async function metrics(page) {
  return page.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const cards = Array.from(document.querySelectorAll(".metrics > .metric")).map((node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, width: r.width };
    });
    return {
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      forecast: rect(".forecast"),
      radar: rect(".lower > .radar"),
      details: rect(".details"),
      metricsBox: rect(".metrics"),
      cards
    };
  });
}

const near = (a, b, tolerance = 3) => Math.abs(a - b) <= tolerance;

for (const size of [
  { name: "desktop 1440px", width: 1440, height: 1000, sideBySide: true },
  { name: "tablet 820px", width: 820, height: 1000, sideBySide: false },
  { name: "phone 390px", width: 390, height: 844, sideBySide: false }
]) {
  const { context, page } = await openAt(size.width, size.height);
  const box = await metrics(page);
  const label = size.name;

  check(box.scrollWidth <= box.viewport + 1, label + ": page has no horizontal overflow",
    "scrollWidth " + box.scrollWidth + " > viewport " + box.viewport);
  check(box.bodyScrollWidth <= box.viewport + 1, label + ": body has no horizontal overflow",
    "body scrollWidth " + box.bodyScrollWidth + " > viewport " + box.viewport);

  check(box.forecast && box.radar && box.details, label + ": forecast, radar and details cards render");
  if (size.sideBySide) {
    check(box.forecast && box.radar && near(box.forecast.top, box.radar.top, 5) &&
      (box.forecast.right <= box.radar.left + 3 || box.radar.right <= box.forecast.left + 3),
      label + ": forecast and radar cards sit side by side");
    check(box.forecast && box.radar && box.forecast.width > 250 && box.radar.width > 200,
      label + ": side-by-side cards keep usable widths");
  } else {
    check(box.forecast && box.radar &&
      (box.radar.top >= box.forecast.bottom - 3 || box.forecast.top >= box.radar.bottom - 3),
      label + ": forecast and radar cards stack in one column");
    check(box.forecast && box.forecast.right <= box.viewport + 1 && box.radar.right <= box.viewport + 1,
      label + ": stacked cards fit inside the viewport");
  }
  check(box.details && box.forecast && box.details.left <= box.forecast.left + 3 && box.details.right >= box.forecast.right - 3,
    label + ": details card spans the full content width");

  check(box.cards.length === 5, label + ": five metric cards render");
  if (size.sideBySide) {
    check(box.cards.length === 5 && near(box.cards[0].top, box.cards[1].top) && near(box.cards[1].top, box.cards[2].top),
      label + ": first three metrics share one row");
    check(box.cards.length === 5 && near(box.cards[3].top, box.cards[4].top) && box.cards[3].top > box.cards[0].top,
      label + ": last two metrics share the next row");
    check(box.cards.length === 5 && box.cards[0].width > 150 && box.cards[1].width > 150 && box.cards[2].width > 150,
      label + ": metric cards keep usable widths");
  } else {
    check(box.cards.length === 5 && near(box.cards[0].top, box.cards[1].top) && near(box.cards[2].top, box.cards[3].top),
      label + ": metrics use two columns on smaller screens");
    check(box.cards.length === 5 && near(box.cards[4].left, box.metricsBox.left) && near(box.cards[4].right, box.metricsBox.right),
      label + ": pollen card spans the full metrics row");
  }

  console.log("  " + label + ": scrollWidth " + box.scrollWidth + ", forecast " + Math.round(box.forecast.width) +
    "px, radar " + Math.round(box.radar.width) + "px");
  await context.close();
}

await browser.close();
await new Promise((resolve) => server.close(resolve));

if (failed) {
  console.error(failed + " layout check(s) failed");
  process.exit(1);
}
console.log("layout checks passed");
