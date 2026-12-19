import { z } from 'zod';
import { Workspace } from '../../../src/features/identity/workspace';

export default async function SalesPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { sale, branchId } = await searchParams;
  const id = z.uuid().safeParse(sale);
  const branch = z.uuid().safeParse(branchId);
  return <Workspace page="sales" selection={id.success ? {
    sale: { id: id.data, ...(branch.success ? { branchId: branch.data } : {}) },
  } : undefined} />;
}
