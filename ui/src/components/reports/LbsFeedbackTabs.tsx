'use client';

import { AlertTriangle, ArrowDownRight, ArrowUpRight, Lightbulb } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDateTime } from '@/lib/dateTime';

export interface LbsFeedbackEntry {
  run_id: number;
  created_at: string | null;
  student: string;
  area: string;
  rating: number | null;
  comments: string[];
  source: string;
  reason?: string;
  priority?: 'high' | 'medium' | 'low';
}

export interface LbsFeedbackCategories {
  what_went_well: LbsFeedbackEntry[];
  challenges: LbsFeedbackEntry[];
  flagged_issues: LbsFeedbackEntry[];
  suggestions: LbsFeedbackEntry[];
}

const categoryTabs = [
  { value: 'what_went_well', label: 'What went well', icon: ArrowUpRight, tone: 'text-success' },
  { value: 'challenges', label: 'Challenges', icon: ArrowDownRight, tone: 'text-warning' },
  { value: 'flagged_issues', label: 'Flagged issues', icon: AlertTriangle, tone: 'text-destructive' },
  { value: 'suggestions', label: 'Suggestions for Betterment', icon: Lightbulb, tone: 'text-primary' },
] as const;

function FeedbackList({
  entries,
  empty,
  workflowId,
  timezone,
  flagged = false,
}: {
  entries: LbsFeedbackEntry[];
  empty: string;
  workflowId: number;
  timezone: string;
  flagged?: boolean;
}) {
  if (!entries.length) {
    return <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">{empty}</p>;
  }

  return (
    <div className="space-y-3">
      {entries.map((entry, index) => (
        <Card key={`${entry.run_id}-${entry.area}-${entry.source}-${index}`} className="overflow-hidden">
          <CardContent className="space-y-2 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">{entry.area}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {entry.student} · {entry.created_at ? formatDateTime(entry.created_at, timezone) : 'Date unavailable'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {entry.rating !== null && <Badge variant={entry.rating >= 4 ? 'secondary' : entry.rating === 1 ? 'destructive' : 'outline'}>{entry.rating}/5</Badge>}
                {flagged && entry.priority && <Badge variant={entry.priority === 'high' ? 'destructive' : 'outline'}>{entry.priority} priority</Badge>}
              </div>
            </div>
            {entry.comments.length ? (
              entry.comments.map((comment, commentIndex) => (
                <p key={`${entry.run_id}-comment-${commentIndex}`} className="break-words text-sm leading-relaxed text-muted-foreground">“{comment}”</p>
              ))
            ) : entry.reason ? (
              <p className="text-sm leading-relaxed text-muted-foreground">{entry.reason}</p>
            ) : (
              <p className="text-sm text-muted-foreground">Parent rated this area.</p>
            )}
            <Link className="inline-flex text-sm font-medium text-primary hover:underline" href={`/workflow/${workflowId}/run/${entry.run_id}`}>
              Open call #{entry.run_id}
            </Link>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function LbsFeedbackTabs({
  categories,
  workflowId,
  timezone,
}: {
  categories: LbsFeedbackCategories;
  workflowId: number;
  timezone: string;
}) {
  return (
    <Tabs defaultValue="what_went_well" className="min-w-0 space-y-4">
      <TabsList className="grid h-auto w-full grid-cols-2 gap-1 p-1 sm:grid-cols-4">
        {categoryTabs.map(({ value, label, icon: Icon, tone }) => (
          <TabsTrigger key={value} value={value} className="min-h-10 whitespace-normal px-2 py-2 text-center text-xs sm:text-sm">
            <Icon aria-hidden className={`h-4 w-4 shrink-0 ${tone}`} />
            <span>{label}</span>
            <span className="ml-1 text-muted-foreground">({categories[value].length})</span>
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="what_went_well">
        <FeedbackList entries={categories.what_went_well} empty="No parent ratings of 4 or 5 were recorded for this period." workflowId={workflowId} timezone={timezone} />
      </TabsContent>
      <TabsContent value="challenges">
        <FeedbackList entries={categories.challenges} empty="No ratings of 2 or 3 were recorded for this period." workflowId={workflowId} timezone={timezone} />
      </TabsContent>
      <TabsContent value="flagged_issues">
        <FeedbackList entries={categories.flagged_issues} empty="No low ratings or negative comments were flagged for this period." workflowId={workflowId} timezone={timezone} flagged />
      </TabsContent>
      <TabsContent value="suggestions">
        <FeedbackList entries={categories.suggestions} empty="No answer to the final suggestions question was recorded for this period." workflowId={workflowId} timezone={timezone} />
      </TabsContent>
    </Tabs>
  );
}
