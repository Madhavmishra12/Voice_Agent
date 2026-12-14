"use client";

import Link from 'next/link';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';

export interface CampaignAdvancedSettingsProps {
    // Concurrency
    maxConcurrency: string;
    onMaxConcurrencyChange: (value: string) => void;
    singleCallMode?: boolean;
    effectiveLimit: number;
    orgConcurrentLimit: number;
    fromNumbersCount: number;
    rateLimitPerSecond: string;
    onRateLimitPerSecondChange: (value: string) => void;
    outboundBlockedReason?: string | null;
    // Retry config
    retryEnabled: boolean;
    onRetryEnabledChange: (value: boolean) => void;
    maxRetries: string;
    onMaxRetriesChange: (value: string) => void;
    retryDelaySeconds: string;
    onRetryDelaySecondsChange: (value: string) => void;
    retryOnBusy: boolean;
    onRetryOnBusyChange: (value: boolean) => void;
    retryOnNoAnswer: boolean;
    onRetryOnNoAnswerChange: (value: boolean) => void;
    retryOnVoicemail: boolean;
    onRetryOnVoicemailChange: (value: boolean) => void;
    // Circuit breaker config
    circuitBreakerEnabled: boolean;
    onCircuitBreakerEnabledChange: (value: boolean) => void;
    circuitBreakerFailureThreshold: string;
    onCircuitBreakerFailureThresholdChange: (value: string) => void;
    circuitBreakerWindowSeconds: string;
    onCircuitBreakerWindowSecondsChange: (value: string) => void;
    circuitBreakerMinCalls: string;
    onCircuitBreakerMinCallsChange: (value: string) => void;
}

