"use client";

import { FetchItLoader } from "@/components/fetchit/shared/loading";

// Grab/Uber-style "drop a pin" map. The pin stays fixed in the center of
// the view; the person drags the MAP underneath it to position it. Hitting
// "Confirm this location" reverse-geocodes wherever the pin is pointing
// and reports it back as a real address + coordinates.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Map } from "leaflet";
import { addEndpointMarker, attachTrackpadZoom, createCustomerMap, loadLeaflet } from "@/lib/customer-map";
import { DEFAULT_MAP_CENTER, pinnedLocation, reverseGeocode, type Coordinates } from "@/lib/geoapify";
import { Button } from "@/components/ui/button";
import { Flag, LocateFixed, MapPin } from "lucide-react";
import { useServiceArea } from "@/hooks/use-service-area";
import { cn } from "@/lib/utils";
import type { PlaceValue } from "./place-autocomplete-input";
import styles from "./location-map.module.css";

const MAP_TILE_TIMEOUT_MS = 15_000;
const AREA_ZOOM = 13;
const ADDRESS_ZOOM = 16;
const ROUTE_ATTRIBUTION = '<a href="https://openrouteservice.org/">© openrouteservice.org by HeiGIT</a>';
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const PIN_MOTION = "motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out motion-safe:data-[dragging=true]:-translate-y-1.5";

type SettledPin = Coordinates & { label: string | null };

function samePosition(a: Coordinates, b: Coordinates) {
  return Math.abs(a.lat - b.lat) < 0.000001 && Math.abs(a.lng - b.lng) < 0.000001;
}

