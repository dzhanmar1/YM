import { create } from 'zustand';

export type RootTab = 'landing' | 'collection' | 'search' | 'settings';

export type DetailRoute =
  | { type: 'playlist'; uid: string; kind: number; title?: string; coverUri?: string }
  | { type: 'artist'; artistId: string; name?: string }
  | { type: 'album'; albumId: string; title?: string }
  | { type: 'history' };

export type NavDirection = 'forward' | 'backward' | 'tab';

export function getDetailRouteKey(route: DetailRoute): string {
  switch (route.type) {
    case 'playlist':
      return `playlist:${route.uid}:${route.kind}`;
    case 'artist':
      return `artist:${route.artistId}`;
    case 'album':
      return `album:${route.albumId}`;
    case 'history':
      return 'history';
  }
}

export function getActiveRouteKey(rootTab: RootTab, stack: DetailRoute[]): string {
  if (stack.length > 0) {
    return getDetailRouteKey(stack[stack.length - 1]);
  }
  return rootTab;
}

function createEmptyTabStacks(): Record<RootTab, DetailRoute[]> {
  return {
    landing: [],
    collection: [],
    search: [],
    settings: [],
  };
}

interface NavigationState {
  activeRootTab: RootTab;
  tabStacks: Record<RootTab, DetailRoute[]>;
  tabForwardStacks: Record<RootTab, DetailRoute[]>;
  scrollPositions: Record<string, number>;
  scrollToTopNonce: number;

  /** Backward-compatible active tab's detail stack (mirrors tabStacks[activeRootTab]) */
  stack: DetailRoute[];
  /** Backward-compatible active tab's forward stack (mirrors tabForwardStacks[activeRootTab]) */
  forwardStack: DetailRoute[];

  direction: NavDirection;
  transitionKey: number;
  searchQueryRequest: string | null;

  setRootTab: (tab: RootTab) => void;
  resetTabToRoot: (tab: RootTab) => void;
  pushDetail: (route: DetailRoute) => void;
  openPlaylist: (uid: string, kind: number, meta?: { title?: string; coverUri?: string }) => void;
  openArtist: (artistId: string, name?: string) => void;
  openAlbum: (albumId: string, title?: string) => void;
  openHistory: () => void;
  openSearch: (query?: string) => void;
  consumeSearchQueryRequest: () => void;

  saveScrollPosition: (routeKey: string, scrollTop: number) => void;
  getScrollPosition: (routeKey: string) => number;
  getCurrentRouteKey: () => string;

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
  tabStacks: createEmptyTabStacks(),
  tabForwardStacks: createEmptyTabStacks(),
  scrollPositions: {},
  scrollToTopNonce: 0,

  stack: [],
  forwardStack: [],
  direction: 'tab',
  transitionKey: 0,
  searchQueryRequest: null,

  setRootTab: (tab) => {
    const { activeRootTab, tabStacks, tabForwardStacks } = get();

    // Tapping the already active tab:
    // - If stack is non-empty, pop back to that tab's root
    // - If already at root, trigger smooth scroll-to-top signal
    if (activeRootTab === tab) {
      const currentStack = tabStacks[tab];
      if (currentStack.length > 0) {
        set((s) => ({
          tabStacks: { ...s.tabStacks, [tab]: [] },
          tabForwardStacks: { ...s.tabForwardStacks, [tab]: [] },
          stack: [],
          forwardStack: [],
          direction: 'backward',
          transitionKey: s.transitionKey + 1,
        }));
      } else {
        set((s) => ({
          scrollToTopNonce: s.scrollToTopNonce + 1,
        }));
      }
      return;
    }

    // Switching to a different tab: keep BOTH tabs' stacks intact!
    const nextStack = tabStacks[tab];
    const nextForward = tabForwardStacks[tab];
    set((s) => ({
      activeRootTab: tab,
      stack: nextStack,
      forwardStack: nextForward,
      direction: 'tab',
      transitionKey: s.transitionKey + 1,
    }));
  },

