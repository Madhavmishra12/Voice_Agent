import { cn } from "@/lib/utils";

const STYLES: Record<string, string> = {
    draft: "border-border bg-raised text-muted-foreground",
    sent: "border-primary/30 bg-primary/10 text-primary",
    accepted: "border-success/30 bg-success/10 text-success",
    paid: "border-success/30 bg-success/10 text-success",
    partially_paid: "border-warning/40 bg-warning/10 text-warning",
    overdue: "border-destructive/40 bg-destructive/10 text-destructive",
    rejected: "border-destructive/40 bg-destructive/10 text-destructive",
    expired: "border-border bg-raised text-muted-foreground",
    void: "border-border bg-raised text-muted-foreground line-through",
};

export function statusLabel(status: string) {
    return status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function DocumentStatusBadge({ status }: { status: string }) {
    return (
        <span className={cn("inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium", STYLES[status] ?? STYLES.draft)}>
            {statusLabel(status)}
        </span>
    );
}
