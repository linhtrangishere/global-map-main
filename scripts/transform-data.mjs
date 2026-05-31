/**
 * Transform UN TnT CSV into compact JSON for the trade-flow visualization.
 * - Drops UN regional / income aggregates (non-3-digit country codes)
 * - Keeps Sea, Air, Railway only
 * - Aggregates to origin × destination × mode (and product-level for filters)
 */
import fs from "fs";
import path from "path";
import readline from "readline";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const INPUT = path.join(ROOT, "tnt_2021_detail_fob_ge_10000000_kg_value.csv");
const OUT_DIR = path.join(ROOT, "data");

const MODE_MAP = {
  Sea: "Sea",
  Air: "Air",
  Railway: "Railway",
  Rail: "Railway",
};

const AGGREGATE_LABELS = new Set([
  "World",
  "Asia",
  "Europe",
  "Africa",
  "America",
  "Oceania",
  "Developing economies",
  "Developed economies",
]);

function isCountryCode(code) {
  return /^\d{3}$/.test(String(code).trim());
}

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQ = !inQ;
      continue;
    }
    if (ch === "," && !inQ) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function isAggregateLabel(label) {
  if (!label) return true;
  if (AGGREGATE_LABELS.has(label)) return true;
  if (/economies/i.test(label)) return true;
  if (/income/i.test(label)) return true;
  if (/excluding/i.test(label)) return true;
  if (/LDCs|LDC\b/i.test(label)) return true;
  if (/Southern Asia|South-Eastern Asia|Southeast Asia/i.test(label)) return true;
  return false;
}

function normalizeCountryLabel(label) {
  const name = label.trim();
  const normalized = {
    "China, Hong Kong SAR": "Hong Kong",
    "Hong Kong SAR, China": "Hong Kong",
    "Hong Kong, China": "Hong Kong",
    "China, Macao SAR": "Macao",
    "Macao SAR, China": "Macao",
    "Macao, China": "Macao",
    "China, Taiwan Province of": "Taiwan",
    "Taiwan Province of China": "Taiwan",
  };
  return normalized[name] || name;
}

function makeCountryId(code, label) {
  const slug = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${code}-${slug}`;
}

function flowKey(o, d, mode, product) {
  return `${o}\0${d}\0${mode}\0${product ?? ""}`;
}

async function transform() {
  if (!fs.existsSync(INPUT)) {
    console.error("Missing input:", INPUT);
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const byMode = new Map();
  const byProduct = new Map();
  const products = new Map();
  const countries = new Map();
  let skipped = 0;
  let kept = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(INPUT, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  let header = true;
  for await (const line of rl) {
    if (header) {
      header = false;
      continue;
    }
    if (!line.trim()) continue;

    const cols = parseCsvLine(line);
    if (cols.length < 11) {
      skipped++;
      continue;
    }

    const origin = normalizeCountryLabel(cols[2]);
    const dest = normalizeCountryLabel(cols[4]);
    const originCode = cols[1].trim();
    const destCode = cols[3].trim();
    const productCode = cols[5].trim();
    const productLabel = cols[6].trim();
    const modeLabel = MODE_MAP[cols[8].trim()];
    const kg = Number(cols[9]);
    const fob = Number(cols[10]);

    if (!modeLabel || !Number.isFinite(kg) || !Number.isFinite(fob)) {
      skipped++;
      continue;
    }
    if (!isCountryCode(originCode) || !isCountryCode(destCode)) {
      skipped++;
      continue;
    }
    if (isAggregateLabel(dest) || isAggregateLabel(origin)) {
      skipped++;
      continue;
    }
    if (origin === dest) {
      skipped++;
      continue;
    }

    countries.set(originCode, {
      id: makeCountryId(originCode, origin),
      code: originCode,
      name: origin,
    });
    countries.set(destCode, {
      id: makeCountryId(destCode, dest),
      code: destCode,
      name: dest,
    });
    products.set(productCode, productLabel);

    const kMode = flowKey(originCode, destCode, modeLabel);
    const prevM = byMode.get(kMode) || {
      origin,
      originCode,
      originId: makeCountryId(originCode, origin),
      dest,
      destCode,
      destId: makeCountryId(destCode, dest),
      mode: modeLabel,
      fob: 0,
      kg: 0,
    };
    prevM.fob += fob;
    prevM.kg += kg;
    byMode.set(kMode, prevM);

    const kProd = flowKey(originCode, destCode, modeLabel, productCode);
    const prevP = byProduct.get(kProd) || {
      origin,
      originCode,
      originId: makeCountryId(originCode, origin),
      dest,
      destCode,
      destId: makeCountryId(destCode, dest),
      mode: modeLabel,
      productCode,
      productLabel,
      fob: 0,
      kg: 0,
    };
    prevP.fob += fob;
    prevP.kg += kg;
    byProduct.set(kProd, prevP);
    kept++;
  }

  const flows = [...byMode.values()].filter((f) => f.fob > 0 || f.kg > 0);
  const flowsProduct = [...byProduct.values()].filter((f) => f.fob > 0 || f.kg > 0);

  const countryTrade = new Map();
  for (const f of flows) {
    for (const c of [
      { code: f.originCode, id: f.originId, name: f.origin },
      { code: f.destCode, id: f.destId, name: f.dest },
    ]) {
      const t = countryTrade.get(c.code) || {
        id: c.id,
        code: c.code,
        name: c.name,
        exports: 0,
        imports: 0,
        total: 0,
        routeCount: 0,
        exportRouteCount: 0,
        importRouteCount: 0,
      };
      countryTrade.set(c.code, t);
    }
    const o = countryTrade.get(f.originCode);
    o.exports += f.fob;
    o.total += f.fob;
    o.routeCount += 1;
    o.exportRouteCount += 1;
    const d = countryTrade.get(f.destCode);
    d.imports += f.fob;
    d.total += f.fob;
    d.routeCount += 1;
    d.importRouteCount += 1;
  }

  const meta = {
    year: 2021,
    flowCount: flows.length,
    productFlowCount: flowsProduct.length,
    countryCount: countries.size,
    productCount: products.size,
    rowsProcessed: kept,
    rowsSkipped: skipped,
  };

  fs.writeFileSync(path.join(OUT_DIR, "meta.json"), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, "flows.json"), JSON.stringify(flows));
  fs.writeFileSync(path.join(OUT_DIR, "flows_by_product.json"), JSON.stringify(flowsProduct));
  fs.writeFileSync(
    path.join(OUT_DIR, "countries.json"),
    JSON.stringify(
      [...countryTrade.values()]
        .sort((a, b) => b.total - a.total)
        .map((country, index) => ({ ...country, rankByTotal: index + 1 }))
    )
  );
  fs.writeFileSync(
    path.join(OUT_DIR, "products.json"),
    JSON.stringify(
      [...products.entries()]
        .map(([code, label]) => ({ code, label }))
        .sort((a, b) => a.label.localeCompare(b.label))
    )
  );

  console.log("Transform complete:", meta);
}

transform().catch((err) => {
  console.error(err);
  process.exit(1);
});
