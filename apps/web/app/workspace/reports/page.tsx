import { z } from 'zod';
import { Workspace } from '../../../src/features/identity/workspace';

export default async function ReportsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { view, from, through, branchId } = await searchParams;
  const dates = z.object({ from: z.iso.date(), through: z.iso.date() }).safeParse({ from, through });
  const branch = z.uuid().safeParse(branchId);
  return <Workspace page="reports" selection={view === 'products' ? { productReport: {
    ...(dates.success ? dates.data : {}), ...(branch.success ? { branchId: branch.data } : {}),
  } } : undefined} />;
}
