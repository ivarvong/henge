// Tiny self-contained geodesic helpers.
//
// All math here is in WGS84-style spherical-Earth approximation, which is
// fine for NYC-scale work (sub-meter accuracy over the borough). If we
// ever take this product to hilly cities or coastal projections we'll
// upgrade to a proper ellipsoidal model; for now the simplicity is the
// feature.
//
// snake_case throughout to match the rest of the engine.

export const R_EARTH_M = 6371008.8;
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export interface lat_lon {
  lat: number;
  lon: number;
}

export interface enu_offset {
  east_m: number;
  north_m: number;
  distance_m: number;
}

// East/North offset in metres from `o` to `t`, using a mean-latitude
// scaling for east. Accurate at NYC-scale (≤30 km, sub-meter error).
export function enu_offset_meters(o: lat_lon, t: lat_lon): enu_offset {
  const mean_lat = ((o.lat + t.lat) / 2) * DEG;
  const east_m = (t.lon - o.lon) * DEG * R_EARTH_M * Math.cos(mean_lat);
  const north_m = (t.lat - o.lat) * DEG * R_EARTH_M;
  return { east_m, north_m, distance_m: Math.hypot(east_m, north_m) };
}

// Forward bearing in degrees, 0=N, 90=E, 180=S, 270=W. Accepts ENU
// offsets so callers that already have the offset don't recompute it.
export function bearing_from_enu(enu: enu_offset): number {
  let bearing = Math.atan2(enu.east_m, enu.north_m) * RAD;
  return ((bearing % 360) + 360) % 360;
}

// Bearing in degrees from `o` to `t`. Convenience wrapper.
export function bearing_to(o: lat_lon, t: lat_lon): number {
  return bearing_from_enu(enu_offset_meters(o, t));
}

// Destination point given a starting point, bearing (degrees, 0=N), and
// distance in metres. Useful for drawing rays from the observer pin out
// along the sun's azimuth on the map. Spherical great-circle formula.
export function project_along_bearing(
  start: lat_lon,
  bearing_deg: number,
  distance_m: number,
): lat_lon {
  const ang_dist = distance_m / R_EARTH_M;
  const brg = bearing_deg * DEG;
  const lat1 = start.lat * DEG;
  const lon1 = start.lon * DEG;
  const sin_lat2 =
    Math.sin(lat1) * Math.cos(ang_dist) +
    Math.cos(lat1) * Math.sin(ang_dist) * Math.cos(brg);
  const lat2 = Math.asin(sin_lat2);
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brg) * Math.sin(ang_dist) * Math.cos(lat1),
      Math.cos(ang_dist) - Math.sin(lat1) * sin_lat2,
    );
  return { lat: lat2 * RAD, lon: ((lon2 * RAD + 540) % 360) - 180 };
}

// Smallest signed delta between two compass bearings, in degrees.
// Result in (-180, 180]. Useful for "is the sun within 0.5° of my
// street's bearing?" queries.
export function bearing_delta(a_deg: number, b_deg: number): number {
  return ((((a_deg - b_deg) % 360) + 540) % 360) - 180;
}
