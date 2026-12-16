import { Calendar } from 'lucide-react';

export type AdminCalendarPeriod =
  'all' | 'today' | 'week' | 'month' | 'quarter' | 'year' | 'custom';

export interface ResolvedCalendarRange {
  from?: string;
  to?: string;
  fromDay: string;
  toDay: string;
  label: string;
}

const PRESETS: readonly {
  id: Exclude<AdminCalendarPeriod, 'custom'>;
  label: string;
}[] = [
  { id: 'all', label: 'Toàn thời gian' },
  { id: 'today', label: 'Hôm nay' },
  { id: 'week', label: 'Tuần này' },
  { id: 'month', label: 'Tháng này' },
  { id: 'quarter', label: 'Quý này' },
  { id: 'year', label: 'Năm nay' },
];

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function vnDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return {
    year: Number(parts.find((p) => p.type === 'year')?.value ?? 2026),
    month: Number(parts.find((p) => p.type === 'month')?.value ?? 1),
    day: Number(parts.find((p) => p.type === 'day')?.value ?? 1),
  };
}

function toVnIsoBound(
  year: number,
  month: number,
  day: number,
  endOfDay: boolean,
) {
  const time = endOfDay ? '23:59:59.999' : '00:00:00.000';
  return new Date(
    `${year}-${pad2(month)}-${pad2(day)}T${time}+07:00`,
  ).toISOString();
}

function formatIsoDayVn(isoDay: string) {
  const m = isoDay.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : isoDay;
}

export function resolveCalendarPeriodRange(
  preset: AdminCalendarPeriod,
  customFrom: string,
  customTo: string,
): ResolvedCalendarRange {
  if (preset === 'all') {
    return { fromDay: '', toDay: '', label: 'Toàn thời gian' };
  }
  const { year, month, day } = vnDateParts(new Date());

  if (preset === 'today') {
    const todayStr = `${year}-${pad2(month)}-${pad2(day)}`;
    return {
      from: toVnIsoBound(year, month, day, false),
      to: toVnIsoBound(year, month, day, true),
      fromDay: todayStr,
      toDay: todayStr,
      label: `Hôm nay (${pad2(day)}/${pad2(month)}/${year})`,
    };
  }
  if (preset === 'week') {
    const anchor = new Date(Date.UTC(year, month - 1, day));
    const dow = (anchor.getUTCDay() + 6) % 7;
    const start = new Date(Date.UTC(year, month - 1, day - dow));
    const end = new Date(Date.UTC(year, month - 1, day - dow + 6));
    const sy = start.getUTCFullYear();
    const sm = start.getUTCMonth() + 1;
    const sd = start.getUTCDate();
    const ey = end.getUTCFullYear();
    const em = end.getUTCMonth() + 1;
    const ed = end.getUTCDate();
    return {
      from: toVnIsoBound(sy, sm, sd, false),
      to: toVnIsoBound(ey, em, ed, true),
      fromDay: `${sy}-${pad2(sm)}-${pad2(sd)}`,
      toDay: `${ey}-${pad2(em)}-${pad2(ed)}`,
      label: `Tuần này (${pad2(sd)}/${pad2(sm)} – ${pad2(ed)}/${pad2(em)}/${ey})`,
    };
  }
  if (preset === 'month') {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      from: toVnIsoBound(year, month, 1, false),
      to: toVnIsoBound(year, month, lastDay, true),
      fromDay: `${year}-${pad2(month)}-01`,
      toDay: `${year}-${pad2(month)}-${pad2(lastDay)}`,
      label: `Tháng ${pad2(month)}/${year}`,
    };
  }
  if (preset === 'quarter') {
    const q = Math.floor((month - 1) / 3) + 1;
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
    return {
      from: toVnIsoBound(year, startMonth, 1, false),
      to: toVnIsoBound(year, endMonth, lastDay, true),
      fromDay: `${year}-${pad2(startMonth)}-01`,
      toDay: `${year}-${pad2(endMonth)}-${pad2(lastDay)}`,
      label: `Quý ${q}/${year}`,
    };
  }
  if (preset === 'year') {
    return {
      from: toVnIsoBound(year, 1, 1, false),
      to: toVnIsoBound(year, 12, 31, true),
      fromDay: `${year}-01-01`,
      toDay: `${year}-12-31`,
      label: `Năm ${year}`,
    };
  }
  const normalizedFrom =
    customFrom && customTo && customFrom > customTo ? customTo : customFrom;
  const normalizedTo =
    customFrom && customTo && customFrom > customTo ? customFrom : customTo;
  const fromMatch = normalizedFrom.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const toMatch = normalizedTo.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const from = fromMatch
    ? toVnIsoBound(
        Number(fromMatch[1]),
        Number(fromMatch[2]),
        Number(fromMatch[3]),
        false,
      )
    : undefined;
  const to = toMatch
    ? toVnIsoBound(
        Number(toMatch[1]),
        Number(toMatch[2]),
        Number(toMatch[3]),
        true,
      )
    : undefined;
  if (normalizedFrom && normalizedTo) {
    return {
      from,
      to,
      fromDay: normalizedFrom,
      toDay: normalizedTo,
      label: `Từ ${formatIsoDayVn(normalizedFrom)} đến ${formatIsoDayVn(normalizedTo)}`,
    };
  }
  if (normalizedFrom) {
    return {
      from,
      fromDay: normalizedFrom,
      toDay: '',
      label: `Từ ${formatIsoDayVn(normalizedFrom)}`,
    };
  }
  if (normalizedTo) {
    return {
      to,
      fromDay: '',
      toDay: normalizedTo,
      label: `Đến ${formatIsoDayVn(normalizedTo)}`,
    };
  }
  return { fromDay: '', toDay: '', label: 'Tùy chọn ngày' };
}

