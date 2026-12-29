import { useState } from 'react';
import {
  Clock,
  Heart,
  ListPlus,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Trash2,
  AudioLines,
} from 'lucide-react';
import type { MusicFolder, MusicTrack, Playlist } from '../lib/types';
import { formatDuration } from '../lib/covers';
import { CoverArt } from './CoverArt';

interface TrackTableProps {
  tracks: MusicTrack[];
  foldersById: Map<string, MusicFolder>;
  currentTrackId?: string | null;
  isPlaying: boolean;
  likedIds: Set<string>;
  playlists: Playlist[];
  isAdmin: boolean;
  showAlbumColumn?: boolean;
  onPlayTrack: (track: MusicTrack, contextTracks: MusicTrack[]) => void;
  onTogglePause: () => void;
  onToggleLike: (trackId: string) => void;
  onAddToQueue: (track: MusicTrack) => void;
  onAddToPlaylist: (playlistId: string, trackId: string) => void;
  onDeleteTrack?: (track: MusicTrack) => void;
  emptyMessage?: string;
}

export function TrackTable({
  tracks,
  foldersById,
  currentTrackId,
  isPlaying,
  likedIds,
  playlists,
  isAdmin,
  showAlbumColumn = true,
  onPlayTrack,
  onTogglePause,
  onToggleLike,
  onAddToQueue,
  onAddToPlaylist,
  onDeleteTrack,
  emptyMessage = 'Nenhuma música por aqui ainda.',
}: TrackTableProps) {
  const [menuTrackId, setMenuTrackId] = useState<string | null>(null);

  if (tracks.length === 0) {
    return (
      <div className="py-16 text-center text-sm text-[#A1A1AA] border-t border-white/8">
        {emptyMessage}
      </div>
    );
  }

  const headerGridClass = showAlbumColumn
    ? 'grid-cols-[1.75rem_minmax(0,1fr)_2.5rem] sm:grid-cols-[2rem_minmax(0,1fr)_3.75rem_4.5rem] md:grid-cols-[2.25rem_minmax(0,2fr)_minmax(0,1.1fr)_4.25rem_4.75rem]'
    : 'grid-cols-[1.75rem_minmax(0,1fr)_2.5rem] sm:grid-cols-[2.25rem_minmax(0,1fr)_3.75rem_4.5rem]';

  return (
    <div className="w-full">
      <div
        className={`grid items-center gap-2.5 sm:gap-4 px-2 sm:px-4 pb-2.5 border-b border-white/8 text-xs text-[#A1A1AA] select-none ${headerGridClass}`}
      >
        <span className="text-center">#</span>
        <span>Título</span>
        {showAlbumColumn && <span className="hidden md:block">Álbum / Pasta</span>}
        <span className="hidden sm:flex justify-end" aria-label="Duração">
          <Clock className="w-3.5 h-3.5" />
        </span>
        <span className="sr-only">Ações</span>
      </div>

      <div className="mt-1 divide-y divide-white/[0.03]">
        {tracks.map((track, index) => {
          const active = track.id === currentTrackId;
          const liked = likedIds.has(track.id);
          const folder = foldersById.get(track.folderId);
          const menuOpen = menuTrackId === track.id;

          return (
            <div
              key={track.id}
              onDoubleClick={() => (active ? onTogglePause() : onPlayTrack(track, tracks))}
              className={`group relative grid items-center gap-2.5 sm:gap-4 px-2 sm:px-4 py-2 rounded-md transition-colors ${headerGridClass} ${
                active ? 'bg-white/[0.08]' : 'hover:bg-white/[0.05]'
              }`}
            >
              {/* Index / Play button */}
              <div className="flex items-center justify-center w-7 sm:w-9 h-9">
                <button
                  type="button"
                  onClick={() => (active ? onTogglePause() : onPlayTrack(track, tracks))}
                  aria-label={active && isPlaying ? `Pausar ${track.title}` : `Tocar ${track.title}`}
                  className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#E50914] rounded-full"
                >
                  {active && isPlaying ? (
                    <>
                      <AudioLines className="w-4 h-4 text-[#E50914] group-hover:hidden" />
                      <Pause className="w-4 h-4 text-white hidden group-hover:block fill-white" />
                    </>
                  ) : active ? (
                    <>
                      <span className="text-sm font-mono tabular-nums text-[#E50914] group-hover:hidden">
                        {index + 1}
                      </span>
                      <Play className="w-4 h-4 text-white hidden group-hover:block fill-white" />
                    </>
                  ) : (
                    <>
                      <span className="text-sm font-mono tabular-nums text-[#A1A1AA] group-hover:hidden">
                        {index + 1}
                      </span>
                      <Play className="w-4 h-4 text-white hidden group-hover:block fill-white" />
                    </>
                  )}
                </button>
              </div>

              {/* Title + Artist */}
              <button
                type="button"
                onClick={() => (active ? onTogglePause() : onPlayTrack(track, tracks))}
                className="flex items-center gap-2.5 sm:gap-3 min-w-0 w-full text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#E50914] rounded"
              >
                <CoverArt
                  coverUrl={track.coverDataUrl || track.coverUrl}
                  fallbackCoverUrl={folder?.coverDataUrl || folder?.coverUrl}
                  coverId={track.hasCover ? track.id : undefined}
                  fallbackCoverId={folder?.hasCover ? `folder:${folder.id}` : folder?.coverTrackId}
                  coverKey={folder?.coverKey}
                  alt={track.title}
                  className="w-10 h-10 rounded shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-sm font-medium truncate ${
                      active ? 'text-[#FF4D58]' : 'text-[#F4F4F5]'
                    }`}
                  >
                    {track.title}
                  </div>
                  <div className="text-xs text-[#A1A1AA] truncate">{track.artist}</div>
                </div>
              </button>

              {/* Album / Folder */}
              {showAlbumColumn && (
                <div className="hidden md:block text-xs text-[#A1A1AA] truncate">
                  {track.album || folder?.name || 'Single'}
                </div>
              )}

              {/* Duration */}
              <div className="hidden sm:block text-right font-mono text-xs tabular-nums text-[#A1A1AA]">
                {track.duration > 0 ? formatDuration(track.duration) : '--:--'}
              </div>

              {/* Actions */}
              <div className="flex items-center justify-end gap-0.5 sm:gap-1 relative">
                <button
                  type="button"
                  onClick={() => onToggleLike(track.id)}
                  aria-label={liked ? 'Remover das curtidas' : 'Curtir música'}
                  className={`hidden sm:inline-flex p-2 rounded-full transition-colors cursor-pointer ${
                    liked
                      ? 'text-[#E50914]'
                      : 'text-[#A1A1AA] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-white'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${liked ? 'fill-[#E50914]' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={() => setMenuTrackId(menuOpen ? null : track.id)}
                  aria-label="Mais opções"
                  className="p-2 rounded-full text-[#A1A1AA] hover:text-white opacity-80 group-hover:opacity-100 transition-colors cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                {menuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-30"
                      onClick={() => setMenuTrackId(null)}
                      aria-hidden="true"
                    />
                    <div className="absolute right-0 top-full mt-1 z-40 w-56 rounded-lg bg-[#1C1C22] border border-white/10 shadow-2xl py-1.5 text-sm">
                      <button
                        type="button"
                        onClick={() => {
                          onToggleLike(track.id);
                          setMenuTrackId(null);
                        }}
                        className="w-full sm:hidden flex items-center gap-2.5 px-3.5 py-2 text-left text-[#E4E4E7] hover:bg-white/8 cursor-pointer"
                      >
                        <Heart
                          className={`w-4 h-4 ${liked ? 'text-[#E50914] fill-[#E50914]' : 'text-[#A1A1AA]'}`}
                        />
                        {liked ? 'Remover das curtidas' : 'Curtir música'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onAddToQueue(track);
                          setMenuTrackId(null);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-[#E4E4E7] hover:bg-white/8 cursor-pointer"
                      >
                        <ListPlus className="w-4 h-4 text-[#A1A1AA]" />
                        Adicionar à fila
                      </button>

                      {playlists.length > 0 && (
                        <div className="mt-1 pt-1 border-t border-white/8">
                          <div className="px-3.5 py-1 text-xs text-[#71717A]">
                            Adicionar à playlist
                          </div>
                          {playlists.slice(0, 6).map((pl) => (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={() => {
                                onAddToPlaylist(pl.id, track.id);
                                setMenuTrackId(null);
                              }}
                              className="w-full flex items-center gap-2.5 px-3.5 py-1.5 text-left text-[#E4E4E7] hover:bg-white/8 cursor-pointer truncate"
                            >
                              <Plus className="w-3.5 h-3.5 text-[#A1A1AA] shrink-0" />
                              <span className="truncate">{pl.name}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {isAdmin && onDeleteTrack && (
                        <div className="mt-1 pt-1 border-t border-white/8">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteTrack(track);
                              setMenuTrackId(null);
                            }}
                            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-red-400 hover:bg-red-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                            Excluir música
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
