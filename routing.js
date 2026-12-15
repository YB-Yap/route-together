export const COLOURS = ["#2563eb", "#ea580c", "#9333ea", "#08916d", "#db2777", "#9a6700"];

function text(value, description, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new Error(`${description} is required (maximum ${maxLength} characters).`);
  }
  return value.trim();
}

export function validateDestination(destination, index = 0) {
  return {
    name: text(destination?.name, `Destination ${index + 1} name`, 80),
    address: text(destination?.address, `Destination ${index + 1} address`, 500),
  };
}

export function validatePlan(value) {
  if (!value || !Array.isArray(value.drivers) || !value.drivers.length ||
      !Array.isArray(value.destinations) || !value.destinations.length ||
      typeof value.traffic !== "boolean") {
    throw new Error("Add at least one car and one destination.");
  }
  return {
    traffic: value.traffic,
    drivers: value.drivers.map((driver, index) => {
      if (!driver || !Array.isArray(driver.pickups) || driver.pickups.length > 25) {
        throw new Error(`Car ${index + 1} must have no more than 25 pickup stops.`);
      }
      return {
        name: text(driver.name, `Car ${index + 1} name`, 80),
        origin: text(driver.origin, `Car ${index + 1} starting address`, 500),
        pickups: driver.pickups.map((address, stop) => text(address, `Car ${index + 1} pickup ${stop + 1}`, 500)),
      };
    }),
    destinations: value.destinations.map(validateDestination),
  };
}

function routeLocation(value) {
  const coordinates = value.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/);
  if (!coordinates) return value;
  const lat = Number(coordinates[1]);
  const lng = Number(coordinates[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Error(`Invalid coordinates "${value}". Latitude must be -90 to 90 and longitude -180 to 180.`);
  }
  return { lat, lng };
}

export function buildRouteRequest(driver, destination, traffic, departureTime) {
  return {
    origin: routeLocation(driver.origin),
    destination: routeLocation(destination.address),
    intermediates: driver.pickups.map(location => ({ location: routeLocation(location) })),
    travelMode: "DRIVING",
    routingPreference: traffic ? "TRAFFIC_AWARE" : "TRAFFIC_UNAWARE",
    ...(traffic ? { departureTime } : {}),
    optimizeWaypointOrder: false,
    fields: ["path", "legs", "durationMillis", "distanceMeters", "warnings"],
  };
}

export function assertDrawableRoute(route) {
  if (!route || !Array.isArray(route.path) || route.path.length < 2 ||
      !Array.isArray(route.legs) || !route.legs.length ||
      !Number.isFinite(route.durationMillis) || route.durationMillis < 0 ||
      !Number.isFinite(route.distanceMeters) || route.distanceMeters < 0 ||
      route.legs.some(leg => !leg.startLocation || !leg.endLocation)) {
    throw new Error("Google did not return a complete, drawable route for this car.");
  }
  return route;
}

export function mapsLink(driver, destination) {
  const parameters = new URLSearchParams({
    api: "1",
    origin: driver.origin,
    destination: destination.address,
    travelmode: "driving",
  });
  if (driver.pickups.length) parameters.set("waypoints", driver.pickups.join("|"));
  return `https://www.google.com/maps/dir/?${parameters}`;
}

export function formatDuration(milliseconds) {
  const minutes = Math.ceil(milliseconds / 60000);
  if (minutes < 60) return `${minutes} min`;
  const remaining = minutes % 60;
  return `${Math.floor(minutes / 60)} hr${remaining ? ` ${remaining} min` : ""}`;
}
