import { COLOURS, validatePlan, buildRouteRequest, assertDrawableRoute, mapsLink, formatDuration } from "./routing.js";

const $ = selector => document.querySelector(selector);
const driversElement = $("#drivers");
const destinationsElement = $("#destinations");
const statusElement = $("#status");
let libraries;
let map;
let bounds;
let overlays = [];
let plan;
let activeDestination = 0;
let results = new Map();
let busy = false;
let googleFailed = false;
let savedPlaces; // stays undefined on static hosting, where there is no local server

function setStatus(message, kind = "info") {
  statusElement.textContent = message;
  statusElement.dataset.kind = kind;
}

function reportError(error, prefix) {
  console.error(prefix, error);
  return `${prefix}: ${error instanceof Error ? error.message : String(error)}`;
}

function cloneTemplate(id) {
  return $(id).content.firstElementChild.cloneNode(true);
}

function renumber() {
  [...driversElement.children].forEach((card, index) => {
    card.querySelector(".car-number").textContent = `Car ${index + 1}`;
    card.querySelector(".driver-colour").style.background = COLOURS[index % COLOURS.length];
    card.querySelector(".remove-driver").disabled = driversElement.children.length === 1;
    card.querySelector(".add-pickup").disabled = card.querySelector(".pickups").children.length >= 25;
    [...card.querySelector(".pickups").children].forEach((row, stop) => {
      row.querySelector(".pickup-number").textContent = `Pickup ${stop + 1}`;
    });
  });
  [...destinationsElement.children].forEach((card, index) => {
    card.querySelector(".place-number").textContent = `Place ${index + 1}`;
    card.querySelector(".remove-destination").disabled = destinationsElement.children.length === 1;
  });
}

function addPickup(card, address = "") {
  const row = cloneTemplate("#pickup-template");
  row.querySelector("input").value = address;
  card.querySelector(".pickups").append(row);
  renumber();
}

function addDriver(driver = { name: "", origin: "", pickups: [] }) {
  const card = cloneTemplate("#driver-template");
  card.querySelector(".driver-name").value = driver.name;
  card.querySelector(".driver-origin").value = driver.origin;
  driversElement.append(card);
  driver.pickups.forEach(address => addPickup(card, address));
  renumber();
  return card;
}

async function fetchLocal(path, options) {
  const response = await fetch(path, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error ?? `Request failed (${response.status}).`), { status: response.status });
  return body;
}

function populatePlaces(card) {
  const select = card.querySelector(".saved-place");
  select.replaceChildren(new Option("Choose a saved place...", ""));
  (savedPlaces ?? []).forEach((place, index) => {
    const option = new Option(place.name, String(index));
    option.title = place.address;
    select.append(option);
  });
  select.closest("label").hidden = !savedPlaces?.length;
  card.querySelector(".save-place").hidden = savedPlaces === undefined;
}

function addDestination(destination = { name: "", address: "" }) {
  const card = cloneTemplate("#destination-template");
  card.querySelector(".destination-name").value = destination.name;
  card.querySelector(".destination-address").value = destination.address;
  destinationsElement.append(card);
  populatePlaces(card);
  renumber();
  return card;
}

function readPlan() {
  return validatePlan({
    traffic: $("#traffic").checked,
    drivers: [...driversElement.children].map(card => ({
      name: card.querySelector(".driver-name").value,
      origin: card.querySelector(".driver-origin").value,
      pickups: [...card.querySelectorAll(".pickup-address")].map(input => input.value),
    })),
    destinations: [...destinationsElement.children].map(card => ({
      name: card.querySelector(".destination-name").value,
      address: card.querySelector(".destination-address").value,
    })),
  });
}

function clearOverlays() {
  overlays.forEach(overlay => {
    if (typeof overlay.setMap === "function") overlay.setMap(null);
    else overlay.map = null;
  });
  overlays = [];
  bounds = undefined;
  $("#fit-routes").disabled = true;
}

function invalidate() {
  plan = undefined;
  results = new Map();
  clearOverlays();
  $("#tabs").replaceChildren();
  $("#route-details").replaceChildren();
  $("#map-title").textContent = "Where are we heading?";
  $("#map-subtitle").textContent = "Each destination gets a tab. All cars share one map.";
  if (map) setStatus("Trip changed. Select Show routes to update the map.");
}

