import { toGeoName, fromGeoName } from "./countryNames.js";

const MODES = ["Sea", "Air", "Railway"];
const THEME_CONFIG = {
  dark: {
    modeColors: { Sea: "#2dd4bf", Air: "#fb923c", Railway: "#f87171" },
    countryColors: ["#fed976", "#feb24c", "#fd8d3c", "#e31a1c"],
    noDataColor: "rgba(203, 213, 225, 0.55)",
    mutedCountryColor: "rgba(30, 41, 59, 0.78)",
    destinationCountryColor: "#c4b5fd",
    destinationStroke: "#ede9fe",
    dimArcColor: "rgba(148, 163, 184, 0.18)",
    countryStroke: "#dbeafe",
    globeImage: "https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-night.jpg",
  },
  light: {
    modeColors: { Sea: "#00b4d8", Air: "#f72585", Railway: "#39ff14" },
    countryColors: ["#d9f99d", "#86efac", "#22c55e", "#15803d"],
    noDataColor: "rgba(148, 163, 184, 0.72)",
    mutedCountryColor: "rgba(30, 58, 138, 0.58)",
    destinationCountryColor: "#a78bfa",
    destinationStroke: "#6d28d9",
    dimArcColor: "rgba(125, 211, 252, 0.18)",
    countryStroke: "#0f172a",
    globeImage: "https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-blue-marble.jpg",
  },
};

const ASIA_PACIFIC_VIEW = { lat: 18, lng: 115, altitude: 2.05 };

const state = {
  flows: [],
  flowsByProduct: [],
  countries: [],
  products: [],
  world: null,
  centroids: new Map(),
  geoToDataset: new Map(),
  datasetToGeo: new Map(),
  countryFeatures: [],
  countryColorValues: [],
  countryBins: [],
  connectedCountries: new Set(),
  countrySearchNames: [],
  globe: null,
  globeAltitude: ASIA_PACIFIC_VIEW.altitude,
  theme: "dark",
  selectedCountry: null,
  selectedRoute: null,
  activeModes: new Set(MODES),
  metric: "fob",
  topN: 35,
  product: "",
  from: "",
  to: "",
  panelTab: "exports",
  detailMode: "Sea",
  isPaused: false,
};

const $ = (id) => document.getElementById(id);
const fmtUsd = d3.format(",.2s");
const fmtNum = d3.format(",.3~s");

function themeConfig() {
  return THEME_CONFIG[state.theme];
}

function modeColors() {
  return themeConfig().modeColors;
}

function applyThemeVariables() {
  const colors = modeColors();
  document.body.dataset.theme = state.theme;
  document.documentElement.style.setProperty("--sea", colors.Sea);
  document.documentElement.style.setProperty("--air", colors.Air);
  document.documentElement.style.setProperty("--rail", colors.Railway);
  document.documentElement.style.setProperty("--destination", themeConfig().destinationCountryColor);
}

function metricValue(flow) {
  return state.metric === "kg" ? flow.kg : flow.fob;
}

function formatValue(v) {
  return state.metric === "kg" ? `${fmtNum(v)} kg` : `$${fmtUsd(v)}`;
}

function shortProductLabel(label) {
  const cleaned = label.replace(/\s+/g, " ").trim();
  const replacements = [
    [/Wadding, felt and nonwovens.*$/i, "Wadding, felt & nonwovens"],
    [/Mineral fuels, mineral oils.*$/i, "Mineral fuels & oils"],
    [/Electrical machinery and equipment.*$/i, "Electrical machinery"],
    [/Nuclear reactors, boilers, machinery.*$/i, "Machinery & mechanical appliances"],
    [/Vehicles; other than railway.*$/i, "Vehicles"],
    [/Plastics and articles thereof.*$/i, "Plastics"],
    [/Iron and steel.*$/i, "Iron & steel"],
    [/Articles of iron or steel.*$/i, "Iron/steel articles"],
    [/Pharmaceutical products.*$/i, "Pharmaceutical products"],
    [/Organic chemicals.*$/i, "Organic chemicals"],
    [/Inorganic chemicals.*$/i, "Inorganic chemicals"],
    [/Fruit and nuts, edible.*$/i, "Edible fruit & nuts"],
    [/Lac; gums, resins.*$/i, "Gums, resins & extracts"],
  ];
  for (const [pattern, replacement] of replacements) {
    if (pattern.test(cleaned)) return replacement;
  }
  return cleaned.length > 44 ? `${cleaned.slice(0, 41).trim()}...` : cleaned;
}

