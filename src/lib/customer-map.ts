import type { Map, MapOptions } from "leaflet";
import { GEOAPIFY_ATTRIBUTION, geoapifyKey, type Coordinates } from "@/lib/geoapify";

type Leaflet = typeof import("leaflet");
const OSM_ATTRIBUTION = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> contributors';
const GEOAPIFY_MAP_ATTRIBUTION = `Powered by ${GEOAPIFY_ATTRIBUTION} · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · ${OSM_ATTRIBUTION}`;

export function loadLeaflet() {
  return import("leaflet");
}

export function createCustomerMap(
  L: Leaflet,
  container: HTMLElement,
  center: Coordinates,
  zoom: number,
  options?: MapOptions,
) {
  const map = L.map(container, { scrollWheelZoom: false, maxZoom: 19, ...options }).setView(center, zoom);
  const tileUrl = geoapifyKey
    ? `https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=${encodeURIComponent(geoapifyKey)}`
    : "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  const tiles = L.tileLayer(tileUrl, {
    maxZoom: 19,
    attribution: geoapifyKey ? GEOAPIFY_MAP_ATTRIBUTION : OSM_ATTRIBUTION,
  }).addTo(map);
  const observer = new ResizeObserver(() => {
    if (container.clientWidth && container.clientHeight) map.invalidateSize({ debounceMoveend: true });
  });
  observer.observe(container);
  return {
    map,
    tiles,
    dispose() {
      observer.disconnect();
      map.remove();
    },
  };
}

export function addEndpointMarker(
  L: Leaflet,
  map: Map,
  position: Coordinates,
  title: string,
  color: string,
  letter?: "A" | "B",
) {
  const dot = document.createElement("span");
  dot.className = "grid size-6 place-items-center rounded-full border-2 border-white text-xs font-bold text-white shadow-md";
  dot.style.backgroundColor = color;
  dot.textContent = letter ?? "";
  return L.marker(position, {
    title,
    alt: title,
    keyboard: false,
    interactive: false,
    icon: L.divIcon({ className: "", html: dot, iconSize: [24, 24], iconAnchor: [12, 12] }),
  }).addTo(map);
}

export function attachTrackpadZoom(map: Map) {
  const container = map.getContainer();
  let pinchDelta = 0;
  let frame: number | undefined;
  const zoomWithTrackpad = (event: WheelEvent) => {
    // Chromium reports trackpad pinches as Ctrl+wheel events.
    if (!event.ctrlKey) return;
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? container.clientHeight
      : 1;
    pinchDelta -= event.deltaY * unit / 120;
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      const zoom = map.getZoom();
      const next = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), zoom + pinchDelta));
      if (next !== zoom) map.setZoom(next, { animate: false });
      pinchDelta = 0;
      frame = undefined;
    });
  };
  container.addEventListener("wheel", zoomWithTrackpad, { passive: false });
  return () => {
    container.removeEventListener("wheel", zoomWithTrackpad);
    if (frame !== undefined) cancelAnimationFrame(frame);
  };
}
