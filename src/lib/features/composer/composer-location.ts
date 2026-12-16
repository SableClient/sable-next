export function coordinateText(value: number): string {
  return String(Number(value.toFixed(6)));
}

/** `uncertainty` in metres becomes RFC 5870's `u` parameter. */
export function geoUriFor(
  latitude: number,
  longitude: number,
  uncertainty?: number
): string | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90) return null;
  if (longitude < -180 || longitude > 180) return null;

  const uri = `geo:${coordinateText(latitude)},${coordinateText(longitude)}`;
  if (uncertainty === undefined || !Number.isFinite(uncertainty) || uncertainty <= 0) return uri;
  return `${uri};u=${Math.round(uncertainty)}`;
}

/** Equirectangular approximation, close enough below a few kilometres. */
export function metresBetween(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number }
): number {
  const radians = Math.PI / 180;
  const x =
    (b.longitude - a.longitude) * radians * Math.cos(((a.latitude + b.latitude) / 2) * radians);
  const y = (b.latitude - a.latitude) * radians;
  return Math.hypot(x, y) * 6_371_000;
}
