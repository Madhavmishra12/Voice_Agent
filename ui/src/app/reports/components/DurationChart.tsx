'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface DurationData {
  bucket: string;
  range_start: number;
  range_end: number | null;
  count: number;
  percentage: number;
}

interface DurationChartProps {
  data: DurationData[];
}

const COLORS = {
  '0-10': '#D6A84F',
  '10-30': '#F0D28A',
  '30-60': '#2DC8A6',
  '60-120': '#C9EF70',
  '120-180': '#B1B9C7',
  '>180': '#858E9F',
};

export function DurationChart({ data }: DurationChartProps) {
  const chartData = data.map((item) => ({
    ...item,
    label: `${item.bucket}s`,
    fill: COLORS[item.bucket as keyof typeof COLORS] || '#858e9f',
  }));

  const CustomTooltip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: DurationData & { label: string; fill: string } }> }) => {
    if (active && payload && payload[0]) {
      const data = payload[0].payload;
      return (
        <div className="bg-background border rounded-lg shadow-lg p-3">
          <p className="font-semibold">{data.label}</p>
          <p className="text-sm">Calls: {data.count}</p>
          <p className="text-sm">{data.percentage}% of total</p>
        </div>
      );
    }
    return null;
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader>
        <CardTitle className="break-words leading-tight">Call duration distribution</CardTitle>
      </CardHeader>
      <CardContent className="min-w-0">
        {data.length === 0 ? (
          <div className="flex h-[320px] items-center justify-center text-center text-muted-foreground">
            No duration data available
          </div>
        ) : (
          <>
          <p className="mb-1 text-right text-xs text-muted-foreground">Number of calls</p>
          <div className="h-[320px] w-full min-w-0 sm:h-[340px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              margin={{ top: 8, right: 12, left: 4, bottom: 16 }}
            >
              <CartesianGrid strokeDasharray="3 3" opacity={0.1} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11 }}
                tickMargin={8}
              />
              <YAxis
                width={36}
                tick={{ fontSize: 11 }}
              />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                {chartData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          </div>
          <p className="mt-1 text-center text-xs text-muted-foreground">Call duration (seconds)</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
