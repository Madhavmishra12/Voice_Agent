'use client';

import { Copy, Headphones, Loader2 } from 'lucide-react';
import posthog from 'posthog-js';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { PostHogEvent } from '@/constants/posthog-events';
import { copyTextToClipboard } from '@/lib/clipboard';
import { downloadFile, downloadTextFile, getSignedUrl } from '@/lib/files';

export function MediaPreviewDialog() {
    const [isOpen, setIsOpen] = useState(false);
    const [audioSignedUrl, setAudioSignedUrl] = useState<string | null>(null);
    const [transcriptContent, setTranscriptContent] = useState<string | null>(null);
    const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
    const [recordingKey, setRecordingKey] = useState<string | null>(null);
    const [transcriptKey, setTranscriptKey] = useState<string | null>(null);
    const [mediaLoading, setMediaLoading] = useState(false);
    const [audioUnavailable, setAudioUnavailable] = useState(false);

    const openPreview = useCallback(
        async (
            recordingUrl: string | null,
            transcriptUrl: string | null,
            runId: number,
            fallbackTranscript: string | null = null,
        ) => {
            if (!recordingUrl && !transcriptUrl && !fallbackTranscript?.trim()) return;
            setMediaLoading(true);
            setAudioSignedUrl(null);
            setTranscriptContent(fallbackTranscript?.trim() || null);
            setRecordingKey(recordingUrl);
            setTranscriptKey(transcriptUrl);
            setSelectedRunId(runId);
            setAudioUnavailable(!recordingUrl);
            setIsOpen(true);

            try {
                const [audioResult, transcriptResult] = await Promise.all([
                    recordingUrl ? getSignedUrl(recordingUrl) : null,
                    transcriptUrl ? getSignedUrl(transcriptUrl, true) : null,
                ]);

                if (audioResult) {
                    setAudioSignedUrl(audioResult);
                } else if (recordingUrl) {
                    setAudioUnavailable(true);
                }

                if (transcriptResult) {
                    const response = await fetch(transcriptResult);
                    if (!response.ok) {
                        throw new Error(`Failed to fetch transcript: ${response.status}`);
                    }
                    const text = await response.text();
                    if (text.trim()) setTranscriptContent(text);
                    posthog.capture(PostHogEvent.TRANSCRIPT_VIEWED, {
                        run_id: runId,
                        source: 'media_preview_dialog',
                        transcript_length: text.length,
                    });
                }
            } catch (error) {
                console.error('Error loading run preview:', error);
                if (!fallbackTranscript?.trim()) toast.error('Failed to load transcript');
            } finally {
                setMediaLoading(false);
            }
        },
        [],
    );

    const copyTranscript = async () => {
        if (mediaLoading || !transcriptContent) return;

        try {
            await copyTextToClipboard(transcriptContent);
            toast.success('Transcript copied to clipboard');
        } catch {
            toast.error('Failed to copy transcript');
        }
    };

    return {
        openPreview,
        dialog: (
            <Dialog open={isOpen} onOpenChange={setIsOpen}>
                <DialogContent className="sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>
                            Run Preview
                            {selectedRunId && ` - Run #${selectedRunId}`}
                        </DialogTitle>
                    </DialogHeader>

                    {mediaLoading && (
                        <div className="flex items-center justify-center py-8 space-x-2">
                            <Loader2 className="h-6 w-6 animate-spin" />
                            <span>Loading...</span>
                        </div>
                    )}

                    {!mediaLoading && audioSignedUrl && (
                        <audio
                            src={audioSignedUrl}
                            controls
                            autoPlay
                            className="w-full mt-4"
                            onPlay={() => posthog.capture(PostHogEvent.RECORDING_PLAYED, {
                                run_id: selectedRunId,
                                source: 'media_preview_dialog',
                            })}
                        />
                    )}

                    {!mediaLoading && audioUnavailable && (
                        <p className="mt-4 rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
                            {recordingKey
                                ? 'The call recording could not be loaded.'
                                : 'No call recording was saved for this run.'}
                            {transcriptContent && ' The transcript is available below.'}
                        </p>
                    )}

                    {!mediaLoading && transcriptContent && (
                        <div className="mt-4 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-medium">Transcript</span>
                                <Button variant="outline" size="sm" onClick={copyTranscript}>
                                    <Copy className="h-4 w-4" />
                                    Copy transcript
                                </Button>
                            </div>
                            <pre className="w-full h-[60vh] overflow-auto border rounded-md p-4 bg-muted text-sm whitespace-pre-wrap font-mono">
                                {transcriptContent}
                            </pre>
                        </div>
                    )}

                    {!mediaLoading && !audioSignedUrl && !transcriptContent && (
                        <div className="flex items-center justify-center py-8 text-muted-foreground">
                            No recording or transcript available.
                        </div>
                    )}

                    <DialogFooter className="pt-4">
                        <DialogClose asChild>
                            <Button variant="secondary">Close</Button>
                        </DialogClose>
                        <div className="flex gap-2">
                            {recordingKey && (
                                <Button variant="outline" onClick={() => downloadFile(recordingKey)}>
                                    Download Recording
                                </Button>
                            )}
                            {(transcriptKey || transcriptContent) && (
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        if (transcriptKey) {
                                            void downloadFile(transcriptKey);
                                        } else if (transcriptContent) {
                                            downloadTextFile(transcriptContent, `run-${selectedRunId ?? 'transcript'}-transcript.txt`);
                                        }
                                    }}
                                >
                                    Download Transcript
                                </Button>
                            )}
                        </div>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        ),
    };
}

interface MediaPreviewButtonProps {
    recordingUrl: string | null | undefined;
    transcriptUrl: string | null | undefined;
    transcriptText?: string | null;
    buttonLabel?: string;
    runId: number;
    onOpenPreview: (
        recordingUrl: string | null,
        transcriptUrl: string | null,
        runId: number,
        transcriptText?: string | null,
    ) => void;
    onSelect?: (runId: number) => void;
}

export function MediaPreviewButton({
    recordingUrl,
    transcriptUrl,
    transcriptText,
    buttonLabel,
    runId,
    onOpenPreview,
    onSelect,
}: MediaPreviewButtonProps) {
    if (!recordingUrl && !transcriptUrl && !transcriptText?.trim()) return null;

    const handleOpen = () => {
        onSelect?.(runId);
        onOpenPreview(recordingUrl ?? null, transcriptUrl ?? null, runId, transcriptText ?? null);
    };

    return (
        <Button
            variant="outline"
            size={buttonLabel ? 'sm' : 'icon'}
            onClick={handleOpen}
            aria-label={buttonLabel ?? 'Preview recording and transcript'}
            className={buttonLabel ? 'gap-2' : undefined}
        >
            <Headphones className="h-4 w-4" />
            {buttonLabel}
        </Button>
    );
}
