"use client";

import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { MapPin } from "lucide-react";
import { FetchItLoader } from "@/components/fetchit/shared/loading";
import { Input } from "@/components/ui/input";
import { geoapifyKey, searchAddresses, type PlaceValue } from "@/lib/geoapify";
import { cn } from "@/lib/utils";

export type { PlaceValue } from "@/lib/geoapify";

export function PlaceAutocompleteInput({
  placeholder,
  value,
  onChange,
  onInvalid,
  onTextChange,
  required,
  className,
  id,
  describedBy,
  guidance = "Choose an address suggestion or select a pin on the map.",
}: {
  placeholder: string;
  value: string;
  onChange: (place: PlaceValue) => void;
  onInvalid?: () => void;
  onTextChange: (text: string) => void;
  required?: boolean;
  className?: string;
  id?: string;
  describedBy?: string;
  guidance?: string | null;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [search, setSearch] = useState<{ query: string; places: PlaceValue[]; failed?: boolean }>();
  const term = query.trim();
  const searching = !!geoapifyKey && focused && term.length >= 3 && term === value.trim();
  const result = searching && search?.query === term ? search : undefined;
  const places = result?.places ?? [];
  const open = places.length > 0;

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchAddresses(term, controller.signal)
        .then(places => {
          if (!controller.signal.aborted) setSearch({ query: term, places });
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearch({ query: term, places: [], failed: true });
        });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [searching, term]);

  function select(place: PlaceValue) {
    setQuery("");
    setActive(-1);
    onChange(place);
  }

  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (!searching || event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        if (!open) return;
        event.preventDefault();
        const position = event.key === "ArrowDown"
          ? (active + 1) % places.length
          : (active <= 0 ? places.length - 1 : active - 1);
        setActive(position);
        document.getElementById(listId + "-" + position)?.scrollIntoView({ block: "nearest" });
        break;
      }
      case "Enter":
        if (open && places[active]) {
          event.preventDefault();
          select(places[active]);
        }
        break;
      case "Escape":
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        setFocused(false);
        setActive(-1);
        break;
    }
  }

  return (
    <div
      className="relative min-w-0 sm:col-span-3"
      onBlur={event => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setFocused(false);
        setActive(-1);
      }}
    >
      <div className="relative">
        <MapPin aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && places[active] ? listId + "-" + active : undefined}
          aria-describedby={describedBy}
          placeholder={placeholder}
          value={value}
          onFocus={() => setFocused(true)}
          onKeyDown={handleKeys}
          onChange={event => {
            const text = event.target.value;
            onTextChange(text);
            onInvalid?.();
            setFocused(true);
            setActive(-1);
            setQuery(text);
          }}
          required={required}
          className={cn("px-9", className)}
          autoComplete="off"
        />
        {searching && !result && <FetchItLoader className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />}
      </div>
      {open && (
        <div className="mt-1 rounded-xl border bg-popover text-popover-foreground shadow-sm">
          <ul id={listId} role="listbox" aria-label="Address suggestions" className="max-h-44 overflow-auto p-1">
            {places.map((place, index) => (
              <li key={place.label + "," + place.lat + "," + place.lng} role="presentation">
                <button
                  id={listId + "-" + index}
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  tabIndex={-1}
                  className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-accent aria-selected:bg-accent"
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => select(place)}
                >
                  {place.label}
                </button>
              </li>
            ))}
          </ul>
          <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
            Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer" className="underline">Geoapify</a>
          </p>
        </div>
      )}
      {guidance && !searching && geoapifyKey && <p className="mt-1 text-xs text-muted-foreground">{guidance}</p>}
      {(!geoapifyKey || result?.failed) && (
        <p role="status" className="mt-1 text-xs text-muted-foreground">Address search is unavailable. Choose a location on the map.</p>
      )}
      {result && !result.failed && !open && (
        <p role="status" className="mt-1 text-xs text-muted-foreground">No addresses found. Try a nearby landmark or use the map.</p>
      )}
    </div>
  );
}
