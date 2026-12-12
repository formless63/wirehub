import { useBlocker } from '@tanstack/react-router';
import { ConfirmDialog, EditSessionContext, useEditSession } from '@wirehub/editor-react';
import { useCallback, useMemo, useState, type JSX, type ReactNode } from 'react';

/** Router changes (including history) and local selections share all nested editors' dirty state. */
export function LibraryNavigationGuard({ children }: { children: (dirty: boolean) => ReactNode }): JSX.Element {
  const session = useEditSession();
  const [dirtyCount, setDirtyCount] = useState(0);
  const onDirtyChange = useCallback((dirty: boolean): void => {
    session.onDirtyChange?.(dirty);
    setDirtyCount(count => Math.max(0, count + (dirty ? 1 : -1)));
  }, [session.onDirtyChange]);
  const value = useMemo(() => ({ ...session, onDirtyChange }), [session, onDirtyChange]);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirtyCount > 0 && current.pathname !== next.pathname,
    enableBeforeUnload: false, // the Library already provides the browser unload guard
    withResolver: true,
  });
  return <EditSessionContext.Provider value={value}>
    {children(dirtyCount > 0)}
    <ConfirmDialog open={blocker.status === 'blocked'} title="Discard unsaved Library edits?" confirmLabel="Discard and leave" cancelLabel="Stay" destructive onConfirm={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()}>
      Leaving this page loses the edits you have not saved.
    </ConfirmDialog>
  </EditSessionContext.Provider>;
}
