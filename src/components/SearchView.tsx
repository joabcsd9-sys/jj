import { useMemo, useState } from 'react';
import { Clock, Play, Search, X } from 'lucide-react';
import type { MusicFolder, MusicTrack, Playlist } from '../lib/types';
import { getCoverTint, normalizeSearchText } from '../lib/covers';
import { CoverArt } from './CoverArt';
import { TrackTable } from './TrackTable';

export interface ArtistSummary {
  name: string;
  trackCount: number;
  coverUrl?: string;
  coverTrackId?: string;
  coverKey?: MusicFolder['coverKey'];
  tracks: MusicTrack[];
}

type SearchFilter = 'all' | 'tracks' | 'artists' | 'folders';
type SearchSort = 'relevance' | 'title' | 'artist' | 'recent';

const HISTORY_KEY = 'mscplay_search_history_v1';
const SEARCH_STATE_KEY = 'mscplay_search_state_v1';

interface SavedSearchState {
  filter: SearchFilter;
  folderScope: string;
  sortBy: SearchSort;
}

function readSearchState(): SavedSearchState {
  try {
    const raw = localStorage.getItem(SEARCH_STATE_KEY);
    if (!raw) return { filter: 'all', folderScope: 'all', sortBy: 'relevance' };
    const parsed = JSON.parse(raw) as Partial<SavedSearchState>;
    const filter: SearchFilter =
      parsed.filter === 'tracks' || parsed.filter === 'artists' || parsed.filter === 'folders'
        ? parsed.filter
        : 'all';
    const sortBy: SearchSort =
      parsed.sortBy === 'title' || parsed.sortBy === 'artist' || parsed.sortBy === 'recent'
        ? parsed.sortBy
        : 'relevance';
    const folderScope =
      typeof parsed.folderScope === 'string' && parsed.folderScope ? parsed.folderScope : 'all';
    return { filter, folderScope, sortBy };
  } catch {
    return { filter: 'all', folderScope: 'all', sortBy: 'relevance' };
  }
}

