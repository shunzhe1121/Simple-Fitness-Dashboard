// How the last 7 / 30 / 90 days went: intake against target, weight, macro split, training.
import { motion } from "motion/react";
import { useMemo, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { addDays, monthDay, parseDate, todayStr, weekday } from "../lib/dates";
import { useGoals, useRange, type DayBar } from "../lib/hooks";
import { classifyDeficit } from "../lib/rules";
import { Card, Empty, Segmented, cx, fmt } from "../ui/kit";

type Span = "7" | "30" | "90";

const AXIS = {
  fontSize: 11,
  fill: "var(--ink-3)",
  fontFamily: "var(--font-num)",
};
const avg = (xs: number[]) =>
  xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;

export function Trends() {
  const [span, setSpan] = useState<Span>("7");
  const today = todayStr();
  const from = addDays(today, -(Number(span) - 1));
  const days = useRange(from, today);
  const goals = useGoals();

  const stats = useMemo(() => (days ? summarize(days) : null), [days]);

  return (
    <div className="safe-top px-4 [--pt-safe:16px] md:px-0 md:[--pt-safe:32px]">
      <header className="flex items-center justify-between pb-4">
        <h1 className="text-[26px] font-bold">趋势</h1>
        <Segmented
          label="时间范围"
          options={[
            { value: "7", label: "7 天" },
            { value: "30", label: "30 天" },
            { value: "90", label: "90 天" },
          ]}
          value={span}
          onChange={setSpan}
        />
      </header>

      {days && stats && !stats.loggedDays && (
        <Card>
          <Empty title="这段时间还没有饮食记录">
            {span === "90" ? (
              "拍几顿饭或手动记一笔，这里就会画出来。"
            ) : (
              <button
                type="button"
                className="mt-1 h-10 rounded-full bg-sunken px-4 text-[13px] font-semibold text-ink"
                onClick={() => setSpan(span === "7" ? "30" : "90")}
              >
                看看最近 {span === "7" ? 30 : 90} 天
              </button>
            )}
          </Empty>
        </Card>
      )}

      {days && stats && stats.loggedDays > 0 && (
        <motion.div
          key={span}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="grid gap-3 md:grid-cols-2 md:gap-4"
        >
          <div className="grid grid-cols-2 gap-3 md:col-span-2 md:grid-cols-4">
            <Kpi
              label="日均摄入"
              value={fmt(stats.intake)}
              unit="kcal"
              note={stats.target ? `目标 ${fmt(stats.target)}` : "还没设目标"}
            />
            <Kpi
              label={
                stats.deficit != null && stats.deficit < 0
                  ? "日均盈余"
                  : "日均缺口"
              }
              value={stats.deficit == null ? "—" : fmt(Math.abs(stats.deficit))}
              unit="kcal"
              note={classifyDeficit(stats.deficit)?.label ?? "需要 TDEE"}
            />
            <Kpi
              label="体重"
              value={fmt(stats.weightLast, 1)}
              unit="kg"
              note={
                stats.weightChange == null
                  ? goals.target_weight
                    ? `目标 ${fmt(goals.target_weight, 1)}`
                    : "—"
                  : `${stats.weightChange > 0 ? "+" : stats.weightChange < 0 ? "−" : "±"}${fmt(Math.abs(stats.weightChange), 1)} kg`
              }
            />
            <Kpi
              label="训练"
              value={String(stats.trainDays)}
              unit="天"
              note={
                goals.workout_days_per_week
                  ? `目标每周 ${goals.workout_days_per_week} 天`
                  : `共 ${fmt(stats.trainMin)} 分钟`
              }
            />
          </div>

          <ChartCard
            title="摄入 vs 目标"
            note={`记录了 ${stats.loggedDays} / ${days.length} 天`}
            className="md:col-span-2"
          >
            <IntakeChart days={days} span={span} />
          </ChartCard>

          <ChartCard
            title="体重"
            note={
              stats.weightPoints
                ? `${stats.weightPoints} 次称重`
                : "这段时间没有称重"
            }
          >
            {stats.weightPoints ? (
              <WeightChart
                days={days}
                span={span}
                target={goals.target_weight ?? null}
              />
            ) : (
              <Empty title="没有体重数据" />
            )}
          </ChartCard>

          <ChartCard title="三大营养素" note="已记录日的日均">
            <MacroSplit
              protein={stats.protein ?? 0}
              fat={stats.fat ?? 0}
              carbs={stats.carbs ?? 0}
              goals={goals}
            />
          </ChartCard>

          <ChartCard
            title="训练时长"
            note={span === "90" ? "按周合计" : "按天"}
            className="md:col-span-2"
          >
            <TrainingChart days={days} span={span} />
          </ChartCard>
        </motion.div>
      )}
    </div>
  );
}

function summarize(days: DayBar[]) {
  const logged = days.filter((d) => d.logged);
  const weights = days.filter((d) => d.weight != null);
  const targets = logged
    .map((d) => d.target)
    .filter((x): x is number => x != null);
  const deficits = logged
    .map((d) => d.deficit)
    .filter((x): x is number => x != null);
  return {
    loggedDays: logged.length,
    intake: avg(logged.map((d) => d.intake)),
    target: avg(targets),
    deficit: avg(deficits),
    protein: avg(logged.map((d) => d.protein)),
    fat: avg(logged.map((d) => d.fat)),
    carbs: avg(logged.map((d) => d.carbs)),
    weightPoints: weights.length,
    weightLast: weights.at(-1)?.weight ?? null,
    weightChange:
      weights.length > 1 ? weights.at(-1)!.weight! - weights[0].weight! : null,
    trainDays: days.filter((d) => d.workout_min > 0).length,
    trainMin: days.reduce((s, d) => s + d.workout_min, 0),
  };
}

// ---------------------------------------------------------------- pieces

function Kpi({
  label,
  value,
  unit,
  note,
}: {
  label: string;
  value: string;
  unit: string;
  note: string;
}) {
  return (
    <Card className="px-4 py-3.5">
      <p className="text-[12px] text-ink-3">{label}</p>
      <p className="mt-1 flex items-baseline gap-1">
        <span className="num-tight text-[28px] leading-none">{value}</span>
        <span className="text-[12px] text-ink-3">{unit}</span>
      </p>
      <p className="mt-1.5 truncate text-[12px] text-ink-2">{note}</p>
    </Card>
  );
}

function ChartCard({
  title,
  note,
  children,
  className,
}: {
  title: string;
  note?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cx("px-4 pb-3 pt-4", className)}>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-bold">{title}</h2>
        {note && <span className="text-[12px] text-ink-3">{note}</span>}
      </div>
      {children}
    </Card>
  );
}

