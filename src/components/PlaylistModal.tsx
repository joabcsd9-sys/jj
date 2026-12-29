import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { CoverKey } from '../lib/types';
import { COVER_OPTIONS } from '../lib/covers';

interface PlaylistModalProps {
  open: boolean;
  initialName?: string;
  initialDescription?: string;
  initialCover?: CoverKey;
  titleLabel: string;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (data: { name: string; description: string; coverKey: CoverKey }) => Promise<void>;
}

export function PlaylistModal({
  open,
  initialName = '',
  initialDescription = '',
  initialCover = 'vinyl',
  titleLabel,
  submitLabel,
  onClose,
  onSubmit,
}: PlaylistModalProps) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [coverKey, setCoverKey] = useState<CoverKey>(initialCover);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Digite um nome para continuar.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        name: trimmed.slice(0, 100),
        description: description.trim().slice(0, 260),
        coverKey,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-md bg-[#16161B] border border-white/10 rounded-xl p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-white">{titleLabel}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-full text-[#A1A1AA] hover:text-white hover:bg-white/8 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#A1A1AA] mb-1.5" htmlFor="pl-name">
              Nome
            </label>
            <input
              id="pl-name"
              type="text"
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Favoritas de estrada"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914]"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1AA] mb-1.5" htmlFor="pl-desc">
              Descrição (opcional)
            </label>
            <textarea
              id="pl-desc"
              rows={2}
              maxLength={260}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Uma nota curta sobre esta coleção"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0C] border border-white/10 text-sm text-white placeholder-[#71717A] focus:outline-none focus:border-[#E50914] resize-none"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-[#A1A1AA] mb-2">Capa</span>
            <div className="grid grid-cols-5 gap-2">
              {COVER_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setCoverKey(opt.key)}
                  title={opt.label}
                  className={`relative aspect-square rounded-md overflow-hidden cursor-pointer transition-all ${
                    coverKey === opt.key
                      ? 'ring-2 ring-[#E50914] ring-offset-2 ring-offset-[#16161B]'
                      : 'opacity-70 hover:opacity-100'
                  }`}
                >
                  <img
                    src={opt.src}
                    alt={opt.label}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          </div>

          {error && <p className="text-xs text-red-400">{error}</p>}

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full text-sm text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-full bg-[#E50914] hover:bg-[#F4212C] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Salvando...' : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
