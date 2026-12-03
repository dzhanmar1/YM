import { create } from 'zustand';

export type RootTab = 'landing' | 'collection' | 'search' | 'settings';

export type DetailRoute =
  | { type: 'playlist'; uid: string; kind: number; title?: string; coverUri?: string }
  | { type: 'artist'; artistId: string; name?: string }
  | { type: 'album'; albumId: string; title?: string }
  | { type: 'history' };

export type NavDirection = 'forward' | 'backward' | 'tab';

interface NavigationState {
  activeRootTab: RootTab;
  stack: DetailRoute[];
  forwardStack: DetailRoute[];
  direction: NavDirection;
  transitionKey: number;
  searchQueryRequest: string | null;

  setRootTab: (tab: RootTab) => void;
  pushDetail: (route: DetailRoute) => void;
  openPlaylist: (uid: string, kind: number, meta?: { title?: string; coverUri?: string }) => void;
  openArtist: (artistId: string, name?: string) => void;
  openAlbum: (albumId: string, title?: string) => void;
  openHistory: () => void;
  openSearch: (query?: string) => void;
  consumeSearchQueryRequest: () => void;

  goBack: (fromPopState?: boolean) => boolean;
  goForward: () => boolean;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
}

function isSameDetail(a: DetailRoute | undefined, b: DetailRoute): boolean {
  if (!a || a.type !== b.type) return false;
  switch (b.type) {
    case 'playlist':
      return a.type === 'playlist' && a.uid === b.uid && a.kind === b.kind;
    case 'artist':
      return a.type === 'artist' && a.artistId === b.artistId;
    case 'album':
      return a.type === 'album' && a.albumId === b.albumId;
    case 'history':
      return a.type === 'history';
  }
}

export const useNavigationStore = create<NavigationState>((set, get) => ({
  activeRootTab: 'landing',
  stack: [],
  forwardStack: [],
  direction: 'tab',
  transitionKey: 0,
  searchQueryRequest: null,

  setRootTab: (tab) => {
    const { activeRootTab, stack } = get();
    if (activeRootTab === tab && stack.length === 0) return;
    set((s) => ({
      activeRootTab: tab,
      stack: [],
      forwardStack: [],
      direction: 'tab',
      transitionKey: s.transitionKey + 1,
    }));
  },

  pushDetail: (route) => {
    const { stack } = get();
    const top = stack[stack.length - 1];
    if (isSameDetail(top, route)) return;

    const nextStack = [...stack, route];
    if (typeof window !== 'undefined' && window.history?.pushState) {
      try {
        window.history.pushState({ ymDepth: nextStack.length }, '');
      } catch {}
    }

    set((s) => ({
      stack: nextStack,
      forwardStack: [],
      direction: 'forward',
      transitionKey: s.transitionKey + 1,
    }));
  },

  openPlaylist: (uid, kind, meta) => {
    get().pushDetail({
      type: 'playlist',
      uid,
      kind,
      title: meta?.title,
      coverUri: meta?.coverUri,
    });
  },

  openArtist: (artistId, name) => {
    if (!artistId) return;
    get().pushDetail({ type: 'artist', artistId, name });
  },

  openAlbum: (albumId, title) => {
    if (!albumId) return;
    get().pushDetail({ type: 'album', albumId, title });
  },

  openHistory: () => {
    get().pushDetail({ type: 'history' });
  },

  openSearch: (query) => {
    set((s) => ({
      activeRootTab: 'search',
      stack: [],
      forwardStack: [],
      direction: 'tab',
      transitionKey: s.transitionKey + 1,
      searchQueryRequest: query ?? null,
    }));
  },

  consumeSearchQueryRequest: () => {
    if (get().searchQueryRequest !== null) {
      set({ searchQueryRequest: null });
    }
  },

  goBack: (_fromPopState = false) => {
    const { stack, forwardStack, activeRootTab } = get();
    if (stack.length > 0) {
      const popped = stack[stack.length - 1];
      const nextStack = stack.slice(0, -1);
      set((s) => ({
        stack: nextStack,
        forwardStack: [popped, ...forwardStack],
        direction: 'backward',
        transitionKey: s.transitionKey + 1,
      }));
      return true;
    }

    if (activeRootTab !== 'landing') {
      set((s) => ({
        activeRootTab: 'landing',
        forwardStack: [],
        direction: 'backward',
        transitionKey: s.transitionKey + 1,
      }));
      return true;
    }

    return false;
  },

  goForward: () => {
    const { forwardStack, stack } = get();
    if (forwardStack.length === 0) return false;
    const [nextRoute, ...rest] = forwardStack;
    const nextStack = [...stack, nextRoute];
    if (typeof window !== 'undefined' && window.history?.pushState) {
      try {
        window.history.pushState({ ymDepth: nextStack.length }, '');
      } catch {}
    }
    set((s) => ({
      stack: nextStack,
      forwardStack: rest,
      direction: 'forward',
      transitionKey: s.transitionKey + 1,
    }));
    return true;
  },

  canGoBack: () => {
    const { stack, activeRootTab } = get();
    return stack.length > 0 || activeRootTab !== 'landing';
  },

  canGoForward: () => get().forwardStack.length > 0,
}));