async function loadData() {
  const [meta, flows, flowsByProduct, countries, products, world] = await Promise.all([
    fetch("data/meta.json").then((r) => {
      if (!r.ok) throw new Error("Run: node scripts/transform-data.mjs");
      return r.json();
    }),
    fetch("data/flows.json").then((r) => r.json()),
    fetch("data/flows_by_product.json").then((r) => r.json()),
    fetch("data/countries.json").then((r) => r.json()),
    fetch("data/products.json").then((r) => r.json()),
    fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json").then((r) => r.json()),
  ]);
  state.flows = flows;
  state.flowsByProduct = flowsByProduct;
  state.countries = countries;
  state.products = products;
  state.world = world;
  console.log("Loaded", meta);
}

function buildGeoLookup(features) {
  for (const f of features) {
    const geoName = f.properties.name;
    const datasetName = fromGeoName(geoName);
    state.geoToDataset.set(geoName, datasetName);
    state.datasetToGeo.set(datasetName, geoName);
    if (!state.datasetToGeo.has(toGeoName(datasetName))) {
      state.datasetToGeo.set(datasetName, geoName);
    }
  }
  for (const c of state.countries) {
    const geo = toGeoName(c.name);
    if (!state.datasetToGeo.has(c.name)) state.datasetToGeo.set(c.name, geo);
    state.geoToDataset.set(geo, c.name);
  }
}

function countryTotalMap() {
  const m = new Map();
  for (const c of state.countries) {
    m.set(c.name, c.exports + c.imports);
  }
  return m;
}

function getFilteredFlows({ forSelection = false, includeModeFilter = true } = {}) {
  let list = state.product ? state.flowsByProduct : state.flows;

  list = list.filter((f) => {
    if (includeModeFilter && !state.activeModes.has(f.mode)) return false;
    if (state.product && f.productCode !== state.product) return false;
    if (state.from && f.origin !== state.from) return false;
    if (state.to && f.dest !== state.to) return false;
    if (forSelection && state.selectedCountry) {
      if (state.panelTab === "exports") {
        if (f.origin !== state.selectedCountry) return false;
      } else if (f.dest !== state.selectedCountry) return false;
    }
    return metricValue(f) > 0;
  });

  if (state.product) {
    const agg = new Map();
    for (const f of list) {
      const k = `${f.origin}|${f.dest}|${f.mode}`;
      const p = agg.get(k) || { ...f, fob: 0, kg: 0 };
      p.fob += f.fob;
      p.kg += f.kg;
      agg.set(k, p);
    }
    list = [...agg.values()];
  }

  return list;
}

function topFlows(list) {
  return [...list].sort((a, b) => metricValue(b) - metricValue(a)).slice(0, state.topN);
}

function buildEqualCountBins(values, colors) {
  const sorted = [...values].filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!sorted.length) return [];

  return colors.map((color, i) => {
    const start = Math.floor((i * sorted.length) / colors.length);
    const end = i === colors.length - 1 ? sorted.length - 1 : Math.floor(((i + 1) * sorted.length) / colors.length) - 1;
    return {
      color,
      min: sorted[start],
      max: sorted[Math.max(start, end)],
      count: Math.max(0, end - start + 1),
    };
  });
}

function countryBinForValue(value) {
  if (!Number.isFinite(value) || value <= 0 || !state.countryBins.length) return null;
  return state.countryBins.find((bin) => value <= bin.max) || state.countryBins[state.countryBins.length - 1];
}

function countryColorForValue(value) {
  return countryBinForValue(value)?.color;
}

function countryPaddingForValue(value) {
  const binIndex = state.countryBins.findIndex((bin) => value <= bin.max);
  return [0.014, 0.026, 0.04, 0.056][Math.max(0, binIndex)] ?? 0.018;
}

function createGlobe(el) {
  const GlobeFactory = globalThis.Globe;
  if (typeof GlobeFactory !== "function") {
    throw new Error("Globe library failed to load. Refresh the page or check your internet connection.");
  }
  return GlobeFactory()(el);
}

