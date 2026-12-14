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

interface DispositionData {
  disposition: string;
  count: number;
  percentage: number;
}

interface DispositionChartProps {
  data: DispositionData[];
}

const COLORS = [
  '#d6a84f', // Fcoused gold
  '#2dc8a6', // success teal
  '#f0d28a', // soft gold
  '#c9ef70', // highlight lime
  '#f87171', // error
  '#858e9f', // muted / other
];

export function DispositionChart({ data }: DispositionChartProps) {
  const chartData = data.map((item, index) => ({
    ...item,
    fill: COLORS[index % COLORS.length],
  }));

  const CustomTooltip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: DispositionData & { fill: string } }> }) => {
    if (active && payload && payload[0]) {
      const data = payload[0].payload;
      return (
        <div className="bg-background border rounded-lg shadow-lg p-3">
          <p className="font-semibold">{data.disposition}</p>
          <p className="text-sm">Count: {data.count}</p>
          <p className="text-sm">{data.percentage}% of total</p>
        </div>
      );
    }
    return null;
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader>
        <CardTitle className="break-words leading-tight">Disposition distribution</CardTitle>
      </CardHeader>
      <CardContent className="min-w-0">
        {data.length === 0 ? (
          <div className="flex h-[320px] items-center justify-center text-center text-muted-foreground">
            No disposition data available
          </div>
        ) : (
          <>
          <p className="mb-1 text-right text-xs text-muted-foreground">Number of calls</p>
          <div className="h-[320px] w-full min-w-0 sm:h-[340px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              layout="horizontal"
              margin={{ top: 8, right: 12, left: 4, bottom: 16 }}
            >
              <CartesianGrid strokeDasharray="3 3" opacity={0.1} />
              <XAxis
                dataKey="disposition"
                angle={-35}
                textAnchor="end"
                height={92}
                tickMargin={12}
                interval={0}
                tick={{ fontSize: 11 }}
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
          <p className="mt-1 text-center text-xs text-muted-foreground">Disposition</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