export default function CampaignAdvancedSettings({
    maxConcurrency, onMaxConcurrencyChange, singleCallMode = false, effectiveLimit, orgConcurrentLimit, fromNumbersCount,
    rateLimitPerSecond, onRateLimitPerSecondChange, outboundBlockedReason,
    retryEnabled, onRetryEnabledChange, maxRetries, onMaxRetriesChange,
    retryDelaySeconds, onRetryDelaySecondsChange,
    retryOnBusy, onRetryOnBusyChange, retryOnNoAnswer, onRetryOnNoAnswerChange,
    retryOnVoicemail, onRetryOnVoicemailChange,
    circuitBreakerEnabled, onCircuitBreakerEnabledChange,
    circuitBreakerFailureThreshold, onCircuitBreakerFailureThresholdChange,
    circuitBreakerWindowSeconds, onCircuitBreakerWindowSecondsChange,
    circuitBreakerMinCalls, onCircuitBreakerMinCallsChange,
}: CampaignAdvancedSettingsProps) {
    return (
        <div className="space-y-6">
            {/* Max Concurrent Calls */}
            <div className="space-y-2">
                <Label htmlFor="max-concurrency">Max Concurrent Calls</Label>
                <Input
                    id="max-concurrency"
                    type="number"
                    placeholder={`Default: ${effectiveLimit}`}
                    value={singleCallMode ? '1' : maxConcurrency}
                    onChange={(e) => onMaxConcurrencyChange(e.target.value)}
                    min={1}
                    max={effectiveLimit}
                    disabled={singleCallMode}
                />
                <p className="text-sm text-muted-foreground">
                    {singleCallMode
                        ? 'A call interval is set, so contacts run one at a time.'
                        : `Maximum number of simultaneous calls. Leave empty to use ${effectiveLimit}.`}
                    {fromNumbersCount > 0 && ` You have ${fromNumbersCount} CLI${fromNumbersCount !== 1 ? 's' : ''} and an org limit of ${orgConcurrentLimit}.`}
                </p>
                {fromNumbersCount > 0 && (
                    <p className="text-sm text-muted-foreground">
                        Caller IDs rotate across calls and may be reused on simultaneous calls.
                    </p>
                )}
                {outboundBlockedReason && (
                    <p className="text-sm text-warning">
                        {outboundBlockedReason}{' '}
                        <Link href="/telephony-configurations" className="underline font-medium">Open Telephony Configuration</Link>.
                    </p>
                )}
            </div>

            <div className="space-y-2">
                <Label htmlFor="dial-rate">Calls Started per Second</Label>
                <Input
                    id="dial-rate"
                    type="number"
                    min={1}
                    max={orgConcurrentLimit}
                    step={1}
                    required
                    value={rateLimitPerSecond}
                    onChange={(e) => onRateLimitPerSecondChange(e.target.value)}
                />
                <p className="text-sm text-muted-foreground">
                    Maximum new calls this campaign can start each second. Default: 1. Your account allows up to {orgConcurrentLimit}.
                </p>
            </div>

            {/* Retry Configuration */}
            <div className="space-y-4">
                <div className="flex items-center justify-between">
                    <div>
                        <Label htmlFor="retry-enabled">Enable Retries</Label>
                        <p className="text-sm text-muted-foreground">
                            Automatically retry failed calls
                        </p>
                    </div>
                    <Switch
                        id="retry-enabled"
                        checked={retryEnabled}
                        onCheckedChange={onRetryEnabledChange}
                    />
                </div>

                {retryEnabled && (
                    <div className="space-y-4 pl-4 border-l-2 border-muted">
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="max-retries">Max Retries</Label>
                                <Input
                                    id="max-retries"
                                    type="number"
                                    value={maxRetries}
                                    onChange={(e) => onMaxRetriesChange(e.target.value)}
                                    min={0}
                                    max={10}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="retry-delay">Retry Delay (seconds)</Label>
                                <Input
                                    id="retry-delay"
                                    type="number"
                                    value={retryDelaySeconds}
                                    onChange={(e) => onRetryDelaySecondsChange(e.target.value)}
                                    min={30}
                                    max={3600}
                                />
                            </div>
                        </div>

                        <div className="space-y-3">
                            <Label>Retry On</Label>
                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-sm">Busy Signal</span>
                                    <Switch checked={retryOnBusy} onCheckedChange={onRetryOnBusyChange} />
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-sm">No Answer</span>
                                    <Switch checked={retryOnNoAnswer} onCheckedChange={onRetryOnNoAnswerChange} />
                                </div>
                                <div className="flex items-center justify-between">
                                    <span className="text-sm">Voicemail</span>
                                    <Switch checked={retryOnVoicemail} onCheckedChange={onRetryOnVoicemailChange} />
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            <Separator />

            {/* Circuit Breaker */}
            <div className="space-y-4">
                <div className="flex items-center justify-between">
                    <div>
                        <Label htmlFor="circuit-breaker-enabled">Circuit Breaker</Label>
                        <p className="text-sm text-muted-foreground">
                            Auto-pause campaign on high failure rates
                        </p>
                    </div>
                    <Switch
                        id="circuit-breaker-enabled"
                        checked={circuitBreakerEnabled}
                        onCheckedChange={onCircuitBreakerEnabledChange}
                    />
                </div>

                {circuitBreakerEnabled && (
                    <div className="space-y-4 pl-4 border-l-2 border-muted">
                        <div className="space-y-2">
                            <Label htmlFor="cb-failure-threshold">Failure Threshold (%)</Label>
                            <Input
                                id="cb-failure-threshold"
                                type="number"
                                value={circuitBreakerFailureThreshold}
                                onChange={(e) => onCircuitBreakerFailureThresholdChange(e.target.value)}
                                min={1}
                                max={100}
                            />
                            <p className="text-sm text-muted-foreground">
                                Pause when failure rate exceeds this percentage
                            </p>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label htmlFor="cb-window">Window (seconds)</Label>
                                <Input
                                    id="cb-window"
                                    type="number"
                                    value={circuitBreakerWindowSeconds}
                                    onChange={(e) => onCircuitBreakerWindowSecondsChange(e.target.value)}
                                    min={30}
                                    max={600}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="cb-min-calls">Min Calls in Window</Label>
                                <Input
                                    id="cb-min-calls"
                                    type="number"
                                    value={circuitBreakerMinCalls}
                                    onChange={(e) => onCircuitBreakerMinCallsChange(e.target.value)}
                                    min={1}
                                    max={100}
                                />
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
