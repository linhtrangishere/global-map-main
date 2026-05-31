/** Map UN / dataset country labels to Natural Earth / world-atlas names */
export const NAME_TO_GEO = {
  "United States of America": "United States of America",
  "United States": "United States of America",
  "China, People's Republic of": "China",
  China: "China",
  "China, Hong Kong SAR": "Hong Kong",
  "Hong Kong SAR, China": "Hong Kong",
  "Hong Kong, China": "Hong Kong",
  "Hong Kong": "Hong Kong",
  "China, Macao SAR": "Macao",
  "Macao SAR, China": "Macao",
  "Macao, China": "Macao",
  "Macao": "Macao",
  "China, Taiwan Province of": "Taiwan",
  "Taiwan Province of China": "Taiwan",
  "Taiwan": "Taiwan",
  "Korea, Republic of": "South Korea",
  "Korea, Democratic People's Republic of": "North Korea",
  "Russian Federation": "Russia",
  "Iran (Islamic Republic of)": "Iran",
  "Venezuela (Bolivarian Republic of)": "Venezuela",
  "Bolivia (Plurinational State of)": "Bolivia",
  "Tanzania, United Republic of": "Tanzania",
  "Congo, Democratic Republic of the": "Dem. Rep. Congo",
  "Congo": "Congo",
  "Côte d'Ivoire": "Côte d'Ivoire",
  "Cote d'Ivoire": "Côte d'Ivoire",
  "Czechia": "Czechia",
  "Czech Republic": "Czechia",
  "United Kingdom of Great Britain and Northern Ireland": "United Kingdom",
  "United Kingdom": "United Kingdom",
  "Syrian Arab Republic": "Syria",
  "Lao People's Democratic Republic": "Laos",
  "Brunei Darussalam": "Brunei",
  "Viet Nam": "Vietnam",
  "Republic of Moldova": "Moldova",
  "North Macedonia": "North Macedonia",
  "Eswatini": "eSwatini",
  "Swaziland": "eSwatini",
  "Micronesia (Federated States of)": "Micronesia",
  "Saint Kitts and Nevis": "St. Kitts and Nevis",
  "Saint Vincent and the Grenadines": "St. Vin. and Gren.",
  "Saint Lucia": "Saint Lucia",
  "Trinidad and Tobago": "Trinidad and Tobago",
  "Bahamas": "Bahamas",
  "Gambia": "Gambia",
  "Timor-Leste": "Timor-Leste",
  "Palestine, State of": "Palestine",
  "State of Palestine": "Palestine",
};

export const GEO_TO_NAME = Object.fromEntries(
  Object.entries(NAME_TO_GEO).map(([k, v]) => [v, k])
);

export function toGeoName(datasetName) {
  return NAME_TO_GEO[datasetName] || datasetName;
}

export function fromGeoName(geoName) {
  if (GEO_TO_NAME[geoName]) return GEO_TO_NAME[geoName];
  return geoName;
}