function fillPlan(value) {
  driversElement.replaceChildren();
  destinationsElement.replaceChildren();
  value.drivers.forEach(addDriver);
  value.destinations.forEach(addDestination);
  $("#traffic").checked = value.traffic;
  invalidate();
}

function setBusy(value) {
  busy = value;
  $("#trip-inputs").disabled = value;
  $("#api-key").disabled = value;
  $("#show-routes").textContent = value ? "Loading routes..." : "Show routes";
  $("#tabs").querySelectorAll("button").forEach(button => { button.disabled = value; });
}

async function loadGoogle(key) {
  if (googleFailed) throw new Error("Google authentication failed. Check your key and API settings, then reload this page.");
  if (libraries) return;
  if (!globalThis.google?.maps?.importLibrary) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const timer = setTimeout(() => fail(new Error("Google Maps took too long to load. Check your connection and reload to retry.")), 25000);
      function fail(error) {
        clearTimeout(timer);
        script.remove();
        delete globalThis.routeTogetherGoogleReady;
        reject(error);
      }
      globalThis.routeTogetherGoogleReady = () => {
        clearTimeout(timer);
        delete globalThis.routeTogetherGoogleReady;
        resolve();
      };
      globalThis.gm_authFailure = () => {
        googleFailed = true;
        clearOverlays();
        results.clear();
        $("#route-details").replaceChildren();
        const error = new Error("Google rejected the API key. Check billing, enabled APIs and website restrictions, then reload.");
        setStatus(reportError(error, "Google Maps authentication failed"), "error");
        fail(error);
      };
      const parameters = new URLSearchParams({ key, v: "weekly", loading: "async", callback: "routeTogetherGoogleReady" });
      script.src = `https://maps.googleapis.com/maps/api/js?${parameters}`;
      script.async = true;
      script.onerror = () => fail(new Error("Could not load Google Maps. Check your connection or content blocker."));
      document.head.append(script);
    });
  }
  const [maps, routes, marker] = await Promise.all([
    google.maps.importLibrary("maps"),
    google.maps.importLibrary("routes"),
    google.maps.importLibrary("marker"),
  ]);
  libraries = { ...maps, ...routes, ...marker };
  $("#api-key").readOnly = true;
  $("#api-key").title = "Reload this page to use a different API key.";
  if (!map) {
    map = new libraries.Map($("#map"), {
      center: { lat: 20, lng: 0 },
      zoom: 2,
      mapId: "DEMO_MAP_ID",
      mapTypeControl: false,
      streetViewControl: false,
    });
    $("#map-placeholder").hidden = true;
  }
}

function renderTabs() {
  $("#tabs").replaceChildren();
  plan.destinations.forEach((destination, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.id = `destination-tab-${index}`;
    button.textContent = destination.name;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", "route-panel");
    button.setAttribute("aria-selected", String(index === activeDestination));
    button.tabIndex = index === activeDestination ? 0 : -1;
    button.addEventListener("click", () => { if (!busy) void showDestination(index); });
    button.addEventListener("keydown", event => {
      const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
      if (busy || !keys.includes(event.key)) return;
      event.preventDefault();
      const count = plan.destinations.length;
      const target = event.key === "Home" ? 0 : event.key === "End" ? count - 1 :
        (index + (event.key === "ArrowRight" ? 1 : -1) + count) % count;
      void showDestination(target);
      $(`#destination-tab-${target}`).focus();
    });
    $("#tabs").append(button);
  });
  $("#route-panel").setAttribute("aria-labelledby", `destination-tab-${activeDestination}`);
}

function makeMarker(position, label, colour, title) {
  const content = document.createElement("span");
  content.className = "waypoint-pin";
  content.style.background = colour;
  content.textContent = label;
  overlays.push(new libraries.AdvancedMarkerElement({ map, position, content, title }));
  bounds.extend(position);
}

function appendText(parent, text, className = "") {
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  paragraph.className = className;
  parent.append(paragraph);
}

