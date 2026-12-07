"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Settings, LogOut } from "lucide-react";

export function ProfileMenu({ name, onSettings, onLogout }: {
  name?: string | null;
  onSettings: () => void;
  onLogout: () => void;
}) {
  const initial = name?.[0]?.toUpperCase() ?? "?";

  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        className="grid min-h-12 min-w-12 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Open profile menu"
      >
        <Avatar className="h-9 w-9">
          <AvatarFallback className="bg-primary/15 font-semibold text-primary">{initial}</AvatarFallback>
        </Avatar>
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-52">
      <DropdownMenuLabel className="truncate">{name ?? "Account"}</DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onSettings}>
        <Settings aria-hidden="true" className="size-4" /> Settings
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onLogout} className="text-destructive focus:text-destructive">
        <LogOut aria-hidden="true" className="size-4" /> Log out
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}
