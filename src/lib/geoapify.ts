export type Coordinates = { lat: number; lng: number };
export type PlaceValue = Coordinates & { label: string };

export const geoapifyKey = process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY?.trim();
export const DEFAULT_MAP_CENTER: Coordinates = { lat: 16.0206, lng: 120.2321 };
export const GEOAPIFY_ATTRIBUTION = '<a href="https://www.geoapify.com/">Geoapify</a>';

type GeocodingResult = { formatted?: string; lat?: number; lon?: number };

async function geocode(
  operation: "autocomplete" | "reverse",
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<GeocodingResult[]> {
  if (!geoapifyKey) return [];
  const query = new URLSearchParams({ ...params, format: "json", apiKey: geoapifyKey });
  const timeout = AbortSignal.timeout(6000);
  const response = await fetch(`https://api.geoapify.com/v1/geocode/${operation}?${query}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error("Address lookup is unavailable");
  const data: { results?: GeocodingResult[] } = await response.json();
  return data.results ?? [];
}

export async function searchAddresses(text: string, signal: AbortSignal): Promise<PlaceValue[]> {
  const results = await geocode("autocomplete", {
    text,
    filter: "countrycode:ph",
    bias: `proximity:${DEFAULT_MAP_CENTER.lng},${DEFAULT_MAP_CENTER.lat}`,
    limit: "5",
  }, signal);
  const places: PlaceValue[] = [];
  for (const { formatted, lat, lon } of results) {
    if (formatted && typeof lat === "number" && Number.isFinite(lat) && typeof lon === "number" && Number.isFinite(lon)) {
      places.push({ label: formatted, lat, lng: lon });
    }
  }
  return places;
}

export async function reverseGeocode({ lat, lng }: Coordinates, signal?: AbortSignal): Promise<string | null> {
  const [result] = await geocode("reverse", { lat: String(lat), lon: String(lng), limit: "1" }, signal);
  return result?.formatted || null;
}

export function pinnedLocation({ lat, lng }: Coordinates) {
  return `Pinned location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
}