function writeSearchState(state: SavedSearchState): void {
  try {
    localStorage.setItem(SEARCH_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

function readHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string').slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

interface SearchViewProps {
  query: string;
  onQueryChange: (q: string) => void;
  folders: MusicFolder[];
  tracks: MusicTrack[];
  artists: ArtistSummary[];
  foldersById: Map<string, MusicFolder>;
  currentTrackId?: string | null;
  isPlaying: boolean;
  likedIds: Set<string>;
  playlists: Playlist[];
  isAdmin: boolean;
  onOpenFolder: (folderId: string) => void;
  onOpenArtist: (artistName: string) => void;
  onPlayTrack: (track: MusicTrack, contextTracks: MusicTrack[]) => void;
  onTogglePause: () => void;
  onToggleLike: (trackId: string) => void;
  onAddToQueue: (track: MusicTrack) => void;
  onAddToPlaylist: (playlistId: string, trackId: string) => void;
  onDeleteTrack?: (track: MusicTrack) => void;
}

export function SearchView({
  query,
  onQueryChange,
  folders,
  tracks,
  artists,
  foldersById,
  currentTrackId,
  isPlaying,
  likedIds,
  playlists,
  isAdmin,
  onOpenFolder,
  onOpenArtist,
  onPlayTrack,
  onTogglePause,
  onToggleLike,
  onAddToQueue,
  onAddToPlaylist,
  onDeleteTrack,
}: SearchViewProps) {
  const [filter, setFilter] = useState<SearchFilter>(() => readSearchState().filter);
  const [folderScope, setFolderScope] = useState<string>(() => {
    const saved = readSearchState().folderScope;
    return saved === 'all' || folders.some((f) => f.id === saved) ? saved : 'all';
  });
  const [sortBy, setSortBy] = useState<SearchSort>(() => readSearchState().sortBy);
  const [history, setHistory] = useState<string[]>(readHistory);

  const updateFilter = (next: SearchFilter) => {
    setFilter(next);
    writeSearchState({ filter: next, folderScope, sortBy });
  };
  const updateFolderScope = (next: string) => {
    setFolderScope(next);
    writeSearchState({ filter, folderScope: next, sortBy });
  };
  const updateSortBy = (next: SearchSort) => {
    setSortBy(next);
    writeSearchState({ filter, folderScope, sortBy: next });
  };

  const commitHistory = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    const next = [clean, ...history.filter((h) => h.toLowerCase() !== clean.toLowerCase())].slice(
      0,
      6
    );
    setHistory(next);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  };

  const clearHistory = () => {
    setHistory([]);
    localStorage.removeItem(HISTORY_KEY);
  };

  const normalizedQuery = normalizeSearchText(query);

  const scopedTracks = useMemo(() => {
    if (folderScope === 'all') return tracks;
    return tracks.filter((t) => t.folderId === folderScope);
  }, [tracks, folderScope]);

  const results = useMemo(() => {
    if (!normalizedQuery) {
      return {
        folders: folderScope === 'all' ? folders : folders.filter((f) => f.id === folderScope),
        artists:
          folderScope === 'all'
            ? artists
            : artists.filter((a) => a.tracks.some((t) => t.folderId === folderScope)),
        tracks: scopedTracks,
      };
    }

    const scoreMatch = (text: string, weight: number): number => {
      const norm = normalizeSearchText(text);
      if (!norm) return 0;
      if (norm === normalizedQuery) return weight * 3;
      if (norm.startsWith(normalizedQuery)) return weight * 2;
      if (norm.includes(normalizedQuery)) return weight;
      return 0;
    };

    const matchedFolders = folders
      .filter((f) => folderScope === 'all' || f.id === folderScope)
      .map((f) => ({
        item: f,
        score: scoreMatch(f.name, 10) + scoreMatch(f.description, 4),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);

    const matchedArtists = artists
      .filter((a) => folderScope === 'all' || a.tracks.some((t) => t.folderId === folderScope))
      .map((a) => ({
        item: a,
        score: scoreMatch(a.name, 10),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || b.item.trackCount - a.item.trackCount)
      .map((entry) => entry.item);

    let matchedTracks = scopedTracks
      .map((t) => {
        const folderName = foldersById.get(t.folderId)?.name || '';
        const score =
          scoreMatch(t.title, 10) +
          scoreMatch(t.artist, 8) +
          scoreMatch(t.album, 5) +
          scoreMatch(folderName, 4) +
          scoreMatch(t.fileName, 2);
        return { item: t, score };
      })
      .filter((entry) => entry.score > 0);

    if (sortBy === 'relevance') {
      matchedTracks.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
    } else if (sortBy === 'title') {
      matchedTracks.sort((a, b) => a.item.title.localeCompare(b.item.title));
    } else if (sortBy === 'artist') {
      matchedTracks.sort((a, b) => a.item.artist.localeCompare(b.item.artist));
    } else if (sortBy === 'recent') {
      matchedTracks.sort((a, b) => b.item.createdAt - a.item.createdAt);
    }

    return {
      folders: matchedFolders,
      artists: matchedArtists,
      tracks: matchedTracks.map((m) => m.item),
    };
  }, [normalizedQuery, folderScope, folders, artists, scopedTracks, foldersById, sortBy]);

  const totalMatches = results.tracks.length + results.artists.length + results.folders.length;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
      {/* Main Search Input Bar */}
      <div className="space-y-4">
        <h1 className="text-3xl font-bold tracking-tight text-white">Buscar</h1>

        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#A1A1AA] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitHistory(query);
              }}
              placeholder="Busque por músicas, artistas, álbuns ou pastas..."
              autoFocus
              className="w-full pl-11 pr-10 py-3 rounded-full bg-[#16161B] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914] transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label="Limpar busca"
                className="p-1.5 rounded-full text-[#A1A1AA] hover:text-white absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={folderScope}
              onChange={(e) => updateFolderScope(e.target.value)}
              aria-label="Filtrar por pasta"
              className="px-3.5 py-2.5 rounded-full bg-[#16161B] border border-white/10 text-xs text-[#E4E4E7] focus:outline-none focus:border-[#E50914] cursor-pointer"
            >
              <option value="all">Todas as pastas</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  Pasta: {f.name}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => updateSortBy(e.target.value as SearchSort)}
              aria-label="Ordenar resultados"
              className="px-3.5 py-2.5 rounded-full bg-[#16161B] border border-white/10 text-xs text-[#E4E4E7] focus:outline-none focus:border-[#E50914] cursor-pointer"
            >
              <option value="relevance">Relevância</option>
              <option value="title">Título (A–Z)</option>
              <option value="artist">Artista (A–Z)</option>
              <option value="recent">Mais recentes</option>
            </select>
          </div>
        </div>

        {/* Filter segmented tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-[#131317] border border-white/8 rounded-lg">
            {(
              [
                ['all', `Tudo (${totalMatches})`],
                ['tracks', `Músicas (${results.tracks.length})`],
                ['artists', `Artistas (${results.artists.length})`],
                ['folders', `Pastas (${results.folders.length})`],
              ] as [SearchFilter, string][]
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => updateFilter(val)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === val
                    ? 'bg-[#E50914] text-white'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {!normalizedQuery && history.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[#71717A] inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                Recentes:
              </span>
              {history.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => onQueryChange(term)}
                  className="px-2.5 py-1 rounded-md bg-white/6 hover:bg-white/12 text-[#D4D4D8] cursor-pointer transition-colors"
                >
                  {term}
                </button>
              ))}
              <button
                type="button"
                onClick={clearHistory}
                className="text-[#71717A] hover:text-white ml-1 cursor-pointer"
              >
                Limpar
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Results / Browse */}
      {!normalizedQuery && filter === 'all' && folderScope === 'all' ? (
        <div className="space-y-10">
          {artists.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold text-white">Artistas na sua biblioteca</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                {artists.slice(0, 10).map((artist) => (
                  <button
                    key={artist.name}
                    type="button"
                    onClick={() => onOpenArtist(artist.name)}
                    className="group p-3.5 rounded-lg bg-[#131317] hover:bg-[#1C1C22] transition-colors text-left cursor-pointer"
                  >
                    <CoverArt
                      coverUrl={artist.coverUrl}
                      coverId={artist.coverTrackId}
                      coverKey={artist.coverKey}
                      alt={artist.name}
                      className="w-full aspect-square rounded-full mb-3"
                    />
                    <div className="text-sm font-semibold text-white truncate">{artist.name}</div>
                    <div className="text-xs text-[#A1A1AA]">
                      Artista · {artist.trackCount} faixa{artist.trackCount === 1 ? '' : 's'}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-white">Explorar pastas</h2>
            {folders.length === 0 ? (
              <p className="text-sm text-[#A1A1AA]">Nenhuma pasta disponível ainda.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
                {folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => onOpenFolder(folder.id)}
                    className="group relative aspect-[4/3] rounded-lg overflow-hidden text-left p-4 cursor-pointer flex items-end"
                    style={{ backgroundColor: getCoverTint(folder.coverKey) }}
                  >
                    <CoverArt
                      coverUrl={folder.coverDataUrl || folder.coverUrl}
                      coverId={folder.hasCover ? `folder:${folder.id}` : folder.coverTrackId}
                      fallbackCoverId={folder.coverTrackId}
                      coverKey={folder.coverKey}
                      alt={folder.name}
                      className="absolute inset-0 w-full h-full opacity-60 group-hover:opacity-75 transition-opacity"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent" />
                    <div className="relative z-10">
                      <div className="text-base font-bold text-white">{folder.name}</div>
                      <div className="text-xs text-white/75">
                        {folder.trackCount} faixa{folder.trackCount === 1 ? '' : 's'}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-8">
          {(filter === 'all' || filter === 'artists') && results.artists.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-white">Artistas</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                {results.artists.map((artist) => (
                  <button
                    key={artist.name}
                    type="button"
                    onClick={() => {
                      if (query.trim()) commitHistory(query);
                      onOpenArtist(artist.name);
                    }}
                    className="group p-3.5 rounded-lg bg-[#131317] hover:bg-[#1C1C22] transition-colors text-left cursor-pointer"
                  >
                    <div className="relative mb-3">
                      <CoverArt
                        coverUrl={artist.coverUrl}
                        coverId={artist.coverTrackId}
                        coverKey={artist.coverKey}
                        alt={artist.name}
                        className="w-full aspect-square rounded-full"
                      />
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          if (artist.tracks.length > 0) {
                            onPlayTrack(artist.tracks[0], artist.tracks);
                          }
                        }}
                        className="absolute right-1 bottom-1 w-10 h-10 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-white truncate">{artist.name}</div>
                    <div className="text-xs text-[#A1A1AA]">
                      {artist.trackCount} faixa{artist.trackCount === 1 ? '' : 's'}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {(filter === 'all' || filter === 'folders') && results.folders.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-white">Pastas</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                {results.folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => {
                      if (query.trim()) commitHistory(query);
                      onOpenFolder(folder.id);
                    }}
                    className="p-3 rounded-lg bg-[#131317] hover:bg-[#1C1C22] text-left cursor-pointer transition-colors"
                  >
                    <CoverArt
                      coverUrl={folder.coverDataUrl || folder.coverUrl}
                      coverId={folder.hasCover ? `folder:${folder.id}` : folder.coverTrackId}
                      fallbackCoverId={folder.coverTrackId}
                      coverKey={folder.coverKey}
                      alt={folder.name}
                      className="w-full aspect-square rounded-md mb-2.5"
                    />
                    <div className="text-sm font-semibold text-white truncate">{folder.name}</div>
                    <div className="text-xs text-[#A1A1AA]">
                      {folder.trackCount} faixa{folder.trackCount === 1 ? '' : 's'}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {(filter === 'all' || filter === 'tracks') && (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-white">Músicas</h2>
              <TrackTable
                tracks={results.tracks}
                foldersById={foldersById}
                currentTrackId={currentTrackId}
                isPlaying={isPlaying}
                likedIds={likedIds}
                playlists={playlists}
                isAdmin={isAdmin}
                onPlayTrack={(t, ctx) => {
                  if (query.trim()) commitHistory(query);
                  onPlayTrack(t, ctx);
                }}
                onTogglePause={onTogglePause}
                onToggleLike={onToggleLike}
                onAddToQueue={onAddToQueue}
                onAddToPlaylist={onAddToPlaylist}
                onDeleteTrack={isAdmin ? onDeleteTrack : undefined}
                emptyMessage={
                  query.trim()
                    ? `Nenhuma música encontrada para "${query}".`
                    : 'Nenhuma música encontrada neste filtro.'
                }
              />
            </section>
          )}

          {totalMatches === 0 && filter === 'all' && (
            <div className="py-12 text-center text-sm text-[#A1A1AA]">
              Nenhum resultado encontrado para <strong className="text-white">"{query}"</strong>.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