function setupMap() {
  const countries = topojson.feature(state.world, state.world.objects.countries).features;
  state.countryFeatures = countries;
  buildGeoLookup(countries);

  const totals = countryTotalMap();
  const values = countries
    .map((f) => totals.get(state.geoToDataset.get(f.properties.name) || ""))
    .filter((v) => v > 0);
  state.countryColorValues = values;
  state.countryBins = buildEqualCountBins(values, themeConfig().countryColors);

  for (const f of countries) {
    const [lng, lat] = d3.geoCentroid(f);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      state.centroids.set(f.properties.name, { lat, lng });
    }
  }

  state.globe = createGlobe(document.getElementById("map"))
    .backgroundColor("rgba(0,0,0,0)")
    .globeImageUrl(themeConfig().globeImage)
    .bumpImageUrl("https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-topology.png")
    .showAtmosphere(true)
    .atmosphereColor("#60a5fa")
    .atmosphereAltitude(0.16)
    .polygonsData(countries)
    .polygonAltitude((d) => (state.geoToDataset.get(d.properties.name) === state.selectedCountry ? 0.05 : 0.012))
    .polygonCapColor((d) => countryColor(d, totals))
    .polygonSideColor(() => "rgba(15, 23, 42, 0.65)")
    .polygonStrokeColor((d) => countryStroke(d))
    .polygonLabel((d) => {
      const name = state.geoToDataset.get(d.properties.name) || d.properties.name;
      const value = totals.get(name);
      return `<strong>${name}</strong><br/>Total trade: ${value ? formatValue(value) : "No 2021 data"}`;
    })
    .onPolygonClick((d) => {
      const datasetName = state.geoToDataset.get(d.properties.name);
      if (!datasetName || !totals.get(datasetName)) return;
      selectCountry(datasetName);
    })
    .arcStartLat("startLat")
    .arcStartLng("startLng")
    .arcEndLat("endLat")
    .arcEndLng("endLng")
    .arcColor((d) => modeColors()[d.mode] || "#94a3b8")
    .arcAltitudeAutoScale(0.35)
    .arcStroke((d) => d.strokeWidth)
    .arcDashLength(0.24)
    .arcDashGap(0.95)
    .arcDashInitialGap(() => Math.random())
    .arcDashAnimateTime(state.isPaused ? 0 : 8500)
    .arcLabel((d) => `${d.origin} → ${d.dest}<br/>${d.mode} | ${formatValue(metricValue(d))}`)
    .onArcHover((arc) => {
      if (!arc) hideTooltip();
    })
    .onArcClick((d) => {
      state.selectedRoute = d;
      openDetail(d);
      drawFlows();
    })
    .ringLat("lat")
    .ringLng("lng")
    .ringColor("color")
    .ringMaxRadius("maxRadius")
    .ringPropagationSpeed(1.3)
    .ringRepeatPeriod(1200)
    .width(document.getElementById("map-wrap").clientWidth)
    .height(document.getElementById("map-wrap").clientHeight);
  applyCountryPadding();

  state.globe.controls().enableDamping = true;
  state.globe.controls().dampingFactor = 0.08;
  state.globe.controls().enableZoom = true;
  state.globe.controls().minDistance = 130;
  state.globe.controls().maxDistance = 650;
  state.globe.pointOfView(ASIA_PACIFIC_VIEW, 0);

  updateChoroplethLegend();

  window.addEventListener("resize", () => {
    state.globe
      .width(document.getElementById("map-wrap").clientWidth)
      .height(document.getElementById("map-wrap").clientHeight);
  });
}

function countryColor(feature, totals = countryTotalMap()) {
  const datasetName = state.geoToDataset.get(feature.properties.name);
  if (datasetName === state.selectedCountry) return "#fbbf24";
  if (state.selectedCountry && state.connectedCountries.has(datasetName)) return themeConfig().destinationCountryColor;
  if (state.selectedCountry) return themeConfig().mutedCountryColor;
  const total = totals.get(datasetName);
  return total ? countryColorForValue(total) : themeConfig().noDataColor;
}

function countryStroke(feature) {
  const datasetName = state.geoToDataset.get(feature.properties.name);
  if (datasetName === state.selectedCountry) return "#fcd34d";
  if (state.selectedCountry && state.connectedCountries.has(datasetName)) return themeConfig().destinationStroke;
  return themeConfig().countryStroke;
}

function countryPadding(feature) {
  const datasetName = state.geoToDataset.get(feature.properties.name);
  const total = countryTotalMap().get(datasetName);
  if (!total) return 0.018;
  return countryPaddingForValue(total);
}

function applyCountryPadding() {
  if (typeof state.globe?.polygonMargin === "function") {
    state.globe.polygonMargin((d) => countryPadding(d));
  }
}

