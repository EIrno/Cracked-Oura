import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Check, Circle, CircleX, Copy, KeyRound, Loader2, Trash2, TriangleAlert, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, type JobLogEntry, type JobLogResponse } from '@/lib/api';

const POLL_MS = 2000;
const MAX_ENTRIES = 1000; // matches the server buffer
const BOTTOM_SLACK_PX = 8;

type Cursor = { session?: string; after: number };

// Outlives the component so cleared lines stay cleared after switching tabs.
let clearedAt: Cursor | null = null;

function formatTime(iso: string) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return [date.getHours(), date.getMinutes(), date.getSeconds()]
        .map(part => String(part).padStart(2, '0'))
        .join(':');
}

const LogRow = memo(function LogRow({ entry }: { entry: JobLogEntry }) {
    const isError = entry.level === 'ERROR' || entry.level === 'CRITICAL';
    const isWarning = entry.level === 'WARNING';

    return (
        <div
            className={cn(
                "border-l-2 border-transparent py-0.5 pr-2 pl-[calc(9ch+0.375rem)] -indent-[9ch] whitespace-pre-wrap [overflow-wrap:anywhere]",
                isWarning && "border-amber-500 bg-amber-500/10",
                isError && "border-destructive bg-destructive/10 dark:bg-destructive/30"
            )}
        >
            <span className="text-muted-foreground">{formatTime(entry.time)} </span>
            {isWarning && <TriangleAlert aria-hidden className="mr-1 inline h-3 w-3 align-[-2px] text-amber-600 dark:text-amber-400" />}
            {isError && <CircleX aria-hidden className="mr-1 inline h-3 w-3 align-[-2px] text-destructive dark:text-foreground" />}
            <span className={isWarning || isError ? "font-bold" : "text-muted-foreground"}>{entry.level} </span>
            {entry.message}
        </div>
    );
});

function StatusIcon({ status }: { status: string }) {
    const className = "mt-0.5 h-4 w-4 shrink-0";
    if (status === 'Error') return <CircleX aria-hidden className={cn(className, "text-destructive dark:text-foreground")} />;
    if (status === 'Processing') return <Loader2 aria-hidden className={cn(className, "motion-safe:animate-spin")} />;
    if (status.startsWith('Waiting for OTP')) return <KeyRound aria-hidden className={className} />;
    return <Circle aria-hidden className={cn(className, "text-muted-foreground")} />;
}