function drawResults(entries, destination) {
  clearOverlays();
  $("#route-details").replaceChildren();
  bounds = new google.maps.LatLngBounds();
  let destinationMarked = false;
  let successful = 0;
  entries.forEach((entry, index) => {
    const driver = plan.drivers[index];
    const colour = COLOURS[index % COLOURS.length];
    const card = document.createElement("article");
    card.className = "route-card";
    const heading = document.createElement("h3");
    const swatch = document.createElement("span");
    swatch.className = "route-colour";
    swatch.style.background = colour;
    heading.append(swatch, document.createTextNode(driver.name));
    card.append(heading);
    appendText(card, [driver.origin, ...driver.pickups, destination.address].join(" \u2192 "));
    if (entry.error) {
      appendText(card, entry.error, "route-error");
    } else {
      const route = entry.route;
      successful++;
      overlays.push(new libraries.Polyline({
        map, path: route.path, strokeColor: colour, strokeOpacity: .85, strokeWeight: 5,
      }));
      route.path.forEach(point => bounds.extend(point));
      route.legs.forEach((leg, stop) => makeMarker(
        leg.startLocation, stop === 0 ? String(index + 1) : "P", colour,
        stop === 0 ? `${driver.name}: ${driver.origin}` : `${driver.name} pickup ${stop}: ${driver.pickups[stop - 1]}`,
      ));
      if (!destinationMarked) {
        makeMarker(route.legs.at(-1).endLocation, "D", "#174f46", destination.name);
        destinationMarked = true;
      }
      appendText(card, `${formatDuration(route.durationMillis)} \u00b7 ${(route.distanceMeters / 1000).toFixed(1)} km`, "metrics");
      (route.warnings ?? []).forEach(warning => appendText(card, warning));
    }
    const link = document.createElement("a");
    link.href = mapsLink(driver, destination);
    link.textContent = "Open in Google Maps";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    card.append(link);
    if (driver.pickups.length > 3) {
      appendText(card, "Google Maps navigation links support up to 3 waypoints on mobile browsers and 9 elsewhere. Extra stops may not carry over.");
    }
    $("#route-details").append(card);
  });
  $("#fit-routes").disabled = successful === 0;
  if (successful) map.fitBounds(bounds, 48);
  return successful;
}

async function showDestination(index) {
  activeDestination = index;
  renderTabs();
  const destination = plan.destinations[index];
  $("#map-title").textContent = destination.name;
  $("#map-subtitle").textContent = destination.address;
  clearOverlays();
  $("#route-details").replaceChildren();
  setBusy(true);
  try {
    if (googleFailed) throw new Error("Google authentication failed. Fix your key settings and reload the page.");
    setStatus(`Loading ${plan.drivers.length} car route(s) to ${destination.name}...`);
    if (!results.has(index)) {
      const departureTime = new Date();
      const entries = [];
      // Serial requests avoid bursts; a failed car must not hide the others.
      for (const driver of plan.drivers) {
        try {
          const response = await libraries.Route.computeRoutes(buildRouteRequest(driver, destination, plan.traffic, departureTime));
          if (response.fallbackInfo) throw new Error("Google used fallback routing. Try again rather than displaying a route with different settings.");
          entries.push({ route: assertDrawableRoute(response.routes?.[0]) });
        } catch (error) {
          entries.push({ error: reportError(error, `Route unavailable for ${driver.name}`) });
        }
      }
      results.set(index, entries);
    }
    if (googleFailed) throw new Error("Google authentication failed. Fix your key settings and reload the page.");
    const entries = results.get(index);
    const count = drawResults(entries, destination);
    setStatus(
      `${count} of ${plan.drivers.length} routes shown. ${plan.traffic ? "Current traffic" : "Traffic not included"}. ` +
      (count === plan.drivers.length ? "Colours identify cars, not traffic. Select Show routes to refresh." : "See route errors below. Select Show routes to retry."),
      count === plan.drivers.length ? "info" : "error",
    );
  } catch (error) {
    clearOverlays();
    $("#route-details").replaceChildren();
    setStatus(reportError(error, "Unable to show this destination"), "error");
  } finally {
    setBusy(false);
    renumber();
  }
}

$("#trip-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (busy) return;
  try {
    const nextPlan = readPlan();
    const key = $("#api-key").value.trim();
    if (!key) throw new Error("Enter your Google Maps browser API key first.");
    setBusy(true);
    setStatus("Connecting to Google Maps...");
    await loadGoogle(key);
    plan = nextPlan;
    results = new Map();
    await showDestination(0);
  } catch (error) {
    setStatus(reportError(error, "Unable to load routes"), "error");
  } finally {
    setBusy(false);
    renumber();
  }
});

