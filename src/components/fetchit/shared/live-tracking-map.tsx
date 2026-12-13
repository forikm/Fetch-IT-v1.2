"use client";

import { FetchItLoader } from "@/components/fetchit/shared/loading";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useRoadRoute } from "@/hooks/use-road-route";
import { MapZoomControls } from "./map-zoom-controls";
import { RoadRouteStatus } from "./road-route-status";
import { MapPinOff } from "lucide-react";
import type { CircleMarker, FitBoundsOptions, Map } from "leaflet";
import { addEndpointMarker, attachTrackpadZoom, createCustomerMap, loadLeaflet } from "@/lib/customer-map";

type Point = { lat: number; lng: number };
const ROAD_ATTRIBUTION = '<a href="https://openrouteservice.org/">© openrouteservice / HeiGIT</a>';

const previewFit: FitBoundsOptions = { padding: [32, 32], maxZoom: 16 };
// Leave room inside the map for the zoom controls and location banner.
const trackingFit: FitBoundsOptions = {
  paddingTopLeft: [32, 32], paddingBottomRight: [82, 74], maxZoom: 16, animate: false,
};

export function LiveTrackingMap({
  pickup,
  dropoff,
  rider,
  riderName,
  customer = null,
  preview = false,
  showLiveStatus = true,
  vehicleClass = 'SEDAN',
  currentRoute,
  proposedRoute,
  routeColor,
  className = "h-full w-full",
}: {
  pickup: Point;
  dropoff: Point;
  rider: Point | null;
  riderName?: string | null;
  customer?: Point | null;
  preview?: boolean;
  showLiveStatus?: boolean;
  vehicleClass?: string;
  currentRoute?: [number, number][];
  proposedRoute?: [number, number][];
  routeColor?: string;
  className?: string;
}) {
  const name = riderName?.trim();
  const riderLabel = name ? `Rider: ${name}` : "Rider";
  const fitOptions = preview || !showLiveStatus ? previewFit : trackingFit;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | null>(null);
  const riderMarkerRef = useRef<CircleMarker | null>(null);
  const customerMarkerRef = useRef<CircleMarker | null>(null);
  const manuallyPanned = useRef(false);
  const [showRecenter, setShowRecenter] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mapVersion, setMapVersion] = useState(0);
  const leaflet = useRef<Awaited<ReturnType<typeof loadLeaflet>> | null>(null);

  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    let detachPinch: (() => void) | undefined;

    loadLeaflet()
      .then(L => {
        if (cancelled || !containerRef.current) return;
        const created = createCustomerMap(L, containerRef.current, pickup, preview ? 13 : 14, {
          zoomControl: false,
          zoomSnap: 0,
        });
        const { map } = created;
        dispose = () => { map.off("dragstart", onDragStart); created.dispose(); };
        detachPinch = attachTrackpadZoom(map);
        manuallyPanned.current = false;
        setShowRecenter(false);
        function onDragStart() {
          manuallyPanned.current = true;
          if (!preview) setShowRecenter(true);
        }
        map.on("dragstart", onDragStart);
        mapRef.current = map;
        leaflet.current = L;
        addEndpointMarker(L, map, pickup, "Pickup", "#16a34a", "A");
        addEndpointMarker(L, map, dropoff, "Drop-off", "#dc2626", "B");
        map.fitBounds(L.latLngBounds([pickup, dropoff]), fitOptions);
        setMapVersion(value => value + 1);
        setReady(true);
      })
      .catch(() => { if (!cancelled) setFailed(true); });

    return () => {
      cancelled = true;
      detachPinch?.();
      dispose?.();
      riderMarkerRef.current = null;
      customerMarkerRef.current = null;
      mapRef.current = null;
      leaflet.current = null;
    };
  }, [pickup.lat, pickup.lng, dropoff.lat, dropoff.lng, attempt, preview, fitOptions]);

  const currentPath = useMemo(() => currentRoute?.map(([lng, lat]) => ({ lat, lng })), [currentRoute]);
  const proposedPath = useMemo(() => proposedRoute?.map(([lng, lat]) => ({ lat, lng })), [proposedRoute]);
  const road = useRoadRoute(mapRef, ready, pickup, dropoff, [rider, ...(proposedPath ?? [])], mapVersion, vehicleClass, manuallyPanned, routeColor, currentPath, fitOptions);

  const hasRoad = road.path.length > 1;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !hasRoad) return;
    map.attributionControl.addAttribution(ROAD_ATTRIBUTION);
    return () => { map.attributionControl.removeAttribution(ROAD_ATTRIBUTION); };
  }, [hasRoad, mapVersion]);

  useEffect(() => {
    const map = mapRef.current;
    const L = leaflet.current;
    if (!ready || !map || !L || !proposedPath?.length) return;
    const alternative = L.polyline(proposedPath, { color: "#be7800", weight: 6, dashArray: "10 7", interactive: false }).addTo(map);
    if (!manuallyPanned.current) map.fitBounds(alternative.getBounds().extend(pickup).extend(dropoff), fitOptions);
    return () => { alternative.remove(); };
  }, [ready, mapVersion, proposedPath, fitOptions, pickup.lat, pickup.lng, dropoff.lat, dropoff.lng]);

  function recenterMap() {
    const map = mapRef.current;
    const L = leaflet.current;
    if (!map || !L) return;
    manuallyPanned.current = false;
    setShowRecenter(false);
    const points = [pickup, dropoff, ...road.path, ...(proposedPath ?? []), rider].filter(point => point !== null);
    map.fitBounds(L.latLngBounds(points), fitOptions);
  }

  useEffect(() => {
    const map = mapRef.current;
    const L = leaflet.current;
    if (!ready || !map || !L) return;
    if (!rider) {
      riderMarkerRef.current?.remove();
      riderMarkerRef.current = null;
      return;
    }
    const marker = riderMarkerRef.current;
    if (marker) {
      marker.setLatLng(rider);
      const label = marker.getTooltip()?.getContent();
      if (label instanceof HTMLElement && label.textContent !== riderLabel) {
        label.textContent = riderLabel;
        marker.setTooltipContent(label);
      }
    } else {
      const label = document.createElement("span");
      label.className = "block max-w-40 whitespace-normal wrap-anywhere text-center";
      label.textContent = riderLabel;
      riderMarkerRef.current = L.circleMarker(rider, {
        radius: 8, color: "#ffffff", weight: 2, fillColor: "#f97316", fillOpacity: 1,
      }).bindTooltip(label, { permanent: true, direction: "top", offset: [0, -10], opacity: 1 }).addTo(map);
    }
    if (!manuallyPanned.current && !map.getBounds().contains(rider)) map.panTo(rider);
  }, [ready, mapVersion, rider?.lat, rider?.lng, riderLabel]);

  useEffect(() => {
    const map = mapRef.current;
    const L = leaflet.current;
    if (!ready || !map || !L) return;
    if (!customer) {
      customerMarkerRef.current?.remove();
      customerMarkerRef.current = null;
      return;
    }
    if (!customerMarkerRef.current) {
      customerMarkerRef.current = L.circleMarker(customer, {
        radius: 8, color: "#ffffff", weight: 3, fillColor: "#2563eb", fillOpacity: 1,
      }).bindTooltip("You", { permanent: true, direction: "bottom", offset: [0, 10], opacity: 1 }).addTo(map);
    } else customerMarkerRef.current.setLatLng(customer);
  }, [ready, mapVersion, customer?.lat, customer?.lng]);

  if (failed) {
    return (
      <div className={`${className} grid place-items-center bg-muted/40 text-muted-foreground`}>
        <div role="alert" className="space-y-3 p-4 text-center text-sm"><p className="flex items-center justify-center gap-2"><MapPinOff className="h-4 w-4" />Couldn’t load the tracking map.</p><p>Your booking details and contact options are still available.</p><Button type="button" variant="outline" className="min-h-12" onClick={() => { setFailed(false); setReady(false); setAttempt(value => value + 1); }}>Retry tracking map</Button></div>
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <div ref={containerRef} className="absolute inset-0 z-0 [&:has(.gm-style)_.leaflet-bottom.leaflet-right]:top-0! [&:has(.gm-style)_.leaflet-bottom.leaflet-right]:bottom-auto!" />
      {!ready && (
        <div className="absolute inset-0 grid place-items-center bg-muted/50">
          <FetchItLoader className="h-6 w-6 text-primary" />
        </div>
      )}
      {ready && !preview && <MapZoomControls onRecenter={showRecenter ? recenterMap : undefined} onZoomIn={() => { const map = mapRef.current; if (map) map.zoomIn(); }} onZoomOut={() => { const map = mapRef.current; if (map) map.zoomOut(); }} />}
      {ready && <RoadRouteStatus loading={road.loading} error={road.error} warnings={road.warnings} onRetry={road.retry} />}
      {ready && !preview && showLiveStatus && !rider && (
        <div className="pointer-events-none absolute bottom-7 left-3 right-20 w-auto rounded-full border bg-card/95 px-3 py-1.5 text-center text-xs font-medium shadow-sm [overflow-wrap:anywhere]">
          Waiting for a location update…
        </div>
      )}
    </div>
  );
}