export function JobTerminal() {
    const [entries, setEntries] = useState<JobLogEntry[]>([]);
    const [job, setJob] = useState<JobLogResponse['job'] | null>(null);
    const [connection, setConnection] = useState<'connecting' | 'online' | 'offline'>('connecting');
    const [following, setFollowing] = useState(true);
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

    const logRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const followingRef = useRef(true);
    const cursorRef = useRef<Cursor>({ after: 0 });

    useEffect(() => {
        let stopped = false;
        let timer: number;
        cursorRef.current = clearedAt ?? { after: 0 };

        const poll = async () => {
            try {
                const { after, session } = cursorRef.current;
                const data = await api.getJobLogs(after, session);
                if (stopped) return;

                // A new session means the backend restarted and sent its whole buffer.
                const replace = data.session !== session;
                const last = data.entries[data.entries.length - 1];
                cursorRef.current = { session: data.session, after: last?.id ?? (replace ? 0 : after) };

                if (replace || last) {
                    setEntries(prev => (replace ? data.entries : [...prev, ...data.entries]).slice(-MAX_ENTRIES));
                }
                setJob(data.job);
                setConnection('online');
            } catch {
                if (stopped) return;
                setConnection('offline');
            }
            // Scheduled only once the previous request has settled, so polls never overlap.
            timer = window.setTimeout(poll, POLL_MS);
        };

        // Deferred so StrictMode's immediate unmount cancels it before any request.
        timer = window.setTimeout(poll, 0);
        return () => {
            stopped = true;
            window.clearTimeout(timer);
        };
    }, []);

    const scrollToBottom = useCallback(() => {
        const log = logRef.current;
        if (log) log.scrollTop = log.scrollHeight;
    }, []);

    useLayoutEffect(() => {
        if (followingRef.current) scrollToBottom();
    }, [entries, scrollToBottom]);

    // The header can grow and the window can resize without new entries arriving.
    useEffect(() => {
        const observer = new ResizeObserver(() => {
            if (followingRef.current) scrollToBottom();
        });
        if (logRef.current) observer.observe(logRef.current);
        if (contentRef.current) observer.observe(contentRef.current);
        return () => observer.disconnect();
    }, [scrollToBottom]);

    useEffect(() => {
        if (copyState === 'idle') return;
        const timer = window.setTimeout(() => setCopyState('idle'), 2000);
        return () => window.clearTimeout(timer);
    }, [copyState]);

    const updateFollowing = (value: boolean) => {
        followingRef.current = value;
        setFollowing(value);
    };

    const handleScroll = () => {
        const log = logRef.current;
        if (!log) return;
        updateFollowing(log.scrollHeight - log.scrollTop - log.clientHeight <= BOTTOM_SLACK_PX);
    };

    const handleJump = () => {
        updateFollowing(true);
        scrollToBottom();
        logRef.current?.focus();
    };

    const handleCopy = async () => {
        const text = entries.map(e => `${e.time} ${e.level} ${e.logger}: ${e.message}`).join('\n');
        try {
            await navigator.clipboard.writeText(text);
            setCopyState('copied');
        } catch {
            setCopyState('failed');
        }
    };

    const handleClear = () => {
        clearedAt = cursorRef.current;
        setEntries([]);
        updateFollowing(true);
        logRef.current?.focus();
    };

    const status = job?.status || 'Unknown';

    return (
        <section aria-labelledby="job-terminal-title" className="flex min-h-0 flex-1 flex-col gap-3">
            <h3 id="job-terminal-title" className="font-medium text-sm text-muted-foreground uppercase tracking-wider">
                Background Jobs
            </h3>

            <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-start gap-2">
                    <StatusIcon status={status} />
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <p role="status" className="text-sm font-medium">{status}</p>
                        {job?.message && (
                            <p className="line-clamp-3 text-xs text-muted-foreground" title={job.message}>{job.message}</p>
                        )}
                    </div>
                </div>
                <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                        <dt className="text-muted-foreground">Last run</dt>
                        <dd className="tabular-nums">{job ? job.last_run ?? 'Never' : '-'}</dd>
                    </div>
                    <div>
                        <dt className="text-muted-foreground">Next run</dt>
                        <dd className="tabular-nums">{job ? job.next_run ?? 'Not scheduled' : '-'}</dd>
                    </div>
                </dl>
            </div>

            <div className="flex items-center gap-2">
                <div role="status" className="min-w-0 flex-1 text-xs">
                    {connection === 'offline' && (
                        <span className="flex items-center gap-1.5 font-medium">
                            <Unplug aria-hidden className="h-3.5 w-3.5 shrink-0 text-destructive dark:text-foreground" />
                            Disconnected, retrying
                        </span>
                    )}
                    <span className="sr-only">
                        {copyState === 'copied' && 'Log copied to clipboard'}
                        {copyState === 'failed' && 'Copy failed'}
                    </span>
                </div>
                <Button variant="outline" size="sm" className="h-8" onClick={handleCopy} disabled={entries.length === 0}>
                    {copyState === 'copied' ? <Check aria-hidden /> : <Copy aria-hidden />}
                    {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy'}
                </Button>
                <Button variant="outline" size="sm" className="h-8" onClick={handleClear} disabled={entries.length === 0}>
                    <Trash2 aria-hidden />
                    Clear
                </Button>
            </div>

            <div className="relative flex min-h-[6rem] flex-1 flex-col">
                <div
                    ref={logRef}
                    role="log"
                    // role="log" is polite by default, which would read out every new line.
                    aria-live="off"
                    aria-label="Job activity log"
                    tabIndex={0}
                    onScroll={handleScroll}
                    className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden rounded-md border bg-muted/40 py-2 font-mono text-[11px] leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    <div ref={contentRef}>
                        {entries.length === 0 && (
                            <p className="px-2 text-muted-foreground">
                                {connection === 'connecting' && 'Connecting...'}
                                {connection === 'online' && 'No job activity to show. New entries appear here.'}
                                {connection === 'offline' && 'Cannot reach the backend. Activity will appear once it responds.'}
                            </p>
                        )}
                        {entries.map(entry => <LogRow key={entry.id} entry={entry} />)}
                    </div>
                </div>
                {!following && (
                    <Button
                        variant="secondary"
                        size="sm"
                        className="absolute bottom-2 left-1/2 h-8 -translate-x-1/2 border shadow-md"
                        onClick={handleJump}
                    >
                        <ArrowDown aria-hidden />
                        Jump to latest
                    </Button>
                )}
            </div>
        </section>
    );
}
