import { createContext, useContext, useEffect, useReducer, useState } from 'react';
import type { Dispatch, ReactNode } from 'react';
import { loadData, saveData } from '../lib/storage';
import type { LoadResult } from '../lib/storage';
import type { AppData } from '../lib/types';
import { reducer } from './reducer';
import type { Action } from './reducer';

interface Store {
  data: AppData;
  dispatch: Dispatch<Action>;
  unreadable: LoadResult['unreadable'];
}

const StoreContext = createContext<Store | null>(null);

interface StoreProviderProps {
  /** Starting data; defaults to whatever is saved in this browser. */
  initial?: AppData;
  /** Set to `false` for throwaway sessions such as the demo mode. */
  persist?: boolean;
  children: ReactNode;
}

export function StoreProvider({ initial, persist = true, children }: StoreProviderProps) {
  const [loaded] = useState<LoadResult>(() => (initial ? { data: initial } : loadData()));
  const [data, dispatch] = useReducer(reducer, loaded.data);
  const { unreadable } = loaded;
  // Without a backup, saving would destroy the only copy of the unreadable data.
  const canSave = persist && unreadable?.backedUp !== false;

  useEffect(() => {
    if (canSave) saveData(data);
  }, [data, canSave]);

  return <StoreContext value={{ data, dispatch, unreadable }}>{children}</StoreContext>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside <StoreProvider>');
  return store;
}

/** Looks up category names, falling back to the id for unknown categories. */
export function useCategoryName(): (id: string) => string {
  const { categories } = useStore().data;
  return (id) => categories.find((c) => c.id === id)?.name ?? id;
}
