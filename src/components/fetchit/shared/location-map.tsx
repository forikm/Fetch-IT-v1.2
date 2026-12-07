"use client";

import { FetchItLoader } from "@/components/fetchit/shared/loading";

// Grab/Uber-style "drop a pin" map. The pin stays fixed in the center of
// the view; the person drags the MAP underneath it to position it. Hitting
// "Confirm this location" reverse-geocodes wherever the pin is pointing
// and reports it back as a real address + coordinates.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadGoogleMaps } from "@/lib/google-maps-loader";
import { Button } from "@/components/ui/button";
import { MapZoomControls } from "./map-zoom-controls";
import { Flag, LocateFixed, MapPin } from "lucide-react";
import { useServiceArea } from "@/hooks/use-service-area";
import { cn } from "@/lib/utils";
import type { PlaceValue } from "./place-autocomplete-input";
import styles from "./location-map.module.css";

// Lingayen, Pangasinan, Philippines — used as the map's starting view
// whenever no address has been picked yet.
const DEFAULT_CENTER = { lat: 16.0206, lng: 120.2321 };

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const PIN_MOTION = "motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out motion-safe:data-[dragging=true]:-translate-y-1.5";
const MAP_TILE_TIMEOUT_MS = 15000;

type Position = google.maps.LatLngLiteral;
type SettledPin = Position & { draftKey: string; label: string | null };

function readCenter(map: google.maps.Map): Position {
  const center = map.getCenter();
  return { lat: center.lat(), lng: center.lng() };
}

function samePosition(a: Position, b: Position) {
  return Math.abs(a.lat - b.lat) < 0.000001 && Math.abs(a.lng - b.lng) < 0.000001;
}

function pinnedLocation(position: Position) {
  return `Pinned location (${position.lat.toFixed(4)}, ${position.lng.toFixed(4)})`;
}

function shortMapLabel(label: string) {
  return label.startsWith("Pinned location (") ? "Pinned location" : label.split(",")[0].trim();
}

function showRouteOverview(
  map: google.maps.Map,
  container: HTMLDivElement,
  points: Position[],
  animate = true,
  pullBack = false,
) {
  // Keep the whole route in view, including turns away from the two stops.
  const worldY = (lat: number) => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2;
  let minLng = Infinity, maxLng = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const point of points) {
    const y = worldY(point.lat);
    minLng = Math.min(minLng, point.lng);
    maxLng = Math.max(maxLng, point.lng);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const centerY = (minY + maxY) / 2;
  const center = {
    lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * centerY))) * 180 / Math.PI,
    lng: (minLng + maxLng) / 2,
  };
  const worldWidth = 256 * (maxLng - minLng) / 360;
  const worldHeight = 256 * (maxY - minY);
  const scale = Math.min(Math.max(1, container.clientWidth - 184) / worldWidth, Math.max(1, container.clientHeight - 100) / worldHeight);
  const start = map.getCenter();
  const startZoom = map.getZoom();
  const zoomCap = pullBack && startZoom !== undefined && startZoom >= 13 ? Math.min(15, startZoom - 0.45) : 15;
  const zoom = Math.max(0, Math.min(zoomCap, Math.log2(scale)));
  const reducedMotion = window.matchMedia(REDUCED_MOTION_QUERY);
  if (!animate || reducedMotion.matches || !start || startZoom === undefined) {
    map.moveCamera({ center, zoom });
    return;
  }

  const startLat = start.lat();
  const startLng = start.lng();
  const startedAt = performance.now();
  let frameId: number;
  const move = (now: number) => {
    const progress = reducedMotion.matches ? 1 : Math.min(1, (now - startedAt) / 480);
    const eased = progress * progress * (3 - 2 * progress);
    map.moveCamera({
      center: { lat: startLat + (center.lat - startLat) * eased, lng: startLng + (center.lng - startLng) * eased },
      zoom: startZoom + (zoom - startZoom) * eased,
    });
    if (progress < 1) frameId = requestAnimationFrame(move);
  };
  frameId = requestAnimationFrame(move);
  return () => cancelAnimationFrame(frameId);
}

export type LocationPickerPanel = {
  confirmButton?: ReactNode;
  coverageWarning?: string;
  mapAvailable: boolean;
  pinLabel?: string;
  resolvingPin?: boolean;
};

