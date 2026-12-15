// The name of one plan, for a page that holds only the plan's number. Someone
// who may not view plans gets no name, and the page shows the number instead.

import type { CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';

export function usePlanName(planId: number | string | null | undefined): string | null {
  const id = Number(planId);
  const { data } = useQuery({
    queryKey: ['plan-name', id],
    enabled: Number.isInteger(id) && id > 0,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const res = await api.GET('/plans/{id}', { params: { path: { id } } });
      if ((res as { error?: unknown }).error) return null;
      const body = (res as { data: unknown }).data as { data?: { name?: string } ; name?: string };
      return body?.data?.name ?? body?.name ?? null;
    },
  });
  return data ?? null;
}

/** A plan shown by its name in a header chip; `fallback` stands in until the name is known. */
export function PlanChip({ id, fallback, style }: { id: number | string | null | undefined; fallback: string; style?: CSSProperties }) {
  const name = usePlanName(id);
  if (!id) return null;
  return <span style={style}>{name ?? fallback}</span>;
}