function shortMapLabel(label: string) {
  return label.startsWith("Pinned location (") ? "Pinned location" : label.split(",")[0].trim();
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
  pickupReference,
  routeColor = "#c3471b",
  roadPath,
  roadStatus,
  renderPickerPanel,
  pickerButtonClassName,
  previewDropoffAddress = false,
  selectedLabel,
  initialZoom,
}: {
  lat: number | null;
  lng: number | null;
  onConfirm: (place: PlaceValue, zoom: number) => void;
  pinColor?: string;
  mapClassName?: string;
  className?: string;
  confirmLabel?: string;
  restrictToServiceArea?: boolean;
  onBackToSearch?: () => void;
  animatePin?: boolean;
  routePreview?: { pickup: PlaceValue; dropoff: PlaceValue };
  pickupReference?: PlaceValue;
  routeColor?: string;
  roadPath?: Coordinates[];
  roadStatus?: "loading" | "unavailable";
  renderPickerPanel?: (panel: LocationPickerPanel) => ReactNode;
  pickerButtonClassName?: string;
  previewDropoffAddress?: boolean;
  selectedLabel?: string;
  initialZoom?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const selectionRevision = useRef(0);
  const initialView = useRef({ center: lat != null && lng != null ? { lat, lng } : pickupReference, zoom: initialZoom });
  const lastTarget = useRef(initialView.current.center);
  const adjustedPreview = useRef(false);
  const mapRef = useRef<Map | null>(null);
  const confirmRequest = useRef<AbortController | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [settledPin, setSettledPin] = useState<SettledPin | null>(null);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const { area, failed: coverageFailed } = useServiceArea(restrictToServiceArea);
  const checkingCoverage = restrictToServiceArea && !area;
  const previewing = !!routePreview;
  const sheetPicker = !!renderPickerPanel;
  const referenceLat = pickupReference?.lat;
  const referenceLng = pickupReference?.lng;
  const referenceLabel = pickupReference?.label;
  const centerLat = lat ?? referenceLat;
  const centerLng = lng ?? referenceLng;
  const pickupLat = routePreview?.pickup.lat;
  const pickupLng = routePreview?.pickup.lng;
  const pickupLabel = routePreview?.pickup.label;
  const dropoffLat = routePreview?.dropoff.lat;
  const dropoffLng = routePreview?.dropoff.lng;
  const dropoffLabel = routePreview?.dropoff.label;
  const pickerContext = JSON.stringify([confirmLabel, previewing, lat, lng, selectedLabel, referenceLat, referenceLng]);
  const [previousPickerContext, setPreviousPickerContext] = useState(pickerContext);
  if (previousPickerContext !== pickerContext) {
    setPreviousPickerContext(pickerContext);
    setSettledPin(null);
    setConfirming(false);
  }
  const savedSelection = selectedLabel && lat != null && lng != null ? { lat, lng, label: selectedLabel } : null;
  const visibleSelection = previewDropoffAddress && !dragging ? settledPin ?? savedSelection : null;
  // The booking form already explains an invalid selected address. Show a
  // separate message here only when the person drags to an unavailable pin.
  const selectedCoverageError = useMemo(() => area && lat != null && lng != null ? area.serviceAreaMessage(area.serviceAreaIssue({ lat, lng })) : null, [area, lat, lng]);

  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    let tileTimeout: number | undefined;
    loadLeaflet()
      .then(L => {
        if (cancelled || !containerRef.current) return;
        const { center, zoom } = initialView.current;
        const result = createCustomerMap(L, containerRef.current, center ?? DEFAULT_MAP_CENTER, zoom ?? (center ? ADDRESS_ZOOM : AREA_ZOOM), {
          touchZoom: "center",
          zoomSnap: 0,
        });
        mapRef.current = result.map;
        dispose = result.dispose;
        const tileReady = () => {
          window.clearTimeout(tileTimeout);
          if (!cancelled) setReady(true);
        };
        tileTimeout = window.setTimeout(() => { if (!cancelled) setFailed(true); }, MAP_TILE_TIMEOUT_MS);
        result.tiles.once("tileload", tileReady);
      })
      .catch(() => { if (!cancelled) setFailed(true); });

    return () => {
      cancelled = true;
      window.clearTimeout(tileTimeout);
      confirmRequest.current?.abort();
      confirmRequest.current = null;
      mapRef.current = null;
      dispose?.();
    };
  }, [attempt]);

  useEffect(() => () => {
    confirmRequest.current?.abort();
    confirmRequest.current = null;
  }, [pickerContext]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || previewing || !restrictToServiceArea || !area) return;
    const checkCenter = () => {
      const position = map.getCenter();
      const message = area.serviceAreaMessage(area.serviceAreaIssue(position));
      setCoverageError(message);
    };
    map.on("moveend", checkCenter);
    checkCenter();
    return () => { map.off("moveend", checkCenter); };
  }, [ready, previewing, restrictToServiceArea, area]);

  // Re-center (e.g. after picking an address in the search box above) —
  // the pin visually stays put since it's fixed to the viewport; the map
  // itself pans underneath it.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || previewing || centerLat == null || centerLng == null) return;
    const target = { lat: centerLat, lng: centerLng };
    const currentZoom = map.getZoom();
    const zoom = !lastTarget.current && initialZoom == null && currentZoom === AREA_ZOOM ? ADDRESS_ZOOM : currentZoom;
    lastTarget.current = target;
    // The confirmed pickup is already under the pin. Keep those tiles on screen.
    if (!samePosition(map.getCenter(), target)) map.setView(target, zoom, { animate: false });
  }, [ready, previewing, centerLat, centerLng, initialZoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const detachZoom = attachTrackpadZoom(map);
    const container = map.getContainer();
    const preserveView = () => { adjustedPreview.current = true; };
    if (previewing) {
      container.addEventListener("pointerdown", preserveView, true);
      container.addEventListener("wheel", preserveView, { passive: true });
      container.addEventListener("keydown", preserveView, true);
    }
    return () => {
      detachZoom();
      container.removeEventListener("pointerdown", preserveView, true);
      container.removeEventListener("wheel", preserveView);
      container.removeEventListener("keydown", preserveView, true);
    };
  }, [ready, previewing]);

  useEffect(() => {
    adjustedPreview.current = false;
  }, [ready, previewing, pickupLat, pickupLng, dropoffLat, dropoffLng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || previewing || referenceLat == null || referenceLng == null) return;
    let disposed = false;
    let removeMarker: (() => void) | undefined;
    void loadLeaflet().then(L => {
      if (disposed) return;
      const label = document.createElement("span");
      label.className = styles.mapLabel;
      label.textContent = "Pickup";
      if (referenceLabel) label.title = referenceLabel;
      const marker = addEndpointMarker(L, map, { lat: referenceLat, lng: referenceLng }, "Pickup", "#16a34a", "A")
        .bindTooltip(label, { permanent: true, direction: "bottom", offset: [0, 12], className: styles.markerTooltip });
      removeMarker = () => { marker.remove(); };
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; removeMarker?.(); };
  }, [ready, previewing, referenceLat, referenceLng, referenceLabel]);

  useEffect(() => {
    const map = mapRef.current;
    const pin = pinRef.current;
    if (!ready || !map || !pin || !animatePin || previewing) return;
    const settle = () => { delete pin.dataset.dragging; setDragging(false); };
    const dragStart = () => { pin.dataset.dragging = "true"; setDragging(true); };
    map.on("dragstart", dragStart).on("dragend", settle);
    return () => {
      map.off("dragstart", dragStart).off("dragend", settle);
      delete pin.dataset.dragging;
    };
  }, [ready, animatePin, previewing]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !area || previewing || !previewDropoffAddress) return;

    let lastCenter = map.getCenter();
    let movedByDrag = false;
    let timer: number | undefined;
    let request: AbortController | undefined;
    const cancelLookup = () => { window.clearTimeout(timer); request?.abort(); };
    const dragStart = () => {
      movedByDrag = true;
      cancelLookup();
      setSettledPin({ lat: lastCenter.lat, lng: lastCenter.lng, label: null });
    };
    const moveEnd = () => {
      const { lat: pinLat, lng: pinLng } = map.getCenter();
      const position = { lat: pinLat, lng: pinLng };
      if (!movedByDrag && samePosition(lastCenter, position)) return;
      movedByDrag = false;
      cancelLookup();
      lastCenter = map.getCenter();
      if (area.serviceAreaIssue(position)) {
        setSettledPin(null);
        return;
      }
      if (selectedLabel && lat != null && lng != null && samePosition(position, { lat, lng })) {
        setSettledPin({ ...position, label: selectedLabel });
        return;
      }
      setSettledPin({ ...position, label: null });
      const controller = new AbortController();
      request = controller;
      timer = window.setTimeout(async () => {
        const label = await reverseGeocode(position, controller.signal).catch(() => null);
        if (!controller.signal.aborted) setSettledPin({ ...position, label: label ?? pinnedLocation(position) });
      }, 240);
    };
    map.on("dragstart", dragStart).on("moveend", moveEnd);
    return () => {
      cancelLookup();
      map.off("dragstart", dragStart).off("moveend", moveEnd);
    };
  }, [area, lat, lng, previewDropoffAddress, previewing, ready, referenceLat, referenceLng, selectedLabel]);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!ready || !map || !container || pickupLat == null || pickupLng == null || dropoffLat == null || dropoffLng == null) return;

    selectionRevision.current++;
    const pickup = { lat: pickupLat, lng: pickupLng };
    const dropoff = { lat: dropoffLat, lng: dropoffLng };
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    loadLeaflet().then(L => {
      if (cancelled) return;
      const markers = [
        { position: pickup, title: pickupLabel || "Pickup", color: "#16a34a" },
        { position: dropoff, title: dropoffLabel || "Drop-off", color: pinColor },
      ].map(({ position, title, color }) => {
        const label = document.createElement("span");
        label.className = styles.mapLabel;
        label.textContent = shortMapLabel(title);
        return addEndpointMarker(L, map, position, title, color)
          .bindTooltip(label, { permanent: true, direction: "top", offset: [0, -12], className: styles.markerTooltip });
      });
      if (!adjustedPreview.current) {
        map.invalidateSize();
        const bounds = L.latLngBounds([pickup, dropoff]);
        const padding = L.point(Math.min(84, container.clientWidth / 5), Math.min(48, container.clientHeight / 5));
        map.fitBounds(bounds, { padding, maxZoom: 15, animate: !window.matchMedia(REDUCED_MOTION_QUERY).matches });
      }
      cleanup = () => { markers.forEach(marker => marker.remove()); };
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; cleanup?.(); };
  }, [ready, pickupLat, pickupLng, pickupLabel, dropoffLat, dropoffLng, dropoffLabel, pinColor]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !previewing || !roadPath || roadPath.length < 2) return;

    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void loadLeaflet().then(L => {
      if (cancelled) return;
      const shouldAnimate = !window.matchMedia(REDUCED_MOTION_QUERY).matches;
      // Directions may arrive after the preview is already visible. Add the
      // line without resetting the camera, endpoint markers, or loaded tiles.
      const routeLine = L.polyline(roadPath, {
        color: routeColor,
        opacity: 0.95,
        weight: 5,
        interactive: false,
        className: shouldAnimate ? styles.routeReveal : undefined,
      }).addTo(map);
      routeLine.getElement()?.setAttribute("pathLength", "1");
      map.attributionControl.addAttribution(ROUTE_ATTRIBUTION);
      cleanup = () => {
        map.attributionControl.removeAttribution(ROUTE_ATTRIBUTION);
        routeLine.remove();
      };
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; cleanup?.(); };
  }, [ready, previewing, roadPath, routeColor]);

  function recenter() {
    const map = mapRef.current;
    const center = centerLat != null && centerLng != null ? { lat: centerLat, lng: centerLng } : DEFAULT_MAP_CENTER;
    if (map) map.setView(center, map.getZoom(), { animate: !window.matchMedia(REDUCED_MOTION_QUERY).matches });
  }

  async function handleConfirm() {
    const map = mapRef.current;
    if (!map || confirmRequest.current) return;
    const selection = previewDropoffAddress ? visibleSelection : null;
    if (previewDropoffAddress && !selection?.label) return;
    const { lat: pinLat, lng: pinLng } = selection ?? map.getCenter();
    const pos = { lat: pinLat, lng: pinLng };
    if (restrictToServiceArea && !area) return;
    const unavailable = restrictToServiceArea && area ? area.serviceAreaMessage(area.serviceAreaIssue(pos)) : null;
    setCoverageError(unavailable);
    if (unavailable) return;

    const existingLabel = selection?.label ?? (selectedLabel && lat != null && lng != null && samePosition(pos, { lat, lng }) ? selectedLabel : null);
    if (existingLabel) {
      onConfirm({ ...pos, label: existingLabel }, map.getZoom());
      return;
    }
    const controller = new AbortController();
    confirmRequest.current = controller;
    const revision = selectionRevision.current;
    setConfirming(true);
    const label = await reverseGeocode(pos, controller.signal).catch(() => null);
    if (controller.signal.aborted) return;
    confirmRequest.current = null;
    setConfirming(false);
    if (revision !== selectionRevision.current || !samePosition(pos, map.getCenter())) return;
    onConfirm({ ...pos, label: label ?? pinnedLocation(pos) }, map.getZoom());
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
      <p role="alert">Couldn’t load the map. Address saved.</p>
      <Button type="button" variant="outline" className="min-h-12" onClick={() => { setFailed(false); setReady(false); setConfirming(false); setAttempt(value => value + 1); }}>Retry map</Button>
    </div>
  ) : (
      <div
        className={cn("relative overflow-hidden rounded-md border", onBackToSearch ? "min-h-40 flex-1 sm:min-h-72" : mapClassName)}
        role={previewing ? "region" : undefined}
        aria-label={previewing ? "Pickup and drop-off map preview" : undefined}
      >
        <div ref={containerRef} className={styles.mapCanvas} inert={!ready} />
        {ready && previewing && roadStatus && (
          <p role="status" className="pointer-events-none absolute left-16 right-auto top-2 max-w-[calc(100%-4.5rem)] rounded-md border bg-card px-2 py-1 text-xs text-card-foreground shadow-sm">
            {roadStatus === "loading" ? "Finding road route…" : "Road route unavailable"}
          </p>
        )}
        {ready && previewing && roadPath && roadPath.length >= 2 && (
          <p role="status" className="sr-only">Estimated road route shown.</p>
        )}
        <div data-ready={ready} aria-hidden={ready} className={cn("flex items-center justify-center text-sm text-muted-foreground", styles.loadingSurface)}>
          {!ready && <p role="status" className="flex items-center gap-2"><FetchItLoader className="h-4 w-4" /> Loading map…</p>}
        </div>
        {/* Pin fixed to the center of the viewport — the map pans underneath it. */}
        {ready && !previewing && (
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-full">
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
            {!failed && <p className="text-sm text-muted-foreground">Drag the map to move the pin.</p>}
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
        {ready && <p className="mt-2 text-xs text-muted-foreground">Move the map, then confirm the pin.</p>}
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
