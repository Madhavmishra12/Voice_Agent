'use client';

import { addDays, format, subDays } from 'date-fns';
import {
  BarChart3,
  Calendar,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  FileText,
  Hourglass,
  List,
  type LucideIcon,
  Phone,
  PhoneCall,
  PhoneOff,
  PhoneOutgoing,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { client } from '@/client/client.gen';
import {
  getDailyReportApiV1OrganizationsReportsDailyGet,
  getDailyRunsDetailApiV1OrganizationsReportsDailyRunsGet,
  getPreferencesApiV1OrganizationsPreferencesGet,
  getWorkflowOptionsApiV1OrganizationsReportsWorkflowsGet,
} from '@/client/sdk.gen';
import type { WorkflowRunDetail } from '@/client/types.gen';
import { PageLayout } from '@/components/layout/PageLayout';
import { type LbsFeedbackCategories,LbsFeedbackTabs } from '@/components/reports/LbsFeedbackTabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Calendar as CalendarPicker } from '@/components/ui/calendar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { detailFromError } from '@/lib/apiError';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/dateTime';

import { DispositionChart } from './components/DispositionChart';
import { DurationChart } from './components/DurationChart';

interface DailyReport {
  date: string;
  timezone: string;
  workflow_id: number | null;
  metrics: { total_runs: number; xfer_count: number };
  disposition_distribution: Array<{ disposition: string; count: number; percentage: number }>;
  call_duration_distribution: Array<{
    bucket: string;
    range_start: number;
    range_end: number | null;
    count: number;
    percentage: number;
  }>;
}

interface LbsDashboard {
  workflow_id: number;
  workflow_name: string;
  metrics: {
    calls_attempted: number;
    calls_connected: number;
    calls_completed: number;
    callback_requests: number;
    unreachable_numbers: number;
    minutes_consumed: number;
    pending_minutes: number;
    pending_calls: number;
  };
  overall_satisfaction: number | null;
  overall_score_responses: number;
  score_distribution: Record<string, number>;
  dimensions: Array<{
    key: string;
    label: string;
    average: number | null;
    responses: number;
    distribution: Record<string, number>;
  }>;
  strengths: Array<{ area: string; average: number; comments: string[] }>;
  challenges: Array<{ area: string; average: number; comments: string[] }>;
  feedback_categories: LbsFeedbackCategories;
  follow_up_concerns: string[];
  flagged_cases: Array<{
    run_id: number;
    created_at: string | null;
    student: string;
    concern: string;
    priority: 'high' | 'medium' | 'low';
    lowest_score: number | null;
    area: string;
  }>;
  recommendations: Array<{ area: string; average: number | null; action: string }>;
  breakdowns: Array<{ type: string; group: string; calls: number; average: number }>;
  breakdown_notice: string | null;
  recent_calls: Array<{
    run_id: number;
    created_at: string | null;
    status: string;
    duration_seconds: number;
    transcript_available: boolean;
    score_count: number;
  }>;
}

function MetricCard({
  title,
  value,
  detail,
  icon: Icon,
  accent,
}: {
  title: string;
  value: string;
  detail: string;
  icon: LucideIcon;
  accent: string;
}) {
  return (
    <Card className="overflow-hidden">
      <CardContent className="flex items-start justify-between gap-4 p-5">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">{title}</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight">{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
        </div>
        <span className={`rounded-xl p-2.5 ${accent}`}><Icon className="h-5 w-5" /></span>
      </CardContent>
    </Card>
  );
}

function ScoreDistribution({ distribution }: { distribution: Record<string, number> }) {
  const scores = [1, 2, 3, 4, 5];
  const total = scores.reduce((sum, score) => sum + (distribution[String(score)] ?? 0), 0);

  return (
    <div className="space-y-3">
      {scores.map((score) => {
        const count = distribution[String(score)] ?? 0;
        const width = total ? (count / total) * 100 : 0;
        return (
          <div key={score} className="grid grid-cols-[2rem_1fr_2.5rem] items-center gap-3 text-sm">
            <span className="text-muted-foreground">{score} / 5</span>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-cta" style={{ width: `${width}%` }} />
            </div>
            <span className="text-right font-medium tabular-nums">{count}</span>
          </div>
        );
      })}
      <p className="pt-1 text-xs text-muted-foreground">{total} parent rating{total === 1 ? '' : 's'} recorded</p>
    </div>
  );
}

function DimensionScores({ dimensions }: { dimensions: LbsDashboard['dimensions'] }) {
  return (
    <div className="space-y-5">
      {dimensions.map((dimension) => (
        <div key={dimension.key} className="space-y-2">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">{dimension.label}</span>
            <span className="whitespace-nowrap text-muted-foreground">
              {dimension.average === null ? 'No score' : `${dimension.average.toFixed(1)} / 5`}
              <span className="ml-2 text-xs">({dimension.responses})</span>
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            {dimension.average !== null && (
              <div className="h-full rounded-full bg-cta" style={{ width: `${dimension.average * 20}%` }} />
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function formatMinutes(minutes: number): string {
  return `${minutes.toLocaleString(undefined, { maximumFractionDigits: 1 })} min`;
}

export default function ReportsPage() {
  const auth = useAuth();
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [selectedWorkflow, setSelectedWorkflow] = useState<string>('');
  const [report, setReport] = useState<DailyReport | null>(null);
  const [dashboard, setDashboard] = useState<LbsDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata');

  useEffect(() => {
    if (!auth.isAuthenticated) return;
    void getWorkflowOptionsApiV1OrganizationsReportsWorkflowsGet().then((response) => {
      const vidyaWorkflows = (response.data ?? []).filter((workflow) => {
        const name = workflow.name.trim().toLowerCase();
        return name === 'vidya' || name.startsWith('vidya ');
      });
      setSelectedWorkflow(vidyaWorkflows[0] ? String(vidyaWorkflows[0].id) : 'not-found');
    }).catch((fetchError) => {
      console.error('Failed to fetch Vidya workflow:', fetchError);
      setSelectedWorkflow('not-found');
    });

    void getPreferencesApiV1OrganizationsPreferencesGet().then((response) => {
      if (!response.error && response.data?.timezone) setTimezone(response.data.timezone);
    }).catch((fetchError) => console.error('Failed to fetch organization preferences:', fetchError));
  }, [auth.isAuthenticated]);

  const loadReport = useCallback(async () => {
    if (!auth.isAuthenticated || !selectedWorkflow) return;
    if (selectedWorkflow === 'not-found') {
      setReport(null);
      setDashboard(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    const date = format(selectedDate, 'yyyy-MM-dd');
    const workflowId = Number.parseInt(selectedWorkflow, 10);
    try {
      const [dailyResponse, feedbackResponse] = await Promise.all([
        getDailyReportApiV1OrganizationsReportsDailyGet({ query: { date, timezone, workflow_id: workflowId } }),
        client.get<{ 200: LbsDashboard }, { 404: unknown; 422: unknown }>({
          url: '/api/v1/organizations/reports/lbs-feedback',
          query: { start_date: date, end_date: date, timezone },
        }),
      ]);
      if (dailyResponse.error) throw new Error(detailFromError(dailyResponse.error, 'Could not load call activity.'));
      if (feedbackResponse.error) throw new Error(detailFromError(feedbackResponse.error, 'Could not load parent feedback.'));
      setReport(dailyResponse.data as DailyReport);
      setDashboard(feedbackResponse.data ?? null);
    } catch (fetchError) {
      console.error('Failed to load Vidya daily report:', fetchError);
      setReport(null);
      setDashboard(null);
      setError(fetchError instanceof Error ? fetchError.message : 'Failed to load daily report data.');
    } finally {
      setLoading(false);
    }
  }, [auth.isAuthenticated, selectedDate, selectedWorkflow, timezone]);

  useEffect(() => { void loadReport(); }, [loadReport]);

  const handleDownloadCSV = async () => {
    if (!auth.isAuthenticated || !selectedWorkflow) return;
    try {
      const date = format(selectedDate, 'yyyy-MM-dd');
      const response = await getDailyRunsDetailApiV1OrganizationsReportsDailyRunsGet({
        query: { date, timezone, workflow_id: Number.parseInt(selectedWorkflow, 10) },
      });
      if (response.error) throw new Error(detailFromError(response.error, 'Could not export daily calls.'));
      const runs = response.data ?? [];
      if (!runs.length) {
        window.alert('No call data is available to export for this date.');
        return;
      }
      const headers = ['Phone Number', 'Disposition', 'Duration (seconds)', 'Workflow Run URL'];
      const rows = runs.map((run: WorkflowRunDetail) => [
        run.phone_number || '',
        run.disposition || '',
        run.duration_seconds.toString(),
        `${window.location.origin}/workflow/${run.workflow_id}/run/${run.run_id}`,
      ]);
      const csv = [headers, ...rows].map((row) => row.map((value) => `"${value.replaceAll('"', '""')}"`).join(',')).join('\n');
      const blobUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `vidya_lbs_daily_${date}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch (fetchError) {
      console.error('Failed to download daily report:', fetchError);
      window.alert(fetchError instanceof Error ? fetchError.message : 'Failed to download daily report.');
    }
  };

  const isToday = format(selectedDate, 'yyyy-MM-dd') === format(new Date(), 'yyyy-MM-dd');
  const metrics = dashboard?.metrics;
  const periodLabel = format(selectedDate, 'EEEE, MMMM d, yyyy');

  return (
    <PageLayout
      title="Vidya LBS Daily Report"
      description="Daily call activity, parent satisfaction, and follow-up actions for LBS."
      actions={(
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm"><Link href="/transcripts"><FileText className="mr-2 h-4 w-4" />Transcripts</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href="/usage"><List className="mr-2 h-4 w-4" />All calls</Link></Button>
        </div>
      )}
    >
      <section className="space-y-6">
        <div className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Vidya · LBS</p>
            <h2 className="text-lg font-semibold">{periodLabel}</h2>
            <p className="text-sm text-muted-foreground">Report day is calculated in {timezone} time.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => setSelectedDate((date) => subDays(date, 1))}><ChevronLeft className="h-4 w-4" /></Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="w-[190px] justify-start"><Calendar className="mr-2 h-4 w-4" />{format(selectedDate, 'MMM d, yyyy')}</Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-auto p-0">
                <CalendarPicker mode="single" selected={selectedDate} onSelect={(date) => date && setSelectedDate(date)} disabled={(date) => date > new Date()} />
              </PopoverContent>
            </Popover>
            <Button variant="outline" size="icon" aria-label="Next day" disabled={isToday} onClick={() => setSelectedDate((date) => addDays(date, 1))}><ChevronRight className="h-4 w-4" /></Button>
            <Button variant="outline" onClick={handleDownloadCSV} disabled={loading || !report?.metrics.total_runs}><Download className="mr-2 h-4 w-4" />Export CSV</Button>
          </div>
        </div>

        {error && <Card role="alert" className="border-destructive/40 p-4 text-sm text-destructive">{error}</Card>}

        {loading ? (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-28" />)}</div>
            <div className="grid gap-6 xl:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
          </div>
        ) : selectedWorkflow === 'not-found' ? (
          <Card className="p-8 text-center"><p className="font-medium">Vidya workflow was not found.</p><p className="mt-1 text-sm text-muted-foreground">The daily report is only available for the Vidya LBS agent.</p></Card>
        ) : dashboard && report && metrics ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard title="Calls attempted" value={metrics.calls_attempted.toLocaleString()} detail="All Vidya calls started" icon={PhoneOutgoing} accent="bg-accent text-gq-gold" />
              <MetricCard title="Connected" value={metrics.calls_connected.toLocaleString()} detail="Answered by a parent" icon={Phone} accent="bg-success/10 text-success" />
              <MetricCard title="Completed" value={metrics.calls_completed.toLocaleString()} detail={`${metrics.calls_connected ? Math.round(metrics.calls_completed / metrics.calls_connected * 100) : 0}% of connected calls`} icon={CheckCheck} accent="bg-success/10 text-success" />
              <MetricCard title="Callback requests" value={metrics.callback_requests.toLocaleString()} detail="Parents who asked to be called back" icon={PhoneCall} accent="bg-accent text-gq-gold" />
              <MetricCard title="Unreachable" value={metrics.unreachable_numbers.toLocaleString()} detail="No answer or failed calls" icon={PhoneOff} accent="bg-accent text-warning" />
              <MetricCard title="Minutes consumed" value={formatMinutes(metrics.minutes_consumed)} detail="Call duration recorded for the day" icon={Clock3} accent="bg-accent text-gq-gold" />
              <MetricCard title="Pending minutes" value={formatMinutes(metrics.pending_minutes)} detail={`${metrics.pending_calls} call${metrics.pending_calls === 1 ? '' : 's'} still in progress`} icon={Hourglass} accent="bg-raised text-muted-foreground" />
              <MetricCard title="Transfer requests" value={report.metrics.xfer_count.toLocaleString()} detail="Calls marked for transfer" icon={PhoneCall} accent="bg-pink-500/10 text-pink-600" />
            </div>

            <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><BarChart3 className="h-4 w-4 text-primary" />Parent satisfaction</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-6 md:grid-cols-[0.8fr_1.2fr]">
                  <div className="flex min-h-44 flex-col justify-center rounded-xl bg-muted/50 p-5">
                    <p className="text-sm text-muted-foreground">Average overall score</p>
                    <p className="mt-1 text-4xl font-semibold">{dashboard.overall_satisfaction === null ? '—' : `${dashboard.overall_satisfaction.toFixed(1)} / 5`}</p>
                    <p className="mt-2 text-sm text-muted-foreground">{dashboard.overall_score_responses} scored call{dashboard.overall_score_responses === 1 ? '' : 's'}</p>
                  </div>
                  <div>
                    <p className="mb-1 text-sm font-medium">Overall score distribution</p>
                    <p className="mb-4 text-xs text-muted-foreground">Each call’s average across captured areas, rounded to 1–5.</p>
                    <ScoreDistribution distribution={dashboard.score_distribution} />
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle>Six feedback areas</CardTitle></CardHeader>
                <CardContent><DimensionScores dimensions={dashboard.dimensions} /></CardContent>
              </Card>
            </div>

            <div className="grid gap-6 xl:grid-cols-2">
              <DispositionChart data={report.disposition_distribution} />
              <DurationChart data={report.call_duration_distribution} />
            </div>

            <section aria-label="Parent feedback categories" className="space-y-3">
              <h2 className="text-lg font-semibold">Parent feedback</h2>
              <LbsFeedbackTabs categories={dashboard.feedback_categories} workflowId={dashboard.workflow_id} timezone={timezone} />
            </section>

            <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
              <Card>
                <CardHeader><CardTitle>Practical recommendations</CardTitle></CardHeader>
                <CardContent className="grid gap-3 md:grid-cols-2">
                  {dashboard.recommendations.map((item) => (
                    <div key={item.area} className="rounded-lg border p-3">
                      <div className="flex items-start justify-between gap-3">
                        <p className="font-medium">{item.area}</p>
                        <Badge variant="outline">{item.average === null ? 'No score' : `${item.average.toFixed(1)} / 5`}</Badge>
                      </div>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.action}</p>
                    </div>
                  ))}
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle className="flex items-center gap-2"><BarChart3 className="h-4 w-4" />Class and hostel block</CardTitle></CardHeader>
                <CardContent>
                  {dashboard.breakdowns.length ? (
                    <div className="overflow-x-auto rounded-md border">
                      <Table>
                        <TableHeader><TableRow><TableHead>Group</TableHead><TableHead>Value</TableHead><TableHead className="text-right">Calls</TableHead><TableHead className="text-right">Avg.</TableHead></TableRow></TableHeader>
                        <TableBody>{dashboard.breakdowns.map((item) => <TableRow key={`${item.type}-${item.group}`}><TableCell>{item.type}</TableCell><TableCell className="font-medium">{item.group}</TableCell><TableCell className="text-right">{item.calls}</TableCell><TableCell className="text-right">{item.average.toFixed(1)} / 5</TableCell></TableRow>)}</TableBody>
                      </Table>
                    </div>
                  ) : <p className="text-sm leading-relaxed text-muted-foreground">{dashboard.breakdown_notice || 'Class and hostel block were not captured for this date.'}</p>}
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><CardTitle>Calls for this day</CardTitle><p className="mt-1 text-sm text-muted-foreground">Call status, conversation coverage, and transcript access.</p></div>
                  <Badge variant="secondary">{dashboard.recent_calls.length} shown</Badge>
                </div>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto rounded-lg border">
                  <Table>
                    <TableHeader><TableRow><TableHead>Call</TableHead><TableHead>Time</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Duration</TableHead><TableHead className="text-right">Scores</TableHead><TableHead className="text-right">Transcript</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {dashboard.recent_calls.length ? dashboard.recent_calls.map((call) => (
                        <TableRow key={call.run_id}>
                          <TableCell className="font-medium">#{call.run_id}</TableCell>
                          <TableCell className="whitespace-nowrap">{call.created_at ? formatDateTime(call.created_at, timezone) : '—'}</TableCell>
                          <TableCell><Badge variant={call.status === 'Completed' ? 'secondary' : call.status === 'Unreachable' ? 'outline' : 'default'}>{call.status}</Badge></TableCell>
                          <TableCell className="text-right">{formatMinutes(call.duration_seconds / 60)}</TableCell>
                          <TableCell className="text-right">{call.score_count} / 6</TableCell>
                          <TableCell className="text-right">{call.transcript_available ? <Button asChild variant="outline" size="sm"><Link href={`/workflow/${dashboard.workflow_id}/run/${call.run_id}`}><FileText className="mr-2 h-4 w-4" />Open</Link></Button> : <span className="text-sm text-muted-foreground">Unavailable</span>}</TableCell>
                        </TableRow>
                      )) : <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground">No Vidya calls were found for {format(selectedDate, 'MMMM d, yyyy')}.</TableCell></TableRow>}
                    </TableBody>
                  </Table>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">Minutes reflect call duration available in Plivo callbacks or usage records. Pending minutes count calls currently in progress; the report does not include a prepaid balance.</p>
              </CardContent>
            </Card>
          </>
        ) : !error ? (
          <Card className="p-8 text-center"><p className="font-medium">No daily report data available.</p><p className="mt-1 text-sm text-muted-foreground">Try another date or check that Vidya has calls for this day.</p></Card>
        ) : null}
      </section>
    </PageLayout>
  );
}