function updateChoroplethLegend() {
  const leg = $("choropleth-legend");
  leg.innerHTML = "";
  state.countryBins.forEach((bin) => {
    const row = document.createElement("div");
    row.className = "legend-swatch";
    row.innerHTML = `<i style="background:${bin.color}"></i> ${formatValue(bin.min)} - ${formatValue(bin.max)} (${bin.count} countries)`;
    leg.appendChild(row);
  });
}

function applyTheme(theme) {
  state.theme = theme;
  applyThemeVariables();
  state.countryBins = buildEqualCountBins(state.countryColorValues, themeConfig().countryColors);
  updateChoroplethLegend();
  if (state.globe) {
    state.globe
      .globeImageUrl(themeConfig().globeImage)
      .polygonCapColor((d) => countryColor(d))
      .polygonStrokeColor((d) => countryStroke(d));
    drawFlows();
  }
}

function flowArc(originName, destName) {
  const oGeo = state.datasetToGeo.get(originName) || toGeoName(originName);
  const dGeo = state.datasetToGeo.get(destName) || toGeoName(destName);
  const o = state.centroids.get(oGeo);
  const d = state.centroids.get(dGeo);
  if (!o || !d) return null;
  return {
    startLat: o.lat,
    startLng: o.lng,
    endLat: d.lat,
    endLng: d.lng,
  };
}

function countryCentroid(datasetName) {
  const geo = state.datasetToGeo.get(datasetName) || toGeoName(datasetName);
  return state.centroids.get(geo);
}

function updatePulseRings() {
  if (!state.globe || typeof state.globe.ringsData !== "function") return;

  const rings = [];
  if (state.selectedCountry) {
    const selected = countryCentroid(state.selectedCountry);
    if (selected) {
      rings.push({
        ...selected,
        color: state.theme === "light" ? "rgba(124, 58, 237, 0.65)" : "rgba(251, 191, 36, 0.7)",
        maxRadius: 4.2,
      });
    }

    for (const country of [...state.connectedCountries].slice(0, 12)) {
      const centroid = countryCentroid(country);
      if (!centroid) continue;
      rings.push({
        ...centroid,
        color: state.theme === "light" ? "rgba(167, 139, 250, 0.52)" : "rgba(196, 181, 253, 0.6)",
        maxRadius: 2.8,
      });
    }
  }

  state.globe.ringsData(rings);
}

function updateConnectedCountries(flows) {
  state.connectedCountries = new Set();
  if (!state.selectedCountry) return;

  for (const flow of flows) {
    const connected = state.panelTab === "imports" ? flow.origin : flow.dest;
    if (connected && connected !== state.selectedCountry) {
      state.connectedCountries.add(connected);
    }
  }
}

function drawFlows() {
  const all = getFilteredFlows({ forSelection: !!state.selectedCountry });
  let shown = topFlows(all);

  if (state.selectedCountry) {
    const related = all.filter(
      (f) =>
        (state.panelTab === "exports" && f.origin === state.selectedCountry) ||
        (state.panelTab === "imports" && f.dest === state.selectedCountry)
    );
    shown = topFlows(related.length ? related : all);
  }

  const maxV = d3.max(shown, metricValue) || 1;
  const widthScale = d3.scaleSqrt().domain([0, maxV]).range([0.28, 2.6]);
  const arcs = shown
    .map((d) => {
      const coords = flowArc(d.origin, d.dest);
      if (!coords) return null;
      const selected =
        !state.selectedRoute ||
        (state.selectedRoute.origin === d.origin && state.selectedRoute.dest === d.dest);
      return {
        ...d,
        ...coords,
        strokeWidth: widthScale(metricValue(d)),
        selected,
      };
    })
    .filter(Boolean);

  updateConnectedCountries(shown);
  updatePulseRings();

  state.globe
    .arcsData(arcs)
    .arcColor((d) => (d.selected ? modeColors()[d.mode] || "#94a3b8" : themeConfig().dimArcColor))
    .arcStroke((d) => (d.selected ? d.strokeWidth + (state.isPaused ? 0.35 : 0) : 0.1))
    .arcDashAnimateTime(state.isPaused ? 0 : 8500)
    .polygonsData(state.countryFeatures)
    .polygonAltitude((d) => (state.geoToDataset.get(d.properties.name) === state.selectedCountry ? 0.05 : 0.012))
    .polygonCapColor((d) => countryColor(d))
    .polygonStrokeColor((d) => countryStroke(d));
  applyCountryPadding();

  updateStats(shown, all);
  updateDisruptionStats();
  updateSidePanel(all);
}