$("#trip-inputs").addEventListener("input", invalidate);
$("#add-driver").addEventListener("click", () => {
  const card = addDriver();
  invalidate();
  card.querySelector("input").focus();
});
$("#add-destination").addEventListener("click", () => {
  const card = addDestination();
  invalidate();
  card.querySelector("input").focus();
});
driversElement.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  const card = button.closest(".driver-card");
  if (button.classList.contains("remove-driver")) card.remove();
  else if (button.classList.contains("remove-pickup")) button.closest(".pickup-row").remove();
  else if (button.classList.contains("add-pickup")) {
    addPickup(card);
    card.querySelector(".pickups").lastElementChild.querySelector("input").focus();
  }
  renumber();
  invalidate();
});
destinationsElement.addEventListener("click", event => {
  if (event.target.closest(".save-place")) {
    void savePlace(event.target.closest(".destination-card"));
    return;
  }
  if (!event.target.closest(".remove-destination")) return;
  event.target.closest(".destination-card").remove();
  renumber();
  invalidate();
});
destinationsElement.addEventListener("change", event => {
  if (!event.target.matches(".saved-place") || !event.target.value) return;
  const place = savedPlaces[Number(event.target.value)];
  const card = event.target.closest(".destination-card");
  event.target.value = "";
  card.querySelector(".destination-name").value = place.name;
  card.querySelector(".destination-address").value = place.address;
  invalidate();
});

async function savePlace(card) {
  const place = {
    name: card.querySelector(".destination-name").value,
    address: card.querySelector(".destination-address").value,
  };
  try {
    ({ places: savedPlaces } = await fetchLocal("/api/places", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(place),
    }));
    [...destinationsElement.children].forEach(populatePlaces);
    setStatus(`Saved "${place.name.trim()}" to saved-places.json. It now appears in the saved places dropdown.`);
  } catch (error) {
    setStatus(reportError(error, "Could not save place"), "error");
  }
}

async function loadLocalSettings() {
  const [config, places] = await Promise.allSettled([fetchLocal("/api/config"), fetchLocal("/api/places")]);
  if (config.status === "fulfilled" && config.value.apiKey) $("#api-key").value = config.value.apiKey;
  if (places.status === "fulfilled") {
    savedPlaces = places.value.places;
    [...destinationsElement.children].forEach(populatePlaces);
  } else if (places.reason.status && places.reason.status !== 404) {
    setStatus(reportError(places.reason, "Could not load saved places"), "error");
  }
}
$("#fit-routes").addEventListener("click", () => { if (bounds) map.fitBounds(bounds, 48); });

$("#sample").addEventListener("click", () => {
  fillPlan({
    traffic: false,
    drivers: [
      { name: "Alice", origin: "London King's Cross station, London, UK", pickups: ["British Museum, London, UK"] },
      { name: "Charlie", origin: "Paddington station, London, UK", pickups: [] },
      { name: "David", origin: "Greenwich station, London, UK", pickups: [] },
    ],
    destinations: [
      { name: "Covent Garden", address: "Covent Garden, London, UK" },
      { name: "Borough Market", address: "Borough Market, London, UK" },
      { name: "Hyde Park", address: "Hyde Park, London, UK" },
      { name: "Camden Market", address: "Camden Market, London, UK" },
    ],
  });
  setStatus("Sample trip filled using public London landmarks. No routes requested yet.");
});

$("#save-plan").addEventListener("click", () => {
  try {
    const blob = new Blob([JSON.stringify(readPlan(), null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "route-together-trip.json";
    link.click();
    URL.revokeObjectURL(link.href);
    setStatus("Trip file downloaded. API key and route results were not saved.");
  } catch (error) {
    setStatus(reportError(error, "Could not save trip"), "error");
  }
});
$("#load-plan").addEventListener("click", () => $("#load-file").click());
$("#load-file").addEventListener("change", async event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    fillPlan(validatePlan(JSON.parse(await file.text())));
    setStatus("Trip loaded from file. Select Show routes when ready.");
  } catch (error) {
    setStatus(reportError(error, "Could not load trip file"), "error");
  }
});

addDriver();
addDestination();
void loadLocalSettings();
