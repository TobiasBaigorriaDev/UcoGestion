import type { ReactNode } from 'react';
import { WorkspaceSession } from '../../src/features/identity/workspace-session';

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <WorkspaceSession>{children}</WorkspaceSession>;
}