function showTooltip(event, d) {
  const tip = $("tooltip");
  tip.style.display = "block";
  tip.style.left = `${event.clientX + 12}px`;
  tip.style.top = `${event.clientY + 12}px`;
  tip.textContent = `${d.origin} → ${d.dest} | ${d.mode} | ${formatValue(metricValue(d))}`;
}

function hideTooltip() {
  $("tooltip").style.display = "none";
}

function zoomGlobe(delta) {
  state.globeAltitude = Math.max(0.75, Math.min(4.2, state.globeAltitude + delta));
  state.globe.pointOfView({ altitude: state.globeAltitude }, 450);
}

function recenterGlobe() {
  state.globeAltitude = ASIA_PACIFIC_VIEW.altitude;
  state.globe.pointOfView(ASIA_PACIFIC_VIEW, 700);
}

function updateMotionToggle() {
  const btn = $("motion-toggle");
  btn.textContent = state.isPaused ? "Resume routes" : "Pause routes";
  btn.setAttribute("aria-pressed", String(state.isPaused));
  btn.classList.toggle("active", state.isPaused);
  btn.title = state.isPaused ? "Resume route animation" : "Pause route animation for easier selection";
}

function setMotionPaused(isPaused) {
  state.isPaused = isPaused;
  updateMotionToggle();
  if (state.globe) {
    state.globe.arcDashAnimateTime(state.isPaused ? 0 : 8500);
    drawFlows();
  }
}

function selectCountry(name) {
  state.selectedCountry = name;
  state.selectedRoute = null;
  $("panel-country").textContent = name;
  $("map-hint").style.display = "none";

  const geo = state.datasetToGeo.get(name) || toGeoName(name);
  const centroid = state.centroids.get(geo);
  if (centroid) {
    state.globe.pointOfView({ lat: centroid.lat, lng: centroid.lng, altitude: 1.6 }, 900);
    state.globeAltitude = 1.6;
  }

  drawFlows();
}

function updateStats(shown, all) {
  const total = d3.sum(shown, metricValue);
  $("stat-selected").textContent = formatValue(total);
  $("stat-routes").textContent = String(shown.length);

  const byExport = d3.rollup(all, (v) => d3.sum(v, (f) => f.fob), (f) => f.origin);
  const byImport = d3.rollup(all, (v) => d3.sum(v, (f) => f.fob), (f) => f.dest);
  const topExp = [...byExport].sort((a, b) => b[1] - a[1])[0];
  const topImp = [...byImport].sort((a, b) => b[1] - a[1])[0];
  $("stat-top-exporter").textContent = topExp ? `${topExp[0]} (${fmtUsd(topExp[1])})` : "—";
  $("stat-top-importer").textContent = topImp ? `${topImp[0]} (${fmtUsd(topImp[1])})` : "—";
}

function updateDisruptionStats() {
  const disabledModes = MODES.filter((mode) => !state.activeModes.has(mode));
  const baseline = getFilteredFlows({
    forSelection: !!state.selectedCountry,
    includeModeFilter: false,
  });
  const affected = disabledModes.length
    ? baseline.filter((flow) => disabledModes.includes(flow.mode))
    : [];

  const tradeAtRisk = d3.sum(affected, metricValue);
  const affectedPct = baseline.length ? (affected.length / baseline.length) * 100 : 0;
  $("risk-trade").textContent = formatValue(tradeAtRisk);
  $("risk-routes").textContent = `${affectedPct.toFixed(1)}%`;
  $("risk-note").textContent = disabledModes.length
    ? `${disabledModes.join(", ")} disabled: ${affected.length} of ${baseline.length} routes affected.`
    : "Disable Sea, Air, or Rail to estimate exposure.";

  const exposure = new Map();
  for (const flow of affected) {
    const value = metricValue(flow);
    exposure.set(flow.origin, (exposure.get(flow.origin) || 0) + value);
    exposure.set(flow.dest, (exposure.get(flow.dest) || 0) + value);
  }

  const ranked = [...exposure].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const ul = $("risk-countries");
  ul.innerHTML = "";
  if (!ranked.length) {
    const li = document.createElement("li");
    li.className = "risk-empty";
    li.textContent = "No active disruption";
    ul.appendChild(li);
    return;
  }

  const max = ranked[0][1] || 1;
  for (const [country, value] of ranked) {
    const li = document.createElement("li");
    li.innerHTML = `
      <div class="rank-row"><span class="rank-name">${country}</span><span class="rank-value">${formatValue(value)}</span></div>
      <div class="bar-track"><div class="bar-fill risk-fill" style="width:${(value / max) * 100}%"></div></div>
    `;
    ul.appendChild(li);
  }
}

