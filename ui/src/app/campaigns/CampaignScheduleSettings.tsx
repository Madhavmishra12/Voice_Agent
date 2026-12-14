"use client";

import { Plus, X } from "lucide-react";
import { useId } from "react";
import TimezoneSelect, { type ITimezoneOption } from "react-timezone-select";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

export type TimeSlot = { day_of_week: number; start_time: string; end_time: string };

interface CampaignScheduleSettingsProps {
    callIntervalMinutes: string;
    onCallIntervalMinutesChange: (value: string) => void;
    scheduleEnabled: boolean;
    onScheduleEnabledChange: (value: boolean) => void;
    scheduleTimezone: ITimezoneOption | string;
    onScheduleTimezoneChange: (value: ITimezoneOption | string) => void;
    timeSlots: TimeSlot[];
    onTimeSlotsChange: (value: TimeSlot[]) => void;
}

export function getTimezoneValue(tz: ITimezoneOption | string): string {
    return typeof tz === "string" ? tz : tz.value;
}

const timezoneSelectStyles = {
    control: (base: Record<string, unknown>, state: { isFocused: boolean }) => ({
        ...base,
        minHeight: "36px",
        fontSize: "14px",
        backgroundColor: "var(--background)",
        borderColor: state.isFocused ? "var(--ring)" : "var(--border)",
        boxShadow: state.isFocused ? "0 0 0 2px color-mix(in srgb, var(--ring) 20%, transparent)" : "none",
        "&:hover": { borderColor: "var(--border)" },
    }),
    menu: (base: Record<string, unknown>) => ({
        ...base,
        zIndex: 9999,
        backgroundColor: "var(--popover)",
        border: "1px solid var(--border)",
        boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
    }),
    menuList: (base: Record<string, unknown>) => ({ ...base, backgroundColor: "var(--popover)", padding: 0 }),
    option: (base: Record<string, unknown>, state: { isSelected: boolean; isFocused: boolean }) => ({
        ...base,
        backgroundColor: state.isSelected || state.isFocused ? "var(--accent)" : "var(--popover)",
        color: "var(--foreground)",
        cursor: "pointer",
        "&:active": { backgroundColor: "var(--accent)" },
    }),
    singleValue: (base: Record<string, unknown>) => ({ ...base, color: "var(--foreground)" }),
    input: (base: Record<string, unknown>) => ({ ...base, color: "var(--foreground)" }),
    placeholder: (base: Record<string, unknown>) => ({ ...base, color: "var(--muted-foreground)" }),
    indicatorSeparator: (base: Record<string, unknown>) => ({ ...base, backgroundColor: "var(--border)" }),
    dropdownIndicator: (base: Record<string, unknown>) => ({
        ...base,
        color: "var(--muted-foreground)",
        "&:hover": { color: "var(--foreground)" },
    }),
};

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function CampaignScheduleSettings({
    callIntervalMinutes,
    onCallIntervalMinutesChange,
    scheduleEnabled,
    onScheduleEnabledChange,
    scheduleTimezone,
    onScheduleTimezoneChange,
    timeSlots,
    onTimeSlotsChange,
}: CampaignScheduleSettingsProps) {
    const timezoneSelectId = useId();

    return (
        <section className="space-y-5 rounded-lg border p-5">
            <div>
                <h2 className="text-lg font-semibold">Call timing</h2>
                <p className="text-sm text-muted-foreground">
                    Contacts are called in sheet order. Set a gap and the hours when calls may start.
                </p>
            </div>

            <div className="max-w-xs space-y-2">
                <Label htmlFor="call-interval">Time between call starts (minutes)</Label>
                <Input
                    id="call-interval"
                    type="number"
                    min={1}
                    max={1440}
                    step={1}
                    value={callIntervalMinutes}
                    onChange={(event) => onCallIntervalMinutesChange(event.target.value)}
                    placeholder="No minimum gap"
                />
                <p className="text-xs text-muted-foreground">
                    New campaigns default to 15 minutes. A set interval limits this campaign to one active call.
                </p>
            </div>

            <div className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <Label htmlFor="schedule-enabled">Allowed calling hours</Label>
                        <p className="text-sm text-muted-foreground">
                            Calls wait until the next allowed window if this campaign is started outside it.
                        </p>
                    </div>
                    <Switch
                        id="schedule-enabled"
                        checked={scheduleEnabled}
                        onCheckedChange={onScheduleEnabledChange}
                    />
                </div>

                {scheduleEnabled && (
                    <div className="space-y-4 border-l-2 border-muted pl-4">
                        <div className="space-y-2">
                            <Label>Timezone</Label>
                            <TimezoneSelect
                                instanceId={timezoneSelectId}
                                value={scheduleTimezone}
                                onChange={onScheduleTimezoneChange}
                                styles={timezoneSelectStyles}
                            />
                        </div>

                        <div className="space-y-3">
                            <Label>Calling windows</Label>
                            {timeSlots.map((slot, index) => (
                                <div key={index} className="flex flex-wrap items-center gap-2">
                                    <Select
                                        value={String(slot.day_of_week)}
                                        onValueChange={(value) => {
                                            const next = [...timeSlots];
                                            next[index] = { ...next[index], day_of_week: Number(value) };
                                            onTimeSlotsChange(next);
                                        }}
                                    >
                                        <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="-1">Every day</SelectItem>
                                            {DAYS.map((day, dayIndex) => (
                                                <SelectItem key={day} value={String(dayIndex)}>{day}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <Input
                                        aria-label={`Window ${index + 1} start`}
                                        type="time"
                                        value={slot.start_time}
                                        onChange={(event) => {
                                            const next = [...timeSlots];
                                            next[index] = { ...next[index], start_time: event.target.value };
                                            onTimeSlotsChange(next);
                                        }}
                                        className="w-[130px]"
                                    />
                                    <span className="text-sm text-muted-foreground">to</span>
                                    <Input
                                        aria-label={`Window ${index + 1} end`}
                                        type="time"
                                        value={slot.end_time}
                                        onChange={(event) => {
                                            const next = [...timeSlots];
                                            next[index] = { ...next[index], end_time: event.target.value };
                                            onTimeSlotsChange(next);
                                        }}
                                        className="w-[130px]"
                                    />
                                    {timeSlots.length > 1 && (
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            aria-label={`Remove window ${index + 1}`}
                                            onClick={() => onTimeSlotsChange(timeSlots.filter((_, itemIndex) => itemIndex !== index))}
                                        >
                                            <X className="h-4 w-4" />
                                        </Button>
                                    )}
                                </div>
                            ))}
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => onTimeSlotsChange([
                                    ...timeSlots,
                                    { day_of_week: -1, start_time: "10:00", end_time: "18:00" },
                                ])}
                            >
                                <Plus className="mr-1 h-4 w-4" /> Add calling window
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </section>
    );
}