export function AdminPeriodBar({
  label = 'Kỳ thống kê:',
  ariaLabel = 'Bộ lọc kỳ thống kê',
  preset,
  customFrom,
  customTo,
  onChange,
}: {
  label?: string;
  ariaLabel?: string;
  preset: AdminCalendarPeriod;
  customFrom: string;
  customTo: string;
  onChange: (
    nextPreset: AdminCalendarPeriod,
    nextFrom: string,
    nextTo: string,
  ) => void;
}) {
  const active = resolveCalendarPeriodRange(preset, customFrom, customTo);
  const shownFrom = preset === 'custom' ? customFrom : active.fromDay;
  const shownTo = preset === 'custom' ? customTo : active.toDay;

  return (
    <div
      className="admin-overview-period-bar"
      role="region"
      aria-label={ariaLabel}
    >
      <div
        className="admin-overview-presets"
        role="group"
        aria-label={`Chọn nhanh ${label.toLowerCase()}`}
      >
        <span className="admin-period-label">
          <Calendar size={15} aria-hidden="true" />
          {label}
        </span>
        {PRESETS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`admin-plan-chip ${preset === item.id ? 'is-active' : ''}`}
            onClick={() => onChange(item.id, '', '')}
          >
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <div
        className={`admin-overview-range ${preset === 'custom' ? 'is-active' : ''}`}
      >
        <input
          type="date"
          aria-label="Từ ngày"
          value={shownFrom}
          max={shownTo || undefined}
          onChange={(e) => {
            const nextFrom = e.target.value;
            const adjustedTo =
              nextFrom && shownTo && nextFrom > shownTo ? nextFrom : shownTo;
            onChange('custom', nextFrom, adjustedTo);
          }}
        />
        <span>→</span>
        <input
          type="date"
          aria-label="Đến ngày"
          value={shownTo}
          min={shownFrom || undefined}
          onChange={(e) => {
            const nextTo = e.target.value;
            const adjustedFrom =
              shownFrom && nextTo && shownFrom > nextTo ? nextTo : shownFrom;
            onChange('custom', adjustedFrom, nextTo);
          }}
        />
      </div>
    </div>
  );
}
