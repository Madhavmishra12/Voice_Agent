"use client";

import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";

const OPTIONS = [
    { id: "light", label: "Light", icon: Sun },
    { id: "dark", label: "Dark", icon: Moon },
    { id: "system", label: "Same as device", icon: Monitor },
] as const;

/** Appearance choice for the account menu. next-themes stores it per browser. */
export function ThemeMenuItems() {
    const { theme, setTheme } = useTheme();
    // The stored theme is only known in the browser; render no tick until then.
    const [mounted, setMounted] = useState(false);
    useEffect(() => setMounted(true), []);

    return (
        <>
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Appearance</DropdownMenuLabel>
            {OPTIONS.map(({ id, label, icon: Icon }) => (
                <DropdownMenuItem
                    key={id}
                    onSelect={(event) => { event.preventDefault(); setTheme(id); }}
                    className="cursor-pointer"
                >
                    <Icon className="mr-2 h-4 w-4" />
                    {label}
                    {mounted && theme === id && <Check className="ml-auto h-4 w-4" aria-label="selected" />}
                </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
        </>
    );
}