  resetTabToRoot: (tab) => {
    const { activeRootTab, tabStacks } = get();
    if (activeRootTab === tab && tabStacks[tab].length === 0) {
      set((s) => ({ scrollToTopNonce: s.scrollToTopNonce + 1 }));
      return;
    }
    set((s) => ({
      activeRootTab: tab,
      tabStacks: { ...s.tabStacks, [tab]: [] },
      tabForwardStacks: { ...s.tabForwardStacks, [tab]: [] },
      stack: [],
      forwardStack: [],
      direction: activeRootTab === tab ? 'backward' : 'tab',
      transitionKey: s.transitionKey + 1,
    }));
  },

  pushDetail: (route) => {
    const { activeRootTab, tabStacks } = get();
    const currentStack = tabStacks[activeRootTab];
    const top = currentStack[currentStack.length - 1];
    if (isSameDetail(top, route)) return;

    const nextStack = [...currentStack, route];
    const nextRouteKey = getDetailRouteKey(route);

    if (typeof window !== 'undefined' && window.history?.pushState) {
      try {
        window.history.pushState({ ymDepth: nextStack.length, ymTab: activeRootTab }, '');
      } catch {}
    }

    set((s) => ({
      tabStacks: { ...s.tabStacks, [activeRootTab]: nextStack },
      tabForwardStacks: { ...s.tabForwardStacks, [activeRootTab]: [] },
      scrollPositions: { ...s.scrollPositions, [nextRouteKey]: 0 },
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
    if (query !== undefined) {
      set((s) => ({
        activeRootTab: 'search',
        tabStacks: { ...s.tabStacks, search: [] },
        tabForwardStacks: { ...s.tabForwardStacks, search: [] },
        stack: [],
        forwardStack: [],
        direction: 'tab',
        transitionKey: s.transitionKey + 1,
        searchQueryRequest: query,
      }));
    } else {
      get().setRootTab('search');
    }
  },

  consumeSearchQueryRequest: () => {
    if (get().searchQueryRequest !== null) {
      set({ searchQueryRequest: null });
    }
  },

  saveScrollPosition: (routeKey, scrollTop) => {
    if (!routeKey) return;
    const clamped = Math.max(0, Math.round(scrollTop));
    if (get().scrollPositions[routeKey] === clamped) return;
    set((s) => ({
      scrollPositions: { ...s.scrollPositions, [routeKey]: clamped },
    }));
  },

  getScrollPosition: (routeKey) => {
    return get().scrollPositions[routeKey] ?? 0;
  },

  getCurrentRouteKey: () => {
    const { activeRootTab, stack } = get();
    return getActiveRouteKey(activeRootTab, stack);
  },

  goBack: (_fromPopState = false) => {
    const { activeRootTab, tabStacks, tabForwardStacks } = get();
    const currentStack = tabStacks[activeRootTab];
    const currentForward = tabForwardStacks[activeRootTab];

    if (currentStack.length > 0) {
      const popped = currentStack[currentStack.length - 1];
      const nextStack = currentStack.slice(0, -1);
      const nextForward = [popped, ...currentForward];
      set((s) => ({
        tabStacks: { ...s.tabStacks, [activeRootTab]: nextStack },
        tabForwardStacks: { ...s.tabForwardStacks, [activeRootTab]: nextForward },
        stack: nextStack,
        forwardStack: nextForward,
        direction: 'backward',
        transitionKey: s.transitionKey + 1,
      }));
      return true;
    }

    if (activeRootTab !== 'landing') {
      const landingStack = tabStacks.landing;
      const landingForward = tabForwardStacks.landing;
      set((s) => ({
        activeRootTab: 'landing',
        stack: landingStack,
        forwardStack: landingForward,
        direction: 'backward',
        transitionKey: s.transitionKey + 1,
      }));
      return true;
    }

    return false;
  },

  goForward: () => {
    const { activeRootTab, tabStacks, tabForwardStacks } = get();
    const currentStack = tabStacks[activeRootTab];
    const currentForward = tabForwardStacks[activeRootTab];
    if (currentForward.length === 0) return false;

    const [nextRoute, ...rest] = currentForward;
    const nextStack = [...currentStack, nextRoute];
    if (typeof window !== 'undefined' && window.history?.pushState) {
      try {
        window.history.pushState({ ymDepth: nextStack.length, ymTab: activeRootTab }, '');
      } catch {}
    }

    set((s) => ({
      tabStacks: { ...s.tabStacks, [activeRootTab]: nextStack },
      tabForwardStacks: { ...s.tabForwardStacks, [activeRootTab]: rest },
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