function updateSidePanel(all) {
  const active = d3.sum(all, metricValue);
  $("panel-active-value").textContent = formatValue(active);

  let ranked;
  if (!state.selectedCountry) {
    ranked = d3
      .rollups(
        all,
        (v) => d3.sum(v, metricValue),
        (f) => (state.panelTab === "exports" ? f.dest : f.origin)
      )
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    $("panel-list-title").textContent =
      state.panelTab === "exports" ? "Top destinations" : "Top sources";
  } else {
    const keyFn =
      state.panelTab === "exports"
        ? (f) => f.dest
        : (f) => f.origin;
    const filt =
      state.panelTab === "exports"
        ? all.filter((f) => f.origin === state.selectedCountry)
        : all.filter((f) => f.dest === state.selectedCountry);
    ranked = d3.rollups(filt, (v) => d3.sum(v, metricValue), keyFn).sort((a, b) => b[1] - a[1]).slice(0, 5);
    $("panel-list-title").textContent =
      state.panelTab === "exports" ? "Top export destinations" : "Top import sources";
  }

  const max = ranked[0]?.[1] || 1;
  const ul = $("panel-rank-list");
  ul.innerHTML = "";
  for (const [country, val] of ranked) {
    const modes = [
      ...new Set(
        all
          .filter((f) =>
            state.panelTab === "exports"
              ? f.origin === (state.selectedCountry || f.origin) && f.dest === country
              : f.dest === (state.selectedCountry || f.dest) && f.origin === country
          )
          .map((f) => f.mode)
      ),
    ];
    const dominant = modes.sort(
      (a, b) =>
        d3.sum(
          all.filter((f) => f.mode === b && (f.origin === country || f.dest === country)),
          metricValue
        ) -
        d3.sum(
          all.filter((f) => f.mode === a && (f.origin === country || f.dest === country)),
          metricValue
        )
    )[0];

    const li = document.createElement("li");
    li.innerHTML = `
      <div class="rank-row"><span class="rank-name">${country}</span><span class="rank-value">${formatValue(val)}</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${(val / max) * 100}%"></div></div>
      <span class="badge" style="color:${modeColors()[dominant] || '#94a3b8'}">${dominant || "—"}</span>
    `;
    ul.appendChild(li);
  }
}

function openDetail(flow) {
  state.selectedRoute = flow;
  state.detailMode = flow.mode;
  const pairFlows = state.flows.filter(
    (f) => f.origin === flow.origin && f.dest === flow.dest
  );
  const total = d3.sum(pairFlows, (f) => f.fob);
  const byMode = d3.rollup(pairFlows, (v) => d3.sum(v, (f) => f.fob), (f) => f.mode);

  $("detail-title").textContent = `${flow.origin} → ${flow.dest}`;
  $("detail-total").textContent = fmtUsd(total);

  const tabs = $("detail-mode-tabs");
  tabs.innerHTML = "";
  for (const m of MODES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `mode-btn ${m === state.detailMode ? "active" : ""}`;
    btn.textContent = m === "Railway" ? "Rail" : m;
    btn.style.color = modeColors()[m];
    btn.onclick = () => {
      state.detailMode = m;
      openDetail({ ...flow, mode: m });
    };
    tabs.appendChild(btn);
  }

  const modeTotal = byMode.get(state.detailMode) || 0;
  const pct = total ? ((modeTotal / total) * 100).toFixed(1) : 0;
  $("detail-dominant").textContent = `${state.detailMode} accounts for ${pct}% of this corridor (${fmtUsd(modeTotal)}).`;

  const bar = $("detail-share-bar");
  bar.innerHTML = "";
  for (const m of MODES) {
    const v = byMode.get(m) || 0;
    if (!v) continue;
    const seg = document.createElement("div");
    seg.style.width = `${(v / total) * 100}%`;
    seg.style.background = modeColors()[m];
    seg.title = `${m}: ${((v / total) * 100).toFixed(1)}%`;
    bar.appendChild(seg);
  }

  const grid = $("detail-impact");
  grid.innerHTML = "";
  for (const m of MODES) {
    const v = byMode.get(m) || 0;
    const lossPct = total ? ((v / total) * 100).toFixed(1) : 0;
    const card = document.createElement("div");
    card.className = "impact-card";
    card.style.borderColor = modeColors()[m];
    card.innerHTML = `<strong style="color:${modeColors()[m]}">${m}</strong><br/>Loss: ${fmtUsd(v)}<br/>${lossPct}% of corridor`;
    grid.appendChild(card);
  }

  const prods = state.flowsByProduct
    .filter((f) => f.origin === flow.origin && f.dest === flow.dest)
    .reduce((acc, f) => {
      const k = f.productCode;
      acc[k] = acc[k] || { label: f.productLabel, fob: 0 };
      acc[k].fob += f.fob;
      return acc;
    }, {});
  const prodList = Object.values(prods)
    .sort((a, b) => b.fob - a.fob)
    .slice(0, 5);
  const prodTotal = d3.sum(prodList, (p) => p.fob) || 1;
  const ul = $("detail-products");
  ul.innerHTML = "";
  for (const p of prodList) {
    const li = document.createElement("li");
    const share = ((p.fob / (total || prodTotal)) * 100).toFixed(1);
    li.innerHTML = `
      <div class="rank-row"><span class="rank-name">${shortProductLabel(p.label)}</span><span class="rank-value">${fmtUsd(p.fob)} (${share}%)</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${(p.fob / prodList[0].fob) * 100}%"></div></div>
    `;
    ul.appendChild(li);
  }

  $("detail-overlay").classList.add("open");
}

