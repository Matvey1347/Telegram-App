"use client";

import { Line, LineChart, ResponsiveContainer } from "recharts";

export type SparklinePoint = { index: number; value: number };

export function CampaignPerformanceSparkline({
  points,
}: {
  points: SparklinePoint[];
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={points}>
        <Line
          type="monotone"
          dataKey="value"
          stroke="var(--nx-chart-green, #34d399)"
          strokeWidth={2}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export default CampaignPerformanceSparkline;
