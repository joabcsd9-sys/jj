import { Play, X } from 'lucide-react';
import type { MusicFolder, MusicTrack } from '../lib/types';
import { formatDuration } from '../lib/covers';
import { CoverArt } from './CoverArt';

interface QueueDrawerProps {
  open: boolean;
  currentTrack: MusicTrack | null;
  queue: MusicTrack[];
  foldersById: Map<string, MusicFolder>;
  onClose: () => void;
  onPlayFromQueue: (track: MusicTrack) => void;
  onRemoveFromQueue: (trackId: string) => void;
}

export function QueueDrawer({
  open,
  currentTrack,
  queue,
  foldersById,
  onClose,
  onPlayFromQueue,
  onRemoveFromQueue,
}: QueueDrawerProps) {
  if (!open) return null;

  const currentIdx = currentTrack ? queue.findIndex((t) => t.id === currentTrack.id) : -1;
  const upcoming = currentIdx >= 0 ? queue.slice(currentIdx + 1) : queue;

  return (
    <aside className="w-full sm:w-80 shrink-0 bg-[#101014] border-l border-white/8 flex flex-col overflow-hidden fixed inset-y-0 right-0 bottom-[84px] sm:static sm:bottom-auto z-20">
      <div className="px-5 py-4 border-b border-white/8 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-white">Fila de reprodução</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar fila"
          className="p-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/8 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {currentTrack && (
          <div>
            <div className="text-xs font-medium text-[#A1A1AA] mb-3">Tocando agora</div>
            <CoverArt
              coverUrl={currentTrack.coverDataUrl || currentTrack.coverUrl}
              fallbackCoverUrl={
                foldersById.get(currentTrack.folderId)?.coverDataUrl ||
                foldersById.get(currentTrack.folderId)?.coverUrl
              }
              coverId={currentTrack.hasCover ? currentTrack.id : undefined}
              fallbackCoverId={
                foldersById.get(currentTrack.folderId)?.hasCover
                  ? `folder:${currentTrack.folderId}`
                  : foldersById.get(currentTrack.folderId)?.coverTrackId
              }
              coverKey={foldersById.get(currentTrack.folderId)?.coverKey}
              alt={currentTrack.title}
              className="w-full aspect-square rounded-lg mb-3"
            />
            <div className="text-base font-semibold text-white truncate">{currentTrack.title}</div>
            <div className="text-sm text-[#A1A1AA] truncate">{currentTrack.artist}</div>
          </div>
        )}

        <div>
          <div className="text-xs font-medium text-[#A1A1AA] mb-3">
            A seguir · <span className="font-mono tabular-nums">{upcoming.length}</span>
          </div>
          {upcoming.length === 0 ? (
            <p className="text-xs text-[#71717A] leading-relaxed">
              Não há mais faixas na fila. Adicione músicas usando o menu de opções.
            </p>
          ) : (
            <div className="space-y-1">
              {upcoming.map((track, idx) => (
                <div
                  key={`${track.id}-${idx}`}
                  className="group flex items-center gap-3 p-2 -mx-2 rounded-md hover:bg-white/6 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onPlayFromQueue(track)}
                    className="relative w-10 h-10 rounded overflow-hidden shrink-0 cursor-pointer"
                  >
                    <CoverArt
                      coverUrl={track.coverDataUrl || track.coverUrl}
                      fallbackCoverUrl={
                        foldersById.get(track.folderId)?.coverDataUrl ||
                        foldersById.get(track.folderId)?.coverUrl
                      }
                      coverId={track.hasCover ? track.id : undefined}
                      fallbackCoverId={
                        foldersById.get(track.folderId)?.hasCover
                          ? `folder:${track.folderId}`
                          : foldersById.get(track.folderId)?.coverTrackId
                      }
                      coverKey={foldersById.get(track.folderId)?.coverKey}
                      alt={track.title}
                      className="w-full h-full"
                    />
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Play className="w-4 h-4 text-white fill-white" />
                    </div>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-[#F4F4F5] truncate">{track.title}</div>
                    <div className="text-xs text-[#A1A1AA] truncate">{track.artist}</div>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#71717A] group-hover:hidden">
                    {track.duration > 0 ? formatDuration(track.duration) : '--:--'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveFromQueue(track.id)}
                    aria-label="Remover da fila"
                    className="hidden group-hover:flex p-1 text-[#A1A1AA] hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