function populateFilters() {
  const names = [...new Set(state.flows.flatMap((f) => [f.origin, f.dest]))].sort();
  state.countrySearchNames = names;
  const prodSel = $("filter-product");
  for (const p of state.products) {
    const option = new Option(shortProductLabel(p.label), p.code);
    option.title = p.label;
    prodSel.appendChild(option);
  }
}

function setPanelTab(tab) {
  state.panelTab = tab;
  document.querySelectorAll(".tab-row button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
}

function findCountryMatch(query) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return null;
  return (
    state.countrySearchNames.find((name) => name.toLowerCase() === normalized) ||
    state.countrySearchNames.find((name) => name.toLowerCase().startsWith(normalized)) ||
    state.countrySearchNames.find((name) => name.toLowerCase().includes(normalized)) ||
    null
  );
}

function clearCountrySelection() {
  state.selectedCountry = null;
  state.selectedRoute = null;
  state.connectedCountries = new Set();
  $("panel-country").textContent = "Global overview";
  $("map-hint").style.display = "block";
}

function countryPickerParts(kind) {
  return {
    trigger: $(kind === "from" ? "filter-from-trigger" : "filter-to-trigger"),
    menu: $(kind === "from" ? "filter-from-menu" : "filter-to-menu"),
    search: $(kind === "from" ? "filter-from-search" : "filter-to-search"),
    options: $(kind === "from" ? "filter-from-options" : "filter-to-options"),
    emptyLabel: kind === "from" ? "Any origin" : "Any destination",
  };
}

function setCountryPickerValue(kind, value) {
  const { trigger, search, emptyLabel } = countryPickerParts(kind);
  trigger.textContent = value || emptyLabel;
  trigger.title = value || emptyLabel;
  search.value = "";
}

function closeCountryPickers() {
  document.querySelectorAll(".country-picker.open").forEach((picker) => {
    picker.classList.remove("open");
  });
}

function selectCountryFromPicker(kind, country) {
  setCountryPickerValue(kind, country);
  if (kind === "from") {
    state.from = country;
    setPanelTab("exports");
    selectCountry(country);
  } else {
    state.to = country;
    drawFlows();
  }
  closeCountryPickers();
}

function renderCountryOptions(kind, query = "") {
  const { options } = countryPickerParts(kind);
  const normalized = query.trim().toLowerCase();
  const names = normalized
    ? state.countrySearchNames.filter((name) => name.toLowerCase().includes(normalized))
    : state.countrySearchNames;

  options.innerHTML = "";
  if (!normalized) {
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "country-picker-option country-picker-clear";
    clearBtn.textContent = kind === "from" ? "Any origin" : "Any destination";
    clearBtn.addEventListener("click", () => {
      clearCountryPicker(kind);
      closeCountryPickers();
    });
    options.appendChild(clearBtn);
  }

  if (!names.length) {
    const empty = document.createElement("div");
    empty.className = "country-picker-empty";
    empty.textContent = "No matching countries";
    options.appendChild(empty);
    return;
  }

  for (const name of names) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "country-picker-option";
    btn.textContent = name;
    btn.title = name;
    btn.addEventListener("click", () => selectCountryFromPicker(kind, name));
    options.appendChild(btn);
  }
}