const tick = (span: Span) => (d: string) =>
  span === "7"
    ? weekday(d, true)
    : `${parseDate(d).getMonth() + 1}/${parseDate(d).getDate()}`;
const interval = (span: Span) => (span === "7" ? 0 : span === "30" ? 4 : 13);

// Recharts clones this element and fills in active / payload / label
function Tip({
  active,
  payload,
  label,
  render,
}: {
  active?: boolean;
  payload?: { payload: unknown }[];
  label?: string;
  render: (row: DayBar & { week?: string }) => ReactNode;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as DayBar & { week?: string };
  return (
    <div className="rounded-xl border border-line bg-raised px-3 py-2 text-[12px] shadow-[var(--shadow-float)]">
      <p className="mb-1 font-semibold text-ink">
        {row.week ?? (label ? `${monthDay(label)} ${weekday(label)}` : "")}
      </p>
      <div className="num text-ink-2">{render(row)}</div>
    </div>
  );
}

const cursor = { fill: "var(--sunken)", opacity: 0.7 };

function IntakeChart({ days, span }: { days: DayBar[]; span: Span }) {
  const data = days.map((d) => ({
    ...d,
    intakeBar: d.logged ? d.intake : null,
  }));
  return (
    <>
      <div
        className="h-[200px] md:h-[240px]"
        role="img"
        aria-label="每日摄入与目标的柱状图"
      >
        <ResponsiveContainer>
          <ComposedChart
            data={data}
            margin={{ top: 6, right: 4, bottom: 0, left: 0 }}
            barCategoryGap={span === "90" ? 1 : "22%"}
          >
            <CartesianGrid vertical={false} stroke="var(--line)" />
            <XAxis
              dataKey="date"
              tickFormatter={tick(span)}
              interval={interval(span)}
              tick={AXIS}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={AXIS}
              axisLine={false}
              tickLine={false}
              width={40}
              tickFormatter={(v: number) => fmt(v)}
            />
            <Tooltip
              cursor={cursor}
              content={
                <Tip
                  render={(r) =>
                    r.logged ? (
                      <>
                        摄入 {fmt(r.intake)} kcal
                        {r.target != null && (
                          <>
                            <br />
                            目标 {fmt(r.target)} ·{" "}
                            {r.intake > r.target
                              ? `超 ${fmt(r.intake - r.target)}`
                              : `余 ${fmt(r.target - r.intake)}`}
                          </>
                        )}
                      </>
                    ) : (
                      "没有记录"
                    )
                  }
                />
              }
            />
            <Bar
              dataKey="intakeBar"
              fill="var(--ink)"
              radius={[4, 4, 0, 0]}
              isAnimationActive
              animationDuration={500}
            />
            <Line
              dataKey="target"
              type="stepAfter"
              stroke="var(--ink-3)"
              strokeWidth={2}
              strokeDasharray="4 4"
              dot={false}
              activeDot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 flex items-center gap-4 text-[12px] text-ink-3">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-ink" />
          摄入
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dashed border-ink-3" />
          目标
        </span>
      </p>
    </>
  );
}

function WeightChart({
  days,
  span,
  target,
}: {
  days: DayBar[];
  span: Span;
  target: number | null;
}) {
  const pts = days.filter((d) => d.weight != null);
  const lo = Math.min(...pts.map((d) => d.weight!), target ?? Infinity);
  const hi = Math.max(...pts.map((d) => d.weight!));
  const pad = Math.max(0.4, (hi - lo) * 0.15);
  return (
    <div className="h-[180px]" role="img" aria-label="体重折线图">
      <ResponsiveContainer>
        <LineChart
          data={days}
          margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        >
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis
            dataKey="date"
            tickFormatter={tick(span)}
            interval={interval(span)}
            tick={AXIS}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            domain={[
              Math.floor((lo - pad) * 2) / 2,
              Math.ceil((hi + pad) * 2) / 2,
            ]}
            tick={AXIS}
            axisLine={false}
            tickLine={false}
            width={40}
            tickFormatter={(v: number) => fmt(v, 1)}
          />
          <Tooltip
            cursor={{ stroke: "var(--line-strong)" }}
            content={
              <Tip
                render={(r) =>
                  r.weight != null ? `${fmt(r.weight, 1)} kg` : "没有称重"
                }
              />
            }
          />
          <Line
            dataKey="weight"
            type="monotone"
            connectNulls
            stroke="var(--ink)"
            strokeWidth={2}
            dot={
              pts.length <= 12
                ? {
                    r: 3.5,
                    fill: "var(--surface)",
                    stroke: "var(--ink)",
                    strokeWidth: 2,
                  }
                : false
            }
            activeDot={{
              r: 5,
              fill: "var(--ink)",
              stroke: "var(--surface)",
              strokeWidth: 2,
            }}
            animationDuration={600}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function MacroSplit({
  protein,
  fat,
  carbs,
  goals,
}: {
  protein: number;
  fat: number;
  carbs: number;
  goals: {
    protein_g?: number | null;
    fat_g?: number | null;
    carbs_g?: number | null;
  };
}) {
  const kcal = { protein: protein * 4, fat: fat * 9, carbs: carbs * 4 };
  const total = kcal.protein + kcal.fat + kcal.carbs || 1;
  const rows = [
    {
      key: "protein",
      label: "蛋白质",
      g: protein,
      goal: goals.protein_g,
      color: "bg-protein",
    },
    { key: "fat", label: "脂肪", g: fat, goal: goals.fat_g, color: "bg-fat" },
    {
      key: "carbs",
      label: "碳水",
      g: carbs,
      goal: goals.carbs_g,
      color: "bg-carbs",
    },
  ] as const;
  return (
    <div className="pt-1">
      <div
        className="flex h-3 gap-[2px] overflow-hidden rounded-full"
        role="img"
        aria-label="三大营养素热量占比"
      >
        {rows.map((r) => (
          <motion.span
            key={r.key}
            className={cx(
              "h-full first:rounded-l-full last:rounded-r-full",
              r.color,
            )}
            initial={{ width: 0 }}
            animate={{ width: `${(kcal[r.key] / total) * 100}%` }}
            transition={{ duration: 0.6, ease: [0.2, 0.7, 0.2, 1] }}
          />
        ))}
      </div>
      <ul className="mt-3 grid gap-2.5">
        {rows.map((r) => {
          const pct = r.goal ? Math.min(r.g / r.goal, 1.3) : null;
          return (
            <li
              key={r.key}
              className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3"
            >
              <span className="flex w-16 items-center gap-2 text-[14px]">
                <span className={cx("h-2.5 w-2.5 rounded-full", r.color)} />
                {r.label}
              </span>
              <span className="relative h-1.5 overflow-hidden rounded-full bg-sunken">
                {pct != null && (
                  <motion.span
                    className={cx(
                      "absolute inset-y-0 left-0 rounded-full",
                      r.color,
                    )}
                    initial={{ width: 0 }}
                    animate={{ width: `${(Math.min(pct, 1) / 1) * 100}%` }}
                    transition={{ duration: 0.6 }}
                  />
                )}
              </span>
              <span className="num text-right text-[13px] text-ink-2">
                <b className="font-semibold text-ink">{fmt(r.g)}</b>
                {r.goal ? ` / ${fmt(r.goal)} g` : " g"}
                <span className="ml-2 text-ink-3">
                  {Math.round((kcal[r.key] / total) * 100)}%
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function TrainingChart({ days, span }: { days: DayBar[]; span: Span }) {
  const data = useMemo(() => {
    if (span !== "90") return days;
    // Weekly totals, labelled by the week's first day
    const out: (DayBar & { week: string })[] = [];
    for (let i = 0; i < days.length; i += 7) {
      const chunk = days.slice(i, i + 7);
      out.push({
        ...chunk[0],
        workout_min: chunk.reduce((s, d) => s + d.workout_min, 0),
        week: `${monthDay(chunk[0].date)} 起一周`,
      });
    }
    return out;
  }, [days, span]);
  return (
    <div className="h-[150px]" role="img" aria-label="训练时长柱状图">
      <ResponsiveContainer>
        <BarChart
          data={data}
          margin={{ top: 6, right: 4, bottom: 0, left: 0 }}
          barCategoryGap="22%"
        >
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis
            dataKey="date"
            tickFormatter={tick(span === "90" ? "30" : span)}
            interval={span === "30" ? 4 : 0}
            tick={AXIS}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={AXIS}
            axisLine={false}
            tickLine={false}
            width={40}
            allowDecimals={false}
          />
          <Tooltip
            cursor={cursor}
            content={
              <Tip
                render={(r) =>
                  r.workout_min ? `${fmt(r.workout_min)} 分钟` : "没有训练"
                }
              />
            }
          />
          <Bar
            dataKey="workout_min"
            fill="var(--ink-2)"
            radius={[4, 4, 0, 0]}
            animationDuration={500}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
