import test from "node:test";
import assert from "node:assert/strict";
import { validatePlan, validateDestination, buildRouteRequest, assertDrawableRoute, mapsLink, formatDuration } from "./routing.js";

const driver = { name: "Alice", origin: "Home, London", pickups: ["First pickup, London", "Second pickup, London"] };
const destination = { name: "Lunch", address: "Borough Market, London" };

test("car route includes ordered pickups, without optimizing or adding passenger routes", () => {
  const plan = validatePlan({ drivers: [driver], destinations: [destination], traffic: false });
  const request = buildRouteRequest(plan.drivers[0], plan.destinations[0], plan.traffic);
  assert.equal(plan.drivers.length, 1);
  assert.equal(request.origin, driver.origin);
  assert.deepEqual(request.intermediates, driver.pickups.map(location => ({ location })));
  assert.equal(request.destination, destination.address);
  assert.equal(request.optimizeWaypointOrder, false);
  assert.equal(request.routingPreference, "TRAFFIC_UNAWARE");
  assert.equal("departureTime" in request, false);
});

test("direct route has no stops; traffic routes use a supplied common departure time", () => {
  const departure = new Date("2027-01-01T10:00:00Z");
  const request = buildRouteRequest({ ...driver, pickups: [] }, destination, true, departure);
  assert.deepEqual(request.intermediates, []);
  assert.equal(request.routingPreference, "TRAFFIC_AWARE");
  assert.equal(request.departureTime, departure);
});

test("coordinates use literal locations rather than address geocoding", () => {
  const request = buildRouteRequest(
    { ...driver, origin: "51.5, -0.12", pickups: ["-33.86, 151.20"] },
    { ...destination, address: "1.28, 103.85" }, false,
  );
  assert.deepEqual(request.origin, { lat: 51.5, lng: -0.12 });
  assert.deepEqual(request.intermediates, [{ location: { lat: -33.86, lng: 151.20 } }]);
  assert.deepEqual(request.destination, { lat: 1.28, lng: 103.85 });
  assert.throws(() => buildRouteRequest({ ...driver, origin: "91, 0" }, destination, false), /Invalid coordinates/);
  assert.throws(() => buildRouteRequest(driver, { ...destination, address: "0, 181" }, false), /Invalid coordinates/);
});

test("saved plans are validated and trimmed before use", () => {
  const plan = validatePlan({ drivers: [{ ...driver, name: " Alice " }], destinations: [destination], traffic: false, apiKey: "excluded" });
  assert.equal(plan.drivers[0].name, "Alice");
  assert.equal("apiKey" in plan, false);
  for (const invalid of [
    null,
    { drivers: [], destinations: [destination], traffic: false },
    { drivers: [driver], destinations: [], traffic: false },
    { drivers: [{ ...driver, origin: " " }], destinations: [destination], traffic: false },
    { drivers: [{ ...driver, pickups: [""] }], destinations: [destination], traffic: false },
    { drivers: [{ ...driver, pickups: Array(26).fill("Pickup") }], destinations: [destination], traffic: false },
    { drivers: [driver], destinations: [null], traffic: false },
    { drivers: [driver], destinations: [destination], traffic: "false" },
  ]) assert.throws(() => validatePlan(invalid));
});

test("navigation links encode special characters and preserve pickup order", () => {
  const input = { ...driver, origin: "A & B, London", pickups: ["Café, London", "Two + Three, London"] };
  const link = new URL(mapsLink(input, destination));
  assert.equal(link.searchParams.get("origin"), input.origin);
  assert.equal(link.searchParams.get("waypoints"), input.pickups.join("|"));
  assert.equal(link.searchParams.get("destination"), destination.address);
  assert.equal(new URL(mapsLink({ ...input, pickups: [] }, destination)).searchParams.has("waypoints"), false);
});

test("empty or incomplete Google results cannot be displayed as successful routes", () => {
  const route = {
    path: [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }],
    legs: [{ startLocation: { lat: 1, lng: 2 }, endLocation: { lat: 3, lng: 4 } }],
    durationMillis: 3600000,
    distanceMeters: 2000,
  };
  assert.equal(assertDrawableRoute(route), route);
  for (const invalid of [
    undefined, { ...route, path: [] }, { ...route, legs: [] },
    { ...route, durationMillis: undefined }, { ...route, distanceMeters: NaN },
    { ...route, legs: [{}] },
  ]) assert.throws(() => assertDrawableRoute(invalid));
});

test("duration labels round up and carry into hours", () => {
  assert.equal(formatDuration(61000), "2 min");
  assert.equal(formatDuration(3599999), "1 hr");
  assert.equal(formatDuration(3660000), "1 hr 1 min");
});

test("validateDestination trims a saved place and rejects blanks", () => {
  assert.deepEqual(validateDestination({ name: " Lunch ", address: " Borough Market, London " }), destination);
  assert.throws(() => validateDestination({ name: "Lunch", address: "  " }), /address is required/);
  assert.throws(() => validateDestination(undefined), /name is required/);
});
