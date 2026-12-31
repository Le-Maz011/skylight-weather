# Skylight

[![Tests status](https://github.com/Le-Maz011/skylight-weather/actions/workflows/test.yml/badge.svg)](https://github.com/Le-Maz011/skylight-weather/actions/workflows/test.yml)

**A live weather almanac built with plain HTML, CSS and JavaScript.**

Skylight turns live forecast data into one clear page, styled like a small printed almanac: warm paper panels, dark ink type, a big round window into the sky, oversized serif temperatures and small monospace labels. The whole palette and the sky window change with the real weather. I built it when I was 15, to show what I could make from scratch, with no frameworks and no build step.

**[Open the live app](https://le-maz011.github.io/skylight-weather/)**

![Skylight weather almanac in clear daytime weather](preview.webp)

*The top of the page in clear daytime weather (Cairo). The screenshot uses real forecast data; the live page has the same design, plus the 24-hour chart, seven-day forecast and sky details below.*

## What it does

- **Live conditions** for any city: temperature, what it feels like, daily high and low, a short plain-English summary, humidity, wind, rain chance and cloud cover.
- **A porthole into the sky**: a round, framed live scene with a sun or moon, clouds, rain, snow, fog or lightning that matches the current conditions and time of day.
- **A weather almanac look**: each weather theme sets its own paper, ink, background, accent and hero colours. Clear days are warm paper and cobalt; clear nights are navy ink with cream type; rain and storms turn the page slate and violet.
- **City search with autocomplete**: type two letters, pick a result, and the page updates. Arrow keys, Enter and Escape work too.
- **Use my location**: one button uses the browser's location and turns the coordinates into a place name.
- **A 24-hour chart** drawn with SVG: a smooth temperature curve plus rain-chance bars, built from live hourly data and coloured to match the active theme.
- **A 7-day forecast** with enamel-style weather icons, rain chance and temperature-range bars scaled to the week.
- **Sun and atmosphere details**: an animated sun-path arc, daylight length, UV index, pressure, visibility and US air quality index.
- **A bigger live clock** with seconds, updating every second, shown in the city's own time zone.
- **Air-quality activity guide**: tells you at a glance whether the air is good enough for walking, running or cycling, children and older adults and outdoor sport, using US AQI plus PM2.5, PM10, ozone, NO₂, SO₂ and CO.
- **Exact local spots**: a button labelled **Exact** loads five nearby on-point spots, each with its own weather, humidity, wind and air quality, plus a district name from reverse geocoding. Weather and air can change from street to street, so this shows the differences instead of one city-wide number.
- **Places to go**: with the exact spots, Skylight suggests 3 to 10 nearby cafes, restaurants, parks, museums, libraries and attractions from OpenStreetMap within 1.5 km. The list changes with the current weather, time of day and air quality. Cafes and other venues that are closed now are left out, each place shows its opening hours and open or closed status and a short reason why it was picked (close by, good in this weather, or good to be outside now), and there are no suggestions when fewer than three good open places are nearby or when the air quality is very poor.
- **Travel times**: each exact spot card and each recommended place shows a trip time from the selected location by walking, bike, motorbike, car and bus. Walk, bike, motorbike and car use real roads from OpenStreetMap data, get longer in rain or snow, and bus uses real timetable trips where local timetable data exists. A trip over two hours, or a first bus more than an hour away (such as the first morning bus at night), is not used. A time without real data shows a `≈` mark and comes from a distance estimate. Each exact spot also says when to leave to get there before the next rain or before sunset.
- **Weather alerts**: shows a notice when conditions are extreme: very hot, very cold, high wind, heavy rain, thunderstorms, poor air quality, high UV, fog or snow.
- **Clothing suggestions**: a short note on what to wear, based on temperature, rain, wind, UV and air quality.
- **Best outdoor time**: scans the next 24 hours and points to the most pleasant hour, combining temperature, rain, wind, UV and air quality.
- **Moon phase**: shows the current moon phase and illumination, computed from the date.
- **Hourly AQI forecast**: a 24-hour chart of air quality with colour-coded levels and a plain-English summary.
- **Favourites**: save cities with one click and switch between them; stored in your browser only.
- **Shareable links**: every city has a URL you can copy and share; opening it loads that city.
- **Print styles**: the page prints cleanly as a weather almanac on paper.
- **Seventeen languages**: English, 中文, हिन्दी, Español, Français, العربية, বাংলা, Português, Русский, اردو, Deutsch, Dansk, Nederlands, فارسی, 日本語, 한국어 and Polski. Use the language menu in the header. The choice is saved in your browser, and Arabic, Urdu and Farsi switch the page to right-to-left.
- **Fonts for every script**: DM Sans and Instrument Serif for Latin text, Modam for Persian and Arabic, and Noto Sans / Noto Serif families for Chinese, Japanese, Korean, Hindi, Bengali, Urdu and Cyrillic. Line height, letter spacing and title sizes adjust per script so text stays easy to read.
- **Useful small things**: °C / °F toggle, the app remembers your last city and unit, a refresh button, auto-refresh every 10 minutes, loading states, error handling and a mobile layout.
- **Accessible**: semantic headings, labels on every control, visible focus rings, a keyboard-friendly search, live regions for updates, and support for reduced-motion settings.
- **Readable type**: 17px body text with 1.55 line height and careful contrast, so long reading stays comfortable.

## A look at it

At night the same page turns to deep navy ink and cream type. The moon, its craters, the stars and the glowing ring are all drawn with CSS.

| | |
|---|---|
| **Day / clear** | Warm paper, cobalt sky, a golden sun in the porthole |
| **Night / clear** | Deep navy paper, cream type, stars and a bright moon |
| **Rain / storm** | Wet slate and violet paper with falling drops and lightning |
| **Snow / fog** | Icy blue or misty grey paper with snowflakes or fog bands |

The background theme and the porthole scene change automatically from the WMO weather code and the `is_day` flag in the forecast.

## Built with

- **HTML5**: one `index.html`, semantic sections.
- **CSS3**: custom properties for the weather themes, CSS Grid and Flexbox, print-style paper panels, a clipped porthole scene, keyframe animations, media-query responsive layout, `prefers-reduced-motion` support.
- **JavaScript (ES2020+)**: no libraries and no framework. Uses `fetch` with timeouts, `AbortController`, `Intl.DateTimeFormat`, the Geolocation API, `localStorage`, a `ResizeObserver`, and SVG built from data and coloured from the active theme.
- **Data**
  - [Open-Meteo](https://open-meteo.com/): forecast, geocoding and air-quality APIs, including multi-coordinate requests and US/European AQI with PM10, PM2.5, ozone, NO₂, SO₂ and CO. Free, no API key needed.
  - [BigDataCloud](https://www.bigdatacloud.com/): reverse geocoding for the "use my location" button, district names for on-point spots, and localized city and country names when the language changes or when an Iranian town is searched in Farsi.
  - [OpenStreetMap](https://www.openstreetmap.org/): standard map tiles for the radar map, and the Overpass API for nearby places and their opening hours. Free, no API key needed.
  - [RainViewer](https://www.rainviewer.com/): radar frame list and radar tiles for the live precipitation map. Free, no API key needed.
  - [Photon](https://photon.komoot.io/) by Komoot: extra city search from OpenStreetMap data, used for Persian-script searches and to find Iranian towns in Farsi. Free, no API key needed.
  - [Valhalla](https://valhalla.github.io/valhalla/) on the FOSSGIS public server (`valhalla1.openstreetmap.de`): route times for walking, bike, motorbike and car from the selected location to each recommended place. Free, no API key needed.
  - [Transitous](https://transitous.org/) (`api.transitous.org`, MOTIS): real bus and train trip times from local timetable data for the selected location to each place, one request per place. Long night trips and first buses more than an hour away are left out, so the bus time falls back to an estimate. Free, no API key needed.
- **Fonts**: [Instrument Serif](https://fonts.google.com/specimen/Instrument+Serif), [DM Sans](https://fonts.google.com/specimen/DM+Sans) and [DM Mono](https://fonts.google.com/specimen/DM+Mono) from Google Fonts, plus Noto Sans and Noto Serif families from Google Fonts for non-Latin scripts. The Modam font for Persian and Arabic lives in `fonts/`.

No keys, no accounts, no build tools and no runtime dependencies.

## Run it

1. Download or clone this repository.
2. Double-click `index.html`, or serve the folder:

   ```bash
   python3 -m http.server 8000
   ```

3. Open <http://localhost:8000>.

Or use the [live app](https://le-maz011.github.io/skylight-weather/). The first visit loads London as a starting city, unless you have already allowed location access in your browser. You can search for another city, or press the location button. Your last choice is saved in your browser only.

## Tests

The tests use Node.js 24, jsdom and Playwright. They do not need an internet connection. A GitHub Actions workflow runs them on every push and pull request.

```bash
npm install
npm test
```

`npm test` does two things:

- **Syntax check**: `node --check` on `i18n.js`, `core.js`, `app.js` and `sw.js`.
- **Smoke test**: loads `index.html` in jsdom with fixed API responses, runs the app and checks that key values render: place, temperature, feels like, high and low, humidity, wind, rain chance, clouds, UV, pressure, visibility, air quality, pollen, history line, sun times, moon phase, hourly chart, seven-day list, astronomy events, clocks and radar map tiles. It also checks that the unit, theme, hourly and language controls update the page, and that every language has every message.
- **Layout test**: loads the page in Chromium at desktop (1440px), tablet (820px) and phone (390px) widths with fixed API data, and checks that the page has no horizontal overflow, that cards sit side by side on desktop, stack on smaller screens and that the metric cards fit their rows. Run it with `npm run test:layout` after `npx playwright install chromium`.

## How it works

1. **Search or locate** gives a place with a name and coordinates. Typing calls the Open-Meteo geocoding API after a short delay, so requests are not sent on every keypress. In Farsi or with Persian-script text, Photon adds OpenStreetMap city matches so Iranian towns are found and ranked correctly. BigDataCloud then supplies the localized city and country name.
2. **One forecast request** fetches current conditions, 24+ hours of hourly data and 7 days of daily data in a single call. Air quality comes from a second request and fills in when it arrives.
3. **Exact local spots** are fetched on demand from five nearby coordinates, each with its own forecast and air quality, plus reverse-geocoded district names. Each card also shows walking, bike, motorbike, car and bus times from the selected location, and a leave-by time for the next rain or sunset.
4. **Places** come from OpenStreetMap's Overpass API inside a 1.5 km radius and are filtered and scored by weather, air quality, time of day and open-now status, using a small client-side parser for common opening-hours formats. Walk, bike, motorbike and car times come from the free Valhalla routing server (FOSSGIS) as one request per mode for the whole list, and bus times come from Transitous timetable data as one request per place; rain and snow add a slowdown. Results are kept in memory for 10 minutes, any mode without real data shows a `≈` estimate from distance, and if a service fails the page keeps working. Place and city names follow the selected language: Open-Meteo returns translated names, BigDataCloud fixes and translates names for Iranian towns in Farsi, and OpenStreetMap `name:*` tags are used for nearby places when present.
5. **The radar map** is built in plain JavaScript: OpenStreetMap base tiles draw the map and its labels (so Persian and other right-to-left names are shaped and ordered correctly), RainViewer's public API provides the latest radar frames and tiles, and the play, pause, zoom, drag and full-screen controls work with no library. The map takes keyboard focus: arrow keys move it and plus or minus zoom. The rain card uses Open-Meteo's 15-minute precipitation values and current rain amount when available, and the radar card says when rain will reach the selected spot.
6. **Rendering is plain functions**: the current weather, hourly chart, daily list, sun arc and metric tiles are each drawn from that data. The chart is generated as SVG, coloured from the theme's CSS variables, and redrawn when the window is resized, the unit changes or the theme changes.
7. **The theme updates** by setting one name on the page (`clear-day`, `rain`, `storm`, and so on). CSS variables change the paper, ink, background and accents, while the same name shows or hides the sun, moon, clouds, rain, snow, fog and lightning inside the porthole.

## Project structure

```text
.
├── index.html          page structure, inline icons, placeholder loading states
├── styles.css          design tokens, weather themes, paper background, header and search
├── weather.css         porthole sky, panels, chart, forecast, details, responsive rules
├── i18n.js             languages, message tables and translation helpers
├── fonts/              Modam font files (Persian and Arabic)
├── core.js             weather codes, units, icons, summaries, SVG chart & rendering
├── app.js              data loading, search, geolocation, events and startup
├── preview.webp        clear-day screenshot for this README
├── sw.js               service worker for offline caching
├── package.json        test scripts (dev only)
├── tests/smoke.mjs     jsdom smoke test with fixed API data
├── .github/workflows/test.yml  runs the tests on push and pull requests
└── README.md
```

## What I practised

- Designing a clear identity instead of a template: choosing a type system, a colour rule and one strong visual idea (the porthole) and carrying it through every part of the page.
- Working with real public APIs: reading documentation, choosing the fields I needed and handling failures.
- Async JavaScript: waiting for responses, cancelling stale searches so old results do not overwrite new ones, and using loading states.
- Turning numbers into something people can read at a glance: a chart, a sun arc, colour-coded air quality and short written summaries.
- Responsive design: making a dense almanac fit a phone without hiding the important data.
- Accessibility: keyboard navigation, focus styles, labels and motion preferences.
- Finishing a project: clear structure, a README, error states and small details like saved settings.

## Attribution

Weather and air-quality data by [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Reverse geocoding by [BigDataCloud](https://www.bigdatacloud.com/). Places and routes by [OpenStreetMap](https://www.openstreetmap.org/) (ODbL), with routing by [Valhalla](https://valhalla.github.io/valhalla/) on the FOSSGIS server. Fonts by Google Fonts.

---

Built by [Le-Maz011](https://github.com/Le-Maz011).

## What's new

- **PWA + offline cache**: installable, with a service worker that caches the app shell; live weather, radar and route data always load fresh from the network.
- **Light mode**: toggle between dark and light themes; preference is saved.
- **Precipitation radar**: live radar map built from OpenStreetMap base tiles and RainViewer radar tiles, with drag, zoom, playback, a radar time label and a full-screen view. Map labels render correctly in every script, including Farsi.
- **Historical context**: "vs this day last year" line on the hero card.
- **Pollen forecast**: allergen levels as a metric card (Europe).
- **Astronomy**: next full moon, new moon, solar eclipse and season event.
- **Extended hourly**: switch the chart between 24 and 48 hours.
- **Separate unit toggles**: wind (km/h or mph) and visibility (km or mi) independent of temperature.
- **Share as image**: build a 1200×630 weather card of the current city and share it through the device share sheet, or save it as a PNG.
- **Accessibility**: keyboard-navigable chart, ARIA labels, high-contrast support.
- **Seventeen languages**: added German, Danish, Dutch, Farsi, Japanese, Korean and Polish, with per-script fonts (Modam for Persian and Arabic, Noto families for other scripts) and size tweaks for each script.
- **Honest travel times**: real bus trips from timetable data, a `≈` mark on estimates, cached route times, a leave-by hint for rain or sunset, and a short reason on each recommended place.