function openCountryPicker(kind) {
  const picker = document.querySelector(`.country-picker[data-picker="${kind}"]`);
  const { search } = countryPickerParts(kind);
  closeCountryPickers();
  renderCountryOptions(kind);
  picker.classList.add("open");
  search.focus();
}

function clearCountryPicker(kind) {
  setCountryPickerValue(kind, "");
  if (kind === "from") {
    state.from = "";
    clearCountrySelection();
  } else {
    state.to = "";
  }
  drawFlows();
}

function bindUI() {
  document.querySelectorAll("#mode-toggles .mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.mode;
      if (state.activeModes.has(mode)) {
        state.activeModes.delete(mode);
        btn.classList.remove("active");
        btn.classList.add("off");
      } else {
        state.activeModes.add(mode);
        btn.classList.add("active");
        btn.classList.remove("off");
      }
      drawFlows();
    });
  });

  $("filter-product").addEventListener("change", (e) => {
    state.product = e.target.value;
    drawFlows();
  });
  for (const kind of ["from", "to"]) {
    const { trigger, search } = countryPickerParts(kind);
    trigger.addEventListener("click", () => openCountryPicker(kind));
    search.addEventListener("input", (e) => renderCountryOptions(kind, e.target.value));
    search.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeCountryPickers();
      if (e.key !== "Enter") return;
      e.preventDefault();
      const match = findCountryMatch(search.value);
      if (match) selectCountryFromPicker(kind, match);
    });
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".country-picker")) closeCountryPickers();
  });
  $("filter-metric").addEventListener("change", (e) => {
    state.metric = e.target.value;
    drawFlows();
  });
  $("theme-select").addEventListener("change", (e) => {
    applyTheme(e.target.value);
    if (state.selectedRoute && $("detail-overlay").classList.contains("open")) {
      openDetail(state.selectedRoute);
    }
  });
  $("top-flows").addEventListener("input", (e) => {
    state.topN = Number(e.target.value);
    $("top-flows-val").textContent = e.target.value;
    drawFlows();
  });
  $("btn-clear").addEventListener("click", () => {
    state.product = "";
    state.from = "";
    state.to = "";
    state.activeModes = new Set(MODES);
    $("filter-product").value = "";
    setCountryPickerValue("from", "");
    setCountryPickerValue("to", "");
    document.querySelectorAll("#mode-toggles .mode-btn").forEach((b) => {
      b.classList.add("active");
      b.classList.remove("off");
    });
    state.selectedCountry = null;
    state.selectedRoute = null;
    state.connectedCountries = new Set();
    $("panel-country").textContent = "Global overview";
    $("map-hint").style.display = "block";
    recenterGlobe();
    drawFlows();
  });

  $("zoom-in").addEventListener("click", () => zoomGlobe(-0.35));
  $("recenter").addEventListener("click", recenterGlobe);
  $("zoom-out").addEventListener("click", () => zoomGlobe(0.35));
  $("motion-toggle").addEventListener("click", () => setMotionPaused(!state.isPaused));
  updateMotionToggle();

  document.querySelectorAll(".tab-row button").forEach((btn) => {
    btn.addEventListener("click", () => {
      setPanelTab(btn.dataset.tab);
      drawFlows();
    });
  });

  $("detail-close").addEventListener("click", () => {
    $("detail-overlay").classList.remove("open");
    state.selectedRoute = null;
    drawFlows();
  });
  $("detail-overlay").addEventListener("click", (e) => {
    if (e.target.id === "detail-overlay") {
      $("detail-overlay").classList.remove("open");
      state.selectedRoute = null;
      drawFlows();
    }
  });
}

async function init() {
  try {
    applyThemeVariables();
    await loadData();
    populateFilters();
    setupMap();
    bindUI();
    drawFlows();
    $("loading").style.display = "none";
  } catch (err) {
    const hint = err.message.includes("transform-data")
      ? `<p style="color:var(--muted)">Run <code>node scripts/transform-data.mjs</code> then refresh.</p>`
      : `<p style="color:var(--muted)">Refresh the page. If the issue persists, open the project with VS Code Live Server.</p>`;
    $("loading").innerHTML = `<p style="max-width:28rem;text-align:center">${err.message}</p>${hint}`;
    console.error(err);
  }
}

init();
