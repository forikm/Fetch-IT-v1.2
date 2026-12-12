"use client";

import type { FitBoundsOptions, Map, Polyline } from "leaflet";
import { loadLeaflet } from "@/lib/customer-map";
import { useEffect, useRef, useState, type RefObject } from "react";
import { requestRoadRoute, roadRouteKey, type RoadPoint, type RoadRoute } from "@/lib/road-route";

export function useRoadRoute(mapRef: RefObject<Map | null>, ready: boolean, pickup: RoadPoint, dropoff: RoadPoint, extraPoints: (RoadPoint | null)[], mapVersion = 0, vehicleClass = 'SEDAN', manuallyPanned?: RefObject<boolean>, routeColor = "#ea580c", currentPath?: RoadPoint[], fitOptions?: FitBoundsOptions) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; route?: RoadRoute; error?: string } | null>(null);
  const extras = useRef(extraPoints);
  useEffect(() => { extras.current = extraPoints; }, [extraPoints]);
  const key = roadRouteKey(pickup, dropoff, vehicleClass) + ":" + attempt + ":" + mapVersion;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let cancelled = false;
    let line: Polyline | null = null;
    void Promise.all([
      currentPath ? Promise.resolve({ path: currentPath, warnings: [] }) :
        requestRoadRoute({ lat: pickup.lat, lng: pickup.lng }, { lat: dropoff.lat, lng: dropoff.lng }, vehicleClass),
      loadLeaflet(),
    ]).then(([route, L]) => {
      if (cancelled) return;
      line = L.polyline(route.path, { color: routeColor, opacity: 0.9, weight: 5, interactive: false }).addTo(map);
      if (!manuallyPanned?.current) {
        const points = [pickup, dropoff, ...route.path, ...extras.current].filter(point => point !== null);
        map.fitBounds(L.latLngBounds(points), fitOptions ?? { padding: [32, 32], maxZoom: 16 });
      }
      setState({ key, route });
    }).catch(error => {
      if (!cancelled) setState({ key, error: (error instanceof Error ? error.message : "Road route unavailable.") + ' Pickup and drop-off pins are still shown.' });
    });
    return () => { cancelled = true; line?.remove(); };
  }, [mapRef, ready, pickup.lat, pickup.lng, dropoff.lat, dropoff.lng, key, vehicleClass, manuallyPanned, routeColor, currentPath, fitOptions]);
  const current = state?.key === key ? state : null;
  return {
    loading: ready && !current,
    error: current?.error ?? null,
    path: current?.route?.path ?? [],
    warnings: current?.route?.warnings ?? [],
    retry: () => setAttempt(value => value + 1),
  };
}
