"use client";

import { FetchItLoader } from "@/components/fetchit/shared/loading";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useRoadRoute } from "@/hooks/use-road-route";
import { MapZoomControls } from "./map-zoom-controls";
import { RoadRouteStatus } from "./road-route-status";
import { MapPinOff } from "lucide-react";
import { loadGoogleMaps } from "@/lib/google-maps-loader";

type Point = { lat: number; lng: number };

export function LiveTrackingMap({
  pickup,
  dropoff,
  rider,
  customer = null,
  preview = false,
  showLiveStatus = true,
  vehicleClass = 'SEDAN',
  routeColor,
  className = "h-full w-full",
}: {
  pickup: Point;
  dropoff: Point;
  rider: Point | null;
  customer?: Point | null;
  preview?: boolean;
  showLiveStatus?: boolean;
  vehicleClass?: string;
  routeColor?: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const riderMarkerRef = useRef<google.maps.Marker | null>(null);
  const customerMarkerRef = useRef<google.maps.Marker | null>(null);
  const manuallyPanned = useRef(false);
  const [showRecenter, setShowRecenter] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mapVersion, setMapVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let pickupMarker: google.maps.Marker | null = null;
    let dropoffMarker: google.maps.Marker | null = null;
    let dragListener: google.maps.MapsEventListener | undefined;

    loadGoogleMaps()
      .then(() => {
        if (cancelled || !containerRef.current) return;

        const map = new window.google.maps.Map(containerRef.current, {
          center: pickup,
          zoom: preview ? 13 : 14,
          disableDefaultUI: true,
          zoomControl: false,
          fullscreenControl: false,
          gestureHandling: "greedy",
          mapTypeControl: false,
          streetViewControl: false,
        });
        manuallyPanned.current = false;
        setShowRecenter(false);
        dragListener = map.addListener("dragstart", () => {
          manuallyPanned.current = true;
          if (!preview) setShowRecenter(true);
        });
        mapRef.current = map;
        setMapVersion(value => value + 1);

        pickupMarker = new window.google.maps.Marker({
          position: pickup,
          map,
          title: "Pickup",
          label: { text: "A", color: "#fff", fontSize: "11px", fontWeight: "700" },
        });
        dropoffMarker = new window.google.maps.Marker({
          position: dropoff,
          map,
          title: "Drop-off",
          label: { text: "B", color: "#fff", fontSize: "11px", fontWeight: "700" },
        });

        const bounds = new window.google.maps.LatLngBounds();
        bounds.extend(pickup);
        bounds.extend(dropoff);
        if (rider) bounds.extend(rider);
        map.fitBounds(bounds, 64);
        setReady(true);
      })
      .catch(() => { if (!cancelled) setFailed(true); });

    return () => {
      cancelled = true;
      dragListener?.remove();
      pickupMarker?.setMap(null);
      dropoffMarker?.setMap(null);
      riderMarkerRef.current?.setMap(null);
      riderMarkerRef.current = null;
      customerMarkerRef.current?.setMap(null);
      customerMarkerRef.current = null;
      mapRef.current = null;
    };
    // Pickup/drop-off belong to one booking and do not change while mounted.
  }, [pickup.lat, pickup.lng, dropoff.lat, dropoff.lng, attempt, preview]);

  const road = useRoadRoute(mapRef, ready, pickup, dropoff, [rider, customer], mapVersion, vehicleClass, manuallyPanned, routeColor);

  function recenterMap() {
    const map = mapRef.current;
    if (!map) return;
    manuallyPanned.current = false;
    setShowRecenter(false);
    const bounds = new window.google.maps.LatLngBounds();
    for (const point of [pickup, dropoff, ...road.path, rider, customer]) if (point) bounds.extend(point);
    map.fitBounds(bounds, 64);
  }

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (!rider) {
      riderMarkerRef.current?.setMap(null);
      riderMarkerRef.current = null;
      return;
    }

    if (!riderMarkerRef.current) {
      riderMarkerRef.current = new window.google.maps.Marker({
        position: rider,
        map,
        title: "Your rider",
        zIndex: 10,
        icon: {
          path: window.google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
          fillColor: "#f97316",
          fillOpacity: 1,
          strokeColor: "#ffffff",
          strokeWeight: 2,
          scale: 7,
        },
      });
    } else {
      riderMarkerRef.current.setPosition(rider);
    }

    if (manuallyPanned.current) return;
    const visible = map.getBounds();
    if (visible && !visible.contains(rider)) map.panTo(rider);
  }, [ready, mapVersion, rider?.lat, rider?.lng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (!customer) {
      customerMarkerRef.current?.setMap(null);
      customerMarkerRef.current = null;
      return;
    }
    if (!customerMarkerRef.current) {
      customerMarkerRef.current = new window.google.maps.Marker({
        position: customer,
        map,
        title: "Your current location",
        zIndex: 20,
        icon: {
          path: window.google.maps.SymbolPath.CIRCLE,
          fillColor: "#2563eb",
          fillOpacity: 1,
          strokeColor: "#ffffff",
          strokeWeight: 3,
          scale: 8,
        },
      });
      if (!manuallyPanned.current) recenterMap();
    } else {
      customerMarkerRef.current.setPosition(customer);
      if (manuallyPanned.current) return;
      const visible = map.getBounds();
      if (visible && !visible.contains(customer)) map.panTo(customer);
    }
  }, [ready, mapVersion, customer?.lat, customer?.lng, pickup.lat, pickup.lng, dropoff.lat, dropoff.lng]);

  if (failed) {
    return (
      <div className={`${className} grid place-items-center bg-muted/40 text-muted-foreground`}>
        <div role="alert" className="space-y-3 p-4 text-center text-sm"><p className="flex items-center justify-center gap-2"><MapPinOff className="h-4 w-4" />Couldn’t load the tracking map.</p><p>Your booking details and contact options are still available.</p><Button type="button" variant="outline" className="min-h-12" onClick={() => { setFailed(false); setReady(false); setAttempt(value => value + 1); }}>Retry tracking map</Button></div>
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <div ref={containerRef} className="absolute inset-0" />
      {!ready && (
        <div className="absolute inset-0 grid place-items-center bg-muted/50">
          <FetchItLoader className="h-6 w-6 text-primary" />
        </div>
      )}
      {ready && !preview && <MapZoomControls onRecenter={showRecenter ? recenterMap : undefined} onZoomIn={() => { const map = mapRef.current; if (map) map.setZoom(Math.min(21, (map.getZoom() ?? 14) + 1)); }} onZoomOut={() => { const map = mapRef.current; if (map) map.setZoom(Math.max(3, (map.getZoom() ?? 14) - 1)); }} />}
      {ready && <RoadRouteStatus loading={road.loading} error={road.error} warnings={road.warnings} onRetry={road.retry} />}
      {ready && !preview && showLiveStatus && !rider && (
        <div className="pointer-events-none absolute bottom-3 left-3 right-20 w-auto rounded-full border bg-card/95 px-3 py-1.5 text-center text-xs font-medium shadow-sm [overflow-wrap:anywhere]">
          Waiting for a location update…
        </div>
      )}
    </div>
  );
}