export function LocationMap({
  lat,
  lng,
  onConfirm,
  pinColor = "#dc2626",
  mapClassName = "h-48",
  className,
  confirmLabel = "Use this location",
  restrictToServiceArea = false,
  onBackToSearch,
  animatePin = false,
  routePreview,
  routeColor = "#c3471b",
  roadPath,
  roadStatus,
  renderPickerPanel,
  pickerButtonClassName,
  previewDropoffAddress = false,
  selectedLabel,
}: {
  lat: number | null;
  lng: number | null;
  onConfirm: (place: { lat: number; lng: number; label: string }) => void;
  pinColor?: string;
  mapClassName?: string;
  className?: string;
  confirmLabel?: string;
  restrictToServiceArea?: boolean;
  onBackToSearch?: () => void;
  animatePin?: boolean;
  routePreview?: { pickup: PlaceValue; dropoff: PlaceValue };
  routeColor?: string;
  roadPath?: Position[];
  roadStatus?: "loading" | "unavailable";
  renderPickerPanel?: (panel: LocationPickerPanel) => ReactNode;
  pickerButtonClassName?: string;
  previewDropoffAddress?: boolean;
  selectedLabel?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const selectionRevision = useRef(0);
  const initialCenter = useRef(lat != null && lng != null ? { lat, lng } : null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const geocoderRef = useRef<google.maps.Geocoder | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const confirmationPending = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [settledPin, setSettledPin] = useState<SettledPin | null>(null);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const { area, failed: coverageFailed } = useServiceArea(restrictToServiceArea);
  const checkingCoverage = restrictToServiceArea && !area;
  const previewing = !!routePreview;
  const sheetPicker = !!renderPickerPanel;
  const pickupLat = routePreview?.pickup.lat;
  const pickupLng = routePreview?.pickup.lng;
  const pickupLabel = routePreview?.pickup.label;
  const dropoffLat = routePreview?.dropoff.lat;
  const dropoffLng = routePreview?.dropoff.lng;
  const dropoffLabel = routePreview?.dropoff.label;
  const draftKey = JSON.stringify([lat, lng, selectedLabel]);
  const visibleSelection = previewDropoffAddress && !dragging
    ? settledPin?.draftKey === draftKey
      ? settledPin
      : selectedLabel && lat != null && lng != null ? { lat, lng, label: selectedLabel } : null
    : null;
  // The booking form already explains an invalid selected address. Show a
  // separate message here only when the person drags to an unavailable pin.
  const selectedCoverageError = useMemo(() => area && lat != null && lng != null ? area.serviceAreaMessage(area.serviceAreaIssue({ lat, lng })) : null, [area, lat, lng]);

  // One-time map setup.
  useEffect(() => {
    let cancelled = false;
    let tilesLoaded: google.maps.MapsEventListener | undefined;
    let tileTimeout: number | undefined;
    const finishWaitingForTiles = () => {
      tilesLoaded?.remove();
      tilesLoaded = undefined;
      window.clearTimeout(tileTimeout);
    };
    loadGoogleMaps()
      .then(() => {
        const container = containerRef.current;
        if (cancelled || !container) return;
        const center = initialCenter.current;
        const map = new window.google.maps.Map(container, {
          center: center ?? DEFAULT_CENTER,
          zoom: center ? 16 : 13,
          backgroundColor: getComputedStyle(container).backgroundColor,
          colorScheme: container.closest(".dark") ? "DARK" : "LIGHT",
          disableDefaultUI: true,
          zoomControl: false,
          gestureHandling: "greedy",
        });
        mapRef.current = map;
        geocoderRef.current = new window.google.maps.Geocoder();
        // A constructed map can still be a blank canvas on a cold connection.
        tilesLoaded = map.addListener("tilesloaded", () => {
          finishWaitingForTiles();
          if (!cancelled) setReady(true);
        });
        tileTimeout = window.setTimeout(() => {
          finishWaitingForTiles();
          if (!cancelled) setFailed(true);
        }, MAP_TILE_TIMEOUT_MS);
      })
      .catch(() => { if (!cancelled) setFailed(true); });

    return () => {
      cancelled = true;
      finishWaitingForTiles();
      mapRef.current = null;
      geocoderRef.current = null;
      confirmationPending.current = false;
    };
  }, [attempt]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || previewing || !restrictToServiceArea || !area) return;
    const checkCenter = () => {
      const position = map.getCenter();
      const message = area.serviceAreaMessage(area.serviceAreaIssue({ lat: position.lat(), lng: position.lng() }));
      setCoverageError(message);
    };
    const listener = map.addListener("idle", checkCenter);
    checkCenter();
    return () => listener.remove();
  }, [ready, previewing, restrictToServiceArea, area]);

  // Re-center (e.g. after picking an address in the search box above) —
  // the pin visually stays put since it's fixed to the viewport; the map
  // itself pans underneath it.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || previewing || lat == null || lng == null) return;
    if (animatePin && window.matchMedia(REDUCED_MOTION_QUERY).matches) {
      map.moveCamera({ center: { lat, lng }, zoom: 16 });
    } else {
      map.panTo({ lat, lng });
      map.setZoom(16);
    }
  }, [ready, previewing, animatePin, lat, lng]);

  useEffect(() => {
    const map = mapRef.current;
    const pin = pinRef.current;
    if (!ready || !map || !pin || !animatePin || previewing) return;
    const settle = () => { delete pin.dataset.dragging; setDragging(false); };
    const dragStart = map.addListener("dragstart", () => { pin.dataset.dragging = "true"; setDragging(true); });
    const dragEnd = map.addListener("dragend", settle);
    return () => {
      dragStart.remove();
      dragEnd.remove();
      delete pin.dataset.dragging;
    };
  }, [ready, animatePin, previewing]);

  useEffect(() => {
    const map = mapRef.current;
    const geocoder = geocoderRef.current;
    if (!ready || !map || !area || previewing || !previewDropoffAddress) return;

    let lastCenter = readCenter(map);
    let draggingMap = false;
    let movedByDrag = false;
    let timer: number | undefined;
    let revision = 0;
    const dragStart = map.addListener("dragstart", () => {
      draggingMap = true;
      movedByDrag = true;
      revision++;
      window.clearTimeout(timer);
      setSettledPin({ ...lastCenter, draftKey, label: null });
    });
    const dragEnd = map.addListener("dragend", () => { draggingMap = false; });
    const idle = map.addListener("idle", () => {
      const position = readCenter(map);
      if (draggingMap || (!movedByDrag && samePosition(lastCenter, position))) return;
      movedByDrag = false;
      lastCenter = position;
      window.clearTimeout(timer);
      const current = ++revision;
      if (area.serviceAreaIssue(position)) {
        setSettledPin(null);
        return;
      }
      if (selectedLabel && lat != null && lng != null && samePosition(position, { lat, lng })) {
        setSettledPin({ ...position, draftKey, label: selectedLabel });
        return;
      }

      setSettledPin({ ...position, draftKey, label: null });
      const finish = (label: string) => {
        if (current === revision) setSettledPin({ ...position, draftKey, label });
      };
      timer = window.setTimeout(() => {
        if (!geocoder) finish(pinnedLocation(position));
        else geocoder.geocode({ location: position }, (results, status) => {
          const address = status === "OK" ? results?.[0]?.formatted_address : undefined;
          finish(address || pinnedLocation(position));
        });
      }, 160);
    });
    return () => {
      revision++;
      window.clearTimeout(timer);
      dragStart.remove();
      dragEnd.remove();
      idle.remove();
    };
  }, [area, draftKey, lat, lng, previewDropoffAddress, previewing, ready, selectedLabel]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || pickupLat == null || pickupLng == null || dropoffLat == null || dropoffLng == null) return;

    selectionRevision.current++;
    map.setOptions({ gestureHandling: "none", zoomControl: false, keyboardShortcuts: false, isFractionalZoomEnabled: true });
    const pickup = { lat: pickupLat, lng: pickupLng };
    const dropoff = { lat: dropoffLat, lng: dropoffLng };
    const markers = [
      { position: pickup, label: shortMapLabel(pickupLabel ?? "") || "Pickup", title: pickupLabel || "Pickup", color: "#16a34a" },
      { position: dropoff, label: shortMapLabel(dropoffLabel ?? "") || "Drop-off", title: dropoffLabel || "Drop-off", color: pinColor },
    ].map(({ position, label, title, color }) => new window.google.maps.Marker({
      map, position, title, clickable: false,
      label: { text: label, className: styles.mapLabel, color: "#183b33", fontSize: "11px", fontWeight: "600" },
      icon: { path: window.google.maps.SymbolPath.CIRCLE, labelOrigin: new window.google.maps.Point(0, -2.5), scale: 10, fillColor: color, fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2 },
    }));
    return () => {
      markers.forEach(marker => marker.setMap(null));
      map.setOptions({ gestureHandling: "greedy", zoomControl: false, keyboardShortcuts: true, isFractionalZoomEnabled: false });
    };
  }, [ready, pickupLat, pickupLng, pickupLabel, dropoffLat, dropoffLng, dropoffLabel, pinColor]);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!ready || !map || !container || pickupLat == null || pickupLng == null || dropoffLat == null || dropoffLng == null) return;

    const points = [{ lat: pickupLat, lng: pickupLng }, { lat: dropoffLat, lng: dropoffLng }, ...(roadPath ?? [])];
    const routeLine = roadPath && roadPath.length >= 2 ? new window.google.maps.Polyline({
      map,
      path: roadPath,
      strokeColor: routeColor,
      strokeOpacity: 0.95,
      strokeWeight: 5,
      clickable: false,
    }) : null;
    const cancelMove = showRouteOverview(map, container, points, animatePin, !routeLine && animatePin);
    let width = container.clientWidth;
    let height = container.clientHeight;
    const resize = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      const nextHeight = container.clientHeight;
      if (!nextWidth || !nextHeight || (nextWidth === width && nextHeight === height)) return;
      width = nextWidth;
      height = nextHeight;
      cancelMove?.();
      showRouteOverview(map, container, points, false);
    });
    resize.observe(container);
    return () => {
      cancelMove?.();
      resize.disconnect();
      routeLine?.setMap(null);
    };
  }, [ready, pickupLat, pickupLng, dropoffLat, dropoffLng, roadPath, animatePin, routeColor]);

  function recenter() {
    const center = lat != null && lng != null ? { lat, lng } : DEFAULT_CENTER;
    const zoom = lat != null && lng != null ? 16 : 13;
    const map = mapRef.current;
    if (!map) return;
    if (window.matchMedia(REDUCED_MOTION_QUERY).matches) map.moveCamera({ center, zoom });
    else {
      map.panTo(center);
      map.setZoom(zoom);
    }
  }

  function handleConfirm() {
    const map = mapRef.current;
    const geocoder = geocoderRef.current;
    if (!map || confirmationPending.current) return;
    const selection = previewDropoffAddress ? visibleSelection : null;
    if (previewDropoffAddress && !selection?.label) return;
    const pos = selection ? { lat: selection.lat, lng: selection.lng } : readCenter(map);
    if (restrictToServiceArea && !area) return;
    const unavailable = restrictToServiceArea && area ? area.serviceAreaMessage(area.serviceAreaIssue(pos)) : null;
    setCoverageError(unavailable);
    if (unavailable) return;

    if (selection?.label) {
      onConfirm({ ...pos, label: selection.label });
      return;
    }

    if (!geocoder) {
      onConfirm({ ...pos, label: pinnedLocation(pos) });
      return;
    }
    const revision = selectionRevision.current;
    confirmationPending.current = true;
    setConfirming(true);
    geocoder.geocode({ location: pos }, (results, status) => {
      if (mapRef.current !== map) return;
      confirmationPending.current = false;
      setConfirming(false);
      if (revision !== selectionRevision.current) return;
      const label =
        status === "OK" && results && results[0]
          ? results[0].formatted_address
          : pinnedLocation(pos);
      onConfirm({ ...pos, label });
    });
  }

  const coverageWarning = coverageError && (!sheetPicker || coverageError !== selectedCoverageError) ? coverageError : undefined;
  const confirmButton = !previewing && (ready || sheetPicker || onBackToSearch) ? (
    <Button
      type="button"
      variant={sheetPicker || onBackToSearch ? "default" : "outline"}
      size={sheetPicker || onBackToSearch ? "default" : "sm"}
      onClick={handleConfirm}
      disabled={failed || !ready || dragging || confirming || !!coverageError || checkingCoverage || (previewDropoffAddress && !visibleSelection?.label)}
      className={pickerButtonClassName ?? (onBackToSearch ? "min-h-12 min-w-0 px-2 text-base" : "mt-2 w-full text-xs")}
    >
      {confirming ? <><FetchItLoader className="mr-1.5 h-3 w-3" /> Looking up address…</> : confirmLabel}
    </Button>
  ) : undefined;

  const map = failed ? (
    <div className="m-4 space-y-3 rounded-xl border bg-muted/30 p-4 text-sm">
      <p role="alert">The map couldn’t load. Your address is kept.</p>
      <Button type="button" variant="outline" className="min-h-12" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>Retry map</Button>
    </div>
  ) : (
      <div
        className={cn("relative overflow-hidden rounded-md border", onBackToSearch ? "min-h-40 flex-1 sm:min-h-72" : mapClassName)}
        role={previewing ? "region" : undefined}
        aria-label={previewing ? "Pickup and drop-off map preview" : undefined}
      >
        <div ref={containerRef} className={styles.mapCanvas} inert={!ready} />
        {ready && previewing && roadStatus && (
          <p role="status" className="absolute left-2 top-2 rounded-md border bg-card px-2 py-1 text-xs text-card-foreground shadow-sm">
            {roadStatus === "loading" ? "Finding road route…" : "Road route unavailable"}
          </p>
        )}
        {ready && previewing && roadPath && roadPath.length >= 2 && (
          <>
            <p role="status" className="sr-only">Estimated road route shown.</p>
            <p className="absolute bottom-6 left-2 rounded bg-card px-1.5 py-0.5 text-[10px] text-card-foreground shadow-sm">
              <a href="https://openrouteservice.org/" target="_blank" rel="noreferrer" className="underline">© openrouteservice.org by HeiGIT</a>
              {" · "}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">© OpenStreetMap contributors</a>
            </p>
          </>
        )}
        <div data-ready={ready} aria-hidden={ready} className={cn("flex items-center justify-center text-sm text-muted-foreground", styles.loadingSurface)}>
          {!ready && <p role="status" className="flex items-center gap-2"><FetchItLoader className="h-4 w-4" /> Loading map…</p>}
        </div>
        {ready && !sheetPicker && !previewing && <MapZoomControls onZoomIn={() => { const map = mapRef.current; if (map) map.setZoom(Math.min(21, (map.getZoom() ?? 13) + 1)); }} onZoomOut={() => { const map = mapRef.current; if (map) map.setZoom(Math.max(3, (map.getZoom() ?? 13) - 1)); }} />}
        {/* Pin fixed to the center of the viewport — the map pans underneath it. */}
        {ready && !previewing && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full">
            <div ref={pinRef} className={animatePin ? PIN_MOTION : undefined}>
              {visibleSelection?.label && !coverageWarning && (
                <span className={cn(styles.mapLabel, styles.centerPinLabel)} aria-hidden="true">{shortMapLabel(visibleSelection.label)}</span>
              )}
              {sheetPicker ? (
                <div className="relative flex size-9 items-center justify-center rounded-full border-2 border-white text-white shadow-md" style={{ backgroundColor: pinColor }}>
                  <Flag className="size-4" aria-hidden="true" />
                  <span aria-hidden="true" className="absolute -bottom-2 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-white shadow-sm" />
                </div>
              ) : <MapPin className="h-9 w-9 drop-shadow-md" style={{ color: pinColor }} fill={pinColor} strokeWidth={1.5} />}
            </div>
          </div>
        )}
        {ready && !previewing && sheetPicker && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Recenter map"
            onClick={recenter}
            className="absolute right-4 bottom-7 z-10 size-10 rounded-xl bg-background shadow-sm"
          >
            <LocateFixed className="size-5" />
          </Button>
        )}
      </div>
  );

  if (!renderPickerPanel && !previewing) {
    if (onBackToSearch) {
      return (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6">
            {!failed && <p className="text-sm text-muted-foreground">Drag the map to position the pin.</p>}
            {coverageWarning && <p role="status" className="text-sm text-destructive">{coverageWarning}</p>}
            {ready && checkingCoverage && (
              <p role="status" className={coverageFailed ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
                {coverageFailed ? "Service-area checks couldn’t load. Refresh the page to try again." : "Checking service area…"}
              </p>
            )}
            {map}
          </div>
          <div className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)] gap-2 border-t bg-background px-4 py-3 sm:px-6">
            <Button type="button" variant="outline" className="min-h-12 px-3 text-sm" onClick={onBackToSearch}>Search address</Button>
            {confirmButton}
          </div>
        </>
      );
    }

    return (
      <div>
        {coverageError && <p role="status" className="mb-2 text-sm text-destructive">{coverageError}</p>}
        {map}
        {ready && <p className="mt-2 text-xs text-muted-foreground">Move the map to position the pin, then confirm the location below.</p>}
        {ready && confirmButton}
      </div>
    );
  }

  return (
    <div className={className}>
      {map}
      {!previewing && renderPickerPanel?.({
        confirmButton: failed ? undefined : confirmButton,
        coverageWarning,
        mapAvailable: !failed,
        pinLabel: coverageWarning ? undefined : visibleSelection?.label ?? undefined,
        resolvingPin: visibleSelection?.label === null && !coverageWarning,
      })}
    </div>
  );
}
