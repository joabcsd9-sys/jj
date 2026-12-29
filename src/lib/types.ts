export type CoverKey = 'vinyl' | 'acoustic' | 'night' | 'synth' | 'liked';
export type UserRole = 'admin' | 'listener';
export type AccessStatus = 'pending' | 'approved' | 'revoked';

export interface LocalMember {
  id: string;
  email: string;
  displayName: string;
  note: string;
  role: UserRole;
  status: AccessStatus;
  createdAt: number;
  updatedAt: number;
}

export interface MusicFolder {
  id: string;
  name: string;
  description: string;
  coverKey: CoverKey;
  hasCover?: boolean;
  coverUrl?: string;
  coverDataUrl?: string;
  coverPath?: string;
  coverTrackId?: string;
  driveFolderId?: string;
  trackCount: number;
  totalDuration: number;
  visibility?: 'shared';
  createdByUid?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MusicTrack {
  id: string;
  folderId: string;
  title: string;
  artist: string;
  album: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  duration: number;
  trackNumber: number;
  relativePath: string;
  source?: 'drive' | 'cloud';
  driveFileId?: string;
  audioUrl?: string;
  audioPath?: string;
  coverUrl?: string;
  coverDataUrl?: string;
  coverPath?: string;
  hasCover?: boolean;
  visibility?: 'shared';
  uploadedByUid?: string;
  createdAt: number;
}

export interface Playlist {
  id: string;
  ownerUid?: string;
  name: string;
  description: string;
  coverKey: CoverKey;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface AppSettings {
  driveFolderName?: string;
  contactName: string;
  contactWhatsapp: string;
  contactInstagram: string;
  contactLink: string;
  missingFolderMessage: string;
  updatedAt: number;
}

export type RepeatMode = 'off' | 'all' | 'one';

export type NavView =
  | { type: 'home' }
  | { type: 'search' }
  | { type: 'library' }
  | { type: 'liked' }
  | { type: 'folder'; folderId: string }
  | { type: 'playlist'; playlistId: string }
  | { type: 'artist'; artistName: string }
  | { type: 'admin'; tab: 'upload' | 'access' };
